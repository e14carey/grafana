import { createDataFrame, createTheme, DataFrame, FieldType } from '@grafana/data';
import { buildChart, cableColor, cableCurves, createFit, labelCorners, layoutKey, positionsAt } from './chart';
import { buildNetwork, missingQueries } from './data';
import { applyFilters, NO_FILTERS } from './filters';
import { cableTooltip, formatUptime, switchTooltip } from './tooltip';
import { Filters, PanelOptions } from './types';

const OPTIONS: PanelOptions = { gravity: 0.03, repulsion: 1000, linkLength: 80, highUtilization: 80 };
const SIZE = { width: 800, height: 600 };

const sample = (refId: string, labels: Record<string, string>, value = 1): DataFrame =>
  createDataFrame({
    refId,
    fields: [
      { name: 'Time', type: FieldType.time, values: [0] },
      { name: 'Value', type: FieldType.number, values: [value], labels },
    ],
  });
const sw = (instance: string, role: string, model: string) => sample('switches', { instance, role, model });
const port = (refId: string, instance: string, n: number, value: number) =>
  sample(refId, { instance, ifName: `Ethernet${n}` }, value);
const lldp = (instance: string, local: number, remote: string, remotePort: number) =>
  sample('neighbors', {
    instance,
    lldpLocPortId: `Ethernet${local}`,
    lldpRemSysName: remote,
    lldpRemPortId: `Ethernet${remotePort}`,
  });

/** core1 - leaf1 with one cable, and leaf1 - tor1 with two. Every cable is reported by both ends. */
function series(): DataFrame[] {
  return [
    sw('core1', 'core', 'A'),
    sw('leaf1', 'leaf', 'B'),
    sw('tor1', 'tor', 'B'),
    lldp('tor1', 1, 'leaf1', 3),
    lldp('tor1', 2, 'leaf1', 4),
    lldp('leaf1', 3, 'tor1', 1),
    lldp('leaf1', 4, 'tor1', 2),
    lldp('leaf1', 1, 'core1', 1),
    lldp('core1', 1, 'leaf1', 1),
    ...[1, 3, 4].flatMap((n) => [port('speed', 'leaf1', n, 1e5), port('status', 'leaf1', n, n === 1 ? 2 : 1)]),
    port('outBps', 'leaf1', 3, 10e9),
    port('inBps', 'leaf1', 3, 30e9),
    port('outBps', 'leaf1', 4, 90e9),
    port('inBps', 'leaf1', 4, 20e9),
    port('inErrors', 'leaf1', 3, 7),
    port('outErrors', 'leaf1', 3, 0),
  ];
}
const without = (...refIds: string[]) => series().filter((f) => !refIds.includes(f.refId!));
const filter = (filters: Partial<Filters>) => {
  const { switches, cables } = applyFilters(buildNetwork(series()), { ...NO_FILTERS, ...filters }, 80);
  return [switches.map((s) => s.name), cables.map((c) => c.source.name)];
};

describe('buildNetwork', () => {
  it('keeps parallel cables separate and counts each cable once, upstream end first', () => {
    const { cables } = buildNetwork(series());
    expect(cables.map((c) => [c.source.switch, c.source.name, c.target.switch, c.target.name])).toEqual([
      ['core1', 'Ethernet1', 'leaf1', 'Ethernet1'],
      ['leaf1', 'Ethernet3', 'tor1', 'Ethernet1'],
      ['leaf1', 'Ethernet4', 'tor1', 'Ethernet2'],
    ]);
  });

  it.each(['leaf1', 'tor1'])('finds the same cables when only %s reports them', (reporter) => {
    const other = reporter === 'leaf1' ? 'tor1' : 'leaf1';
    const oneSided = series().filter((f) => f.refId !== 'neighbors' || f.fields[1].labels!.instance !== other);
    const ids = (frames: DataFrame[]) => buildNetwork(frames).cables.map((c) => c.id);
    expect(ids(oneSided)).toEqual(ids(series()));
  });

  it('reads traffic from whichever end has it', () => {
    const cable = buildNetwork(series()).cables[1];
    expect([cable.downstreamBps, cable.upstreamBps, cable.utilization]).toEqual([10e9, 30e9, 0.3]);

    const fromTor = [...without('outBps', 'inBps'), port('inBps', 'tor1', 1, 10e9), port('outBps', 'tor1', 1, 30e9)];
    const mirrored = buildNetwork(fromTor).cables[1];
    expect([mirrored.downstreamBps, mirrored.upstreamBps, mirrored.utilization]).toEqual([10e9, 30e9, 0.3]);
  });

  it('includes neighbors that are not monitored', () => {
    const { switches } = buildNetwork([...series(), lldp('leaf1', 9, 'mystery', 1)]);
    expect(switches.find((s) => s.name === 'mystery')).toMatchObject({ monitored: false, role: 'unknown' });
  });

  it('accepts table frames with labels as columns', () => {
    const table = createDataFrame({
      refId: 'switches',
      fields: [
        { name: 'instance', type: FieldType.string, values: ['a', 'b'] },
        { name: 'role', type: FieldType.string, values: ['core', 'leaf'] },
        { name: 'Value', type: FieldType.number, values: [1, 1] },
      ],
    });
    expect(buildNetwork([table]).switches.map((s) => [s.name, s.role])).toEqual([
      ['a', 'core'],
      ['b', 'leaf'],
    ]);
  });

  it('names the required queries that have no data', () => {
    expect(missingQueries(series())).toEqual([]);
    expect(missingQueries(without('neighbors'))).toEqual(['neighbors']);
  });
});

describe('applyFilters', () => {
  const [E1, E3, E4] = ['Ethernet1', 'Ethernet3', 'Ethernet4'];
  it.each<[string, Partial<Filters>, string[], string[]]>([
    ['nothing', {}, ['core1', 'leaf1', 'tor1'], [E1, E3, E4]],
    ['a switch, with its neighbors', { names: ['tor1'] }, ['leaf1', 'tor1'], [E3, E4]],
    ['roles', { roles: ['core', 'leaf'] }, ['core1', 'leaf1'], [E1]],
    ['a role without cables', { roles: ['core', 'tor'] }, ['core1', 'tor1'], []],
    ['a model', { models: ['B'] }, ['leaf1', 'tor1'], [E3, E4]],
    ['errors', { health: 'problems' }, ['leaf1', 'tor1'], [E3]],
    ['high utilization', { health: 'busy' }, ['leaf1', 'tor1'], [E4]],
    ['down', { health: 'down' }, ['core1', 'leaf1'], [E1]],
    ['a combination', { names: ['leaf1'], models: ['B'], health: 'busy' }, ['leaf1', 'tor1'], [E4]],
    ['a combination with no match', { names: ['core1'], health: 'busy' }, [], []],
  ])('filters by %s', (_, filters, switches, cables) => {
    expect(filter(filters)).toEqual([switches, cables]);
  });
});

describe('chart', () => {
  it('gives parallel cables different curves and a single cable a straight line', () => {
    const { cables } = buildNetwork(series());
    const curves = cableCurves(cables);
    expect(curves.get(cables[0].id)).toBe(0);
    expect(curves.get(cables[1].id)).toBe(-curves.get(cables[2].id)!);
    expect(curves.get(cables[1].id)).not.toBe(0);
  });

  it('draws one link per cable and marks problems', () => {
    const chart = buildChart(buildNetwork(series()), OPTIONS, SIZE, createTheme());
    const [graph] = chart.series as Array<{ links: Array<{ lineStyle: { type: string } }>; data: unknown[] }>;
    expect(graph.data).toHaveLength(3);
    expect(graph.links.map((l) => l.lineStyle.type)).toEqual(['dotted', 'dashed', 'solid']);
  });

  it('draws servers as light orange circles below the switches', () => {
    const network = buildNetwork([...series(), sw('server1', 'server', 'C'), lldp('server1', 1, 'tor1', 46)]);
    expect(network.cables.at(-1)).toMatchObject({ source: { switch: 'tor1' }, target: { switch: 'server1' } });
    const [graph] = buildChart(network, OPTIONS, SIZE, createTheme()).series as Array<{ data: unknown[] }>;
    const server = { id: 'server1', symbol: 'circle', itemStyle: { color: '#FFB357' } };
    expect(graph.data).toContainEqual(
      expect.objectContaining({ ...server, itemStyle: expect.objectContaining(server.itemStyle) })
    );
    expect(graph.data.filter((d) => (d as { symbol: string }).symbol === 'circle')).toHaveLength(1);
  });

  it('colors cables by speed, with errors and discards in red', () => {
    const color = (...extra: DataFrame[]) =>
      cableColor(buildNetwork([...without('speed', 'inErrors', 'outErrors'), ...extra]).cables[1]);
    expect(color(port('speed', 'leaf1', 3, 1e5))).toBe('#73BF69');
    expect(color(port('speed', 'leaf1', 3, 1e4))).toBe('#5794F2');
    expect(color(port('speed', 'leaf1', 3, 25e3))).toBe('#B877D9');
    expect(color()).toBe('#8E8E8E');
    expect(color(port('speed', 'leaf1', 3, 1e4), port('outErrors', 'tor1', 1, 5))).toBe('#F2495C');
    expect(color(port('speed', 'leaf1', 3, 1e4), port('outDiscards', 'tor1', 1, 5))).toBe('#F2495C');
  });

  it('attaches names to the top right, or another corner when there is no room', () => {
    const corners = labelCorners(
      new Map([
        ['open', { x: 200, y: 300 }],
        ['right-edge', { x: 780, y: 300 }],
        ['top-edge', { x: 400, y: 12 }],
        ['blocked', { x: 200, y: 500 }],
        ['blocker', { x: 245, y: 480 }],
      ]),
      SIZE
    );
    expect(corners.get('open')).toEqual({ right: true, top: true });
    expect(corners.get('right-edge')).toEqual({ right: false, top: true });
    expect(corners.get('top-edge')).toEqual({ right: true, top: false });
    expect(corners.get('blocked')).toEqual({ right: false, top: true });
  });

  it('shrinks a layout that is too large, and only centers a small one', () => {
    const fit = (x: number, y: number) => {
      const settled = new Map([
        ['a', { x: 0, y: 0 }],
        ['b', { x, y }],
      ]);
      return [...createFit(settled, SIZE)(settled).values()];
    };
    expect(fit(100, 100)).toEqual([
      { x: 350, y: 250 },
      { x: 450, y: 350 },
    ]);
    for (const { x, y } of fit(5000, 5000)) {
      expect(x > 0 && x < SIZE.width && y > 0 && y < SIZE.height).toBe(true);
    }
  });

  it('animates from the first step to the last', () => {
    const steps = [0, 100, 110].map((x) => new Map([['a', { x, y: 0 }]]));
    const xAt = (progress: number) => positionsAt(steps, progress).get('a')!.x;
    expect([xAt(0), xAt(1)]).toEqual([0, 110]);
    expect(xAt(0.5)).toBeCloseTo(25);
  });

  it('only lays out again when the graph changes, not its values', () => {
    const key = (frames: DataFrame[]) => layoutKey(buildNetwork(frames), OPTIONS);
    expect(key(without('outBps'))).toBe(key(series()));
    expect(key([...series(), sw('new', 'tor', 'B')])).not.toBe(key(series()));
  });
});

describe('tooltips', () => {
  it('shows 0 and missing counters differently', () => {
    const text = cableTooltip(buildNetwork(series()).cables[1]).textContent;
    expect(text).toContain('Errors at leaf17 in, 0 out');
    expect(text).toContain('Errors at tor1no data in, no data out');
    expect(text).toContain('leaf1 → tor110.0 Gb/s (10%)');
  });

  it('never turns names into HTML', () => {
    const name = '<img src=x onerror=alert(1)>';
    const { switches, cables } = buildNetwork([sw(name, 'leaf', name), lldp(name, 1, 'tor1', 1)]);
    for (const tooltip of [switchTooltip(switches[0], 1), cableTooltip(cables[0])]) {
      expect(tooltip.querySelector('img')).toBeNull();
      expect(tooltip.textContent).toContain(name);
    }
  });

  it('formats uptime', () => {
    expect(formatUptime(90061)).toBe('1d 1h 1m');
  });
});
