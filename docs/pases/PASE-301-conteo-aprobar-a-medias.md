# PASE-301 · Un conteo a medias se puede aprobar y vale lo contado — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/aprobar-conteo-a-medias`. Decisión del dueño (21-dic): «Sí, que valga lo contado».

## Qué pasa y qué no

- **Pasa:** el **owner** aprueba un lugar a medias. En «Consumo» valen los productos con número; los demás salen «sin contar»,
  nunca cero. Seguir contando ese lugar reemplaza el envío, conserva lo contado y queda **sin aprobar**.
- **No cambia:** el manager no aprueba a medias; I16, reconteo, «a confirmar», reemplazado y prueba, igual. `_inv_anclas`,
  `inv_stock` y `_inv_banda` no se tocan: un parcial aprobado **no ancla** el área. Sin datos, caja (I5), Edge ni sagrados.
- **La regla de la tabla** `inv_conteo_envios_check1` («aprobado solo si es completo») pasa a
  `inv_conteo_envios_aprobado_tipo_ck` (completo o parcial). Sin ese cambio, aprobar daba error de la base.

## Huellas (md5 de prosrc sin espacios; la migración para si las de «antes» no coinciden)

| Función (cuerpo de) | antes (= prod, 21-dic, ledger 299) | después |
|---|---|---|
| `inv_conteo_aprobar(uuid)` (296) | `45b0d3c7a2d59c77c177074c5bb84a39` | `ab5d5d0d5ea4d8ae672894fb69a3db50` |
| `inv_consumo_real(text,text,date,date)` (291) | `610f226aed183451743a66f1e3fb1e69` | `1c7d24bf6e25f3c6355f51fdec713bb9` |
| `_inv_conteo_guardar(…)` (271) | `025964906884086ee0e3b2d8f27379b2` | `81cee1ac9010b902315bc5f00aaa8cbf` |
| `_inv_conteo_catalogo(text,text)` (287) | `be7791630f4e8005443447f0ed800234` | `f9ceb5458131d325c8bd076b3ebafff4` |
| `_inv_lugar_envio_abierto(uuid)` (270) | `74c77a4667ab6edc0b7205d7ca18127a` | `bd16a870ac56e61d3ae861837260fbcc` |

Sin tocar: `_inv_anclas` `ace1a4e02d1e095ef89b78565a4bd070` · `inv_stock` `5098d5d382337382448b10fe9eabdec2` · `_inv_banda`
`416e50ac795d67b17105c03c07844bcc`.

## Prueba (21-dic)

- **Postgres 16 local, con los archivos reales** (`scripts/sql/301_pruebas.py`): «301-OK 60 casos (14 mutaciones caen)». Incluye
  el rollback con 10 parciales aprobados y la forma del 14-dic (146 productos: 87 → 126).
- **Vecina 291 con la 301 aplicada** (`291_pruebas.py --aplicada`): 40 de 40. Su mutación M1 busca un texto que la 301 cambió y
  no corre; la reemplazan M04 y M05 de la 301.
- **P2** (triple sintético de la 291: 783 productos, 10 062 líneas, 30 000 movimientos): Cocina 0,5 s; 8 semanas, 1,5 s (tope 2 s).
- **Staging: no se corrió nada.**

## Lectura antes y después (solo lectura)

- **Antes:** `scripts/sql/301_lectura.sql`. En prod, el 21-dic: 146 productos · 87 con número · **126 si se aprueban los 3 parciales**.
- **Después del merge:** ledger 301 con una fila, las 5 huellas de «después», las 3 sin tocar y «Supabase Preview» en success.
- **Después de que el owner apruebe los 3 de Cocina del 14-dic**, la misma lectura tiene que dar 126 en `con_parciales_aprobados`, y
  «Consumo» de Cocina con «Hasta» 14-dic, 126 con total ese día. `inv_stock` de Cocina, igual que antes.

## Criterios de parada

Guarda que no coincide · `inv_stock` o las anclas de un área cambian al aprobar un parcial · un lugar aprobado a medias no deja
seguir contando.

## Orden y vuelta atrás

- **R16:** la 300 es del #611. Si la 301 entra antes, la 300 queda por debajo del ledger y **se renumera la del #611**. Ninguna usa
  funciones de la otra.
- La base y la app pueden entrar en cualquier orden: con la app vieja se sigue contando un lugar aprobado a medias; con la base
  vieja, «Aprobar a medias» da error y no cambia nada.
- **Vuelta atrás:** `scripts/sql/301_rollback.sql`, como migración nueva (regla 10). Los parciales aprobados vuelven a «sin
  aprobar»; quién y cuándo queda en `inv_conteo_parciales_301`, sin acceso por la API. Ningún número se borra.

## Firma y bitácora

**Aplicada en prod el 21-dic-2026** por merge → Branching: #612, merge `6646ab6` (12:17 CR, hora del merge en git). Firma del dueño por pop-up: «Firmo #612» sobre `ef8db19b`. Verificador independiente: sin bloqueos en el código; P2 y pantallas en staging OK. Gate verde (según el mensaje del merge).

Ledger de prod en 301 el 21-dic (leído por la sesión coordinadora). Hora en que se aplicó, lecturas previas y humo de después: no consta. Lo de staging es del mensaje del merge; el «Staging: no se corrió nada» de «Prueba» quedó escrito antes.
