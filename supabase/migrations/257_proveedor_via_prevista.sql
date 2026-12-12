-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 257 · Proveedores PR 4: alta y edición de proveedores solo por las vías previstas            ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ CON FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-257). Vía: merge → Branching.
--
-- Problema (cola, «Proveedores PR 4»; la 245 lo dejó dicho: «la guarda que las rechaza es el PR 4»): desde la 215 la
-- política `suppliers_op_insert` deja a manager y cajero hacer INSERT directo en `suppliers` por la API (PostgREST),
-- salteándose `proveedor_alta` (245): el proveedor nace sin identidad (`sin_definir`), sin la búsqueda por cédula y sin
-- el aviso «ya existe desactivado: lo reactiva el dueño». Y el UPDATE directo de manager y cajero se cuida con LISTA NEGRA
-- (215: datos de pago y activo; 245: identidad): cualquier columna que no esté en esas listas (hoy `id`, `created_at`;
-- mañana cualquier columna nueva) la pueden cambiar por la API.
--
-- La app ya no hace INSERT directo (PR 3, #504: todo alta va por `proveedor_alta`). Lo que la app SÍ hace como manager o
-- cajero, y sigue igual: «✏ Editar» (nombre, categoría y contacto; guía 6.15), alias aprendidos (`proveedor_agregar_alias`,
-- 153, SECURITY INVOKER, y su respaldo por UPDATE de `aliases`), «+ Nuevo Proveedor» (`proveedor_alta`), pagos y Bandeja
-- (no escriben `suppliers`).
--
-- Qué hace:
--   1. INSERT directo en `suppliers` por la API: solo el dueño. La política `suppliers_op_insert` (owner, manager, cajero)
--      se reemplaza por `suppliers_owner_insert` (owner). El contador ya no podía (D-3 es editar, no crear por fuera).
--   2. Trigger nuevo `trg_suppliers_via_prevista` (BEFORE INSERT OR UPDATE, función SECURITY INVOKER): solo mira las
--      escrituras HECHAS COMO `authenticated`/`anon` (la API, o una función SECURITY INVOKER como la 153). Las funciones
--      SECURITY DEFINER (`proveedor_alta`, `proveedor_alta_desde_fe`, las de la 231) corren como su dueño y no las toca;
--      tampoco a service_role ni a postgres.
--        · INSERT: solo owner (segunda llave de (1), por si alguien vuelve a abrir la política).
--        · UPDATE: owner y contador, todo (lo demás lo siguen cuidando la 215 y la 245, y la bitácora). Manager y cajero,
--          SOLO `name`, `category`, `contact` y `aliases` (LISTA BLANCA; `updated_at` lo pone el trigger de la 001).
--          Cualquier otra columna → error 42501 «VIA_PREVISTA». Otro rol (sin_rol, proveedor…) → error.
--   El DELETE no cambia (solo el dueño: política y 215).
--
-- Reemplaza (R13), con guarda md5 de (cmd|roles|qual|with_check) leída en PROD y staging en solo lectura el 12-dic (ledger
-- 255 en los dos): política `suppliers_op_insert` 70684da4ddc1ab869ae579c412e032ea. Si no coincide, o algo de la 257 ya
-- existe, se para sin tocar nada.
-- No toca: datos (ninguna fila), cash_movements (I5), pagos, cierres, sagrados, `_suppliers_guarda_pago`,
--   `_suppliers_cedula`, `proveedor_alta`, `proveedor_agregar_alias`, la política de UPDATE ni la de DELETE. Sin pg_net.
-- Vuelta atrás: scripts/sql/257_rollback.sql. Pruebas: scripts/sql/257_pruebas.py (rol × operación antes y después,
-- mutaciones, P2).

begin;

-- ── 0. Guarda (R13) ──────────────────────────────────────────────────────────────────────────────────────────
do $guarda257$
begin
  if (select md5(cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '')) from pg_policies
       where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_op_insert')
       is distinct from '70684da4ddc1ab869ae579c412e032ea' then
    raise exception '257: la política suppliers_op_insert no es la de la 215 (md5 distinto o no está): se para sin tocar nada';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_owner_insert')
     or to_regprocedure('public._suppliers_via_prevista()') is not null then
    raise exception '257: ya está aplicada (política o función existen): se para sin tocar nada';
  end if;
end $guarda257$;

-- ── 1. INSERT directo: solo el dueño ─────────────────────────────────────────────────────────────────────────
drop policy suppliers_op_insert on public.suppliers;
create policy suppliers_owner_insert on public.suppliers for insert to authenticated
  with check (get_my_role() = 'owner'::user_role);
comment on policy suppliers_owner_insert on public.suppliers is
  'Mig 257 (Proveedores PR 4): INSERT directo por la API solo el dueño. El alta del personal y del contador va por proveedor_alta (245), que exige identidad y no duplica.';

-- ── 2. Vías previstas (lista blanca de columnas para manager y cajero) ───────────────────────────────────────
create function public._suppliers_via_prevista()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_rol   text;
  v_libre constant text[] := array['name', 'category', 'contact', 'aliases', 'updated_at'];
  v_otras text[];
begin
  -- Solo las escrituras hechas como la API (o una función SECURITY INVOKER). Las SECURITY DEFINER (proveedor_alta,
  -- proveedor_alta_desde_fe, la 231) corren como su dueño; service_role y postgres son el sistema.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  v_rol := coalesce(public.get_my_role()::text, 'sin_rol');

  if tg_op = 'INSERT' then
    if v_rol <> 'owner' then
      raise exception 'VIA_PREVISTA: un proveedor nuevo se da de alta con «+ Nuevo Proveedor» (cédula o «no emite FE»), no directo en la tabla'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if v_rol in ('owner', 'contador') then
    return new;
  end if;

  select array_agg(n.key order by n.key) into v_otras
    from jsonb_each(to_jsonb(new)) n
   where n.key <> all (v_libre)
     and n.value is distinct from (to_jsonb(old) -> n.key);

  if v_rol in ('manager', 'cajero') and v_otras is null then
    return new;
  end if;
  raise exception 'VIA_PREVISTA: con tu rol, de un proveedor se cambian solo nombre, categoría, contacto y alias (%)',
    coalesce(array_to_string(v_otras, ', '), 'sin permiso')
    using errcode = '42501';
end
$$;
comment on function public._suppliers_via_prevista() is
  'Mig 257 (Proveedores PR 4). Trigger BEFORE INSERT OR UPDATE de suppliers, SECURITY INVOKER: solo mira lo escrito como authenticated/anon. INSERT: owner. UPDATE: owner y contador todo; manager y cajero solo name, category, contact, aliases.';
revoke all on function public._suppliers_via_prevista() from public, anon;

create trigger trg_suppliers_via_prevista
  before insert or update on public.suppliers
  for each row execute function public._suppliers_via_prevista();

-- ── 3. Verificación ──────────────────────────────────────────────────────────────────────────────────────────
do $verif257$
begin
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_op_insert')
     or (select count(*) from pg_policies where schemaname = 'public' and tablename = 'suppliers' and cmd = 'INSERT') <> 1 then
    raise exception '257: quedó otra política de INSERT en suppliers';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.suppliers'::regclass and tgname = 'trg_suppliers_via_prevista') then
    raise exception '257: falta el trigger trg_suppliers_via_prevista';
  end if;
  if (select prosecdef from pg_proc where oid = 'public._suppliers_via_prevista()'::regprocedure) then
    raise exception '257: _suppliers_via_prevista tiene que ser SECURITY INVOKER';
  end if;
end $verif257$;

commit;
