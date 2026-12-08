// The Design tab's presets are the ui package's (`CHAT_PRESETS`): the configurator, the docs'
// "Presets" section on the styling page and the app's Settings → Appearance read the same values
// (tests/configurator-presets.test.ts holds the docs equal and computes every contrast).
export {
  CHAT_PRESETS as PRESETS,
  chatPresetCss as presetCss,
  chatPresetIdOf as presetIdOf,
  chatPresetOf as presetOf,
  type ChatPreset as Preset,
} from '@dudko.dev/agent-web-ui'
