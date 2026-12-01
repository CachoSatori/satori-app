# SPEC — Servicios sin recepción · fotos viejas ↔ FE históricas · lector de fecha FE · clasificador de servicios (mig 211)

> **Clase:** SPEC de DISEÑO / DECISIÓN. **No autoriza código**: cada parte se construye con la firma del dueño sobre sus
> decisiones (§9). **Fecha:** 2026-12-01. **Base:** `main` `a02563f1` (#410, mig 210). **Migración:** 211 (próximo libre
> según ESTADO; se reserva en `supabase/migraciones-reservadas.json` al abrir el PR de construcción, D9 del 30-nov).
> Continúa [SPEC-compras-stock-costos](../inventario/SPEC-compras-stock-costos.md) §5, §6.7 y §15 y
> [SPEC-lineas-y-costos-v2](SPEC-lineas-y-costos-v2.md) §2.1 (sugerencia 7). Mediciones: prod en SOLO LECTURA el 1-dic
> (`begin read only`; solo conteos: ningún nombre, cédula ni monto sale de la base).

## 0. En corto

- **Cuatro problemas, una migración.** (1) Las facturas de servicios (agua, luz, cable, internet, servicio técnico) no
  tienen foto ni recepción y quedan «FE sin recepción» para siempre. (2) El clasificador mira solo la unidad: una línea
  de agua por m³ o un servicio facturado por «Unid» se ofrece como **producto**. (3) Una foto de la Bandeja cuya FE es
  anterior al corte queda «falta FE» y, si es posterior al corte, se puede confirmar de foto y contar el costo dos veces
  (hallazgo 263). (4) 12 FE de dos emisores de servicios públicos están en «revisar» porque no se leyó `FechaEmision`.
- **Lo que se propone:**
  1. **Un clasificador único** `fe_clase_linea(cabys, unidad)` en la base, con gemela en TypeScript: primero el CABYS,
     después la unidad, comparando mayúsculas.
  2. **«Proveedor de servicios»** se confirma **una vez por emisor y local** (owner o contador): cierra sus facturas en el
     cruce con estado propio («Servicio · sin recepción», se paga por banco) y les pone cuenta del P&L, sin producto ni stock.
  3. **Emparejamiento histórico**, solo lectura: foto ↔ FE anterior al corte (clave; o emisor + local + total con margen +
     ≤ 7 días). La foto pasa a «Con FE histórica» y no se puede confirmar para costos: una sola compra.
  4. **Lector de fecha** según el tipo `xs:dateTime` del esquema (fracciones de cualquier largo), con el motivo
     auto-diagnóstico, y **relectura** de las 12 desde el XML que ya está guardado.
- **No toca** Caja, pagos, sagrados, ni el lector del correo. No crea productos ni movimientos de stock.

## 1. Problema, con evidencia

Rutas a `main` @ `a02563f1`.

### 1.1 Servicios sin recepción

- `fe_conciliacion` (cuerpo vigente: `supabase/migrations/209_fe_historico_costos.sql`, estado final de cada factura)
  solo conoce dos salidas para una FE sin foto: `espera_recepcion` y, vencida la ventana, `fe_sin_recepcion`. Una factura
  de agua nunca va a tener foto → aviso permanente.
- La salida de hoy es **descartarla a mano, una por una, con nota**: `src/modules/inventario/InvCruceFe.tsx` línea 98 pide
  «¿Por qué … no tiene recepción? (obligatorio; p. ej. «servicio sin entrega física»)». Eso deja la factura `descartada`,
  que no es lo que pasó.
- **Dato del dueño (1-dic):** esas facturas se pagan por transferencia **desde el banco**, no desde Caja. El cruce no debe
  esperar ni foto ni pago de Caja.
- El único lugar donde hoy se puede marcar algo por proveedor es `proveedor_compras_config` (207), que cuelga de
  `supplier_id`; y `fe_emisor_proveedor` está **vacía** en prod (0 vínculos; el alta de proveedor desde la FE es la spec
  siguiente). Por eso el diseño se apoya en la **cédula del emisor**, no en el proveedor de la Bandeja.

### 1.2 El clasificador mira solo la unidad

- `src/shared/fe/sugerencias.ts`: `UNIDADES_SERVICIO` y `esServicio` comparan la unidad **en minúsculas** (`claveUnidad` →
  `normalizar`). Consecuencias: «cm» (centímetro) se trata como «Cm» (comisiones); faltan `min` y `s`; y el CABYS no se mira.
- En `sugerirLinea`, el paso «mismo código, otra unidad» va **antes** que el de servicio, y una línea de servicio con
  unidad de mercancía sigue de largo hasta «producto nuevo»: con «Unid» sale completa («ud», factor 1) y **entra en
  «Aceptar las sugeridas» como producto**.
- Sin historial, la sugerencia de servicio devuelve `{ tipo: 'nada' }`: no propone cuenta.

### 1.3 Fotos viejas ↔ FE históricas (hallazgo 263)

- La 209 saca del cruce todo comprobante anterior al corte (`coalesce(fecha_emision, recibido_en) >= v_corte`). Sus fotos
  quedan sin pareja: `falta_fe` y después `falta_fe_vencida`, con aviso, para siempre.
- La 209 bloquea para costos las fotos **anteriores** al corte (`inv_cola`: `d.created_at >= v_corte`; `inv_foto_confirmar`:
  22023). Pero una foto **posterior** al corte cuya FE se emitió **antes** (el proveedor factura el día del pedido y
  entrega días después) no está cubierta: vence, se ofrece en la cola y, si alguien la confirma, el costo entra por la foto
  **y** por la FE histórica. Es también el ítem 18 de la cola de PROMPT-CONTINUACION («foto por fecha de subida vs FE por
  fecha de emisión»).

### 1.4 Lector de `FechaEmision`

- `src/shared/fe/parseFe.ts`, constante `FECHA`: acepta con o sin zona, pero **como mucho 6 dígitos** de fracción de
  segundo, «T» mayúscula y zona con dos puntos. Lo que no calza → `FechaEmision con formato desconocido`, fecha `null`,
  comprobante a «revisar».
- `fe_ingestar` (201) trata el mismo XML (mismo sha) como `duplicado`: **volver a mandar el correo no arregla nada**.
- Backlog M2 de la 210 (`docs/pases/PASE-210-inv-costos-rendimiento.md` §6): una FE con fecha nula cuya línea tenga regla
  rompe `inv_compras_sincronizar` del local entero (`inv_movimientos.fecha` es NOT NULL).

### 1.5 Medidas en prod (1-dic, solo lectura)

| Medida | Valor |
|---|---|
| Comprobantes · líneas · locales con FE | 1151 · 5594 · 1 |
| Ledger de prod | 210 (ESTADO ⚡ARRANQUE todavía dice 209: corregir en la entrega del día) |
| Líneas de servicio con la regla nueva (§3.1) | **288** (5,1 %) en 115 FE de 19 emisores |
| … que la regla de hoy (solo unidad) **no** ve | **76** (26 % de las de servicio): «Unid» 46 · «m³» 21 · unidad «1» 9 |
| … detectadas por unidad pero no por CABYS | 0 |
| Líneas con CABYS de división 17 o 18 | 0 (regla preventiva) |
| Divisiones CABYS presentes en servicios | 84 (123) · 54 (42) · 71 (42) · 73 (24) · 63 (18) · 69 (14) · 65 (12) · 90 (5) · 68 (4) · 82 (2) · 89 (1) · 97 (1) |
| FE con **todas** sus líneas de servicio · mixtas | 99 · 16 |
| FE solo de servicio posteriores al corte (las que hoy quedan abiertas en el cruce) | 27 |
| Reglas vigentes a producto · a cuenta | 99 · 8 |
| Reglas a **producto** sobre una línea con CABYS de servicio | **3** (ya pasó) |
| Unidad «cm» en minúscula | 0 (caso de prueba, no caso real todavía) |
| FE sin fecha · emisores · estado · motivo | 12 · 2 · «revisar» · las 12 «formato desconocido» (v4.4, con local) |
| FE históricas (antes del corte, `ok`) | 913 |
| Fotos vigentes anteriores al corte · con cédula · con clave · con total | 406 · 231 · 152 · 369 |
| … que calzan con una FE histórica: por clave · por regla (≤ 7 días), única · varias | 14 · 32 · 1 → **47 (12 %)** |
| … la misma regla con la ventana de la 207 (−15/+30) | 33 fotos con candidata, 29 únicas (no mejora) |
| Fotos posteriores al corte · que calzan con una FE histórica | 117 · **0** |
| Movimientos de costo de origen foto · `inv_foto_lineas` | 0 · 0 |
| `fe_emisor_proveedor` activos · proveedores «no emite FE» | 0 · 0 |

Lectura: el doble costo del hallazgo 263 es **latente** (0 casos, 0 fotos confirmadas): se cierra antes de que pase. El
emparejamiento hoy resuelve el 12 % de las fotos viejas; sube cuando el dueño confirme los emisores (pendiente suyo) porque
la regla necesita la cédula. 138 fotos traen una clave que no está entre las FE cargadas (lectura de la foto o FE que nunca
llegó al correo): quedan fuera del alcance de esta spec.

## 2. Fuentes oficiales y qué no se pudo verificar

| Tema | Qué dice la fuente | Fuente |
|---|---|---|
| CABYS: quién y sobre qué | Catálogo del BCCR con Hacienda; sus primeras categorías siguen la Clasificación Central de Productos (CPC) de Naciones Unidas; código de hasta 13 dígitos | [BCCR, actualización Cabys 2025](https://www.bccr.fi.cr/cr/es/noticias/listado-de-noticias/2025/actualizacion-del-catalogo-de-bienes-y-servicios-cabys-2025.html) · [La República](https://www.larepublica.net/noticia/sabe-que-es-cabys-catalogo-de-bienes-y-servicios) |
| CPC: bienes y servicios | Secciones 0 a 4 = bienes transportables; 5 a 9 = servicios. Sección 1 = «Minerales; electricidad, gas y agua» (bienes) | [CPC Ver. 2 A.C., DANE](https://www.dane.gov.co/files/sen/nomenclatura/cpc/CPC2AC.PDF) |
| División 69 | «Electricity, gas and water distribution (on own account)», dentro de la sección 6; 692 = distribución de agua por tubería | [UNSD, CPC 2.1, 69210](https://unstats.un.org/unsd/classifications/Econ/Structure/Detail/EN/1074/69210) · [69112](https://unstats.un.org/unsd/classifications/Econ/Structure/Detail/EN/1074/69112) |
| Unidades de medida | La nota 15 del anexo marca cada código como «Servicio» o «Mercancía». Servicio: Sp, Spe, St, Os, Al, Alc, Cm (comisiones), I, hora, día, minuto, segundo. Mercancía: centímetro, m³, Unid, Kg, Otros | [Anexos y estructuras v4.4 (borrador sept-2024)](https://guru-soft.com/wp-content/uploads/2024/12/DGT-R-000-2024DisposicionesTecnicasDeComprobantesElectronicosCP.pdf) |
| `FechaEmision` | Fecha y hora según RFC 3339 §5.6 «date-time»: `YYYY-MM-DDThh:mi:ss[Z\|(+\|-)hh:mm]`; el mismo anexo describe el tipo genérico DateTime como «YYYY-MM-DD HH:MM:SS» (con espacio y sin zona) | mismo anexo |

**Conclusión sobre el rango del dueño:** «sección 5–9 = servicio» es correcto y viene de la CPC, que es la base del CABYS.
El agua y la luz que factura un proveedor de servicios públicos caen en la **división 69** (sección 6): ya quedan dentro
de 5–9. Las divisiones **17 y 18** están en la sección 1 (bienes: electricidad, gas y agua como producto); la regla del
dueño las manda a gasto igual. En prod hay 0 líneas así: la regla es preventiva.

**No verificado (se confirma al construir, antes de escribir la migración):**
- La página del catálogo en bccr.fi.cr no respondió desde esta sesión: bajar el Excel oficial vigente y confirmar que las
  secciones 5–9 del CABYS son las de la CPC y los títulos de las divisiones 17 y 18 (acá salen de la CPC, no del Excel).
- El XSD v4.4 no se abrió: confirmar la enumeración exacta de `UnidadMedida` (mayúsculas de `h`, `d`, `min`, `s`, `Cm`,
  `cm`). El PDF del anexo trae los códigos con mayúscula inicial y repite «Cm» para comisiones y centímetro: justo por eso
  la comparación tiene que ser exacta contra el XSD.
- El XML crudo de las 12 FE no se leyó (bucket privado, solo service role). La causa exacta sale del paso 0 de §3.4.

## 3. Diseño

### 3.1 Clasificador de servicios y gastos

Una función **inmutable y sin `set search_path`** (para que el planificador la «inlinee», R39), solo con funciones del
sistema, y su gemela `claseLinea` en `src/shared/fe/clasificador.ts`:

```
fe_clase_linea(cabys, unidad) →
  1. k = cabys sin espacios. Si k son 13 dígitos:
       primer dígito 5–9            → 'servicio_cabys'
       dos primeros = 17 o 18       → 'gasto_cabys'
  2. u = unidad recortada, SIN pasar a minúsculas. Si u ∈ {Sp, Spe, St, Os, Al, Alc, Cm, I, h, d, min, s}
                                    → 'servicio_unidad'
  3. si no                          → null  (mercancía: sigue la cascada de producto)
```

- El CABYS va **primero**: «m³» o «Unid» con CABYS de servicio es servicio. La unidad suma lo que el CABYS no dijo.
- Un CABYS que no tiene 13 dígitos no decide: pasa a la unidad (v4.3 vieja o lectura rara).
- **En la cascada** (cliente y base) el clasificador va justo después de la regla vigente y **antes** de «mismo código,
  otra unidad». Una línea de servicio propone **cuenta**, nunca producto:
  1. la cuenta por defecto del emisor, si está confirmado como proveedor de servicios (§3.2);
  2. si no, la última cuenta usada con ese emisor en el local (lo de hoy);
  3. si no hay historial, **«Servicios»** (`pl_cuentas.id = 'servicios'`, si está activa).
  Las tres salen completas y **entran en «Aceptar las sugeridas»** (salvo D5).
- **La persona manda:** una línea clasificada como servicio se puede mandar igual a un producto, una por una y con aviso
  (§5). Queda como regla vigente y la regla vigente gana siempre. No hay tabla de excepciones.
- **Lo que ya está mal:** las reglas a producto sobre líneas de servicio (3 hoy) **no se tocan solas**; salen en una lista
  «Servicios asociados a un producto» para que owner o contador las cambien con «Cambiar» (mecanismo de la 208).
- **Límite aceptado:** la llave de aprendizaje (`_inv_unidad`, 208) pasa la unidad a minúsculas, así que «Cm» y «cm» del
  mismo proveedor y mismo código compartirían regla. No hay casos y no se cambia la llave (rompería lo aprendido).

### 3.2 Servicios sin recepción

**Una decisión por emisor y local**, no por factura (99 facturas, 19 emisores):

1. La base **propone**: un emisor con al menos una factura cuyas líneas son **todas** de servicio aparece en «Proveedores
   de servicios por confirmar». Sus facturas posteriores al corte pasan de «FE sin recepción» a **«Servicio · por
   confirmar»** (informativo, sin aviso).
2. **Owner o contador confirman** con un toque: «Es un proveedor de servicios» + **cómo se paga** (banco, por defecto; o
   Caja) + **cuenta** (propuesta: la última usada; si no, «Servicios»). O «No es de servicios» (vuelve al flujo normal y
   no se vuelve a proponer).
3. Desde ahí, **toda** factura de ese emisor en ese local con todas sus líneas de servicio, pasada o futura:
   - en el cruce queda **«Servicio · sin recepción»**: estado final, sin aviso, sin pedir foto; el pago dice «por banco
     (fuera de Caja)» y no se ofrece para agrupar con un pago de Caja;
   - sus líneas de servicio sin regla propia toman la **cuenta del emisor** (una regla de línea, si existe, gana).
4. **Precedencia:** el estado de servicio solo reemplaza a `espera_recepcion` y `fe_sin_recepcion`. Si la factura cruzó
   con una foto (por clave, por regla o a mano), está en «Para revisar», anulada por NC, rechazada o excluida, manda eso.
   Un servicio técnico pagado en efectivo con foto en la Bandeja se sigue conciliando como cualquier compra.
5. **Factura mixta** (servicio + mercadería; 16 hoy): flujo normal, porque trae algo que se recibe. Sus líneas de servicio
   igual toman cuenta.
6. **Pago por Caja:** si al confirmar se elige «Caja», las facturas siguen el flujo normal (esperan foto y pago). Existe
   para no contar dos veces un servicio que sí sale de Caja (§15 de la spec madre: «nada se cuenta dos veces»).

**Cómo llega a la cuenta del P&L, sin producto ni stock.** La cuenta de una línea de FE se resuelve en este orden y en un
solo lugar (`fe_gastos_por_cuenta`, §4):

| Orden | Fuente | Tabla |
|---|---|---|
| 1 | regla de producto vigente → la cuenta del producto | `inv_linea_producto` (208) |
| 2 | regla de cuenta vigente de esa línea | `fe_linea_cuenta` (208) |
| 3 | línea de servicio de un emisor confirmado → cuenta del emisor | `fe_emisor_servicio` (211) |
| 4 | nada → «sin cuenta», a la vista con su monto | — |

Nunca se inserta en `inv_productos` ni en `inv_movimientos`. Devengado por fecha de emisión, sin IVA, en colones al tipo
de cambio de la factura (igual que §15). Las históricas también cuentan para la cuenta (están en `fe_comprobantes_pl`).

### 3.3 Fotos viejas ↔ FE históricas

Emparejamiento **de solo lectura**, dentro de `fe_conciliacion`. No escribe nada, no toca pagos y la FE histórica sigue
fuera del cruce (209 intacta).

- **Candidatas:** facturas, tiquetes y facturas de compra históricas, leídas `ok`, no rechazadas por Hacienda ni
  reclasificadas a «otra empresa» o «personal», con su total esperado (factura − notas de crédito).
- **Fotos:** recepciones vigentes que no quedaron cruzadas con una FE del cruce ni en revisión.
- **Regla 1, por clave:** la clave de la foto = la clave de la FE histórica.
- **Regla 2, sin clave en la foto:** misma cédula del emisor (la de la foto o, si no trae, la del vínculo único del
  proveedor) · mismo local (o foto sin local) · misma moneda · total dentro del margen de la 207 (el mayor entre 1 % y el
  mínimo; o el del proveedor) · **fecha de la foto a 7 días o menos** de la emisión.
- **Resultado en la recepción:** estado nuevo **`fe_historica`** («Con FE histórica»), final y sin aviso.
  - Una sola candidata, y esa FE con una sola foto → se muestra cuál es (emisor, fecha, n.º, total) con «Ver factura».
  - Varias posibles → «Con FE histórica (N posibles)», sin elegir. **No se resuelve a mano**: para el costo alcanza con
    saber que la FE existe.
- **Orden de estados de una recepción:** cruzada con FE del cruce → en revisión → **`fe_historica`** → `recibo_sin_fe` →
  `falta_fe` → `falta_fe_vencida`. `fe_historica` va antes que `recibo_sin_fe`: si la FE existe, manda la FE.
- **Una sola compra:**
  - `inv_cola` e `inv_foto_confirmar` ya filtran por estado (`recibo_sin_fe`, `falta_fe_vencida`): con el estado nuevo la
    foto deja de ofrecerse y de poder confirmarse, sin tocar `inv_foto_confirmar`.
  - `inv_compras_sincronizar`: un movimiento de foto cuya recepción quedó `fe_historica` pasa a «reemplazado» con motivo
    `fe_historica`; si deja de calzar, vuelve (mismo mecanismo que `fe_llego` / `fe_descruzada`). Hoy hay 0 movimientos de
    foto: al entrar no cambia ningún costo.
- **Fotos anteriores al corte sin pareja** (359 hoy): hoy muestran «falta FE vencida» con aviso y nadie puede hacer nada
  (la 209 no las deja confirmar). Propuesta (D7): estado **`anterior_al_corte`** («Anterior al corte»), final y sin aviso.
  El «recibo sin FE» de un proveedor marcado «no emite FE» sigue igual.

### 3.4 Lector de fecha, relectura de las 12 y M2

**Paso 0, diagnóstico sin exponer datos.** El motivo pasa a decir la **forma** del valor, con los dígitos tapados:
`FechaEmision con formato desconocido (dddd-dd-ddTdd:dd:dd.ddddddd-dd:dd)`. No muestra la fecha y deja cada caso futuro
explicado solo. Con eso la relectura dice, antes de cambiar nada, qué traían las 12.

**Qué permite el esquema y qué acepta hoy el lector**

| Forma | ¿Válida en `xs:dateTime`? | Hoy | Propuesta |
|---|---|---|---|
| `…T10:15:30-06:00` (con zona) | sí | ok | ok |
| `…T10:15:30` (sin zona) | sí | ok, se guarda con `-06:00` | igual |
| `…T10:15:30Z` | sí | ok | ok |
| `…T10:15:30.123` (1 a 6 decimales) | sí | ok | ok |
| `…T10:15:30.1234567…` (**7 o más decimales**) | **sí** | **revisar** | **ok**; se guarda cortada a 6 decimales (no redondea) |
| `… 10:15:30` (espacio en vez de «T») | no (así lo describe el anexo) | revisar | ok, normalizada a «T» |
| `…t10:15:30z` (minúsculas, RFC 3339) | no | revisar | ok, normalizada |
| zona `-0600` o `-06` | no | revisar | ok, normalizada a `-06:00` |
| `…T24:00:00` | sí (fin del día) | revisar («imposible») | sigue a revisar (decide una persona) |
| solo fecha, otro orden, texto | no | revisar | sigue a revisar, con la forma en el motivo |

La única forma **válida en el esquema** que el lector rechaza es la de 7 o más decimales, que es como serializan la fecha
varias plataformas: es la hipótesis principal para dos emisores con sistema propio. **Hipótesis, no hecho** hasta el paso 0.
Lo demás de la tabla es tolerancia barata para no volver a pasar por esto. El control «la fecha de la clave coincide con
`FechaEmision`» no cambia. **No se inventa la fecha:** lo que no se entiende sigue en «revisar» con fecha nula (D8).

**Relectura (el reenvío no sirve: mismo sha = duplicado).**
- Función nueva `fe_releer(p jsonb)`, **solo `service_role`**, con el mismo sobre que `fe_ingestar`. Actúa solo si el
  comprobante existe, su `xml_sha256` es el del sobre (es el mismo archivo, no otra versión), y las líneas releídas son las
  guardadas (misma cantidad, mismos `numero_linea` y `total_linea`). Entonces actualiza **solo la cabecera leída**
  (`fecha_emision`, `estado_parseo`, `motivo`), con las mismas reglas de «revisar» de `fe_ingestar` (emisor nuevo,
  respuesta de Hacienda en revisión, más de una versión). No toca líneas, versiones ni el XML. Deja una fila en la
  bitácora (`resultado = 'releido'`, valor nuevo del check). Idempotente: releer dos veces da `sin_cambios`.
- **Quién la llama (D9):** un modo «releer» de la Edge `fe-ingesta` que lee el XML del bucket por clave y lo pasa por el
  lector nuevo, con `simular: true` por defecto (devuelve qué cambiaría: estado, motivo con la forma; nada más). Es Edge en
  prod: firma, regla 2. **Se coordina con el agente de `claude/fe-lector-sin-perdidas`**: es el mismo archivo de la Edge;
  uno después del otro, nunca en paralelo. El arreglo de `parseFe.ts` son pocas líneas y va en el PR de construcción de
  esta spec, salvo que esa rama ya toque `FECHA` (entonces va ahí y acá solo la relectura).
- **Las 12:** simular → leer las formas → si las cubre el lector nuevo, releer de verdad → pasan a `ok`, entran al P&L y,
  como son de emisores de servicios, a «por confirmar» (§3.2). Si alguna no queda cubierta, se para y se trae la forma.

**M2 (cinturón).** `inv_compras_sincronizar` suma `c.fecha_emision is not null` a su consulta: una FE sin fecha no genera
movimiento y no tumba al resto del local. Sus líneas salen en una lista nueva de la cola (`sin_fecha`). Hoy es inalcanzable
(una FE sin fecha está en «revisar» y no entra a `fe_comprobantes_pl`), pero deja de depender de eso.

## 4. Modelo de datos de la 211

**Guarda (R13):** la 211 reemplaza tres cuerpos y se para sin tocar nada si alguno no es el esperado (md5 medido en prod y
staging el día del pase): `fe_conciliacion` (209), `inv_cola` (209) e `inv_compras_sincronizar` (210). Si ya existe
`fe_emisor_servicio` o `fe_clase_linea`, también se para. No toca el `.sql` de ninguna migración anterior (regla 10).

### 4.1 Tabla nueva `fe_emisor_servicio`

| Columna | Tipo | Nota |
|---|---|---|
| `id` | uuid pk | |
| `location_id` | text not null → `locations` | la decisión es **por local** |
| `cedula` | text not null | mismo formato que `fe_emisor_proveedor` (207) |
| `es_servicio` | boolean not null | `false` = «no es de servicios» (no se vuelve a proponer) |
| `pago` | text not null, `banco` \| `caja` | por defecto `banco` |
| `cuenta_pl` | text → `pl_cuentas` | obligatoria si `es_servicio` |
| `nota` | text ≤ 500 | obligatoria al deshacer |
| `por`, `rol`, `en` | uuid, text, timestamptz | quién y cuándo |
| `vigente`, `reemplazada_por`, `reemplazada_en` | | registro, no edición (patrón de `fe_cruces`) |

Índice único `(location_id, cedula) where vigente`. **RLS:** lectura owner y contador todo, manager solo sus locales
(misma política que `fe_cruces_leer`); el resto y `anon`, nada. **Sin** `insert`/`update`/`delete` por la API: la escribe
solo la función.

### 4.2 Funciones

| Función | Tipo | Quién | Qué |
|---|---|---|---|
| `fe_clase_linea(cabys, unidad)` | inmutable | `authenticated` | §3.1; gemela `claseLinea` (contrato por tabla de casos compartida) |
| `fe_emisor_servicio_confirmar(local, cedula, es_servicio, pago, cuenta, nota)` | escritura | **owner y contador** (manager: 42501) | valida local, que el emisor tenga FE en ese local, cuenta activa; candado por (local, cédula); **idempotente** (mismos valores → `ya_estaba`); si cambia, la fila anterior queda no vigente. Devuelve cuántas facturas y líneas alcanza |
| `fe_emisor_servicio_deshacer(id, nota)` | escritura | owner y contador | deja la fila no vigente; las facturas vuelven a «por confirmar»; segunda vez → `ya_estaba` |
| `fe_servicios(local)` | lectura | owner, contador; manager su local | por emisor y local: estado (por confirmar · confirmado · no es de servicios), facturas, líneas, cuántas abiertas, divisiones CABYS, cuenta sugerida, facturas mixtas y la lista «servicios asociados a un producto» |
| `fe_gastos_por_cuenta(local, desde, hasta)` | lectura | owner, contador; manager su local | §3.2: monto sin IVA en colones por cuenta y origen (`producto`, `regla`, `emisor`, `sin_cuenta`), devengado. La llave se calcula **una vez por línea** en una CTE materializada (R39) |
| `fe_releer(p jsonb)` | escritura | **solo `service_role`** | §3.4 |
| `fe_conciliacion` (reemplazo) | lectura | igual que hoy | cuerpo de la 209 + (a) FE solo de servicio: `servicio_sin_recepcion` / `servicio_por_confirmar`, campos `servicio` y `pago_via = 'banco'`; (b) recepciones `fe_historica` (con `comprobante_id` o `historicas_posibles`) y `anterior_al_corte` |
| `inv_cola` (reemplazo) | lectura | igual que hoy | cuerpo de la 209 + `clase` en cada grupo (calculada con la unidad cruda) · no lista las líneas que ya toman la cuenta del emisor · lista `sin_fecha` |
| `inv_compras_sincronizar` (reemplazo) | escritura | igual que hoy | cuerpo de la 210 + M2 + foto `fe_historica` → «reemplazado» |

- **Permisos:** `revoke all … from public, anon, authenticated` y `grant execute` solo donde dice la tabla; las de lectura y
  escritura revisan rol y local adentro (`_fe_rol_compras`, `_fe_puede_local`) y calculan los locales permitidos **una
  vez** (arreglo), no por fila (R39).
- **Bitácora:** `fe_ingesta_bitacora.resultado` suma `releido` (se rehace el check).
- **Sin tabla para el emparejamiento histórico ni para la clase de la línea:** se calculan al leer; nada que quede viejo.
- **`pl_cuentas` no cambia.** Abrir «Servicios» en agua, electricidad, telecomunicaciones, alquileres es del contador (D4).

### 4.3 Multi-local

- `fe_emisor_servicio` lleva `location_id`: el proveedor de agua de Santa Teresa no es el de Nosara, y si es el mismo emisor
  se confirma en cada local (la cuenta y la forma de pago pueden diferir). Al confirmar en un local, el otro lo recibe como
  **sugerencia** («confirmado en el otro local»), no como hecho.
- Las cuatro funciones de lectura filtran por el local **efectivo** (el destino si la factura se reclasificó a otro local).
- El emparejamiento histórico exige mismo local, o foto sin local. Ninguna función asume un solo local.

## 5. Pantallas y textos (voseo interno)

**Lo que va a ver el encargado (manager):** en Cruce, las facturas de agua, luz e internet dejan de salir como «FE sin
recepción»; salen como «Servicio · por confirmar» o «Servicio · sin recepción», sin aviso. Las fotos viejas dejan de decir
«falta FE vencida» y dicen «Con FE histórica» o «Anterior al corte». No tiene que hacer nada.

**Inventario → Cruce (`InvCruceFe.tsx`)**
- Tarjeta nueva arriba, solo owner y contador: **«Proveedores de servicios por confirmar (N)»**. Cada fila: emisor · «7
  facturas, todas de servicio» · cuenta propuesta.
  - Botón **«Es de servicios»** → hoja con dos listas fijas (sin cuadros de texto, R35): «¿Cómo se paga?» (Por banco · Por
    Caja) y «Cuenta» (las de `pl_cuentas`). Confirmar: «Listo: 7 facturas quedaron como servicio sin recepción».
  - Botón **«No es de servicios»**: «Sus facturas siguen esperando recepción, como cualquier compra.»
  - El manager ve la lista sin botones: «Lo confirma el dueño o el contador.»
- Estados nuevos en `ESTADOS` (`src/shared/fe/cruce.ts`):

| Estado | Texto | Tono | Detalle al abrir |
|---|---|---|---|
| `servicio_por_confirmar` | Servicio · por confirmar | info | «Todas sus líneas son de servicio. Falta confirmar al proveedor.» |
| `servicio_sin_recepcion` | Servicio · sin recepción | ok | «No lleva foto ni recepción. Se paga por banco, fuera de Caja.» |
| `fe_historica` | Con FE histórica | neutro | «Su factura electrónica es anterior al corte: el costo sale de esa factura, no de la foto.» |
| `anterior_al_corte` | Anterior al corte | neutro | «Foto anterior al corte de facturas históricas. No se le busca factura ni entra al costo.» |

- «Descartar…» sigue existiendo, pero el ejemplo del texto deja de ser «servicio sin entrega física».
- Avisos (`avisosCompras`): ninguno de los cuatro estados nuevos cuenta como aviso.
- Una app vieja (sin estos estados) los muestra como «Para revisar» (así está hecho `parsearConciliacion`): ruido, no
  error. La pantalla y la migración van en el mismo PR.

**Inventario → Líneas y costos (`InvPorFactura.tsx`, `InvLineasCostos.tsx`)**
- Línea de servicio: 💡 «Servicio → cuenta **Servicios**» con el porqué: «por CABYS (servicio)» · «por CABYS (agua, luz o
  gas)» · «por la unidad (Sp)» · «cuenta del proveedor». «Aceptar las N sugeridas» las incluye.
- «Cambiar» → «Es un producto»: aviso antes de guardar, uno por uno: «Hacienda la clasifica como servicio. ¿Seguro que
  es un producto que se cuenta en inventario?» · «Sí, es un producto» · «No, dejarla como gasto».
- Lista «Servicios asociados a un producto (3)», owner y contador: producto, proveedor, «Cambiar a cuenta».
- Aviso si hay FE sin fecha con regla: «N factura(s) sin fecha legible: no entran al costo hasta corregirlas.»
- Foto con FE histórica: no aparece en la cola. Si alguien llega por un enlace viejo: «Esa compra ya tiene factura
  electrónica (histórica): el costo sale de la factura, no de la foto.»

**Inventario → Facturas electrónicas (control de ingesta), owner y contador**
- En «Para revisar», el motivo trae la forma de la fecha. Botón **«Volver a leer»** por comprobante, solo si se elige esa
  opción en D9; si no, la relectura la corre la sesión coordinadora con firma.

**Guía SOP:** el PR de construcción crea o actualiza la guía de Inventario / Compras en `docs/sop-app/` con estos estados y
la confirmación de proveedor de servicios (`verificado_en_commit`).

## 6. Casos de prueba (datos ficticios)

Emisores: «proveedor de agua», «proveedor de electricidad», «proveedor de internet», «técnico de refrigeración»,
«distribuidora ficticia». Locales: `local_a`, `local_b`. CABYS escritos por su prefijo (el resto, ceros hasta 13 dígitos).

### 6.1 Clasificador (la misma tabla corre en vitest y en SQL: contrato)

| # | CABYS (prefijo) | Unidad | Esperado | Por qué |
|---|---|---|---|---|
| C1 | 69… | `m³` | `servicio_cabys` → **cuenta** | agua por metro cúbico: el CABYS manda sobre la unidad |
| C2 | 23… | `Sp` | `servicio_unidad`; sin historial → **«Servicios»**, entra en «Aceptar las sugeridas» | unidad de servicio |
| C3 | 87… | `Unid` | `servicio_cabys` → **cuenta** | hoy sale como producto nuevo «ud» |
| C4 | 27… | `cm` | `null` (mercancía) | centímetro **no** es servicio |
| C5 | 71… o 23… | `Cm` | `servicio_cabys` / `servicio_unidad` | comisiones **sí** |
| C6 | 17… | `Unid` | `gasto_cabys` → cuenta | electricidad como bien |
| C7 | 18… | `m³` | `gasto_cabys` → cuenta | agua como bien |
| C8 | 23… | `Kg` | `null` | mercadería de siempre: no cambia |
| C9 | 12 dígitos, empieza con 8 | `Unid` | `null` | CABYS incompleto no decide |
| C10 | 23… | `H`, `D`, `S`, `MIN`, `sp` | `null` | mayúsculas exactas: no son `h`, `d`, `s`, `min`, `Sp` |
| C11 | 23… | `min`, `s`, `h`, `d` | `servicio_unidad` | las cuatro que faltaban o se comparaban mal |
| C12 | null o vacío | `Os` | `servicio_unidad` | sin CABYS decide la unidad |
| C13 | 84… con espacios alrededor | ` St ` | `servicio_cabys` | recorta, no cambia mayúsculas |

Cascada: (a) línea C3 con una regla vigente a producto → gana la regla, y sale en «Servicios asociados a un producto»;
(b) línea de servicio con el mismo código que una regla de producto en otra unidad → propone **cuenta**, no ese producto;
(c) emisor confirmado con cuenta «Servicios» → la línea no aparece como pendiente.
**Mutaciones:** pasar la unidad a minúsculas → caen C4 y C10 · evaluar la unidad antes que el CABYS y cortar → caen C1 y
C3 · sacar 17/18 → caen C6 y C7 · sacar `min`/`s` → cae C11.

### 6.2 Servicios sin recepción (SQL, transacción descartada)

| # | Caso | Esperado |
|---|---|---|
| S1 | FE del proveedor de agua (1 línea C1), posterior al corte, sin foto, emisor sin decidir | `servicio_por_confirmar`; no está en los avisos |
| S2 | El contador confirma (banco, «Servicios») | S1 → `servicio_sin_recepcion`, `pago_via = 'banco'`; 1 fila vigente; `inv_productos` e `inv_movimientos` sin filas nuevas |
| S3 | Confirmar otra vez con lo mismo | `ya_estaba`; sigue 1 fila |
| S4 | Confirmar con otra cuenta | fila anterior no vigente, 1 vigente nueva |
| S5 | Llega otra FE del mismo emisor | nace `servicio_sin_recepcion` |
| S6 | FE mixta del técnico (mano de obra `Sp` + repuesto `Unid` con CABYS 4…) | flujo normal (`espera_recepcion`); la línea `Sp` toma cuenta |
| S7 | FE de servicio con foto en la Bandeja que cruza por clave | `conciliada` (manda el cruce) |
| S8 | Emisor confirmado con pago «Caja» | sus FE siguen en `espera_recepcion` / `fe_sin_recepcion` |
| S9 | «No es de servicios» | flujo normal; no vuelve a proponerse |
| S10 | Deshacer con nota | vuelve a `servicio_por_confirmar`; sin nota → 22023 |
| S11 | Manager de `local_a` intenta confirmar | 42501; lo ve en la lista de su local y no ve nada de `local_b` |
| S12 | Cajero, salonero y `anon` llaman cualquiera de las funciones | 42501 o sin permiso de ejecución |
| S13 | Mismo emisor en `local_a` (confirmado) y `local_b` (sin decidir) | `local_b` sigue «por confirmar», con la sugerencia |
| S14 | `fe_gastos_por_cuenta` del mes: una línea con regla de producto, una con regla de cuenta, una por emisor, una sin nada | cuatro orígenes; la suma = total sin IVA de las FE del mes − NC |
| S15 | FE de servicio histórica (antes del corte) | no aparece en el cruce; sí suma en S14 |

**Mutaciones:** dejar confirmar al manager → cae S11 · sacar el filtro de local → cae S13 · no exigir «todas las líneas» →
cae S6 · poner el estado de servicio antes que el cruce por clave → cae S7.

### 6.3 Fotos viejas ↔ FE históricas

| # | Caso | Esperado |
|---|---|---|
| H1 | Foto anterior al corte con clave = FE histórica | `fe_historica` con su comprobante |
| H2 | **Foto posterior al corte, sin clave; FE histórica del mismo emisor y local, total dentro del margen, 4 días antes** | `fe_historica`; no está en `inv_cola.fotos`; `inv_foto_confirmar` → 22023; el costo del producto sale **una vez** (el movimiento de la FE) |
| H3 | Igual que H2 pero a 9 días | sigue `falta_fe` / `falta_fe_vencida` |
| H4 | Igual que H2 con el total fuera del margen, otra moneda u otro local | no empareja |
| H5 | Dos FE históricas calzan con la misma foto | `fe_historica` con `historicas_posibles = 2`, sin comprobante; tampoco se confirma |
| H6 | Foto ya confirmada para costos **antes** de la 211 + FE histórica que calza | al sincronizar, el movimiento de foto queda «reemplazado» (`fe_historica`); queda una sola compra vigente |
| H7 | H6 y después la FE se reclasifica a «personal» | el movimiento de foto vuelve a vigente |
| H8 | Foto anterior al corte sin ninguna candidata | `anterior_al_corte` (si D7 = sí) |
| H9 | Foto de proveedor «no emite FE» sin candidata | `recibo_sin_fe`, igual que hoy |
| H10 | FE histórica rechazada por Hacienda | no es candidata |
| H11 | Sincronizar dos veces seguidas | la segunda: 0 insertados, 0 reemplazados |

**Mutaciones:** 7 → 30 días → cae H3 · sacar el filtro de local → cae H4 · no reemplazar el movimiento de foto → cae H6.

### 6.4 Lector de fecha y relectura

| # | `FechaEmision` (ficticia) | Esperado |
|---|---|---|
| F1 | `2026-10-14T09:30:00` (**sin zona**) | `ok`; guardada con `-06:00` |
| F2 | `2026-10-14T09:30:00-06:00` y `…Z` | `ok`, tal cual |
| F3 | `2026-10-14T09:30:00.1234567-06:00` (7 decimales) | `ok`; guardada `.123456` |
| F4 | `2026-10-14T09:30:00.123456789` (9 decimales, sin zona) | `ok`; `.123456` y `-06:00` |
| F5 | `2026-10-14 09:30:00` | `ok`, normalizada |
| F6 | `2026-10-14T09:30:00-0600` | `ok`, normalizada |
| F7 | `14/10/2026` | `revisar`; motivo con la forma `dd/dd/dddd`; fecha nula |
| F8 | `2026-02-30T10:00:00.1234567` | `revisar` («imposible») |
| F9 | F3 con la fecha de la clave de otro día | `revisar` («la fecha de la clave no coincide») |
| F10 | Reloj a las 23:30 CR: F1 con hora 23:45 | el día guardado es el de Costa Rica, no el de UTC |

Relectura: R1 FE en «revisar» por F3 + `fe_releer` con el mismo sha → `ok`, fecha puesta, líneas intactas, bitácora
`releido` · R2 otra vez → `sin_cambios` · R3 sha distinto → rechazo, sin cambios · R4 emisor todavía «nuevo» → sigue en
«revisar» por ese motivo, pero con fecha · R5 `authenticated` llama `fe_releer` → sin permiso · R6 simular no escribe.
M2: FE con fecha nula forzada a `ok` y con regla → sincronizar **no** falla, 0 movimientos de esa FE, sale en `sin_fecha`.
**Mutaciones:** volver a `{1,6}` → caen F3 y F4 · no cortar a 6 decimales → cae F3 · sacar la guarda de M2 → cae M2.

## 7. Medición con volumen de prod (R39, práctica P2)

**Volumen de la semilla ficticia en staging:** 1200 FE · 5600 líneas · 50 emisores (20 de servicios) · 300 líneas de
servicio · 110 reglas (100 a producto, 10 a cuenta) · 600 fotos vigentes (400 anteriores al corte) · 900 FE históricas ·
2 locales y 2 managers. Y el peor caso: `fe_emisor_servicio` con menos de 50 filas y **sin estadísticas**.

| Llamada | Hoy (medir antes) | Meta con la 211 |
|---|---|---|
| `fe_conciliacion(local, 120)` | la de la 209 con esa semilla | ≤ 1,2× el «antes» y < 2 s |
| `fe_conciliacion(local, 400)` (la usan la cola y sincronizar) | ídem | ≤ 1,2× el «antes» y < 3 s |
| `inv_cola(local)` | ídem | ≤ 1,2× el «antes» y < 3 s |
| `inv_compras_sincronizar(local)` | ~0,9 s (PASE-210) | < 3 s; segunda corrida < 1 s |
| `inv_linea_resolver` | ~0,5 s (PASE-210) | < 1 s |
| `fe_servicios(local)` · `fe_gastos_por_cuenta(local, mes)` | nuevas | < 1 s cada una |
| `fe_emisor_servicio_confirmar` | nueva | < 1 s |

Cómo: `scripts/sql/211_pruebas.py --medir` contra staging (transacción descartada, 3 corridas, la mediana), como
`authenticated` de owner y de manager (el corte es a los 8 s), con `explain (analyze, buffers)` de las tres reemplazadas
guardado en el PR. Puntos a mirar: la clase «todas las líneas de servicio» se calcula con **una** pasada agregada sobre
`fe_lineas` de las FE de la ventana, no por factura; el emparejamiento histórico cruza por igualdad de cédula y moneda
(hash) y filtra total y fecha después; ningún `join … on x = f(fila)`. Después del pase, la misma medición en prod en solo
lectura y `pg_stat_statements` de las tres durante un día.

## 8. Vuelta atrás

- `scripts/sql/211_rollback.sql`, una transacción: vuelve `fe_conciliacion` e `inv_cola` al cuerpo de la 209 e
  `inv_compras_sincronizar` al de la 210 (letra por letra, con contrato), borra las funciones nuevas y restaura el check de
  la bitácora (las filas `releido` se conservan pasándolas a un valor permitido con el motivo, o se deja el check ampliado:
  se decide en el PASE). El `.sql` de la 211 **no** se borra de `main` si ya está en el ledger (regla 10).
- `fe_emisor_servicio` **no se borra** en la vuelta atrás: guarda decisiones de personas. Queda sin uso (las funciones
  viejas no la leen) y vuelve a servir al reaplicar.
- **Lo que no vuelve solo:** las 12 fechas releídas (dato correcto: no hay motivo para deshacerlo; el valor anterior era
  nulo y queda en la bitácora) y los movimientos de foto marcados `fe_historica` (hoy 0; el rollback los devuelve a vigente
  con motivo `fe_descruzada` si existieran).
- **Pantalla:** revert del PR de front. Con base vieja y front nuevo no pasa nada (los estados nuevos no llegan). Con base
  nueva y front viejo, los estados nuevos se ven como «Para revisar».
- **Edge:** el modo «releer» se apaga volviendo al commit anterior (Branching redespliega); no deja estado.
- Criterio de parada del pase: guarda md5 que no coincide, batería con algo en rojo, o alguna meta de §7 sin cumplir.

## 9. Decisiones para el dueño

| # | Decisión | Opciones | Recomendación | ¿Firma? |
|---|---|---|---|---|
| D1 | Cómo se cierra una factura de servicio en el cruce | **A** confirmar una vez por emisor y local (owner o contador); después se cierran solas · **B** automático por clasificador, sin que nadie confirme · **C** una por una | **A** | sí (esquema) |
| D2 | Quién confirma al proveedor de servicios | owner y contador · también el manager de su local | **owner y contador** (el manager lo ve) | sí (permisos) |
| D3 | Cómo toman cuenta las líneas de servicio | **A** cuenta por defecto del emisor al confirmarlo + regla por línea si hace falta · **B** solo línea por línea con «Aceptar las sugeridas» | **A** | sí |
| D4 | Cuenta sin historial | «Servicios» sola (como pidió el dueño) · abrir ya agua, electricidad, telecomunicaciones, alquileres | **«Servicios»** ahora; abrirla es del contador y no necesita migración | no (lo define el contador) |
| D5 | División 63 del CABYS (comidas y bebidas servidas; 18 líneas hoy) | tratarla como cualquier servicio · servicio, pero **fuera** de «Aceptar las sugeridas» (una por una) · dejarla como mercadería | **servicio, una por una**: puede ser comida comprada para revender | sí |
| D6 | Servicio pagado desde Caja | opción «Por Caja» al confirmar (flujo normal) · no ofrecerla | **ofrecerla** (evita contar dos veces) | sí |
| D7 | Fotos anteriores al corte sin pareja (359) | estado «Anterior al corte», sin aviso · dejarlas en «falta FE vencida» | **«Anterior al corte»** | sí |
| D8 | FE cuya fecha no se entiende ni con el lector nuevo | queda en «revisar» sin fecha · tomar el día de la clave | **queda en «revisar»** (no se inventa una fecha) | sí |
| D9 | Cómo se releen las 12 | **A** modo «releer» en la Edge, primero simulado · **B** botón «Volver a leer» en la app (A + pantalla) · **C** corregir la fecha por SQL desde la clave | **A** ahora; B si vuelve a pasar | **sí: Edge en prod + dato en prod** |
| D10 | Ventana del emparejamiento histórico | 7 días (pedido del dueño) · la de la 207 (−15/+30) | **7 días** (medido: la ancha no suma) | sí |
| D11 | Reglas a producto sobre servicios (3 hoy) | lista para corregir a mano · pasarlas solas a cuenta | **lista**; nada cambia solo | no |
| D12 | Entrega | **A** un PR de construcción (mig 211 + pantalla) y otro del lector + relectura (Edge) · **B** todo junto | **A**: la Edge depende del otro agente | sí (orden de pase) |

**Firma de diseño del dueño (1-dic-2026, 06:50 -06:00, por chat):** aprobadas D1–D12 con la opción recomendada, incluidas D5 (división 63 una por una, fuera de «Aceptar las sugeridas») y D6 (ofrecer «Pagado por Caja» aunque lo normal sea el banco). La migración 211 y el cambio de la Edge llevan además su firma sobre el SHA de cada PR.

## 10. Orden de construcción

| Paso | Qué | Firma | Lo ve el personal |
|---|---|---|---|
| 0 | Verificar lo de §2 «No verificado» (Excel del CABYS, XSD) y medir el «antes» de §7 en staging | no | no |
| 1 | Lector de fecha en `parseFe.ts` (motivo con la forma + formas nuevas), con sus pruebas | OK de merge (cambia lo que despliega la Edge: regla 2) | no |
| 2 | Mig 211 + clasificador gemelo + pantallas de Cruce y Líneas y costos + guía SOP | **sí** (esquema) + verificador independiente + validación física | sí |
| 3 | Modo «releer» de la Edge + `fe_releer` en uso: simular, leer formas, releer las 12 | **sí** (Edge y dato en prod) | no |
| 4 | El dueño o el contador confirman los proveedores de servicios (19 emisores, un toque cada uno) | — | sí |

Dependencias: el paso 3 necesita la 211 (trae `fe_releer`) y que el agente del lector del correo haya cerrado su rama.
Los pasos 1 y 2 no dependen de él.

## 11. Qué queda afuera y qué no se verificó

**Afuera:** alta de proveedor desde la FE y vínculo emisor ↔ proveedor (spec siguiente) · `OtrosCargos` · pantalla de
excepciones · el lector del correo (otro agente) · conciliación bancaria de las transferencias (la app no lee el banco:
«por banco» es un dato declarado, no verificado contra un extracto) · `pl_mensual` completo (acá solo
`fe_gastos_por_cuenta`) · abrir cuentas nuevas del P&L · corregir la lectura de la clave en las fotos (138 claves sin FE) ·
cambiar la llave de aprendizaje de la 208 · las funciones de la fase 1 de Líneas y costos v2 (`inv_factura_aceptar`, etc.).

**Riesgos:** (1) un servicio confirmado «por banco» que alguna vez se paga desde Caja sin foto se contaría dos veces en el
P&L (la FE y el egreso): al construir, medir los egresos de Caja con categoría de servicios posteriores al corte y, si hay,
mostrarlos al confirmar. (2) Proveedores que facturan más de 7 días antes o después no emparejan: si la foto es posterior
al corte, sigue pudiendo confirmarse; hoy son 0 y la medición de §1.5 se repite en el pase. (3) Reemplazar tres funciones
con guarda md5 exige rama congelada el día del pase (lección de la 209).

**No se verificó en esta spec:** nada corrió en staging (es solo diseño) · el contenido de los XML de las 12 FE · el XSD y
el Excel del CABYS (§2) · que los 19 emisores sean todos de servicios de verdad (lo decide quien confirma) · la pantalla
actual recorrida por rol.
