#!/usr/bin/env python3
"""Arma y corre la batería de la 315 (Club → Resultados: gente y plata de las mismas mesas). Todo en UNA transacción descartada.

  315_pruebas.py                         imprime el SQL (para STAGING con el conector: base en la 307, sin aplicar)
  315_pruebas.py --compacto              lo mismo, sin comentarios fuera de los cuerpos
  315_pruebas.py --medir <local>         además mide el Tablero de ese local antes y después (P2): los 3 últimos meses, 3 veces
  315_pruebas.py --local <base>          lo corre en un Postgres LOCAL (PGHOST/PGPORT/PGUSER); crea un owner ficticio si no hay
  315_pruebas.py --local <base> --mutar todas | Mn   rompe algo a propósito: tienen que caer los casos de la tabla

Nunca prod. No escribe nada: la batería termina en un error a propósito («315-OK …» o «315-FALLAN …»)."""
from __future__ import annotations
import re, subprocess, sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
MIG = 'supabase/migrations/315_club_tablero_tarjetas.sql'
RB = 'scripts/sql/315_rollback.sql'
LOC = "     where m.location_id = p_location and m.origen = 'app' and m.tipo in ('tarjeta', 'canje')\n"
SIN_PAX = "case when tk.pax > 0 then tk.pax when fl.primera and fl.pax_reg = 0 then greatest(fl.anotadas, 1) else 0 end as personas"
COB = "greatest(coalesce(n.neta, 0) - tk.regalia, 0) as cobrada,"
# nombre → (qué rompe, texto de la 315 o de su vuelta atrás, reemplazo, casos que tienen que caer)
MUT: dict[str, tuple[str, str, str, str]] = {
    'M1': ('las tarjetas siguen afuera (como hoy)', LOC, LOC.replace("m.tipo in ('tarjeta', 'canje')", "(m.tipo = 'canje' or m.cupon_id is not null)"), 'B1 B3 B6 C1 C5 D1'),
    'M2': ('una factura cuenta una vez por motivo', 'from reg x where x.ticket_id is not null group by x.ticket_id)', 'from reg x where x.ticket_id is not null group by x.ticket_id, x.motivo)', 'B2 B8 C1'),
    'M3': ('el descuento se resta dos veces', COB, COB.replace('- tk.regalia', '- tk.regalia - (select d.descuento_crc from public.pos_ndf_tickets d where d.id = tk.id)'), 'A1 B1 C1'),
    'M4': ('una elegida a mano y anulada pasa por medida', "and t.local = p_location and t.estado = 'C'\n     group by x.id, t.id)", "and t.local = p_location and t.estado in ('C', 'X')\n     group by x.id, t.id)", 'B14 C1'),
    'M5': ('la tarjeta cargada tarde se pierde', "m.fecha_visita < p_fin + interval '4 days'", "m.fecha_visita < p_fin + interval '1 day'", 'B12 C1'),
    'M6': ('lo que no se midió va al mes en que se cargó', "coalesce((m.pos_ref->>'hora_factura')::timestamptz, m.fecha_visita),", 'm.fecha_visita,', 'B16'),
    'M7': ('la gente anotada le gana a la del PoS', SIN_PAX, SIN_PAX.replace('when tk.pax > 0 then', 'when fl.anotadas > 0 then fl.anotadas when tk.pax > 0 then'), 'B3 B6 B11 C1'),
    'M8': ('sin gente en el PoS cuenta cero', SIN_PAX, 'tk.pax as personas', 'B4 B7 B9 C1'),
    'M9': ('la anotada se suma aunque el PoS la traiga en la otra factura', 'fl.primera and fl.pax_reg = 0', 'fl.primera', 'B11 C1'),
    'M10': ('la anotada cuenta en cada factura de la cuenta dividida', 'when fl.primera and fl.pax_reg = 0', 'when fl.pax_reg = 0', 'B4 C1'),
    'M11': ('sin la regla de la 284 (pagaron aparte)', "where c.registro in ('club_tarjeta', 'club_socio') and exists (select 1 from re)),", 'where false),', 'B11 C1'),
    'M12': ('el costo vuelve a mezclar los canjes viejos', "coalesce(sum(m.creditos * m.valor_credito_crc) filter (where m.origen = 'app'), 0) as crc,", 'coalesce(sum(m.creditos * m.valor_credito_crc), 0) as crc,', 'C4'),
    'M13': ('cada origen se redondea por su lado', 'round(t.o2_ac) - round(t.o1_v)', 'round(t.o2_ac - t.o1_v)', 'C7'),
    'M14': ('la mesa del anfitrión figura como del socio', "case when fl.anfitrion then 'anfitriones'", "case when fl.socio then 'socios' when fl.anfitrion then 'anfitriones'", 'B2 B8'),
    'M15': ('la invitación grupal no ve las tarjetas (se cuentan dos veces)', "'     where x.ticket_id is not null),'", "'     where x.ticket_id is not null and x.motivo <> ''tarjeta''),'", 'D1'),
    'M16': ('el manager de otro local entra', 'if not public.club_puede_ver_local(p_location) then', 'if false then', 'E2'),
    'M17': ('el contador queda afuera', "not in ('owner','manager','contador')", "not in ('owner','manager')", 'E1 E3 E4'),
    'M18': ('el cajero entra', "not in ('owner','manager','contador')", "not in ('owner','manager','contador','cajero')", 'E2'),
    'M19': ('sin rastro', "  perform public.club_auditar('ver_tablero', 'club_tablero_mes', null, null,\n    jsonb_build_object('mes', to_char(v_mes, 'YYYY-MM'), 'local', p_location));\n", '', 'E4'),
    'M20': ('la función interna queda abierta a la app', 'from public, anon, authenticated, service_role;', 'from public, anon, service_role;\ngrant execute on function public._club_registros_facturas(text, timestamptz, timestamptz) to authenticated;', 'E5'),
    'M21': ('sin medir se cuenta por registro y no por mesa', 'group by coalesce(x.visita, x.registro_id::text)', 'group by x.registro_id', 'B15 C1'),
    'M22': ('una factura sin cerrar pasa por medida', "and t.local = p_location and t.estado = 'C'\n     group by x.id, t.id)", "and t.local = p_location and t.estado in ('C', 'R')\n     group by x.id, t.id)", 'B18 C1'),
    'M23': ('un cambio de lista cuenta como descuento', 'and coalesce(dl.parte_dia, 0) < 0.6) as es_desc', 'and true) as es_desc', 'A1 A2'),
    'M24': ('se mezclan los locales', LOC, LOC.replace('m.location_id = p_location and ', ''), 'B1 C1'),
    'M25': ('los meses se cortan en hora UTC', "v_fin := (v_mes + interval '1 month')::timestamp at time zone 'America/Costa_Rica';", "v_fin := (v_mes + interval '1 month')::timestamp at time zone 'UTC';", 'B12 C1'),
    'M27': ('un socio sin factura cuenta cero personas sin medir', 'select greatest(coalesce(sum(x.personas), 0), 1) as p', 'select coalesce(sum(x.personas), 0) as p', 'B20 C1'),
    'M28': ('una mesa ya medida sale también como sin medir', '               and not exists (select 1 from reg y where y.visita = x.visita and y.ticket_id is not null)\n', '', 'B21 C1'),
    'M29': ('con dos tarjetas de distinta cobertura se suma la gente anotada', 'max(x.pax_reg) as pax_reg', 'min(x.pax_reg) as pax_reg', 'B22 C1'),
    'M26': ('la vuelta atrás deja la función interna', 'drop function public._club_registros_facturas(text, timestamptz, timestamptz);', '', 'F1'),
}


def sin_tx(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text(encoding='utf-8').splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def armar(m: str | None) -> str:
    mig, rb = sin_tx(MIG), sin_tx(RB)
    if m:
        _, viejo, nuevo, _ = MUT[m]
        n = (rb if m == 'M26' else mig).count(viejo)
        if n != 1:
            sys.exit(f'{m}: el ancla aparece {n} veces')
        if m == 'M26':
            rb = rb.replace(viejo, nuevo)
        else:
            mig = mig.replace(viejo, nuevo)
        # con algo roto a propósito, las huellas no pueden coincidir: se sacan para que caigan los CASOS
        mig = re.sub(r'(?s)do \$ver315\$.*?end \$ver315\$;', '', mig)
        rb = re.sub(r'(?s)do \$guarda315r\$.*?end \$guarda315r\$;', '', rb)
    sql = (R / 'scripts/sql/315_pruebas.sql').read_text(encoding='utf-8')
    for marca, cuerpo in (('\n-- @@315@@\n', mig), ('\n-- @@315R@@\n', rb)):
        if sql.count(marca) != 1:
            sys.exit(f'315_pruebas.sql: falta el marcador {marca.strip()}')
        sql = sql.replace(marca, '\n' + cuerpo + '\n')
    return sql


MEDIR = '''
create temp table if not exists _ms (n serial, tanda text, mes date, ms int) on commit drop;
do $m$
declare v_t timestamptz; v_m date; i int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  for i in 1..3 loop for v_m in select (date_trunc('month', now()) - make_interval(months => g))::date from generate_series(2, 0, -1) g loop
    v_t := clock_timestamp(); perform public.club_tablero_mes(v_m, '@LOCAL@');
    insert into _ms (tanda, mes, ms) values ('@TANDA@', v_m, round(extract(epoch from clock_timestamp() - v_t) * 1000));
  end loop; end loop;
  perform set_config('request.jwt.claims', '', true);
end $m$;
'''


def con_medicion(sql: str, mig: str, local: str) -> str:
    if not re.fullmatch(r'[a-z0-9-]+', local) or sql.count(mig) != 1:
        sys.exit('--medir: local no válido')
    m = MEDIR.replace('@LOCAL@', local)
    sql = sql.replace(mig, m.replace('@TANDA@', 'antes') + mig + m.replace('@TANDA@', 'despues'))
    return sql.replace("raise exception '315-OK % casos', n;", "raise exception '315-OK % casos · ms %', n, (select string_agg(x.t, ' · ') from (select tanda || ' ' || "
                       "to_char(mes, 'MM') || ': ' || string_agg(ms::text, '/' order by _ms.n) t from _ms group by tanda, mes order by mes, tanda) x);")


def correr(sql: str, base: str) -> tuple[bool, str]:
    # la base local no tiene usuarios: un owner ficticio, dentro de la misma transacción
    owner = ("set local session_replication_role = replica;\ninsert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8315-00000000000f', '{\"full_name\": \"Owner Ficticio\"}');\n"
             "insert into public.profiles (id, full_name, role, is_active) values ('00000000-0000-4000-8315-00000000000f', 'Owner Ficticio', 'owner', true) on conflict (id) do update set role = 'owner', is_active = true;\n"
             "set local session_replication_role = origin;\n")
    p = subprocess.run(['psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', base], input=sql.replace('\nbegin;\n', '\nbegin;\n' + owner, 1), capture_output=True, text=True)
    m = re.search(r'315-(OK|FALLAN).*', p.stderr, re.S)
    if not m:
        return False, 'SIN RESULTADO: ' + p.stderr[:900]
    return m.group(1) == 'OK', m.group(0).split('\nCONTEXT')[0]


def main() -> None:
    a = sys.argv[1:]
    m = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if m and m != 'todas' and m not in MUT:
        sys.exit(f'mutación desconocida: {m}')
    if '--local' not in a:
        sql = armar(m)
        if '--medir' in a:
            sql = con_medicion(sql, sin_tx(MIG), a[a.index('--medir') + 1])
        if '--compacto' in a:
            sys.path.insert(0, str(R / 'scripts/sql'))
            from sql_compacto import compactar
            sql = compactar(sql)
        print(sql)
        return
    base = a[a.index('--local') + 1]
    if not m:
        ok, txt = correr(armar(None), base)
        print(txt)
        sys.exit(0 if ok else 1)
    mal = 0
    for k in (MUT if m == 'todas' else [m]):
        ok, txt = correr(armar(k), base)
        caen = set(re.findall(r'(?m)(?:^|: )([A-F]\d+)(?= \[|$)', txt))
        esperadas = set(MUT[k][3].split())
        bien = not ok and esperadas <= caen
        mal += not bien
        print(f"{'muerde   ' if bien else 'NO MUERDE'} {k} · {MUT[k][0]}: caen {' '.join(sorted(caen)) or txt[:300]}" + ('' if bien else f'  (faltan {sorted(esperadas - caen)})'))
    sys.exit(1 if mal else 0)


if __name__ == '__main__':
    main()
