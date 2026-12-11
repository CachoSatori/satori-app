# Pase a PROD de la mig 247 (Inventario: conteo v2) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema y permisos (cinco funciones de la 244 reemplazadas, tres funciones nuevas para
`authenticated`, dos ayudantes internos y dos columnas nuevas y vacías en `inv_conteo_lineas`). No se mergea ni se
aplica sin su firma por chat sobre el SHA de cabeza del PR.

Formato de `PASE-245`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/inventario-247-conteo-v2` **sobre `claude/inventario-c2-conteo` (#511, sin
mergear)**: se rebasa sobre `main` cuando entre #511 (re-firma: cambia el SHA). Responsables: ejecución = sesión
coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente de esquema
y permisos). Validación física: **sí** (cambia lo que ve el jefe de área en «Lugares» y el flujo «muy distinto» del
conteo), junto con la de #511 (todo Inventario C2 sigue en pausa).
Orden: después de la 244 (en prod desde el 10-dic) y de #511. Si otra migración entra antes a prod con número mayor, se
renumera la 247 antes del merge.

## 1. Qué pasa y qué no

**Pasa:**
- `inv_lugar_catalogo(local, área)` (nueva, `authenticated`): mismo permiso que `_inv_puede_configurar` (owner,
  manager del local, jefe vigente de esa área). Solo productos activos del local que admite el área, con id, nombre,
  unidad, área y lugares de hoy. Nada de costo, proveedor ni stock. El jefe de área puede sumar un producto que no estaba
  en ningún lugar (decisión del dueño, 10-dic).
- `inv_lugar_productos`: rechaza (22023) un producto cuya área choca con la del lugar. Barra ← barra; cocina ← cocina y
  sushi; general → cualquiera; salon → ningún lugar de conteo.
- `_inv_conteo_catalogo`: deja de mandar `banda_min` / `banda_max` (aparato y sesión).
- `_inv_conteo_guardar`: responde `a_confirmar` (líneas fuera de banda sin confirmar, con la vez pasada de esas líneas);
  el reintento con el mismo id y el **mismo origen** (aparato o sesión) marca «Sí, son N» si N es el guardado.
- `inv_conteo_vez_pasada(local, lugar, producto, valor)` (nueva): el equivalente con sesión de `inv_aparato_vez_pasada`.
- `inv_conteo_aprobar`: no aprueba un envío con líneas fuera de banda sin confirmar (no ancla).
- `inv_conteo_confirmar_fuera(envío, productos[])` (nueva): owner o manager del local que **no** contó (I16) confirma, con
  rastro en `inv_conteo_lineas.fuera_confirmado_por / _en` (columnas nuevas, vacías al aplicar).
- `inv_conteo_revision`: suma `a_confirmar` por envío.

**No pasa:** ningún dato cambia al aplicar (prod: 0 lugares, 0 asignaciones, 0 envíos). Ningún pago, cierre, propina ni
sagrado; I5: no escribe `cash_movements`; no toca `inv_productos`, `inv_movimientos`, `employees` ni las otras funciones
de la 244. `anon`: nada nuevo (sigue con las cuatro del aparato; `inv_aparato_vez_pasada` no cambia). Sin `pg_net`.

**Qué ve el personal (cuando se saque la pausa):** el jefe de área ve en «Agregar producto» los productos de su área
aunque no estén en ningún lugar («ya en …» si están en otro); al guardar uno de otra área, el aviso «El producto «…» es
de cocina: no va en un lugar de barra». Al contar: «Revisando…» un momento después de «Listo ›»; sin señal no pregunta y,
al enviar, aparece «Hay números para confirmar» con «Sí, están bien» o «Que lo vea el encargado». Guía 6.16 al día.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/247_inv_conteo_v2.sql`: anotar al firmar
  (`git hash-object`, 12 caracteres).
- Guarda R13 (md5 sin espacios de `prosrc`, leído en PROD en solo lectura el 10-dic, igual al repo y a staging):
  `inv_lugar_productos` `08e86fdd…` · `_inv_conteo_catalogo` `733840686…` · `_inv_conteo_guardar` `e35dc313…` ·
  `inv_conteo_aprobar` `806c6b87…` · `inv_conteo_revision` `d4dd7f52…`.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` (sin cambios).

## 3. Lecturas previas en prod (solo lectura, 10-dic)

| Dato | Valor |
|---|---|
| Ledger | 246 (la 244 aplicada) |
| `inv_lugares` · `inv_producto_lugar` activas · `inv_conteo_envios` · jefes vigentes · áreas | 0 · 0 · 0 · 0 · 0 |
| Asignaciones que ya chocan con el área del producto (cambio 2) | **0** (no hay asignaciones) |
| `inv_productos` activos (Santa Teresa) por área | 347: barra 76 · cocina 151 · general 118 · sushi 2 |

**P2** (staging, transacción descartada, 347 productos ficticios con la misma mezcla de áreas + 6 de la batería):
catálogo del jefe de Barra 197 productos 10 ms · de Cocina 274 productos 11 ms · catálogo para contar 5 ms · envío de 211
líneas (100 fuera de banda) 112 ms · revisión 2 ms (meta < 2000 ms cada uno).

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector, ledger 246): `python3 scripts/sql/247_pruebas.py --mutaciones --todo --en-base
  --min` en UNA transacción que termina en error y ROLLBACK → **17/17** (incluye P2 y la vuelta atrás) y **10/10
  mutaciones muerden** (las cuatro pedidas: el catálogo del jefe trae costo → cae 02; el aparato recibe banda → cae 07;
  un producto de Barra en un lugar de Cocina pasa → cae 05; el jefe de Barra lee el catálogo de Cocina → cae 03; más:
  fuera sin confirmar ancla → 10; confirma otro origen → 11; confirma otra cantidad → 11; sin `a_confirmar` → 09;
  confirmar sin I16 → 13; vez pasada de otro local → 08). Después: staging sin rastros (0 locales ficticios, sin
  funciones ni columnas de la 247, ledger 246).
- **Ronda 2 (verificador, 11-dic):** `inv_conteo_vez_pasada` quedaba abierta a cualquier rol que cuenta: un barman sin
  marca de jefe leía la vez pasada de Cocina tecleando 0. Ahora solo de un área que la sesión configura (owner, manager
  del local, jefe vigente) o cuenta por su rol (barra ← barman, barback · cocina ← cocina): ayudante
  `_inv_ve_vez_pasada`. El mismo dato salía también por `a_confirmar` de un envío con sesión a otra área: ahí la fecha y
  la vez pasada viajan vacías (`_inv_conteo_a_confirmar(envío, revela)`). Staging (ledger 246 tras la vuelta atrás):
  **17/17 y 12/12 mutaciones muerden** (nuevas: vez pasada de cualquier área → cae 08; `a_confirmar` revela a todos →
  cae 08). P2 igual: jefe Barra 197 prod 10 ms · Cocina 274 prod 11 ms · contar 5 ms · envío 211 líneas 121 ms ·
  revisión 3 ms.
- **Staging aplicado leyendo el archivo (11-dic):** en la 1.ª ronda la 247 se había aplicado transcribiendo el archivo y
  se perdieron comentarios en tres funciones. Se corrió `scripts/sql/247_rollback.sql` (md5 de la 244 de vuelta en las
  cinco, fila 247 fuera del ledger), la batería y después la 247 nueva con su fila (`247 · inv_conteo_v2`). Las 248 y
  249 de staging no dependen de la 247 (ninguna función suya nombra objetos de la 247; la 249 reemplaza
  `_inv_banda / _inv_anclas / inv_stock`, que la 247 no toca). Verificación: `md5(prosrc)` CRUDO (con espacios y
  comentarios) de las once funciones de la 247 = el del archivo.
- **Local** (Postgres 16, `local_armar_base.sh` HASTA=246 + la 244): mismo resultado (1.ª ronda; la 2.ª solo en staging).
- **Gate:** contrato `src/shared/api/invConteo.contrato244.test.ts` (rpc del cliente contra la 244 + 247; el catálogo
  sin banda; el del jefe sin costo) y pruebas de pantalla (`ConteoFlujo`, `InvLugares`, `colaConteo`, `conteoLogica`).

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                         -- antes 246 · después 247
       (select count(*) from supabase_migrations.schema_migrations where version = '247') as fila_247,        -- antes 0 · después 1 (con su name)
       to_regprocedure('public.inv_lugar_catalogo(text,text)') is not null as catalogo_jefe,                  -- antes false · después true
       to_regprocedure('public.inv_conteo_vez_pasada(text,uuid,uuid,numeric)') is not null as vez_sesion,     -- antes false · después true
       to_regprocedure('public.inv_conteo_confirmar_fuera(uuid,uuid[])') is not null as confirmar,           -- antes false · después true
       (select count(*) from information_schema.columns where table_name = 'inv_conteo_lineas'
          and column_name in ('fuera_confirmado_por', 'fuera_confirmado_en')) as columnas,                   -- antes 0 · después 2
       (select prosrc !~ 'banda_min' from pg_proc where oid = 'public._inv_conteo_catalogo(text,text)'::regprocedure) as sin_banda, -- después true
       has_function_privilege('anon', 'public.inv_lugar_catalogo(text,text)', 'execute') as anon_catalogo,   -- después false
       (select count(*) from public.inv_conteo_lineas) as lineas;                                             -- antes = después
rollback;
```

Las líneas de `anon_catalogo` dan error antes del merge (no existe la función): correr el «antes» sin ella.

## 6. Criterios de parada

- La guarda de la 247 frena (md5 distinto de alguna de las cinco, o lo nuevo ya existe): no se toca nada; se rehace.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 247 con su `name`.
- `sin_banda` false, `anon_catalogo` true, o cambia el conteo de `inv_conteo_lineas`.

## 7. Vuelta atrás

`scripts/sql/247_rollback.sql` (una transacción): saca las tres funciones nuevas y los dos ayudantes, y vuelve las
cinco funciones al cuerpo de la 244 copiado tal cual (la batería comprueba el md5 de la guarda). Las columnas
`fuera_confirmado_por / _en` se borran solo si están vacías; si la gerencia ya confirmó algo, se quedan (rastro). Ojo:
con la 244 un envío con líneas «a confirmar» se vuelve a poder aprobar.
**Fila 247 del ledger en prod: nunca se borra ni se marca `reverted`** (regla 10): con la 247 en el ledger, su `.sql` se
queda en `main` y la vuelta atrás entra como migración nueva con el cuerpo del rollback, por merge → Branching y con
firma. Probada en staging y local dentro de la batería (caso 17).

## 8. Qué no se verificó

- Usuarios reales de cada rol: JWT simulados sobre perfiles ficticios (regla 4 se cumple en staging, no en prod).
- Pantallas en staging con navegador (`satori-verificar`): solo render en happy-dom. La validación física va con #511.
- Pantalla de la gerencia para «a confirmar» / `inv_conteo_confirmar_fuera`: no existe todavía (revisión y aprobación
  son C3); hoy solo por la función.
- Con sesión, cajero, salonero, runner y contador cuentan pero no ven «la vez pasada» (decisión propia de la ronda 2:
  el rol define el área; pantalla: sin respuesta sigue y lo revisa el envío, sin número).
- «La vez pasada» sigue revelándose cuando el valor cae fuera de la banda (D-RI-2): quien teclea a propósito un número
  extremo (0 o 9999) la ve. Es la regla vigente; cambiarla es decisión del dueño.

## 9. Firma y bitácora

| Paso | Quién | Cuándo (-06:00) | Resultado |
|---|---|---|---|
| Firma sobre el SHA | dueño | | |
| Merge → Branching | coordinadora | | |
| Humo después | coordinadora | | |
