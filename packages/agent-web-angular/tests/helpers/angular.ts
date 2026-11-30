// An Angular "application" in Node, without a DOM or a platform package: a root-scoped
// environment injector with zoneless change detection (what effects are scheduled by) and a
// PLATFORM_ID, and a child injector per "component" - destroying it is the component's teardown.
// Works on every Angular this package supports (the tests run on the newest and on 17).
import * as ng from '@angular/core'

const { createEnvironmentInjector, Injector, PLATFORM_ID } = ng

const zoneless = (): ng.Provider | ng.EnvironmentProviders => {
  const api = ng as unknown as Record<string, (() => ng.EnvironmentProviders) | undefined>
  const make = api.provideZonelessChangeDetection ?? api.ɵprovideZonelessChangeDetection
  if (!make) throw new Error(`no zoneless change detection in Angular ${ng.VERSION.full}`)
  return make()
}

/** The application's root injector, on `platform` ('browser' or 'server'). */
export const appInjector = (platform = 'browser'): ng.EnvironmentInjector =>
  createEnvironmentInjector(
    [
      // What makes it THE root: `providedIn: 'root'` services (the effect scheduler) live here.
      { provide: ng.ɵINJECTOR_SCOPE, useValue: 'root' },
      zoneless(),
      { provide: PLATFORM_ID, useValue: platform },
    ],
    Injector.create({ providers: [] }) as ng.EnvironmentInjector,
  )

/** A component's injector under `app`: `destroy()` is the component going away. */
export const componentInjector = (app: ng.EnvironmentInjector): ng.EnvironmentInjector =>
  createEnvironmentInjector([], app)

export const ANGULAR_MAJOR = Number(ng.VERSION.major)
