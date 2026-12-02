"""
Cliente mínimo del protocolo de Postgres (v3, «simple query»), solo biblioteca estándar. Lo usa scripts/ci/bateria_pr.py
para mandar el SQL de un PR al Postgres descartable SIN psql: el texto va tal cual al servidor en un mensaje Query y nadie del lado del
cliente lo interpreta (no hay metacomandos `\\!`, ni variables `:x`, ni lexer propio que pueda desfasarse del de psql).

TLS obligatorio (como sslmode=require de libpq: cifra; verify-full además valida el certificado y el host). Autenticación:
SCRAM-SHA-256 (con verificación de la firma del servidor), MD5 o clave en claro (solo dentro de TLS).
Devuelve filas como texto, las etiquetas de cada sentencia (BEGIN, COMMIT, ROLLBACK, SELECT 3…) y el error, si hubo.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import socket
import ssl
import struct
from dataclasses import dataclass, field


class ErrorPg(Exception):
    pass


@dataclass
class Resultado:
    filas: list[list[str | None]] = field(default_factory=list)
    etiquetas: list[str] = field(default_factory=list)
    error: dict[str, str] | None = None


def _msg(tipo: bytes, cuerpo: bytes) -> bytes:
    return tipo + struct.pack('!I', len(cuerpo) + 4) + cuerpo


def _campos(cuerpo: bytes) -> dict[str, str]:
    out: dict[str, str] = {}
    for parte in cuerpo.split(b'\0'):
        if parte:
            out[chr(parte[0])] = parte[1:].decode('utf-8', 'replace')
    return out


class Conexion:
    def __init__(self, host: str, port: int, usuario: str, clave: str, base: str, sslmode: str = 'require',
                 timeout: float = 600.0, app: str = 'bateria-pr'):
        if sslmode not in ('require', 'verify-ca', 'verify-full'):
            raise ErrorPg('sslmode tiene que ser require, verify-ca o verify-full (TLS obligatorio)')
        crudo = socket.create_connection((host, port), timeout=15)
        crudo.settimeout(timeout)
        crudo.sendall(struct.pack('!II', 8, (1234 << 16) | 5679))  # SSLRequest
        if crudo.recv(1) != b'S':
            crudo.close()
            raise ErrorPg('el servidor no acepta TLS')
        if sslmode == 'require':
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
        else:
            ctx = ssl.create_default_context()
            ctx.check_hostname = sslmode == 'verify-full'
        self.s = ctx.wrap_socket(crudo, server_hostname=host)
        self.buf = b''
        params = b''.join(k.encode() + b'\0' + v.encode() + b'\0' for k, v in
                          (('user', usuario), ('database', base), ('application_name', app), ('client_encoding', 'UTF8')))
        cuerpo = struct.pack('!I', 196608) + params + b'\0'
        self.s.sendall(struct.pack('!I', len(cuerpo) + 4) + cuerpo)
        self._autenticar(usuario, clave)

    # ── lectura ──
    def _leer(self, n: int) -> bytes:
        while len(self.buf) < n:
            trozo = self.s.recv(65536)
            if not trozo:
                raise ErrorPg('el servidor cortó la conexión')
            self.buf += trozo
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _mensaje(self) -> tuple[bytes, bytes]:
        tipo = self._leer(1)
        (largo,) = struct.unpack('!I', self._leer(4))
        return tipo, self._leer(largo - 4)

    # ── autenticación ──
    def _autenticar(self, usuario: str, clave: str) -> None:
        scram: dict | None = None
        while True:
            tipo, cuerpo = self._mensaje()
            if tipo == b'E':
                raise ErrorPg('el servidor rechazó la conexión')
            if tipo == b'R':
                (cod,) = struct.unpack('!I', cuerpo[:4])
                if cod == 0:
                    continue
                if cod == 3:
                    self.s.sendall(_msg(b'p', clave.encode() + b'\0'))
                elif cod == 5:
                    sal = cuerpo[4:8]
                    interno = hashlib.md5(clave.encode() + usuario.encode()).hexdigest().encode()
                    self.s.sendall(_msg(b'p', b'md5' + hashlib.md5(interno + sal).hexdigest().encode() + b'\0'))
                elif cod == 10:
                    mecs = [m.decode() for m in cuerpo[4:].split(b'\0') if m]
                    if 'SCRAM-SHA-256' not in mecs:
                        raise ErrorPg('el servidor no ofrece SCRAM-SHA-256')
                    nonce = base64.b64encode(os.urandom(18)).decode()
                    primero = f'n=,r={nonce}'
                    scram = {'nonce': nonce, 'primero': primero}
                    datos = ('n,,' + primero).encode()
                    self.s.sendall(_msg(b'p', b'SCRAM-SHA-256\0' + struct.pack('!I', len(datos)) + datos))
                elif cod == 11 and scram:
                    srv = cuerpo[4:].decode()
                    a = dict(x.split('=', 1) for x in srv.split(','))
                    if not a['r'].startswith(scram['nonce']):
                        raise ErrorPg('SCRAM: nonce del servidor inválido')
                    salada = hashlib.pbkdf2_hmac('sha256', clave.encode(), base64.b64decode(a['s']), int(a['i']))
                    ck = hmac.new(salada, b'Client Key', 'sha256').digest()
                    sin_prueba = f'c=biws,r={a["r"]}'
                    auth = f'{scram["primero"]},{srv},{sin_prueba}'.encode()
                    firma = hmac.new(hashlib.sha256(ck).digest(), auth, 'sha256').digest()
                    prueba = base64.b64encode(bytes(x ^ y for x, y in zip(ck, firma))).decode()
                    sk = hmac.new(salada, b'Server Key', 'sha256').digest()
                    scram['servidor'] = base64.b64encode(hmac.new(sk, auth, 'sha256').digest()).decode()
                    self.s.sendall(_msg(b'p', f'{sin_prueba},p={prueba}'.encode()))
                elif cod == 12 and scram:
                    fin = dict(x.split('=', 1) for x in cuerpo[4:].decode().split(','))
                    if not hmac.compare_digest(fin.get('v', ''), scram['servidor']):
                        raise ErrorPg('SCRAM: la firma del servidor no coincide')
                else:
                    raise ErrorPg(f'autenticación no soportada ({cod})')
            elif tipo == b'Z':
                return
            # S (ParameterStatus), K (BackendKeyData), N (Notice): se ignoran

    # ── consulta ──
    def consulta(self, sql: str) -> Resultado:
        """Un solo mensaje Query con el texto tal cual. Espera hasta ReadyForQuery."""
        if '\0' in sql:
            raise ErrorPg('el SQL trae un byte nulo')
        self.s.sendall(_msg(b'Q', sql.encode() + b'\0'))
        r = Resultado()
        while True:
            tipo, cuerpo = self._mensaje()
            if tipo == b'D':
                (n,) = struct.unpack('!H', cuerpo[:2])
                i, fila = 2, []
                for _ in range(n):
                    (lg,) = struct.unpack('!i', cuerpo[i:i + 4])
                    i += 4
                    if lg < 0:
                        fila.append(None)
                    else:
                        fila.append(cuerpo[i:i + lg].decode('utf-8', 'replace'))
                        i += lg
                r.filas.append(fila)
            elif tipo == b'C':
                r.etiquetas.append(cuerpo.rstrip(b'\0').decode())
            elif tipo == b'E':
                r.error = _campos(cuerpo)
            elif tipo == b'G':                                   # COPY FROM STDIN: no se manda nada
                self.s.sendall(_msg(b'f', b'sin COPY\0'))
            elif tipo == b'Z':
                return r
            # T, I, N, S, A, H/d/c (COPY TO STDOUT): se ignoran

    def cerrar(self) -> None:
        try:
            self.s.sendall(_msg(b'X', b''))
        except OSError:
            pass
        self.s.close()
