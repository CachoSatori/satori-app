# Pase a PROD de la mig 317 `pago_ya_resuelto` — SIN FIRMA

⛔ **Plata:** redefine `apply_supplier_credit`, `reemplazar_pago_caja` y `terminar_reemplazo_pago`. Lleva también la **excepción I5**
(ya escribían o borraban en `cash_movements`; siguen con las mismas escrituras). Vía: merge → Branching (regla 1). Sin Edge, secretos, tablas ni datos.
Ejecución: sesión coordinadora. Control: el dueño, sobre el SHA. Fuera de 19 a 22 h.

## Orden
#656 → #669 → este. El número tiene que ser mayor que el último del ledger; las 308 a 316 son de otros PR: si alguna entra después de la 317,
se renumera la que falta (R16). Ninguna de esas toca estas tres funciones (se miraron los archivos el 24-dic; lo confirma la guarda).

**Antes de que la app se actualice (viene del #669): ningún aparato con cambios sin subir.** En cada tablet y teléfono que usa Caja, que no
salga «N operaciones por sincronizar». Un cambio de estado guardado sin señal con la versión anterior sube igual y puede pisar un pagado.

## Qué pasa
- Aplicar saldo a favor a un pago **pagado o rechazado**: la base lo rechaza (`SA317`) y la pantalla dice el motivo. Antes, un rechazado pasaba a
  aprobado y uno pagado consumía saldo.
- Editar en Caja Diaria una transferencia **ya pagada**, o cualquier rechazado: rechaza. Antes quedaba otra vez pendiente. Se corrige volviéndola
  a «Pendiente» en Movimientos.
- «Terminar el cambio» cuando al pago anterior **ya lo pagaron o lo rechazaron**: no borra ni crea nada (`22023`, detalle `SA317`). Antes borraba el
  pagado y dejaba el nuevo pendiente. La pantalla suelta el cambio y ofrece rechazar el nuevo. Con la app anterior también se suelta, con el texto
  genérico de la 241.
- Un saldo a favor **parcial** cambia el `updated_at` del pago: quien lo estaba pagando entero en ese instante recibe el aviso.

## Qué no cambia
Roles, permisos, firmas, montos · aplicar saldo a un pendiente · repetir la misma operación (devuelve lo mismo) · corregir monto, proveedor o
método de un pendiente · editar un pago en efectivo o SINPE, o terminar ese cambio · repetir un cambio ya terminado (`sin_viejo`) · borrar.

## Huellas (`md5(prosrc)`; staging y prod iguales, leídas el 24-dic con ledger 307)
| Función | Antes | Después |
|---|---|---|
| `apply_supplier_credit` | `4ffd-10ab7f8f162ebb219cc10ec8bc88` | `45e7-ffed0a822dbb30fda14ee0807912` |
| `reemplazar_pago_caja` | `605f-6ccf4500e8f13370fc22d90577ea` | `253f-53893e6caee3d090e4ab8fb0d297` |
| `terminar_reemplazo_pago` | `57e2-7d0327e385566da787375b7f67e9` | `22c3-51f63f23ebfaa0528b804144ebc8` |

(El guion no es parte de la huella.) Con cualquier otro cuerpo, la 317 se para sin tocar nada.
sha256 del `.sql`: `a0171423ea1d8a99e20b3d33e2854c3ad4c0cae6637e8acf489c403a98d71d6c`

## Antes y después en prod (solo lectura)
```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       (select string_agg(proname || ' ' || md5(prosrc) || ' ' || proacl::text, E'\n' order by proname) from pg_proc
         where proname in ('apply_supplier_credit', 'reemplazar_pago_caja', 'terminar_reemplazo_pago')) as funciones,
       (select string_agg(status || ' ' || n, ', ' order by status) from (select status, count(*) n from public.cash_movements group by 1) x) as pagos,
       (select count(*) || ' / ' || coalesce(sum(amount_applied), 0) from public.credit_applications where not reversed) as saldos_aplicados;
rollback;
```
Después: ledger 317 con una fila, las huellas de la tabla, los mismos permisos, y pagos y saldos iguales salvo el uso normal.

## Pruebas
- `python3 scripts/sql/317_pruebas.py --psql <base local>`: 63 casos y 26 mutaciones; todas muerden en los casos esperados.
- `scripts/sql/317_concurrencia.sh`: 10 cruces de dos conexiones, con pagar contra terminar en los dos órdenes. Sin la 317 caen el
  primero y el de terminar.
- Staging, transacción descartada: las tres funciones armadas desde la definición viva dan las huellas de «Después»; owner, manager, cajero y
  contador sobre pagado, rechazado, pendiente y efectivo. Ledger 307 y huellas de «Antes» al terminar.
- **P2:** no recorre historial; toca una fila por id. No se midió.

## Se para si
La guarda no coincide · cambian los permisos · un cajero no puede corregir un pago **en efectivo** o una transferencia **pendiente**.

## Vuelta atrás
`scripts/sql/317_rollback.sql` como migración **nueva** (regla 10): devuelve los tres cuerpos byte a byte (casos V1 a V3). No toca datos. La app nueva
anda con la base vieja: frena sola lo que ve ya pagado.

## Queda abierto (fuera de este pase)
`delete_movement_cascade` (el «×») borra en cualquier estado, a propósito: con autorización, motivo y copia en `movement_deletions`. Con una lista
vieja se puede borrar un pago creyendo que seguía pendiente. La lista completa de funciones, con su veredicto, está en el PR #670.

## Firma y bitácora
Pendiente.
