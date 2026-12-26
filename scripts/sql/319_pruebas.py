#!/usr/bin/env python3
"""319 · batería, mutaciones y concurrencia en un Postgres LOCAL descartable. Nunca staging ni prod: solo acepta un socket local.

  PGHOST=/ruta/del/socket PGUSER=postgres python3 scripts/sql/319_pruebas.py

Crea y borra su propia base. `cash_movements` es una copia de las columnas, defaults, claves únicas y checks que toca la 319
(leídas de prod el 26-dic, solo lectura), con RLS por local. No corre la cadena entera de migraciones: eso lo cubre el pase en staging.
Todo ficticio. Sale con error si un caso falla o si una mutación no hace caer ninguno.
"""
import os
import subprocess
import sys
import time
from pathlib import Path

if not os.environ.get('PGHOST', '').startswith('/'):
    sys.exit('solo un socket local (PGHOST=/…)')
R = Path(__file__).resolve().parents[2]
MIG = (R / 'supabase/migrations/319_propina_un_solo_pago.sql').read_text()
ROLL = (R / 'scripts/sql/319_rollback.sql').read_text()
BASE = 'p319'

ESQUEMA = """
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create table public.cash_movements (
  id uuid primary key default gen_random_uuid(), session_id uuid, created_by uuid not null default gen_random_uuid(),
  movement_type text not null default 'egreso_personal', amount_crc numeric not null default 1000, description text not null,
  status text not null default 'pendiente' check (status in ('pendiente','aprobado','rechazado')), created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), method text default 'Efectivo', subcategory text default '', client_op_id uuid unique,
  location_id text not null default 'santa-teresa');
alter table public.cash_movements enable row level security;
create policy por_local on public.cash_movements for all to authenticated
  using (location_id = current_setting('p.local', true)) with check (true);
grant all on public.cash_movements to authenticated;
create function public.pagar(p_desc text, p_status text default 'aprobado', p_id uuid default gen_random_uuid(), p_local text default 'santa-teresa',
    p_sub text default 'Propinas por turno', p_creado timestamptz default now()) returns text language plpgsql as $f$
begin
  insert into public.cash_movements (id, client_op_id, description, status, location_id, subcategory, created_at)
    values (p_id, p_id, p_desc, p_status, p_local, p_sub, p_creado);
  return 'ok';
exception when others then return sqlstate; end $f$;
create function public.cambiar(p_id uuid, p_set text) returns text language plpgsql as $f$
begin execute format('update public.cash_movements set %s where id = %L', p_set, p_id); return 'ok';
exception when others then return sqlstate; end $f$;
"""
VIEJOS = """
insert into public.cash_movements (id, description, status, subcategory, created_at) values
  ('00000000-0000-4000-8000-0000000000a1', 'Propinas turno 2026-06-19 Mediodía', 'aprobado', 'Propinas por turno', '2026-07-09 02:33:39+00'),
  ('00000000-0000-4000-8000-0000000000a2', 'Propinas turno 2026-06-19 Mediodía', 'aprobado', 'Propinas por turno', '2026-07-09 02:33:41+00');
"""


def u(n: int) -> str:
    return f'00000000-0000-4000-8000-{n:012d}'


N = "'Propinas turno 2027-01-15 Noche'"
M = "'Propinas turno 2027-01-15 Mediodía'"
# (caso, sql que devuelve una celda, esperado). Corren en orden, sobre la misma base.
CASOS = [
    ('primer pago entra', f"select pagar({N}, 'aprobado', '{u(1)}')", 'ok'),
    ('segundo pagado: PC009', f"select pagar({N})", 'PC009'),
    ('segundo pendiente: PC009', f"select pagar({N}, 'pendiente')", 'PC009'),
    ('el mismo movimiento otra vez: 23505, como siempre', f"select pagar({N}, 'aprobado', '{u(1)}')", '23505'),
    ('otro turno del mismo día entra', f"select pagar({M}, 'pendiente', '{u(2)}')", 'ok'),
    ('con uno pendiente, pagar otro: PC009', f"select pagar({M})", 'PC009'),
    ('con uno pendiente, dejar otro pendiente: PC009', f"select pagar({M}, 'pendiente')", 'PC009'),
    ('con uno pendiente, el índice solo también frena', f"begin; alter table cash_movements disable trigger trg_cash_movements_propina_unica; select pagar({M}); rollback", '23505'),
    ('mismo turno en otro local entra', f"select pagar({N}, 'aprobado', '{u(3)}', 'nosara')", 'ok'),
    ('pendiente → pagado (Pendientes)', f"select cambiar('{u(2)}', $$status = 'aprobado', method = 'Transferencia'$$)", 'ok'),
    ('cambiar el monto', f"select cambiar('{u(1)}', 'amount_crc = 2000')", 'ok'),
    ('rechazar el pago', f"select cambiar('{u(1)}', $$status = 'rechazado'$$)", 'ok'),
    ('con el anterior rechazado, entra otro', f"select pagar({N}, 'aprobado', '{u(4)}')", 'ok'),
    ('revivir el rechazado habiendo otro: PC009', f"select cambiar('{u(1)}', $$status = 'aprobado'$$)", 'PC009'),
    ('reintento del rechazado: 23505, no PC009', f"select pagar({N}, 'aprobado', '{u(1)}')", '23505'),
    ('un rechazado nuevo no molesta', f"select pagar({N}, 'rechazado')", 'ok'),
    ('borrar el vivo y revivir el rechazado', f"with b as (delete from cash_movements where id = '{u(4)}' returning 1) select count(*)::text from b", '1'),
    ('… ahora sí revive', f"select cambiar('{u(1)}', $$status = 'aprobado'$$)", 'ok'),
    ('renombrar otro para que coincida: PC009', f"select cambiar('{u(2)}', $$description = {N}$$)", 'PC009'),
    ('otra subcategoría que se vuelve propina: PC009', f"select pagar({N}, 'aprobado', '{u(5)}', 'santa-teresa', 'Otros') || cambiar('{u(5)}', $$subcategory = 'Propinas por turno'$$)", 'okPC009'),
    ('pasar de local a uno que ya la tiene: PC009', f"select cambiar('{u(3)}', $$location_id = 'santa-teresa'$$)", 'PC009'),
    ('«Ajuste de propinas» (318) no choca', f"select pagar({N}, 'aprobado', '{u(6)}', 'santa-teresa', 'Ajuste de propinas')", 'ok'),
    ('dos egresos iguales que no son propina entran', "select pagar('Hielo','aprobado',gen_random_uuid(),'santa-teresa','Insumos') || pagar('Hielo','aprobado',gen_random_uuid(),'santa-teresa','Insumos')", 'okok'),
    ('subcategoría vacía (null) no rompe', "select pagar('Algo','aprobado',gen_random_uuid(),'santa-teresa',null)", 'ok'),
    ('con fecha vieja a mano tampoco pasa', f"select pagar({N}, 'aprobado', gen_random_uuid(), 'santa-teresa', 'Propinas por turno', '2026-07-01')", 'PC009'),
    ('un pago de antes del corte también cuenta: PC009', "select pagar('Propinas turno 2026-06-19 Mediodía')", 'PC009'),
    ('la función fija su search_path', "select (proconfig @> array['search_path=public, pg_temp'])::text from pg_proc where proname = '_cash_movements_propina_unica'", 'true'),
    ('repetido viejo: se puede cambiar el medio', "select cambiar('00000000-0000-4000-8000-0000000000a1', $$method = 'Transferencia', status = 'aprobado'$$)", 'ok'),
    ('repetido viejo: se puede rechazar uno', "select cambiar('00000000-0000-4000-8000-0000000000a2', $$status = 'rechazado'$$)", 'ok'),
    ('quien no ve el otro pago igual se frena (RLS)', f"set role authenticated; set p.local = 'nada'; select pagar({N})", 'PC009'),
    ('nadie llama la función del trigger', "select has_function_privilege('authenticated', '_cash_movements_propina_unica()', 'execute')::text", 'false'),
    ('el índice solo también frena (sin trigger)', f"alter table cash_movements disable trigger trg_cash_movements_propina_unica; select pagar({N})", '23505'),
]
MUTACIONES = [
    ('sin trigger', lambda s: s.replace('before insert or update of subcategory, status, description, location_id on', 'after truncate on').replace('for each row execute', 'for each statement execute')),
    ('no mira rechazados', lambda s: s.replace("or new.status = 'rechazado' then", 'then')),
    ('cuenta los rechazados de antes', lambda s: s.replace("where m.subcategory = 'Propinas por turno' and m.status <> 'rechazado'\n", "where m.subcategory = 'Propinas por turno'\n")),
    ('no distingue local', lambda s: s.replace('and m.location_id = new.location_id and', 'and')),
    ('no reconoce el reintento', lambda s: s.replace("if tg_op = 'INSERT' and exists (select 1 from public.cash_movements m where m.id = new.id or m.client_op_id = new.client_op_id) then", 'if false then')),
    ('frena los repetidos viejos', lambda s: s.replace("if tg_op = 'UPDATE' and old.subcategory", "if false and old.subcategory")),
    ('no mira cambios', lambda s: s.replace('before insert or update of subcategory, status, description, location_id', 'before insert')),
    ('sin security definer', lambda s: s.replace('language plpgsql security definer set', 'language plpgsql set')),
    ('sale con 23505', lambda s: s.replace("errcode = 'PC009'", "errcode = '23505'")),
    ('no mira los pendientes', lambda s: s.replace("where m.subcategory = 'Propinas por turno' and m.status <> 'rechazado'\n", "where m.subcategory = 'Propinas por turno' and m.status = 'aprobado'\n")),
    ('índice solo con pagados', lambda s: s.replace("  where subcategory = 'Propinas por turno' and status <> 'rechazado' and created_at", "  where subcategory = 'Propinas por turno' and status = 'aprobado' and created_at")),
    ('no mira los de antes del corte', lambda s: s.replace('and m.id <> new.id) then', "and m.id <> new.id and m.created_at >= timestamptz '2026-07-21 06:00:00+00') then")),
    ('sin search_path', lambda s: s.replace(' set search_path = public, pg_temp as', ' as')),
    ('sin índice', lambda s: s.replace('create unique index', 'create index')),
]


def psql(sql: str, base: str = BASE, check: bool = True) -> str:
    p = subprocess.run(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', base], input=sql, capture_output=True, text=True)
    if check and p.returncode:
        raise SystemExit(f'SQL: {p.stderr.strip()}')
    return p.stdout.strip() if not p.returncode else 'ERROR ' + p.stderr.strip()


def nueva(mig: str) -> None:
    psql(f'drop database if exists {BASE}', 'postgres')
    psql(f'create database {BASE}', 'postgres')
    psql(ESQUEMA + VIEJOS)
    psql(mig)


def correr() -> list[str]:
    malos = []
    for caso, sql, esperado in CASOS:
        sale = psql(sql + ';', check=False)
        if sale != esperado:
            malos.append(f'{caso}: salió «{sale[:90]}», se esperaba «{esperado}»')
    return malos


def concurrencia() -> str:
    """Dos conexiones con el mismo pago: la segunda llega con la primera sin confirmar. Una entra; la otra, PC009 (no 23505)."""
    for cierre, espera in (('commit', 'PC009'), ('rollback', 'ok')):
        psql("delete from cash_movements where description like '%2027-02-%'")
        a = subprocess.Popen(['psql', '-XqAt', '-d', BASE], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        assert a.stdin
        a.stdin.write(f"begin; select pagar('Propinas turno 2027-02-01 Noche'); select pg_sleep(1.5); {cierre};\n")
        a.stdin.close()
        time.sleep(0.5)
        t = time.time()
        b = psql("select pagar('Propinas turno 2027-02-01 Noche')")
        esperó = time.time() - t
        a.wait()
        n = psql("select count(*) from cash_movements where description = 'Propinas turno 2027-02-01 Noche'")
        if b != espera or n != '1' or esperó < 0.5:
            raise SystemExit(f'concurrencia ({cierre}): segunda={b}, filas={n}, esperó {esperó:.1f} s')
    ps = [subprocess.Popen(['psql', '-XqAt', '-d', BASE, '-c', f"select pagar('Propinas turno 2027-02-{2 + i % 5:02d} Noche')"], stdout=subprocess.PIPE, text=True) for i in range(40)]
    sale = [p.communicate()[0].strip() for p in ps]
    if sorted(set(sale)) != ['PC009', 'ok'] or sale.count('ok') != 5:
        raise SystemExit(f'40 a la vez: {sorted((x, sale.count(x)) for x in set(sale))}')
    return '2 a la vez con commit y con rollback, y 40 a la vez sobre 5 propinas (5 entran, 35 PC009)'


nueva(MIG)
malos = correr()
if malos:
    raise SystemExit('319-FALLAN\n' + '\n'.join(malos))
nueva(MIG)
texto = concurrencia()
psql(ROLL)
if psql("select pagar('Propinas turno 2027-02-02 Noche')") != 'ok' or psql("select count(*) from pg_proc where proname = '_cash_movements_propina_unica'") != '0':
    raise SystemExit('el rollback no deja todo como antes')

# Con un repetido posterior al corte, la migración para y no deja nada a medias.
psql(f'drop database {BASE}', 'postgres')
psql(f'create database {BASE}', 'postgres')
psql(ESQUEMA + VIEJOS + VIEJOS.replace('0000000000a', '0000000000b').replace('2026-07-09', '2026-08-09'))
if '319: hay 1 propinas' not in psql(MIG, check=False) or psql("select count(*) from pg_indexes where indexname like '%propina_un%'") != '0':
    raise SystemExit('la guarda de repetidos no frenó')

for nombre, mutar in MUTACIONES:
    m = mutar(MIG)
    if m == MIG:
        raise SystemExit(f'la mutación «{nombre}» no cambió nada')
    nueva(m)
    caen = correr()
    if not caen:
        raise SystemExit(f'la mutación «{nombre}» no hace caer ningún caso')
    print(f'mutación «{nombre}» → caen {len(caen)}')
nueva(MIG.replace("  perform pg_advisory_xact_lock(319, hashtext(new.location_id || '|' || new.description));\n", ''))
try:
    concurrencia()
except SystemExit as e:
    print(f'mutación «sin candado» → cae: {e}')
else:
    raise SystemExit('la mutación «sin candado» no hace caer la concurrencia')
psql(f'drop database {BASE}', 'postgres')
print(f'319-OK {len(CASOS)} casos · {len(MUTACIONES) + 1} mutaciones · {texto} · rollback y guarda de repetidos')
