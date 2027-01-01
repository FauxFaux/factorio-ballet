import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';
import { analyzer } from 'vite-bundle-analyzer';
import preload from 'vite-plugin-preload';
import type { Plugin, ResolvedConfig } from 'vite';
import { readFile } from 'node:fs/promises';

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  // relative, so a build can be served from any path: we deploy to /snapshot-<sha>/
  base: './',
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['cp-sat-wasm'] },
  plugins: [
    preact(),
    preload({
      shouldPreload: (output) =>
        !output.fileName.startsWith('assets/factoriolab-bobang-hash-') &&
        !output.fileName.startsWith('assets/bobs-solver-') &&
        !output.fileName.startsWith('assets/progression-') &&
        !(output.type === 'chunk' && output.facadeModuleId?.endsWith('/progression.json')) &&
        !(output.type === 'chunk' && output.facadeModuleId?.includes('/node_modules/cp-sat-wasm/')),
    }),
    injectIcons(),
    copyKnownVersions(),
    ...(mode === 'analyze' ? [analyzer()] : []),
  ],
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
  },
}));

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

function copyKnownVersions(): Plugin {
  return {
    name: 'copy-known-versions',
    apply: 'build',
    async generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'known-versions.json',
        source: JSON.stringify(
          JSON.parse(await readFile('src/assets/known-versions.json', 'utf8')),
        ),
      });
    },
  };
}

function injectIcons(): Plugin {
  const placeholder = 'INJECT_ICONS_ARRAY';
  const sources = ['src/assets/dataset/bobang/icons-ui.avif'];
  let config: ResolvedConfig;

  return {
    name: 'inject-icons',
    apply: 'build',
    enforce: 'post',
    configResolved(resolvedConfig) {
      config = resolvedConfig;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        if (!html.includes(placeholder)) {
          throw new Error(`Could not find ${placeholder} in index.html`);
        }

        const iconUrls = sources.map((source) => {
          const asset = Object.values(context.bundle ?? {}).find(
            (output) =>
              output.type === 'asset' &&
              output.originalFileNames.some((fileName) => fileName.endsWith(source)),
          );

          if (!asset) {
            throw new Error(`Could not find emitted asset for ${source}`);
          }

          return `${config.base}${asset.fileName}`;
        });

        return html.replaceAll(placeholder, JSON.stringify(iconUrls));
      },
    },
  };
}
