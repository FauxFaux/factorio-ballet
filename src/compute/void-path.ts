import { isVoid, packagingDirection } from './recipes.ts';
import { productAmount } from './flow.ts';
import type { Recipe, ResourceId, StaticData } from '../types.ts';

export interface VoidPlan {
  recipes: string[];
  packagingFallback?: boolean;
}

/** A short route from one cell edge to another, leaving its side flows at the boundary. */
export interface ResourceChain extends VoidPlan {
  target: ResourceId;
  /** Resources the chain still needs after its source and recipe hand-offs are removed. */
  inputs: ResourceId[];
  /** Byproducts left after its target and recipe hand-offs are removed. */
  outputs: ResourceId[];
  /** Signed net items per craft of the first recipe, with later crafts scaled to each hand-off. */
  amounts?: Partial<Record<ResourceId, number>>;
}

interface SearchState extends VoidPlan {
  dispose: ResourceId[];
  supply: ResourceId[];
}

interface RecipeIndex {
  consumers: Map<ResourceId, string[]>;
  producers: Map<ResourceId, string[]>;
}

interface ChainState extends VoidPlan {
  resource: ResourceId;
  seen: Set<ResourceId>;
  complexity: number;
  balance: Map<ResourceId, number>;
}

const MAX_STEPS = 9;
const MAX_RESULTS = 8;
const MAX_VISITED = 50_000;
const MAX_CHAIN_STEPS = 6;
const AMOUNT_EPSILON = 1e-9;
const unique = <T>(values: T[]): T[] => [...new Set(values)];

/** Keep breadth-first order within each tier and explore productive routes first. */
function planQueue<T extends VoidPlan>(initial: T) {
  const preferred = [initial];
  const fallback: T[] = [];
  let preferredIndex = 0;
  let fallbackIndex = 0;
  return {
    push(state: T) {
      (state.packagingFallback ? fallback : preferred).push(state);
    },
    take(): T | undefined {
      if (preferredIndex < preferred.length) return preferred[preferredIndex++];
      if (fallbackIndex < fallback.length) return fallback[fallbackIndex++];
      return undefined;
    },
  };
}

function terminal(recipe: Recipe): boolean {
  return recipe.products.length === 0 || isVoid(recipe);
}

/**
 * Resources a single recipe can dispose of without needing any other resource.
 *
 * This is the one-step subset of `findVoidPlans`: a terminal recipe closes the dispose side, and
 * every ingredient must be the resource being disposed of so that it leaves no supply side.
 */
export function singleStepVoidableResources(
  data: Pick<StaticData, 'recipes'>,
): ReadonlySet<ResourceId> {
  const resources = new Set<ResourceId>();
  for (const recipe of Object.values(data.recipes)) {
    const resource = recipe.ingredients[0]?.resource;
    if (
      resource !== undefined &&
      terminal(recipe) &&
      recipe.ingredients.every((ingredient) => ingredient.resource === resource)
    )
      resources.add(resource);
  }
  return resources;
}

function stateKey({ dispose, supply }: SearchState): string {
  return `${[...dispose].sort().join(',')}|${[...supply].sort().join(',')}`;
}

function indexRecipes(recipes: Record<string, Recipe>): RecipeIndex {
  const consumers = new Map<ResourceId, string[]>();
  const producers = new Map<ResourceId, string[]>();

  for (const [id, recipe] of Object.entries(recipes)) {
    for (const { resource } of recipe.ingredients) {
      const ids = consumers.get(resource);
      if (ids) ids.push(id);
      else consumers.set(resource, [id]);
    }
    for (const { resource } of recipe.products) {
      const ids = producers.get(resource);
      if (ids) ids.push(id);
      else producers.set(resource, [id]);
    }
  }

  return { consumers, producers };
}

function recipeBalance(recipe: Recipe): Map<ResourceId, number> {
  const balance = new Map<ResourceId, number>();
  for (const { resource, amount } of recipe.ingredients) addAmount(balance, resource, -amount);
  for (const product of recipe.products)
    addAmount(balance, product.resource, productAmount(product, 1));
  return balance;
}

function addAmount(balance: Map<ResourceId, number>, resource: ResourceId, amount: number) {
  balance.set(resource, (balance.get(resource) ?? 0) + amount);
}

/** The net boundary flows left after the recipe hand-offs are balanced. */
function chainEffects(balance: Map<ResourceId, number>, source: ResourceId, target: ResourceId) {
  const isExtra = (resource: ResourceId) => resource !== source && resource !== target;
  return {
    inputs: [...balance]
      .filter(([resource, amount]) => isExtra(resource) && amount < -AMOUNT_EPSILON)
      .map(([resource]) => resource),
    outputs: [...balance]
      .filter(([resource, amount]) => isExtra(resource) && amount > AMOUNT_EPSILON)
      .map(([resource]) => resource),
    amounts: Object.fromEntries(
      [...balance].filter(([, amount]) => Math.abs(amount) > AMOUNT_EPSILON),
    ),
  };
}

function completedChain(state: ChainState, source: ResourceId): ResourceChain | undefined {
  if (
    (state.balance.get(state.resource) ?? 0) <= AMOUNT_EPSILON ||
    (state.balance.get(source) ?? 0) >= -AMOUNT_EPSILON
  )
    return undefined;
  const plan: ResourceChain = {
    recipes: state.recipes,
    target: state.resource,
    ...chainEffects(state.balance, source, state.resource),
  };
  if (state.packagingFallback) plan.packagingFallback = true;
  return plan;
}

/** Put source recipes before the transformations which need them. */
function executionOrder(ids: string[], initial: ResourceId, data: Pick<StaticData, 'recipes'>) {
  const available = new Set<ResourceId>([initial]);
  const remaining = [...ids];
  const ordered: string[] = [];
  while (remaining.length) {
    const index = remaining.findIndex((id) =>
      data.recipes[id].ingredients.every(({ resource }) => available.has(resource)),
    );
    if (index < 0) return ids;
    const [id] = remaining.splice(index, 1);
    ordered.push(id);
    for (const { resource } of data.recipes[id].products) available.add(resource);
  }
  return ordered;
}

/** Find short, closed sets of recipes which consume `resource`. */
function findVoidPlans(
  resource: ResourceId,
  data: Pick<StaticData, 'recipes'>,
  index: RecipeIndex,
  maxResults = MAX_RESULTS,
): VoidPlan[] {
  const queue = planQueue<SearchState>({ recipes: [], dispose: [resource], supply: [] });
  const seen = new Map<string, number>();
  const results: VoidPlan[] = [];

  while (results.length < maxResults && seen.size < MAX_VISITED) {
    const state = queue.take();
    if (!state) break;
    if (state.dispose.length === 0 && state.supply.length === 0) {
      const plan: VoidPlan = { recipes: executionOrder(state.recipes, resource, data) };
      if (state.packagingFallback) plan.packagingFallback = true;
      results.push(plan);
      continue;
    }
    if (state.recipes.length >= MAX_STEPS) continue;

    const disposing = state.dispose.length > 0;
    const target = (disposing ? state.dispose[0] : state.supply[0])!;
    const candidates = (disposing ? index.consumers : index.producers).get(target) ?? [];

    for (const id of candidates) {
      if (state.recipes.includes(id)) continue;
      const recipe = data.recipes[id];
      const products = terminal(recipe) ? [] : recipe.products.map((flow) => flow.resource);
      const otherProducts = products.filter((product) => disposing || product !== target);
      const otherIngredients = recipe.ingredients
        .map((flow) => flow.resource)
        .filter((ingredient) => !disposing || ingredient !== target);
      const next: SearchState = {
        recipes: [...state.recipes, id],
        packagingFallback:
          state.packagingFallback ||
          packagingDirection(id, recipe) === (disposing ? 'box' : 'unbox'),
        dispose: unique([...state.dispose.slice(disposing ? 1 : 0), ...otherProducts]),
        supply: unique([...state.supply.slice(disposing ? 0 : 1), ...otherIngredients]).filter(
          (needed) => !otherProducts.includes(needed),
        ),
      };
      const key = next.packagingFallback ? `packaging:${stateKey(next)}` : stateKey(next);
      const previous = seen.get(key);
      if (previous !== undefined && previous <= next.recipes.length) continue;
      seen.set(key, next.recipes.length);
      queue.push(next);
    }
  }

  return results;
}

/**
 * Prepare a void-path finder for immutable recipe data.
 *
 * Building the reverse recipe indexes costs a full pass over the data, while both the indexes and
 * paths are independent of the UI state. Results are cached per resource and result limit so a
 * changed cell or search text does not repeat a potentially broad graph traversal.
 */
export function voidPlanFinder(data: Pick<StaticData, 'recipes'>) {
  const index = indexRecipes(data.recipes);
  const cached = new Map<string, VoidPlan[]>();

  return (resource: ResourceId, maxResults = MAX_RESULTS): VoidPlan[] => {
    const key = `${resource}\u0000${maxResults}`;
    const previous = cached.get(key);
    if (previous) return previous;

    const plans = findVoidPlans(resource, data, index, maxResults);
    cached.set(key, plans);
    return plans;
  };
}

/**
 * Prepare a finder for short chains which turn `source` into one of `targets`.
 *
 * Unlike void paths, these chains intentionally leave their other inputs and products open: those
 * are the small extra boundary flows a user can decide whether to accept.  Exploring the simpler
 * side flows first makes a chain which consumes a troublesome output and supplies a wanted input
 * appear before a technically possible but expensive detour.
 */
export function resourceChainFinder(
  data: Pick<StaticData, 'recipes'> & Partial<Pick<StaticData, 'resources'>>,
) {
  const index = indexRecipes(data.recipes);
  const balances = new Map(
    Object.entries(data.recipes).map(([id, recipe]) => [id, recipeBalance(recipe)]),
  );
  const cached = new Map<string, ResourceChain[]>();

  return (source: ResourceId, targets: Iterable<ResourceId>, maxResults = MAX_RESULTS) => {
    const wanted = new Set(targets);
    if (!wanted.size || wanted.has(source)) return [];

    const targetKey = [...wanted].sort().join(',');
    const key = `${source}\u0000${targetKey}\u0000${maxResults}`;
    const previous = cached.get(key);
    if (previous) return previous;

    const queue = planQueue<ChainState>({
      recipes: [],
      resource: source,
      seen: new Set([source]),
      complexity: 0,
      balance: new Map(),
    });
    const results: ResourceChain[] = [];
    let visited = 0;

    while (results.length < maxResults && visited < MAX_VISITED) {
      const state = queue.take();
      if (!state) break;
      if (wanted.has(state.resource)) {
        const plan = completedChain(state, source);
        if (plan) results.push(plan);
        continue;
      }
      visited++;
      if (state.recipes.length >= MAX_CHAIN_STEPS) continue;

      const next = (index.consumers.get(state.resource) ?? [])
        .filter((id) => !state.recipes.includes(id))
        .flatMap((id) => {
          const recipe = data.recipes[id]!;
          const packaging = packagingDirection(id, recipe);
          const recipeNet = balances.get(id)!;
          const consumption = -(recipeNet.get(state.resource) ?? 0);
          if (consumption <= AMOUNT_EPSILON) return [];
          const available = state.recipes.length
            ? (state.balance.get(state.resource) ?? 0)
            : consumption;
          if (available <= AMOUNT_EPSILON) return [];
          const crafts = available / consumption;
          return recipe.products
            .filter(
              ({ resource }) =>
                !state.seen.has(resource) && (recipeNet.get(resource) ?? 0) > AMOUNT_EPSILON,
            )
            .map(({ resource }) => {
              const balance = new Map(state.balance);
              for (const [id, amount] of recipeNet) addAmount(balance, id, amount * crafts);
              const sideFlows = [
                ...recipe.ingredients.filter(({ resource: id }) => id !== state.resource),
                ...recipe.products.filter(({ resource: id }) => id !== resource),
              ];
              return {
                id,
                resource,
                balance,
                packagingFallback:
                  state.packagingFallback ||
                  (wanted.has(resource)
                    ? packaging === 'unbox'
                    : state.recipes.length === 0 && packaging === 'box'),
                complexity:
                  state.complexity +
                  sideFlows.reduce(
                    (total, { resource: id }) => total + (data.resources?.[id]?.complexity ?? 1),
                    0,
                  ),
              };
            });
        })
        .sort((a, b) => a.complexity - b.complexity || a.id.localeCompare(b.id));

      for (const candidate of next) {
        const nextState = {
          recipes: [...state.recipes, candidate.id],
          resource: candidate.resource,
          seen: new Set([...state.seen, candidate.resource]),
          complexity: candidate.complexity,
          balance: candidate.balance,
          packagingFallback: candidate.packagingFallback,
        };
        if (wanted.has(candidate.resource) && !candidate.packagingFallback) {
          const plan = completedChain(nextState, source);
          if (plan) results.push(plan);
          if (results.length >= maxResults) break;
        } else {
          queue.push(nextState);
        }
      }
    }

    cached.set(key, results);
    return results;
  };
}

/** Find short, closed sets of recipes which consume `resource`. */
export function voidPlans(
  resource: ResourceId,
  data: Pick<StaticData, 'recipes'>,
  maxResults = MAX_RESULTS,
): VoidPlan[] {
  return findVoidPlans(resource, data, indexRecipes(data.recipes), maxResults);
}
