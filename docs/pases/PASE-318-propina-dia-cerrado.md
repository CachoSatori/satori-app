# Pase a PROD de la mig 318 `propina_corregir_dia_cerrado` — SIN FIRMA

⛔ **Plata y esquema:** dos tablas y diez funciones nuevas. Lleva la **excepción I5**: escribe `cash_movements` en dos lugares (abajo). No reemplaza
ninguna función. Vía: merge → Branching (regla 1). Sin Edge, secretos ni datos. Ejecución: sesión coordinadora. Control: el dueño, sobre el SHA.
Nunca de 19:00 a 23:30, y con el turno de propinas cerrado.

## Orden
#657 → #656 → #669 → #670 (317) → este. El número tiene que ser mayor que el último del ledger (R16); si una de las 308 a 316 entra después,
se renumera esa. La 318 no depende de la 317: la batería pasa con y sin ella.

**Antes del merge, en cada tablet y teléfono que usa Caja o Propinas: que no salga «N operaciones por sincronizar».** Una corrección guardada sin
señal con la versión anterior sube igual y pisa el turno.
**Apenas entre: tocar «Actualizar» en todos los aparatos de encargado y dueño.** Con la versión anterior, «✏ Editar» sigue pisando el pago viejo.

## Qué pasa
- Corregir un turno de propinas cerrado entra en una transacción: propinas, Caja y rastro, todo o nada.
- Si el pago contó en un día con cierre completo, no se toca: pide motivo y qué pasó con la plata. Si se movió, crea un «Ajuste de propinas» aparte.
- Con un ajuste todavía **pendiente**, no se guarda otra diferencia hasta aprobarlo o rechazarlo (`PC008`).
- Si los ajustes vivos son más que la propina y el pago está pendiente o su día abierto, no se guarda (`PC005`): el pago nunca queda en negativo.
- Con el día sin cerrar y una diferencia anotada sin plata en Caja, no se guarda otra diferencia: pide cerrar el día y corregir ahí (`PC009`).
- «Propinas por pagar» descuenta lo ya ajustado de un turno que quedó sin su pago. Lo marcado «No se recupera» se va con ese pago: se pide la propina
  corregida (decisión del dueño, 26-dic).
- Pagar una propina o dejarla pendiente pasa a necesitar señal: la app comprueba en la base que no esté ya registrada.
- El dueño ve «Propinas corregidas» en el Inicio; el cierre de ese día dice «Propina corregida después del cierre».

**Excepción I5, exacta:** (1) `update … set amount_crc` del pago de ese turno, solo si está pendiente o su día no cerró; (2) `insert` del ajuste, solo con
el día cerrado y si la plata se movió. La guarda `supabase/i5_cash_movements.test.ts` cae si aparece otra.

## Qué no cambia
La cuenta del cierre y los cierres sellados · sagrados · ningún dato viejo · quién puede corregir (dueño y encargado; el cajero no) · cerrar y pagar
propinas · los turnos sin ajustes se pagan por lo mismo que antes.

## Guardas
La 318 se para sin tocar nada si ya está aplicada (entera o a medias), si falta `get_my_role`, `mis_locales` o `puede_ver_local`, o si a las cuatro
tablas que usa les falta una columna.
sha256 del `.sql`: `f954dcfbf8930f94d99df84e0fbbf1cbe14b286403a7ea2a268e22cba203db4e`

| Función | `md5(prosrc)` después (el guion no es parte de la huella) |
|---|---|
| `_propina_ajustes` | `1164-2d4987d813ae308aa75ffe485600` |
| `_propina_correccion_caja` | `4b95-fdefac1d98b6a4b955c241c93b6d` |
| `_propina_correccion_estado` | `a07b-03499f404f9f8104982fd3a4adde` |
| `_propina_correccion_permiso` | `26cd-9c5c9f0181091034cd09386cdc69` |
| `_propina_correcciones_inmutable` | `400-82027a6fa3183775016acdfa9f6b8` |
| `propina_ajustes_desde` | `699c-ba7dfa4c31b4fa492d9ceeddb71e` |
| `propina_correccion_previa` | `42f2-f7dbce3cb308d89456136c1bed12` |
| `propina_correccion_vista` | `5598-0dca5d0aaba2ffa3f581dd1bced6` |
| `propina_correcciones_por_ver` | `25f8-9cf9de23aee58c4b97c36913c51d` |
| `propina_turno_corregir` | `6b57-22bcd9f733daa9f6ae4177fa38c8` |

## Antes y después en prod (solo lectura)
```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       to_regclass('public.propina_correcciones') as rastro,
       (select string_agg(proname || ' ' || md5(prosrc) || ' ' || proacl::text, E'\n' order by proname) from pg_proc
         where pronamespace = 'public'::regnamespace and proname ~ 'propina_(correcci|turno_corregir|ajustes)') as funciones,
       (select count(*) || ' / ' || coalesce(sum(amount_crc), 0) from public.cash_movements where subcategory = 'Propinas por turno' and status <> 'rechazado') as pagos_propina,
       (select count(*) from public.cash_movements where subcategory = 'Ajuste de propinas') as ajustes,
       (select count(*) || ' / ' || coalesce(sum(payout_crc), 0) from public.tip_entries) as repartos,
       (select count(*) from public.cash_cierres_dia where tipo = 'completo') as cierres,
       (select count(*) from public.cash_sessions s where s.status = 'closed' and s.session_date >= current_date - 30 and s.session_date < current_date
          and not exists (select 1 from public.cash_cierres_dia c where c.session_date = s.session_date and c.location_id = s.location_id and c.tipo = 'completo')) as dias_sin_cierre;
rollback;
```
- **Antes:** `rastro` y `funciones` vacíos, `ajustes` 0. Anotar los demás (fuera del repo: son montos).
- **Después:** ledger 318 con una fila, las huellas de la tabla, `ajustes` 0, y pagos, repartos y cierres iguales salvo el uso normal. Las funciones
  `_…` sin `authenticated`; las otras cinco con `authenticated` y sin `anon`.
- `dias_sin_cierre` mayor que 0 no frena el pase: ese día se cierra antes de mover efectivo por una corrección.

## Pruebas
- `318_pruebas.py` en Postgres local: 165 casos y 55 mutaciones que caen, sola y con la 317 puesta. `318_concurrencia.sh`: 5 cruces de dos conexiones.
- Staging, transacción descartada: casos clave sobre las tablas de verdad, con las funciones comparadas por huella. Ledger 307 al terminar.
  **Fue antes de los arreglos del 26-dic en `propina_turno_corregir` y `_propina_ajustes`** (`PC005` con el mismo electrónico, `PC009` y el pago borrado o rechazado): esas dos, con las huellas de arriba, corrieron solo en local.
- **P2:** la previa lee un turno y busca su pago entre unas 3.100 filas de `cash_movements` (prod, solo lectura: ~90 ms en frío).

## Qué valida el dueño (en prod, con la app actualizada)
1. Propinas → Historial → «Ver» → «✏ Editar» en un turno de un día cerrado: sale «La caja de ese día ya cerró», y «Guardar cambios» está gris.
2. En un turno **posterior al 2-dic**: escribir un motivo sin cambiar montos y guardar: «✓ Turno corregido. En Caja no se movió plata.»
   **No usar un turno más viejo:** guardar recalcula el reparto con los puntos y roles de hoy, y en cerca de la mitad de los viejos cambiaría lo
   guardado por persona. Ya era así antes de este pase.
3. Que el encargado repita eso en otro turno, también posterior al 2-dic: el dueño lo ve en Inicio → «Propinas corregidas» y toca «Visto».
4. Entrar como cajero: «✏ Editar» no aparece, y «Propinas por pagar» muestra lo de siempre.

El coordinador compara el reparto por persona de cada turno de prueba, antes y después (solo lectura; tiene que dar lo mismo):
```sql
begin read only;
select t.session_date, t.shift_type, t.pool_total_crc, md5(string_agg(e.employee_id || ':' || e.hours_worked || ':' || e.points || ':' || e.payout_crc, ',' order by e.employee_id)) as reparto
  from public.tip_sessions t join public.tip_entries e on e.session_id = t.id
 where t.session_date = 'AAAA-MM-DD' and t.status = 'closed' group by t.id;
rollback;
```

Ninguno mueve plata. La primera corrección real con diferencia se mira con el coordinador: pago viejo igual y un solo movimiento nuevo.

## Se para si
Una huella no coincide · `ajustes` no es 0 después · cambia un cierre o un pago viejo · «Propinas por pagar» cambia de monto · el cajero ve «Editar».

## Vuelta atrás
`scripts/sql/318_rollback.sql` como migración **nueva** (regla 10), junto con el PR que vuelve la app al commit anterior. Las correcciones hechas y sus
ajustes quedan: es plata que se movió. Si el rastro tiene filas, la tabla queda sin acceso desde la app.
Sin estas funciones, un turno que quede sin pago vuelve **entero** a «Propinas por pagar». Antes de volver atrás, ver qué ajustes están vivos:
```sql
begin read only;
select c.turno_fecha, c.turno, c.eleccion, c.diferencia, coalesce(m.status, 'sin movimiento') as estado, m.amount_crc,
       exists (select 1 from public.cash_movements p where p.id = c.pago_id and p.status <> 'rechazado') as sigue_el_pago
  from public.propina_correcciones c left join public.cash_movements m on m.id = c.movimiento_id
 where c.eleccion is not null and (c.movimiento_id is null or m.status <> 'rechazado') order by c.turno_fecha, c.hecho_en;
rollback;
```
**Con correcciones ya hechas, la 318 no se puede volver a aplicar tal cual:** el rastro queda y su guarda se para al verlo. Para volver a ponerla
hace falta una migración nueva, con su firma, que cree las funciones y los permisos sobre la tabla que quedó.

## Queda abierto (fuera de este pase)
Cambiar a mano en Movimientos el monto de un pago de un día cerrado · «🗑 Eliminar» un turno con pago · escribir por la API sobre un turno cerrado ·
dos aparatos que pagan la misma propina en el mismo segundo (ya pasaba; con más diferencia, la app lo comprueba antes de registrar).

**Límites de «se pide la propina corregida»** (ejemplos ficticios, pago de ₡40.000 que después se borra o se rechaza):
- 45.000 «Ya estaba pagado» y después 37.000 «No se recupera»: pide 37.000, aunque el equipo ya tenía 5.000. Lo anotado se suma por pago y da negativo.
- «Ya estaba pagado» en un pago borrado y «No se recupera» en el siguiente, también borrado: no se compensan entre sí.
- Si la plata sí salió, el pago no se borra: al cargarlo de nuevo se pide la propina corregida y a la caja le falta la diferencia (guía 6.2).

## Firma y bitácora
Pendiente.
