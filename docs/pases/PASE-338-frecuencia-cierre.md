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

Los productos de un lugar en una fecha vieja son los que tenía al cerrar esa ventana: mover algo hoy no cambia si aquel conteo ancló.

## Huellas

| Archivo | sha256 |
|---|---|
| `supabase/migrations/338_conteo_frecuencia_cierre.sql` | `c2f06234486480adddf22f39274e48d66dd9c34cf2b4ca7c088224de1f63b75e` |
| `scripts/sql/338_rollback.sql` | `dd41da1e1badf3333465ed0ad83e7002b00d2bf554488c2f39e5446acf1de3de` |

| Función (md5 de prosrc sin espacios) | antes | después |
|---|---|---|
| `_inv_conteo_guardar` | `9c3edfc5b68eead259f1bbf24d1c2311` (302) | `834ed1b07b40d32d4dc5decd2dacc729` |
| `_inv_anclas` | `ace1a4e02d1e095ef89b78565a4bd070` (249) | `c0f434af25b45a8ba8fa8769b064b626` |
| `_inv_cierre_resumen` | `86d98804fd8ca2774e64b04e55450327` (307) | `6ef5073eef926e5c6a7e56ac9fb627dd` |
| `_inv_reconteo_tapar` (solo su cuenta) | `c3bf3ba921025cf30e3223e5a1ba81b2` (323) | `f80ffb39b97b5247ab65566c76ad01df` |
| `_inv_lugar_no_tocan` · `_inv_lugar_no_toca` | no existen | `afcb7d4dd06951fcb954b3d4ad1015bf` · `3c5d86c2670121f813a8e26a6ef6c374` |

## La Edge

`conteo-cierre-email`: cambia solo `correo.ts` (texto). Entra en cualquier orden: sin las claves nuevas, el correo es idéntico, byte por byte; con la Edge vieja y la 338,
sale el correo de siempre sin la línea de lo que no tocaba. Leer versión y `verify_jwt` antes y después: tiene que seguir en `false` (config.toml).

## Pruebas (29-dic)

- **Local, Postgres 16**, base armada desde las migraciones hasta la 337 con la 314, la 316 y la 323. `python3 scripts/sql/338_pruebas.py | psql …`:
  **338-OK, 28 casos, caen las 33 mutaciones**, con la vuelta atrás. Sin filas, una secuencia de guardar, ver, cerrar, reconteo y stock contesta letra por letra lo
  mismo, y 24 lecturas de volumen también (480 productos, 17 lugares, 27 fechas).
- **P2, local, lo más lento:** anclas 7 ms, resumen del cierre 13 ms y stock 24 ms con 256 reglas; con 36 decisiones más por producto y cuatro lugares siempre pendientes,
  121, 179 y 234 ms. Una versión anterior armaba los tramos por lugar y fecha y llevaba «Stock» a 18 s con ese volumen: la encontró la batería de la 337, y quedó el caso T04.
- **Baterías de la 307, 314, 323 y 337** corridas sobre la base sin y con la 338: contestan lo mismo. La mutación X29 de la 307 ya no encuentra su texto. En la 323, el caso s03
  a veces da rojo solo, porque busca «50» en un texto con un identificador al azar (visto una vez, y no volvió en seis corridas más; no es de la 338).
- **Vuelta atrás:** el volcado del esquema antes y después de ir y volver es idéntico.
- **Correo:** 25 pruebas; el de un cierre guardado es idéntico al de antes. No se mandó ninguno.

**Sin probar:** staging (Postgres 17; le faltan las seis migraciones de antes), la tablet real y el correo en un cliente de verdad.

## Para la parte 4 y para saber

1. **Aprobar por lugar** («Ver conteos», `inv_conteo_aprobar`) no cambió: un «no se cuenta» muy distinto y sin confirmar todavía frena esa aprobación, y un lugar guardado
   por partes al que solo le faltan mensuales se aprueba ahí como «a medias». El cierre del jefe lo deja completo.
2. **Pedir reconteo de un lugar entero** pide todos sus productos, también los que no tocan.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('_inv_conteo_guardar', '_inv_anclas', '_inv_cierre_resumen', '_inv_reconteo_tapar', '_inv_lugar_no_tocan', '_inv_lugar_no_toca') order by 1;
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
