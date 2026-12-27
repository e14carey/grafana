import { Cable, Port, Switch } from './types';

const NO_DATA = 'no data';

export function formatBps(bps: number | undefined): string {
  if (bps === undefined) {
    return NO_DATA;
  }
  return bps >= 1e9 ? `${(bps / 1e9).toFixed(1)} Gb/s` : `${(bps / 1e6).toFixed(1)} Mb/s`;
}

export function formatCount(count: number | undefined): string {
  return count === undefined ? NO_DATA : Math.round(count).toLocaleString('en-US');
}

export function formatUptime(seconds: number | undefined): string {
  if (seconds === undefined) {
    return NO_DATA;
  }
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 1440)}d ${Math.floor(minutes / 60) % 24}h ${minutes % 60}m`;
}

function formatTraffic(bps: number | undefined, speedBps: number | undefined): string {
  const percent = bps !== undefined && speedBps ? ` (${((100 * bps) / speedBps).toFixed(0)}%)` : '';
  return formatBps(bps) + percent;
}

function formatInOut(received: number | undefined, sent: number | undefined): string {
  return `${formatCount(received)} in, ${formatCount(sent)} out`;
}

/** Names come from other devices, so they are only ever added as text and not as HTML. */
function build(title: string, rows: Array<[string, string]>): HTMLElement {
  const root = document.createElement('div');
  const heading = document.createElement('div');
  heading.textContent = title;
  heading.style.cssText = 'font-weight: 500; margin-bottom: 4px';
  const grid = document.createElement('div');
  grid.style.cssText = 'display: grid; grid-template-columns: auto auto; gap: 2px 16px';
  for (const [label, value] of rows) {
    const labelCell = document.createElement('span');
    labelCell.textContent = label;
    labelCell.style.opacity = '0.7';
    const valueCell = document.createElement('span');
    valueCell.textContent = value;
    valueCell.style.textAlign = 'right';
    grid.append(labelCell, valueCell);
  }
  root.append(heading, grid);
  return root;
}

export function switchTooltip(item: Switch, cableCount: number): HTMLElement {
  if (!item.monitored) {
    return build(item.name, [
      ['Status', 'Not monitored, seen over LLDP'],
      ['Cables', String(cableCount)],
    ]);
  }
  return build(item.name, [
    ['Role', item.role],
    ['Model', item.model ?? NO_DATA],
    ['Description', item.description ?? NO_DATA],
    ['Uptime', formatUptime(item.uptimeSeconds)],
    ['Ports up', item.portsTotal === undefined ? NO_DATA : `${item.portsUp} of ${item.portsTotal}`],
    ['Cables', String(cableCount)],
    ['Sent', formatBps(item.sentBps)],
    ['Received', formatBps(item.receivedBps)],
    ['Errors', formatCount(item.errors)],
    ['Discards', formatCount(item.discards)],
  ]);
}

export function cableTooltip(cable: Cable): HTMLElement {
  const { source, target, speedBps, up } = cable;
  const end = (port: Port) => `${port.switch} ${port.name}`;
  return build(`${end(source)} ↔ ${end(target)}`, [
    ['Status', up === undefined ? NO_DATA : up ? 'Up' : 'Down'],
    ['Speed', speedBps === undefined ? NO_DATA : `${speedBps / 1e9} Gb/s`],
    [`${source.switch} → ${target.switch}`, formatTraffic(cable.downstreamBps, speedBps)],
    [`${target.switch} → ${source.switch}`, formatTraffic(cable.upstreamBps, speedBps)],
    [`Errors at ${source.switch}`, formatInOut(source.inErrors, source.outErrors)],
    [`Errors at ${target.switch}`, formatInOut(target.inErrors, target.outErrors)],
    [`Discards at ${source.switch}`, formatInOut(source.inDiscards, source.outDiscards)],
    [`Discards at ${target.switch}`, formatInOut(target.inDiscards, target.outDiscards)],
  ]);
}
