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
