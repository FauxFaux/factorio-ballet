import type { StaticData } from '../types.ts';
import type { IconMap } from '../data/icon-map.ts';
import type { InserterPerformance } from '../data/inserter-performance.ts';
import type { ProgressionData } from './progression.ts';

export interface DatasetInput {
  staticData: StaticData;
  /** Optional for test and custom datasets; catalogue datasets load their sidecar on demand. */
  loadProgression?: () => Promise<ProgressionData>;
  iconMap: IconMap;
  /** Defaults to the upstream profile for datasets without custom inserter mechanics. */
  inserterPerformance?: InserterPerformance;
}
