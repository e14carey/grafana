# Grafana, VictoriaMetrics and the simulated data in one container, for Cloud Run.
# Build from the repository root. Keep the versions the same as in docker-compose.yml.

FROM docker.io/library/node:24-slim AS plugin
WORKDIR /build
COPY plugins/network-graph/package.json plugins/network-graph/package-lock.json plugins/network-graph/.npmrc ./
RUN npm ci --no-audit --no-fund
COPY plugins/network-graph/ ./
RUN npm run build

FROM docker.io/victoriametrics/victoria-metrics:v1.159.0 AS victoriametrics
FROM docker.io/victoriametrics/vmauth:v1.159.0 AS vmauth

FROM docker.io/grafana/grafana:13.4.1
USER root
# Loading the unused data sources takes most of Grafana's start time on Cloud Run.
RUN apk add --no-cache python3 && \
    find /usr/share/grafana/data/plugins-bundled -mindepth 1 -maxdepth 1 ! -name prometheus ! -name canvas -exec rm -r {} +
COPY --from=victoriametrics /victoria-metrics-prod /usr/local/bin/victoria-metrics
COPY --from=vmauth /vmauth-prod /usr/local/bin/vmauth
COPY deploy/vmauth.yml /etc/vmauth.yml
# Outside /var/lib/grafana, so that the plugin stays read-only for Grafana.
COPY --from=plugin /build/dist /opt/grafana-plugins/e14carey-networkgraph-panel
COPY grafana/provisioning/datasources /etc/grafana/provisioning/datasources
COPY grafana/provisioning/dashboards /etc/grafana/provisioning/dashboards
COPY grafana/dashboards /etc/grafana/dashboards
COPY scripts/simulate_snmp.py /opt/simulate_snmp.py
COPY --chmod=755 deploy/entrypoint.sh /entrypoint.sh

# Firebase Hosting removes every cookie that is not named __session. Cloud Run sees
# another host name than the browser, so the public one has to be trusted.
ENV VM_URL=http://127.0.0.1:8427 \
    GF_PATHS_PLUGINS=/opt/grafana-plugins \
    GF_SERVER_ROOT_URL=https://grafana.liamcarey.cv/ \
    GF_SECURITY_CSRF_TRUSTED_ORIGINS=grafana.liamcarey.cv \
    GF_SECURITY_COOKIE_SECURE=true \
    GF_SECURITY_DISABLE_GRAVATAR=true \
    GF_AUTH_LOGIN_COOKIE_NAME=__session \
    GF_AUTH_ANONYMOUS_ENABLED=true \
    GF_AUTH_ANONYMOUS_ORG_ROLE=Viewer \
    GF_USERS_ALLOW_SIGN_UP=false \
    GF_SNAPSHOTS_ENABLED=false \
    GF_METRICS_ENABLED=false \
    GF_LIVE_MAX_CONNECTIONS=0 \
    GF_ANALYTICS_REPORTING_ENABLED=false \
    GF_ANALYTICS_CHECK_FOR_UPDATES=false \
    GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false \
    GF_PLUGINS_PREINSTALL_DISABLED=true \
    GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS=e14carey-networkgraph-panel \
    GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH=/etc/grafana/dashboards/network-graph.json

USER grafana
EXPOSE 8080
ENTRYPOINT ["/entrypoint.sh"]
