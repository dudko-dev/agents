// The types of lambda-manifest.mjs (imported by tests/deploy.test.ts).
export declare const BUNDLED: Set<string>
export declare const EXACT_VERSION: RegExp
export declare const resolvedVersion: (root: string, name: string) => string
export declare const lambdaManifest: (
  root: string,
  used?: string[],
) => {
  name: string
  private: boolean
  type: string
  engines: { node: string }
  dependencies: Record<string, string>
}
