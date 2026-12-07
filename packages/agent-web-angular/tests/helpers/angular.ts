// An Angular "application" in Node, without a DOM or a platform package: a root-scoped
// environment injector with zoneless change detection (what effects are scheduled by) and a
// PLATFORM_ID, and a child injector per "component" - destroying it is the component's teardown.
// Works on every Angular this package supports (the tests run on the newest and on 20).
import * as ng from '@angular/core'

const { createEnvironmentInjector, Injector, PLATFORM_ID, provideZonelessChangeDetection } = ng

/** The application's root injector, on `platform` ('browser' or 'server'). */
export const appInjector = (platform = 'browser'): ng.EnvironmentInjector =>
  createEnvironmentInjector(
    [
      // What makes it THE root: `providedIn: 'root'` services (the effect scheduler) live here.
      { provide: ng.ɵINJECTOR_SCOPE, useValue: 'root' },
      provideZonelessChangeDetection(),
      { provide: PLATFORM_ID, useValue: platform },
    ],
    Injector.create({ providers: [] }) as ng.EnvironmentInjector,
  )

/** A component's injector under `app`: `destroy()` is the component going away. */
export const componentInjector = (app: ng.EnvironmentInjector): ng.EnvironmentInjector =>
  createEnvironmentInjector([], app)

export const ANGULAR_MAJOR = Number(ng.VERSION.major)
