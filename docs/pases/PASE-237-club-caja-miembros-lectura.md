# Pase a PROD de la mig 237 `club_caja_miembros_lectura` (Caja: pestaña «Miembros», solo lectura) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (dos funciones nuevas del Club). No se mergea ni se aplica sin su firma por chat sobre
el SHA de cabeza del PR #478.

Formato de `PASE-233` / `PASE-236`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin
cron; nada bajo `supabase/functions/`). Rama `claude/caja-miembros`, apilada sobre `claude/club-sumar-socio` (#475).
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde,
verificador independiente de esquema, permisos y privacidad, validación física: el personal ve la pestaña).

## Orden: 236 → 237

1. **Primero el #475 (mig 236)**, con su firma y su humo ([PASE-236](PASE-236-club-socio-sumar-rol.md)).
2. Después este PR: traer `main` (que ya trae la 236) y, si cambia el SHA, re-firmar (regla 15). Branching aplica solo la 237.

Por qué: Branching rechaza una versión menor que la última aplicada (R16). Si la 237 entrara antes, la 236 habría que
renumerarla. La 237 no llama a la 236; la pantalla sí usa «Sumar como socio» (236): sin la 236 en prod, ese botón daría
el error en la tarjeta.

## 1. Qué pasa y qué no

**Pasa:** dos funciones nuevas (`SECURITY DEFINER`, `search_path` fijo, EXECUTE solo `authenticated`):
- `club_caja_miembros(local)` (`VOLATILE`): lista del Club del local de la caja para owner, manager y cajero; el local
  tiene que ser del usuario (`puede_ver_local`), si no 42501. WhatsApp solo los últimos 4; nunca token, código ni correo.
  **Rastro:** una fila `caja_miembros_listar` en `club_auditoria` **por persona y local cada 12 h** (patrón de
  `club_auditar_lectura`, 161: si el mismo usuario ya dejó la fila de ese local en las últimas 12 h, no deja otra; candado
  por usuario y local en la transacción). 12 h = un turno de caja largo y la misma ventana que la 161/162: el rastro dice
  quién miró la lista de qué local en cada turno y crece a lo sumo 2 filas por persona, local y día.
- `club_caja_solicitudes_socio(local)` (`STABLE`): solicitudes de socio abiertas de ese local; mismos roles y control.

**No pasa:** ninguna tabla, política, grant de tabla ni función existente (no reemplaza nada); no escribe `cash_movements`
(I5) ni ninguna tabla del Club salvo la fila de auditoría; sagrados sin cambios.

**Qué ve el personal:** en Caja, la pestaña «Miembros» (owner, manager y cajero; el contador no) — guía
`docs/sop-app/6.2 Caja.md`. El tope del rastro no cambia nada en pantalla.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar.
- Blob de `supabase/migrations/237_club_caja_miembros_lectura.sql`: **`73e41769`** (nuevo: suma el tope del rastro).
- Guardas: de existencia (`puede_ver_local`, `club_auditar`, `club_saldos`, `club_socio_solicitudes` están; las dos
  funciones nuevas no). No reemplaza ni envuelve funciones: no hay guarda md5. Como referencia, md5 de las que llama,
  leídas en PROD (solo lectura, 7-dic 08:32 CR) e iguales en la base local: `puede_ver_local(text)` `303ba56d…` ·
  `club_auditar(text,text,uuid,jsonb,jsonb)` `1c6c0152…`.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en PROD (7-dic 08:32 CR, `begin read only … rollback`, ref `yiczgdti…`)

| Qué | Valor |
|---|---|
| `max(version)` del ledger | 235 (la 236 todavía no) |
| Filas 236 / 237 en el ledger | 0 |
| `club_caja_miembros` / `club_caja_solicitudes_socio` existen | no |
| Filas `caja_miembros_listar` en `club_auditoria` | 0 |
| Índice `club_auditoria_actor_accion_idx` (sirve al tope) | está |
| Trigger `club_auditoria_inmutable_trg` | está (la auditoría no se edita ni se borra) |
| Locales con fichas del Club / fichas | 1 / 359 |

## 4. Prueba local (Postgres 16, base armada hasta la 236)

`python3 scripts/sql/237_pruebas.py --local "<local>" --semilla-local`: **14/14** (11 de antes + 11 tope por persona y
local, 12 ventana de 12 h con filas de hace 11 h y 13 h, 13 un local no frena al otro). La batería marca caso por caso
aunque la función devuelva error (antes abortaba con `cannot extract elements from an object`). `--mutar todas`:
**12/12 muerden**, entre ellas `sin_tope`, `tope_sin_local`, `ventana_corta`, `ventana_larga` y `lista_error` (la
función rota: caen 01, 04, 07, 08, 11, 12 y 13 con resultado, sin abortar). Detalle en el PR.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                  -- antes 236 · después 237
       (select count(*) from supabase_migrations.schema_migrations where version = '237') as fila_237, -- antes 0 · después 1 (con su name)
       (select bool_and(p.prosecdef and p.proconfig = array['search_path=public, pg_temp']
                        and not has_function_privilege('anon', p.oid, 'execute')
                        and has_function_privilege('authenticated', p.oid, 'execute'))
          from pg_proc p where p.oid in (to_regprocedure('public.club_caja_miembros(text)'),
                                         to_regprocedure('public.club_caja_solicitudes_socio(text)'))) as forma, -- después true
       (select string_agg(p.proname || ':' || p.provolatile, ',' order by p.proname) from pg_proc p
         where p.proname in ('club_caja_miembros', 'club_caja_solicitudes_socio')) as volatil,      -- después club_caja_miembros:v,club_caja_solicitudes_socio:s
       (select count(*) from public.club_auditoria where accion = 'caja_miembros_listar') as rastro;  -- antes 0 · después ≤ 2 por persona, local y día
rollback;
```
Además: «Supabase Preview» en success («All migrations are up to date»); la pestaña «Miembros» abre con cajero y owner
(validación física del dueño); abrirla varias veces seguidas deja una sola fila de rastro por persona y local.

## 6. Criterios de parada

La migración aborta sola si falta la 091/150 o si alguna de las dos funciones ya existe, y si los permisos no quedan como
se espera. Si después el humo no da lo esperado: se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás

`scripts/sql/237_rollback.sql` (saca las dos funciones y la fila 237 del ledger; la auditoría queda: es inmutable). Con
firma, como `postgres`, y en el mismo momento revertir el código de la app (la pestaña). Si la 237 ya está en el ledger de
prod, el `.sql` se queda en `main` (regla 10) y la vuelta atrás es una migración nueva. Orden inverso al de entrada:
primero la 237, después (si hiciera falta) la 236.

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| 2026-12-07 08:32 | Lecturas previas en prod (§3, solo lectura) | agente constructor | ok (ledger 235; nada de la 237) |
| — | Firma sobre el SHA (después del merge del #475) | dueño | pendiente |
