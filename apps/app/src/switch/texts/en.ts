/**
 * The strings of the start of a build with the storage switch: kept out of the app's catalog, so
 * a build without the switch carries none of them. Every other locale is a file of exactly these
 * keys, with the same placeholders (`tests/switch-texts.test.ts`); the buttons the app already has
 * words for use those (`SwitchScreen.tsx`).
 */
export const en = {
  'moving.title': 'Moving your data to the new storage',
  'moving.keep': 'Keep this tab open.',
  'moving.resumed': 'Going on with the move.',
  'tab.busy': 'Another tab of the app is working on your data. This page goes on when it is done.',
  'tabs.close': "Close the app's other tabs to go on.",
  'run.title': 'An answer is being written in another tab',
  'run.body': 'The move of your data starts when it is done.',
  'run.notNow': 'Not now',
  'notNow.note':
    '“{notNow}” opens the app on your data as it is, and it asks again at the next start.',
  'gone.title': 'No saved data was found on this device',
  'gone.body':
    'If you used the app in this browser before, its data was removed: you can restore a backup. Or start empty.',
  'gone.empty': 'Start empty',
  'copy.title': 'An older copy of your data is still on this device',
  'copy.body': "The app's new storage is empty. You can bring the older copy back, or start empty.",
  'copy.changed': 'The older copy was last changed {date}.',
  'copy.bring': 'Bring it back',
  'wiped.title': 'Another version of the app deleted everything',
  'wiped.body': 'Some of your data is still here. Delete the rest too, or keep it?',
  'wiped.delete': 'Delete the rest',
  'wiped.keep': 'Keep it',
  'error.title': "The app's data cannot be opened",
  'error.body': 'Try again. If that does not help, you can delete everything and start over.',
  'error.halfMade': 'A part of your data is not whole, so it was not moved. Nothing was deleted.',
  'banner.noRoom':
    'There is not enough free space to move your data to the new storage. It is used as before.',
  'banner.noEstimate':
    'This browser cannot say how much space is free, so your data was not moved to the new storage.',
  'banner.noLocks': 'This browser cannot move your data to the new storage. It is used as before.',
  'banner.otherTab': "Close the app's other tabs so your data can be moved to the new storage.",
  'banner.failed':
    'Your data could not be moved to the new storage this time. It is used as before, and the next start tries again.',
  'banner.wontOpen': 'The new storage will not open. Your data is used as before.',
}

export type SwitchKey = keyof typeof en
export type SwitchTexts = Record<SwitchKey, string>
