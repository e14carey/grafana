import { DataFrame, FieldType } from '@grafana/data';
import { Cable, Network, Port, Switch } from './types';

export const SERVER_ROLE = 'server';
export const ROLE_ORDER = ['core', 'leaf', 'tor', SERVER_ROLE];
export const UNKNOWN_ROLE = 'unknown';
const REQUIRED_QUERIES = ['switches', 'neighbors'];

interface Sample {
  labels: Record<string, string>;
  value: number;
}

/** Position of a role from the top of the network. Unknown roles come last. */
export function roleLevel(role: string): number {
  const index = ROLE_ORDER.indexOf(role);
  return index === -1 ? ROLE_ORDER.length : index;
}

export function missingQueries(series: DataFrame[]): string[] {
  return REQUIRED_QUERIES.filter((refId) => readSamples(series, refId).length === 0);
}

/** The latest value of each series. Accepts one frame per series, or one table with label columns. */
function readSamples(series: DataFrame[], refId: string): Sample[] {
  return series
    .filter((frame) => frame.refId === refId)
    .flatMap((frame) => {
      const valueField = frame.fields.find((f) => f.type === FieldType.number);
      if (!valueField || frame.length === 0) {
        return [];
      }
      const labelFields = frame.fields.filter((f) => f.type === FieldType.string);
      const rows = labelFields.length > 0 ? Array.from({ length: frame.length }, (_, i) => i) : [frame.length - 1];
      return rows.map((row) => ({
        labels: {
          ...valueField.labels,
          ...Object.fromEntries(labelFields.map((f) => [f.name, String(f.values[row])])),
        },
        value: Number(valueField.values[row]),
      }));
    });
}

const portKey = (switchName: string, port: string) => JSON.stringify([switchName, port]);

function readByPort(series: DataFrame[], refId: string): Map<string, number> {
  return new Map(readSamples(series, refId).map((s) => [portKey(s.labels.instance, s.labels.ifName), s.value]));
}

/** Totals cover every port, including those without a known neighbor. */
function sumBySwitch(series: DataFrame[], refIds: string[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const { labels, value } of refIds.flatMap((refId) => readSamples(series, refId))) {
    totals.set(labels.instance, (totals.get(labels.instance) ?? 0) + value);
  }
  return totals;
}

function buildCable(source: Port, target: Port): Cable {
  const downstreamBps = source.outBps ?? target.inBps;
  const upstreamBps = source.inBps ?? target.outBps;
  const speedBps = source.speedBps ?? target.speedBps;
  const states = [source.up, target.up].filter((up) => up !== undefined);
  const busiest = Math.max(downstreamBps ?? -1, upstreamBps ?? -1);
  const problems = [source, target].flatMap((p) => [p.inErrors, p.outErrors, p.inDiscards, p.outDiscards]);
  return {
    id: JSON.stringify([source.switch, source.name, target.switch, target.name]),
    source,
    target,
    up: states.length > 0 ? states.every(Boolean) : undefined,
    speedBps,
    downstreamBps,
    upstreamBps,
    utilization: speedBps && busiest >= 0 ? busiest / speedBps : undefined,
    hasProblems: problems.some((count) => (count ?? 0) > 0),
  };
}

export function buildNetwork(series: DataFrame[]): Network {
  const info = new Map(readSamples(series, 'switches').map((s) => [s.labels.instance, s.labels]));
  const uptime = new Map(readSamples(series, 'uptime').map((s) => [s.labels.instance, s.value / 100]));
  const statusSamples = readSamples(series, 'status');
  const status = readByPort(series, 'status');
  const speed = readByPort(series, 'speed');
  const outBps = readByPort(series, 'outBps');
  const inBps = readByPort(series, 'inBps');
  const inErrors = readByPort(series, 'inErrors');
  const outErrors = readByPort(series, 'outErrors');
  const inDiscards = readByPort(series, 'inDiscards');
  const outDiscards = readByPort(series, 'outDiscards');

  const readPort = (switchName: string, name: string): Port => {
    const key = portKey(switchName, name);
    const speedMbps = speed.get(key);
    return {
      switch: switchName,
      name,
      up: status.has(key) ? status.get(key) === 1 : undefined,
      speedBps: speedMbps === undefined ? undefined : speedMbps * 1e6,
      outBps: outBps.get(key),
      inBps: inBps.get(key),
      inErrors: inErrors.get(key),
      outErrors: outErrors.get(key),
      inDiscards: inDiscards.get(key),
      outDiscards: outDiscards.get(key),
    };
  };

  const roleOf = (name: string) => info.get(name)?.role || UNKNOWN_ROLE;
  const isUpstream = (a: Port, b: Port) => {
    const difference = roleLevel(roleOf(a.switch)) - roleLevel(roleOf(b.switch));
    return difference !== 0 ? difference < 0 : portKey(a.switch, a.name) < portKey(b.switch, b.name);
  };

  // Both ends usually report the same cable, which gives the same id.
  const cables = new Map<string, Cable>();
  for (const { labels } of readSamples(series, 'neighbors')) {
    const local = readPort(labels.instance, labels.lldpLocPortId);
    const remote = readPort(labels.lldpRemSysName, labels.lldpRemPortId);
    const cable = isUpstream(local, remote) ? buildCable(local, remote) : buildCable(remote, local);
    cables.set(cable.id, cable);
  }
  const sortedCables = [...cables.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

  const sent = sumBySwitch(series, ['outBps']);
  const received = sumBySwitch(series, ['inBps']);
  const errors = sumBySwitch(series, ['inErrors', 'outErrors']);
  const discards = sumBySwitch(series, ['inDiscards', 'outDiscards']);

  const names = new Set([...info.keys(), ...sortedCables.flatMap((c) => [c.source.switch, c.target.switch])]);
  const switches = [...names].sort().map((name): Switch => {
    const labels = info.get(name);
    const ports = statusSamples.filter((s) => s.labels.instance === name);
    return {
      name,
      monitored: labels !== undefined,
      role: roleOf(name),
      model: labels?.model,
      description: labels?.sysDescr,
      uptimeSeconds: uptime.get(name),
      portsUp: ports.length > 0 ? ports.filter((s) => s.value === 1).length : undefined,
      portsTotal: ports.length > 0 ? ports.length : undefined,
      sentBps: sent.get(name),
      receivedBps: received.get(name),
      errors: errors.get(name),
      discards: discards.get(name),
    };
  });

  return { switches, cables: sortedCables };
}
