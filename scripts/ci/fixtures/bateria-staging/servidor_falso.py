#!/usr/bin/env python3
# Servidor Postgres FALSO (protocolo v3, TLS, clave en claro) para scripts/ci/bateria-staging.test.ts. Datos 100 % ficticios.
# Mete «DATO-CRUDO» en todo lo que una base real podría devolver (filas sueltas, detalle de casos, mensajes de error,
# JSON de P2) para probar que el runner no lo deja salir. Anota cada Query recibida, tal cual, en el log.
#   python3 servidor_falso.py <cert> <key> <config.json>     → imprime el puerto y atiende hasta que lo maten
# config.json (se relee en cada conexión): log, clave, sesion, sysid, ledger_despues, rol (lista t/f), rol_no_existe, p2
import json, socket, ssl, struct, sys, threading

CERT, KEY, CONF = sys.argv[1:4]


def conf():
    return json.load(open(CONF))


def msg(t, b):
    return t + struct.pack('!I', len(b) + 4) + b


def fila(*vals):
    b = struct.pack('!H', len(vals))
    for v in vals:
        if v is None:
            b += struct.pack('!i', -1)
        else:
            e = str(v).encode()
            b += struct.pack('!i', len(e)) + e
    return msg(b'D', b)


def tag(t):
    return msg(b'C', t.encode() + b'\0')


def error(m):
    return msg(b'E', b'SERROR\0C22000\0M' + m.encode() + b'\0\0')


def responder(sql, c):
    out = []
    if 'session_user::text, current_user::text' in sql:
        s = c.get('sesion', 'bateria_pruebas')
        return [fila(s, s), tag('SELECT 1')]
    if 'pg_control_system' in sql:
        return [tag('BEGIN'), fila(c.get('sysid', '7642734024280108049')), tag('SELECT 1'), tag('ROLLBACK')]
    if 'pg_has_role' in sql:
        if c.get('rol_no_existe'):
            return [tag('BEGIN'), tag('SELECT 0'), tag('ROLLBACK')]
        return [tag('BEGIN'), fila(*c.get('rol', ['true'] * 6)), tag('SELECT 1'), tag('ROLLBACK')]
    if 'schema_migrations' in sql:
        n = c['_ledger']
        c['_ledger'] += 1
        return [tag('BEGIN'), fila('211 205' if n == 0 else c.get('ledger_despues', '211 205')), tag('SELECT 1'), tag('ROLLBACK')]
    if sql.strip() == 'begin':
        return [tag('BEGIN')]
    if 'FIXTURE:medir' in sql:
        p2 = c.get('p2', {'antes_ms': {'f_a': 40, 'f_b': 100}, 'despues_ms': {'f_a': 44, 'f_b': 900}})
        p2 = json.loads(json.dumps(p2))
        p2['semilla'] = {'nota': 'DATO-CRUDO-json'}
        p2['despues_ms']['dato_crudo_clave'] = 7
        p2['despues_ms']['otra_clave_cruda'] = 'DATO-CRUDO-valor'
        return [error(json.dumps(p2))]
    if 'FIXTURE:error' in sql:
        return [tag('BEGIN'), fila('00000000-0000-4000-8000-000000000001'), tag('SELECT 1'),
                error('duplicate key DATO-CRUDO-error (cliente ficticio)')]
    if 'FIXTURE:bateria' in sql:
        caen = set()
        for linea in sql.splitlines():
            if linea.startswith('-- FIXTURE:caen='):
                caen = {x for x in linea.split('=', 1)[1].split(',') if x}
        out = [tag('BEGIN'), fila('00000000-0000-4000-8000-0000000000aa'), tag('SELECT 1'),
               fila('DATO-CRUDO-fila', 'cliente ficticio', 'monto-ficticio'), tag('SELECT 1')]
        casos = [('1', '1 la tabla existe'), ('2', '2 el owner ve lo suyo'), ('3', 'C C4 clasificador mayúsculas'),
                 ('4', 'S7 servicio antes del cruce'), ('5', 'Zdato el caso trae un dato'), ('6', 'DATO-CRUDO-largo algo')]
        ok = 0
        for n, caso in casos:
            k = caso.split(' ')[1] if caso.startswith('C ') else caso.split(' ')[0]
            bien = k not in caen
            ok += bien
            out.append(fila(n, 'ok  ' if bien else 'FALLA', caso, None if bien else 'DATO-CRUDO-detalle'))
        out += [tag(f'SELECT {len(casos)}'), fila(f"RESUMEN {ok}/{len(casos)}{' TODO OK' if ok == len(casos) else ' HAY FALLAS'}"),
                tag('SELECT 1')]
        if 'FIXTURE:commit' in sql:
            out.append(tag('COMMIT'))
        out.append(tag('ROLLBACK'))
        if 'FIXTURE:despues' in sql:
            out.append(tag('INSERT 0 1'))
        return out
    return [error('sintaxis DATO-CRUDO')]


def atender(crudo):
    c = conf()
    c['_ledger'] = c.get('_ledger', 0)
    try:
        crudo.recv(8)                                          # SSLRequest
        crudo.sendall(b'S')
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(CERT, KEY)
        s = ctx.wrap_socket(crudo, server_side=True)
        buf = b''

        def leer(n):
            nonlocal buf
            while len(buf) < n:
                t = s.recv(65536)
                if not t:
                    raise EOFError
                buf += t
            o, buf = buf[:n], buf[n:]
            return o
        (lg,) = struct.unpack('!I', leer(4))
        leer(lg - 4)                                           # startup
        s.sendall(msg(b'R', struct.pack('!I', 3)))             # clave en claro (dentro de TLS)
        t = leer(1)
        (lg,) = struct.unpack('!I', leer(4))
        clave = leer(lg - 4).rstrip(b'\0').decode()
        if t != b'p' or clave != c.get('clave'):
            s.sendall(error('clave mala'))
            return
        s.sendall(msg(b'R', struct.pack('!I', 0)) + msg(b'Z', b'I'))
        while True:
            t = leer(1)
            (lg,) = struct.unpack('!I', leer(4))
            cuerpo = leer(lg - 4)
            if t == b'X':
                return
            sql = cuerpo.rstrip(b'\0').decode()
            with open(c['log'], 'a') as f:
                f.write(json.dumps({'sql': sql}) + '\n')
            # el contador del ledger vive en un archivo al lado del log (cada lectura es una conexión nueva)
            cont = c['log'] + '.ledger'
            try:
                c['_ledger'] = int(open(cont).read())
            except OSError:
                c['_ledger'] = 0
            r = responder(sql, c)
            open(cont, 'w').write(str(c['_ledger']))
            s.sendall(b''.join(r) + msg(b'Z', b'I'))
    except (EOFError, OSError, ssl.SSLError):
        pass
    finally:
        crudo.close()


srv = socket.socket()
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(('127.0.0.1', 0))
srv.listen(16)
print(srv.getsockname()[1], flush=True)
while True:
    cli, _ = srv.accept()
    threading.Thread(target=atender, args=(cli,), daemon=True).start()
