-- 326 · Vuelta atrás de «Cortesías y comida del personal». Devuelve las tres funciones de la 322 (lo comprueba por md5) y saca las de la 326.
-- La tabla se saca solo si está vacía: con anotaciones reales NO se borra (son decisiones de personas): queda sin nadie que la lea, y para volver
-- a poner la 326 hay que sacarle a mano la guarda y el `create table`. Las comidas creadas por los jefes son fichas: quedan en el Recetario.
-- Con la 326 en el ledger de prod va como migración nueva (regla 10), junto con el revert de la app. En staging, la fila del ledger se saca aparte (R14).
begin;
do $antes326$
declare v text;
begin
  if to_regprocedure('public._inv_fuera_venta(text,date,date)') is null then
    raise exception '326 (vuelta atrás): la 326 no está puesta: se para sin tocar nada';
  end if;
  -- con la 322 sola, un código de cortesía ligado mete su ficha en períodos anteriores a su fecha
  select string_agg(distinct x.location_id || ' ' || x.pos_codigo || ' (lote ' || x.lote_id || ')', ', ') into v from public.inv_receta_pos x
    join public.pos_productos pp on pp.local = x.location_id and btrim(pp.codigo) = x.pos_codigo and pp.familia = 17 where x.vigente and x.destino = 'receta';
  if v is not null then
    raise exception '326 (vuelta atrás): hay códigos de cortesía ligados: %. Se para sin tocar nada', v
      using hint = 'Primero deshacé cada lote con inv_receta_lote_deshacer (hasta 30 días) o, si es más viejo, pasá el código a «no_gasta» desde la misma fecha con inv_receta_pos_lote. PASE-326 §7.';
  end if;
end $antes326$;

create function pg_temp.volver326(p_sig text, variadic p_trios text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_trios, 1) by 3 loop
    n := (length(v) - length(replace(v, p_trios[i], ''))) / length(p_trios[i]);
    if n <> p_trios[i + 2]::int then raise exception '326 (vuelta atrás): en % el texto % aparece % veces (se esperaban %)', p_sig, left(p_trios[i], 80), n, p_trios[i + 2]; end if;
    v := replace(v, p_trios[i], p_trios[i + 1]);
  end loop;
  execute v;
end $$;

select pg_temp.volver326('public._inv_teorico_nucleo(text,date,date)',
  $a$'cortesias_sin_detalle', (select coalesce(sum(f.cantidad), 0) from fv0 f where f.fuente = 'generica'),
    'anotado', jsonb_build_object(      -- 326
      'personal', (select count(*) from fv where fv.personal), 'cortesias', (select count(*) from fv where not fv.personal),
      'sueltos', coalesce((select jsonb_agg(jsonb_build_object('p', z.producto_id, 'q', z.q)) from (select fv.producto_id, sum(fv.cantidad) as q from fv
                    where fv.producto_id is not null and not exists (select 1 from fvp where fvp.id = fv.id) group by fv.producto_id) z), '[]'::jsonb))
      -- lo que no se sabe y sigue adentro de la diferencia y del costo del área: fichas que no dicen todo (o un producto en otra unidad), genéricas y días sin comida anotada.
      -- `por_area`: lo mismo, según la ficha (o dónde se anotó el producto). La comida de un día es de Cocina; una genérica no dice de cuál es: va en las dos
      || (select jsonb_build_object('por_saber', jsonb_build_object('personal', q.pb + q.pc, 'cortesia', q.cb + q.cc, 'genericas', q.g, 'dias', q.d),
                 'por_area', jsonb_build_object('barra', jsonb_build_object('personal', q.pb, 'cortesia', q.cb, 'genericas', q.g, 'dias', 0), 'cocina', jsonb_build_object('personal', q.pc, 'cortesia', q.cc, 'genericas', q.g, 'dias', q.d)))
            from (select count(*) filter (where z.falta and z.personal and z.barra) as pb, count(*) filter (where z.falta and z.personal and not z.barra) as pc,
                         count(*) filter (where z.falta and not z.personal and z.barra) as cb, count(*) filter (where z.falta and not z.personal and not z.barra) as cc, count(*) filter (where z.fuente = 'generica') as g,
                         (select count(*) from dx where not exists (select 1 from fv0 where fv0.dia = dx.dia and fv0.renglon = 'personal' and fv0.area = 'cocina')) as d
                    from (select f.fuente, f.renglon is not distinct from 'personal' as personal, coalesce(rr.area, f.area, case f.renglon when 'cortesia_bebida' then 'barra' end, 'cocina') = 'barra' as barra,
                                 f.fuente not in ('sin_comida', 'generica') and (not f.vale or (f.receta_id is not null and (vig.ver is null or mal.raiz is not null))) as falta
                            from fv0 f left join public.inv_recetas rr on rr.id = f.receta_id left join vig on vig.ini = f.ini and vig.receta_id = f.receta_id left join mal on mal.ini = f.ini and mal.raiz = f.receta_id) z) q),$a$,
  $b$'cortesias_sin_detalle', (select coalesce(sum(vl.uds), 0) from vl where vl.familia = 17),$b$, '1',
  $a$'v', uso.vendido, 'k', uso.cortesia, 's', uso.personal)) from uso)$a$,
  $b$'v', uso.vendido, 'k', uso.cortesia)) from uso)$b$, '1',
  $a$  fvp as materialized (      -- 326: un producto anotado tal cual, dicho en un ingrediente suyo; solo si alguna ficha lo lleva (si no, va en `sueltos`)
    select distinct on (fv.id) fv.id, fv.personal, vin.insumo_id, vin.dia, fv.cantidad * vin.da as cant from fv join vin on vin.producto_id = fv.producto_id and vin.dia <= fv.dia and vin.fin > fv.dia
     where vin.da is not null order by fv.id, vin.insumo_id),
  uso as materialized (      -- por código, ficha, ingrediente y juego$a$,
  $b$  uso as materialized (      -- por código, ficha, ingrediente y juego$b$, '1',
  $a$group by q.codigo, q.receta_id, u.insumo_id, u.juego
    union all select '·app', null::uuid, z.insumo_id, z.dia, 0, coalesce(sum(z.cant) filter (where not z.personal), 0), coalesce(sum(z.cant) filter (where z.personal), 0) from fvp z group by z.insumo_id, z.dia),
  cod as$a$,
  $b$group by q.codigo, q.receta_id, u.insumo_id, u.juego),
  cod as$b$, '1',
  $a$join mp on mp.ini = cs.ini and mp.raiz = cs.receta_id group by cs.codigo, cs.receta_id, mp.rep, mp.jini
            union all      -- 326: lo anotado, en tandas, con la ficha de su día. Su código es '·app': no es una venta
            select '·app', fv.receta_id, mp.rep, mp.jini, 0, coalesce(sum(fv.cantidad / f.porciones) filter (where not fv.personal), 0), coalesce(sum(fv.cantidad / f.porciones) filter (where fv.personal), 0)
              from fv join vig on vig.ini = fv.ini and vig.receta_id = fv.receta_id join fic f on f.ver = vig.ver and f.porciones is not null
              join mp on mp.ini = fv.ini and mp.raiz = fv.receta_id group by fv.receta_id, mp.rep, mp.jini) q$a$,
  $b$join mp on mp.ini = cs.ini and mp.raiz = cs.receta_id group by cs.codigo, cs.receta_id, mp.rep, mp.jini) q$b$, '1',
  $a$sum(q.uds_cero * u.cantidad) as cortesia, sum(q.uds_personal * u.cantidad) as personal
      from (select cs.codigo, cs.receta_id, mp.rep, mp.jini, sum(cs.uds * cs.porciones / f.porciones) as uds, sum(cs.uds_cero * cs.porciones / f.porciones) as uds_cero, 0::numeric as uds_personal   -- en tandas$a$,
  $b$sum(q.uds_cero * u.cantidad) as cortesia
      from (select cs.codigo, cs.receta_id, mp.rep, mp.jini, sum(cs.uds * cs.porciones / f.porciones) as uds, sum(cs.uds_cero * cs.porciones / f.porciones) as uds_cero   -- en tandas$b$, '1',
  $a$from (select lk.ini, lk.receta_id from lk where lk.receta_id is not null union select fv.ini, fv.receta_id from fv where fv.receta_id is not null) q join vig on$a$,
  $b$from (select distinct lk.ini, lk.receta_id from lk where lk.receta_id is not null) q join vig on$b$, '1',
  $a$  fv0 as materialized (select f.*, (select max(sg.ini) from sg where sg.ini <= f.dia) as ini from public._inv_fuera_venta(p_local, p_desde, p_hasta) f),      -- 326: lo que salió sin cobrarse
  fv as materialized (       -- 326: lo anotado, con el tramo de su día. Lo que el PoS marcó en ₡0 con su plato ya está en `v`
    select f.id, f.dia, f.renglon = 'personal' as personal, f.receta_id, f.producto_id, f.cantidad, f.ini from fv0 f where f.vale and f.fuente in ('app', 'detalle', 'ligada')),
  dx as materialized (       -- a qué tramo va cada día$a$,
  $b$  dx as materialized (       -- a qué tramo va cada día$b$, '1',
  $a$     where p.location_id = p_local and p.vigente
       -- 326: un código de cortesía (familia 17) no trae su ficha por acá: entra por `fv`, y solo desde su fecha. Si no, ligarlo hoy metía sus productos en períodos de antes
       and (p.pos_codigo in (select v.codigo from v) or p.pos_codigo not in (select vl.codigo from vl where vl.familia = 17 union select btrim(pp.codigo) from public.pos_productos pp where pp.local = p_local and pp.familia = 17))
     order by sg.ini, p.pos_codigo,$a$,
  $b$     where p.location_id = p_local and p.vigente
     order by sg.ini, p.pos_codigo,$b$, '1',
  $a$filter (where vl.gratis)$a$,
  $b$filter (where vl.cts = 0)$b$, '1',
  $a$filter (where not vl.gratis)$a$,
  $b$filter (where vl.cts <> 0)$b$, '1',
  $a$floor(coalesce(ln.cantidad, 0) + 0.5) as uds, t.sin_cobro or floor(coalesce(ln.monto, 0) * 100 + 0.5) = 0 as gratis      -- 326: lo de una factura sin cobrar es cortesía; `cts` no cambia (cobertura = Ventas)$a$,
  $b$floor(coalesce(ln.cantidad, 0) + 0.5) as uds$b$, '1',
  $a$select tk.id, (tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia, public._pos_sin_cobrar(tk) as sin_cobro from public.pos_ndf_tickets tk$a$,
  $b$select tk.id, (tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia from public.pos_ndf_tickets tk$b$, '1');

select pg_temp.volver326('public.inv_consumo_teorico(text,date,date)',
  $a$'personal_en_pos', n->'personal_en_pos', 'anotado', n->'anotado')$a$,
  $b$'personal_en_pos', n->'personal_en_pos')$b$, '1',
  $a$sum(u.k) as k, sum(u.s) as s from jsonb_to_recordset(n->'usos') u(i uuid, v numeric, k numeric, s numeric)$a$,
  $b$sum(u.k) as k from jsonb_to_recordset(n->'usos') u(i uuid, v numeric, k numeric)$b$, '1',
  $a$'cortesia', round(x.k, 4), 'personal', round(x.s, 4), 'total', round(x.v + x.k + x.s, 4))$a$,
  $b$'cortesia', round(x.k, 4), 'total', round(x.v + x.k, 4))$b$, '1');

select pg_temp.volver326('public.inv_consumo_producto(text,text,date,date,uuid)',
  $a$        'anotado', coalesce((select jsonb_agg(jsonb_build_object('nombre', coalesce(rr.nombre, 'el producto, tal cual'), 'cortesia', round(x.k, 4), 'personal', round(x.s, 4)) order by x.k + x.s desc nulls last, x.r)      -- 326
                       from (select uj.r, sum(uj.k) as k, sum(uj.s) as s from uj where uj.g = d.g and uj.c = '·app' group by uj.r) x left join public.inv_recetas rr on rr.id = x.r), '[]'::jsonb),
        'sin_ligar', (select jsonb_build_object('codigos', count(*)$a$,
  $b$        'sin_ligar', (select jsonb_build_object('codigos', count(*)$b$, '1',
  $a$'cortesia', round(gr.cortesia, 4), 'personal', round(gr.personal, 4), 'debio'$a$,
  $b$'cortesia', round(gr.cortesia, 4), 'debio'$b$, '1',
  $a$'cortesia_crc', round(sum(cmp.cortesia * cmp.costo), 2), 'personal', public._inv_monto(sum(cmp.personal * cmp.costo), v_p or (v_po and coalesce(bool_or(cmp.cruza), false))), 'cortesia', public._inv_monto(sum(cmp.cortesia * cmp.costo), v_c or (v_co and coalesce(bool_or(cmp.cruza), false))),$a$,
  $b$'cortesia_crc', round(sum(cmp.cortesia * cmp.costo), 2),$b$, '1',
  $a$'anotado', n->'anotado',
      -- 326 · el costo del área (RC-14): lo gastado menos lo que se fue aparte, de los MISMOS productos que suma `gasto`. Lo que no se sabe de lo aparte lo hace un techo;
      -- un producto sin consumo o sin costo, un piso. Firme, solo si no falta nada
      'costo_area', (select jsonb_build_object('gasto', w.gasto, 'aparte', w.aparte, 'firme', not w.fg and not w.fa and round(w.g - w.a, 2) >= 0, 'pasado', round(w.g - w.a, 2) < 0, 'techo', w.fa, 'piso', w.fg, 'sin_restar', w.sin_restar,
                                              'crc', case when (w.gasto->>'crc') is null or round(w.g - w.a, 2) < 0 or ((w.fg or w.fa) and round(w.g - w.a, 2) = 0) then null else round(w.g - w.a, 2) end)
                       from (select q.*, public._inv_monto(q.g, q.fg) as gasto, public._inv_monto(q.a, q.fa) as aparte
                               from (select (r->>'se_gasto_crc')::numeric as g, z.a + z.b as a, z.falta as sin_restar, z.falta or v_fp or v_fc as fa,
                                            (select coalesce(bool_or(fr.se_gasto is null or fr.se_gasto < 0 or (fr.se_gasto > 0 and fr.colones is null)), false) from fr where fr.orden = 1 and not coalesce(fr.compartido, false)) as fg
                       from (select coalesce(sum((gr.cortesia + gr.personal) * gr.costo) filter (where g2.resta), 0) as a, coalesce(bool_or(g2.suma and (gr.parte or (not g2.resta and gr.cortesia + gr.personal <> 0))), false) as falta,
                                    (select coalesce(sum(so.q * fr.colones / fr.se_gasto), 0) from jsonb_to_recordset(n->'anotado'->'sueltos') so(p uuid, q numeric)
                                       join fr on fr.producto_id = so.p and fr.orden = 1 and fr.se_gasto > 0 and fr.colones is not null and not coalesce(fr.compartido, false)) as b
                               from gr cross join lateral (select gr.gasto is not null and gr.costo is not null and not gr.compartido as resta,
                                                                  exists (select 1 from fr join pr on pr.id = fr.producto_id where pr.g = gr.g and fr.orden = 1 and fr.se_gasto > 0 and fr.colones is not null and not coalesce(fr.compartido, false)) as suma) g2) z) q) w),$a$,
  $b$'personal_anotado', null,$b$, '1',
  $a$'incompleto', z.falta or v_fc)$a$,
  $b$'incompleto', z.falta)$b$, '1',
  $a$select gt.*, re.compartido or ot.g is not null as cruza, v_p or v_c or ((re.compartido or ot.g is not null) and (v_po or v_co)) or v_sin_dias > 0 or$a$,
  $b$select gt.*, v_sin_dias > 0 or$b$, '1',
  $a$  -- 326: ¿falta saber algo de la comida del personal? ¿y de las cortesías? Con eso, ningún total sale firme
  v_fp := (n->'anotado'->'por_saber'->>'personal')::int + (n->'anotado'->'por_saber'->>'dias')::int > 0;
  v_fc := (n->'anotado'->'por_saber'->>'cortesia')::int + (n->'anotado'->'por_saber'->>'genericas')::int > 0;
  -- lo de esta área, y lo de la otra: un dato que falta en una no tapa un «de más» de la otra, salvo en lo que usan las dos
  v_q := n->'anotado'->'por_area'->(case when p_area = 'barra' then 'barra' else 'cocina' end); v_qo := n->'anotado'->'por_area'->(case when p_area = 'barra' then 'cocina' else 'barra' end);
  v_p := (v_q->>'personal')::int + (v_q->>'dias')::int > 0; v_c := (v_q->>'cortesia')::int + (v_q->>'genericas')::int > 0;
  v_po := (v_qo->>'personal')::int + (v_qo->>'dias')::int > 0; v_co := (v_qo->>'cortesia')::int + (v_qo->>'genericas')::int > 0;
  v_rubro := case p_area when$a$,
  $b$  v_rubro := case p_area when$b$, '1',
  $a$v_ids uuid[]; v_res jsonb; v_fp boolean; v_fc boolean; v_p boolean; v_c boolean; v_po boolean; v_co boolean; v_q jsonb; v_qo jsonb;$a$,
  $b$v_ids uuid[]; v_res jsonb;$b$, '1',
  $a$te.v + te.k + te.s$a$,
  $b$te.v + te.k$b$, '3',
  $a$re.gasto - te.v - te.k - te.s$a$,
  $b$re.gasto - te.v - te.k$b$, '2',
  $a$te.k as cortesia, te.s as personal, te.v + te.k as debio$a$,
  $b$te.k as cortesia, te.v + te.k as debio$b$, '1',
  $a$sum(uj.k) as k, sum(uj.s) as s, bool_or(uj.v is null) as parte$a$,
  $b$sum(uj.k) as k, bool_or(uj.v is null) as parte$b$, '1',
  $a$when 'ingrediente' then us.k else us.k * ci.costo end as k,
           case gt.tipo when 'producto' then us.s / q.da when 'ingrediente' then us.s else us.s * ci.costo end as s$a$,
  $b$when 'ingrediente' then us.k else us.k * ci.costo end as k$b$, '1',
  $a$us.v, us.k, us.s from us where$a$,
  $b$us.v, us.k from us where$b$, '1',
  $a$sum(us.v) as v, sum(us.k) as k, sum(us.s) as s from us group by us.i, us.j$a$,
  $b$sum(us.v) as v, sum(us.k) as k from us group by us.i, us.j$b$, '1',
  $a$u(c text, r uuid, i uuid, j date, v numeric, k numeric, s numeric)),$a$,
  $b$u(c text, r uuid, i uuid, j date, v numeric, k numeric)),$b$, '1');

do $despues326$
declare v text;
begin
  select string_agg(f.n, ', ') into v
    from (values ('_inv_teorico_nucleo(text,date,date)', '338be4abb8716975dda2efb9f1198e27'),
                 ('inv_consumo_teorico(text,date,date)', '2b77bbe33fc0faad626df351f17eebbe'),
                 ('inv_consumo_producto(text,text,date,date,uuid)', 'e960803fcf2b5cdc8b5be7e042e6360d')) f(n, huella)
    join pg_proc p on p.oid = to_regprocedure('public.' || f.n) where md5(p.prosrc) is distinct from f.huella;
  if v is not null then raise exception '326 (vuelta atrás): % no volvió al cuerpo de la 322', v; end if;
end $despues326$;

drop function public.inv_fuera_venta_costo(text, date, date);
drop function public.inv_fuera_venta_comida_nueva(text, text, uuid, uuid, text, text);
drop function public.inv_fuera_venta_anular(text, text, uuid, uuid, text);
drop function public.inv_fuera_venta_anotar(text, text, uuid, jsonb, text);
drop function public.inv_fuera_venta_jefe(text, text, uuid, text);
drop function public._inv_fuera_venta_quien(text, text, uuid, text);
drop function public._inv_fichas_costo(text, uuid[], date[]);
drop function public._inv_fuera_venta(text, date, date);
drop function public._inv_fuera_venta_turno(timestamptz);
drop function public._inv_monto(numeric, boolean);
drop function public._pos_sin_cobrar(public.pos_ndf_tickets);
drop function public._inv_fuera_venta_repetida(public.inv_consumo_fuera_venta, public.inv_consumo_fuera_venta);
drop function public._inv_fuera_venta_dia(timestamptz);
do $tabla326$
begin
  if not exists (select 1 from public.inv_consumo_fuera_venta) then
    drop table public.inv_consumo_fuera_venta;
    drop function public._inv_fuera_venta_candado();
  else
    raise notice '326 (vuelta atrás): inv_consumo_fuera_venta tiene anotaciones: queda, con su candado';
  end if;
end $tabla326$;
commit;
