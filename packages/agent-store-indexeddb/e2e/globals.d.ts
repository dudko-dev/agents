// What the test page puts on `globalThis` (web/page.ts): the package's own code, for a test to call
// from `page.evaluate`. Typed loosely on purpose: the tests check behaviour, not the page's types.
declare const __lib: any
declare const __old: any
declare const __next: any
declare const __ad: any
