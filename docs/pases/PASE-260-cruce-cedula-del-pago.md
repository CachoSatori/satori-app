# Pase a PROD de la mig 260 (cruce foto ↔ FE: manda la cédula del proveedor del pago) — CON FIRMA

⛔ **DECISIÓN DEL DUEÑO (12-dic, pop-up):** armar la migración; reemplaza tres funciones del cruce de compras. No se
mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR.

Formato de `PASE-257`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/fe-cruce-cedula-del-pago` sobre `main` `8e98cdf`. Responsables: ejecución =
sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente
recomendado: cambia qué fotos cruzan). **Validación física: sí, corta** (§8): ninguna pantalla cambia de forma, pero en
Inventario → «🔗 Cruce de compras» cambian estados que ve el encargado. Orden con otros PR: la 258 y la 259 son de otros
agentes y no tocan estas funciones; el #535 (pantalla) es independiente y puede entrar antes o después.

## 1. Qué pasa y qué no

**Pasa:** la cédula de una recepción (foto de la Bandeja) para el cruce con la factura electrónica deja de ser la que leyó
la IA en la foto y pasa a ser, en este orden: (1) `suppliers.cedula` del proveedor del pago (`documents.linked_movement_id`
→ `cash_movements.supplier_id`); (2) si no tiene, su único emisor vinculado activo (lo que ya se usaba cuando la foto no
traía cédula); (3) recién ahí la leída (foto sin proveedor, o proveedor sin cédula). La cédula de la FE sigue mandando
(es contra la que se compara). En tres funciones, con guarda md5 (R13) de lo vivo:

| Función | De la | Cambio |
|---|---|---|
| `fe_conciliacion` | 216 | CTE `d1`/`d2`: la cédula nueva (regla 2, exacta, clave parecida y FE histórica la usan). Suma `recepciones[].cedula_foto` (la leída, para el aviso de la pantalla); nada más cambia en la salida |
| `_fe_cruce_aplicar` | 226 | I10 (cruce a mano) compara con la cédula nueva: sigue frenando proveedores distintos |
| `_fe_fotos_ventana` | 239 | el medidor «📷 Cobertura de fotos» usa la misma cédula |

**No pasa:** montos, pagos, `fe_cruces` existentes, esquema, permisos, sagrados, corte FE. I5: nada escribe
`cash_movements`. La 209 sigue: una foto anterior al corte nunca queda «falta FE» ofrecible. Nada sale a internet.

**Descartado (decisión propia):** «la leída manda si es una cédula activa de ese proveedor (dos razones sociales)». La 231
deja UNA cédula por proveedor y la sincroniza con su vínculo (staging lo rechaza: `PROVEEDOR_CON_OTRA_CEDULA`); en prod hay
0 proveedores con un vínculo distinto de su cédula o con varios. Sería código que no corre.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/260_fe_cruce_cedula_del_pago.sql`: anotar al firmar.
- Guarda (md5 sin espacios de `prosrc`, leídos en PROD y staging en solo lectura el 12-dic, ledger 257 en los dos, iguales
  al repo): `fe_conciliacion` `1d361f8a4ca16ba4135749c265276678` (216) · `_fe_cruce_aplicar`
  `a3f937b00c25595eb119302302c823a0` (226) · `_fe_fotos_ventana` `9188da4471d356cf6206314ebe1f7e13` (239).
- Huella después (la migración la comprueba al final): `fe_conciliacion` `5f3756776e1fb7224cb1a120dc608e17` ·
  `_fe_cruce_aplicar` `7dc66d36ce90dc4de8e19758e8e4c806` · `_fe_fotos_ventana` `9045aed994ba9c95c3a5d04c53adaeb8`.

## 3. Lecturas previas en prod (solo lectura, 12-dic, ledger 257)

Réplica del cuerpo de `fe_conciliacion` como consulta (rol owner, todos los locales, ventana 400 días: la de
`inv_compras_sincronizar`), con la cédula de la 216 y la de la 260 en la MISMA lectura (`begin read only … rollback`):

| Dato | Valor |
|---|---|
| Recepciones vigentes · con proveedor | 584 · 565 |
| Cédula leída ≠ cédula que usa la 260 | 150 (40 desde el corte) |
| Proveedores con vínculo ≠ su cédula, o con varios vínculos | 0 |
| Facturas que cambian | 16 cruces nuevos: 6 «✓ Conciliada» solas (5 estaban «En espera», 1 «FE sin recepción») y 10 «≈ Calza exacta · falta confirmar» (eran «FE sin recepción»); 2 «FE sin recepción» → «? Para revisar» |
| Cruces perdidos o cambiados de foto | **0** |
| Cruces (o candidatas) entre proveedores distintos | antes 0 · después **0** (los 16 nuevos son foto y FE del mismo proveedor) |
| Fotos desde el corte que cambian | 6 → conciliada · 3 → para revisar · 10 siguen «falta FE (vencida)» en Caja con su exacta (se confirman con un toque, como en la 216) |
| Duplicados «FE sin recepción» + «falta FE» del mismo proveedor (medidos con ±1 %/₡100 y ±30 días) | 18 pares: **18 resueltos** (16 cruzan, 6 solos y 10 con un toque; 2 quedan «para revisar» con su foto entre las candidatas); 0 sin resolver. El #535 contó 20 con otra aproximación |
| Fotos anteriores al corte | 74 pasan de «Anterior al corte» a «Con FE histórica» (72 con una sola FE). No se ofrecían en la cola (209) y tampoco ahora |
| Fotos con líneas de inventario afectadas (las reemplazaría `inv_compras_sincronizar`) | 0 en cruces nuevos · 0 en históricas |
| Tiempo (las dos versiones en una consulta) | 1,2 s |

## 4. Pruebas

Batería `scripts/sql/260_pruebas.sql` (armada por `260_pruebas.py`; transacción que termina en ROLLBACK; datos ficticios
`prueba-260a`, cédulas `3101000260NN`). Mide **antes** con la 216/226/239 y **después** con la 260:

| Caso | Antes | Después |
|---|---|---|
| A · cédula mal leída, proveedor con cédula | no cruza (FE «en espera» + foto «falta FE») | ✓ conciliada (regla 2) · `cedula` = la del proveedor, `cedula_foto` = la leída |
| B · foto sin proveedor | cruza por la leída | igual |
| C · proveedor sin cédula ni vínculo | cruza por la leída | igual |
| D · la leída es la cédula de OTRO proveedor | **cruza con la FE ajena** · I10 la deja elegir | no cruza · I10 la rechaza («otro proveedor») |
| E · cruce a mano, leída mal, proveedor correcto | I10 la rechaza | pasa («montos distintos»; montos sin tocar) |
| G · proveedor sin cédula con un vínculo | no cruza | ✓ conciliada |
| K · la foto trae la clave de la FE | cruza por clave | igual |
| H · medidor 239 | cédula leída | la del proveedor |
| I · foto anterior al corte (209) | «anterior al corte» | «Con FE histórica»; nunca «falta FE» |
| N · ningún cruce entre proveedores distintos | — | ok |
| P · permisos · I5 `cash_movements` | — | iguales · sin cambios |
| 90 · 91 · 91b · 92 (solo local) | — | guarda frena la 2.ª corrida · vuelta atrás exacta (md5 216/226/239) · vuelta atrás sin la 260 no toca nada · se reaplica igual |

- **Local** (Postgres 16, `HASTA=257 bash scripts/sql/local_armar_base.sh` + preludio `--local`):
  `python3 scripts/sql/260_pruebas.py --psql "<local>" --local --mutar todas` → **19/19**; las 9 mutaciones muerden:
  leída primero → A1, A2, D1, G, I, N · sin `suppliers.cedula` → A1, A2, D1, I, N · sin el vínculo único → G · sin
  `cedula_foto` → A2 · I10 con la leída → D2, E · I10 sin guarda → D2 · medidor con la leída → H · sin guarda md5 → 90 ·
  interna abierta → P.
- **Staging** (`hwiatgic…`, conector, ledger 257, transacción que aborta siempre): **15/15**. Los tres cuerpos se
  armaron reemplazando fragmentos del cuerpo VIVO y se comprobó que su md5 es el del archivo (mismo cuerpo); los casos
  90–92 (que necesitan el archivo entero como texto) corren en local. Staging quedó intacto.
- **P2:** la réplica en prod (§3) corre la 216 y la 260 juntas en 1,2 s con el volumen real (584 recepciones, 304
  facturas, 400 días). La 260 suma un join por clave a `suppliers` (92 filas) en `d1`: sin costo apreciable.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                       -- después: con la 260
       (select count(*) from supabase_migrations.schema_migrations where version = '260') as fila_260,      -- antes 0 · después 1
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public.fe_conciliacion(text,integer)'::regprocedure) as conc,                         -- antes 1d361f8a… · después 5f375677…
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)'::regprocedure) as apl,     -- antes a3f937b0… · después 7dc66d36…
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public._fe_fotos_ventana(date,date)'::regprocedure) as ven,                          -- antes 9188da44… · después 9045aed9…
       (select count(*) from public.fe_cruces where vigente) as cruces_vigentes,                           -- igual
       (select count(*) from public.cash_movements) as movimientos;                                        -- igual (I5)
rollback;
```

Después, como owner en la app: Inventario → «🔗 Cruce de compras» (los números de arriba cambian según §3) y la réplica de
§3 con la versión nueva sola debe dar los mismos conteos.

## 6. Criterios de parada

- La guarda frena (algún md5 distinto): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 260 con su `name`.
- `cruces_vigentes` o `movimientos` cambian.
- Aparece un cruce entre proveedores distintos o se pierde un cruce que ya estaba: vuelta atrás (§7).

## 7. Vuelta atrás

`scripts/sql/260_rollback.sql` (una transacción, con guarda: los tres cuerpos tienen que ser los de la 260): devuelve
`fe_conciliacion` (216), `_fe_cruce_aplicar` (226) y `_fe_fotos_ventana` (239) letra por letra y comprueba sus md5. No
hay datos que deshacer; las decisiones a mano tomadas con la 260 se quedan (son de personas). Regla 10: con la 260 en el
ledger, su `.sql` se queda en `main` y la vuelta atrás va como migración nueva con este cuerpo. Probada en local dentro de
la batería (91, 91b, 92).

## 8. Validación física del dueño (5 minutos, después del merge)

1. Inventario → «🔗 Cruce de compras»: «Para decidir» trae unas 10 facturas nuevas con «≈ Calza exacta · falta confirmar»;
   abrí una y mirá que la foto propuesta sea del mismo proveedor de la factura.
2. Confirmá una con «Es esta recepción»: queda «✓ Conciliada · a mano».
3. Caja → «Pendientes»: un pago de los 6 conciliados solos ya no dice «Recibida, falta FE».

## 9. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué | SHA |
|---|---|---|---|
| | dueño | firma | |
| | coordinador | merge → Branching · humo después | |
