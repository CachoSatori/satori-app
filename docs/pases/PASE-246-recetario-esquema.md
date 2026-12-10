# Pase a PROD de la mig 246 (Recetas R2: esquema del Recetario) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema y permisos (siete tablas nuevas, RLS, funciones SECURITY DEFINER, disparadores y un
bucket privado de Storage). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR #510.

Formato de `PASE-245`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/recetas-r2-esquema` sobre `main` `17ea172`. Responsables: ejecución = sesión
coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente de esquema
y permisos). Validación física: no (sin pantallas; la pantalla del Recetario es R4 y trae su validación).
Orden con otros PR: ninguna dependencia de la 244 ni de la 245 (ayudante de locales propio). Si otra migración entra antes
a prod con número mayor, se renumera la 246 antes del merge (regla 3 de numeración).

## 1. Qué pasa y qué no

**Pasa:**
- Tablas nuevas, vacías: `inv_recetas` (tipo `plato` · `preparacion` · `reventa`), `inv_receta_categorias`,
  `inv_receta_versiones`, `inv_receta_lineas`, `inv_receta_insumos` (glosario común a la marca, D-XML-1),
  `inv_receta_local` y `inv_receta_insumo_cambios` (registro de cambios del glosario, solo inserta). **Ninguna columna
  de plata.**
- Disparadores: versión publicada inmutable (update, delete y líneas), sin truncate; unidad de la línea compatible con la
  base del insumo; insumo usado por una ficha publicada no cambia de unidad base (sus alérgenos sí, con registro).
- Funciones de escritura SECURITY DEFINER con `search_path` fijo y rol adentro: `recetario_version_guardar`,
  `recetario_version_publicar`, `recetario_borrador_descartar`, `recetario_receta_guardar`, `recetario_insumo_guardar`,
  `recetario_categoria_guardar`, `recetario_local_activar`. `anon`: ninguna. `authenticated`: ningún insert, update ni
  delete directo en las tablas.
- RLS de lectura: owner y contador todo; manager la base y su local (borradores incluidos); cocina (cocina y sushi),
  barman y barback (barra) solo versiones publicadas de recetas activas en su local; el resto, nada. Sin local asignado:
  nada (D-G28-3).
- Bucket `recetario-fotos` privado (2 MB, webp/jpeg/png) con tres políticas en `storage.objects` (leer, subir, borrar).

**No pasa:** ningún pago, cierre, propina ni sagrado; I5: no escribe `cash_movements`; no toca `recipes`,
`recipe_ingredients`, `ingredients`, `inv_productos`, `inv_movimientos`, `mis_locales` / `puede_ver_local` (091) ni
ninguna función o política existente. Sin `pg_net`: nada sale a internet desde la base. No carga datos (la importación es
R3, con su propia firma).

**Qué ve el personal:** nada (sin pantallas).

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/246_recetario_esquema.sql`: anotar al firmar
  (`git hash-object`, 12 caracteres).
- Huella de los cuerpos de las funciones (`md5(string_agg(proname || md5(prosrc), ',' order by proname))` sobre
  `^_?recetario_`): `155622f8…` (ronda 2; igual en staging después de aplicar y en Postgres local).
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en prod (solo lectura, 10-dic)

| Dato | Valor |
|---|---|
| Ledger · fila 246 | 245 · 0 |
| Tablas `inv_receta*` · funciones `recetario_*` · políticas · bucket `recetario-fotos` | 0 · 0 · 0 · 0 |
| Locales | 2 |
| Tablas viejas: `recipes` · `recipe_ingredients` · `ingredients` (no se tocan) | 2 · 0 · 47 |
| Perfiles activos de cocina · barman/barback (los que leerán fichas) · sin local entre ellos | 0 · 1 · 0 |

**P2** (staging, transacción descartada, 300 recetas · 3000 líneas · 200 insumos ficticios): lectura completa del
recetario como cocina 74 ms, como owner 17 ms, guardar 9 ms, publicar 3 ms (meta < 1000 / < 500 ms). La primera versión
leía en 2306 ms (locales calculados por fila); la corrección pasó los locales a una sola evaluación por consulta.

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector): la 246 aplicada sobre el ledger 245. Batería `scripts/sql/246_pruebas.sql`
  (`--armar --conector --ya-aplicada`, transacción que aborta siempre, datos ficticios) → 28/28 con la vuelta atrás.
  Ronda 2 (10-dic, 16:58 CR): rollback de la 246 anterior + fila 246 borrada (solo staging) + 246 nueva, en una
  transacción; huella de funciones igual a la local. Mutaciones en staging (`scripts/sql/246_mutaciones_staging.sql`):
  update de una publicada, `anon` que lee, línea con insumo y sub-receta, personal que escribe directo, línea en ml de un
  insumo en g, cambio de unidad base de un insumo en uso → las seis muerden.
- **Local** (Postgres 16 con `local_armar_base.sh` HASTA=243): `python3 scripts/sql/246_pruebas.py --local "<local>"
  --semilla-local` → 28/28; `--mutar todas` → 20/20 mutaciones muerden.
- **Contrato** `src/modules/recetario/esquema246.test.ts` (Gate): unidades SQL = R1 (oz de receta 30 ml), check de la
  línea y del rinde, sin columnas de plata.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                         -- antes 245 · después 246
       (select count(*) from supabase_migrations.schema_migrations where version = '246') as fila_246,        -- antes 0 · después 1 (con su name)
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
          and relname like 'inv_receta%') as tablas,                                                       -- antes 0 · después 7
       (select count(*) from pg_proc where proname ~ '^_?recetario_') as funciones,                         -- antes 0 · después las del repo
       (select md5(string_agg(proname || md5(prosrc), ',' order by proname)) from pg_proc
          where proname ~ '^_?recetario_') as huella,                                                      -- después = la del repo
       (select count(*) from pg_policies where policyname like 'inv_receta%' or policyname like 'recetario_fotos%') as politicas, -- antes 0 · después 10
       (select count(*) from storage.buckets where id = 'recetario-fotos' and not public) as bucket,       -- antes 0 · después 1
       (select count(*) from public.recipes) + (select count(*) from public.ingredients) as viejas,        -- antes = después
       has_table_privilege('anon', 'public.inv_recetas', 'select') as anon_lee;                            -- después false
rollback;
```

Las líneas de `huella` y `anon_lee` dan null o error antes del merge (no hay objetos): correr el «antes» sin ellas.

## 6. Criterios de parada

- La guarda de la 246 frena (objetos ya existentes con otra forma): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 246 con su `name`.
- `huella` distinta de la del repo, `anon_lee` true, o cambia el conteo de las tablas viejas.

## 7. Vuelta atrás

`scripts/sql/246_rollback.sql` (una transacción): saca políticas, disparadores y funciones; las tablas se borran solo si
están **todas vacías** (si hay recetas, insumos o cambios cargados por personas, se quedan sin funciones ni políticas, con
RLS: nadie las lee). El bucket no se borra por SQL (`storage.protect_delete`): queda privado y sin políticas; si hace
falta, se borra vacío desde Storage.
**Fila 246 del ledger en prod: nunca se borra ni se marca `reverted`** (regla 10). Con la 246 en el ledger, su `.sql` se
queda en `main` y la vuelta atrás entra como migración nueva (siguiente número libre) con el cuerpo del rollback, por
merge → Branching y con firma. Solo en staging se borra la fila a mano (lo dice el rollback). Probada en staging y local
dentro de la batería (caso 23).

## 8. Qué no se verificó

- Storage por la API real (URL firmada, subida desde el navegador): se probó la RLS de `storage.objects` con JWT simulado
  y el borrado con `storage.allow_delete_query` como lo hace la API.
- Usuarios reales de cada rol: JWT simulados sobre perfiles ficticios (regla 4 se cumple en staging, no en prod).
- Dos publicaciones simultáneas de la misma receta (hay `for update` sobre la receta, sin prueba de concurrencia).
- Volumen real: no hay recetas en prod; la P2 usa volumen ficticio del tamaño esperado.

## 9. Firma y bitácora

| Paso | Quién | Cuándo (-06:00) | Resultado |
|---|---|---|---|
| Firma sobre el SHA | dueño | | |
| Humo antes | coordinador | | |
| Merge → Branching | coordinador | | |
| Humo después | coordinador | | |
