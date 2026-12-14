import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  DesignColumn,
  DesignDirection,
  DesignEntity,
  DesignPosition,
} from '../../compute/design.ts';
import { paintBelts, straightBeltPath, type BeltDrag } from './design-belts.ts';
import { type ViewportPoint } from './design-entities.tsx';

export type CursorMode = 'pan' | 'belt' | 'inserter' | 'erase';

type PanDrag = { pointerId: number; x: number; y: number };
type BoxDrag = { pointerId: number; start: DesignPosition };
type SelectionBox = DesignPosition & { width: number; height: number };
type AssemblerDrag = PanDrag & { entityIndex: number; position: DesignPosition };
type PointerEvent = JSX.TargetedPointerEvent<HTMLDivElement>;
type MouseEvent = JSX.TargetedMouseEvent<HTMLDivElement>;

const clockwiseDirection: Record<DesignDirection, DesignDirection> = {
  north: 'east',
  east: 'south',
  south: 'west',
  west: 'north',
};

interface DesignInteractionsOptions {
  entities: DesignEntity[];
  cursorMode: CursorMode;
  worldOrigin: ViewportPoint;
  tileSize: number;
  setPan: (update: (pan: ViewportPoint) => ViewportPoint) => void;
  onChange: (update: (column: DesignColumn) => DesignColumn) => void;
}

/** Own the viewport's pointer gestures and editing state. */
export function useDesignInteractions({
  entities,
  cursorMode,
  worldOrigin,
  tileSize,
  setPan,
  onChange,
}: DesignInteractionsOptions) {
  const panDrag = useRef<PanDrag>();
  const beltDrag = useRef<BeltDrag>();
  const assemblerDrag = useRef<AssemblerDrag>();
  const boxDrag = useRef<BoxDrag>();
  const [selectionBox, setSelectionBox] = useState<SelectionBox>();
  const clearBoxDrag = () => {
    boxDrag.current = undefined;
    setSelectionBox(undefined);
  };
  useEffect(() => {
    if (cursorMode !== 'erase') clearBoxDrag();
  }, [cursorMode]);

  const hoveredEntityIndex = useRef<number>();
  const inserterDirection = useRef<DesignDirection>('east');

  const eraseEntity = (entityIndex: number) => {
    onChange((column) => ({
      ...column,
      entities: column.entities.filter((_, index) => index !== entityIndex),
    }));
  };

  const rotateEntity = (entityIndex: number) => {
    onChange((column) => {
      const entity = column.entities[entityIndex];
      if (!entity || (!('direction' in entity) && entity.kind !== 'assembler')) return column;
      const currentDirection = entity.direction ?? 'north';
      const direction = clockwiseDirection[currentDirection];
      if (entity.kind === 'inserter') inserterDirection.current = direction;
      return replaceEntity(
        column,
        entityIndex,
        entity.kind === 'assembler'
          ? {
              ...entity,
              direction,
              size: { width: entity.size.height, height: entity.size.width },
            }
          : { ...entity, direction },
      );
    });
  };

  useEffect(() => {
    const rotateHoveredEntity = (event: KeyboardEvent) => {
      if (!['r', 'p'].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
      const entityIndex = hoveredEntityIndex.current;
      if (entityIndex === undefined) return;
      event.preventDefault();
      rotateEntity(entityIndex);
    };

    window.addEventListener('keydown', rotateHoveredEntity);
    return () => window.removeEventListener('keydown', rotateHoveredEntity);
  });

  const extendBeltDrag = (event: PointerEvent) => {
    const previous = beltDrag.current;
    if (!previous || previous.pointerId !== event.pointerId) return;
    const next = straightBeltPath(previous, viewportToWorld(event, worldOrigin, tileSize));
    if (next.positions.length === 0) return;
    onChange((column) => paintBelts(column, previous.position, next.positions));
    beltDrag.current = { pointerId: event.pointerId, position: next.position, axis: next.axis };
  };

  const cancelDrag = (pointerId: number) => {
    if (boxDrag.current?.pointerId === pointerId) clearBoxDrag();
    if (panDrag.current?.pointerId === pointerId) panDrag.current = undefined;
    if (beltDrag.current?.pointerId === pointerId) beltDrag.current = undefined;
    if (assemblerDrag.current?.pointerId === pointerId) assemblerDrag.current = undefined;
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    cancelDrag(event.pointerId);
    if (cursorMode === 'erase') {
      if (boxDrag.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const start = viewportToWorld(event, worldOrigin, tileSize);
      boxDrag.current = { pointerId: event.pointerId, start };
      setSelectionBox(boxBetween(start, start));
      return;
    }
    const entityIndex = entityIndexFromEvent(event);
    const entity = entityIndex === undefined ? undefined : entities[entityIndex];

    if (entity && entityIndex !== undefined) {
      if (entity.kind === 'assembler') {
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        assemblerDrag.current = {
          pointerId: event.pointerId,
          entityIndex,
          x: event.clientX,
          y: event.clientY,
          position: entity.position,
        };
        return;
      }
      if (entity.kind === 'inserter') {
        event.stopPropagation();
        if (cursorMode === 'inserter') rotateEntity(entityIndex);
        return;
      }
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    if (cursorMode === 'belt') {
      beltDrag.current = {
        pointerId: event.pointerId,
        position: viewportToWorld(event, worldOrigin, tileSize),
      };
    } else if (cursorMode === 'inserter') {
      const position = viewportToWorld(event, worldOrigin, tileSize);
      onChange((column) => ({
        ...column,
        entities: [
          ...column.entities,
          { kind: 'inserter', position, direction: inserterDirection.current },
        ],
      }));
    } else {
      panDrag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (boxDrag.current?.pointerId === event.pointerId) {
      setSelectionBox(
        boxBetween(boxDrag.current.start, viewportToWorld(event, worldOrigin, tileSize)),
      );
      return;
    }
    if (assemblerDrag.current?.pointerId === event.pointerId) {
      event.stopPropagation();
      moveAssembler(event, assemblerDrag.current, tileSize, onChange);
      return;
    }
    if (beltDrag.current?.pointerId === event.pointerId) {
      extendBeltDrag(event);
      return;
    }

    const previous = panDrag.current;
    if (!previous || previous.pointerId !== event.pointerId) return;
    setPan((pan) => ({
      x: pan.x + event.clientX - previous.x,
      y: pan.y + event.clientY - previous.y,
    }));
    panDrag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  };

  const onPointerUp = (event: PointerEvent) => {
    if (boxDrag.current?.pointerId === event.pointerId) {
      const box = boxBetween(boxDrag.current.start, viewportToWorld(event, worldOrigin, tileSize));
      clearBoxDrag();
      if (cursorMode === 'erase') {
        hoveredEntityIndex.current = undefined;
        onChange((column) => {
          const entities = column.entities.filter((entity) => !boxOverlapsEntity(box, entity));
          return entities.length === column.entities.length ? column : { ...column, entities };
        });
      }
      return;
    }
    if (beltDrag.current?.pointerId === event.pointerId) extendBeltDrag(event);
    cancelDrag(event.pointerId);
  };

  const onContextMenu = (event: MouseEvent) => {
    const entityIndex = entityIndexFromEvent(event);
    if (entityIndex === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    eraseEntity(entityIndex);
  };

  return {
    selectionBox,
    onContextMenu,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onEntityEnter: (entityIndex: number) => {
      hoveredEntityIndex.current = entityIndex;
    },
    onEntityLeave: (entityIndex: number) => {
      if (hoveredEntityIndex.current === entityIndex) hoveredEntityIndex.current = undefined;
    },
    onPointerCancel: (event: PointerEvent) => cancelDrag(event.pointerId),
    onLostPointerCapture: (event: PointerEvent) => {
      // Capture loss can bubble from a child or arrive after capture has been reacquired.
      if (
        event.target === event.currentTarget &&
        !event.currentTarget.hasPointerCapture(event.pointerId)
      ) {
        cancelDrag(event.pointerId);
      }
    },
  };
}

function boxBetween(start: DesignPosition, end: DesignPosition): SelectionBox {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x) + 1,
    height: Math.abs(start.y - end.y) + 1,
  };
}

function boxOverlapsEntity(box: SelectionBox, entity: DesignEntity): boolean {
  const { x, y } = entity.position;
  const { width, height } = entity.kind === 'assembler' ? entity.size : { width: 1, height: 1 };
  return x < box.x + box.width && x + width > box.x && y < box.y + box.height && y + height > box.y;
}

function viewportToWorld(
  event: PointerEvent,
  worldOrigin: ViewportPoint,
  tileSize: number,
): DesignPosition {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.floor((event.clientX - bounds.left - worldOrigin.x) / tileSize),
    y: Math.floor((event.clientY - bounds.top - worldOrigin.y) / tileSize),
  };
}

function entityElementFromEvent(event: PointerEvent | MouseEvent): HTMLElement | null {
  return event.target instanceof Element ? event.target.closest('[data-entity-index]') : null;
}

function entityIndexFromEvent(event: PointerEvent | MouseEvent): number | undefined {
  const value = entityElementFromEvent(event)?.dataset.entityIndex;
  if (value === undefined) return undefined;
  const index = Number(value);
  return Number.isInteger(index) ? index : undefined;
}

function replaceEntity(column: DesignColumn, index: number, entity: DesignEntity): DesignColumn {
  return {
    ...column,
    entities: column.entities.map((current, currentIndex) =>
      currentIndex === index ? entity : current,
    ),
  };
}

function moveAssembler(
  event: PointerEvent,
  drag: AssemblerDrag | undefined,
  tileSize: number,
  onChange: DesignInteractionsOptions['onChange'],
) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  const position = {
    x: drag.position.x + Math.round((event.clientX - drag.x) / tileSize),
    y: drag.position.y + Math.round((event.clientY - drag.y) / tileSize),
  };
  onChange((column) => {
    const entity = column.entities[drag.entityIndex];
    if (
      !entity ||
      entity.kind !== 'assembler' ||
      (entity.position.x === position.x && entity.position.y === position.y)
    ) {
      return column;
    }
    return replaceEntity(column, drag.entityIndex, { ...entity, position });
  });
}
