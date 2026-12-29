// Where a server's (or the gateway's) models are chosen from (`models/in-use.ts`): the note of
// one that waits for the choice, with the button that opens it, and the card on its Models screen.
import { useMemo } from 'react'
import { useI18n } from '../i18n/react.tsx'
import { choiceProblem, type ChoiceProblem } from '../models/in-use.ts'
import { useModels } from '../models/store.ts'
import { errorMessageKey } from '../providers/errors.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { isOwnEndpoint, type ProviderId } from '../providers/types.ts'

/** A server's listing as the choice sees it (undefined for another provider, or not yet read). */
export const useChoice = (provider: ProviderId | undefined) => {
  const { record, listed, use } = useModels(provider)
  const used = record?.listing.models
  const problem = useMemo(
    () => (provider && used ? choiceProblem(provider, listed, used, use) : undefined),
    [provider, listed, used, use],
  )
  return provider && isOwnEndpoint(provider) && used
    ? { total: listed.length, used: used.length, all: used === listed, problem }
    : undefined
}

const problemText = (
  t: ReturnType<typeof useI18n>['t'],
  provider: ProviderId,
  problem: ChoiceProblem,
  total: number,
): string => {
  const server = PROVIDERS[provider].label
  return problem === 'unchosen'
    ? t('use.needed', { server, count: total })
    : t('use.noChat', { server })
}

interface Props {
  provider: ProviderId
  onChoose: (provider: ProviderId) => void
  /** Drawn as a bar of the chat (above its message field). */
  bar?: boolean
}

/** A server whose models have to be chosen says so, with one button; any other, nothing. */
export const ChooseModelsNote = (props: Props) =>
  isOwnEndpoint(props.provider) ? <ServerNote {...props} /> : null

const ServerNote = ({ provider, onChoose, bar = false }: Props) => {
  const { t } = useI18n()
  const choice = useChoice(provider)
  if (!choice?.problem) return null
  return (
    <div
      className={bar ? 'notice notice--bar choose' : 'note choose'}
      role="status"
      data-testid="choose-models"
      data-server={provider}
    >
      <p>{problemText(t, provider, choice.problem, choice.total)}</p>
      <button type="button" className="btn btn--small" onClick={() => onChoose(provider)}>
        {t('use.choose')}
      </button>
    </div>
  )
}

/**
 * In the chat: the provider's models could not be read, so nothing can answer - why, and a button
 * that reads them now. Nothing is said while the app is about to try again by itself.
 */
export const UnreadModelsNote = ({ provider }: { provider: ProviderId }) => {
  const { t } = useI18n()
  const { error, again, refreshing, refresh } = useModels(provider)
  if (!error || again) return null
  return (
    <div
      className="notice notice--bar choose"
      role="status"
      data-testid="unread-models"
      data-provider={provider}
    >
      <p>
        {PROVIDERS[provider].label}: {t(errorMessageKey(error.code), error.detail)}
      </p>
      <button
        type="button"
        className="btn btn--small"
        disabled={refreshing}
        aria-busy={refreshing}
        onClick={() => void refresh()}
      >
        {t('tiers.refresh')}
      </button>
    </div>
  )
}

/** On a server's Models screen: how many of its models are in use, and the way to choose them. */
export const ModelsInUseCard = (props: Omit<Props, 'bar'>) =>
  isOwnEndpoint(props.provider) ? <ServerCard {...props} /> : null

const ServerCard = ({ provider, onChoose }: Omit<Props, 'bar'>) => {
  const { t } = useI18n()
  const choice = useChoice(provider)
  if (!choice) return null
  return (
    <section className="card tier" data-testid="models-in-use" data-server={provider}>
      <h2 className="tier__name">{t('use.title')}</h2>
      {choice.problem ? (
        <p className="note" role="status">
          {problemText(t, provider, choice.problem, choice.total)}
        </p>
      ) : (
        <p className="tier__reason" data-testid="models-in-use-count">
          {choice.all
            ? t('use.allUsed', { count: choice.total })
            : t('use.some', { used: choice.used, total: choice.total })}
        </p>
      )}
      <button
        type="button"
        className={choice.problem ? 'btn btn--primary' : 'btn'}
        onClick={() => onChoose(provider)}
      >
        {t('use.choose')}
      </button>
    </section>
  )
}
