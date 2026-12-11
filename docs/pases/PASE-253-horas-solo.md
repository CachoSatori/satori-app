# Pase a PROD de la mig 253 + Edge `ingest-ndf-horas` (modo «solo horas») — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (una función nueva que escribe `pos_ndf_ticket_lines`) y una Edge nueva que Branching
despliega en el push a `main` (regla 2). No se mergea sin su firma por chat sobre el SHA de cabeza del PR.

Vía: **merge → Branching** (regla 1: nada a mano en prod; sin secretos nuevos, sin cron, sin `pg_net`). Responsables:
ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde) + verificador
independiente de esquema. Validación física: no (sin pantallas). El script de la PC y los bloques H1–H3 van en **otro PR**
(rama del agente, `claude/puente-unificado`): `docs/pases/PASE-horas-solo.md` en esa rama.

## 1. Qué pasa y qué no

Decisión del dueño, 11-dic: las horas por plato del histórico se cargan **sin tocar nada más**. Reemplaza al B2 del #523
(el verificador encontró que el reenvío completo por `pos_ndf_ingestar` pisa la factura entera, montos incluidos).

**Pasa:**
- `pos_ndf_horas_completar(p_local, p_lote, p_seco default true)`: SECURITY INVOKER, `search_path` fijo, `execute` solo
  para `service_role`. Por cada clave (factura, producto, día) del lote:
  - busca el ticket por `unique (local, numero_factura)` y sus líneas de ese `codigo_producto` (la granularidad del cruce
    del agente: todas las líneas de un producto en una factura reciben las mismas horas, `pos-bridge/tiempos.ts`);
  - **solo** `UPDATE` de las cinco `pedido_*_en`, **solo donde están en null** (`coalesce(guardada, nueva)`);
  - nunca inserta ni borra; ninguna otra columna se nombra en el `UPDATE`;
  - devuelve, por día y en total: claves, sin hora, no encontradas (sin ticket / sin línea), de otro día, horas
    ilegibles, líneas encontradas, a completar, **actualizadas**, ya completas, **con conflicto** (guardada ≠ nueva: no
    se pisa, se cuenta) y columnas a llenar. Con `p_seco = true` (el valor por defecto) no escribe nada.
  - Mismo candado por local que `pos_ndf_ingestar` (nunca se cruza con un lote del agente en vivo). Tope 5000 claves.
- Edge nueva `ingest-ndf-horas` (`verify_jwt = false`, como `ingest-ndf`): mismo portón `x-ingest-secret` (el secreto
  decide el local), valida con `src/shared/ndf/horasNdf.ts` (puro, vitest; tope 2000 claves; `seco` obligatorio y
  explícito; cualquier propiedad ajena —un monto, `tickets`, `cursor`— tumba el lote) y llama a la función.

**No pasa:** `ingest-ndf` **no cambia** (ni su código ni `ingestNdf.ts`); ningún ticket, monto, cierre, propina ni
sagrado; I5: no escribe `cash_movements`; sin `pg_net`; no toca `posFiscal`, el disparador del catálogo (es `AFTER
INSERT`: un `UPDATE` no lo dispara), RLS ni permisos de tablas. Nada corre solo: la llama a mano el script de la PC.

**Por qué una Edge aparte y no un modo de `ingest-ndf`:** un modo nuevo cambia el código por donde entra cada venta cada
75 s; un error ahí corta las ventas. La Edge aparte deja `ingest-ndf` intacta, usa el mismo secreto y solo sabe llamar a
una función que solo llena horas en null. Costo: una función más en `config.toml` (lista blanca `SIN_JWT` del gate).
Cuando H3 termine se puede apagar con un PR que la saque de `config.toml` (con firma).

**Qué ve el personal:** nada.

## 2. Orden

1. **La 252 (#521) va antes que la 253** (Branching rechaza una versión menor): ya está en `main` (merge del 11-dic); confirmar su fila en el ledger de prod antes de mergear este PR.
2. Merge de este PR → Branching aplica la 253 y despliega `ingest-ndf-horas`.
3. Recién después, en la PC: H1 → H2 → H3 (`PASE-horas-solo.md`, otro PR).

## 3. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/253_pos_ndf_horas_completar.sql`: anotar al firmar.
- Guarda: exige la 250 (las cinco columnas `timestamptz` y `_pos_ndf_instante`) y que la función no exista; si no, se
  para sin tocar nada.
- Sagrados: sin cambios (hashes en el PR).

## 4. Lecturas previas en prod (solo lectura, 11-dic ~13:00 CR)

| Dato | Valor |
|---|---|
| Ledger | 251 (la 252 por entrar con el merge del #521) |
| `pos_ndf_ticket_lines` | 236.952 filas; 3 índices (pkey, `ticket_id`, `familia`); 1 disparador `AFTER INSERT` (catálogo) |
| Columnas `pedido_*_en` y `_pos_ndf_instante` | presentes (250); `service_role` tiene `UPDATE` en la tabla y `execute` en el ayudante |
| Líneas con alguna hora | 20 (todas de 2026-12); **0** antes del 1-dic |
| `codigo_producto` null · facturas no numéricas | 0 · 0 |

## 5. Pruebas (staging `hwiatgic…`, conector, transacción que aborta siempre)

- `python3 scripts/sql/253_pruebas.py --armar --con-250 --compacto` → **253-OK 14/14**: catálogo y permisos · rol real
  (anon y authenticated negados, service_role llama) · seco (y seco por defecto) no cambia nada · real: huella md5 de
  **todo lo que no es hora** en las ~237 mil líneas y todos los tickets **igual**, ids iguales, cantidad de filas igual ·
  horas como instante en las dos líneas del mismo producto · **no pisa** una hora guardada (conflicto contado) · no
  encontradas sin insertar · hora ilegible y ticket de otro día contados · repetir = 0 actualizadas · 8 lotes mal armados
  rechazados · otro local no encuentra nada · **volumen** · caja intacta · rollback.
- **P2 (volumen):** un mes real de staging (2026-11: 4.656 claves → 5.541 líneas) en un lote: seco **358 ms**, real
  **1.223 ms**, todas encontradas, huellas iguales. La primera versión cruzaba CTE entre sí (sin estadísticas: bucle
  anidado) y tardaba 2,8 s / 6,6 s; se reescribió en una sola pasada por los índices. El script manda un día por lote
  (~150–300 claves): décimas de segundo.
- **Mutaciones** (`--mutaciones-juntas`, una transacción, cada una en su sub-bloque; control sin mutar → ninguno cae):
  `pisa_hora` → 06 · `toca_monto` → 04 · `inserta` → 04, 07 · `seco_escribe` → 03, 04 · `default_real` → 03, 04 ·
  `abre_anon` → 01 (el 02 no cae: con INVOKER, anon igual choca con los permisos de la tabla) · `definer` → 01 ·
  `acepta_extra` → 10 · `sin_local` → 11. **253-MUT-OK.**
- vitest: `src/shared/ndf/horasNdf.test.ts` (8) y `supabase/config.test.ts` (con la Edge nueva en `false`).

## 6. Humo antes y después del merge (solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       (select count(*) from supabase_migrations.schema_migrations where version = '253') as filas_253,
       to_regprocedure('public.pos_ndf_horas_completar(text,jsonb,boolean)') is not null as existe,
       (select not prosecdef from pg_proc where oid = to_regprocedure('public.pos_ndf_horas_completar(text,jsonb,boolean)')) as invoker,
       has_function_privilege('anon', 'public.pos_ndf_horas_completar(text,jsonb,boolean)', 'execute') as anon_ejecuta,
       has_function_privilege('authenticated', 'public.pos_ndf_horas_completar(text,jsonb,boolean)', 'execute') as auth_ejecuta,
       has_function_privilege('service_role', 'public.pos_ndf_horas_completar(text,jsonb,boolean)', 'execute') as sr_ejecuta,
       (select count(*) from public.pos_ndf_ticket_lines where num_nonnulls(pedido_registra_en, pedido_envia_en,
          pedido_preparando_en, pedido_prepara_en, pedido_sirve_en) > 0
          and ticket_id in (select id from public.pos_ndf_tickets where fecha_registra < timestamptz '2026-12-01 00:00:00-06:00')) as con_hora_antes_dic;
rollback;
```
**Después esperado:** ledger 253 · `filas_253` 1 · `existe` · `invoker` · anon y authenticated **false** · service_role
**true** · `con_hora_antes_dic` **0** (nadie la llamó todavía). Edge: `ingest-ndf-horas` en `list_edge_functions` con
`verify_jwt = false`; `ingest-ndf` con el **mismo contenido** que antes (`get_edge_function` contra `main`) y latido del
PoS al día. Sin red a `*.supabase.co` desde la sesión: la prueba funcional de la Edge la hace H1 en la PC (seco).

## 7. Vuelta atrás

- **Función:** `scripts/sql/253_rollback.sql` (solo `drop function`) como migración nueva + PR que saca la Edge de
  `config.toml` (regla 10: el `.sql` de la 253 se queda). Con la función fuera, la Edge responde 500 y no escribe nada.
- **Datos (horas ya cargadas), con firma, solo si hiciera falta:** antes de H1 **ninguna** línea anterior al 1-dic tiene
  hora (§4, y el humo «antes» del PASE-horas-solo lo deja escrito por mes), así que volver a null las horas de las líneas
  con ticket anterior al corte de H3 deja todo **exactamente** como estaba. Solo esas cinco columnas:
  `update public.pos_ndf_ticket_lines l set pedido_registra_en = null, pedido_envia_en = null, pedido_preparando_en = null,
  pedido_prepara_en = null, pedido_sirve_en = null from public.pos_ndf_tickets t where t.id = l.ticket_id
  and t.local = 'santa-teresa' and t.fecha_registra < ‹CORTE_HUMO›;` — y el humo después tiene que dar las huellas de
  antes con `h_*` en 0.

## 8. Firma y bitácora

| Paso | Hora CR (-06:00) | Quién | Resultado |
|---|---|---|---|
| Firma del dueño (SHA) | | | |
| Merge | | | |
| Humo después (§6) | | | |
