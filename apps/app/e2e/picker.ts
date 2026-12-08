import { expect, type Locator, type Page } from '@playwright/test'

/** The model field of each capability's picker (`ui/CapabilityPicker.tsx`) for "On this device". */
export const DEVICE_MODEL_FIELD = {
  image: 'image-device-model',
  stt: 'stt-device-model',
  tts: 'read-model',
  semantic: 'semantic-device-model',
  decision: 'decision-device-model',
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

/**
 * A model is the capability's choice: its download settled (nothing pending at the picker) and the
 * model field shows it. (While pending, the field shows the model being downloaded.)
 */
export const expectChosen = async (page: Page, cap: PickerCap, id: string, timeout?: number) => {
  await expect(page.getByTestId(`${cap}-pending`)).toHaveCount(0, timeout ? { timeout } : {})
  await expect(page.getByTestId(DEVICE_MODEL_FIELD[cap])).toHaveValue(id)
}
