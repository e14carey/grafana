import { css } from '@emotion/css';
import { GrafanaTheme2, LoadingState, PanelProps } from '@grafana/data';
import { useStyles2, useTheme2 } from '@grafana/ui';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildChart, layoutKey, Positions, Size } from '../chart';
import { buildNetwork, missingQueries } from '../data';
import { applyFilters, NO_FILTERS } from '../filters';
import { PanelOptions } from '../types';
import { EChart } from './EChart';
import { FilterBar } from './FilterBar';

export function NetworkGraphPanel({ data, options, width, height }: PanelProps<PanelOptions>) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const chartArea = useRef<HTMLDivElement>(null);

  // The filter bar can wrap onto more rows, so measure the space that is left for the graph.
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(chartArea.current!);
    return () => observer.disconnect();
  }, []);

  const network = useMemo(() => buildNetwork(data.series), [data.series]);
  const visible = useMemo(
    () => applyFilters(network, filters, options.highUtilization),
    [network, filters, options.highUtilization]
  );
  const build = useCallback(
    (positions?: Positions) => buildChart(visible, options, size, theme, positions),
    [visible, options, size, theme]
  );

  const missing = missingQueries(data.series);
  let message = '';
  if (missing.length > 0) {
    message =
      data.state === LoadingState.Loading
        ? 'Loading'
        : `No data in this time range from the query named: ${missing.join(', ')}`;
  } else if (visible.switches.length === 0) {
    message = 'Nothing matches the filters';
  }

  return (
    <div className={styles.panel} style={{ width, height }}>
      <FilterBar
        network={network}
        visible={visible}
        filters={filters}
        highUtilization={options.highUtilization}
        onChange={setFilters}
      />
      <div ref={chartArea} className={styles.chartArea}>
        {message ? (
          <div className={styles.message}>{message}</div>
        ) : (
          size.width > 0 &&
          size.height > 0 && <EChart build={build} layoutKey={layoutKey(visible, options)} {...size} />
        )}
      </div>
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  panel: css({
    display: 'flex',
    flexDirection: 'column',
  }),
  chartArea: css({
    flex: 1,
    minHeight: 0,
    position: 'relative',
    overflow: 'hidden',
  }),
  message: css({
    display: 'flex',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    color: theme.colors.text.secondary,
  }),
});
