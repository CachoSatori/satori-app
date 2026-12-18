#!/usr/bin/env bash
# Sesión de un usuario de prueba de STAGING desde la nube, SIN service_role y SIN api.supabase.com (decisión 18-dic).
# Contraseña de un solo uso: se genera acá, nunca se imprime ni se guarda en el repo; a la base viaja SOLO su hash bcrypt.
#
# Tres pasos (el SQL lo corre el agente con el conector `Supabase_STAGING` → execute_sql, ref hwiatgicyyqyezqwldia):
#   1) bash scripts/staging-usuarios-prueba/sesion-nube.sh preparar <rol>
#        → clave al azar (48 bytes) en un archivo 0600 FUERA del repo + imprime el SQL que pone su hash. Correlo con el conector.
#   2) bash scripts/staging-usuarios-prueba/sesion-nube.sh recorrer <rol> [url] [ruta ...]
#        → login por /auth/v1/token (clave anon pública, sacada del bundle de esa URL y verificada: ref de staging + role anon),
#          sesión en archivo 0600 fuera del repo, Playwright + Chrome headless, capturas fuera del repo.
#          El trap borra SIEMPRE (también si falla) la clave en texto plano y la sesión: desde ahí nadie conoce la clave.
#   3) bash scripts/staging-usuarios-prueba/sesion-nube.sh limpiar <rol>
#        → imprime el SQL que deja otra vez un hash al azar que nadie conoce (como lo dejó el alta), cierra las sesiones
#          abiertas desde el paso 1 y verifica. Correlo con el conector. Corré `limpiar` aunque el paso 2 haya fallado.
#
# url: `https://satori-staging.pages.dev` (por defecto) o la preview de un PR (tiene que apuntar a staging o aborta).
# Capturas: ${SATORI_CAPTURAS:-$HOME/satori-capturas}/<fecha>-<rol>/ (nunca al repo: staging tiene copias de personas reales).
# Nunca: pg_net, service_role, api.supabase.com, ni pegar clave o token en chat/PR/commit.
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
[[ " $ROLES_PRUEBA " == *" $ROL "* ]] || { echo "uso: $0 preparar|recorrer|limpiar <rol> [url] [ruta ...]. Roles: $ROLES_PRUEBA"; exit 2; }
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
  ;;

recorrer)
  SESION="$DIR/sesion.json"
  trap 'rm -f -- "$DIR/clave" "$SESION" "$DIR/h_anon" "$DIR/login.json"' EXIT     # SIEMPRE (también si aborta): la clave muere con la corrida
  APP="${3:-https://satori-staging.pages.dev}"; shift 3 2>/dev/null || shift $#
  [[ "$APP" =~ ^https://([a-z0-9-]+\.)?satori-staging\.pages\.dev/?$ ]] || { echo "ABORT: url que no es de staging"; exit 2; }
  APP="${APP%/}"
  [ -s "$DIR/clave" ] || { echo "falta el paso preparar (o ya se usó la clave)"; exit 2; }
  # Clave anon (pública) del bundle de esa misma URL: así la preview también queda probada contra staging.
  IDX=$(curl -sS --cacert "$CA" "$APP/")
  ANON=""
  for js in $(grep -oE 'assets/[A-Za-z0-9_.-]+\.js' <<<"$IDX" | sort -u); do
    ANON=$(curl -sS --cacert "$CA" "$APP/$js" | grep -oE 'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+|sb_publishable_[A-Za-z0-9_-]+' | head -1 || true)
    [ -n "$ANON" ] && break
  done
  [ -n "$ANON" ] || { echo "no encontré la clave anon en $APP"; exit 2; }
  if [[ "$ANON" == eyJ* ]]; then
    P=$(cut -d. -f2 <<<"$ANON" | tr '_-' '/+'); while [ $(( ${#P} % 4 )) -ne 0 ]; do P="$P="; done
    base64 -d <<<"$P" 2>/dev/null | jq -e --arg r "$REF" '.ref == $r and .role == "anon"' >/dev/null \
      || { echo "ABORT: la clave del bundle no es anon de staging"; exit 2; }
  fi
  grep -q "$REF" < <(for js in $(grep -oE 'assets/supabase[A-Za-z0-9_.-]*\.js' <<<"$IDX"); do curl -sS --cacert "$CA" "$APP/$js"; done) \
    || { echo "ABORT: el bundle no apunta a staging"; exit 2; }
  printf 'apikey: %s\n' "$ANON" > "$DIR/h_anon"; unset ANON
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
  DESDE=$(cat "$DIR/desde" 2>/dev/null || date -u -d '-2 hours' +%Y-%m-%dT%H:%M:%SZ)
  HASH=$(cat "$DIR/hash" 2>/dev/null || echo '')
  rm -rf -- "$DIR"
  cat <<SQL
-- sesion-nube · limpiar · $ROL · correr con Supabase_STAGING → execute_sql
-- Deja un hash al azar que nadie conoce (igual que el alta de crear.sh) y cierra las sesiones abiertas desde 'preparar'.
begin;
update auth.users
   set encrypted_password = extensions.crypt(encode(extensions.gen_random_bytes(32), 'base64'), extensions.gen_salt('bf', 10)),
       updated_at = now()
 where email = '$EMAIL' and email like '%@$DOMINIO_PRUEBA';
delete from auth.sessions
 where user_id = (select id from auth.users where email = '$EMAIL' and email like '%@$DOMINIO_PRUEBA')
   and created_at >= '$DESDE';
commit;
select split_part(u.email, '@', 1) as usuario,
       (u.encrypted_password ~ '^\\\$2[ab]\\\$10\\\$' and length(u.encrypted_password) = 60) as hash_al_azar,
       u.encrypted_password is distinct from '$HASH' as clave_de_la_corrida_anulada,
       (select count(*) from auth.sessions s where s.user_id = u.id and s.created_at >= '$DESDE') as sesiones_de_la_corrida
  from auth.users u where u.email = '$EMAIL';
SQL
  ;;
*) echo "uso: $0 preparar|recorrer|limpiar <rol> [url] [ruta ...]"; exit 2;;
esac
