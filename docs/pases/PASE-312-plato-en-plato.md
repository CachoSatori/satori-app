# PASE-312 · Un plato puede llevar otros platos (combos)

**Firma del dueño requerida** (esquema: tres disparadores y ocho funciones, más la del costo de la 309). Rama `claude/recetario-combos`. Entra por
**merge → Branching** (regla 1). **No carga ningún combo**: eso va aparte, con datos y su propia firma.

sha256 de `312_recetario_plato_en_plato.sql`: `8d537f08b0125f514e171b93ad9716cc2c9ad8313f8f8dd19d47f09d4b0395ae`

## Qué hace y qué no
- Una ficha de tipo plato puede llevar otros platos. La línea es la de siempre (`subreceta_id`), con la unidad fija en «porcion»
  (0,5 = media). **Ninguna tabla ni columna nueva.** Lo que ya recorría sub-recetas (Salud, costo por plato, alérgenos, venta de
  cada ficha) recorre los platos por el mismo camino.
- Frenos en la base, para toda vía (pantalla, importador, script): sin ciclos · 4 niveles como máximo, contando lo que cuelga de
  arriba · el plato que va adentro tiene que rendir en «porcion» · va en porciones, hasta 100 · solo lo lleva otro plato · un plato
  que está en otro no cambia de tipo ni deja de rendir en porciones.
- **Alérgenos:** sin regla propia. La 311 (#653) muestra los que se conocen, también los de los platos que lleva el combo, siempre con «Ante una
  alergia, consultar con cocina.». Nada se declara ni se confirma. Los comentarios de la 312 que hablan de confirmar, y su aviso «no está la
  311», son de una versión anterior de la 311: el aviso sale siempre y no frena nada.
- «Está en otro» cuenta lo vivo: borradores, la versión que vale hoy y la que empieza después. Lo que ya salió queda libre.
- **Desde la 329, un combo con un componente sin publicar no se publica** (antes se publicaba, con el costo incompleto).
- Componente publicado pero incompleto, **dado de baja o sacado de uso en el local**: el combo queda **incompleto** en Salud y en el costo.
- **Se publica de a uno por vez** (candado de toda la marca, 5 s de espera) y el árbol se vuelve a mirar con el candado tomado: dos
  publicaciones a la vez no arman un ciclo ni terminan en «deadlock»; si no toca el turno, el mensaje dice que se pruebe de nuevo.
- **Costo por plato (309):** dos reglas en la CTE `lin` de `inv_receta_costos`: un plato que rinde en otra cosa que «porcion» o dado de
  baja no se cuenta y deja el costo incompleto.
- Al aplicarse no escribe datos. No toca `cash_movements` (I5), sagrados, permisos, stock ni Edge. Sin `pg_net`.

## Orden
Después de la 307 **y de la 309** (#648). Si la 309 no estuviera, la 312 avisa y sigue: frenar trabaría Branching para todos. Ese
hueco lo cierra `src/shared/api/recetarioCombos.contrato312.test.ts`: la 309 tendría que renumerarse por encima de la 312 y el Gate no
la deja pasar sin las dos reglas. Si está pero cambió, la guarda se para. **Orden fijo: 308, 309, 310, 311, 312.** Sin la 311 también avisa y sigue: cuando entre, cubre los combos. **R16:** si la 312 entra antes que alguna de esas, la que quede atrás se
renumera. Conviene mergear en orden.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: ninguna fila `312`.
2. Las que se editan (la guarda se para si no coinciden; leídas el 23-dic, prod = staging; `inv_receta_costos`, la del #648):

| Función | md5 antes | md5 después |
|---|---|---|
| `recetario_version_guardar` | `19f10776905017387650ff42c9cb41c5` | `09db20df8fb6e2ea8b9250243db313e1` |
| `_recetario_arbol_error` | `4bf0a33334f70d43b8795ef3f6bb7377` | `1744d42979865c6a7c31f366c5a9b631` |
| `_recetario_contenido_normalizar` | `4312e25e02477aca2090831b73bd0528` | `df83423d919714c6d0adb82f8b0e3cab` |
| `_recetario_lineas_json` | `a48b53b2589ee65711efe174e4d783c7` | `3d5af649de3a790acb8ab9688ee65f94` |
| `_recetario_contenido_json` | `baa1555f8caea6744c41555bb44afefe` | `da74b08faccba47176bf9554f3e3e23c` |
| `recetario_jefe_fichas` | `8ee4e52f1f9f6c8b05ee12d7c7953c62` | `873edfe691dca8bda919ee4de81c6080` |
| `inv_recetas_salud` | `012fb21986bf788301b3799f787086e1` | `b27bba4c6b75b75a2a17759ba5e87008` |
| `recetario_propuestas_publicar` | `d1cd83bf4c150209301948c3c6aaadad` | `7007bb2c0cf011d4746aed26dee20ec1` |
| `inv_receta_costos` (309) | `4a94f6990b60bc85584f9a25cadbde80` | `e3d642f785bcc55a34593233e4651792` |

3. Ninguna línea con un plato adentro: `select count(*) from inv_receta_lineas l join inv_recetas r on r.id = l.subreceta_id where
   r.tipo <> 'preparacion'` → 0 (leído el 23-dic: 0 de 136).

## Después (solo lectura)
1. Ledger: una fila `312` con su `name`; «Supabase Preview» en success.
2. Los md5 de «después» y tres disparadores: `trg_inv_receta_lineas_plato`, `trg_inv_receta_versiones_plato`,
   `trg_inv_recetas_tipo_plato`.
3. Mismos conteos que antes en `inv_recetas`, `inv_receta_versiones` e `inv_receta_lineas`. «Salud» con los mismos porcentajes.

## Prueba
`scripts/sql/312_pruebas.py` (Postgres 16 local): con la 309 y la 311, en los dos órdenes, 30 de 30 casos y 32 de 32
mutaciones; solo con la 309, lo mismo; con `main` solo o solo con la 311, 27 y 28. Los casos A01–A04 y las mutaciones n18–n22 eran de la
versión anterior de la 311 y ya no corren: por eso el resultado dice «sin la 311» aunque esté puesta. Dos sesiones
reales, `scripts/sql/312_concurrencia.py`: 7 de 7, con dos mutaciones que dejan entrar el ciclo. P2 con 199 recetas + 30 combos, 700
códigos y 16 000 líneas de venta: lista del jefe 367 ms, Salud 79 ms, guardar un combo de 10 platos 18 ms (meta 2 000).
Las baterías 246 (sus 27 casos), 248, 292 y 298 dan lo mismo con y sin la 312. La de la 309 se corre ANTES de la 312: después, sus
fichas en círculo ya no se pueden publicar (con ese disparador apagado da 103 de 103) y el ancla de su mutación m13 cambió.

## Criterios de parada
La guarda se para (alguna función cambió) · «Supabase Preview» no queda en success · «Salud» cambia algún porcentaje sin combos.

## Vuelta atrás
`scripts/sql/312_rollback.sql` como migración nueva (regla 10) y el revert del código. **Se frena si ya hay combos** (líneas o
revisiones del jefe sin resolver con un plato adentro): primero se resuelven esos. Devuelve los ocho cuerpos y el de la 309, y lo comprueba por md5.

## Firma y bitácora
Pendiente.
