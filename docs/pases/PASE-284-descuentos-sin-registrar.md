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

- `supabase/migrations/284_pos_descuentos_sin_registrar.sql` sha256 `6f797f81ba9f196e780777301d6d4c419d23cf18b648e90bc12ba3c9760d7c0b`.
- `scripts/sql/284_rollback.sql` sha256 `e4751107f6db66d1bb74a90390ac4f23bac6dd27b905ee7b00b86ecce2892b6d`.
- md5(prosrc sin espacios) de lo que NO se toca, staging 18-dic: `club_cruce_facturas` 01307e25… · `club_cruce_detalle`
  771838f1… · `club_pos_ref` d0d0509c… · `club_puede_ver_local` 9a906c43… · `get_my_role` c396db10…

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
| | Firma del dueño sobre el SHA | |
| | Humo antes / merge / humo después | |
