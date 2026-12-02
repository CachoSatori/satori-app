#!/usr/bin/env python3
"""
Runner de batería y P2 en STAGING (spec: docs/specs/SPEC-runner-bateria-staging.md). Lo usa
.github/workflows/bateria-staging.yml; los logs de Actions de este repo son PÚBLICOS y staging NO está anonimizado (#324):
de acá solo salen agregados (conteos, ok/FALLA por id de caso, ms). Nunca filas ni mensajes de la base.

  detectar  --pr-dir D --base REF --sha SHA                     migraciones nuevas del PR y su scripts/sql/NNN_pruebas.py (JSON)
  preparar  --pr-dir D --base REF --sha SHA --trabajo T [--como USUARIO]
            SIN secreto: corre el NNN_pruebas.py del PR (--armar, --lista, --mutar X --armar, --medir) como otro usuario
            del sistema y con el entorno vacío, y deja el SQL en T. Lee METAS del script sin ejecutarlo (ast).
  correr    --trabajo T --sha SHA --pr N --salida MD
            CON STAGING_DB_URL (único secreto): máscaras → URL de staging → system_identifier → ledger → batería,
            mutaciones, P2 ×3 → ledger otra vez. Escribe UNA tabla en MD. exit 0 = verde · 1 = rojo · 2 = no corrió.
  filtrar-bateria  (stdin → JSON)   el filtro de salida solo, para las pruebas.
  revisar-sql      (stdin → JSON)   la guarda de estructura del SQL sola, para las pruebas.

Solo biblioteca estándar. Nada de esto corre contra PROD (yiczgdti…): la URL y el system_identifier lo frenan antes.
"""
from __future__ import annotations

import ast
import json
import os
import re
import statistics
import subprocess
import sys
import urllib.parse
from pathlib import Path

STAGING_REF = 'hwiatgicyyqyezqwldia'
PROD_REF = 'yiczgdti'
STAGING_SYSID = '7642734024280108049'
CORRIDAS_P2 = 3
TIMEOUT_PSQL = int(os.environ.get('BATERIA_TIMEOUT_PSQL', '600'))
TIMEOUT_SCRIPT = 180

RE_MIG = re.compile(r'^supabase/migrations/(\d{3})_[A-Za-z0-9_]+\.sql$')
RE_ID = re.compile(r'^[A-Za-z0-9_.-]{1,16}$')
RE_MUT = re.compile(r'^[a-z0-9_]{1,60}$')
RE_CLAVE_P2 = re.compile(r'^[a-z0-9_]{1,48}$')
# Lista blanca de la salida de psql (-At -F '\t'): «n<TAB>ok|FALLA<TAB>caso…» y «RESUMEN x/y …». Todo lo demás se descarta.
RE_FILA = re.compile(r'^(\d{1,4})\t(ok|FALLA) *\t([^\t]*)')
RE_RESUMEN = re.compile(r'^RESUMEN (\d{1,5})/(\d{1,5})(?: |$)')


# ═════════════════════════════════════════ filtro de salida ═════════════════════════════════════════
def id_de_caso(caso: str, n: str) -> str:
    """Id corto del caso (convención de 211/212: primera palabra; «C C4 …» → C4). Si no calza la lista blanca: #n."""
    p = caso.split(' ')
    cand = p[1] if p[0] == 'C' and len(p) > 1 else p[0]
    return cand if RE_ID.match(cand) else f'#{n}'


def filtrar_bateria(stdout: str) -> dict:
    """Solo ids, ok/FALLA y el RESUMEN. El nombre largo del caso y la columna `detalle` (sqlerrm) no salen nunca."""
    casos: dict[str, bool] = {}
    resumen = None
    for linea in stdout.splitlines():
        m = RE_FILA.match(linea)
        if m:
            k = id_de_caso(m.group(3), m.group(1))
            casos[k] = casos.get(k, True) and m.group(2) == 'ok'
            continue
        m = RE_RESUMEN.match(linea)
        if m:
            resumen = (int(m.group(1)), int(m.group(2)))
    return {'casos': casos, 'resumen': resumen}


def numeros_p2(stderr: str) -> dict | None:
    """Del ERROR JSON de --medir saca SOLO números de antes_ms/despues_ms con clave de la lista blanca."""
    m = re.search(r'ERROR:\s+(\{.*\})\s*$', stderr, flags=re.M)
    if not m:
        return None
    try:
        j = json.loads(m.group(1))
    except ValueError:
        return None
    out: dict[str, dict[str, float]] = {'antes': {}, 'despues': {}}
    for lado, clave in (('antes', 'antes_ms'), ('despues', 'despues_ms')):
        d = j.get(clave) if isinstance(j, dict) else None
        if isinstance(d, dict):
            for k, v in d.items():
                if isinstance(k, str) and RE_CLAVE_P2.match(k) and isinstance(v, (int, float)) and not isinstance(v, bool):
                    out[lado][k] = round(float(v), 1)
    return out if out['despues'] else None


# ═════════════════════════════════════ guarda de estructura del SQL ═════════════════════════════════════
def revisar_sql(sql: str) -> list[str]:
    """
    Lo que NO puede tener el SQL que se le pasa a psql (vacío = se puede correr):
      · un comando de psql (barra invertida fuera de un literal): `\\!` correría en la máquina que tiene el secreto;
      · algo que confirme: la primera sentencia tiene que ser `begin` y la última `rollback`; en el medio no hay
        commit/end/abort/rollback/begin/start/prepare transaction.
    Lexer al estilo de psql: '…' ('' adentro), E'…' (\\ escapa), "…", $tag$…$tag$, -- y /* */ anidados.
    """
    problemas: list[str] = []
    sentencias: list[str] = []
    actual: list[str] = []
    i, n, linea = 0, len(sql), 1

    def cerrar() -> None:
        t = ' '.join(''.join(actual).split()).lower()
        if t:
            sentencias.append(t)
        actual.clear()

    while i < n:
        c = sql[i]
        if c == '\n':
            linea += 1
        if sql.startswith('--', i):
            j = sql.find('\n', i)
            i = n if j < 0 else j
            continue
        if sql.startswith('/*', i):
            prof, i = 1, i + 2
            while i < n and prof:
                if sql.startswith('/*', i):
                    prof, i = prof + 1, i + 2
                elif sql.startswith('*/', i):
                    prof, i = prof - 1, i + 2
                else:
                    linea += sql[i] == '\n'
                    i += 1
            if prof:
                problemas.append('comentario /* sin cerrar')
            actual.append(' ')
            continue
        if c == "'":
            esc = i > 0 and sql[i - 1] in 'eE' and (i < 2 or not (sql[i - 2].isalnum() or sql[i - 2] == '_'))
            i += 1
            while i < n:
                if esc and sql[i] == '\\':
                    i += 2
                    continue
                if sql[i] == "'":
                    if sql.startswith("''", i):
                        i += 2
                        continue
                    break
                linea += sql[i] == '\n'
                i += 1
            if i >= n:
                problemas.append('literal \'…\' sin cerrar')
            i += 1
            actual.append(' L ')
            continue
        if c == '"':
            i += 1
            while i < n and not (sql[i] == '"' and not sql.startswith('""', i)):
                i += 2 if sql.startswith('""', i) else 1
            if i >= n:
                problemas.append('identificador "…" sin cerrar')
            i += 1
            actual.append(' I ')
            continue
        if c == '$' and (i == 0 or not (sql[i - 1].isalnum() or sql[i - 1] == '_')):
            m = re.compile(r'\$([A-Za-z_][A-Za-z0-9_]*)?\$').match(sql, i)
            if m:
                fin = sql.find(m.group(0), m.end())
                if fin < 0:
                    problemas.append(f'cuerpo {m.group(0)} sin cerrar')
                    break
                linea += sql.count('\n', i, fin)
                i = fin + len(m.group(0))
                actual.append(' D ')
                continue
        if c == '\\':
            problemas.append(f'comando de psql (barra invertida) en la línea {linea}')
            i += 1
            continue
        if c == ';':
            cerrar()
            i += 1
            continue
        actual.append(c)
        i += 1
    cerrar()

    def tipo(s: str) -> str:
        w = s.split(' ')
        if w[0] in ('begin', 'start'):
            return 'abre'
        if w[0] in ('rollback', 'abort') and not (len(w) > 1 and w[1] in ('to', 'prepared')):
            return 'descarta'
        if w[0] in ('commit', 'end') or (w[0] == 'prepare' and len(w) > 1 and w[1] == 'transaction') \
                or (w[0] == 'rollback' and len(w) > 1 and w[1] == 'prepared'):
            return 'confirma'
        return ''

    if not sentencias:
        problemas.append('SQL vacío')
        return problemas
    if tipo(sentencias[0]) != 'abre':
        problemas.append('la primera sentencia no es begin')
    if tipo(sentencias[-1]) != 'descarta':
        problemas.append('la última sentencia no es rollback')
    for s in sentencias[1:-1]:
        t = tipo(s)
        if t:
            problemas.append(f'sentencia de transacción en el medio ({s.split(" ")[0]})')
    for s in sentencias:
        if tipo(s) == 'confirma' and f'sentencia de transacción en el medio ({s.split(" ")[0]})' not in problemas:
            problemas.append(f'sentencia que confirma ({s.split(" ")[0]})')
    return problemas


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
    """El script del PR corre con el entorno VACÍO (sin STAGING_DB_URL ni GITHUB_TOKEN) y, en el CI, como otro usuario."""
    base = ['env', '-i', 'PATH=/usr/bin:/bin', 'HOME=/tmp', 'LANG=C.UTF-8', 'PYTHONDONTWRITEBYTECODE=1',
            'python3', '-I', str(script), *args]
    cmd = (['sudo', '-n', '-u', como, '--'] + base) if como else base
    try:
        r = subprocess.run(cmd, text=True, capture_output=True, timeout=TIMEOUT_SCRIPT, cwd='/tmp')
    except subprocess.TimeoutExpired:
        return 124, ''
    return r.returncode, r.stdout


def preparar(pr_dir: str, base: str, sha: str, trabajo: str, como: str | None) -> dict:
    if 'STAGING_DB_URL' in os.environ:
        sys.exit('preparar: STAGING_DB_URL está en el entorno; este paso corre código del PR y va SIN secreto')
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
        rc, sql = correr_script(script, ['--armar'], como)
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
            rc, sql = correr_script(script, ['--mutar', nombre, '--armar'], como)
            if rc == 0 and sql.strip():
                (d / 'mut' / f'{nombre}.sql').write_text(sql)
        rc, sql = correr_script(script, ['--medir'], como)
        if rc == 0 and sql.strip():
            (d / 'medir.sql').write_text(sql)
        else:
            item['errores'].append('--medir no dio SQL')
    (t / 'plan.json').write_text(json.dumps(plan, ensure_ascii=False, indent=1))
    return plan


# ═════════════════════════════════════════════ correr ═════════════════════════════════════════════
class Base:
    """psql con la conexión por variables PG* (nunca en la línea de comando, que se ve en /proc) y la salida filtrada."""

    def __init__(self, url: str):
        u = urllib.parse.urlsplit(url)
        q = dict(urllib.parse.parse_qsl(u.query))
        self.partes = [p for p in (url, u.hostname or '', urllib.parse.unquote(u.username or ''),
                                   urllib.parse.unquote(u.password or '')) if p]
        self.host = (u.hostname or '').lower()
        self.usuario = urllib.parse.unquote(u.username or '').lower()
        self.env = {
            'PATH': os.environ.get('PATH', '/usr/bin:/bin'), 'LANG': 'C.UTF-8',
            'PGHOST': u.hostname or '', 'PGPORT': str(u.port or 5432), 'PGUSER': urllib.parse.unquote(u.username or ''),
            'PGPASSWORD': urllib.parse.unquote(u.password or ''), 'PGDATABASE': (u.path or '/postgres').lstrip('/') or 'postgres',
            'PGSSLMODE': q.get('sslmode', 'require'), 'PGAPPNAME': 'bateria-staging', 'PGCONNECT_TIMEOUT': '15',
        }

    def mascaras(self) -> list[str]:
        """URL entera, host (y su primera etiqueta), usuario (y lo que va después del punto del pooler) y clave."""
        out: list[str] = []
        for p in self.partes:
            for t in (p, *p.split('.')):
                if len(t) >= 4 and t not in out and t.lower() not in ('postgres', 'supabase', 'pooler', 'com'):
                    out.append(t)
        return out

    def psql(self, sql: str) -> tuple[int, str, str]:
        try:
            r = subprocess.run(['psql', '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
                               input=sql, text=True, capture_output=True, env=self.env, timeout=TIMEOUT_PSQL)
        except subprocess.TimeoutExpired:
            return 124, '', ''
        return r.returncode, r.stdout, r.stderr

    def uno(self, sql: str, patron: str) -> str | None:
        rc, out, _ = self.psql(sql)
        lineas = [x for x in out.splitlines() if x.strip()]
        return lineas[-1] if rc == 0 and lineas and re.fullmatch(patron, lineas[-1]) else None


def url_de_staging(url: str) -> str | None:
    """None = es staging. Si no, el motivo (sin repetir la URL)."""
    u = urllib.parse.urlsplit(url)
    if u.scheme not in ('postgres', 'postgresql') or not u.hostname:
        return 'STAGING_DB_URL no es una URL postgres:// válida'
    if PROD_REF in url.lower():
        return 'la URL apunta a PROD (yiczgdti…): no se corre nada'
    if STAGING_REF not in (u.hostname or '').lower() and STAGING_REF not in urllib.parse.unquote(u.username or '').lower():
        return 'la URL no es la de staging (hwiatgic… ni en el host ni en el usuario)'
    return None


LEDGER_SQL = ("begin read only;\nselect coalesce(max(version)::text, '-') || ' ' || count(*) "
              "from supabase_migrations.schema_migrations;\nrollback;\n")
SYSID_SQL = 'begin read only;\nselect system_identifier::text from pg_control_system();\nrollback;\n'


def correr_bateria(db: Base, sql: str) -> dict:
    prob = revisar_sql(sql)
    if prob:
        return {'corrio': False, 'motivo': 'SQL rechazado por la guarda: ' + '; '.join(sorted(set(prob)))[:200], 'casos': {}, 'resumen': None}
    rc, out, _err = db.psql(sql)   # stderr se descarta: trae mensajes de la base
    f = filtrar_bateria(out)
    f['corrio'] = rc == 0 and f['resumen'] is not None
    f['motivo'] = None if f['corrio'] else ('se cortó por tiempo' if rc == 124 else 'error de la base (texto descartado)')
    return f


def ms(x: float | None) -> str:
    return '—' if x is None else (f'{x:,.0f}'.replace(',', '.') if x >= 100 else f'{x:.1f}'.replace('.', ','))


def correr(trabajo: str, sha: str, pr: str, salida: str) -> int:
    url = os.environ.get('STAGING_DB_URL', '')
    filas: list[tuple[str, str, str]] = []   # (chequeo, resultado, ok: ✓ / ✗ / —)
    rojo = False

    def fin(codigo: int, veredicto: str) -> int:
        md = [f'### Batería en staging · PR #{pr} · `{sha}`', '', f'**{veredicto}**', '',
              '| Chequeo | Resultado | OK |', '|---|---|---|']
        md += [f'| {a} | {b} | {c} |' for a, b, c in filas]
        md += ['', '_Solo agregados (ids de caso, conteos, ms). Ninguna fila ni mensaje de la base sale de staging. '
               'El dueño firma sobre el SHA de arriba._']
        Path(salida).write_text('\n'.join(md) + '\n')
        print('\n'.join(md))
        return codigo

    if not url:
        filas.append(('Secreto', 'falta STAGING_DB_URL en el environment «staging»', '✗'))
        return fin(2, 'NO CORRIÓ')
    db = Base(url)
    for trozo in db.mascaras():               # antes de cualquier otra salida
        print(f'::add-mask::{trozo}', flush=True)
    motivo = url_de_staging(url)
    if motivo:
        filas.append(('Base', motivo, '✗'))
        return fin(2, 'NO CORRIÓ')
    sysid = db.uno(SYSID_SQL, r'\d{1,20}')
    if sysid != STAGING_SYSID:
        filas.append(('Base', 'system_identifier no es el de staging (o no se pudo leer): no se corrió nada', '✗'))
        return fin(2, 'NO CORRIÓ')
    filas.append(('Base', 'staging (system_identifier verificado)', '✓'))
    ledger_antes = db.uno(LEDGER_SQL, r'[0-9-]{1,20} \d{1,6}')
    if ledger_antes is None:
        filas.append(('Ledger antes', 'no se pudo leer: no se corrió nada', '✗'))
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
        for e in mig.get('errores', []):
            filas.append((f'{num} · preparar', e, '✗'))
            rojo = True
        # batería
        if (d / 'armar.sql').exists():
            r = correr_bateria(db, (d / 'armar.sql').read_text())
            if r['corrio']:
                ok_n, tot = r['resumen']
                caidos = sorted(k for k, v in r['casos'].items() if not v)
                bien = ok_n == tot and not caidos and r['casos']
                txt = f'RESUMEN {ok_n}/{tot}' + (f' · caen: {", ".join(caidos)}' if caidos else '')
                filas.append((f'{num} · batería', txt, '✓' if bien else '✗'))
                rojo |= not bien
            else:
                filas.append((f'{num} · batería', f'no corrió: {r["motivo"]}', '✗'))
                rojo = True
        # mutaciones
        muts: dict[str, list[str]] = mig.get('mutaciones', {})
        if muts:
            malas: list[str] = []
            for nombre, esperadas in muts.items():
                f = d / 'mut' / f'{nombre}.sql'
                if not f.exists():
                    malas.append(f'{nombre} (no se armó)')
                    continue
                r = correr_bateria(db, f.read_text())
                caen = {k for k, v in r['casos'].items() if not v}
                if not r['casos']:
                    malas.append(f'{nombre} (no corrió)')
                elif set(esperadas) - caen:
                    malas.append(f'{nombre} (no cayeron {", ".join(sorted(set(esperadas) - caen))})')
            n_ok = len(muts) - len(malas)
            filas.append((f'{num} · mutaciones', f'{n_ok}/{len(muts)} mordieron' + (f' · no mordieron: {"; ".join(malas)}' if malas else ''),
                          '✓' if not malas else '✗'))
            rojo |= bool(malas)
        # P2
        metas: dict = mig.get('metas') or {}
        if (d / 'medir.sql').exists():
            sql = 'begin;\n' + (d / 'medir.sql').read_text() + '\nrollback;\n'
            prob = revisar_sql(sql)
            corridas: list[dict] = []
            if prob:
                filas.append((f'{num} · P2', 'SQL rechazado por la guarda: ' + '; '.join(sorted(set(prob)))[:200], '✗'))
                rojo = True
            else:
                for _ in range(CORRIDAS_P2):
                    _rc, _out, err = db.psql(sql)
                    x = numeros_p2(err)
                    if x:
                        corridas.append(x)
                if len(corridas) < CORRIDAS_P2:
                    filas.append((f'{num} · P2', f'{len(corridas)}/{CORRIDAS_P2} corridas dieron números (texto de la base descartado)', '✗'))
                    rojo = True
            if len(corridas) == CORRIDAS_P2:
                med = {lado: {k: statistics.median(c[lado][k] for c in corridas if k in c[lado])
                              for k in set().union(*(c[lado] for c in corridas))} for lado in ('antes', 'despues')}
                if not metas:
                    filas.append((f'{num} · P2', 'el script no declara METAS: no se puede decir si cumple', '✗'))
                    rojo = True
                for k in sorted(metas):
                    m = metas[k]
                    a, dsp = med['antes'].get(k), med['despues'].get(k)
                    techo = f'< {ms(m["max_ms"])} ms' + (f' y ≤ {m["max_x"]:g}× el antes' if m['max_x'] else '')
                    if dsp is None:
                        filas.append((f'{num} · P2 `{k}`', f'sin medición · meta {techo}', '✗'))
                        rojo = True
                        continue
                    cumple = dsp < m['max_ms'] and (not m['max_x'] or a is None or dsp <= a * m['max_x'])
                    filas.append((f'{num} · P2 `{k}`', f'{ms(a)} → {ms(dsp)} ms (mediana de {CORRIDAS_P2}) · meta {techo}', '✓' if cumple else '✗'))
                    rojo |= not cumple
        elif not any('--medir' in e for e in mig.get('errores', [])):
            filas.append((f'{num} · P2', 'sin SQL de medición', '✗'))
            rojo = True

    ledger_despues = db.uno(LEDGER_SQL, r'[0-9-]{1,20} \d{1,6}')
    if ledger_despues != ledger_antes:
        filas.append(('Ledger antes = después', f'{ledger_antes.split(" ")[0]} → {(ledger_despues or "?").split(" ")[0]} · '
                      '**ALERTA: el ledger de staging cambió; avisar al coordinador**', '✗'))
        return fin(1, 'ROJO')
    filas.append(('Ledger antes = después', f'{ledger_antes.split(" ")[0]} = {ledger_despues.split(" ")[0]} '
                  f'({ledger_antes.split(" ")[1]} filas)', '✓'))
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
    if cmd == 'filtrar-bateria':
        print(json.dumps(filtrar_bateria(sys.stdin.read())))
        return 0
    if cmd == 'revisar-sql':
        print(json.dumps(revisar_sql(sys.stdin.read()), ensure_ascii=False))
        return 0
    if cmd == 'detectar':
        print(json.dumps(detectar(arg(a, '--pr-dir'), arg(a, '--base'), arg(a, '--sha'))))
        return 0
    if cmd == 'preparar':
        plan = preparar(arg(a, '--pr-dir'), arg(a, '--base'), arg(a, '--sha'), arg(a, '--trabajo'), arg(a, '--como', '') or None)
        for m in plan['migraciones']:
            print(f'preparar: {m["num"]} · mutaciones {len(m.get("mutaciones", {}))} · metas {len(m.get("metas", {}))} · '
                  f'errores {len(m["errores"])}')
        return 0
    if cmd == 'correr':
        sha = arg(a, '--sha')
        if not re.fullmatch(r'[0-9a-f]{40}', sha) or not re.fullmatch(r'\d{1,6}', arg(a, '--pr')):
            sys.exit('correr: SHA o PR con formato inválido')
        return correr(arg(a, '--trabajo'), sha, arg(a, '--pr'), arg(a, '--salida'))
    sys.exit(__doc__)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
