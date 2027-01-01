#!/usr/bin/env node

import { resolve } from 'node:path';
import * as fs from 'node:fs/promises';
import * as z from 'zod/mini';
import { isItem } from '../src/types.ts';
import type { BoundingBox, Color, FluidBox, RawData } from 'factorio-raw-types/prototypes';
import { ITEM_KEYS } from './raw-keys.ts';
import { arr, effectLimits, isProduced, RIngredient, RLocale, RProduct } from './raw-validators.ts';
import { resolveLocale } from './locale.ts';
import { entriesOf } from '../src/ts.ts';
import { analyse } from './complexity.ts';
import { packStaticData } from './pack-static-data.ts';
import {
  energyInMegajoules,
  itemFuelCategories,
  placingItems,
  powerInMegawatts,
  syntheticRecipes,
} from './synthetic.ts';
import { checkBelts, handleBelts } from './ingest/belts.ts';
import { checkInserters, handleInserters, inserterCapacityBonuses } from './ingest/inserters.ts';
import { isNulliusStarterRepair } from './ingest/nullius.ts';
import { digest, extractProgression } from './ingest/progression.ts';
import { extractProgressionRules } from './ingest/progression-rules.ts';
import { fromAirSuggestionStages } from '../src/compute/from-air.ts';
import { singleStepVoidableResources } from '../src/compute/void-path.ts';
import type {
  Beacon,
  ChartColor,
  Ingredient,
  InserterCapacityBonus,
  IngredientTemperature,
  Machine,
  MachineFluidBox,
  MachineKind,
  MachineSize,
  Module,
  Product,
  Recipe,
  Resource,
  ResourceId,
  StaticData,
  StaticEntity,
} from '../src/types.ts';

/**
 * Everything with `crafting_categories`, i.e. everything which can run a recipe. `character` is
 * hand crafting, and the only thing covering the mods' manual-only categories. `god-controller`
 * is the editor's, and is not a real production option.
 */
const MACHINE_KEYS = [
  'assembling-machine',
  'furnace',
  'rocket-silo',
  'character',
] as const satisfies ReadonlyArray<keyof RawData>;

async function main() {
  const app = process.env.APP;
  const so = resolve(app ?? '.', process.env.SCRIPT_OUTPUT ?? 'script-output');
  const read = async (p: string): Promise<unknown> =>
    JSON.parse(await fs.readFile(resolve(so, p), 'utf-8'));
  const files = await fs.readdir(so);
  const localeFiles = files.filter((f) => f.endsWith('-locale.json'));
  const locales: Record<string, RLocale> = Object.fromEntries(
    await Promise.all(
      localeFiles.map(async (f): Promise<[string, RLocale]> => [
        f.replace(/-locale\.json$/, ''),
        RLocale.parse(await read(f)),
      ]),
    ),
  );
  const dump = await fs.readFile(resolve(so, 'data-raw-dump.json'), 'utf8');
  const v = JSON.parse(dump) as RawData;
  const recipes = handleRecipes(v.recipe, locales);
  if (files.includes('ingredient-order.json')) {
    const order = z
      .record(z.string(), z.array(z.string()))
      .parse(await read('ingredient-order.json'));
    applyItemIngredientOrder(recipes, order);
  }
  const machines = handleMachines(v, locales);
  addSynthetic(v, recipes, machines, locales);
  const modules = handleModules(v);
  const beacons = handleBeacons(v, locales);
  const belts = handleBelts(v, locales);
  const inserters = handleInserters(v, locales);
  const entities = handleEntities(v);

  // Mods disable content by setting `hidden` on the prototype rather than deleting it (e.g. Angel's
  // `functions.hide` / `OV.disable_recipe`), so hidden entries are dead but still in the dump. A
  // handful of hidden items are nonetheless live because surviving recipes reference them
  // (`rocket-part`), so keep anything a surviving recipe mentions. The void markers used to be
  // kept by this too, until `isProduced` stopped counting a never-rolled result as a reference.
  const referenced = new Set<ResourceId>();
  for (const recipe of Object.values(recipes)) {
    for (const { resource } of recipe.ingredients) referenced.add(resource);
    for (const { resource } of recipe.products) referenced.add(resource);
  }

  const resources: Record<ResourceId, Resource> = {};
  let dropped = 0;
  for (const key of ITEM_KEYS) {
    for (const [itemId, item] of entriesOf(v[key] ?? {})) {
      const id = `item:${itemId}` as const;
      if (
        (item.hidden || item.parameter || isNulliusStarterRepair(itemId)) &&
        !referenced.has(id)
      ) {
        dropped++;
        continue;
      }
      // every item subtype shares the `item-name.` locale namespace
      resources[id] = {
        human: resolveLocale(itemId, locales, 'item'),
        stackSize: item.stack_size,
        fuelValue: item.fuel_value ? energyInMegajoules(item.fuel_value) : undefined,
        fuelCategories: item.fuel_value ? itemFuelCategories(item) : undefined,
        burntResult: item.burnt_result ? `item:${item.burnt_result}` : undefined,
      };
    }
  }

  for (const [fluidId, fluid] of Object.entries(v.fluid)) {
    const id = `fluid:${fluidId}` as const;
    if (fluid.hidden && !referenced.has(id)) {
      dropped++;
      continue;
    }
    resources[id] = {
      human: resolveLocale(fluidId, locales, 'fluid'),
    };
  }
  console.log(`Resources: ${Object.keys(resources).length} (excluded ${dropped})`);

  // A recipe referencing a resource we never emitted means ITEM_KEYS is missing a subtype.
  const dangling = new Set<ResourceId>();
  for (const id of referenced) {
    if (!(id in resources)) dangling.add(id);
  }
  if (dangling.size > 0) {
    console.log(`Dangling resource refs: ${dangling.size}`, [...dangling].slice(0, 20));
  }

  const missingSpentFuel = Object.entries(resources).filter(
    ([, resource]) => resource.burntResult && !(resource.burntResult in resources),
  );
  if (missingSpentFuel.length > 0) {
    console.log(
      `Fuel burnt results with no item: ${missingSpentFuel.length}`,
      missingSpentFuel.slice(0, 20).map(([id, resource]) => `${id} -> ${resource.burntResult}`),
    );
  }
  const fuelCategories = new Set(
    Object.values(resources).flatMap((resource) => resource.fuelCategories ?? []),
  );
  const burnerCategoriesWithoutFuel = new Set(
    Object.values(machines)
      .flatMap((machine) => machine.burner?.fuelCategories ?? [])
      .filter((category) => !fuelCategories.has(category)),
  );
  if (burnerCategoriesWithoutFuel.size > 0) {
    console.log('Burner categories with no live item fuel:', [...burnerCategoriesWithoutFuel]);
  }

  // Every category a live recipe names should be craftable somewhere; anything left over means we
  // have dropped a machine we should have kept (or kept a recipe we should have dropped).
  const craftable = new Set(Object.values(machines).flatMap((m) => m.categories));
  const homeless = new Set(
    Object.values(recipes)
      .flatMap((r) => r.categories)
      .filter((c) => !craftable.has(c)),
  );
  if (homeless.size > 0) {
    console.log(`Recipe categories with no machine: ${homeless.size}`, [...homeless].slice(0, 20));
  }

  checkModules(modules, machines, resources);
  checkBeacons(beacons, v);
  checkBelts(belts, v, resources);
  checkInserters(inserters, resources);
  checkCatalysts(recipes);
  checkRecipeFluidBoxes(recipes, machines);

  const { sciencePacks, inserterCapacityBonuses } = applyComplexity(v, recipes, resources);
  const fromAir = fromAirSuggestionStages({ recipes });
  const suggestionPreload = {
    fromAirRecipeByProduct: Object.fromEntries(
      fromAir.flatMap((stage) =>
        stage.flatMap(({ id, adds }) => adds.map((product) => [product, id] as const)),
      ),
    ),
    fromAirOneStepProducts: fromAir[1]?.flatMap(({ adds }) => adds) ?? [],
    singleStepVoidableResources: [...singleStepVoidableResources({ recipes })],
  };

  const staticData: StaticData = {
    recipes,
    resources,
    machines,
    modules,
    beacons,
    belts,
    inserters,
    inserterCapacityBonuses,
    entities,
    sciencePacks,
    suggestionPreload,
  };
  const packed = packStaticData(staticData);
  const { recipes: packedRecipes, ...withoutRecipes } = packed;
  const progression = extractProgression(
    v,
    locales,
    packed,
    digest(dump),
    await extractProgressionRules(v, app ?? '.'),
  );
  // A named dataset writes directly to its own asset directory. Keep the historical cwd output
  // names for existing regeneration commands.
  const outputDir = process.env.OUTPUT_DIR;
  if (outputDir) await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(resolve(outputDir ?? '.', 'static.json'), JSON.stringify(withoutRecipes));
  await fs.writeFile(resolve(outputDir ?? '.', 'progression.json'), JSON.stringify(progression));
  await fs.writeFile(
    resolve(outputDir ?? '.', outputDir ? 'recipes.json' : 'static-recipes.json'),
    JSON.stringify({ recipes: packedRecipes }),
  );
}

/**
 * The runtime can reorder solid ingredients while loading prototypes. Keep the raw order for
 * recipe analysis and record the permutation separately for inventory requests.
 */
function applyItemIngredientOrder(
  recipes: Record<string, Recipe>,
  order: Record<string, string[]>,
) {
  for (const [id, recipe] of Object.entries(recipes)) {
    const itemIndices = new Map<string, number>();
    for (const [index, { resource }] of recipe.ingredients.entries()) {
      if (isItem(resource)) itemIndices.set(resource.slice('item:'.length), index);
    }

    const runtimeItems = order[id] ?? [];
    const indices = runtimeItems.map((item) => itemIndices.get(item));
    if (
      indices.length !== itemIndices.size ||
      !indices.every((index) => index !== undefined) ||
      new Set(indices).size !== indices.length
    ) {
      throw new Error(`Runtime ingredient order does not match the raw ingredients for ${id}`);
    }
    const rawIndices = [...itemIndices.values()];
    if (indices.some((index, slot) => index !== rawIndices[slot])) {
      recipe.itemIngredientOrder = indices;
    }
  }
}

/**
 * Geometry and friendly chart colours for every entity with a collision box. Walking the dump by
 * shape keeps this complete when Factorio adds another entity prototype type; non-entity records
 * do not carry both a prototype `type` and `collision_box`.
 */
function handleEntities(v: RawData): Record<string, StaticEntity> {
  const entities: Record<string, StaticEntity> = {};
  const chart = v['utility-constants'].default.chart;
  const fallback = chart.default_friendly_color ?? [0, 0.38, 0.57];

  for (const table of Object.values(v) as Array<Record<string, unknown>>) {
    for (const prototype of Object.values(table)) {
      if (!prototype || typeof prototype !== 'object') continue;
      const p = prototype as Record<string, unknown>;
      if (typeof p.name !== 'string' || typeof p.type !== 'string' || !p.collision_box) continue;
      if (p.hidden === true) continue;
      const color =
        p.friendly_map_color ??
        p.map_color ??
        chart.default_friendly_color_by_type?.[p.type] ??
        chart.default_color_by_type?.[p.type] ??
        fallback;
      entities[p.name] = {
        size: machineSize(p.collision_box as BoundingBox, p.name),
        chartColor: chartColor(color as Color),
      };
    }
  }

  console.log(`Entities: ${Object.keys(entities).length}`);
  return entities;
}

export function chartColor(color: Color): ChartColor {
  const values = Array.isArray(color) ? color : [color.r ?? 0, color.g ?? 0, color.b ?? 0];
  const [r = 0, g = 0, b = 0] = values;
  const normalize = (value: number) => Math.round((value > 1 ? value / 255 : value) * 1e4) / 1e4;
  return [normalize(r), normalize(g), normalize(b)];
}

/**
 * How far through the tech tree each recipe and resource sits, from `scripts/complexity.ts`; see
 * `Recipe.complexity`. Rounded hard, because four decimals is already finer than the model is
 * meaningful to, and the field lands on every one of ~7000 entries.
 *
 * Returns the science packs the same walk found, for `StaticData.sciencePacks`.
 */
function applyComplexity(
  v: RawData,
  recipes: Record<string, Recipe>,
  resources: Record<ResourceId, Resource>,
): { sciencePacks: ResourceId[]; inserterCapacityBonuses: InserterCapacityBonus[] } {
  const { progress, recipeProgress, packs, techCost, max } = analyse(v);
  const round = (x: number) => Math.round(x * 1e4) / 1e4;
  let unreachable = 0;

  for (const [id, recipe] of Object.entries(recipes)) {
    const p = recipeProgress.get(id);
    if (p === undefined) unreachable++;
    else recipe.complexity = round(p);
  }
  for (const [id, resource] of Object.entries(resources) as [ResourceId, Resource][]) {
    const p = progress.get(id);
    if (p === undefined) unreachable++;
    else resource.complexity = round(p);
  }

  console.log(`Complexity: ${unreachable} recipes/resources have no route to them`);
  console.log(
    `Science packs: ${packs.length}`,
    packs.map((id) => resources[id]?.human ?? id),
  );
  return {
    sciencePacks: packs,
    inserterCapacityBonuses: inserterCapacityBonuses(v, techCost, max),
  };
}

/**
 * The sources which are not recipes — offshore pumps, mining drills and reactor fuel cells —
 * folded in as recipes and machines like any other, and flagged `synthetic` so the UI can
 * distinguish them. See
 * `scripts/synthetic.ts` for what they are and where the rates come from; `scripts/complexity.ts`
 * builds the same set, which is why the two agree on ids.
 *
 * The machines are new entries here rather than in `handleMachines`: they have no
 * `crafting_categories`, so their only categories are the ones the synthetic recipes invent, and a
 * machine covering several source or fuel categories accumulates one per recipe it can run.
 */
function addSynthetic(
  v: RawData,
  recipes: Record<string, Recipe>,
  machines: Record<string, Machine>,
  locales: Record<string, RLocale>,
) {
  const synthetic = syntheticRecipes(v);
  const added = new Set<string>();

  for (const s of synthetic) {
    const sourceName = resolveLocale(s.name.source, locales, s.name.locale) ?? s.name.source;
    recipes[s.id] = {
      // trimmed: a couple of Angel's names carry a trailing space ("Infinite rubyte ")
      human: `${s.name.verb} ${sourceName}`.trim(),
      ingredients: s.ingredients.map(toIng),
      products: s.products.map((product) => toProd(product, false)),
      duration: s.duration,
      categories: [s.category],
      synthetic: true,
    };

    for (const m of s.machines) {
      const known = machines[m.id];
      if (known) {
        if (!known.categories.includes(s.category)) known.categories.push(s.category);
        continue;
      }
      added.add(m.id);
      machines[m.id] = {
        human: resolveLocale(m.id, locales, 'entity'),
        kind: m.kind,
        item: m.item,
        categories: [s.category],
        speed: m.speed,
        size: m.size,
        moduleSlots: m.moduleSlots,
        allowedEffects: m.allowedEffects,
        allowedModuleCategories: m.allowedModuleCategories,
      };
    }
  }

  console.log(`Synthetic: ${synthetic.length} recipes over ${added.size} machines`);
}

function handleRecipes(v: RawData['recipe'], locales: Record<string, RLocale>) {
  const usesModernProducts = Object.values(v).some((recipe) => 'categories' in recipe);
  const unnamed: string[] = [];
  let skipped = 0;
  let productive = 0;
  let voided = 0;
  const unresolvedMainProducts: string[] = [];

  const recipes: Record<string, Recipe> = Object.fromEntries(
    Object.entries(v)
      .filter(([id, r]) => {
        // `hidden` is how mods disable a recipe without deleting it; `parameter` marks the
        // blueprint-parameter placeholders, which have no ingredients or results at all.
        if (
          (!r.hidden ||
            (r as typeof r & { categories?: string[] }).categories?.includes('recycling')) &&
          !r.parameter &&
          !isNulliusStarterRepair(id)
        )
          return true;
        skipped++;
        return false;
      })
      .map(([id, r]) => {
        const human = resolveLocale(id, locales, 'recipe');
        if (human === undefined) unnamed.push(id);
        const ingredients = arr(r.ingredients ?? [])
          .map((ing) => RIngredient.parse(ing))
          .map(toIng);
        const products = arr(r.results ?? [])
          .map((res) => RProduct.parse(res))
          .filter((res) => {
            if (isProduced(res)) return true;
            voided++;
            return false;
          })
          .map((product) => toProd(product, usesModernProducts));
        let mainProduct: ResourceId | undefined;
        if (r.main_product) {
          const idMatches = new Set(
            products
              .map(({ resource }) => resource)
              .filter((resource) => resource.slice(resource.indexOf(':') + 1) === r.main_product),
          );
          if (idMatches.size === 1) [mainProduct] = idMatches;
          else unresolvedMainProducts.push(`${id}/${r.main_product}`);
        }
        const duration = r.energy_required ?? 0.5;
        // `crafting` is the game's default for a recipe which names no category.
        // Factorio 2.1 writes the full list in `categories`; earlier dumps use `category`.
        const categories = (r as typeof r & { categories?: string[] }).categories ?? [
          r.category ?? 'crafting',
          ...(r.additional_categories ?? []),
        ];
        // Off by default in the game, and set explicitly false by 17 live recipes here, so the
        // absent case and the false case mean the same thing; emit the flag only when it is on.
        const allowProductivity = r.allow_productivity ? (true as const) : undefined;
        if (allowProductivity) productive++;
        return [
          id,
          { human, ingredients, products, mainProduct, duration, categories, allowProductivity },
        ] as const;
      }),
  );

  const catalysed = Object.values(recipes).flatMap((r) =>
    r.products.filter((p) => p.ignoredByProductivity),
  ).length;
  console.log(
    `Recipes: ${Object.keys(recipes).length} (excluded ${skipped}),` +
      ` ${productive} allowing productivity, ${voided} results which are never produced,` +
      ` ${catalysed} results part catalyst`,
  );
  if (unnamed.length > 0) {
    console.log(`Unnamed recipes: ${unnamed.length}`, unnamed.slice(0, 20));
  }
  if (unresolvedMainProducts.length > 0) {
    console.log(
      `Recipes with an unresolved main product: ${unresolvedMainProducts.length}`,
      unresolvedMainProducts.slice(0, 20),
    );
  }
  return recipes;
}

/**
 * The crafting machines, keyed by prototype id. As with recipes, `hidden` is how the mods disable a
 * machine without deleting it; dropping those leaves every live recipe's category still covered.
 */
function handleMachines(v: RawData, locales: Record<string, RLocale>) {
  const machines: Record<string, Machine> = {};
  const placedBy = placingItems(v);
  let skipped = 0;

  for (const key of MACHINE_KEYS) {
    for (const [id, m] of entriesOf(v[key] ?? {})) {
      if (m.hidden) {
        skipped++;
        continue;
      }
      machines[id] = {
        human: resolveLocale(id, locales, 'entity'),
        kind: key satisfies MachineKind,
        item: placedBy.get(id),
        categories: m.crafting_categories ?? [],
        // the character has no `crafting_speed`; hand crafting runs at the recipe's stated time
        speed: 'crafting_speed' in m ? (m.crafting_speed ?? 1) : 1,
        size: machineSize(m.collision_box, id),
        fluidBoxes: 'fluid_boxes' in m ? machineFluidBoxes(m.fluid_boxes) : undefined,
        moduleSlots: 'module_slots' in m ? m.module_slots : undefined,
        baseProductivity:
          'effect_receiver' in m ? m.effect_receiver?.base_effect?.productivity : undefined,
        // both absent-means-everything; see `Machine.allowedEffects`
        allowedEffects: 'allowed_effects' in m ? effectLimits(m.allowed_effects) : undefined,
        allowedModuleCategories:
          'allowed_module_categories' in m ? m.allowed_module_categories : undefined,
        burner:
          'energy_source' in m && m.energy_source?.type === 'burner' && 'energy_usage' in m
            ? {
                power: powerInMegawatts(m.energy_usage),
                effectivity: m.energy_source.effectivity ?? 1,
                fuelCategories: m.energy_source.fuel_categories ?? ['chemical'],
              }
            : undefined,
      };
    }
  }

  console.log(`Machines: ${Object.keys(machines).length} (dropped ${skipped} hidden)`);
  return machines;
}

function checkRecipeFluidBoxes(recipes: Record<string, Recipe>, machines: Record<string, Machine>) {
  const missing: string[] = [];
  for (const [recipeId, recipe] of Object.entries(recipes)) {
    const indexedInputs = recipe.ingredients.flatMap((ingredient) =>
      ingredient.fluidboxIndex ? [ingredient.fluidboxIndex] : [],
    );
    const indexedOutputs = recipe.products.flatMap((product) =>
      product.fluidboxIndex ? [product.fluidboxIndex] : [],
    );
    if (indexedInputs.length === 0 && indexedOutputs.length === 0) continue;

    for (const [machineId, machine] of Object.entries(machines)) {
      if (!machine.categories.some((category) => recipe.categories.includes(category))) continue;
      const boxes = machine.fluidBoxes ?? [];
      const inputs = boxes.filter(
        (box) => box.productionType === 'input' || box.productionType === 'input-output',
      ).length;
      const outputs = boxes.filter(
        (box) => box.productionType === 'output' || box.productionType === 'input-output',
      ).length;
      if (indexedInputs.some((index) => index > inputs)) {
        missing.push(`${recipeId} input on ${machineId}`);
      }
      if (indexedOutputs.some((index) => index > outputs)) {
        missing.push(`${recipeId} output on ${machineId}`);
      }
    }
  }
  if (missing.length > 0) {
    console.log(
      `Recipe fluidbox indexes missing on compatible machines: ${missing.length}`,
      missing.slice(0, 20),
    );
  }
}

/**
 * Factorio collision boxes inset the footprint slightly (a 3×3 assembler is −1.2…1.2), so round
 * their span upward to recover whole grid tiles. Every production machine in the shipped pack has
 * one; failing loudly makes a new prototype shape a data-model decision rather than a zero-sized
 * radar rectangle.
 */
export function machineSize(collisionBox: BoundingBox | undefined, id: string): MachineSize {
  if (!collisionBox || !Array.isArray(collisionBox)) {
    throw new Error(`Machine ${id} has no array collision_box`);
  }
  const [left, top] = point(collisionBox[0]);
  const [right, bottom] = point(collisionBox[1]);
  return { width: Math.ceil(right - left), height: Math.ceil(bottom - top) };
}

function point(position: unknown): [number, number] {
  if (!Array.isArray(position) || position.length !== 2) {
    throw new Error('Expected a collision box point to be an array');
  }
  const [x, y] = position;
  if (typeof x !== 'number' || typeof y !== 'number') {
    throw new Error('Expected numeric collision box coordinates');
  }
  return [x, y];
}

/**
 * Preserve each recipe-fluid box around its north-facing physical connections.
 * An orientation-specific `positions` tuple starts with the north-facing position.
 */
export function machineFluidBoxes(
  fluidBoxes: FluidBox[] | undefined,
): MachineFluidBox[] | undefined {
  if (!fluidBoxes) return undefined;
  return fluidBoxes.map((box) => ({
    productionType: box.production_type ?? 'none',
    connections: box.pipe_connections.map((connection) => {
      const [x, y] = point(connection.position ?? connection.positions?.[0]);
      return {
        position: { x, y },
        direction: pipeDirection(connection.direction),
        flowDirection: connection.flow_direction ?? 'input-output',
      };
    }),
  }));
}

function pipeDirection(direction: unknown): MachineFluidBox['connections'][number]['direction'] {
  const cardinal = { 0: 'north', 4: 'east', 8: 'south', 12: 'west' } as const;
  const result = cardinal[direction as keyof typeof cardinal];
  if (!result) throw new Error(`Expected a cardinal machine pipe direction, got ${direction}`);
  return result;
}

/**
 * The modules, keyed by prototype id — which is also the id of the item, since a module *is* an
 * item and is already in `resources` with its name, icon and complexity.
 *
 * Only the ones which change throughput are kept: a module with neither a speed nor a productivity
 * effect is an efficiency or pollution module, and this app models neither power nor smoke, so
 * carrying it would be offering the user a choice with no consequence. Of the effects we do keep,
 * `consumption`, `pollution` and `quality` go the same way.
 *
 * Effect values arrive with the float noise of the mod's own arithmetic (speed module 2 is
 * `0.30000000000000004`), so they are rounded like every other number here.
 */
function handleModules(v: RawData): Record<string, Module> {
  const modules: Record<string, Module> = {};
  const round = (x: number) => Math.round(x * 1e4) / 1e4;
  let skipped = 0;

  for (const [id, m] of Object.entries(v.module)) {
    // consistent with everything else, though no module in this pack is hidden
    if (m.hidden) {
      skipped++;
      continue;
    }
    const speed = m.effect?.speed;
    const productivity = m.effect?.productivity;
    const consumption = m.effect?.consumption;
    if (!speed && !productivity && !consumption) {
      skipped++;
      continue;
    }
    modules[id] = {
      category: m.category,
      tier: m.tier,
      speed: speed === undefined ? undefined : round(speed),
      productivity: productivity === undefined ? undefined : round(productivity),
      consumption: consumption === undefined ? undefined : round(consumption),
    };
  }

  console.log(
    `Modules: ${Object.keys(modules).length}` +
      ` (dropped ${skipped} with no speed, productivity or consumption effect)`,
  );
  return modules;
}

/**
 * The beacons, keyed by prototype id. A beacon runs no recipes — it has no `crafting_categories` at
 * all — so it is not a `Machine`, and the two numbers which make it worth ingesting are the module
 * slots and the `distribution_effectivity`. Hidden is dropped, as everywhere else.
 */
function handleBeacons(v: RawData, locales: Record<string, RLocale>): Record<string, Beacon> {
  const beacons: Record<string, Beacon> = {};
  const placedBy = placingItems(v);
  let skipped = 0;

  for (const [id, b] of Object.entries(v.beacon ?? {})) {
    if (b.hidden) {
      skipped++;
      continue;
    }
    beacons[id] = {
      human: resolveLocale(id, locales, 'entity'),
      item: placedBy.get(id),
      moduleSlots: b.module_slots,
      distributionEffectivity: b.distribution_effectivity,
      // both absent-means-everything, as on a machine; see `Machine.allowedEffects`
      allowedEffects: effectLimits(b.allowed_effects),
      allowedModuleCategories: b.allowed_module_categories,
    };
  }

  console.log(`Beacons: ${Object.keys(beacons).length} (dropped ${skipped} hidden)`);
  return beacons;
}

/**
 * Whether the app is entitled to the `dist / sqrt(n)` formula it applies to beacons.
 *
 * 2.0 does not compute that: it looks the penalty up in the beacon's `profile`, a list whose `n`th
 * entry is what each of `n` beacons transmits. The square root is what the vanilla profile happens
 * to contain, and `docs/beacons.wiki` documents the game in those terms, so `speedBoost` uses the
 * formula and this checks the dump agrees rather than ingesting 100 numbers per beacon to
 * interpolate. A beacon with a flatter profile — a mod could ship one, and quality items already
 * lengthen the list — would be transmitting less than we would quote, so the failure is loud.
 *
 * A beacon with no profile at all is the game's own default, which is the same square root.
 */
function checkBeacons(beacons: Record<string, Beacon>, v: RawData) {
  const off: string[] = [];
  for (const id of Object.keys(beacons)) {
    const profile = v.beacon[id]?.profile;
    if (!profile) continue;
    for (const [i, share] of profile.entries()) {
      if (Math.abs(share - 1 / Math.sqrt(i + 1)) > 5e-4) off.push(`${id}[${i + 1}]=${share}`);
    }
  }
  if (off.length > 0) {
    console.log(`Beacon profiles which are not 1/sqrt(n): ${off.length}`, off.slice(0, 20));
  }
}

/**
 * The two cross-references modules introduce, as numbers rather than as a blank dropdown later.
 *
 * A module with no item means `ITEM_KEYS` lost `module`, or the hidden filter ate one. A module no
 * machine will take means the reading of `allowed_module_categories` is wrong — the field is a
 * whitelist and *absent* means all, which is the whole reason Angel's bio-yield modules have
 * somewhere to go: no machine's list names their category, and the twelve farms name no list.
 */
function checkModules(
  modules: Record<string, Module>,
  machines: Record<string, Machine>,
  resources: Record<ResourceId, Resource>,
) {
  const itemless = Object.keys(modules).filter((id) => !(`item:${id}` in resources));
  if (itemless.length > 0) {
    console.log(`Modules with no item: ${itemless.length}`, itemless.slice(0, 20));
  }

  const slotted = Object.values(machines).filter((m) => (m.moduleSlots ?? 0) > 0);
  const homeless = Object.entries(modules).filter(
    ([, module]) =>
      !slotted.some((m) => m.allowedModuleCategories?.includes(module.category) ?? true),
  );
  if (homeless.length > 0) {
    console.log(
      `Modules no machine will take: ${homeless.length}`,
      homeless.map(([id]) => id).slice(0, 20),
    );
  }
}

/**
 * Whether `ignored_by_productivity` can be trusted to state the catalysts by itself.
 *
 * It cannot be taken on faith, because the 1.1 game did not work this way: in the `raw-110` sample,
 * `coal-liquefaction` and `kovarex-enrichment-process` — the textbook catalyst recipes, where the
 * game demonstrably pays no productivity on the 40 uranium-235 handed back — carry no
 * `catalyst_amount` at all. 1.1's engine derived it from the ingredients, so a data-stage dump said
 * nothing and a calculator had to work it out itself. 2.0 renamed the field and, as far as this
 * pack shows, made it explicit: the same two recipes now state 25 and 40. That is a convention of
 * the recipes, not a guarantee of the format, so it is checked rather than assumed.
 *
 * Compare product-also-ingredient pairs against the old catalyst convention. Factorio 2.1 can
 * deliberately pay productivity on the returned product, as bacteria cultivation does, so a
 * mismatch is a review prompt rather than evidence that the ingested value should be changed.
 * Pairs on recipes which disallow productivity are counted only.
 */
function checkCatalysts(recipes: Record<string, Recipe>) {
  const suspect: string[] = [];
  let checked = 0;
  let moot = 0;

  for (const [id, recipe] of Object.entries(recipes)) {
    const ingredients = new Map(recipe.ingredients.map((i) => [i.resource, i.amount]));
    for (const product of recipe.products) {
      const taken = ingredients.get(product.resource);
      if (taken === undefined) continue;
      if (!recipe.allowProductivity) {
        moot++;
        continue;
      }
      checked++;
      // the most a roll could hand back, so a `{min,max}` result is not flagged for a share which
      // only some rolls could cover: four of the pairs here are fish, 2 in and 5–10 out
      const made = 'fixed' in product.amount ? product.amount.fixed : product.amount.max;
      const expected = Math.min(taken, made);
      if (product.ignoredByProductivity !== expected) {
        suspect.push(`${id}/${product.resource} (${product.ignoredByProductivity} ≠ ${expected})`);
      }
    }
  }

  console.log(
    `Catalysts: ${checked} product-also-ingredient pairs where productivity applies,` +
      ` ${suspect.length} not stating min(in, out); ${moot} more where productivity cannot apply`,
  );
  if (suspect.length > 0) {
    console.log(
      'Product-also-ingredient pairs without the old catalyst share:',
      suspect.slice(0, 20),
    );
  }
}

function toIng(game: RIngredient): Ingredient {
  return {
    resource: `${game.type}:${game.name}`,
    amount: game.amount,
    temperature: toTemp(game),
    fluidboxIndex: game.fluidbox_index || undefined,
  };
}

function toTemp(game: RIngredient): IngredientTemperature | undefined {
  const f = game.temperature !== undefined;
  const i = game.minimum_temperature !== undefined;
  const a = game.maximum_temperature !== undefined;

  if (f) {
    if (i || a) throw new Error('expected only fixed');
    return { fixed: game.temperature! };
  }

  if (i && a) {
    return { min: game.minimum_temperature!, max: game.maximum_temperature! };
  }

  if (i && !a) {
    return { min: game.minimum_temperature! };
  }

  if (a && !i) {
    return { max: game.maximum_temperature! };
  }

  return undefined;
}

function toProd(game: RProduct, usesModernProducts: boolean): Product {
  const probability =
    (game.probability ?? game.independent_probability ?? 1) *
    (game.shared_probability ? game.shared_probability.max - game.shared_probability.min : 1);
  return {
    resource: `${game.type}:${game.name}`,
    amount:
      game.amount !== undefined
        ? { fixed: game.amount + (game.extra_count_fraction ?? 0) }
        : { min: game.amount_min!, max: game.amount_max! },
    probability,
    fluidboxIndex: game.fluidbox_index || undefined,
    // the catalyst share, which zero is not: see `Product.ignoredByProductivity`
    ignoredByProductivity:
      game.ignored_by_productivity ??
      (usesModernProducts ? game.ignored_by_stats : undefined) ??
      undefined,
  };
}

if (import.meta.main) await main();
