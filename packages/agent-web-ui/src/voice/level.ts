/** What a level meter shows of a loudness: -60 dBFS and below is nothing, -10 is full. */
export const levelOfDb = (db: number): number => Math.max(0, Math.min(1, (db + 60) / 50))

/** The same of the root mean square of samples in -1..1. */
export const levelOfRms = (rms: number): number => levelOfDb(20 * Math.log10(rms + 1e-10))
