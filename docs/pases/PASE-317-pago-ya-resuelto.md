# Pase a PROD de la mig 317 `pago_ya_resuelto` — SIN FIRMA

⛔ **Plata:** redefine `apply_supplier_credit` y `reemplazar_pago_caja`. Lleva también la **excepción I5** (las dos ya escribían
`cash_movements`; siguen con las mismas dos escrituras). Vía: merge → Branching (regla 1). Sin Edge, secretos, tablas ni datos.
Ejecución: sesión coordinadora. Control: el dueño, sobre el SHA. Fuera de 19 a 22 h.

## Orden
#656 → #669 → este. El número tiene que ser mayor que el último del ledger; las 308 a 316 son de otros PR: si alguna entra después de la 317,
se renumera la que falta (R16). Ninguna de esas toca estas dos funciones (se miraron los archivos el 24-dic; lo confirma la guarda).

**Antes de que la app se actualice (viene del #669): ningún aparato con cambios sin subir.** En cada tablet y teléfono que usa Caja, que no
salga «N operaciones por sincronizar». Un cambio de estado guardado sin señal con la versión anterior sube igual y puede pisar un pagado.

## Qué pasa
- Aplicar saldo a favor a un pago **pagado o rechazado**: la base lo rechaza (`SA317`) y la pantalla dice el motivo. Antes, un rechazado pasaba a
  aprobado y uno pagado consumía saldo.
- Editar en Caja Diaria una transferencia **ya pagada**, o cualquier rechazado: rechaza. Antes quedaba otra vez pendiente. Se corrige volviéndola
  a «Pendiente» en Movimientos.
- Un saldo a favor **parcial** cambia el `updated_at` del pago: quien lo estaba pagando entero en ese instante recibe el aviso.

## Qué no cambia
Roles, permisos, firmas, montos · aplicar saldo a un pendiente · repetir la misma operación (devuelve lo mismo) · corregir monto, proveedor o
método de un pendiente · editar un pago en efectivo o SINPE · borrar.

## Huellas (`md5(prosrc)`; staging y prod iguales, leídas el 24-dic con ledger 307)
| Función | Antes | Después |
|---|---|---|
| `apply_supplier_credit` | `4ffd-10ab7f8f162ebb219cc10ec8bc88` | `45e7-ffed0a822dbb30fda14ee0807912` |
| `reemplazar_pago_caja` | `605f-6ccf4500e8f13370fc22d90577ea` | `253f-53893e6caee3d090e4ab8fb0d297` |

(El guion no es parte de la huella.) Con cualquier otro cuerpo, la 317 se para sin tocar nada.
sha256 del `.sql`: `bc8dabb14947b6b150ed8731852f69effff7d71797777e40c4957a226361b37b`

## Antes y después en prod (solo lectura)
```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       (select string_agg(proname || ' ' || md5(prosrc) || ' ' || proacl::text, E'\n' order by proname) from pg_proc
         where proname in ('apply_supplier_credit', 'reemplazar_pago_caja')) as funciones,
       (select string_agg(status || ' ' || n, ', ' order by status) from (select status, count(*) n from public.cash_movements group by 1) x) as pagos,
       (select count(*) || ' / ' || coalesce(sum(amount_applied), 0) from public.credit_applications where not reversed) as saldos_aplicados;
rollback;
```
Después: ledger 317 con una fila, las huellas de la tabla, los mismos permisos, y pagos y saldos iguales salvo el uso normal.

## Pruebas
- `python3 scripts/sql/317_pruebas.py --psql <base local>`: 45 casos y 19 mutaciones; todas muerden en los casos esperados.
- `scripts/sql/317_concurrencia.sh`: 6 cruces de dos conexiones. Sin la 317 cae el primero y ahí corta.
- Staging, transacción descartada: las dos funciones armadas desde la definición viva dan las huellas de «Después»; owner, manager, cajero y
  contador sobre pagado, rechazado, pendiente y efectivo. Ledger 307 y huellas de «Antes» al terminar.
- **P2:** no recorre historial; toca una fila por id. No se midió.

## Se para si
La guarda no coincide · cambian los permisos · un cajero no puede corregir un pago **en efectivo** o una transferencia **pendiente**.

## Vuelta atrás
`scripts/sql/317_rollback.sql` como migración **nueva** (regla 10): devuelve los dos cuerpos byte a byte (casos V1 a V3). No toca datos. La app nueva
anda con la base vieja: frena sola lo que ve ya pagado.

## Queda abierto
`terminar_reemplazo_pago` (241) tampoco mira el estado. Si el cambio no pudo ir en un solo paso (sin señal o con cola) y al viejo lo pagan antes de
«Terminar el cambio», borra el pagado y deja el nuevo pendiente. La app lo frena si puede leer la base antes de crear el nuevo; si no, no.

## Firma y bitácora
Pendiente.
