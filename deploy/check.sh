#!/bin/sh
# Check a running demo: public viewing works, and visitors cannot change anything.
# Usage: deploy/check.sh https://grafana.liamcarey.cv
# With ADMIN_PASSWORD set, also check the admin login.
set -u
url=${1:?usage: deploy/check.sh URL}
url=${url%/}
failed=0

# result NAME ACTUAL PATTERN: PATTERN is a shell pattern
result() {
  case "$2" in
    $3) echo "ok    $1" ;;
    *) echo "FAIL  $1 (got: $(printf %s "$2" | head -c 200))"; failed=1 ;;
  esac
}
# Over HTTP/2, Google drops a GET with a body without a status.
status() { curl -s --http1.1 -m 60 -o /dev/null -w '%{http_code}' "$@"; }
switches() {
  curl -s -m 60 --data-urlencode 'query=count(sysInfo)' "$proxy/api/v1/query" |
    sed -n 's/.*"value":\[[^,]*,"\([0-9]*\)"\].*/\1/p'
}
proxy="$url/api/datasources/proxy/uid/victoriametrics"
json='Content-Type: application/json'

result "home page opens" "$(status "$url/")" 200
result "dashboard is readable" "$(status "$url/api/dashboards/uid/network-graph")" 200
result "plugin is served" \
  "$(status "$url/public/plugins/e14carey-networkgraph-panel/module.js")" 200
result "60 devices have data" "$(switches)" 60

# VictoriaMetrics also accepts writes with GET and a body.
query='match%5B%5D=%7Bjob%3D%22snmp-sim%22%7D'
for path in api/v1/admin/tsdb/delete_series api/v1/import api/v1/import/prometheus \
  api/v1/write write influx/write internal/force_merge internal/force_flush \
  snapshot/create api/v1/export flags metrics -/reload; do
  result "visitor GET $path without a body is refused" "$(status "$proxy/$path?$query")" '4??'
  for method in GET POST; do
    result "visitor $method $path with a body is refused" "$(status -X "$method" \
      -d 'visitor_write{job="check"} 1' \
      "$proxy/$path?$query")" '4??'
  done
done
sleep 2
result "visitor wrote nothing" \
  "$(curl -s -m 60 "$proxy/api/v1/label/__name__/values" | grep -c visitor_write)" 0
result "data is still there" "$(switches)" 60

result "visitor cannot save dashboards" \
  "$(status -H "$json" -d '{"dashboard":{"title":"x"}}' "$url/api/dashboards/db")" '40[13]'
result "visitor cannot read settings" "$(status "$url/api/admin/settings")" '40[13]'
result "visitor cannot list users" "$(status "$url/api/users")" '40[13]'
result "admin/admin is refused" \
  "$(status -H "$json" -d '{"user":"admin","password":"admin"}' "$url/login")" 401

if [ -n "${ADMIN_PASSWORD:-}" ]; then
  # Only __session is sent back, as Firebase Hosting does.
  cookie=$(printf '{"user":"admin","password":"%s"}' "$ADMIN_PASSWORD" |
    curl -s -m 60 -D - -o /dev/null -H "$json" -H "Origin: $url" -d @- "$url/login" |
    sed -n 's/^[Ss]et-[Cc]ookie: \(__session=[^;]*\).*/\1/p' | head -1)
  result "admin can log in" "$cookie" '__session=?*'
  result "admin login persists" \
    "$(status -H "Cookie: $cookie" "$url/api/admin/settings")" 200
  result "admin POST passes the origin check" \
    "$(status -H "Cookie: $cookie" -H "Origin: https://grafana.liamcarey.cv" -H "$json" \
      -d '{"query":"x"}' "$url/api/ds/query")" 400
fi
exit $failed
