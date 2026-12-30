import { describe, expect, it } from 'vitest';
import widths from '../../../src/assets/lane-routing-widths.json';
import widths5 from '../../../src/assets/lane-routing-widths-h5.json';
import widths6 from '../../../src/assets/lane-routing-widths-h6.json';
import {
  laneRoutingExamples,
  laneRoutingWidth,
} from '../../../src/compute/routing/lane-routing-width.ts';

describe('lane routing width lookup', () => {
  it('covers every permutation of one to five distinct lanes across three belts', () => {
    const counts = new Map<number, number>();
    for (const [key, width] of Object.entries(widths)) {
      const [input, output] = key.split('/');
      expect(input).toHaveLength(6);
      expect(output).toHaveLength(6);
      const items = [...input].filter((item) => item !== '_');
      expect(items.join('')).toBe('ABCDE'.slice(0, items.length));
      expect([...output].sort()).toEqual([...input].sort());
      expect(width).toBeGreaterThanOrEqual(input === output ? 0 : 1);
      counts.set(items.length, (counts.get(items.length) ?? 0) + 1);
    }
    expect(Object.fromEntries(counts)).toEqual({ 1: 36, 2: 450, 3: 2400, 4: 5400, 5: 4320 });
  });

  it('retains every feasible upper bound as extra routing rows are added', () => {
    const tables: Record<string, number>[] = [widths, widths5, widths6];
    const keys = Object.keys(widths);
    for (let height = 1; height < tables.length; height++) {
      expect(Object.keys(tables[height])).toEqual(keys);
      let improvements = 0;
      for (const key of keys) {
        const previous = tables[height - 1][key];
        const next = tables[height][key];
        expect(next).toBeGreaterThanOrEqual(previous === 0 ? 0 : 1);
        expect(next).toBeLessThanOrEqual(previous);
        if (next < previous) improvements++;
      }
      expect(improvements).toBeGreaterThan(0);
    }

    // The height-five interfaces are centered between the two spare rows.
    const reflected: Record<string, number> = widths5;
    for (const key of keys) {
      const [input, output] = key.split('/').map((slots) => [...slots].reverse().join(''));
      const names = [...input].filter((item) => item !== '_');
      const normalize = (slots: string) =>
        [...slots].map((item) => (item === '_' ? '_' : 'ABCDE'[names.indexOf(item)])).join('');
      expect(reflected[normalize(input) + '/' + normalize(output)]).toBe(reflected[key]);
    }
  });

  it('selects representative moving median and maximum widths for every lane count', () => {
    const examples = laneRoutingExamples();
    expect(examples.map(({ routing }) => routing.width)).toEqual([1, 2, 2, 5, 4, 7, 6, 12, 9, 16]);
    for (const { routing, lanes } of examples) {
      expect(routing.input.filter((item) => item !== '_')).toHaveLength(lanes);
      expect(routing.width).toBe(
        widths[(routing.input.join('') + '/' + routing.output.join('')) as keyof typeof widths],
      );
      expect(routing.input).not.toEqual(routing.output);
    }
  });

  it('returns zero for straight lanes and normalizes unordered lane identities', () => {
    expect(laneRoutingWidth([{ from: 0, to: 0 }])).toBe(0);
    expect(laneRoutingWidth([{ from: 0, to: 1 }])).toBe(2);
    const moves = [
      { from: 0, to: 1 },
      { from: 3, to: 2 },
    ];
    expect(laneRoutingWidth(moves)).toBe(laneRoutingWidth(moves.toReversed()));
    expect(laneRoutingWidth([{ from: 0, to: 6 }])).toBeUndefined();
  });
});
