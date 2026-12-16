# PASE-275 · Proveedor con varias cuentas de receptor: pendiente / otra empresa / normal por cuenta

> Plata y esquema: **firma del dueño con el SHA**. Entra por merge (Branching aplica la 275 y redespliega la Edge
> `fe-ingesta`, que toma `src/shared/fe/parseFe.ts`). Nada a mano en prod. Rama `claude/proveedor-cuentas-receptor`.

## Diagnóstico (prod, solo lectura, 16-dic, ledger 273)

- El proveedor X (ferretería) factura a la **misma cédula** del receptor. La «cuenta» aparece **solo** dentro de los
  paréntesis de `Receptor/Nombre` (y `NombreComercial`) del XML: «SOCIEDAD ( CUENTA A )». Dirección (`OtrasSenas`),
  correo y teléfono del receptor son iguales en las tres cuentas; `Otros/OtroTexto` viene vacío.
- El **código de cliente** que el proveedor imprime al lado del nombre («NNNN SOCIEDAD ( CUENTA A )») sale **solo en el
  PDF**, no en el XML. Por eso la regla es por el texto de la cuenta, no por número.
- `fe_comprobantes` no guardaba el nombre del receptor (solo la cédula): el dato no estaba en la base. Se leyó de los XML
  originales del correo de proveedores.
- FE del proveedor X desde el 1-nov: **33** = 27 cuenta A (restaurante) · 3 cuenta B · 3 cuenta C. Desde mayo: 139 (todas
  de la misma cédula receptora). El emisor ya está vinculado a su proveedor (`fe_emisor_proveedor`); no tiene marca de la
  272 ni clasificaciones.

## Qué pasa y qué no

- **Pasa:** columna `fe_comprobantes.receptor_nombre` (la llena `fe_ingestar` con lo que manda la Edge nueva); tabla de
  reglas por proveedor y cuenta (`proveedor_fe_cuenta_regla`, solo owner, con bitácora y línea en `suppliers_bitacora`);
  trigger que clasifica «otra empresa» (207) y, si el nombre llega tarde, pide el pendiente a la 272; el trigger de la
  272 queda frenado para cuentas que no son «pendiente» de un proveedor **con reglas**. Sección «Cuentas del receptor»
  en la ficha del proveedor. Guía 6.15 al día.
- **No pasa:** no cambia `_fe_pendiente_generar` ni escribe `cash_movements` (I5: la 275 no está en la lista blanca y no
  la necesita); no toca `fe_conciliacion`, `fe_reclasificar`, la vista `fe_comprobantes_pl`, sagrados ni cierres. Las FE
  anteriores a la regla no cambian. Proveedores sin reglas: todo igual que hoy.
- **Requisito para «pendiente»:** el proveedor necesita además la marca «Factura solo electrónica: genera su pendiente»
  (272). La ficha avisa si falta.

## SHA y huellas

- `fe_ingestar(jsonb)`: antes `md5(prosrc) = eba0017160e7dde30500bac88a776a6b` (212; prod = staging el 16-dic) → después
  `f9cb617f086ed7c0ffcd83e5d62a547b`.
- `_fe_comprobante_genera_pendiente()`: antes `b91dcefb996c020d58d5f50f10985deb` (272) → después
  `5434675660a0efedea724e6b5526814b`.
- Archivo `supabase/migrations/275_fe_cuenta_receptor.sql`: sha256 `4e2d4ac196b59b3b72ca37424dce12880d7cfab000b84af17d61ecdc547494be`
  (ronda 2: solo cambió un comentario de cabecera, `.mjs` → `.ts`; los md5 de los cuerpos no cambian y la batería
  armada por `275_pruebas.py` es byte a byte la misma que se corrió en la ronda 1).
- La migración se para sin tocar nada si alguno de los «antes» no coincide, si la 273 no está en el ledger o si algo de
  la 275 ya existe. La huella final verifica los «después», triggers y permisos.
- Edge `fe-ingesta` en prod **antes del merge: versión 37**, `verify_jwt = false` (leído el 16-dic; el pedido decía v36:
  Branching la reempaquetó). `supabase/config.toml` **sin cambios**. Después del merge: comparar el contenido
  (`get_edge_function` vs `main`, no `ezbr`) y que `verify_jwt` siga en `false`.

## Prueba en staging (transacción descartada)

`python3 scripts/sql/275_pruebas.py` arma la batería; se corrió con el conector «Supabase STAGING» (ledger 273):
**275-OK, 30 de 30, 7 mutaciones muerden** (m1 sin freno en la 272 · m2 no clasifica · m3 sin fecha de la regla · m4
el contador también guarda · m5 el nombre tarde no genera · m6 frena también las NC · m7 cuenta por el nombre entero).
En la corrida, `fe_ingestar` se armó con `replace` sobre el cuerpo vivo y la vuelta atrás restauró los cuerpos guardados;
la huella de md5 (igual a la del archivo) prueba que son el mismo texto.

**P2 (600 FE):** 300 de cuenta A (generan pendiente) + 300 de cuenta B (se clasifican) con la 275: **6,9 s** (~11 ms por
FE, casi todo la generación de la 272). El bloque «sin 275» (600 FE de un proveedor marcado sin reglas → 600 pendientes
de la 272) tardó 73 s: no es comparable (mide la 272 generando, no la 275). Volumen real: ~5 FE por semana de este
proveedor.

## Humo antes y después (prod, solo lectura)

Antes: `select max(version)` = 273 o 274 · md5 de las dos funciones = los «antes» · `fe-ingesta` v37.
Después: ledger con la 275 · md5 = los «después» · `trg_fe_comprobante_cuenta_receptor` existe · `select count(*) from
fe_comprobantes where receptor_nombre is not null` crece con la primera FE nueva · `fe-ingesta` versión nueva con
`verify_jwt = false`.

## Puesta en uso (el dueño, en la app, después del merge)

0. **No cargar ninguna regla hasta ver el nombre del receptor con datos en prod**, o sea: después del deploy de
   `fe-ingesta` nueva (humo de «Después») **y** del reparseo (abajo). Motivo: una FE sin `receptor_nombre` no tiene
   cuenta; con reglas puestas cuenta como «sin regla» y **no genera pendiente** (ver «Límites aceptados»). Comprobación
   (prod, solo lectura; el id del proveedor sale de la ficha, no va al repo ni al chat):

   ```sql
   select public._fe_receptor_cuenta(c.receptor_nombre) as cuenta,
          count(*) as fe, max(c.fecha_emision) as ultima
     from public.fe_comprobantes c
     join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo
    where ep.supplier_id = '<id del proveedor>'
      and c.fecha_emision >= '2026-11-01'
    group by 1 order by 1;
   ```

   Sigue solo si **no** hay fila con `cuenta` nula (o las que quedan se explican) y los conteos dan lo esperado
   (desde el 1-nov: 27 / 3 / 3), y si al menos una FE **nueva** (recibida después del deploy) trae su cuenta.
1. Ficha del proveedor X → marca «Factura solo electrónica: genera su pendiente» (si no está).
2. «Cuentas del receptor»: cuenta A → «Genera su pendiente en Caja»; cuenta B y cuenta C → «Otra empresa». Si una
   cuenta no aparece en la tabla, «Agregar» pide elegir qué hacer (no trae nada preseleccionado). La confirmación dice
   qué pasa con las cuentas **sin** regla (dejan de generar pendiente y no se clasifican solas) y avisa con ⚠ si,
   con la marca puesta, ninguna cuenta quedaría en «Genera su pendiente».

## Reparseo de las FE existentes (script aparte, con firma; antes de cargar reglas)

`scripts/fe/275-reparseo-receptor.ts` (`node --experimental-strip-types …`): baja cada XML de Storage y llama a
`fe_receptor_completar` (solo service_role), que llena `receptor_nombre` **solo si está vacío** y **solo con el XML de su
sha**. Sin `--aplicar` solo cuenta por cuenta (sin nombres ni montos). Pide `CONFIRMO_REF` igual al ref de la URL. Lo
corre el dueño en su terminal; el secreto nunca va al repo ni al chat. Esperado desde el 1-nov para el proveedor X: 27 / 3 / 3.

## Límites aceptados y choques (ronda 2)

- **V1 · FE de la cuenta «pendiente» emitida antes de la regla y recibida después:** con reglas puestas su destino es
  `antes_de_la_regla` y el trigger de la 272 queda frenado: **no genera pendiente** (sin reglas sí lo habría generado).
  Lo mismo para una FE sin `receptor_nombre` (Edge vieja o sin reparseo): es «sin regla». Límite aceptado: el arreglo
  no es trivial (habría que decidir qué hace una FE «antes de la regla» de las cuentas B/C, que hoy tampoco generan, y
  cambia la huella del trigger de la 272 y la batería). Mitigación: cargar las reglas recién con el paso 0 de «Puesta
  en uso» y, si una FE queda sin pendiente, el pendiente se carga a mano en Caja como cualquier otro.
- **V2 · una sola regla cambia a todas las cuentas:** con **cualquier** regla vigente (también «Normal»), el proveedor
  pasa a «con reglas» y las cuentas sin regla dejan de generar el pendiente de la 272. La base queda así en esta ronda;
  la ficha lo dice en la confirmación, en el texto de la sección y con ⚠ si no queda ninguna cuenta «pendiente».
  Propuesta para otra ronda (no hecha): que «Normal» no cuente para «con reglas», o un destino por defecto del proveedor.
- **La 275 escribe clasificaciones fuera de `fe_reclasificar`:** el trigger inserta en `fe_clasificaciones` (rol
  `regla_275`) sin tomar el lock de `fe_reclasificar` (`pg_advisory_xact_lock('fe-clase:' || id, 207)`). Lo que impide
  dos clasificaciones vigentes es el índice único parcial `fe_clasificaciones_vigente_uq (comprobante_id) where vigente`
  (207). Si chocan (solo posible en el UPDATE del reparseo o de una relectura: en el INSERT la FE todavía no es
  visible para nadie): si pierde el trigger, el 23505 lo ataja su `exception` (warning, `fe_cuenta_aplicada.resultado
  = 'error'`) y la ingesta o el reparseo siguen; queda la clasificación de la persona. Si pierde `fe_reclasificar`, la
  persona ve el error y al reintentar reemplaza la de la regla (la persona manda). Nunca quedan dos vigentes.

## Criterios de parada

Cualquier guarda o huella que falle · una FE de cuenta B/C con pendiente generado · una clasificación de una persona
pisada · `fe-ingesta` con `verify_jwt = true`.

## Vuelta atrás

`scripts/sql/275_rollback.sql` (como migración nueva si la 275 ya está en el ledger, regla 10). Paso 1 (siempre): saca el
trigger de la 275 y devuelve `fe_ingestar` (212) y el trigger de la 272 a sus cuerpos de antes (md5 = los «antes»). Paso
2 solo si la regla nunca clasificó una FE: saca funciones, tablas y la columna. Las clasificaciones ya hechas quedan
(son decisiones vigentes; se corrigen con «Reclasificar»). Los pendientes ya creados quedan en Caja como cualquier otro.
La Edge vieja con la columna nueva funciona (manda `null`); la Edge nueva sin la 275 también (la base ignora el campo).

## Decisiones propias (para el dueño)

- Regla por **texto de la cuenta** (no por número: el número no está en el XML).
- Editar reglas: **solo owner** (deciden plata); el contador las ve.
- Con reglas puestas, una cuenta **sin regla** o sin paréntesis **no hace nada automático** (ni pendiente ni clase).
  Una regla «Normal» también cuenta como regla (V2, arriba).
- «Agregar» cuenta **no** trae destino preseleccionado: obliga a elegir (ronda 2).
- «Pendiente» **requiere** la marca de la 272 (no se pone sola).
