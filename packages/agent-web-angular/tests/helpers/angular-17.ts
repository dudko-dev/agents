// `--import` this to run the tests on Angular 17 (the oldest this package supports): every
// `@angular/core` import - the package's `dist`, the tests' own - resolves to the
// `angular-core-17` dev dependency (`npm:@angular/core@^17`).
import { register } from 'node:module'

// What `tests/angular-version.test.ts` checks: in this run, `@angular/core` IS Angular 17.
process.env.AGENT_WEB_ANGULAR_EXPECT_MAJOR = '17'

register(
  'data:text/javascript,' +
    encodeURIComponent(`
const OLD = 'angular-core-17'
export async function resolve(specifier, context, next) {
  if (specifier === '@angular/core' || specifier.startsWith('@angular/core/')) {
    return next(OLD + specifier.slice('@angular/core'.length), {
      ...context,
      parentURL: ${JSON.stringify(import.meta.url)},
    })
  }
  return next(specifier, context)
}
`),
)
