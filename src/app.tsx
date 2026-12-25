import './app.css';
import { useMemo, useRef, useState } from 'preact/hooks';
import { cellInterface, hasRecipe, newCell, scopeOf, withRecipe, type Cell } from './cell.ts';
import { resolveChosen } from './data/index.ts';
import { field, type State } from './ts.ts';
import type { MachineId, ResourceId } from './types.ts';
import type { KernelProblem } from './compute/kernel-problems.ts';
import type { UrlState } from './boot/url-handler.tsx';
import { CellList } from './components/cell-list.tsx';
import { DebugButton } from './components/debug-button.tsx';
import { FromAir } from './components/from-air.tsx';
import { FromAirButton } from './components/from-air-button.tsx';
const { ImportButton } = await import('./components/import-button.tsx');
import { ModuleBar } from './components/module.tsx';
import { ProgressSlider } from './components/progress-slider.tsx';
import { RecipeList } from './components/recipe-list.tsx';
import { UnlitFilter } from './components/unlit-module-icon.tsx';
import { RecipeSuggestions } from './components/recipe-suggestions/recipe-suggestions.tsx';
import { RailBlueprintButton } from './components/rail-blueprint-button.tsx';
import { RailBlueprints } from './components/rail-blueprints.tsx';
import { KernelDebugButton } from './components/kernel-debug-button.tsx';
import { KernelDebug, kernelCustomStateFor } from './components/kernel-debug.tsx';
import { RoutingDebug } from './components/routing-debug.tsx';
import { LaneRoutingDebug } from './components/lane-routing-debug.tsx';
import { LaneRoutingDebugButton, RoutingDebugButton } from './components/routing-debug-button.tsx';
import { SwitchVersion } from './components/switch-version.tsx';
import { useDataset } from './dataset/context.tsx';

export function App({ uss }: { uss: State<UrlState> }) {
  const [selectedResource, setSelectedResource] = useState<ResourceId>();
  const ds = useDataset();
  const { data } = ds;
  const [us, setUs] = uss;
  const recipeSearch = field(uss, 'cs');
  const gp = field(uss, 'gp');
  // the slider is in whole percent, everything downstream in `complexity`'s own 0-to-1 scale
  const progress = gp[0] / 100;
  /* Which modules the cells mean by "a speed module" and "a productivity module", and which beacon
   * the speed ones overflow into, plus the belt reserved for future throughput checks. Resolved here
   * so the cells are handed the modules and beacon rather than a preference to re-resolve — and
   * memoised, because a cell's solution is memoised against this. */
  const chosen = useMemo(
    () => resolveChosen(ds, us.mo, us.be, us.bt, progress, us.fu),
    [ds, us.mo, us.be, us.bt, progress, us.fu],
  );
  const debugProblem = (problem: KernelProblem) =>
    setUs((prev) => {
      const kp = kernelCustomStateFor(problem, prev.kp, ds.data);
      if (!kp) return prev;
      return {
        ...prev,
        kd: {},
        rd: undefined,
        lr: undefined,
        kp,
      };
    });

  /* The cell being worked on, if any: what a recipe added from the search joins, and what the
   * search's `@in`/`@out` queries mean. Nothing else in the app needs to know which cell that is. */
  const cell = us.cl[us.ci];
  const recipeCell = useRef<Cell | undefined>(undefined);
  if (!sameRecipeCell(recipeCell.current, cell)) {
    recipeCell.current = cell
      ? { entries: cell.entries, imports: cell.imports, exports: cell.exports }
      : undefined;
  }
  const searchCell = recipeCell.current;
  const scope = useMemo(
    () =>
      searchCell ? scopeOf(cellInterface(data, searchCell, { ds, progress, chosen })) : undefined,
    [ds, data, searchCell, progress, chosen],
  );

  /* Both branches write `cl` and `ci` together, which is why this is not two `field` setters: the
   * first recipe added with no cell to put it in makes one, and that one becomes the cell being
   * worked on. */
  const addRecipe = (recipe: string, machine: MachineId | undefined) =>
    setUs((prev) =>
      prev.cl[prev.ci]
        ? {
            ...prev,
            cl: prev.cl.map((c, i) => (i === prev.ci ? withRecipe(c, recipe, machine) : c)),
          }
        : { ...prev, cl: [...prev.cl, newCell(recipe, machine)], ci: prev.cl.length },
    );

  return (
    <main>
      {/* a `filter: url()` is looked up by id across the whole document, and both the header's
          pickers and the cells' speed boxes wear this one, so it is defined once here */}
      <UnlitFilter />
      <header class="app-head">
        <h1>faucalc</h1>
        <div class="app-head-defaults">
          <ProgressSlider progress={gp} />
          <ModuleBar
            modules={field(uss, 'mo')}
            beacon={field(uss, 'be')}
            belt={field(uss, 'bt')}
            progress={progress}
          />
        </div>
        <div class="app-head-advanced">
          <SwitchVersion />
          <div class="app-head-actions">
            <ImportButton
              onAddCell={(cell) =>
                setUs((prev) => ({ ...prev, cl: [...prev.cl, cell], ci: prev.cl.length }))
              }
            />
            <DebugButton uss={uss} />
            <FromAirButton uss={uss} />
            <RailBlueprintButton uss={uss} />
            <KernelDebugButton uss={uss} />
            <RoutingDebugButton uss={uss} />
            <LaneRoutingDebugButton uss={uss} />
          </div>
        </div>
      </header>
      {us.rb ? (
        <RailBlueprints
          size={us.rb}
          onSizeChange={(update) => setUs((prev) => ({ ...prev, rb: prev.rb && update(prev.rb) }))}
        />
      ) : us.rd ? (
        <RoutingDebug state={field(uss, 'rd')} />
      ) : us.lr ? (
        <LaneRoutingDebug state={field(uss, 'lr')} />
      ) : us.kd ? (
        <KernelDebug progress={progress} chosen={chosen} custom={field(uss, 'kp')} />
      ) : us.fa ? (
        <FromAir mode={field(uss, 'fa')} progress={progress} />
      ) : (
        <>
          <CellList
            cells={field(uss, 'cl')}
            active={field(uss, 'ci')}
            progress={progress}
            chosen={chosen}
            setSearch={recipeSearch[1]}
            onDebugProblem={debugProblem}
          />
          <div class="columns">
            <RecipeList
              search={recipeSearch}
              progress={progress}
              scope={scope}
              onAdd={addRecipe}
              onResourcePick={setSelectedResource}
              inCell={(recipe) => !!cell && hasRecipe(cell, recipe)}
              chosen={chosen}
            />
            <RecipeSuggestions
              chosen={chosen}
              resource={selectedResource}
              search={recipeSearch[0]}
              cell={searchCell}
              progress={progress}
              onAdd={(recipe) => addRecipe(recipe, undefined)}
              inCell={(recipe) => !!cell && hasRecipe(cell, recipe)}
              onMakeExplicit={(resource, direction) =>
                setUs((previous) => ({
                  ...previous,
                  cl: previous.cl.map((candidate, index) =>
                    index !== previous.ci
                      ? candidate
                      : {
                          ...candidate,
                          imports:
                            direction === 'import'
                              ? [...(candidate.imports ?? []), resource]
                              : candidate.imports?.filter((id) => id !== resource),
                          exports:
                            direction === 'export'
                              ? [...(candidate.exports ?? []), resource]
                              : candidate.exports?.filter((id) => id !== resource),
                        },
                  ),
                }))
              }
            />
          </div>
        </>
      )}
    </main>
  );
}

// Search and suggestions use per-recipe flows. Machine and module choices can change the
// burner fuel flows, while the number of machines only changes the solved cell's rates.
function sameRecipeCell(previous: Cell | undefined, cell: Cell | undefined): boolean {
  if (previous === cell) return true;
  if (
    !previous ||
    !cell ||
    previous.imports !== cell.imports ||
    previous.exports !== cell.exports
  ) {
    return false;
  }
  return (
    previous.entries === cell.entries ||
    (previous.entries.length === cell.entries.length &&
      cell.entries.every((entry, index) => {
        const old = previous.entries[index];
        return (
          old === entry ||
          (old.recipe === entry.recipe &&
            old.machine === entry.machine &&
            old.modules === entry.modules &&
            old.productivityModules === entry.productivityModules &&
            old.speedModules === entry.speedModules &&
            old.beacons === entry.beacons)
        );
      }))
  );
}
