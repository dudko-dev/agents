import { z } from 'zod'

// zod compiles fast parsers with `new Function` after probing whether it may; an extension's
// pages and its service worker refuse eval (Manifest V3's CSP), and the probe itself is reported
// as a violation. `jitless` skips the probe and the compiler (the app's `src/zod-config.ts` does
// the same). Imported first by every module that brings zod in.
z.config({ jitless: true })
