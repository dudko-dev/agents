/**
 * Which of an endpoint's listed models the app may use - one of the person's servers
 * (`ServerEntry.models`) or their Cloudflare AI Gateway (`settings.modelUse`) -, pure. It may
 * list thousands (a gateway: every provider it knows of), most of which it cannot serve, so the
 * person says what is used and everything that offers or picks a model takes only that
 * (`models/store.ts` applies it where the listings come from). Nothing is guessed from a name and
 * nothing is learnt from a refusal.
 */
import type { ModelUse } from '../providers/servers.ts'
import {
  isGatewayProvider,
  isOwnEndpoint,
  isServerProvider,
  serverIdOf,
  type ModelInfo,
  type ProviderId,
} from '../providers/types.ts'
import type { AppSettings } from '../state/settings.ts'
import type { Tier } from './families.ts'
import { findIn, queryWords } from './model-search.ts'
import { pickTiers } from './tiers.ts'

export type ModelSelection = Extract<ModelUse, { use: 'selected' }>

/**
 * A listing longer than this is not picked from blindly: until the person chooses, only the models
 * they picked themselves are used. A computer's own server (Ollama, LM Studio) lists far fewer.
 */
export const LONG_LISTING = 200

/** The group of a model: its id's text before the first "/", '' for an id without one. */
export const groupOfId = (id: string): string => {
  const slash = id.indexOf('/')
  return slash > 0 ? id.slice(0, slash) : ''
}

/** Whether nothing was chosen of a listing too long to be used without a choice. */
export const needsChoice = (listed: readonly ModelInfo[], use: ModelUse | undefined): boolean =>
  !use && listed.length > LONG_LISTING

/** Whether a selection has a model switched on. */
export const switchedOn = (selection: ModelSelection): ((id: string) => boolean) => {
  const groups = new Set(selection.groups)
  const models = new Set(selection.models)
  const except = new Set(selection.except)
  return (id) => (groups.has(groupOfId(id)) ? !except.has(id) : models.has(id))
}

/**
 * The models of a listing that are in use: the listing itself (the very array) with all of them,
 * else the selection's - and with nothing chosen of a long listing, only the person's own picks
 * (`hand`). A model named in the server's form is a pick of the person's: always in use.
 */
export const usedModels = (
  listed: ModelInfo[],
  use: ModelUse | undefined,
  hand: ReadonlySet<string>,
): ModelInfo[] => {
  if (use?.use === 'all' || (!use && listed.length <= LONG_LISTING)) return listed
  const on = use ? switchedOn(use) : (id: string) => hand.has(id)
  return listed.filter((m) => m.named || on(m.id))
}

/** What of the settings says which models are in use. */
export type InUseSettings = Pick<
  AppSettings,
  | 'servers'
  | 'modelUse'
  | 'roleModels'
  | 'chatModel'
  | 'searchModel'
  | 'transcriptionModel'
  | 'speechModel'
  | 'embeddingModel'
  | 'decisionRole'
  | 'agentPrefs'
>

/** A provider's stored record, as far as the person's own picks are in it. */
export interface InUseRecord {
  provider: ProviderId
  listing: { models: ModelInfo[] }
  imageModel?: string
  overrides?: Partial<Record<Tier, string>>
}

/**
 * The models of one provider the person picked by hand: a role, the chat's one model, the image,
 * search, speech, transcription, embedding, decision or summary model. Before settings version 4
 * a role's choice is the record's (`overrides`).
 */
export const handPicked = (
  settings: InUseSettings,
  record: Omit<InUseRecord, 'listing'>,
): ReadonlySet<string> => {
  const decision = settings.decisionRole
  const picks = [
    ...Object.values(settings.roleModels ?? {}),
    settings.chatModel,
    settings.searchModel,
    settings.transcriptionModel,
    settings.speechModel,
    settings.embeddingModel,
    decision?.engine === 'provider' ? decision.model : undefined,
    settings.agentPrefs?.summariser,
  ]
  return new Set([
    ...picks.flatMap((c) => (c && c.provider === record.provider ? [c.id] : [])),
    ...(record.imageModel ? [record.imageModel] : []),
    ...(settings.roleModels ? [] : Object.values(record.overrides ?? {})),
  ])
}

/** The choice kept in a server's entry, or for the gateway in the settings (`modelUse`). */
export const modelUseOf = (
  settings: Pick<InUseSettings, 'servers' | 'modelUse'>,
  provider: ProviderId,
): ModelUse | undefined =>
  isServerProvider(provider)
    ? settings.servers.find((s) => s.id === serverIdOf(provider))?.models
    : isGatewayProvider(provider)
      ? settings.modelUse?.[provider]
      : undefined

/**
 * The models of a provider the app may use: every one of a cloud provider's, and of a server's or
 * the gateway's those the person's choice allows (the listing itself when that is all of them).
 */
export const modelsInUse = (settings: InUseSettings, record: InUseRecord): ModelInfo[] =>
  isOwnEndpoint(record.provider)
    ? usedModels(
        record.listing.models,
        modelUseOf(settings, record.provider),
        handPicked(settings, record),
      )
    : record.listing.models

/**
 * The selection a change starts from: what is switched on now. With all of them in use that is
 * every group the server lists; with nothing chosen of a long listing, the person's own picks.
 */
export const selectionOf = (
  listed: readonly ModelInfo[],
  use: ModelUse | undefined,
  hand: ReadonlySet<string>,
): ModelSelection => {
  if (use?.use === 'selected') return use
  if (use?.use === 'all' || listed.length <= LONG_LISTING)
    return {
      use: 'selected',
      groups: [...new Set(listed.map((m) => groupOfId(m.id)))],
      models: [],
      except: [],
    }
  return {
    use: 'selected',
    groups: [],
    models: listed.filter((m) => hand.has(m.id)).map((m) => m.id),
    except: [],
  }
}

/** A whole group switched on or off (what was switched in it one by one is forgotten). */
export const withGroup = (
  selection: ModelSelection,
  group: string,
  on: boolean,
): ModelSelection => ({
  use: 'selected',
  groups: on
    ? [...new Set([...selection.groups, group])]
    : selection.groups.filter((g) => g !== group),
  models: selection.models.filter((id) => groupOfId(id) !== group),
  except: selection.except.filter((id) => groupOfId(id) !== group),
})

/**
 * One model switched on or off. In a group that is on, the group stays on (new models of it keep
 * coming in) until every one it lists is off.
 */
export const withModel = (
  selection: ModelSelection,
  id: string,
  on: boolean,
  listed: readonly ModelInfo[],
): ModelSelection => {
  const group = groupOfId(id)
  if (!selection.groups.includes(group)) {
    const rest = selection.models.filter((m) => m !== id)
    return { ...selection, models: on ? [...rest, id] : rest }
  }
  const except = new Set(selection.except)
  if (on) except.delete(id)
  else except.add(id)
  if (!on && listed.every((m) => groupOfId(m.id) !== group || except.has(m.id)))
    return withGroup(selection, group, false)
  return { ...selection, except: [...except] }
}

export interface ModelGroup {
  group: string
  models: ModelInfo[]
}

/** The listing by group, groups by name (the ids without one last), models as listed. */
export const groupModels = (listed: readonly ModelInfo[]): ModelGroup[] => {
  const groups = new Map<string, ModelInfo[]>()
  for (const m of listed) {
    const group = groupOfId(m.id)
    const list = groups.get(group)
    if (list) list.push(m)
    else groups.set(group, [m])
  }
  return [...groups]
    .map(([group, models]) => ({ group, models }))
    .sort((a, b) => Number(!a.group) - Number(!b.group) || a.group.localeCompare(b.group))
}

export type ChoiceRow =
  | {
      kind: 'group'
      key: string
      group: string
      total: number
      used: number
      /** The group is switched on (its new models are taken in). */
      on: boolean
      /** Its models are listed below it. */
      open: boolean
      /** A search shows it as a heading of the matches: nothing to open or close. */
      heading: boolean
      /** Every model of it is what is listed: its switch is offered. */
      switchable: boolean
    }
  | { kind: 'model'; key: string; model: ModelInfo; used: boolean }

/**
 * The rows of the choice screen: each group, and the models of the ones that are open. A search
 * shows the groups it names as they are, closed until opened (hundreds of rows would hide the
 * next group), and under every other group the models that match.
 */
export const choiceRows = (input: {
  groups: readonly ModelGroup[]
  /** The ids in use (`usedModels`). */
  used: ReadonlySet<string>
  /** The groups switched on. */
  on: (group: string) => boolean
  open: ReadonlySet<string>
  query: string
}): ChoiceRow[] => {
  const words = queryWords(input.query)
  const rows: ChoiceRow[] = []
  for (const { group, models } of input.groups) {
    const named = words.length > 0 && !!group && words.every((w) => findIn(group, w) !== undefined)
    const heading = words.length > 0 && !named
    const shown = heading
      ? models.filter((m) =>
          words.every((w) => findIn(m.id, w) !== undefined || findIn(m.label, w) !== undefined),
        )
      : models
    if (!shown.length) continue
    const open = heading || input.open.has(group)
    rows.push({
      kind: 'group',
      key: `g:${group}`,
      group,
      total: models.length,
      used: models.reduce((n, m) => n + Number(input.used.has(m.id)), 0),
      on: input.on(group),
      open,
      heading,
      switchable: shown.length === models.length,
    })
    if (open)
      for (const model of shown)
        rows.push({ kind: 'model', key: `m:${model.id}`, model, used: input.used.has(model.id) })
  }
  return rows
}

/**
 * Why a server's (or the gateway's) models have to be chosen: `unchosen` - nothing was chosen of a long listing;
 * `no-chat` - what is switched on cannot chat, though the server lists models that can.
 */
export type ChoiceProblem = 'unchosen' | 'no-chat'

export const choiceProblem = (
  provider: ProviderId,
  listed: ModelInfo[],
  used: ModelInfo[],
  use: ModelUse | undefined,
): ChoiceProblem | undefined => {
  if (!isOwnEndpoint(provider)) return undefined
  if (needsChoice(listed, use)) return 'unchosen'
  return used !== listed && !pickTiers(provider, used) && pickTiers(provider, listed)
    ? 'no-chat'
    : undefined
}
