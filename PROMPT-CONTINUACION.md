# Continuación — backlog abierto y priorizado (al día: 2026-12-03 ~06:15 CR)

> **Punto de arranque:** [ESTADO.md](ESTADO.md) (⚡ARRANQUE y reglas) y [docs/handoffs/HANDOFF-2026-11-20.md](docs/handoffs/HANDOFF-2026-11-20.md).
> Solo lo **abierto**. Lo hecho y el detalle heredado (backlog de `staging` del 29/10, pases y olas de jun–jul, lo hecho del 05 y 10–11/11,
> P0–P3 del go-live) están en [docs/historico/PROMPT-CONTINUACION-HISTORICO.md](docs/historico/PROMPT-CONTINUACION-HISTORICO.md). Poda: pasado
> **15 KB**, la sesión de cierre mueve lo cerrado al histórico. Prioridad del proyecto: estabilizar lo que se usa a diario (caja, Bandeja,
> propinas, ventas) y el piloto del Club antes de innovar.

**Marcas:** 🖊️ firma del dueño · 👁️ validación en piso · 🔐 seguridad · 🧹 limpieza · ⛔ no mergear sin OK.

## 🟥 P0 — Ahora (3-dic, ~06:15 CR)
**Abierto:** viejos #324, #287, #262, #252. Hechos y en prod (3-dic): #424 En vivo B, #434 lector FE, mig 216 (cruce exacto) y 217 (gasto por proveedor); staging de 216/217 pendiente (sesión de CC del dueño).

**Cola (en orden):**
1. **Humo de #434:** la próxima FE entra bien y un `MensajeReceptor` no crea comprobante (solo lectura).
2. **🖊️ Próxima migración de compras:** cruce fotos viejas ↔ FE históricas · proveedores de servicio sin recepción física · guarda de unidad en la base · D4 en esquema · RLS de las FE reclasificadas (spec #405).
3. **🖊️ PR 2 de la 211** (mig 213): lector de `FechaEmision` (2 emisores de servicios) + `fe_releer` + relectura de las 12 FE.
4. **🔐 Rotar `FE_INGESTA_SECRET`** (quedó visible parcial en un chat).
5. **Guarda ×3 que ignore los movimientos reemplazados** (hoy compara contra el costo viejo).
6. **Que la medida del producto («85X120», «36x51», «26 8X27 3CM») no se lea como cantidad por pack.** #431 NO lo cubre: contrasta el factor contra medidas convertibles (g, ml, L) y contra otra presentación, pero el error de las bolsas era tomar una dimensión como cantidad de unidades. Casos reales del 2-dic: 6 bolsas y 1 alambrina con factor 85, 61, 36, 26, 20 y 40.
7. **Edición del catálogo:** renombrar, recategorizar, fusionar (2 artículos con el código del proveedor en el nombre).
8. **🔐 Blindaje:** quitar `TRUNCATE` a `anon`/`authenticated` y que el rol proveedor no lea todos los proveedores.
9. **Metas P2 de la 215:** recalibrar las de `select_activos` y del update masivo.
10. **2 menores de #431:** código numérico corto · prueba de B en ud/botella.
11. **Menores del runner:** `pkill` antes de correr · prueba de claves de P2.
12. **Grok G-018 a G-024 en curso** (G-018/G-019 contrastadas; **G-020 parte 1** entregada el 3-dic: 4 huecos MEDIO de NC/ND (ND que anula NC, NC a varias facturas, ajuste de precio que no llega al costo, NC sobre factura histórica) → contrastar contra el repo y decidir; hallazgo 297 (alias y nombre de proveedor editables sin aviso) de la diaria).
13. **287 impuestos no IVA:** vigilar (pregunta al contador; sin casos hoy).
14. **Recetario interactivo** (spec #408).
15. **Liquidaciones de datáfono** (spec #406): total del mes para el contador + cruce con la tarjeta del PoS.
16. **Emisor ↔ proveedor** (confirmar los emisores de la carga histórica: pendiente del dueño).
17. Compras F4.
18. Spec de horarios y salarios (G-013).
19. Hallazgos 261 y 260.
20. **Menores varios:** fotos de la Bandeja visibles entre locales · manager sin local asignado (hallazgo 242 global) · guías de diseño · catálogo de cuentas en /finanzas · redireccionamiento oculto de la web · aviso en «Borrar día» · menor de la 209 (foto por fecha de subida vs FE por fecha de emisión).
21. **Una FE en USD con tipo de cambio ~3,4** (debería rondar 500): revisar ingesta y costo.
22. **🖊️ Migración chica:** guardar el motivo de respuesta tolerada y `sin_xml_pdf` / `sin_xml_imagen` en la bitácora y mostrarlos en `fe_ingesta_resumen`.
23. **Alta de proveedor desde la FE** (G016 Fase B).
24. Menor del #412: limpiar la pregunta de miles al cambiar de producto.
25. ~~Prueba inestable `PulsoModule` bajo carga~~: resuelta en #443 (R43, 3-dic). Pendiente: buscar el mismo patrón (afirmar un efecto justo después de `findBy`) en las demás pruebas de pantalla.
26. Una FE recuperada del 1-dic trae respuesta de Hacienda «rechazado»: la ve el contador.
27. **La foto/OCR («Líneas y costos») no lee la descripción en ninguna línea** (hoy solo la factura electrónica).
28. **Revisar `anterior_al_corte` de la 211** (325, techo 330) en la próxima medición.
29. **🖊️ Costo real** de la compra (impuestos y `OtrosCargos`).
30. **Primera medición de la métrica de compras.**
31. **🖊️ Tope de costo en la base** (AUD-262: hoy vive solo en la pantalla).
32. **«Listo» en verde** en «Productos» (Líneas y costos) · **bitácora del lector** de FE (motivos y conteos).
33. **Guía de Inventario:** documentar los remitentes del banco y el corte 1-nov.
34. **Medidor de slop** (por semana y por PR: hallazgos Importantes del verificador, rondas y merges revertidos o arreglados después; solo lectura sobre GitHub, reporte semanal corto).
35. **«Dividir por 30» con el PoS propio:** estimación ÷ 30 y qué haría falta; sirve para hallar la restricción real, no para recortar. Documento de un agente Fable que el dueño lee una vez.
36. **Optimizar `fe_conciliacion(local,120)`** (excepción P2 de la 212: 1,32×, +27 ms).
37. **Repo privado (Fase 2):** solo si el runner vale la pena a las 2 semanas (sin intervención del dueño, sin falsos rojos, sin fugas, rama congelada→lista para firma < 1 h).
38. **Evaluar «piezas ocultas» el 16-dic** (a prueba desde el 2-dic).

**Además:** la rama `staging` sigue congelada desde el 13-nov (decidir su destino).

**Lecciones a respetar:** baterías y firmas solo con la rama congelada · cortes por hora con `fecha_registra` · los reinicios cortan agentes: push seguido y verificar lo pusheado · regla 15 de ESTADO (`strict`) · baterías que comparan texto ordenado: `collate "C"`.

## 🟧 P1 — Club Satori (piloto) — en este orden
1. **Spec de clics y embudo (D1–D9)**, firmada con las recomendaciones: construir. Después, **cartel por referente** (B: el mismo cartel del hotel cambiando solo el QR), en PR aparte.
2. **Privacidad D3 (opción A):** nombres de empleados de `personasNdf.ts` y `ventasEnVivoDatos.ts` a la base · correos y cédula de las Edge a secretos · montos reales, en un PR chico. Tras #221 la guarda `src/privacidadRepo.test.ts` ya impide sumar nuevos. Quedan también el correo y el filtro por correo de `scripts/` y los nombres de proveedores en docs históricos.
3. **Wallet:** aviso de cumpleaños al Google Wallet con link de OpenTable (PR aparte, Edge `club-pase`); cumpleaños automático por Wallet (opción A, spec §13); estado de la aprobación en [docs/club-satori/WALLET-GOOGLE-ACTIVACION.md](docs/club-satori/WALLET-GOOGLE-ACTIVACION.md).
4. **Rebase del #117** y punto de uso de la campaña `referente` de OpenTable (hoy lista, sin uso).
5. **Nosara:** completar links (ubicación, reseña, OpenTable) cuando abra; todo pensado multi-local (no volver a preguntar).
6. **Backlog sin fecha del Club:** movido tal cual al [histórico](docs/historico/PROMPT-CONTINUACION-HISTORICO.md) (sección «Backlog sin fecha del Club, 2-dic»).
7. **🧹 Worker del Club:** `[[unsafe.bindings]]` → `[[ratelimits]]` en `club-web/worker/wrangler.toml` (`RL_CREAR` 2001 · 5/60 y `RL_LEER` 2002 · 60/60), con prueba en `club-web/worker/index.test.mjs`; el deploy lo hace el dueño y se verifica con `/api/salud`.

## 🟧 P1 — Caja, Bandeja y ventas
1. **Ventas multi-local:** el local está fijo en `santa-teresa` (`LOCAL_POR_DEFECTO`). Antes de que abra Nosara: selector de local (o el local del manager) en Ventas, Resumen, Inicio, Inventario, Finanzas y el reporte por correo; `CORTE_POS` por local. La Edge `monthly-report` pasa al PoS en su propio PR.
2. **Lectura de facturas** (después del piloto; nada construido):
   - «Agregar» de Caja (`AgregarAsistente.tsx`) guarda solo el primer documento de una foto y no detecta duplicados.
   - Caja/Proveedores («➕ Agregar foto», `CashProveedores.tsx`): si la lectura falla, crea el documento vacío sin avisar (`extractImage` descarta el error).
   - Validar la clave FE: 50 dígitos, empieza con 506, y fecha, cédula y consecutivo coinciden con lo leído.
   - El aviso «⚠ Confianza baja» sale también con `requiere_revision` y confianza alta: ahí debe decir «Requiere revisión».
3. **Caja · documentos huérfanos al borrar un movimiento** (después del piloto, 🖊️ con firma): `delete_movement_cascade` busca los documentos después de que la FK los desvinculó. Medido en prod el 12/11: 114 `procesado` sin vínculo (112 limpiables, 2 referenciados). Propuesta: migración que sume a `v_doc_ids` los vinculados antes de la FASE 7 + script con conteo, respaldo y marcar `descartado`. No toca plata.
4. **Conciliación de compras** (recepción en la Bandeja, facturas electrónicas de Hacienda y pagos a proveedores): spec `SPEC-conciliacion-compras-FE` en los docs del proyecto (no está en este repo).
5. **Cierres de Fase 1 nunca completados en prod** (07/06 y 06/07): decidir si se completan o se documentan como hueco.
6. **Propinas · reparto semanal de cocina:** pasar la exclusión de un nombre fijo en el código a una marca en la base (🖊️ spec y firma: toca propinas).
7. **Mi Rendimiento:** Semana → Por día (alcance con el dueño) · empleados inactivos sin nombre para el salonero (el RLS de `employees` muestra el código del PoS) · día sin pax muestra −100 % en vez de «sin dato».
8. **🖊️ Umbrales del ICP** (hoy ≥13 % excelente, <10 % a mejorar): recalibrar; el histórico real da 5–9 % y el del equipo en octubre 10,6 % con el PoS.
9. **Ventas 3.4 · reporte quincenal de excepciones con anotación** (spec en [docs/ventas/SPEC-ventas-v2.md](docs/ventas/SPEC-ventas-v2.md) §5.5 ítem 6, PR #330). Antes va la fase 3.5: unificar las vistas viejas en las 5 pestañas (§12).
10. **Policy de `pos_mesas_internas` por local** (backlog del #294): hoy un manager lee la lista de todos los locales; limitar con `puede_ver_local`. 🖊️ toca permisos.
11. **Ventas · «Contexto jueves» de «Hoy»** mostró un promedio mal mientras cargaba el histórico: revisar si mezcla días del Excel y del PoS en la comparativa de las 4 últimas ocurrencias.
12. **Propinas · aviso sin repartir (#320), menores del verificador:** la propiedad «avisa ⇔ guardas» no cubre montos con céntimos (barra < ₡0,5 bloquea sin aviso) · falta una mutación del aviso con cobertura (rol efectivo vs natural en `TipsModule`) · «Quincenal» recalcula con los puntos y roles **actuales** de `role_tip_points`, no con los del turno (`payout_crc` guardado).
13. **Caja · 6 traspasos viejos con ₡ negativo (#326):** desde `validarMovimiento` ya no se editan sus montos ni los $ en la tabla (solo un ingreso con $ admite ₡ negativos al editar); decidir si se corrigen a mano (con firma) o se dejan.
14. **Feed «Pulso»** (tarjetas de la mañana, por rol): propuesta en [docs/ventas/SPEC-feed-pulso.md](docs/ventas/SPEC-feed-pulso.md) (28-nov). Faltan las decisiones D1–D11 del dueño; el MVP (5 tarjetas de gerencia) no pide esquema.
15. **Compras F1 · corregir el tipo de cambio de una FE en «revisar»** (owner/contador, con rastro; hallazgo 267, PR #418): desde #418 una FE en USD/EUR con tipo de cambio fuera de rango, sin `TipoCambio` o un CRC con tipo de cambio ≠ 1 entra a «revisar» y queda **fuera de costos y del P&L**. Hoy no hay vía para pasarla a «ok» (solo `fe_emisor_recordar`, y solo por el motivo del emisor). Hace falta una función (🖊️ migración y firma) para cargar el tipo de cambio correcto con quién, cuándo y el valor original, y una vuelta atrás.

## 🟧 P1 — Seguridad, Edge y deploy
1. **🔐 Rotar los secretos de ingesta** (`POS_INGEST_SECRET` prod y staging, `INGEST_SECRET` de BioTime, y su copia en los `.env` de las PCs): pospuesto por el dueño (06/11); con las tareas paradas y verificando `pos_ndf_cursor.last_error` null después. **Revocar `claude-code-prod`** solo después de identificar en Supabase si es la credencial de las sesiones de CC (se reemplaza, nunca se revoca solo).
2. **🔐 4 `SECURITY DEFINER` ejecutables por `anon`:** `get_my_role` (analizar policies antes del revoke), `handle_new_user`, `log_movement_edit`, `unif_on_cash_movement`.
3. **Gate en el deploy:** `deploy.yml` publica sin correr `vitest` (HALLAZGOS #14).
4. **`version.json` lleva al login** desde el navegador (el service worker responde `index.html`): agregar `/\/version\.json$/` a `navigateFallbackDenylist` en `vite.config.ts`.
5. **👁️ Proveedores A+B** sin validar en piso y **DNS de Resend + `RESEND_API_KEY`** (depende del dueño).
6. **Edge `extract-document`:** prueba funcional en staging (v29) antes de cualquier pase.
7. **Sin confirmar desde el 30/10:** el environment `github-pages` dejó un deploy en `waiting` (regla de protección): revisar Settings → Environments.

## 🟦 P2 — Esperan decisión o firma del dueño
- **Bloque 152+ de migraciones:** la 083 (`my_turno_stats_higiene`), la 084 (SAL-AUD-01), la 087 (`employee_edits_audit`) y la 088 (`employees_recibe_reparto_cocina`) con su paquete de pase; la MAINTAIN de `authenticated` en las tablas de caja.
- **⏸️ Salarios:** pase por fase (migs 055–061 solo en staging), 6 activos sin código BioTime, `fecha_ingreso`, consulta al contador (bruto vs neto, vacaciones). Antes decidir con el contador qué montos sigue viendo el manager (`salary_lines`, `employee_payments`, que además escribe).
- Edición de propinas en Historial por cajero con autorización · foto de comprobante obligatoria · `propina-pool` (¿la propina electrónica va al mismo pool?) · reconciliación prod vs Excel del dueño · Etapa 2 de la Bandeja · merch de mostrador (familia 21) en categoría propia.
- **Ítem 9:** actualizar los dos agentes + re-ingesta 2025 del `01` a ROSAURA (450 tickets, 2025-01-01 → 2025-09-21).
- **🧹 Limpieza:** respaldos `*_pre_migracion_2026_07` de staging (¿se borran?; ya cerrados a `anon` y `authenticated`) · `src/shared/api/auth.ts` sin imports, assets sin uso y `public/_redirects` · alinear `integracion/analitica-staging` con `staging` · ledger de staging sin las filas 065 y 066 · `pos-bridge/backfill.test.ts` no carga sin el paquete `mssql` · deuda de lint (eslint 80, tope 83) · el agente de BioTime publica solo a staging.

## ⬛ P3 — Lejos / bloqueante
**PILAR** de sesión/auth escalable y multi-tenant (bloquea el gran pase del PoS) · **FE-CR** (factura electrónica real) · **gran pase del PoS propio a prod**, detrás del PILAR.

## Notas que siguen valiendo
- ⛔ Ninguna sesión corre `club_vencer` fuera de una transacción con ROLLBACK; en la app, simular → confirmar con el total.
- Local Club sigue en 15 % hasta el lanzamiento del Club (después 10 % + cortesía).
- Análisis del mediodía y del Local Club (nov 2026): conclusiones en `docs/analisis/2026-11-mediodia-localclub/README.md` §0.
