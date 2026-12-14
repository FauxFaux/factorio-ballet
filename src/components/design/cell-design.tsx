import './cell-design.css';
import type { JSX } from 'preact';
import { ArrowRightIcon, ChevronRightIcon, HomeIcon, TrashIcon } from '@primer/octicons-react';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { entryMachine, entryRecipe, type CellEntry } from '../../cell.ts';
import type { DesignBlueprint } from '../../compute/design.ts';
import { useDataset } from '../../dataset/context.tsx';
import { TILE_SIZE } from './design-entities.tsx';
import { type CursorMode, useDesignInteractions } from './design-interactions.ts';
import { DesignScene } from './design-scene.tsx';
import { RecipeButton } from './recipe-button.tsx';

const homeCamera = { pan: { x: 0, y: 0 }, zoom: 1 };

export function CellDesign({
  design,
  entries,
  counts,
  progress,
  onChange,
}: {
  design: DesignBlueprint;
  entries: CellEntry[];
  counts: (number | undefined)[];
  progress: number;
  onChange: (update: (design: DesignBlueprint) => DesignBlueprint) => void;
}) {
  const ds = useDataset();
  const { data } = ds;
  const viewport = useRef<HTMLDivElement>(null);
  const eraseCursor = useRef<HTMLSpanElement>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [{ pan, zoom }, setCamera] = useState(homeCamera);
  const [cursorMode, setCursorMode] = useState<CursorMode>('pan');

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;

    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setViewportSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };

    measure();
    const preventNativeDrag = (event: DragEvent) => event.preventDefault();
    element.addEventListener('dragstart', preventNativeDrag);
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      element.removeEventListener('dragstart', preventNativeDrag);
      observer?.disconnect();
    };
  }, []);

  const worldOrigin = {
    x: Math.round(viewportSize.width / 2) + pan.x,
    y: Math.round(viewportSize.height / 2) + pan.y,
  };
  const tileSize = TILE_SIZE * zoom;
  const { selectionBox, ...interactions } = useDesignInteractions({
    entities: design.entities,
    cursorMode,
    worldOrigin,
    tileSize,
    setPan: (update) => setCamera((camera) => ({ ...camera, pan: update(camera.pan) })),
    onChange,
  });
  const machinesByRecipe = Object.fromEntries(
    entries.flatMap((entry) => {
      const recipe = entryRecipe(data, entry);
      const machine = recipe ? entryMachine(entry, recipe, progress, ds) : undefined;
      return machine ? ([[entry.recipe, data.machines[machine]]] as const) : [];
    }),
  );
  const recipes = Object.fromEntries(
    design.entities.flatMap((entity) => {
      if (entity.kind !== 'assembler') return [];
      const recipe = data.recipes[entity.recipe];
      return recipe ? ([[entity.recipe, recipe]] as const) : [];
    }),
  );

  const hideEraseCursor = () => {
    if (eraseCursor.current) eraseCursor.current.hidden = true;
  };

  const moveEraseCursor = (event: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    const icon = eraseCursor.current;
    if (!icon || event.pointerType === 'touch') return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    icon.hidden = x < 0 || y < 0 || x >= bounds.width || y >= bounds.height;
    if (icon.hidden) return;
    icon.style.left = `${x}px`;
    icon.style.top = `${y}px`;
    icon.classList.toggle('cell-design-erase-cursor-left', bounds.width - x < 30);
    icon.classList.toggle('cell-design-erase-cursor-above', bounds.height - y < 30);
  };

  return (
    <section
      class="cell-design"
      aria-label="Design"
      data-entity-count={design.entities.length}
      style={{ '--cell-design-tile-size': `${TILE_SIZE}px` }}
    >
      <div
        ref={viewport}
        class={`cell-design-viewport${cursorMode === 'erase' ? ' cell-design-viewport-erase' : ''}${cursorMode === 'belt' ? ' cell-design-viewport-belt' : ''}${cursorMode === 'inserter' ? ' cell-design-viewport-inserter' : ''}`}
        role="region"
        aria-label="Design canvas"
        style={{
          '--cell-design-grid-x': `${worldOrigin.x}px`,
          '--cell-design-grid-y': `${worldOrigin.y}px`,
          '--cell-design-grid-tile-size': `${tileSize}px`,
        }}
        {...interactions}
        onPointerEnter={moveEraseCursor}
        onPointerMove={(event) => {
          moveEraseCursor(event);
          interactions.onPointerMove(event);
        }}
        onPointerLeave={hideEraseCursor}
        onPointerCancel={(event) => {
          hideEraseCursor();
          interactions.onPointerCancel(event);
        }}
        onWheel={(event) => {
          event.preventDefault();
          const bounds = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - bounds.left - Math.round(viewportSize.width / 2);
          const y = event.clientY - bounds.top - Math.round(viewportSize.height / 2);
          const delta =
            event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1);
          setCamera((camera) => {
            const zoom = Math.max(0.25, Math.min(16, camera.zoom * Math.exp(-delta * 0.002)));
            if (zoom === camera.zoom) return camera;
            const ratio = zoom / camera.zoom;
            return {
              zoom,
              pan: { x: x + (camera.pan.x - x) * ratio, y: y + (camera.pan.y - y) * ratio },
            };
          });
        }}
      >
        <div
          class="cell-design-world"
          style={{
            transformOrigin: `${worldOrigin.x}px ${worldOrigin.y}px`,
            transform: `scale(${zoom})`,
          }}
        >
          <DesignScene
            column={design}
            worldOrigin={worldOrigin}
            recipes={recipes}
            machinesByRecipe={machinesByRecipe}
            onEntityEnter={interactions.onEntityEnter}
            onEntityLeave={interactions.onEntityLeave}
          />
        </div>
        <span class="cell-design-origin" aria-hidden="true" />
        {cursorMode === 'erase' && (
          <span ref={eraseCursor} class="cell-design-erase-cursor" aria-hidden="true" hidden>
            <TrashIcon size={14} />
          </span>
        )}
        {cursorMode === 'erase' && selectionBox && (
          <div
            class="cell-design-erase-selection"
            aria-hidden="true"
            style={{
              left: `${worldOrigin.x + selectionBox.x * tileSize}px`,
              top: `${worldOrigin.y + selectionBox.y * tileSize}px`,
              width: `${selectionBox.width * tileSize}px`,
              height: `${selectionBox.height * tileSize}px`,
            }}
          />
        )}
      </div>
      <aside class="cell-design-sidebar" aria-label="Design controls">
        <div class="cell-design-toolbar" role="group" aria-label="Tools">
          <button
            type="button"
            class="cell-design-home"
            aria-label="Home"
            title="Center the origin at 100% zoom"
            onClick={() => setCamera(homeCamera)}
          >
            <HomeIcon aria-hidden="true" />
          </button>
          <button
            type="button"
            class="cell-design-belt-mode"
            aria-label="Draw belts"
            aria-pressed={cursorMode === 'belt'}
            title="Draw transport belts"
            onClick={() => setCursorMode((mode) => (mode === 'belt' ? 'pan' : 'belt'))}
          >
            <ChevronRightIcon aria-hidden="true" />
          </button>
          <button
            type="button"
            class="cell-design-inserter-mode"
            aria-label="Place inserters"
            aria-pressed={cursorMode === 'inserter'}
            title="Place inserters"
            onClick={() => setCursorMode((mode) => (mode === 'inserter' ? 'pan' : 'inserter'))}
          >
            <ArrowRightIcon aria-hidden="true" />
          </button>
          <button
            type="button"
            class="cell-design-erase"
            aria-label="Erase"
            aria-pressed={cursorMode === 'erase'}
            title="Erase entities"
            onClick={() => setCursorMode((mode) => (mode === 'erase' ? 'pan' : 'erase'))}
          >
            <TrashIcon aria-hidden="true" />
          </button>
        </div>
        {entries.length > 0 && (
          <div class="cell-design-recipes" role="group" aria-label="Recipes">
            {entries.map((entry, entryIndex) => (
              <RecipeButton
                key={entry.recipe}
                entry={entry}
                count={counts[entryIndex]}
                column={design}
                progress={progress}
                onChange={onChange}
              />
            ))}
          </div>
        )}
      </aside>
    </section>
  );
}
