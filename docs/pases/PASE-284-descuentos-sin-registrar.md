# PASE-284 · Descuentos del PoS sin registrar + descuento de empleado con QR — CON FIRMA

> Esquema (2 tablas y funciones nuevas) y control de plata (descuentos): **firma del dueño con el SHA de cabeza del PR** y
> Gate verde de ESE SHA. Entra por **merge → Branching** (regla 1); nada a mano en prod. Rama `claude/descuentos-sin-registrar`.
> Decisiones del dueño del 18-dic: (1) aviso en Caja antes de cerrar el turno, que NO frena el cierre ni cambia su lógica ni sus
> números; (2) el 30 % de empleado se registra con un QR propio del empleado; reporte por mes y persona para owner y manager;
> el empleado ve solo lo suyo.

## Qué pasa y qué no

- **Pasa (todo nuevo, nada reemplazado):**
  - Tablas `empleado_qr` (token hex 32 propio, revocable, uno vigente por empleado; RLS sin políticas ni grants) y
    `pos_descuento_usos` (solo inserción por trigger; empleado o Club anotado SIN créditos, contra un ticket o un `pos_ref`;
    un ticket, un registro; lectura: owner, manager de su local, el empleado lo suyo).
  - Lectura `pos_descuentos_cruce` / `pos_descuentos_resumen`: % = descuento / (total − servicio − IVA + descuento) (la
    fórmula de la medición del 18-dic); bandas por % redondeado 8–12 → 10, 13–17 → 15, 28–32 → 30, resto «otro». Registrado
    = cruce exacto (`club_cruce_facturas` del `pos_ref` o `ticket_id`) o misma mesa (área+mesa) y misma jornada (día CR de
    la hora − 5 h), **por tipo**: 10 ← tarjeta de referente (o visita de socio al 10 %), 15 ← visita de socio al 15 %, 30 ←
    empleado, 10/15 ← anotado desde el aviso, «otro» ← cualquiera.
  - Escritura por funciones: `pos_descuento_empleado_registrar` (QR o lista con nota; nadie registra su propio descuento;
    cajero: hoy y ayer; gerencia: 35 jornadas), `pos_descuento_club_anotar`, `empleado_qr_mio/renovar/gerencia/leer`.
  - Reportes: `pos_descuento_empleado_reporte/detalle` (owner y manager del local), `pos_descuento_mios` (el empleado).
- **No pasa:** no reemplaza ninguna función; lee `club_cruce_facturas` y `club_pos_ref` sin tocarlas (huellas iguales antes y
  después en la batería). No escribe `cash_movements` (I5), cierres, `club_movimientos`, `club_visitas_socio` ni saldos; no
  toca sagrados ni la lógica de cierres. Sin pg_net.

## SHA y huellas

- `supabase/migrations/284_pos_descuentos_sin_registrar.sql` sha256 `07ccb85cb6671ee71c2c2840c34482fe542ae82c6b1a4516c6a4de73a2db00df`.
- `scripts/sql/284_rollback.sql` sha256 `f6eee0cfbfc116774e10b0ce7be6d4d98802f44da99eaaa3b85da6869662f9b0`.
- md5(prosrc sin espacios) de lo que NO se toca, staging 18-dic: `club_cruce_facturas` 01307e25… · `club_cruce_detalle`
  771838f1… · `club_pos_ref` d0d0509c… · `club_puede_ver_local` 9a906c43… · `get_my_role` c396db10…

## Ronda 2 del verificador (18-dic)

1. **Un pedido, un registro:** columna `pos_clave` ('f:<factura>' / 'p:<pedido>@<apertura>') con índice único por local;
   la factura elegida en el escáner se guarda con su `ticket_id`; `_pos_descuento_ya_registrado` mira también los pedidos
   escaneados que cruzan con el ticket; carrera entre aparatos → `unique_violation` → «ya tiene un descuento registrado».
2. El empleado ya no lee la tabla (sale la rama de la política; sale `_pos_mis_empleados`): solo `pos_descuento_mios`.
3. `pos_descuento_club_anotar` corre el cruce antes de insertar: «Ese pedido ya está registrado en el Club».
4. Banda 30: solo el cruce exacto (la regla de mesa no vale para registros de empleado).
5. `empleado_qr_gerencia(estado|renovar|anular)` nunca devuelve el token; sin QR, owner/manager registran «vía gerencia»
   (nota obligatoria) y el reporte lo cuenta aparte (`por_gerencia`).
6. Pantalla: `?vista=descuentos` abre la pestaña aunque el perfil cargue después del primer render.

Batería: **47 de 47, 16 mutaciones que muerden** (Postgres 16 local; nuevas H1–H6, C6, M13–M16). Staging: la 284 se
volvió a aplicar entera (rollback de la versión anterior sin datos reales: 0 usos, 2 QR de usuarios de prueba borrados;
fila del ledger otra vez) y las 25 funciones dan el md5 del archivo. **Duplicado repetido en staging** (transacción
descartada): escáner con la factura → registra; escáner otra vez con otro QR → «ya tiene un descuento registrado»; aviso
sobre ese ticket → igual; **1 registro**, con `ticket_id`.

## Ronda 3 del verificador (18-dic)

- **El pedido escaneado y su factura en «R»:** `club_cruce_facturas` solo cruza facturas en «C» y durante el turno quedan
  en «R» (en prod, últimas 20 h: 2 en «R», 3 en «C»). El registro guarda `pos_pedido` y `pos_abierto_en`, y la nueva
  `_pos_descuento_facturas_del_pedido` cruza por número de pedido + apertura (±2 s) en «C» o «R». La usan
  `_pos_descuento_ya_registrado`, el cruce del aviso y el reporte. **`club_cruce_facturas` no se toca** (la usan las
  funciones del Club).
- **Dos aparatos a la vez:** un candado por local para todos los caminos (aviso, escáner por pedido y por factura, anotar).
  `scripts/sql/284_concurrencia.sh` (Postgres 16 local, dos sesiones reales): escáner por pedido con la transacción
  abierta 3 s + aviso sobre su factura en «R» 1 s después → **1 registro**, el segundo dice «ya tiene»; con `--mutar` (el
  candado viejo, por ticket) → **2 registros** (la prueba muerde).
- Batería: **49 de 49, 18 mutaciones** (H7 pedido abierto → factura en «R»: aviso y escáner por factura no registran y el
  aviso no la muestra; H8 el reporte liga monto y mesa; M17 «solo C» y M18 el aviso sin el cruce por pedido, muerden).
- Staging: tabla rehecha (vacía) con las 2 columnas nuevas y 6 funciones; las 26 funciones = md5 del archivo. Caso
  repetido en staging (transacción descartada): escáner por pedido 777 → registra; la factura entra en «R»; aviso → «ya
  tiene»; escáner por factura → «ya tiene»; **1 registro** y el aviso la da por registrada.

## Ronda 4 del verificador (18-dic)

- **Cuenta dividida sin número de pedido en «R»** (en prod ~231 de ~1 180 facturas de 30 días no traen pedido):
  `_pos_descuento_facturas_del_pedido` suma las divididas con la regla de `club_cruce_detalle` (sin pedido, misma área y
  mesa que la principal, desde la apertura hasta la principal + 30 min, sin las ambiguas: las que caen también en la
  ventana de otro pedido de esa mesa), en «C» o «R». `_pos_descuento_ya_registrado` ya no exige el número de pedido en el
  ticket (la dividida no lo trae). `club_cruce_detalle` y `club_cruce_facturas` sin tocar.
- Batería **51 de 51, 20 mutaciones**: H9 (pedido escaneado → principal y dividida en «R»: el aviso no la muestra y no deja
  registrar; 1 registro), H10 (dividida ambigua entre dos pedidos de la mesa: no se marca), M19 (sin divididas) y M20
  (marca las ambiguas) muerden. Concurrencia: igual (1 registro; con `--mutar`, 2).
- Staging: 2 funciones; las 26 = md5 del archivo. Caso repetido en staging (transacción descartada): pedido 777 escaneado;
  principal y dividida sin pedido en «R»; aviso sobre la dividida → «ya tiene»; escáner por esa factura → «ya tiene»;
  **1 registro**; el aviso tiene **0** pendientes.

## Lectura de prod (18-dic ~17:00 CR, solo lectura, ledger 279)

Cruce de la 284 corrido en SQL de solo lectura (mismo cuerpo, sin la tabla nueva), Santa Teresa, jornadas 16-nov a 17-dic:

| Tipo | Facturas | Sin registrar | Con registro exacto | Por mesa y jornada |
|---|---|---|---|---|
| 10 % tarjeta de referente | 82 | 36 | 40 | 6 |
| 15 % Local Club | 84 | 71 | 13 | 0 |
| 30 % empleado | 30 | 30 | 0 | 0 |
| otro | 6 | 3 | 3 | 0 |

La medición del coordinador (solo misma mesa y día) daba 31 y 11 registradas en 10 y 15 %: el cruce exacto suma las
cuentas divididas y las de otra mesa del mismo pedido. Jornadas 17 y 18-dic (hasta ~17:00): **1 sin registrar (30 %)**.
Tiempo del cruce de 32 jornadas en prod: < 1 s.

## Prueba en staging

- Batería `scripts/sql/284_pruebas.sql` (`python3 scripts/sql/284_pruebas.py`): Postgres 16 local (HASTA=283 +
  `284_preludio_local.sql`) y staging con la 284 aplicada (`--aplicada` con las huellas de arriba): **284-OK, 40 de 40,
  12 mutaciones, todas muerden**, P2 (6 000 tickets / 214 con descuento en 31 jornadas, 140 tarjetas): cruce del mes 437 ms,
  del día 11 ms, reporte 2 ms · vuelta atrás con datos: saca las funciones y conserva las tablas.
- G1: md5 de `cash_movements`, `cash_sessions`, `cash_cierres_dia`, `club_movimientos`, `club_visitas_socio`,
  `club_saldos` iguales antes y después de registrar (el aviso no cambia ningún número del cierre).
- Staging aplicado el 18-dic 17:09 CR (archivo tal cual, sin comentarios fuera de los cuerpos) + fila del ledger 284. A las
  ~17:35 se agregó en 6 funciones el chequeo de local explícito que pide `supabase/club_local_manager.test.ts` (mismo
  resultado: los ayudantes ya lo hacían); staging se alineó y las 25 funciones dan el mismo md5(prosrc) que el repo. La
  batería completa en staging corrió sobre el cuerpo anterior; sobre el final corrió en Postgres 16 local (40 de 40, 12
  mutaciones).

## Humo (antes y después del merge)

Ledger 279 → (las que entren antes) → 284 · `select count(*) from cash_movements` y `club_movimientos` iguales · el cruce
del mes da los mismos números de la tabla de arriba (más los nuevos del día) · `pos_descuento_usos` vacía.

## Criterios de parada

Branching no queda «All migrations are up to date» · cambia algún conteo de caja o del Club · el cruce falla para owner.

## Vuelta atrás

`scripts/sql/284_rollback.sql` (como migración nueva si la 284 ya está en el ledger; regla 10: el `.sql` se queda). Saca
las funciones; las tablas se borran solo si están vacías (con datos se conservan como auditoría). App: revert del merge.

## Orden

1. Firma del dueño con el SHA de cabeza. 2. Humo «antes». 3. Merge → Branching aplica la 284. 4. Humo «después».
5. Primer turno: el cajero ve el aviso en «Caja Diaria»; owner/manager imprimen el QR de quienes no tienen usuario
   (Caja → Descuentos).

## Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| 2026-12-18 17:09 | Staging: 284 aplicada + fila del ledger; batería 284-OK | agente |
| 2026-12-18 ~17:35 | Staging: chequeo de local explícito en 6 funciones (md5 = repo) | agente |
| 2026-12-18 ronda 2 | Staging: 284 reaplicada entera (md5 = archivo); duplicado repetido: 1 registro | agente |
| 2026-12-18 ronda 4 | Staging: 2 funciones (md5 = archivo); dividida sin pedido en «R»: 1 registro, aviso 0 pendientes | agente |
| 2026-12-18 ronda 3 | Staging: tabla + 6 funciones (md5 = archivo, 26 funciones); pedido → factura en «R»: 1 registro | agente |
| | Firma del dueño sobre el SHA | |
| | Humo antes / merge / humo después | |
