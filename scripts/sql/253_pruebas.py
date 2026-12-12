#!/usr/bin/env python3
"""
Corre scripts/sql/253_pruebas.sql (modo «solo horas»): llena los marcadores con el cuerpo de la 253 (y de la 250 si se
pide) y el de su rollback, todo dentro de una transacción que termina en ROLLBACK (con todo verde aborta con
«253-OK: …»; con algo mal, «253-FALLAN: …»). Corre ANTES de aplicar (R15): staging con --armar (el conector de staging
corre el SQL armado). Nunca prod.

  python3 scripts/sql/253_pruebas.py --armar [--con-250] [--mutar X] [--compacto]   # imprime el SQL armado (no conecta)
      --compacto: sin líneas de comentario ni vacías (el conector tiene tope de tamaño). Mismos casos.
      --sin-volumen: sin el caso 12 (P2); para las mutaciones (14 casos).
      --con-250: agrega las partes 1 y 2 de la 250 antes (staging al 11-dic no la tiene; prod sí).
  python3 scripts/sql/253_pruebas.py --mutaciones-juntas [--compacto]   # TODAS las mutaciones en una transacción
      (staging ya con la 250 en la base, o sumar a mano --con-250: este modo la incluye siempre)
  python3 scripts/sql/253_pruebas.py --listar                          # mutaciones y los casos que tienen que caer

Con --mutar, el SQL armado tiene que abortar con «253-FALLAN: …» y traer al menos los casos esperados (R41).
"""
from __future__ import annotations
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG250 = RAIZ / 'supabase/migrations/250_pos_lineas_hora_por_plato.sql'
MIG = RAIZ / 'supabase/migrations/253_pos_ndf_horas_completar.sql'
ROLLBACK = RAIZ / 'scripts/sql/253_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/253_pruebas.sql'

# nombre → ([(texto, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # pisa una hora guardada (lo nuevo manda sobre lo guardado)
    'pisa_hora': ([('pedido_registra_en   = coalesce(l.pedido_registra_en,   et.h1)',
                    'pedido_registra_en   = coalesce(et.h1, l.pedido_registra_en)', 1)], {'06', '15'}),
    # pisa cada una de las otras cuatro horas (el 06 solo mira registra; el 15 mira las cinco)
    'pisa_envia': ([('pedido_envia_en      = coalesce(l.pedido_envia_en,      et.h2)',
                     'pedido_envia_en      = coalesce(et.h2, l.pedido_envia_en)', 1)], {'15'}),
    'pisa_preparando': ([('pedido_preparando_en = coalesce(l.pedido_preparando_en, et.h3)',
                          'pedido_preparando_en = coalesce(et.h3, l.pedido_preparando_en)', 1)], {'15'}),
    'pisa_prepara': ([('pedido_prepara_en    = coalesce(l.pedido_prepara_en,    et.h4)',
                       'pedido_prepara_en    = coalesce(et.h4, l.pedido_prepara_en)', 1)], {'15'}),
    'pisa_sirve': ([('pedido_sirve_en      = coalesce(l.pedido_sirve_en,      et.h5)',
                     'pedido_sirve_en      = coalesce(et.h5, l.pedido_sirve_en)', 1)], {'15'}),
    # toca otra columna además de las horas
    'toca_monto': ([('       set pedido_registra_en   = coalesce(',
                     '       set monto = l.monto + 1, pedido_registra_en   = coalesce(', 1)], {'04'}),
    # inserta la línea que no encuentra
    'inserta': ([('  return v_res;\nend;',
                  "  if not p_seco then\n"
                  "    insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto)\n"
                  "    select t.id, x ->> 'codigo_producto', 'x', 1, 0, 0\n"
                  "      from jsonb_array_elements(p_lote) x\n"
                  "      join public.pos_ndf_tickets t on t.local = p_local and t.numero_factura = x ->> 'numero_factura'\n"
                  "     where not exists (select 1 from public.pos_ndf_ticket_lines l\n"
                  "                        where l.ticket_id = t.id and l.codigo_producto = x ->> 'codigo_producto');\n"
                  "  end if;\n  return v_res;\nend;", 1)], {'04', '07'}),
    # el seco escribe
    'seco_escribe': ([('     where not p_seco\n', '     where true\n', 1)], {'03'}),
    # el valor por defecto deja de ser seco
    'default_real': ([('p_seco boolean default true)', 'p_seco boolean default false)', 1)], {'03'}),
    # anon puede llamarla
    'abre_anon': ([('grant execute on function public.pos_ndf_horas_completar(text, jsonb, boolean) to service_role;',
                    'grant execute on function public.pos_ndf_horas_completar(text, jsonb, boolean) to service_role, anon;', 1)],
                  {'01'}),   # el 02 no cae: con INVOKER, anon igual choca con los permisos de la tabla (doble cerrojo)
    # SECURITY DEFINER en vez de INVOKER
    'definer': ([('security invoker', 'security definer', 1)], {'01'}),
    # el lote acepta claves que no son horas (deja pasar «monto»)
    'acepta_extra': ([("'pedido_preparando_en', 'pedido_prepara_en', 'pedido_sirve_en'))",
                      "'pedido_preparando_en', 'pedido_prepara_en', 'pedido_sirve_en', 'monto'))", 1)], {'10'}),
    # no filtra por local (busca la factura en cualquier local)
    'sin_local': ([('left join public.pos_ndf_tickets t on t.local = p_local and t.numero_factura = e.nf',
                    'left join public.pos_ndf_tickets t on t.numero_factura = e.nf', 1)], {'11'}),
}


def cuerpo(texto: str) -> str:
    lineas = texto.splitlines()
    i = next(k for k, l in enumerate(lineas) if l.strip() == 'begin;')
    j = max(k for k, l in enumerate(lineas) if l.strip() == 'commit;')
    return '\n'.join(lineas[i + 1:j])


def partes_250() -> str:
    """De la 250, solo lo que usa la 253: las cinco columnas (parte 1) y `_pos_ndf_instante` (parte 2)."""
    t = MIG250.read_text()
    i, j = t.index('-- ── 1. Columnas'), t.index('-- ── 3. La ingesta')
    return t[i:j]


def sin_volumen(sql: str) -> str:
    """Sin el caso 12 (volumen): para las mutaciones, que no lo necesitan (el 04 ya mide la huella de toda la tabla)."""
    i, j = sql.index('-- 12 VOLUMEN'), sql.index('-- 13 caja intacta')
    return (sql[:i] + sql[j:]).replace('v_esp constant int := 15;', 'v_esp constant int := 14;').replace(
        "select detalle into v_info from _r253 where caso like '12 %';", "v_info := '(sin el caso 12)';")


def armar(mutar: str | None, con250: bool) -> str:
    mig = MIG.read_text()
    if mutar:
        cambios, _ = MUTACIONES[mutar]
        for viejo, nuevo, veces in cambios:
            n = mig.count(viejo)
            if n != veces:
                raise SystemExit(f'mutación {mutar}: el ancla aparece {n} veces (se esperaban {veces}): {viejo[:60]!r}')
            mig = mig.replace(viejo, nuevo)
    sql = BATERIA.read_text()
    assert sql.count('-- @@250@@') == 1 and sql.count('-- @@253@@') == 1 and sql.count('-- @@253R@@') == 1
    sql = sql.replace('-- @@250@@', partes_250() if con250 else '-- (sin la 250: la base ya la tiene)')
    sql = sql.replace('-- @@253@@', cuerpo(mig))
    return sql.replace('-- @@253R@@', cuerpo(ROLLBACK.read_text()))


def sin_comentarios(sql: str) -> str:
    """Para el conector (tiene tope de tamaño): sin comentarios de línea, líneas vacías ni espacios repetidos. Ningún literal
    del armado tiene dos espacios seguidos (lo controla `armar`), así que el SQL no cambia."""
    return '\n'.join(' '.join(l.split()) for l in sql.splitlines() if not l.lstrip().startswith('--') and l.strip())


CASOS_MUT = r"""
-- huella de lo que no es hora, solo de las filas ficticias (la batería completa mide la tabla entera; acá se corre 10 veces
-- y el conector tiene tope de tiempo)
create function pg_temp.h_zz() returns text language sql as $f$
  select md5(coalesce((select string_agg((to_jsonb(l) - 'pedido_registra_en' - 'pedido_envia_en' - 'pedido_preparando_en'
                                          - 'pedido_prepara_en' - 'pedido_sirve_en')::text, ',' order by l.id)
                         from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
                        where t.local = 'zz-prueba-253'), '')
          || coalesce((select string_agg(to_jsonb(t)::text, ',' order by t.id) from public.pos_ndf_tickets t
                        where t.local = 'zz-prueba-253'), ''))
$f$;
create function pg_temp.casos() returns text language plpgsql as $c$
declare r jsonb; r0 jsonb; v_mal text := ''; v_a text; v_h0 text := pg_temp.h_zz(); n int;
begin
  -- 01 catálogo y permisos
  if not (select not p.prosecdef and has_function_privilege('service_role', p.oid, 'execute')
                 and not has_function_privilege('anon', p.oid, 'execute')
                 and not has_function_privilege('authenticated', p.oid, 'execute')
            from pg_proc p where p.oid = to_regprocedure('public.pos_ndf_horas_completar(text,jsonb,boolean)')) is not true then
    -- to_regprocedure (no ::regprocedure): el cast se congela en el plan con el OID de la primera corrida
    v_mal := v_mal || '01,';
  end if;
  -- 02 anon con el rol puesto
  begin
    set local role anon;
    perform public.pos_ndf_horas_completar('zz-prueba-253', '[]'::jsonb, true);
    reset role; v_mal := v_mal || '02,';
  exception when insufficient_privilege then reset role;
  end;
  -- 03 seco y seco por defecto: nada cambia
  v_a := v_h0 || pg_temp.n_horas();
  r  := public.pos_ndf_horas_completar('zz-prueba-253', (select lote from _lote253), true);
  r0 := public.pos_ndf_horas_completar('zz-prueba-253', (select lote from _lote253));
  if pg_temp.h_zz() || pg_temp.n_horas() <> v_a or pg_temp.tot(r0, 'lineas_actualizadas') <> 0 then v_mal := v_mal || '03,'; end if;
  -- 04 real: nada más cambia, ni una fila
  select count(*) into n from public.pos_ndf_ticket_lines;
  r := public.pos_ndf_horas_completar('zz-prueba-253', (select lote from _lote253), false);
  if pg_temp.h_zz() <> v_h0 or (select count(*) from public.pos_ndf_ticket_lines) <> n or pg_temp.tot(r, 'lineas_actualizadas') <> 5 then
    v_mal := v_mal || '04,';
  end if;
  -- 06 no pisa
  if not (select l.pedido_registra_en = timestamptz '2026-12-10 20:00:00-06'
            from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
           where t.local = 'zz-prueba-253' and t.numero_factura = '99253002') then v_mal := v_mal || '06,'; end if;
  -- 15 no pisa ninguna de las cinco (sub-bloque que se deshace solo)
  if pg_temp.caso15() not like 'ok %' then v_mal := v_mal || '15,'; end if;
  -- 07 no inserta
  if exists (select 1 from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
              where t.local = 'zz-prueba-253' and l.codigo_producto = 'ZZ253-Z') then v_mal := v_mal || '07,'; end if;
  -- 10 clave extra («monto») rechazada
  begin
    perform public.pos_ndf_horas_completar('zz-prueba-253',
      '[{"numero_factura":"99253001","codigo_producto":"ZZ253-A","dia":"2026-12-10","monto":1}]', false);
    v_mal := v_mal || '10,';
  exception when sqlstate 'P0001' then null;
  end;
  -- 11 otro local no encuentra nada
  r := public.pos_ndf_horas_completar('zz-otro-253', (select lote from _lote253), true);
  if pg_temp.tot(r, 'lineas_encontradas') <> 0 then v_mal := v_mal || '11,'; end if;
  return coalesce(nullif(rtrim(v_mal, ','), ''), 'ninguno');
end
$c$;
"""


def _compactar(t: str) -> str:
    return '\n'.join(' '.join(l.split()) for l in t.split('\n'))


def mutaciones_juntas() -> str:
    """Todas las mutaciones en UNA transacción descartada (el conector tiene tope de tamaño): el cuerpo de la 253 va UNA vez
    (compactado) y cada mutación es un `replace()` de SU ancla (la misma de MUTACIONES, compactada igual; se exige que
    aparezca exactamente las veces dichas). Por cada una, la 253 rota se crea en un sub-bloque, se corren los casos que
    pueden morder (01 02 03 04 06 07 10 11 15, los mismos de la batería en forma corta) y el sub-bloque se deshace.
    Termina con «253-MUT-OK» si cada mutación hizo caer al menos sus casos esperados; si no, «253-MUT-FALLAN»."""
    bat = BATERIA.read_text()
    i, j = bat.index('create temp table _r253'), bat.index('-- 01 catálogo')
    preparar = bat[i:j]
    k = preparar.index('create temp table _antes253')
    preparar = preparar[:k] + preparar[preparar.index('create temp table _lote253'):]
    base = sin_comentarios(cuerpo(MIG.read_text()))
    bloques = []
    for nombre, (cambios, casos) in MUTACIONES.items():
        expr = '$base$' + base + '$base$' if not bloques else 'v_base'
        expr = 'v_base'
        for viejo, nuevo, veces in cambios:
            v, n = _compactar(viejo).strip(), _compactar(nuevo).strip()
            if base.count(v) != veces:
                raise SystemExit(f'mutación {nombre}: el ancla compactada aparece {base.count(v)} veces: {v[:60]!r}')
            expr = f'replace({expr}, $a${v}$a$, $n${n}$n$)'
        bloques.append(f"""  begin
    execute {expr};
    v := pg_temp.casos();
    raise exception using errcode = 'P0002', message = v;
  exception when sqlstate 'P0002' then
    insert into _mut values ('{nombre}', '{','.join(sorted(casos))}', sqlerrm);
  end;""")
    return '\n'.join([
        'begin;', partes_250(), preparar.replace('-- @@', '--'),
        "create temp table _mut (nombre text, esperados text, cayeron text) on commit drop;",
        CASOS_MUT,
        'do $todo$\ndeclare v text; v_base text := $base$' + base + '$base$;\nbegin',
        # control: la 253 SIN mutar no hace caer ningún caso
        """  begin
    execute v_base;
    v := pg_temp.casos();
    raise exception using errcode = 'P0002', message = v;
  exception when sqlstate 'P0002' then
    insert into _mut values ('(sin mutar)', '', sqlerrm);
  end;""",
        *bloques,
        "end\n$todo$;",
        """do $fin$
declare v_mal text;
begin
  select string_agg(nombre || ' (esperados ' || esperados || ', cayeron ' || cayeron || ')', '; ') into v_mal from _mut
   where (nombre = '(sin mutar)' and cayeron <> 'ninguno')
      or (nombre <> '(sin mutar)' and not (string_to_array(esperados, ',') <@ string_to_array(cayeron, ',')));
  if v_mal is not null or (select count(*) from _mut) <> %d then
    raise exception '253-MUT-FALLAN: %%', coalesce(v_mal, 'faltan mutaciones');
  end if;
  raise exception '253-MUT-OK: %%', (select string_agg(nombre || '→' || cayeron, ' · ' order by nombre) from _mut);
end
$fin$;""" % (len(bloques) + 1),
        'rollback;'])


def main(argv: list[str]) -> int:
    if '--mutaciones-juntas' in argv:
        sql = mutaciones_juntas()
        print(sin_comentarios(sql) if '--compacto' in argv else sql)
        return 0
    if '--listar' in argv:
        for k, (_, casos) in MUTACIONES.items():
            print(f'{k}: caen {",".join(sorted(casos))}')
        return 0
    mutar = argv[argv.index('--mutar') + 1] if '--mutar' in argv else None
    if '--armar' in argv:
        sql = armar(mutar, '--con-250' in argv)
        if '--sin-volumen' in argv:
            sql = sin_volumen(sql)
        print(sin_comentarios(sql) if '--compacto' in argv else sql)
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
