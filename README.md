# grafana 

**Live demo: https://grafana.liamcarey.cv** (takes about 30 seconds to launch if nobody has visited
recently). It runs on Firebase Hosting and Google Cloud Run.

![The Network graph dashboard in Grafana: switches, servers and the cables between them, with errors and discards over time below](docs/network-graph.png)

Built this node-graph grafana plugin to showcase a nice topology of switches, servers, and
their throughput and error rates.  Tooltips show additional information. Data is stored in
VictoriaMetrics time-series database.  Plugin is TypeScript and based on Apache ECharts.

## Plan

| Epic | Story |
|---|---|
| #5 Initial Setup | #1 Setup Vicky+Grafana docker containers running locally |
| #6 Database work | #2 Create vicky database of 10 switches interconnected with lldp and stats info |
| #7 Create Grafana Plugin for node-graph | #3 Code the grafana-plugin for node-graph |
| #8 Build Dashboards | #4 Build dashboards |

## Linking work to issues

Reference the story in each commit, for example `Add Grafana container (#1)`.
Use `closes #1` in the commit or pull request that finishes it.

## Setup

You need Git, Docker with Compose, Python 3.9 or newer, and Node.js 24.5 or newer with npm.

1. Get the code:

   ```bash
   git clone https://github.com/e14carey/grafana.git
   cd grafana
   ```

2. Download the build tools and libraries, then build the panel plugin:

   ```bash
   cd plugins/network-graph
   npm ci
   npm run build
   cd ../..
   ```

   `npm ci` downloads the exact versions in `package-lock.json` into `node_modules`, about
   750 MB. The build writes the plugin to `dist`. Git ignores both folders, so this is needed
   after every fresh clone. The build warns about the bundle size, which is harmless.

3. Start VictoriaMetrics and Grafana, then load the sample data:

   ```bash
   docker compose up -d
   python3 scripts/simulate_snmp.py --minutes 2880
   ```

4. Open http://localhost:3000/d/network-graph. A new Grafana starts with the user `admin` and
   password `admin`.

Grafana only reads `dist`, so `node_modules` can be deleted to save space. Run `npm ci` again
before the next build.

## Simulated switch data

```bash
python3 scripts/simulate_snmp.py
```

This loads one sample per minute for the last hour, replacing any earlier simulated
data. It does not keep running, so run it again when the data gets old. Options:
`--minutes` (for example `--minutes 2880` for 48 hours), `--future-minutes` (also load data
ahead of now), `--skip-delete` (keep earlier data), `--seed` (repeatable values) and `--url`.

Thirty simulated Arista DCS-7050SDX4-48D8 switches, 48 ports each: three cores, each with
three leaves, and two ToR switches per leaf. The cores are all connected to each other.
Thirty simulated Dell C2650 servers have one cable each, spread over the ToR and leaf switches.

| Link | Cables | Speed |
|---|---|---|
| Core to core | 4 | 100G |
| Core to leaf | 2 | 100G |
| Leaf to ToR | 1 | 10G |
| Leaf or ToR to server | 1 | 10G |

Each cable carries a random 10-40% of its speed in each direction. Traffic through a switch
does not add up, because every cable is random.

| Switch | Ports |
|---|---|
| sf-core1 | 1-6: sf-leaf1 to sf-leaf3, 7-10: sf-core2, 11-14: sf-core3 |
| sf-core2 | 1-6: sf-leaf4 to sf-leaf6, 7-10: sf-core1, 11-14: sf-core3 |
| sf-core3 | 1-6: sf-leaf7 to sf-leaf9, 7-10: sf-core1, 11-14: sf-core2 |
| sf-leafN | 1-2: its core, 3: sf-torN1, 4: sf-torN2 |
| sf-torN1, sf-torN2 | 1: sf-leafN |
| Every leaf and ToR | From 46: servers. Most have one, and three ToR switches have two |
| sf-serverNN | eth0: its switch |

All series have `job="snmp-sim"` and `instance="<switch or server>"`. `sysInfo` and `lldpRemInfo`
are not real MIB objects: each combines several SNMP text fields as labels.

| Query | Shows |
|---|---|
| `sysInfo` | Switches and servers with model and role (graph nodes) |
| `lldpRemInfo` | Neighbor and port at each cable end (graph edges) |
| `rate(ifHCOutOctets[1m]) * 8` | Outbound bits per second by port |
| `ifOperStatus == 1` | Ports that are up |
| `increase(ifInErrors[1h]) > 0` | Ports that received errors |

`ifInErrors`, `ifOutErrors`, `ifInDiscards` and `ifOutDiscards` only grow in five random
periods of 5-15 minutes within the last 24 hours, each on 1-5 random cables, at 5 to 1213 per second. With less than 24
hours of data, the periods are spread over all of it.

## Network graph (own panel plugin)

Open http://localhost:3000/d/network-graph. The `plugins/network-graph` panel plugin draws
every cable as its own line and queries VictoriaMetrics directly with PromQL. It finds each
query by name, as listed in its [README](plugins/network-graph/src/README.md).

- Switches are blue rectangles and servers are light orange circles
- Filter by switch or server, role, model or link health. Anything that does not match is hidden, but
  choosing a switch also shows its direct neighbors
- Hover a switch or a cable for details. Errors and discards are counted over the selected
  time range
- Cable color: green for 100 Gb/s, blue for 10 Gb/s, purple for other speeds, and red for any
  cable with errors or discards. Gray cables are down or have no speed data
- Thicker cables are busier. Red cables are also dashed, and cables that are down are dotted
- Drag switches to move them. They stay in place until the filters, the panel size or the
  network changes
- Gravity, repulsion, link length and the high utilization limit are panel options
- Errors and discards per second are shown over time below the graph, for the switches that
  match the regex at the top of the dashboard. Use `.*` to include servers

After changing the plugin, run `npm ci` if `node_modules` is missing. Then run
`npm version patch --no-git-tag-version` and `npm run build` in
its folder, then `docker compose restart grafana`. Browsers cache the plugin for an hour, and
the new version number makes them load the new build.

## Public site

https://grafana.liamcarey.cv shows the dashboard to anyone, view only. Firebase Hosting provides
the domain and forwards every request to one Cloud Run container, built from `deploy/Dockerfile`,
that runs both Grafana and VictoriaMetrics. Visitors can reach the database through Grafana, so
`deploy/vmauth.yml` only allows read queries.

- The container stops when nobody visits, so the first visit after that is slow
- Nothing is stored. Each start loads 6 hours of new simulated data, plus 6 hours ahead of now.
  Changes made in Grafana are lost, so edit the files in `grafana/` instead
- The container does not start without its own admin password

To run it locally on http://localhost:8080:

```bash
podman build -t grafana-demo -f deploy/Dockerfile .
podman run --rm -p 127.0.0.1:8080:8080 --cpus 1 --memory 1g \
  -e GF_SECURITY_ADMIN_PASSWORD="$(openssl rand -hex 24)" \
  -e GF_SECURITY_SECRET_KEY="$(openssl rand -hex 24)" grafana-demo
deploy/check.sh http://localhost:8080
```

### Deploy

The site runs in the Google Cloud project `liamcarey-grafana`. Sign in with `gcloud auth login` and
`npx firebase-tools login`, commit your changes, then run:

```bash
TAG=$(git rev-parse --short HEAD)
gcloud builds submit . --project liamcarey-grafana --config deploy/cloudbuild.yaml \
  --substitutions _TAG="$TAG"
gcloud run deploy grafana --project liamcarey-grafana --region us-east1 \
  --image "us-east1-docker.pkg.dev/liamcarey-grafana/grafana/grafana:$TAG"
npx firebase-tools deploy --only hosting   # only after changing firebase.json or hosting/
deploy/check.sh https://grafana.liamcarey.cv
```

The service keeps its settings between deploys: 1 CPU, 2 GiB of memory, at most one instance, and
a startup probe on `/api/health`. It needs 2 GiB because Cloud Run counts files as memory.

The admin password is the secret `grafana-admin-password`. To change it, add a new version and
deploy again. A password changed in Grafana is lost at the next start.
