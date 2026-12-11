# Pase a PROD de la mig 250 (hora por plato en las líneas del PoS) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (cinco columnas en `pos_ndf_ticket_lines`), una función nueva y `pos_ndf_ingestar`
cambiada; además `src/shared/ndf/ingestNdf.ts`, que Branching empaqueta en el Edge `ingest-ndf` en el push a `main`
(regla 2: es un cambio del Edge en prod aunque no se toque `supabase/functions/`). No se mergea sin su firma por chat
sobre el SHA de cabeza del PR.

Vía: **merge → Branching** (regla 1: nada a mano en prod; sin secretos, sin cron, sin `pg_net`). Responsables: ejecución
= sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente de
esquema). Validación física: no (sin pantallas). El agente de la PC del PoS va en **otro PR** (rama del agente, no se
mergea a `main`); ya está instalado en la PC del PoS (ver «Compatible hacia atrás»).

## 1. Qué pasa y qué no

**Pasa:**
- `pos_ndf_ticket_lines` suma `pedido_registra_en`, `pedido_envia_en`, `pedido_preparando_en`, `pedido_prepara_en` y
  `pedido_sirve_en` (`timestamptz`, nulas, sin default: solo catálogo; las líneas viejas quedan en null).
- `_pos_ndf_instante(text)`: interna (sin `execute` para `anon` ni `authenticated`); ISO en UTC → instante, cualquier
  otra cosa → null, sin error.
- `pos_ndf_ingestar` (082): misma firma, SECURITY DEFINER, `search_path` y permisos; solo el INSERT de líneas guarda las
  cinco horas. Tickets, mesas abiertas, cursor y candado: letra por letra los de la 082 (prueba `supabase/mig250.test.ts`).
- Edge `ingest-ndf` (por `ingestNdf.ts`): la línea acepta las cinco horas con zona explícita; una hora sin zona, con un
  día que no existe o ilegible entra null y **no** descarta la línea ni el ticket.

**No pasa:** ningún monto, cierre, propina ni sagrado; I5: no escribe `cash_movements`; no toca `posFiscal`, el
disparador del catálogo (198/205), RLS ni las funciones de lectura (067, 190–193). Sin reportes: solo se guarda el dato.

**Compatible hacia atrás:** agente viejo o Edge viejo → las horas quedan null y la venta entra igual (casos 04 y 06 de
la batería). Orden actualizado (11-dic): el agente de la PC del PoS ya corre `claude/puente-unificado` @ 884a775 desde el
11-dic a las 08:44 CR (#522) y manda las horas que la Edge vieja descarta. Después del merge de este pase las horas
empiezan a guardarse solas; las de antes se recuperan con un backfill (**paso aparte**, no es parte de este pase).

**Qué ve el personal:** nada.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/250_pos_lineas_hora_por_plato.sql`: anotar al firmar.
- Guarda: `pos_ndf_ingestar` en la base = la de la 082 (md5 del cuerpo sin espacios `6f1b15b8…`, igual en prod y staging
  el 11-dic). Si no coincide, la migración se para sin tocar nada.
- Sagrados: sin cambios (hashes en el PR).

## 3. Lecturas previas en prod (solo lectura, 11-dic)

| Dato | Valor |
|---|---|
| Ledger | 249 (la 247, la 248 y la 249 entraron a prod el 11-dic) |
| `pos_ndf_ticket_lines`: filas · columnas `pedido_*_en` | ~237 mil · 0 |
| Huella de `pos_ndf_ingestar` | `6f1b15b8…` (= 082) |
| Versión de Postgres (`pg_input_is_valid` necesita 16+) | 17.6 |

**P2** (staging, transacción descartada, 237.765 líneas): la migración tarda 46 ms (solo catálogo). Un lote de
300 facturas / 3000 líneas con las cinco horas: 1,06 s contra 0,47 s con la 082 (un ciclo normal del agente trae
decenas de líneas). La primera versión del ayudante (plpgsql con bloque de excepción) daba 2,0 s y se descartó.

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector, transacción que aborta siempre, datos ficticios): `scripts/sql/250_pruebas.sql`
  → **10/10** con la vuelta atrás (columnas, ayudante, agente nuevo, agente viejo, valores raros, reingesta, permisos,
  caja intacta, rollback que frena con datos y rollback forzado que vuelve a la 082).
- **Mutaciones** (`250_pruebas.py --listar`): `no_guarda_envia` → 03 · `cast_sin_red` → 02, 05 · `acepta_naive` → 02, 05 ·
  `default_now` → 01 · `abre_ayudante` → 07 · `rollback_sin_freno` → 09a. Las seis muerden.
- **Gate:** `supabase/mig250.test.ts` (contrato estático) y `src/shared/ndf/ingestNdf.test.ts` (horas en la línea).

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                      -- antes 249 · después incluye 250
       (select count(*) from supabase_migrations.schema_migrations where version = '250') as fila_250,     -- antes 0 · después 1
       (select count(*) from information_schema.columns where table_schema = 'public'
          and table_name = 'pos_ndf_ticket_lines' and column_name like 'pedido\_%\_en') as columnas,      -- antes 0 · después 5
       to_regprocedure('public._pos_ndf_instante(text)') is not null as ayudante,                          -- antes f · después t
       (select max(t.ingested_at) from public.pos_ndf_tickets t) as ultima_ingesta,                        -- sigue avanzando
       (select count(*) from public.pos_ndf_cursor where last_error is not null) as cursores_con_error;      -- igual que antes
rollback;
```
Después del merge: «Supabase Preview» en success, ledger con 1 fila 250 con su `name`, `get_edge_function ingest-ndf`
con el `ingestNdf.ts` de `main`, y **el latido del PoS sigue avanzando** (la venta entra con el agente de hoy).

## 6. Criterios de parada

- La guarda de la 250 se para (huella distinta): no se reintenta; se revisa qué cambió `pos_ndf_ingestar`.
- Después del merge el latido no avanza o `last_error` cambia: vuelta atrás del Edge (revert del merge; el `.sql` se queda,
  regla 10) y se avisa.

## 7. Vuelta atrás

1. Revert del merge en `main` (el Edge vuelve; el `.sql` de la 250 **se queda**: regla 10).
2. Si hace falta sacar el esquema: migración nueva con el cuerpo de `scripts/sql/250_rollback.sql` (devuelve la 082 letra
   por letra y la comprueba por md5; se frena si ya hay horas guardadas salvo `set local satori.rollback_250 = 'forzar'`).
3. El agente: volver a la versión anterior en la PC del PoS (README del puente). El agente nuevo con la base vieja no
   rompe nada: las horas se ignoran.

## 8. Firma y bitácora

| Paso | Hora (-06:00) | Quién | Resultado |
|---|---|---|---|
| Firma del dueño (SHA) | | | |
| Merge → Branching | | | |
| Humo después | | | |
