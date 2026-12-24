# PASE-315 · Club → Resultados: la gente y la plata de las mismas mesas, con las tarjetas — CON FIRMA

> Esquema (una función interna nueva y dos que se reemplazan): **firma del dueño con el SHA de cabeza del PR** y Gate verde de ESE
> SHA. Entra por **merge → Branching** (regla 1); nada a mano en prod. Rama `claude/club-tarjetas-en-tablero`, sobre el #661.

## Qué pasa y qué no
- **Pasa:** `club_tablero_mes` cuenta también las mesas que llegaron con tarjeta y devuelve `mesas` (gente y plata de las mismas
  facturas, por quién las trajo, y lo que quedó sin medir); los canjes de la carga inicial salen del costo;
  `club_invitaciones_grupales_mes` usa el mismo cruce para no contar dos veces. Los meses ya vistos **cambian en pantalla**: el PR
  dice cuánto, en porcentaje.
- **No pasa:** ningún dato, saldo, crédito, movimiento, cierre ni `cash_movements` (I5). Permisos, local estricto y rastro iguales.
  Sin pg_net, sin Edge, sin sagrados.

## Orden
1. **Después del #661** (la app de este PR es la de esa rama). Los dos el mismo día, este apenas termina el otro.
2. **Número:** la 308 a la 314 son de otros PR. Si este entra antes que alguna, esa se renumera (R16); lo normal es que vaya último.
3. **El merge no es atómico, y la app no cambia sola:** cada persona sigue con la versión que tiene abierta hasta tocar «Actualizar» (lección f).
   - App nueva con la base vieja (minutos): «Resultados» dice «La plata no se pudo leer» y la gente anotada. Ningún número equivocado.
   - App del #661 con la base nueva (hasta que toque «Actualizar»): su plata **ya suma las tarjetas**, pero el texto dice que no están. Por
     eso los dos PR van el mismo día y se avisa a owner, manager y contador que actualicen.

## Medición (P2)
Prod, solo lectura, 24-dic; en caliente. Volumen: 42.591 facturas y 239.955 líneas; 45 y 49 filas de registros en los dos meses.

| Mes | Antes | Con la 315 |
|---|---|---|
| Diciembre | 275–291 ms | 171 ms |
| Noviembre | 39–41 ms | 200 ms (antes tenía 0 facturas del Club y no calculaba nada) |

En staging (mismo volumen, 10 tarjetas), octubre, noviembre y diciembre: igual o menos que antes. Meta: que ninguno pase de lo que tardaba
diciembre. El tope de la base es de 8 s. Usa el índice por fecha: no crece con los años, crece con lo registrado en el mes.

## Huellas
- `supabase/migrations/315_club_tablero_tarjetas.sql` sha256 `6fb48aa6b6532ff4cc448c06756f7354402b7e2cd810cbc6462cb3e3e273a28e`.
- md5(prosrc) antes → después: `club_tablero_mes` `bfd74779a45b22ee56958c43be50fdc4` → `df868365159ddcc0d5171c24a6519014` ·
  `club_invitaciones_grupales_mes` `f076c373bb24d57c82de0536425c93b1` → `87ea596d9dc9202284df5808edcce4fb`.
- Guarda: se para sin tocar nada si la 315 ya está en el ledger, si la función interna ya existe, si falta el cruce o la 306, o si
  alguna de las dos no es la de hoy. Al final verifica huellas, `security definer`, `search_path` y permisos.

## Lecturas previas en prod (solo lectura)
`begin read only; select (select max(version) from supabase_migrations.schema_migrations), (select json_object_agg(proname, md5(prosrc))
from pg_proc where proname in ('club_tablero_mes', 'club_invitaciones_grupales_mes')); rollback;` → las huellas de «antes». El 24-dic:
ledger 307, iguales en prod y staging.

## Humo después
Ledger con una fila 315 · huellas de «después» · `_club_registros_facturas` sin permiso para `authenticated` ni `anon` · el dueño abre
Club → Resultados en noviembre y diciembre: la frase trae gente y plata, y los orígenes suman «Lo cobrado».

## Criterios de parada
La guarda corta, el check «Supabase Preview» no da success, o el total de «De dónde vino la gente» no coincide con «venta respaldada cobrada»
del detalle.

## Vuelta atrás
`scripts/sql/315_rollback.sql` (como migración nueva: regla 10). Vuelven los dos cuerpos anteriores, exactos. Probada: batería, casos F1 y F2.
La app con la base revertida cae en el caso del punto 3 del orden; para ver la plata de antes hay que revertir también la app.

## Firma y bitácora
| Qué | Quién | Fecha y hora (−06:00) |
|---|---|---|
| Firma sobre el SHA | | |
| Merge | | |
| Humo después | | |
