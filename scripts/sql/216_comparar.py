#!/usr/bin/env python3
"""
216 · «antes → después» de fe_conciliacion con datos REALES, en SOLO LECTURA (spec §6 fila 3: «para revisar» 42 → ≤ 12;
ninguna conciliada cambia de pareja; Caja → Pendientes igual). No crea nada: un bloque DO dentro de `begin read only`
… `rollback` que (1) llama a la fe_conciliacion VIVA (la 212, md5 de la guarda de la 216) y (2) corre el cuerpo de la
216 como bloque anónimo (con el interruptor `cruce_exacta_auto` apagado, el valor por defecto). Sale UN error con un
JSON de CONTEOS (estados, motivos por categoría, transiciones): ni nombres, ni cédulas, ni montos, ni ids.

  python3 scripts/sql/216_comparar.py [--dias 120] [--local <id>] [--auto]   # imprime el SQL (para el conector o psql)

Corre como el dueño de la base (postgres): toma el rol del primer owner activo SOLO como claims de la transacción
(regla 4), sin mostrarlo. Prod: leer el ref antes (regla 7).
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/216_fe_cruce_reglas_exacta.sql'
MD5_212 = '39d116d5b3cac91da3db442388fbde0c'
LINEA_AUTO = "  v_auto  boolean := coalesce((select a.cruce_exacta_auto from public.fe_ajustes a limit 1), false);   -- 216 (D2): apagado por defecto\n"


def cuerpo_216() -> str:
    m = re.search(r'create or replace function public\.fe_conciliacion\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', MIG.read_text())
    assert m
    return m.group(1)


def bloque(dias: int, local: str | None, auto: bool) -> str:
    c = cuerpo_216()
    assert c.count(LINEA_AUTO) == 1 and c.count('return v_res;') == 1 and c.lstrip().startswith('declare')
    c = c.replace(LINEA_AUTO, f"  v_auto  boolean := {'true' if auto else 'false'};   -- (comparación: la columna todavía no existe)\n")
    loc = 'null' if local is None else "'" + local.replace("'", "''") + "'"
    c = c.lstrip().replace('declare', f'declare\n  p_location_id text := {loc};\n  p_dias integer := {int(dias)};', 1)
    c = c.replace('return v_res;', 'o_nuevo := v_res;')
    assert '$cmp216$' not in c
    return f'''begin read only;
do $cmp216$
declare
  o_viejo jsonb;
  o_nuevo jsonb;
  v_own   uuid;
  v_out   jsonb;
begin
  if (select md5(regexp_replace(p.prosrc, '\\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fe_conciliacion') is distinct from '{MD5_212}' then
    raise exception '216_comparar: la fe_conciliacion viva no es la de la 212';
  end if;
  perform set_config('enable_nestloop', 'off', true);
  perform set_config('jit', 'off', true);
  select p.id into v_own from public.profiles p where p.role::text = 'owner' and p.is_active order by p.id limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_own, 'role', 'authenticated')::text, true);
  o_viejo := public.fe_conciliacion({loc}, {int(dias)});
  {c}
  with a as (select x ->> 'id' as id, x from jsonb_array_elements(o_viejo -> 'comprobantes') x),
       b as (select x ->> 'id' as id, x from jsonb_array_elements(o_nuevo -> 'comprobantes') x),
       ab as (select a.x as a, b.x as b from a full join b on b.id = a.id),
       ra as (select (x ->> 'document_id') || '|' || (x ->> 'indice') as k, x from jsonb_array_elements(o_viejo -> 'recepciones') x),
       rb as (select (x ->> 'document_id') || '|' || (x ->> 'indice') as k, x from jsonb_array_elements(o_nuevo -> 'recepciones') x),
       rab as (select ra.x as a, rb.x as b from ra full join rb on rb.k = ra.k),
       cat as (select v.lado, v.x,
                      case when v.x ->> 'motivo' like '%recepciones posibles%' then 'recepciones posibles'
                           when v.x ->> 'motivo' like 'posible refact%' then 'refacturacion'
                           when v.x ->> 'motivo' like 'lectura de la FE%' then 'lectura de la FE'
                           when v.x ->> 'motivo' like '¿Reemplaza%' then 'reemplaza'
                           when v.x ->> 'motivo' like 'misma clave%' then 'misma clave'
                           when v.x ->> 'motivo' like 'las notas%' then 'notas exceden'
                           when v.x ->> 'motivo' like 'la recepción elegida%' then 'elegida no vigente'
                           when v.x ->> 'tipo' not in ('factura', 'tiquete', 'factura_compra') then 'nota u otro'
                           else 'otro' end as c
                 from (select 'antes' as lado, a as x from ab where a is not null union all select 'despues', b from ab where b is not null) v
                where v.x ->> 'estado' = 'para_revisar')
  select jsonb_build_object(
    'comprobantes', jsonb_build_object('antes', (select count(*) from ab where a is not null), 'despues', (select count(*) from ab where b is not null)),
    'para_revisar', jsonb_build_object(
       'antes', (select count(*) from cat where lado = 'antes'), 'despues', (select count(*) from cat where lado = 'despues'),
       'motivos_antes', (select jsonb_object_agg(c, n) from (select c, count(*) n from cat where lado = 'antes' group by c) z),
       'motivos_despues', (select jsonb_object_agg(c, n) from (select c, count(*) n from cat where lado = 'despues' group by c) z)),
    'estados_antes', (select jsonb_object_agg(e, n) from (select a ->> 'estado' e, count(*) n from ab where a is not null group by 1) z),
    'estados_despues', (select jsonb_object_agg(e, n) from (select b ->> 'estado' e, count(*) n from ab where b is not null group by 1) z),
    'transiciones', (select jsonb_object_agg(t, n) from (select coalesce(a ->> 'estado', '-') || ' -> ' || coalesce(b ->> 'estado', '-') t, count(*) n
                       from ab where a is null or b is null or a ->> 'estado' is distinct from b ->> 'estado' group by 1) z),
    'conciliadas_antes', (select count(*) from ab where a ->> 'estado' = 'conciliada'),
    'conciliadas_que_cambian_de_pareja', (select count(*) from ab where a ->> 'estado' = 'conciliada'
       and (b is null or b ->> 'estado' <> 'conciliada' or (b ->> 'document_id') is distinct from (a ->> 'document_id')
            or (b ->> 'indice') is distinct from (a ->> 'indice'))),
    'iguales_fuera_de_estado_motivo_metodo_candidatos', (select count(*) from ab where a is not null and b is not null
       and (a - 'estado' - 'motivo' - 'metodo' - 'candidatos' - 'document_id' - 'indice' - 'total_recepcion' - 'diferencia'
              - 'pago_movimiento' - 'pago_estado' - 'pago_via')
         = (b - 'estado' - 'motivo' - 'metodo' - 'candidatos' - 'document_id' - 'indice' - 'total_recepcion' - 'diferencia'
              - 'pago_movimiento' - 'pago_estado' - 'pago_via')),
    'metodos_despues', (select jsonb_object_agg(coalesce(m, '-'), n) from (select b ->> 'metodo' m, count(*) n from ab where b is not null group by 1) z),
    'recepciones', jsonb_build_object('antes', (select count(*) from rab where a is not null), 'despues', (select count(*) from rab where b is not null)),
    'rec_transiciones', (select jsonb_object_agg(t, n) from (select coalesce(a ->> 'estado', '-') || ' -> ' || coalesce(b ->> 'estado', '-') t, count(*) n
                       from rab where a is null or b is null or a ->> 'estado' is distinct from b ->> 'estado' group by 1) z),
    'rec_pago_pendiente_transiciones', (select jsonb_object_agg(t, n) from (select coalesce(a ->> 'estado', '-') || ' -> ' || coalesce(b ->> 'estado', '-') t, count(*) n
                       from rab where coalesce(a, b) ->> 'pago_estado' = 'pendiente'
                         and (a is null or b is null or a ->> 'estado' is distinct from b ->> 'estado'
                              or (a ->> 'comprobante_id') is distinct from (b ->> 'comprobante_id')) group by 1) z),
    'rec_clave_ignorada', (select count(*) from rab where (b ->> 'clave_ignorada')::boolean),
    'rec_clave_parecida', (select count(*) from rab where b -> 'clave_parecida' is not null and jsonb_typeof(b -> 'clave_parecida') = 'object')
  ) into v_out;
  raise exception '216_comparar %', v_out::text;
end
$cmp216$;
rollback;
'''


if __name__ == '__main__':
    a = sys.argv[1:]
    dias = int(a[a.index('--dias') + 1]) if '--dias' in a else 120
    local = a[a.index('--local') + 1] if '--local' in a else None
    print(bloque(dias, local, '--auto' in a))
