// Which store the app's data is in: one place, asked by everything that makes or reads a store.
// The old side - the databases the app has always used - unless the start says the storage ports,
// and it says so before anything has asked. Type only: nothing of the ports comes with this module.
import type { PortSide } from '../storage/side.ts'

let chosen: PortSide | undefined
let asked = false

/** The storage ports' side, or undefined: the app's old databases. */
export const portSide = (): PortSide | undefined => {
  asked = true
  return chosen
}

/**
 * The start's choice of the ports, made once. Refused once something has asked: a store made on the
 * old side stays there, and the app would write in two places.
 */
export const choosePortSide = (side: PortSide): void => {
  if (asked) throw new Error('the choice of the store comes before anything asks for it')
  if (chosen) throw new Error('the choice of the store is made once')
  chosen = side
}
