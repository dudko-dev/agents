import type { Locator, Page } from '@playwright/test'

/** The model field of each capability's picker (`ui/CapabilityPicker.tsx`) for "On this device". */
export const DEVICE_MODEL_FIELD = {
  image: 'image-device-model',
  stt: 'stt-device-model',
  tts: 'read-model',
  semantic: 'semantic-device-model',
} as const

export type PickerCap = keyof typeof DEVICE_MODEL_FIELD

/**
 * A model on this device picked in a capability's ONE picker: "On this device" chosen as the
 * provider, the model picked in the field under it - which, for a model not on the device, opens
 * its consent at the picker. Answers the model's row there (its notes, licence, consent, progress).
 */
export const askAtPicker = async (page: Page, cap: PickerCap, id: string): Promise<Locator> => {
  const provider = page.getByTestId(`${cap}-provider`)
  if ((await provider.inputValue()) !== 'device') await provider.selectOption('device')
  await page.getByTestId(DEVICE_MODEL_FIELD[cap]).selectOption(id)
  return page.getByTestId(`${cap}-pending`).getByTestId(`device-model-${id}`)
}
