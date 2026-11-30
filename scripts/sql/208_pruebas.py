#!/usr/bin/env python3
"""
Arma y corre scripts/sql/208_pruebas.sql (compras F3-mín: línea → producto o cuenta, ledger y costo): llena los marcadores
con la 208 (rota a propósito con --mutar), su vuelta atrás y la 208 como texto, todo en una transacción que termina en
ROLLBACK.

  python3 scripts/sql/208_pruebas.py --armar [--local] [--mutar X] [--compacto]  # imprime el SQL armado (psql)
  python3 scripts/sql/208_pruebas.py --armar --staging                      # UN bloque DO: el resultado sale como ERROR JSON
  python3 scripts/sql/208_pruebas.py --armar --staging-aplicada             # ídem, para una base que YA tiene la 208
  python3 scripts/sql/208_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre con psql y dice si muerde
  python3 scripts/sql/208_pruebas.py --lista                                # mutaciones y casos que tienen que caer

--local: suma scripts/sql/207_preludio_local.sql + la delete_movement_cascade REAL de la 206 (privilegios por defecto como Supabase y el esquema REAL de staging/prod:
  cash_movements.status TEXT + CHECK, sin enum movement_status, moneda `currency`; R38) para un Postgres 16 armado con
  `HASTA=207 PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>`. La 208 no toca otras
  tablas reales: el mismo preludio alcanza (lo verifica la guarda $esquema208$ de la batería).
--staging: para pegar en el SQL Editor de staging o en el conector (que no confirma escrituras): sin begin/rollback; todo
  va en `do $bat208$ … $bat208$` y termina con `raise exception` cuyo texto es el JSON {"ok", "fallas", "fallaron"}. El
  error deshace TODO (no queda nada en staging). Compactado con sql_compacto (R37: respeta los cuerpos).
--staging-aplicada: igual, para una base que YA tiene la 208 (casos 00–34: el 00 compara los 16 cuerpos con el archivo;
  la vuelta atrás y la guarda, 90/91, se corren antes de aplicar, R15).
Necesita la 207 y NO la 208 (salvo --staging-aplicada). Corre en staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/208_compras_f3_lineas_costos.sql'
ROLLBACK = RAIZ / 'scripts/sql/208_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/208_pruebas.sql'
N_FUNCIONES = 16
DMC206 = RAIZ / 'supabase/migrations/206_caja_reemplazo_freno_clave.sql'


def preludio_local() -> str:
    """El preludio de la 207 (esquema real, R38) + la delete_movement_cascade REAL de la 206 (en la base local la 200/202/206
    no entran; sin esto el caso del borrado en Caja correría contra la versión vieja de la 053)."""
    t = DMC206.read_text()
    i = t.index('-- ── 2. delete_movement_cascade')
    j = t.index('grant  execute on function public.delete_movement_cascade', i)
    j = t.index('\n', j) + 1
    return PRELUDIO.read_text() + '\n' + t[i:j]


# nombre → ([(archivo 'mig'|'rb', texto, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str, str]], set[str]]] = {
    'producto_sin_cuenta': ([('mig', "  if p_cuenta is null or not exists (select 1 from public.pl_cuentas c where c.id = p_cuenta and c.activo) then\n    raise exception 'Sin cuenta",
                              "  if false then\n    raise exception 'Sin cuenta")], {'01'}),
    'producto_duplicado': ([('mig', "  if exists (select 1 from public.inv_productos p where p.location_id = p_local and lower(btrim(p.nombre)) = lower(v_nombre)) then",
                             "  if false then")], {'01'}),
    'manager_costo_manual': ([('mig', "  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Solo el owner y el contador cargan",
                               "  if v_rol is null then\n    raise exception 'Solo el owner y el contador cargan")], {'02'}),
    'llave_sin_unidad': ([('mig', "              then 'c|' || btrim(p_codigo) || '|' || coalesce(p_unidad, 's/u')", "              then 'c|' || btrim(p_codigo)")], {'03', '08'}),
    'sin_factor': ([('mig', "      v_cant := r.cantidad * r.factor;\n", "      v_cant := r.cantidad;\n")], {'05', '09'}),
    'iva_incluido': ([('mig', "             coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,\n             coalesce(l.impuesto_neto",
                       "             l.total_linea as sub,\n             coalesce(l.impuesto_neto")], {'05'}),
    'nc_positiva': ([('mig', "              case when r.tipo = 'nota_credito' then -v_cant else v_cant end, v_cost,", "              v_cant, v_cost,")], {'04', '06'}),
    'sin_guarda_factor': ([('mig', "      v_est := case when v_ult is not null and (v_crc > v_ult * 3 or v_crc * 3 < v_ult) then 'a_confirmar' else 'vigente' end;",
                            "      v_est := 'vigente';")], {'10'}),
    'sin_reemplazo_regla': ([('mig', "      update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'regla_nueva', estado_por = v_uid, estado_en = now()\n       where m.origen_linea = 'fe:' || r.clave || ':' || r.numero_linea and m.estado <> 'reemplazado';\n",
                              "")], {'11'}),
    'personal_sigue': ([('mig', "     where m.location_id = v_loc and m.origen = 'fe' and m.estado <> 'reemplazado' and not (m.idem_key = any (v_keys));",
                         "     where false;")], {'18'}),
    'sin_revivir': ([('mig', "         where m.idem_key = v_key and m.estado = 'reemplazado' and m.motivo_estado = 'fuera'", "         where false")], {'19'}),
    'foto_no_reemplaza': ([('mig', "         where c ->> 'document_id' is not null and c ->> 'estado' in ('conciliada', 'montos_distintos')",
                            "         where false")], {'15'}),
    'foto_otro_local': ([('mig', "                where d.id = p_document_id and not public._fe_puede_local(m.location_id)) then", "                where false) then")], {'14'}),
    'sin_ventana_90': ([('mig', "     where m.tipo = 'compra' and m.estado = 'vigente' and m.fecha > v_hoy - 90\n", "     where m.tipo = 'compra' and m.estado = 'vigente'\n")], {'18'}),
    'promedio_simple': ([('mig', "round(sum(m.cantidad * m.costo_crc) / sum(m.cantidad), 6)", "round(avg(m.costo_crc), 6)")], {'18', '21'}),
    'sin_precio_cero': ([('mig', "           coalesce(pr.promedio, u.costo_crc, p.costo_manual) as referencia,",
                          "           coalesce(pr.promedio, u.costo_crc, p.costo_manual, 0) as referencia,")], {'20'}),
    'manager_ve_otro_local': ([('mig', "     where (p_local is null or x.location_id = p_local) and public._fe_puede_local(x.location_id)\n  ), ult as",
                                "     where (p_local is null or x.location_id = p_local)\n  ), ult as")], {'22'}),
    'sin_umbral': ([('mig', "       and abs(c.costo_crc - c.prev) / c.prev * 100 > p_umbral", "       and abs(c.costo_crc - c.prev) / c.prev * 100 > 0")], {'24'}),
    'sin_factor_nuevo': ([('mig', "     where c.n_prev > 0 and not c.otro_factor and c.prev > 0", "     where c.n_prev > 0 and c.prev > 0")], {'23', '24'}),
    'impacto_sin_30d': ([('mig', "z.producto_id = c.producto_id and z.fecha > v_hoy - 30", "z.producto_id = c.producto_id")], {'23'}),
    'visto_ignorado': ([('mig', "       and not exists (select 1 from public.inv_avisos_vistos v where v.movimiento_id = c.id)\n", "")], {'25'}),
    'sin_revoke_tablas': ([('mig', "revoke all on table public.pl_cuentas, public.inv_productos, public.inv_linea_producto, public.fe_linea_cuenta,\n                    public.inv_foto_lineas, public.inv_movimientos, public.inv_avisos_vistos from public, anon, authenticated;\n", "")],
                          {'28'}),
    'ledger_editable': ([('mig', "     is distinct from (to_jsonb(old) - array", "     is distinct from (to_jsonb(new) - array")], {'29'}),
    'hoy_utc': ([('mig', "  select jsonb_build_object('hoy', v_hoy, 'rol', v_rol, 'productos'", "  select jsonb_build_object('hoy', (now() at time zone 'UTC')::date + 1, 'rol', v_rol, 'productos'")], {'33'}),
    'borrar_en_caja_trabado': ([('mig', "  if old.document_id is not null and new.document_id is null\n", "  if false\n")], {'40'}),
    'sin_documento_sigue_contando': ([('mig', "      new.estado := 'sin_documento';\n", "")], {'40'}),
    'manager_decide_sin_documento': ([('mig', "  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Solo el owner y el contador descartan",
                                       "  if v_rol is null then\n    raise exception 'Solo el owner y el contador descartan")], {'41'}),
    'rls_manager_otro_local': ([('mig', "create policy inv_movimientos_leer on public.inv_movimientos\n  for select to authenticated\n  using ((select public.get_my_role()) in ('owner', 'contador')\n         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));",
                                 "create policy inv_movimientos_leer on public.inv_movimientos\n  for select to authenticated\n  using ((select public.get_my_role()) in ('owner', 'contador', 'manager'));")], {'36'}),
    'foto_conciliada': ([('mig', "  if v_rec ->> 'estado' not in ('recibo_sin_fe', 'falta_fe_vencida') then", "  if false then")], {'37'}),
    'confirmar_otro_local': ([('mig', "  if v_rol is null or not public._fe_puede_local(v_m.location_id) then\n    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';\n  end if;\n  if v_m.estado = 'sin_documento'",
                               "  if v_rol is null then\n    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';\n  end if;\n  if v_m.estado = 'sin_documento'")], {'35'}),
    'activo_inexistente': ([('mig', "  if v_loc is null then\n    raise exception 'inv_producto_activo: no existe", "  if false then\n    raise exception 'inv_producto_activo: no existe")], {'38'}),
    'truncate_libre': ([('mig', "create trigger trg_inv_movimientos_sin_truncate before truncate on public.inv_movimientos\n  for each statement execute function public._inv_movimientos_solo_estado();\n", "")], {'39'}),
    'rollback_deja_funcion': ([('rb', "drop function if exists public.inv_cola(text);\n", "")], {'90'}),
    'sin_guarda': ([('mig', "    if to_regclass(o) is not null then\n      raise exception '208: % ya existe: se para sin tocar nada', o;",
                     "    if false then\n      raise exception '208: % ya existe: se para sin tocar nada', o;"),
                    ('mig', "    if to_regprocedure(o) is not null then\n      raise exception '208: % ya existe: se para sin tocar nada', o;",
                     "    if false then\n      raise exception '208: % ya existe: se para sin tocar nada', o;")], {'91'}),
}


def huellas(cuerpo: str) -> dict[str, str]:
    """md5 de cada cuerpo de función de la 208 sin espacios: igual que md5(regexp_replace(prosrc, '\\s', '', 'g'))."""
    out: dict[str, str] = {}
    for m in re.finditer(r'create function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', cuerpo):
        out[m.group(1)] = hashlib.md5(re.sub(r'\s', '', m.group(2)).encode()).hexdigest()
    if len(out) != N_FUNCIONES:
        raise SystemExit(f'la 208 tiene que tener {N_FUNCIONES} funciones (encontré {len(out)})')
    return out


def reemplazar(cuerpo: str, viejo: str, nuevo: str, nombre: str) -> str:
    if cuerpo.count(viejo) != 1:
        raise SystemExit(f'mutación {nombre}: el texto aparece {cuerpo.count(viejo)} veces (tiene que ser 1)')
    return cuerpo.replace(viejo, nuevo)


def textos(mutar: str | None) -> tuple[str, str]:
    cuerpo, rb = MIG.read_text(), ROLLBACK.read_text()
    if mutar:
        for donde, viejo, nuevo in MUTACIONES[mutar][0]:
            if donde == 'mig':
                cuerpo = reemplazar(cuerpo, viejo, nuevo, mutar)
            else:
                rb = reemplazar(rb, viejo, nuevo, mutar)
    return cuerpo, rb


def armar(mutar: str | None = None, local: bool = False, staging: bool = False, aplicada: bool = False) -> str:
    cuerpo, rb = textos(mutar)
    if aplicada:
        return armar_aplicada(cuerpo)
    if '$mig208$' in cuerpo or '$bat208$' in cuerpo:
        raise SystemExit('la 208 no puede contener $mig208$ ni $bat208$')
    sql = BATERIA.read_text()
    for marcador, n in (('-- @@preludio@@\n', 1), ('-- @@208@@\n', 1), ('-- @@208_rollback@@\n', 1), ('-- @@208_texto@@\n', 2), ('-- @@fin@@\n', 1)):
        if sql.count(marcador) != n:
            raise SystemExit(f'el marcador {marcador.strip()} aparece {sql.count(marcador)} veces (tienen que ser {n})')
    sql = sql.replace('-- @@preludio@@\n', (preludio_local() + '\n') if local else '')
    sql = sql.replace('-- @@208_rollback@@\n', rb + '\n')
    if not staging:
        sql = sql.replace('-- @@208@@\n', cuerpo + '\n')
        return sql.replace('-- @@208_texto@@\n', '$mig208$' + cuerpo + '$mig208$\n')
    # staging: la 208 va UNA vez, como texto en una tabla temporal, y se ejecuta desde ahí (mismo texto, mismas pruebas)
    carga = ("create temp table _t208 (k text primary key, v text) on commit drop;\n"
             "insert into _t208 values ('m208', $mig208$" + cuerpo + "$mig208$);\n")
    sql = sql.replace('-- @@208@@\n', carga + "do $x208$ begin execute (select v from _t208 where k = 'm208'); end $x208$;\n")
    sql = sql.replace('-- @@208_texto@@\n', "(select v from _t208 where k = 'm208')\n")
    if local or mutar:
        raise SystemExit('--staging va sin --local ni --mutar')
    cabeza, _cola = sql.split('-- @@fin@@\n')
    return envolver(cabeza)


def envolver(cabeza: str) -> str:
    """UN bloque DO: el EXECUTE corre las sentencias en orden y el raise final (el JSON) deshace todo."""
    if 'begin;\n' not in cabeza:
        raise SystemExit('falta el begin; de la batería')
    cabeza = cabeza.replace('begin;\n', '', 1)
    if '$bat208$' in cabeza or '$cuerpo208$' in cabeza:
        raise SystemExit('la batería no puede contener $bat208$ ni $cuerpo208$')
    fin = ("do $fin208$ begin raise exception '%', (select json_build_object(\n"
           "  'bateria', '208', 'ok', (select count(*) from _r208 where ok), 'fallas', (select count(*) from _r208 where ok is not true),\n"
           "  'fallaron', (select json_agg(json_build_array(left(caso, 2), left(coalesce(detalle, ''), 200)) order by n) from _r208 where ok is not true))::text);\n"
           "end $fin208$;\n")
    return 'do $bat208$ begin execute $cuerpo208$' + compactar(cabeza + fin) + '$cuerpo208$; end $bat208$;\n'


def armar_aplicada(cuerpo: str) -> str:
    """Staging CON la 208 ya aplicada: mismos casos 01–34, sin la vuelta atrás ni la guarda (90/91, ya corridas antes de
    aplicar, R15), y con el caso 00: los 16 cuerpos en la base son los del archivo (md5 sin espacios)."""
    sql = BATERIA.read_text()
    h = huellas(cuerpo)
    valores = ', '.join(f"('{k}', '{v}')" for k, v in sorted(h.items()))
    caso00 = ("insert into _r208 (caso, ok, detalle)\n"
              "select '00 staging tiene la 208 tal cual: los 16 cuerpos de función = los del archivo (md5 sin espacios)',\n"
              "       count(*) = 16 and bool_and(md5(regexp_replace(p.prosrc, '\\s', '', 'g')) = x.h),\n"
              "       string_agg(x.f || case when md5(regexp_replace(p.prosrc, '\\s', '', 'g')) = x.h then '' else ' DISTINTA' end, ', ' order by x.f)\n"
              f"  from (values {valores}) x(f, h)\n"
              "  left join pg_proc p on p.proname = x.f and p.pronamespace = 'public'::regnamespace;\n")
    if sql.count('-- @@208@@\n') != 1 or sql.count('-- ═══ J. Vuelta atrás') != 1:
        raise SystemExit('faltan marcadores para --staging-aplicada')
    sql = sql.replace('-- @@preludio@@\n', '').replace('-- @@208@@\n', caso00)
    cabeza = sql[:sql.index('-- ═══ J. Vuelta atrás')]
    return envolver(cabeza)


def resultado(salida: str) -> dict | None:
    m = re.search(r'\{"ok".*\}', salida) or re.search(r'\{"bateria".*\}', salida)
    return json.loads(m.group(0)) if m else None


def main(argv: list[str]) -> int:
    mutar = argv[argv.index('--mutar') + 1] if '--mutar' in argv else None
    local = '--local' in argv
    if '--lista' in argv:
        for k, (_, caen) in MUTACIONES.items():
            print(k, '→', ', '.join(sorted(caen)))
        return 0
    if '--armar' in argv:
        sql = armar(None if mutar == 'todas' else mutar, local, '--staging' in argv, '--staging-aplicada' in argv)
        print(compactar(sql) if '--compacto' in argv and '--staging' not in argv and '--staging-aplicada' not in argv else sql)
        return 0
    if '--psql' not in argv:
        print(__doc__)
        return 2
    con = argv[argv.index('--psql') + 1]
    if 'yiczgdti' in con:
        sys.exit('NUNCA contra PROD')
    nombres: list[str | None] = [None, *MUTACIONES] if mutar == 'todas' else ([mutar] if mutar else [None])
    malo = 0
    for n in nombres:
        out = subprocess.run(['psql', con, '-X', '-At', '-v', 'ON_ERROR_STOP=1'], input=armar(n, local), text=True, capture_output=True)
        r = resultado(out.stdout + out.stderr)
        if r is None:
            err = [l for l in (out.stdout + out.stderr).splitlines() if 'ERROR' in l][:2]
            print(f"{n or 'sin mutar'}: ERROR, la batería no terminó ({' | '.join(e[:240] for e in err) if err else 'sin salida'})")
            malo = 1
            continue
        caidos = {f[0] for f in (r.get('fallaron') or [])}
        if n is None:
            print(f"sin mutar: ok={r['ok']} fallas={r['fallas']}" + (f" {r['fallaron']}" if r['fallas'] else ''))
            malo |= r['fallas'] != 0
        else:
            esperados = MUTACIONES[n][1]
            muerde = bool(esperados) and esperados <= caidos
            print(f"{n}: caen {sorted(caidos)} (esperados {sorted(esperados)}) → {'MUERDE' if muerde else 'NO MUERDE'}")
            malo |= not muerde
    return 1 if malo else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
