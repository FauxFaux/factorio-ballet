export interface RecipeLabel {
  name: string;
  label: string;
}

/** Prefer each recipe's first initial, then spare word initials, then alphabetical labels. */
export function labelRecipes(names: readonly string[]): RecipeLabel[] {
  const initials = names.map((name) =>
    [...name.matchAll(/(\p{L})[\p{L}\p{N}]*/gu)].map((match) => match[1].toUpperCase()),
  );
  const used = new Set<string>();
  const claim = (choices: string[]) => {
    const label = choices.find((choice) => !used.has(choice));
    if (label) used.add(label);
    return label;
  };

  // Reserve first-word initials before using another recipe's secondary initial.
  const labels = initials.map((letters) => claim(letters.slice(0, 1)));
  initials.forEach((letters, index) => {
    labels[index] ??= claim(letters.slice(1));
  });

  let ordinal = 0;
  return names.map((name, index) => {
    let label = labels[index];
    while (!label) label = claim([ordinalLabel(ordinal++)]);
    return { name, label };
  });
}

function ordinalLabel(index: number): string {
  let label = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label;
  }
  return label;
}
