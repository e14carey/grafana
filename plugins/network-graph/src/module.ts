import { PanelPlugin } from '@grafana/data';
import { NetworkGraphPanel } from './components/NetworkGraphPanel';
import { PanelOptions } from './types';

export const plugin = new PanelPlugin<PanelOptions>(NetworkGraphPanel).setPanelOptions((builder) =>
  builder
    .addSliderInput({
      path: 'gravity',
      name: 'Gravity',
      description: 'Higher pulls the switches towards the center',
      defaultValue: 0.08,
      settings: { min: 0, max: 0.3, step: 0.01 },
    })
    .addNumberInput({
      path: 'repulsion',
      name: 'Repulsion',
      description: 'Higher pushes the switches further apart',
      defaultValue: 1000,
      settings: { min: 0, step: 50 },
    })
    .addNumberInput({
      path: 'linkLength',
      name: 'Link length',
      description: 'Preferred length of a cable',
      defaultValue: 120,
      settings: { min: 1, step: 10 },
    })
    .addSliderInput({
      path: 'highUtilization',
      name: 'High utilization',
      description: 'Percent of speed at which a cable matches the utilization filter',
      defaultValue: 80,
      settings: { min: 1, max: 100, step: 1 },
    })
);
