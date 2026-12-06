-- 231_lecturas_prod · lecturas de PROD para el pase de la mig 231 (proveedor único). SOLO SELECT, una por vez, dentro de
-- `begin read only; … rollback;`. Solo conteos: ni nombres ni cédulas en la salida. Ref yiczgdti… (PROD), leído en pantalla.
-- Resultados del 5-dic (ledger 224) en docs/pases/PASE-231-proveedor-unico.md §3.

-- L1 · emisores y vínculos (corte FE = fe_corte_historico())
begin read only;
with em as (select distinct emisor_cedula c from public.fe_comprobantes where fecha_emision >= public.fe_corte_historico() and emisor_cedula is not null)
select (select count(*) from em) as emisores_desde_corte,
       (select count(distinct emisor_cedula) from public.fe_comprobantes where emisor_cedula is not null) as emisores_total,
       (select count(*) from em where exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = em.c and ep.activo)) as con_proveedor,
       (select count(*) from em where not exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = em.c and ep.activo)
          and (exists (select 1 from public.fe_emisor_gasto g where g.cedula = em.c and g.vigente)
               or exists (select 1 from public.fe_emisor_servicio s where s.cedula = em.c and s.vigente))) as sin_proveedor_con_gasto_o_servicio,
       (select count(*) from em where not exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = em.c and ep.activo)
          and not exists (select 1 from public.fe_emisor_gasto g where g.cedula = em.c and g.vigente)
          and not exists (select 1 from public.fe_emisor_servicio s where s.cedula = em.c and s.vigente)) as sin_proveedor_ni_destino,
       (select count(*) from public.fe_emisor_proveedor where activo) as vinculos_activos,
       (select count(*) from public.fe_emisor_proveedor ep join public.suppliers s on s.id = ep.supplier_id where ep.activo and not s.is_active) as vinculos_a_inactivo,
       (select count(*) from (select supplier_id from public.fe_emisor_proveedor where activo group by 1 having count(*) > 1) x) as proveedores_con_2_cedulas,
       (select count(*) from public.suppliers) as proveedores, (select count(*) from public.suppliers where is_active) as proveedores_activos;
rollback;

-- L2 · pares ACTIVOS con la misma cédula (después del relleno = cédula del vínculo; la PK de fe_emisor_proveedor ya la hace única)
begin read only;
select count(*) as pares_misma_cedula
  from public.fe_emisor_proveedor a join public.fe_emisor_proveedor b on a.cedula = b.cedula and a.supplier_id < b.supplier_id and a.activo and b.activo;
rollback;

-- L3 · candidatos a duplicado por NOMBRE (normalizado como _proveedor_norm de la 231) entre activos, con egresos, pendientes,
--      créditos y vínculos de cada lado. Sin nombres: número de par.
begin read only;
with s as (select id, is_active,
                  lower(regexp_replace(translate(name, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z0-9]', '', 'g')) as n
             from public.suppliers),
pares as (
  select a.id as a_id, b.id as b_id, 'mismo_nombre' as tipo from s a join s b on a.id < b.id and a.is_active and b.is_active and a.n = b.n
  union all
  select a.id, b.id, 'nombre_contenido' from s a join s b on a.id < b.id and a.is_active and b.is_active and a.n <> b.n
   where length(a.n) >= 5 and length(b.n) >= 5 and (strpos(a.n, b.n) > 0 or strpos(b.n, a.n) > 0))
select row_number() over (order by tipo, a_id) as par, tipo,
       (select count(*) from public.cash_movements m where m.supplier_id = a_id) as egresos_a,
       (select count(*) from public.cash_movements m where m.supplier_id = b_id) as egresos_b,
       (select count(*) from public.cash_movements m where m.supplier_id = a_id and m.status = 'pendiente') as pendientes_a,
       (select count(*) from public.cash_movements m where m.supplier_id = b_id and m.status = 'pendiente') as pendientes_b,
       (select count(*) from public.supplier_credits c where c.supplier_id in (a_id, b_id)) as creditos,
       (select count(*) from public.fe_emisor_proveedor e where e.supplier_id = a_id and e.activo) as vinculos_a,
       (select count(*) from public.fe_emisor_proveedor e where e.supplier_id = b_id and e.activo) as vinculos_b
  from pares;
rollback;

-- L4 · qué haría «resolver» con los emisores sin proveedor ni destino (desde el corte): coincidencias por nombre o alias con
--      proveedores activos SIN vínculo (0 = alta · 1 = se le pone la cédula · 2+ = ambiguo)
begin read only;
with norm as (
  select s.id, lower(regexp_replace(translate(s.name, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z0-9]', '', 'g')) as n,
         coalesce(array(select lower(regexp_replace(translate(a, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z0-9]', '', 'g'))
                          from unnest(s.aliases) a), '{}') as al
    from public.suppliers s
   where s.is_active and not exists (select 1 from public.fe_emisor_proveedor e where e.supplier_id = s.id and e.activo)),
em as (
  select distinct on (emisor_cedula) emisor_cedula as c,
         lower(regexp_replace(translate(coalesce(emisor_nombre_comercial, ''), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z0-9]', '', 'g')) as nc,
         lower(regexp_replace(translate(coalesce(emisor_nombre, ''), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z0-9]', '', 'g')) as nr
    from public.fe_comprobantes
   where fecha_emision >= public.fe_corte_historico() and emisor_cedula is not null and estado_parseo = 'ok'
   order by emisor_cedula, fecha_emision desc),
sin as (
  select * from em
   where not exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = em.c and ep.activo)
     and not exists (select 1 from public.fe_emisor_gasto g where g.cedula = em.c and g.vigente)
     and not exists (select 1 from public.fe_emisor_servicio s where s.cedula = em.c and s.vigente)),
m as (
  select sin.c, (select count(*) from norm where (sin.nc <> '' and (norm.n = sin.nc or sin.nc = any (norm.al)))
                                                or (sin.nr <> '' and (norm.n = sin.nr or sin.nr = any (norm.al)))) as k
    from sin)
select k as coincidencias, count(*) as emisores from m group by k order by k;
rollback;

-- L5 · huellas que mira la guarda de la 231 (md5 de prosrc) y triggers de las tres tablas
begin read only;
select p.proname, md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('_suppliers_guarda_pago', 'fe_receptores_sello') order by 1;
select c.relname, string_agg(t.tgname, ',' order by t.tgname) from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where not t.tgisinternal and c.relname in ('suppliers', 'fe_emisor_proveedor', 'fe_comprobantes') group by 1 order by 1;
rollback;

-- L6 · humo (antes y después del merge: la MISMA consulta; después = antes salvo lo esperado). Contrato de Caja.
begin read only;
select md5(coalesce(string_agg(row(m.id, m.amount_crc, m.amount_usd, m.status, m.supplier_id, m.location_id)::text, '|' order by m.id), '')) as egresos,
       count(*) filter (where m.status = 'pendiente') as pendientes
  from public.cash_movements m;
select md5(coalesce(string_agg(row(s.id, s.name, s.email, s.whatsapp, s.notificar_pago, s.ciclo_pago, s.metodo_pago, s.moneda, s.cuenta_iban,
                                   s.aliases, s.is_active, s.category, s.contact, s.updated_at)::text, '|' order by s.id), '')) as proveedores_columnas_viejas,
       count(*) as proveedores
  from public.suppliers s;
select md5(coalesce(string_agg(to_jsonb(c)::text, '|' order by c.id), '')) as creditos from public.supplier_credits c;
select md5(coalesce(string_agg(to_jsonb(a)::text, '|' order by a.id), '')) as aplicaciones from public.credit_applications a;
select md5(coalesce(string_agg(row(cedula, supplier_id, activo)::text, '|' order by cedula), '')) as vinculos, count(*) filter (where activo) as activos
  from public.fe_emisor_proveedor;
rollback;
