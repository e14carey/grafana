import { GrafanaTheme2 } from '@grafana/data';
import type { GraphSeriesOption } from 'echarts/charts';
import type { TooltipComponentOption } from 'echarts/components';
import type { ComposeOption } from 'echarts/core';
import { roleLevel, SERVER_ROLE } from './data';
import { cableTooltip, switchTooltip } from './tooltip';
import { Cable, Network, PanelOptions } from './types';

export type ChartOption = ComposeOption<GraphSeriesOption | TooltipComponentOption>;

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}
/** By switch name, in pixels from the top left of the chart */
export type Positions = Map<string, Point>;

const SWITCH_COLOR = '#5794F2';
const SERVER_COLOR = '#FFB357';
const UNKNOWN_COLOR = '#8E8E8E';
const PROBLEM_COLOR = '#F2495C';
/** By Gb/s */
const SPEED_COLORS: Record<number, string> = { 100: '#73BF69', 10: '#5794F2' };
const OTHER_SPEED_COLOR = '#B877D9';
const CURVE_SPACING = 0.16;
/** Width and height of a switch */
const SYMBOL_SIZE = [38, 22];
/** A rectangle with round corners. The built-in one stretches its corners unless it is square. */
const SYMBOL = roundRectPath(SYMBOL_SIZE[0], SYMBOL_SIZE[1], 5);
/** Width and height of a server, which is a circle */
const SERVER_SIZE = [20, 20];
const MAX_LABEL_WIDTH = 140;
const LABEL_HEIGHT = 14;
/** Roughly, for the 12 pixel font of the names */
const CHARACTER_WIDTH = 7;
/** Between the corner of a switch and its name */
const LABEL_DISTANCE = 2;
/** Leaves room for the names, which are wider than the switches */
const MARGIN = MAX_LABEL_WIDTH / 2 + 10;

/** Errors and discards take priority over everything else. */
export function cableColor(cable: Cable): string {
  if (cable.hasProblems) {
    return PROBLEM_COLOR;
  }
  if (cable.up === false || cable.speedBps === undefined) {
    return UNKNOWN_COLOR;
  }
  return SPEED_COLORS[cable.speedBps / 1e9] ?? OTHER_SPEED_COLOR;
}

function roundRectPath(width: number, height: number, radius: number): string {
  const corner = (x: number, y: number) => `a${radius},${radius} 0 0 1 ${x * radius},${y * radius}`;
  return [
    `path://M${radius},0`,
    `H${width - radius}${corner(1, 1)}`,
    `V${height - radius}${corner(-1, 1)}`,
    `H${radius}${corner(-1, -1)}`,
    `V${radius}${corner(1, -1)}Z`,
  ].join('');
}

/** The corner of a switch that its name is attached to */
export interface Corner {
  right: boolean;
  top: boolean;
}
/** In order of preference */
const CORNERS: Corner[] = [
  { right: true, top: true },
  { right: false, top: true },
  { right: true, top: false },
  { right: false, top: false },
];

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function labelBox(name: string, { x, y }: Point, [symbolWidth, symbolHeight]: number[], { right, top }: Corner): Box {
  const width = Math.min(name.length * CHARACTER_WIDTH, MAX_LABEL_WIDTH);
  const nearX = x + (right ? 1 : -1) * (symbolWidth / 2 + LABEL_DISTANCE);
  const nearY = y + (top ? -1 : 1) * (symbolHeight / 2 + LABEL_DISTANCE);
  return {
    left: right ? nearX : nearX - width,
    right: right ? nearX + width : nearX,
    top: top ? nearY - LABEL_HEIGHT : nearY,
    bottom: top ? nearY : nearY + LABEL_HEIGHT,
  };
}

/**
 * Where to attach each name: the top right, unless it would leave the chart there or cover
 * another switch or name. The top right is also used when no corner is free.
 */
export function labelCorners(positions: Positions, size: Size, servers = new Set<string>()): Map<string, Corner> {
  const symbolSize = (name: string) => (servers.has(name) ? SERVER_SIZE : SYMBOL_SIZE);
  const taken: Box[] = [...positions].map(([name, { x, y }]) => {
    const [width, height] = symbolSize(name);
    return { left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 };
  });
  const isFree = (box: Box) =>
    box.left >= 0 &&
    box.right <= size.width &&
    box.top >= 0 &&
    box.bottom <= size.height &&
    !taken.some((t) => box.left < t.right && box.right > t.left && box.top < t.bottom && box.bottom > t.top);
  return new Map(
    [...positions].map(([name, point]): [string, Corner] => {
      const corner = CORNERS.find((c) => isFree(labelBox(name, point, symbolSize(name), c))) ?? CORNERS[0];
      taken.push(labelBox(name, point, symbolSize(name), corner));
      return [name, corner];
    })
  );
}

function labelPlacement({ right, top }: Corner) {
  return {
    position: [right ? '100%' : '0%', top ? '0%' : '100%'],
    offset: [right ? LABEL_DISTANCE : -LABEL_DISTANCE, top ? -LABEL_DISTANCE : LABEL_DISTANCE],
    align: right ? ('left' as const) : ('right' as const),
    verticalAlign: top ? ('bottom' as const) : ('top' as const),
  };
}

/** Curve for each cable id, spread evenly around a straight line between each pair of switches. */
export function cableCurves(cables: Cable[]): Map<string, number> {
  const pairs = new Map<string, Cable[]>();
  for (const cable of cables) {
    const pair = JSON.stringify([cable.source.switch, cable.target.switch]);
    pairs.set(pair, [...(pairs.get(pair) ?? []), cable]);
  }
  return new Map(
    [...pairs.values()].flatMap((group) =>
      group.map((cable, i): [string, number] => [cable.id, (i - (group.length - 1) / 2) * CURVE_SPACING])
    )
  );
}

/** Starting positions for the force layout: one row per role, core at the top. */
function startPositions({ switches }: Network, size: Size): Positions {
  const levels = [...new Set(switches.map((s) => roleLevel(s.role)))].sort();
  return new Map(
    levels.flatMap((level, row) => {
      const group = switches.filter((s) => roleLevel(s.role) === level);
      return group.map((s, i): [string, Point] => [
        s.name,
        { x: ((i + 0.5) / group.length) * size.width, y: ((row + 0.5) / levels.length) * size.height },
      ]);
    })
  );
}

/**
 * Returns a function that moves positions so that the given ones are centered, and shrunk if they
 * are larger than the chart. Each direction shrinks on its own, so that a wide chart is filled.
 */
export function createFit(settled: Positions, size: Size): (positions: Positions) => Positions {
  const points = [...settled.values()];
  const fitAxis = (values: number[], length: number) => {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const scale = Math.min(1, Math.max(length - 2 * MARGIN, 1) / Math.max(max - min, 1));
    return (value: number) => length / 2 + (value - (min + max) / 2) * scale;
  };
  const fitX = fitAxis(
    points.map((p) => p.x),
    size.width
  );
  const fitY = fitAxis(
    points.map((p) => p.y),
    size.height
  );
  return (positions) => new Map([...positions].map(([name, p]) => [name, { x: fitX(p.x), y: fitY(p.y) }]));
}

/**
 * Positions at a moment in the animation, where progress goes from 0 to 1. Nearly all movement is
 * in the first few steps, so those are played slowly and the rest ever faster.
 */
export function positionsAt(steps: Positions[], progress: number): Positions {
  const step = Math.pow(progress, 3) * (steps.length - 1);
  const from = steps[Math.floor(step)];
  const to = steps[Math.ceil(step)];
  const part = step - Math.floor(step);
  return new Map(
    [...from].map(([name, a]) => {
      const b = to.get(name) ?? a;
      return [name, { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part }];
    })
  );
}

/** Keep switches that were dragged out of the chart within it. */
export function clampPositions(positions: Positions, size: Size): Positions {
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  return new Map([...positions].map(([name, p]) => [name, { x: clamp(p.x, size.width), y: clamp(p.y, size.height) }]));
}

/**
 * ECharts scales the graph to the outermost points. Invisible points in two corners keep
 * positions equal to pixels, so that nothing moves when a switch is dragged.
 */
function cornerPoints(size: Size) {
  return [
    { x: 0, y: 0 },
    { x: size.width, y: size.height },
  ].map((point, i) => ({
    ...point,
    id: `\0corner${i}`,
    name: `\0corner${i}`,
    symbolSize: 0,
    label: { show: false },
  }));
}

/** Changes when the graph itself changes, and stays the same when only the values do. */
export function layoutKey(network: Network, options: PanelOptions): string {
  const { gravity, repulsion, linkLength } = options;
  return JSON.stringify([
    network.switches.map((s) => s.name),
    network.cables.map((c) => c.id),
    [gravity, repulsion, linkLength],
  ]);
}

/** With positions the switches are placed there. Without, the force layout decides, starting from rows by role. */
export function buildChart(
  network: Network,
  options: PanelOptions,
  size: Size,
  theme: GrafanaTheme2,
  fixedPositions?: Positions
): ChartOption {
  const { switches, cables } = network;
  const curves = cableCurves(cables);
  const positions = fixedPositions ?? startPositions(network, size);
  const servers = new Set(switches.filter((s) => s.role === SERVER_ROLE).map((s) => s.name));
  const corners = labelCorners(positions, size, servers);
  const switchesByName = new Map(switches.map((s) => [s.name, s]));
  const cablesById = new Map(cables.map((c) => [c.id, c]));
  const cableCount = (name: string) =>
    cables.filter((c) => c.source.switch === name || c.target.switch === name).length;
  // Scale the forces so that the graph suits both large and small panels.
  const scale = Math.min(size.width, size.height) / 600;

  return {
    animation: false, // EChart.tsx animates the layout itself
    tooltip: {
      confine: true,
      backgroundColor: theme.colors.background.elevated,
      borderColor: theme.colors.border.medium,
      textStyle: { color: theme.colors.text.primary, fontSize: 12, fontFamily: theme.typography.fontFamily },
      formatter: (params) => {
        const item = Array.isArray(params) ? params[0] : params;
        const id = item.data && typeof item.data === 'object' && 'id' in item.data ? String(item.data.id) : '';
        const cable = item.dataType === 'edge' ? cablesById.get(id) : undefined;
        const found = item.dataType === 'node' ? switchesByName.get(id) : undefined;
        return cable ? cableTooltip(cable) : found ? switchTooltip(found, cableCount(found.name)) : '';
      },
    },
    series: [
      {
        id: 'network',
        type: 'graph',
        layout: fixedPositions ? 'none' : 'force',
        force: {
          gravity: options.gravity,
          repulsion: options.repulsion * scale,
          edgeLength: options.linkLength * scale,
          friction: 0.5, // higher moves the switches more before they settle
          layoutAnimation: true,
        },
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        draggable: true,
        roam: true,
        scaleLimit: { min: 0.3, max: 5 },
        label: {
          show: true,
          width: MAX_LABEL_WIDTH,
          overflow: 'truncate',
          // Keeps names readable where cables pass behind them.
          textBorderColor: theme.colors.background.primary,
          textBorderWidth: 4,
          color: theme.colors.text.primary,
          formatter: '{b}',
        },
        emphasis: { focus: 'adjacency' },
        data: [
          ...switches.map((s) => ({
            id: s.name,
            name: s.name,
            ...positions.get(s.name),
            symbol: s.role === SERVER_ROLE ? 'circle' : SYMBOL,
            symbolSize: s.role === SERVER_ROLE ? SERVER_SIZE : SYMBOL_SIZE,
            itemStyle: { color: s.role === SERVER_ROLE ? SERVER_COLOR : SWITCH_COLOR, opacity: 1 },
            label: labelPlacement(corners.get(s.name)!),
          })),
          ...(fixedPositions ? cornerPoints(size) : []),
        ],
        links: cables.map((c) => ({
          id: c.id,
          source: c.source.switch,
          target: c.target.switch,
          lineStyle: {
            color: cableColor(c),
            width: 1.5 + 3 * Math.min(c.utilization ?? 0, 1),
            type: c.up === false ? 'dotted' : c.hasProblems ? 'dashed' : 'solid',
            curveness: curves.get(c.id),
            opacity: 0.85,
          },
        })),
      },
    ],
  };
}
