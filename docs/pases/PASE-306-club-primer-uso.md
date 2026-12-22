# PASE 306 · Club: control por descuento y alta con el primer uso

**Vía:** merge → Branching (única vía de esquema). **Firma:** sobre `23b13f6f`. **En prod el 22-dic** (ver «Bitácora»).
**Plazo:** antes del **27-dic, 03:15 CR**. A esa hora `club_socios_mantenimiento` empieza a borrar altas de más de 30 días sin validar.
**Orden:** la 306 va **antes que la 307** (#634): con la 307 en el ledger de prod, la 306 queda con un número menor al último y tiene que
renumerarse (R16). #628 y #629 ya están en main. Si la 306 entra antes que la 305 (#619), el #619 toma número nuevo (R16).

## Qué pasa y qué no
- Se retira el control por artículo del PoS. Una factura con el descuento del socio y sin registro se le asigna desde el aviso de caja.
- El alta pendiente se activa con su primera visita. El alta del local no vence ni se borra.
- Las altas pendientes de antes del 22-dic, 00:00 CR (13 esperadas), quedan activas, sin visitas ni créditos.
- Las excepciones retiradas que estén abiertas se cierran con motivo. No se borra ninguna fila.
- Aviso de privacidad v1.5.
- Un registro cubre las otras facturas de su mesa solo hasta 30 minutos después: el almuerzo ya no tapa la cena.
- Lo que caja anota a mano (sin QR) sale del aviso y **sigue en Excepciones** para el manager.
- Una cuenta pagada con créditos no se puede asignar a un socio (la misma regla del QR).
- No toca créditos, `club_movimientos`, `cash_movements`, cierres, sagrados ni `club-pase`.

**Los minutos del deploy.** La base y club-web no cambian en el mismo segundo, y cada una acepta solo la versión vigente del aviso:

| Quién queda atrás | Qué pasa |
|---|---|
| La web, o una pestaña abierta (base v1.5, web v1.4) | **Resuelto en la 306.** La base acepta la v1.4 por 7 días y anota la versión que la persona leyó de verdad |
| La base (la 306 se para o tarda; web v1.5, base v1.4) | **Se rechazan TODAS las altas web.** Desde la 306 no se arregla: si no entró, no puede aceptar nada. Se cubre mirando los dos checks (abajo) |

En caja anda todo mientras tanto: la app vieja valida y registra, y la nueva contra la base vieja también. El aviso todavía no puede asignar.

**Decisión del dueño (22-dic):** a las 13 personas que aceptaron la v1.4 (decía que el alta sin validar se borraba a los 30 días)
**no se les avisa** del cambio. Quedan registradas con la versión que aceptaron.

**Datos de prod leídos por la coordinadora el 22-dic a las 07:00:** ledger 304 · 13 altas por activar · 0 sin edad · 0 premios nuevos.

## Cuándo aplicarla
- **De madrugada, con el local cerrado (23:30 a 09:00), antes del 27-dic a las 03:15 CR.** No a las 03:15 en punto: corre el mantenimiento.
- Por qué: mientras aplica, las tablas del Club quedan tomadas. En ese rato, leer un QR, registrar una visita o anotarse por la web
  **espera** y después sigue; si pasa del corte de la app (8 s) da error y se repite. La caja diaria y los cierres no usan esas tablas.
- La lectura pesada (cruzar todas las visitas con sus facturas) ahora corre **antes** de tomarlas. En staging ese paso tardaba 5,7 s con
  las tablas tomadas.
- Si alguna tabla está ocupada más de 10 s, la migración se para sola y no aplica nada (`lock_timeout`): se trata como el caso A de abajo.

## Antes (prod, solo lectura)
Todo en `begin read only; … rollback;`, con el ref leído en pantalla.

1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → `304`.
2. Huellas: tiene que devolver **0 filas**.
```sql
select f.sig from (values
    ('public._pos_descuento_facturas_del_pedido(text,text,timestamp with time zone)','75b15ec7efb7777cf745d6fdaf5b6c2d'),
    ('public._pos_descuento_ticket(text,uuid,text)','011837c1209563943819febdbd203df8'),
    ('public.club_cupon_contacto(text,jsonb)','b6dd005b88ae3ff266d6ec540780ddb7'),
    ('public.club_cupon_crear(text,jsonb)','2505d4779bbd797d09c2ecb6c8c7fbf5'),
    ('public.club_excepciones__nucleo(date,date,text,text)','7528f85739dafdedad83e36f23157190'),
    ('public.club_premios_generar(text)','01fd83b6c4760f95d609afc7f4cbad15'),
    ('public.club_primeros90_alta(uuid)','49c0bed4db8ee047d186babfa5c019b2'),
    ('public.club_primeros90_visitas(uuid,date,integer,date)','5348372c841e7ee0708ce60ea40af767'),
    ('public.club_referente_autoalta_negocio(text,jsonb)','14ef47f4f65085e1f3de9c954a3edaac'),
    ('public.club_reto_visita_con_factura(text,jsonb)','9822d5aba8953af4937cbed6b2d30a7d'),
    ('public.club_socio_alta_caja__nucleo(text,text,text,boolean,text)','22b73e417ac4586ddb957b168f15f415'),
    ('public.club_socio_autoalta(jsonb)','172c183fe8dad8667bb6f1c86e99b3da'),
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
-- premios por referir que nacerían en la próxima corrida (03:15 CR), con el tope por referente del mes. «nacen» = cortesías nuevas
-- como máximo; «de_una_misma_factura» > 0 = varios referidos en la misma mesa. Esperado: 0.
with f as (
  select rr.miembro_id as referido, rr.referido_por as benef, x.tid, x.loc
    from public.club_miembro_roles rr join public.club_miembros m on m.id = rr.miembro_id and m.estado = 'activo'
    cross join lateral (
      select t.id as tid, v.location_id as loc from public.club_visitas_socio v
        join public.club_config c on c.location_id = v.location_id and c.club_activo
        cross join lateral unnest(public.club_cruce_facturas(v.location_id, v.pos_ref, null)) z(tid)
        join public.pos_ndf_tickets t on t.id = z.tid and t.estado = 'C'
       where v.miembro_id = rr.miembro_id order by t.fecha_registra limit 1) x
   where rr.rol = 'socio' and rr.estado = 'activo' and rr.referido_por is not null and rr.referido_por <> rr.miembro_id
     and not exists (select 1 from public.club_premios p where p.referido = rr.miembro_id)
     and exists (select 1 from public.club_miembro_roles b where b.miembro_id = rr.referido_por and b.rol = 'socio' and b.estado = 'activo')),
g as (
  select f.benef, count(*) as n, count(*) - count(distinct f.tid) as rep, max(c.premios_referente_mes) as tope,
         (select count(*) from public.club_premios p where p.beneficiario = f.benef and p.estado <> 'sin_premio'
             and p.creado_en >= date_trunc('month', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica') as ya
    from f join public.club_config c on c.location_id = f.loc group by f.benef)
select coalesce(sum(n), 0) as filas_nuevas, coalesce(sum(least(n, greatest(tope - ya, 0))), 0) as nacen,
       count(*) as beneficiarios, coalesce(sum(rep), 0) as de_una_misma_factura from g;
-- 15 % de los últimos 30 días: «solo_por_mesa» = lo que hoy tapa la mesa; una parte pasa a «sin registro» (ver «Qué cambia al mirar para atrás»)
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub',
         (select id from public.profiles where role = 'owner' and is_active order by id limit 1))::text, true) is not null as como_owner;
select count(*) as con_15, count(*) filter (where registrado and registro_exacto) as exactas,
       count(*) filter (where registrado and not registro_exacto) as solo_por_mesa, count(*) filter (where not registrado) as sin_registro
  from public.pos_descuentos_cruce('santa-teresa', public._pos_jornada(now()) - 30, public._pos_jornada(now()), null) where banda = '15';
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
    ('public.club_cupon_contacto(text,jsonb)','af0f3113fd059bf03029b6c899d6ec4d'),
    ('public.club_cupon_crear(text,jsonb)','623301c4f5507b02b64b1199b17711a7'),
    ('public.club_excepciones__nucleo(date,date,text,text)','f9b2a67b83f780462f8f43ff932f94aa'),
    ('public.club_premios_generar(text)','d7d8b822dab3d8e172db7b4f6b33bbff'),
    ('public.club_primeros90_alta(uuid)','1f7f7fb7035e23fae2ad735739a948d4'),
    ('public.club_primeros90_visitas(uuid,date,integer,date)','2f8c0f7d0c517fe4d11370829c0d0edb'),
    ('public.club_referente_autoalta_negocio(text,jsonb)','40837a7b5c9a541b7501a9c872051865'),
    ('public.club_reto_visita_con_factura(text,jsonb)','8a622487b74f03d05f9feedaf3ef25fb'),
    ('public.club_socio_alta_caja__nucleo(text,text,text,boolean,text)','603d4cbe07fd6e100c9277ad29942854'),
    ('public.club_socio_autoalta(jsonb)','1e848a3cd30cf08f2e472e8256f0e477'),
    ('public.club_socio_provisional(uuid,integer)','c4b40cd0fd9899a6707b164bb44b33ec'),
    ('public.club_socio_sumar_rol(uuid,boolean,boolean,text)','94a2f7cd7bb76e36a3d0111d0b4f6140'),
    ('public.club_socio_tope_comida(uuid,text,timestamp with time zone)','9f22da0dcbba2f083b8dd0fbecf4a055'),
    ('public.club_socio_validar__nucleo(uuid,boolean,text)','181eb5a138dc9256fd490d549cb6b4b9'),
    ('public.club_socio_visita_base(uuid,jsonb,uuid,text)','b512301b2703796ef737d1916c33964e'),
    ('public.club_socios_mantenimiento()','750aa752de5a305f32a09e16df8468de'),
    ('public.pos_descuentos_cruce(text,date,date,text)','a7e47b6500566f344bcf821d3013f9be'),
    ('public._club_socio_activar_uso(uuid,text,timestamp with time zone,text)','91073920bffb30719528f3fd5c98cf0a'),
    ('public._pos_descuentos_cruce_nucleo(text,date,date,text)','17183ac13a3966a2c974aea40d1ed061'),
    ('public.club_socio_buscar_caja(text,text)','e98c8258ff982d970801e49dc8cb9624'),
    ('public.club_socio_asignar_factura(text,uuid,uuid,uuid)','b3f01c80a53b408bd532f4ae08a3ee98'),
    ('public._club_aviso_que_vale(text,text)','cb993f94b4e14e798182410077514a42')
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

8b. **Recargar la app en la tablet de caja** y en los celulares de gerencia (cerrarla y abrirla): hasta entonces muestra la pantalla vieja.
9. `select aviso_anterior, aviso_anterior_hasta from public.club_config_global` → `v1.4` y 7 días desde el pase.

## Si una de las dos partes falla
**Antes del merge:** anotar en Cloudflare → Workers & Pages → `satori-club` → **Deployments** el deploy de producción actual (commit y hora).
**Apenas termina el merge**, mirar los dos checks del commit (`gh api repos/CachoSatori/satori-app/commits/<merge>/check-runs`):
«Supabase Preview» y «Cloudflare Pages: satori-club».

**A. Pages salió y la 306 se paró (urgente: la web rechaza todas las altas).**
1. Cloudflare → **Workers & Pages** → `satori-club` → **Deployments**.
2. En el deploy de producción anterior (el anotado): tres puntos → **Rollback to this deployment** → confirmar. La web vuelve a la v1.4.
3. Ver, sin dar de alta a nadie, que el aviso publicado sea otra vez el de antes.
4. Con calma, leer por qué se paró (el mensaje de la 306 lo dice). No quedó nada a medias: es una sola transacción. Si se arregla con otro
   intento, reintentar Branching y después volver a publicar el deploy nuevo. Si no, PR de revert.

**B. La 306 salió y Pages falló.** No es urgente: la base acepta la v1.4 por 7 días. **Retry deployment** antes de que se cumplan.

## Qué cambia al mirar para atrás
«Descuentos» y Excepciones se calculan al abrirlos: con el límite de 30 minutos, facturas viejas que figuraban registradas solo por estar en
la misma mesa pasan a «sin registrar». No cambia ningún monto ni ninguna visita. Excepciones usa este cruce solo desde el día del pase.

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
| 22-dic | Postgres 16 local | Versión final: 67 casos OK, 23 mutaciones caen, 8 sesiones a la vez sin duplicados, vuelta atrás = 304 |
| 22-dic, ~06:28 | Staging (`hwiatgic…`) | Aplicada con su fila del ledger (304 → 306; la 305 no está). 17 huellas = las de «Después». Humo igual; 2308 excepciones cerradas, 0 altas (no había) |
| 22-dic, ~06:33 | Staging, transacción descartada | Cajero: busca, asigna, no repite la factura con otro socio, el QR activa al pendiente y las dos facturas salen del aviso. Salonero: «Sin permiso» |
| 22-dic, ~06:36 | Staging | `analyze` de la tabla de resueltas (se agregó al final de la migración después de aplicarla) |
| 22-dic, ~07:45 | Staging | Puesta en la versión final (delta en una transacción, ledger sigue en 306). 22 huellas = las de «Después»; humo igual. Transacción descartada, como cajero: el almuerzo cubre 20 min después y no la cena; la cuenta pagada con créditos se rechaza; v1.4 vale, v1.3 no |
| 22-dic, ronda 3 | Staging (ledger 304, 306 y 307) | Delta de dos funciones: el cruce y Excepciones. Humo igual. Transacción descartada, como cajero: la asignada no sale en Excepciones; la anotada sí |

## Medición (P2)
| Lectura | Antes | Después |
|---|---|---|
| Local, 42 mil facturas y 800 registros: cruce de 30 días | 3976 ms | 187 a 298 ms |
| Local: Excepciones, 30 / 60 días | 819 / 1879 ms | 576 a 722 / 1244 a 1480 ms |
| Local: tablas del Club tomadas al aplicar | 0,6 s | 0,2 s (la lectura pesada, 0,3 s, va antes) |
| Staging, 42 mil facturas reales: Excepciones, 30 días | sin medir | 144 ms en caliente |

**Ojo, la primera lectura en frío:** en staging tardó 13,4 s a minutos de aplicar y 4,7 s más tarde, después de un rato sin uso (la app corta a los
8 s). Las siguientes, 0,13 a 0,47 s. No está medido cuánto tardaba en frío antes de la 306. Después del pase, abrir Excepciones una vez y ver que responde.
| 22-dic, ~09:12 | **Prod** (`yiczgdti…`) | En prod por merge del #631 (`512d36d4`), con firma sobre `23b13f6f`. Huellas: 21 antes y 22 después, sin diferencias. 13 altas activadas; 27 excepciones cerradas. Visitas, movimientos, premios, saldo, contactos y caja, iguales. El aviso v1.4 se acepta hasta el 29-dic, 09:12 CR |
