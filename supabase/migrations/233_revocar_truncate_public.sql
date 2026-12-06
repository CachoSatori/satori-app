-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 233 · Sin TRUNCATE para anon y authenticated en todo public (y en las tablas nuevas)   ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ DECISIÓN DEL DUEÑO: esquema y seguridad. No se mergea ni se aplica sin su firma sobre el SHA (PASE-233).
--
-- Problema (leído en PROD el 5-dic, solo SELECT; PASE-233 §3): `authenticated` tiene TRUNCATE directo en 44 de las 132
-- tablas de public y `anon` en 20 (grantor postgres, sin grant option). Los privilegios por defecto de `postgres` en public
-- le dan `arwdDxtm` a authenticated: cada tabla nueva nace con TRUNCATE. TRUNCATE no pasa por RLS ni por triggers de fila.
-- PostgREST no lo expone y no hay explotación conocida: es defensa en profundidad (como la 089 y la 094 para anon).
--
-- Qué hace:
--   · revoke TRUNCATE de anon y authenticated en TODAS las tablas (y vistas) de public;
--   · privilegios por defecto de `postgres` en public: sin TRUNCATE para anon y authenticated (el resto queda igual:
--     authenticated conserva arwdxtm por defecto; anon ya no tenía nada desde la 090).
-- No toca: service_role (130/132 con TRUNCATE; lo usan las Edge y los scripts como dueño de servicio), otros permisos
--   (SELECT/INSERT/UPDATE/DELETE/REFERENCES/TRIGGER/MAINTAIN), RLS, policies, funciones, otros esquemas, `cash_movements`
--   (ninguna fila), sagrados.
-- Límite: los privilegios por defecto de `supabase_admin` en public (también dan arwdDxtm a anon y authenticated) NO se
--   pueden cambiar desde acá: `postgres` no es superusuario ni miembro de `supabase_admin`. Solo afectan a tablas que cree
--   la plataforma en public (hoy: ninguna; las 132 son de postgres). Queda anotado en el PASE.
-- Guarda: si alguna función SECURITY INVOKER que anon o authenticated pueden ejecutar hace TRUNCATE, se para sin tocar
--   nada (con este cambio esa función empezaría a fallar). En prod el 5-dic: ninguna (las 4 que dicen «truncate» solo lo
--   comparan en TG_OP). Las funciones SECURITY DEFINER corren como su dueño y no cambian.
-- Convive con la 232 (PR #467: TRUNCATE fuera en 4 tablas del libro viejo): en cualquier orden el resultado es el mismo.
-- Vuelta atrás exacta: scripts/sql/233_rollback.sql (lista explícita de prod). Pruebas: scripts/sql/233_pruebas.py.

-- ── 0. Guarda: ninguna función invocadora alcanzable por anon/authenticated vive de TRUNCATE ──────────────────
do $guarda233$
declare v_f text;
begin
  select string_agg(n.nspname || '.' || p.proname, ', ' order by n.nspname, p.proname) into v_f
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname not in ('pg_catalog', 'information_schema')
     and not p.prosecdef
     and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
     and regexp_replace(coalesce(p.prosrc, ''), '--[^\n]*', '', 'g') ~* '\mtruncate\s+(?!on\s)\S';
  if v_f is not null then
    raise exception '233: estas funciones SECURITY INVOKER hacen TRUNCATE y anon/authenticated las ejecutan: %. Se para sin tocar nada', v_f;
  end if;
end
$guarda233$;

-- ── 1. Tablas que ya existen ──────────────────────────────────────────────────────────────────────────────────
revoke truncate on all tables in schema public from anon, authenticated;

-- ── 2. Tablas nuevas que cree postgres en public ──────────────────────────────────────────────────────────────
alter default privileges for role postgres in schema public revoke truncate on tables from anon, authenticated;

-- ── 3. Comprobación final ─────────────────────────────────────────────────────────────────────────────────────
do $fin233$
declare v_resto text; v_acl text;
begin
  select string_agg(r.rol || ':' || c.relname, ', ' order by r.rol, c.relname) into v_resto
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) r(rol)
   where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
     and has_table_privilege(r.rol, c.oid, 'TRUNCATE');
  if v_resto is not null then
    raise exception '233: anon/authenticated conservan TRUNCATE en: %', v_resto;
  end if;
  select d.defaclacl::text into v_acl
    from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace
   where d.defaclrole = 'postgres'::regrole and n.nspname = 'public' and d.defaclobjtype = 'r';
  if v_acl ~ '(^|[{,])(anon|authenticated)=[a-zA-Z]*D' then
    raise exception '233: los privilegios por defecto de postgres en public todavía dan TRUNCATE: %', v_acl;
  end if;
end
$fin233$;
