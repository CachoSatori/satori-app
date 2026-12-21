# PASE-303 · Confirmar un pago no descruza la factura de su foto (solo si no hay duda) — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/confirmar-no-descruza-foto` sobre `main` `2c05db89` (ledger de prod 301). Sigue al PASE-300 §7.
> **Segunda versión.** La primera (`e31d0006`) respetaba cualquier foto sin pago vivo: con un proveedor de monto fijo perdía o duplicaba compras.
> **R16:** la 302 es del #613. Si esta entra antes, la 302 se renumera. La 302 no toca `fe_conciliacion` (21-dic).

## 1. Qué pasa y qué no

- **El problema:** rechazan un pago con foto y lo cargan de nuevo sin ella. La factura electrónica está cruzada con esa foto. Al tocar
  «Confirmar», la factura suelta la foto y el inventario cuenta la compra dos veces: por la factura y por la foto.
- **La regla:** la factura unida a su pago conserva la foto **solo si** todo esto se cumple:
  1. la foto no tiene un pago vivo y ya estaba cuando se unió el pago;
  2. calza exacta: ₡1 o menos (0,01 en otra moneda) y a 3 días o menos;
  3. ninguna otra factura calza con esa foto (tampoco una ya pagada) ni otra foto con esa factura.
- **Con competencia o duda, la salida es la de hoy, idéntica:** la foto queda suelta y se decide a mano.
- Vale para lo que une una persona (264, 207, 211) y el pendiente de un servicio (272). Lo que une sola la app (300) queda igual que antes.
- **No cambia** tablas, datos, `cash_movements` (I5), sagrados, Edge ni permisos.

### Qué queda como hoy (no lo arregla)

- **Monto fijo con dos o más facturas que calzan con la misma foto.** Mientras nadie decida, la compra de la foto se cuenta de más. A mano
  («Es esta recepción» o «Elegir una recepción sin FE…») queda una por factura. La factura ya unida a su pago aparece en «Para decidir» recién
  cuando vence su ventana (30 días si el proveedor no tiene otra); antes está en la lista general, sin el botón.
- **La foto que llega después de confirmar**, ₡2 o más, o 4 días o más.
- **Un costo nuevo, chico:** si la foto era de OTRA compra igual cuya factura todavía no llegó, falta esa compra hasta que llega. Antes de
  confirmar ya pasaba; con la 273, confirmar la devolvía.

### Los otros caminos por los que se descruza una factura (no se tocan)

| Camino | Qué pasa |
|---|---|
| Llega otra factura o foto que calza | La pareja deja de ser única: «? Para revisar», o la foto pasa a la que no tiene pago |
| Llega una nota de crédito | Cambia el total esperado: si la foto ya no calza, se suelta |
| Rechazan un pago ya unido a mano y cargan otro con foto | La unión con el pago rechazado sigue vigente y excluye la foto del pago nuevo (reproducido en local). Hay que deshacerla a mano |
| Descartan la foto, cambian su proveedor o su total, o reclasifican la factura | Deja de calzar |

## 2. Huellas (md5 de `prosrc` sin espacios)

`fe_conciliacion(text,integer)`: antes `7d8d2d4acc86b578799a6570f55d6263` (la de la 273) · después `0786ffba0458c2f1c1348c44318e184f`.

La 274, la 288 y la 300 exigen el md5 de antes **solo en su guarda, al aplicarse**: ya están en el ledger y no vuelven a correr. Las que sí
cambian: la vuelta atrás de la 273 y volver a aplicar la 300 o una copia de la 274 o la 288, que piden primero la vuelta atrás de la 303 o el
md5 nuevo.

## 3. Lecturas (prod, solo lectura, JWT de un owner)

```sql
begin read only;
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'owner' and is_active limit 1),
                                                          'role', 'authenticated')::text, true);
with j as materialized (select public.fe_conciliacion(null, 120) as j),
c as (select x, (x ->> 'id')::uuid as id from j, jsonb_array_elements(j.j -> 'comprobantes') x
       where x ->> 'tipo' in ('factura', 'tiquete', 'factura_compra') and coalesce(x ->> 'metodo', '') not in ('clave', 'manual')
         and x ->> 'estado' not in ('excluida', 'rechazada_hacienda', 'anulada_nc', 'descartada')),
r as (select x, d.created_at, d.linked_movement_id as mov from j, jsonb_array_elements(j.j -> 'recepciones') x join public.documents d on d.id = (x ->> 'document_id')::uuid),
a as (select c.id, c.x ->> 'pago_via' as via, c.x ->> 'document_id' is not distinct from r.x ->> 'document_id' as cruzada, r.created_at, r.mov,
             r.mov is null or r.x ->> 'pago_estado' = 'rechazado' as sin_pago,
             abs((r.x ->> 'total')::numeric - (c.x ->> 'esperado')::numeric) <= case when c.x ->> 'moneda' = 'CRC' then 1 else 0.01 end
               and abs((r.x ->> 'fecha')::date - (c.x ->> 'fecha_emision')::date) <= 3 as exacta,
             count(*) over (partition by c.id) as fotos, count(*) over (partition by r.x ->> 'document_id', r.x ->> 'indice') as facturas
        from c join r on regexp_replace(c.x ->> 'emisor_cedula', '\D', '', 'g') = r.x ->> 'cedula' and c.x ->> 'moneda' = r.x ->> 'moneda'
         and (r.x ->> 'location_id' is null or r.x ->> 'location_id' = c.x ->> 'location_id')
         and abs((r.x ->> 'total')::numeric - (c.x ->> 'esperado')::numeric) <= (c.x ->> 'margen')::numeric
         and (r.x ->> 'fecha')::date between (c.x ->> 'fecha_emision')::date - 15 and (c.x ->> 'vence')::date)
select count(distinct a.id) filter (where a.sin_pago) as con_pago_y_foto_sin_pago,
       count(distinct a.id) filter (where a.sin_pago and a.exacta and a.fotos = 1 and a.facturas = 1 and a.created_at <= g.confirmado_en) as las_respeta_la_regla,
       count(distinct a.id) filter (where a.sin_pago and a.cruzada) as cruzadas_hoy
  from a join public.fe_pago_grupos g on g.vigente and g.comprobante_id = a.id and g.cash_movement_id is distinct from a.mov
   and g.origen is distinct from 'exacta_auto' where a.via = 'grupo';
rollback;
```

La ventana de antes va fija en 15 días (la de fábrica). El dato de que hoy hay 0 casos lo pasó la sesión coordinadora; esta rama no leyó prod.

## 4. Pruebas (Postgres 16 local, archivos reales)

- `303_pruebas.py`: **«303-OK · pasaron 39 de 39»**. Cruce e inventario de verdad antes de unir, unida y deshecha: dos tipos de foto, pago de tres
  facturas, servicio, ₡1 y ₡2, 3 y 4 días, notas de crédito, deshacer y volver a confirmar, foto antes y después, monto fijo. 9 mutaciones.
- **Monto fijo, todos los órdenes** (2 facturas con 1 y con 2 fotos, 3 facturas con 1 foto): 1.500 órdenes. Con competencia, cada paso es idéntico a
  la 273; al terminar ninguna compra se pierde; con la decisión a mano, una por factura.
- `303_pruebas.py --bateria-300`: los 50 casos de la 300, iguales con la 303 encima.
- `303_comparar.py`: 1.451 facturas, 1.820 pagos, 1.068 fotos, dos locales, dólares, notas y claves. Cambian exactamente las parejas que da un
  cálculo aparte, y nada más. Lo que une, suelta y avisa la 300, idéntico. Repetido con 12 siembras más.
- `303_concurrencia.py`: 6 casos de dos personas a la vez.
- **P2 (local):** ~260 ms antes y después. **Falta medirlo en staging antes de la firma** (ahí, `303_pruebas.py --corta`).

## 5. Humo y criterios de parada

- Antes: huella del §2 y la consulta del §3. Después: ledger 303 con una fila, huella nueva, «Supabase Preview» en success, `anon` sin EXECUTE, y
  `cruzadas_hoy` igual a `las_respeta_la_regla`.
- **Parar** si la huella de antes no calza, si cambia algún pago o si Pendientes tarda más que antes.

## 6. Vuelta atrás

`scripts/sql/303_rollback.sql` como migración nueva (regla 10): devuelve la función de la 273. No hay datos que deshacer; vuelve el problema.

## Firma y bitácora

Pendiente.
