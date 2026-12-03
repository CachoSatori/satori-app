# Pase a PROD de la mig 221 `club_descuento_pos`

> **⛔ Plata (reporte de descuentos) y esquema (núcleos SECURITY DEFINER): firma del dueño sobre el SHA exacto +
> verificador independiente.** Decisión del dueño (3-dic-2026): «las dos» (descuento a la cuenta + cambio de lista más
> exigente) y, 13:13, **el descuento del PoS (`pos_ndf_tickets.descuento_crc`) es la fuente**. Firma de la migración:
> **PENDIENTE**. Si algo no coincide, **se para y se avisa**.
>
> - **Vía:** merge → Branching. No se aplica nada a mano.
> - **Orden:** después de la 184 (exige su núcleo de excepciones `0b7b956e5670f617ace9ff9e6637f222` y su reporte
>   `7a5e33e2565a1dc493965c007fa76058`, **medidos vivos en prod el 3-dic**). Si no, aborta sin tocar nada (probado en
>   local: con un núcleo distinto, la guarda frena con «no es la esperada»). La 220 la puede usar otro PR en curso: los
>   números se ordenan como texto y la 221 no depende de la 220.
> - **Ledger:** exactamente 1 fila `221` con su `name`.
> - **Responsables:** ejecución = el merge (Branching); control = una persona distinta de quien mergea (§6).

## 1. Qué cambia y qué no
1. **Núcleo de excepciones** (`club_excepciones__nucleo`), 2 fragmentos exactos (la cadena de CTE del descuento y su rama
   del `union`), guarda de md5 antes (`0b7b956e…`) y después (`d0ba453f07456802acfb77ab77f1d806`):
   - **DESCUENTO_SIN_RESPALDO = factura C con `descuento_crc > 0` sin respaldo.** Respaldos, los mismos de hoy: cupón,
     marcador sin % y marcador con % que coincide (±1,5 puntos) con el **% de la factura** = descuento / (neto + descuento);
     neto = suma de sus líneas **sin las de pax** (decisión del dueño, 3-dic, ronda 2: el PoS no descuenta el pax; con su
     monto adentro el % de la factura baja y clasifica mal; `not coalesce(es_pax, false)`). Corte `lc_excepciones_desde`: igual. Una por factura, misma `ref` (`desc:` + factura): las
     resoluciones cargadas siguen valiendo.
   - **Monto = `descuento_crc` del PoS** (exacto); `certeza` pasa de «probable» a «exacta».
   - **La moda por línea solo reparte y clasifica:** `lineas_sin_respaldo` (líneas bajo su precio habitual, con su % y su
     tipo; incluye líneas a ₡0 que no son cortesía), `descuento_crc_lineas` (estimado), `descuento_a_la_cuenta` (todas esas
     líneas al mismo % que la factura, ±1 punto) y `reparto` (por tipo; suma exactamente el `descuento_crc`): a la cuenta o
     sin líneas estimables → entero al tipo del % de la factura; si no, en proporción a lo estimado de cada línea.
   - **La regla del «cambio de lista» sale del núcleo:** ya no decide qué factura sale. Un descuento que el PoS registró no
     se esconde.
2. **`club_reporte_descuentos__nucleo`** (`7a5e33e2…` → `6e7a0f244c9d6d7ea6aed4247073c540`): suma `detalle.reparto` (el
   descuento del PoS) en vez de las líneas estimadas. Montos redondeados al colón por fila.
3. **App:** Excepciones (ficha: «Descuento de la factura (PoS)», «Descuento a la cuenta», «Línea con más descuento»,
   «Líneas bajo su precio habitual»; chip «a la cuenta») y Marcadores («Descuento sin respaldo: el registrado en el PoS.»,
   columna «Monto (PoS)»). Guía 6.13 al día.

**No cambia:** `club_excepciones` (`7e0b7ae5…`), `club_excepciones_abiertas` (`3c3c963d…`), `club_reporte_descuentos`
(`a821af24…`), las otras 21 verificaciones (fila por fila, batería caso 14), permisos (EXECUTE de `authenticated` solo en
los envoltorios; núcleos cerrados; SECURITY DEFINER y `search_path`), índices y datos.

## 2. Lecturas previas en PROD (3-dic, solo lectura; `scripts/sql/221_lecturas_prod.sql`)
Santa Teresa. Solo conteos y proporciones (los montos en colones no van al repo: el dueño los tiene en el chat).

| Mes | Antes (184): facturas · líneas | Después (221): facturas | Monto después / antes | Facturas nuevas |
|---|---|---|---|---|
| sep | 0 · 0 (antes del corte) | 0 (antes del corte) | — | 0 |
| oct | 0 · 0 (antes del corte) | 0 (antes del corte) | — | 0 |
| nov (12–30) | 103 · 268 | 130 | ×1,84 | 27 |
| dic (1–2) | 5 · 11 | 7 | ×2,50 | 2 |

- **Ninguna factura que salía deja de salir** (12-nov a 2-dic: 108 antes, 137 después, 0 perdidas, 29 nuevas).
- **Sin el corte** (para comparar, mismo cálculo desde el 1-sep): sep 56 → 73 facturas (monto ×2,39) · oct 85 → 112 (×2,70)
  · nov 1–11 30 → 40 (×2,17).
- **Descuento del PoS del período (12–30 nov):** 155 facturas con descuento; el 79 % del monto queda sin respaldo (130
  facturas) y el 21 % respaldado (24 con marcador sin %, 1 con marcador con %, 0 cupón). El reporte actual mostraba el
  54 % de lo que suma la 221.
- **La moda acierta:** lo estimado por línea en esas 130 facturas = 97 % del `descuento_crc`. 121 de 130 son **a la
  cuenta**; 2 no tienen líneas estimables.
- **«Precio bajado a mano sin descuento registrado»** (línea bajo la moda en factura con `descuento_crc = 0`): **0
  facturas** del 1-sep al 2-dic. No hace falta un aviso aparte; si aparece, se mide de nuevo con la misma lectura.
- `descuento_crc` lleno en el 100 % de las facturas C de nov (914; 0 nulos, 0 negativos); `precio` de las líneas: nulo
  siempre. Las cortesías (₡0, `es_cortesia`) no están en `descuento_crc` (se comprobó en las 7 facturas de nov con
  cortesía y descuento: el descuento = suma de lo bajado en las otras líneas).
- **Pax fuera del neto (ronda 2, 3-dic, misma ventana 12-nov a 2-dic, `club_descuentos_tipo` y marcadores vivos):**
  nov 12–30 sigue en **130** facturas (103 → 130) y dic 1–2 en 7: **0 facturas** entran o salen por el pax (ningún marcador
  con % cambia de veredicto). **16 facturas** sin respaldo tienen línea de pax con monto (15 en nov, 1 en dic) y les
  cambia el %; **0 cambian de clasificación** hoy porque no hay tipos activos (cuando se carguen, esas 16 se clasifican
  con el % sin pax). Líneas con `es_pax` nulo en el período: 0.
- **Tipos de descuento activos en Santa Teresa: 0** → todo sale «sin clasificar» (como hoy) y el contador del Inicio
  sube con las facturas nuevas (≈ +27 en 30 días).

## 3. Pruebas
- **Batería local** (`scripts/sql/221_pruebas.py --local … --semilla-local`, Postgres 16 armado con
  `local_armar_base.sh`, con la 184): **20/20**. Casos: escenario con la 184 (la factura de 5 líneas al 10 % salía con 2;
  3 facturas tapadas por el cambio de lista; una sin descuento del PoS que salía), monto del PoS, a la cuenta, reparto que
  escala al PoS, respaldos (cupón, marcador sin %, marcador con % que coincide y que no), línea al 100 %, cortesía, sin
  líneas estimables, reporte exacto, cuadre Σ reporte = Σ lista = Σ PoS, multi-local, hora CR, otras excepciones
  idénticas, permisos, rollback, corte `lc_excepciones_desde` en hora CR, tolerancia ±1,5 del marcador con % y pax fuera del neto (local
  ficticio aparte, fuera de la foto; ronda 2).
- **Mutaciones:** `--mutar todas` → **16/16 muerden** (sin_cupon, sin_marcador_pct, sin_marcador_total, pct_sobre_neto,
  monto_estimado, sin_exigir_descuento, con_anuladas, parejo_sin_tolerancia, reparto_sin_escalar, solo_con_lineas,
  reporte_lineas, mes_en_utc, sin_corte_lc, tolerancia_5, pax_en_neto, con_cortesias).
- **Migración y rollback:** aplicados y deshechos en local con sus guardas (md5 de la 184 de vuelta).
- **P2 local** (`--armar-p2`, volumen ficticio: 19 350 facturas, 154 800 líneas, 430 días; prod ≈ 41 000 facturas en todo
  su historial), ms antes → después: lista 30 d 243 → 275 · 120 d 608 → 1192 · 400 d 2413 → 3172 · reporte 400 d 2783 →
  3022. Todo bajo el `statement_timeout` de 8 s de `authenticated`.
- **NO PROBADO:** staging (lo corre la sesión de CC del dueño, §4); prod.

## 4. Staging (sesión de CC del dueño; transacciones descartadas, ref de staging fijo en el runner)
`python3 scripts/sql/221_pruebas.py --staging` → 20/20 · `--staging --mutar todas` → 16/16 muerden ·
`--staging-p2` → tiempos antes/después con datos reales (criterio: todo < 8 s) y facturas por mes del reporte (después ≥
antes en cada mes). Nada queda aplicado: la 221 entra a staging solo por su fila con OK del dueño.

## 5. Hallazgo preexistente (no lo cambia la 221)
Con **más de 5 llamadas al núcleo en la misma sesión**, PL/pgSQL puede pasar el `return query` a **plan genérico** y la
lista de 400 días tarda > 60 s (medido en local con la 184 y con la 221 igual). En prod, con conexiones reutilizadas,
podría explicar cortes por `statement_timeout`. Propuesta aparte: medirlo en staging y, si se confirma, forzar plan a
medida en el núcleo (p. ej. `set plan_cache_mode = force_custom_plan` en la función).

## 6. Humo (antes y después del merge; solo lectura en prod)
- Antes: md5 de los dos núcleos = los de la 184 (§ encabezado) · ledger 221 ausente.
- Después: ledger con 1 fila `221` · md5 = `d0ba453f…` y `6e7a0f24…` · envoltorios y permisos sin cambio · lista de 12-nov
  a hoy: facturas = las de §2 (± las del día) y ninguna con `descuento_crc` nulo · Σ reporte del mes = Σ `descuento_crc` de
  la lista · Marcadores y Excepciones abren con el texto nuevo (validación física del dueño).
- **Criterios de parada:** cualquier md5 distinto, una factura que salía y deja de salir, Σ reporte ≠ Σ lista, o un
  tiempo > 8 s.

## 7. Vuelta atrás
`scripts/sql/221_rollback.sql` (exige los md5 de la 221, deshace los 2 fragmentos y repone el reporte de la 184 tal cual;
borra la fila 221) **y en el mismo momento** un PR que saca `supabase/migrations/221_club_descuento_pos.sql` de `main`
(regla 10). No hay datos que volver. Si el código de la app se queda, con el detalle viejo (sin `descuento_fuente`) la
ficha muestra las filas de antes (probado en `Excepciones.descuento.test.tsx`).

## 8. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-03 | agente | PR en borrador; batería local 17/17, 13/13 mutaciones; lecturas de prod §2 |
| 2026-12-03 | agente | Ronda 2: montos reales fuera del encabezado de la 221; pax fuera del neto (núcleo `30a01271…` → `d0ba453f…`; reporte igual `6e7a0f24…`); casos 17 (corte), 18 (tolerancia ±1,5) y 19 (pax); 20/20, 16/16; lectura de prod del pax §2 |
