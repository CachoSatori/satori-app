# PASE-283 · Club: encargado del negocio, meta grupal del equipo e invitación grupal — CON FIRMA

> **Renumerada de la 281 a la 283** (orden del ledger: #580 = 280 y #581 = 282). **Ronda 2 (verificador independiente,
> BLOQUEA → corregido):** la invitación solo se usa con el **código de canje /k/** vigente del encargado (la base lo exige,
> lo consume y anota los intentos malos) y los integrantes no pueden superar los **pax del pedido**.

> Esquema (4 tablas, 3 columnas, 20 funciones) y plata (la invitación grupal es un descuento en caja de N créditos):
> **firma del dueño con el SHA de cabeza del PR** y Gate verde de ESE SHA. Entra por **merge → Branching** (regla 1);
> nada a mano en prod. Rama `claude/club-encargado-negocio`. Spec: decisiones del dueño del 18-dic (en el cuerpo del PR).

## Qué pasa y qué no

- **Pasa:**
  1. `club_miembro_negocios`: vínculo miembro ↔ negocio ↔ rol con vigencia. Hoy solo `encargado`, **uno vigente por
     negocio** (índice único parcial); un miembro puede ser encargado de varios negocios. Cambiar o quitar cierra el
     vigente (`hasta`, quién, motivo): historial.
  2. `club_config`: `equipo_meta_tarjetas` (10), `invitacion_grupal_vence_dias` (60) y `equipo_meta_desde`
     (2026-12-01). Las dos primeras las cambia el owner (RLS de `club_config`, quedan en `club_config_historial`).
  3. `club_invitaciones_grupales` (una por negocio y mes con la meta cumplida; se **materializa al leer** —ficha, caja,
     portal— para el mes actual y el anterior, nunca antes de `equipo_meta_desde`; la meta y el vencimiento son los
     vigentes en ese momento) y `club_invitacion_usos` (uso en caja: integrantes = créditos, valor del crédito del día,
     pedido/factura del PoS, op idempotente, quién y cuándo; uno vigente; solo el owner deshace con nota).
  4. `club_negocio_beneficios`: el beneficio sorpresa del top 3 que registra el owner (qué, a quién —el encargado
     vigente—, cuándo, puesto); anular con nota.
  5. Funciones: gerencia (owner y manager del local, con `_club_negocio_gerencia` de la 279), owner (top 3, beneficio,
     deshacer uso), caja (owner/manager/cajero del local del miembro) y las públicas `club_portal_encargado` y
     `club_invitacion_codigo_generar` (portón `club_web_ok`, como `club_portal`).
  6. **Antifraude (ronda 2):** `club_invitacion_grupal_usar(…, p_codigo)` exige el código /k/ (6 caracteres, 10 min) del
     encargado, como el canje: candados por actor y miembro, `club_canje_bloqueado` (5 errores = 15 min), código del mismo
     miembro, vigente, sin usar ni reemplazar; el intento malo queda en `club_canje_intentos` y vuelve `{error}`. Al usarlo
     lo consume (`invalidado_en`; `club_invitacion_usos.codigo_canje_id` único) porque el check de `club_codigos_canje` ata
     `usado_en` a un movimiento y la invitación no crea movimiento. El encargado lo genera en su portal con
     `club_invitacion_codigo_generar` (sin exigir saldo; solo con una invitación disponible; mismo tope de 5 por hora y
     reemplaza el código vigente) o con «Canjear» si tiene créditos. Con el pase /r/, el QR /s/ o buscando por nombre la
     caja no muestra la invitación. Integrantes ≤ equipo activo + encargado **y ≤ pax del pedido** (sin pax: error).
- **No pasa:** no reemplaza ninguna función (`club_portal`, `club_portal_datos`, `club_resolver__nucleo`, `club_canje*`,
  `club_ranking_negocios`, `club_negocio_ficha`, `_club_negocio_gerencia`: huellas iguales antes y después, Q1). No cambia
  `club_miembros.negocio_id` ni `club_miembro_roles`. **No escribe `club_movimientos`** (la invitación no toca el saldo
  del encargado) **ni `cash_movements`** (I5). Sin pg_net. Sagrados no.
- **Pendiente antes del primer uso real (backlog):** el **Tablero** («¿El Club deja plata?») y el **reporte mensual** del
  Club todavía **no cuentan** la invitación grupal (vive en `club_invitacion_usos`, no en `club_movimientos`).
- **Tarjetas que cuentan:** `tipo = 'tarjeta'`, `origen = 'app'`, `fecha_visita` en el mes CR, de los miembros cuyo
  `negocio_id` es el negocio (la definición de `club_ranking_negocios`, 279). La carga de noviembre (`origen =
  'migracion'`, 1 816 en prod) no cuenta.

## SHA y huellas

- `supabase/migrations/283_club_encargado_negocio.sql` sha256 `8b6f70677ccb8927de92fdafd883b99d6108a864438cca37b29f093721898860`.
- `scripts/sql/283_rollback.sql` sha256 `d90bf3a10144a7a39348b01ed5d6d709b4e36af9fadbd1086a49ebe454e3ceca`.
- md5(prosrc sin espacios), staging = archivo: ver «Prueba — ronda 2».
- Guarda: se para sin tocar nada si falta la 279 o funciones del Club, si ya está aplicada o si `club_config` ya tiene
  alguna de las 3 columnas.

## Lectura de prod (18-dic, solo lectura, ledger 279)

170 negocios activos · 2 locales con Club · columnas nuevas: no existen · `club_negocios_contacto` (279): sí · tarjetas
de la app del mes en curso por negocio: máximo 3 (ninguno llega a 10) · **mes anterior (noviembre): 1 negocio llegó a
10** → sin el corte `equipo_meta_desde = 2026-12-01` ganaría una invitación retroactiva al primer acceso; con el corte,
**no se crea ninguna invitación al aplicar ni al abrir**.

## Prueba (transacción descartada) — ronda 2

- **Postgres 16 local:** **283-OK, 54 de 54 · 15 mutaciones, todas muerden** (nuevas: D3b sin código / código de otro /
  vencido → la base rechaza y anota; D3c sin pax / integrantes > pax; C3b el portal genera el código; D4 consume el
  código; D9 el código gastado no sirve otra vez · M14 sin código, M15 sin tope de pax).
- **Staging (ledger 283, 18-dic):** prueba de fraude en transacción descartada, como cajero de prueba: sin código →
  «Falta el código…» · con el código del pase /r/ → «Falta el código…» · con un /k/ vigente → uso de 4 créditos ·
  el mismo /k/ otra vez → «Ese código ya se usó o fue reemplazado» · 1 solo uso, 3 intentos anotados. md5 de las
  funciones en staging = archivo: `club_invitacion_grupal_usar` `a0e9f008129a9cc9b3004ebc457cb8c1` ·
  `club_invitacion_codigo_generar` `d7b0464d029ee0cb52405025e14871aa` · `_club_invitaciones_materializar`
  `b125762c0a5cd8eac52c249bd9dc01bf` · `club_portal_encargado` `4824e04783805b1ac392132d657e9a2f` ·
  `club_negocios_top3` `b506dd63d6b634dca5ed980ca00f55b8`.

## Prueba de la ronda 1 (histórica)

`python3 scripts/sql/283_pruebas.py` arma la batería (datos ficticios: locales p283a/p283b; la persona del caso real =
concierge de un grupo de casas + socia + encargada de dos negocios).

- **Postgres 16 local** (base armada con `local_armar_base.sh`): **283-OK, 51 de 51 · 13 mutaciones, todas muerden** ·
  P2 top3 9 ms, ficha 12 ms, caja 10 ms, portal 13 ms · rollback ok.
- **Staging** (conector, ledger 282, `--aplicada` con las huellas de antes): **283-OK, 50 de 50 · 12 mutaciones, todas
  muerden** · P2 top3 19 ms, ficha 28 ms, caja 23 ms, portal 29 ms · rollback ok. Esa corrida fue con la versión sin el
  corte; el corte (columna + `_club_invitaciones_materializar`) se alineó en staging después con el mismo texto (md5 =
  archivo, arriba) y su caso (C9) y su mutación (M13) se corrieron en Postgres 16 local.
- Casos: permisos y RLS (A1–A3; tablas sin políticas ni grants) · elegir encargado por nombre, WhatsApp y 4 dígitos,
  solo del local (B1–B4) · historial al cambiar, dos negocios a la vez sin tocar su negocio/tipo/roles, índice único,
  quitar (B5–B9) · meta 9/10 sin invitación con migración, mes anterior y tarjetas propias de la encargada afuera (C1),
  equipo por nombre de pila (C2), la tarjeta 10 la gana con vencimiento a 60 días (C3), una por mes (C4), mes anterior
  (C6), owner cambia meta / manager no (C7), la ganada no cambia (C8), corte (C9) · caja: tope = equipo activo +
  encargado, sin pedido, QR de otro, otro local (D1–D3), uso de una vez con op idempotente (D4–D5), no toca
  `club_movimientos` (D7), deshacer solo owner (D8–D9), vencida (D10), cambia el encargado → la usa el nuevo (D11) · top 3
  y beneficio solo owner (E1–E6) · aviso por WhatsApp (F1–F2) · portal: una sección por negocio, **nunca datos de
  clientes, teléfonos ni ids** (G1–G4) · lo que no se toca (Q1–Q2).
- **P2:** 60 negocios × 5 empleados × 20 tarjetas (6 000) y la encargada con 22 negocios; meta < 1,5 s cada una. La
  batería corre `analyze` antes de medir (en la transacción las estadísticas no existen; prod las tiene).

## Humo antes y después (prod, solo lectura)

- Antes: ledger 279 (o el que haya) · `to_regclass('public.club_miembro_negocios')` null · columnas de la meta: ninguna.
- Después: ledger con la fila `283 club_encargado_negocio` · 4 tablas con RLS y sin políticas · 19 funciones con los md5 de
  arriba · `select count(*) from club_invitaciones_grupales` = 0 · `club_config` con 10 / 60 / 2026-12-01 en los dos
  locales · huellas de `club_portal`, `club_resolver__nucleo`, `club_canje_aplicar`, `club_ranking_negocios`,
  `club_negocio_ficha` iguales a las de antes.
- Criterio de parada: cualquier huella distinta, una invitación creada al aplicar o el portal (`/api/portal/<token>`)
  respondiendo distinto: se para y se avisa.

## Vuelta atrás

`scripts/sql/283_rollback.sql`: saca las 19 funciones, las 4 tablas y las 3 columnas. **Se para sin tocar nada si hay
usos de invitaciones o beneficios registrados** (plata y registros reales: se corrige con migración nueva). Con la 283 en
el ledger de prod va como migración nueva (regla 10) y un PR que saca el `.sql`; la app y el club-web se revierten con el
merge (el portal sin la ruta `/encargado` no muestra nada).

## Orden

1. Firma del dueño sobre el SHA de cabeza y Gate verde. 2. Humo «antes». 3. Merge (Branching aplica la 283; Pages
despliega app y club-web). 4. Humo «después». 5. Bitácora acá.

## Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué | SHA | Resultado |
|---|---|---|---|---|
| 2026-12-18 | agente | Ronda 1 como 281 en STAGING; después sacada con su rollback (sin usos) y su fila del ledger | — | 281-OK 50/50 (staging) · 51/51 (PG16) |
| 2026-12-18 | agente | 283 aplicada en STAGING (archivo + fila `283 club_encargado_negocio`); md5 = archivo | — | fraude OK · 283-OK 54/54 (PG16) |
