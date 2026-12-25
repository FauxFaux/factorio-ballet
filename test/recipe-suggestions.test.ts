// @vitest-environment happy-dom

import { cleanup, render as testingRender, screen, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { type ComponentChild, h } from 'preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Cell, cellInterface, newCell } from '../src/cell.ts';
import { RecipeSuggestions } from '../src/components/recipe-suggestions/recipe-suggestions.tsx';
import { resourceName } from '../src/data/index.ts';
import { isBarrelling, isUnbarrelling } from '../src/compute/recipes.ts';
import { DatasetProvider } from '../src/dataset/context.tsx';
import { nullius } from '../src/dataset/catalogue/nullius.ts';
import { buildSuggestionPlanIndex } from '../src/dataset/precompute.ts';
import {
  scoreRecipeSuggestion,
  suggestedRecipePaths,
  suggestionScoreWeights,
} from '../src/components/recipe-suggestions/suggestions.ts';
import {
  producerCount,
  suggestedFreeInputs,
  suggestedProducerInputs,
  suggestedResourceChains,
  suggestedSoleConsumerOutputs,
  suggestedVoidResources,
} from '../src/components/recipe-suggestions/suggestion-plans.ts';
import { defaultDataset } from './with-bobang.ts';

const waste = 'fluid:angels-water-yellow-waste' as const;

afterEach(cleanup);

function render(child: ComponentChild) {
  return testingRender(h(DatasetProvider, { value: defaultDataset, children: child }));
}

function SuggestionsExample({ initialCell }: { initialCell: Cell }) {
  const [cell, setCell] = useState(initialCell);
  return h(RecipeSuggestions, {
    search: '',
    cell,
    progress: 0,
    onMakeExplicit: (resource, direction) =>
      setCell((previous) => ({
        ...previous,
        imports:
          direction === 'import'
            ? [...(previous.imports ?? []), resource]
            : previous.imports?.filter((id) => id !== resource),
        exports:
          direction === 'export'
            ? [...(previous.exports ?? []), resource]
            : previous.exports?.filter((id) => id !== resource),
      })),
  });
}

describe('suggestedVoidResources', () => {
  it('includes the resource targeted by a uses search', () => {
    expect(suggestedVoidResources(defaultDataset.data, `uses:${waste}`)).toEqual([waste]);
  });

  it('includes cell outputs, including those named by uses:@out only once', () => {
    const cell = newCell('empty-angels-water-yellow-waste-barrel');
    const suggestions = suggestedVoidResources(defaultDataset.data, 'uses:@out', cell);

    expect(suggestions).toContain(waste);
    expect(suggestions.filter((resource) => resource === waste)).toHaveLength(1);
  });
});

describe('suggestedResourceChains', () => {
  it('turns a cell output into one of its current inputs', () => {
    const cell = {
      entries: [{ recipe: 'angels-ore1-chunk' }, { recipe: 'angels-ore1-crystal' }],
    };

    const chains =
      suggestedResourceChains(defaultDataset.data, defaultDataset.suggestionPlans, cell).get(
        waste,
      ) ?? [];

    expect(chains).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: 'fluid:angels-liquid-sulfuric-acid',
          recipes: [
            'angels-yellow-waste-water-purification',
            'angels-gas-sulfur-dioxide',
            'angels-liquid-sulfuric-acid',
          ],
          inputs: ['fluid:angels-gas-oxygen'],
          outputs: ['fluid:angels-water-mineralized', 'fluid:angels-water-purified'],
        }),
      ]),
    );
  });
});

describe('suggestion plan indexes', () => {
  it('counts boxed production but excludes pure boxing and unboxing', async () => {
    const { staticData } = await nullius();
    const index = buildSuggestionPlanIndex(staticData);

    expect(index.producers.get('item:nullius-steel-sheet')).toContain('nullius-steel-sheet');
    expect(index.producers.get('item:nullius-steel-sheet')).not.toContain(
      'nullius-unbox-steel-sheet',
    );
    expect(index.consumers.get('item:nullius-steel-plate')).not.toContain(
      'nullius-box-steel-plate',
    );
    expect(index.consumers.get('item:nullius-box-steel-plate')).toContain(
      'nullius-boxed-steel-sheet',
    );
  });

  it('counts producers from the supplied static data', () => {
    const recipe = defaultDataset.data.recipes['iron-plate'];
    const withProducer = { ...defaultDataset.data, recipes: { only: recipe } };
    const withoutProducer = { ...defaultDataset.data, recipes: {} };

    const first = buildSuggestionPlanIndex(withProducer);
    const second = buildSuggestionPlanIndex(withoutProducer);

    expect(producerCount(first, 'item:iron-plate')).toBe(1);
    expect(producerCount(second, 'item:iron-plate')).toBeUndefined();
    expect(producerCount(first, 'item:iron-plate')).toBe(1);
  });
});

describe('single-recipe interface suggestions', () => {
  it('suggests the sole recipe which can make a required input', () => {
    const suggestions = suggestedProducerInputs(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      cellInterface(defaultDataset.data, newCell('speed-module-3')).inputs,
    );

    expect(suggestions).toContainEqual(
      expect.objectContaining({
        target: 'item:speed-module-2',
        recipes: ['speed-module-2'],
      }),
    );
  });

  it('does not count fluid unbarrelling as a competing producer', () => {
    const nitrogen = 'fluid:angels-gas-nitrogen' as const;
    const suggestions = suggestedProducerInputs(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      cellInterface(defaultDataset.data, newCell('bob-silicon-nitride')).inputs,
    );

    expect(
      cellInterface(defaultDataset.data, { entries: [{ recipe: 'bob-silicon-nitride' }] }).inputs,
    ).toContain(nitrogen);
    expect(suggestions).toContainEqual(
      expect.objectContaining({ target: nitrogen, recipes: ['angels-air-separation'] }),
    );
  });

  it('suggests the sole recipe which can use an output', () => {
    const suggestions = suggestedSoleConsumerOutputs(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      {
        entries: [{ recipe: 'bob-speed-processor' }],
      },
    );

    expect(suggestions).toContainEqual(
      expect.objectContaining({
        target: 'item:bob-speed-processor',
        recipes: ['speed-module-2'],
      }),
    );
  });

  it('gives a sole consumer a high certainty score', () => {
    const paths = suggestedRecipePaths(defaultDataset.data, defaultDataset.suggestionPlans, '', {
      entries: [{ recipe: 'bob-speed-processor' }],
    });
    const soleConsumer = paths.find(
      (path) => path.kind === 'output' && path.resource === 'item:bob-speed-processor',
    );

    expect(soleConsumer?.scoreFactors.certainty).toBe(suggestionScoreWeights.soleProducer);
  });
});

describe('free input suggestions', () => {
  it('suggests the no-cost recipe chain for water and steam inputs', () => {
    expect(
      suggestedFreeInputs(defaultDataset.data, defaultDataset.suggestionPlans, {
        entries: [{ recipe: 'angels-steam-water' }],
      }),
    ).toContainEqual({
      target: 'fluid:water',
      recipes: ['synthetic:pumping-water'],
      inputs: [],
      outputs: [],
    });
    expect(
      suggestedFreeInputs(defaultDataset.data, defaultDataset.suggestionPlans, {
        entries: [{ recipe: 'angels-water-gas-shift-1' }],
      }),
    ).toContainEqual(
      expect.objectContaining({
        target: 'fluid:steam',
        recipes: ['synthetic:pumping-water', 'angels-steam-water'],
        inputs: [],
      }),
    );
  });

  it('puts a free chain ahead of ordinary ways to supply the same cell input', () => {
    const paths = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      '',
      {
        entries: [{ recipe: 'angels-water-gas-shift-1' }],
      },
      undefined,
      undefined,
      1,
    );
    const steam = paths.find(
      (path) =>
        path.kind === 'input' &&
        path.resource === 'fluid:steam' &&
        path.plan.recipes.join('|') === 'synthetic:pumping-water|angels-steam-water',
    );

    expect(steam?.scoreFactors.certainty).toBe(suggestionScoreWeights.freeInput);
    expect(steam).toEqual(paths[0]);
  });

  it('does not repeat a free input which is also the sole producer', () => {
    const paths = suggestedRecipePaths(defaultDataset.data, defaultDataset.suggestionPlans, '', {
      entries: [{ recipe: 'angels-steam-water' }],
    });
    const pumpingWater = paths.filter(
      (path) =>
        path.kind === 'input' &&
        path.resource === 'fluid:water' &&
        path.plan.recipes.join('|') === 'synthetic:pumping-water',
    );

    expect(pumpingWater).toHaveLength(1);
    expect(pumpingWater[0]?.scoreFactors.certainty).toBe(suggestionScoreWeights.freeInput);
  });
});

describe('few-recipe interface suggestions', () => {
  it('suggests each producer for inputs with two or three possible recipes', () => {
    const copperCable = suggestedProducerInputs(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      ['item:copper-cable'],
    );
    const ironPlate = suggestedProducerInputs(defaultDataset.data, defaultDataset.suggestionPlans, [
      'item:iron-plate',
    ]);

    expect(copperCable).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ target: 'item:copper-cable', recipes: ['copper-cable'] }),
        expect.objectContaining({
          target: 'item:copper-cable',
          recipes: ['angels-wire-copper-2'],
        }),
      ]),
    );
    expect(ironPlate).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ target: 'item:iron-plate', recipes: ['iron-plate'] }),
        expect.objectContaining({
          target: 'item:iron-plate',
          recipes: ['angels-plate-iron'],
        }),
        expect.objectContaining({
          target: 'item:iron-plate',
          recipes: ['angels-plate-iron-2'],
        }),
      ]),
    );
  });

  it('extends competing producers with their free upstream inputs before scoring them', () => {
    const paths = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      'makes:item:angels-solid-carbon',
      {
        entries: [{ recipe: 'angels-gas-carbon-monoxide' }],
      },
      undefined,
      undefined,
      1,
    );
    const carbonPlans = paths.filter(
      (path) => path.kind === 'input' && path.resource === 'item:angels-solid-carbon',
    );
    const fromSteam = carbonPlans.find(
      (path) =>
        path.plan.recipes.join('|') ===
        'synthetic:pumping-water|angels-steam-water|angels-solid-carbon',
    );
    const directSteam = carbonPlans.find(
      (path) => path.plan.recipes.join('|') === 'angels-solid-carbon',
    );
    const fromOxygen = carbonPlans.find(
      (path) =>
        path.plan.recipes.join('|') ===
        'angels-gas-compressed-air|angels-air-separation|angels-carbon-from-charcoal',
    );

    expect(fromSteam?.plan).toMatchObject({
      inputs: ['item:angels-solid-coke'],
      outputs: [],
    });
    expect(fromOxygen?.plan).toMatchObject({
      inputs: ['item:angels-wood-charcoal'],
      outputs: ['fluid:angels-gas-nitrogen'],
    });
    expect(fromSteam?.score).toBeGreaterThan(directSteam?.score ?? Number.POSITIVE_INFINITY);
    expect(fromSteam?.score).toBeGreaterThan(fromOxygen?.score ?? Number.POSITIVE_INFINITY);
  });
});

describe('scoreRecipeSuggestion', () => {
  it('gives two- and three-recipe alternatives progressively lower certainty scores', () => {
    const plan = { recipes: ['first'] };
    const base = scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set());

    expect(
      scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set(), undefined, 2) - base,
    ).toBe(suggestionScoreWeights.twoRecipes);
    expect(
      scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set(), undefined, 3) - base,
    ).toBe(suggestionScoreWeights.threeRecipes);
    expect(suggestionScoreWeights.twoRecipes).toBeGreaterThan(suggestionScoreWeights.threeRecipes);
    expect(suggestionScoreWeights.twoRecipes).toBeLessThan(suggestionScoreWeights.soleProducer);
  });

  it('rewards a chain for supplying an input the cell currently needs', () => {
    const plan = {
      target: 'item:iron-plate',
      recipes: ['first', 'second', 'third'],
      inputs: [],
      outputs: [],
    };

    expect(
      scoreRecipeSuggestion(defaultDataset.data, plan, new Set(['item:iron-plate']), new Set()),
    ).toBeGreaterThan(scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set()));
  });

  it('charges every required input, including zero-complexity resources', () => {
    const plan = {
      target: 'item:electronic-circuit' as const,
      recipes: [],
      inputs: [
        'item:bob-wooden-board' as const,
        'item:bob-basic-electronic-components' as const,
        'item:bob-solder' as const,
      ],
      outputs: [],
    };

    expect(scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set())).toBeCloseTo(
      -19.935,
    );
  });

  it('shows the supplied-input bonus as an output score factor', () => {
    const paths = suggestedRecipePaths(defaultDataset.data, defaultDataset.suggestionPlans, '', {
      entries: [{ recipe: 'speed-module-3' }],
    });
    const suggestion = paths.find(
      (path) => path.kind === 'input' && path.resource === 'item:speed-module-2',
    );

    expect(suggestion?.scoreFactors.outputs).toBe(suggestionScoreWeights.suppliedInput);
    expect(suggestion?.scoreFactors.inputs).toBeLessThan(0);
  });

  it('rewards chains which join the cell interface over equally long alternatives', () => {
    const connected = {
      target: 'item:iron-plate',
      recipes: ['first', 'second'],
      inputs: ['item:coal'],
      outputs: ['item:stone'],
    };
    const disconnected = { ...connected, inputs: ['item:wood'], outputs: ['item:fish'] };

    expect(
      scoreRecipeSuggestion(
        defaultDataset.data,
        connected,
        new Set(['item:coal']),
        new Set(['item:stone']),
      ),
    ).toBeGreaterThan(
      scoreRecipeSuggestion(defaultDataset.data, disconnected, new Set(), new Set()),
    );
  });

  it('does not penalize a side product which can be voided in one step', () => {
    const plan = {
      target: 'item:iron-plate',
      recipes: ['first'],
      inputs: [],
      outputs: [waste],
    };

    expect(scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set())).toBe(
      scoreRecipeSuggestion(defaultDataset.data, { ...plan, outputs: [] }, new Set(), new Set()),
    );
  });

  it('penalizes a returned catalyst that is not already at the cell boundary', () => {
    const plan = { recipes: ['angels-ore8-powder'] };
    const catalyst = 'item:angels-milling-drum';

    expect(scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set())).toBeLessThan(
      scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set([catalyst])),
    );
  });

  it('recognizes a returned ingredient as a catalyst even without productivity metadata', () => {
    const plan = { recipes: ['angels-water-enriched-cooling-1'] };
    const catalyst = 'fluid:angels-liquid-water-semiheavy-1';

    expect(scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set())).toBeLessThan(
      scoreRecipeSuggestion(defaultDataset.data, plan, new Set(), new Set([catalyst])),
    );
  });
});

describe('suggestedRecipePaths', () => {
  it('favors the declared main product while keeping byproduct routes available', async () => {
    const { staticData } = await nullius();
    const index = buildSuggestionPlanIndex(staticData);
    const paths = suggestedRecipePaths(
      staticData,
      index,
      'sand',
      undefined,
      undefined,
      undefined,
      0.06,
    );

    expect(staticData.recipes['nullius-sand'].mainProduct).toBe('item:nullius-sand');
    expect(staticData.recipes['nullius-sandstone-block'].mainProduct).toBe('item:stone-brick');
    const sand = paths.find(({ plan }) => plan.recipes.at(-1) === 'nullius-sand');
    const bricks = paths.find(({ plan }) => plan.recipes.at(-1) === 'nullius-sandstone-block');
    expect(sand?.scoreFactors.mainProduct).toBe(suggestionScoreWeights.mainProduct);
    expect(bricks?.scoreFactors.mainProduct).toBe(0);
    expect(sand!.score).toBeGreaterThan(bricks!.score);
  });

  it('scores Nullius sand and ethylene producers even when there are more than three', async () => {
    const { staticData } = await nullius();
    const index = buildSuggestionPlanIndex(staticData);
    const sand = suggestedRecipePaths(
      staticData,
      index,
      'sand',
      undefined,
      undefined,
      undefined,
      0.04,
    );
    const ethylene = suggestedRecipePaths(
      staticData,
      index,
      'makes:fluid:nullius-ethylene',
      undefined,
      undefined,
      undefined,
      0.07,
    );

    expect(sand.filter((path) => path.kind === 'input').length).toBeGreaterThan(3);
    expect(sand[0]?.plan.recipes.at(-1)).toBe('nullius-sand');
    expect(ethylene.filter((path) => path.kind === 'input').length).toBeGreaterThan(3);
    expect(ethylene[0]?.plan.recipes.at(-1)).toBe('nullius-ethylene');
    const lateEthylene = ethylene.find(
      ({ plan }) => plan.recipes.at(-1) === 'nullius-carbon-monoxide-to-alkenes',
    );
    expect(lateEthylene).toBeDefined();
    expect(ethylene[0].scoreFactors.progress).toBeGreaterThan(lateEthylene!.scoreFactors.progress);
  });

  it('recommends boxing for a terraforming drone that requires boxed landfill', async () => {
    const { staticData } = await nullius();
    const index = buildSuggestionPlanIndex(staticData);
    const paths = suggestedRecipePaths(
      staticData,
      index,
      '',
      newCell('nullius-terraforming-drone-red'),
    );

    expect(paths).toContainEqual(
      expect.objectContaining({
        resource: 'item:nullius-box-land-fill-iron',
        kind: 'input',
        plan: expect.objectContaining({
          recipes: ['nullius-box-land-fill-iron'],
          packagingFallback: false,
        }),
      }),
    );
  });

  it('gives void suggestions an additional certainty score', () => {
    const paths = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      `uses:${waste}`,
    );
    const voidSuggestion = paths.find((path) => path.kind === 'void');

    expect(voidSuggestion?.scoreFactors.certainty).toBe(suggestionScoreWeights.void);
  });

  it('puts a chain which supplies a cell input ahead of a shorter void route', () => {
    const paths = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      `uses:${waste}`,
      {
        entries: [{ recipe: 'angels-ore1-chunk' }, { recipe: 'angels-ore1-crystal' }],
      },
    );

    const sulfuricAcid = paths.find(
      (path) =>
        path.kind === 'chain' &&
        'target' in path.plan &&
        path.plan.target === 'fluid:angels-liquid-sulfuric-acid',
    );
    const clarifier = paths.find((path) => path.kind === 'void' && path.plan.recipes.length === 1);

    expect(sulfuricAcid).toBeDefined();
    if (clarifier) expect(sulfuricAcid!.score).toBeGreaterThan(clarifier.score);
  });

  it('does not surface a cycle for supplying an explicitly imported input', () => {
    const entries = [{ recipe: 'angels-ore1-chunk' }, { recipe: 'angels-ore1-crystal' }];
    const target = 'fluid:angels-liquid-sulfuric-acid' as const;
    const findCycle = (cell: Cell) =>
      suggestedRecipePaths(
        defaultDataset.data,
        defaultDataset.suggestionPlans,
        `uses:${waste}`,
        cell,
      ).find(
        (path) => path.kind === 'chain' && 'target' in path.plan && path.plan.target === target,
      );

    const ordinaryCycle = findCycle({ entries });
    const explicitlyImportedCycle = findCycle({ entries, imports: [target] });

    expect(ordinaryCycle?.scoreFactors.outputs).toBe(suggestionScoreWeights.suppliedInput);
    expect(explicitlyImportedCycle).toBeUndefined();
  });

  it('treats products one free air-processing step away as available inputs', () => {
    const paths = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      `uses:${waste}`,
      {
        entries: [{ recipe: 'angels-ore1-chunk' }, { recipe: 'angels-ore1-crystal' }],
      },
    );
    const sulfuricAcid = paths.find(
      (path) =>
        path.kind === 'chain' &&
        'target' in path.plan &&
        path.plan.target === 'fluid:angels-liquid-sulfuric-acid',
    );

    expect(sulfuricAcid?.plan).toMatchObject({ inputs: ['fluid:angels-gas-oxygen'] });
    expect(sulfuricAcid?.score).toBeCloseTo(22.3604);
  });

  it('limits the combined path suggestions to the ten best candidates', () => {
    const paths = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      `uses:${waste}`,
    );

    expect(paths.length).toBeLessThanOrEqual(10);
    expect(paths.map((path) => path.score)).toEqual(
      [...paths.map((path) => path.score)].sort((a, b) => b - a),
    );
  });

  it('excludes barrel conversion recipes from void recommendations', () => {
    const water = 'fluid:water' as const;
    const paths = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      `uses:${water}`,
    );

    expect(paths.flatMap((path) => path.plan.recipes)).not.toContain('water-barrel');
    expect(paths.flatMap((path) => path.plan.recipes)).not.toContain('empty-water-barrel');
    expect(
      paths
        .flatMap((path) => path.plan.recipes)
        .some((id) => {
          const recipe = defaultDataset.data.recipes[id]!;
          return isBarrelling(recipe) || isUnbarrelling(recipe);
        }),
    ).toBe(false);
  });
});

describe('RecipeSuggestions', () => {
  it('shows net quantities on a cycle suggestion', () => {
    const cell = {
      entries: [{ recipe: 'angels-ore1-chunk' }, { recipe: 'angels-ore1-crystal' }],
    };
    render(h(RecipeSuggestions, { search: `uses:${waste}`, cell, progress: 0 }));

    expect(
      screen.getByLabelText(
        `Needs: 60 ${resourceName(defaultDataset.data, 'fluid:angels-gas-oxygen')}`,
      ),
    ).toBeTruthy();
  });

  it('marks a make suggestion as an explicit import and hides it', async () => {
    const user = userEvent.setup();
    render(h(SuggestionsExample, { initialCell: { entries: [{ recipe: 'speed-module-3' }] } }));

    const card = screen
      .getByRole('heading', {
        name: `Make ${resourceName(defaultDataset.data, 'item:speed-module-2')}`,
      })
      .closest('article');
    expect(card).not.toBeNull();
    if (!card) return;
    await user.click(within(card).getByRole('button', { name: 'make explicit import' }));

    expect(
      screen.queryByRole('heading', {
        name: `Make ${resourceName(defaultDataset.data, 'item:speed-module-2')}`,
      }),
    ).toBeNull();
  });

  it('marks a use suggestion as an explicit export and hides it', async () => {
    const user = userEvent.setup();
    render(
      h(SuggestionsExample, { initialCell: { entries: [{ recipe: 'bob-speed-processor' }] } }),
    );

    await user.click(screen.getByRole('button', { name: 'make explicit export' }));

    expect(
      screen.queryByRole('heading', {
        name: `Use ${resourceName(defaultDataset.data, 'item:bob-speed-processor')}`,
      }),
    ).toBeNull();
  });

  it('hides recipes which make an explicitly imported resource', () => {
    const cell = {
      entries: [{ recipe: 'speed-module-3' }],
      imports: ['item:speed-module-2' as const],
    };
    const { queryByRole } = render(h(RecipeSuggestions, { search: '', cell, progress: 0 }));

    expect(
      queryByRole('heading', {
        name: `Make ${resourceName(defaultDataset.data, 'item:speed-module-2')}`,
      }),
    ).toBeNull();
  });

  it('hides recipes which consume an explicitly exported resource', () => {
    const cell = {
      entries: [{ recipe: 'bob-speed-processor' }],
      exports: ['item:bob-speed-processor' as const],
    };
    const { queryByRole } = render(h(RecipeSuggestions, { search: '', cell, progress: 0 }));

    expect(
      queryByRole('heading', {
        name: `Use ${resourceName(defaultDataset.data, 'item:bob-speed-processor')}`,
      }),
    ).toBeNull();
  });

  it('shows the effects of a suggested output recipe', () => {
    const cell = { entries: [{ recipe: 'bob-speed-processor' }] };
    const suggestion = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      '',
      cell,
    ).find((path) => path.kind === 'output' && path.resource === 'item:bob-speed-processor');
    expect(suggestion).toBeDefined();
    if (!suggestion || !('target' in suggestion.plan)) return;

    const { getByRole } = render(h(RecipeSuggestions, { search: '', cell, progress: 0 }));
    const card = getByRole('heading', {
      name: `Use ${resourceName(defaultDataset.data, suggestion.resource)}`,
    }).closest('article');
    expect(card).not.toBeNull();
    if (!card) return;

    const { plan } = suggestion;
    expect(
      within(card).getByLabelText(
        `Needs: ${[plan.target, ...plan.inputs].map((v) => resourceName(defaultDataset.data, v)).join(', ')}`,
      ),
    ).toBeTruthy();
    expect(
      within(card).getByLabelText(
        `Makes: ${plan.outputs.map((v) => resourceName(defaultDataset.data, v)).join(', ')}`,
      ),
    ).toBeTruthy();
  });

  it('adds every recipe in a suggested path from its card button in reverse order', async () => {
    const user = userEvent.setup();
    const cell = { entries: [{ recipe: 'bob-speed-processor' }] };
    const path = suggestedRecipePaths(
      defaultDataset.data,
      defaultDataset.suggestionPlans,
      '',
      cell,
    )[0]!;
    const onAdd = vi.fn();
    const { container } = render(h(RecipeSuggestions, { search: '', cell, progress: 0, onAdd }));

    await user.click(container.querySelector('.recipe-suggestions-card-head .recipe-add')!);

    expect(onAdd.mock.calls.map(([id]) => id)).toEqual([...path.plan.recipes].reverse());
  });
});
