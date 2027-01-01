#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { RawData } from 'factorio-raw-types/prototypes';
import type { StaticDataPacked } from '../src/types.ts';
import { RLocale } from './raw-validators.ts';
import { digest, extractProgression } from './ingest/progression.ts';
import { extractProgressionRules } from './ingest/progression-rules.ts';

const app = process.env.APP;
const output = process.env.OUTPUT_DIR;
if (!app || !output)
  throw new Error('Set APP and OUTPUT_DIR to the matching raw export and existing dataset');
const so = resolve(app, process.env.SCRIPT_OUTPUT ?? 'script-output');
const dump = await readFile(resolve(so, 'data-raw-dump.json'), 'utf8');
const raw = JSON.parse(dump) as RawData;
const locales = Object.fromEntries(
  await Promise.all(
    ['technology', 'entity'].map(async (key) => [
      key,
      RLocale.parse(JSON.parse(await readFile(resolve(so, key + '-locale.json'), 'utf8'))),
    ]),
  ),
);
const staticData = JSON.parse(await readFile(resolve(output, 'static.json'), 'utf8'));
const recipes = JSON.parse(
  await readFile(resolve(output, 'recipes.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return readFile(resolve(output, 'static-recipes.json'), 'utf8');
  }),
);
const packed = { ...staticData, ...recipes } as StaticDataPacked;
const rules = await extractProgressionRules(raw, app);
const result = extractProgression(raw, locales, packed, digest(dump), rules);
await writeFile(resolve(output, 'progression.json'), JSON.stringify(result));
