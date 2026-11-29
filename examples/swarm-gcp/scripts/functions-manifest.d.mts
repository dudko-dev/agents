// The types of functions-manifest.mjs (imported by tests/deploy.test.ts).
export interface IFunctionsManifest {
  name: string
  private: boolean
  type: string
  main: string
  engines: { node: string }
  dependencies: Record<string, string>
}
export interface ILockEntry {
  name?: string
  version: string
  resolved?: string
  integrity?: string
  optional?: boolean
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
}
export interface IFunctionsLockfile {
  name: string
  lockfileVersion: 3
  requires: true
  packages: Record<string, ILockEntry> & {
    '': { name: string; dependencies: Record<string, string>; engines: { node: string } }
  }
}
export declare const BUNDLED: Set<string>
export declare const EXACT_VERSION: RegExp
export declare const REGISTRY: string
export declare const tarballOf: (name: string, version: string) => string
export declare const parseLockfile: (text: string) => Record<string, any>
export declare const pinned: (dependencies: Record<string, unknown>) => Record<string, string>
export declare const resolvedVersion: (root: string, name: string) => string
export declare const functionsManifest: (root: string, used?: string[]) => IFunctionsManifest
export declare const functionsLockfile: (
  root: string,
  manifest: IFunctionsManifest,
  lockText?: string,
) => IFunctionsLockfile
