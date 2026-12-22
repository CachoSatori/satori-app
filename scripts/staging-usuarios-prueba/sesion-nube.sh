#!/usr/bin/env bash
# Sesión de un usuario de prueba de STAGING desde la nube, SIN service_role y SIN api.supabase.com (decisión 18-dic).
# Contraseña de un solo uso: se genera acá, nunca se imprime ni se guarda en el repo; a la base viaja SOLO su hash bcrypt.
#
# Pasos (el SQL lo corre el agente con el conector `Supabase_STAGING` → execute_sql, ref hwiatgicyyqyezqwldia):
#   1) bash scripts/staging-usuarios-prueba/sesion-nube.sh preparar <rol>
#        → clave al azar (48 bytes) en un archivo 0600 FUERA del repo + imprime el SQL que pone su hash. Correlo con el conector.
#          Si falla a mitad de camino, el trap borra la clave y el directorio.
#   2) bash scripts/staging-usuarios-prueba/sesion-nube.sh recorrer <rol> [url] [ruta ...]
#        → baja el build de esa URL (index.html + todos sus .js) y exige que apunte a staging y a ningún otro proyecto
#          (bundle.mjs); saca de ahí la clave pública (JWT anon con ref de staging, o sb_publishable_ probada contra la URL
#          fija de staging); login por /auth/v1/token; sesión en archivo 0600 fuera del repo; Playwright + Chrome headless;
#          capturas fuera del repo. El trap borra SIEMPRE (también si falla) la clave en texto plano, la sesión y el build.
#   3) bash scripts/staging-usuarios-prueba/sesion-nube.sh limpiar <rol>
#        → imprime el SQL que deja otra vez un hash al azar que nadie conoce (como el alta), cierra TODAS las sesiones del
#          usuario de prueba (not_after = now() y refresh tokens revocados: sin DELETE, que la guardia niega fuera de
#          begin … rollback) y verifica en la misma sentencia que el hash cambió. Anda también sin el directorio de preparar.
#          Correlo con el conector, y después el bloque «verificar». Corré `limpiar` aunque el paso 2 haya fallado.
#   *) bash scripts/staging-usuarios-prueba/sesion-nube.sh limpiar-viejas
#        → SQL que cierra las sesiones de refresh vivas de TODOS los usuarios prueba-*@staging-satori.test + verificación.
#
# url: `https://main.satori-staging.pages.dev` (por defecto: el build de `main`) o la preview de un PR (tiene que apuntar a
#   staging o aborta). OJO: `https://satori-staging.pages.dev`, sin `main.`, sirve la rama `staging`, congelada el 13-nov.
# COMMIT_ESPERADO=<sha, 7 o más> (opcional, en `recorrer`): frena si version.json de esa URL es de otro commit.
# Capturas: ${SATORI_CAPTURAS:-$HOME/satori-capturas}/<fecha>-<rol>/ (nunca al repo: staging tiene copias de personas reales).
# Nunca: pg_net, service_role, api.supabase.com, ni pegar clave o token en chat/PR/commit.
# El access token (JWT) que ya se emitió vive hasta su vencimiento (1 h): cerrar la sesión corta el refresh, no ese JWT.
set -euo pipefail
umask 077
REF=hwiatgicyyqyezqwldia
URL="https://$REF.supabase.co"
DOMINIO_PRUEBA="staging-satori.test"
ROLES_PRUEBA="owner manager contador cajero salonero barman barback runner cocina proveedor"
AQUI="$(cd "$(dirname "$0")" && pwd)"
REPO="$(git -C "$AQUI" rev-parse --show-toplevel 2>/dev/null || echo /nada)"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/satori-sesion-nube"
CA="${NODE_EXTRA_CA_CERTS:-$HOME/.ccr/ca-bundle.crt}"

[ "$REF" = hwiatgicyyqyezqwldia ] || { echo "ABORT: solo staging"; exit 2; }
ACCION="${1:-}"; ROL="${2:-}"
# Sesiones vivas = sin vencer (not_after nulo o futuro) y con algún refresh token sin revocar.
VIVA="(s.not_after is null or s.not_after > now()) and exists (select 1 from auth.refresh_tokens r where r.session_id = s.id and not r.revoked)"
if [ "$ACCION" = limpiar-viejas ]; then
  cat <<SQL
-- sesion-nube · limpiar-viejas · correr con Supabase_STAGING → execute_sql. Solo usuarios prueba-*@$DOMINIO_PRUEBA.
with u as (select id from auth.users where email like 'prueba-%@$DOMINIO_PRUEBA'),
ses as (update auth.sessions s set not_after = now(), updated_at = now()
         where s.user_id in (select id from u) and (s.not_after is null or s.not_after > now()) returning s.id),
tok as (update auth.refresh_tokens t set revoked = true, updated_at = now()
         where t.user_id in (select id::text from u) and not t.revoked returning t.id)
select (select count(*) from u) as usuarios_prueba, (select count(*) from ses) as sesiones_cerradas, (select count(*) from tok) as tokens_revocados;
-- verificar (correr después; tiene que dar 0):
-- select count(*) as sesiones_vivas from auth.sessions s join auth.users u on u.id = s.user_id
--  where u.email like 'prueba-%@$DOMINIO_PRUEBA' and $VIVA;
SQL
  exit 0
fi
[[ " $ROLES_PRUEBA " == *" $ROL "* ]] || { echo "uso: $0 preparar|recorrer|limpiar <rol> [url] [ruta ...] · $0 limpiar-viejas. Roles: $ROLES_PRUEBA"; exit 2; }
EMAIL="prueba-$ROL@$DOMINIO_PRUEBA"
case "$EMAIL" in prueba-*@staging-satori.test) ;; *) echo "ABORT: el correo no es de prueba (.test)"; exit 2;; esac
[[ "$EMAIL" =~ ^[a-z-]+@[a-z.-]+$ ]] || { echo "ABORT: correo con caracteres raros"; exit 2; }

fuera_del_repo() { case "$(realpath -m "$1")" in "$REPO"/*|"$REPO") echo "ABORT: $2 no puede quedar dentro del repo"; exit 2;; esac; }
DIR="${XDG_RUNTIME_DIR:-/tmp}/satori-sesion-nube-$(id -u)/$ROL"
fuera_del_repo "$DIR" "el directorio de trabajo"

bcrypt_py() {   # bcrypt local (pip en un directorio fuera del repo; no toca package.json)
  if [ ! -d "$CACHE/py/bcrypt" ]; then
    mkdir -p "$CACHE"
    pip install -q --disable-pip-version-check --target "$CACHE/py" bcrypt >/dev/null 2>&1 || { echo "no pude instalar bcrypt (pip)"; exit 2; }
  fi
}

case "$ACCION" in
preparar)
  rm -rf -- "$DIR"; mkdir -p "$DIR"; chmod 700 "$DIR"
  trap 'rm -rf -- "$DIR"' EXIT                                           # si algo falla después de crear la clave, muere con el directorio
  bcrypt_py
  head -c 48 /dev/urandom | base64 | tr -d '\n' > "$DIR/clave"          # 48 bytes al azar → 64 caracteres
  # El hash se calcula leyendo el archivo (la clave nunca va en argv ni en pantalla). $2b$ → $2a$: mismo algoritmo, formato de GoTrue.
  python3 -I -c 'import sys; sys.path.insert(0, sys.argv[1]); import bcrypt
h = bcrypt.hashpw(open(sys.argv[2], "rb").read(), bcrypt.gensalt(10)).decode()
print("$2a$" + h[4:])' "$CACHE/py" "$DIR/clave" > "$DIR/hash"
  [[ "$(cat "$DIR/hash")" =~ ^\$2a\$10\$[./A-Za-z0-9]{53}$ ]] || { rm -rf -- "$DIR"; echo "hash inválido"; exit 2; }
  date -u +%Y-%m-%dT%H:%M:%SZ > "$DIR/desde"
  cat <<SQL
-- sesion-nube · preparar · $ROL · correr con Supabase_STAGING → execute_sql (solo lleva el hash bcrypt, no la clave)
do \$\$ begin
  if (select count(*) from auth.users where email = '$EMAIL' and email like '%@$DOMINIO_PRUEBA') <> 1
  then raise exception 'ABORT: usuario de prueba no encontrado'; end if;
end \$\$;
update auth.users set encrypted_password = '$(cat "$DIR/hash")', updated_at = now()
 where email = '$EMAIL' and email like '%@$DOMINIO_PRUEBA'
returning split_part(email, '@', 1) as usuario, left(encrypted_password, 4) as tipo_hash;
SQL
  trap - EXIT                                                            # listo: la clave queda para `recorrer`
  ;;

recorrer)
  SESION="$DIR/sesion.json"
  trap 'rm -rf -- "$DIR/clave" "$SESION" "$DIR/h_anon" "$DIR/login.json" "$DIR/bundle"' EXIT     # SIEMPRE (también si aborta): la clave muere con la corrida
  APP="${3:-https://main.satori-staging.pages.dev}"; shift 3 2>/dev/null || shift $#
  [[ "$APP" =~ ^https://([a-z0-9-]+\.)?satori-staging\.pages\.dev/?$ ]] || { echo "ABORT: url que no es de staging"; exit 2; }
  APP="${APP%/}"
  # ¿Es el build que se quiere probar? version.json trae el commit corto (vite.config.ts). Sin COMMIT_ESPERADO solo se informa.
  ESPERADO="${COMMIT_ESPERADO:-}"
  [[ -z "$ESPERADO" || "$ESPERADO" =~ ^[0-9a-f]{7,40}$ ]] || { echo "ABORT: COMMIT_ESPERADO no es un sha (7 a 40 hex)"; exit 2; }
  SERVIDO=$(curl -fsS --cacert "$CA" "$APP/version.json" 2>/dev/null | jq -r '.commit // empty' 2>/dev/null || true)
  [[ "$SERVIDO" =~ ^[0-9a-f]{7,40}$ ]] || SERVIDO=""
  if [ -n "$ESPERADO" ] && { [ -z "$SERVIDO" ] || [[ "$ESPERADO" != "$SERVIDO"* && "$SERVIDO" != "$ESPERADO"* ]]; }; then
    echo "ABORT: $APP sirve el commit ${SERVIDO:-desconocido} y se esperaba $ESPERADO"; exit 2
  fi
  echo "{\"url\":\"$APP\",\"commit\":\"${SERVIDO:-desconocido}\"}"
  [ -s "$DIR/clave" ] || { echo "falta el paso preparar (o ya se usó la clave)"; exit 2; }
  # Build de esa misma URL (index.html + todos los .js que alcanza): así la preview también queda probada contra staging.
  B="$DIR/bundle"; rm -rf -- "$B"; mkdir -p "$B"
  curl -fsS --cacert "$CA" "$APP/" -o "$B/index.html" || { echo "no pude bajar $APP/"; exit 2; }
  COLA=$(node "$AQUI/bundle.mjs" --refs "$B/index.html"); VISTOS=" "; N=0
  while [ -n "$COLA" ]; do
    SIG=""
    for js in $COLA; do
      [[ "$js" =~ ^assets/[A-Za-z0-9_.-]+\.js$ ]] || continue
      case "$VISTOS" in *" $js "*) continue;; esac
      VISTOS="$VISTOS$js "; N=$((N + 1))
      [ "$N" -le 400 ] || { echo "ABORT: el build tiene más de 400 .js; no lo revisé entero"; exit 2; }
      f="$B/${js//\//_}"
      curl -fsS --cacert "$CA" "$APP/$js" -o "$f" || { echo "no pude bajar $js"; exit 2; }
      SIG="$SIG $(node "$AQUI/bundle.mjs" --refs "$f" | tr '\n' ' ')"
    done
    COLA="$SIG"
  done
  node "$AQUI/bundle.mjs" "$REF" "$B" "$DIR/h_anon" || exit 2                 # imprime {ok, tipo, archivos} o el motivo
  rm -rf -- "$B"
  # La clave tiene que ser de ESTE proyecto: la URL es fija (staging) y una clave de otro proyecto da 401 acá.
  [ "$(curl -sS --cacert "$CA" -o /dev/null -w '%{http_code}' "$URL/auth/v1/settings" -H @"$DIR/h_anon")" = 200 ] \
    || { echo "ABORT: la clave del bundle no es de staging (/auth/v1/settings no dio 200)"; exit 2; }
  jq -n --rawfile p "$DIR/clave" --arg e "$EMAIL" '{email: $e, password: $p}' > "$DIR/login.json"
  rm -f -- "$DIR/clave"                                                          # ya está en el cuerpo 0600; sale del disco enseguida
  curl -sS --cacert "$CA" -X POST "$URL/auth/v1/token?grant_type=password" -H @"$DIR/h_anon" \
       -H 'Content-Type: application/json' --data-binary @"$DIR/login.json" \
     | jq 'if .access_token then . else empty end' > "$SESION"
  rm -f -- "$DIR/login.json"
  [ -s "$SESION" ] || { echo "{\"rol\":\"$ROL\",\"login\":false}"; exit 2; }
  echo "{\"rol\":\"$ROL\",\"login\":true}"
  CAPS="${SATORI_CAPTURAS:-$HOME/satori-capturas}/$(TZ=America/Costa_Rica date +%Y%m%d-%H%M%S)-$ROL"
  fuera_del_repo "$CAPS" "las capturas"; mkdir -p "$CAPS"
  NODE_PATH="${NODE_PATH:-$(npm root -g)}" NODE_EXTRA_CA_CERTS="$CA" \
    node "$AQUI/recorrer.mjs" "$SESION" "$APP" "$CAPS" "$ROL" "$REF" "$@"
  ;;

limpiar)
  HASH=$(cat "$DIR/hash" 2>/dev/null || true)
  [[ -z "$HASH" || "$HASH" =~ ^\$2a\$10\$[./A-Za-z0-9]{53}$ ]] || HASH=""
  rm -rf -- "$DIR"
  if [ -n "$HASH" ]; then
    CORRIDA="(select bool_and(nuevo is distinct from '$HASH') from cambio) as clave_de_la_corrida_anulada"
  else
    CORRIDA="'sin el directorio de preparar: se verifica contra el hash anterior (clave_anulada)' as clave_de_la_corrida_anulada"
  fi
  cat <<SQL
-- sesion-nube · limpiar · $ROL · correr con Supabase_STAGING → execute_sql (una sola sentencia: cambia y verifica)
-- Deja un hash al azar que nadie conoce (igual que el alta de crear.sh) y cierra TODAS las sesiones del usuario de prueba.
with antes as (select id, encrypted_password as viejo from auth.users where email = '$EMAIL' and email like '%@$DOMINIO_PRUEBA'),
cambio as (update auth.users u
              set encrypted_password = extensions.crypt(encode(extensions.gen_random_bytes(32), 'base64'), extensions.gen_salt('bf', 10)),
                  updated_at = now()
             from antes where u.id = antes.id
           returning u.encrypted_password as nuevo, antes.viejo),
ses as (update auth.sessions s set not_after = now(), updated_at = now()
         where s.user_id in (select id from antes) and (s.not_after is null or s.not_after > now()) returning s.id),
tok as (update auth.refresh_tokens t set revoked = true, updated_at = now()
         where t.user_id in (select id::text from antes) and not t.revoked returning t.id)
select split_part('$EMAIL', '@', 1) as usuario,
       (select count(*) from cambio) = 1 as usuario_encontrado,
       (select bool_and(nuevo ~ '^\\\$2[ab]\\\$10\\\$' and length(nuevo) = 60) from cambio) as hash_al_azar,
       (select bool_and(nuevo is distinct from viejo) from cambio) as clave_anulada,
       $CORRIDA,
       (select count(*) from ses) as sesiones_cerradas,
       (select count(*) from tok) as tokens_revocados;
-- verificar (correr después; tiene que dar 0):
-- select count(*) as sesiones_vivas from auth.sessions s join auth.users u on u.id = s.user_id
--  where u.email = '$EMAIL' and $VIVA;
SQL
  ;;
*) echo "uso: $0 preparar|recorrer|limpiar <rol> [url] [ruta ...] · $0 limpiar-viejas"; exit 2;;
esac
