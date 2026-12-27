import { Cable, Filters, Network } from './types';

export const NO_FILTERS: Filters = { names: [], roles: [], models: [], health: 'all' };

export function isFiltered(filters: Filters): boolean {
  return filters.names.length + filters.roles.length + filters.models.length > 0 || filters.health !== 'all';
}

function matchesHealth(cable: Cable, filters: Filters, highUtilization: number): boolean {
  switch (filters.health) {
    case 'problems':
      return cable.hasProblems;
    case 'busy':
      return cable.utilization !== undefined && cable.utilization * 100 >= highUtilization;
    case 'down':
      return cable.up === false;
    default:
      return true;
  }
}

/** Keep what matches every filter. An empty list matches everything. */
export function applyFilters(network: Network, filters: Filters, highUtilization: number): Network {
  const { names, roles, models, health } = filters;
  const isSelected = (name: string) => names.length === 0 || names.includes(name);

  let switches = network.switches.filter(
    (s) =>
      (roles.length === 0 || roles.includes(s.role)) &&
      (models.length === 0 || (s.model !== undefined && models.includes(s.model)))
  );
  const allowed = new Set(switches.map((s) => s.name));
  const cables = network.cables.filter(
    (c) =>
      allowed.has(c.source.switch) &&
      allowed.has(c.target.switch) &&
      (isSelected(c.source.switch) || isSelected(c.target.switch)) &&
      matchesHealth(c, filters, highUtilization)
  );

  // Selected switches bring their direct neighbors, so that their cables can be shown.
  const connected = new Set(cables.flatMap((c) => [c.source.switch, c.target.switch]));
  switches = switches.filter((s) => connected.has(s.name) || (health === 'all' && isSelected(s.name)));
  return { switches, cables };
}
