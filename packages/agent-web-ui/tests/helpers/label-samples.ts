// The arguments every function label is called with by the locales' golden test
// (`tests/locales.test.ts`, the record in `tests/golden/<tag>.json`): the counts 0, 1, 2, 3, 5, 11,
// 21, 101 (and a big number, for the digit grouping) for every number, and each value an
// either/or parameter takes. A function label with no line here fails the test: a new one gets
// its samples here, and the record is taken again.

type Args = readonly unknown[]

export const COUNTS = [0, 1, 2, 3, 5, 11, 21, 101, 1234, 1234567] as const

const S = 'Ab «1» x'
const made = (images: number) => ({
  imagesGenerated: images,
  speechCharacters: 0,
  transcriptionSeconds: 0,
})

const counts: Args[] = COUNTS.map((n) => [n])
const text: Args[] = [[S]]
const textAndCount: Args[] = COUNTS.map((n) => [S, n])
const pairs: Args[] = [...COUNTS.map((n) => [n, 101]), ...COUNTS.map((n) => [1, n]), [3650, 4000]]
const fieldLimit: Args[] = [[S], [S, undefined], ...COUNTS.map((n) => [S, n])]
const BYTES = [...COUNTS, 512, 1023, 1024, 1536, 10240, 1048576, 1572864, 123456789]

const COUNT_KEYS = [
  'steps',
  'toolCalls',
  'messagesCount',
  'searchInTitle',
  'searchInMessages',
  'searchByName',
  'searchInText',
  'searchMatches',
  'searchResults',
  'chatUnsavedMany',
  'elicitationFix',
  'appsCount',
  'undelivered',
  'escalations',
  'graphVersion',
  'graphVisits',
  'subagents',
  'agents',
  'attemptTag',
  'pastedText',
  'dictatedText',
  'inputLimit',
  'inputLimitReached',
  'longTextRefused',
  'inputLimitFull',
  'pastedAsFile',
  'dictatedAsFile',
  'filesWritten',
  'filesNamed',
  'tooManyChatsAnswering',
  'filesCount',
  'fileCut',
  'fileLines',
]

const TEXT_KEYS = [
  'audioAttachment',
  'transcriptOf',
  'chatUnsavedElsewhere',
  'chatNotDeleted',
  'chatNotForgotten',
  'hostSettingsPermission',
  'chatCopiedFile',
  'elicitationLead',
  'elicitationLeadHelper',
  'elicitationFrom',
  'elicitationExpiresIn',
  'elicitationErrors.required',
  'elicitationErrors.email',
  'elicitationErrors.uri',
  'elicitationErrors.date',
  'elicitationErrors.dateTime',
  'elicitationErrors.notNumber',
  'elicitationErrors.notInteger',
  'elicitationErrors.notAnOption',
  'skillConsentNested',
  'skillConsentNote',
  'appFrom',
  'appSandboxOrigin',
  'appSandboxFallback',
  'appPromptsLabel',
  'appFailed',
  'appUnavailable',
  'appPanelNote',
  'appFrameName',
  'appRan',
  'approvalLeadApp',
  'siteWriteKeys',
  'siteWriteAlways',
  'appLinkLead',
  'appMessageLead',
  'questionExpiresIn',
  'questionAutomatic',
  'remove',
  'binaryText',
  'downscaledFrom',
  'convertedFrom',
  'attachmentSaveFailed',
  'mediaImage',
  'mediaReferences',
  'mediaReferencesUnused',
  'imageOpen',
  'mediaFile',
  'fileOpen',
  'fileClose',
  'fileDownload',
  'htmlLinkedFiles',
  'htmlFrameName',
  'commandNeedsText',
  'commandUseExample',
  'commandDescriptions.think',
  'graphUsingTool',
  'subagentTokens',
  'subagentTools',
]

export const SAMPLES: Record<string, Args[]> = {
  ...Object.fromEntries(COUNT_KEYS.map((k) => [k, counts])),
  ...Object.fromEntries(TEXT_KEYS.map((k) => [k, text])),
  bytes: BYTES.map((n) => [n]),
  replanned: [['tool', S]],
  graphVisitOf: COUNTS.map((n) => [S, n]),
  graphVisitRoute: [[S]],
  consentDenied: [[], [undefined], [''], [S]],
  elicitationAutomatic: [['srv', S]],
  skillConsentLead: [['srv', S]],
  appServedBy: [['srv', 'ui://srv/app.html']],
  fileLinkOpen: [
    ['a.txt', 'a.txt'],
    [' a.txt ', 'a.txt'],
    [S, 'a.txt'],
  ],
  tooLarge: textAndCount,
  tooManyPixels: textAndCount,
  tooManyImages: textAndCount,
  messageTooLarge: textAndCount,
  elicitationCount: pairs,
  questionCount: pairs,
  imageCount: pairs,
  inputCount: pairs,
  subagentStep: [['2/5', S]],
  filesZipTooLarge: counts,
  'elicitationErrors.tooShort': fieldLimit,
  'elicitationErrors.tooLong': fieldLimit,
  'elicitationErrors.belowMinimum': fieldLimit,
  'elicitationErrors.aboveMaximum': fieldLimit,
  'elicitationErrors.tooFew': fieldLimit,
  'elicitationErrors.tooMany': fieldLimit,
  skillConsentSize: [0, 1536, 1572864].flatMap((b) => COUNTS.map((n) => [b, n])),
  skillConsentFiles: COUNTS.map((n) => ['a.md, b.md', n]),
  approvalFromApp: [
    ['srv', true],
    ['srv', false],
  ],
  queuedForSession: [['this-tab'], ['another-tab']],
  sessionBusy: [['this-tab'], ['another-tab']],
  escalated: [['light', 'strong', S]],
  usageMedia: [...COUNTS.map((n) => [n, made(n)]), [3, made(0)], [1, made(2)]],
  usageDecisions: counts,
  decisionAccepted: [['direct', '0.96']],
  decisionFellBack: [
    [S, ''],
    [S, '0.41 < 0.8'],
  ],
  'notices.compacted': [
    ['run', 12345, 1234],
    ['session', 1500000, 0],
    ...COUNTS.map((n) => ['run', n, n]),
  ],
  htmlScripts: [[true], [false]],
  'deviceModels.bytes': [...BYTES, 423937664, 1073741823, 1073741824, 2367117312, 5368709120].map(
    (n) => [n],
  ),
  'deviceModels.size': text,
  'deviceModels.sizeMemory': [[S, '2 GB']],
  'deviceModels.progress': [[0], [40], [100]],
  'deviceModels.progressBytes': [['1 MB', S]],
  'deviceModels.ready': [[S, '2 GB']],
  'deviceModels.consentTitle': text,
  'deviceModels.consentText': text,
  'deviceModels.consentFrom': text,
  'deviceModels.consentOk': text,
  'deviceModels.deleteAsk': [[S, '2 GB']],
  'deviceModels.total': text,
  'deviceModels.overLimit': [['5.1 GB', S]],
  'deviceModels.overLimitAfter': [['5.1 GB', S]],
  'turns.engines': [[S, 'x']],
  'turns.autopilotWarningNote': text,
  'turns.sendingIn': counts,
  'voice.endsBoth': [[S, 'x']],
  'voice.endsOne': text,
  'voice.afterSilence': counts,
  'voice.afterTime': counts,
  'voice.autopilotWarningNote': text,
  'voice.speakerLine': text,
  'voice.notSent': text,
  'voice.say': [[S, 'x']],
  'voice.taskOf': text,
  'voice.taskSteps': COUNTS.map((n) => [1, n]),
  'voice.taskStepsDone': counts,
  'voice.tasksWorking': counts,
  'voice.tasksNeedYou': counts,
  'voice.tasksQueued': counts,
  'voice.tasksDone': counts,
  'voice.tasksTrouble': counts,
  'voice.tasksFailed': counts,
  'voice.tasksStopped': counts,
  'voice.tasksMore': counts,
}

/**
 * The labels as plain data: `path` → the string, and `path(args)` → what the function gives for
 * each sample. Throws on a function label with no samples.
 */
export const flattenLabels = (labels: object): Record<string, string> => {
  const out: Record<string, string> = {}
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'string') out[path] = value
    else if (typeof value === 'function') {
      const samples = SAMPLES[path]
      if (!samples) throw new Error(`no samples for the function label ${path}`)
      for (const args of samples) {
        out[`${path}(${JSON.stringify(args)})`] = (value as (...a: unknown[]) => string)(...args)
      }
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k)
    } else throw new Error(`${path}: a label of type ${typeof value}`)
  }
  walk(labels, '')
  return out
}

/**
 * `Intl.NumberFormat` replaced by a marker of its call - `⟦locale options: value⟧` - while `run`
 * runs: the record holds which locale, options and number each label formats, not what one ICU
 * version prints for them (CI runs Node 22, 24 and 26, whose CLDR data differ). The plural rules
 * stay the real ones.
 */
export const withNumberMarkers = async <T>(run: () => T | Promise<T>): Promise<T> => {
  const Real = Intl.NumberFormat
  class Marker {
    readonly #prefix: string
    constructor(locale?: string, options?: object) {
      this.#prefix = `${locale ?? ''}${options ? ` ${JSON.stringify(options)}` : ''}`
    }
    format(value: number | bigint): string {
      return `⟦${this.#prefix}: ${String(value)}⟧`
    }
  }
  ;(Intl as { NumberFormat: unknown }).NumberFormat = Marker
  try {
    return await run()
  } finally {
    ;(Intl as { NumberFormat: unknown }).NumberFormat = Real
  }
}
