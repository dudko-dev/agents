import { z } from 'zod'

// zod compiles fast parsers with `new Function` after probing whether it may; under the Studio's
// Content-Security-Policy (no 'unsafe-eval': apps/site/public/_headers) the probe itself is
// reported as a violation. `jitless` skips the probe and the compiler - zod parses as it does
// where eval is refused anyway. Imported first by main.tsx, before any module that brings zod in
// (the core, the provider SDKs, the MCP client) builds or parses a schema. One zod on the page
// (vite.config.ts dedupes it), so this one switch covers them all.
z.config({ jitless: true })
