/** Bundles a TypeScript module with esbuild (shipped with Vite) and imports it in Node. */
import { build } from 'esbuild';
import { resolve } from 'node:path';

export async function importTs(relPath) {
  const result = await build({
    entryPoints: [resolve(process.cwd(), relPath)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent'
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

/** Bundles several TS modules into ONE bundle (shared module state) and returns { alias: namespace }. */
export async function importTsGroup(map) {
  const contents = Object.entries(map)
    .map(([alias, rel]) => `export * as ${alias} from ${JSON.stringify(resolve(process.cwd(), rel))};`)
    .join('\n');
  const result = await build({
    stdin: { contents, resolveDir: process.cwd(), loader: 'js' },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent'
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
