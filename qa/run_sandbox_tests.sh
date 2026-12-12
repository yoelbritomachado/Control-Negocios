#!/usr/bin/env bash
# QA-CAJA — corre la batería de caja contra una base SANDBOX aislada.
# Uso: bash qa/run_sandbox_tests.sh
# Nunca toca producción: copia server/inventory.db a .qa_sandbox/ y levanta el
# servidor en el puerto 3102 con DB_PATH/UPLOAD_DIR/BACKUP_DIR/LOGS_DIR aislados.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
# En git-bash REPO sale como /d/... y better-sqlite3 lo interpreta como D:\d\... (base vacía).
# cygpath -m lo convierte a D:/... que es lo que esperan los programas nativos de Windows.
if command -v cygpath >/dev/null 2>&1; then REPO="$(cygpath -m "$REPO")"; fi
NODE="${NODE_BIN:-node}"
# QA-CAJA-15 (auditoría ChatGPT): nada de rutas absolutas de Node en el script. Se usa el
# binario del PATH o NODE_BIN si el entorno lo exige.
command -v "$NODE" >/dev/null 2>&1 || { echo "No se encontró node (defina NODE_BIN)"; exit 1; }
PORT="${MCH_QA_PORT:-3102}"
RUN_ID="qa-$(date +%Y%m%d-%H%M%S)-$$"
SANDBOX="$REPO/.qa_sandbox/$RUN_ID"
export MCH_QA_SANDBOX=1
export MCH_QA_SANDBOX_DIR="$SANDBOX"
export MCH_QA_RUN_ID="$RUN_ID"
export MCH_QA_BASE="http://127.0.0.1:$PORT"
export MCH_QA_DB="$SANDBOX/inventory.db"

cd "$REPO"

echo "== Bootstrap sandbox =="
BOOT="$("$NODE" qa/sandbox_bootstrap.mjs)"
echo "$BOOT"
PRODUCT_ID="$(echo "$BOOT" | grep -o '"product_id": [0-9]*' | grep -o '[0-9]*')"
export MCH_QA_PRODUCT="$PRODUCT_ID"

# El puerto debe estar libre: si algo responde antes de arrancar, es un servidor ajeno.
if curl -s --max-time 2 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  echo "El puerto $PORT ya está ocupado por otro proceso. Libéralo o use MCH_QA_PORT."
  exit 1
fi

echo "== Servidor sandbox en :$PORT (run $RUN_ID) =="
( cd "$REPO/server" && exec env PORT="$PORT" \
  DB_PATH="$SANDBOX/inventory.db" \
  UPLOAD_DIR="$SANDBOX/uploads" \
  BACKUP_DIR="$SANDBOX/backups" \
  LOGS_DIR="$SANDBOX/logs" \
  MCH_QA_SANDBOX=1 \
  MCH_QA_RUN_ID="$RUN_ID" \
  "$NODE" index.js > "$SANDBOX/server.log" 2>&1 ) &
SRV=$!
cleanup() { kill "$SRV" 2>/dev/null || true; }
trap cleanup EXIT

HEALTH=""
for i in $(seq 1 40); do
  HEALTH="$(curl -s --max-time 2 "http://127.0.0.1:$PORT/api/health" || true)"
  if echo "$HEALTH" | grep -q '"status":"ok"'; then break; fi
  sleep 1
done
echo "$HEALTH" | grep -q '"status":"ok"' || { echo "El servidor sandbox no arrancó"; tail -30 "$SANDBOX/server.log"; exit 1; }

# QA-CAJA-16 (auditoría ChatGPT): el health debe probar que el servidor es ESTE sandbox
# (marca sandbox + ruta de base + run_id), no un servidor viejo que quedó escuchando.
echo "$HEALTH" | grep -q '"sandbox":true' || { echo "El servidor en :$PORT no declara modo sandbox: $HEALTH"; exit 1; }
echo "$HEALTH" | grep -q "\"run_id\":\"$RUN_ID\"" || { echo "El run_id del servidor no coincide ($RUN_ID): $HEALTH"; exit 1; }
if [[ "$HEALTH" != *\"db_path\":\""$MCH_QA_DB"\"* ]]; then
  echo "El health no declara exactamente la base del sandbox."
  exit 1
fi

echo "== Tests =="
test_status=0
for suite in test_caja_arqueo_review test_caja_p0_cierre test_caja_ledger_periodo; do
  echo "== $suite =="
  "$NODE" "qa/$suite.mjs" || test_status=1
done

echo "== Producción: comparación antes/después =="
"$NODE" qa/sandbox_bootstrap.mjs --check-only
if (( test_status != 0 )); then exit "$test_status"; fi
echo "OK: batería de caja completada"
