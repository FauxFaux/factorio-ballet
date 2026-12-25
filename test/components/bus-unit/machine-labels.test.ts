import { describe, expect, it } from 'vitest';
import { labelRecipes } from '../../../src/components/bus-unit/machine-labels.ts';

describe('bus machine labels', () => {
  it('uses distinct first initials when possible', () => {
    const recipes = ['Copper wire', 'Electronic circuit', 'Advanced circuit'];
    expect(labelRecipes(recipes).map(({ label }) => label)).toEqual(['C', 'E', 'A']);
  });

  it('reserves first initials, then tries other words and unused ordinal letters', () => {
    const recipes = [
      'Copper wire',
      'Copper cable',
      'Copper plate',
      'Plastic bar',
      'Coal-liquefaction',
      'Copper wire',
    ];
    expect(labelRecipes(recipes).map(({ label }) => label)).toEqual(['C', 'A', 'B', 'P', 'L', 'W']);
  });

  it('keeps labels unique when more than 26 recipes share a name', () => {
    const labels = labelRecipes(Array.from({ length: 28 }, () => 'Iron')).map(({ label }) => label);
    expect(new Set(labels).size).toBe(28);
    expect(labels[0]).toBe('I');
    expect(labels.slice(-2)).toEqual(['AA', 'AB']);
  });
});
