# PASE-319 · Una propina, un solo pago vivo — CON FIRMA (plata)

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/propina-un-solo-pago`, sobre `main`. **Va después de la 318 (#672)**: si entrara antes, las 308 a 318 quedarían por debajo del
> ledger y habría que renumerarlas (R16). **Y después del #669:** hoy, en Movimientos, revivir un rechazado que la base frena no avisa nada; el
> #669 muestra el error.

## Qué pasa y qué no

- **Pasa:** la base rechaza el segundo pago vivo (pagado o pendiente) de la misma propina de turno: mismo local y misma descripción, con
  la subcategoría de propinas. Vale para un alta y para revivir un rechazado, renombrarlo o cambiarlo de local.
- **Sale con `PC009`**, no con 23505: la cola sin señal toma 23505 como «ya aplicada» y el segundo pago desaparecería sin aviso. Con PC009
  queda en «rechazadas», a la vista. Con la versión vieja, el
  alta directa muestra el mensaje de la base; en la cola dice «el servidor rechazó la operación (… PC009)».
- **No cambia:** ningún movimiento guardado, montos, cierres, permisos, sagrados ni funciones existentes. No escribe `cash_movements` (I5).
- **Los 6 repetidos de julio quedan como están** (el índice arranca el 21-jul-2026). Se corrigen aparte, con otra firma.

## Antes (prod, solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;   -- 318
select count(*) from (select 1 from public.cash_movements           -- 0; si no, no se mergea: la migración para sola
  where subcategory = 'Propinas por turno' and status <> 'rechazado' and created_at >= timestamptz '2026-07-21 06:00:00+00'
  group by location_id, description having count(*) > 1) x;
rollback;
```

Medido el 26-dic: 3.083 movimientos, 283 entran al índice, 0 repetidos desde el corte. El índice se crea en milisegundos; `lock_timeout` 5 s.
No mergear con un turno de caja pagando propinas en ese momento.

## Después

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;   -- 319
select count(*) from pg_indexes where indexname = 'cash_movements_propina_un_pago_vivo';                                  -- 1
select tgenabled from pg_trigger where tgname = 'trg_cash_movements_propina_unica';                                       -- O
select has_function_privilege('authenticated', 'public._cash_movements_propina_unica()', 'execute');                      -- false
rollback;
```

Validación del dueño: la primera propina que se pague después entra como siempre. No hace falta provocar un repetido.

## Pruebas

`scripts/sql/319_pruebas.py` (Postgres local descartable): 32 casos, 15 mutaciones, dos conexiones con `commit` y con `rollback`, 40 a la vez.
**No corrida en staging ni en prod** (pedido del dueño, 26-dic: nada en ninguna base). En el pase: la 319 en staging con la 318 puesta, y un
alta repetida por la API: **tiene que dar 4xx con `PC009`**. Con un 5xx la cola reintentaría sin fin: no se sigue.

El caso E06 de `318_pruebas.sql` arma dos pagos vivos a propósito: con la 319 puesta, correr esa batería sacando antes el trigger y el índice
dentro de su transacción descartada.

## Aceptado

El trigger corre antes que RLS: quien intente un alta en un local que no ve distingue si esa propina ya está registrada (`PC009`) o no (42501).
No ve montos ni datos, y no escribe nada.

## Parar si

Hay un repetido posterior al corte · la API devuelve 5xx en vez de 4xx con `PC009` · el ledger no está en 318 · falla el primer pago de propina después del merge.

## Vuelta atrás

`scripts/sql/319_rollback.sql` y, en el mismo momento, un PR que saca el `.sql` de `main` (`satori-migraciones-y-prod` §6). No hay datos que deshacer.

## Firma y bitácora

Pendiente.
