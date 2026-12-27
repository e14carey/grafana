# Network Graph

Shows switches and the cables between them as a force-directed graph, with one line per
physical cable, filters and tooltips. Devices whose `role` label is `server` are drawn as
circles. Built on Apache ECharts.

Uses instant queries against a Prometheus-compatible data source. The panel finds each one
by its query name (`refId`):

| Name                                                 | Metric                                     | Required |
| ---------------------------------------------------- | ------------------------------------------ | -------- |
| `switches`                                           | `sysInfo`                                  | yes      |
| `neighbors`                                          | `lldpRemInfo`                              | yes      |
| `status`, `speed`, `uptime`                          | `ifOperStatus`, `ifHighSpeed`, `sysUpTime` | no       |
| `outBps`, `inBps`                                    | Bits per second by port                    | no       |
| `inErrors`, `outErrors`, `inDiscards`, `outDiscards` | Increase by port                           | no       |
