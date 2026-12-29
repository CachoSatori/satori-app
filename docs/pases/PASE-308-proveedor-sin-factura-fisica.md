# PASE-308 · Proveedor que se paga sin factura física (Facturas sueltas) — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/proveedor-sin-factura-fisica`, con las pantallas en el mismo PR (una firma y una validación).
>
> **Numeración:** se armó como 307; la 307 quedó para el cierre del conteo (#635) y esta pasó a **308** (R16, 22-dic). No depende de la
> 306 ni de la 307: si entra antes que la 307, la 307 se renumera en su PR.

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
  `viejas_sin_pago` dice cuántas de las «viejas» son de proveedores marcados: el Inicio no les dice «de más de 7 días».
- **Unión de proveedores (decisión del dueño, 22-dic):** disparador `trg_sin_factura_fisica_union` en `suppliers`, al escribir
  `fusionado_en`. **Una unión nunca apaga un aviso sola.** La app no tiene herramienta para unir: es un script firmado.

  | Absorbido | El que queda | Resultado en el que queda |
  |---|---|---|
  | marcado, N días | sin decisión y sin facturas que ya avisan | marcado, N días |
  | marcado | sin decisión y con alguna factura que ya avisa | sigue sin marca: se decide a mano en su ficha |
  | marcado, N días | marcado, M días | marcado, el plazo más corto (avisa antes) |
  | marcado | el dueño se la sacó | sigue sin marca |
  | sin marca | cualquiera | no cambia |

  - **«Ya avisa»:** sale de `_fe_sueltas_calc`, la cuenta de la tarjeta del Inicio: sin foto a los **3 días** o más y sin pago unido. No
    es solo lo rojo (más de 7 días): con ese corte, la unión apagaría los avisos de 3 a 7 días. Las que están en «Más tarde»
    también frenan, porque iban a volver a avisar.
  - **Si no pasa:** la marca del absorbido queda como estaba y la bitácora del que queda dice por qué.
  - **Quién une:** la fila y la bitácora quedan a nombre de quien unió; un script sin usuario queda como «sistema» (`por` vacío). El
    contador puede escribir `fusionado_en` por la API (245, sin cambios), pero no mueve ninguna marca: no puede ponerla en la ficha.
  - **Deshacer la unión** (`fusionado_en` → null) no mueve marcas: la que pasó **queda en el que la recibió** y el absorbido vuelve sin
    ella; se corrigen a mano en cada ficha. Cambiar el destino tampoco las mueve.
  - **Al revés también:** si el absorbido tiene facturas que hoy avisan y el plazo con que se queda el que queda (o su marca de la 272)
    las callaría, **la unión no se hace**: error que dice cuántas son y qué hacer (resolverlas, o que el dueño saque la marca o baje el
    plazo). No cambia nada. Vale igual con dos marcas cuando une el contador, porque ahí el plazo más largo no baja.
  - **Sin ningún dueño activo** y con marcas de por medio, la unión no se hace y lo dice. Sin marcas no lo necesita: une como siempre.
  - **Script de unión:** [`scripts/sql/308_unir_proveedores.sql`](../../scripts/sql/308_unir_proveedores.sql), que reemplaza los pasos 3 a 5
    de PASE-231 §6 (los pasos 1 y 2 van antes). Orden: [1] guarda qué facturas avisan · [2] une, escribiendo `fusionado_en` · [3] mueve
    la cédula · [4] compara, y si una factura **sin resolver** dejó de avisar aborta todo. Con [3] antes de [2] el disparador no ve lo que se apaga: lo frena [4].
  - **Qué cuenta [4] como perdida:** la que sigue sin resolver según el Cruce de compras (`espera_recepcion`, `fe_sin_recepcion` o
    `servicio_por_confirmar`) y dejó de avisar. **No cuenta** la que al unir quedó conciliada o con recepción por revisar (la factura
    estaba en uno y la foto con el pago en el otro: es lo más común).
  - **Si el que se apaga ya estaba de baja**, sus facturas avisan como «No conocemos al emisor» desde el primer día. Al unir ya se sabe
    de quién son: las de 0 a 2 días se callan y vuelven a avisar a los 3, y eso no frena. Sí frena si el que queda tiene una marca, o si
    la factura pasa a «servicio por confirmar», que no avisa (**también con 0 a 2 días**: esa no vuelve a avisar a los 3). El mensaje dice
    cuál de las dos causas es y qué hacer; el de la marca aclara que después de unir se puede volver a poner.
  - **El disparador es más estricto que [4]:** con marca en el que queda, frena antes de mover la cédula y cuenta también las que al unir
    quedarían conciliadas. Es del lado seguro: nada cambia y se resuelve como dice el mensaje.
  - **Lo que este control no ve:** mover la cédula a mano a un proveedor marcado también apaga avisos, sin freno ni rastro de cuántos. Pasa
    al cambiarla por la API, o en Cruce de compras → «Proveedor de…» (solo el dueño), que vincula el emisor a otro proveedor. Antes de
    hacerlo, mirar en «Facturas sueltas» si ese emisor tiene facturas que avisan. Una unión escrita a mano por la API tampoco tiene [4]:
    ahí cuida solo el disparador.
  - No toca Caja ni pagos. La marca de la 272 y las cuentas de la 275 siguen sin pasar solas.
- **Entre el deploy y la migración:** la ficha dice «Esta marca todavía no se puede usar…» y lo demás funciona igual.
- **No cambia:** `fe_conciliacion`, el cruce, Caja, pagos, pendientes (I5: no escribe `cash_movements`), la 272, la 288, sagrados.
- **Al aplicarla no cambia nada:** no hay proveedores marcados; con la tabla vacía las tres funciones dan lo mismo que la 274/288.

## Huellas (md5 de prosrc sin espacios; la migración para si las de «antes» no coinciden)

| Función (cuerpo de) | antes (274) | después |
|---|---|---|
| `_fe_sueltas_calc` | `0a1045dc498a8ecf323a0b8df7ea8931` | `315683caa54577f271d7a24930280479` |
| `fe_sueltas` | `350c50a28f288b91921883fcc079f3dc` | `e01b862bc2201c2f690b96f25a907009` |
| `fe_sueltas_resumen` | `71a668651dd096b67fa21a9e426c1aa4` | `cc6aa17fb7852aa10a4fb1b7d5cfd2fd` |
| `fe_conciliacion` (no cambia) | `7d8d2d4acc86b578799a6570f55d6263` | igual |

Función nueva, sin «antes»: `proveedor_sin_factura_fisica_marcar` `e45c5b6fb69adff49ec2b0a49561fe75` · `_sin_factura_fisica_union`
`2fae3ed5aba8d064e57ef61d32071b77` · `_fe_sueltas_avisan` `a931b19c31673b1942ef1c459e4eae95` (interna, sin permisos).

## Prueba (22-dic)

- **Prod (solo lectura, 22-dic ~14:30 -06:00):** ledger 304 · las 4 huellas de «antes» coinciden · la tabla no existe.
- **Staging, primera versión (22-dic, transacción descartada, sin dejar datos):** `scripts/sql/308_pruebas.py` (entonces 307) → **OK, 38 casos**; caen las **7
  mutaciones**; vuelta atrás (`308_rollback.sql`) devuelve los cuerpos con las huellas de la 274.
- **Versión actual (22-dic, ronda 4: cambió solo el script de unión), staging**, transacción descartada: **OK, 51 casos**, caen las
  **29 mutaciones**, vuelta atrás y reaplicación ok; lista 70 ms y resumen 67 ms con 300 facturas. Antes y después, iguales: ledger 307, funciones, disparadores, Caja y
  proveedores. También en Postgres 16 local, en una base sin movimientos de caja. «Sin dueño activo» se probó cambiando el rol que
  busca la función (la base no deja apagar al último dueño).
- **Ensayo del pase (24-dic, Postgres 16 local, solo el script de unión):** caso nuevo X17 → X18 (proveedor de baja con una factura de servicio de 1 día): con el
  script anterior se unía y la factura dejaba de avisar para siempre; ahora aborta. **OK, 51 casos**, caen las **30 mutaciones** (m30 nueva). Falta repetirla en staging.
- **Renumeración:** los cuerpos de la 308 difieren de los probados en staging solo en el número dentro de comentarios y mensajes
  (307 → 308, cambio mecánico); por eso cambiaron las huellas de «después». La lógica es la misma.
- **P2:** staging con 300 facturas de prueba: lista 70 ms, resumen 64 ms. Prod hoy, con los cuerpos de la 274 (base de comparación,
  sesión del owner, solo lectura): resumen ~0,8 s (la primera llamada en frío, ~2,3 s), lista de Santa Teresa ~0,37 s. La 308 suma un
  `left join` a una tabla de a lo sumo decenas de filas. Tope 2 s: **medir de nuevo en prod después del merge** (mismas consultas abajo).
- **Pantallas:** pruebas de componente por rol (ficha del proveedor y lista), sin recorrer pantallas en staging.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                         -- antes 307 · después 308
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('_fe_sueltas_calc', 'fe_sueltas', 'fe_sueltas_resumen', 'fe_conciliacion', 'proveedor_sin_factura_fisica_marcar',
                   '_sin_factura_fisica_union', '_fe_sueltas_avisan')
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

`scripts/sql/308_rollback.sql`, como migración nueva (regla 10): borra la RPC, el disparador de la unión y su lectura interna, quita permisos a la tabla (queda como rastro) y devuelve
los tres cuerpos de la 274 tal cual. Las facturas marcadas vuelven a avisar como «sin foto» a los 3 días.

**Volver a ponerla:** el mismo cuerpo de la 308 en una migración nueva, con otro número (la guarda del ledger frena la 308 si ya está).
La tabla que dejó la vuelta atrás se reusa y las marcas vuelven a valer (caso R3). Las uniones hechas mientras tanto no movieron marcas.

## Nota aparte (no es de esta migración)

El 22-dic, con el «Prenderlo» del dueño en el hilo, se prendió en prod el interruptor existente `fe_ajustes.cruce_exacta_auto` (mig 216):
las fotos que calzan exactas con su factura se confirman solas. 32 pasaron a conciliadas por el método exacta; quedan 0 por confirmar.

## Firma y bitácora

| Fecha y hora (CR) | Quién | Qué | Resultado |
|---|---|---|---|
| | dueño | Firma sobre el SHA de cabeza | |
| | coordinador | Merge → Branching | |
| | coordinador | Verificación en prod (solo lectura) y P2 | |
