import './recipe-suggestions.css';
import { PackageDependenciesIcon, PackageDependentsIcon } from '@primer/octicons-react';
import { Fragment } from 'preact';
import { useMemo } from 'preact/hooks';
import type { Cell } from '../../cell.ts';
import { recipeName, resourceName, type Chosen } from '../../data/index.ts';
import { useDataset } from '../../dataset/context.tsx';
import type { ResourceId } from '../../types.ts';
import { CompactRecipe } from '../compact-recipe.tsx';
import { AddToCell } from '../recipe.tsx';
import { ResourceIcon } from '../resource.tsx';
import { isResourceChain } from './suggestion-plans.ts';
import { suggestedRecipePaths } from './suggestions.ts';

export function RecipeSuggestions({
  resource,
  search,
  cell,
  progress,
  chosen,
  onAdd,
  inCell,
  onMakeExplicit,
}: {
  resource?: ResourceId;
  search: string;
  cell?: Cell;
  progress: number;
  chosen?: Chosen;
  onAdd?: (recipe: string) => void;
  inCell?: (recipe: string) => boolean;
  onMakeExplicit?: (resource: ResourceId, direction: 'import' | 'export') => void;
}) {
  const ds = useDataset();
  const { data, suggestionPlans } = ds;
  const suggestions = useMemo(() => {
    const imports = new Set(cell?.imports);
    const exports = new Set(cell?.exports);
    return suggestedRecipePaths(
      data,
      suggestionPlans,
      search,
      cell,
      resource,
      chosen ? { ds, progress, chosen } : undefined,
      progress,
    ).filter((suggestion) => {
      if (suggestion.kind === 'input') return !imports.has(suggestion.resource);
      return !exports.has(suggestion.resource);
    });
  }, [ds, data, suggestionPlans, search, cell, resource, progress, chosen]);
  return (
    <section class="recipe-suggestions" aria-label="Recipe paths">
      <h2>Top recipe paths</h2>
      {suggestions.length === 0 ? (
        <p class="recipe-suggestions-hint">
          Search for a resource to find ways to make it, or use a uses: search to find ways to
          consume it.
        </p>
      ) : (
        suggestions.map(({ resource, kind, plan, score, scoreFactors }) => {
          const direction = kind === 'input' ? 'import' : 'export';
          return (
            <article
              key={`${resource}:${kind}:${plan.recipes.join('|')}`}
              class="recipe-suggestions-tile"
            >
              <div class="recipe-card recipe-suggestions-card">
                <div class="recipe-suggestions-card-head">
                  <h3 class="recipe-suggestions-for">
                    {kind === 'chain'
                      ? 'Cycle'
                      : kind === 'void'
                        ? 'Void'
                        : kind === 'output'
                          ? 'Use'
                          : 'Make'}{' '}
                    <ResourceIcon id={resource} /> {resourceName(data, resource)}
                  </h3>
                  <span class="recipe-suggestions-card-actions">
                    <p class="recipe-suggestions-score">Score {score.toFixed(1)}</p>
                    {cell && onMakeExplicit ? (
                      <button
                        type="button"
                        class="recipe-suggestions-explicit"
                        aria-label={`make explicit ${direction}`}
                        title={`Make ${resourceName(data, resource)} an explicit ${direction}; this prevents suggestions for it from appearing`}
                        onClick={() => onMakeExplicit(resource, direction)}
                      >
                        {direction === 'import' ? (
                          <PackageDependenciesIcon />
                        ) : (
                          <PackageDependentsIcon />
                        )}
                      </button>
                    ) : null}
                    {onAdd ? (
                      <AddToCell
                        onAdd={() => [...plan.recipes].reverse().forEach(onAdd)}
                        inCell={plan.recipes.every((id) => inCell?.(id))}
                      />
                    ) : null}
                  </span>
                </div>
                {(kind === 'chain' || kind === 'input') && isResourceChain(plan) && (
                  <p class="recipe-suggestions-flow-summary">
                    <ResourceList
                      resources={plan.inputs}
                      label="Needs"
                      amounts={kind === 'chain' ? plan.amounts : undefined}
                    />
                    <span class="recipe-suggestions-flow-arrow" aria-label="makes">
                      ➔
                    </span>
                    <ResourceList
                      resources={[plan.target]}
                      label="Makes"
                      amounts={kind === 'chain' ? plan.amounts : undefined}
                    />
                    {plan.outputs.length > 0 && (
                      <>
                        <span class="recipe-suggestions-also">also</span>
                        <ResourceList
                          resources={plan.outputs}
                          label="Also makes"
                          amounts={kind === 'chain' ? plan.amounts : undefined}
                        />
                      </>
                    )}
                  </p>
                )}
                {kind === 'output' && isResourceChain(plan) && (
                  <p class="recipe-suggestions-flow-summary">
                    <ResourceList resources={[plan.target, ...plan.inputs]} label="Needs" />
                    <span class="recipe-suggestions-flow-arrow" aria-label="makes">
                      ➔
                    </span>
                    <ResourceList resources={plan.outputs} label="Makes" />
                  </p>
                )}
                <details class="recipe-suggestions-results">
                  <summary>
                    Show {plan.recipes.length} {plan.recipes.length === 1 ? 'recipe' : 'recipes'}
                  </summary>
                  <p class="recipe-suggestions-score-factors">
                    Inputs ({formatScoreFactor(scoreFactors.inputs)}) + outputs (
                    {formatScoreFactor(scoreFactors.outputs)}) + buildings (
                    {formatScoreFactor(scoreFactors.buildings)}) + certainty (
                    {formatScoreFactor(scoreFactors.certainty)})
                    {scoreFactors.progress !== 0 && (
                      <Fragment> + progress ({formatScoreFactor(scoreFactors.progress)})</Fragment>
                    )}
                    {scoreFactors.mainProduct !== 0 && (
                      <Fragment>
                        {' '}
                        + main product ({formatScoreFactor(scoreFactors.mainProduct)})
                      </Fragment>
                    )}{' '}
                    = {formatScoreFactor(score)}
                  </p>
                  <ol
                    class="recipe-suggestions-steps"
                    aria-label={
                      kind === 'chain' && isResourceChain(plan)
                        ? `Path from ${resource} to ${plan.target}`
                        : kind === 'input' && isResourceChain(plan)
                          ? `Recipe which makes ${resource}`
                          : kind === 'output'
                            ? `Recipe which uses ${resource}`
                            : `Void path for ${resource}`
                    }
                  >
                    {plan.recipes.map((id, step) => {
                      const recipe = data.recipes[id];
                      return (
                        <li key={`${id}-${step}`}>
                          {recipe ? (
                            <CompactRecipe
                              match={{ id, recipe, name: recipeName(data, id) }}
                              progress={progress}
                              chosen={chosen}
                              onAdd={onAdd && (() => onAdd(id))}
                              inCell={inCell?.(id)}
                            />
                          ) : (
                            recipeName(data, id)
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </details>
              </div>
            </article>
          );
        })
      )}
    </section>
  );
}

function formatScoreFactor(score: number) {
  return `${score >= 0 ? '+' : ''}${score.toFixed(1)}`;
}

function ResourceList({
  resources,
  label,
  amounts,
}: {
  resources: ResourceId[];
  label: string;
  amounts?: Partial<Record<ResourceId, number>>;
}) {
  const { data } = useDataset();
  const describe = (id: ResourceId) =>
    `${amounts?.[id] === undefined ? '' : `${Number(Math.abs(amounts[id]).toPrecision(6))} `}${resourceName(data, id)}`;
  return (
    <span
      class="recipe-suggestions-resource-list"
      aria-label={`${label}: ${resources.map(describe).join(', ')}`}
    >
      {resources.map((id, index) => (
        <Fragment key={id}>
          {index === 0 ? null : <span class="recipe-suggestions-resource-separator">+</span>}
          <span class="recipe-suggestions-resource" title={describe(id)}>
            {amounts?.[id] === undefined ? null : (
              <span class="recipe-suggestions-resource-amount">
                {Number(Math.abs(amounts[id]).toPrecision(6))}
              </span>
            )}
            <ResourceIcon id={id} />
          </span>
        </Fragment>
      ))}
    </span>
  );
}
