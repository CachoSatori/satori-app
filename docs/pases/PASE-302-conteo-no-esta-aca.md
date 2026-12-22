# PASE-302 · Al contar: «No está en este lugar» — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), **después de la
> 301** (la guarda lo exige). Rama `claude/conteo-no-esta-aca`. Pedido del dueño (21-dic).

## Qué pasa y qué no

- **Pasa:** cada producto sin número se contesta con un número, «No hay (0)» o «No está en este lugar». Con todo respondido, el
  lugar es completo. Al **aprobar**, los marcados salen del lugar, con quién y cuándo. En «Consumo» ese lugar deja de pedir
  número; sin otro lugar, «sin lugar», nunca cero.
- **Dejar un producto en el lugar** deja el conteo a medias: solo el owner (decisión del dueño, 21-dic); al manager, 42501. Un conteo
  con 0 números se aprueba **solo si el lugar queda vacío** (todo «no está» y salen todos; ronda 3); si algo queda, no.
- **Un envío que no cambia nada** no le quita la aprobación a un lugar aprobado a medias (pasaba con la 301), **salvo** que sea
  completo y el lugar ya no tenga faltantes: entra completo, como en la 301 (ronda 3). Recontar el mismo número renueva su hora.
- **Reconteo pedido** que con lo nuevo deja el lugar sin faltantes: queda completo aunque llegue como parcial (ronda 3).
- **App vieja que aprueba** un conteo con «no está»: P0001 con «desconocido» y «actualizá la app» (la app vieja muestra «Ese conteo
  ya no está: actualizá la lista», el único texto suyo que pide actualizar; la nueva, «Actualizá la app»).
- **No cambia:** I16, reconteo, «a confirmar», `_inv_anclas`, `inv_stock`, `_inv_banda`, caja (I5), Edge ni sagrados.
- **Esquema:** tabla `inv_conteo_no_esta` (RLS sin políticas ni permisos; se lee por la revisión), columna
  `inv_conteo_envios.cambiadas` y firma nueva `inv_conteo_aprobar(uuid, uuid[])` (se borra la de un argumento; llamarla solo con
  `p_envio` sigue andando).

## Huellas (md5 de prosrc sin espacios; la migración para si las de «antes» no coinciden)

| Función (cuerpo de) | antes | después |
|---|---|---|
| `inv_conteo_aprobar` (301) | `ab5d5d0d5ea4d8ae672894fb69a3db50` | `511289872cb04073de631f769ce2ab7e` |
| `inv_consumo_real` (301) | `1c7d24bf6e25f3c6355f51fdec713bb9` | `c91c89992a9e9d8b4c5998ad222b2d9c` |
| `_inv_conteo_guardar` (301) | `81cee1ac9010b902315bc5f00aaa8cbf` | `9c3edfc5b68eead259f1bbf24d1c2311` |
| `_inv_conteo_catalogo` (301) | `f9ceb5458131d325c8bd076b3ebafff4` | `c793e81732d58ac9602f097f53e741f8` |
| `inv_conteo_revision` (254) | `0b650949308faec3c6d8a74ede16571a` | `24625b50ea9730d9dd875cfceb9fa39e` |

## Prueba (21-dic)

- **Postgres 16 local, base con la 301** (`scripts/sql/302_pruebas.py`): «302-OK 86 casos (24 mutaciones caen)», con rollback (ronda 3).
  Los 55 casos de la 301 corridos con los cuerpos de la 302 encima: 55 de 55 (14 mutaciones caen). Dos sesiones a la vez
  (enviar, aprobar y sacar cruzados): sin trabas y sin perder respuestas.
- **Vecina 291 con la 301 y la 302** (`291_pruebas.py --aplicada`): 40 de 40; sus mutaciones M1 y M7 buscan textos que cambiaron
  y no corren (las cubren M05 de la 301 y M08 a M10 de la 302). **P2:** triple sintético, máximo 0,3 s (tope 2 s).
- **Toques en Chrome** (390 × 844 y 1024 × 768, datos ficticios, sin base): contar, responder la lista, terminar y aprobar.
  Doble toque a 120 y 250 ms en el lugar, el teclado, la lista y «Terminar»: 28 de 28 contestan un solo producto.
- **Staging: no se corrió nada.**

## App y base de versiones distintas

| App | Base | Qué pasa |
|---|---|---|
| vieja | nueva | Cuenta igual; no borra respuestas «no está» ya guardadas. **No puede aprobar** un conteo que las traiga: hay que actualizar la app |
| nueva | vieja | No ofrece «No está en este lugar» (el catálogo no trae `acepta_no_esta`) y todo sigue como antes |

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                         -- antes 301 · después 302
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where pronamespace = 'public'::regnamespace and proname in ('inv_conteo_aprobar', 'inv_consumo_real', '_inv_conteo_guardar',
   '_inv_conteo_catalogo', 'inv_conteo_revision', '_inv_anclas', 'inv_stock', '_inv_banda') order by 1;
-- después: respuestas por estado (sin nombres)
-- select estado, count(*) from public.inv_conteo_no_esta group by 1;
commit;
```

## Criterios de parada

Guarda que no coincide · un producto sale de un lugar sin aprobación · `inv_stock` cambia sin aprobar nada.

## Vuelta atrás

`scripts/sql/302_rollback.sql`, como migración nueva (regla 10). Lo que ya salió de un lugar queda afuera (se reubica en «Ubicar
productos»). Un completo sin aprobar con respuestas «no está» vuelve a «a medias». La tabla queda como rastro.

## Firma y bitácora

**Aplicada en prod el 21-dic-2026** por merge → Branching: #613, merge `213519f8` (18:21 CR, hora del merge en git). Firma del dueño por pop-up: «Firmo, mergear ahora» sobre `db673cb1`. Verificador independiente: listo. Staging: app de `main` y app del PR contra la 302, OK. Gate verde.

Verificado en prod por la sesión coordinadora tras el merge (solo lectura): ledger 302 · huellas de las 5 funciones iguales a las de este PASE · `_inv_anclas`, `inv_stock` y `_inv_banda` sin cambio · tabla nueva con RLS y sin lectura para `anon` ni `authenticated` · conteos sin cambio.

Decisión del dueño: un lugar donde todo quedó «no está» lo aprueban el manager y el owner. El «Staging: no se corrió nada» de «Prueba» quedó escrito antes. Hora en que se aplicó: no consta.
