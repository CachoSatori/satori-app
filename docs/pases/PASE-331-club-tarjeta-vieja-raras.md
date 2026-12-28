# PASE 331 · Club → Excepciones: la «Tarjeta vieja» se revisa solo cuando tiene algo raro

**Vía:** merge → Branching (única vía de esquema). **Firma:** pendiente, sobre el SHA final. **No aplicada en staging ni en prod.**
**sha256 de `supabase/migrations/331_club_tarjeta_vieja_rara.sql`:** `a4cbc2792c63530df50f473f046064be3103766e9640aeea0004472ac1307671`
**Decisión del dueño (28-dic):** «Tarjeta vieja: se revisan solo las raras (11 de 72)».
**Orden:** después del #661 (es su base). Con la 331 en el ledger de prod, toda migración menor que falte (308 a 330, de otros PR) se
renumera (R16): conviene que entre **después** de ellas.

## Qué pasa y qué no
- Rara, con una sola alcanza: sin factura cerrada · sin descuento · anulada · más personas que la mesa · un dato que falta o no se pudo leer.
- Las demás las da por buenas la app, y lo dice. No se guarda nada: se calcula en cada lectura, así que si la factura cambia vuelve a salir.
- Las raras sin revisar salen siempre, aunque sean de antes del «Desde», y cuentan en el número del Inicio.
- El reporte del mes cuenta solo lo de su mes; lo que dio por bueno la app va aparte de «resueltas». Los meses cerrados no cambian.
- No toca créditos, saldos, movimientos, caja, sagrados ni quién puede resolver qué. Sin tablas ni datos.

## Antes (prod, solo lectura: `begin read only; … rollback;`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → sin la 331, con la 306.
2. Huellas (md5 de `prosrc`). La migración para sin tocar nada si no coinciden:

| Función | antes | después |
|---|---|---|
| `club_excepciones__nucleo` | `fd10e19fa85c361606123d69eae98a1b` | `6abe32223400a1ab7d4973be8d23d129` |
| `club_reporte_mes__nucleo` | `4a86dda4b977e7c274dfe5604e453ccb` | `416afed77fc6bff5b5bf326887dffd76` |
| `_club_tarjeta_vieja_estado` | no existe | `0dd37fe470e1b2b554b7762e1c8bf875` |

Mira y no cambia: `club_cruce_facturas`, `club_cruce_provisional`, `club_excepciones`, `club_excepciones_abiertas`, `club_excepcion_segregacion`.

## Medido en prod (28-dic, 15:38 CR, solo lectura, con la misma regla escrita como consulta)

| | Total | Ya resueltas por una persona | Quedan para revisar |
|---|---|---|---|
| Sin descuento | 7 | 2 | 5 |
| Factura anulada | 3 | 0 | 3 |
| Sin factura | 1 | 0 | 1 |
| La mesa no dice cuántas personas había | 1 | 0 | 1 |
| **Raras** | **12** | **2** | **10** |
| Sin nada raro | 60 | 13 | 0 (47 las da por buenas la app) |

Las 11 del dueño son las tres primeras filas. La número 12 es la del dato que falta. De las 10, una tiene más de 30 días y hoy no se ve.
Las 60 sin nada raro tienen factura cerrada con descuento (0 sin respaldo).

## Tiempo (Postgres 16 local, 42 753 facturas; `scripts/sql/331_medir.sql`)

| | antes | después |
|---|---|---|
| Número del Inicio, 72 tarjetas | 354–414 ms | 443–514 ms |
| Lista, 72 tarjetas | 366 ms | 436 ms |
| Resolver una, 72 tarjetas | 19 ms | 104 ms |
| Número del Inicio, 2 000 tarjetas (extremo) | 4,0–4,3 s | 5,7–8,6 s |

Suma cerca de 1 ms por tarjeta vieja que nadie revisó, y las que da por buenas la app se vuelven a mirar siempre. Máquina compartida: los
tiempos son orientativos. **Falta la medición en staging** (P2), que se hace antes de pedir la firma.

## Después
1. Ledger: una fila `331`. Huellas de «después». «Supabase Preview» en success.
2. Owner o manager → Club → Revisar → «Tarjeta vieja»: unas 10, cada una con su motivo. «Ver resueltas»: las demás, con «la dio por buena la app».
3. Las otras excepciones, el mismo número que antes. El número del Inicio baja.

**Se para si:** una huella no coincide · una tarjeta sin factura cerrada o sin descuento figura como buena · cambia otra excepción.

## Vuelta atrás
`scripts/sql/331_rollback.sql` (probada: vuelven las dos huellas de «antes»). No hay datos que deshacer. Con la 331 en el ledger, va como migración
nueva (regla 10). La pantalla nueva anda con la base vieja: muestra las tarjetas como antes, sin motivo.

## Firma y bitácora
Pendiente.
