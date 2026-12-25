import { reasonsByDefault, stageOutputCap, type BrowserAgentConfig } from '@dudko.dev/agent-web'
import { useI18n } from '../i18n/react.tsx'
import { formatTokens } from '../i18n/format.ts'
import { DEFAULT_WINDOW } from '../models/families.ts'
import type { TuneFocus } from '../nav.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { ModelInfo, ProviderId } from '../providers/types.ts'
import {
  budgetRoom,
  canSetWindow,
  canThink,
  thinkingSetting,
  tuneModel,
  windowSourceOf,
  type ModelTuning,
  type ThinkingChoice,
} from '../agent/tuning.ts'
import { TuneNumber, TuneSelect } from './settings/TuneFields.tsx'
import { modelLevelsAbove } from '../agent/thinking-levels.ts'
import { thinkingWordOf } from '../i18n/agent-labels.ts'

type ThinkingOption = 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'budget'

/**
 * One model's fine settings (`nav.ts`' `tune`): its context window, its thinking, the output cap
 * of one call and how it takes tools - each Auto unless set, the value Auto gives said beside it,
 * "Reset to Auto" per field and for all. Kept per provider and model id (`settings.modelTuning`),
 * so it follows the model into every role. Opened from the model picker's row, a role's card and
 * a run error that names the window or the cap (with that field focused). A lazy chunk: it reads
 * the core's caps (`stageOutputCap`, `reasonsByDefault`) to say what Auto gives.
 */
const ModelTuneScreen = ({
  provider,
  modelId,
  model,
  tuning,
  focus,
  onTune,
}: {
  provider: ProviderId
  modelId: string
  /** The model as its provider lists it (before the person's tuning); undefined: not listed now. */
  model: ModelInfo | undefined
  tuning: ModelTuning
  focus?: TuneFocus
  onTune: (patch: Partial<Record<keyof ModelTuning, unknown>> | 'reset') => void
}) => {
  const { t, locale, labels } = useI18n()
  // Extra high / Max only where the provider takes them for this model (the chip's rule).
  const above = modelLevelsAbove(provider, modelId)
  const tokens = (n: number) => formatTokens(locale, n)
  const listed: ModelInfo = model ?? { id: modelId, label: modelId, tools: true }
  const tuned = tuneModel(provider, listed, tuning)
  const source = windowSourceOf(provider, listed, tuning)
  const autoWindow = listed.contextWindow ?? DEFAULT_WINDOW
  const window = tuned.contextWindow ?? DEFAULT_WINDOW
  const windowAuto =
    source === 'device'
      ? t('tune.srcDevice', { tokens: tokens(autoWindow) })
      : listed.windowAssumed || listed.contextWindow === undefined
        ? t('tune.srcAssumed', { tokens: tokens(autoWindow) })
        : t('tune.srcProvider', { tokens: tokens(autoWindow) })
  // What Auto gives a call of this model: the core's share of the window - none while it thinks.
  const thinks =
    tuning.thinking === undefined
      ? reasonsByDefault(modelId)
      : tuning.thinking !== 'off' && canThink(provider)
  const capOf = (stage: 'synthesizer' | 'executor') =>
    stageOutputCap(
      {
        model: modelId,
        ...(tuning.thinking !== undefined && canThink(provider)
          ? { stageThinking: { [stage]: thinkingSetting(tuning.thinking) } }
          : {}),
      } as unknown as BrowserAgentConfig,
      stage,
      window,
    ).tokens
  // As `tunedConfig` decides it: a budget with no room is asked as High.
  const room = budgetRoom(
    tuning.outputCap === undefined ? undefined : Math.min(tuning.outputCap, window),
    window,
  )
  const answerCap = capOf('synthesizer')
  const stepCap = capOf('executor')
  const capAuto =
    thinks || answerCap === undefined
      ? t('tune.capAutoThinks')
      : t('tune.capAuto', { answer: tokens(answerCap), step: tokens(stepCap ?? 0) })
  const thinkingValue: ThinkingOption | '' =
    tuning.thinking === undefined
      ? ''
      : typeof tuning.thinking === 'object'
        ? 'budget'
        : tuning.thinking
  const setThinking = (v: ThinkingOption | undefined) => {
    const choice: ThinkingChoice | undefined =
      v === 'budget'
        ? { budget: typeof tuning.thinking === 'object' ? tuning.thinking.budget : 8_000 }
        : v
    onTune({ thinking: choice })
  }
  const set = Object.keys(tuning).length > 0
  return (
    <section className="settings__section tune-screen" aria-labelledby="tune-title">
      <h2 id="tune-title" className="section-title">
        {listed.label}
        <span className="badge tier__provider">{PROVIDERS[provider].label}</span>
      </h2>
      <p className="muted">{t('tune.lead')}</p>
      <div className="fields">
        {canSetWindow(provider) ? (
          <TuneNumber
            field="window"
            testId="tune-window"
            label={t('tune.window')}
            note={t('tune.windowNote')}
            auto={windowAuto}
            value={tuning.window}
            focus={focus === 'window'}
            onSave={(window) => onTune({ window })}
            clamped={
              source === 'clamped' ? t('tune.windowClamped', { tokens: tokens(window) }) : undefined
            }
          />
        ) : (
          <div className="field tune" data-testid="tune-window">
            <span className="field__label">{t('tune.window')}</span>
            <p className="muted small" data-auto>
              {windowAuto}
            </p>
          </div>
        )}
        {canThink(provider) && (
          <>
            <TuneSelect<ThinkingOption>
              testId="tune-thinking"
              label={t('tune.thinking')}
              note={t('tune.thinkingNote')}
              auto={reasonsByDefault(modelId) ? t('tune.thinkAutoOn') : t('tune.thinkAutoOff')}
              value={thinkingValue}
              focus={focus === 'thinking'}
              options={[
                { value: 'off', label: t('tune.optOff') },
                { value: 'low', label: t('tune.optLow') },
                { value: 'medium', label: t('tune.optMedium') },
                { value: 'high', label: t('tune.optHigh') },
                // A level stored before is kept in the list while it is chosen.
                ...(['xhigh', 'max'] as const)
                  .filter((l) => above.includes(l) || tuning.thinking === l)
                  .map((l) => ({ value: l, label: thinkingWordOf(labels)(l) })),
                { value: 'budget', label: t('tune.optBudget') },
              ]}
              onChange={setThinking}
            />
            {typeof tuning.thinking === 'object' && (
              <TuneNumber
                field="budget"
                testId="tune-budget"
                label={t('tune.budget')}
                auto={t('tune.budgetNote')}
                value={tuning.thinking.budget}
                onSave={(budget) => onTune({ thinking: budget ? { budget } : 'high' })}
                clamped={
                  tuning.thinking.budget >= room
                    ? t('tune.budgetTooBig', { tokens: tokens(room), high: t('tune.optHigh') })
                    : undefined
                }
              />
            )}
          </>
        )}
        <TuneNumber
          field="outputCap"
          testId="tune-cap"
          label={t('tune.cap')}
          note={t('tune.capNote')}
          auto={capAuto}
          value={tuning.outputCap}
          focus={focus === 'outputCap'}
          onSave={(outputCap) => onTune({ outputCap })}
          clamped={
            tuning.outputCap !== undefined && tuning.outputCap > window
              ? t('tune.capClamped', { tokens: tokens(window) })
              : undefined
          }
        />
        {canThink(provider) && (
          <TuneSelect<'native' | 'prompted'>
            testId="tune-tools"
            label={t('tune.tools')}
            note={t('tune.toolsNote')}
            auto={t('tune.toolsAuto', {
              way: t(listed.tools ? 'opt.toolsNative' : 'opt.toolsPrompted'),
            })}
            value={tuning.tools ?? ''}
            focus={focus === 'tools'}
            options={[
              { value: 'native', label: t('opt.toolsNative') },
              { value: 'prompted', label: t('opt.toolsPrompted') },
            ]}
            onChange={(tools) => onTune({ tools })}
          />
        )}
      </div>
      {set && (
        <div className="prow__actions">
          <button type="button" className="btn" onClick={() => onTune('reset')}>
            {t('tune.resetAll')}
          </button>
        </div>
      )}
    </section>
  )
}

export default ModelTuneScreen
