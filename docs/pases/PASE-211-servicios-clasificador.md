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
- **Ronda 2 (riesgo §11.1, decisión del dueño 1-dic «aviso con candidatos»):** tabla `fe_servicio_pago_descartes` (RLS de
  lectura; sin escritura por la API), `fe_servicio_pago_candidatos` (lectura: por factura «Servicio · sin recepción» por
  banco, los egresos de Caja parecidos — mismo local, mercadería u operativo no rechazado, sin foto, no unido a otra factura
  ni descartado, margen del cruce, −7/+30 días de la emisión) y `fe_servicio_pago_decidir` (owner y contador: «Sí» → UNA
  fila de `fe_pago_grupos`; «No» → descarte). Y en `fe_conciliacion`, foto ↔ FE histórica **1 a 1**.
- **Ronda 3:** columna `fe_pago_grupos.origen` (`'candidato_211'` en lo que une «Sí»; la 207 inserta null) ·
  `fe_servicio_pago_deshacer` («Deshacer: no era este pago»: owner y contador, nota obligatoria, deja quién, cuándo y la
  nota; la factura vuelve a «por banco» y el egreso vuelve a ofrecerse) · trigger `trg_fe_pago_grupos_candidato` que cierra
  `fe_pago_grupo_deshacer` (207) al manager **solo** para esas filas (con JWT; sin usuario pasa: mantenimiento firmado) ·
  `fe_servicio_pago_candidatos` devuelve `unidos` y marca `proveedor_distinto` (aviso, no bloquea).
- **Ronda 4 acotada (excepción del dueño, 1-dic: «cast + caso 58»; nada más):** la batería en staging daba 0/97 (cast a
  `public.movement_type`, que en staging no existe) y, sin el cast, 96/97 (caso 58). Diagnóstico y arreglo en §3 «Ronda 4».
  En la base: función nueva `_fe211_puede_local(local)` (owner y contador todos; manager **solo** sus locales de
  `profile_locations`; sin asignación, ninguno). La usan `fe_servicios`, `fe_gastos_por_cuenta`,
  `fe_servicio_pago_candidatos` y las políticas de lectura de `fe_emisor_servicio` y `fe_servicio_pago_descartes`.
  `mis_locales` / `puede_ver_local` / `_fe_puede_local` y los cuerpos que reemplaza la 211 (`fe_conciliacion`, `inv_cola`,
  `inv_compras_sincronizar`) quedan como están (hallazgo 242 abierto para lo existente).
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
| Guarda releída en prod (1-dic 08:46 -06:00, solo lectura) | ledger 210 · `fe_conciliacion d2d5e0f9` · `inv_cola a13f78a5` · `inv_compras_sincronizar 4d34a84d` · sin `fe_clase_linea` ni `fe_servicio_pago_candidatos` |
| Cuerpos DESPUÉS (md5 sin espacios; ronda 4) | `fe_conciliacion e86fb1f8` · `inv_cola 07b57c79` · `inv_compras_sincronizar 0c904430` · `fe_clase_linea 60587f7d` · `fe_servicios 14cc4595` · `fe_gastos_por_cuenta d74f9d8e` · `fe_emisor_servicio_confirmar 4212e0d6` · `fe_emisor_servicio_deshacer 0c75c6a8` · `fe_servicio_pago_candidatos 4e92c3d7` · `fe_servicio_pago_decidir 7926cc0c` · `fe_servicio_pago_deshacer b3cabdb5` · `_fe_pago_grupo_candidato_guarda 2ecf2d92` · `_fe211_puede_local 687c6708` |
| `sha256` (16; ronda 4) | `211_fe_servicios_clasificador.sql e6df1bbfad2744f2` · `211_rollback.sql 4f5eb755dab96357` |
| Contratos | `src/shared/api/feServicios.contrato211.test.ts` (guarda, vuelta atrás letra por letra, nada de la 209/210 perdido, precedencias) · `src/shared/fe/clasificador.test.ts` (tabla compartida) |

## 3. Prueba y medición

**Ronda 4 (1-dic, excepción acotada del dueño: cast + caso 58).** Lo que reportó la sesión del dueño en staging
(`hwiatgic…`, ledger 210) y qué se encontró, con evidencia de solo lectura en staging:
- **0/97, `type "public.movement_type" does not exist`** en `pg_temp.egr`. Causa: en staging `cash_movements.movement_type`
  es `text` + CHECK `cash_movements_movement_type_check` (seis valores) y el enum no existe (`to_regtype` null); la base local
  sale de las migraciones y lo tiene como enum, y la guarda R38 solo miraba `status`. Mismo error de la 207 (R38) con otra
  columna. Arreglo: sin el cast (texto), también en `--medir`; la guarda se para si `movement_type` no es `text`, si existe
  `movement_type` o `movement_status`, si `profiles.role` no es `user_role` (el único cast propio que queda, al tipo real) o si
  falta `santa-teresa`; nuevo `scripts/sql/211_preludio_local.sql` (con `--local`, después del de la 207) deja la base local
  como staging. Buscados todos los casts a tipos propios de la batería, el `.py`, la migración y la vuelta atrás: solo
  quedaban ese y `user_role`.
- **96/97, caso 58** («P2 gastos con local null…»). El detalle que se ve en la falla es el de `P2a` (manager del local a:
  alimentos, descartables, mantenimiento, servicios, sin cuenta — correcto); lo que fallaba era `P2z` (manager **sin** local
  → tenía que dar 0) y `P2o` (owner = S14 + 9000, que no cuenta los datos reales de staging). Causa: **hallazgo 242**. Con el
  JWT del manager real de staging sin asignación (solo lectura, `do … raise`): `mis_locales() = {santa-teresa}`,
  `_fe_puede_local('santa-teresa') = true`, `v_locs = {santa-teresa}`; staging tiene 1 FE real en santa-teresa en el período
  (2 líneas, montos ≠ 0): esas le llegaban. En local no había FE en santa-teresa y el caso pasaba (por eso 97/97 local). No es
  la semilla del manager (sale sin `profile_locations`, como dice) ni una función viva distinta (`mis_locales` en staging es la
  de la 091, md5 `905c29da…`).
- Arreglo (solo lo NUEVO de la 211): `_fe211_puede_local` (ver §1). Prueba que muerde en las dos bases: una FE ficticia de
  servicio en `santa-teresa` (dentro de la transacción descartada), su emisor confirmado por banco, un egreso candidato y otro
  descartado. P2 (gastos: manager sin local 0; owner con local null = suma de **todos** los locales, también los reales), P3
  (gastos y `fe_servicios` de santa-teresa → 42501 para el manager sin local y para el de a; el owner sí ve el emisor
  ficticio), P4 nuevo (RLS de las dos tablas: sin local 0/0; el de a solo lo suyo) y V3 (candidatos: sin local vacío y
  `santa-teresa` → 42501; el owner sí ve el candidato). Antes del arreglo, en local: **94/98** (caen P2, P3, P4, V3, con el
  desglose de santa-teresa en el detalle).

**Batería** `scripts/sql/211_pruebas.py` (arma `211_pruebas.sql`; transacción que termina en ROLLBACK; datos ficticios):
local (Postgres 16 con 001–210 + `207_preludio_local.sql` + `211_preludio_local.sql`, R38): **98/98** (ronda 4: +P4); antes **97/97** (ronda 2: +P1–P3 permisos, +V1–V7 «¿Es este
el pago?», +H12 foto ↔ FE histórica 1 a 1; ronda 3: +V8/V8b/V8c deshacer un «Sí», +V9 proveedor distinto). Casos de la spec §6: clasificador C1–C19
(tabla compartida), S1–S15, D5, cascada (a)(c), H1–H11, M2, 265, guarda (90, 91), vuelta atrás (92) y reaplicar después de
la vuelta atrás (93). **Mutaciones: 45/45 muerden** (ronda 4: `r4_helper_como_242` → P2, P3, P4, V3 · `r4_gastos_mis_locales` → P2 · `r4_servicios_mis_locales` → P3 · `r4_cand_sin_filtro` → V3 · `r4_rls_puede_ver_local` → P4; ronda 3: `deshacer_pago_manager`, `guarda_207_abierta`, `sin_origen_al_unir`,
`deshacer_pago_sin_nota` → V8/V8b · `prov_distinto_nunca` → V9) (`--mutar todas`; lista con `--lista`). Ronda 2: `deshacer_manager` → P1 ·
`gastos_sin_filtro_local` → P2 · `servicios_sin_filtro_local` → P3, S11 · `cand_*` (por confirmar, con foto, sin ventana,
margen ×10, otro local, sin tipo, ya unido, sin descartes) → V1/V2/V5/V6 · `decidir_manager` → V3 · `decidir_sin_revalidar`
→ V6b · `hist_n_a_1` / `hist_la_peor` → H12.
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
| **Ronda 2** (semilla + 2200 egresos de Caja sin foto; prod 1-dic: ~2800 movimientos, 620 egresos sin foto): `fe_servicio_pago_candidatos(local)` · `(null)` · `decidir` («No») | — | 47–52 · 48–52 · 49–53 ms (18 facturas, 352 candidatos: semilla a propósito densa); ronda 3 (con `unidos` y proveedor): 68–80 · 53–118 · 51–116 ms (ruido de la máquina) | < 1 s ✓ |
| Ronda 2, misma corrida: `fe_conciliacion(local,120)` · `inv_cola(local)` | 25–31 · 437–485 ms | 38–46 · 501–619 ms | < 3 s ✓ |

La búsqueda de candidatos es ~10 ms sobre `fe_conciliacion(local, 400)` (la reusa: la verdad del estado y del pago es la
del cruce). **Margen y ventana con evidencia de prod (1-dic, solo agregados):** 68 facturas de solo servicio (12 posteriores al
corte); egresos de mercadería u operativos sin foto: 620. Con el margen del cruce (1 % o ₡100) y −7/+30 días: 7 pares en 68
facturas, ninguna con más de un candidato, 0 en las posteriores al corte (con ±15 días: 5; con 5 % de margen: 10 y 1
posterior). Los pares están en +4, +17 (×4), +23 y +30 días: el pago de un servicio suele ir después de la factura.

`inv_cola`: el grueso es la llave por línea de la 209 (`lk`, sin cambios; `auto_explain`: ~95 % del tiempo). Lo nuevo
(clase y las tres listas) suma ~50–100 ms; `costo_cero` lleva un prefiltro exacto (factor ≤ 100 000 ⇒ solo puede dar 0
si subtotal/cantidad < 0,05). **Decisión para el dueño:** aceptar la meta relativa como no cumplida en `inv_cola` (absoluto
< 1 s con volumen de prod) o pedir la medición en staging antes de firmar. **Falta:** la misma medición en staging y, después
del pase, en prod en solo lectura + `pg_stat_statements` un día (spec §7). No se guardó `explain (analyze, buffers)` de las
tres reemplazadas (son plpgsql: el plan de adentro solo sale con `auto_explain`, usado local).

## 4. Checklist de firma (en este orden)
- [ ] Verificador independiente (otro agente que no vio el trabajo) sobre el SHA de cabeza: plata, esquema, permisos, pantallas.
- [ ] Batería en staging 98/98 (ronda 4) y `--medir` en staging (sesión del dueño, regla 14) — resultado pegado acá.
- [ ] Validación física del dueño en la vista previa (Cruce: tarjeta de servicios, estados; Líneas y costos: 💡 de servicio,
      aviso antes de producto, listas). Recorrido por rol con `satori-verificar`.
- [ ] **Antes del merge, en prod, solo lectura** (`begin read only` … `rollback`, ref `yiczgdti…`):
  ```sql
  select max(version) from supabase_migrations.schema_migrations;   -- 210
  select p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname in ('fe_conciliacion', 'inv_cola', 'inv_compras_sincronizar', 'fe_clase_linea');
  -- d2d5e0f9… · a13f78a5… · 4d34a84d… · (sin fe_clase_linea)
  select to_regclass('public.fe_emisor_servicio'), to_regclass('public.fe_servicio_pago_descartes');   -- null · null
  select (select count(*) from public.inv_movimientos where origen = 'foto') as mov_foto,           -- 0 (1-dic)
         (select count(*) from public.fe_comprobantes) as fe, (select count(*) from public.fe_lineas) as lineas;
  -- humo «antes» (como owner, con su JWT): cuántos comprobantes por estado y recepciones por estado de fe_conciliacion(null, 120)
  ```
- [ ] Ventana de merge (regla 3) y rama congelada (lección de la 209: tres cuerpos con guarda md5).
- [ ] Firma del dueño sobre el SHA (con hora `-06:00`): ______________________

## 5. Humo después (prod, solo lectura salvo lo dicho)
- Ledger: exactamente 1 fila `211` con su `name`; «Supabase Preview» en success.
- Los md5 «después» de §2; `fe_emisor_servicio` y `fe_servicio_pago_descartes` existen, 0 filas, RLS activa;
  `has_function_privilege('anon', …)` = false en las siete funciones nuevas.
- **Esperados recalculados en prod el 1-dic 08:46 (-06:00), solo lectura y solo agregados, DESPUÉS de las ~48 FE que
  recuperó el lector nuevo a las 08:36** (definición de la 211 sobre `fe_comprobantes_pl`; corte vigente 1-nov-2026 00:00 CR;
  1200 FE · 5767 líneas). Antes (209): comprobantes `espera_recepcion` 124 · `para_revisar` 42 · `conciliada` 45 ·
  `nota_credito` 6 · `anulada_nc` 2 · `montos_distintos` 1 · `rechazada_hacienda` 1; recepciones `falta_fe_vencida` 442 ·
  `conciliada` 45 · `falta_fe` 30 · `para_revisar` 4 · `montos_distintos` 1.
- `fe_conciliacion(null, 120)` como owner: mismos conteos que «antes» salvo lo esperado — facturas solo de servicio
  posteriores al corte: 12 (9 en `espera_recepcion` → `servicio_por_confirmar`; 3 siguen `para_revisar`, manda eso);
  recepciones `falta_fe_vencida` → `fe_historica` **≈ 90** (88 anteriores al corte + 2 posteriores, ya 1 a 1) o
  `anterior_al_corte` **≈ 316**; `falta_fe_vencida` queda en ≈ 36. Nada más cambia. **Rango para seguir** (el correo sigue
  entrando): `servicio_por_confirmar` 8–15 · `fe_historica` 75–105 · `anterior_al_corte` 295–330; fuera de eso se para y se
  recalcula antes de seguir.
- «Actualizar» en «🧮 Líneas y costos» (sincronizar): resultado `ok`, `insertados` 0 o lo que ya faltaba, `costo_cero` ≥ 0.
- `fe_servicios(null)`: **11** emisores con al menos una factura de solo servicio, todos «por confirmar» (rango 10–15).
- `fe_servicio_pago_candidatos(null)`: `facturas` vacío (nada confirmado todavía); al confirmar el primer proveedor por banco
  puede aparecer alguno (7 pares en el histórico, 0 posteriores al corte).

## 6. Criterios de parada
La guarda md5 no coincide (la 211 se para sola, nada cambia) · batería en staging con algo en rojo · una meta absoluta de §3
sin cumplir en staging · el humo «después» muestra cambios fuera de lo esperado o fuera de los rangos de §5. Se para y se avisa; no se improvisa.

## 7. Vuelta atrás
`scripts/sql/211_rollback.sql`, una transacción: vuelve `fe_conciliacion` e `inv_cola` (209) e `inv_compras_sincronizar` (210)
**letra por letra**, borra las funciones nuevas, y devuelve a vigente (como `fe_descruzada`) cualquier movimiento de foto marcado
`fe_historica` (hoy 0). **No borra `fe_emisor_servicio` ni `fe_servicio_pago_descartes`** (decisiones de personas; la 211 las reusa al reaplicar:
caso 93). Las filas de `fe_pago_grupos` que unió «Sí, es este pago» (`origen = 'candidato_211'`) y la columna `origen` quedan:
con la base vieja son un pago agrupado de UNA factura, válido, pero **con la base vieja la app no tiene cómo deshacerlas**
(Caja → Pendientes solo muestra egresos pendientes y el Cruce viejo no tiene ese botón). Por eso, **antes** de correr la vuelta
atrás, el dueño o el contador deshacen en el Cruce las uniones equivocadas («Deshacer: no era este pago»); después, solo con
`fe_pago_grupo_deshacer` (207) por SQL con la firma del dueño. La vuelta atrás borra el trigger y `fe_servicio_pago_deshacer`. Ronda 4: también borra `_fe211_puede_local`; antes deja las
políticas de lectura de las dos tablas que quedan solo para owner y contador (con la base vieja nadie las lee desde la app;
al reaplicar, la 211 las vuelve a crear). El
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
- **Ronda 2:** «¿Es este el pago?» no frena la confirmación del proveedor: se confirma por banco y, al recargar, el bloque
  muestra los candidatos de sus facturas (la decisión del dueño: «No → se confirma por banco igual»). Se ofrece por factura
  («uno por uno»), no por proveedor. Decide owner y contador (como confirmar); el manager lo ve sin botones.
- «Sí» usa `fe_pago_grupos` con UNA factura (la 207 pedía 2–20 en `fe_pago_grupo_confirmar`, que no se toca): así Caja,
  el cruce y la vuelta atrás ya lo entienden. La fecha del egreso es `created_at` (hora CR).
- Solo se buscan egresos de mercadería u operativos (no personal, socios, traspasos ni ingresos); el proveedor del egreso no
  se exige (los egresos operativos casi nunca lo traen).
- **Ronda 3:** al deshacer un «Sí», la factura vuelve a «Servicio · sin recepción» por banco con el egreso otra vez en
  «¿Es este el pago?» (es decir, la pregunta vuelve a quedar por contestar); el proveedor sigue confirmado (el «Servicio · por
  confirmar» es del proveedor, no del pago). Las uniones se marcan con una columna `origen` en `fe_pago_grupos` (no con la
  nota, que la 207 pisa al deshacer). El trigger deja pasar sin JWT (mantenimiento por SQL firmado por el dueño).
- «Proveedor distinto» = el egreso trae proveedor, el emisor está vinculado a uno (ficha de la 207) y no son el mismo; si
  falta cualquiera de los dos no se marca.
- Foto ↔ FE histórica 1 a 1 es por FE (cada FE elige su mejor foto). Si una foto es la mejor de dos FE, sigue «(2 posibles)»
  como antes, y la segunda foto de esas FE no se reasigna (caso raro: en prod 4 FE con más de una foto, ninguna pierde).
- **Ronda 4:** el manager sin local queda sin nada también en las **políticas** de las dos tablas nuevas (no solo en las
  funciones que nombraba el pedido): es la misma fuga por otra puerta (lectura directa). `fe_servicio_pago_decidir` y
  `fe_servicio_pago_deshacer` no cambian: ya eran solo owner y contador. `fe_conciliacion` (cuerpo de la 209 + cambios 211)
  sigue con `mis_locales`: lo existente queda como está; `candidatos` filtra encima con `_fe211_puede_local`. La semilla de la
  prueba usa el local real `santa-teresa` (dentro del ROLLBACK) porque ahí cae el manager sin local; la guarda se para si no
  existe. Execute de `_fe211_puede_local` para `authenticated` (la necesitan las políticas): solo dice si el mismo usuario ve un
  local.
- Visto al recalcular (no se tocó): el corte vigente en prod es 1-nov-2026 00:00 CR; la guía de Inventario dice «29-nov».

## 9. Bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| 2026-12-01 | agente (Opus) | Rama, migración, pantallas, batería local 81/81, mutaciones 20/20, medición P2 local | PR en borrador |
| 2026-12-01 | verificador (Opus) | Ronda 1 sobre `1d368ef2`: guarda md5 coincide en staging y prod; vuelta atrás probada; sin doble conteo foto/FE | CAMBIOS (5 hallazgos) |
| 2026-12-01 | verificador (Opus) | Ronda 2: permisos, humo, aviso con candidatos, H12 y guarda md5 confirmados | CAMBIOS (deshacer un «Sí», «Listo» con candidatos, proveedor distinto) |
| 2026-12-01 | agente (Opus) | **Ronda 4 acotada (excepción del dueño: cast + caso 58)**: merge de main (#417); batería sin cast a `movement_type` + guarda + preludio 211; caso 58 = hallazgo 242 (manager sin local → santa-teresa), arreglado solo en lo nuevo de la 211 con `_fe211_puede_local` | batería local 98/98 (antes del arreglo 94/98); mutaciones 45/45 |
| 2026-12-01 | agente (Opus) | Ronda 3 (última, P1): «Deshacer: no era este pago» con guarda en la base, «Listo» con N egresos y error visible, proveedor distinto, «Cubre 1 factura» | batería 97/97, mutaciones 40/40 |
| 2026-12-01 08:46 | agente (Opus) | Ronda 2: merge de main (#412, #414), permisos que muerden, «¿Es este el pago?», 1 a 1, humo recalculado en prod (solo lectura) | batería 93/93, mutaciones 35/35, P2 local; PR en borrador |

## 10. Bitácora del pase
- **Merge:** `7899d615`, 2026-12-01 11:44 -06:00 (firma del dueño sobre `4caebe72`).
- **Branching** aplicó la 211: ledger `211:fe_servicios_clasificador`.
- **Tablas nuevas:** 0 filas, con RLS. **`anon` = false** en las 7 funciones.
- **Conteos como owner (prod):** comprobantes `servicio_por_confirmar` 9 · `espera_recepcion` 117 · `para_revisar` 42 · `conciliada` 47. Recepciones `fe_historica` 79 · `anterior_al_corte` 325 · `falta_fe_vencida` 38 · `falta_fe` 28. `fe_servicios` 11. `candidatos` vacío.
- **Rango:** todos dentro de lo esperado; `anterior_al_corte` (325) está cerca del techo (330): revisarlo en la próxima medición.
- **Deploy Pages y CI:** success.
- **Pendiente (dueño):** «Actualizar» en «Líneas y costos» en prod.
