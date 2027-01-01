import { readFileSync } from 'node:fs';
import type { RawData } from 'factorio-raw-types/prototypes';
import { describe, expect, it } from 'vitest';
import { datasetCatalogue } from '../../src/dataset/catalogue.ts';
import { createDataset } from '../../src/dataset/index.ts';
import type { StaticDataPacked } from '../../src/types.ts';
import { digest, extractProgression } from '../../scripts/ingest/progression.ts';
import { nulliusRules } from '../../scripts/ingest/progression-rules.ts';

const datasets = [
  ['space-age-2.1.19', 'space-age'],
  ['k2', 'k2'],
  ['nullius', 'nullius'],
  ['bobang-ju7', 'bobang'],
] as const;

describe('progression ingestion', () => {
  it.each(datasets)(
    'loads matching progression data for %s within the JSON budget',
    async (id, folder) => {
      const dataset = createDataset(id, await datasetCatalogue[id].load());
      const progression = await dataset.loadProgression!();
      const path = `src/assets/dataset/${folder}/`;
      const staticFile = readFileSync(path + 'static.json', 'utf8');
      const recipesFile = readFileSync(
        path + (folder === 'bobang' ? 'static-recipes.json' : 'recipes.json'),
        'utf8',
      );
      expect(progression.source.staticSha256).toBe(digest(JSON.stringify(JSON.parse(staticFile))));
      expect(progression.source.recipesSha256).toBe(
        digest(JSON.stringify(JSON.parse(recipesFile))),
      );
      expect(readFileSync(path + 'progression.json').byteLength).toBeLessThan(1_000_000);

      for (const [id, recipe] of Object.entries(dataset.data.recipes)) {
        if (recipe.synthetic) continue;
        expect(progression.recipes[id]).toBeDefined();
        for (const unlock of progression.recipes[id].unlocks)
          expect(progression.technologies[unlock]).toBeDefined();
      }
      for (const technology of Object.values(progression.technologies))
        for (const prerequisite of technology.prerequisites)
          expect(progression.technologies[prerequisite]).toBeDefined();
      for (const [item] of Object.entries(progression.placements))
        expect(dataset.data.resources[`item:${item}`]).toBeDefined();
    },
  );

  it('retains alternative unlocks, trigger research, pack costs and lab modifiers', async () => {
    const data = await (await datasetCatalogue['space-age-2.1.19'].load()).loadProgression!();
    expect(data.recipes['iron-stick'].unlocks.length).toBeGreaterThan(1);
    expect(data.technologies['steam-power'].trigger).toMatchObject({
      type: 'craft-item',
      item: 'iron-plate',
      count: 50,
    });
    expect(data.technologies['logistic-science-pack'].unit).toEqual({
      count: 75,
      time: 5,
      ingredients: [['item:automation-science-pack', 1]],
    });
    expect(data.labs.biolab).toMatchObject({ speed: 2, packDrainRate: 0.5 });
    expect(data.placements.lab).toEqual({ entity: 'lab', count: 1 });
  });

  it('preserves the Nullius net build checkpoint independently of placeholder packs', async () => {
    const data = await (await datasetCatalogue.nullius.load()).loadProgression!();
    expect(data.technologies['nullius-checkpoint-furnace'].prerequisites).toEqual([
      'nullius-metallurgy-1',
    ]);
    expect(data.rules['nullius-checkpoint-furnace'].requirements).toEqual([
      {
        kind: 'entity',
        counter: 'net',
        amount: 4,
        targets: [{ id: 'nullius-small-furnace-1', multiplier: 1 }],
      },
    ]);
    expect(data.rules['nullius-checkpoint-android'].requirements[0].kind).toBe('unsupported');
    expect(data.recipes['nullius-broken-assembler']).toBeUndefined();
  });

  it('rejects dangling technology prerequisites', () => {
    const raw = {
      technology: { a: { prerequisites: ['missing'] } },
      recipe: {},
    } as unknown as RawData;
    const packed = { recipes: {} } as StaticDataPacked;
    expect(() => extractProgression(raw, {}, packed, 'fixture')).toThrow(
      'Missing prerequisite a/missing',
    );
  });

  it('extracts weighted counters and flags unmodelled script conditions', () => {
    const raw = {
      technology: { 'nullius-checkpoint-test': {}, 'nullius-checkpoint-other': {} },
    } as unknown as RawData;
    const script = `local checkpoint_data = {
      ["test"] = {{ CHK_ITEM, STT_CONSUME, 20, {{"item"},{"box",5}} },
                  { CHK_SPECIAL, 3, 100, {{"fluid"}} }},
    }`;
    const rules = nulliusRules(raw, script, 'fixture');
    expect(rules['nullius-checkpoint-test'].requirements).toEqual([
      {
        kind: 'item',
        counter: 'consume',
        amount: 20,
        targets: [
          { id: 'item', multiplier: 1 },
          { id: 'box', multiplier: 5 },
        ],
      },
      { kind: 'unsupported', scriptKind: 'CHK_SPECIAL:3', amount: 100, parameters: [['fluid']] },
    ]);
    expect(rules['nullius-checkpoint-other'].requirements[0].kind).toBe('unsupported');
  });
});
