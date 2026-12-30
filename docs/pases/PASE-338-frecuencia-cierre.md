# PASE-338 · Qué se cuenta y cada cuánto, parte 3: guardar, anclas, cierre y correo usan la regla — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), que también publica la Edge
> `conteo-cierre-email` (regla 2). Rama `claude/conteo-frecuencia-cierre`. **Orden: 314 → 316 → 323 (#690) → 332 (#719) → 336 (#723) → 337 (#724) → 338.**
> La guarda frena si falta la 323 o la 337, o si alguien cambió los cuerpos. Al mergear esas, este PR se pasa a `main`.

## Qué pasa y qué no

- **Al aplicarla no cambia nada:** sin filas en `inv_conteo_frecuencia`, las cuatro funciones contestan lo mismo, clave por clave.
- **Con la lista cargada:** un lunes sin los mensuales cierra «completo» y el stock arranca de ese conteo. Un lugar donde ese día no toca nada no frena el área.
- **La tablet sigue pidiendo todo** (parte 4) y las dudas no cambian (parte 5, 339). La app vieja sigue entrando igual.
- **Los cierres ya guardados no cambian:** son una foto, y su correo sale idéntico.
- **No escribe ningún dato** al aplicarse. Sin caja (I5), pagos, sagrados, `pg_net` ni cron.

## Cómo se decide

| Caso | Qué pasa |
|---|---|
| Mensual sin número, un lunes | No falta. El correo dice cuántos y qué día tocan |
| Mensual con número, un lunes | Vale y suma en «contados» y en el total. Si es muy distinto, hay que confirmarlo, como cualquiera |
| Mensual sin número, un día 1 | Falta, como hoy |
| «No se cuenta», con o sin número | No falta. El número se guarda y nadie lo lee; tampoco frena si es muy distinto |
| Lugar con productos y ninguno toca | No frena el ancla. Sale por nombre en `lugares_no_tocan` |
| Lugar **sin productos** | Sigue frenando, como hoy |
| Producto que decían que «no está acá» y ese día no tocaba | Sale del lugar igual; no cuenta como falta |
| Reconteo pendiente (323) | Igual que antes: frena hasta que esté todo lo pedido, toque o no ese día |
| Decisión tomada el mismo día, y conteo hecho antes sin señal | Vale la regla de antes (337): guardar lo vuelve a mirar con el conteo ya adentro |
| Lugar guardado «completo» cuando algo no tocaba, y después vuelve a tocar | Al cerrar y al anclar vale la regla de **ese momento**: falta, no es «listo» ni «vale», y el área no ancla |
| Lo pedido a recontar, mensual o «no se cuenta» | La tablet ve los mismos totales si antes hubo número, «no está» o nada |

**El «completo» se decide al leer** (`_inv_envios_incompletos`), no con lo que valía al guardar. El caso: V está en A y en B; se decide «no se cuenta»; B se guarda sin V; llega A, contado
antes sin señal con V = 3; la decisión pasa a la fecha siguiente y a B le falta V. Si B ya estaba aprobado, o es de la otra área, no se reabre solo: ese día no ancla y
se arregla pidiendo el reconteo de V en B. «Ver conteos» lo sigue mostrando aprobado «completo».

## Lo que sí puede mover un ancla vieja

Mover, sacar o sumar un producto en un lugar no la mueve: valen los que tenía al cerrar esa ventana. Tampoco una regla cargada desde la app: rige de la próxima fecha en adelante.

**Una regla con fecha pasada sí puede moverla.** Solo entra por un script firmado (332); la app no la deja cargar:

- **Corrección a «semanal»** (o a «mensual», si era día 1): el producto pasa a tocar ese día, y esa fecha **deja de anclar** si ahora falta. Pasa en dos casos: el lugar se
  guardó completo sin él porque no tocaba, o nadie contó el lugar porque ahí no tocaba nada.
- **A «no se cuenta»** (o a «mensual», si no era día 1): esa fecha **puede pasar a anclar** si en un lugar sin conteo completo ya no toca nada: deja de frenar. Da igual que no lo
  haya contado nadie o que haya quedado contado a medias.

Antes de firmar un script así, correr la lectura de anclas de abajo antes y después.

**Activar o inactivar un producto también**, porque la base no guarda desde cuándo está inactivo. Alcance: solo un lugar que ese día **nadie contó** y donde ese producto decide si algo tocaba. Inactivar hoy el único semanal de
ese lugar puede hacer que una fecha vieja pase a anclar; reactivarlo, que deje de hacerlo. Un lugar contado completo no cambia por esto. Cerrarlo pide guardar esa fecha: otra migración.

## Huellas

| Archivo | sha256 |
|---|---|
| `supabase/migrations/338_conteo_frecuencia_cierre.sql` | `a800f913f8af965e4237a45786695ba1034602a749d4c10065943a23435e4c06` |
| `scripts/sql/338_rollback.sql` | `dec913c186b490a629cce84559d1f1f5546bbbd8ad55a37e6bc0c2a6ebd40ed3` |

| Función (md5 de prosrc sin espacios) | antes | después |
|---|---|---|
| `_inv_conteo_guardar` | `9c3edfc5b68eead259f1bbf24d1c2311` (302) | `834ed1b07b40d32d4dc5decd2dacc729` |
| `_inv_anclas` | `ace1a4e02d1e095ef89b78565a4bd070` (249) | `1487158dbb7a5c3e7112a87bf6ca8d0e` |
| `_inv_cierre_resumen` | `86d98804fd8ca2774e64b04e55450327` (307) | `47801d572e6c009eede429f30b4e73d8` |
| `_inv_reconteo_tapar` (solo su cuenta) | `c3bf3ba921025cf30e3223e5a1ba81b2` (323) | `f80ffb39b97b5247ab65566c76ad01df` |
| `_inv_lugar_no_tocan` · `_inv_lugar_no_toca` | no existen | `afcb7d4dd06951fcb954b3d4ad1015bf` · `3c5d86c2670121f813a8e26a6ef6c374` |
| `_inv_envios_incompletos` | no existe | `78b39b75083f43f6a64a900eecc0699a` |

## La Edge

`conteo-cierre-email`: cambia solo `correo.ts` (texto). Entra en cualquier orden: sin las claves nuevas, el correo es idéntico, byte por byte; con la Edge vieja y la 338,
sale el correo de siempre sin la línea de lo que no tocaba. Leer versión y `verify_jwt` antes y después: tiene que seguir en `false` (config.toml).

## Pruebas (29-dic)

- **Local, Postgres 16**, base armada desde las migraciones hasta la 337 con la 314, la 316 y la 323. `python3 scripts/sql/338_pruebas.py | psql …`:
  **338-OK, 36 casos, caen las 52 mutaciones**, con la vuelta atrás. Sin filas, una secuencia de guardar, ver, cerrar, reconteo y stock contesta letra por letra lo
  mismo, y 24 lecturas de volumen también (480 productos, 17 lugares, 27 fechas).
- **Ronda 2, con las pruebas del verificador** (no se cambiaron): 400 secuencias al azar sin filas, idénticas; 250 con filas, ningún «completo» con faltante ni sin ancla.
  Lo único que marcan ya era así: un aprobado con reconteo pedido sigue valiendo hasta que llegue el nuevo (256).
- **30-dic, tres casos más** (s22 a s24, mutaciones I7 a I9) para `_inv_envios_incompletos`: una decisión cargada después de recibir el conteo no lo libraba; lo importado
  queda como estaba; un «no está» es una respuesta. Cada uno con su gemelo que sí tiene un faltante. La 338 no cambió.
- **P2, local, lo más lento:** anclas 24 ms, resumen del cierre 35 ms y stock 47 ms con 256 reglas; con 36 decisiones más por producto y cuatro lugares siempre pendientes,
  325, 134 y 431 ms. Una versión anterior armaba los tramos por lugar y fecha y llevaba «Stock» a 18 s con ese volumen: quedó el caso T04.
- **Baterías de la 307, 314 y 323, 30-dic.** Cada una sobre la base de su momento: 307-OK 118 casos, 314-OK 127 y 323-OK 92 (en la 323, V01 compara permisos: pide que
  `inv_conteo_pedir_reconteo` no traiga `service_role` de los permisos por defecto; su vuelta atrás no se lo devuelve).
  Con todo puesto, sin volver a aplicar su migración ni su vuelta atrás: contestan lo mismo sin y con la 338. En las dos dan rojo los casos que miran la migración recién
  aplicada, su vuelta atrás o el pedido de reconteo de antes de la 323 (307: R10, G11, X13, X14, V03 · 314: A02, A03 · 323: F01, F02, F04, V03, V06, V07, V09).
  Con la 338 se suma una sola: la mutación X29 de la 307 ya no encuentra su texto. En la 323, el caso s03 a veces da rojo solo, porque busca «50» en un texto con un
  identificador al azar (no es de la 338).
- **Batería de la 337 sobre la 338:** cambian G03, V06 y M27, y es lo esperado: sus datos ponen a mano como «completo» un lugar al que le falta un producto que toca (G2, G7 y mensuales
  con una corrección hacia atrás). Dándoles ese número a G2 y sacando esos mensuales, G03 y V06 dan bien. Por `inv_conteo_guardar` ese «completo» habría quedado a medias.
- **Vuelta atrás:** el volcado del esquema antes y después de ir y volver es idéntico.
- **Correo:** 25 pruebas; el de un cierre guardado es idéntico al de antes. No se mandó ninguno.

**Sin probar:** staging (Postgres 17; le faltan las seis migraciones de antes), la tablet real y el correo en un cliente de verdad.

## Para la parte 4 y para saber

1. **Aprobar por lugar** («Ver conteos», `inv_conteo_aprobar`) no cambió: un «no se cuenta» muy distinto y sin confirmar todavía frena esa aprobación, y un lugar guardado
   por partes al que solo le faltan mensuales se aprueba ahí como «a medias». El cierre del jefe lo deja completo.
2. **Pedir reconteo de un lugar entero** pide todos sus productos, también los que no tocan.
3. **Lo guardado mientras no se contaba queda como «la vez pasada».** Si un producto que no se cuenta tenía un 3 de la tablet vieja y vuelve a contarse, el primer número
   se compara con ese 3: puede preguntar «¿seguro?» de más. No cambia el stock.
4. **Un reconteo cumplido de un lugar guardado por partes** lo deja a medias si se pidió sin «Terminar»; aprobado así desde «Ver conteos», no ancla aunque solo falten
   mensuales. El cierre del jefe, si no se aprobó antes, lo deja completo.
5. **La tablet vieja reabre el cierre** si manda, después de cerrar, un lugar donde ese día no tocaba nada: como cualquier conteo que llega tarde (307). El ancla no cambia, pero
   el jefe tiene que cerrar otra vez y sale otro correo. Se termina con la parte 4.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('_inv_conteo_guardar', '_inv_anclas', '_inv_cierre_resumen', '_inv_reconteo_tapar', '_inv_lugar_no_tocan', '_inv_lugar_no_toca', '_inv_envios_incompletos') order by 1;
select l.id, x.area, (select array_agg(a.fecha order by a.fecha) from public._inv_anclas(l.id, x.area, current_date) a)
  from public.locations l cross join (values ('barra'), ('cocina')) x(area) order by 1, 2;   -- las mismas fechas antes y después
select count(*) from public.inv_conteo_frecuencia;
rollback;
```

## Criterios de parada

Guarda que no coincide · una fecha ancla de menos, o de más sin filas de frecuencia · un cierre «completo» al que le falta un semanal · «Stock» en más de 3 s ·
la Edge con `verify_jwt` distinto de `false`.

## Vuelta atrás

`scripts/sql/338_rollback.sql`, como migración nueva (regla 10): vuelve a los cuerpos de la 302, la 249, la 307 y la 323. Va antes que la de la 337 y la de la 323. No hay datos
que devolver; un conteo que se guardó «completo» sin los mensuales queda completo, y un área que ancló sin contar un lugar donde no tocaba nada deja de anclar en esa fecha.
La Edge nueva funciona sin la 338.

## Firma y bitácora

| Fecha y hora (CR) | Quién | Qué | Resultado |
|---|---|---|---|
| | | | |
