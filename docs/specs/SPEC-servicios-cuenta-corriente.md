> Copia en el repo (17-dic, PR de la mig 276) de la spec del proyecto de Claude `claude/SPEC-servicios-cuenta-corriente-2026-12-16.md`, versión condensada para la fase 1 (§4.2, §6 y §10). §3 (pantallas, texto original) y la fila de la fase 2 se sumaron el 17-dic con la fase 2 (PR #570). Fases 3–5 siguen en la spec del proyecto.

# SPEC · Servicios en la cuenta corriente 235

**Fecha:** 2026-12-16 · **Autor:** diseño de producto (Fable) · **Estado:** decisiones firmadas por el dueño el 16-dic (D1 a, D2 a, D3 a, D4–D8 recomendadas).
**Extiende a:** `docs/specs/SPEC-cuenta-corriente-proveedores.md` (mig 235). No la reemplaza: sus fórmulas, estados y D-1 a D-11 quedan igual.

## 0. En una página
- **El hueco:** la 235 cuenta como pago solo el `egreso_mercaderia`. La 272 paga los servicios como `egreso_operativo`. Resultado: la factura de un servicio marcado sube el «debe» y su pago **nunca** lo baja → deuda falsa para siempre.
- **Ya pasa en prod:** 2 de los 3 servicios marcados tienen cuenta y están en «le debemos» con 0 pagado. El tercero quedó «sin cuenta» por la regla vieja de la 211 (pago por banco), aunque su pago pasa por Caja.
- **Propuesta:** (1) un pago a un proveedor es un pago, sea mercadería u operativo; (2) la cuenta de un servicio **arranca en su primera marca**; (3) la marca 272 le gana a «servicio por banco» de la 211; (4) sección «Servicios» con cada factura al lado de su pendiente (fase 2).
- **No inventa otra cuenta:** misma fórmula (`exceso`, `neto`, `firme`), mismo mínimo ₡500, mismos permisos (owner y contador).
- **Fase 1 es solo lectura** (I5 intacto).

## 1. Problema medido (prod, 16-dic, ledger 273, solo conteos)
3 servicios marcados 272 (2 CRC, 1 USD) · 5 emisores «servicio por banco» de la 211 (4 sin proveedor, 1 además marcado) · 15 FE de esos 7 emisores desde el 1-nov (6 de los marcados, todas anteriores a la marca) · 0 pendientes 272 generados · 0 pagos por banco cargados en Caja · 14 egresos operativos desde el corte, 2 con proveedor (de 1 proveedor) · 11 proveedores con categoría «Servicios», los 8 no marcados se pagan como mercadería · 0 ND.

## 2. Reglas
### 2.1 Cuenta de servicio
| Pieza | Regla |
|---|---|
| Cuenta de servicio | cuenta (proveedor + local + moneda) de un proveedor que **tuvo alguna vez la marca 272 activa**. Etiqueta sobre la cuenta de la 235, no otra cuenta |
| Arranque | día (CR) de la **primera** marca activa del proveedor (`min(desde)`). Re-marcar no mueve el arranque |
| Antes del arranque | FE y pagos anteriores quedan **fuera** con el motivo `anterior_a_la_marca` (se ven en el detalle, no suman). Sin saldo inicial |
| Desmarcar | la cuenta sigue: FE nuevas entran al debe y no generan pendiente → «factura sin pago» |
| Marca vs 211 | si el proveedor está marcado, **no** aplica «sin cuenta · servicio por banco» de la 211 |
| Servicio por banco sin marca | sigue «sin cuenta», pero listado por `cc_servicios(local)` |
| Servicio pagado como mercadería | cuenta normal de la 235. Nada cambia |

### 2.2 Movimientos
| Evento | Movimiento | Monto | Fecha |
|---|---|---|---|
| FE (factura o tiquete) desde el arranque | debe · FE (igual 235) | total | emisión |
| La 272 genera el pendiente | ninguno (se muestra al lado) | — | — |
| «✓ Pagado» en Pendientes (aprobado) | haber · pago | lo pagado | cuándo se pagó (§2.4) |
| Pago a mano (mercadería u operativo) con ese proveedor, aprobado | haber · pago | lo pagado | ídem |
| Pago por banco no cargado | ninguno | — | — |
| Pendiente rechazado o borrado | ninguno; FE sigue en el debe | — | — |
| NC | haber · NC, firme o en duda según 235 §1.3 | total | emisión |
| ND | debe · ND | total | emisión |
| FE reclasificada o rechazada por Hacienda | sale del debe (fuera, con aviso) | — | — |
| FE a otro local | va a la cuenta del otro local | total | emisión |
| Devolución del proveedor | debe · devolución (como 235) | monto | registro |

**D1:** pago = todo egreso **aprobado** con `supplier_id` del proveedor, del local, registrado desde el corte, sea `egreso_mercaderia` o `egreso_operativo`. No mira `account_id`, ni la marca, ni el vínculo con la factura (sigue I-2 de la 235).

### 2.3 Moneda
FE USD → cuenta USD · pendiente 272 en USD (`amount_usd > 0`, `amount_crc = 0`) = **pago USD puro** (regla nueva: con `amount_crc = 0` no es mixto ni dudoso) · USD pagado en colones con las dos cifras que no calzan → duda `pago_mixto` · cuenta USD con neto a favor siempre «a revisar» (D-5 de la 235).

### 2.4 Fechas (regla 11)
Ventana: FE emisión ≥ arranque; pago `created_at` ≥ arranque · cuándo se pagó: último cambio a «aprobado» en `movement_edits`, si no `created_at` · vencido: `vence` de `caja_pendiente_fe` < hoy (CR) y sigue pendiente (dato, no cambia saldo).

### 2.5 Par de Caja por FE (se muestra, no suma), leído de `caja_pendiente_fe`
pendiente vivo no vencido «Por pagar · vence DD-MM» · vivo vencido «Vencida hace N días» · aprobado «Pagada el DD-MM» · `ya_cargado` «Pagada a mano el DD-MM» (suma solo si el pago tiene proveedor; si no, aviso «El pago no tiene proveedor») · sin par «Sin pago en la app» · «⚠ REVISAR» «Revisar antes de pagar: llegó una nota de crédito».

## 3. Pantallas y textos (voseo; pantalla interna)

### 3.1 «Proveedores que nos deben» → sección nueva «Servicios» (owner y contador)

Debajo de la lista actual. Cuatro contadores y una fila por cuenta de servicio.

| Elemento | Texto |
|---|---|
| Título | «Servicios (agua, internet, alquileres)» |
| Contadores | «Al día» · «Por pagar» · «Vencidos» · «Facturas sin pago» |
| Fila al día | «{Proveedor} · al día · última factura pagada el DD-MM» |
| Fila por pagar | «{Proveedor} · por pagar ₡10 000 · vence el 05-01» |
| Fila vencida | «{Proveedor} · vencida hace 4 días · ₡10 000» (en rojo) |
| Fila sin pago | «{Proveedor} · 1 factura sin pago en la app (₡10 000). Si ya se pagó por banco, cargá el pago en Caja.» |
| Fila con saldo a favor | la misma de la 235: «Puede que {Proveedor} te deba hasta ₡2 000» + motivos |
| Servicio por banco sin marca | «{Emisor} · se paga por banco, fuera de la app · 3 facturas desde noviembre. Para controlarlo, marcá el proveedor.» |
| Emisor sin proveedor | «…Primero hay que darlo de alta como proveedor.» (lleva a la tarjeta de emisores) |
| Vacío | «No hay servicios marcados.» |

Tocar una fila abre el **mismo** estado de cuenta por mes de la 235, con una columna más: «En Caja» (§2.5). Lo anterior al
arranque sale en gris: «Anterior a la marca: no se cuenta».

### 3.2 Ficha de `/proveedores`

| Rol | Qué se agrega |
|---|---|
| Owner, contador | bajo la marca «Factura solo electrónica»: «Cuenta del servicio: al día / por pagar ₡X / 1 factura sin pago» con enlace a la sección |
| Manager, cajero | **nada nuevo**. Siguen viendo «Por pagar» y los pagos de su local, que ya incluyen el pendiente 272 |

### 3.3 Caja → Pendientes
Sin cambios en la fase 1 y 2 (los «⚠ REVISAR» nuevos son de la fase 3).

### 3.4 Guía de uso
`docs/sop-app/`: guía de Compras (cuenta corriente) y 6.2 Caja, en el mismo PR de cada fase (regla de `CLAUDE.md`).

## 4. Estados (solo para servicios; los de la 235 mandan)
Confiable / A revisar: igual 235 · Vencido: pendiente vivo con `vence` < hoy · Por pagar: pendiente vivo y ninguno vencido · Factura sin pago: `exceso < −₡500` y alguna FE o ND sin par · Al día: lo demás. Prioridad: a revisar → vencido → factura sin pago → por pagar → al día.

### 4.2 Casos borde (montos ficticios) — la batería de fase 1 los cubre todos con este esperado
S01 FE 10 000 con pendiente pagado → al día · S02 FE anterior a la marca → fuera `anterior_a_la_marca` · S03 re-marcar → arranque no se mueve; FE de entre medio en el debe sin pendiente → factura sin pago · S04 re-marcar sin cuenta contable → saldo no cambia · S05 FE reclasificada con pendiente vivo → sale del debe; si igual se paga → `pago_de_mas` a revisar · S06 FE a otro local → motivo `otro_local` en las dos · S07 Hacienda rechaza → como S05 · S08 NC total y pendiente rechazado → al día · S09 NC parcial 2 000 y se paga entera → confiable «te debe 2 000» · S10 NC parcial y se paga el neto → al día · S11 NC de factura anterior a la marca → en duda, «a revisar» si llega a 500 · S12 ND de servicio marcado → debe sube, factura sin pago · S13 USD 50 pagado 50 → al día · S14 USD pagado en colones → `pago_mixto` a revisar · S15 pendiente borrado → factura sin pago · S16 pago `ya_cargado` sin proveedor → fuera `sin_proveedor` · S17 pendiente pagado + pago a mano → `pago_de_mas` a revisar · S18 dos FE iguales el mismo día → dos debe, dos pendientes · S19 FE releída con total nuevo → debe = total nuevo, diferencia a la vista · S20 marcado sin cédula → «sin cuenta · sin cédula» · S21 marcado que además es «por banco» 211 → gana la marca, tiene cuenta.

## 5. Permisos
Cuenta por proveedor + local + moneda. Owner y contador: todo (lectura idéntica, I-6). Manager, cajero, anon: 42501 en todas las lecturas de la cuenta corriente y `cc_servicios`. Usuario sin local: no ve ninguno (D-G28-3).

## 6. Esquema — FASE 1 (lo único de este PR)
| Pieza | Escribe | I5 |
|---|---|---|
| Reemplazo de `_cc_movimientos` (guarda md5 del cuerpo de la 235): pagos = mercadería **u** operativo con proveedor · USD puro con `amount_crc = 0` · la marca le gana a `servicio_banco` · arranque por primera marca y motivo `anterior_a_la_marca` | nada (`stable`) | intacto |
| `_cc_cuentas`, `cc_proveedores_saldos`, `cc_proveedor_cuenta`: suman `es_servicio`, el estado de §4 y el par de Caja por FE. Lectura nueva `cc_servicios(local)` con los servicios por banco sin marca. Owner y contador; resto 42501 | nada | intacto |
Sin tablas nuevas. No tocar `fe_conciliacion`, `_fe_notas`, `_fe_pendiente_generar`, sagrados, cierres ni turnos. Fases 2–5 NO van en este PR (pantallas, «⚠ REVISAR» en Caja con excepción I5, asiento USD, script de alta).

## 7. Riesgos relevantes a la fase 1
R1 contar el operativo cambia cuentas que hoy no son de servicio → el PASE compara cada cuenta de prod antes y después (lectura); diferencia no explicada por D1/D2 = parada · R2 egreso operativo con proveedor que no es pago → `pago_de_mas` a revisar, nunca confiable · R8 rendimiento: P2 con volumen ×3 de prod; meta lista < 400 ms, detalle < 200 ms.

## 10. Aceptación de la fase 1
S01–S21 con el esperado de §4.2 · I-1 a I-6 de la 235 con mutaciones · toda la batería de la 235 sigue verde · lectura de prod antes = después salvo las cuentas que D1 y D2 explican una por una · P2 · verificador independiente después. Firma del dueño con el SHA. Sin validación física (nadie ve nada todavía). Parada: una cuenta que hoy no es de servicio cambia de estado sin explicación, o `cash_movements` cambia de cantidad al aplicar la migración.

### Fase 2 (de §10)
| Fase | Qué | Migración | Firma | Validación física | Aceptación |
|---|---|---|---|---|---|
| **2** | Sección «Servicios», columna «En Caja», resumen en la ficha, guías | no | OK del dueño | **sí** (owner y contador) | render por rol (manager y cajero no ven la sección) · `satori-verificar` en staging con capturas · textos de §3 |
