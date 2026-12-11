# Pase a PROD de la mig 248 (Recetas R3: importador de fichas de Drive) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema y permisos (dos tablas de seguimiento nuevas con RLS y una función SECURITY DEFINER que
escribe en las tablas del recetario de la 246). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del
PR #515.

Formato de `PASE-246`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/recetas-r3-importador`. Responsables: ejecución = sesión coordinadora del día ·
control = el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente de esquema y permisos). Validación
física: no (sin pantallas).

**Orden con otros PR: 247 → 248 → 249.** La 248 no depende de la 247 ni de la 249 (verificador, 11-dic: batería 248
verde sobre main + 247, y la 249 verde sobre main + 247 + 248), pero el ledger de prod tiene que subir en orden: la 248
entra **después** de que la 247 (PR #514) esté en prod, y antes de la 249 (PR #516). Si la 247 no entra, la 248 no se
mergea hasta que el coordinador renumere o el dueño decida.

**Este pase es solo la migración.** La carga de las fichas reales (correr `recetario_importar_lote` con el lote armado
desde Drive) es otro paso con su propia firma: después del merge, prod queda con la función y las tablas vacías.

## 1. Qué pasa y qué no

**Pasa:**
- Tablas nuevas, vacías: `inv_receta_importacion` (una fila por receta importada: huella de la ficha, estado, dudas,
  ficha normalizada, versión escrita, identidad que dejó el importador) e `inv_receta_import_corridas` (una fila por
  corrida, solo conteos). RLS prendida; `authenticated` solo `select`, con política owner/contador; nadie escribe directo.
  **Sin columnas de plata.**
- Función nueva `recetario_importar_lote(jsonb)` SECURITY DEFINER, `search_path = public, pg_temp`, solo owner adentro
  (manager, contador y el resto → `42501`); `anon` sin EXECUTE. Llama a las funciones de la 246 sin cambiarlas.
- Reglas: misma ficha = misma receta (`id_origen`); sin cambios = no escribe; publica solo lo completo y sin dudas
  (incluye cadena de sub-recetas completa y sin ciclos); nunca pisa lo publicado a mano, el borrador abierto a mano, el
  borrador del importador editado, ni la identidad (nombre, área, tipo, categoría) editada en la app.

**No pasa:** ningún pago, cierre, propina ni sagrado; I5: no escribe `cash_movements`; no cambia funciones, políticas ni
datos de la 246; no toca `recipes`, `recipe_ingredients`, `ingredients`. Sin `pg_net`. No carga fichas.

**Qué ve el personal:** nada.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/248_recetario_importador.sql`: `c47eb1ab31db`
  (ronda 2 no cambió la migración, solo pruebas y este pase).
- `md5(prosrc)` de `recetario_importar_lote`: `79c26ee4…` (staging después de aplicar = archivo de la cabeza; verificador
  y re-medido el 11-dic).
- Huella de la 246 (no cambia): `155622f8…`.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en prod (solo lectura, 11-dic)

| Dato | Valor |
|---|---|
| Ledger · filas 247–249 | 246 · 0 |
| Funciones de la 246 que pide la guarda | 8 de 8 |
| `recetario_importar_lote` · tablas de seguimiento | no existe · no existen |
| `inv_recetas` · `inv_receta_versiones` · `inv_receta_insumos` | 0 · 0 · 0 |
| Huella de funciones `^_?recetario_` | `155622f8…` (= PASE-246) |

**P2:** local 300 fichas × 10 líneas → primera 2,6–4,4 s, re-importación 0,7 s (toda `sin_cambios`); staging 1,1 s /
0,19 s (verificador). Meta < 20 s / < 5 s para ~150 fichas reales.

## 4. Pruebas

- **Local** (Postgres 16, `local_armar_base.sh` HASTA=246): `python3 scripts/sql/248_pruebas.py --local "<local>"
  --semilla-local` → 18/18; `--mutar todas` → 11/11 mutaciones muerden (incluye las tres de la ronda 2: identidad
  editada a mano → cae 16; borrador abierto a mano → cae 17; sin punto fijo o con una sola pasada → cae 18).
- **Staging** (`hwiatgic…`): 248 aplicada; md5 de la función = archivo. Permisos con JWT de usuarios `prueba-*` en
  ROLLBACK (verificador): solo owner importa; leen el seguimiento solo owner y contador; anon sin permiso.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                -- antes 247 · después 248
       (select count(*) from supabase_migrations.schema_migrations where version = '248') as fila_248, -- antes 0 · después 1 (con su name)
       to_regprocedure('public.recetario_importar_lote(jsonb)') is not null as funcion,             -- antes false · después true
       (select md5(prosrc) from pg_proc where proname = 'recetario_importar_lote') as huella,       -- después 79c26ee4…
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
          and relname in ('inv_receta_importacion', 'inv_receta_import_corridas')) as tablas,      -- antes 0 · después 2
       (select md5(string_agg(proname || md5(prosrc), ',' order by proname)) from pg_proc
          where proname ~ '^_?recetario_' and proname <> 'recetario_importar_lote') as huella_246, -- antes = después 155622f8…
       (select count(*) from public.inv_recetas) as recetas;                                       -- antes = después (no carga)
rollback;
```

Después del merge, además: `has_function_privilege('anon', 'public.recetario_importar_lote(jsonb)', 'execute')` = false.

## 6. Criterios de parada

- La 247 no está en el ledger de prod: no se mergea la 248 (orden 247 → 248 → 249).
- La guarda de la 248 frena (falta la 246 o la función ya existe): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 248 con su `name`.
- `huella` distinta de `79c26ee4…`, cambia `huella_246`, cambia `recetas`, o `anon` puede ejecutar.

## 7. Vuelta atrás

`scripts/sql/248_rollback.sql` (una transacción): saca la función; las tablas de seguimiento se borran solo si están
vacías (si ya hubo corridas, se quedan sin función: nadie escribe). No toca nada de la 246 ni recetas creadas.
**Fila 248 del ledger en prod: nunca se borra ni se marca `reverted`** (regla 10): la vuelta atrás entra como migración
nueva (siguiente número libre) con el cuerpo del rollback, por merge → Branching y con firma. Solo en staging se borra la
fila a mano. Probada local y en staging dentro de la batería (caso 15).

## 8. Qué no se verificó

- Fichas reales: la batería usa fichas ficticias; la carga real es otro paso con su firma.
- Usuarios reales de cada rol en prod: JWT simulados en staging.
- Borrador de OTRO owner sobre la misma receta: el importador mira solo el borrador propio (índice único por creador de
  la 246); hoy hay un solo owner. Anotado como menor del verificador.
- Línea con `valida = false` sin duda en el lote: la base la cuenta como «por completar» pero no agrega la duda
  `linea_invalida` (el lector de hoy la trae). Menor del verificador, sin cambio en esta ronda.

## 9. Firma y bitácora

| Paso | Quién | Cuándo (-06:00) | Resultado |
|---|---|---|---|
| Firma sobre el SHA | dueño | | |
| 247 en prod (prerrequisito) | coordinador | | |
| Humo antes | coordinador | | |
| Merge → Branching | coordinador | | |
| Humo después | coordinador | | |
