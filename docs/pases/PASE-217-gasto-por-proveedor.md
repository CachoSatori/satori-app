# Pase a PROD de la mig 217 `fe_emisor_gasto` (gasto por proveedor) — EN ESPERA DE FIRMA

Formato de `PASE-214`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron). Spec:
[SPEC-bandeja-compras-ia](../specs/SPEC-bandeja-compras-ia.md) §3.4, §5.1, §5.3, §6 fila 4, §7 y D5 (firma de diseño del
dueño 2-dic, D1–D18). Numeración: 216 reservada para la pieza 3 (reglas del cruce, en paralelo) · 217 (esta). Responsables:
ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate verde,
batería y P2 en staging por la sesión de CC del dueño —regla 14—, verificador independiente —esquema—). Rama:
`claude/compras-p4-gasto-proveedor`. **Sin pantalla** (la pantalla es la pieza 5): nadie del personal ve nada nuevo.

## 1. Qué pasa y qué no

**Pasa (esquema y funciones):**
- Tablas nuevas `fe_emisor_gasto` (una decisión vigente por emisor y local: la cuenta de gasto) y `fe_emisor_gasto_pase`
  (D5: qué se pasó, con el estado previo). RLS: owner y contador leen todo; el manager, la decisión de su local (sin local,
  nada); el pase, solo owner y contador. Nadie escribe directo: solo las funciones.
- `fe_emisor_gasto_confirmar` / `fe_emisor_gasto_deshacer` (owner y contador; manager 42501). Cuenta de **gasto** (no
  `costo_ventas`). No crea reglas, artículos ni movimientos.
- `fe_emisor_gasto_pasar_anterior(id, aplicar)` (D5): sin `aplicar`, solo dice qué tocaría (owner y contador); con
  `aplicar = true`, **solo el owner**. `fe_emisor_gasto_pase_deshacer` (owner y contador) lo devuelve exacto. Las reglas de
  líneas de la división 63 no se tocan (quedarían «sin cuenta»); la vista las cuenta como «quedan como están» y dice qué
  cuentas cambian (de → a, con líneas) y en cuántos meses (solo conteos).
- Reemplaza `inv_cola` (214) y `fe_gastos_por_cuenta` (212), con guarda md5 sobre el cuerpo vivo. Precedencia de cada línea,
  en un solo lugar: producto → regla a cuenta → servicio del emisor (211) → **gasto del emisor (217)** → sin cuenta. La
  división 63 sigue una por una (como la 211).

**No pasa:** ninguna decisión de gasto ni ningún pase se crea al aplicar (las tablas nacen vacías). No toca `fe_conciliacion`
(pieza 3), `inv_compras_sincronizar`, `inv_linea_resolver`, Caja, pagos, Bandeja, sagrados, Edge ni `pl_cuentas`.

**Firma aparte (no va con esta):** aplicar D5 a datos reales (pasar lo anterior del emisor de ferretería). Es una acción del
dueño desde la pantalla (pieza 5) o por RPC con su usuario, con la vista previa a la vista.

## 2. Huellas (SHA de la rama: ver la cabeza del PR al firmar)
- md5 sin espacios: `inv_cola` vivo (214) `ec799d226f1417c1a105f4235227fb07` → 217 `38e6c4317d9a7d788547e7d9f9b48262` ·
  `fe_gastos_por_cuenta` vivo (212) `c12b7b2760ec28b8377233f46e60a0e2` → 217 `692abc1b7446d81ef19baeec55b9eeb9`.
- `git hash-object` de `supabase/migrations/217_fe_emisor_gasto.sql` y `scripts/sql/217_rollback.sql`: en el cuerpo del PR.
- Sagrados sin cambios (tabla de ESTADO).

## 3. Pruebas
- Batería `scripts/sql/217_pruebas.py` (Postgres 16 local armado hasta la 215 con preludios R38, ROLLBACK): **42/42**;
  mutaciones **19/19** muerden (ronda 2: las tres guardas del deshacer, la división 63 en D5 y la vista de cuentas y meses) (`--lista`). Contrato `src/shared/api/feGasto.contrato217.test.ts`.
- Aceptación de la spec: **los 21 renglones salen con un toque** (caso 1a/1b) · **deshacer devuelve el estado exacto**
  (3d: `inv_cola` y `fe_gastos_por_cuenta` jsonb idénticos y tablas idénticas; 6f/6g: lo mismo con D5, incluida una compra
  «a confirmar») · sin doble conteo (1e, 2a, 6d: total y líneas de `fe_gastos_por_cuenta` iguales antes y después).
- **P2** (`--medir`, semilla 1200 FE / 5200 líneas / 461 reglas / 2703 movimientos; 214/212 y 217 alternadas en 3 rondas).
  Local (PG16, ronda 2): `inv_cola` 483 → 453 ms (×0,94) · un local 430 → 432 ms (×1,01) · `fe_gastos_por_cuenta` 400 días
  224 → 219 ms (×0,98) · confirmar 8,8 ms · deshacer 0,7 ms · D5 vista 15,5 ms · aplicar 12,4 ms · deshacer el pase 15,6 ms.
  Metas (`METAS`): ×1,10 en las dos lecturas; 300 / 50 / 300 / 600 / 600 ms en las operaciones. **Staging: pendiente, la
  corre la sesión de CC del dueño** (prompt en el PR). El emisor de gasto de la semilla tiene 16 reglas; en prod el mayor
  tiene 129 (D5 aplicar crece lineal con reglas y compras: ver §4).

## 4. Lecturas previas en PROD (2-dic noche, solo lectura, `begin read only`, ref `yiczgdti…` leído antes, solo conteos)
- Ledger 215 · `fe_emisor_gasto` no existe · md5 vivos = los de §2 (= repo y = base local hasta la 215).
- Volumen: 1217 FE, 5825 líneas, 435 reglas a artículo vigentes, 4768 movimientos, 8 emisores de servicios.
- Emisor con más reglas a artículo (el de ferretería): **129 reglas**, sin decisión de servicios. Hoy tiene **17 líneas / 17
  grupos sin asociar desde el corte** (la spec contaba 21 a las 10:30; el dueño asoció algunas en el día) y 380 líneas en
  total que irían al gasto. D5 sobre él tocaría **129 reglas, 258 compras y hasta 123 artículos** (los que solo usa ese
  emisor; la función descuenta además los que tienen compras de otro origen).

## 5. Humo antes y después
Antes (rol owner, solo lectura): `inv_cola(null)` sin `gastos_emisor`; `fe_gastos_por_cuenta(local, 2026-11-01, hoy)` →
anotar `total_crc` y líneas por origen. Después: mismas claves de `inv_cola` + `gastos_emisor = []`; `grupos` igual;
`fe_gastos_por_cuenta` idéntico (no hay decisiones). Ledger con 1 fila `217` y su `name`; check «Supabase Preview» en success.
Prueba funcional (con firma, opcional): confirmar el emisor de ferretería → sus 17 grupos salen de `inv_cola`, `total_crc`
igual, origen `gasto_emisor` con esas líneas → deshacer con nota → `inv_cola` y gastos iguales a «antes».

## 6. Criterios de parada
La guarda frena (md5 distinto: p. ej. la pieza 3 cambió antes `inv_cola`) · `fe_gastos_por_cuenta` cambia sin decisiones ·
el tiempo sube más que la meta. Se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás
`scripts/sql/217_rollback.sql` (una transacción; frena si los cuerpos vivos no son los de la 217 **o si hay un pase de lo
anterior vigente**: primero `fe_emisor_gasto_pase_deshacer`). Deja `inv_cola` (214) y `fe_gastos_por_cuenta` (212) letra
por letra, saca las 6 funciones y **conserva las dos tablas** (decisiones de personas; reaplicar la 217 las reusa). En el
mismo momento, un PR que saca el `.sql` de la 217 de `main`. Sin las funciones, las líneas del emisor de gasto vuelven a la
cola como pendientes.

## 8. Orden
1. Gate verde, batería y P2 en staging (sesión de CC del dueño), verificador independiente sobre el SHA.
2. Si la pieza 3 (216) entra antes y toca `inv_cola` o `fe_gastos_por_cuenta`, esta guarda frena: se rebasa y se
   recalculan md5. (La pieza 3 está especificada sobre `fe_conciliacion`, que esta no toca.)
3. Firma del dueño por chat sobre el SHA. 4. Merge en ventana (regla 3). 5. Humo de §5 y bitácora.

## 9. Firma y bitácora
Firma: — (pendiente). Bitácora: —.
