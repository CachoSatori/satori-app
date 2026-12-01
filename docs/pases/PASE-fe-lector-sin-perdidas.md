# Pase · Fase A «Lector de FE sin pérdidas y sin ruido» (Edge `fe-ingesta` + script `fe-correo`) — HECHO (1-dic)

> **Qué es:** el lector de facturas electrónicas del correo de proveedores deja de perder FE válidas por un adjunto
> vecino mal codificado y deja de marcar «fe-error» lo que no es un error (Excel del banco, respuestas de Hacienda
> raras). **Sin migración y sin tocar la base.** El código de la Edge vive en `src/shared/fe/` y en
> `supabase/functions/fe-ingesta/`: **en `main` = cambio en prod** (ESTADO regla 2, Branching despliega al mergear).
> Por eso: PR en borrador, firma del dueño sobre el SHA, y después el dueño pega el script nuevo.

## 1. Qué cambia

| # | Antes (main `a02563f1`) | Después |
|---|---|---|
| a | Un solo XML que no es UTF-8 válido (o base64 roto) → **400 al sobre entero** → el script marca «fe-error» y no reintenta → la FE válida del mismo correo **nunca se guarda** (47 correos en 90 días) | La falla es **por XML**: ese ítem queda `error` con motivo en la bitácora y el resto se procesa. La forma del sobre (fuente, lote, `b64` presente, 1 MB por XML, 20 por pedido) se sigue validando entera (400) |
| b | `MensajeHacienda` con un byte Latin-1, con texto después del cierre (separador MIME), sin `Clave` válida o «procesando» → roto → **422** | **Solo respuestas** (raíz `MensajeHacienda`, detectada en los bytes ASCII del principio ANTES de decodificar): bytes inválidos → se lee como windows-1252 con nota · cola de solo texto después del cierre (p. ej. separador MIME) → se descarta con nota; si la cola trae otro elemento («<») → `error` del ítem «contenido después de la respuesta» (422, «fe-error» visible) · sin Clave válida o «procesando» → `no_comprobante` con motivo. **FacturaElectronica / NotaCredito / NotaDebito / Tiquete / FacturaCompra siguen en UTF-8 estricto**: una FE con un byte inválido es `error` de ESE ítem. Segunda barrera: si algo leído con tolerancia resultara un comprobante, no entra |
| c | 422 si cualquier ítem es `error` | **422 solo si alguna FE (o algo que pudo ser FE) no entró.** Si todas las FE quedaron guardadas y falló solo una respuesta → **200 «fe-procesada»** (el error de la respuesta queda en la bitácora) |
| d | XML = extensión `.xml` **o tipo que contenga «xml»** → los `.xlsx` del banco iban a la Edge y daban «fe-error» (104 de 158) | XML = extensión `.xml` (también como `application/octet-stream`) **o tipo exacto** `application/xml` / `text/xml`. Zip: `.zip` o tipo exacto de zip. Un `.xlsx` queda «fe-sin-xml» |
| d | `FE_NO_PROVEEDOR` solo si el correo no traía XML | `FE_NO_PROVEEDOR` se mira **primero**, antes de los adjuntos y de `FE_REMITENTES`: todo correo de esos remitentes queda «fe-no-proveedor» y no se manda nada |
| e | — | `reprocesarErrores(desde)`: quita «fe-error» de los correos posteriores a `desde`; la próxima corrida los relee. No borra ni manda nada. Idempotente (por clave en la base; sin etiquetas en la ventana, no hace nada) |
| f | «sin XML» en un solo número | El script manda la **categoría** (`sin_xml_tipo`: `pdf` / `imagen` / `otro`; nunca nombres ni contenido) y la bitácora la guarda en `motivo` (`sin_xml_pdf`, `sin_xml_imagen`, `sin_xml_otro`). **Sin columna ni check nuevo** |

Lo que se tolera en una respuesta (windows-1252, cola) vuelve en `motivo` del resultado y queda en el log de la Edge
(`console.warn`, sin contenido). **No queda en la bitácora:** la fila de una respuesta la escribe
`fe_respuesta_registrar` con su propio motivo. Guardarlo ahí exige cambiar esa función → **migración aparte** (pendiente).
Lo mismo para mostrar `sin_xml_pdf` / `sin_xml_imagen` separados en la pantalla (cambiar `fe_ingesta_resumen`).

Compatibilidad: Edge nueva + script viejo funciona (sin categoría: `motivo` nulo, como hoy). Script nuevo + Edge vieja
también (la Edge vieja ignora `sin_xml_tipo`). Orden recomendado igual: primero la Edge (merge), después el script.

## 2. Qué NO cambia

Sin migración, sin datos, sin secretos. `fe_ingestar`, `fe_respuesta_registrar` y el resumen, iguales. Ningún sagrado
(`tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`; `posFiscal.ts` solo en `staging`).
Ninguna pantalla: la pestaña «📨 Facturas electrónicas» se ve igual (con menos errores).

## 3. Firma de la Edge

| Qué | Valor |
|---|---|
| Función | **`fe-ingesta`**, `verify_jwt = false` (sin cambio en `config.toml`) |
| Archivos que cambian el paquete | `src/shared/fe/{sobreFe,parseFe,xmlMini,ingestaFe}.ts`, `supabase/functions/fe-ingesta/index.ts` |
| SHA a firmar | el de la cabeza del PR con Gate verde (va en el cuerpo del PR) |
| Despliegue | por merge → Branching (regla 2). **Nada se despliega a mano** |

## 4. Humo después del merge (solo lectura)

1. `list_edge_functions` de prod: `fe-ingesta` con **versión nueva** y **`ezbr_sha256` distinto** del anterior (anotar
   los dos acá); `verify_jwt = false`; las otras Edge con la **misma** versión y hash que antes. Check «Supabase Preview» en success.
2. En el editor de Apps Script, `correr` a mano una vez: en «Ejecuciones» termina sin error y la Edge contestó **200**
   (latido); la pestaña muestra «Última ingesta: hace N min».
3. Logs de `fe-ingesta`: ningún 400 nuevo.

**Vuelta atrás:** revert del merge (vuelve el paquete anterior; ningún dato que deshacer). En el script: volver a pegar el
`Codigo.gs` anterior. Los correos destrabados por `reprocesarErrores` con la Edge vieja volverían a quedar «fe-error»,
sin pérdida (todo es idempotente).

## 5. Guía para el dueño (después del merge y del humo)

**Paso 1 — pegar el script nuevo.** En la cuenta de Gmail de proveedores: script.google.com → proyecto «fe-correo» →
archivo `Codigo.gs` → seleccionar todo y borrar → pegar el `scripts/apps-script/fe-correo/Codigo.gs` del repo (de
`main`, ya mergeado) → Guardar (💾). `appsscript.json` no cambia.

**Paso 2 — cargar `FE_NO_PROVEEDOR`.** ⚙️ «Configuración del proyecto» → «Propiedades del script» → «Editar propiedades
del script» → agregar (o editar) `FE_NO_PROVEEDOR` con las direcciones del banco que manda las liquidaciones del
datáfono, separadas por coma. Puede ser la dirección completa o todo el dominio con la arroba adelante (arroba + dominio,
sin nada antes). Las direcciones van **solo ahí**, nunca al repo ni al chat. Guardar.
> Ojo: todo lo que llegue de esos remitentes queda «fe-no-proveedor» y no se lee, traiga lo que traiga. Si el banco
> alguna vez manda una FE propia (comisiones), va a quedar ahí: no pongas el dominio entero si el banco factura desde él.

**Paso 3 — reprocesar los errores desde el 1-sep, una vez.** En «Propiedades del script», agregar
`FE_REPROCESAR_DESDE` = `2026/09/01` y guardar. Arriba, elegir la función `reprocesarErrores` → «Ejecutar». En el
registro tiene que decir «reprocesarErrores: N correos sin «fe-error» desde 2026/09/01». Si además dice
«OJO: FE_DESDE es …», bajar `FE_DESDE` a `2026/09/01` (si no, los correos anteriores a `FE_DESDE` no se releen).
> **Ojo: bajar `FE_DESDE` (o usar una ventana vieja) no relee solo los «fe-error».** Cada corrida toma TODO correo con
> adjunto de esa ventana que no tenga ninguna etiqueta `fe-*`, así que también se leen **por primera vez** los correos
> que nunca se procesaron. Es esperable y no duplica nada: la base es idempotente por clave (lo que ya estaba queda
> «duplicado»). Lo nuevo puede sumar trabajo en «revisar» (emisores sin confirmar, sumas que no calzan) y, si la FE es
> anterior al corte de la 209, entra solo para costos.
Después elegir `cargaHistorica` → «Ejecutar», y repetir hasta que termine en segundos (cada corrida toma hasta 150
correos). Correr `reprocesarErrores` dos veces no hace daño: la segunda dice 0.

**Paso 4 — comprobar que entraron.**
- En Gmail, buscar `label:fe-error after:2026/09/01`: tienen que quedar pocos (solo FE de verdad ilegibles o zip dentro de zip).
- `label:fe-no-proveedor` muestra las liquidaciones del banco; `label:fe-sin-xml` los correos solo con PDF, imagen o Excel.
- En la app, Inventario → «📨 Facturas electrónicas»: el día de hoy suma «nuevo» y «duplicado» (los duplicados son los
  que ya habían entrado: está bien), y la lista de errores ya no trae «base64 o UTF-8 inválido» ni «MensajeHacienda sin Clave válida».
- Si querés el número exacto (solo lectura, lo corre la coordinadora):
  ```sql
  begin read only;
  select resultado, coalesce(motivo, '') as motivo, count(*) from public.fe_ingesta_bitacora
  where ts >= now() - interval '1 day' group by 1, 2 order by 3 desc;
  rollback;
  ```
- Cuando termine, borrar la propiedad `FE_REPROCESAR_DESDE` (no hace falta, pero deja limpio).

## 6. Pruebas y medición

- Casos del buzón con forma real y datos ficticios (`src/shared/fe/lectorSinPerdidas.test.ts`, `scripts/apps-script/fe-correo/feCorreo.test.ts`):
  T1, T2, T3, T4, T5, T6, T11, T12, reproceso idempotente, y el contrato «FE con un byte inválido = error de ese ítem».
- Medición P2 (Node 22, 2 vCPU, contenedor de la sesión): `validarSobre` + parseo de un sobre con 20 XML de ~1 MB
  (1560 líneas c/u): mediana **~840 ms** (validar ~180 ms + parsear ~660 ms). Un sobre real no pasa de 2 MB de cuerpo
  (cabe un XML de ~1 MB): **~60 ms**. Meta: < 2 s de CPU por pedido (límite de CPU de las Edge de Supabase); el peor
  caso imposible (20 × 1 MB, 20 MB de cuerpo) queda en ~0,8–1,1 s. NO medido en Deno ni en staging: es código puro sin base
  (no recorre historial); la medición en la Edge real queda para el humo (tiempo de la corrida en los logs).

## 7. Bitácora

| Fecha (CR) | Quién | Qué |
|---|---|---|
| 2026-12-01 | agente (Opus 5.5) | PR en borrador con Gate verde; sin despliegue |
| 2026-12-01 07:37 (-06:00) | dueño | Firma sobre `a8559c4d`, OK condicionado (SHA que resulte de traer main, solo ese cambio, Gate verde) → merge `8dbb4bc0` como `2c890487` (07:46) |
| 2026-12-01 07:46 | humo (solo lectura) | `fe-ingesta` v7 desplegada por Branching; `ezbr_sha256` `551e841c…`; `verify_jwt` false; el código nuevo está presente (windows-1252, `colaConMarcado`) |
| 2026-12-01 | dueño | Pasos hechos: script nuevo pegado · `FE_NO_PROVEEDOR` cargada (un solo remitente del banco; sin datos en el repo) · `reprocesarErrores` desde 2026/09/01 desmarcó 160 correos |
| 2026-12-01 08:35–08:38 | corrida automática | Procesó los 160: 48 FE nuevas, 8 duplicadas, 4 respuestas «procesando» como `no_comprobante`, 0 errores |
| 2026-12-01 08:42 | dueño | Gmail `label:fe-error after:2026/09/01` = 0. `FE_REPROCESAR_DESDE` borrada |

**Pendiente que dejó:** una de las FE recuperadas trae respuesta de Hacienda «rechazado»: queda para el contador (sin datos en el repo).
