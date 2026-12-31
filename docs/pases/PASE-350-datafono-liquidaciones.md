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
- **Si algo no cierra al céntimo**, o el PDF trae un renglón que no se conoce (después del mensaje final, solo si parece plata), o la fecha de cierre o de depósito cae fuera de los 10 días después
  del corte, queda «sin leer», sin montos, y el mes sale incompleto. Nunca un total parcial.
- **Mismo lote con otro PDF:** una leída bien reemplaza a una sin leer (el PDF viejo queda como rastro). Entre dos leídas bien queda la primera y se avisa.
- **«Dar por vista»** (owner y contador, con motivo): una «sin leer» que no era una liquidación, o una versión repetida. No suma; el mes dice cuántas
  descartadas tiene y por qué. Se puede deshacer.
- **Resumen del mes** (el banco lo manda el día 1, de varias páginas): se guarda el PDF y queda en la bitácora. No suma, no es «sin leer» y no deja
  incompleto ningún mes. Si alguna página trae una liquidación, no se toma por resumen: queda «sin leer». Cualquier otro PDF de varias páginas sigue «sin leer».
- **Retención ISR vacía:** hay liquidaciones viejas donde el banco dejó la columna en blanco en todo el documento. Si la cuenta cierra con 0, entra con
  0 y `ret_isr_informada = false`: «no informado» no es «0». Vacía solo en algunos renglones, queda «sin leer».
- **No pasa todavía:** ver los montos (resumen del mes, fase 2), cruzar con el PoS (fase 3), bajar el PDF desde la app (fase 2).
- **No toca:** la 067, `pos_ndf_*`, Caja, Propinas, Ventas, `cash_movements` (I5), sagrados. Sin cron ni `pg_net`. No cambia la Edge `fe-ingesta`.
- **Esquema:** siete tablas `datafono_*` (RLS; nadie escribe por la API), bucket privado `liq-pdf`, nueve funciones. Carga una fila de tasas
  esperadas (D6) para Santa Teresa; la usa la fase 2, que según la spec no lleva migración.

## Pasos del dueño (de a uno)

**Antes del merge: el secreto**

1. Abrir el gestor de contraseñas y crear una entrada nueva: «Satori · LIQ_INGESTA_SECRET».
2. Con el generador del gestor, hacer una clave de **48 caracteres, solo letras y números**. Guardar la entrada. Queda ahí hasta el paso 13 y
   después también. **Nunca se pega en un chat, un correo, un documento ni el repo.** Si alguna vez se pega, se genera otra y se repiten 4 y 13.
3. Abrir `https://supabase.com/dashboard/project/yiczgdtirrkdvohdquzf/functions/secrets` y mirar que arriba diga el proyecto `satori-app` (prod).
4. «Add new secret»: nombre `LIQ_INGESTA_SECRET`, valor copiado del gestor. Guardar. Sin él (o con menos de 32 caracteres) la Edge responde 401 a todo.

**Después del merge y de las lecturas de «después»: el script**

5. Entrar a `https://script.google.com` con la cuenta de Gmail **donde llegan las liquidaciones** (mirar la foto de arriba a la derecha).
6. «Proyecto nuevo». Nombre: `liq-correo`. Es aparte de `fe-correo`: no se toca ese.
7. En `Código.gs`, borrar lo que trae y pegar entero `scripts/apps-script/liq-correo/Codigo.gs`. Guardar.
8. Engranaje «Configuración del proyecto» → marcar **«Mostrar el archivo de manifiesto "appsscript.json" en el editor»**.
9. Volver al editor, abrir `appsscript.json`, borrar lo que trae y pegar `scripts/apps-script/liq-correo/appsscript.json`. Guardar.
10. A la izquierda, «Servicios» → «+» → **Gmail API** → «Agregar». Si ya aparece en la lista, está bien así.
11. Engranaje → «Propiedades del script» → «Agregar propiedad»: `LIQ_INGESTA_URL` =
    `https://yiczgdtirrkdvohdquzf.supabase.co/functions/v1/liq-ingesta`
12. Otra: `LIQ_FUENTE` = `santa-teresa`
13. Otra: `LIQ_INGESTA_SECRET` = el valor del gestor, el mismo del paso 4.
14. Otra: `LIQ_REMITENTES` = la dirección desde la que escribe el banco, completa. Va **solo** acá.
15. Otra: `LIQ_DESDE` = el día del pase, `AAAA/MM/DD`. (La historia del año fiscal es la fase 4, D8.) «Guardar propiedades».
16. En el editor, elegir la función `instalar` → «Ejecutar» → autorizar con la misma cuenta. Tiene que decir «Listo: disparador cada 30 min».
17. Elegir `correr` → «Ejecutar».
18. En la app, Finanzas → «💳 Datáfonos»: «Última corrida» tiene que decir hace unos minutos. Si dice «nunca», revisar 11 y 13.
19. Ahí mismo, cargar cada datáfono que aparezca «sin local»: nombre y local.
20. En el script `fe-correo` → «Propiedades del script»: si no está, `FE_NO_PROVEEDOR` con la misma dirección del banco. Deja de contar esos correos
    como «sin XML».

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
| `datafono_control` | `bb50cd0b99062194dbb2fc868edcd1d6` |
| `datafono_dar_por_vista` | `8aa3056e2dc53cba8fc097c541b235ef` |
| `datafono_ingestar` | `85a65db3b7e14ed7ce024d1ed00281ce` |
| `datafono_latido` | `9604a2ba26cfca4e79b809510b505923` |
| `datafono_por_releer` | `3d7eec45a94393e6ac9d31f4751769ba` |
| `datafono_resumen_anotar` | `5c1c20b343fd4f4a8c18d36871754638` |
| `datafono_terminal_guardar` | `8262782295c6915e07e91400cf4ffd22` |

**Edge, después:** existe, `verify_jwt = false`, contenido igual a `main`, y un POST sin secreto da 401.
**Primer día:** `select resultado, count(*) from public.datafono_ingesta_bitacora group by 1;` y comparar a mano, fuera del repo, un PDF contra su fila.

## Prueba (31-dic)

- **Batería** (`scripts/sql/350_pruebas.py`, Postgres 16 local, base con las migraciones hasta la 307): 67 de 67 casos, 49 de 49 mutaciones muerden,
  con la vuelta atrás. Incluye las tablas leídas con el JWT de cada rol: cajero, salonero y owner inactivo, cero filas.
- **La base local no es prod:** varias migraciones viejas no corren en ese Postgres (deriva conocida). Las que usa la 350 (091 y las funciones de local de la 244) sí están.
- **Dos sesiones a la vez** (alta abierta mientras entra una liquidación, y al revés): las dos terminan «ok».
- **Extremo a extremo en Deno 2.1.4:** el `index.ts` real, con Storage simulado y el Postgres local. El mismo PDF diez veces a la vez y diez en un
  pedido: una fila. Alterado en un céntimo: «revisar»; el bueno que llega después lo reemplaza y suma. Roto: 422 y guardado; una falla
  pasajera al abrirlo se arregla con `reprocesar`. Sin secreto 401, muy grande 413, mal armado 400.
- **Biblioteca de PDF** (`unpdf` 3.1.1, `scripts/edge/liq-pdf-deno.ts`): anda en Deno 2.1.4 y 2.9.10, unos 10 ms por PDF después del primero (~100 ms).
  El verificador corrió la ronda 3 contra ocho liquidaciones reales, fuera del repo, y después tres resúmenes del mes y cinco liquidaciones: todas bien.
  El freno a una liquidación escondida en un resumen es posterior y se probó con PDF ficticios.
- **Lector:** 47 mutaciones; todas muerden.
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
  desde el bucket lo que quedó sin leer. Lo que ni se pudo abrir se relee siempre, sin cambiar la versión.

## Firma y bitácora

- Pendiente.
