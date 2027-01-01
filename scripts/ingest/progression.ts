import { createHash } from 'node:crypto';
import type {
  EntityPrototype,
  EnergySource,
  RawData,
  RecipePrototype,
  TechnologyPrototype,
} from 'factorio-raw-types/prototypes';
import type {
  ProgressionData,
  ProgressionRecipe,
  ProgressionTechnology,
} from '../../src/dataset/progression.ts';
import type { ResourceId, StaticDataPacked } from '../../src/types.ts';
import { resolveLocale } from '../locale.ts';
import { ITEM_KEYS } from '../raw-keys.ts';
import { arr, isProduced, RProduct, type RLocale } from '../raw-validators.ts';
import { isNulliusStarterRepair } from './nullius.ts';
import { powerInMegawatts } from '../synthetic.ts';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function technology(raw: TechnologyPrototype, human?: string): ProgressionTechnology {
  return {
    human,
    prerequisites: arr(raw.prerequisites ?? []),
    effects: arr(raw.effects ?? []),
    enabled: raw.enabled !== false,
    hidden: raw.hidden || undefined,
    unit: raw.unit && {
      count: raw.unit.count,
      countFormula: raw.unit.count_formula,
      time: raw.unit.time,
      ingredients: arr(raw.unit.ingredients).map(([id, amount]) => [`item:${id}`, amount]),
    },
    trigger: raw.research_trigger,
    maxLevel: raw.max_level,
    ignoreTechCostMultiplier: raw.ignore_tech_cost_multiplier || undefined,
  };
}

function recipe(raw: RecipePrototype, unlocks: string[]): ProgressionRecipe {
  const results = arr(raw.results ?? [])
    .map((p) => RProduct.parse(p))
    .filter(isProduced);
  // Existing packed products already retain ordinary amounts, probabilities and catalyst shares.
  // Retain the raw result array when any result requires additional batch semantics.
  const extra = results.some(
    (p) =>
      p.temperature !== undefined ||
      p.shared_probability !== undefined ||
      p.extra_count_fraction !== undefined ||
      p.percent_spoiled !== undefined ||
      p.reset_freshness_on_craft !== undefined,
  );
  function ignoredStats(
    products: { type: string; name: string; ignored_by_stats?: number }[],
  ): [ResourceId, number][] | undefined {
    const entries = products
      .filter((p) => p.ignored_by_stats)
      .map((p): [ResourceId, number] => [`${p.type}:${p.name}` as ResourceId, p.ignored_by_stats!]);
    return entries.length ? entries : undefined;
  }
  return {
    initiallyEnabled: raw.enabled !== false,
    unlocks,
    hideFromPlayerCrafting: raw.hide_from_player_crafting || undefined,
    hidden: raw.hidden || undefined,
    ignoredInputStats: ignoredStats(arr(raw.ingredients ?? [])),
    ignoredOutputStats: ignoredStats(results),
    surfaceConditions: raw.surface_conditions,
    maximumProductivity: raw.maximum_productivity,
    unlockResults: raw.unlock_results,
    results: extra ? arr(raw.results ?? []) : undefined,
  };
}

export function extractProgression(
  raw: RawData,
  locales: Record<string, RLocale>,
  packed: StaticDataPacked,
  rawSha256: string,
  rules: ProgressionData['rules'] = {},
): ProgressionData {
  const { recipes: packedRecipes, ...staticData } = packed;
  const data: ProgressionData = {
    version: 1,
    source: {
      rawSha256,
      staticSha256: digest(JSON.stringify(staticData)),
      recipesSha256: digest(JSON.stringify({ recipes: packedRecipes })),
    },
    technologies: {},
    recipes: {},
    labs: {},
    placements: {},
    executors: {},
    surfaces: {},
    rocketLaunchProducts: {},
    rules,
  };
  const unlocks = new Map<string, Set<string>>();
  function addUnlock(recipe: string, technology: string) {
    const ids = unlocks.get(recipe) ?? new Set<string>();
    ids.add(technology);
    unlocks.set(recipe, ids);
  }
  for (const [id, tech] of Object.entries(raw.technology)) {
    data.technologies[id] = technology(tech, resolveLocale(id, locales, 'technology'));
    for (const prerequisite of data.technologies[id].prerequisites)
      if (!raw.technology[prerequisite])
        throw new Error(`Missing prerequisite ${id}/${prerequisite}`);
    for (const effect of data.technologies[id].effects) {
      if (effect.type !== 'unlock-recipe') continue;
      if (!raw.recipe[effect.recipe])
        throw new Error(`Missing unlocked recipe ${id}/${effect.recipe}`);
      addUnlock(effect.recipe, id);
    }
  }
  for (const [id, packedRecipe] of Object.entries(packedRecipes)) {
    if (packedRecipe.s) continue; // Synthetic operations obtain availability from their executor.
    const rawRecipe = raw.recipe[id];
    if (!rawRecipe) throw new Error(`Dataset recipe missing from raw export: ${id}`);
    for (const alternative of arr(rawRecipe.alternative_unlock_methods ?? [])) {
      if (!raw.technology[alternative])
        throw new Error(`Missing alternative unlock ${id}/${alternative}`);
      addUnlock(id, alternative);
    }
    data.recipes[id] = recipe(rawRecipe, [...(unlocks.get(id) ?? [])]);
  }
  // Ensure the export describes the same recipe catalogue, accounting for documented exclusions.
  for (const [id, r] of Object.entries(raw.recipe)) {
    if (
      (!r.hidden ||
        (r as RecipePrototype & { categories?: string[] }).categories?.includes('recycling')) &&
      !r.parameter &&
      !isNulliusStarterRepair(id) &&
      !packedRecipes[id]
    )
      throw new Error(`Raw recipe missing from dataset: ${id}`);
  }

  const entities = new Map<string, EntityPrototype>();
  const nonEntities = new Set<string>([...ITEM_KEYS, 'tile']);
  for (const [type, group] of Object.entries(raw) as [string, Record<string, EntityPrototype>][]) {
    if (nonEntities.has(type)) continue;
    for (const entity of Object.values(group))
      if (entity.collision_box || entity.selection_box || entity.minable || entity.flags)
        entities.set(entity.name, entity);
  }
  const rawItems = new Set(ITEM_KEYS.flatMap((key) => Object.keys(raw[key] ?? {})));
  for (const [id, tech] of Object.entries(data.technologies)) {
    for (const [pack] of tech.unit?.ingredients ?? []) {
      if (!rawItems.has(pack.slice(5))) throw new Error(`Missing research pack ${id}/${pack}`);
    }
  }
  for (const key of ITEM_KEYS) {
    for (const [id, item] of Object.entries(raw[key] ?? {})) {
      if (!packed.resources[`item:${id}`]) continue;
      if (item.place_result) {
        const entity = entities.get(item.place_result);
        if (!entity) throw new Error(`Missing placement entity ${id}/${item.place_result}`);
        const placing = entity.placeable_by;
        const choices = placing ? (Array.isArray(placing) ? placing : [placing]) : [];
        data.placements[id] = {
          entity: item.place_result,
          count: choices.find((p) => p.item === id)?.count ?? 1,
        };
      }
      if (item.rocket_launch_products)
        data.rocketLaunchProducts[id] = arr(item.rocket_launch_products);
    }
  }
  for (const [id, lab] of Object.entries(raw.lab ?? {})) {
    for (const input of arr(lab.inputs))
      if (!rawItems.has(input)) throw new Error(`Missing lab input ${id}/${input}`);
    data.labs[id] = {
      human: resolveLocale(id, locales, 'entity'),
      inputs: arr(lab.inputs).map((pack): ResourceId => `item:${pack}`),
      speed: lab.researching_speed ?? 1,
      packDrainRate: (lab.science_pack_drain_rate_percent ?? 100) / 100,
      hidden: lab.hidden || undefined,
    };
  }
  for (const id of new Set([...Object.keys(packed.machines), ...Object.keys(data.labs)])) {
    const entity = (raw.lab?.[id] ?? entities.get(id)) as
      | (EntityPrototype & {
          effect_receiver?: {
            base_effect?: NonNullable<ProgressionData['executors'][string]['baseEffect']>;
          };
          fixed_recipe?: string;
          ingredient_count?: number;
          energy_source?: EnergySource;
          energy_usage?: string;
          rocket_parts_required?: number;
        })
      | undefined;
    if (!entity) throw new Error(`Missing executor entity ${id}`);
    const placing = entity.placeable_by;
    const executor = {
      surfaceConditions: entity.surface_conditions,
      baseEffect: entity.effect_receiver?.base_effect,
      fixedRecipe: entity.fixed_recipe,
      ingredientCount: entity.ingredient_count,
      energySource: entity.energy_source?.type,
      burner:
        entity.energy_source?.type === 'burner' && entity.energy_usage
          ? {
              power: powerInMegawatts(entity.energy_usage),
              effectivity: entity.energy_source.effectivity ?? 1,
              fuelCategories: arr(entity.energy_source.fuel_categories ?? ['chemical']),
            }
          : undefined,
      rocketPartsRequired: entity.rocket_parts_required,
      placeableBy: placing ? (Array.isArray(placing) ? placing : [placing]) : undefined,
    };
    if (Object.values(executor).some((v) => v !== undefined)) data.executors[id] = executor;
  }
  const defaults = Object.fromEntries(
    Object.entries(raw['surface-property'] ?? {}).map(([id, property]) => [
      id,
      property.default_value,
    ]),
  );
  for (const [id, planet] of Object.entries(raw.planet ?? {})) {
    data.surfaces[id] = { ...defaults, ...planet.surface_properties };
  }
  for (const [id, rule] of Object.entries(rules)) {
    if (!data.technologies[id]) throw new Error(`Missing scripted technology ${id}`);
    for (const requirement of rule.requirements) {
      if (requirement.kind === 'unsupported') continue;
      for (const target of requirement.targets) {
        const exists =
          requirement.kind === 'entity'
            ? entities.has(target.id)
            : requirement.kind === 'item'
              ? rawItems.has(target.id)
              : !!raw.fluid?.[target.id];
        if (!exists) throw new Error(`Missing scripted requirement target ${id}/${target.id}`);
      }
    }
  }
  return data;
}
