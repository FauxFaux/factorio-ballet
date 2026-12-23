import { describe, expect, it } from 'vitest';
import { nullius } from '../../src/dataset/catalogue/nullius.ts';

describe('Nullius ingestion', async () => {
  const { staticData: data } = await nullius();

  it('scores uranium ore at the guide drone unlock without emitting an ore source', () => {
    const droneProgress = data.resources['item:nullius-guide-drone-uranium-1'].complexity;
    expect(droneProgress).toBeDefined();
    expect(data.resources['item:uranium-ore'].complexity).toBe(droneProgress);
    expect(data.recipes['nullius-crushed-uranium-ore'].complexity).toBeDefined();
    expect(
      Object.values(data.recipes).some((recipe) =>
        recipe.products.some((product) => product.resource === 'item:uranium-ore'),
      ),
    ).toBe(false);
  });

  it('scores each uncharged battery at the same progression as its charged item', () => {
    for (const tier of [1, 2, 3]) {
      const charged = data.resources[`item:nullius-battery-${tier}`].complexity;
      expect(charged).toBeDefined();
      expect(data.resources[`item:nullius-uncharged-battery-${tier}`].complexity).toBe(charged);
      expect(data.recipes[`nullius-battery-recharging-${tier}`].complexity).toBeDefined();
    }
  });

  it('omits starter repairs and broken items', () => {
    expect(Object.keys(data.recipes).some((id) => id.startsWith('nullius-broken-'))).toBe(false);
    expect(Object.keys(data.resources).some((id) => id.startsWith('item:nullius-broken-'))).toBe(
      false,
    );
    expect(data.recipes['nullius-air-filter-1']).toBeDefined();
  });
});
