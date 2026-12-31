# PASE-350 · Liquidaciones de datáfono: ingesta y control — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), que aplica la
> migración **y** despliega la Edge `liq-ingesta` (regla 2). Rama `claude/datafonos-ingesta`. Fases 0 y 1 de
> [SPEC-liquidaciones-datafono](../specs/SPEC-liquidaciones-datafono.md) (D1 a D9 firmadas). El cruce con el PoS es la fase 3: no está acá.

## ⚠️ Orden de entrada (R16)

**La 350 entra última.** Branching rechaza una migración con número menor que la última aplicada: si la 350 entra antes que la 308 a la 312
(pases del 6-ene), esas ya no entran con su número. Lo mismo con cualquier otro PR abierto con número 313–349: entra antes, o se renumera al
bloque `operacion5` (350–399).

## Qué pasa y qué no

- **Pasa:** el script del buzón manda a la Edge cada PDF de liquidación; se guarda el original, se lee y queda una fila por lote. En
  Finanzas → «💳 Datáfonos» (owner y contador) se ve la última corrida, lo que quedó sin leer y los datáfonos sin local, con su alta (owner).
- **Si algo no cierra al céntimo**, queda «sin leer», sin montos, y el mes sale incompleto. Nunca un total parcial.
- **No pasa todavía:** ver los montos (resumen del mes, fase 2), cruzar con el PoS (fase 3), bajar el PDF desde la app (fase 2).
- **No toca:** la 067, `pos_ndf_*`, Caja, Propinas, Ventas, `cash_movements` (I5), sagrados. Sin cron ni `pg_net`. No cambia la Edge `fe-ingesta`.
- **Esquema:** siete tablas `datafono_*` (RLS; nadie escribe por la API), bucket privado `liq-pdf`, siete funciones. Carga una fila de tasas
  esperadas (D6) para Santa Teresa; la usa la fase 2, que según la spec no lleva migración.

## Pasos del dueño (de a uno, guiado)

1. **Antes del merge:** en el panel, Edge Functions → Secrets, `LIQ_INGESTA_SECRET` (32 caracteres o más, al azar). Sin él la Edge responde 401 a todo.
2. **Después del merge**, en la cuenta de correo donde llegan las liquidaciones: proyecto **nuevo** de Apps Script (aparte del de facturas) con
   `scripts/apps-script/liq-correo/Codigo.gs` y `appsscript.json`.
3. Propiedades del script: `LIQ_INGESTA_URL`, `LIQ_INGESTA_SECRET` (el mismo), `LIQ_FUENTE` (`santa-teresa`), `LIQ_REMITENTES` (la dirección
   del banco, solo ahí) y `LIQ_DESDE` (AAAA/MM/DD; sugerido: el día del pase. La historia del año fiscal es la fase 4, D8).
4. Ejecutar `instalar`, autorizar, y `correr` una vez a mano.
5. En Finanzas → «💳 Datáfonos», cargar cada datáfono que aparezca «sin local» (nombre y local).
6. En el script de facturas (`fe-correo`), si no está: `FE_NO_PROVEEDOR` con la misma dirección del banco. Deja de contar esos correos como «sin XML».

## Lecturas de antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;      -- antes: 312 o la última del 6-ene · después: 350
select to_regprocedure('public.puede_ver_local_estricto(text)');     -- antes: tiene que existir (244)
-- antes y después iguales: las tres de la 067
select proname, md5(prosrc), proacl from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('pos_ventas_tickets_rango', 'pos_ventas_lineas', 'pos_ventas_latido') order by 1;
-- para la fase 2: managers activos sin local asignado (no verían nada; cantidad, sin nombres)
select count(*) from public.profiles p where p.role = 'manager' and p.is_active
   and not exists (select 1 from public.profile_locations l where l.profile_id = p.id);
-- después
select relname, relrowsecurity, has_table_privilege('anon', oid, 'select'), has_table_privilege('authenticated', oid, 'insert')
  from pg_class where relkind = 'r' and relname like 'datafono%' order by 1;                                 -- 7 filas: true, false, false
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where proname like '%datafono%' order by 1;
select public, file_size_limit from storage.buckets where id = 'liq-pdf';                                    -- false, 512000
commit;
```

| Función | huella |
|---|---|
| `_datafono_candado` | `6f5370333fa636977a9307f2e215cab0` |
| `datafono_bitacora_error` | `4ce148eee74953342d6e1f2f566bac27` |
| `datafono_control` | `adf6a3ffc2ded3ff6fe71d35c1e80121` |
| `datafono_ingestar` | `743486884b9243bb70329e42e3770445` |
| `datafono_latido` | `9604a2ba26cfca4e79b809510b505923` |
| `datafono_por_releer` | `1c3085522badafdb9c65ef3c9586b400` |
| `datafono_terminal_guardar` | `8262782295c6915e07e91400cf4ffd22` |

**Edge, después:** existe, `verify_jwt = false`, contenido igual a `main`, y un POST sin secreto da 401.
**Primer día:** `select resultado, count(*) from public.datafono_ingesta_bitacora group by 1;` y comparar a mano, fuera del repo, un PDF contra su fila.

## Prueba (31-dic)

- **Batería** (`scripts/sql/350_pruebas.py`, Postgres 16 local, base con las migraciones hasta la 307): 45 de 45 casos, 30 de 30 mutaciones muerden,
  con la vuelta atrás. Incluye las tablas leídas con el JWT de cada rol: cajero, salonero y owner inactivo, cero filas.
- **La base local no es prod:** varias migraciones viejas no corren en ese Postgres (deriva conocida). Las que usa la 350 (091 y las funciones de local de la 244) sí están.
- **Dos sesiones a la vez** (alta abierta mientras entra una liquidación, y al revés): las dos terminan «ok».
- **Extremo a extremo en Deno 2.1.4:** el `index.ts` real, con Storage simulado y el Postgres local. El mismo PDF diez veces a la vez y diez en un
  pedido: una fila. Alterado en un céntimo: «revisar». Roto: 422 y guardado. Sin secreto 401, muy grande 413, mal armado 400.
- **Biblioteca de PDF** (`unpdf` 3.1.1, `scripts/edge/liq-pdf-deno.ts`): anda en Deno 2.1.4 y 2.9.10, unos 10 ms por PDF después del primero (~100 ms).
  Dos liquidaciones reales, leídas fuera del repo: las dos «ok».
- **Lector:** 19 mutaciones, una por comprobación; todas muerden.
- **P2** (local, 13 mil liquidaciones ≈ 3 años con 12 por día): control 14 ms, ingestar 3 ms.
- **No probado:** el runtime de Supabase (se probó Deno, no su edge-runtime), Storage real, el script en Gmail real, la pantalla en staging. En
  staging no se aplicó nada (tiene puestas las del 6-ene). **Antes de la firma:** aplicarla en staging, medir ahí y recorrer la pantalla por rol.
- **Fase 0, pendiente:** la spec pedía validar la tabla de jornada (corte de las 05:00, D4) contra un mes real. Hubo dos muestras. La jornada es una
  columna calculada de la hora de corte: cambiar la regla pide otra migración y no pierde datos. No la usa nada hasta la fase 3.

## Criterios de parada

El ledger no tiene todavía la 308 a la 312 · la guarda se queja · cambia alguna de las tres de la 067 · la Edge contesta 200 sin secreto ·
un cajero ve una fila · un PDF comparado a mano no coincide con su fila.

## Vuelta atrás

- **Apagar la ingesta** (lo más rápido): borrar el disparador del script, o el secreto `LIQ_INGESTA_SECRET`. Lo guardado queda.
- **Solo la pantalla:** revert del código; la migración y la Edge se quedan.
- **Todo:** `scripts/sql/350_rollback.sql` como migración nueva (regla 10), sacando la Edge y su bloque de `config.toml` en el mismo PR. Se para si
  hay liquidaciones guardadas. El bucket se vacía y se borra después por la API de Storage.
- **Cambió el formato del banco:** se corrige el lector, se sube `VERSION_PARSER` y, con eso en prod, se corre `reprocesar` en el script: relee
  desde el bucket lo que quedó sin leer.

## Firma y bitácora

- Pendiente.
