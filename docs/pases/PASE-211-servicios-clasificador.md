# Pase a PROD de la mig 211 `fe_servicios_clasificador` (servicios sin recepción · clasificador · fotos ↔ FE históricas · gastos por cuenta) — EN ESPERA DE FIRMA

Formato de `PASE-210`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron).
Spec: [SPEC-servicios-clasificador-211](../specs/SPEC-servicios-clasificador-211.md) (PR #413). Firma de diseño del dueño: 1-dic 06:50
(-06:00), D1–D12 con la recomendación (D5: división 63 una por una; D6: ofrecer «Por Caja»; D12: dos PR). **Este es el PR 1.**
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate
verde, verificador independiente y validación física: el personal ve el cambio). Rama: `claude/mig211-servicios-clasificador`.

## 1. Qué pasa y qué no

**Pasa (una migración + pantallas, en el mismo PR):**
- `fe_clase_linea(cabys, unidad)`: clasificador único (inmutable, sin `search_path`: se «inlinea», R39). Gemela TS
  `claseLinea` con la MISMA tabla de casos (`src/shared/fe/clasificador.casos.json`).
- Tabla `fe_emisor_servicio` (decisión por emisor y local; RLS de lectura; sin escritura por la API) y las funciones
  `fe_emisor_servicio_confirmar` / `fe_emisor_servicio_deshacer` (owner y contador), `fe_servicios` y `fe_gastos_por_cuenta`
  (lectura; manager su local).
- Reemplaza `fe_conciliacion` (209), `inv_cola` (209) e `inv_compras_sincronizar` (210): estados `servicio_por_confirmar` /
  `servicio_sin_recepcion` (pago por banco); recepciones `fe_historica` / `anterior_al_corte` (D7, D10 = 7 días); en la cola,
  `clase`, la línea de servicio del emisor confirmado sale de la cola (la 63 no, D5) y las listas `sin_fecha` (M2), `costo_cero`
  (hallazgo 265) y `servicios_producto` (D11); en sincronizar, M2, hallazgo 265 (se salta, no aborta) y foto con FE histórica →
  «reemplazado» (`fe_historica`), y vuelve si deja de calzar.
- `supabase/migraciones-reservadas.json`: 211 registrada y `ultimo_ledger_prod` 207 → **210** (hallazgo 264).

**No pasa:** el lector de `FechaEmision`, `fe_releer`, el check `releido` de la bitácora, el modo «releer» de la Edge y la
relectura de las 12 FE (**PR 2**, depende de `claude/fe-lector-sin-perdidas`). No toca Caja, pagos, Bandeja, sagrados,
`inv_foto_confirmar` (ya filtra por estado), `fe_pago_grupo_confirmar`, `pl_cuentas`, la ingesta ni ninguna Edge. No crea
productos ni movimientos de stock. Ningún dato cambia solo al aplicar: los proveedores de servicios los confirma una persona.

**Lo que va a ver el encargado (manager):** en «🔗 Cruce de compras», las facturas de agua, luz e internet dejan de salir
«⚠ FE sin recepción»: salen «Servicio · por confirmar» (hasta que el dueño o el contador confirmen) o «Servicio · sin
recepción», sin aviso. La tarjeta «Proveedores de servicios por confirmar» sin botones («Lo confirma el dueño o el
contador.»). Las fotos viejas dejan de decir «falta FE vencida»: «Con FE histórica» o «Anterior al corte». No tiene que
hacer nada.

## 2. Huellas (SHA de la rama: ver la cabeza del PR al firmar)

| Qué | Valor |
|---|---|
| Guarda R13 — cuerpo vivo esperado (prod y staging, ledger 210) | `fe_conciliacion d2d5e0f9…` · `inv_cola a13f78a5…` · `inv_compras_sincronizar 4d34a84d…` (staging medido el 1-dic, solo lectura; prod: mismas migraciones 209/210; **releer en prod antes del merge**, §4) |
| Cuerpos DESPUÉS (md5 sin espacios) | `fe_conciliacion 9563acd7` · `inv_cola 07b57c79` · `inv_compras_sincronizar 0c904430` · `fe_clase_linea 60587f7d` · `fe_servicios 87a9c4b5` · `fe_gastos_por_cuenta 9b521661` · `fe_emisor_servicio_confirmar 4212e0d6` · `fe_emisor_servicio_deshacer 0c75c6a8` |
| `sha256` (16) | `211_fe_servicios_clasificador.sql fcd682f8e55a306e` · `211_rollback.sql 7833304dec72646f` |
| Contratos | `src/shared/api/feServicios.contrato211.test.ts` (guarda, vuelta atrás letra por letra, nada de la 209/210 perdido, precedencias) · `src/shared/fe/clasificador.test.ts` (tabla compartida) |

## 3. Prueba y medición

**Batería** `scripts/sql/211_pruebas.py` (arma `211_pruebas.sql`; transacción que termina en ROLLBACK; datos ficticios):
local (Postgres 16 con 001–210 + `207_preludio_local.sql`, R38): **81/81**. Casos de la spec §6: clasificador C1–C19
(tabla compartida), S1–S15, D5, cascada (a)(c), H1–H11, M2, 265, guarda (90, 91), vuelta atrás (92) y reaplicar después de
la vuelta atrás (93). **Mutaciones: 20/20 muerden** (`--mutar todas`; lista con `--lista`).
**Staging: NO CORRIDA todavía** — la corre la sesión del dueño (regla 14): `python3 scripts/sql/211_pruebas.py --armar` →
Management API, ref `hwiatgic…`, ROLLBACK.

**P2 (R39) con volumen de prod** — `scripts/sql/211_pruebas.py --medir` (UN bloque DO que termina en `raise`: deshace todo;
sirve para el conector de staging). Semilla: 1200 FE · 5700 líneas · 900 históricas · 600 fotos (400 antes del corte) · 110
reglas · 2 locales · `fe_emisor_servicio` con 19 filas **sin estadísticas** (peor caso). Local (mediana de 5 lecturas; la
máquina tiene ±30 % de ruido entre corridas; tres corridas):

| Llamada | Antes (209/210) | Después (211) | Meta |
|---|---|---|---|
| `inv_compras_sincronizar` 1.ª / 2.ª | 106–160 ms / 26–50 ms | 114–225 ms / 27–39 ms | < 3 s; 2.ª < 1 s ✓ |
| `inv_linea_resolver` | 43–85 ms | 60–70 ms | < 1 s ✓ |
| `fe_conciliacion(local, 120)` | 28–63 ms | 39–48 ms | < 2 s ✓ · ≤ 1,2×: **no se puede afirmar** (+5 a +12 ms) |
| `fe_conciliacion(local, 400)` | 30–63 ms | 41–71 ms | < 3 s ✓ · ≤ 1,2×: **no se puede afirmar** (+10 ms) |
| `inv_cola(local)` | 456–745 ms | 614–778 ms | < 3 s ✓ · ≤ 1,2×: **no se cumple siempre** (1,04× a 1,34×) |
| `fe_servicios` · `fe_gastos_por_cuenta` (mes) · `confirmar` | — | 30–41 · 26–37 · 2–3 ms | < 1 s ✓ |
| manager: `fe_conciliacion(null,120)` · `inv_cola(null)` | 6–8 · 31–57 ms | 11–31 · 44–70 ms | ✓ |

`inv_cola`: el grueso es la llave por línea de la 209 (`lk`, sin cambios; `auto_explain`: ~95 % del tiempo). Lo nuevo
(clase y las tres listas) suma ~50–100 ms; `costo_cero` lleva un prefiltro exacto (factor ≤ 100 000 ⇒ solo puede dar 0
si subtotal/cantidad < 0,05). **Decisión para el dueño:** aceptar la meta relativa como no cumplida en `inv_cola` (absoluto
< 1 s con volumen de prod) o pedir la medición en staging antes de firmar. **Falta:** la misma medición en staging y, después
del pase, en prod en solo lectura + `pg_stat_statements` un día (spec §7). No se guardó `explain (analyze, buffers)` de las
tres reemplazadas (son plpgsql: el plan de adentro solo sale con `auto_explain`, usado local).

## 4. Checklist de firma (en este orden)
- [ ] Verificador independiente (otro agente que no vio el trabajo) sobre el SHA de cabeza: plata, esquema, permisos, pantallas.
- [ ] Batería en staging 81/81 y `--medir` en staging (sesión del dueño, regla 14) — resultado pegado acá.
- [ ] Validación física del dueño en la vista previa (Cruce: tarjeta de servicios, estados; Líneas y costos: 💡 de servicio,
      aviso antes de producto, listas). Recorrido por rol con `satori-verificar`.
- [ ] **Antes del merge, en prod, solo lectura** (`begin read only` … `rollback`, ref `yiczgdti…`):
  ```sql
  select max(version) from supabase_migrations.schema_migrations;   -- 210
  select p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname in ('fe_conciliacion', 'inv_cola', 'inv_compras_sincronizar', 'fe_clase_linea');
  -- d2d5e0f9… · a13f78a5… · 4d34a84d… · (sin fe_clase_linea)
  select to_regclass('public.fe_emisor_servicio');   -- null
  select (select count(*) from public.inv_movimientos where origen = 'foto') as mov_foto,           -- 0 (1-dic)
         (select count(*) from public.fe_comprobantes) as fe, (select count(*) from public.fe_lineas) as lineas;
  -- humo «antes» (como owner, con su JWT): cuántos comprobantes por estado y recepciones por estado de fe_conciliacion(null, 120)
  ```
- [ ] Ventana de merge (regla 3) y rama congelada (lección de la 209: tres cuerpos con guarda md5).
- [ ] Firma del dueño sobre el SHA (con hora `-06:00`): ______________________

## 5. Humo después (prod, solo lectura salvo lo dicho)
- Ledger: exactamente 1 fila `211` con su `name`; «Supabase Preview» en success.
- Los md5 «después» de §2; `fe_emisor_servicio` existe, 0 filas, RLS activa; `has_function_privilege('anon', …)` = false en
  las cinco funciones nuevas.
- `fe_conciliacion(null, 120)` como owner: mismos conteos que «antes» salvo lo esperado — `fe_sin_recepcion` /
  `espera_recepcion` de facturas solo de servicio → `servicio_por_confirmar` (spec §1.5: 27 posteriores al corte); recepciones
  `falta_fe_vencida` anteriores al corte → `fe_historica` (≈ 47) o `anterior_al_corte` (≈ 359). Nada más cambia.
- «Actualizar» en «🧮 Líneas y costos» (sincronizar): resultado `ok`, `insertados` 0 o lo que ya faltaba, `costo_cero` ≥ 0.
- `fe_servicios(null)`: 19 emisores «por confirmar» (spec §1.5).

## 6. Criterios de parada
La guarda md5 no coincide (la 211 se para sola, nada cambia) · batería en staging con algo en rojo · una meta absoluta de §3
sin cumplir en staging · el humo «después» muestra cambios fuera de lo esperado. Se para y se avisa; no se improvisa.

## 7. Vuelta atrás
`scripts/sql/211_rollback.sql`, una transacción: vuelve `fe_conciliacion` e `inv_cola` (209) e `inv_compras_sincronizar` (210)
**letra por letra**, borra las funciones nuevas, y devuelve a vigente (como `fe_descruzada`) cualquier movimiento de foto marcado
`fe_historica` (hoy 0). **No borra `fe_emisor_servicio`** (decisiones de personas; la 211 la reusa al reaplicar: caso 93). El
`.sql` de la 211 **no** se borra de `main` si ya está en el ledger (regla 10). Pantallas: revert del PR (con base vieja y front
nuevo, los estados nuevos no llegan; con base nueva y front viejo, se ven «Para revisar»).

## 8. Decisiones propias del agente (para revisar)
- `fe_releer` y el check `releido` NO van en esta 211 (el pedido de construcción las deja para el PR 2, que llevará su propia
  migración); la spec §4.2 las ponía en la 211.
- La guarda NO se para si la tabla `fe_emisor_servicio` ya existe (la vuelta atrás la conserva y la spec pide reusarla al
  reaplicar); se para si existe con otra forma o si existe cualquiera de las funciones nuevas.
- Columna extra `nota_baja` (la nota de «Deshacer», obligatoria) para no pisar la nota de la confirmación.
- La cuenta del emisor NO cubre líneas de la división 63 (D5): siguen una por una en la cola y en gastos quedan «sin cuenta».
- La FE histórica de una foto va en `historica` (objeto) + `historicas_posibles`, no en `comprobante_id` (que sigue siendo
  solo el cruce de la 207).
- `fe_pago_grupo_confirmar` no se cambió: un servicio «por banco» no se ofrece en pantalla para agrupar (filtro de la app por
  `pago_via`), pero la base no lo bloquea.
- `fe_gastos_por_cuenta` no tiene pantalla en este PR (solo API y pruebas).

## 9. Bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| 2026-12-01 | agente (Opus) | Rama, migración, pantallas, batería local 81/81, mutaciones 20/20, medición P2 local | PR en borrador |
