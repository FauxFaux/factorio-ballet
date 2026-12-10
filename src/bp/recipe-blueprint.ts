import type { MachineMatch } from '../data/machines.ts';
import { isItem, type Recipe, type StaticData } from '../types.ts';
import type { BlueprintDocument, Entity } from './decode.ts';

// Factorio version from docs/blueprints/underground-filled-assembler.json.
const BLUEPRINT_VERSION = 562954249961473;
const CRAFTER_INPUT = 2;

export function buildRecipeBlueprint(
  data: StaticData,
  recipeId: string,
  recipe: Recipe,
  { id, machine }: MachineMatch,
): BlueprintDocument | undefined {
  if (
    recipe.synthetic ||
    !machine.item ||
    (machine.kind !== 'assembling-machine' &&
      machine.kind !== 'furnace' &&
      machine.kind !== 'rocket-silo')
  ) {
    return;
  }

  const ingredients =
    recipe.itemIngredientOrder?.map((index) => recipe.ingredients[index]!) ?? recipe.ingredients;
  const itemIngredients = [];
  let crafts = Infinity;
  for (const { resource, amount } of ingredients) {
    if (!isItem(resource)) continue;
    const stackSize = data.resources[resource]?.stackSize;
    if (!stackSize || stackSize < amount) return;
    crafts = Math.min(crafts, Math.floor(stackSize / amount));
    itemIngredients.push({ name: resource.slice('item:'.length), amount });
  }
  const items = itemIngredients.map(({ name, amount }, stack) => ({
    id: { name },
    items: { in_inventory: [{ inventory: CRAFTER_INPUT, stack, count: crafts * amount }] },
  }));

  const entity: Entity = {
    entity_number: 1,
    name: id,
    position: { x: (machine.size.width % 2) / 2, y: (machine.size.height % 2) / 2 },
  };
  // Furnaces choose their recipe from the inserted ingredients.
  if (machine.kind !== 'furnace') {
    entity.recipe = recipeId;
    entity.recipe_quality = 'normal';
  }
  if (items.length > 0) entity.items = items;

  return {
    blueprint: {
      item: 'blueprint',
      version: BLUEPRINT_VERSION,
      icons: [
        { index: 1, signal: { name: machine.item } },
        {
          index: 2,
          signal: data.resources[`item:${recipeId}`]
            ? { name: recipeId }
            : { name: recipeId, type: 'recipe' },
        },
        { index: 3, signal: { name: 'signal-1', type: 'virtual' } },
      ],
      entities: [entity],
    },
  };
}
