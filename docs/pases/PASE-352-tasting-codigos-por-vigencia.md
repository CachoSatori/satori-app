# PASE 352 · Tasting de Año Nuevo: personas, códigos por vigencia y bloque aparte — SIN FIRMA

**Vía:** merge → Branching: aplica la 352 **y** vuelve a desplegar `ingest-ndf` (cambia `src/shared/ndf/ingestNdf.ts`, que va adentro).
La firma cubre las dos cosas. **Firma:** pendiente, sobre el SHA de cabeza del PR.
**Necesita:** la 284 y la 306 (en prod). **Orden con otros PR (R16):** si entra antes que un número menor (308–351), ese se
renumera. Va después del pase del 6-ene, de la 350 y de la 351, salvo que el dueño decida otra cosa.

| Archivo | sha256 |
|---|---|
| `supabase/migrations/352_tasting_codigos_por_vigencia.sql` | `b5ce2e9594a2b57e15295f4b2d60e0bfe444e055c9514d5373e4a525f98a3180` |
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
- Batería: 34/34. Las siete funciones quedaron con la misma huella que en local.
- Paridad con ventas reales: nov y dic de 2024 y 2025 (más el año 2025), 22 comparaciones, **0 diferencias**. En
  `pos_ventas_productos` se compara sin el dato nuevo del final (la vigencia), que llevan solo los códigos reutilizados.

| Función (mejor de 2, ms) | antes | después |
|---|---|---|
| `pos_ventas_productos` · dic-25 / año 25 | 76 / 799 | 90 / 884 |
| `pos_ventas_mix` · dic-25 / año 25 | 221 / 2506 | 237 / 2497 |
| `pos_mi_rendimiento_equipo` · dic-25 | 490 | 524 |
| `club_excepciones__nucleo` (un tipo) · dic-25 | 65 | 65 |
| `pos_ventas_tasting` · una noche ficticia | — | 8 |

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
