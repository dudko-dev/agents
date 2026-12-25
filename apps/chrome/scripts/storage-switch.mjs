/**
 * Whether a build of the extension moves the panel's data to the new storage
 * (`apps/app/src/switch/`). The line below is what a release is built with. It is 'on' and stays
 * so: a version without it is refused the data a person's browser has moved (MAINTAINERS.md,
 * "The storage switch").
 */
export const STORAGE_SWITCH = 'on'

/**
 * What one build is made with. `asked` (`CHROME_STORAGE_SWITCH`, or `--storage-switch=`) says
 * otherwise for a test or a local build. The store's build takes the line above only: what is
 * uploaded never depends on a machine's environment.
 */
export const storageSwitchOf = ({ store, asked }) => {
  const value = asked || STORAGE_SWITCH
  if (value !== 'on' && value !== 'off')
    throw new Error(`the storage switch is 'on' or 'off', not '${value}'`)
  if (store && value !== STORAGE_SWITCH)
    throw new Error("the store's build takes the committed STORAGE_SWITCH only")
  return value
}
