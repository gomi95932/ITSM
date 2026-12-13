import { defineConfig } from '@rsbuild/core';
import { pluginVue } from '@rsbuild/plugin-vue';
import { createRequire } from 'node:module';
import { basename } from 'node:path';

const resolve = createRequire(import.meta.url).resolve;
const ocrAssets = [
  'tesseract.js/dist/worker.min.js', 'tesseract.js/dist/worker.min.js.LICENSE.txt',
  'tesseract.js-core/LICENSE',
  ...['', 'simd-', 'relaxedsimd-'].map(kind => `tesseract.js-core/tesseract-core-${kind}lstm.wasm.js`),
  ...['chi_sim', 'eng'].map(lang => `@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`),
];

export default defineConfig({
  plugins: [pluginVue()],
  source: { entry: { index: './src/main.ts' } },
  output: { copy: ocrAssets.map(asset => ({
    from: resolve(asset), to: `ocr/v7/${basename(asset)}`, toType: 'file' as const, info: { minimized: true },
  })) },
  html: { template: './index.html' },
  server: { port: 5173 },
});
