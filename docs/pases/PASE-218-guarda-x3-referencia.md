# Pase a PROD de la mig 218 `inv_guarda_x3_referencia` (guarda ×3 sin la referencia vieja) — SIN FIRMA

Formato de `PASE-214`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron). Origen: cola P0
ítem 5 (incidente del 2-dic: 42 compras frenadas por la guarda ×3 después de corregir 17 reglas del catálogo). Rama:
`claude/guarda-x3-reemplazados`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat
sobre el SHA de cabeza del PR, Gate verde, batería y P2 en staging por la sesión de CC del dueño —regla 14—, verificador
independiente —esquema—).

## 1. Qué pasa y qué no

**Causa del incidente:** `inv_compras_sincronizar` recorre las líneas por fecha de emisión y compara cada compra nueva
contra la última compra «vigente» del artículo. Al cambiar una regla, las compras de la regla vieja siguen «vigente» hasta
que el bucle llega a su línea (o al final): las líneas más viejas se comparaban contra la compra más nueva **de la regla
vieja** (costo equivocado) y quedaban «a confirmar». Pasa igual con una factura anulada por sus notas y con un comprobante
que sale del P&L (rechazado, reclasificado) en la misma corrida.

**Pasa:**
- Función nueva `public._inv_costo_referencia(producto, anuladas)`: la consulta de siempre + para compras de FE: regla
  vigente, factura no anulada en esta corrida y comprobante en `fe_comprobantes_pl` del mismo local. Solo la llaman las
  funciones (sin permiso para `authenticated` ni `anon`).
- `inv_compras_sincronizar` (cuerpo de la 212) e `inv_foto_confirmar` (cuerpo de la 209) cambian SOLO la línea de la
  referencia (marcada «218»), con guarda md5 sobre los cuerpos vivos.

**No pasa:** ninguna tabla, índice, permiso, regla, movimiento, costo, Caja, pago, Bandeja, sagrado ni pantalla. Las compras
que hoy están «a confirmar» **no se reevalúan** (siguen esperando «El factor está bien» o «Corregir factor»).

**Límite consciente (decisión para el dueño, va con la firma):** si una regla se corrige a un factor **equivocado** y el
artículo no tiene otra compra que cuente, la base ya no frena (no queda referencia). Lo sigue avisando la pantalla antes de
guardar («se aleja más de 3 veces del último … va a quedar a confirmar»), que compara contra el costo de antes del cambio.
Opciones: (a) así (lo que pidió la cola) · (b) sin referencia, usar el costo a mano del artículo si lo tiene (cambia el
comportamiento también fuera de una corrida). **Recomendación: (a).**

## 2. Huellas (SHA de la rama: ver la cabeza del PR al firmar)
- md5 sin espacios: `inv_compras_sincronizar` vivo (212) `4a3afc49…` → 218 `529f1a30…` · `inv_foto_confirmar` vivo (209)
  `ed8ecefa…` → 218 `26fb6b67…` · `_inv_costo_referencia` `8c9edb0d…`.
- Sagrados sin cambios (tabla de ESTADO).

## 3. Pruebas
- Batería `scripts/sql/218_pruebas.py --local` (Postgres 16 local, base `HASTA=217`, ROLLBACK): **19/19**. El caso 00 corre el
  escenario con los cuerpos 212/209 y **reproduce el incidente** (A: 3 de 4 compras frenadas al corregir la regla; C y D
  frenadas); después de la 218: A 0 frenadas, B (un salto ×10 real) sigue frenada, C y D entran vigentes y sus referencias
  viejas salen («anulada_nc», «fuera») como antes. Mutaciones **9/9** muerden (`--lista`).
- **P2** (`--medir`, semilla 1200 FE / 5380 líneas / 435 reglas; ~4470 compras; 212 y 218 alternadas en 6 rondas, cada
  operación deshecha). Local (PG16, 2 núcleos, ruidoso), medianas de varias corridas: `sync_inicial` ~0,8–1,0 s → ~0,8–1,1 s
  (×0,88–×1,25) · `sync_nada` ×0,79–×1,33 (no pasa por el cambio: testigo de ruido) · `resolver_regla` ~0,25–0,3 s en los dos
  (una corrida ×1,55, otras ×0,91–×1,24). En la misma P2, corregir la regla dejaba **28 de 29** compras «a confirmar» con la
  212 y **0** con la 218. Metas (`METAS`): < 8 s / 3 s / 3 s y ≤ ×2 el antes. **Staging: pendiente, la corre la sesión de CC
  del dueño** (prompt en el PR).

## 4. Lecturas previas en PROD (3-dic, solo lectura, `begin read only`, ref `yiczgdti…` = `satori-app` leído antes, solo conteos)
- Ledger **217** · md5 vivos: `inv_compras_sincronizar` `4a3afc49…`, `inv_foto_confirmar` `ed8ecefa…` (= repo, = base local).
- Movimientos de compra hoy: 4511 vigentes sin motivo · 80 vigentes «factor confirmado» · **2 «a confirmar»** · 97
  reemplazados por regla nueva · 30 «fuera» · 14 «anulada_nc». 435 reglas vigentes, 26 reemplazadas. 405 artículos.
- **Hoy frenadas por ×3 que se liberarían: 0 de 2.** Ninguna de las 2 tiene como referencia una compra con regla
  reemplazada (y la 218 no reevalúa: siguen «a confirmar» igual).
- **Que ninguna sin reemplazo cambie (régimen):** compras vigentes de FE con la regla reemplazada **0** · con el comprobante
  fuera del P&L **0** · artículos donde la referencia nueva ≠ la vieja **0 de 405**. Tiempo de la consulta para los 405
  artículos: vieja 46,8 ms · nueva 24,9 ms (la segunda con caché).
- **Reconstrucción del 2-dic** (estado de cada compra al momento de su corrida, a partir de `creado_en` / `estado_en`;
  aproximada): de las 82 compras que estuvieron frenadas (80 confirmadas a mano + 2 de hoy), **42** se frenaron por la
  referencia vieja y **con la 218 no se habrían frenado** (= las 42 del incidente) · 40 se frenaron igual con las dos
  referencias (la referencia no cambia) · **0** compras que pasaron se habrían frenado con la 218 · en 24 compras la
  referencia cambia sin cambiar la decisión.

## 5. Humo antes y después
Antes y después (solo lectura): `count(*)` de `inv_movimientos` por estado (después = antes; la 218 no toca datos) · artículos
con referencia nueva ≠ vieja = 0 (la consulta de §4) · ledger con 1 fila `218` y su `name` · check «Supabase Preview» en
success · md5 de los dos cuerpos = los de §2. Prueba funcional: abrir «🧮 Líneas y costos» como owner (llama a
`inv_compras_sincronizar`): sin error y sin «a confirmar» nuevos.

## 6. Criterios de parada
La guarda frena (md5 distinto o la función ya existe) · los conteos de §5 cambian · la referencia nueva ≠ vieja en algún
artículo en régimen · `inv_compras_sincronizar` tarda más que el ruido de la P2. Se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás
`scripts/sql/218_rollback.sql` (una transacción; frena si la 218 no está o si los cuerpos vivos no son los de la 218; deja los
de la 212 y la 209 letra por letra y saca la función nueva). No hay datos que devolver: las compras que entraron «vigente» con
la 218 siguen así (si alguna está mal, «Corregir factor» en la pantalla). Regla 10: el `.sql` de la 218 no se borra de `main`
si ya está en el ledger.

## 8. Orden
1. Gate verde, batería (`--mutar todas`) y P2 en staging (sesión de CC del dueño), verificador independiente sobre el SHA.
2. Firma del dueño por chat sobre el SHA (y la decisión de §1). 3. Merge en ventana (regla 3). 4. Humo de §5 y bitácora.

## 9. Firma y bitácora
Firma: pendiente.
