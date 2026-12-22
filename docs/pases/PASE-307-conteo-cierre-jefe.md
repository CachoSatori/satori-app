# PASE-307 · El jefe del área cierra el conteo, y el contador recibe el correo — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), que aplica la
> migración **y** despliega la Edge `conteo-cierre-email` (regla 2). Rama `claude/cierre-conteo-correo`. Decisión del dueño (22-dic).
> La 306 (#631) ya está en `main`. La 307 no depende de la 305 ni de la 306. La 305 (#619) queda por debajo: al retomarse toma número nuevo (R16).

## Qué pasa y qué no

- **Pasa:** en Satori Conteo, el jefe de Barra o Cocina toca «Cerrar conteo», ve qué falta y confirma, completo o a medias. Con el cierre
  vale lo contado y sale un correo al contador. Un lugar contado por partes y sin faltantes vale **completo** aunque nadie toque «Terminar conteo». El contador, el owner y el manager del local reabren o piden reconteo, con motivo.
  Desde las 20:00 del día del conteo, un área sin cerrar sale en rojo en el Inicio de la gerencia.
- **Conteo anterior:** si cambió la fecha (el 1-ene) y el del 28-dic quedó contado sin cerrar, o su correo sin salir, la tablet y el Inicio
  lo siguen avisando y se puede cerrar o reenviar. Si ese día no contó nadie, no hay nada que cerrar y no avisa.
- **Rige desde el conteo del 28-dic-2026** (`inv_conteo_areas.cierre_desde`). Los del 14 y del 21-dic no tienen cierre ni se tocan.
- **No cambia:** `inv_conteo_aprobar` (convive), `_inv_conteo_guardar`, `_inv_anclas`, `inv_stock`, `inv_consumo_real`, caja (I5), sagrados.
- **Esquema:** tabla `inv_conteo_cierres` (RLS sin políticas ni grants), columnas `inv_conteo_areas.cierre_desde` e
  `inv_conteo_envios.cierre_id`, un trigger `after insert` en `inv_conteo_envios` (un envío que llega después del cierre lo reabre).
- **Permiso nuevo del contador:** `inv_conteo_pedir_reconteo` e `inv_conteo_cierre_reabrir`. No cuenta, no confirma y no aprueba.
  El dueño aprobó la excepción a «sin permisos nuevos del 23-dic al 5-ene» para usarlo el lunes 28 (22-dic).
- **Lugar activo sin productos:** `_inv_anclas` no ancla con uno así. No se cambió: el cierre queda «a medias» y la pantalla y el correo dicen
  cuál es. Se arregla dándolo de baja en «Lugares y orden».

## Secretos (los carga el dueño en el panel, ANTES del merge)

| Secreto | Estado | Para qué |
|---|---|---|
| `CONTEO_FROM_EMAIL` | **NUEVO** | Remitente: el mismo de los otros reportes, con la forma `Satori <correo>`. No está en el código porque el repo solo permite escribirlo en cuatro Edge (CLAUDE.md, excepción 2) |
| `VENTAS_DIA_CC_EMAIL` | confirmar que está | El correo del contador (lo usa `ventas-dia-contador` desde el 16-dic). Va en copia |
| `REPORT_TO_EMAIL`, `RESEND_API_KEY` | existen | Destino principal de los reportes y envío |

Sin el nuevo, el cierre anda igual y la app dice «El correo al contador no salió: falta configurarlo». Al cargarlo, «Reenviar».
Sin `VENTAS_DIA_CC_EMAIL`, el correo sale solo al del negocio, y la app y el Inicio lo dicen. Al cargarlo, «Reenviar» se lo manda **solo al
contador**, una vez. La `Idempotency-Key` sale del id del cierre y del contenido: el mismo envío repetido no duplica, y corregir el remitente o el
contador no choca con el 409 de Resend (misma clave con otro contenido, [24 h](https://resend.com/docs/dashboard/emails/idempotency-keys)).

## Orden

1. Cargar los secretos. 2. Lecturas de «antes». 3. Merge: Branching aplica la 307 y después despliega la Edge; Pages publica la app.
4. Lecturas de «después», y de la Edge: existe, `verify_jwt = false`, contenido igual a `main`. 5. En la tablet, «Actualizar».

App y base de versiones distintas: **app nueva, base vieja** → no hay «Cerrar conteo» y todo sigue como antes. **App vieja, base nueva** →
cuenta y aprueba igual; si manda algo con el área cerrada, entra y la reabre. **Edge todavía sin desplegar** → el cierre queda, el correo «no salió» y se reenvía.

## Huellas (md5 de `prosrc` sin espacios)

La migración para si no coinciden las de «antes». Reemplaza una sola función:

| Función | antes | después |
|---|---|---|
| `inv_conteo_pedir_reconteo` (296) | `015d7e79ecedd1ef85cb86f611b61213` | `cc738c5c068f42df2f8b63af63895fb1` |

Mira y **no cambia**: `inv_conteo_aprobar` `511289872cb04073de631f769ce2ab7e` · `_inv_conteo_guardar` `9c3edfc5b68eead259f1bbf24d1c2311` ·
`_inv_anclas` `ace1a4e02d1e095ef89b78565a4bd070` · `_inv_conteo_gerencia` `09eb008594c660b64a8b49c8e2a6a945` · `_inv_aparato` `a261fc12b5ec1c4a0c60fab222be1b31`.

| Nueva | huella (últimos 12) |
|---|---|
| `_inv_cierre_abierto` | `…c21c66744d46` |
| `_inv_cierre_aparato` | `…e1a88642e895` |
| `_inv_cierre_contable` | `…3ed4ef8185b3` |
| `_inv_cierre_envio_nuevo` | `…39b31f809a64` |
| `_inv_cierre_fechas` | `…12b0ec5e42c1` |
| `_inv_cierre_jefes` | `…f73d65f208c8` |
| `_inv_cierre_json` | `…e27dc899b885` |
| `_inv_cierre_resumen` | `…b04e55450327` |
| `_inv_cierre_ultimo` | `…564fb2058edd` |
| `_inv_cierre_vencido` | `…a1ffb2c9f7df` |
| `inv_aparato_cierre_cerrar` | `…d96706b94716` |
| `inv_aparato_cierre_ver` | `…2aa8cc953f76` |
| `inv_cierre_correo_permiso` | `…2f75d5da45fd` |
| `inv_cierre_correo_resultado` | `…db5850934bfc` |
| `inv_cierre_correo_tomar` | `…9534e8e86ae8` |
| `inv_conteo_cierre_estado` | `…afe0a2bd6c7e` |
| `inv_conteo_cierre_reabrir` | `…97b28fae8d3e` |
| `inv_conteo_cierres_pendientes` | `…d237c8f84991` |

## Consultas de antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                    -- antes 306 · después 307
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where pronamespace = 'public'::regnamespace and (proname ~ '^_?inv_.*cierre' or proname in ('inv_conteo_pedir_reconteo', 'inv_conteo_aprobar',
   '_inv_conteo_guardar', '_inv_anclas', '_inv_conteo_gerencia', '_inv_aparato', 'inv_stock', 'inv_consumo_real')) order by 1;
-- los conteos no cambian: la misma huella antes y después
select count(*), count(aprobado_en), md5(string_agg(concat_ws(':', id, tipo, estado, aprobado_en, reconteo_en), '|' order by id)) from public.inv_conteo_envios;
select count(*), md5(string_agg(concat_ws(':', envio_id, producto_id, cantidad), '|' order by envio_id, producto_id)) from public.inv_conteo_lineas;
-- antes: ¿cada área activa tiene jefe marcado? Sin jefe, nadie puede cerrar (22-dic, según el coordinador: Barra 1 · Cocina 1)
select a.location_id, a.area, count(j.id) as jefes from public.inv_conteo_areas a
  left join public.inv_jefes_area j on j.location_id = a.location_id and j.area = a.area and j.vigente where a.activo group by 1, 2 order by 1, 2;
-- antes y después: lugares activos sin productos (con uno, el área no ancla). Conviene darlos de baja antes del 28
select lg.location_id, lg.area, count(*) from public.inv_lugares lg where lg.baja_en is null and not exists (select 1 from public.inv_producto_lugar pl
  join public.inv_productos p on p.id = pl.producto_id and p.activo where pl.lugar_id = lg.id and pl.activo) group by 1, 2 order by 1, 2;
-- después
select location_id, area, cierre_desde from public.inv_conteo_areas order by 1, 2;   -- 2026-12-28
select count(*) from public.inv_conteo_cierres;                                      -- 0
select relrowsecurity, has_table_privilege('anon', oid, 'select'), has_table_privilege('authenticated', oid, 'select')
  from pg_class where oid = 'public.inv_conteo_cierres'::regclass;                   -- true, false, false
commit;
```

El lunes 28, después de cerrar: `select area, n, tipo, tardio, correo_estado, correo_intentos, correo_error, correo_contador from public.inv_conteo_cierres order by cerrado_en;`

## Prueba (22-dic)

- **Postgres 16 local, base con la 304** (`scripts/sql/307_pruebas.py`): «307-OK 118 casos (30 mutaciones caen)», con la vuelta atrás. Incluye
  paridad: lo mismo aprobado lugar por lugar por el owner y cerrado por el jefe deja iguales envíos, «no está», lugares, consumo y stock.
- **Dos conexiones a la vez** (`scripts/sql/307_concurrencia.sh`): un solo cierre, un solo correo tomado, y un envío que entra mientras se
  cierra reabre. Ida, vuelta e ida de la migración: OK.
- **Vecinas con la 307 puesta:** casos y mutaciones de la 302, 83 de 83. Los de la 304 dan lo mismo con y sin la 307 (63 de 67; los otros 4
  comparan contra partes de su propia migración, que acá no se vuelve a aplicar).
- **P2** (`scripts/sql/307_medir.sql`; 400 productos, 20 lugares, 61 fechas): en staging, ver 48 ms, cerrar 79 ms, tomar el correo 2 ms.
- **Staging:** la 307 se repuso (vuelta atrás y versión final): ledger 307, una fila, las 19 huellas iguales a las de arriba, los 64 conteos de otros
  locales sin tocar. El recorrido en el preview (a medias, reabrir, sin señal, completo) es de la **primera** versión. De la ronda 2 se recorrieron ahí los
  puntos 1 (contar por partes), 4 (fecha anterior) y 8 (lugar sin productos); los puntos 2 y 6, solo en pruebas.
- **Verificador independiente:** «listo» sobre `43a5052e`; 11 de 12 mutaciones propias caen (falta un caso: fecha anterior previa a `cierre_desde`).
- **Prod, solo lectura (22-dic):** ledger 306, las 6 huellas de «antes» coinciden, un jefe marcado por área y 0 lugares activos sin productos.
- **Edge:** el `index.ts` real en pruebas, con la base y Resend simulados (permiso, falla, clave en el pedido, reenvío solo al contador).
  **No se mandó ningún correo** y la Edge no está desplegada en staging.

## Criterios de parada

Guarda que no coincide · cambia la huella de los conteos · `inv_stock` cambia sin que nadie cierre · dos correos del mismo cierre ·
la Edge contesta 200 sin credencial ni sesión.

## Vuelta atrás

- **Solo el correo:** borrar `CONTEO_FROM_EMAIL`. El cierre sigue; la app dice que no salió.
- **Solo el cierre, sin tocar código:** `update public.inv_conteo_areas set cierre_desde = '2099-01-01'` (con firma). Desaparece el botón y el
  aviso; vuelve la aprobación de gerencia. Es la más rápida.
- **Todo:** `scripts/sql/307_rollback.sql` como migración nueva (regla 10), sacando la Edge y su bloque de `config.toml` en el mismo PR. Lo que
  un cierre hizo valer **sigue valiendo**; lo que salió de un lugar queda afuera (se reubica en «Ubicar productos»). Con cierres, la tabla queda como rastro.

## Firma y bitácora

- **Firma del dueño** por el chat sobre `740165e1` (22-dic), con excepción al congelado para el permiso nuevo del contador.
- **En prod el 22-dic, ~11:28 CR**, por merge del #635 (`f706b4dd`). Ledger 306 → 307. Las 24 huellas coinciden; conteos (862 envíos, 6.887 líneas) con la
  misma huella antes y después; rige desde el 28-dic en Barra y Cocina; 0 cierres; tabla con RLS y sin permisos de lectura. Edge desplegada.
- **Pendiente:** cargar `CONTEO_FROM_EMAIL`, confirmar `VENTAS_DIA_CC_EMAIL` y mirar el primer cierre el 28-dic.
- **Menores para después:** prueba de la fecha anterior previa a `cierre_desde` · avisar en la lista de lugares un borrador guardado cuando otra tablet
  cerró · texto del conteo anterior si gerencia ya lo aprobó todo.
