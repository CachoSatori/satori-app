# PASE 306 · Club: control por descuento y alta con el primer uso

**Vía:** merge → Branching (única vía de esquema). **Firma:** pendiente, sobre el SHA de la cabeza del PR.
**Plazo:** antes del **27-dic, 03:15 CR**. A esa hora `club_socios_mantenimiento` empieza a borrar altas de más de 30 días sin validar.
**Orden:** primero #628 y #629. Si la 306 entra antes que la 305 (#619), el #619 toma número nuevo (R16).

## Qué pasa y qué no
- Se retira el control por artículo del PoS. Una factura con el descuento del socio y sin registro se le asigna desde el aviso de caja.
- El alta pendiente se activa con su primera visita. El alta del local no vence ni se borra.
- Las altas pendientes de antes del 22-dic, 00:00 CR (13 esperadas), quedan activas, sin visitas ni créditos.
- Las excepciones retiradas que estén abiertas se cierran con motivo. No se borra ninguna fila.
- Aviso de privacidad v1.5.
- No toca créditos, `club_movimientos`, `cash_movements`, cierres, sagrados ni `club-pase`.

**Minutos del deploy.** La base y club-web no cambian en el mismo segundo. Mientras tanto el alta web puede responder «Datos no
válidos», porque la versión del aviso no coincide (igual que en la 290). En caja anda todo: la app vieja valida y registra; la
nueva contra la base vieja también. El aviso, en esos minutos, todavía no puede asignar.

## Antes (prod, solo lectura)
Todo en `begin read only; … rollback;`, con el ref leído en pantalla.

1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → `304`.
2. Huellas: tiene que devolver **0 filas**.
```sql
select f.sig from (values
    ('public._pos_descuento_facturas_del_pedido(text,text,timestamp with time zone)','75b15ec7efb7777cf745d6fdaf5b6c2d'),
    ('public._pos_descuento_ticket(text,uuid,text)','011837c1209563943819febdbd203df8'),
    ('public.club_excepciones__nucleo(date,date,text,text)','7528f85739dafdedad83e36f23157190'),
    ('public.club_premios_generar(text)','01fd83b6c4760f95d609afc7f4cbad15'),
    ('public.club_primeros90_alta(uuid)','49c0bed4db8ee047d186babfa5c019b2'),
    ('public.club_primeros90_visitas(uuid,date,integer,date)','5348372c841e7ee0708ce60ea40af767'),
    ('public.club_reto_visita_con_factura(text,jsonb)','9822d5aba8953af4937cbed6b2d30a7d'),
    ('public.club_socio_alta_caja__nucleo(text,text,text,boolean,text)','22b73e417ac4586ddb957b168f15f415'),
    ('public.club_socio_provisional(uuid,integer)','6c136712772ed6c8cf682a1790645bd4'),
    ('public.club_socio_sumar_rol(uuid,boolean,boolean,text)','9536bb891f683416c2e9453623340748'),
    ('public.club_socio_tope_comida(uuid,text,timestamp with time zone)','3ed44f6e91f0fe718193c395845a7a10'),
    ('public.club_socio_validar__nucleo(uuid,boolean,text)','03d3c5693516b7c8a7f55daf3dc3404e'),
    ('public.club_socio_visita_base(uuid,jsonb,uuid,text)','bd77fa32607c7fba43afd1f5e6e1a535'),
    ('public.club_socios_mantenimiento()','f0edcd6b17965580661f9389c9666099'),
    ('public.club_visita_canonica(text,jsonb,text)','d912295c4e424c6eb7cccb896642eb74'),
    ('public.club_visita_control(text,text,jsonb,text,uuid,integer)','01983cc2353dc289f005bcae59c2cdb7'),
    ('public.pos_descuentos_cruce(text,date,date,text)','a3e46cd85119ed424743eaeec382543e')
) f(sig, h) left join pg_proc p on p.oid = to_regprocedure(f.sig)
where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.h;
```
3. Altas que se van a activar: `total` ≤ 13. **Con 14 o más la migración se para** y no aplica nada.
```sql
select count(*) total, count(*) filter (where r.mayor_edad_en is null) sin_edad, min(r.desde) mas_vieja
  from public.club_miembro_roles r join public.club_miembros m on m.id = r.miembro_id
 where r.rol = 'socio' and r.estado = 'pendiente' and r.alta_por = 'autoalta' and r.validado_en is null
   and m.estado = 'activo' and r.desde < '2026-12-22 00:00:00-06';
```
   Las que salgan en `sin_edad` no se activan solas: la caja pregunta la edad en su primera visita.
4. Lo que se va a mover. Guardar los números:
```sql
-- premios por referir que nacerían en la próxima corrida (visita con factura cobrada y sin el artículo)
select count(distinct r.miembro_id) premios_nuevos
  from public.club_miembro_roles r join public.club_visitas_socio v on v.miembro_id = r.miembro_id
  cross join lateral unnest(public.club_cruce_facturas(v.location_id, v.pos_ref, null)) x(tid)
 where r.rol = 'socio' and r.estado = 'activo' and r.referido_por is not null and r.referido_por <> r.miembro_id
   and not exists (select 1 from public.club_premios p where p.referido = r.miembro_id);
-- humo: tiene que quedar igual después
select (select count(*) from public.club_visitas_socio) visitas, (select count(*) from public.club_movimientos) movimientos,
       (select count(*) from public.club_premios) premios, (select coalesce(sum(personas), 0) from public.club_saldos) saldo,
       (select count(*) from public.club_miembros_contacto) contactos, (select count(*) from public.cash_movements) caja,
       (select count(*) from public.club_excepciones_resueltas) resueltas;
```

## Después
1. Ledger: una fila `306`. Check «Supabase Preview» en verde.
2. Huellas: **0 filas**.
```sql
select f.sig from (values
    ('public.club_excepciones__nucleo(date,date,text,text)','cbec6b7b8fa56b20e3668c864085f267'),
    ('public.club_premios_generar(text)','d7d8b822dab3d8e172db7b4f6b33bbff'),
    ('public.club_primeros90_alta(uuid)','1f7f7fb7035e23fae2ad735739a948d4'),
    ('public.club_primeros90_visitas(uuid,date,integer,date)','2f8c0f7d0c517fe4d11370829c0d0edb'),
    ('public.club_reto_visita_con_factura(text,jsonb)','8a622487b74f03d05f9feedaf3ef25fb'),
    ('public.club_socio_alta_caja__nucleo(text,text,text,boolean,text)','603d4cbe07fd6e100c9277ad29942854'),
    ('public.club_socio_provisional(uuid,integer)','c4b40cd0fd9899a6707b164bb44b33ec'),
    ('public.club_socio_sumar_rol(uuid,boolean,boolean,text)','94a2f7cd7bb76e36a3d0111d0b4f6140'),
    ('public.club_socio_tope_comida(uuid,text,timestamp with time zone)','9f22da0dcbba2f083b8dd0fbecf4a055'),
    ('public.club_socio_validar__nucleo(uuid,boolean,text)','181eb5a138dc9256fd490d549cb6b4b9'),
    ('public.club_socio_visita_base(uuid,jsonb,uuid,text)','b512301b2703796ef737d1916c33964e'),
    ('public.club_socios_mantenimiento()','750aa752de5a305f32a09e16df8468de'),
    ('public.pos_descuentos_cruce(text,date,date,text)','a7e47b6500566f344bcf821d3013f9be'),
    ('public._club_socio_activar_uso(uuid,text,timestamp with time zone,text)','91073920bffb30719528f3fd5c98cf0a'),
    ('public._pos_descuentos_cruce_nucleo(text,date,date,text)','677495b69c1382840a3de75c58ccbb20'),
    ('public.club_socio_buscar_caja(text,text)','e98c8258ff982d970801e49dc8cb9624'),
    ('public.club_socio_asignar_factura(text,uuid,uuid,uuid)','f555421b0488f8bda713b36b1cd25ca3')
) f(sig, h) left join pg_proc p on p.oid = to_regprocedure(f.sig)
where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.h;
```
3. Resumen de lo que hizo: `select despues from public.club_auditoria where accion = 'regla_306'`. `altas_activadas` + `altas_sin_edad` = el
   `total` de antes.
4. Humo: igual, salvo `resueltas` (+ `excepciones_cerradas`).
5. La consulta 3 de «Antes» da 0 (o solo las `sin_edad`).
6. `select * from cron.job where jobname = 'club_socios_mantenimiento'`: sigue. El 27-dic a las 03:15 CR, `contactos` no baja por altas.
7. Abrir Club → Excepciones: responde. Si la primera vez corta por tiempo, repetir (ver «Medición»).
8. En caja: leer el QR de un socio y elegir pedido. Con un 15 % sin registro, el aviso deja buscar por nombre.

## Se para si
Las huellas de antes no dan 0 filas · hay 14 altas o más · el humo cambia en algo no previsto.

## Vuelta atrás
[306_rollback.sql](../../scripts/sql/306_rollback.sql) deja las funciones como en la 304 (comprobado en local: definiciones y permisos idénticos). Con la 306 en el
ledger va como migración nueva (regla 10) y con el revert de la app y de club-web. **Vuelve la purga de 30 días:** si se usa, antes hay
que decidir qué pasa con las altas pendientes. Lo activado, lo asignado y lo cerrado queda.

## Riesgo aceptado por el dueño
Un turista puede anotarse como local. Se mide con [306_medir_un_solo_uso.sql](../../scripts/sql/306_medir_un_solo_uso.sql).

## Bitácora
| Cuándo (CR) | Dónde | Qué |
|---|---|---|
| 22-dic | Postgres 16 local | 52 casos OK, 15 mutaciones caen, 8 sesiones a la vez sin duplicados |
| 22-dic, ~06:28 | Staging (`hwiatgic…`) | Aplicada con su fila del ledger (304 → 306; la 305 no está). 17 huellas = las de «Después». Humo igual; 2308 excepciones cerradas, 0 altas (no había) |
| 22-dic, ~06:33 | Staging, transacción descartada | Cajero: busca, asigna, no repite la factura con otro socio, el QR activa al pendiente y las dos facturas salen del aviso. Salonero: «Sin permiso» |
| 22-dic, ~06:36 | Staging | `analyze` de la tabla de resueltas (se agregó al final de la migración después de aplicarla) |

## Medición (P2)
| Lectura | Antes | Después |
|---|---|---|
| Local, 42 mil facturas y 800 registros: cruce de 30 días | 3976 ms | 290 ms |
| Local: Excepciones, 30 / 60 días | 819 / 1879 ms | 769 / 1301 ms |
| Staging, 42 mil facturas reales: Excepciones, 30 días | sin medir | 144 ms en caliente |

**Ojo:** la primera lectura en staging, a minutos de aplicar, tardó 13,4 s (el corte de la app es a los 8 s). La siguiente, 0,14 s. La
tabla recién llenada no tenía estadísticas (por eso el `analyze`), pero en local eso solo explica parte; puede sumar la caché fría.
Después del pase, abrir Excepciones una vez y ver que responde.
