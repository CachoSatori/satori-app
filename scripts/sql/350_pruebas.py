#!/usr/bin/env python3
"""
Batería de la 350 (liquidaciones de datáfono). Mismo contrato que scripts/ci/bateria_pr.py:
  350_pruebas.py --armar [--local] [--mutar X]   imprime el SQL (una transacción que termina en ROLLBACK)
  350_pruebas.py --lista                         mutación y casos que tienen que caer
  350_pruebas.py --psql "<conexión>" [--mutar todas | X]   la corre con psql y dice si muerde
La base tiene que estar SIN la 350 (local: HASTA=307 bash scripts/sql/local_armar_base.sh <base>). Nunca prod.
"""
import re
import subprocess
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
MIG, RB = 'supabase/migrations/350_datafono_liquidaciones.sql', 'scripts/sql/350_rollback.sql'
OK_NETO = "  constraint datafono_liq_neto_chk check (neto = monto - comision - ret_iva - ret_isr),\n"
OK_LIN = "  constraint datafono_lin_neto_chk check (neto = monto - comision - ret_iva - ret_isr),\n"
MANAGER = "  using ((select public.get_my_role()) = 'manager' and public.puede_ver_local_estricto(location_id));\ncreate policy datafono_liquidacion_lineas"
# nombre → ([(texto que aparece UNA vez, reemplazo)], casos que tienen que caer)
MUT = {
    'sin_lote_unico': ([("  lote           text        unique check", "  lote           text        check"), ("x where x.lote = r.lote and x.id is distinct from v.id for update;", "x where false for update;")], ['I02', 'I04']),
    'sin_pdf_repetido': ([("if v.id is not null and (v.estado <> 'revisar' or v_ver <= v.parser_version) then", "if v.id is not null and v.estado <> 'revisar' and false then")], ['I01']),
    'version_repetida': ([("returning xmax = 0 into v_nueva;", "returning true into v_nueva;")], ['I03', 'V04']),
    'no_reemplaza': ([("if o.estado = 'revisar' and v_estado = 'ok' then", "if false then")], ['V01', 'V02', 'V06']),
    'reemplaza_lo_bueno': ([("if o.estado = 'revisar' and v_estado = 'ok' then", "if v_estado = 'ok' then")], ['V03', 'I02']),
    'sin_leer_reemplaza': ([("if o.estado = 'revisar' and v_estado = 'ok' then", "if o.estado = 'revisar' then")], ['V06']),
    'reemplaza_sin_rastro': ([("        values (o.lote, o.pdf_sha256, o.pdf_path, o.recibido_en, o.parser_version, now(), 'estaba", "        select o.lote, o.pdf_sha256, o.pdf_path, o.recibido_en, o.parser_version, now(), 'estaba"), ("la reemplazó una leída bien');", "la reemplazó una leída bien' where false;")], ['V02']),
    'version_no_se_relee': ([("where x.resuelta_en is null and x.parser_version < p_version) q", "where false) q")], ['V05']),
    'sin_abrir_cuenta_como_leida': ([("  v_ver    integer := (p ->> 'parser_version')::integer;", "  v_ver    integer := greatest(1, (p ->> 'parser_version')::integer);")], ['L06', 'L07']),
    'fechas_sin_tope': ([("  constraint datafono_liq_fechas_chk check (estado = 'revisar' or (", "  constraint datafono_liq_fechas_chk check (true or (")], ['C07']),
    'vista_cualquiera': ([("  if ((select public.get_my_role())::text in ('owner', 'contador')) is not true then\n    raise exception 'Solo owner y contador' using errcode = '42501';\n  end if;\n  if length", "  if length")], ['W01']),
    'vista_sin_motivo': ([("  if length(v_motivo) not between 3 and 200 then", "  if false then")], ['W02']),
    'resumen_repetido': ([("create unique index datafono_bitacora_resumen_uq", "create index datafono_bitacora_resumen_uq"), ("  on conflict (pdf_sha256) where resultado = 'resumen' do nothing;", "  ;")], ['M02']),
    'resumen_deja_sin_leer': ([("  delete from public.datafono_liquidaciones where pdf_sha256 = p_sha and estado = 'revisar';\n", "")], ['M01']),
    'resumen_borra_lo_bueno': ([("where pdf_sha256 = p_sha and estado = 'revisar';", "where pdf_sha256 = p_sha;")], ['M03']),
    'isr_vacia_con_monto': ([("  constraint datafono_liq_isr_chk check (ret_isr_informada or ret_isr = 0),\n", "")], ['N01']),
    'isr_sin_decir': ([("ret_iva, ret_isr, neto, ret_isr_informada) = 0 end),", "ret_iva, ret_isr, neto) = 0 end),")], ['N01']),
    'isr_no_guardada': ([("r.ret_isr_informada := (c ->> 'ret_isr_informada')::boolean;", "r.ret_isr_informada := coalesce((c ->> 'ret_isr_informada')::boolean, true) or true;")], ['N02']),
    'reabre_el_rastro': ([("where id = p_id and (resuelta_en is null or resuelta_por is not null);", "where id = p_id;")], ['W07']),
    'vista_sin_versiones': ([("where id = p_id and (resuelta_en is null or resuelta_por is not null);", "where false;")], ['W05']),
    'vista_sin_mes': ([("count(*) filter (where l.vista_en is not null) as vistas,", "0 as vistas,")], ['W03']),
    'vista_no_saca_del_rojo': ([("where l.estado = 'revisar' and l.vista_en is null),", "where l.estado = 'revisar'),")], ['W03']),
    'revisar_guarda_montos': ([("  if v_estado = 'ok' then\n    r.remisiones", "  if true then\n    r.remisiones")], ['R02']),
    'montos_sin_restriccion': ([("    then num_nonnulls(remisiones, monto, vouchers, comision, ret_iva, ret_isr, neto, ret_isr_informada) = 0", "    then true")], ['R04']),
    'neto_con_tolerancia': ([(OK_NETO, OK_NETO.replace('neto = monto - comision - ret_iva - ret_isr', 'abs(neto - (monto - comision - ret_iva - ret_isr)) <= 0.01')),
                             ("       is distinct from row(r.monto, r.vouchers::bigint, r.comision, r.ret_iva, r.ret_isr, r.neto) then", "       is null then")], ['C01', 'C02']),
    'linea_sin_cuenta': ([(OK_LIN, '')], ['C03']),
    'sin_suma': ([("is distinct from row(r.monto, r.vouchers::bigint, r.comision, r.ret_iva, r.ret_isr, r.neto) then", "is null then")], ['C02', 'C04']),
    'lote_de_otro': ([("and left(lote, 20) = batch || terminal || case moneda when 'CRC' then '188' else '840' end", "and true")], ['C05']),
    'sin_vouchers': ([("  constraint datafono_lin_vouchers_chk check (vouchers > 0 or monto = 0)", "  constraint datafono_lin_vouchers_chk check (true)")], ['C06']),
    'baja_no_vale': ([("where t.terminal = r.terminal and t.activo;", "where t.terminal = r.terminal;")], ['T03']),
    'alta_no_pasa': ([("     where l.terminal = p_terminal and l.estado = 'terminal_desconocido';", "     where false;")], ['T02', 'T04']),
    'alta_sin_rol': ([("if (select public.get_my_role())::text is distinct from 'owner' then", "if (select public.get_my_role())::text <> 'owner' then")], ['A02']),
    'alta_contador': ([("if (select public.get_my_role())::text is distinct from 'owner' then", "if ((select public.get_my_role())::text in ('owner', 'contador')) is not true then")], ['A02']),
    'cambia_de_local': ([("  if v_local <> p_local then", "  if false then"), ("do update set alias = excluded.alias,", "do update set location_id = excluded.location_id, alias = excluded.alias,")], ['A04']),
    'relee_lo_bueno': ([("if v.id is not null and (v.estado <> 'revisar' or v_ver <= v.parser_version) then", "if v.id is not null and v_ver <= v.parser_version then")], ['L04']),
    'releer_todo': ([("     where l.estado = 'revisar' and l.parser_version < p_version", "     where l.parser_version < p_version")], ['L02']),
    'jornada_sin_madrugada': ([("- interval '5 hours')::date) stored", ")::date) stored")], ['J01']),
    'jornada_corta_mal': ([("- interval '5 hours')::date) stored", "- interval '6 hours')::date) stored")], ['J01']),
    'sin_rls': ([("    execute format('alter table public.%I enable row level security', t);\n", "")], ['P01', 'P04', 'P05']),
    'politica_abierta': ([("((select public.get_my_role()) in (''owner'', ''contador''))'", "(true)'")], ['P01', 'P04']),
    'manager_todo': ([(MANAGER, MANAGER.replace(" and public.puede_ver_local_estricto(location_id)", ''))], ['P04', 'P05']),
    'manager_no_estricto': ([(MANAGER, MANAGER.replace('puede_ver_local_estricto(location_id)', "puede_ver_local(replace(location_id, 'p350a', 'santa-teresa'))"))], ['P05']),
    # (la política de las líneas mira datafono_liquidaciones con la RLS del que pregunta: sacarle solo el local no abre nada)
    'lineas_abiertas': ([("= 'manager' and exists (\n    select 1 from public.datafono_liquidaciones l where", "= 'manager' and (true or exists (\n    select 1 from public.datafono_liquidaciones l where"),
                         ("public.puede_ver_local_estricto(l.location_id)));", "public.puede_ver_local_estricto(l.location_id))));")], ['P04', 'P05']),
    'escribe_authenticated': ([("grant select on table public.%I to authenticated", "grant select, insert on table public.%I to authenticated")], ['P06']),
    'edge_para_todos': ([("  public.datafono_latido(text), public.datafono_por_releer(integer, integer) to service_role;", "  public.datafono_latido(text), public.datafono_por_releer(integer, integer) to service_role, authenticated;")], ['P07']),
    'control_manager': ([("stable security definer set search_path = public, pg_temp as $$\nbegin\n  if ((select public.get_my_role())::text in ('owner', 'contador')) is not true then", "stable security definer set search_path = public, pg_temp as $$\nbegin\n  " + "if ((select public.get_my_role())::text in ('owner', 'contador', 'manager')) is not true then")], ['P08']),
    'control_rol_nulo': ([("stable security definer set search_path = public, pg_temp as $$\nbegin\n  if ((select public.get_my_role())::text in ('owner', 'contador')) is not true then", "stable security definer set search_path = public, pg_temp as $$\nbegin\n  " + "if (select public.get_my_role())::text not in ('owner', 'contador') then")], ['P08']),
    'bucket_publico': ([("values ('liq-pdf', 'liq-pdf', false,", "values ('liq-pdf', 'liq-pdf', true,")], ['P09']),
    'mes_por_llegada': ([("coalesce(l.fecha_deposito, (l.recibido_en at time zone 'America/Costa_Rica')::date), 'YYYY-MM') as mes,\n                                    count", "coalesce(null, (l.recibido_en at time zone 'America/Costa_Rica')::date), 'YYYY-MM') as mes,\n                                    count")], ['S02']),
}


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;')) + '\n'


def armar(mutar: str | None = None) -> str:
    mig, rb = cuerpo(MIG), cuerpo(RB)
    for viejo, nuevo in (MUT[mutar][0] if mutar else []):
        if mig.count(viejo) != 1:
            raise SystemExit(f'mutación {mutar}: el texto aparece {mig.count(viejo)} veces (tiene que ser 1)')
        mig = mig.replace(viejo, nuevo)
    # dentro de un bloque plpgsql: la guarda va con execute y el resto de la vuelta atrás no llega a correr
    guarda = 'execute $g350$' + rb[rb.index('do $guarda350r$'):rb.index('$guarda350r$;') + len('$guarda350r$')] + '$g350$;\n'
    sql = (R / 'scripts/sql/350_pruebas.sql').read_text()
    for marca, texto in (('-- @@350@@\n', mig), ('-- @@350R@@\n', guarda), ('-- @@350R2@@\n', rb)):
        if sql.count(marca) != 1:
            raise SystemExit(f'falta el marcador {marca.strip()}')
        sql = sql.replace(marca, texto)
    return sql


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    p = subprocess.run(['psql', conn, '-X', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '|'], input=sql, text=True, capture_output=True)
    casos = {m[2]: m[1] == 'ok' for m in re.finditer(r'^\d+\|(ok|FALLA)\|(\w+) .*$', p.stdout, re.M)}
    fallas = '\n'.join(l for l in p.stdout.splitlines() if '|FALLA|' in l)
    return casos, p.stderr.strip()[-400:] if p.returncode else fallas


def main() -> int:
    a = sys.argv[1:]
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--lista' in a:
        print('\n'.join(f'{k}: caen {", ".join(v[1])}' for k, v in MUT.items()))
        return 0
    if '--armar' in a:
        print(armar(mutar))
        return 0
    if '--psql' not in a:
        print(__doc__)
        return 2
    conn = a[a.index('--psql') + 1]
    casos, nota = correr(conn, armar())
    mal = [k for k, ok in casos.items() if not ok]
    print(f'350: {len(casos) - len(mal)} de {len(casos)} casos ok', nota)
    if not casos or mal:
        return 1
    flojas = 0
    for n in (MUT if mutar == 'todas' else [mutar] if mutar else []):
        c, nota = correr(conn, armar(n))
        caen = {k for k, ok in c.items() if not ok}
        muerde = set(MUT[n][1]) <= caen
        flojas += not muerde
        print(f'{"MUERDE" if muerde else "NO MUERDE"} {n}: caen {sorted(caen)}', '' if muerde else f'(esperaba {MUT[n][1]}) {nota}')
    if mutar:
        print(f'mutaciones que no muerden: {flojas}')
    return 1 if flojas else 0


if __name__ == '__main__':
    sys.exit(main())
