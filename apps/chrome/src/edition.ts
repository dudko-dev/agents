/**
 * Which build this is. The Chrome Web Store's (`pnpm --filter chrome pack:store`: `build.mjs
 * --store`) leaves `page_run_js` OUT - the tool, its card, its rule and the worker's
 * `cdp_evaluate` -, so the store's package runs no code the model wrote (Manifest V3's remote-code
 * rule; `chrome.userScripts` is the way back). A build loaded unpacked keeps it. The bundlers
 * replace `__HOST_EDITION__` (esbuild's `define`, the app's Vite through `APP_HOST_EDITION`) and drop
 * the branches it turns off; `scripts/pack.mjs` refuses a store zip in which any of it is left.
 * Node's tests see no `__HOST_EDITION__`: the full build.
 */
declare const __HOST_EDITION__: string | undefined

export const STORE_EDITION: boolean =
  typeof __HOST_EDITION__ === 'string' && __HOST_EDITION__ === 'store'
