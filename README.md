# grafana-experiments

Experiments with visualizing a small network in Grafana: a local Vicky + Grafana
stack, sample data for 10 interconnected switches, a node-graph plugin and dashboards.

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

## Simulated switch data

```bash
docker compose up -d
python3 scripts/simulate_snmp.py
```

This loads one sample per minute for the last hour, replacing any earlier simulated
data. It does not keep running, so run it again when the data gets old. Options:
`--minutes`, `--seed` (repeatable values) and `--url`.

Ten simulated Arista DCS-7050SDX4-48D8 switches, 48 ports each, with two 100G cables
per link. Each cable carries a random 10-40 Gb/s in each direction. Traffic through a
switch does not add up, because every cable is random.

| Switch | Ports 1-2 | Ports 3-4 | Ports 5-6 |
|---|---|---|---|
| sf-core1 | sf-leaf1 | sf-leaf2 | sf-leaf3 |
| sf-leaf1 | sf-core1 | sf-tor11 | sf-tor12 |
| sf-leaf2 | sf-core1 | sf-tor21 | sf-tor22 |
| sf-leaf3 | sf-core1 | sf-tor31 | sf-tor32 |
| sf-torN1, sf-torN2 | sf-leafN | | |

All series have `job="snmp-sim"` and `instance="<switch>"`. `sysInfo` and `lldpRemInfo`
are not real MIB objects: each combines several SNMP text fields as labels.

| Query | Shows |
|---|---|
| `sysInfo` | Switches with model and role (graph nodes) |
| `lldpRemInfo` | Neighbor and port at each cable end (graph edges) |
| `rate(ifHCOutOctets[1m]) * 8` | Outbound bits per second by port |
| `ifOperStatus == 1` | Ports that are up |
