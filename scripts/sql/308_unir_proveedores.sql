-- 308_unir_proveedores · Unir un proveedor repetido (A, se apaga) en otro (B, queda). Con firma del dueño, por par. Reemplaza los pasos
-- 3 a 5 de PASE-231 §6; los pasos 1 (0 egresos pendientes y 0 créditos en A) y 2 (alias) van antes, igual que ahí.
-- Cambiar los dos uuid de abajo y correrlo entero. Es un solo bloque: si algo frena, no queda nada hecho.
-- El orden importa: [2] unir ANTES de [3] mover la cédula. Al revés, las facturas de A ya cuentan como de B cuando se revisa, y el
-- disparador no ve lo que se apaga; por eso [4] compara y aborta si falta algún aviso.
do $unir308$
declare
  a uuid := '00000000-0000-0000-0000-00000000000a';   -- el que se apaga
  b uuid := '00000000-0000-0000-0000-00000000000b';   -- el que queda
  v_ced   text;
  v_antes uuid[];
  v_n     integer;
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
  -- [4] cinturón: todo lo que avisaba tiene que seguir avisando
  select count(*) into v_n from unnest(v_antes) z(id) where not exists (select 1 from public._fe_sueltas_avisan() x where x.comprobante_id = z.id);
  if v_n > 0 then
    raise exception 'UNIR: no se hizo nada. Facturas que hoy avisan en «Facturas sueltas» y dejarían de avisar: %. Qué hacer: resolverlas primero, o que el dueño le saque la marca al que queda o le baje el plazo en su ficha', v_n;
  end if;
end
$unir308$;
