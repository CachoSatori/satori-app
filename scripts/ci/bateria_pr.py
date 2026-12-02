#!/usr/bin/env python3
"""
Runner de batería y P2 SINTÉTICA de las migraciones nuevas de un PR, en un Postgres DESCARTABLE dentro del runner de
Actions (spec: docs/specs/SPEC-runner-bateria.md). Sin secretos y sin tocar staging ni prod: la base se arma de cero con
las migraciones del repo (scripts/sql/local_armar_base.sh + los preludios R38 de cada --local) y muere con el job.
La P2 real en staging la sigue corriendo la sesión de CC del dueño antes de la firma.

  detectar     --pr-dir D --base REF --sha SHA        migraciones nuevas del PR y su scripts/sql/NNN_pruebas.py (JSON)
  levantar-pg  --dir D [--como U] [--bin B]           Postgres 16 local (127.0.0.1, TLS, SCRAM), como el usuario sin sudo
  preparar     --pr-dir D --base REF --sha SHA --trabajo T [--como U]
               corre el NNN_pruebas.py del PR (--armar --local, --lista, --mutar X --armar --local, --medir) como otro
               usuario y con el entorno vacío; deja el SQL en T. Lee METAS del script sin ejecutarlo (ast).
  armar-bases  --pr-dir D --trabajo T [--como U]      una base por migración nueva: todas las del repo hasta la anterior
  correr       --trabajo T --sha SHA --pr N --salida MD
               batería, mutaciones y P2 ×3 por el protocolo (pg_simple, sin psql). UNA tabla en MD.
               exit 0 = verde · 1 = rojo · 2 = no corrió.
  filtrar-bateria [--ids A,B]  (stdin → JSON)          el filtro de salida solo, para las pruebas.

El SQL del PR (batería, mutaciones, medición) va tal cual al servidor en un mensaje Query de scripts/ci/pg_simple.py, en una
conexión nueva por corrida y después de un `begin` propio; las etiquetas del servidor (COMMIT, ROLLBACK…) dicen si quedó algo
confirmado (la base descartable quedaría tocada y los resultados siguientes no valdrían). Todo lo que ejecuta código del PR
(scripts, psql de local_armar_base.sh, el servidor Postgres) corre como un usuario del sistema sin sudo ni token.
Del comentario: solo ids de caso que declara --lista, conteos y ms de las claves de METAS.
"""
from __future__ import annotations

import ast
import json
import os
import re
import statistics
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pg_simple  # noqa: E402

CONFIABLE = Path(__file__).resolve().parents[2]          # árbol de main (el runner nunca corre desde el árbol del PR)
PG_HOST, PG_PUERTO, PG_USUARIO, PG_CLAVE = '127.0.0.1', 54329, 'postgres', 'bateria-local-descartable'
CORRIDAS_P2 = 3
PISO_RELATIVO_MS = 100
TIMEOUT_SQL = int(os.environ.get('BATERIA_TIMEOUT_SQL', '900'))
TIMEOUT_SCRIPT = 180

RE_MIG = re.compile(r'^supabase/migrations/(\d{3})_[A-Za-z0-9_]+\.sql$')
RE_ID = re.compile(r'^[A-Za-z0-9_.-]{1,16}$')
RE_MUT = re.compile(r'^[a-z0-9_]{1,60}$')
RE_CLAVE_P2 = re.compile(r'^[a-z0-9_]{1,48}$')
RE_RESUMEN = re.compile(r'^RESUMEN (\d{1,5})/(\d{1,5})(?: |$)')
CONFIRMAN = ('COMMIT', 'PREPARE TRANSACTION', 'COMMIT PREPARED', 'ROLLBACK PREPARED')


# ═════════════════════════════════════════ filtro de salida ═════════════════════════════════════════
def id_de_caso(caso: str) -> str:
    """Id corto del caso (convención de 211/212: primera palabra; «C C4 …» → C4)."""
    p = (caso or '').split(' ')
    return p[1] if p[0] == 'C' and len(p) > 1 else p[0]


def filtrar_bateria(filas: list[list[str | None]], publicables: set[str]) -> dict:
    """
    De las filas de la batería (n, ok|FALLA, caso, detalle) saca solo ok/FALLA por id y el RESUMEN. Un id sale con su
    nombre SOLO si está en `publicables` (los que declara --lista); el resto se cuenta, no se nombra.
    El nombre largo del caso y `detalle` (sqlerrm) no salen nunca.
    """
    casos: dict[str, bool] = {}
    otros_caen = 0
    resumen = None
    for f in filas:
        if len(f) == 1 and f[0]:
            m = RE_RESUMEN.match(f[0])
            if m:
                resumen = (int(m.group(1)), int(m.group(2)))
            continue
        if len(f) >= 3 and f[0] and f[0].isdigit() and (f[1] or '').strip() in ('ok', 'FALLA'):
            ok = (f[1] or '').strip() == 'ok'
            k = id_de_caso(f[2] or '')
            if k in publicables:
                casos[k] = casos.get(k, True) and ok
            elif not ok:
                otros_caen += 1
    return {'casos': casos, 'otros_caen': otros_caen, 'resumen': resumen}


def numeros_p2(mensaje: str | None, claves: set[str]) -> dict | None:
    """Del mensaje del ERROR JSON de --medir saca SOLO números de antes_ms/despues_ms cuyas claves están en METAS."""
    if not mensaje:
        return None
    try:
        j = json.loads(mensaje)
    except ValueError:
        return None
    out: dict[str, dict[str, float]] = {'antes': {}, 'despues': {}}
    for lado, clave in (('antes', 'antes_ms'), ('despues', 'despues_ms')):
        d = j.get(clave) if isinstance(j, dict) else None
        if isinstance(d, dict):
            for k, v in d.items():
                if k in claves and isinstance(v, (int, float)) and not isinstance(v, bool):
                    out[lado][k] = round(float(v), 1)
    return out if out['despues'] else None


# ═════════════════════════════════════════ detectar y preparar ═════════════════════════════════════════
def git(pr_dir: str, *args: str) -> str:
    return subprocess.run(['git', '-C', pr_dir, *args], check=True, text=True, capture_output=True).stdout


def detectar(pr_dir: str, base: str, sha: str) -> list[dict]:
    mb = git(pr_dir, 'merge-base', base, sha).strip()
    nuevos = git(pr_dir, 'diff', '--name-only', '--diff-filter=A', mb, sha, '--', 'supabase/migrations/').split()
    out = []
    for f in sorted(nuevos):
        m = RE_MIG.match(f)
        if not m:
            continue
        num = m.group(1)
        script = f'scripts/sql/{num}_pruebas.py'
        tiene = subprocess.run(['git', '-C', pr_dir, 'cat-file', '-e', f'{sha}:{script}'], capture_output=True).returncode == 0
        out.append({'num': num, 'archivo': f, 'script': script if tiene else None})
    return out


def leer_metas(fuente: str) -> dict:
    """METAS = {'clave': {'max_ms': N, 'max_x': 1.2}} a nivel de módulo, leída con ast (sin ejecutar el script)."""
    try:
        arbol = ast.parse(fuente)
    except SyntaxError:
        return {}
    for nodo in arbol.body:
        if isinstance(nodo, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'METAS' for t in nodo.targets):
            try:
                v = ast.literal_eval(nodo.value)
            except ValueError:
                return {}
            metas = {}
            if isinstance(v, dict):
                for k, m in v.items():
                    if isinstance(k, str) and RE_CLAVE_P2.match(k) and isinstance(m, dict) and isinstance(m.get('max_ms'), (int, float)):
                        x = m.get('max_x')
                        metas[k] = {'max_ms': float(m['max_ms']), 'max_x': float(x) if isinstance(x, (int, float)) else None}
            return metas
    return {}


def correr_script(script: Path, args: list[str], como: str | None) -> tuple[int, str]:
    """El script del PR corre con el entorno VACÍO (sin GITHUB_TOKEN ni nada del runner) y, en el CI, como otro usuario sin sudo."""
    try:
        r = como_usuario(como, ['python3', '-I', str(script), *args], {'HOME': '/tmp', 'PYTHONDONTWRITEBYTECODE': '1'},
                         timeout=TIMEOUT_SCRIPT, cwd='/tmp')
    except subprocess.TimeoutExpired:
        return 124, ''
    return r.returncode, r.stdout


def preparar(pr_dir: str, base: str, sha: str, trabajo: str, como: str | None) -> dict:
    head = git(pr_dir, 'rev-parse', 'HEAD').strip()
    if head != sha:
        sys.exit(f'preparar: el árbol del PR está en {head[:8]}, no en {sha[:8]}')
    t = Path(trabajo)
    t.mkdir(parents=True, exist_ok=True)
    plan: dict = {'sha': sha, 'migraciones': []}
    for mig in detectar(pr_dir, base, sha):
        item: dict = {'num': mig['num'], 'archivo': mig['archivo'], 'script': mig['script'], 'errores': []}
        plan['migraciones'].append(item)
        if not mig['script']:
            item['errores'].append('sin scripts/sql/NNN_pruebas.py')
            continue
        script = Path(pr_dir) / mig['script']
        d = t / mig['num']
        (d / 'mut').mkdir(parents=True, exist_ok=True)
        item['metas'] = leer_metas(script.read_text())
        rc, sql = correr_script(script, ['--armar', '--local'], como)
        if rc != 0 or not sql.strip():
            item['errores'].append('--armar no dio SQL')
        else:
            (d / 'armar.sql').write_text(sql)
        rc, lista = correr_script(script, ['--lista'], como)
        muts: dict[str, list[str]] = {}
        if rc == 0:
            for linea in lista.splitlines():
                m = re.match(r'^([a-z0-9_]+): caen (.*)$', linea)
                if m and RE_MUT.match(m.group(1)):
                    ids = [x.strip() for x in m.group(2).split(',') if x.strip()]
                    if ids and all(RE_ID.match(x) for x in ids):
                        muts[m.group(1)] = ids
        if not muts:
            item['errores'].append('--lista no dio mutaciones')
        item['mutaciones'] = muts
        for nombre in muts:
            rc, sql = correr_script(script, ['--mutar', nombre, '--armar', '--local'], como)
            if rc == 0 and sql.strip():
                (d / 'mut' / f'{nombre}.sql').write_text(sql)
        rc, sql = correr_script(script, ['--medir', '--local'], como)
        if rc == 0 and re.search(r'^do \$', sql, flags=re.M | re.I):
            (d / 'medir.sql').write_text(sql)   # sin --medir (o sin semilla): la P2 sale «sin medir», no en rojo
    (t / 'plan.json').write_text(json.dumps(plan, ensure_ascii=False, indent=1))
    return plan



# ═════════════════════════════════════ Postgres descartable y bases ═════════════════════════════════════
def como_usuario(como: str | None, cmd: list[str], env: dict[str, str], **kw) -> subprocess.CompletedProcess:
    """Corre `cmd` con SOLO `env` (más PATH y LANG) y, si se pide, como otro usuario del sistema (sin sudo)."""
    base = ['env', '-i', 'PATH=/usr/bin:/bin', 'LANG=C.UTF-8', *[f'{k}={v}' for k, v in env.items()], *cmd]
    return subprocess.run((['sudo', '-n', '-u', como, '--'] + base) if como else base, text=True, capture_output=True, **kw)


def levantar_pg(directorio: str, como: str | None, binarios: str) -> None:
    d = Path(directorio)
    if d.exists():
        sys.exit(f'levantar-pg: {d} ya existe')
    d.mkdir(mode=0o755)
    if como:
        subprocess.run(['sudo', '-n', 'chown', como, str(d)], check=True)
    pw = d / 'clave'
    r = como_usuario(como, ['sh', '-c', f'umask 077; printf %s "$CLAVE" > {pw}'], {'CLAVE': PG_CLAVE})
    datos = d / 'datos'
    pasos = [
        [f'{binarios}/initdb', '-D', str(datos), '-U', PG_USUARIO, '-A', 'scram-sha-256', f'--pwfile={pw}', '--no-sync'],
        ['openssl', 'req', '-new', '-x509', '-days', '1', '-nodes', '-subj', '/CN=localhost',
         '-out', str(datos / 'server.crt'), '-keyout', str(datos / 'server.key')],
        ['chmod', '600', str(datos / 'server.key')],
        ['sh', '-c', f"printf \"ssl = on\\nport = {PG_PUERTO}\\nlisten_addresses = '{PG_HOST}'\\nunix_socket_directories = '{d}'\\n"
                     f"fsync = off\\nsynchronous_commit = off\\nfull_page_writes = off\\n\" >> {datos}/postgresql.conf && "
                     f"printf \"hostssl all all {PG_HOST}/32 scram-sha-256\\n\" > {datos}/pg_hba.conf"],
        [f'{binarios}/pg_ctl', '-D', str(datos), '-l', str(d / 'log'), '-w', 'start'],
    ]
    for p in pasos:
        r = como_usuario(como, p, {})
        if r.returncode != 0:
            sys.exit(f'levantar-pg: falló {Path(p[0]).name}')
    print(f'levantar-pg: Postgres local en {PG_HOST}:{PG_PUERTO} (TLS, SCRAM), datos en {datos}')


def armar_bases(pr_dir: str, trabajo: str, como: str | None) -> None:
    """Una base por migración nueva: shim + migraciones del árbol del PR con número < NNN (script de main)."""
    plan = json.loads((Path(trabajo) / 'plan.json').read_text())
    script = CONFIABLE / 'scripts/sql/local_armar_base.sh'
    env = {'PGHOST': PG_HOST, 'PGPORT': str(PG_PUERTO), 'PGUSER': PG_USUARIO, 'PGPASSWORD': PG_CLAVE, 'PGSSLMODE': 'require'}
    for mig in plan['migraciones']:
        n = int(mig['num'])
        r = como_usuario(como, ['bash', str(script), f'bateria_{mig["num"]}', pr_dir], {**env, 'HASTA': str(n - 1)}, timeout=900)
        avisos = sum(1 for linea in r.stdout.splitlines() if linea.startswith('!! '))
        mig['base'] = {'armada': r.returncode == 0 and f'armada bateria_{mig["num"]}' in r.stdout, 'migraciones_con_aviso': avisos}
        print(f'armar-bases: {mig["num"]} · base hasta {n - 1:03d} · armada {mig["base"]["armada"]} · migraciones con aviso {avisos}')
    (Path(trabajo) / 'plan.json').write_text(json.dumps(plan, ensure_ascii=False, indent=1))


# ═════════════════════════════════════════════ correr ═════════════════════════════════════════════
def conectar(base: str) -> pg_simple.Conexion:
    return pg_simple.Conexion(PG_HOST, int(os.environ.get('BATERIA_PG_PUERTO', PG_PUERTO)), PG_USUARIO, PG_CLAVE, base,
                              'require', TIMEOUT_SQL)


def correr_del_pr(base: str, sql: str) -> dict:
    """
    SQL del PR en una conexión NUEVA, después de un `begin` propio (un `DO … commit` adentro falla). El texto va tal cual.
    Devuelve filas, si hubo error (sin su texto, salvo el mensaje para la P2) y si algo quedó confirmado según el servidor.
    """
    try:
        c = conectar(base)
    except (OSError, pg_simple.ErrorPg):
        return {'corrio': False, 'motivo': 'no se pudo conectar', 'filas': [], 'mensaje': None, 'confirmo': False}
    try:
        c.consulta('begin')
        r = c.consulta(sql)
    except (OSError, pg_simple.ErrorPg):
        return {'corrio': False, 'motivo': 'se cortó la conexión o el tiempo', 'filas': [], 'mensaje': None, 'confirmo': False}
    finally:
        c.cerrar()
    et = [' '.join(e.split(' ')[:2]) if e.startswith(('PREPARE TRANSACTION', 'COMMIT PREPARED', 'ROLLBACK PREPARED'))
          else e.split(' ')[0] for e in r.etiquetas]
    ult_rb = max((i for i, e in enumerate(et) if e == 'ROLLBACK'), default=None)
    confirmo = any(e in CONFIRMAN for e in et) or (ult_rb is not None and ult_rb != len(et) - 1)
    return {'corrio': r.error is None, 'motivo': None if r.error is None else 'error de la base (texto descartado)',
            'filas': r.filas, 'mensaje': (r.error or {}).get('M'), 'confirmo': confirmo}


def ms(x: float | None) -> str:
    return '—' if x is None else (f'{x:,.0f}'.replace(',', '.') if x >= 100 else f'{x:.1f}'.replace('.', ','))


def correr(trabajo: str, sha: str, pr: str, salida: str) -> int:
    filas: list[tuple[str, str, str]] = []   # (chequeo, resultado, ok: ✓ / ✗ / —)
    rojo = False

    def fin(codigo: int, veredicto: str) -> int:
        md = [f'### Batería del PR #{pr} · `{sha}`', '', f'**{veredicto}**', '',
              '| Chequeo | Resultado | OK |', '|---|---|---|']
        md += [f'| {a} | {b} | {c} |' for a, b, c in filas]
        md += ['', '_Postgres 16 descartable en el runner, armado con las migraciones del repo y semilla FICTICIA: no es staging. '
               '**La P2 de esta tabla es sintética; la P2 real en staging la corre la sesión de CC del dueño antes de la firma.** '
               'Solo agregados: ids de caso que declara `--lista`, conteos y ms de las claves de `METAS`._']
        Path(salida).write_text('\n'.join(md) + '\n')
        print('\n'.join(md))
        return codigo

    if os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('GITHUB_REF') != 'refs/heads/main':
        filas.append(('Origen', 'la corrida no es desde refs/heads/main: no se corre nada', '✗'))
        return fin(2, 'NO CORRIÓ')
    plan = json.loads((Path(trabajo) / 'plan.json').read_text())
    if plan.get('sha') != sha:
        filas.append(('Plan', 'el SQL preparado no es de este SHA', '✗'))
        return fin(2, 'NO CORRIÓ')
    if not plan['migraciones']:
        filas.append(('Migraciones', 'el PR no trae migraciones nuevas: nada que correr', '—'))

    for mig in plan['migraciones']:
        num = mig['num']
        d = Path(trabajo) / num
        base = f'bateria_{num}'
        muts: dict[str, list[str]] = mig.get('mutaciones', {})
        publicables = {x for ids in muts.values() for x in ids if RE_ID.match(x)}
        tocada = False
        for e in mig.get('errores', []):
            filas.append((f'{num} · preparar', e, '✗'))
            rojo = True
        b = mig.get('base') or {}
        if not b.get('armada'):
            filas.append((f'{num} · base', 'no se pudo armar la base descartable', '✗'))
            rojo = True
            continue
        filas.append((f'{num} · base', f'migraciones hasta {int(num) - 1:03d} (con aviso, como en local: {b.get("migraciones_con_aviso", 0)})', '✓'))

        def bateria(sql: str) -> dict:
            nonlocal tocada
            r = correr_del_pr(base, sql)
            tocada |= r['confirmo']
            f = filtrar_bateria(r['filas'], publicables)
            f['corrio'] = r['corrio'] and f['resumen'] is not None
            f['motivo'] = r['motivo'] or (None if f['resumen'] else 'sin RESUMEN')
            return f

        if (d / 'armar.sql').exists():
            r = bateria((d / 'armar.sql').read_text())
            if r['corrio']:
                ok_n, tot = r['resumen']
                caidos = sorted(k for k, v in r['casos'].items() if not v)
                bien = ok_n == tot and not caidos and not r['otros_caen']
                txt = f'RESUMEN {ok_n}/{tot}' + (f' · caen: {", ".join(caidos)}' if caidos else '') \
                    + (f' · {r["otros_caen"]} caso(s) más que caen (fuera de --lista: no se nombran)' if r['otros_caen'] else '')
                filas.append((f'{num} · batería', txt, '✓' if bien else '✗'))
                rojo |= not bien
            else:
                filas.append((f'{num} · batería', f'no corrió: {r["motivo"]}', '✗'))
                rojo = True
        if muts:
            malas: list[str] = []
            for nombre, esperadas in muts.items():
                f = d / 'mut' / f'{nombre}.sql'
                if not f.exists():
                    malas.append(f'{nombre} (no se armó)')
                    continue
                r = bateria(f.read_text())
                caen = {k for k, v in r['casos'].items() if not v}
                if not r['casos']:
                    malas.append(f'{nombre} (no corrió)')
                elif set(esperadas) - caen:
                    malas.append(f'{nombre} (no cayeron {", ".join(sorted(set(esperadas) - caen))})')
            n_ok = len(muts) - len(malas)
            filas.append((f'{num} · mutaciones', f'{n_ok}/{len(muts)} mordieron' + (f' · no mordieron: {"; ".join(malas)}' if malas else ''),
                          '✓' if not malas else '✗'))
            rojo |= bool(malas)
        metas: dict = mig.get('metas') or {}
        if not (d / 'medir.sql').exists():
            filas.append((f'{num} · P2 sintética', 'sin medir (el script no trae --medir con semilla)', '—'))
        elif not metas:
            filas.append((f'{num} · P2 sintética', 'sin medir: el script no declara METAS', '—'))
        else:
            sql = (d / 'medir.sql').read_text()
            corridas: list[dict] = []
            for _ in range(CORRIDAS_P2):
                r = correr_del_pr(base, sql)
                tocada |= r['confirmo']
                x = numeros_p2(r['mensaje'], set(metas))
                if x:
                    corridas.append(x)
            if len(corridas) < CORRIDAS_P2:
                filas.append((f'{num} · P2 sintética', f'{len(corridas)}/{CORRIDAS_P2} corridas dieron números (texto de la base descartado)', '✗'))
                rojo = True
            else:
                med = {lado: {k: statistics.median(c[lado][k] for c in corridas if k in c[lado])
                              for k in set().union(*(c[lado] for c in corridas))} for lado in ('antes', 'despues')}
                for k in sorted(metas):
                    m = metas[k]
                    a, dsp = med['antes'].get(k), med['despues'].get(k)
                    techo = f'< {ms(m["max_ms"])} ms' + (f' y ≤ {m["max_x"]:g}× el antes'.replace('.', ',') if m['max_x'] else '')
                    if dsp is None:
                        filas.append((f'{num} · P2 sintética `{k}`', f'sin medición · meta {techo}', '✗'))
                        rojo = True
                        continue
                    # la meta relativa no se juzga con un «antes» < PISO_RELATIVO_MS: a esa escala el ruido de la máquina la domina
                    ruido = bool(m['max_x']) and a is not None and a < PISO_RELATIVO_MS
                    cumple = dsp < m['max_ms'] and (not m['max_x'] or a is None or ruido or dsp <= a * m['max_x'])
                    nota = f' (el × no se juzga: antes < {PISO_RELATIVO_MS} ms)' if ruido else ''
                    filas.append((f'{num} · P2 sintética `{k}`', f'{ms(a)} → {ms(dsp)} ms (mediana de {CORRIDAS_P2}) · meta {techo}{nota}',
                                  '✓' if cumple else '✗'))
                    rojo |= not cumple
        if tocada:
            filas.append((f'{num} · transacción', '**ALERTA: el servidor confirmó algo (COMMIT o sentencias después del ROLLBACK): '
                          'la base descartable quedó tocada y los resultados siguientes no valen**', '✗'))
            rojo = True

    filas.append(('SHA corrido', f'`{sha}`', '✓'))
    return fin(1 if rojo else 0, 'ROJO' if rojo else 'VERDE')


# ═════════════════════════════════════════════ CLI ═════════════════════════════════════════════
def arg(a: list[str], k: str, defecto: str | None = None) -> str:
    if k in a:
        return a[a.index(k) + 1]
    if defecto is None:
        sys.exit(f'falta {k}\n{__doc__}')
    return defecto


def main(a: list[str]) -> int:
    if not a:
        sys.exit(__doc__)
    cmd = a[0]
    como = arg(a, '--como', '') or None
    if cmd == 'filtrar-bateria':
        filas = [linea.split('\t') for linea in sys.stdin.read().splitlines()]
        print(json.dumps(filtrar_bateria(filas, set(filter(None, arg(a, '--ids', '').split(','))))))
        return 0
    if cmd == 'detectar':
        print(json.dumps(detectar(arg(a, '--pr-dir'), arg(a, '--base'), arg(a, '--sha'))))
        return 0
    if cmd == 'levantar-pg':
        levantar_pg(arg(a, '--dir'), como, arg(a, '--bin', '/usr/lib/postgresql/16/bin'))
        return 0
    if cmd == 'preparar':
        plan = preparar(arg(a, '--pr-dir'), arg(a, '--base'), arg(a, '--sha'), arg(a, '--trabajo'), como)
        for m in plan['migraciones']:
            print(f'preparar: {m["num"]} · mutaciones {len(m.get("mutaciones", {}))} · metas {len(m.get("metas", {}))} · '
                  f'errores {len(m["errores"])}')
        return 0
    if cmd == 'armar-bases':
        armar_bases(arg(a, '--pr-dir'), arg(a, '--trabajo'), como)
        return 0
    if cmd == 'correr':
        sha = arg(a, '--sha')
        if not re.fullmatch(r'[0-9a-f]{40}', sha) or not re.fullmatch(r'\d{1,6}', arg(a, '--pr')):
            sys.exit('correr: SHA o PR con formato inválido')
        return correr(arg(a, '--trabajo'), sha, arg(a, '--pr'), arg(a, '--salida'))
    sys.exit(__doc__)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
