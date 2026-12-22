# PASE-307 · Proveedor que se paga sin factura física (Facturas sueltas) — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/proveedor-sin-factura-fisica`, con las pantallas en el mismo PR (una firma y una validación).
>
> **Numeración:** la 306 la usa el #631 (ya aplicada en staging). Si la 307 entra antes que la 306, la 306 queda por debajo del
> último del ledger y **se renumera** en su PR. La guarda de la 307 no depende de la 306.

## Por qué

Pedido del dueño (22-dic, en el hilo de «Facturas sueltas»): hay proveedores que casi nunca dan factura en papel porque se les paga
a crédito por transferencia o con tarjeta. Sus facturas electrónicas avisaban como «Sin foto en la Bandeja» a los 3 días y llenaban
la lista con avisos que nadie puede resolver con una foto.

## Decisiones

- **Del dueño (22-dic):** marcar esos proveedores para que su factura no pida foto.
- **Tomadas por defecto con la opción recomendada; el dueño todavía puede cambiarlas:** (1) marca solo el owner (igual que la 272) ·
  (2) la factura marcada avisa a los **30 días sin pago unido** por defecto; el owner elige 15, 20, 30, 45 o 60 (la base acepta 7 a 90) ·
  (3) la marca vale también para las facturas que ya llegaron (es un umbral de aviso, no cambia datos) · (4) la fila se pone roja a los
  días elegidos + 7, como hoy a los 3 + 7.

## Qué pasa y qué no

- **Pasa:** tabla `proveedor_sin_factura_fisica` (una marca vigente por proveedor, con quién, cuándo, días y nota; la anterior queda con
  `reemplazada_en`) y RPC `proveedor_sin_factura_fisica_marcar(proveedor, activo, días, nota)`, solo owner, con su línea en
  `suppliers_bitacora` (columna `sin_factura_fisica`, «si · N días» / «no»).
- **`_fe_sueltas_calc`:** una factura **sin foto** de un proveedor marcado entra a la lista recién cuando pasan sus N días (antes 3). Si
  tiene pago unido, nunca entra (igual que hoy). El caso «emisor» (no conocemos al emisor) no cambia.
- **`fe_sueltas`:** cada fila sin foto trae `sin_papel` y `dias_aviso`. La pantalla la pone en el grupo «Sin factura física y sin pago»
  con la línea «Se paga sin factura física: avisa a los N días sin pago unido».
- **`fe_sueltas_resumen`:** cuenta aparte `sin_pago` (total y por local); `sin_foto` ya no las cuenta; «viejas» usa N + 7 para las marcadas.
  La tarjeta del Inicio suma «N sin pago» al detalle.
- **No cambia:** `fe_conciliacion`, el cruce, Caja, pagos, pendientes (I5: no escribe `cash_movements`), la 272, la 288, sagrados.
- **Al aplicarla no cambia nada:** no hay proveedores marcados; con la tabla vacía las tres funciones dan lo mismo que la 274/288.

## Huellas (md5 de prosrc sin espacios; la migración para si las de «antes» no coinciden)

| Función (cuerpo de) | antes (274) | después |
|---|---|---|
| `_fe_sueltas_calc` | `0a1045dc498a8ecf323a0b8df7ea8931` | `bfb7176a033a6743f7b17b90342fe37d` |
| `fe_sueltas` | `350c50a28f288b91921883fcc079f3dc` | `bf766b62d18b787e82a1594696eedef5` |
| `fe_sueltas_resumen` | `71a668651dd096b67fa21a9e426c1aa4` | `b656f57ac4ba2a20a2094585722adb8e` |
| `fe_conciliacion` (no cambia) | `7d8d2d4acc86b578799a6570f55d6263` | igual |

Función nueva, sin «antes»: `proveedor_sin_factura_fisica_marcar` `34f6c5160dcf474d99d8c8d615e4f43b`.

## Prueba (22-dic)

- **Prod (solo lectura, 22-dic ~14:30 -06:00):** ledger 304 · las 4 huellas de «antes» coinciden · la tabla no existe.
- **Staging (22-dic, transacción descartada, sin dejar datos):** `scripts/sql/307_pruebas.py` → **307-OK, 38 casos**; caen las **7
  mutaciones**; vuelta atrás (`307_rollback.sql`) devuelve los cuerpos con las huellas de la 274.
- **P2:** staging con 300 facturas de prueba: lista 70 ms, resumen 64 ms. Prod hoy, con los cuerpos de la 274 (base de comparación,
  sesión del owner, solo lectura): resumen ~0,8 s (la primera llamada en frío, ~2,3 s), lista de Santa Teresa ~0,37 s. La 307 suma un
  `left join` a una tabla de a lo sumo decenas de filas. Tope 2 s: **medir de nuevo en prod después del merge** (mismas consultas abajo).
- **Pantallas:** pruebas de componente por rol (ficha del proveedor y lista), sin recorrer pantallas en staging.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                         -- antes 304 o 306 · después 307
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('_fe_sueltas_calc', 'fe_sueltas', 'fe_sueltas_resumen', 'fe_conciliacion', 'proveedor_sin_factura_fisica_marcar')
 order by 1;
-- después: select count(*) from public.proveedor_sin_factura_fisica;                    -- 0 hasta que el dueño marque
-- P2 después (sesión del owner, como arriba): explain (analyze, timing off, summary on) select fe_sueltas_resumen();
commit;
```

## Criterios de parada

Guarda que no coincide · el resumen pasa de 2 s en prod · una factura con pago unido aparece en la lista.

## Después del merge (lo hace el dueño)

En Proveedores → ficha → «Datos de pago», marcar «📄 Se paga sin factura física» en los proveedores que se pagan a crédito por
transferencia o con tarjeta, y elegir los días.

## Vuelta atrás

`scripts/sql/307_rollback.sql`, como migración nueva (regla 10): borra la RPC, quita permisos a la tabla (queda como rastro) y devuelve
los tres cuerpos de la 274 tal cual. Las facturas marcadas vuelven a avisar como «sin foto» a los 3 días.

## Nota aparte (no es de esta migración)

El 22-dic, con el «Prenderlo» del dueño en el hilo, se prendió en prod el interruptor existente `fe_ajustes.cruce_exacta_auto` (mig 216):
las fotos que calzan exactas con su factura se confirman solas. 32 pasaron a conciliadas por el método exacta; quedan 0 por confirmar.

## Firma y bitácora

| Fecha y hora (CR) | Quién | Qué | Resultado |
|---|---|---|---|
| | dueño | Firma sobre el SHA de cabeza | |
| | coordinador | Merge → Branching | |
| | coordinador | Verificación en prod (solo lectura) y P2 | |
