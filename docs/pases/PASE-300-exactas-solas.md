# PASE-300 · Las exactas se unen solas — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), después de la
> 299 (#610). Rama `claude/exactas-se-unen-solas`. Decisión del dueño del 21-dic (pop-up): «Se unen solas».
> Toca esquema y datos de `fe_pago_grupos`. No toca plata: ni `cash_movements` (I5), ni sagrados, ni Edge, ni cron, ni `pg_net`.

## 1. Qué pasa y qué no

- **Pasa:** al abrir Caja → Pendientes o el Cruce, la pantalla llama `fe_pago_exactas_unir`: une cada pago con su factura exacta 1 a 1
  (origen `exacta_auto`, `confirmado_por` null, rol `app`) y devuelve el cruce al día. **Las que ya existen se unen la primera vez que
  alguien de gerencia abre una de las dos pantallas**, no al aplicar la migración, de a 100 por llamada.
- **Una factura con foto no se une sola** (cruzada, o con una foto sin pago vivo que le calza): unirla la descruza y la compra entraría dos
  veces al inventario. Queda «Confirmar» a mano, que **hoy ya tiene ese problema** (264; ver §7).
- Lo que deshizo una persona se anota por **factura** (`fe_exacta_no_sola`, tabla sin permisos): no se vuelve a unir sola, tampoco si el pago
  se edita en Caja Diaria, que lo reemplaza por otro con id nuevo. Lo anota un disparador en `fe_pago_grupos`; ninguno en `cash_movements`.
- Si la app no pudo unir, la pantalla lo dice en una línea gris con el código. Lo que unió la app se suelta si el pago o la factura cambian (`motivo_suelta`).
- El aviso de pago repetido sale aunque el primero ya esté unido, en los dos pagos.
- Interruptor por local: `compras_avisos_local.exactas_solas` (sin fila = prendido).
- **No pasa:** empates, varias combinaciones y pagos de varias facturas siguen a mano. Las uniones confirmadas por personas (las
  `exacta_264` de hoy) no las toca nadie, tampoco si su pago se rechazó: ver §3, consulta 3.

## 2. Huellas (md5 de `prosrc` sin espacios; la guarda para si no calzan)

| Función | Antes | Después |
|---|---|---|
| `fe_conciliacion(text,integer)` | `7d8d2d4acc86b578799a6570f55d6263` (la misma que exige la 288) | igual |
| `_fe_pago_exactas(text,jsonb)` | `53d498e9b69151a7d6d368c1ff5b2863` | igual |
| `fe_pago_exacta_confirmar(uuid)` | `26fe4cc0fe72043bdc8ac5c673e14ffa` | igual |
| `fe_pago_grupo_deshacer(uuid,text)` | `29cb4a739aff1bbb27e4a7da16591da8` | igual |
| `fe_pago_exactas(text,boolean)` | `5571b6d93edaba3dfbc1837debcfb825` | `8487d93632c593f7af895d41e7daf59c` |

Salen de las migraciones del repo corridas en Postgres 16 local. **Antes de la firma, leerlas en prod y en staging** (solo lectura).

## 3. Lecturas (prod, `begin read only` … `rollback`, con el JWT de un owner)

```sql
begin read only;
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'owner' and is_active limit 1),
                                                          'role', 'authenticated')::text, true);
-- 1. ANTES: cuántas uniría la app (sin las que una persona deshizo o descartó) y cuántas quedan a mano
with c as materialized (select public.fe_conciliacion(null, 120) as j)
select x.location_id,
       count(*) filter (where x.tipo = 'exacta' and not v.foto and not v.frenada) as se_unirian,
       count(*) filter (where x.tipo = 'exacta' and v.foto) as con_foto_a_mano,
       count(*) filter (where x.tipo = 'exacta' and v.frenada) as frenadas_por_una_persona,
       count(*) filter (where x.tipo = 'empate') as empates
  from c cross join lateral public._fe_pago_exactas(null, c.j) x
 cross join lateral (select
    exists (select 1 from jsonb_array_elements(c.j -> 'comprobantes') e where (e ->> 'id')::uuid = x.comprobante and e ->> 'document_id' is not null) as foto,
    exists (select 1 from public.fe_pago_grupos g where g.comprobante_id = x.comprobante and not g.vigente)
      or exists (select 1 from public.fe_servicio_pago_descartes d where d.cash_movement_id = x.movimiento and d.comprobante_id = x.comprobante) as frenada) v
 group by 1 order by 1;
-- 2. Uniones por origen (antes: 81 exacta_264, 0 deshechas; después: esas mismas más las exacta_auto)
select coalesce(origen, 'varias') as origen, count(*) filter (where vigente) as vigentes, count(*) filter (where not vigente) as no_vigentes
  from public.fe_pago_grupos group by 1 order by 1;
-- 3. Uniones de personas cuyo pago se rechazó después (la app no las suelta: se deshacen a mano)
select count(*) from public.fe_pago_grupos g join public.cash_movements m on m.id = g.cash_movement_id where g.vigente and m.status = 'rechazado';
rollback;
```

**Después** (con la 300 y una pantalla abierta): la 1 tiene que dar `se_unirian` = 0 en los locales prendidos, y además:

```sql
select vigente, motivo_suelta, deshecho_por is not null as la_deshizo_una_persona, count(*) from public.fe_pago_grupos where origen = 'exacta_auto' group by 1, 2, 3;
```

`exacta_auto` vigentes = `se_unirian` de antes (más o menos los pagos y facturas que entraron en el medio). Si muchas salen deshechas por
personas, la regla calza mal: apagar el local.

## 4. Pruebas

- `scripts/sql/300_pruebas.py` (Postgres 16 local, archivos reales, transacción descartada): **«300-OK · pasaron 82 de 82»**, con 29 mutaciones, la guarda
  rota de 4 formas, la vuelta atrás con y sin uniones de la app, y volver a aplicar después. Incluye el inventario después de
  `inv_compras_sincronizar` (caso F1).
- `scripts/sql/300_concurrencia.py` (solo local, dos sesiones; 3 mutaciones): dos pantallas a la vez, «Confirmar» y «Deshacer» en el medio,
  candado trabado, y editar de verdad un pago deshecho con `reemplazar_pago_caja`. **Caja y la unión:** si Caja tiene el pago tomado (borrar,
  cambiar, aplicar crédito), la app lo saltea sin esperar; al revés, la peor espera de Caja mientras se unían 100 fue de ~35 ms.
- **P2 (local, 1.200 facturas y 1.500 pagos de un proveedor, peor caso):** el cruce solo ~0,7 s; abrir sin nada por unir ~0,85 s; una tanda
  de 100, ~2,3 s con 1.100 libres (casi todo es calcular las parejas, antes de tomar ninguna fila). **Falta medirlo en staging antes de la firma.**

## 5. Humo y criterios de parada

- Antes: ledger 299, huellas del §2, consultas 1 y 2. Después: ledger 300 con una fila, «Supabase Preview» en success; `anon` sin EXECUTE en
  `fe_pago_exactas_unir`; las internas (`_fe_exactas_por_soltar`, `_fe_exactas_por_unir`, `_fe_exactas_con_foto`,
  `_fe_pago_exactas_json`, `_fe_exacta_no_sola_anotar`) y la tabla `fe_exacta_no_sola`, cerradas.
- Una app abierta de antes sigue andando: lee, confirma a mano y muestra el pago repetido como «Hay dos pagos iguales para esta factura».
- **Parar** si cambia algún pago (`cash_movements`), si Pendientes tarda más de 3 s, o si la respuesta trae `error_unir`.

## 6. Vuelta atrás

1. Apagar sin tocar código: el owner destilda el local en el Cruce → «Pagos con su factura exacta».
2. Una unión: «No es esta factura» o «No era este pago».
3. Toda: `scripts/sql/300_rollback.sql` como migración nueva (regla 10) con el revert de la pantalla. Se queda lo que tiene datos: las
   uniones de la app con su rastro, las facturas frenadas y el local apagado. Sin la 300 nadie suelta esas uniones si el pago cambia.
4. **Volver a aplicarla después:** se copia la 300 a una migración nueva con el número siguiente y se cambia ese número en la guarda del
   ledger (la 300 ya está ahí). El resto corre igual con los restos de la vuelta atrás: retoma las uniones, no vuelve a unir lo que se deshizo
   y respeta el local apagado (probado, caso V3).

## 7. Preexistente, fuera de este PR

«Confirmar» a mano (264), y cualquier unión de `fe_pago_grupos`, descruza una factura ya cruzada con una foto sin pago vivo. Causa: en
`fe_conciliacion` (273, `cand_f`), una factura con un pago unido solo admite la foto de ESE pago (`gv.cash_movement_id is distinct from
d2.mov`). Arreglo mínimo propuesto, en una migración aparte y con firma: que esa condición excluya solo las fotos de **otro pago vivo**
(`d2.mov is not null and d2.pstatus is distinct from 'rechazado'`); la foto sin pago, o con el pago rechazado, sigue cruzada. Sin probar.

## Firma y bitácora

**Aplicada en prod el 21-dic-2026** por merge → Branching: #611, merge `9b40600` (11:10 CR, hora del merge en git). Firma del dueño por pop-up: «Firmo #611» sobre `712a537a`. Verificador independiente: listo con firma (ronda 2). Gate verde (según el mensaje del merge).

Ledger de prod en 301 el 21-dic (leído por la sesión coordinadora). Hora en que se aplicó, lecturas previas y humo de después: no consta.

La firma de este PR toca también el esquema de `fe_pago_grupos` (`confirmado_por` acepta null solo para lo que unió la app). El merge dice «Probado en staging» (batería 82/82 repetida por el coordinador); la medición P2 en staging que pide el §4: no consta.
