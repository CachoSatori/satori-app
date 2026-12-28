#!/usr/bin/env python3
"""
329 · publicar un plato y sacarle la preparación a la vez, con dos sesiones REALES. Solo Postgres local, en una base descartable que ya tiene
la 329 (escribe datos ficticios y los deja): nunca staging ni prod.

  createdb -T <base con la 329> conc329 && python3 scripts/sql/329_concurrencia.py "host=/tmp port=5511 user=postgres dbname=conc329"

Casos (cada uno con fichas propias: un plato que lleva una preparación publicada en un lote):
  1 se publica el plato y, mientras, otro deshace el lote de la preparación: el segundo no deshace nada.
  2 al revés: primero deshacer, después publicar: el plato no se publica.
  3 lo mismo que 2 con el plato en un lote de «Para publicar»: responde falta_preparacion.
  4 lo mismo que 2 con la variante de un local.
  5 el jefe empieza otra revisión de la preparación mientras se deshace su lote: no se cae, queda una sola abierta.
  6 importar un plato mientras se deshace la preparación: queda por completar.
  7 publicar un plato y, mientras, deshacer el lote de venta que creó la ficha que lleva (pasada a preparación por un script): esa fila queda.
  8 pasar una ficha a preparación y, mientras, deshacer el lote que le puso el rinde: no se deshace nada.
Después, la mutación: sin el turno, los casos 1, 2 y 7 dejan un plato incompleto. Sale 0 si todo da.
"""
import json
import re
import subprocess
import sys
import time

if len(sys.argv) != 2 or re.search(r'supabase|pooler|https?:', sys.argv[1]) or not re.search(r'host=(/|localhost|127\.0\.0\.1)', sys.argv[1]):
    sys.exit('uso: 329_concurrencia.py "host=/tmp port=… user=… dbname=…"  (solo Postgres local)')
PSQL = ['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', sys.argv[1]]
OW = '00000000-0000-4000-8329-00000000c0c0'
JWT = f"""select set_config('request.jwt.claims', '{{"sub":"{OW}","role":"authenticated"}}', false);"""
corrida, n = str(int(time.time())), 0
INS = "(select id from public.inv_receta_insumos where nombre = 'Conc 329 insumo')"


def sql(q: str) -> str:
    r = subprocess.run([*PSQL, '-c', JWT + q], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''


def abrir(q: str) -> subprocess.Popen:
    p = subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    p.stdin.write(JWT + q)
    p.stdin.close()
    p.stdin = None
    return p


def fin(p: subprocess.Popen) -> tuple:
    o, e = p.communicate(timeout=60)
    return ('ok', o) if p.returncode == 0 else ('mal', ' '.join(e.split()))


def a_la_vez(q1: str, q2: str, pausa: float = 1.5) -> tuple:
    p1 = abrir(f'begin; {q1} select pg_sleep({pausa}); commit;')
    time.sleep(0.6)
    p2 = abrir(f'begin; {q2} commit;')
    return fin(p1), fin(p2)


def ficha(tipo: str) -> str:
    global n
    n += 1
    return sql(f"insert into public.inv_recetas (nombre, area, tipo, id_origen) values ('Conc 329 {corrida} {n}', 'cocina', '{tipo}', 'c329-{corrida}-{n}') returning id;")


def contenido(tipo: str, sub=None) -> str:
    linea = f"jsonb_build_object('subreceta_id', '{sub}', 'cantidad', 5, 'unidad', 'g')" if sub else f"jsonb_build_object('insumo_id', {INS}, 'cantidad', 5, 'unidad', 'g')"
    rinde = '{"cantidad": 100, "unidad": "g"}' if tipo == 'preparacion' else '{"cantidad": 1, "unidad": "porcion"}'
    return f"jsonb_build_object('lineas', jsonb_build_array({linea}), 'rinde', '{rinde}'::jsonb)"


def enviada(receta: str, cont: str, estado: str = 'enviada') -> str:
    return f"""insert into public.inv_receta_propuestas (id, receta_id, location_id, area, contenido, accion, estado, perfil_id, enviado_en)
      values (gen_random_uuid(), '{receta}', 'conc329', 'cocina', {cont}, 'asi_lo_hacemos', '{estado}', '{OW}', now()) returning id;"""


def lote(prop: str) -> str:
    return f"select public.recetario_propuestas_publicar(gen_random_uuid(), 'conc329', array['{prop}']::uuid[]);"


def mundo() -> tuple:
    """Una preparación publicada en un lote, y un plato en borrador que la lleva."""
    p, a = ficha('preparacion'), ficha('plato')
    r = json.loads(sql(lote(sql(enviada(p, contenido('preparacion'))))))
    assert r['publicadas'] == 1, r
    return p, a, r['lote']


def borrador(a: str, p: str, local: str = 'null') -> str:
    return sql(f"""select public.recetario_version_guardar('{a}', {local}, null, '{{"rinde_cantidad":1,"rinde_unidad":"porcion"}}', jsonb_build_array(jsonb_build_object('subreceta_id', '{p}', 'cantidad', 5, 'unidad', 'g')));""")


def publica(v: str) -> str:
    return f"select public.recetario_version_publicar('{v}');"


def deshace(lo: str) -> str:
    return f"select public.inv_receta_lote_deshacer('{lo}');"


def incompleto(p: str, a: str) -> bool:
    """Con otra cuenta: el plato tiene una publicada y la preparación no tiene ninguna sin deshacer."""
    viva = "exists (select 1 from public.inv_receta_versiones v where v.receta_id = '%s' and v.estado = 'publicada' and not exists (select 1 from public.inv_receta_retiros t where t.version_id = v.id and t.anulado_en is null))"
    return sql(f'select {viva % a} and not {viva % p};') == 't'


def caso1() -> tuple:
    p, a, lo = mundo()
    x = a_la_vez(publica(borrador(a, p)), deshace(lo))
    return x, incompleto(p, a)


def caso2(local: str = 'null') -> tuple:
    p, a, lo = mundo()
    x = a_la_vez(deshace(lo), publica(borrador(a, p, local)))
    return x, incompleto(p, a)


def caso7() -> tuple:
    global n
    n += 1
    cod, a = f'C{corrida}{n}', ficha('plato')
    prod = sql(f"""insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) values ('conc329', '{cod}', 'Conc venta {cod}', 1, current_date, current_date);
      insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, activo, costo_manual, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
      values ('conc329', 'Conc producto {cod}', 'paquete', 'cocina', 'alimentos', 'alimentos', true, 5, '{OW}', 'owner', 'g', 1000, 'manual') returning id;""")
    r = json.loads(sql(f"""select public.inv_receta_pos_lote(gen_random_uuid(), 'conc329', '[{{"codigo":"{cod}","destino":"tal_cual","producto_id":"{prod}","cantidad":100,"unidad":"g"}}]'::jsonb);"""))
    p = r['filas'][0]['creados']['receta']
    sql(f"update public.inv_recetas set tipo = 'preparacion' where id = '{p}';")
    x = a_la_vez(publica(borrador(a, p)), deshace(r['lote']))
    return x, incompleto(p, a)


subprocess.run([*PSQL, '-c', f"""insert into auth.users (id, raw_user_meta_data) values ('{OW}', '{{"full_name":"Ficticio Conc"}}') on conflict do nothing;
insert into public.locations (id, name) values ('conc329', 'Local Conc') on conflict do nothing;
insert into public.profiles (id, full_name, role, is_active) values ('{OW}', 'Ficticio Conc', 'owner', true) on conflict (id) do update set role = 'owner', is_active = true;
insert into public.inv_receta_insumos (nombre, unidad_base) values ('Conc 329 insumo', 'g') on conflict do nothing;"""], check=True, capture_output=True)
res = []


def caso(nombre: str, ok: bool, det: object = '') -> None:
    res.append(ok)
    print(('ok    ' if ok else 'FALLA ') + nombre + ('' if ok else f' · {det}'))


x, c = caso1()
caso('1 publicar el plato y, mientras, deshacer la preparación: no se deshace nada', x[0][0] == 'ok' and 'No se deshizo nada' in x[1][1] and not c, (x, c))
x, c = caso2()
caso('2 deshacer y, mientras, publicar el plato: no se publica', x[0][0] == 'ok' and '22023' in x[1][1] and 'sin publicar' in x[1][1] and not c, (x, c))
P, A, L = mundo()
x = a_la_vez(deshace(L), lote(sql(enviada(A, contenido('plato', P)))))
caso('3 lo mismo, con el plato en un lote: falta_preparacion', x[0][0] == 'ok' and 'falta_preparacion' in x[1][1] and not incompleto(P, A), x)
x, c = caso2("'conc329'")
caso('4 lo mismo, con la variante del local', x[0][0] == 'ok' and 'sin publicar' in x[1][1] and not c, (x, c))
P, A, L = mundo()
x = a_la_vez(enviada(P, contenido('preparacion'), 'abierta'), deshace(L))
abiertas = sql(f"select string_agg(estado, ',' order by estado) from public.inv_receta_propuestas where receta_id = '{P}';")
caso('5 el jefe empieza otra mientras se deshace: se deshace y queda una sola abierta', x[0][0] == 'ok' and '"descartadas": 1' in x[1][1] and abiertas == 'abierta,descartada', (x, abiertas))
P, A, L = mundo()
o = {r: sql(f"select id_origen from public.inv_recetas where id = '{r}';") for r in (P, A)}
nom = sql(f"select nombre from public.inv_recetas where id = '{A}';")
LOTE = json.dumps({'formato': 'satori-fichas-2027/v1', 'glosario': [], 'fichas': [{
    'id_origen': o[A], 'area': 'cocina', 'tipo': 'plato', 'nombre': nom, 'categoria': None, 'referida': False, 'reemplaza': [], 'carpeta': 'completas',
    'estado_fuente': 'Completa', 'estado': 'completa', 'alergenos_revisados': True, 'dudas': [],
    'cabecera': {'rinde_cantidad': 1, 'rinde_unidad': 'porcion', 'pasos': [], 'pcc': [], 'alergenos': None},
    'lineas': [{'orden': 0, 'texto': 'x', 'insumo': None, 'sub': o[P], 'cantidad': 5, 'unidad': 'g', 'valida': True}]}]})
x = a_la_vez(deshace(L), f"select public.recetario_importar_lote('{LOTE}'::jsonb);")
caso('6 importar el plato mientras se deshace: queda por completar', x[0][0] == 'ok' and '"por_completar": 1' in x[1][1] and not incompleto(P, A), x)
x, c = caso7()
caso('7 publicar el plato y, mientras, deshacer el lote de venta: esa fila queda', x[0][0] == 'ok' and 'ficha_en_uso' in x[1][1] and not c, (x, c))
B = ficha('plato')
sql(f"select public.recetario_version_publicar(public.recetario_version_guardar('{B}', null, null, '{{}}', jsonb_build_array(jsonb_build_object('insumo_id', {INS}, 'cantidad', 9, 'unidad', 'g'))));")
r = json.loads(sql(f"with q as (select '{sql(enviada(B, contenido('plato')))}'::uuid as id) select public.recetario_propuestas_publicar(gen_random_uuid(), 'conc329', array[q.id], 'cambia_desde') from q;"))
x = a_la_vez(f"select public.recetario_receta_guardar('{B}', 'Conc 329 cambiada {corrida}', 'cocina', 'preparacion');", deshace(r['lote']))
caso('8 pasar a preparación y, mientras, deshacer lo que le puso el rinde: no se deshace', x[0][0] == 'ok' and 'no dice cuánto rinde' in x[1][1], (r, x))
FN = 'public._recetario_turno_publicar()'
antes = subprocess.run([*PSQL, '-c', f"select pg_get_functiondef('{FN}'::regprocedure)"], capture_output=True, text=True).stdout
sql(f'create or replace function {FN} returns void language sql as $$ select null::void $$;')
try:
    caso('m1 sin el turno: el caso 1 deja un plato incompleto', caso1()[1])
    caso('m2 sin el turno: el caso 2 deja un plato incompleto', caso2()[1])
    caso('m3 sin el turno: el caso 7 deja un plato incompleto', caso7()[1])
finally:
    sql(antes + ';')
print(f"329-CONCURRENCIA {'OK' if all(res) else 'FALLA'}: {sum(res)} de {len(res)}")
sys.exit(0 if all(res) else 1)
