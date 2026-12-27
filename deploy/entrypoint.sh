#!/bin/sh
# Start VictoriaMetrics and its read-only proxy, load simulated data, then run Grafana.
set -eu

case "${GF_SECURITY_ADMIN_PASSWORD:-}" in
  "" | admin)
    echo "error: set GF_SECURITY_ADMIN_PASSWORD to something other than admin" >&2
    exit 1
    ;;
esac
if [ -z "${GF_SECURITY_SECRET_KEY:-}" ]; then
  echo "error: set GF_SECURITY_SECRET_KEY" >&2
  exit 1
fi

# Cloud Run sets PORT.
export GF_SERVER_HTTP_PORT="${PORT:-8080}"

database=http://127.0.0.1:8428
victoria-metrics \
  -storageDataPath=/tmp/victoria-metrics-data \
  -httpListenAddr=127.0.0.1:8428 \
  -search.maxQueryDuration=15s \
  -search.maxConcurrentRequests=4 \
  -loggerLevel=WARN &

# Grafana only reaches the database through this read-only proxy, at VM_URL.
vmauth \
  -auth.config=/etc/vmauth.yml \
  -httpListenAddr=127.0.0.1:8427 \
  -httpInternalListenAddr=127.0.0.1:8426 \
  -loggerLevel=WARN &

tries=0
until wget -q -O /dev/null "$database/health" 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -ge 100 ]; then
    echo "error: VictoriaMetrics did not start" >&2
    exit 1
  fi
  sleep 0.1
done

# Cloud Run pauses the CPU between requests, so data cannot be added reliably later.
# Load it ahead of time instead, and stop before it runs out. The next request then
# starts a new container.
python3 /opt/simulate_snmp.py --url "$database" --skip-delete --minutes 360 --future-minutes 360
exec timeout 18000 /run.sh
