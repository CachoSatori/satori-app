# Pase a PROD de la mig 242 (factor de una compra · «Es producto, está bien» · FE sin receptor al P&L) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (tres tablas, seis funciones nuevas, un trigger, dos funciones y una vista
reemplazadas) y P&L. No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR #497.

Formato de `PASE-239`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/inventario-factor-compra-servicio-revisado-fe-sin-receptor` sobre `main`
`2a12c30`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate
verde, verificador independiente de esquema, plata y permisos). Validación física: owner (las tres pantallas) y un
encargado (solo «Factor solo para esta compra» en su local).

## 1. Qué pasa y qué no

**Pasa:**
- Tablas nuevas (RLS, solo `select` para `authenticated`; las escriben solo las funciones): `inv_factor_compra`
  (rastro del factor de una compra), `inv_servicio_producto_revisado`, `fe_emisor_sin_receptor`.
- Funciones nuevas (`SECURITY DEFINER`, `search_path = public, pg_temp`): `inv_movimiento_factor_compra`,
  `inv_servicio_producto_revisar`, `fe_sin_receptor`, `fe_sin_receptor_aceptar`, `fe_sin_receptor_quitar`; internas
  `_fe_sin_receptor_motivo_ok` (la usa la vista) y `_inv_factor_compra_regla_baja` (trigger, sin EXECUTE).
- Trigger `trg_inv_factor_compra_regla_baja` en `inv_linea_producto` (al dejar de estar vigente una regla, su factor de una
  compra deja de aplicarse).
- Reemplazos con guarda md5 (R13): `inv_compras_sincronizar` (226), `inv_cola` (217), vista `fe_comprobantes_pl` (207).

**No pasa:** ningún dato existente cambia al aplicarla; nada de Caja (I5: no escribe `cash_movements`; no va a la lista
blanca), Bandeja, `fe_comprobantes`, `fe_conciliacion`, `fe_gastos_por_cuenta`, `inv_linea_resolver`, sagrados ni Edge.

**Qué ve el personal:** el encargado, el botón «Factor solo para esta compra» en «⚠ Compras a confirmar» de su local. El
resto (owner y contador): guía `docs/sop-app/INVENTARIO.md`, párrafo «mig 242».

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar.
- Blob de `supabase/migrations/242_inv_factor_compra_servicio_revisado_fe_sin_receptor.sql`: el de la cabeza
  (`git hash-object`, 12 caracteres; anotar acá al firmar).
- Guarda (md5 sin espacios, leídos en PROD y staging en solo lectura el 9-dic, ledger 241, iguales al repo):
  `inv_compras_sincronizar` `11af9493ba403fb82827ecf2b8d15c76` · `inv_cola` `38e6c4317d9a7d788547e7d9f9b48262` ·
  `md5(pg_get_viewdef('fe_comprobantes_pl'))` `73661de5ca35c8d79c9a98eeaeb07f7b`. Y que las funciones nuevas no existan.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en PROD (9-dic, solo lectura, ref `yiczgdti…`, solo agregados)

| Qué | Valor |
|---|---|
| `max(version)` del ledger | 241 |
| Comprobantes / líneas / movimientos de inventario / reglas vigentes | 1267 / 6067 / 5584 / 457 |
| Compras «a confirmar» | 1 |
| Comprobantes sin receptor | 18 tiquetes de un emisor (USD, jun–nov), motivo «emisor no conocido · sin cédula del receptor» |
| Pagos a ese emisor ya en la app (Caja por proveedor o por la cuenta del P&L, `finance_actuals`) | 0 (ver §8) |

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector, una transacción con ROLLBACK, datos ficticios): batería completa + la vuelta atrás
  con el caso «factor puntual → vuelta atrás → sincronizar → la compra vuelve con la regla». Resultado en el PR.
- **Local** (Postgres 16, base hasta 241 + preludios R38): `python3 scripts/sql/242_pruebas.py --psql "<local>" --local`
  (con reaplicar sobre la 242, guarda md5 y reaplicar después de la vuelta atrás) y `--mutar todas` (todas muerden).
- **P2** (staging, volumen ≈ prod): `MEDIR_X=1 python3 scripts/sql/242_pruebas.py --medir [--antes]`. Números en el PR:
  sin diferencias con la versión anterior (sincronizar ≈ 0,8 s, `inv_cola` ≈ 1,2 s, gastos 400 días ≈ 0,6 s).

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                    -- antes 241 · después 242
       (select count(*) from supabase_migrations.schema_migrations where version = '242') as fila_242,  -- antes 0 · después 1 (con su name)
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) as cola,
                                                                                                        -- antes 38e6c431… · después el de la 242 (contrato)
       to_regclass('public.inv_factor_compra') is not null as tabla1,                                   -- después true
       (select count(*) from public.fe_comprobantes_pl) as en_pl,                                       -- antes = después (nada aceptado todavía)
       (select count(*) from public.inv_movimientos where estado = 'vigente') as movs_vigentes,         -- antes = después
       (select prosecdef and not has_function_privilege('anon', oid, 'execute')
          from pg_proc where oid = to_regprocedure('public.fe_sin_receptor_aceptar(text,text,text,text)')) as aceptar_ok; -- después true
rollback;
```

Después, el dueño con su sesión: Inventario → «🧮 Líneas y costos» abre sin error y con las mismas listas; «📨 Facturas
electrónicas» muestra «Comprobantes sin receptor» con el emisor y sus 18 (sin aceptar). **Aceptar es una decisión aparte
del dueño** (ver §8), no parte del pase.

## 6. Criterios de parada

- La guarda frena (md5 de 226/217 o de la vista distinto): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 242 con su `name`.
- `en_pl` o `movs_vigentes` cambian sin que nadie haya tocado nada, o «Líneas y costos» tarda > 3 s / da error.

## 7. Vuelta atrás

`scripts/sql/242_rollback.sql` (una transacción; frena si los cuerpos vivos no son los de la 242). Antes de restaurar:
las compras con «factor solo para esta compra» vigente vuelven a «a confirmar» con el factor de la regla (la corregida
queda «reemplazado» con `vuelta_atras_242`) y ese factor deja de aplicarse; saca trigger y funciones nuevas; restaura la
vista de la 207 y los cuerpos de la 226 y la 217 letra por letra; **conserva las tablas**. Efecto: las reglas revisadas
vuelven a «Servicios asociados a un producto» y los comprobantes sin receptor aceptados salen del P&L. **En el mismo
momento**, un PR que saca el código. Regla 10: si la 242 ya está en el ledger de prod, su `.sql` no se borra de `main`:
la vuelta atrás va como migración nueva con este contenido.

## 8. Antes de aceptar los comprobantes sin receptor (decisión del dueño, no del pase)

En la app no hay ningún pago a ese emisor (ni en Caja por proveedor —el emisor no está cargado como proveedor— ni en la
cuenta del P&L ni en `finance_actuals`): aceptar los tiquetes **no** los cuenta dos veces dentro de la app. Lo que la app
no ve: si el pago sale por débito bancario y el contador ya lo registra en su contabilidad, el P&L gerencial y el del
contador tienen que conciliarse por fuera. Confirmarlo con el contador antes de tocar «Aceptar».

## 9. Orden

1. Firma del dueño sobre el SHA (y verificador independiente sobre ese SHA).
2. Ventana D1 (regla 3). Traer `main` si hace falta (regla 15: re-firma si cambia el SHA).
3. Merge → Branching aplica la 242 → humo §5 → bitácora acá y ⚡ARRANQUE («ledger 242»). Alinear staging.
4. Validación física (owner y un encargado). Aceptar los sin receptor: aparte (§8).

## 10. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué | SHA |
|---|---|---|---|
| | | | |
