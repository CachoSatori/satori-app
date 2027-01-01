# PASE 352 · Tasting de Año Nuevo: personas, códigos por vigencia y bloque aparte — SIN FIRMA

**Vía:** merge → Branching: aplica la 352 **y** vuelve a desplegar `ingest-ndf` (cambia `src/shared/ndf/ingestNdf.ts`, que va adentro).
La firma cubre las dos cosas. **Firma:** pendiente, sobre el SHA de cabeza del PR.
**Necesita:** la 284 y la 306 (en prod). **Orden con otros PR (R16):** si entra antes que un número menor (308–351), ese se
renumera. **La 352 va al final**: después del pase del 6-ene, de la 320, la 331, la 350 y la 351.

## Choques con otros PR (hay que rehacer partes de la 352)

| PR | Migración | Qué tocan las dos | Qué hacer |
|---|---|---|---|
| #683 | 320 | `_pos_mix_facturas` (la 320 la reemplaza entera y cambia la cuenta de la categoría) | Rehacer esa edición sobre el cuerpo que deje la 320 |
| #717 | 331 | `club_excepciones__nucleo` (la 331 la edita por fragmentos) | Rehacer esa edición sobre el cuerpo que deje la 331 |

Con la 320 o la 331 puestas, la guarda de la 352 **se para sin tocar nada**: está hecha contra los cuerpos de hoy. Antes de pedir la
firma hay que rehacer las dos ediciones, sus huellas de antes y de después (en la 352 y en su vuelta atrás), la batería con sus
mutaciones, la paridad y los tiempos. Los sha256 de abajo cambian. Al revés tampoco pasa: con la 352 puesta, se paran la 320 y la 331.

**Conflicto de texto** (sin migración) con #678 y #681: los tres cambian `src/modules/ventas/VentasProductos.tsx` y la guía 6.4. El último
en entrar trae `main` y vuelve a ubicar el bloque «Tasting» debajo de «Mix por persona», y su punto en la guía.

## Pendiente del dueño: hasta cuándo el 192 es TASTING
La regla queda **abierta** (sin fecha final). Se cierra cuando el dueño confirme hasta cuándo se usa el 192 como TASTING. Hasta entonces,
si el PoS le da otro uso, sus unidades van a seguir contando personas. Para cerrarla hacen falta las dos cosas: `hasta` en `REGLAS_TASTING`
(`src/shared/ndf/tastingNdf.ts`, va con el Edge) y `hasta` en las filas de `pos_producto_vigencias` (otra migración). Lo mismo vale para
680, 691 y 694, que mientras tanto no salen en las excepciones del Club cuando van a ₡0.

| Archivo | sha256 |
|---|---|
| `supabase/migrations/352_tasting_codigos_por_vigencia.sql` | `4ab7ab0caf29ed525eb169992f562f06031aabf3d46ed4f800928d63c34eae1d` |
| `scripts/sql/352_rollback.sql` | `242d2e98878f8b552382f293dc4839cbc133c44b7d28faa198593bad2836a6b9` |

## Qué pasa y qué no
- **Edge:** personas = el mayor entre PAX (677 + 2 × 678) y unidades de TASTING (192), en facturas y mesas abiertas, solo santa-teresa y
  desde la jornada del 31-dic-2026. Se guarda en `pax` y `pax_articulo`; todas las pantallas lo leen de ahí sin cambios.
- **Base:** tabla `pos_producto_vigencias` (cerrada a la API), función nueva `pos_ventas_tasting` y seis funciones editadas con guarda md5.
- **No:** `pos_ndf_ingestar`, `pax_alerta`, la venta neta, la regla de día de Ventas, caja, propinas ni sagrados.
- **No corrige lo ya guardado.** Lo que entró con el Edge anterior queda con las personas de entonces hasta un script de datos firmado (o
  hasta que el agente lo reenvíe). El bloque «Tasting» ya lo cuenta bien; «Resumen», «Equipo», Mi Rendimiento y el Club, no.

## Edge y migración: cualquier orden sirve

| Queda adelante | Qué pasa |
|---|---|
| El Edge nuevo, base sin la 352 | Las facturas entran igual (caso P00 de la batería). El bloque no aparece |
| La 352, Edge anterior | Entra como hoy. El bloque y los avisos dan bien; las demás pantallas, cuando llegue el Edge |

## Cuándo
De 23:30 a 09:00, con el local cerrado. Si alguna tabla está tomada más de 5 s, la migración se para sola.

## Lecturas previas en prod (solo lectura, 31-dic, ledger 307)
Las seis funciones y `_pos_jornada` tienen la huella que pide la guarda (md5 del cuerpo sin espacios): `_pos_mix_facturas` `fb4e744b…`,
`pos_ventas_productos` `30e85386…`, `pos_catalogo_productos` `230c1b36…`, `pos_producto_ajuste_guardar` `b66e3c91…`,
`pos_catalogo_absorber` `75d33295…`, `club_excepciones__nucleo` `f9b2a67b…`, `_pos_jornada` `c1bbb095…`. Repetirlas el día del pase.

## Prueba en staging (31-dic, `hwiatgic…`, transacciones descartadas; ledger 310 antes y después, sin filas de prueba)
- Batería: 34/34, con la primera versión de `pos_ventas_tasting`. Las seis funciones editadas no cambiaron desde entonces (misma huella).
- El motivo «cuenta dividida» se sumó después: la batería que lo cubre corrió en local (37/37); en staging se corrió solo la función
  nueva (misma huella que en local) para medirla.
- Paridad con ventas reales: nov y dic de 2024 y 2025 (más el año 2025), 22 comparaciones, **0 diferencias**. En
  `pos_ventas_productos` se compara sin el dato nuevo del final (la vigencia), que llevan solo los códigos reutilizados.

| Función (mejor de 2, ms) | antes | después |
|---|---|---|
| `pos_ventas_productos` · dic-25 / año 25 | 76 / 799 | 90 / 884 |
| `pos_ventas_mix` · dic-25 / año 25 | 221 / 2506 | 237 / 2497 |
| `pos_mi_rendimiento_equipo` · dic-25 | 490 | 524 |
| `club_excepciones__nucleo` (un tipo) · dic-25 | 65 | 65 |
| `pos_ventas_tasting` · 31-dic-2026 (primera / siguientes) | — | 155 / 18 |
| `pos_ventas_tasting` · un mes, 222 cuentas con «tasting» | — | 176–265 |
| `pos_ventas_tasting` · un año, 1.940 cuentas con «tasting» | — | 1712–1849 |

Las dos últimas usan el plato más vendido como si fuera tasting: mucho más que lo real. En la primera forma de la función, el segundo
pedido de un año tardó 20 s (plan malo de Postgres); se reescribió sin esas uniones y da las mismas cuentas.

## Humo después
1. Ledger 352 con una fila; `ingest-ndf` con versión nueva y `verify_jwt` igual; siguen entrando facturas (latido < 3 min).
2. `select codigo, desde, hasta, nombre, categoria, tipo from pos_producto_vigencias order by 1, 2`: 8 filas; los nombres de antes son los viejos.
   Si falta alguno o dice «TASTING», parar: el nombre de antes no salió bien.
3. `pos_ventas_tasting('santa-teresa', '2026-12-31', '2026-12-31')` como owner: contra el cierre del 31.
4. «Resumen» y «Productos» de un mes viejo: las mismas cifras que antes.

## Criterios de parada y vuelta atrás
Se para si la guarda corta, si dejan de entrar facturas o si cambia una cifra de un mes viejo.
- **Base:** `scripts/sql/352_rollback.sql` (probado en local: las seis huellas vuelven). El `.sql` de la 352 se queda (regla 10).
- **Edge:** revert del cambio en `src/shared/ndf/` por PR. No hace falta volver los dos juntos.

## Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | dueño | firma sobre el SHA (pendiente) |
