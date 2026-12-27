import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Button, Combobox, ComboboxOption, MultiCombobox, useStyles2 } from '@grafana/ui';
import React from 'react';
import { isFiltered, NO_FILTERS } from '../filters';
import { Filters, LinkHealth, Network } from '../types';

interface Props {
  /** Everything, before filtering */
  network: Network;
  visible: Network;
  filters: Filters;
  highUtilization: number;
  onChange: (filters: Filters) => void;
}

const toOptions = (values: Array<string | undefined>): Array<ComboboxOption<string>> =>
  [...new Set(values)]
    .filter((value) => value !== undefined)
    .sort()
    .map((value) => ({ label: value, value }));

const toValues = (options: Array<ComboboxOption<string>>) => options.map((option) => option.value);

export function FilterBar({ network, visible, filters, highUtilization, onChange }: Props) {
  const styles = useStyles2(getStyles);
  const healthOptions: Array<ComboboxOption<LinkHealth>> = [
    { label: 'All links', value: 'all' },
    { label: 'With errors or discards', value: 'problems' },
    { label: `Utilization ${highUtilization}% or more`, value: 'busy' },
    { label: 'Down', value: 'down' },
  ];
  const { switches, cables } = network;

  return (
    <div className={styles.bar}>
      <MultiCombobox
        aria-label="Switch or server"
        placeholder="Switch or server"
        width="auto"
        minWidth={20}
        maxWidth={45}
        options={toOptions(switches.map((s) => s.name))}
        value={filters.names}
        onChange={(selected) => onChange({ ...filters, names: toValues(selected) })}
      />
      <MultiCombobox
        aria-label="Role"
        placeholder="Role"
        width="auto"
        minWidth={16}
        maxWidth={35}
        options={toOptions(switches.map((s) => s.role))}
        value={filters.roles}
        onChange={(selected) => onChange({ ...filters, roles: toValues(selected) })}
      />
      <MultiCombobox
        aria-label="Model"
        placeholder="Model"
        width="auto"
        minWidth={20}
        maxWidth={45}
        options={toOptions(switches.map((s) => s.model))}
        value={filters.models}
        onChange={(selected) => onChange({ ...filters, models: toValues(selected) })}
      />
      <Combobox
        aria-label="Link health"
        width={28}
        options={healthOptions}
        value={filters.health}
        onChange={(selected) => onChange({ ...filters, health: selected.value })}
      />
      <Button variant="secondary" fill="text" disabled={!isFiltered(filters)} onClick={() => onChange(NO_FILTERS)}>
        Clear
      </Button>
      <span className={styles.count}>
        Showing {visible.switches.length} of {switches.length} switches and servers, {visible.cables.length} of{' '}
        {cables.length} cables
      </span>
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  bar: css({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing(1),
    paddingBottom: theme.spacing(1),
  }),
  count: css({
    marginLeft: 'auto',
    color: theme.colors.text.secondary,
    fontSize: theme.typography.bodySmall.fontSize,
  }),
});
