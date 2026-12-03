-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 220 — «Visto» de los avisos del Inicio, por usuario y sincronizado entre aparatos (hallazgo 297). ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-220).
--
-- ── QUÉ ES ─────────────────────────────────────────────────────────────────────────────────────────
-- La tarjeta «Cambios en proveedores» del Inicio (owner y contador; lee `suppliers_bitacora` de la 215) tiene «Visto».
-- Decisión del dueño (3-dic): el «Visto» se sincroniza entre aparatos. Hace falta guardar, por usuario y por aviso,
-- «visto hasta» (el instante del cambio más nuevo que la persona ya vio).
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────────
--   1. `public.aviso_visto (usuario, aviso, visto_hasta, actualizado)`, clave (usuario, aviso). `aviso` es una lista
--      cerrada (hoy solo 'cambios_proveedores'). Sin FK a profiles: al borrar un usuario de Auth se va con él (FK a
--      auth.users on delete cascade).
--   2. RLS: cada usuario LEE, INSERTA y ACTUALIZA solo su fila (`usuario = auth.uid()`). Sin política ni grant de DELETE
--      ni TRUNCATE. anon: nada.
--   3. `public.aviso_marcar_visto(p_aviso, p_hasta)` (SECURITY INVOKER: decide la RLS): upsert de la fila propia; nunca
--      retrocede (`greatest`), así dos aparatos a la vez no se pisan. Devuelve el «visto hasta» que quedó.
--
-- ── LO QUE NO TOCA ────────────────────────────────────────────────────────────────────────────────
-- Ni plata ni sagrados, ni la 215 (`suppliers`, `suppliers_bitacora` y sus políticas quedan iguales). No crea datos.
--
-- Pruebas: scripts/sql/220_pruebas.py (JWT de dos usuarios ficticios, anon; transacción con ROLLBACK; mutaciones).
-- Vuelta atrás: scripts/sql/220_rollback.sql.

begin;

-- ── 0. Guarda ───────────────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.aviso_visto') is not null then
    raise exception '220: public.aviso_visto ya existe: se para sin tocar nada';
  end if;
  if to_regprocedure('public.aviso_marcar_visto(text, timestamptz)') is not null then
    raise exception '220: public.aviso_marcar_visto ya existe: se para sin tocar nada';
  end if;
end
$$;

-- ── 1. Tabla ────────────────────────────────────────────────────────────────────────────────────────
create table public.aviso_visto (
  usuario     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  aviso       text        not null check (aviso in ('cambios_proveedores')),
  visto_hasta timestamptz not null,
  actualizado timestamptz not null default now(),
  primary key (usuario, aviso)
);
comment on table public.aviso_visto is
  'Hasta qué instante cada usuario ya vio cada aviso del Inicio (hallazgo 297: «Cambios en proveedores»). Cada uno lee y escribe solo lo suyo; sin borrado. Mig 220.';

alter table public.aviso_visto enable row level security;
revoke all on table public.aviso_visto from public, anon, authenticated;
grant select, insert, update on table public.aviso_visto to authenticated;

create policy aviso_visto_lee on public.aviso_visto for select to authenticated
  using (usuario = (select auth.uid()));
create policy aviso_visto_alta on public.aviso_visto for insert to authenticated
  with check (usuario = (select auth.uid()));
create policy aviso_visto_cambia on public.aviso_visto for update to authenticated
  using (usuario = (select auth.uid()))
  with check (usuario = (select auth.uid()));

-- ── 2. Marcar visto (INVOKER: la RLS decide) ────────────────────────────────────────────────────────
create function public.aviso_marcar_visto(p_aviso text, p_hasta timestamptz)
returns timestamptz
language sql
security invoker
set search_path = public, pg_temp
as $$
  insert into public.aviso_visto as v (usuario, aviso, visto_hasta)
  values (auth.uid(), p_aviso, p_hasta)
  on conflict (usuario, aviso) do update
    set visto_hasta = greatest(v.visto_hasta, excluded.visto_hasta),
        actualizado = now()
  returning v.visto_hasta
$$;
comment on function public.aviso_marcar_visto(text, timestamptz) is
  'Hallazgo 297: guarda el «visto hasta» del usuario para un aviso del Inicio; nunca retrocede. INVOKER (RLS de aviso_visto). Mig 220.';
revoke all on function public.aviso_marcar_visto(text, timestamptz) from public, anon, authenticated;
grant execute on function public.aviso_marcar_visto(text, timestamptz) to authenticated;

-- ── 3. Verificación (si algo no quedó como se espera, aborta toda la migración) ─────────────────────
do $$
begin
  if has_table_privilege('authenticated', 'public.aviso_visto', 'DELETE')
     or has_table_privilege('authenticated', 'public.aviso_visto', 'TRUNCATE')
     or has_table_privilege('anon', 'public.aviso_visto', 'SELECT')
     or has_table_privilege('anon', 'public.aviso_visto', 'INSERT') then
    raise exception '220: aviso_visto quedó borrable por authenticated o abierta a anon';
  end if;
  if has_function_privilege('anon', 'public.aviso_marcar_visto(text, timestamptz)', 'EXECUTE') then
    raise exception '220: aviso_marcar_visto quedó ejecutable por anon';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.aviso_marcar_visto(text, timestamptz)'::regprocedure) then
    raise exception '220: aviso_marcar_visto tiene que ser SECURITY INVOKER';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'aviso_visto') <> 3
     or exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'aviso_visto' and cmd in ('DELETE', 'ALL')) then
    raise exception '220: aviso_visto tiene que quedar con 3 políticas (select, insert, update) y ninguna de borrado';
  end if;
end
$$;

commit;
