export interface PanelOptions {
  gravity: number;
  repulsion: number;
  linkLength: number;
  /** Percent of a cable's speed */
  highUtilization: number;
}

/** Counters are undefined when there is no data, which is different from 0. */
export interface Port {
  switch: string;
  name: string;
  up?: boolean;
  speedBps?: number;
  outBps?: number;
  inBps?: number;
  inErrors?: number;
  outErrors?: number;
  inDiscards?: number;
  outDiscards?: number;
}

/** A switch, or a server that is connected to one */
export interface Switch {
  name: string;
  /** False for a neighbor that is only seen over LLDP */
  monitored: boolean;
  role: string;
  model?: string;
  description?: string;
  uptimeSeconds?: number;
  portsUp?: number;
  portsTotal?: number;
  sentBps?: number;
  receivedBps?: number;
  errors?: number;
  discards?: number;
}

/** One physical cable. The source is the upstream end. */
export interface Cable {
  id: string;
  source: Port;
  target: Port;
  up?: boolean;
  speedBps?: number;
  /** Source to target */
  downstreamBps?: number;
  /** Target to source */
  upstreamBps?: number;
  /** The busier direction, 0 to 1 */
  utilization?: number;
  /** Errors or discards */
  hasProblems: boolean;
}

export interface Network {
  switches: Switch[];
  cables: Cable[];
}

export type LinkHealth = 'all' | 'problems' | 'busy' | 'down';

export interface Filters {
  names: string[];
  roles: string[];
  models: string[];
  health: LinkHealth;
}
