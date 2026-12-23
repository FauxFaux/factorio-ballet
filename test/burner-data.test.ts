import { describe, expect, it } from 'vitest';
import { packStaticData } from '../scripts/pack-static-data.ts';
import { decodeStaticData } from '../src/data/decode-impl.ts';
import { burnerFuel, chosenFuel } from '../src/data/fuels.ts';
import { nullius } from '../src/dataset/catalogue/nullius.ts';
import { defaultDataset } from './with-bobang.ts';

describe('ingested burner data', () => {
  const data = defaultDataset.data;

  it('keeps machine power, effectivity and fuel category IDs', () => {
    expect(data.machines['angels-blast-furnace-3'].burner).toEqual({
      power: 0.25,
      effectivity: 1,
      fuelCategories: ['chemical'],
    });
    expect(data.machines['assembling-machine-3'].burner).toBeUndefined();
    expect(Object.values(data.machines).filter((machine) => machine.burner)).toHaveLength(9);
  });

  it('keeps item fuel values and spent results', () => {
    expect(data.resources['item:angels-solid-carbon']).toMatchObject({
      fuelValue: 3,
      fuelCategories: ['chemical'],
    });
    expect(data.resources['item:uranium-fuel-cell']).toMatchObject({
      fuelValue: 2000,
      fuelCategories: ['nuclear'],
      burntResult: 'item:depleted-uranium-fuel-cell',
    });
    expect(
      Object.values(data.resources).filter((resource) =>
        resource.fuelCategories?.includes('chemical'),
      ),
    ).toHaveLength(17);
  });

  it('packs a single category as a string and matches any category on a multi-category fuel', () => {
    const id = 'item:uranium-fuel-cell';
    const packed = packStaticData({
      ...data,
      resources: {
        ...data.resources,
        [id]: { ...data.resources[id], fuelCategories: ['nuclear', 'chemical'] },
      },
    });
    expect(packed.resources['item:angels-solid-carbon'].c).toBe('chemical');
    expect(packed.resources[id].c).toEqual(['nuclear', 'chemical']);

    const decoded = decodeStaticData(packed);
    const fuel = chosenFuel(decoded, id);
    expect(fuel?.resource.fuelCategories).toEqual(['nuclear', 'chemical']);
    expect(burnerFuel(decoded.machines['angels-blast-furnace-3'], fuel)?.id).toBe(id);
  });

  it('uses the Nullius fission cell fuel category to generate its reactor recipe', async () => {
    const { staticData } = await nullius();
    expect(staticData.resources['item:nullius-fission-cell'].fuelCategories).toEqual([
      'nullius-nuclear',
    ]);
    const burn = staticData.recipes['synthetic:burning-nullius-fission-cell'];
    expect(burn.products.map((product) => product.resource)).toEqual([
      'item:nullius-spent-fission-cell',
    ]);
    expect(staticData.machines['nullius-reactor'].categories).toContain(burn.categories[0]);
    expect(staticData.recipes['nullius-fission-recycling'].complexity).toBeDefined();
  });
});
