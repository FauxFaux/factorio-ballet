// @vitest-environment happy-dom

import { act, cleanup, fireEvent, screen } from '@testing-library/preact';
import { render } from '../../render-with-dataset.tsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CellDesign } from '../../../src/components/design/cell-design.tsx';
import { beltLoopEntityIndexes } from '../../../src/components/design/design-belts.ts';
import { DesignScene } from '../../../src/components/design/design-scene.tsx';
import {
  entityPositionStatuses,
  worldToViewport,
} from '../../../src/components/design/design-entities.tsx';
import type { DesignColumn as DesignColumnData } from '../../../src/compute/design.ts';

afterEach(cleanup);

describe('CellDesign', () => {
  it('draws assemblers at their tile position and size', () => {
    render(
      <CellDesign
        design={{
          entities: [
            {
              kind: 'assembler',
              recipe: 'copper-cable',
              position: { x: 8, y: 4 },
              size: { width: 3, height: 2 },
            },
          ],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const assembler = screen.getByRole('img', { name: 'Copper wire assembler at 8, 4' });
    expect(assembler.style.left).toBe('96px');
    expect(assembler.style.top).toBe('48px');
    expect(assembler.style.width).toBe('36px');
    expect(assembler.style.height).toBe('24px');
    expect(assembler.querySelector('.cell-design-assembler-icon')).not.toBeNull();
  });

  it('draws machine fluidbox connections with their physical flow modes', () => {
    render(
      <CellDesign
        design={{
          entities: [
            {
              kind: 'assembler',
              recipe: 'copper-cable',
              direction: 'east',
              position: { x: 0, y: 0 },
              size: { width: 3, height: 3 },
            },
          ],
        }}
        entries={[{ recipe: 'copper-cable', machine: 'chemical-plant' }]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    screen.getByRole('img', { name: 'Copper wire assembler at 0, 0' });
    const arrows = [...document.querySelectorAll('.cell-design-fluidbox-arrow')];
    expect(arrows.every((arrow) => arrow.tagName === 'svg' && arrow.querySelector('path'))).toBe(
      true,
    );
    expect(
      arrows.map((arrow) => [
        arrow.getAttribute('data-fluidbox-position'),
        arrow.getAttribute('data-direction'),
        arrow.getAttribute('data-flow-direction'),
        (arrow as HTMLElement).style.left,
        (arrow as HTMLElement).style.top,
      ]),
    ).toEqual([
      ['1,-1', 'east', 'input', '24px', '0px'],
      ['1,1', 'east', 'input', '24px', '24px'],
      ['-1,-1', 'west', 'output', '0px', '0px'],
      ['-1,1', 'west', 'output', '0px', '24px'],
    ]);
  });

  it('draws bidirectional fluidbox connections with opposing triangles', () => {
    render(
      <CellDesign
        design={{
          entities: [
            {
              kind: 'assembler',
              recipe: 'copper-cable',
              position: { x: 0, y: 0 },
              size: { width: 3, height: 3 },
            },
          ],
        }}
        entries={[{ recipe: 'copper-cable', machine: 'angels-electric-boiler' }]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const bidirectional = [
      ...document.querySelectorAll(
        '.cell-design-fluidbox-arrow[data-flow-direction="input-output"]',
      ),
    ];
    expect(bidirectional).toHaveLength(2);
    expect(bidirectional.every((arrow) => arrow.querySelectorAll('path').length === 2)).toBe(true);
    expect(
      document.querySelectorAll('.cell-design-fluidbox-arrow[data-flow-direction="output"]'),
    ).toHaveLength(2);
  });

  it('draws pipe-to-ground endpoints as capital Ds with their round sides facing', () => {
    render(
      <CellDesign
        design={{
          entities: [
            { kind: 'underground-pipe', position: { x: 6, y: 1 }, direction: 'west' },
            { kind: 'underground-pipe', position: { x: 8, y: 1 }, direction: 'east' },
          ],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const machineEndpoint = screen.getByRole('img', {
      name: 'Pipe-to-ground at 6, 1, opening west',
    });
    const trunkEndpoint = screen.getByRole('img', {
      name: 'Pipe-to-ground at 8, 1, opening east',
    });

    expect(machineEndpoint.querySelector('path')?.getAttribute('d')).toBe(
      'M 0 1 H 5 A 5 5 0 0 1 5 11 H 0 Z',
    );
    expect(machineEndpoint.querySelector('path')?.getAttribute('transform')).toBeNull();
    expect(trunkEndpoint.querySelector('path')?.getAttribute('transform')).toBe('rotate(180 6 6)');
    expect(machineEndpoint.getAttribute('data-direction')).toBe('west');
    expect(trunkEndpoint.getAttribute('data-direction')).toBe('east');
  });

  it('highlights pipe-to-ground endpoints carrying a traced fluid', () => {
    render(
      <DesignScene
        column={{
          entities: [
            {
              kind: 'assembler',
              recipe: 'source',
              position: { x: 0, y: 0 },
              size: { width: 3, height: 3 },
            },
            { kind: 'underground-pipe', position: { x: 3, y: 1 }, direction: 'west' },
            { kind: 'underground-pipe', position: { x: 6, y: 1 }, direction: 'east' },
            { kind: 'pipe', position: { x: 7, y: 1 } },
          ],
        }}
        worldOrigin={{ x: 0, y: 0 }}
        recipes={{ source: { ingredients: [], products: [{ resource: 'fluid:steam' }] } }}
        machinesByRecipe={{
          source: {
            fluidBoxes: [
              {
                productionType: 'output',
                connections: [
                  { position: { x: 1, y: 0 }, direction: 'east', flowDirection: 'output' },
                ],
              },
            ],
          },
        }}
        items={{ 'fluid:steam': { name: 'Steam', colour: '#123456', rate: 1 } }}
      />,
    );

    for (const position of ['3,1', '6,1']) {
      const endpoint = document.querySelector(
        `.cell-design-underground-pipe[data-position="${position}"]`,
      );
      expect(endpoint?.getAttribute('data-fluid-status')).toBe('filled');
      expect(endpoint?.getAttribute('title')).toContain('Steam, 1/s');
      expect((endpoint as HTMLElement).style.getPropertyValue('--cell-design-pipe-fluid')).toBe(
        '#123456',
      );
    }
    expect(
      screen
        .getByRole('img', { name: /Pipe at 7, 1, containing Steam/ })
        .getAttribute('data-fluid-status'),
    ).toBe('filled');
  });

  it('maps negative world coordinates relative to the viewport world origin', () => {
    expect(worldToViewport({ x: -3, y: -2 }, { x: 100, y: 80 })).toEqual({ x: 64, y: 56 });
  });

  it('marks every entity whose tile rectangle overlaps another entity', () => {
    expect(
      entityPositionStatuses([
        {
          kind: 'assembler',
          recipe: 'copper-cable',
          position: { x: 0, y: 0 },
          size: { width: 3, height: 2 },
        },
        { kind: 'belt', position: { x: 2, y: 1 }, direction: 'east' },
        { kind: 'pipe', position: { x: 3, y: 0 } },
      ]),
    ).toEqual(['overlap', 'overlap', 'valid']);
  });

  it('colours overlapping assemblers as errors', () => {
    render(
      <CellDesign
        design={{
          entities: [
            {
              kind: 'assembler',
              recipe: 'copper-cable',
              position: { x: 0, y: 0 },
              size: { width: 3, height: 2 },
            },
            {
              kind: 'assembler',
              recipe: 'copper-cable',
              position: { x: 2, y: 1 },
              size: { width: 3, height: 2 },
            },
          ],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    expect(screen.getAllByRole('img', { name: /overlaps another entity/ })).toHaveLength(2);
    expect(document.querySelectorAll('.cell-design-assembler-error')).toHaveLength(2);
  });

  it('uses dark orange for an assembler with every item input missing', () => {
    render(
      <CellDesign
        design={{
          entities: [
            {
              kind: 'assembler',
              recipe: 'electronic-circuit',
              position: { x: 0, y: 0 },
              size: { width: 1, height: 1 },
            },
          ],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const assembler = screen.getByRole('img', {
      name: 'Electronic circuit assembler at 0, 0',
    });
    expect(assembler.classList.contains('cell-design-assembler-all-inputs-missing')).toBe(true);
    expect(assembler.getAttribute('title')).toBe(
      'Electronic circuit (0, 0) — missing resources: Wooden board (item:bob-wooden-board), Basic electronic components (item:bob-basic-electronic-components), Solder (item:bob-solder)',
    );
  });

  it('uses lighter orange for an assembler with some item inputs missing', () => {
    render(
      <CellDesign
        design={{
          entities: [
            { kind: 'belt', position: { x: 0, y: 0 }, direction: 'east' },
            {
              kind: 'assembler',
              recipe: 'bob-wooden-board',
              position: { x: 0, y: -2 },
              size: { width: 1, height: 1 },
            },
            { kind: 'inserter', position: { x: 0, y: -1 }, direction: 'south' },
            {
              kind: 'assembler',
              recipe: 'electronic-circuit',
              position: { x: 2, y: 0 },
              size: { width: 1, height: 1 },
            },
            { kind: 'inserter', position: { x: 1, y: 0 }, direction: 'east' },
          ],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const assembler = screen.getByRole('img', {
      name: 'Electronic circuit assembler at 2, 0',
    });
    expect(assembler.classList.contains('cell-design-assembler-some-inputs-missing')).toBe(true);
    expect(assembler.getAttribute('title')).toBe(
      'Electronic circuit (2, 0) — missing resources: Basic electronic components (item:bob-basic-electronic-components), Solder (item:bob-solder)',
    );
  });

  it('pans the grid and entities together by dragging', () => {
    render(
      <CellDesign
        design={{
          entities: [
            {
              kind: 'assembler',
              recipe: 'copper-cable',
              position: { x: 0, y: 0 },
              size: { width: 3, height: 2 },
            },
          ],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    const assembler = screen.getByRole('img', { name: 'Copper wire assembler at 0, 0' });
    viewport.setPointerCapture = () => undefined;

    fireEvent.pointerDown(viewport, { button: 0, pointerId: 1, clientX: 10, clientY: 20 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 34, clientY: 8 });

    expect(viewport.style.getPropertyValue('--cell-design-grid-x')).toBe('24px');
    expect(viewport.style.getPropertyValue('--cell-design-grid-y')).toBe('-12px');
    expect(assembler.style.left).toBe('24px');
    expect(assembler.style.top).toBe('-12px');
  });

  it('zooms around the pointer, places entities on scaled tiles, and restores the home view', () => {
    const onChange = vi.fn();
    render(
      <CellDesign
        design={{ entities: [] }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={onChange}
      />,
    );

    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    viewport.setPointerCapture = () => undefined;
    const wheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: -2000,
    });
    Object.assign(wheel, { clientX: 24, clientY: 48 });
    act(() => {
      fireEvent(viewport, wheel);
    });

    expect(wheel.defaultPrevented).toBe(true);
    expect(viewport.style.getPropertyValue('--cell-design-grid-x')).toBe('-360px');
    expect(viewport.style.getPropertyValue('--cell-design-grid-y')).toBe('-720px');
    expect(viewport.style.getPropertyValue('--cell-design-grid-tile-size')).toBe('192px');
    const world = viewport.querySelector<HTMLElement>('.cell-design-world');
    expect(world?.style.transformOrigin).toBe('-360px -720px');
    expect(world?.style.transform).toBe('scale(16)');

    fireEvent.click(screen.getByRole('button', { name: 'Place inserters' }));
    fireEvent.pointerDown(viewport, { button: 0, pointerId: 1, clientX: 25, clientY: 49 });
    expect(onChange.mock.calls[0]?.[0]({ entities: [] }).entities).toEqual([
      { kind: 'inserter', position: { x: 2, y: 4 }, direction: 'east' },
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Home' }));

    expect(viewport.style.getPropertyValue('--cell-design-grid-x')).toBe('0px');
    expect(viewport.style.getPropertyValue('--cell-design-grid-y')).toBe('0px');
    expect(viewport.style.getPropertyValue('--cell-design-grid-tile-size')).toBe('12px');
    expect(world?.style.transformOrigin).toBe('0px 0px');
    expect(world?.style.transform).toBe('scale(1)');
  });

  it('moves an assembler to snapped integer tile coordinates without panning', () => {
    let column: DesignColumnData = {
      entities: [
        {
          kind: 'assembler' as const,
          recipe: 'copper-cable',
          position: { x: 8, y: 4 },
          size: { width: 3, height: 2 },
        },
      ],
    };
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    const assembler = screen.getByRole('img', { name: 'Copper wire assembler at 8, 4' });
    viewport.setPointerCapture = () => undefined;

    fireEvent.pointerDown(assembler, { button: 0, pointerId: 1, clientX: 20, clientY: 20 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 32, clientY: 20 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 44, clientY: 8 });
    fireEvent.pointerUp(viewport, { pointerId: 1 });

    expect(column.entities[0].position).toEqual({ x: 10, y: 3 });
    expect(viewport.style.getPropertyValue('--cell-design-grid-x')).toBe('0px');
    expect(viewport.style.getPropertyValue('--cell-design-grid-y')).toBe('0px');
  });

  it('shows the erase cursor only while the pointer is over the canvas in erase mode', () => {
    render(
      <CellDesign
        design={{ entities: [] }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    viewport.getBoundingClientRect = () => new DOMRect(10, 20, 200, 100);
    const erase = screen.getByRole('button', { name: 'Erase' });
    const cursor = () => viewport.querySelector<HTMLElement>('.cell-design-erase-cursor');

    expect(cursor()).toBeNull();
    fireEvent.click(erase);
    expect(cursor()?.hidden).toBe(true);
    fireEvent.pointerEnter(viewport, { clientX: 30, clientY: 50 });
    expect(cursor()?.hidden).toBe(false);
    expect(cursor()?.style.left).toBe('20px');
    expect(cursor()?.style.top).toBe('30px');

    fireEvent.pointerMove(viewport, { clientX: 205, clientY: 115 });
    expect(cursor()?.classList.contains('cell-design-erase-cursor-left')).toBe(true);
    expect(cursor()?.classList.contains('cell-design-erase-cursor-above')).toBe(true);
    fireEvent.pointerLeave(viewport);
    expect(cursor()?.hidden).toBe(true);
    fireEvent.click(erase);
    expect(cursor()).toBeNull();
  });

  it('previews a reverse drag and erases intersecting entities only on release', () => {
    const initial: DesignColumnData = {
      entities: [
        {
          kind: 'assembler',
          recipe: 'copper-cable',
          position: { x: 0, y: 0 },
          size: { width: 3, height: 2 },
        },
        { kind: 'pipe', position: { x: 4, y: 2 } },
        { kind: 'pipe', position: { x: 5, y: 2 } },
      ],
    };
    let column = initial;
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    viewport.setPointerCapture = () => undefined;
    const erase = screen.getByRole('button', { name: 'Erase' });
    fireEvent.click(erase);
    expect(erase.getAttribute('aria-pressed')).toBe('true');

    fireEvent.pointerDown(viewport, { button: 0, pointerId: 1, clientX: 59, clientY: 35 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 37, clientY: 13 });
    const box = viewport.querySelector<HTMLElement>('.cell-design-erase-selection');
    expect([box?.style.left, box?.style.top, box?.style.width, box?.style.height]).toEqual([
      '36px',
      '12px',
      '24px',
      '24px',
    ]);
    expect(column).toBe(initial);

    fireEvent.pointerUp(viewport, { pointerId: 1, clientX: 25, clientY: 13 });
    expect(column.entities).toEqual([initial.entities[2]]);
    expect(viewport.querySelector('.cell-design-erase-selection')).toBeNull();
  });

  it('erases the entity under the cursor on right click', () => {
    let column: DesignColumnData = {
      entities: [
        {
          kind: 'assembler',
          recipe: 'copper-cable',
          position: { x: 8, y: 4 },
          size: { width: 3, height: 2 },
        },
      ],
    };
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    const assembler = screen.getByRole('img', { name: 'Copper wire assembler at 8, 4' });
    expect(fireEvent.contextMenu(assembler)).toBe(false);
    expect(column.entities).toEqual([]);
  });

  it('keeps a new erase drag active when an old capture-loss event arrives', () => {
    const onChange = vi.fn();
    render(
      <CellDesign
        design={{ entities: [] }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={onChange}
      />,
    );

    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    let captured = false;
    viewport.setPointerCapture = () => {
      captured = true;
    };
    viewport.hasPointerCapture = () => captured;
    const loseCapture = () =>
      fireEvent(viewport, new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 1 }));
    const start = { button: 0, pointerId: 1, clientX: 1, clientY: 1 };
    const end = { pointerId: 1, clientX: 24, clientY: 24 };
    fireEvent.click(screen.getByRole('button', { name: 'Erase' }));

    fireEvent.pointerDown(viewport, start);
    fireEvent.pointerUp(viewport, end);
    fireEvent.pointerDown(viewport, start);
    loseCapture();
    const nativeDrag = new Event('dragstart', { bubbles: true, cancelable: true });
    fireEvent(viewport, nativeDrag);
    expect(nativeDrag.defaultPrevented).toBe(true);
    fireEvent.pointerMove(viewport, end);
    expect(viewport.querySelector<HTMLElement>('.cell-design-erase-selection')?.style.width).toBe(
      '36px',
    );
    fireEvent.pointerUp(viewport, end);
    expect(onChange).toHaveBeenCalledTimes(2);

    fireEvent.pointerDown(viewport, start);
    captured = false;
    loseCapture();
    expect(viewport.querySelector('.cell-design-erase-selection')).toBeNull();
    fireEvent.pointerUp(viewport, end);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('discards the erase selection when the pointer is cancelled', () => {
    const onChange = vi.fn();
    render(
      <CellDesign
        design={{ entities: [{ kind: 'pipe', position: { x: 0, y: 0 } }] }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={onChange}
      />,
    );

    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    viewport.setPointerCapture = () => undefined;
    fireEvent.click(screen.getByRole('button', { name: 'Erase' }));
    fireEvent.pointerDown(viewport, { button: 0, pointerId: 1, clientX: 1, clientY: 1 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 24, clientY: 24 });
    fireEvent.pointerCancel(viewport, { pointerId: 1 });
    fireEvent.pointerUp(viewport, { pointerId: 1, clientX: 24, clientY: 24 });

    expect(viewport.querySelector('.cell-design-erase-selection')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('draws belts as directional one-tile entities', () => {
    render(
      <CellDesign
        design={{ entities: [{ kind: 'belt', position: { x: 1, y: 2 }, direction: 'east' }] }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const belt = screen.getByRole('img', {
      name: 'Transport belt at 1, 2, pointing east',
    });
    expect(belt.style.left).toBe('12px');
    expect(belt.style.top).toBe('24px');
    expect(belt.style.width).toBe('12px');
    expect(belt.querySelector('[data-direction="east"]')).not.toBeNull();
  });

  it('identifies a traced item and its side without success-highlighting the belt', () => {
    render(
      <CellDesign
        design={{
          entities: [
            {
              kind: 'assembler',
              recipe: 'iron-gear-wheel',
              position: { x: 0, y: 0 },
              size: { width: 1, height: 1 },
            },
            { kind: 'inserter', position: { x: 1, y: 0 }, direction: 'east' },
            { kind: 'belt', position: { x: 2, y: 0 }, direction: 'east' },
          ],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const belt = screen.getByRole('img', {
      name: 'Transport belt at 2, 0, pointing east, right side: Iron gear wheel (item:iron-gear-wheel)',
    });
    expect(belt.getAttribute('data-item-status')).toBe('traced-item');
    expect(belt.classList.contains('cell-design-belt-item')).toBe(false);
    expect(belt.getAttribute('title')).toBe(
      'Transport belt (2, 0), east — right side: Iron gear wheel (item:iron-gear-wheel)',
    );
  });

  it('draws inserters as directional one-tile entities', () => {
    render(
      <CellDesign
        design={{ entities: [{ kind: 'inserter', position: { x: 1, y: 2 }, direction: 'north' }] }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const inserter = screen.getByRole('img', { name: 'Inserter at 1, 2, pointing north' });
    expect(inserter.style.left).toBe('12px');
    expect(inserter.style.top).toBe('24px');
    expect(inserter.style.width).toBe('12px');
    expect(inserter.querySelector('[data-direction="north"]')).not.toBeNull();
  });

  it('identifies an inserter with two-tile pickup and drop reach', () => {
    render(
      <CellDesign
        design={{
          entities: [{ kind: 'inserter', position: { x: 1, y: 2 }, direction: 'north', reach: 2 }],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const inserter = screen.getByRole('img', {
      name: 'Long inserter at 1, 2, pointing north',
    });
    expect(inserter.classList.contains('cell-design-inserter-long')).toBe(true);
  });

  it('places one east-facing inserter for each grid click without dragging', () => {
    let column: DesignColumnData = { entities: [] };
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Place inserters' }));
    const viewport = screen.getByRole('region', { name: 'Design canvas' });

    fireEvent.pointerDown(viewport, { button: 0, pointerId: 1, clientX: 13, clientY: 25 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 49, clientY: 25 });

    expect(column.entities).toEqual([
      { kind: 'inserter', position: { x: 1, y: 2 }, direction: 'east' },
    ]);
  });

  it('rotates an inserter clockwise when placing inserters', () => {
    let column: DesignColumnData = {
      entities: [{ kind: 'inserter', position: { x: 1, y: 2 }, direction: 'north' }],
    };
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Place inserters' }));
    fireEvent.pointerDown(screen.getByRole('img', { name: 'Inserter at 1, 2, pointing north' }), {
      button: 0,
      pointerId: 1,
    });

    expect(column.entities).toEqual([
      { kind: 'inserter', position: { x: 1, y: 2 }, direction: 'east' },
    ]);
  });

  it('uses the most recently rotated inserter direction for later placements', () => {
    let column: DesignColumnData = {
      entities: [{ kind: 'inserter', position: { x: 1, y: 2 }, direction: 'east' }],
    };
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Place inserters' }));
    fireEvent.pointerDown(screen.getByRole('img', { name: 'Inserter at 1, 2, pointing east' }), {
      button: 0,
      pointerId: 1,
    });

    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    fireEvent.pointerDown(viewport, { button: 0, pointerId: 2, clientX: 25, clientY: 25 });
    fireEvent.pointerDown(viewport, { button: 0, pointerId: 3, clientX: 37, clientY: 25 });

    expect(column.entities).toEqual([
      { kind: 'inserter', position: { x: 1, y: 2 }, direction: 'south' },
      { kind: 'inserter', position: { x: 2, y: 2 }, direction: 'south' },
      { kind: 'inserter', position: { x: 3, y: 2 }, direction: 'south' },
    ]);
  });

  it.each(['r', 'p'])(
    'rotates the directional entity under the cursor when %s is pressed',
    (key) => {
      let column: DesignColumnData = {
        entities: [{ kind: 'belt', position: { x: 1, y: 2 }, direction: 'north' }],
      };
      render(
        <CellDesign
          design={column}
          entries={[]}
          counts={[]}
          progress={0}
          onChange={(update) => {
            column = update(column);
          }}
        />,
      );

      const belt = screen.getByRole('img', {
        name: 'Transport belt at 1, 2, pointing north',
      });
      fireEvent.pointerEnter(belt);
      expect(fireEvent.keyDown(window, { key })).toBe(false);

      expect(column.entities).toEqual([
        { kind: 'belt', position: { x: 1, y: 2 }, direction: 'east' },
      ]);
    },
  );

  it('rotates an assembler clockwise and swaps a rectangular footprint', () => {
    let column: DesignColumnData = {
      entities: [
        {
          kind: 'assembler',
          recipe: 'copper-cable',
          position: { x: 1, y: 2 },
          size: { width: 3, height: 2 },
        },
      ],
    };
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    fireEvent.pointerEnter(screen.getByRole('img', { name: 'Copper wire assembler at 1, 2' }));
    fireEvent.keyDown(window, { key: 'r' });

    expect(column.entities).toEqual([
      {
        kind: 'assembler',
        recipe: 'copper-cable',
        position: { x: 1, y: 2 },
        size: { width: 2, height: 3 },
        direction: 'east',
      },
    ]);
  });

  it('marks every belt in a logical belt containing a direct loop as an error', () => {
    const entities: DesignColumnData['entities'] = [
      { kind: 'belt', position: { x: 0, y: 0 }, direction: 'east' },
      { kind: 'belt', position: { x: 1, y: 0 }, direction: 'south' },
      { kind: 'belt', position: { x: 1, y: 1 }, direction: 'west' },
      { kind: 'belt', position: { x: 0, y: 1 }, direction: 'north' },
      { kind: 'belt', position: { x: 4, y: 4 }, direction: 'east' },
    ];

    expect(beltLoopEntityIndexes(entities)).toEqual(new Set([0, 1, 2, 3]));
  });

  it('marks a loop formed through a sideload and its whole logical belt as errors', () => {
    render(
      <CellDesign
        design={{
          entities: [
            { kind: 'belt', position: { x: 1, y: -1 }, direction: 'south' },
            { kind: 'belt', position: { x: 1, y: 0 }, direction: 'east' },
            { kind: 'belt', position: { x: 1, y: 1 }, direction: 'north' },
            { kind: 'belt', position: { x: 2, y: 0 }, direction: 'south' },
            { kind: 'belt', position: { x: 2, y: 1 }, direction: 'west' },
          ],
        }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    expect(document.querySelectorAll('.cell-design-belt-error')).toHaveLength(5);
    expect(screen.getAllByRole('img', { name: /is part of a belt loop/ })).toHaveLength(5);
  });

  it('keeps a belt drag straight until the cursor is three tiles off track', () => {
    let column: DesignColumnData = { entities: [] };
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Draw belts' }));
    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    viewport.setPointerCapture = () => undefined;

    fireEvent.pointerDown(viewport, { button: 0, pointerId: 1, clientX: 13, clientY: 25 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 37, clientY: 25 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 37, clientY: 49 });

    expect(column.entities).toEqual([
      { kind: 'belt', position: { x: 1, y: 2 }, direction: 'east' },
      { kind: 'belt', position: { x: 2, y: 2 }, direction: 'east' },
      { kind: 'belt', position: { x: 3, y: 2 }, direction: 'east' },
    ]);

    fireEvent.pointerUp(viewport, { pointerId: 1, clientX: 37, clientY: 61 });

    expect(column.entities).toEqual([
      { kind: 'belt', position: { x: 1, y: 2 }, direction: 'east' },
      { kind: 'belt', position: { x: 2, y: 2 }, direction: 'east' },
      { kind: 'belt', position: { x: 3, y: 2 }, direction: 'south' },
      { kind: 'belt', position: { x: 3, y: 3 }, direction: 'south' },
      { kind: 'belt', position: { x: 3, y: 4 }, direction: 'south' },
      { kind: 'belt', position: { x: 3, y: 5 }, direction: 'south' },
    ]);
  });

  it('continues a belt drag when the pointer crosses an assembler', () => {
    let column: DesignColumnData = {
      entities: [
        {
          kind: 'assembler',
          recipe: 'copper-cable',
          position: { x: 3, y: 2 },
          size: { width: 1, height: 1 },
        },
      ],
    };
    render(
      <CellDesign
        design={column}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={(update) => {
          column = update(column);
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Draw belts' }));
    const viewport = screen.getByRole('region', { name: 'Design canvas' });
    const assembler = screen.getByRole('img', { name: 'Copper wire assembler at 3, 2' });
    viewport.setPointerCapture = () => undefined;

    fireEvent.pointerDown(viewport, { button: 0, pointerId: 1, clientX: 13, clientY: 25 });
    fireEvent.pointerMove(assembler, { pointerId: 1, clientX: 37, clientY: 25 });

    expect(column.entities.slice(1)).toEqual([
      { kind: 'belt', position: { x: 1, y: 2 }, direction: 'east' },
      { kind: 'belt', position: { x: 2, y: 2 }, direction: 'east' },
      { kind: 'belt', position: { x: 3, y: 2 }, direction: 'east' },
    ]);
  });

  it('makes belt and erase modes mutually exclusive', () => {
    render(
      <CellDesign
        design={{ entities: [] }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const belt = screen.getByRole('button', { name: 'Draw belts' });
    const erase = screen.getByRole('button', { name: 'Erase' });
    fireEvent.click(belt);
    expect(belt.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(erase);
    expect(belt.getAttribute('aria-pressed')).toBe('false');
    expect(erase.getAttribute('aria-pressed')).toBe('true');
  });

  it('makes inserter and belt modes mutually exclusive', () => {
    render(
      <CellDesign
        design={{ entities: [] }}
        entries={[]}
        counts={[]}
        progress={0}
        onChange={() => undefined}
      />,
    );

    const belt = screen.getByRole('button', { name: 'Draw belts' });
    const inserter = screen.getByRole('button', { name: 'Place inserters' });
    fireEvent.click(belt);
    fireEvent.click(inserter);

    expect(belt.getAttribute('aria-pressed')).toBe('false');
    expect(inserter.getAttribute('aria-pressed')).toBe('true');
  });
});
