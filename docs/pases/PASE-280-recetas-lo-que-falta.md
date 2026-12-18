# PASE-280 · Recetario: «Recetas · lo que falta» (encuesta al jefe del área en Satori Conteo)

**Firma del dueño requerida** (esquema). Rama `claude/encuesta-recetas`. Decisión del dueño (18-dic, por el coordinador):
lo que le falta a cada ficha técnica como una encuesta de una pregunta por pantalla para el jefe de cada área, ordenada por
la venta que destraba, con el patrón de la encuesta de ubicación (269). Las respuestas no tocan las fichas.
**Firma: PENDIENTE** (SHA a fijar en el PR).

## Qué hace y qué no
- Tablas nuevas (RLS prendida, sin políticas ni grants; solo por funciones; ninguna columna de plata):
  - `inv_receta_preguntas`: una duda concreta de una ficha de `inv_receta_importacion.dudas` (receta + clave única), con
    tipo (insumo · cantidad · rinde · combo · sin_ficha · sin_ingredientes), texto, contexto («En la ficha dice»), opciones,
    respuestas admitidas, familia de unidad exigida, área del jefe (barra | cocina; sushi → cocina) y estado
    pendiente · salteada · respondida · anulada.
  - `inv_receta_respuestas`: **solo inserción** (disparador de la 246). Empleado (jefe), aparato, hora del servidor, valor;
    `id_cliente` único (un reintento no duplica); corregir = fila nueva con `reemplaza`.
  - `inv_receta_pregunta_prioridad` (local, receta → fracción 0–1 de la venta neta de 30 días). La calcula el cliente del
    owner (similitud de `src/shared/fe/sugerencias.ts`); **solo ordena**, no liga ficha y código.
  - `inv_receta_encuesta_config`: interruptor del owner por local. Sin fila = apagada.
- Aparato (anon y authenticated, credencial de la 244): `recetario_encuesta`, `recetario_encuesta_responder`,
  `recetario_encuesta_saltar`. Responde solo un **jefe vigente** del área (`inv_jefes_area`) en el local del aparato. La
  lista no trae costos, precios ni montos (lista blanca + prueba).
- Owner (authenticated; el resto 42501): `recetario_preguntas_generar()` (repetible, sin duplicar; anula la abierta cuya
  duda ya no está), `recetario_preguntas_prioridad(local, items)`, `recetario_encuesta_activar(local, activa)`,
  `recetario_encuesta_respuestas(local)`.
- Pantallas: botón «Recetas · lo que falta (N)» en Satori Conteo (solo prendida y con preguntas) y bloque del owner
  «📝 Recetas · lo que falta» en Inventario, detrás de la novedad `recetas280` (Admin → Locales). Guías 6.16 (Tarea 1
  quinquies) y 6.6 (Tarea 5f).
- **No** escribe `inv_recetas`, versiones, líneas, glosario, `inv_receta_importacion` ni `cash_movements` (I5). **No**
  reemplaza ninguna función. Sin `pg_net`. Sagrados intactos. Aplicar las respuestas a las fichas NO es parte de este pase.

## Responsables
- Ejecución: el merge (Branching) desde la sesión coordinadora del día.
- Control: otra persona/sesión que corre «Antes» y «Después».

## Prerrequisitos
- Vía: **merge → Branching** (no a mano; candado del 18-dic).
- Prod = staging = **279** antes del merge. La **281** está reservada para el Club: la 280 va primero o se renumera (R16).
- Gate verde sobre el SHA firmado; check «Supabase Preview» en success.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → 279 (18-dic).
2. Que no exista nada de la 280 (lo controla `$guarda280$`, que además se para si la 280 ya está en el ledger).
3. Humo: `select count(*) from inv_recetas`, `… inv_receta_versiones`, `… inv_receta_importacion` (18-dic: 0 / 0 / 0).
   Después tienen que ser iguales: la 280 no los toca.

## P2 (medición)
- **PROD (solo lectura, 18-dic):** 0 recetas, 0 importadas, 0 insumos: la lista queda vacía hasta que el importador R3
  corra en prod (otra firma). 2 jefes de área vigentes, 5 aparatos, 713 códigos del PoS.
- **STAGING, dato real (145 fichas importadas, 218 dudas):** `recetario_preguntas_generar` 140 ms la primera vez
  (170 preguntas: Barra 90, Cocina 80; las 91 líneas «sub-receta sin ficha» quedan en 44 preguntas, una por sub-receta)
  y 24 ms la segunda (0 nuevas: no duplica). Con la prioridad cargada (63 fichas): lista del aparato Barra 29 ms y Cocina
  13 ms; gerencia 34 ms (170 preguntas).
- **Local (Postgres 16), sintético:** 1.506 fichas y 3.007 preguntas: generar 832 ms, prioridad de 300 fichas 6 ms, lista
  del aparato 51 ms (2.001 preguntas), gerencia 132 ms. Meta: < 1.500 ms.

## Pruebas
- `python3 scripts/sql/280_pruebas.py > /tmp/280.sql` y correrlo en una base Postgres 16 local armada con
  `scripts/sql/local_armar_base.sh` (con la 244–271; ver la nota del PR) → **280-OK: 45 de 45 · 14 mutaciones muerden** ·
  rollback ok. Todo en una transacción descartada.
- Mutaciones: el aparato lee un precio · reintento del mismo envío duplica · la misma respuesta escribe otra fila · generar
  dos veces duplica (sin la clave única) · el jefe de Barra ve Cocina · el jefe de Cocina responde Barra · la sub-receta no
  hereda · sin interruptor · el manager genera · no se anula lo que ya no tiene duda · respuestas sin el candado de solo
  inserción · gerencia abierta al manager · responde cualquier empleado · unidad de otra familia aceptada.
- TS: contrato con la migración (`recetasEncuesta.contrato280.test.ts`, muerde si la lista del aparato nombra un precio),
  lógica pura (prioridad por venta, unidades, buscador) y render (pantalla del aparato, botón del inicio, bloque del owner).

## Pruebas en staging
- 18-dic: 280 aplicada en staging (cuerpo de las funciones = repo, md5 de `prosrc` comparado) + fila `280` del ledger.
- Preguntas generadas desde las dudas reales (arriba). Prioridad con «Actualizar preguntas y prioridad» como owner de prueba
  en la preview del PR: 69 códigos del PoS hacen el 80 % de la venta de 30 días; 63 fichas con pareja (72 % de la venta);
  22 de esos 69 códigos sin ficha parecida. Las 20 primeras preguntas de cada área tocan platos que hacen el 56 % de la venta
  (Cocina 44,5 %, Barra 11,6 %).
- Recorrido por rol (owner, manager, aparato Barra y Cocina con jefes de prueba, aparato con la lista apagada): ver la tabla
  del PR. Quedaron en staging 2 respuestas y 1 salteada de los jefes de prueba («Prueba280 B.» y «Prueba280 C.», ya
  inactivos); la lista quedó **apagada** en Santa Teresa; aparato de prueba revocado; sesiones cerradas (`limpiar`).

## Después
1. Ledger: exactamente 1 fila `280` con su `name`.
2. `to_regclass` de las 4 tablas no nulo; las 7 funciones públicas existen;
   `has_function_privilege('anon', 'public.recetario_preguntas_generar()', 'execute')` = false;
   `has_function_privilege('anon', 'public.recetario_encuesta(text,text)', 'execute')` = true;
   `has_table_privilege('anon', 'public.inv_receta_preguntas', 'select')` = false (ídem `authenticated` y las otras tres).
3. Humo de «Antes» 3: mismos conteos.
4. App: sin preguntas en prod (0 fichas) el botón no aparece en Satori Conteo aunque se prenda. Primero importar las fichas
   (R3, con firma), después «Actualizar preguntas y prioridad» y prender.

## Criterios de parada
- La guarda se para, el ledger no queda con 1 fila, o cambian los conteos de «Antes» 3 → parar y avisar.

## Vuelta atrás
`scripts/sql/280_rollback.sql` (saca las 12 funciones y las 4 tablas; se pierden las respuestas que nadie pasó a las fichas:
antes, guardar la salida de `recetario_encuesta_respuestas`). Con la 280 en el ledger de prod, como migración nueva
(regla 10). La app sigue andando sin la 280 (el botón no aparece y el bloque del owner muestra el error).

## Ronda 2 (menores del verificador independiente, 18-dic)
1. `recetario_encuesta_responder`: después del `for update` vuelve a mirar `id_cliente`, y si igual choca la clave única
   (23505) responde «repetida» (o 22023 si el id es de otra pregunta/aparato). Probado a mano en Postgres 16 local con dos
   sesiones a la vez y el mismo id: el segundo responde «repetida», 1 sola fila. Nota: con el MISMO aparato ya se
   serializaban por el lock de `inv_dispositivos.ultimo_uso` (la 244); el arreglo cubre el resto.
2. Pregunta de preparación sin ficha: «Esta preparación no está escrita. ¿Cómo es?», el contexto dice «Se llama: X» y la
   opción «Está escrita en otro lado: se la paso al encargado». En staging se actualizaron las 43 abiertas
   (`recetario_preguntas_generar`, «cambiadas» 43); la que ya estaba respondida queda con el texto viejo (a propósito).
3. Etiqueta por tipo: Plato · Preparación · Reventa (se vende tal cual).
4. `distinct on` con desempate total (`contexto nulls last, texto`).
5. `prioridad.ts`: las partes son sobre la suma de los códigos con venta positiva; un código en negativo no entra ni achica
   la base (prueba nueva). La cuenta del aviso del owner usa la misma base.
- Staging: `recetario_encuesta_responder` y `recetario_preguntas_generar` reemplazadas con el cuerpo del archivo (md5 de
  `prosrc` = archivo: `7f82a364`, `a44b5db9`). Batería local: 45 de 45, 14 mutaciones muerden.
- «Supabase Preview» sale *skipped* en todos los PR: el proyecto tiene apagado «crear una rama de preview por PR»
  (mensaje del check). Es un ajuste del panel de Supabase (Project Integrations), no del repo; hasta prenderlo, la prueba
  de la migración es la batería local + staging.

## Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| 2026-12-18 | agente | 280 aplicada en STAGING + fila del ledger; preguntas generadas | OK (staging 280) |
| | dueño | Firma sobre el SHA `________` | PENDIENTE |
