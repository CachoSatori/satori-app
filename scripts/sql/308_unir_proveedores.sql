-- 308_unir_proveedores · Unir un proveedor repetido (A, se apaga) en otro (B, queda). Con firma del dueño, por par. Reemplaza los pasos
-- 3 a 5 de PASE-231 §6; los pasos 1 (0 egresos pendientes y 0 créditos en A) y 2 (alias) van antes, igual que ahí.
-- Cambiar los dos uuid de abajo y correrlo entero. Es un solo bloque: si algo frena, no queda nada hecho.
-- El orden importa: [2] unir ANTES de [3] mover la cédula. Al revés, las facturas de A ya cuentan como de B cuando se revisa, y el
-- disparador no ve lo que se apaga; por eso [4] compara y aborta si una factura sin resolver dejó de avisar.
do $unir308$
declare
  a uuid := '00000000-0000-0000-0000-00000000000a';   -- el que se apaga
  b uuid := '00000000-0000-0000-0000-00000000000b';   -- el que queda
  v_ced   text;
  v_antes uuid[];
  v_n     integer;
  v_marca integer;
  v_serv  integer;
  v_claims text;
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;
begin
  -- [1] las facturas que hoy avisan en «Facturas sueltas» (todas, también las de «Más tarde»)
  select coalesce(array_agg(x.comprobante_id), '{}') into v_antes from public._fe_sueltas_avisan() x;
  select s.cedula into v_ced from public.suppliers s where s.id = a;
  if v_ced is not null and exists (select 1 from public.suppliers s where s.id = b and s.cedula is not null) then
    raise exception 'UNIR: los dos tienen cédula: son dos empresas, no se unen (PASE-231 §6)';
  end if;
  -- [2] unir (el disparador de la 308 decide la marca, o frena)
  update public.suppliers set is_active = false, fusionado_en = b where id = a and fusionado_en is null;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'UNIR: no se encontró el que se apaga, o ya estaba unido: no se hizo nada';
  end if;
  -- [3] la cédula de A pasa a B (el vínculo con sus facturas se mueve solo)
  if v_ced is not null then
    update public.suppliers set cedula = null where id = a;
    update public.suppliers set cedula = v_ced where id = b;
  end if;
  -- [4] cinturón: ninguna factura sin resolver puede dejar de avisar. El estado es el del Cruce de compras (fe_conciliacion): la que
  -- quedó conciliada, o con recepción por revisar, dejó de avisar con razón. Tampoco cuenta la de 0 a 2 días de un emisor que no
  -- conocíamos (A estaba de baja) si B no tiene marca: ya se sabe de quién es y avisa sola a los 3 días. La que queda como servicio
  -- por confirmar cuenta SIEMPRE, también con 0 a 2 días: esa no vuelve a avisar
  v_claims := current_setting('request.jwt.claims', true);
  if auth.uid() is null then   -- el Cruce pide un usuario: se lee como un dueño activo, solo acá
    perform set_config('request.jwt.claims', (select json_build_object('sub', p.id, 'role', 'authenticated')::text from public.profiles p
                                               where p.is_active and p.role::text = 'owner' order by p.id limit 1), true);
  end if;
  with c as (
    select (x ->> 'id')::uuid as id, x ->> 'estado' as estado, v_hoy - (x ->> 'fecha_emision')::date as dias,
           exists (select 1 from public.proveedor_sin_factura_fisica m where m.supplier_id::text = x ->> 'supplier_id' and m.vigente and m.activo)
           or exists (select 1 from public.proveedor_fe_pendiente_marca m where m.supplier_id::text = x ->> 'supplier_id' and m.vigente and m.activo) as marca
      from jsonb_array_elements(public.fe_conciliacion(null, least(400, greatest(120, v_hoy -
             coalesce((select f.sueltas_desde from public.fe_ajustes f where f.id), v_hoy - 14)))) -> 'comprobantes') x   -- los mismos días que el Inicio
  )
  select count(*), count(*) filter (where c.marca), count(*) filter (where c.estado = 'servicio_por_confirmar' and not c.marca)
    into v_n, v_marca, v_serv
    from unnest(v_antes) z(id) left join c on c.id = z.id
   where not exists (select 1 from public._fe_sueltas_avisan() a2 where a2.comprobante_id = z.id)
     and (c.id is null or (c.estado in ('espera_recepcion', 'fe_sin_recepcion', 'servicio_por_confirmar') and
                           ((c.dias >= 3 or c.marca) or c.estado = 'servicio_por_confirmar')));
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  if v_n > 0 then
    raise exception 'UNIR: no se hizo nada. Facturas sin resolver que hoy avisan en «Facturas sueltas» y dejarían de avisar: %. Motivo: %', v_n, concat_ws(' · ',
      case when v_marca > 0 then v_marca || ' por la marca del que queda: resolverlas primero, o que el dueño le saque la marca o le baje el plazo en su ficha (después de unir la puede volver a poner)' end,
      case when v_serv > 0 then v_serv || ' quedarían como servicio por confirmar, que no avisa: decidir antes en el Cruce de compras si el emisor es de servicios' end,
      case when v_n > v_marca + v_serv then (v_n - v_marca - v_serv) || ' por otro motivo: revisarlas en el Cruce de compras antes de unir' end);
  end if;
end
$unir308$;
