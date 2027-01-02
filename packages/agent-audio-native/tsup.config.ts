import { defineConfig } from 'tsup'

// The JavaScript side is a loader and the types: the sound is the native binary, which is never
// bundled - it is found at run time, in the platform's own package or in a folder the host names.
export default defineConfig({
  entry: { index: 'lib/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: false,
  clean: true,
  target: 'es2022',
  platform: 'node',
  // `import.meta.url` in the CommonJS build.
  shims: true,
})
