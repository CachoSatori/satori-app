# Pase a PROD de la mig 226 `fe_cruce_exacta` (cruce «exacta»: emisor y moneda, método, gemelas y 318) — SIN FIRMA

Formato de `PASE-224`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Origen: cola #39 y contrato **C-1** de SPEC-flujo-compras-stock (§2.7 I3 e I10, §3.1, §4.1);
decisiones del dueño **D-G21-1** (gemelas de a pares, con un toque, nunca solas) y **D-G21-3** (la foto se reemplaza YA).
Rama `claude/223-cruce-exacta`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat
sobre el SHA de cabeza del PR, Gate verde, batería + mutaciones + P2 en staging por el coordinador —§8—, verificador
independiente —esquema y permisos—).

**Numeración (se apartó del pedido, a propósito):** la «223» reservada **no puede entrar**: la 224 está en el ledger de prod
desde el 4-dic y Branching rechaza una versión menor que la última aplicada (R16; el gate lo exige con
`ultimo_ledger_prod` = 224). Va como **226**; la 223 queda registrada «no se usa» (como la 219). **ORDEN: la 225 (#457, ítem
40 PR-A) mergea ANTES que la 226**; si la 226 entrara primero, la 225 quedaría por debajo del ledger y habría que
renumerarla. Si el coordinador prefiere la 226 primero, se intercambian los números en los dos PR (cambio mecánico).
**La 226 no toca `fe_conciliacion`**: la guarda md5 de la 225 sobre su cuerpo (`1d361f8a…`) sigue valiendo en cualquier orden.

## 1. Qué pasa y qué no

**Pasa:**
- `fe_cruces.metodo` admite `exacta` y `exacta_lote` (317). Las 10 filas de prod son `manual` y quedan así (guarda: si hay
  alguna con otro método, se para).
- `fe_cruce_resolver` (misma firma; la pantalla la llama igual) delega en la interna `_fe_cruce_aplicar` (cuerpo de la 209 +
  lo marcado «226»):
  - **I10 (316):** rechaza una foto de **otro emisor** (cédula leída, o la del proveedor del pago si tiene UN emisor
    vinculado, como `fe_conciliacion`) o de **otra moneda**. Una foto sin cédula conocida se puede elegir (como hoy).
  - **Esperado con `_fe_notas`** (el del cruce: notas por clave o consecutivo, unidas a mano; «sustituye» y «sin efecto» no
    restan), no por `ref_clave`.
  - **Método (317):** lo decide la base mirando `fe_conciliacion` de ahora (ventana 120 días; 400 si la factura es más
    vieja): la pareja «exacta por confirmar» → `exacta`; lo demás → `manual`. La recepción exacta de una **gemela** elegida
    sola se rechaza.
- **Gemelas (D-G21-1):** `fe_cruce_gemelas(local)` (lectura) y `fe_cruce_gemelas_confirmar(a, doc_a, idx_a, b, doc_b, idx_b)`
  («Cruzar las dos»: valida el par contra el cruce de ahora y guarda las dos con `exacta_lote`, o ninguna). Gemelas = dos
  facturas «para revisar» del mismo emisor, local y moneda, total igual (≤ ₡1 / 0,01), a ≤ 7 días, **mismas líneas** y sin
  referencia entre ellas, **sin una tercera igual**; cada una con UNA candidata exacta y esa recepción exacta solo de ella.
- **318 / I3 (D-G21-3):** `inv_compras_sincronizar` (cuerpo de la 218 + una línea) cuenta «exacta por confirmar» como
  cruzada: la foto con líneas queda `reemplazado` (`fe_llego`) y cuenta solo la FE; si después se elige otra recepción o se
  descarta, la foto vuelve sola (`fe_descruzada`, camino de siempre).
- Pantalla «🔗 Cruce de compras» (lo nuevo, detrás del interruptor solo-owner: §9): aviso «quedó cruzada (exacta…)», bloque «Pedido repetido» con **«Cruzar las dos»**, la
  exacta de una gemela sin botón suelto, y «Elegir una recepción sin FE…» solo con las de la misma moneda y emisor. Guía
  `docs/sop-app/INVENTARIO.md` al día.

**No pasa:** `fe_conciliacion` (cuerpo ni salida: **contrato de igualdad trivial**) · `_fe_notas` (D-C1) · `fe_cruce_deshacer`
· `cash_movements` (ninguna función de la 226 la escribe: caso I5) · Caja, pagos, sagrados, corte FE · `documents` (C-3).
**`fe_conciliacion` queda lista para C-3:** el método confirmado vive en `fe_cruces` y se puede leer después sin cambiar la
salida de hoy (en la tabla, una exacta confirmada se sigue viendo «Conciliada · a mano»).

## 2. Huellas (SHA de la rama: la cabeza del PR al firmar)
| Qué | Valor |
|---|---|
| `226_fe_cruce_exacta.sql` (md5 del archivo, ronda 2) | `8bb20e01a593ddb55224914a1e03791e` |
| `226_rollback.sql` (md5 del archivo) | `27079acf1940c9e7c0adc3dcf0b5a40c` |
| Cuerpos vivos esperados (md5 sin espacios, PROD 5-dic, ledger 224) | resolver `990617c8…` (209) · sincronizar `529f1a30…` (218) · conciliación `1d361f8a…` (216) |
| Cuerpos con la 226 | resolver `5ba72865…` · sincronizar `11af9493…` · `_fe_cruce_aplicar` `a3f937b0…` · `_fe_gemelas` `4f0522c7…` · `fe_cruce_gemelas_confirmar` `a7234738…` (ronda 2) |

## 3. Lecturas previas en PROD (5-dic ~01:00 CR; ref `yiczgdti…`; solo SELECT, de a una; solo conteos)
| Qué | Resultado |
|---|---|
| Ledger | **224** |
| md5 de resolver / sincronizar / conciliación / `_fe_notas` | `990617c8` / `529f1a30` / `1d361f8a` / `327633cb` = repo |
| `fe_cruces` | 10 filas, todas `manual` · `elegir` · `conciliada` · vigentes |
| Cruce (owner, 400 días, facturas) | **61 conciliadas** (30 cédula-total-fecha, 21 clave, 10 manual) · **14 exacta por confirmar** · 21 para revisar · 1 montos distintos · 130 en espera · 17 FE sin recepción · 9 servicio · 2 anulada NC |
| **Contrato de igualdad** | `fe_conciliacion` no cambia → **0 conciliadas cambian de pareja** (por construcción; la batería lo prueba con igualdad total del JSON, C1) |
| De las 10 decisiones a mano: otro emisor / otra moneda / foto sin cédula | **0 / 0 / 0** (ninguna se habría rechazado con I10) |
| Gemelas (pares con mismas líneas a ≤ 7 días, cualquier estado) | 9 pares · 9 facturas en grupos de 3 o más · **pares proponibles hoy: 0** (ninguna «para revisar» tiene candidata exacta) |
| 318: movimientos de foto (`origen = 'foto'`) / `inv_foto_lineas` | **0 / 0** → la 226 no cambia ningún movimiento de prod hoy |
| Volumen (P2) | 1243 FE (264 desde el corte), 5957 líneas, 948 fotos, 4852 movimientos, 67 referencias, 1 local |

## 4. Pruebas (local, Postgres 16, base `HASTA=224` + preludios 207/211; ROLLBACK)
- **Batería** `scripts/sql/226_pruebas.py --psql … --local`: **42/42** (ronda 2: +1f exacta con OTRA recepción → manual · +1h histórica → rechazo · +1l manager de otro local → 42501 · +5l gemelas solo del mismo local · +5r gemelas que se mencionan → no). Casos: C1 igualdad total del JSON antes/después ·
  C2 filas viejas `manual` · 1a–1e método (`exacta` en el toque, `ya_estaba`, `manual` en competencia, manager) · 2a/2c otro
  emisor (leído y por el proveedor del pago) → rechazo · 2b sin cédula → se puede · 3 otra moneda → rechazo · 4 esperado con
  NC por consecutivo · 5a/5t/5x/5y lista de gemelas (par sí; tres iguales, exacta compartida y exacta de una tercera, no) ·
  5s sola → rechazo · 5b par cruzado → rechazo · 5m otro local → 42501 · 5c «Cruzar las dos» → dos `exacta_lote` · 5d dos
  de tres → rechazo · 6a **318: antes 2 vigentes, con la 226 1** · 6b vuelve sola · P1–P5 permisos · I5 nadie escribe
  `cash_movements` · 90–93 guardas y vuelta atrás (las decisiones quedan, `manual` con la marca).
- **Mutaciones** (`--mutar todas`): **22/22 muerden** + 1 informativa (`sin_lineas`: redundante con la 216, segunda llave). Ronda 2 (verificador): `exacta_sin_documento` → 1f · `resolver_sin_local` → 1l · `gemelas_entre_locales` → 5l · `gemelas_otra_moneda` → 5a · `gemelas_con_referencia` → 5r · `resolver_sin_corte` → 1h.
- **Ronda 2, código:** la guarda «sin referencia entre las dos» de `_fe_gemelas` era dos `not exists` (uno por sentido) que se cubrían entre sí (el par se arma en los dos órdenes): quitar uno no cambiaba nada. Ahora es UNA guarda para los dos sentidos (la mutación muerde). Se **sacó** el chequeo «las dos conciliadas» de `fe_cruce_gemelas_confirmar`: era inalcanzable (la candidata ya está dentro del margen del proveedor contra el esperado de `_fe_notas`, y `_fe_cruce_aplicar` usa ese mismo margen y esperado; «montos distintos» no puede salir). Las dos o ninguna lo sigue garantizando la transacción: cualquier rechazo de una aborta las dos (caso 5b).
- **P2 local** (`--medir --local`, semilla ×3 de prod: 840 FE, 2800 fotos, 40 exactas, 12 pares de gemelas; mediana de 5):
  conciliación 116 ms · toque exacta 122 ms · toque manual 138 ms · lista de gemelas 134 ms · «Cruzar las dos» 140 ms (ronda 2). Metas:
  < 8 s y ≤ conciliación ×1,5 + 300 ms → **todas ✓**.
- App: `cruce.test.ts` (gemelas, I10) y `InvCruceFe.render.test.tsx` (4 casos nuevos; mutar el filtro I10 o la exacta de la
  gemela → caen 2).

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta)
```sql
begin read only;
select jsonb_build_object(
  'ledger', (select max(version) from supabase_migrations.schema_migrations),
  'md5_res', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_cruce_resolver(uuid,text,uuid,integer,text)'::regprocedure),
  'md5_sync', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure),
  'md5_conc', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_conciliacion(text,integer)'::regprocedure),
  'cruces', (select md5(string_agg(id || metodo || decision || estado || vigente, ',' order by id)) from public.fe_cruces),
  'mov_estado_md5', (select md5(string_agg(id || estado, ',' order by id)) from public.inv_movimientos),
  'objetos_226', (select count(*) from pg_proc where proname in ('_fe_cruce_aplicar', '_fe_gemelas', 'fe_cruce_gemelas', 'fe_cruce_gemelas_confirmar')))::text;
rollback;
```
- **Antes:** ledger 225 (si la 225 entró) · `md5_res` `990617c8…` · `md5_sync` `529f1a30…` · `md5_conc` `1d361f8a…` · `objetos_226` 0.
- **Después:** ledger con **una fila 226** `fe_cruce_exacta` · `md5_res` `5ba72865…` · `md5_sync` `11af9493…` · **`md5_conc`,
  `cruces` y `mov_estado_md5` iguales** (si entró una FE o se tocó el cruce entre las dos lecturas, se repite el antes) ·
  `objetos_226` 4 · y: `has_function_privilege('anon', …)` = false en las 4 · el cruce del owner da las mismas cifras de §3.
- Check «Supabase Preview» en success. La app: «🔗 Cruce de compras» carga igual.

## 6. Criterios de parada
Cualquier diferencia en §5 · Branching falla · la migración aborta por una guarda (no tocó nada: se investiga, no se fuerza)
· «Cruce de compras» no carga.

## 7. Vuelta atrás
`scripts/sql/226_rollback.sql` (una transacción; guarda: los cuerpos vivos tienen que ser los de la 226) **y en el mismo
momento** un PR que saca el `.sql` de `main` (si ya está en el ledger, el `.sql` no se borra: regla 10; se corrige con
migración nueva). Vuelve el resolver de la 209 y el sincronizar de la 218, el check viejo y saca lo nuevo. **No borra
decisiones** (§3.3 regla 2): las `exacta` / `exacta_lote` pasan a `manual` con la marca «[226: era …]», misma pareja. La foto
que quedó reemplazada por una «exacta por confirmar» vuelve sola a contar en la próxima corrida (hoy en prod: 0 fotos).

## 8. Batería en STAGING (la corre el coordinador por el conector de Supabase; ref `hwiatgicyyqyezqwldia`)
**SHA para armar los bloques: `6eb43aff`** (ronda 2; los commits posteriores de este PR son solo de docs y dan los mismos bloques).
Cada bloque termina en un `raise exception` con el resultado en JSON: la transacción nunca llega a commit. **De a UNA
llamada por vez.** Se arman en el clon de la rama (no hace falta token):
```
python3 scripts/sql/226_pruebas.py --bloque                          > /tmp/226_bateria.sql      # ~290 KB
python3 scripts/sql/226_pruebas.py --bloque --mutar sync_sin_exacta  > /tmp/226_mut_318.sql
python3 scripts/sql/226_pruebas.py --bloque --mutar sin_emisor       > /tmp/226_mut_emisor.sql
python3 scripts/sql/226_pruebas.py --bloque --mutar gemela_sola      > /tmp/226_mut_gemela.sql
python3 scripts/sql/226_pruebas.py --bloque --mutar metodo_manual    > /tmp/226_mut_metodo.sql
python3 scripts/sql/226_pruebas.py --medir                           > /tmp/226_p2.sql           # P2: semilla ×3 adentro (R45)
```
0. Leé el ref en pantalla. Solo lectura: `select max(version) from supabase_migrations.schema_migrations;` → 224 o 225 ·
   `select to_regprocedure('public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)');` → null · md5 sin espacios de
   resolver / sincronizar / conciliación → `990617c8…` / `529f1a30…` / `1d361f8a…` (si no, se para: staging no es la base
   que espera la 226).
1. `execute_sql` con el contenido de `/tmp/226_bateria.sql` → el error trae
   `226-RESULTADO {"ok": 42, "total": 42, "fallan": []}`.
2. Cada mutación (un bloque por llamada) → `fallan` tiene que **incluir**: `sync_sin_exacta` → 6a · `sin_emisor` → 2a, 2c ·
   `gemela_sola` → 5s · `metodo_manual` → 1a, 1b, 1d (pueden caer más: es lo esperado).
3. `/tmp/226_p2.sql` → el error trae `mediana_ms`: `conciliacion` < 3000; `toque_exacta`, `toque_manual`, `gemelas_lista` y
   `gemelas_cruzar` < 8000 y ≤ `conciliacion` × 1,5 + 300. `semilla.gemelas` = 12 y `md5_226.fe_cruce_resolver` = `5ba72865…`.
4. Repetí el 0 (`_fe_cruce_aplicar` → null) y `select count(*) from auth.users where id::text like '00000000-0000-4000-8226-%';` → 0.
Guardrails: no apliques la 226 en staging ni toques prod. Si el conector pide confirmar un drop/delete, NO reescribas el SQL
(regla 14): pará y avisá. Si fallan casos, no reintentes: traé el JSON tal cual. Entrega: las salidas, hora CR y SHA.

## 9. DECISIÓN DEL DUEÑO: visible o detrás del interruptor
La spec (SPEC-flujo-compras-stock §3.3 regla 4) pide que nada nuevo entre visible: interruptor solo-owner hasta la validación
física. En las piezas 2 y 4 el dueño eligió «visible y valida en prod». ~~Este PR no agrega interruptor: entra visible.~~ (superado: ver la decisión al final de esta sección).
Qué cambia en pantalla («Inventario → 🔗 Cruce de compras»; el cajero no ve esta pestaña):
| Cambio | Owner | Contador | Manager (sus locales) |
|---|---|---|---|
| Toque «Es esta recepción» sobre una «≈ Calza exacta»: el aviso pasa a «Listo: quedó cruzada (exacta, con tu toque).» (antes «…a mano») | sí | sí | sí |
| Bloque **«Pedido repetido: es igual a …»** con el botón **«Cruzar las dos»** (confirmación) en las dos tarjetas de gemelas | sí | sí | sí |
| En esas tarjetas, la recepción exacta propia pierde «Es esta recepción» y dice «· va con «Cruzar las dos»» | sí | sí | sí |
| «Es esta recepción» con foto de otro proveedor u otra moneda → mensaje de rechazo (antes se cruzaba) | sí | sí | sí |
| «Elegir una recepción sin FE…» ya no lista fotos de otro proveedor ni de otra moneda | sí | sí | sí |
| «🧮 Líneas y costos»: la compra de una foto con líneas deja de contar cuando su factura está «Calza exacta · falta confirmar» (hoy en prod: 0 fotos con líneas) | sí | sí | sí |
Hoy en prod: 14 «exactas por confirmar» (verían el aviso nuevo al tocarlas) y **0 pares de gemelas** (el bloque no aparecería todavía).
Opciones: (a) visible, como piezas 2 y 4, con validación física en prod · (b) detrás de un interruptor solo-owner (lo agrega
otro commit de este PR). **Decide el dueño.**

**Decidido por el dueño 5-dic: (b) interruptor solo-owner para la pantalla; correcciones de base para todos.** Aplicado:
- **Mecanismo:** el que ya existía (compras P1, `shared/pantallasPausa.ts`): solo owner, por usuario y por local, en el
  navegador; nada de esquema. Novedad `cruce226`, casilla «Ver lo nuevo del cruce» en Admin → Locales (guía 6.6, Tarea
  5d). Inventario le pasa `verNuevo226` a la pantalla y `InvCruceFe` exige además `rol === 'owner'`.
- **Detrás del interruptor (filas 1–3 de la tabla):** el aviso «Listo: quedó cruzada (exacta, con tu toque).» y el bloque
  «Pedido repetido» con «Cruzar las dos» (con la «· va con «Cruzar las dos»» en lugar del botón). Apagado no se llama a
  `fe_cruce_gemelas`; owner, contador y manager ven el aviso «…a mano» y cada foto con su «Es esta recepción», como hoy.
- **Para todos (filas 4–6, integridad):** el rechazo de la base (otro proveedor u otra moneda, y la foto exacta de una
  gemela elegida sola) se muestra tal cual (22023); «Elegir una recepción sin FE…» filtrada (`recepcionCompatible`) y
  «🧮 Líneas y costos» (es la base: la 318). El método `exacta` se guarda igual para todos (lo decide la base).
- **Consecuencia a saber:** con el interruptor apagado, un par de gemelas real no lo puede cruzar el contador ni el manager
  (la base rechaza la exacta suelta y su mensaje nombra un botón que no ven); lo cruza el owner con el interruptor prendido,
  o se elige a mano otra recepción / se descarta. Hoy en prod: **0 pares**.
- **La migración no cambió:** `226_fe_cruce_exacta.sql` md5 `8bb20e01a593ddb55224914a1e03791e` (= §2), sha256
  `1f0cdbae1fc413cef2f157e058ad8e869e1a5448ac090ce608e01ce605c3e58b` antes y después; rollback y pruebas SQL sin tocar.

## 9-bis. Hallazgo Grok 348 (Baja): dos toques simultáneos sobre facturas distintas con la MISMA recepción — sin cambios
- **El hallazgo:** en `_fe_cruce_aplicar` el candado es por comprobante (`fe-cruce:<id>`) y el chequeo «Esa recepción ya la
  eligieron para otra factura» es por recepción: dos sesiones que eligen la misma foto para dos facturas distintas no se
  esperan y las dos pasan el chequeo (ninguna ve la fila de la otra sin confirmar).
- **Prod (5-dic, solo SELECT, ref `yiczgdti…`, ledger 224):** `fe_cruces` ya tiene el índice único parcial
  `fe_cruces_doc_vigente_uq on (document_id, indice_documento) where vigente and decision = 'elegir'` (de la **207**, línea
  146); por lo tanto hoy hay 0 duplicados por construcción. La 226 no lo toca.
- **Carrera reproducida (local, PG16, base `HASTA=224` + preludios + 226, datos ficticios confirmados, dos sesiones):** A
  elige la foto para la factura 1 y espera 2 s antes de confirmar; B, 0,7 s después, elige la misma foto para la factura 2.
  Resultado: A «elegida»; B pasa el chequeo y **el índice la frena** al insertar (`23505 fe_cruces_doc_vigente_uq`), su
  transacción entera se descarta; queda **1** decisión vigente con esa foto. **Control que muerde:** la misma carrera sin el
  índice deja **2** decisiones vigentes con la misma foto (las dos «elegida»).
- **Decisión: no se cambia la 226** (migración, sha256, rollback y pruebas iguales). Lo único que pierde el que llega segundo
  es el mensaje: ve «No se pudo guardar la decisión.» (el 23505 no se traduce en `feCruce.ts`) en vez de «Esa recepción ya la
  eligieron para otra factura»; al releer la pantalla ve la foto tomada. Si se quiere el texto lindo, es un cambio de front
  aparte (mapear 23505 de `fe_cruce_resolver`), sin esquema.
- Lo mismo vale para «Cruzar las dos» (`fe_cruce_gemelas_confirmar` llama a `_fe_cruce_aplicar`: mismo índice).

## 10. Decisiones propias (para revisar)
1. **Número 226** (no 223) y orden 225 → 226 (arriba).
2. **No se toca `fe_conciliacion`**: el método confirmado se guarda en `fe_cruces`; la tabla sigue diciendo «a mano» para una
   exacta confirmada (no cambia la forma de la salida; C-3 lo puede leer después).
3. **El método lo decide la base** (no un parámetro de la pantalla): cuesta UNA conciliación por toque (P2: +0–50 ms).
4. **Foto sin cédula conocida = se puede elegir** (I10 rechaza solo lo que sabe que es de otro emisor).
5. **Gemelas «de a pares» estrictas:** con tres iguales no hay botón; se elige a mano. Elegir **a mano otra** recepción
   (no la exacta) de una gemela sigue permitido. «Deshacer» sigue siendo de a una factura.
6. La foto reemplazada por una «exacta por confirmar» usa el motivo de siempre (`fe_llego`), para volver por el mismo camino.

## 11. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-05 01:40 | Agente constructor | PR en borrador; batería local 37/37, 16 mutaciones, P2 local ✓; lecturas de prod §3 |
| 2026-12-05 | Verificador independiente | LISTO en lo técnico (ronda 1); pide 6 casos más, revisar el chequeo «las dos conciliadas» y la decisión de visibilidad |
| 2026-12-05 | Agente constructor | Ronda 2: 42/42, 22 mutaciones, P2 ✓; §9 para el dueño |
| 2026-12-05 | Dueño | §9: opción (b), interruptor solo-owner para la pantalla; correcciones de base para todos |
| 2026-12-05 | Agente constructor | Interruptor `cruce226` (sin SQL; misma migración, mismo sha256); pruebas por rol prendido/apagado |
| 2026-12-05 | Agente constructor | Grok 348: el índice único de la 207 ya lo impide (prod, SELECT); carrera reproducida en local (con índice 1 vigente, sin índice 2); sin cambios en la 226; main al día (merge) |
