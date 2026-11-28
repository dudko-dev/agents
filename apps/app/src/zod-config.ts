import { z } from 'zod'

// zod compiles fast parsers with `new Function` after probing whether it may; under the app's
// Content-Security-Policy (no 'unsafe-eval': apps/site/public/_headers) the probe itself is
// reported as a violation. `jitless` skips the probe and the compiler - zod parses as it does
// where eval is refused anyway. Imported first by every module that brings zod in (the listings,
// the chat route), before any schema parses.
z.config({ jitless: true })
