# PASE 331 · Club → Excepciones: la «Tarjeta vieja» se revisa solo cuando tiene algo raro

**Vía:** merge → Branching (única vía de esquema). **Firma:** pendiente, sobre el SHA final. **No aplicada en staging ni en prod.**
**sha256 de `supabase/migrations/331_club_tarjeta_vieja_rara.sql`:** `00dfd9273aa431992fb600f4b576431ff87db81346ad46f3525eebb390180ac5`
**Decisión del dueño (28-dic):** «Tarjeta vieja: se revisan solo las raras (11 de 72)». **Segunda decisión (28-dic):** si la factura tiene un descuento que no es del 10 %, la revisa una persona.
**Orden:** el #661 (su base), después el #664 (**la 315 va antes**) y recién entonces la 331. Con la 331 en el ledger de prod, toda migración
menor que falte (308 a 330, de otros PR) se renumera (R16): conviene que entre **después** de todas.

## Qué pasa y qué no
- Rara, con una sola alcanza: sin factura cerrada · anulada · sin descuento · un descuento que no es del
  10 % · más personas que la mesa · un dato que falta o no se pudo leer.
- Las demás las da por buenas la app, y lo dice. No se guarda nada: se calcula en cada lectura, así que si la factura cambia vuelve a salir.
- Las raras sin revisar salen siempre, aunque sean de antes del «Desde», y cuentan en el número del Inicio.
- El reporte del mes cuenta solo lo de su mes; lo que dio por bueno la app va aparte de «resueltas». Los meses cerrados no cambian.
- **El 10 %** está fijo en el código, no en la configuración del Club: es la banda «Tarjeta de referente» (mig 284) y `beneficioCaja.ts`, lo que la
  caja lee en pantalla. Una prueba exige que el de la base y el de la pantalla sean el mismo. Se mide factura por factura.
- **Tolerancia: ±0,5 puntos** (redondeado da 10). En prod, de las 57 tarjetas cerca del 10 %, 56 dan 10,0 exacto y una 9,7. Lo más cercano que
  queda afuera es 1,2 % y 15 %. Con cero tolerancia, la de 9,7 también se revisaría (14 en vez de 13).
- **Personas:** se suman todas las tarjetas y cupones que comparten el pedido o una factura, de cualquier anfitrión. Hoy en prod ninguna comparte.
- **Mientras falta el cierre de caja no se puede resolver** (24 h como máximo): así una anulación posterior no queda tapada.
- No toca créditos, saldos, movimientos, caja, sagrados ni quién puede resolver. Sin tablas ni datos.

## Antes (prod, solo lectura: `begin read only; … rollback;`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → sin la 331, con la 306.
2. Huellas (md5 de `prosrc`). La migración para sin tocar nada si no coinciden:

| Función | antes | después |
|---|---|---|
| `club_excepciones__nucleo` | `fd10e19fa85c361606123d69eae98a1b` | `056e9a1e9cdd3c4d4ba2fddceaaa6de2` |
| `club_reporte_mes__nucleo` | `4a86dda4b977e7c274dfe5604e453ccb` | `416afed77fc6bff5b5bf326887dffd76` |
| `club_excepcion_resolver__nucleo` | `6e304bb564246797091979fb986145e6` | `8f2a1dbfbe8b50ea814d4bf76c595939` |
| `_club_tarjeta_vieja_estado` | no existe | `a4cb2f99a1d43301b70212f5272393c1` |
| `_club_movimiento_facturas` | no existe | `43f64e59e3806b45aeb2f5ffb4563c01` |

Mira y no cambia: `club_cruce_facturas`, `club_visita_canonica`, `_pos_descuento_pct`, `club_excepciones`, `club_excepciones_abiertas`,
`club_excepcion_segregacion`.

## Medido en prod (28-dic, 17:13 CR, solo lectura, con la misma regla escrita como consulta)

| | Total | Ya resueltas por una persona | Quedan para revisar |
|---|---|---|---|
| Sin descuento | 7 | 2 | 5 |
| Factura anulada | 3 | 0 | 3 |
| El descuento no es del 10 % (0,8 · 1,2 · 15 · 19) | 4 | 1 | 3 |
| Sin factura | 1 | 0 | 1 |
| La mesa no dice cuántas personas había | 1 | 0 | 1 |
| **Raras** | **16** | **3** | **13** |
| Sin nada raro | 56 | 12 | 0 (44 las da por buenas la app) |

De las 13, dos tienen más de 30 días y hoy no se ven.

## Tiempo (Postgres 16 local, 42 753 facturas; `scripts/sql/331_medir.sql`)

| | antes | después |
|---|---|---|
| Número del Inicio, 72 tarjetas | 167–194 ms | 261–322 ms |
| Lista, 72 tarjetas | 159 ms | 271 ms |
| Resolver una, 72 tarjetas | 10 ms | 113 ms |
| Número del Inicio, 600 tarjetas (cerca de un año a este ritmo) | 390–650 ms | 1,3–1,6 s |

En esta máquina suma cerca de 1,5 ms por tarjeta vieja que no resolvió una persona. **En prod cuesta más: de 5 a 11 ms por tarjeta** (medido por
el verificador, solo lectura). Las que da por buenas la app se vuelven a mirar siempre, así que crece con ellas: con unas 600 serían de 3 a 6 s,
**sumados** a lo que ya tarda el Inicio (5,7 s en frío, con corte a los 8 s).

**Hasta cuántas aguanta:** quedan 2,3 s de margen, o sea unas **200 tarjetas** a 11 ms (unas 460 a 5 ms). El 28-dic eran 57. Al ritmo de hoy
(72 en 45 días), las 200 llegan en unos tres meses. Antes de eso hay que dejar de recalcular las viejas que ya dieron bien (pendiente en el PR).

## Condición antes de la firma (staging, P2)
Pendiente. Medir el número del Inicio (`club_excepciones_abiertas`) **en frío**, con la 331 puesta y el volumen de facturas de prod:

1. Con las tarjetas de hoy (72, 57 sin resolver por una persona).
2. Con unas 600 inventadas.

**Criterio:** si con las de hoy pasa de **6,5 s**, no se firma y se arregla antes. La medición con 600 dice cuándo hace falta el arreglo de arriba.

## Después
1. Ledger: una fila `331`. Huellas de «después». «Supabase Preview» en success.
2. Owner o manager → Club → Revisar → «Tarjeta vieja»: unas 13, cada una con su motivo. «Ver resueltas»: las demás, con «la dio por buena la app».
3. Las otras excepciones, el mismo número que antes. El número del Inicio baja.

**Se para si:** una huella no coincide · una tarjeta sin factura cerrada o sin el 10 % figura como buena · cambia otra excepción.

## Vuelta atrás
`scripts/sql/331_rollback.sql` (probada: vuelven las tres huellas de «antes»). No hay datos que deshacer. Con la 331 en el ledger, va como migración
nueva (regla 10). La pantalla nueva anda con la base vieja: muestra las tarjetas como antes, sin motivo.

## Firma y bitácora
Pendiente.
