# Base de profundidad — encontrar los problemas antes de construir

Decisión del dueño (1-dic-2026): todo prompt de **spec** y todo prompt de **modificación** arranca con esta base. Idea: profundidad (causa raíz, dato crudo), altitud (una métrica de resultado por módulo) y juez externo (algo que no sea quien construye). Se pega en el prompt y se responde por escrito **antes** de diseñar o de cambiar código.

## A · Spec nueva (completo) — la spec lo responde ANTES de diseñar
1. **Objetivo final** (no la tarea) y la **métrica** que dice si se logró.
2. **Qué haría el mejor profesional del mundo** en esto que nadie está pidiendo.
3. **Dato más crudo** del que se parte (buzón real, XML, tablas de prod en agregados), no lo ya digerido.
4. **Métodos y herramientas de experto** concretos (estadística, esquemas oficiales, bases), no tablas a mano.
5. **Qué demuestra que está bien**, aparte de quien construye y del coordinador: prueba que falla, datos de prod, verificador independiente, validación física.
6. **Causa raíz, otros caminos con el mismo problema** y qué más podría romperse.

## B · Modificación (corto) — se responde en el primer commit o en el PR, antes de cambiar código
1. **Causa raíz, no síntoma:** ¿qué otros caminos tienen el mismo problema?
2. **Dato real:** con qué volumen o casos de prod se prueba (práctica P2).
3. **Qué lo demuestra:** la prueba o mutación que tiene que fallar si se rompe.
4. **Qué más toca:** pantallas, funciones, reglas y guías vecinas.

En el PR va como sección «Base de profundidad» (`satori-estandar-pr` §8). Falta en un PR de plata o esquema: Importante (`satori-revision-pr`, fila C26).

## Tres ejemplos del 1-dic (sin datos reales)
- **El «1.000» de «Por factura» (#412):** apareció recién en la revisión. B1 lo adelantaba: al arreglar el síntoma, preguntar qué otros caminos muestran o calculan lo mismo.
- **El tope de cantidad que frenaba compras legítimas (#412):** B2 lo adelantaba: mirar la distribución real de cantidades de prod antes de fijar un tope.
- **El «Sí» sin vuelta atrás (#415):** B4 y A6 lo adelantaban: preguntar «¿y si se equivocan?» y qué más toca esa acción.

## Regla de altitud
Cada módulo define una **métrica de resultado** y se mide **cada semana** (solo lectura, nunca dentro de una migración ni con escritura). La define quien especifica el módulo y vive acá.

### COMPRAS — líneas asociadas solas
> **% de líneas de factura de los últimos 30 días asociadas solas (sin intervención) y con costo dentro de ×3 de su referencia; y cuántas necesitaron mano del dueño.**

- **Sola:** el local y el proveedor ya tenían una regla vigente (producto o cuenta) **antes** de que llegara la factura (`creado_en` de la regla ≤ `recibido_en`), y su movimiento nunca lo tocó una persona (`estado_por` nulo).
- **Dentro de ×3:** `costo_crc` entre ⅓ y 3 veces el costo del movimiento vigente anterior del mismo producto (la misma banda que usa `inv_compras_sincronizar`, mig 208/210). Sin referencia: aparte, no cuenta como falla.
- **Mano:** sin regla · regla enseñada después de llegar la factura · movimiento «a confirmar» o ya tocado.
- Nombres verificados en migraciones 199 (`fe_lineas`, `fe_comprobantes`), 208 (`inv_linea_producto`, `fe_linea_cuenta`, `inv_movimientos`, `_inv_llave`, `_inv_unidad`) y 207 (`fe_comprobantes_pl`). **No se corrió** al escribir este documento.

```sql
begin read only;
with lin as (
  select c.location_id loc, c.emisor_cedula prov, c.clave, l.numero_linea, fc.recibido_en,
         public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) llave
    from public.fe_comprobantes_pl c join public.fe_comprobantes fc on fc.id = c.id
    join public.fe_lineas l on l.comprobante_id = c.id
   where c.tipo in ('factura','tiquete','factura_compra') and c.emisor_cedula is not null
     and c.fecha_emision >= now() - interval '30 days' and l.cantidad > 0
     and coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) > 0
), det as (
  select x.*, rp.creado_en rp_en, rc.creado_en rc_en, m.estado, m.estado_por, m.costo_crc, ref.costo_crc ref_crc
    from lin x
    left join public.inv_linea_producto rp on rp.vigente and rp.location_id=x.loc and rp.proveedor=x.prov and rp.llave=x.llave
    left join public.fe_linea_cuenta rc on rc.vigente and rc.location_id=x.loc and rc.proveedor=x.prov and rc.llave=x.llave
    left join public.inv_movimientos m on m.origen_linea = 'fe:'||x.clave||':'||x.numero_linea and m.estado <> 'reemplazado'
    left join lateral (select p.costo_crc from public.inv_movimientos p where p.producto_id = m.producto_id
          and p.tipo='compra' and p.estado='vigente' and (p.fecha, p.creado_en, p.id) < (m.fecha, m.creado_en, m.id)
          order by p.fecha desc, p.creado_en desc, p.id desc limit 1) ref on true
), k as (
  select *, (rc_en is not null and rc_en <= recibido_en) as sola_cuenta,
         (rp_en is not null and rp_en <= recibido_en and estado = 'vigente' and estado_por is null) as sola_prod,
         (ref_crc is null or (costo_crc <= ref_crc*3 and costo_crc*3 >= ref_crc)) as en_x3
    from det)
select count(*) lineas,
       count(*) filter (where (sola_prod and en_x3) or sola_cuenta) solas_en_x3,
       round(100.0 * count(*) filter (where (sola_prod and en_x3) or sola_cuenta) / nullif(count(*), 0), 1) pct,
       count(*) filter (where rp_en is null and rc_en is null) mano_sin_regla,
       count(*) filter (where coalesce(rp_en, rc_en) > recibido_en) mano_regla_tardia,
       count(*) filter (where estado = 'a_confirmar' or estado_por is not null or (sola_prod and not en_x3)) mano_costo_o_tocada,
       count(*) filter (where sola_prod and ref_crc is null) sin_referencia
  from k;
rollback;
```
Corte por `loc` y por `prov` para ver dónde falla. Si el resultado sale mal, el hallazgo va al backlog con la causa raíz (bloque B).

### COMPRAS — notas de crédito y débito (mig 212)
> **% de NC/ND desde el corte unidas solas a su factura y con efecto reconocido sin mano · y cantidad de facturas anuladas cuyas compras siguen contando en el costo (meta: 0).**

- **Unida sola:** vínculo `unida` (o `historica`) con origen `auto` en `_fe_notas`. **Efecto reconocido:** efecto distinto de `por_decidir`, `excede` y `sustituye`.
- Línea de base (SPEC-212 §0, prod 1-dic): unidas por clave 28 de 30; efecto reconocido 0 de 30; anuladas que siguen en el costo 5.
- Corre como postgres en solo lectura (`_fe_notas` no la ejecuta authenticated). **No se corrió** al escribir esto (la 212 no está en prod).

```sql
begin read only;
with x as (select * from public._fe_notas(null, public.fe_corte_historico()::date)),
n as (select nota_id, bool_or(vinculo in ('unida', 'historica') and origen = 'auto') as sola,
             bool_and(coalesce(efecto, 'por_decidir') not in ('por_decidir', 'excede', 'sustituye')) as reconocido
        from x where vinculo <> 'no_cuenta' group by nota_id)
select count(*) as notas, count(*) filter (where sola and reconocido) as solas_con_efecto,
       round(100.0 * count(*) filter (where sola and reconocido) / nullif(count(*), 0), 1) as pct,
       (select count(distinct m.fe_comprobante_id) from public.inv_movimientos m
         where m.tipo = 'compra' and m.estado in ('vigente', 'a_confirmar')
           and m.fe_comprobante_id in (select factura_id from public._fe_notas(null, null) where efecto = 'anula')) as anuladas_en_costo
  from n;
rollback;
```

### COMPRAS — costo por unidad base (SPEC-contenido-por-unidad §7, mig 222)
> **% del monto comprado en los últimos 30 días, en categorías de receta (todas menos `insumos`), sobre artículos que ya
> dicen cuánto traen (`contenido_base`; con precio, eso es `costo_base` en `inv_costos`).** Meta: ≥ 95 %.

- Línea de base (prod, 3-dic, solo lectura, antes de la 222: «tiene base» = artículo de medida g, litro o galón):
  **58,7 %** del monto, 417 de 762 compras. Con la 222 aplicada, el mismo número sale de `contenido_base` (los de medida ya
  lo tienen; sube a medida que se completa la lista «Completar contenido»).
- Corre como postgres en solo lectura; no devuelve montos, solo el porcentaje.

```sql
begin read only;
with c as (
  select p.contenido_base is not null as con_base, m.cantidad * m.costo_crc as monto
    from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
   where m.tipo = 'compra' and m.estado = 'vigente' and p.categoria <> 'insumos'
     and m.fecha > (now() at time zone 'America/Costa_Rica')::date - 30)
select round(100.0 * sum(monto) filter (where con_base) / nullif(sum(monto), 0), 1) as pct_con_base, count(*) as compras,
       count(*) filter (where con_base) as compras_con_base
  from c;
rollback;
```
