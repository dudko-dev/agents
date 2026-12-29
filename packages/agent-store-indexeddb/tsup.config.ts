import { defineConfig } from 'tsup'

// One entry per subpath of the package. `splitting` in both formats: the entries share their
// chunks, so a `StorageError` thrown under `./vfs` or `./move` is the root entry's own class
// (tests/packed.test.ts). Nothing of the storage contract is read at run time: what the store
// needs of its schema is generated into `src/args-schema.gen.ts`.
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    move: 'src/move/index.ts',
    vfs: 'src/vfs.ts',
    conformance: 'src/conformance.ts',
  },
  tsconfig: 'tsconfig.build.json',
  format: ['esm', 'cjs'],
  dts: true,
  splitting: true,
  sourcemap: false,
  clean: true,
  target: 'es2022',
  // `idb` is the one dependency; the core is an optional peer that only `./vfs` imports.
  external: ['idb', '@dudko.dev/agent-web'],
})
