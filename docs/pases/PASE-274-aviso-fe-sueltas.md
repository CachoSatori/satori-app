# Pase a PROD de la mig 274 (aviso de facturas electrónicas sueltas, fase 1 «Ver») — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR (Gate verde de ESE SHA) y, como
el personal la ve (Inicio y lista nueva), sin su validación física.
Esquema nuevo (2 tablas, 1 columna, 9 funciones) y reemplazo de UNA función de la 231 (`fe_emisores_sin_destino`, misma
salida). No escribe `cash_movements` (I5), montos ni pagos.

Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron, sin pg_net; nada bajo
`supabase/functions/`). Rama `claude/fe-sueltas-fase1` sobre `main` `e8348e8`. Prod y staging en ledger **273** (leído el
16-dic, solo lectura). La 275 la usa otro agente: si entra antes, esta no cambia de número (274 < 275); si la 274 queda
≤ al ledger de prod, se renumera (R16). Ejecución = sesión coordinadora del día · control = el dueño (firma + validación
física, §6). Verificador independiente: pendiente (esquema y permisos: lo pide el coordinador).

## 1. Qué pasa y qué no

**Pasa:**
- `fe_ajustes.sueltas_desde` (date) = día CR en que se aplica − 14 (D3: solo lo emitido desde ahí; lo viejo queda en el Cruce).
- `_fe_emisor_con_destino(cedula)`: la regla de la 231 («proveedor activo vinculado, o destino vigente: no es proveedor,
  gasto 217, servicio 211»). `fe_emisores_sin_destino` (231) se reemplaza con guarda md5 por el **mismo cuerpo** con esa
  función en el CTE `sin`: misma salida (Q01 de la batería compara la salida vieja y la nueva con los mismos datos).
- Tablas `fe_aviso_suelta` (decisiones de personas, una vigente por factura; solo se dan de baja, una vez) y
  `fe_aviso_suelta_bitacora` (solo inserción, también contra truncate). RLS: leen owner y contador todo, manager su local
  (`puede_ver_local_estricto`). Sin grants de escritura: solo las funciones escriben.
- `fe_sueltas(local)`, `fe_sueltas_resumen()`, `fe_suelta_posponer(fe)`, `fe_suelta_descartar(fe, motivo, nota)`,
  `fe_suelta_deshacer(decisión)`: SECURITY DEFINER, `search_path` fijo, rol adentro (42501), sin `execute` para anon.
  «Suelta» = `fe_conciliacion` (no se toca) + `_fe_emisor_con_destino`:
  - caso **emisor**: sin destino, estado `espera_recepcion` / `fe_sin_recepcion` / `servicio_por_confirmar`; apenas llega.
  - caso **sin_foto**: con proveedor activo, `espera_recepcion` / `fe_sin_recepcion`, 3 días o más desde la emisión (día
    CR), proveedor sin la marca vigente de la 272.
  - los dos: factura/tiquete/factura de compra, sin `pago_movimiento` (D1), con local, emitida desde el arranque.
- Descartar: `sin_foto` → `fe_cruce_resolver(fe, 'descartar', nota)` (owner, contador, manager de su local); `emisor` →
  `fe_emisor_no_es_proveedor` (231, solo owner y contador). Deshacer: `fe_cruce_deshacer` / `fe_emisor_destino_quitar`.
- App: renglón «🧾 Facturas sueltas · N» en el Inicio (owner, contador, manager; memoria de 5 min en el aparato) y ruta
  `/facturas-sueltas`.

**No pasa:** `fe_conciliacion`, `fe_cruce_resolver`, `fe_cruce_deshacer`, `fe_emisor_no_es_proveedor`,
`fe_emisor_destino_quitar` (se llaman; guarda md5 de las cinco), 264, 266, 272, sagrados, `cash_movements`, pg_net.
Fases 2 y 3 («Generar pendiente», «Unir con una foto», «Es proveedor») no están.

## 2. Huellas

- Guarda (md5 sin espacios de `prosrc`, leídos en PROD y en staging el 16-dic, ledger 273, iguales):
  `fe_emisores_sin_destino` `602cbc23c6a645d95c8dc798e625e1fd` · `fe_conciliacion` `7d8d2d4acc86b578799a6570f55d6263` ·
  `fe_cruce_resolver` `5ba72865c1aeffac1b851f3e2b763d0a` · `fe_cruce_deshacer` `92a2b955bc0a34dddc879b728983a39d` ·
  `fe_emisor_no_es_proveedor` `d256945ef970ffa9d558fd5b66e47abd` · `fe_emisor_destino_quitar` `a4724be6f1d04418367499c184523f5a`.
- Después: `fe_emisores_sin_destino` `6a6bb00b57bf84d9db8c246c3f49f44f` (la guarda del rollback); `fe_conciliacion` sin
  cambio (la huella de la 274 lo verifica); todas las funciones nuevas SECURITY DEFINER con `search_path` fijo y sin anon.
- Blobs: `supabase/migrations/274_fe_aviso_sueltas.sql` `b104df70` · `scripts/sql/274_rollback.sql` `6efa747e` (los del PR
  mandan si cambian en otra ronda).

## 3. Medición en PROD (solo lectura, 16-dic, ledger 273)

Como owner (JWT en `begin read only … rollback`), con la regla de la 274 escrita en línea sobre la `fe_conciliacion` viva
(prod no tiene las funciones nuevas):

| Dato | Valor |
|---|---|
| Facturas en el cruce (120 días, Santa Teresa) | 323 |
| **Caso 2 «sin foto hace 3 días» con D3 (últimos 14 días)** | **19** |
| **Caso 1 «no conocemos al emisor» con D3** | **0** (los 3 emisores sin proveedor de esos 14 días tienen gasto 217) |
| De esas 19, con más de 7 días (número en rojo) | 16 |
| Sin D3 (120 días), para comparar | caso 2: 71 · caso 1: 0 |
| Proveedores con la marca de la 272 entre ellas | 0 |
| `fe_conciliacion('santa-teresa', 120)` | 235 ms |
| La consulta completa de `fe_sueltas` (equivalente) | 246 ms |

Lectura: el día que entra, la tarjeta dirá «19 sin foto» en rojo. Las 52 más viejas quedan en el Cruce (D3).

**P2 en staging** (batería, misma transacción descartada): 305 sueltas en un local de prueba → `fe_sueltas` 64 ms,
`fe_sueltas_resumen` 55 ms (staging tiene pocos datos; el costo real es el de `fe_conciliacion`, medido arriba en prod).

## 4. Prueba en staging

`hwiatgic…`, ledger 273, `scripts/sql/274_pruebas.py` (UNA transacción que termina abortada; sin pg_net): **274-OK, 43 de
43**, mutaciones 10/10 muerden (sin los 3 días, sin la marca 272, sin D1, sin D3, casos cruzados, resumen con pospuestas,
regla del emisor rota, «Más tarde» de 1 día, la vez deshecha cuenta, «Resueltas» sin mirar el cruce), P2 arriba, rollback ok
(con decisiones: conserva las tablas y vuelve `fe_emisores_sin_destino` al md5 de la 231). **Staging NO quedó con la 274
aplicada** (todo descartado): las pantallas no se recorrieron contra la base.

## 5. Humo

**Antes (solo lectura, prod):** `select max(version)` = 273 · md5 de las seis funciones = §2 · `fe_ajustes` sin
`sueltas_desde` · no existen `fe_aviso_suelta*`.
**Después:** ledger con UNA fila `274` (`fe_aviso_sueltas`) · `fe_ajustes.sueltas_desde` = día del merge − 14 · md5
`fe_emisores_sin_destino` = `6a6bb00b…` y `fe_conciliacion` igual que antes · como owner (`begin read only`):
`fe_sueltas('santa-teresa')` trae `abiertas` (≈ lo medido en §3) y `fe_sueltas_resumen()` el mismo total ·
`fe_emisores_sin_destino(null)` igual que antes (comparar el JSON) · check «Supabase Preview» en success.

## 6. Validación física del dueño (después del merge, con el aviso de versión nueva resuelto)

1. Inicio (owner): renglón «🧾 Facturas sueltas · N» con «N sin foto» (rojo si hay de más de 7 días). «Ver →».
2. En la lista: «Más tarde» en una → «Te la vuelvo a mostrar el <fecha>.»; aparece en «Resueltas (30 días)»; «Deshacer» la trae.
3. «No es de Satori / descartar» → «Repetida» → «Descartada. Se puede deshacer desde "Resueltas".»; en Inventario → «🔗 Cruce
   de compras» la factura figura «Descartada» con la nota; «Deshacer» la devuelve.
4. Con el usuario del encargado: ve la tarjeta y la lista de su local. Con el del cajero: no la ve.

## 7. Criterios de parada

Guarda que no pasa (md5 distinto: alguien cambió una de las seis funciones) → se para; el PR se rehace sobre lo vivo.
`fe_emisores_sin_destino(null)` con salida distinta a la de antes → vuelta atrás. Cualquier escritura en `cash_movements`
→ vuelta atrás (no puede pasar: I5 y la batería Q03).

## 8. Vuelta atrás

`scripts/sql/274_rollback.sql` (guarda: `fe_emisores_sin_destino` = la de la 274): vuelve `fe_emisores_sin_destino` al
cuerpo exacto de la 231, saca las funciones nuevas y la columna; las tablas se borran solo si están vacías (con decisiones
reales se conservan, sin funciones que las escriban). **No** deshace lo que ya se descartó en el cruce (`fe_cruces`) ni las
marcas «no es proveedor» (231): son decisiones válidas, se deshacen en sus pantallas de siempre. Con la 274 en el ledger
de prod, la vuelta atrás va como migración nueva más un PR que saca la ruta y el renglón del Inicio (regla 10: el `.sql`
se queda). App sola: revert del merge del front (la base queda, sin pantalla).

## 9. Firma y bitácora

| Qué | Quién | Cuándo (-06:00) | SHA |
|---|---|---|---|
| Firma | dueño | — | — |
| Merge | coordinador | — | — |
| Humo después | coordinador | — | — |
| Validación física | dueño | — | — |
