#!/usr/bin/env python3
"""
Corre scripts/sql/245_pruebas.sql (Proveedores PR 1: identidad del proveedor; alta con identidad, búsqueda sin el
receptor, D-3 del contador y aviso de cambio de cuenta): llena los marcadores con el cuerpo de la 245 y el de su rollback,
todo dentro de una transacción que termina en ROLLBACK, y sale 1 si algún caso falla o no hay resultado. Corre ANTES de
aplicar (R15): staging con --armar (el conector corre el SQL armado, que termina en ROLLBACK) o Postgres local.

  python3 scripts/sql/245_pruebas.py --armar [--mutar X] [--informe] # solo imprime el SQL armado (no conecta a nada);
                                                          # --informe: con todo verde aborta con el detalle de 00 y 25
  python3 scripts/sql/245_pruebas.py --local "<conexión>" --semilla-local [--mutar todas]
  python3 scripts/sql/245_pruebas.py --listar             # nombres de las mutaciones y los casos que tienen que caer

Con --mutar, el SQL armado tiene que abortar con «245-FALLAN: …» y traer al menos los casos esperados (R41).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/245_proveedor_identidad.sql'
ROLLBACK = RAIZ / 'scripts/sql/245_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/245_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8245-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8245-0000000000aa';
insert into public.locations (id, name) values ('santa-teresa', 'Local Ficticio ST') on conflict (id) do nothing;
insert into public.suppliers (name, cedula, updated_at) values ('Zzp245 Semilla Con Cedula', '3109245051', '2026-01-01'),
  ('Zzp245 Semilla Sin Cedula', null, '2026-01-01');
"""

# nombre → ([(texto de la 245, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # el alta deja pasar sin identidad (cae en la restricción de la tabla, no en la regla: el caso mira el código)
    'sin_identidad': ([("  if v_emite not in ('si', 'no') then\n", "  if false then\n", 1),
                       ("  if v_emite = 'si' and v_ced is null then\n", "  if false then\n", 1)], {'01'}),
    # la cédula repetida crea otro (choca con el índice único) en vez de devolver el existente
    'duplica_por_cedula': ([("select * into v_sup from public.suppliers s where s.is_active and s.cedula = v_ced;",
                             "select * into v_sup from public.suppliers s where false;", 1)], {'04'}),
    # cajero y manager ponen datos de pago (se saca la regla en el alta Y en el trigger de la 215)
    'cajero_pago': ([("  if not v_ger and (nullif(btrim(coalesce(p_cuenta_iban", "  if false and (nullif(btrim(coalesce(p_cuenta_iban", 1),
                     ("  if tg_op = 'INSERT' and v_rol not in ('owner', 'contador', 'sistema')\n", "  if false\n", 1)], {'07'}),
    # D-3 sin aplicar: el contador no puede cambiar los datos de pago
    'contador_sin_pago': ([("  if tg_op = 'UPDATE' and cardinality(v_camb) > 0 and v_rol not in ('owner', 'contador', 'sistema') then",
                            "  if tg_op = 'UPDATE' and cardinality(v_camb) > 0 and v_rol not in ('owner', 'sistema') then", 1)], {'09', '10', '12'}),
    # el aviso no muestra lo del contador
    'sin_aviso': ([("   where b.columna = 'cuenta_iban' and b.rol not in ('owner', 'sistema');",
                    "   where b.columna = 'cuenta_iban' and b.rol not in ('owner', 'sistema', 'contador');", 1)], {'10', '11'}),
    # la búsqueda deja de excluir al receptor en las FE
    'receptor_en_busqueda': ([("         and k.emisor_cedula not in (select rec.cedula from rec where rec.cedula is not null)\n", "", 1)], {'18'}),
    # la cédula de la foto gana sobre la de la FE
    'foto_manda': ([("      v_ced := v_ced_fe;\n", "", 1)], {'17'}),
    # cajero y manager cambian la cédula después del alta
    'cedula_despues': ([("    if not v_int and not v_priv then\n      raise exception 'SOLO_DUENO: solo el dueño o el contador pueden cambiar la cédula",
                         "    if false then\n      raise exception 'SOLO_DUENO: solo el dueño o el contador pueden cambiar la cédula", 1)], {'06'}),
    # el alta acepta la cédula del receptor
    'receptor_alta': ([("    if exists (select 1 from public.fe_receptores r where public._cedula_norm(r.cedula) = v_ced) then",
                        "    if false then", 1)], {'16'}),
    # cajero y manager cambian emite_fe / confirman
    'emite_fe_cajero': ([("     and not v_int and not v_priv then\n    raise exception 'SOLO_DUENO: solo el dueño o el contador pueden cambiar si el proveedor emite FE'",
                          "     and false then\n    raise exception 'SOLO_DUENO: solo el dueño o el contador pueden cambiar si el proveedor emite FE'", 1)], {'15'}),
    # el «no emite FE» del cajero nace confirmado
    'sin_fe_confirmado': ([("          case when v_emite = 'no' and v_ger then auth.uid() end,\n          case when v_emite = 'no' and v_ger then now() end)",
                            "          case when v_emite = 'no' then auth.uid() end,\n          case when v_emite = 'no' then now() end)", 1)], {'13'}),
    # el relleno marca «si» a todos
    # un proveedor desactivado (no unido) con esa cédula: se crea otro en vez de devolverlo
    'desactivado_duplica': ([("        if found then\n          return jsonb_build_object('accion', 'ya_existe_desactivado'",
                              "        if false then\n          return jsonb_build_object('accion', 'ya_existe_desactivado'", 1)], {'27'}),
    # el relleno toca updated_at (sin apagar el trigger de la 001): los proveedores de antes cambian
    'relleno_updated_at': ([("alter table public.suppliers disable trigger trg_suppliers_updated_at;\nupdate public.suppliers s set emite_fe",
                             "update public.suppliers s set emite_fe", 1)], {'00'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 245')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


def armar(mutar: str | None, semilla: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, fn in (('@@245@@', cuerpo), ('@@245R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'245_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '245 FALLA' in l or '245 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'245-FALLAN: ([0-9a-z,]+)', p.stderr)
        if m:
            return [{'caso': c, 'ok': False} for c in m.group(1).split(',')]
        sys.exit(f'ERROR: {p.stderr[:800]}')
    linea = next((l for l in p.stdout.splitlines() if l.startswith('[{')), None)
    if not linea:
        sys.exit(f'SIN RESULTADO: {p.stdout[:400]}')
    return json.loads(linea)


def main() -> None:
    args = sys.argv[1:]
    mutar = args[args.index('--mutar') + 1] if '--mutar' in args else None
    semilla = '--semilla-local' in args
    if '--listar' in args:
        for n, (_, casos) in MUTACIONES.items():
            print(n, sorted(casos))
        return
    if mutar and mutar != 'todas' and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar} (hay: {", ".join(MUTACIONES)})')
    if '--armar' in args:
        sql = armar(None if mutar == 'todas' else mutar, semilla)
        if '--informe' in args:
            # para el conector de staging (no devuelve notices): si todo pasa, aborta a propósito con el detalle de 00 y 25
            sql = sql.rstrip()
            assert sql.endswith('rollback;')
            sql = sql[:-len('rollback;')] + (
                "do $i$ begin raise exception '245-INFORME (todo pasó; aborta a propósito) %', (select json_agg(json_build_object("
                "'caso', left(caso, 3), 'detalle', detalle) order by n) from _r245 where caso ~ '^(00|25) '); end $i$;\nrollback;\n")
        print(sql)
        return
    if '--local' not in args:
        sys.exit('falta --local "<conexión>" (la batería escribe datos ficticios: solo Postgres local)')
    local = args[args.index('--local') + 1]
    if mutar:
        malas = []
        for nombre in (MUTACIONES if mutar == 'todas' else [mutar]):
            caen = {c['caso'].split(' ')[0] for c in correr(armar(nombre, semilla), local) if not c['ok']}
            esperadas = MUTACIONES[nombre][1]
            print(f"{'muerde' if esperadas <= caen else 'NO MUERDE'} {nombre}: caen {sorted(caen)} (esperadas {sorted(esperadas)})")
            if not esperadas <= caen:
                malas.append(nombre)
        sys.exit(1 if malas else 0)
    casos = correr(armar(None, semilla), local)
    for c in casos:
        print(('ok   ' if c['ok'] else 'FALLA ') + c['caso'] + (f" · {c['detalle']}" if c.get('detalle') else ''))
    caen = [c for c in casos if not c['ok']]
    print(f'── {len(casos)} casos · {len(casos) - len(caen)} ok')
    sys.exit(1 if caen else 0)


if __name__ == '__main__':
    main()
