# PASE-336 · Cuándo llegó cada compra: la hora de la foto — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/compras-fecha-llegada`, con las pantallas en el mismo PR. No depende de la 308 a la 335 (de otros PR sin mergear). Si entra
> antes, las que tengan número menor se renumeran (R16): conviene mergearla después de ellas, o avisar.

## Decisiones

- **Del dueño (29-dic):** vale la hora de la foto cuando existe; sin foto, la fecha de la factura, «sin confirmar». La foto es un tope. Nadie suma toques.
- **Tomadas por defecto; el dueño puede cambiarlas:** (1) confirma solo una foto que el cruce da por «conciliada», leída de la foto, por su clave o
  elegida a mano (lista completa abajo); (2) se compara contra la hora en que se contó cada producto (el último de sus lugares; tope, el fin del día siguiente);
  (3) al aplicarla cuenta para facturas emitidas desde ese día: las de antes, con un script y firma aparte; (4) si el conteo cayó
  entre la factura y la foto, se usa la foto y se avisa; (5) una foto anterior al corte de facturas históricas no confirma.

## Qué pasa y qué no

- `inv_llegadas_sincronizar(local)` escribe `inv_movimientos.recibido_en` (vacía hoy en todas las compras de factura). La llaman solas Compras y
  «Consumo»; repetirla no cambia nada. Si otra persona está cargando compras, la app prueba una vez más y, si no puede, lo dice.
- `inv_stock` e `inv_consumo_real` comparan por hora. Sin hora de llegada, o conteo sin hora: por día, como hoy.
- **Al aplicarla no cambia ningún número** (caso A2 de la batería).
- **La plata no se mueve:** costos, avisos, costo de referencia y compras por mes leen `fecha`, que el candado del libro no deja tocar.
  «Comprado sin lugar» y «Se compra y no se cuenta» pasan a leer `fecha` (con la columna vacía daba lo mismo).
- `inv_compras_sincronizar`: el mismo cuerpo. Se le suma un disparador al insertar (busca por índice si la factura ya tiene hora).
- Sin caja (I5), pagos, sagrados, `pg_net` ni cron.

## Con qué se queda una hora confirmada y con qué se pierde

Mirado contra los estados reales de `fe_conciliacion`; cada fila tiene su caso en la batería (H1 a H26).

| Se queda | Se pierde |
|---|---|
| Nota de crédito parcial («montos distintos», o el cruce suelta la foto) o por el total | La foto se borra o se descarta en la Bandeja |
| Segunda foto con la misma clave: manda la más vieja | La foto deja de ser una factura (proforma, otro) |
| Otra foto u otra factura parecida («para revisar») | Su pago pasa a otro proveedor o a otro local |
| El monto leído se corrige y no calza | La toma otra factura, o la factura toma otra foto |
| La factura pasa a otra empresa (sus compras ya no cuentan) | Una persona deshace la unión o descarta la factura |

Una foto que calza con el total de la factura confirma aunque la nota haya llegado antes de la primera vez, si se unió **por la clave o a mano**.
**Límite:** si se unía sola por cédula, monto y fecha, y la nota llegó antes, el cruce ya no dice qué foto era: queda «sin confirmar». En prod hay
dos facturas con nota (44 líneas) sin foto unida; se arreglan eligiendo la foto a mano en el Cruce.

Un período ya contado puede cambiar si la foto llega tarde. La fila lo dice: «no se sumó N: la foto es de después del conteo», «se sumó N con factura del
… o después». **No** dice desde cuándo cambió ni cuánto daba antes: haría falta guardar el número viejo.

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
| `inv_consumo_real` (304) | `b774d2e106729bf7a082d1213d96a714` | `d629a42ea016dbf6e7f2c48e52d8c98f` |
| `inv_compras_sincronizar` (242) | `d7a19b742e90fdfda4e40131eecd4d30` | igual |

## Prueba

- `scripts/sql/336_pruebas.py` en Postgres 16 local, con las tablas, reglas y cuerpos leídos del catálogo de prod: **336-OK, 97 casos; caen las 29
  mutaciones**, con rollback. Cubre: factura que llegó después del conteo (siete negativos → ninguno), la que llegó esa mañana y se facturó a la noche,
  dos fotos, foto tardía, borrada, pasada a otra factura, de otro local, sin total, con otro monto; dos lugares, conteo sin hora, del día siguiente y corregido
  después; con qué se queda y con qué se pierde una hora confirmada; cada compra una sola vez en tres tramos; plata y compras por mes iguales; permisos; candado.
- La 291 sobre la 336: los casos de cuenta pasan. Fallan P10, P12 y R1 (permisos de la base local y cuerpos que ya reemplazó la 304), y no encuentra el
  ancla de las mutaciones que miraban la línea reemplazada. Su lista blanca suma las seis claves nuevas. P2 al triple de prod: consumo 198 a 229 ms (antes 192 a 227).
- **P2 de `inv_compras_sincronizar`** (1020 facturas, 5406 líneas con regla, 330 fotos; prod tiene 5298 compras vigentes):

  | | sin la 336 | con la 336 |
  |---|---|---|
  | Local, `336_medir.sh`, 4 vueltas: carga entera | 1,2 a 2,1 s | 1,2 a 2,1 s |
  | Local: repetida, sin nada nuevo | 0,32 a 0,38 s | 0,30 a 0,46 s |
  | Local: cambian 60 reglas | 0,63 a 1,0 s | 0,83 a 0,98 s |
  | Staging (PG 17, transacción descartada): carga entera | 11,1 y 19,1 s | 3,8 y 3,9 s |
  | Staging: repetida | sin medir | 0,79 s |

  Lo de staging sin la 336 fue lo primero que corrió, con la tabla recién llenada (la segunda tanda también arrancó en 11,2 s): no es una mejora, y por eso la comparación válida es la local.
  `inv_llegadas_sincronizar` en staging, con las reglas de arriba: 0,52 s el relleno entero (1749 líneas) y 0,16 s sin cambios; con una nota de crédito y una segunda foto, 0 cambios; con una foto borrada, solo sus líneas. En prod, el cruce que lee tarda 0,94 s.
- **Visto de paso, ya pasa sin la 336:** con la tabla recién llenada y sin estadísticas, la repetida saltó de 0,4 a 4–8 s en algunas corridas locales (2 de 30 sin la 336).
  Puede tener que ver con los 7,7 s de prod; no está comprobado.
- **Prod, solo lectura (29-dic), la misma regla escrita como consulta:** 138 facturas y 518 líneas tendrían hora. Productos en negativo: Barra 21 al
  28-dic, de 20 a 14; Barra 14 al 21, 6 y 6; Cocina 14 al 21, de 13 a 14. Esa factura de Cocina llegó después de contar (ramen,
  leche de coco, wantán y ostión bajan en ese conteo y suben en el siguiente); el negativo nuevo es de una salsa cuyo número subió sin compra: es duda del conteo. «Se gastó» cambia en las
  tres semanas: está en el LEEME del relleno. De la factura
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
