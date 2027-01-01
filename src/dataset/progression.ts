import type {
  EffectReceiver,
  ItemPrototype,
  ItemToPlace,
  Modifier,
  RecipePrototype,
  SurfaceCondition,
  TechnologyPrototype,
  TechnologyTrigger,
} from 'factorio-raw-types/prototypes';
import type { ResourceId } from '../types.ts';

/** Prototype IDs join directly to StaticData; no numbering shared with URL state. */
export interface ProgressionData {
  version: 1;
  source: { rawSha256: string; staticSha256: string; recipesSha256: string };
  technologies: Record<string, ProgressionTechnology>;
  recipes: Record<string, ProgressionRecipe>;
  labs: Record<string, ProgressionLab>;
  placements: Record<string, { entity: string; count: number }>;
  /** Entity-based restrictions and innate effects, including those on labs and miners. */
  executors: Record<string, ProgressionExecutor>;
  surfaces: Record<string, Record<string, number>>;
  rocketLaunchProducts: Record<string, NonNullable<ItemPrototype['rocket_launch_products']>>;
  /** Scripted exceptions may refer to prototypes excluded from ordinary recipe search. */
  rules: Record<string, ScriptedResearchRule>;
}

export interface ProgressionTechnology {
  human?: string;
  prerequisites: string[];
  effects: Modifier[];
  enabled: boolean;
  hidden?: boolean;
  unit?: {
    count?: number;
    countFormula?: string;
    time: number;
    ingredients: [ResourceId, number][];
  };
  trigger?: TechnologyTrigger;
  maxLevel?: TechnologyPrototype['max_level'];
  ignoreTechCostMultiplier?: boolean;
}

export interface ProgressionRecipe {
  initiallyEnabled: boolean;
  /** Any of these completed technologies enables the recipe. */
  unlocks: string[];
  hideFromPlayerCrafting?: boolean;
  hidden?: boolean;
  /** Quantities excluded from the game statistics used by scripted checkpoints. */
  ignoredInputStats?: [ResourceId, number][];
  ignoredOutputStats?: [ResourceId, number][];
  surfaceConditions?: SurfaceCondition[];
  maximumProductivity?: number;
  unlockResults?: boolean;
  /** Retained raw result distributions for exact batch accounting. */
  results?: RecipePrototype['results'];
}

export interface ProgressionLab {
  human?: string;
  inputs: ResourceId[];
  speed: number;
  packDrainRate: number;
  hidden?: boolean;
}

export interface ProgressionExecutor {
  surfaceConditions?: SurfaceCondition[];
  baseEffect?: EffectReceiver['base_effect'];
  fixedRecipe?: string;
  ingredientCount?: number;
  energySource?: string;
  burner?: { power: number; effectivity: number; fuelCategories: string[] };
  rocketPartsRequired?: number;
  /** Additional placing items stated on the entity itself. */
  placeableBy?: ItemToPlace[];
}

export interface ScriptedResearchRule {
  source: string;
  sourceSha256: string;
  /** All prerequisites must be researched before completion, using lifetime force statistics. */
  requirements: ScriptedRequirement[];
}

export type ScriptedRequirement =
  | {
      kind: 'item' | 'fluid' | 'entity';
      counter: 'produce' | 'consume' | 'net';
      amount: number;
      targets: { id: string; multiplier: number }[];
    }
  | { kind: 'unsupported'; scriptKind: string; amount: number; parameters: unknown };
