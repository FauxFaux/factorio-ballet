import type { CellEntry } from '../../cell.ts';
import { useDataset } from '../../dataset/context.tsx';

export function BusUnit({
  entries,
  counts,
}: {
  entries: readonly CellEntry[];
  counts: readonly (number | undefined)[];
}) {
  const { data } = useDataset();
  return (
    <section aria-label="Bus unit">
      <ul>
        {entries.map((entry, index) => {
          const count = counts[index];
          return (
            <li key={entry.recipe}>
              {data.recipes[entry.recipe]?.human ?? entry.recipe} ×{' '}
              {count === undefined ? '?' : Math.ceil(count)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
