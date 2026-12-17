# PASE-276 · Servicios en la cuenta corriente de proveedores (fase 1, solo lectura) — CON FIRMA

> Plata (cómo se cuenta un pago) y esquema (funciones): **firma del dueño con el SHA de cabeza del PR** y Gate verde de
> ESE SHA. Entra por **merge → Branching** (regla 1); nada a mano en prod. Rama `claude/servicios-cc-fase1`.
> Sin validación física: la fase 1 no cambia ninguna pantalla (la sección de servicios es la fase 2).
> Spec: [SPEC-servicios-cuenta-corriente](../specs/SPEC-servicios-cuenta-corriente.md) (decisiones del dueño 16-dic: D1 a,
> D2 a, D3 a, D4–D8 recomendadas).

## Qué pasa y qué no

- **Pasa:** se reemplazan (guarda md5 = cuerpos de la 235) `_cc_movimientos`, `_cc_cuentas` (sale y vuelve a entrar: suma
  dos columnas), `cc_proveedores_saldos` y `cc_proveedor_cuenta`, y entra `cc_servicios(local)`.
  - **D1:** un egreso **operativo** aprobado con proveedor cuenta como pago (antes solo el de mercadería).
  - **D2:** la cuenta de un servicio (proveedor que tuvo alguna vez la marca de la 272) arranca el día CR de su **primera**
    marca; lo anterior queda fuera con el motivo `anterior_a_la_marca`.
  - La marca le gana a «servicio por banco» (211). USD puro (`amount_usd > 0`, `amount_crc = 0`) va a la cuenta en $.
  - Par de Caja por FE en `extra.par` y `estado_servicio` (vencido · factura_sin_pago · por_pagar · al_dia, o el de la
    235 si es confiable o a revisar). Las salidas viejas no cambian de forma: solo se agregan claves.
- **No pasa:** ninguna tabla, ninguna escritura (I5: no escribe `cash_movements`); no toca `fe_conciliacion`, `_fe_notas`,
  `_fe_pendiente_generar`, la 272/275, sagrados, cierres, turnos ni pantallas. Sin pg_net. El `estado` de la 235 no
  cambia de reglas (lo que cambia es qué pagos entran).

## SHA y huellas

- Archivo `supabase/migrations/276_cc_servicios.sql`: sha256 `c83151d15691a0ae7fda270f7fe2128b76039b3178349f0fac496b3945813b42`.
- Vuelta atrás `scripts/sql/276_rollback.sql`: sha256 `b438f2e5e7c38305d9fbd5d33a4ab3ae25b302daf4d0821bfb085dbc2133c1ec`.
- md5(prosrc) **antes** (prod = staging = repo, leído el 17-dic en solo lectura, ledger 275):
  `_cc_movimientos` 0c756f36… · `_cc_cuentas` 10a801ec… · `cc_proveedores_saldos` 1433dd6d… · `cc_proveedor_cuenta` 49ed50b6….
- **Después** (huella de la migración): `_cc_movimientos` f268035a… · `_cc_cuentas` 3b1f11a6… · `cc_proveedores_saldos`
  cef790d5… · `cc_proveedor_cuenta` caf9d8b0… · `cc_servicios` 0439a4c5…. Los md5 completos están en la guarda y la huella.
- Se para sin tocar nada si la 276 ya está en el ledger, si falta la 275, si algún cuerpo no es el de la 235 o si
  `cc_servicios` ya existe.

## Responsables

Ejecución: la sesión coordinadora (merge, TURNO DE PROD). Control: otra sesión o el dueño mira el humo de «después».

## Prerrequisitos

Ledger de prod en 275 (`select max(version)`). Staging alineado a la 275 el 17-dic (archivo tal cual + fila del ledger).

## Prueba en staging (transacción descartada)

`python3 scripts/sql/276_pruebas.py` arma la batería; se corrió con el conector «Supabase STAGING» (ledger 275), todo en
UNA transacción que termina en error: **276-OK, 75 de 75.** Casos S01–S21 de la spec §4.2 (+ S22–S27: servicio por banco
sin marca, vencido con prioridad, no servicio pagado con operativo, operativo sin factura, mercadería y «le debemos» sin
cambios), I-1 a I-6, R1 (lo que no es servicio ni tiene operativo queda igual que con la 235), I5 (`cash_movements` igual
antes y después de aplicar), vuelta atrás (cuerpos = md5 «antes» y la cuenta = la foto «antes») y **20 mutaciones, todas
muerden.** La 276 se arma en la batería con `replace` sobre los cuerpos vivos de la 235 y el md5 igual al del archivo
prueba que es el mismo texto.

**P2 (×3 de prod: 1 034 FE en la ventana, 1 205 egresos, 171 pendientes de la 272, 9 servicios marcados):** lista
118 ms (meta < 400) · detalle 166 ms (meta < 200) · `cc_servicios` 115 ms. Con la 235 sobre los mismos datos: lista 75 ms,
detalle 111 ms (la 276 cuenta los pagos operativos: más filas). `apl` y `ed` se materializaron: inlinados, con pagos
operativos aprobados, hacían un nested loop por pago (detalle 228 ms en la primera corrida).

**NO PROBADO:** la batería completa de la 235 (`235_pruebas.py`, ~900 KB con el oráculo) no entra en el conector; la
cubren en parte R1, las invariantes y S24/S26/S27. Queda para el verificador con una conexión `psql` a staging.

## Lectura de prod (solo lectura) y humo

**Antes (17-dic, ledger 275):** 35 cuentas (21 le debemos · 11 a revisar · 3 al día). Proveedores que D1/D2 cambian: 4
(3 marcados + 1 con egresos operativos), hoy con 2 cuentas, las dos «le debemos». 2 egresos operativos con proveedor desde
el corte. 2 egresos con USD puro, los dos pendientes (fuera hoy y después). 0 pendientes de la 272. Huella del resto
(33 cuentas): `09651c5bea83e2ecc9aa614e2c8ad6cd`.

Consulta (correr justo **antes** del merge y justo **después**; los datos cambian cada día, se comparan las dos corridas):

```sql
with cu as (select * from public._cc_cuentas(null)),
af as (select supplier_id from public.proveedor_fe_pendiente_marca where activo
       union select supplier_id from public.cash_movements where movement_type = 'egreso_operativo'
                and supplier_id is not null and created_at >= public.fe_corte_historico()),
resto as (select * from cu where supplier_id not in (select supplier_id from af))
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       (select count(*) from cu) as cuentas, (select count(*) from resto) as resto_n,
       (select md5(string_agg(supplier_id::text || location_id || moneda || trim_scale(debe) || '|' || trim_scale(pagado) || '|'
                              || trim_scale(neto) || '|' || trim_scale(firme) || estado || array_to_string(motivos, '+'), ';'
                              order by supplier_id::text collate "C", location_id collate "C", moneda collate "C")) from resto) as resto_md5;
```

**Después = antes** en `resto_md5` y `resto_n`. Las cuentas de los 4 proveedores afectados cambian como dicen D1/D2: las
FE de los servicios marcados anteriores a su marca salen (`anterior_a_la_marca`) y los 2 operativos cuentan como pago.
Humo: ledger 276 · md5 = los «después» · `select public.cc_servicios(null)` como owner responde; como manager, 42501 ·
`select count(*) from cash_movements` igual antes y después.

## Criterios de parada

Una cuenta que no es de servicio ni tiene operativos cambia (`resto_md5` distinto) · `cash_movements` cambia de cantidad
al aplicar · alguna guarda o la huella falla · Branching no queda en «All migrations are up to date».

## Vuelta atrás

`scripts/sql/276_rollback.sql` en una transacción (como migración nueva si la 276 ya está en el ledger: regla 10, el
`.sql` de la 276 se queda en `main`). Devuelve las cuatro funciones a los cuerpos exactos de la 235 (su huella compara los
md5 «antes») y saca `cc_servicios`. No hay datos que deshacer.

## Orden

1. Firma del dueño con el SHA de cabeza. 2. Humo «antes» (consulta de arriba). 3. Merge → Branching aplica la 276.
4. Humo «después» y comparación. 5. Staging: alinear a la 276 (archivo tal cual + fila del ledger, lección p).

## Decisiones propias (para el dueño)

- `factura_sin_pago` usa el **neto** (< −₡500), no el exceso: con el exceso, una factura anulada por una NC firme y su
  pendiente rechazado quedaba «sin pago», y la spec (S08) espera «al día».
- En un servicio, `otro_local` lo dicen **las dos** cuentas (la 235 solo lo pone en la que tiene el pago de más), como pide S06.
- El `estado` de la 235 queda igual; el de servicios va aparte (`estado_servicio`), para que la pantalla de hoy no vea
  estados nuevos antes de la fase 2.
- `cc_proveedores_saldos` no mete servicios en la lista de «nos deben»: van en la clave nueva `servicios`.
- Las aplicaciones de créditos 053 se restan también de un pago operativo (un pago es un pago).
- El par de Caja trae códigos (`por_pagar`, `vencida`, `pagada`, `pagada_mano`, `sin_pago`), no los textos de §2.5: los
  textos llegan con la pantalla (fase 2). Un pendiente rechazado cuenta como `sin_pago`.

## Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| | Firma del dueño sobre el SHA | |
| | Humo antes / merge / humo después | |
