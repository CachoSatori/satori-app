# PASE-314 · Dudas del conteo, PR 1 «Avisos antes de cerrar» — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/dudas-del-conteo`. Spec: [SPEC-dudas-del-conteo](../specs/SPEC-dudas-del-conteo.md) (D1 a D4 decididas el 24-dic; decidir no firma).
> **Se estrena desde el 6-ene** (congelado del 23-dic al 5-ene). Pide la 302, la 304 y la 307, ya en prod. Su número es mayor que los de los PR en
> vuelo (308 a 313): **si entra antes que ellos, esos se renumeran (R16)**.

## Qué pasa y qué no

- **Pasa:** en «Cerrar conteo», al tocar su nombre, el jefe del área ve hasta 5 dudas (lugar sin número, subió, bajó) y las recuenta o contesta en la
  tarjeta. En «🗂 Ver conteos», gerencia lee todas y lo contestado.
- **Solo con este PR, después de cerrar ya no se contesta en la tablet:** la pantalla lo dice. «Pendientes del jefe» llega con el PR 2, que cambia ese texto.
- **No cambia ningún número:** una respuesta es una nota. «Hay cero» y «No está acá» son líneas normales del conteo, a nombre del jefe, por
  `inv_aparato_enviar` (302).
- **No es paso del cierre:** ninguna función de la 307 cambia ni llama a estas. Si el cálculo falla o tarda, el conteo cierra igual. Guardar las dudas
  toma los lugares en el mismo orden que el cierre (por id): si no, una tablet que abre los avisos podía hacer caer el cierre de otra.
- **Esquema:** una tabla, `inv_conteo_dudas` (RLS sin políticas ni grants, sin plata ni proveedor), y ocho funciones. No reemplaza ninguna.
- **Lo que amplía para la tablet (`anon` con la credencial del aparato):** `inv_aparato_dudas` lee, en cantidades, hasta 5 productos de su área y
  `inv_aparato_duda_responder` guarda la nota. Las dos piden además un jefe **vigente** de esa área.
- **No toca:** conteos, `inv_movimientos`, `inv_stock`, `inv_consumo_real`, `cash_movements` (I5), sagrados, Edge ni secretos.

## Orden

1. Lecturas de «antes». 2. Merge: Branching aplica la 314 y Pages publica la app. 3. Lecturas de «después». 4. En la tablet, «Actualizar».

App y base de versiones distintas: **app nueva, base vieja** → el bloque no aparece y se cierra como hoy. **App vieja, base nueva** → no llama a nada de esto.

## Huellas (md5 de `prosrc` sin espacios)

| Nueva | huella |
|---|---|
| `_inv_duda_respuesta` | `eeaf80a8b91b4ee7c208b133be912d57` |
| `_inv_dudas_calcular` | `cd597d17455b61ec8fe77a3eb4b2c8a4` |
| `_inv_dudas_guardar` | `a1a0e56f562bc23dfbe734dcedc40573` |
| `_inv_dudas_jefe` | `fcc9c44f8f74229072c6d27a5b24c17d` |
| `_inv_margen_medida` | `a344c56861fb5bdb89bc95d135521a81` |
| `inv_aparato_duda_responder` | `f222459ec303afaea93b507164a9385c` |
| `inv_aparato_dudas` | `611c2b0a25eae2d010bc9cb29097c6f7` |
| `inv_conteo_dudas` | `11e73b731a64eb16ef42724bbd439bb1` |

## Consultas de antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                       -- después: 314, una fila
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where pronamespace = 'public'::regnamespace
   and (proname ~ '^_?inv_.*duda' or proname in ('_inv_margen_medida', 'inv_aparato_cierre_ver', 'inv_aparato_cierre_cerrar', '_inv_cierre_resumen', '_inv_conteo_guardar')) order by 1;
-- los conteos no cambian: la misma huella antes y después
select count(*), md5(string_agg(concat_ws(':', envio_id, producto_id, cantidad), '|' order by envio_id, producto_id)) from public.inv_conteo_lineas;
-- después
select relrowsecurity, has_table_privilege('anon', oid, 'select'), has_table_privilege('authenticated', oid, 'select') from pg_class where oid = 'public.inv_conteo_dudas'::regclass;  -- true, false, false
select p.proname, has_function_privilege('anon', p.oid, 'execute') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^_?inv_.*duda' order by 1;                -- true solo en las dos inv_aparato_
select count(*) from public.inv_conteo_dudas;                                           -- 0 hasta el primer «Cerrar conteo»
commit;
```

Después del primer cierre: `select area, fecha_b, clase, para, estado, causa, count(*) from public.inv_conteo_dudas group by 1, 2, 3, 4, 5, 6 order by 1, 2;`

## Prueba (24-dic, ronda 2)

- **Postgres 16 local, base con la 307** (`scripts/sql/314_pruebas.py`): «314-OK 127 casos (46 mutaciones caen)», con la vuelta atrás. Incluye los conteos
  del 14 y del 21-dic anonimizados (`314_datos.json`): salen las 21 de la spec §1.3 y ninguna otra, por la credencial de la tablet.
- **Varias conexiones** (`scripts/sql/314_concurrencia.sh`): con el cálculo tardando 4 s, «Cerrar» desde la **misma** tablet no espera; seis miradas a la vez
  no duplican; dos respuestas a la vez dejan una y la otra en la historia; avisos y cierre a la vez no se traban (2 de 2; sin el orden por lugar, la base
  mata el cierre a la primera). Ida, vuelta e ida de la migración: OK, mismas funciones y permisos.
- **Mismo cierre con y sin la 314**, en dos bases con los conteos anonimizados: iguales cierres, datos del correo, envíos, líneas, lugares, compras,
  anclas, consumo y caja.
- **P2** (`scripts/sql/314_medir.sql`; 400 productos, 20 lugares, 9 conteos, 7200 compras, 1500 facturas, 1200 fotos), **en staging, transacción
  descartada** (Postgres 17): tablet 74 a 145 ms, gerencia 85 ms, contestar 5 ms, cerrar 83 ms. Meta: menos de 1 s (la tablet corta a los 3 s).
- **Prod, solo lectura:** el cuerpo del cálculo sobre los datos reales da 21: 10 de Barra y 11 de Cocina, con las mismas clases, y ninguna
  cita una compra que se sabe que llegó antes. 44 a 45 ms; la primera lectura, en frío, 841 ms.
- **Staging:** no quedó aplicada (ledger 307).
- **Pantallas:** ver el PR. **Sin verificar:** la tablet física.

## Criterios de parada

La guarda de la migración falla · alguna huella distinta · `anon` ejecuta algo más que las dos del aparato · cambia la huella de los conteos · «Cerrar
conteo» falla o espera.

## Vuelta atrás

`scripts/sql/314_rollback.sql`: saca las funciones; si alguien contestó, la tabla queda sin acceso, como rastro. Con ese rastro la 314 no se puede
volver a aplicar tal cual (su guarda la frena): antes hay que decidir qué se hace con la tabla. Con la 314 en el ledger va como migración
nueva (regla 10). La app sin las funciones cierra igual que hoy. Para apagarlo sin migración: revertir la pantalla.

## Firma y bitácora

| Paso | Quién | Hora (-06:00) | Resultado |
|---|---|---|---|
| Firma del dueño sobre el SHA | | | |
| Merge y Branching | | | |
| Lecturas de «después» | | | |
