# PASE-321 · Ningún plato se lleva a sí mismo, en ninguna fecha

**Firma del dueño requerida** (esquema: dos disparadores, ocho funciones nuevas y cuatro editadas). Rama `claude/recetario-sin-ciclos`. Entra por
**merge → Branching** (regla 1). Es la condición para cargar combos; no carga ninguno.

sha256 de `321_recetario_sin_ciclos.sql`: `28b258886eb596d616235dc351c0e0c72d987ef060196c740f3a382e28f547ec`

## Qué hace y qué no
- Al publicar, al deshacer un lote y al anular un retiro, la base mira cómo **queda**: hoy y en cada fecha en que empieza una versión, en la
  base de la marca y en cada local con variantes, con `_recetario_vigente` (292). Con un círculo o más de 4 niveles no pasa, y dice desde
  cuándo y por qué fichas. Vale también para un script.
- Deshacer se mira al final del lote y es todo o nada. Usa el turno de publicar de la 312.
- Una versión deshecha no frena. Un borrador se rechaza solo si no hay ninguna fecha en la que se podría publicar.
- Un plato que va a dejar de rendir en porciones en una fecha futura no entra a un combo. Al anular o deshacer no vuelve una preparación que
  lleva un plato. Si al deshacer vuelve un plato que rinde en otra medida, se deja y el combo queda «incompleto» (como en la 312).
- **Salud y Costos:** una línea en porciones cuenta solo si la ficha de adentro rinde en porciones, sea plato, preparación o reventa (la 312 lo
  pedía solo para platos). Así, si el de adentro cambió de tipo mientras estaba fuera del combo, al volver queda «incompleto» y no un octavo.
- **Salud:** dice los círculos y el quinto nivel, y da el mismo «confiable» que Costos (dudas del jefe, líneas de Drive sin cerrar, nada que
  costear, sin porciones; lo que va «a gusto» no frena).
- No escribe datos. No toca `cash_movements` (I5), sagrados, permisos, stock ni Edge. Sin `pg_net`.

## Efecto en la métrica que ve el dueño (prod, solo lectura, 27-dic)
**Ninguno hoy.** Valen 26 fichas, todas de reventa y ligadas: 0 con otra ficha adentro, 0 sin nada que costear, 0 sin porciones, 0 con línea de
Drive pendiente; 0 revisiones de jefes y 0 retiros. La regla de las porciones: una sola línea de preparación va en porciones, en un borrador sin rinde. Desde que se publiquen fichas con dudas, Salud va a dar **menos** que sin la 321 (lo mismo que Costos).

## Orden
Después de la 309 (#648) y la 312 (#652): la guarda se para si falta alguna o si cambió algo de lo que usa. No depende de la 308, 310, 311 ni
313 a 320. Probada sobre las 308 a 320 de sus ramas reales (en la
base local la 318 y la 320 no terminaron de aplicarse, por objetos de prod que ahí faltan; no tocan el recetario) y sobre 309 + 312 solas. El parche pendiente del #652 cambia comentarios y un bloque de
aviso, no funciones: no mueve estas huellas; aun así, el paso 2 de «Antes» lo comprueba.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: ninguna fila `321`.
2. `select p.oid::regprocedure, md5(p.prosrc) from pg_proc p where …`:

| Función | md5 antes | md5 después |
|---|---|---|
| `_recetario_arbol_error` | `1744d42979865c6a7c31f366c5a9b631` | `d535dd2a16c5ab409fecad49e7c4f104` |
| `inv_recetas_salud` | `b27bba4c6b75b75a2a17759ba5e87008` | `66dee78f626276505b32110eeaecb662` |
| `inv_receta_costos` | `e3d642f785bcc55a34593233e4651792` | `916984fb61e40aafe5fa2172d746166b` |
| `inv_receta_lote_deshacer` | `8eb6d1d8c3cd5fc00125660804dc0bc6` | `00c53e4a1e0ed13e90fea6e3ac65480b` |
| `_recetario_vigente` (no se toca) | `fec6bd041151ca5a0da3cc5b007847f1` | igual |
| `_recetario_dudas` (no se toca) | `5557085eaa92e4c62e36ca386bb2f6fe` | igual |
| `_recetario_turno_publicar` (no se toca) | `bed8789e327f1cbd09c54e84bdcc49b0` | igual |

3. Anotar los tres porcentajes de «Salud».

## Después (solo lectura)
1. Ledger: una fila `321` con su `name`; «Supabase Preview» en success.
2. Los md5 de «después» y dos disparadores: `trg_inv_receta_versiones_arbol` y `trg_inv_receta_retiros_arbol`.
3. «Salud» con los mismos porcentajes que antes, y «con costo confiable» igual al de «Costos».
4. Si el registro trae el aviso «321: ya había fichas para corregir», esas fichas se corrigen antes de cargar combos.

## Prueba (Postgres 16 local; nada en staging)
`scripts/sql/321_pruebas.py`: 29 de 29 y 32 mutaciones, en las dos bases de «Orden». Incluye 25 historias al azar de publicar, deshacer y anular,
comparadas con otra cuenta (299 pasos entraron y 51 se rechazaron; ninguno mal), y 60 bases al azar donde Salud = Costos.
`scripts/sql/321_concurrencia.py`, dos sesiones reales: 9 de 9, con tres mutaciones que dejan entrar el círculo (incluye un retiro por script mientras otro publica).
P2 (229 fichas, 700 códigos, 16 000 líneas, 5 fechas futuras): Salud 58 a 68 ms · guardar un combo de 10 platos 10 a 14 ms · publicarlo 27 a 29 ms · un lote de
112 fichas que llevan otras 2,3 a 2,9 s (en la ronda 1, con la máquina más cargada, 3,2 a 4,9; sin la regla nueva, 1,4 s).
**Tope de 8 s:** el verificador estima 3 a 4 s en prod para las 173 fichas juntas; con fechas futuras y variantes en los dos locales podría pasarse.
Si se corta no se publica nada y la pantalla lo dice («Tardó demasiado…, con menos fichas»). Partir en tandas va en otro PR.

## Criterios de parada
La guarda se para · «Supabase Preview» no queda en success · «Salud» cambia algún porcentaje.

## Vuelta atrás
`scripts/sql/321_rollback.sql` como migración nueva (regla 10) y el revert del código. No depende de que haya combos y no toca datos; devuelve los cuatro
cuerpos y lo comprueba. Sin la 321 un círculo puede volver a entrar: no se cargan combos. La vuelta atrás de la 312 va después de esta (antes, se para).

## Firma y bitácora
Pendiente.
