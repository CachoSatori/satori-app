#!/usr/bin/env python3
"""
Runner de batería y P2 en STAGING (spec: docs/specs/SPEC-runner-bateria-staging.md). Lo usa
.github/workflows/bateria-staging.yml; los logs de Actions de este repo son PÚBLICOS y staging NO está anonimizado (#324):
de acá solo salen agregados (ids de caso que declara --lista, conteos, ok/FALLA, ms de las funciones de METAS).

  detectar  --pr-dir D --base REF --sha SHA                     migraciones nuevas del PR y su scripts/sql/NNN_pruebas.py (JSON)
  preparar  --pr-dir D --base REF --sha SHA --trabajo T [--como USUARIO]
            SIN secreto: corre el NNN_pruebas.py del PR (--armar, --lista, --mutar X --armar, --medir) como otro usuario
            del sistema y con el entorno vacío, y deja el SQL en T. Lee METAS del script sin ejecutarlo (ast).
  correr    --trabajo T --sha SHA --pr N --salida MD
            CON STAGING_DB_URL (único secreto): máscaras → ref de main → URL de staging → system_identifier → rol de
            pruebas → ledger → batería, mutaciones, P2 ×3 → ledger otra vez. Escribe UNA tabla en MD.
            exit 0 = verde · 1 = rojo · 2 = no corrió.
  filtrar-bateria [--ids A,B]  (stdin → JSON)   el filtro de salida solo, para las pruebas.

El SQL del PR NO pasa por psql ni por ningún lexer de este lado: va tal cual al servidor en un mensaje Query del protocolo
(scripts/ci/pg_simple.py), en una conexión nueva por corrida, después de un `begin` propio. Quien decide qué es cada
sentencia es el servidor: sus etiquetas (COMMIT, ROLLBACK…) dicen si algo pudo quedar confirmado.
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pg_simple  # noqa: E402

STAGING_REF = 'hwiatgicyyqyezqwldia'
PROD_REF = 'yiczgdti'
STAGING_SYSID = '7642734024280108049'
ROL_PRUEBAS = 'bateria_pruebas'
CORRIDAS_P2 = 3
TIMEOUT_SQL = int(os.environ.get('BATERIA_TIMEOUT_SQL', '600'))
TIMEOUT_SCRIPT = 180

RE_MIG = re.compile(r'^supabase/migrations/(\d{3})_[A-Za-z0-9_]+\.sql$')
RE_ID = re.compile(r'^[A-Za-z0-9_.-]{1,16}$')
RE_MUT = re.compile(r'^[a-z0-9_]{1,60}$')
RE_CLAVE_P2 = re.compile(r'^[a-z0-9_]{1,48}$')
RE_RESUMEN = re.compile(r'^RESUMEN (\d{1,5})/(\d{1,5})(?: |$)')
# Etiquetas del servidor que confirman o sueltan una transacción preparada: si aparecen, algo pudo quedar en staging.
CONFIRMAN = ('COMMIT', 'PREPARE TRANSACTION', 'COMMIT PREPARED', 'ROLLBACK PREPARED')


# ═════════════════════════════════════════ filtro de salida ═════════════════════════════════════════
def id_de_caso(caso: str) -> str:
    """Id corto del caso (convención de 211/212: primera palabra; «C C4 …» → C4)."""
    p = (caso or '').split(' ')
    return p[1] if p[0] == 'C' and len(p) > 1 else p[0]


def filtrar_bateria(filas: list[list[str | None]], publicables: set[str]) -> dict:
    """
    De las filas de la batería (n, ok|FALLA, caso, detalle) saca solo ok/FALLA por id y el RESUMEN. Un id sale con su
    nombre SOLO si está en `publicables` (los que declara --lista, armado sin secreto); el resto se cuenta, no se nombra.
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
    """Conexión por pg_simple (sin psql). La URL no va a ningún proceso hijo ni a la línea de comando."""

    def __init__(self, url: str):
        u = urllib.parse.urlsplit(url)
        q = dict(urllib.parse.parse_qsl(u.query))
        self.usuario = urllib.parse.unquote(u.username or '')
        self.clave = urllib.parse.unquote(u.password or '')
        self.host = u.hostname or ''
        self.port = u.port or 5432
        self.base = (u.path or '/postgres').lstrip('/') or 'postgres'
        self.sslmode = q.get('sslmode', 'require')
        self.partes = [p for p in (url, self.host, self.usuario, self.clave) if p]

    def mascaras(self) -> list[str]:
        """URL entera, host (y sus etiquetas), usuario (y lo que va después del punto del pooler) y clave."""
        out: list[str] = []
        for p in self.partes:
            for t in (p, *p.split('.')):
                if len(t) >= 4 and t not in out and t.lower() not in ('postgres', 'supabase', 'pooler', 'com'):
                    out.append(t)
        return out

    def conectar(self) -> pg_simple.Conexion:
        return pg_simple.Conexion(self.host, self.port, self.usuario, self.clave, self.base, self.sslmode, TIMEOUT_SQL)

    def uno(self, sql: str, patron: str) -> str | None:
        """Lectura de control (SQL nuestro, no del PR). Última fila, primera columna, si calza el patrón."""
        try:
            c = self.conectar()
        except (OSError, pg_simple.ErrorPg):
            return None
        try:
            r = c.consulta(sql)
        except (OSError, pg_simple.ErrorPg):
            return None
        finally:
            c.cerrar()
        if r.error or not r.filas or r.filas[-1][0] is None:
            return None
        v = r.filas[-1][0]
        return v if re.fullmatch(patron, v) else None

    def correr_del_pr(self, sql: str) -> dict:
        """
        SQL del PR, en una conexión NUEVA: comprueba que la sesión es el rol de pruebas, abre un `begin` propio y manda el
        texto tal cual. Devuelve filas, si hubo error (sin su texto salvo el mensaje para la P2) y si algo pudo quedar
        confirmado según las etiquetas del servidor.
        """
        try:
            c = self.conectar()
        except (OSError, pg_simple.ErrorPg):
            return {'corrio': False, 'motivo': 'no se pudo conectar', 'filas': [], 'mensaje': None, 'confirmo': False}
        try:
            quien = c.consulta('select session_user::text, current_user::text')
            if quien.error or quien.filas != [[ROL_PRUEBAS, ROL_PRUEBAS]]:
                return {'corrio': False, 'motivo': 'la sesión no es el rol de pruebas', 'filas': [], 'mensaje': None, 'confirmo': False}
            c.consulta('begin')
            r = c.consulta(sql)
        except (OSError, pg_simple.ErrorPg):
            return {'corrio': False, 'motivo': 'se cortó la conexión o el tiempo', 'filas': [], 'mensaje': None, 'confirmo': False}
        finally:
            c.cerrar()
        et = [e.split(' ')[0] if not e.startswith(('PREPARE TRANSACTION', 'COMMIT PREPARED', 'ROLLBACK PREPARED')) else
              ' '.join(e.split(' ')[:2]) for e in r.etiquetas]
        ult_rb = max((i for i, e in enumerate(et) if e == 'ROLLBACK'), default=None)
        confirmo = any(e in CONFIRMAN for e in et) or (ult_rb is not None and ult_rb != len(et) - 1)
        return {'corrio': r.error is None, 'motivo': None if r.error is None else 'error de la base (texto descartado)',
                'filas': r.filas, 'mensaje': (r.error or {}).get('M'), 'confirmo': confirmo}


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


LEDGER_SQL = ("begin read only; select coalesce(max(version)::text, '-') || ' ' || count(*) "
              "from supabase_migrations.schema_migrations; rollback;")
SYSID_SQL = 'begin read only; select system_identifier::text from pg_control_system(); rollback;'
# Rol de pruebas (definición en la spec, la aplica aparte la sesión del dueño SOLO en staging). Un «true/false» por chequeo;
# todo tiene que dar true. Red y Vault se miran para el rol y para TODO rol al que puede pasar (set role) o del que hereda.
_ALCANZABLES = "(select a.oid from pg_roles a where pg_has_role(session_user, a.oid, 'member'))"
ROL_CHEQUEOS = [
    ('la sesión es el rol de pruebas', f"session_user::text = '{ROL_PRUEBAS}'"),
    ('sin superusuario, createrole, createdb, replication ni bypassrls',
     'not (r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication or r.rolbypassrls)'),
    ('no es miembro de roles con red, Vault, archivos o dueños',
     "not exists (select 1 from pg_roles a where a.rolname in ('postgres', 'supabase_admin', 'service_role', 'supabase_functions_admin', "
     "'supabase_storage_admin', 'supabase_auth_admin', 'pgsodium_keymaker', 'pgsodium_keyholder', 'pg_read_server_files', "
     "'pg_write_server_files', 'pg_execute_server_program') and pg_has_role(session_user, a.oid, 'member'))"),
    ('sin create en la base (no puede crear extensiones)',
     f"not exists (select 1 from {_ALCANZABLES} x(o) where has_database_privilege(x.o, current_database(), 'create'))"),
    ('sin Vault',
     f"not exists (select 1 from {_ALCANZABLES} x(o), pg_namespace n where n.nspname in ('vault', 'pgsodium') "
     "and has_schema_privilege(x.o, n.oid, 'usage'))"),
    ('sin red (net, http, dblink, postgres_fdw)',
     f"not exists (select 1 from {_ALCANZABLES} x(o), pg_namespace n where n.nspname = 'net' and has_schema_privilege(x.o, n.oid, 'usage')) "
     f"and not exists (select 1 from {_ALCANZABLES} x(o), pg_extension e join pg_depend d on d.refobjid = e.oid and d.deptype = 'e' "
     "join pg_proc p on p.oid = d.objid where e.extname in ('http', 'pg_net', 'dblink', 'postgres_fdw') "
     "and has_function_privilege(x.o, p.oid, 'execute'))"),
]
ROL_SQL = ('begin read only; select ' + ', '.join(f'({q})::text' for _, q in ROL_CHEQUEOS)
           + ' from pg_roles r where r.rolname = session_user; rollback;')


def chequear_rol(db: Base) -> list[str]:
    """Vacío = el rol está bien. Si no, qué falla (nombres de chequeo, nada de la base)."""
    try:
        c = db.conectar()
    except (OSError, pg_simple.ErrorPg):
        return ['no se pudo conectar']
    try:
        r = c.consulta(ROL_SQL)
    except (OSError, pg_simple.ErrorPg):
        return ['no se pudo leer']
    finally:
        c.cerrar()
    if r.error or len(r.filas) != 1:
        return [f'el rol {ROL_PRUEBAS} no existe o no se pudo leer']
    return [n for (n, _), v in zip(ROL_CHEQUEOS, r.filas[0]) if v != 'true']


def ms(x: float | None) -> str:
    return '—' if x is None else (f'{x:,.0f}'.replace(',', '.') if x >= 100 else f'{x:.1f}'.replace('.', ','))


def correr(trabajo: str, sha: str, pr: str, salida: str) -> int:
    url = os.environ.get('STAGING_DB_URL', '')
    filas: list[tuple[str, str, str]] = []   # (chequeo, resultado, ok: ✓ / ✗ / —)
    rojo = False
    alerta = False

    def fin(codigo: int, veredicto: str) -> int:
        md = [f'### Batería en staging · PR #{pr} · `{sha}`', '', f'**{veredicto}**', '',
              '| Chequeo | Resultado | OK |', '|---|---|---|']
        md += [f'| {a} | {b} | {c} |' for a, b, c in filas]
        md += ['', '_Solo agregados: ids de caso que declara `--lista`, conteos y ms de las funciones de `METAS`. Ninguna fila '
               'ni mensaje de la base sale de staging. El dueño firma sobre el SHA de arriba._']
        Path(salida).write_text('\n'.join(md) + '\n')
        print('\n'.join(md))
        return codigo

    if not url:
        filas.append(('Secreto', 'falta STAGING_DB_URL en el environment «staging»', '✗'))
        return fin(2, 'NO CORRIÓ')
    db = Base(url)
    for trozo in db.mascaras():               # antes de cualquier otra salida
        print(f'::add-mask::{trozo}', flush=True)
    if os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('GITHUB_REF') != 'refs/heads/main':
        filas.append(('Origen', 'la corrida no es desde refs/heads/main: no se corre nada', '✗'))
        return fin(2, 'NO CORRIÓ')
    motivo = url_de_staging(url)
    if motivo:
        filas.append(('Base', motivo, '✗'))
        return fin(2, 'NO CORRIÓ')
    sysid = db.uno(SYSID_SQL, r'\d{1,20}')
    if sysid != STAGING_SYSID:
        filas.append(('Base', 'system_identifier no es el de staging (o no se pudo leer): no se corrió nada', '✗'))
        return fin(2, 'NO CORRIÓ')
    filas.append(('Base', 'staging (system_identifier verificado)', '✓'))
    malos = chequear_rol(db)
    if malos:
        filas.append(('Rol de pruebas', f'`{ROL_PRUEBAS}` no cumple: ' + '; '.join(malos) + ' — no se corrió nada', '✗'))
        return fin(2, 'NO CORRIÓ')
    filas.append(('Rol de pruebas', f'`{ROL_PRUEBAS}`: sin red, sin Vault, sin crear extensiones, sin roles de más', '✓'))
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
        muts: dict[str, list[str]] = mig.get('mutaciones', {})
        publicables = {x for ids in muts.values() for x in ids if RE_ID.match(x)}
        for e in mig.get('errores', []):
            filas.append((f'{num} · preparar', e, '✗'))
            rojo = True

        def bateria(sql: str) -> dict:
            nonlocal alerta
            r = db.correr_del_pr(sql)
            alerta |= r['confirmo']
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
        if (d / 'medir.sql').exists():
            sql = (d / 'medir.sql').read_text()
            corridas: list[dict] = []
            for _ in range(CORRIDAS_P2):
                r = db.correr_del_pr(sql)
                alerta |= r['confirmo']
                x = numeros_p2(r['mensaje'], set(metas))
                if x:
                    corridas.append(x)
            if not metas:
                filas.append((f'{num} · P2', 'el script no declara METAS: no se puede decir si cumple', '✗'))
                rojo = True
            elif len(corridas) < CORRIDAS_P2:
                filas.append((f'{num} · P2', f'{len(corridas)}/{CORRIDAS_P2} corridas dieron números (texto de la base descartado)', '✗'))
                rojo = True
            else:
                med = {lado: {k: statistics.median(c[lado][k] for c in corridas if k in c[lado])
                              for k in set().union(*(c[lado] for c in corridas))} for lado in ('antes', 'despues')}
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

    if alerta:
        filas.append(('Transacción', '**ALERTA: el servidor confirmó algo (COMMIT o sentencias después del ROLLBACK): '
                      'pudo quedar algo en staging; avisar al coordinador**', '✗'))
    ledger_despues = db.uno(LEDGER_SQL, r'[0-9-]{1,20} \d{1,6}')
    if ledger_despues != ledger_antes:
        filas.append(('Ledger antes = después', f'{ledger_antes.split(" ")[0]} → {(ledger_despues or "?").split(" ")[0]} · '
                      '**ALERTA: el ledger de staging cambió; avisar al coordinador**', '✗'))
        return fin(1, 'ROJO')
    filas.append(('Ledger antes = después', f'{ledger_antes.split(" ")[0]} = {ledger_despues.split(" ")[0]} '
                  f'({ledger_antes.split(" ")[1]} filas)', '✓'))
    filas.append(('SHA corrido', f'`{sha}`', '✓'))
    return fin(1 if (rojo or alerta) else 0, 'ROJO' if (rojo or alerta) else 'VERDE')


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
        filas = [linea.split('\t') for linea in sys.stdin.read().splitlines()]
        print(json.dumps(filtrar_bateria(filas, set(filter(None, arg(a, '--ids', '').split(','))))))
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
