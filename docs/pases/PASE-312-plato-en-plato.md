# PASE-312 · Un plato puede llevar otros platos (combos)

**Firma del dueño requerida** (esquema: tres disparadores y siete funciones). Rama `claude/recetario-combos`. Entra por
**merge → Branching** (regla 1). **No carga ningún combo**: eso va aparte, con datos y su propia firma.

sha256 de `312_recetario_plato_en_plato.sql`: `c49def5c2193c7c77f3394ae2c811d1b01649e09995e39fd85053a7213dca3ee`

## Qué hace y qué no
- Una ficha de tipo plato puede llevar otros platos. La línea es la de siempre (`subreceta_id`), con la unidad fija en «porcion»
  (0,5 = media). **Ninguna tabla ni columna nueva.** Lo que ya recorría sub-recetas (Salud, costo por plato, alérgenos, venta de
  cada ficha) recorre los platos por el mismo camino.
- Frenos en la base, para toda vía (pantalla, importador, script): sin ciclos · 4 niveles como máximo, contando lo que cuelga de
  arriba · el plato que va adentro tiene que rendir en «porcion» · va en porciones, hasta 100 · solo lo lleva otro plato · un plato
  que está en otro no cambia de tipo ni deja de rendir en porciones · no se declaran alérgenos si los de un plato que lleva no
  están publicados y confirmados.
- Componente sin publicar o incompleto: el combo se publica y queda **incompleto** en Salud y en el costo.
- Al aplicarse no escribe datos. No toca `cash_movements` (I5), sagrados, permisos, stock ni Edge. Sin `pg_net`.

## Orden
Después de la 307. No depende de la 308 a la 311. **R16:** si la 312 entra antes que alguna de esas, la que quede atrás se
renumera. Conviene mergear en orden.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: ninguna fila `312`.
2. Las siete que se editan (la guarda se para si no coinciden; leídas el 23-dic, prod = staging):

| Función | md5 antes | md5 después |
|---|---|---|
| `recetario_version_guardar` | `19f10776905017387650ff42c9cb41c5` | `09db20df8fb6e2ea8b9250243db313e1` |
| `_recetario_arbol_error` | `4bf0a33334f70d43b8795ef3f6bb7377` | `1744d42979865c6a7c31f366c5a9b631` |
| `_recetario_contenido_normalizar` | `4312e25e02477aca2090831b73bd0528` | `df83423d919714c6d0adb82f8b0e3cab` |
| `_recetario_lineas_json` | `a48b53b2589ee65711efe174e4d783c7` | `3d5af649de3a790acb8ab9688ee65f94` |
| `_recetario_contenido_json` | `baa1555f8caea6744c41555bb44afefe` | `da74b08faccba47176bf9554f3e3e23c` |
| `recetario_jefe_fichas` | `8ee4e52f1f9f6c8b05ee12d7c7953c62` | `551f72ebf80914d3f03318ada4fafaf8` |
| `inv_recetas_salud` | `012fb21986bf788301b3799f787086e1` | `8d708673d0b2dd0337f73ee5230ebbba` |

3. Ninguna línea con un plato adentro: `select count(*) from inv_receta_lineas l join inv_recetas r on r.id = l.subreceta_id where
   r.tipo <> 'preparacion'` → 0 (leído el 23-dic: 0 de 136).

## Después (solo lectura)
1. Ledger: una fila `312` con su `name`; «Supabase Preview» en success.
2. Los md5 de «después» y tres disparadores: `trg_inv_receta_lineas_plato`, `trg_inv_receta_versiones_plato`,
   `trg_inv_recetas_tipo_plato`.
3. Mismos conteos que antes en `inv_recetas`, `inv_receta_versiones` e `inv_receta_lineas`. «Salud» con los mismos porcentajes.

## Prueba
`scripts/sql/312_pruebas.py` (Postgres 16 local, con la 307): 25 de 25 casos y 23 de 23 mutaciones. P2 con 199 recetas + 30
combos, 700 códigos y 16 000 líneas de venta: lista del jefe 341 ms, Salud 69 ms, guardar un combo de 10 platos 16 ms (meta 2 000).
Las baterías 246, 248, 292 y 298 dan lo mismo con la 312 puesta.

## Criterios de parada
La guarda se para (alguna función cambió) · «Supabase Preview» no queda en success · «Salud» cambia algún porcentaje sin combos.

## Vuelta atrás
`scripts/sql/312_rollback.sql` como migración nueva (regla 10) y el revert del código. **Se frena si ya hay combos** (líneas o
revisiones del jefe sin resolver con un plato adentro): primero se resuelven esos. Devuelve los siete cuerpos y lo comprueba por md5.

## Firma y bitácora
Pendiente.
