import { readFile, readdir } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { resolve } from 'node:path';
import type { RawData } from 'factorio-raw-types/prototypes';
import type { ProgressionData, ScriptedRequirement } from '../../src/dataset/progression.ts';
import { digest } from './progression.ts';

type CheckpointTarget = [string, number?];
type CheckpointRequirement = [string, string | number, number, unknown];

/** Read the literal checkpoint table in Nullius 2.1; fail on syntax changes instead of evaluating Lua. */
export function parseNulliusCheckpoints(script: string): Record<string, CheckpointRequirement[]> {
  const table = /local checkpoint_data = \{([\s\S]*?)\n[ \t]*\}/.exec(script)?.[1];
  if (!table) throw new Error('Missing Nullius checkpoint table');
  const json = table
    .replace(/--[^\n]*/g, '')
    .replace(/\["([^"]+)"\]\s*=\s*/g, '"$1":')
    .replace(/\b(CHK_\w+|STT_\w+)\b/g, '"$1"')
    .replace(/\{/g, '[')
    .replace(/\}/g, ']')
    .replace(/,\s*([\]])/g, '$1')
    .replace(/,\s*$/, '');
  return JSON.parse('{' + json + '}') as Record<string, CheckpointRequirement[]>;
}

export function nulliusRules(
  raw: RawData,
  script: string,
  source: string,
): ProgressionData['rules'] {
  const definitions = parseNulliusCheckpoints(script);
  const rules: ProgressionData['rules'] = {};
  const sourceSha256 = digest(script);
  for (const [suffix, requirements] of Object.entries(definitions)) {
    const id = 'nullius-checkpoint-' + suffix;
    if (!raw.technology[id]) continue;
    rules[id] = {
      source,
      sourceSha256,
      requirements: requirements.map(([kind, counter, amount, parameters]): ScriptedRequirement => {
        const kindMap = { CHK_ITEM: 'item', CHK_FLUID: 'fluid', CHK_BUILD: 'entity' } as const;
        const counterMap = {
          STT_PRODUCE: 'produce',
          STT_CONSUME: 'consume',
          STT_NET: 'net',
        } as const;
        if (Object.hasOwn(kindMap, kind) && Object.hasOwn(counterMap, counter)) {
          return {
            kind: kindMap[kind as keyof typeof kindMap],
            counter: counterMap[counter as keyof typeof counterMap],
            amount,
            targets: (parameters as CheckpointTarget[]).map(([id, multiplier]) => ({
              id,
              multiplier: multiplier ?? 1,
            })),
          };
        }
        return { kind: 'unsupported', scriptKind: kind + ':' + counter, amount, parameters };
      }),
    };
  }
  // Conditional or new scripted checkpoints must never masquerade as pack research.
  for (const [id, technology] of Object.entries(raw.technology)) {
    if (!id.startsWith('nullius-checkpoint-') || technology.hidden || rules[id]) continue;
    rules[id] = {
      source,
      sourceSha256,
      requirements: [
        { kind: 'unsupported', scriptKind: 'unextracted-checkpoint', amount: 1, parameters: id },
      ],
    };
  }
  return rules;
}

export async function extractProgressionRules(
  raw: RawData,
  app: string,
): Promise<ProgressionData['rules']> {
  if (!raw.technology['nullius-checkpoint-furnace']) return {};
  const mods = resolve(app, 'mods');
  const archives = (await readdir(mods)).filter((name) => /^nullius_.*\.zip$/.test(name));
  if (archives.length !== 1)
    throw new Error('Expected one matching Nullius mod archive for checkpoint extraction');
  const archive = archives[0];
  const path = 'nullius/scripts/checkpoint.lua';
  const files = unzipSync(await readFile(resolve(mods, archive)), {
    filter: (file) => file.name === path,
  });
  if (!files[path]) throw new Error('Missing checkpoint script in ' + archive);
  const script = strFromU8(files[path]);
  return nulliusRules(raw, script, archive + ':nullius/scripts/checkpoint.lua');
}
