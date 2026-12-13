import './layout.css';
import { useMemo } from 'preact/hooks';
import { buildRailBrick } from '../../bp/rail-blueprint.ts';
import { RailBlueprintPreview } from '../rail-blueprint-preview.tsx';
import {
  InputStationFootprints,
  OutputStationFootprints,
  inputStationFootprintStops,
  outputStationFootprintStops,
} from './station-footprint.tsx';
import type { CellLayout } from '../../compute/layout.ts';
import type { FactoryModule } from '../../compute/modules.ts';
import type {
  AttachedModuleConnection,
  AttachedStationConnection,
} from '../../compute/module-port-connections.ts';
import type { ResourceId } from '../../types.ts';
import { useDataset } from '../../dataset/context.tsx';
import { stackedRailStations } from '../cell/rail-mode.ts';
import { ModuleFootprints } from './module-footprints.tsx';

const NO_MODULES: FactoryModule[] = [];
const NO_CONNECTIONS: AttachedModuleConnection[] = [];
const NO_STATION_CONNECTIONS: AttachedStationConnection[] = [];

export function CellLayoutSurface({
  layout,
  onFrozenModulesChange,
  onModuleRotationsChange,
  inputs,
  outputs,
  modules = NO_MODULES,
  connections = NO_CONNECTIONS,
  stationConnections = NO_STATION_CONNECTIONS,
  stackedStations = stackedRailStations(inputs.length, outputs.length),
  zeroInputRegionRecipes,
}: {
  layout: CellLayout;
  onFrozenModulesChange?: (positions: NonNullable<CellLayout['frozenModules']>) => void;
  onModuleRotationsChange?: (rotations: NonNullable<CellLayout['moduleRotations']>) => void;
  inputs: ResourceId[];
  outputs: ResourceId[];
  modules?: FactoryModule[];
  connections?: AttachedModuleConnection[];
  stationConnections?: AttachedStationConnection[];
  /** Uses the same input-station arrangement as the cell's embedded rail radar. */
  stackedStations?: boolean;
  zeroInputRegionRecipes?: ReadonlySet<string>;
}) {
  const { data } = useDataset();
  const blueprint = useMemo(
    () => buildRailBrick(stackedStations ? -inputs.length : inputs.length, outputs.length),
    [inputs.length, outputs.length, stackedStations],
  );
  if (!('blueprint' in blueprint)) throw new Error('rail brick builder returned a book');
  const stationStops = useMemo(
    () => inputStationFootprintStops(blueprint.blueprint, inputs.length, stackedStations, data),
    [blueprint, inputs.length, stackedStations, data],
  );
  const outputStationStops = useMemo(
    () => outputStationFootprintStops(blueprint.blueprint, outputs.length, data),
    [blueprint, outputs.length, data],
  );

  return (
    <div class="cell-layout-panel">
      <section class="cell-layout" aria-label="Layout">
        <RailBlueprintPreview blueprint={blueprint.blueprint} embedded />
        <InputStationFootprints stops={stationStops} resources={inputs} />
        <OutputStationFootprints stops={outputStationStops} resources={outputs} />
        <ModuleFootprints
          moduleRotations={layout.moduleRotations}
          onModuleRotationsChange={onModuleRotationsChange}
          frozenModules={layout.frozenModules}
          onFrozenModulesChange={onFrozenModulesChange}
          modules={modules}
          connections={connections}
          stationConnections={stationConnections}
          inputStationStops={stationStops}
          outputStationStops={outputStationStops}
          zeroInputRegionRecipes={zeroInputRegionRecipes}
        />
      </section>
    </div>
  );
}
