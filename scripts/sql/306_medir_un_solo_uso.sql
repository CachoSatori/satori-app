-- 306 · Lectura del riesgo aceptado por el dueño (22-dic): un turista puede anotarse como local. Solo lectura, sin nombres.
-- Altas activadas con su primer uso, por mes de activación: cuántas volvieron otro día y cuántas quedaron en un solo uso
-- habiendo pasado 30 días o más. «Solo un uso» no prueba que sea turista: es la señal para mirar.
begin read only;
with a as (
  select m.location_id, (r.activado_uso_en at time zone 'America/Costa_Rica')::date as desde,
         (select count(distinct v.fecha) from public.club_visitas_socio v where v.miembro_id = r.miembro_id) as dias
    from public.club_miembro_roles r join public.club_miembros m on m.id = r.miembro_id
   where r.rol = 'socio' and r.activado_uso_en is not null)
select location_id, to_char(desde, 'YYYY-MM') as mes, count(*) as activadas,
       count(*) filter (where dias >= 2) as volvieron,
       count(*) filter (where dias <= 1 and desde <= (now() at time zone 'America/Costa_Rica')::date - 30) as un_solo_uso_30_dias,
       count(*) filter (where dias <= 1 and desde > (now() at time zone 'America/Costa_Rica')::date - 30) as todavia_no_se_sabe
  from a group by 1, 2 order by 1, 2;
rollback;
