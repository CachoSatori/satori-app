-- 352_rollback · Vuelta atrás de la 352 (códigos por vigencia y bloque del tasting). Deja las seis funciones con la huella de
-- antes y saca pos_ventas_tasting y pos_producto_vigencias.
--
-- Con firma del dueño. Sin orden obligado con el Edge: las personas no dependen de esta migración (quedan como están). La
-- pantalla no muestra el bloque si falta la función. El .sql de la 352 se queda en main y su fila del ledger también (regla 10).
-- Se pierde: la categoría «bebida» de 680 y 691 (vuelve a «comida») y el nombre por vigencia. Los nombres ya corregidos en las
-- facturas viejas quedan bien. No toca ventas, personas, caja ni propinas.
begin;
set local lock_timeout = '5s';

do $guarda352r$
declare v text;
begin
  if to_regclass('public.pos_producto_vigencias') is null then
    raise exception '352 rollback: la 352 no está aplicada: se para sin tocar nada';
  end if;
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._pos_mix_facturas(text,date,date)', '144f3cfaf6beb84885b0c15d26cf2812'),
      ('public.pos_ventas_productos(text,date,date)', '8ce5946e9a92a7879aebc227f4fa7291'),
      ('public.pos_catalogo_productos(text)', '8cba571e83c4358c527a16b32a439d97'),
      ('public.pos_producto_ajuste_guardar(text,text,integer,text,text)', 'aab34bdf707db2bae36d7eeabb1064b5'),
      ('public.pos_catalogo_absorber(uuid[])', 'a4b13328ff0c00c77b17020eb6a5532f'),
      ('public.club_excepciones__nucleo(date,date,text,text)', '3282c2867e65a72ed48ecbe29912fd46')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '352 rollback: no son las de la 352: %. Se para sin tocar nada', v;
  end if;
end $guarda352r$;

create function pg_temp.editar352(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '352: en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

select pg_temp.editar352('public._pos_mix_facturas(text,date,date)',
  $a$lt.neta end) = 0 then case when coalesce(lt.incluido, false) then 'menu' else 'regalia' end   -- 352$a$,
  $b$lt.neta end) = 0 then 'regalia'$b$,
  $a$           coalesce(bool_or(l.categoria = 'menu_especial'), false) as menu,
           coalesce(bool_or(l.incluido), false) as incluido,   -- 352
$a$,
  $b$           coalesce(bool_or(l.categoria = 'menu_especial'), false) as menu,
$b$,
  $a$    left join public.pos_producto_ajustes a on a.local = p_local and a.codigo = nullif(btrim(ln.codigo_producto), '')
    left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = nullif(btrim(ln.codigo_producto), '')
     and f.jor >= v.desde and (v.hasta is null or f.jor <= v.hasta)   -- 352
  ),$a$,
  $b$    left join public.pos_producto_ajustes a on a.local = p_local and a.codigo = nullif(btrim(ln.codigo_producto), '')
  ),$b$,
  $a$           public.pos_categoria_efectiva(ln.familia, fa.categoria, coalesce(v.categoria, a.categoria)) as categoria,
           v.tipo = 'incluido' as incluido   -- 352: parte del menú, no es regalía
    -- Desde$a$,
  $b$           public.pos_categoria_efectiva(ln.familia, fa.categoria, a.categoria) as categoria
    -- Desde$b$,
  $a$           w.fecha_cierra is null as abierto,
           public._pos_jornada(w.fecha_registra) as jor,   -- 352: jornada de la factura, para las vigencias
$a$,
  $b$           w.fecha_cierra is null as abierto,
$b$);

select pg_temp.editar352('public.pos_ventas_productos(text,date,date)',
  $a$order by pr.codigo nulls last, pr.nombre, pr.familia, pr.canal, pr.vig)$a$,
  $b$order by pr.codigo nulls last, pr.nombre, pr.familia, pr.canal)$b$,
  $a$pr.categoria, pr.unidades_cero)
                           -- 352: solo en un código reutilizado, al final: desde cuándo vale (una fila por vigencia)
                           || case when pr.vig is null then '[]'::jsonb else jsonb_build_array(pr.vig) end
$a$,
  $b$pr.categoria, pr.unidades_cero)
$b$,
  $a$    left join public.pos_familias f on f.local = p.local and f.familia = p.familia
    -- 352: la categoría del código al cierre del período (o la de hoy, si el período sigue)
    left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = p.codigo
     and least(p_hasta, public._pos_jornada(now())) >= v.desde and (v.hasta is null or least(p_hasta, public._pos_jornada(now())) <= v.hasta)
    where p.local = p_local
$a$,
  $b$    left join public.pos_familias f on f.local = p.local and f.familia = p.familia
    where p.local = p_local
$b$,
  $a$           public.pos_categoria_efectiva(p.familia, f.categoria, coalesce(v.categoria, a.categoria)) as categoria
$a$,
  $b$           public.pos_categoria_efectiva(p.familia, f.categoria, a.categoria) as categoria
$b$,
  $a$ms0.familia, f.categoria, coalesce(ms0.vig_cat, a.categoria))$a$,
  $b$ms0.familia, f.categoria, a.categoria)$b$,
  $a$l.codigo, l.familia, l.canal, l.vig_cat,
           sum(l.unidades) as unidades, sum(l.monto_cts) as monto_cts
    from l group by 1, 2, 3, 4, 5
$a$,
  $b$l.codigo, l.familia, l.canal,
           sum(l.unidades) as unidades, sum(l.monto_cts) as monto_cts
    from l group by 1, 2, 3, 4
$b$,
  $a$pr0.familia, f.categoria, coalesce(pr0.vig_cat, a.categoria))$a$,
  $b$pr0.familia, f.categoria, a.categoria)$b$,
  $a$upper(coalesce(l.nombre, '')) end, l.familia, l.canal, l.vig, l.vig_cat
$a$,
  $b$upper(coalesce(l.nombre, '')) end, l.familia, l.canal
$b$,
  $a$    select l.codigo, max(l.nombre) as nombre, l.familia, l.canal, l.vig, l.vig_cat,
$a$,
  $b$    select l.codigo, max(l.nombre) as nombre, l.familia, l.canal,
$b$,
  $a$           floor(coalesce(ln.monto, 0) * 100 + 0.5)     as monto_cts,  -- céntimos enteros, como la 190
           v.desde as vig, v.categoria as vig_cat                      -- 352: código reutilizado (null = sin vigencias)
    from t join public.pos_ndf_ticket_lines ln on ln.ticket_id = t.id
    left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = nullif(btrim(ln.codigo_producto), '')
     and t.jor >= v.desde and (v.hasta is null or t.jor <= v.hasta)
$a$,
  $b$           floor(coalesce(ln.monto, 0) * 100 + 0.5)     as monto_cts   -- céntimos enteros, como la 190
    from t join public.pos_ndf_ticket_lines ln on ln.ticket_id = t.id
$b$,
  $a$(tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia,
           public._pos_jornada(tk.fecha_registra) as jor   -- 352: para las vigencias (el día del reporte no cambia)
$a$,
  $b$(tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia
$b$);

select pg_temp.editar352('public.pos_catalogo_productos(text)',
  $a$                           left join public.pos_familias f on f.local = p.local and f.familia = p.familia
                           left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = p.codigo
     and public._pos_jornada(now()) >= v.desde and (v.hasta is null or public._pos_jornada(now()) <= v.hasta)
$a$,
  $b$                           left join public.pos_familias f on f.local = p.local and f.familia = p.familia
$b$,
  $a$public.pos_categoria_efectiva(p.familia, f.categoria, coalesce(v.categoria, a.categoria)),
                             coalesce(v.categoria, a.categoria),   -- 352: la de la vigencia de hoy, si el código se reutilizó
$a$,
  $b$public.pos_categoria_efectiva(p.familia, f.categoria, a.categoria), a.categoria,
$b$);

select pg_temp.editar352('public.pos_producto_ajuste_guardar(text,text,integer,text,text)',
  $a$values (p_local, v_cod, p_rinde, v_cat_aj, p_clase_mix, auth.uid())$a$,
  $b$values (p_local, v_cod, p_rinde, p_categoria, p_clase_mix, auth.uid())$b$,
  $a$  -- 352: en un código reutilizado la categoría se cambia en la vigencia de HOY; la de antes (ajustes) no se toca, así las
  -- ventas viejas se siguen leyendo igual. «De su familia» = la de la familia.
  select v.* into v_vig from public.pos_producto_vigencias v
   where v.local = p_local and v.codigo = v_cod and v.categoria is not null
     and public._pos_jornada(now()) >= v.desde and (v.hasta is null or public._pos_jornada(now()) <= v.hasta);
  if found then
    v_cat_aj := (select a.categoria from public.pos_producto_ajustes a where a.local = p_local and a.codigo = v_cod);
    update public.pos_producto_vigencias v
       set categoria = coalesce(p_categoria, case when v_cat_fam in ('comida', 'bebida', 'menu_especial', 'extras', 'merch', 'otros')
                                                  then v_cat_fam end, v.categoria)
     where v.local = p_local and v.codigo = v_cod and v.desde = v_vig.desde;
  end if;

  if p_rinde = 1 and v_cat_aj is null and p_clase_mix is null then
$a$,
  $b$  if p_rinde = 1 and p_categoria is null and p_clase_mix is null then
$b$,
  $a$  v_cat_fam text;
  v_cat_aj  text := p_categoria;   -- 352: la que va a pos_producto_ajustes
  v_vig     public.pos_producto_vigencias%rowtype;
$a$,
  $b$  v_cat_fam text;
$b$);

select pg_temp.editar352('public.pos_catalogo_absorber(uuid[])',
  $a$begin
  -- 352: una factura vieja que se reenvía llega con el nombre de HOY del código. Se le devuelve el de su vigencia, solo si
  -- el que trae es de después (una vigencia posterior o el vigente del catálogo): un nombre viejo distinto no se pisa.
  update public.pos_ndf_ticket_lines l set nombre = v.nombre
    from public.pos_ndf_tickets t, public.pos_producto_vigencias v
   where t.id = any (p_ticket_ids) and l.ticket_id = t.id
     and v.local = t.local and v.codigo = btrim(l.codigo_producto) and v.hasta is not null
     and public._pos_jornada(t.fecha_registra) between v.desde and v.hasta
     and l.nombre is distinct from v.nombre
     and (exists (select 1 from public.pos_producto_vigencias s
                   where s.local = v.local and s.codigo = v.codigo and s.desde > v.hasta and s.nombre = btrim(l.nombre))
          or exists (select 1 from public.pos_productos p
                      where p.local = v.local and p.codigo = v.codigo and p.visto_hasta > v.hasta and p.nombre = btrim(l.nombre)));

  with n as (
$a$,
  $b$begin
  with n as (
$b$);

select pg_temp.editar352('public.club_excepciones__nucleo(date,date,text,text)',
  $a$and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos))
                 and not exists (select 1 from public.pos_producto_vigencias vg   -- 352: parte del menú, no es cortesía
                                  where vg.local = p_location and vg.codigo = btrim(ln.codigo_producto) and vg.tipo = 'incluido'
                                    and public._pos_jornada(t.f) >= vg.desde and (vg.hasta is null or public._pos_jornada(t.f) <= vg.hasta)))
$a$,
  $b$and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos)))
$b$,
  $a$and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos))
                 and not exists (select 1 from public.pos_producto_vigencias vg   -- 352: parte del menú, no es cortesía
                                  where vg.local = p_location and vg.codigo = btrim(ln.codigo_producto) and vg.tipo = 'incluido'
                                    and public._pos_jornada(t.f) >= vg.desde and (vg.hasta is null or public._pos_jornada(t.f) <= vg.hasta))),
$a$,
  $b$and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos))),
$b$);

drop function public.pos_ventas_tasting(text, date, date);
drop table public.pos_producto_vigencias;

do $despues352r$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._pos_mix_facturas(text,date,date)', 'fb4e744ba80bcfeada5460f8fb25bb8c'),
      ('public.pos_ventas_productos(text,date,date)', '30e853866ef2346fd1359afa82e28836'),
      ('public.pos_catalogo_productos(text)', '230c1b3654784a44c4e2a49eee666f98'),
      ('public.pos_producto_ajuste_guardar(text,text,integer,text,text)', 'b66e3c91da3f662245c5fd3418798d11'),
      ('public.pos_catalogo_absorber(uuid[])', '75d332953001efe0734e99759106be19'),
      ('public.club_excepciones__nucleo(date,date,text,text)', 'f9b2a67b83f780462f8f43ff932f94aa')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '352 rollback: no quedaron como antes: %. Se para sin tocar nada', v;
  end if;
end $despues352r$;

commit;
