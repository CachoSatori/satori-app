# PASE-316 · Anotar merma, PR 1 — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama `claude/merma-pr1`, armada sobre la del
> #659. Spec: [SPEC-merma](../specs/SPEC-merma.md) (D-M1 a D-M4 decididas el 24-dic; decidir no firma). **Entra después de la 314** (comparten el inicio de
> Satori Conteo) y desde el 6-ene. Pide la 246, la 298 y la 307, ya en prod. Si entra antes que un número menor en vuelo (308 a 315), ese se renumera (R16).

## Qué pasa y qué no

- **Pasa:** en Satori Conteo, «Anotar merma»: el personal del área anota qué se tiró, cuánto y por qué, también sin señal. En «🗂 Ver conteos», gerencia lo lee en «Merma».
- **No cambia ningún conteo, ni el stock, ni «se gastó».** Gerencia todavía no anula ni ve colones (PR 2).
- **Esquema:** una tabla, `inv_mermas` (RLS sin políticas ni grants, sin plata ni proveedor), su candado y cuatro funciones. No reemplaza ninguna.
- **Lo que amplía para la tablet (`anon` con la credencial del aparato, solo sus áreas y su local):** `inv_aparato_merma_hoy` lee lo anotado hoy y ayer, sin
  nombres; `inv_aparato_merma_anotar` agrega una fila; `inv_aparato_merma_anular` la anula, una vez y en su plazo.
- **Candado:** la fila no se edita, no se borra y no se vacía, tampoco por SQL directo. **Anular sí se puede**, una vez y sin migración: el script
  de abajo, con firma y turno de prod. Cambiar cualquier otra cosa de una fila pide una migración firmada.
- **No toca:** conteos, `inv_movimientos`, `inv_stock`, `inv_consumo_real`, `cash_movements` (I5), sagrados, Edge ni secretos. No toma candados de lugares, envíos ni
  áreas: no se cruza con contar ni con cerrar.

## Orden

1. Lecturas de «antes». 2. Merge: Branching aplica la 316 y Pages publica la app. 3. Lecturas de «después». 4. En la tablet, «Actualizar».

App y base de versiones distintas: **app nueva, base vieja** → el botón no aparece; si algo quedó en la tablet, espera. **App vieja, base nueva** → no llama a nada de esto.

## Huellas (md5 de `prosrc` sin espacios)

| Nueva | huella |
|---|---|
| `_inv_mermas_candado` | `b52495fc10495b7416e1a638699adbe1` |
| `inv_aparato_merma_anotar` | `eccc24e2398f54cdaf9931acaf58eb12` |
| `inv_aparato_merma_anular` | `bce3dd2ec9e68ae177665e7d915bf643` |
| `inv_aparato_merma_hoy` | `7e8212bc290cf60c9b2426182801252d` |
| `inv_mermas` | `014ba25c1cae311bb11d71d93ce1ab5d` |

## Consultas de antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                       -- después: 316, una fila
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where pronamespace = 'public'::regnamespace
   and (proname ~ 'merma' or proname in ('inv_stock', 'inv_consumo_real', '_inv_conteo_guardar', 'inv_aparato_cierre_cerrar')) order by 1;   -- las cuatro viejas, iguales
select count(*), md5(string_agg(concat_ws(':', envio_id, producto_id, cantidad), '|' order by envio_id, producto_id)) from public.inv_conteo_lineas;   -- igual
-- después
select relrowsecurity, has_table_privilege('anon', oid, 'select'), has_table_privilege('authenticated', oid, 'select') from pg_class where oid = 'public.inv_mermas'::regclass;   -- true, false, false
select proname, has_function_privilege('anon', oid, 'execute') from pg_proc where pronamespace = 'public'::regnamespace and proname ~ 'merma' order by 1;                       -- true solo en las tres inv_aparato_
select count(*) from public.inv_mermas;                                               -- 0 hasta la primera
commit;
```

## Anular pasado el plazo (hasta que el PR 2 le dé el botón a gerencia)

En la tablet anula quien la anotó, el mismo día, o el jefe hasta el final del día siguiente. Después, con firma del dueño (regla 1), por `execute_sql`:

```sql
begin;
update public.inv_mermas
   set anulada_en = now(), anulada_motivo = 'no_era',        -- o 'producto', 'cantidad', 'repetida'
       anulada_perfil = '<id del perfil de quien lo pide>'
 where id = '<id de la merma>' and anulada_en is null;       -- 1 fila; con 0 o con más, rollback
commit;
```

Una anulada no se puede volver atrás: se anota de nuevo.

## Prueba (24-dic, ronda 2)

- **Postgres 16 local, con y sin la 314** (`scripts/sql/316_pruebas.py`): «316-OK 109 casos (40 mutaciones caen)». Compara, antes y después de anotar y anular, todas las tablas
  `inv_*`, caja, facturas y fotos, y lo que devuelven `inv_stock` e `inv_consumo_real` en las dos áreas: iguales.
- **Varias conexiones** (`scripts/sql/316_concurrencia.sh`): el mismo id a la vez desde dos aparatos, una fila; anular a la vez, una vez; con un cierre en curso no espera; 40 s
  con siete aparatos (anotar los mismos ids, anular, mirar, 810 envíos de conteo, 35 cierres): 0 trabas, 190 ids y 190 mermas.
- **Staging (Postgres 17), transacción descartada:** aplica; 15 mermas sobre los productos de allá y stock, consumo, conteos, compras y caja quedan iguales; ninguna función de antes
  cambia. **P2** con 26 000 mermas y 400 productos: anotar 2 a 3 ms, anular 2 a 8, mirar 4 a 5, gerencia 6 a 7 (7 días) y 88 a 94 (tres meses, 3343 filas). Meta: menos de 1 s.
  Ledger 307 antes y después, sin restos.
- **Con lista larga** (un lugar de 110 productos, tocando el 109): teclado, número y motivos enteros a la vista en 1180×820, 820×1180, 1024×768 y 390×844, también con el aviso «Anotado».
- **Pantallas:** ver el PR (app real contra una base local). **Sin verificar:** la tablet física.

## Criterios de parada

La guarda de la migración falla · alguna huella distinta · `anon` ejecuta algo más que las tres del aparato · cambia la huella de los conteos o de `inv_stock` / `inv_consumo_real`.

## Vuelta atrás

`scripts/sql/316_rollback.sql` (probada: ida, vuelta e ida, mismo catálogo): saca las cuatro funciones. Sin mermas, se va también la tabla; con alguna, queda sin acceso y con su
candado, como rastro, y la 316 no se puede volver a aplicar tal cual (su guarda la frena). Con la 316 en el ledger va como migración nueva (regla 10). La app sin las
funciones no muestra el botón. Para apagarlo sin migración: revertir la pantalla.

## Firma y bitácora

| Paso | Quién | Hora (-06:00) | Resultado |
|---|---|---|---|
| Firma del dueño sobre el SHA | | | |
| Merge y Branching | | | |
| Lecturas de «después» | | | |
