import { defineConfig } from 'tsup'

export default defineConfig({
  // One entry per contract, and the command. Data (the documents, scenarios, fixtures and traces)
  // is not bundled: it ships as files, found from the package's root (src/package-root.ts).
  entry: {
    index: 'src/index.ts',
    storage: 'storage/src/index.ts',
    core: 'src/core.ts',
    cli: 'src/cli.ts',
  },
  tsconfig: 'tsconfig.build.json',
  format: ['esm', 'cjs'],
  dts: { entry: { index: 'src/index.ts', storage: 'storage/src/index.ts', core: 'src/core.ts' } },
  splitting: true,
  // `import.meta.url` in the CommonJS build.
  shims: true,
  sourcemap: false,
  clean: true,
  target: 'es2022',
  external: ['ajv', 'yaml'],
})
