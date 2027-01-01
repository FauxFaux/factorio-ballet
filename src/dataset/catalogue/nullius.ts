import { upstreamInserterPerformance } from '../../data/inserter-performance-upstream.ts';
import type { StaticDataPacked } from '../../types.ts';
import { decodeStaticData } from '../../data/decode-impl.ts';
import { iconsFromSheet, preloadImage } from '../../data/icon-map.ts';
import iconsUrl from '../../assets/dataset/nullius/icons.avif';
import type { ProgressionData } from '../progression.ts';
import type { DatasetInput } from '../types.ts';

export async function nullius(): Promise<DatasetInput> {
  const [dataJson, recipesJson, iconsJson] = await Promise.all([
    import('../../assets/dataset/nullius/static.json'),
    import('../../assets/dataset/nullius/recipes.json'),
    import('../../assets/dataset/nullius/icons.json'),
  ]);
  const packed = {
    ...(dataJson.default as unknown as Omit<StaticDataPacked, 'recipes'>),
    recipes: recipesJson.default.recipes,
  } as StaticDataPacked;

  if (typeof Image !== 'undefined') void preloadImage(iconsUrl);
  return {
    loadProgression: async () =>
      (await import('../../assets/dataset/nullius/progression.json'))
        .default as unknown as ProgressionData,
    inserterPerformance: upstreamInserterPerformance,
    staticData: decodeStaticData(packed),
    iconMap: iconsFromSheet(iconsUrl, iconsJson.default, 1504, 1504),
  };
}
