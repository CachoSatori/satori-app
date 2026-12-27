# 📚 Índice de documentación — Satori App

> **Actualizado 2026-11-30.** Todos los enlaces de este índice fueron verificados contra la rama
> actual (`main`). Si algo no está enlazado, es porque **no existe en esta rama**.
>
> **Contexto mínimo:** al arrancar se lee solo el ⚡ARRANQUE y las reglas de `ESTADO.md`. No se leen `ESTADO-ARCHIVO.md`,
> `ROADMAP-ARCHIVO.md`, `HALLAZGOS.md`, `AUDITORIA.md`, `REPORTE-*.md`, `INFORME-LIMPIEZA.md`, `HANG-RCA.md` ni `docs/historico/`
> salvo que la tarea los nombre.

**Toda spec nueva arranca respondiendo el bloque A de [BASE-PROFUNDIDAD.md](BASE-PROFUNDIDAD.md)** (decisión del 1-dic-2026).

Dos clases de documento conviven acá, y **no valen lo mismo**:

- **SPEC de IMPLEMENTACIÓN** — firmado, autoriza construir.
- **SPEC de INVESTIGACIÓN / DECISIÓN** — insumo para decidir. **No autoriza código por sí solo.**

---

## 🧭 Handoff — leer en este orden

1. **[../ESTADO.md](../ESTADO.md)** — foto compacta del proyecto: el **modelo del POZO** (leerlo
   antes de tocar caja), §(a) ramas, §(b) prod vs solo-staging, §(c) migraciones, §(d) build por
   módulo, §(e) pendientes de **plata** con firma, §(f) pendientes humanos/técnicos, sagrados con
   sus hashes, y las notas que ahorran una sesión.
2. **[../PASE-POZO-A-PROD.md](../PASE-POZO-A-PROD.md)** — acta del pase del pozo a producción:
   diff auditado, gate, asiento de arranque, verificación final y rollback.
3. **[../PROMPT-CONTINUACION.md](../PROMPT-CONTINUACION.md)** — backlog vigente por prioridad:
   **P0** T3 endurecimiento de caja · **P1** deuda corta (mergear `main→staging`, ledger de
   migraciones) · **P2** decisiones/firmas del dueño · **P3** PILAR de auth + gran pase del PoS ·
   **⛔** lo que quedó fuera de alcance.
4. **[../ROADMAP.md](../ROADMAP.md)** — plan por fases; el rediseño de cajas va ✅ hecho y validado.
5. **[../HALLAZGOS.md](../HALLAZGOS.md)** — backlog triado de hallazgos. Sigue abierto: #2
   `monthly-report` sin auth, #3 `config.toml`, #14 deploy sin gate de tests, #5 RLS `cash_cierres_dia`.

## 🧮 Caja y el modelo del POZO

El rediseño de cajas (2026-07-22) tiene su documentación junto al código y al harness que lo midió:

- **[../scripts/t0-reconciliacion-cajas/README.md](../scripts/t0-reconciliacion-cajas/README.md)** —
  el harness **read-only** que diagnosticó el problema, con su candado de doble opt-in para prod.
  Reportes: [T0](../scripts/t0-reconciliacion-cajas/REPORTE-T0-RECONCILIACION.md) ·
  [T0-B (prod)](../scripts/t0-reconciliacion-cajas/REPORTE-T0B-PROD.md) ·
  [T1](../scripts/t0-reconciliacion-cajas/REPORTE-T1-PARALELO.md) ·
  [T1-B (prod)](../scripts/t0-reconciliacion-cajas/REPORTE-T1B-PROD-PARALELO.md) ·
  [auditoría de canales T2](../scripts/t0-reconciliacion-cajas/AUDITORIA-CANALES-T2.md).
- **[../scripts/refresh-staging/PLAN.md](../scripts/refresh-staging/PLAN.md)** — runbook para volver
  staging a espejo de prod. Actas:
  [CORTE-2026-07-22](../scripts/refresh-staging/CORTE-2026-07-22.md) ·
  [TRIAGE-TARJETA](../scripts/refresh-staging/TRIAGE-TARJETA.md) ·
  [ARRANQUE-CERO](../scripts/refresh-staging/ARRANQUE-CERO.md) ·
  [REPORTE-PASE-STAGING](../scripts/refresh-staging/REPORTE-PASE-STAGING.md).

## 🟢 SPECs de IMPLEMENTACIÓN (firmados)

- **[SPEC-propinas-efectivo-electronico.md](./SPEC-propinas-efectivo-electronico.md)** — 🖊️ **FIRMADO
  2026-07-09 · ✅ EN PROD.** La cuenta por pagar de propinas se genera **solo por la porción
  electrónica**; el efectivo se lo queda el equipo y nunca genera movimiento ni pendiente (el
  *take-home* por empleado no cambia). Mig **046** aplicada a prod out-of-band.

## 🔵 SPECs de INVESTIGACIÓN / DECISIÓN (no autorizan código)

- **[SPEC-unificacion-bandeja-caja.md](./SPEC-unificacion-bandeja-caja.md)** — ✅ **v1, decisiones de
  diseño FIRMADAS (2026-06-26)**; la **Etapa 1 está en PROD**. Colapsar Bandeja y Caja Diaria en un
  único "Agregar"; auto-clasificar como **ayuda visual** (el humano confirma); sacar "Ingresar a
  inventario" del cajero → contador/manager en Inventarios; asiento contable automático.
  §7 máquina de estados · §8 invariantes · §11 contable (Opción A) · §12 borrado · §18 decisiones
  firmadas · §19 visión futura (P&L granular).
  **La Etapa 2 sigue 🔲 diseñada sin construir** — se construye solo si el uso real la pide.
- **[SPEC-LAVU-OPERACION.md](./SPEC-LAVU-OPERACION.md)** — Lavu vs Satori en OPERACIÓN: caja diaria
  (Till-In/Out, fondo firmado, corte del día, denominaciones, varianza), proveedores (Paid-Out,
  depósito a banco/Vault, puente factura→inventario→costo→margen), cierres (Expected vs Actual vs
  Reconciliation=0), KDS (expo/pase, bump bar), inventario (depletion, PO, FIFO/caducidad).
  > 💡 Buena parte del capítulo de **caja/cierres** quedó **resuelta por el modelo del pozo**: un
  > solo saldo, un solo canal, reconciliación por día. Leerlo con eso en mente.
- **[SPEC-COMPETIDORES-PoS.md](./SPEC-COMPETIDORES-PoS.md)** — Toast / Square / TouchBistro paso a
  paso: firing Hold/Stay/Send, coursing, fire-by-prep-time, expediter, 86, revenue centers, Comp vs
  Void, split check vs split payment, daypart, offline híbrido. Cada feature con encaje 🟢/🟡/🔵 + fuente.
- **[club-satori/SPEC-clics-embudo.md](./club-satori/SPEC-clics-embudo.md)** — ⏳ **16-nov-2026, espera decisiones del
  dueño.** Registro de clics en «Reservar», «Cómo llegar» y «Reseña» del Club (portal, cupón, cumpleaños) y embudo
  clic → reserva de OpenTable (import de CSV) → llegada → reseña. Detalle ligado a persona 13 meses, totales para
  siempre (año contra año); sin IP; aviso de privacidad v1.4 propuesto; plan en 5 PRs y 9 decisiones abiertas.
- **[ventas/SPEC-ventas-v2.md](./ventas/SPEC-ventas-v2.md)** — ✅ **cerrada el 23-nov-2026.** Ventas ordenado en cinco
  pestañas (Resumen · Productos · Equipo · Tiempos · Regalías), con el estado real por fase, las decisiones y los
  criterios de aceptación de la unificación (fase 3.5). Cada PR necesita el OK del dueño; los de esquema, su firma.
- **[specs/SPEC-servicios-cuenta-corriente.md](./specs/SPEC-servicios-cuenta-corriente.md)** — ✅ **16-dic-2026, decisiones del dueño (D1 a, D2 a,
  D3 a, D4–D8 recomendadas).** Servicios en la cuenta corriente de proveedores (extiende la 235). Fase 1 = mig 276 (solo lectura).
- **[specs/SPEC-pos-cuenta-al-pagarse.md](./specs/SPEC-pos-cuenta-al-pagarse.md)** — 🔎 **30-nov-2026, investigación.** Requisito de «En vivo» Fase B:
  la cuenta ya sube al pagarse como factura `R`; lo que llega en tanda es el paso a `C`. Opciones y plan de pruebas.
- **[ventas/SPEC-3.1-catalogo.md](./ventas/SPEC-3.1-catalogo.md)** — ⏳ **24-nov-2026, propuesta con las decisiones del dueño
  del 24-nov; falta la firma de la 196.** Ventas 3.1 (D8 y D17): catálogo único por código que sale del PoS, por
  local, ordenado por categoría y familia; función `pos_ventas_productos`; por código se ajustan «rinde» y categoría
  (la categoría nunca cambia qué es venta neta); categoría nueva `menu_especial`. Trae la migración 196 propuesta
  (no aplicada), su vuelta atrás, la batería con 20 mutaciones, el encargo de la 3.1c (subcategoría desde el
  agente del PoS, firma aparte) y lo que sigue abierto.
- **[specs/SPEC-liquidaciones-datafono.md](./specs/SPEC-liquidaciones-datafono.md)** — ⏳ **30-nov-2026, propuesta; espera
  decisiones del dueño.** Liquidaciones de datáfono: el PDF que manda el banco por lote se ingiere solo (script del
  buzón → Edge nueva `liq-ingesta`, patrón de `fe-ingesta`), con parser que se comprueba solo. Resumen mensual para el
  contador (bruto, comisión, retención IVA, retención renta, neto) y cruce por día y turno contra la tarjeta del PoS
  con una función nueva solo de totales para gerencia (la 067 no se toca). Retenciones verificadas, 3 opciones,
  4 fases, 9 decisiones abiertas. Migración 210 o próximo libre.
- **[specs/SPEC-runner-bateria.md](./specs/SPEC-runner-bateria.md)** — ⏳ **2-dic-2026, propuesta (PR #425 en borrador).**
  Fase 1 del runner: batería, mutaciones y P2 sintética de cada migración nueva de un PR en un Postgres descartable dentro
  de GitHub Actions (etiqueta `correr-bateria` o disparo a mano con PR y SHA), sin secretos ni staging; comentario con una
  tabla solo de agregados. La P2 real en staging la sigue corriendo la sesión de CC del dueño.
- **[specs/SPEC-contenido-por-unidad.md](./specs/SPEC-contenido-por-unidad.md)** — ✅ **3-dic-2026, diseño firmado por el dueño (D1–D8); la
  migración 219 (reservada) espera su firma; D6-bis, D9, D10 y el contraste de G-025 ya están anotados (3-dic, tarde).** Unidad de stock + unidad base de receta (g, ml, ud) + contenido por unidad en el
  artículo, costo por unidad base en un solo lugar, guarda «la factura contradice al artículo» y aviso de nombre, y la
  lista «Completar contenido» dentro de Artículos y costos (sin pestañas nuevas). Describe la migración 219 sin
  escribirla. Diagnóstico con datos de prod (solo conteos).
- **[specs/SPEC-bandeja-compras-ia.md](./specs/SPEC-bandeja-compras-ia.md)** — ⏳ **2-dic-2026, propuesta; espera
  decisiones del dueño (D1–D18).** Consolidación de Inventario: de 10 pestañas a 3 (Pendientes · Artículos y costos ·
  Facturas). «Pendientes» reemplaza a Cruce, Notas, Por factura, Revisión y Emisores; reglas para sacar ruido del cruce
  («competencia real», refacturación con evidencia, clave mal leída), «gasto por proveedor» y asistente de IA en lote que
  propone y nunca escribe solo; llegada de facturas al 100 %, proveedor único (identidad desde la FE) y taxonomía de
  artículos. Diagnóstico con datos de prod (solo conteos) y plan por piezas.
- **[specs/SPEC-212-nc-por-referencia.md](./specs/SPEC-212-nc-por-referencia.md)** — ⏳ **1-dic-2026, propuesta; espera
  decisiones del dueño (D1–D11).** Compras, mig 212: nota de crédito unida a su factura por la referencia del XML y efecto
  según monto y código (anula, devolución, ajuste de precio), sin mover plata.
- **[specs/SPEC-servicios-clasificador-211.md](./specs/SPEC-servicios-clasificador-211.md)** — ⏳ **1-dic-2026, propuesta; espera
  decisiones del dueño.** Compras, mig 211: facturas de servicios sin recepción (se confirma el proveedor de servicios una
  vez por emisor y local; estado propio en el cruce, pago por banco, cuenta del P&L sin producto ni stock), clasificador
  de servicios en la base con gemela TS (CABYS antes que la unidad, mayúsculas exactas), fotos viejas ↔ FE históricas
  (una sola compra) y lector de `FechaEmision` con relectura de 12 FE. 12 decisiones abiertas.
- **[specs/SPEC-lineas-y-costos-v2.md](./specs/SPEC-lineas-y-costos-v2.md)** — ⏳ **30-nov-2026, propuesta sin firmar.**
  Rediseño de Inventario → «Líneas y costos» (F3-mín, mig 208) tras la prueba del dueño en prod: vista **por factura** con
  el comprobante al lado, sugerencia automática (regla → código → CABYS → nombre), conversión desde `UnidadMedida`,
  «Aceptar las sugeridas», qué hay detrás de las fotos por confirmar y fases (fase 0 sin migración; mig 210 a reservar).
- **[inventario/SPEC-compras-stock-costos.md](./inventario/SPEC-compras-stock-costos.md)** — ⏳ **25-nov-2026, propuesta con las
  decisiones del dueño del 25-nov.** Spec única «Compras → Stock → Costos» en cinco fases, cada una con su firma:
  F1 ingesta de XML de factura electrónica desde el correo de proveedores (Apps Script → Edge con secreto), F2 cruce
  con la Bandeja (solo lectura), F3 línea del proveedor ↔ producto con conversión de unidad y costo, F4 conteo por
  lugar (dentro de la app y link instalable), gerencia y pedido sugerido, F5 recetas con costo (solo modelo). Parte de
  [inventario/SPEC-inventario-v0.md](./inventario/SPEC-inventario-v0.md). Esquema en borrador: requiere firma.
  **27-nov:** suma la entrega G-012 v3 y las decisiones D-CSC-5 a 7 (ledger único `inv_movimientos`, P&L gerencial de
  mercadería antes de F5, un solo motor de consumo teórico al cierre de turno); lo pendiente de decidir, en su §12.2.
- **[specs/SPEC-recetario-interactivo.md](./specs/SPEC-recetario-interactivo.md)** — ⏳ **30-nov-2026, espera decisiones del
  dueño.** Recetario dentro de la app para cocina y barra (desarrolla la mitad operativa de F5): módulo «Recetario» con
  tablas `inv_receta*` (receta, versión inmutable, base + variante por local, insumos, sub-recetas, pasos, PCC,
  alérgenos, foto en bucket privado), vista de línea (paso a paso, escalar, sin red, PDF), propuestas del personal con
  aprobación y diff, costo vivo y enlace con el PoS solo para gerencia, importación desde las planillas. Cuatro fases,
  tres migraciones propuestas (numeración coordinada con Líneas y costos v2) y 11 decisiones abiertas.
- **[specs/SPEC-merma.md](./specs/SPEC-merma.md)** — ✅ **24-dic-2026, decidida.** Lo que se tira se anota en la tablet del área cuando pasa; nunca cambia un
  conteo ni «se gastó». Cuatro PR; el 1 es la mig 316 ([PASE-316](./pases/PASE-316-merma-anotar.md)).
- **[specs/SPEC-dudas-del-conteo.md](./specs/SPEC-dudas-del-conteo.md)** — ✅ **24-dic-2026, decidida.** Lo raro de un conteo se le pregunta al jefe
  del área antes de cerrar, con el producto enfrente. Tres PR; el 1 es la mig 314 ([PASE-314](./pases/PASE-314-dudas-del-conteo.md)).
- **[pases/PASE-323-reconteo-a-ciegas.md](./pases/PASE-323-reconteo-a-ciegas.md)** — ⏳ **27-dic-2026, decidido por el dueño, espera firma.** El reconteo se pide
  por producto y se cuenta sin ver el número anterior (mig 323).
- **[specs/SPEC-recetario-consumo-por-producto.md](./specs/SPEC-recetario-consumo-por-producto.md)** — ⏳ **19-dic-2026, espera
  decisiones del dueño (D-RC-1 a D-RC-8).** El camino de la ficha importada al consumo por producto: el jefe revisa la ficha
  en la tablet y la propone, gerencia publica en lote, los dos vínculos (lo que se vende → ficha; ingrediente → producto)
  en lote con sugerencias y deshacer, «Salud de recetas», costo por plato con avisos y «Consumo» (se gastó contra debió
  gastarse, con cobertura, «parcial» y el camino para investigar). Pantallas en texto, toques contados, modelo que reusa
  la 246, la 248 y la 280, 34 casos borde, 13 PRs chicos y medición de prod (solo conteos). Decisiones del dueño del 20-dic
  anotadas (§7); cortesías y comida del personal como costo aparte (§2.10). Se apoya en la spec madre
  `SPEC-recetas-inventario-2026-12-10` (proyecto de Claude).
- **[SPEC-COMANDA-GAPS.md](./SPEC-COMANDA-GAPS.md)** — 3 gaps priorizados para decidir: **Comp vs
  Void** (P&L), **fire-by-prep-time** (el campo prep ya existe), **revenue centers**.

## 📄 SPECs en la raíz del repo (se conservan donde estaban)

- **[../SPEC-LAVU-FLUJO-MESA.md](../SPEC-LAVU-FLUJO-MESA.md)** — flujo de mesa Lavu vs Satori
  (21 funciones, semáforo de paridad de la COMANDA).
- **[../SPEC-COMANDERO-UX.md](../SPEC-COMANDERO-UX.md)** — UX del display del salonero, auditoría de
  callejones sin salida y backlog P0/P1/P2.

## 🔧 RCAs y diagnósticos

| RCA | Estado |
|---|---|
| [HANG-RCA-2.md](./HANG-RCA-2.md) — auth-recovery: loop `OFFLINE_WAITING` tras suspensión larga | en staging, gate físico pendiente |
| [rca/2026-06-22-realtime-suspension.md](./rca/2026-06-22-realtime-suspension.md) — Realtime tras suspensión profunda | ✅ resuelto y validado |
| [../HANG-RCA.md](../HANG-RCA.md) — saga vieja del "se traba" (Realtime/candado de auth) | ✅ cerrado, canariado a prod |
| [../_handoff/PROD-SW-RCA.md](../_handoff/PROD-SW-RCA.md) — Service Worker viejo en prod | ✅ cerrado |
| [../_handoff/RCA-FECHAS-BORDE.md](../_handoff/RCA-FECHAS-BORDE.md) — 400 por `-31` en reportes | ✅ cerrado |

Infraestructura: [../OFFLINE.md](../OFFLINE.md) · [../STAGING.md](../STAGING.md) ·
[../ESTADO-ARCHIVO.md](../ESTADO-ARCHIVO.md) (changelog histórico).

> `ESTADO-PROPINA-POOL.md` **no existe en esta rama** — vive solo en la rama `propina-pool`.

## Leyenda

🟢 ya implementado · 🟡 valioso y razonable de hacer · 🔵 futuro / depende de decisión ·
🔲 diseñado sin construir · ⏳ pendiente de profundizar o decidir · 🖊️ requiere firma del dueño.
