# PASE-336 · Cuándo llegó cada compra: la hora de la foto — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/compras-fecha-llegada`, con las pantallas en el mismo PR. No depende de la 308 a la 335 (de otros PR sin mergear). Si entra
> antes, las que tengan número menor se renumeran (R16): conviene mergearla después de ellas, o avisar.

## Decisiones

- **Del dueño (29-dic):** vale la hora de la foto cuando existe; sin foto, la fecha de la factura, «sin confirmar». La foto es un tope. Nadie suma toques.
- **Tomadas por defecto; el dueño puede cambiarlas:** (1) confirma solo una foto que el cruce da por «conciliada», leída de la foto, por su clave o
  elegida a mano; (2) se compara contra la hora en que se contó cada producto (el último de sus lugares; tope, el fin del día siguiente);
  (3) al aplicarla cuenta para facturas emitidas desde ese día: las de antes, con un script y firma aparte; (4) si el conteo cayó
  entre la factura y la foto, se usa la foto y se avisa; (5) una foto anterior al corte de facturas históricas no confirma.

## Qué pasa y qué no

- `inv_llegadas_sincronizar(local)` escribe `inv_movimientos.recibido_en` (vacía hoy en todas las compras de factura). La llaman solas Compras y
  «Consumo». Recalcula todo cada vez: foto tardía, borrada, rechazada o pasada a otra factura quedan bien en la siguiente apertura.
- `inv_stock` e `inv_consumo_real` comparan por hora. Sin hora de llegada, o conteo sin hora: por día, como hoy.
- **Al aplicarla no cambia ningún número** (caso A2 de la batería).
- **La plata no se mueve:** costos, avisos, costo de referencia y compras por mes leen `fecha`, que el candado del libro no deja tocar.
  «Comprado sin lugar» y «Se compra y no se cuenta» pasan a leer `fecha` (con la columna vacía daba lo mismo).
- `inv_compras_sincronizar`: el mismo cuerpo. Se le suma un disparador al insertar (busca por índice si la factura ya tiene hora).
- Sin caja (I5), pagos, sagrados, `pg_net` ni cron.

## Otras migraciones pendientes

Ninguna rama de `origin` reemplaza `inv_stock`, `inv_consumo_real` ni `_inv_movimientos_solo_estado` (mirado el 29-dic). Leen `recibido_en`:

- **314 (dudas del conteo):** si está, la usa; si no, busca la foto por su cuenta. Compatible: con la 336 las dos dicen lo mismo en las fotos que confirman.
- **322 (debió gastarse):** arma la lista de compras del período **por día**, no por hora. La compra que llegó la mañana del conteo puede salir en
  esa lista en otro período que en «Entró». Hay que pasarla a la misma regla antes o después de mergear las dos.

La guarda de la 336 para si alguno de los tres cuerpos no es el esperado.

## Huellas (md5 de prosrc sin espacios)

| Función | antes (prod y staging, 29-dic) | después |
|---|---|---|
| `_inv_movimientos_solo_estado` (208) | `a02f97b9db920a2933e4970d6a9f870d` | `c2b188cd0986f8bc0efefcb0e6c63d93` |
| `inv_stock` (304) | `d8c2319c5a8d862dced41874cc72b3fb` | `c780a5dc26f6bf50c242d3071dfb2833` |
| `inv_consumo_real` (304) | `b774d2e106729bf7a082d1213d96a714` | `b23737158f6e84d37a8e5ec639a5f46a` |
| `inv_compras_sincronizar` (242) | `d7a19b742e90fdfda4e40131eecd4d30` | igual |

## Prueba

- `scripts/sql/336_pruebas.py` en Postgres 16 local, con las tablas, reglas y cuerpos leídos del catálogo de prod: **336-OK, 56 casos; caen las 16
  mutaciones**, con rollback. Cubre: factura que llegó después del conteo (siete negativos → ninguno), la que llegó esa mañana y se facturó a la noche,
  dos fotos, foto tardía, borrada, pasada a otra factura, de otro local, sin total, con otro monto; dos lugares, conteo sin hora, del día siguiente y corregido
  después; cada compra una sola vez en tres tramos; plata y compras por mes iguales; permisos; candado.
- La 291 sobre la 336: los casos de cuenta pasan. Fallan P10, P12 y R1 (permisos de la base local y cuerpos que ya reemplazó la 304), y no encuentra el
  ancla de las mutaciones que miraban la línea reemplazada. Su lista blanca suma las cuatro claves nuevas. P2 al triple de prod: consumo 198 a 229 ms (antes 192 a 227).
- **P2 de `inv_compras_sincronizar`** (1020 facturas, 5406 líneas con regla, 330 fotos; prod tiene 5298 compras vigentes):

  | | sin la 336 | con la 336 |
  |---|---|---|
  | Local, `336_medir.sh`, 4 vueltas: carga entera | 1,2 a 2,1 s | 1,2 a 2,1 s |
  | Local: repetida, sin nada nuevo | 0,32 a 0,38 s | 0,30 a 0,46 s |
  | Local: cambian 60 reglas | 0,63 a 1,0 s | 0,83 a 0,98 s |
  | Staging (PG 17, transacción descartada): carga entera | 11,1 y 19,1 s | 3,8 y 3,9 s |
  | Staging: repetida | sin medir | 0,79 s |

  Lo de staging sin la 336 fue lo primero que corrió, con la tabla recién creada: no es una mejora, y por eso la comparación válida es la local.
  `inv_llegadas_sincronizar` en staging: 0,60 s el relleno entero (1749 líneas) y 0,14 s sin cambios. En prod, el cruce que lee tarda 0,94 s.
- **Visto de paso, ya pasa sin la 336:** con la tabla recién llenada y sin estadísticas, la repetida saltó de 0,4 a 4–8 s en algunas corridas locales (2 de 30 sin la 336).
  Puede tener que ver con los 7,7 s de prod; no está comprobado.
- **Prod, solo lectura (29-dic), la misma regla escrita como consulta:** 137 facturas y 515 líneas tendrían hora. Productos en negativo: Barra 21 al
  28-dic, de 20 a 14; Barra 14 al 21, 6 y 6; Cocina 14 al 21, de 13 a 14 (la foto se subió después de contar algo que ya estaba: sale con el aviso). De la factura
  de licores, seis de siete dejan el negativo; al séptimo le sobra conteo por otra causa.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('_inv_movimientos_solo_estado', 'inv_stock', 'inv_consumo_real', 'inv_compras_sincronizar') order by 1;
select count(*) filter (where recibido_en is not null) as con_hora, count(*) from public.inv_movimientos where origen = 'fe';   -- antes: 0
-- compras por mes: tienen que dar igual antes, después y después del relleno
select to_char(fecha, 'YYYY-MM') as mes, count(*), md5(string_agg(id::text || cantidad || costo_crc, ',' order by id))
  from public.inv_movimientos where estado = 'vigente' group by 1 order by 1;
-- después: select * from public.inv_llegada_desde;   -- una fila por local con compras, con la fecha del pase
rollback;
```

## Criterios de parada

Guarda que no coincide · `inv_compras_sincronizar` más lenta que antes · cualquier compra por mes distinta (salvo compras nuevas) · más negativos que antes
en el último período sin una marca que lo explique.

## Vuelta atrás

`scripts/sql/336_rollback.sql`, como migración nueva (regla 10): vuelve a los cuerpos de antes y vacía `recibido_en` de las compras de factura.
La app nueva sin la función no avisa ni falla. Solo el relleno: poner otra vez la fecha en `inv_llegada_desde`; la próxima apertura de Compras lo deshace.

## Firma y bitácora

| Fecha y hora (CR) | Quién | Qué | Resultado |
|---|---|---|---|
| | | | |
