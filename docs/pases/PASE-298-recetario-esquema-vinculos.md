# PASE-298 · Recetario PR 6: esquema de vínculos

**Firma del dueño requerida** (esquema, permisos y un freno nuevo al dar de baja un producto del catálogo). Rama
`claude/recetario-esquema-vinculos`. Spec: `docs/specs/SPEC-recetario-consumo-por-producto.md` §5 PR 6 (§2.3–2.5, §3, §4
caso 27, §10 filas 21–25).
**Firma: PENDIENTE** (sobre el SHA final, el que resulte de traer `main`; regla 15).

## Qué hace y qué no
- Tablas nuevas (RLS prendida, sin políticas ni grants; solo por funciones; ninguna columna de plata):
  `inv_receta_pos` (N3: código del PoS → ficha o «no gasta producto»), `inv_insumo_producto` (N4: ingrediente → producto o
  «no se compra», con aprovechamiento 0 < r ≤ 1 y conversión que nunca se asume 1) e `inv_insumo_preguntas` (N8: pregunta
  de gerencia al jefe). Los vínculos se dan de baja, no se borran; las preguntas se anulan.
- Lotes de «venta» e «ingredientes» en `inv_receta_lotes` (de la 292): `inv_receta_pos_lote` e `inv_insumo_producto_lote`,
  con id del cliente (otra vez el mismo lote: «repetido»; el mismo vínculo: «ya estaba»). «Se vende tal cual» y «Pedir la
  ficha» crean la ficha por las funciones de la 246.
- `inv_receta_lote_deshacer` (292) se reemplaza con guarda md5: suma la rama de vínculos; la de «publicar» queda letra por
  letra igual (comprobado contra el archivo de la 292).
- Lecturas de gerencia: `inv_recetas_salud` (la métrica E1–E3 y los grupos de §2.3, **sin colones**), `inv_vinculos`,
  `inv_insumo_preguntas`. Preguntas: `inv_insumo_pregunta_crear` / `_anular` (gerencia), `inv_insumo_preguntas_jefe` /
  `inv_insumo_pregunta_responder` (jefe vigente del área; sin plata ni proveedor).
- **El gancho de la 229** (`_inv_freno_baja_articulo`) deja de ser nulo: un producto que un ingrediente tiene ligado no se
  pasa a otro ni se da de baja (`inv_producto_activo`, 229, reemplazado con guarda md5: mismo cuerpo + la consulta al
  desactivar). Con N4 vacía (hoy, en prod) no cambia nada.
- **Nada ejecutable por anon** (la tablet sin usuario no usa esto todavía). **No** escribe `cash_movements` (I5),
  `inv_movimientos`, `inv_stock` ni cierres. No toca sagrados. Sin `pg_net`. Sin pantallas (las traen los PR 7 y 8).

## Responsables
- Ejecución: el merge (Branching) desde la sesión coordinadora del día.
- Control: otra persona o sesión que corre «Antes» y «Después».

## Prerrequisitos y orden de merge
- Vía: **merge → Branching** (no a mano; candado del 18-dic).
- Prod en **292** (o en la última que haya entrado antes; R16: si otra migración de número mayor entra antes, esta se
  renumera). Gate verde sobre el SHA firmado.
- Ojo: staging ya tiene una **294** aplicada por otra rama (21-dic): no es de este PR.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → `297`; ninguna fila `298`.
2. Las tres que se reemplazan (la guarda se para si no coinciden):
   ```sql
   select p.oid::regprocedure, md5(p.prosrc) from pg_proc p
    where p.oid in ('public._inv_freno_baja_articulo(uuid)'::regprocedure,
                    'public.inv_producto_activo(uuid,boolean)'::regprocedure,
                    'public.inv_receta_lote_deshacer(uuid)'::regprocedure);
   ```
   Esperado: `5e5126a2265b0c8b9777aee1b430201e`, `e870b2af467252aa446d469bbb2c1484`, `54c2a2f6dae06604f896953ef13661ec`.
3. Que no exista nada de la 298: `to_regclass('public.inv_receta_pos')`, `…inv_insumo_producto`, `…inv_insumo_preguntas`
   nulos.
4. Humo: `select count(*) from inv_productos where activo`, `… inv_recetas where activa`, `… inv_receta_lotes`. Después
   tienen que ser iguales (la 298 no escribe datos al aplicarse).

## Después (solo lectura en PROD)
1. Ledger: exactamente 1 fila `298` con su `name` (`recetario_esquema_vinculos`).
2. Cuerpos = archivo: `select md5(string_agg(proname||':'||md5(prosrc), ',' order by proname)) from pg_proc where
   pronamespace = 'public'::regnamespace and proname in (<las 22 funciones de la 298>)` → `eaddb473cf67e1bcad9c412406296a1e`
   (staging, 21-dic).
3. Nada por anon:
   ```sql
   select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'inv_receta_pos%' or p.proname like 'inv_insumo_%' or p.proname in ('inv_recetas_salud', 'inv_vinculos',
           'inv_receta_lote_deshacer', '_inv_vinculo_factor', '_inv_vinculos_rol', '_inv_vinculos_lote_deshacer'))
      and has_function_privilege('anon', p.oid, 'execute');
   ```
   Esperado: ninguna fila.
4. Tablas: `has_table_privilege('authenticated', 'public.inv_receta_pos', 'select')` = false (ídem las otras dos);
   `relrowsecurity` true en las tres.
5. Humo de «Antes» 4: mismos conteos. `select public._inv_freno_baja_articulo(id) from inv_productos limit 5` → todos null
   (no hay vínculos todavía).

## Pruebas
- `python3 scripts/sql/298_pruebas.py` (o `--ya-aplicada`): en STAGING → **298-OK: 30 de 30 · 12 mutaciones muerden ·
  rollback ok** (transacción descartada; staging quedó sin datos de prueba).
- Criterios de §5 PR 6: el mismo lote dos veces da «repetido» y el mismo contenido en otro lote, «ya estaba» (A02, A03);
  deshacer deja el estado exacto, ids incluidos (A04); bases distintas sin conversión: «falta un dato» y no costea (B01, C02);
  código de otro local: rechazo (A01; y el disparador rechaza un insert directo, F01).
- Mutaciones que muerden (m1–m12): tratar «sin conversión» como 1 · el deshacer pisa un cambio posterior · ligar un código de
  otro local · «ya estaba» apagado · reintento del lote no reconocido · el deshacer no repone · manager de otro local · el
  manager cambia el aprovechamiento · gancho vacío · costo hacia el jefe · costo confiable sin mirar lo que falta · lote de
  ingredientes por la rama vieja. M0: cada chequeo da verdadero sin mutar.
- **P2** (staging): sintético con 300 fichas de 4–5 líneas, 700 códigos y 2 100 líneas de venta: salud **72 ms**, ligar 700
  códigos en un lote 631 ms, 100 ingredientes 71 ms, lo ligado 98 ms. Real (santa-teresa, 234 códigos vendidos en 30 días,
  nada ligado): salud 363 ms promedio de 2 llamadas en frío; 22–75 ms en caliente. Meta < 2 000 ms.
- **NO PROBADO:** la batería de la 292 con la 298 encima (se comprobó por texto que el cuerpo de «publicar» es idéntico al de
  la 292 y la mutación m12 muerde); la tablet sin usuario sobre N8 (no tiene grant: decisión del coordinador).

## Pruebas en staging
- 21-dic: aplicada en STAGING con el número 293 (el `.sql` tal cual + su fila en la misma transacción). La renumeración a 298
  no toca ningún cuerpo de función; la fila del ledger de staging se renombra a `298`. Arreglo en caliente de una línea
  (`'falta_conversion'::text` en `inv_insumo_producto_lote`) con `pg_get_functiondef` + replace; cuerpos vivos = archivo (las
  22 funciones, md5 una por una).

## Criterios de parada
- La guarda se para (ledger, md5 de las tres reemplazadas o algo de la 298 que ya existe), el ledger no queda con 1 fila
  `298`, anon ejecuta alguna función de la 298, o cambian los conteos del humo → parar y avisar.

## Vuelta atrás
`scripts/sql/298_rollback.sql`: saca las funciones nuevas, vuelve las tres reemplazadas a su cuerpo anterior (copiado tal cual
de la 229 y la 292; la batería lo comprueba por md5) y saca las tres tablas solo si están vacías (con vínculos o preguntas se
quedan, regla de la 229). Las fichas que crearon «se vende tal cual» o «pedir la ficha» quedan (son de la 246). Con la 298 en
el ledger de prod, va como migración nueva (regla 10).

## Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| 2026-12-21 | agente | Aplicada en STAGING como 293; batería 30/30, 12 mutaciones, rollback ok | OK |
| 2026-12-21 | coordinador | Renumerada a 298 (R16); cuerpos idénticos | OK |
| | dueño | Firma sobre el SHA `________` | PENDIENTE |
