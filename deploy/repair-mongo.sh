#!/usr/bin/env bash
# Repara la conexion sin borrar datos ni desactivar la autenticacion.
set +x
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_DIR"
if [ ! -f "$REPO_DIR/deploy/.env" ]; then
  echo "Falta la configuracion privada del despliegue. No se ha cambiado nada."
  exit 1
fi
COMPOSE=(docker compose --env-file "$REPO_DIR/deploy/.env" -f "$REPO_DIR/deploy/docker-compose.prod.yml")
# El despliegue automatico utiliza el mismo bloqueo.
exec 9>"$REPO_DIR/.autopull.lock"
if ! flock -w 120 9; then
  echo "Hay otro despliegue en marcha. Vuelve a ejecutar la reparacion cuando termine."
  exit 1
fi
"${COMPOSE[@]}" config --quiet
MONGO_ID="$("${COMPOSE[@]}" ps -q mongo)"
if [ -z "$MONGO_ID" ] || [ "$(docker inspect --format '{{.State.Running}}' "$MONGO_ID")" != true ]; then
  echo "MongoDB no esta en ejecucion. La reparacion no inicia ni reemplaza bases de datos."
  exit 1
fi
"${COMPOSE[@]}" build backend

CHECK=$(cat <<'PY'
import os
import sys
from pymongo import MongoClient
from pymongo.errors import OperationFailure, PyMongoError
try:
    with MongoClient('mongodb://mongo:27017/', username=os.environ['MONGO_USER'],
                     password=os.environ['MONGO_PASSWORD'], authSource='admin',
                     serverSelectionTimeoutMS=8000, connectTimeoutMS=8000) as client:
        client.admin.command('ping')
    print('Credenciales configuradas: validas.')
except OperationFailure as error:
    if error.code == 18:
        print('MongoDB rechaza las credenciales configuradas. Hace falta un administrador original.')
        sys.exit(18)
    print('MongoDB ha rechazado la comprobacion. Codigo:', error.code)
    sys.exit(1)
except PyMongoError:
    print('No se pudo conectar con MongoDB por la red interna. No se ha cambiado ningun usuario.')
    sys.exit(1)
PY
)
if "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint python backend -c "$CHECK"; then
  STATUS=0
else
  STATUS=$?
fi

if [ "$STATUS" -eq 18 ]; then
  echo "La cuenta de MongoDB es distinta de la cuenta de administrador de la web."
  echo "Introduce credenciales originales de MongoDB. La contrasena no se mostrara ni se guardara."
  read -r -p "Usuario administrador original (vacio para cancelar): " ORIGINAL_USER </dev/tty
  [ -n "$ORIGINAL_USER" ] || exit 1
  read -r -s -p "Contrasena original de MongoDB: " ORIGINAL_PASSWORD </dev/tty
  printf '\n' >/dev/tty
  [ -n "$ORIGINAL_PASSWORD" ] || exit 1
  echo "Se creara el usuario configurado si falta, o se actualizara su contrasena si ya existe."
  echo "Otros servicios que utilicen ese mismo usuario necesitaran la contrasena configurada."
  read -r -p "Confirmas la sincronizacion, conservando los datos? [s/N]: " CONFIRM </dev/tty
  case "$CONFIRM" in s|S) ;; *) echo "Cancelado sin cambiar usuarios."; exit 1 ;; esac
  REPAIR=$(cat <<'PY'
import os
import sys
from pymongo import MongoClient
from pymongo.errors import OperationFailure, PyMongoError
parts = sys.stdin.buffer.read(16384).split(b'\0', 1)
if len(parts) != 2:
    print('No se recibieron las credenciales originales. No se ha cambiado nada.')
    sys.exit(1)
original_user, original_password = (part.decode('utf-8') for part in parts)
try:
    with MongoClient('mongodb://mongo:27017/', username=original_user,
                     password=original_password, authSource='admin',
                     serverSelectionTimeoutMS=8000, connectTimeoutMS=8000) as client:
        client.admin.command('ping')
        target = os.environ['MONGO_USER']
        users = client.admin.command('usersInfo', target)['users']
        if users:
            client.admin.command('updateUser', target, pwd=os.environ['MONGO_PASSWORD'])
        else:
            client.admin.command('createUser', target, pwd=os.environ['MONGO_PASSWORD'],
                                 roles=[{'role': 'root', 'db': 'admin'}])
    print('Usuario sincronizado. No se han borrado bases de datos ni colecciones.')
except OperationFailure as error:
    print('No se pudo completar la sincronizacion. Codigo MongoDB:', error.code)
    print('18 indica credenciales originales rechazadas; 13 indica permisos insuficientes.')
    sys.exit(1)
except PyMongoError:
    print('No se pudo completar la sincronizacion por un problema de conexion. No reinicies aun la API.')
    sys.exit(1)
PY
)
  printf '%s\0%s' "$ORIGINAL_USER" "$ORIGINAL_PASSWORD" | "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint python backend -c "$REPAIR"
  unset ORIGINAL_USER ORIGINAL_PASSWORD
  "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint python backend -c "$CHECK"
elif [ "$STATUS" -ne 0 ]; then
  echo "Comprobacion detenida. No se ha cambiado ningun usuario ni reiniciado la API."
  exit "$STATUS"
fi

# Solo se reemplaza la API; MongoDB y sus volumenes permanecen intactos.
"${COMPOSE[@]}" up --no-deps --force-recreate --wait --wait-timeout 240 backend
echo "La API ha superado su comprobacion de salud interna."
echo "La reparacion no ha eliminado datos ni desactivado la autenticacion."
