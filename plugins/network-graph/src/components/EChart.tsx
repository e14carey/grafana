import { GraphChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { ECharts, init, use as registerModules } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import React, { useEffect, useRef } from 'react';
import { ChartOption, clampPositions, createFit, Positions, positionsAt, Size } from '../chart';

registerModules([GraphChart, TooltipComponent, CanvasRenderer]);

/** How long the switches take to move into place */
const SETTLE_MS = 3500;

interface Props extends Size {
  /** Without positions, the returned chart must use the force layout. */
  build: (positions?: Positions) => ChartOption;
  /** The graph is laid out from the start when this or the size changes. Otherwise positions are kept. */
  layoutKey: string;
}

interface GraphSeries {
  getData: () => {
    each: (callback: (index: number) => void) => void;
    getId: (index: number) => string;
    getItemLayout: (index: number) => [number, number];
  };
  forceLayout?: { step: (callback: (finished: boolean) => void) => void };
}

/** ECharts has no public API for the layout of a graph. */
function getSeries(chart: ECharts): GraphSeries {
  return (chart as unknown as { getModel: () => { getSeriesByIndex: (i: number) => GraphSeries } })
    .getModel()
    .getSeriesByIndex(0);
}

/** Where the switches are now */
function readPositions(chart: ECharts): Positions {
  const nodes = getSeries(chart).getData();
  const positions: Positions = new Map();
  nodes.each((index) => {
    const [x, y] = nodes.getItemLayout(index);
    positions.set(nodes.getId(index), { x, y });
  });
  return positions;
}

/**
 * Run the whole force layout at once and return every step, fitted to the chart. Left to run by
 * itself, it could leave the chart, and would start again at every data refresh.
 */
function computeSteps(chart: ECharts, forceOption: ChartOption, size: Size): Positions[] {
  chart.setOption(forceOption, { notMerge: true });
  const { forceLayout } = getSeries(chart);
  const steps = [readPositions(chart)];
  let finished = !forceLayout;
  while (!finished) {
    forceLayout!.step((done) => (finished = done));
    steps.push(readPositions(chart));
  }
  const fit = createFit(steps[steps.length - 1], size);
  return steps.map((step) => clampPositions(fit(step), size));
}

export function EChart({ build, layoutKey, width, height }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | null>(null);
  const latestBuild = useRef(build);
  const lastLayout = useRef<string | null>(null);
  /** The animation frame that is waiting, or 0 when the switches are not moving */
  const frame = useRef(0);

  useEffect(() => {
    const instance = init(container.current!);
    chart.current = instance;
    const stop = () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
    // Let go of the switches as soon as someone tries to drag one.
    instance.getZr().on('mousedown', stop);
    return () => {
      stop();
      instance.dispose();
      chart.current = null;
      lastLayout.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = chart.current;
    if (!instance) {
      return;
    }
    latestBuild.current = build;
    const size = { width, height };
    const resized = instance.getWidth() !== width || instance.getHeight() !== height;
    const changed = lastLayout.current !== layoutKey;
    const moving = frame.current !== 0;
    if (!changed && !resized) {
      // While the switches are moving, the next frame shows the new data.
      if (!moving) {
        instance.setOption(build(clampPositions(readPositions(instance), size)));
      }
      return;
    }

    cancelAnimationFrame(frame.current);
    frame.current = 0;
    lastLayout.current = layoutKey;
    if (resized) {
      instance.resize(size);
    }
    const steps = computeSteps(instance, build(), size);
    const last = steps.length - 1;
    // Resizing alone does not need the animation.
    const animate = (changed || moving) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    instance.setOption(build(steps[animate ? 0 : last]), { notMerge: true });
    if (!animate) {
      return;
    }
    const start = performance.now();
    const showNext = (now: number) => {
      const progress = Math.min(Math.max(now - start, 0) / SETTLE_MS, 1);
      instance.setOption(latestBuild.current(positionsAt(steps, progress)));
      frame.current = progress < 1 ? requestAnimationFrame(showNext) : 0;
    };
    frame.current = requestAnimationFrame(showNext);
  }, [build, layoutKey, width, height]);

  return <div ref={container} style={{ width, height }} data-testid="network-graph-chart" />;
}
