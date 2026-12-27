# Pase a PROD de la mig 325 `propina_puesto_del_turno` — SIN FIRMA

⛔ **Plata del personal, esquema y permisos.** Tres columnas en `tip_entries`, una tabla, nueve funciones nuevas, dos reemplazadas (de la 318), cuatro
disparadores (más dos en la tabla nueva) y una política. **Excepción I5:** vuelve a definir `propina_turno_corregir` con sus mismas dos escrituras a `cash_movements`; ninguna nueva.
Uno de los disparadores va sobre `cash_movements`: **no escribe, solo rechaza** el pago de un turno eliminado.
Vía: merge → Branching (regla 1). Sin Edge ni secretos. Ejecución: sesión coordinadora. Control: el dueño, sobre el SHA.
Nunca de 19:00 a 23:30, y **sin turno de propinas abierto**.

## Orden
#657 → #672 (318) → #682 (319) → #691 → este. El número tiene que ser mayor que el último del ledger (R16). Convive con las 308 a 324: no toca nada de ellas.
La guarda exige las dos funciones de la 318 tal cual; la 319 no la exige, pero el candado de «Eliminar» contra un pago simultáneo depende de su disparador.

**Antes del merge, en cada tablet y teléfono que usa Caja o Propinas: que no salga «N operaciones por sincronizar».** **Apenas entre: «Actualizar» en todos.**

## Qué pasa
- **Al cerrar un turno**, la base guarda por persona el puesto y los puntos por hora con que se repartió. El cierre de la app no cambia.
- **Turnos viejos:** se cargan los que se reproducen al colón. Si el turno deja más de un puesto posible, quedan los puntos y el puesto vacío. No cambia puntos, pagos, pozos ni `updated_at`.
- **Corregir** revisa el puesto y los puntos de ESE turno. Quien pasó de salón a barra con propina propia ya se puede corregir.
  No acepta lo que Caja pagaría y nadie cobraría: propina propia de alguien de barra, o barra sin nadie de barra. Es el freno de la pantalla, ahora también en la base.
- **Un turno cerrado no se escribe por la API**, con ningún rol: se corrige con la 318 y se elimina con `propina_turno_eliminar`.
- **Eliminar:** nunca pagado (o con el pago pendiente), con ajustes, o de un día con cierre completo. Los demás, con motivo; queda el turno entero en `propina_turnos_eliminados`.
- **Un pago que llega después de eliminar el turno** (se cortó la señal, o esperaba en la cola) no entra: `PC014`, con su motivo. No traba la cola: queda en «rechazadas».
  Si el turno se volvió a cargar, entra solo por el monto nuevo.
- **`tip_entries` respeta el local**, como `tip_sessions` desde la 091.

| App y base | Cerrar | Corregir | Eliminar |
|---|---|---|---|
| Vieja (`main`) · base nueva | Igual, y también queda el puesto | «✏ Editar» no guarda: «ya está cerrado… actualizá la app» | No borra nada: lo dice |
| #691 · base nueva | Igual | Igual (con su aviso si alguien cambió de lado) | No borra nada: lo dice |
| Nueva · base sin la 325 | Igual, sin puesto | Igual que hoy; si alguien cambió de lado, la base lo rechaza sin guardar | «Esta función todavía no está en la base» |

**Cola de un aparato viejo:** si algo sube después de cerrar, entra solo si completa ese mismo cierre y lo manda la misma persona, sin pago ni día cerrado.
Nunca cambia lo repartido, y lo que paga Caja solo puede acercarse a lo repartido, no alejarse. Lo demás queda en «rechazadas» con su motivo.

## Guardas
Se para sin tocar nada si ya está aplicada (entera o a medias), si `_propina_correccion_estado` o `propina_turno_corregir` no son las de la 318, o si las
políticas de `tip_entries` no son las tres de la 192. Espera candados 5 s como máximo.
**Después de una vuelta atrás se puede volver a aplicar** (en prod, como migración nueva): si quedó el registro de turnos eliminados, lo reusa.
sha256 del `.sql`: `8b2854a0b9f90c3c201230d6c724b6b4e1f769075a3b4da4a97b33cce646c68c`

| Función | `md5(prosrc)` después (el guion no es parte de la huella) |
|---|---|
| `_propina_completa_cierre` | `4b68-8075743f6a4b0c2dc93055004eec` |
| `_propina_correccion_estado` | `112b-59d6feae1755193f7593e5043976` |
| `_propina_eliminados_inmutable` | `d3d0-87d01277882ed1542b4a227688f5` |
| `_propina_eliminar_freno` | `ffda-caf967d590ef56cbdf75c0816390` |
| `_propina_fila_cerrada_guarda` | `ff84-7362e468fa540037ed8dba5896d8` |
| `_propina_foto_cierre` | `3b64-cf8ecfef58226184dbdfda131d5d` |
| `_propina_pago_turno_eliminado` | `7f1a-bd4d466ae9d8ea9f3df7d581f794` |
| `_propina_turno_cerrado_guarda` | `ff45-510c1d4b39d2699cbed2195da298` |
| `propina_eliminar_previa` | `d128-94e91bdff968f0caa2f56bf1eae1` |
| `propina_turno_corregir` | `2e8b-6dd8cb70005985401fa343861489` |
| `propina_turno_eliminar` | `0a95-50ad7bbbf1e698063c7069eb477b` |

## Antes y después en prod (solo lectura)
```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       (select count(*) from public.tip_sessions where status = 'open') as turnos_abiertos,
       (select count(*) || ' / ' || md5(string_agg(e.id || ':' || e.hours_worked || ':' || e.tip_amount_crc || ':' || e.tip_amount_usd || ':' || coalesce(e.points::text, '-') || ':' || coalesce(e.payout_crc::text, '-') || ':' || e.updated_at, ',' order by e.id)) from public.tip_entries e) as filas,
       (select count(*) || ' / ' || md5(string_agg(s.id || ':' || s.status || ':' || coalesce(s.pool_total_crc::text, '-') || ':' || s.updated_at, ',' order by s.id)) from public.tip_sessions s) as turnos,
       (select count(*) || ' / ' || md5(string_agg(m.id || ':' || m.amount_crc || ':' || m.status, ',' order by m.id)) from public.cash_movements m where m.subcategory in ('Propinas por turno', 'Ajuste de propinas')) as pagos,
       (select string_agg(proname || ' ' || md5(prosrc) || ' ' || proacl::text, E'\n' order by proname) from pg_proc
         where pronamespace = 'public'::regnamespace and proname ~ '^_?propina_(foto|elim|completa|turno|fila|pago|correccion_estado)') as funciones,
       (select string_agg(tgrelid::regclass || ' ' || tgname || ' ' || tgenabled, E'\n' order by tgname) from pg_trigger where not tgisinternal and (tgrelid in ('public.tip_entries'::regclass, 'public.tip_sessions'::regclass) or tgname ~ 'propina_turno_eliminado$')) as disparadores,
       (select string_agg(policyname || ' ' || permissive, E'\n' order by policyname) from pg_policies where tablename = 'tip_entries') as politicas;
rollback;
```
- **Antes:** `turnos_abiertos` 0 (si hay uno, se espera). Anotar los demás.
- **Después:** ledger 325 con una fila; `filas`, `turnos` y `pagos` **idénticos** (salvo uso normal); las huellas de la tabla; seis disparadores, todos en `O`; cuatro políticas.

Solo después:
```sql
begin read only;
select count(distinct session_id) filter (where pts_rol_cierre is not null) as turnos, count(*) filter (where pts_rol_cierre is not null) as filas,
       count(*) filter (where rol_cierre is not null) as con_puesto, count(*) filter (where rol_cierre_origen <> 'deducido') as otras
  from public.tip_entries;
rollback;
```
Medido el 27-dic en prod con la misma consulta, sin escribir: **409 turnos, 1.673 filas, 860 con puesto** (247 porque cubrieron), **813 con puntos y sin
puesto** (563 de 5 puntos, casi todas Cocina o Barman; 225 de 3; 2 de 4; 23 de 10, donde el turno deja una duda). En 3 filas el puesto es otro que el de hoy. Tarda 0,06 s. Los turnos nuevos y los cambios de puesto mueven estos números.

## Pruebas
- `325_pruebas.py` en Postgres 16 local, con las migraciones 308 a 324 puestas: 146 casos, de ellos 46 mutaciones que caen. `325_concurrencia.sh`: 7 cruces de dos conexiones.
- La batería de la 318 entera (165 casos, 55 mutaciones) con la 325 encima. Se corrigen los puntos inventados de sus datos y se apaga ahí el freno de «barra sin nadie de barra»: su turno mixto es así.
- La carga contra la regla de la app (`puestoDelTurno.ts`): 4.000 turnos al azar, 19.681 filas, 0 diferencias; con los puntos cambiados después, guarda 141
  puestos menos que los que la app deduce y ninguno de más. Si los puntos no cambiaron, nunca guardó un puesto falso. **Si cambiaron
  los puntos de un puesto y además el puesto de esa persona, y el turno no lo muestra, puede guardar uno que no era** (el verificador midió 10 en 7.303 filas). En prod no hay indicio de que los puntos hayan cambiado.
- La app contra la base: 4.546 correcciones al azar (horas, propinas, coberturas, barra, gente que entra y sale, puestos y puntos cambiados después). La base aceptó
  las 3.603 sanas y guardó lo mismo, al colón; rechazó las 943 con plata que nadie cobraría.
- La ventana del cierre, al azar: 343 filas que faltaba subir, entraron todas; de 1.500 escrituras cualquiera, ninguna alejó lo que paga Caja de lo repartido ni cambió lo repartido.
- La búsqueda al azar del #691, con el puesto guardado al cerrar: 40.000 casos, ninguno reparte mal callado. Sin guardarlo, si cambian los puntos de un puesto,
  358 de 20.000 (1,8 %).
- **Volumen (P2):** con ocho veces las filas de prod, leer todas las propinas como cajero pasa de 165 a 200 ms; un turno, 39 ms.

## Qué valida el dueño (en prod, con la app actualizada)
1. Cerrar el turno del día como siempre, con el cajero. En Historial, cada persona sale con su puesto.
2. Historial → un turno pagado → «🗑 Eliminar»: dice que está pagado y no ofrece borrarlo.
3. Historial → un turno posterior al 2-dic → «✏ Editar», un motivo y guardar sin cambiar nada: «✓ Turno corregido.»

## Se para si
Una huella no coincide · `filas`, `turnos` o `pagos` cambian sin uso que lo explique · un disparador no queda en `O` · el cajero no puede cerrar un turno.

**Si el cajero no puede cerrar**, lo más corto (con firma, como migración nueva): quitar `trg_tip_entries_cerrado_guarda` y `trg_tip_sessions_cerrado_guarda`. Vuelve a como estaba y el resto queda.

## Vuelta atrás
`scripts/sql/325_rollback.sql` como migración **nueva** (regla 10), junto con el PR que vuelve la app al commit anterior. No hay plata que restaurar. Se pierden
los puestos guardados (la app los vuelve a deducir) y vuelve a quedar abierto escribir y borrar turnos cerrados por la API. El registro de eliminados queda si tiene filas.

## Queda abierto (fuera de este pase)
- Si una app vieja cerró con dos filas en la cola y una subía y la otra bajaba la propina, una puede quedar en «rechazadas»: Caja pagaría distinto de lo repartido hasta corregir el turno.
- Un turno repetido (mismo día y turno; hay 1 en prod, del 6-jul) con pago no se elimina desde la app: no se sabe de cuál es el pago. Va con script y firma.
- El registro de eliminados se lee por consulta: no hay pantalla.
- De quien cubrió otro puesto no se guarda su puesto propio de ese día.

## Firma y bitácora
Pendiente.
