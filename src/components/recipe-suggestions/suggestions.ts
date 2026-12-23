import { cellInterface, scopeOf, type Cell, type CellContext } from '../../cell.ts';
import type { StaticData } from '../../types.ts';
import type { SuggestionPlanIndex } from '../../dataset/precompute.ts';
import { isBarrelling, isUnbarrelling } from '../../compute/recipes.ts';
import type { ResourceId } from '../../types.ts';
import { voidPlanFinder, type ResourceChain, type VoidPlan } from '../../compute/void-path.ts';
import {
  consumerCount,
  isResourceChain,
  producerCount,
  producerSearchResources,
  suggestedFewConsumerOutputs,
  suggestedFreeInputs,
  suggestedPackaging,
  suggestedProducerInputs,
  suggestedResourceChains,
  suggestedSoleConsumerOutputs,
  suggestedVoidResources,
  usedSearchResources,
  type SynthesisedResourceChain,
} from './suggestion-plans.ts';

export interface PathSuggestion {
  resource: ResourceId;
  kind: 'chain' | 'input' | 'output' | 'void';
  plan: ResourceChain | VoidPlan;
  score: number;
  scoreFactors: {
    inputs: number;
    outputs: number;
    buildings: number;
    certainty: number;
    progress: number;
    mainProduct: number;
  };
}

const CANDIDATES_PER_RESOURCE = 24;
const MAX_SUGGESTIONS = 10;
export const suggestionScoreWeights = {
  step: 3,
  output: 4,
  inputComplexity: 6,
  reusedInput: 8,
  reusedOutput: 7,
  suppliedInput: 30,
  soleProducer: 50,
  twoRecipes: 30,
  threeRecipes: 20,
  lockedProducer: 60,
  futureProgress: 180,
  pastProgress: 15,
  unknownProgress: 240,
  mainProduct: 12,
  freeInput: 100,
  synthesisedFreeInput: 10,
  void: 10,
} as const;

function isRecommendedPlan(data: StaticData, plan: ResourceChain | VoidPlan) {
  return plan.recipes.every((id) => {
    const recipe = data.recipes[id];
    return recipe && !isBarrelling(recipe) && !isUnbarrelling(recipe);
  });
}

/** A producer path becomes available when its latest recipe does. */
function scoreProductionProgress(data: StaticData, plan: VoidPlan, progress: number): number {
  const unlock = Math.max(...plan.recipes.map((id) => data.recipes[id]?.complexity ?? Infinity));
  if (!Number.isFinite(unlock)) return -suggestionScoreWeights.unknownProgress;
  const gap = unlock - progress;
  return gap > 0
    ? -suggestionScoreWeights.lockedProducer - gap * suggestionScoreWeights.futureProgress
    : gap * suggestionScoreWeights.pastProgress;
}

function calculateScoreFactors(
  plan: ResourceChain | VoidPlan,
  data: StaticData,
  existingInputs: ReadonlySet<ResourceId>,
  existingOutputs: ReadonlySet<ResourceId>,
  present: ReadonlySet<ResourceId>,
  involvedRecipeCount = 0,
  suppliedInputs = existingInputs,
) {
  const singleStepVoidableResources = new Set(data.suggestionPreload.singleStepVoidableResources);
  const inputs = isResourceChain(plan) ? plan.inputs : [];
  const outputs = isResourceChain(plan) ? plan.outputs : [];
  const catalysts = [
    ...new Set(
      plan.recipes.flatMap((id) => {
        const recipe = data.recipes[id];
        if (!recipe) return [];
        const ingredients = new Set(recipe.ingredients.map(({ resource }) => resource));
        return recipe.products
          .filter(
            ({ resource, ignoredByProductivity }) =>
              ignoredByProductivity !== undefined || ingredients.has(resource),
          )
          .map(({ resource }) => resource);
      }),
    ),
  ].filter((resource) => !present.has(resource) && !inputs.includes(resource));
  const allInputs = [...inputs, ...catalysts];
  const inputComplexity = allInputs.reduce(
    (total, resource) => total + 1 + (data.resources[resource]?.complexity ?? 0),
    0,
  );
  return {
    inputs:
      -inputComplexity * suggestionScoreWeights.inputComplexity +
      allInputs.filter((resource) => existingInputs.has(resource)).length *
        suggestionScoreWeights.reusedInput,
    outputs:
      -outputs.filter((resource) => !singleStepVoidableResources.has(resource)).length *
        suggestionScoreWeights.output +
      outputs.filter((resource) => existingOutputs.has(resource)).length *
        suggestionScoreWeights.reusedOutput +
      (isResourceChain(plan) && suppliedInputs.has(plan.target)
        ? suggestionScoreWeights.suppliedInput
        : 0),
    buildings: -plan.recipes.length * suggestionScoreWeights.step,
    progress: 0,
    mainProduct: 0,
    certainty:
      involvedRecipeCount === 1
        ? suggestionScoreWeights.soleProducer
        : involvedRecipeCount === 2
          ? suggestionScoreWeights.twoRecipes
          : involvedRecipeCount === 3
            ? suggestionScoreWeights.threeRecipes
            : involvedRecipeCount > 3
              ? (3 * suggestionScoreWeights.threeRecipes) / involvedRecipeCount
              : 0,
  };
}

export function scoreRecipeSuggestion(
  data: StaticData,
  plan: ResourceChain | VoidPlan,
  existingInputs: ReadonlySet<ResourceId>,
  existingOutputs: ReadonlySet<ResourceId>,
  present = new Set([...existingInputs, ...existingOutputs]),
  involvedRecipeCount = 0,
) {
  const factors = calculateScoreFactors(
    plan,
    data,
    existingInputs,
    existingOutputs,
    present,
    involvedRecipeCount,
  );
  return factors.inputs + factors.outputs + factors.buildings + factors.certainty;
}

function pathSuggestion(
  data: StaticData,
  resource: ResourceId,
  kind: PathSuggestion['kind'],
  plan: ResourceChain | VoidPlan,
  inputs: ReadonlySet<ResourceId>,
  outputs: ReadonlySet<ResourceId>,
  present: ReadonlySet<ResourceId>,
  {
    involvedRecipeCount = 0,
    isFreeInput = false,
    suppliedInputs = inputs,
    progress,
  }: {
    involvedRecipeCount?: number;
    isFreeInput?: boolean;
    suppliedInputs?: ReadonlySet<ResourceId>;
    progress?: number;
  } = {},
): PathSuggestion {
  const scoreFactors = calculateScoreFactors(
    plan,
    data,
    inputs,
    outputs,
    present,
    involvedRecipeCount,
    suppliedInputs,
  );
  if (progress !== undefined) scoreFactors.progress = scoreProductionProgress(data, plan, progress);
  const lastRecipe = plan.recipes.at(-1);
  if (kind === 'input' && lastRecipe && data.recipes[lastRecipe]?.mainProduct === resource) {
    scoreFactors.mainProduct = suggestionScoreWeights.mainProduct;
  }
  if (isFreeInput) scoreFactors.certainty += suggestionScoreWeights.freeInput;
  if (isResourceChain(plan)) {
    scoreFactors.certainty +=
      ((plan as SynthesisedResourceChain).synthesisedFreeInputs ?? 0) *
      suggestionScoreWeights.synthesisedFreeInput;
  }
  if (kind === 'void') scoreFactors.certainty += suggestionScoreWeights.void;
  return {
    resource,
    kind,
    plan,
    score:
      scoreFactors.inputs +
      scoreFactors.outputs +
      scoreFactors.buildings +
      scoreFactors.certainty +
      scoreFactors.progress +
      scoreFactors.mainProduct,
    scoreFactors,
  };
}

export function suggestedRecipePaths(
  data: StaticData,
  index: SuggestionPlanIndex,
  search: string,
  cell?: Cell,
  resource?: ResourceId,
  context?: CellContext,
  progress = context?.progress ?? 0,
): PathSuggestion[] {
  const staticVoidPlans = voidPlanFinder(data);
  const freeOneStepProducts = new Set(data.suggestionPreload.fromAirOneStepProducts);
  const searched = new Set(usedSearchResources(data, search, cell, context));
  const iface = cell && cellInterface(data, cell, context);
  const { inputs = [], outputs = [] } = iface || {};
  const focusedInputs = new Set(
    producerSearchResources(data, search, iface ? scopeOf(iface) : undefined),
  );
  if (resource) focusedInputs.add(resource);
  const existingInputs = new Set([...freeOneStepProducts, ...searched, ...inputs]);
  const nonImportedInputs = new Set([
    ...freeOneStepProducts,
    ...searched,
    ...inputs.filter((id) => !cell?.imports?.includes(id)),
  ]);
  const existingOutputs = new Set(outputs);
  const present = new Set([
    ...existingInputs,
    ...existingOutputs,
    ...(cell?.entries.flatMap(({ recipe: id }) => {
      const recipe = data.recipes[id];
      return recipe
        ? [...recipe.ingredients, ...recipe.products].map(({ resource }) => resource)
        : [];
    }) ?? []),
  ]);
  const chains = suggestedResourceChains(data, index, cell, CANDIDATES_PER_RESOURCE, context);
  const resourceSuggestions = suggestedVoidResources(data, search, cell, resource, context).flatMap(
    (id) => {
      const plans = staticVoidPlans(id, CANDIDATES_PER_RESOURCE);
      const resourceChains = chains.get(id) ?? [];
      if (!searched.has(id) && id !== resource && !plans.length && !resourceChains.length)
        return [];
      return [
        ...plans
          .filter((plan) => isRecommendedPlan(data, plan))
          .map((plan) =>
            pathSuggestion(data, id, 'void', plan, existingInputs, existingOutputs, present),
          ),
        ...resourceChains
          .filter((plan) => isRecommendedPlan(data, plan))
          .map((plan) =>
            pathSuggestion(data, id, 'chain', plan, existingInputs, existingOutputs, present, {
              suppliedInputs: nonImportedInputs,
            }),
          ),
      ];
    },
  );
  const inputSuggestions = suggestedProducerInputs(
    data,
    index,
    new Set([...focusedInputs, ...inputs]),
  ).map((plan) =>
    pathSuggestion(data, plan.target, 'input', plan, existingInputs, existingOutputs, present, {
      involvedRecipeCount: producerCount(index, plan.target),
      progress,
    }),
  );
  const freeInputSuggestions = suggestedFreeInputs(data, index, cell, context).map((plan) =>
    pathSuggestion(data, plan.target, 'input', plan, existingInputs, existingOutputs, present, {
      isFreeInput: true,
      progress,
    }),
  );
  const outputSuggestions = suggestedSoleConsumerOutputs(data, index, cell, context).map((plan) =>
    pathSuggestion(data, plan.target, 'output', plan, existingInputs, existingOutputs, present, {
      involvedRecipeCount: 1,
    }),
  );
  const fewOutputSuggestions = suggestedFewConsumerOutputs(data, index, cell, context).map((plan) =>
    pathSuggestion(data, plan.target, 'output', plan, existingInputs, existingOutputs, present, {
      involvedRecipeCount: consumerCount(index, plan.target),
    }),
  );
  const packagingSuggestions = cell
    ? suggestedPackaging(data, index, cell, context).map(({ kind, plan }) =>
        pathSuggestion(data, plan.target, kind, plan, existingInputs, existingOutputs, present, {
          progress: kind === 'input' ? progress : undefined,
        }),
      )
    : [];
  const ranked = [
    ...resourceSuggestions,
    ...inputSuggestions,
    ...freeInputSuggestions,
    ...outputSuggestions,
    ...fewOutputSuggestions,
    ...packagingSuggestions,
  ].toSorted(
    (a, b) =>
      Number(Boolean(a.plan.packagingFallback)) - Number(Boolean(b.plan.packagingFallback)) ||
      Number(b.kind === 'input' && focusedInputs.has(b.resource)) -
        Number(a.kind === 'input' && focusedInputs.has(a.resource)) ||
      b.score - a.score ||
      a.plan.recipes.length - b.plan.recipes.length ||
      a.resource.localeCompare(b.resource) ||
      a.plan.recipes.join('|').localeCompare(b.plan.recipes.join('|')),
  );
  const seen = new Set<string>();
  return ranked
    .filter(({ resource, kind, plan }) => {
      const key = `${resource}:${kind}:${plan.recipes.join('|')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_SUGGESTIONS);
}
