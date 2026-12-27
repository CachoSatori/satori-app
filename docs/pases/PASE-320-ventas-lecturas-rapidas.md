# PASE-320 · Ventas: lecturas rápidas en «Año» y para el manager — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/ventas-lecturas-rapidas`. **Va después de la 319** (#682): si entrara antes, la 319 y las anteriores que falten quedarían por
> debajo del último del ledger y habría que renumerarlas (R16).
>
> sha256 de `320_ventas_lecturas_rapidas.sql`: `5233d0144cea7b29f82331aaf3e9fa124e9a16d32fe986b1b0d5f883aafb33a4`

## Qué pasa y qué no

- **Pasa:** las mismas lecturas, con las mismas filas, orden y permisos, tardan mucho menos. Nadie ve un número distinto ni una pantalla nueva.
- **No cambia:** datos, índices, grants, `security definer`, `search_path`, `pos_categoria_efectiva`, `get_my_role`, `mis_locales`,
  `_pos_mix_tapas_equipo` (usa la lectura nueva por dentro), caja (I5) ni sagrados. La app no se toca.

## Causa y arreglo

| Función | Causa | Arreglo |
|---|---|---|
| `pos_ventas_tickets_rango`, `pos_ventas_lineas` | `with yo as (…)` se usa una vez: Postgres lo mete en el filtro y corre `get_my_role()` por fila; al manager, además, `mis_locales()` | `as materialized`: una vez por llamada |
| `_pos_mix_facturas` | `pos_categoria_efectiva` fija `search_path`, así que no se puede inlinear, y se llamaba hasta 3 veces por línea (unas 70 mil líneas por año) | una vez por familia; por línea, solo si el código tiene categoría propia o la familia no está en el catálogo |
| `pos_ventas_mix` | el cuadre recorría la tabla de líneas entera, con los otros años | entra por el índice, factura por factura |

**Otras funciones `pos_*` miradas** (año entero, dueño y manager): `pos_ventas_productos` 0,8 s, `resumen`, `tiempos`, `internas` y
`prompax_agregado` 0,2 s o menos, `latido`, `nombres_por_login` y `catalogo_productos` menos de 0,1 s. Resuelven el rol una vez (variable o filtro
único) y el manager tarda igual que el dueño. No se tocan.

## Huellas (md5 de `prosrc`)

| Función | antes (lo exige la guarda) | después |
|---|---|---|
| `pos_ventas_tickets_rango` | `087ef8fd255a201e0631c0bda6b7b68e` | `b8e5982e4656cbbf31bbf2faad4ae29e` |
| `pos_ventas_lineas` | `69a1a9f7f9e1225c0e65ed6e0d663ed7` | `4601b0bafa0005ecd9e4f06c7eff5bab` |
| `_pos_mix_facturas` | `12c9fb659605d461b0b2440095e020a6` | `d056e2ee6433e1b07ad5ce349287c330` |
| `pos_ventas_mix` | `7d5eaef43ced23e843f823c36ead8b28` | `dba3fd83fd78fd2658fefafda2a7fd3d` |
| `pos_categoria_efectiva` (solo se mira) | `304cb8432d943ef99ada3aa953f81516` | igual |

Las de «antes» salen del repo (261, 263 y 198) y de staging. **En prod, las cinco coinciden** (coordinador, solo lectura, 26-dic, con el ledger en 307).
Repetir la lectura el día del pase: es la primera lectura previa.

Batería, dos cosas para saber al correrla: si un caso cae devuelve «320-FALLAN» pero sale con código 0 (leer la fila, no el código), y el tope fijo de
100 llamadas de «la categoría no se resuelve por línea» puede caer sin error si el catálogo tiene muchos más códigos con categoría propia.

## Consultas de antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                       -- antes 319 · después 320
select proname, md5(prosrc), prosecdef, proconfig, proacl from pg_proc
 where pronamespace = 'public'::regnamespace and proname in ('pos_ventas_tickets_rango', 'pos_ventas_lineas', '_pos_mix_facturas',
   'pos_ventas_mix', 'pos_categoria_efectiva') order by 1;                             -- cambian solo las 4 huellas
-- la misma huella antes y después, con un mes ya cerrado
select count(*), md5(string_agg(x::text, '|' order by x.id))
  from public._pos_mix_facturas('santa-teresa', '2026-11-01', '2026-11-30') x;
rollback;
```

Humo por pantalla, después: Ventas → Equipo → «Año» como dueño y como manager: abre, sin «—» en tapas y postres.

## Prueba

- **Paridad, staging (26-dic, transacción descartada, datos del tamaño de prod: 42 mil facturas y 241 mil líneas):** 0 filas distintas, comparando cada fila en su posición:
  facturas del año (páginas 1 y 12) y líneas, por dueño, contador y manager; las 10.239 facturas del mix del año; el mix del año por los tres roles. Por rol
  (dueño, contador, manager de uno y de dos locales, manager de otro local, salonero, owner inactivo, sin perfil, sin sesión), en dos locales: mismas filas o
  el mismo 42501. Los cuerpos probados dan las huellas de «después».
- **Batería completa** (`scripts/sql/320_pruebas.py`): «320-OK 112 casos», con 16 mutaciones que caen, las guardas y la vuelta atrás. Corrió en **Postgres 16
  local** con un esquema mínimo y datos inventados. En staging se cortó (502 del conector) y se corrió por partes; ahí no corrieron las mutaciones ni el
  archivo de la vuelta atrás.
- **Archivos exactos, local:** ida, segunda ida (frena), vuelta (cuerpos y permisos de antes), segunda vuelta (frena), ida otra vez.

### P2 · tiempos en staging (ms, antes → después)

| Lectura | dueño | contador | manager |
|---|---|---|---|
| facturas de un año, primera página | 73 → 12 | 49 → 15 | 406 → 10 |
| facturas de un año, página 12 | 510 → 26 | 511 → 29 | 4555 → 35 |
| líneas de 200 facturas | 71 → 18 | 54 → 11 | 391 → 10 |
| mix de un año, con otras 4 consultas activas | 12.098 → 2.179 | 14.525 → 3.355 | 16.215 → 2.521 |

**El mix depende de cómo esté la base.** En caliente y tranquila, unos 5.400–6.200 antes y 1.000–1.400 después. La primera lectura de cada conexión cuesta varios segundos
más: con solo el arreglo de la categoría dio entre 5,1 y 9,2 s, y por eso se sumó el del cuadre.
Con los dos, las dos primeras lecturas medidas dieron 2,5 y 2,2 s con otras consultas activas, y el contador, con la misma carga, 3,4 s. La meta
de 3 s se cumplió en todas menos esa. Son pocas mediciones: no aseguran la primera apertura del día en prod.

## Criterios de parada

La guarda no coincide · cambia algo más que las 4 huellas · cambia la huella del mes cerrado · un rol ve filas que antes no veía.

## Vuelta atrás

`scripts/sql/320_rollback.sql`: los cuerpos de la 261 y la 263, letra por letra. No hay datos que deshacer. Con la 320 en el ledger de prod entra como
migración nueva (regla 10).

## Firma y bitácora

| Paso | Quién | Hora CR | Resultado |
|---|---|---|---|
| Firma sobre el SHA | dueño | | |
| Merge → Branching | coordinador | | |
| Lecturas de «después» y humo | coordinador | | |
