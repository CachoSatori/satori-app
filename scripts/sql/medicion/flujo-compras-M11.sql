-- M11 · Tiempo de base al abrir «Cruce», «Líneas y costos» y Caja → Pendientes (STAGING, nunca prod; una llamada por vez).
-- Mide: ms de base por función de lectura con volumen. Decide: si se toca `_fe_notas` (D-C1) (spec §7.2, M11).
-- Solo lectura: `begin read only` ... `rollback`, una sola función por corrida. Las funciones piden rol de gerencia:
-- hay que fijar el JWT de un usuario real del rol dentro de la transacción (regla 4):
--   select set_config('request.jwt.claims', '{"sub":"<UUID del usuario de prueba>","role":"authenticated"}', true);
-- Antes de correr: contar filas de staging y compararlas con prod (P2). Si staging no tiene volumen parecido, el
-- número NO vale y se dice así en el informe.
--
-- Correr de a una:
-- (1) Cruce:             explain (analyze, buffers) select public.fe_conciliacion(null, 120);
-- (2) Notas (insumo):    explain (analyze, buffers) select count(*) from public._fe_notas(null, null);
-- (3) Líneas y costos:   explain (analyze, buffers) select public.inv_costos(null);
--                        explain (analyze, buffers) select public.inv_cola(null);
-- (4) Caja → Pendientes: explain (analyze, buffers) select public.fe_servicio_pago_candidatos(null, null);
--                        explain (analyze, buffers) select public.fe_saldos_a_favor(null);
--
-- Volumen (lectura, para el informe):
select (select count(*) from fe_comprobantes) as fe, (select count(*) from fe_lineas) as fe_lineas,
       (select count(*) from fe_referencias) as fe_referencias, (select count(*) from documents) as documentos,
       (select count(*) from cash_movements) as movimientos_caja, (select count(*) from inv_movimientos) as inv_movimientos,
       (select count(*) from inv_linea_producto) as reglas, (select count(*) from inv_productos) as productos
limit 1;
