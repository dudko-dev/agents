import type { Entry } from './types.ts'

/**
 * The source catalog: every string of the app, in English. Every other locale is a catalog of
 * exactly these keys (`Catalog`), loaded as a chunk of its own (`catalogs.ts`).
 *
 * - `{name}` is a placeholder; a translation keeps exactly the same placeholders.
 * - An object is a plural entry: one form per `Intl.PluralRules` category of the language
 *   (English: `one`, `other`); `{count}` is the number it is chosen by.
 * - `awr.*` are the strings of the React package's chat components (`AgentLabels`), the ones the
 *   app shows (the chat, the files, attachments and generated pictures). The rest of `AgentLabels`
 *   belongs to features the app does not mount yet (MCP, apps, speech...) and stays the package's
 *   English until the phase that mounts them adds its keys here.
 */
export const en = {
  // ── onboarding ──
  'onb.title': 'Your assistant, in this browser',
  'onb.lead':
    'Connect a model provider with your own API key. The key is encrypted and kept on this device, and it is sent only to that provider.',
  'onb.pick': 'Choose a provider',
  'onb.more': 'You can connect more providers later in Settings.',
  'prov.google': 'Gemini models. There is a free tier.',
  'prov.anthropic': 'Claude models.',
  'prov.openai': 'GPT models.',
  'prov.openrouter': 'One key for models from many companies.',
  'prov.deepseek': 'DeepSeek models.',
  'prov.qwen': 'Qwen models from Alibaba Cloud.',
  'prov.kimi': 'Kimi models from Moonshot AI.',

  // ── the key form ──
  'key.title': 'Connect {provider}',
  'key.apiKey': 'API key',
  'key.getKey': 'Where to get a key',
  'key.show': 'Show',
  'key.hide': 'Hide',
  'key.connect': 'Connect',
  'key.checking': 'Checking…',
  'key.back': 'Back',
  'key.note':
    'To check the key, the app asks the provider for its list of models. Then the key is stored encrypted in this browser.',
  'key.required': 'Fill in this field.',
  'key.region': 'Region',
  'key.regionHint': 'A key works only in the region where it was made.',
  'region.international': 'International',
  'region.singapore': 'International (Singapore)',
  'region.china': 'China',
  'region.beijing': 'China (Beijing)',

  // ── errors, in words ──
  'err.unauthorized': 'The provider did not accept the key (401). Check that it was copied whole.',
  'err.forbidden': 'The key has no access to this (403). Check its permissions.',
  'err.rateLimited':
    'The provider refused for now (429): too many requests, or the quota is used up.',
  'err.noBalance':
    'The provider refused: the balance of the account is used up ({status}). Top it up with the provider and try again.',
  'err.contentFilter':
    'The provider’s content filter refused this request ({status}). Put it another way and try again.',
  'err.notFound': 'The provider does not know this address (404).',
  'err.server': 'The provider answered with an error ({status}). Try again in a while.',
  'err.network':
    'The provider could not be reached. Check the connection; a browser extension can also block the request.',
  'err.offline': 'You are offline. Connect to the internet and try again.',
  'err.noModels': 'The key works, but the provider lists no chat model that can use tools.',
  'err.badResponse': 'The provider answered in a way the app did not expect.',
  'err.invalidCredential':
    'Some of the details are not in the form the provider uses. Check them and try again.',
  'err.run':
    'The answer could not be finished. Try again; if it keeps happening, check the provider and its models in Settings.',

  // ── models (tiers) ──
  'tiers.title': 'Models',
  'tiers.providerTitle': '{provider} models',
  'tiers.lead': 'Picked for you from what {provider} offers. You can change each one.',
  'tiers.leadAll':
    'Picked for you from what your providers offer. Each role can be any model of any of them.',
  'tiers.providerLead':
    'The model {provider} gives each role. Choose one of its models to use it for that role.',
  'tiers.allRoles': 'Roles across all providers',
  'tiers.smart': 'Smart',
  'tiers.smartHint': 'Plans the work and writes the answer.',
  'tiers.medium': 'Balanced',
  'tiers.mediumHint': 'Does most of the work.',
  'tiers.cheap': 'Fast',
  'tiers.single':
    'The chat is set to {model} for everything. These three apply again when you choose Auto in the chat.',
  'tiers.cheapHint': 'Simple steps, at the lowest cost.',
  'tiers.acrossHint':
    'Each role is picked from all your providers: the strongest for Smart, the best value for Balanced, the lowest cost for Fast. Every call goes to its own provider, with its own key.',
  'tiers.fallback':
    'Your choice, {model} ({provider}), is not available now, so Auto is used for this role.',
  'tiers.inUse': 'In use',
  'tiers.inUseHere': 'In use',
  'tiers.inUseElsewhere': 'In use: {model} · {provider}',
  'tiers.auto': 'Automatic',
  'tiers.chooseHere': 'Choose a model…',
  'tiers.window': '{tokens} tokens of context',
  'tiers.count': { one: '{count} suitable model', other: '{count} suitable models' },
  'tiers.reused':
    'This provider has fewer than three suitable models, so one model takes more than one role.',
  'tiers.updated': 'List from {date}',
  'tiers.refresh': 'Refresh the list',
  'tiers.continue': 'Start chatting',
  'unavail.message': '{model} ({tier}) is not available with this key.',
  'unavail.noBalance': '{model} ({tier}): the balance of the {provider} account is used up.',
  'unavail.refused': '{model} ({tier}): {provider} did not accept the key.',
  'unavail.action': 'Choose another model',
  'reason.newest': 'newest {family}',
  'reason.newestPreview': 'newest {family}, a preview',
  'reason.cheapest': 'lowest price among models that use tools',
  'reason.priciest': 'highest price, so likely the most capable',
  'reason.middle': 'priced between the other two',
  'reason.nearest': 'the closest one left',
  'reason.reused': 'the same as {tier}',
  'reason.only': 'the only suitable model',
  'reason.override': 'your choice',
  'reason.across': '{reason}, the best of your providers for this role',

  // ── chat ──
  'chat.emptyTitle': 'How can I help?',
  'chat.emptyLead':
    'Ask in any language. For exact answers, like sums, dates or tidying a list, I can run a small program.',
  'chat.try1': 'How many days are left until the end of the year?',
  'chat.try2': 'Sort this list and remove the duplicates: pear, apple, fig, apple, kiwi, pear',
  'chat.try3': 'Help me write a polite reply that declines an invitation',
  'chat.settings': 'Settings',
  'chat.provider': 'Provider',
  'chat.auto': 'Auto',
  'chat.autoAcross': 'Auto across providers',
  'chat.allModels': 'All models…',

  // ── files, documents, images ──
  'files.add': 'Add files',
  'files.downloadAll': 'Download all (.zip)',
  'files.clear': 'Delete all files',
  'files.clearConfirm': 'Delete all files from this device? This cannot be undone.',
  'files.note': 'Files stay in this browser. The assistant can read them and write new ones.',
  'files.tooLarge': '{name} is larger than {mb} MB, so it was not added.',
  'files.tooManyPixels': '{name} has more than {mp} megapixels, so it was not added.',
  'files.originalNotKept':
    '{name} is larger than {mb} MB, so only its text was kept on this device - the original was not saved.',
  'files.quota': 'This browser has no room left for {name}. Delete some files and try again.',
  'files.failed': '{name} could not be saved.',
  'files.zipTooLarge':
    'The files are more than {mb} MB together: too much for one archive in this browser. Download them one by one.',
  'files.zipFailed': 'The archive could not be made.',
  'pdf.scanned':
    'This PDF is a scan: pictures of pages with no text in them, so there is nothing to read. Text recognition is not available here.',
  'pdf.failed':
    'This PDF could not be read. It may be damaged, protected with a password, or too large.',
  'att.noImages':
    'The chat model cannot read images. Choose another model in Settings, or describe the picture in words.',
  'att.noFiles': 'The chat model cannot read this kind of file. Paste its text instead.',
  'img.title': 'Images',
  'img.lead':
    'The assistant can make pictures with an image model of a connected provider. Each picture is paid for with your key.',
  'img.off': 'Off',
  'img.model': 'Image model',
  'img.auto': 'Automatic: {model}',
  'img.none':
    'None of the connected providers can make images here. Google AI, OpenAI and OpenRouter can.',
  'img.noModel': 'This {provider} key lists no image model.',
  'img.pictures': 'When I ask for a picture',
  'img.picturesAsk': 'Ask me',
  'img.picturesGenerate': 'Always generate',
  'img.picturesDraw': 'Always draw',
  'img.picturesNote':
    'Ask me: once per chat, the assistant asks whether to generate an image (it uses this key’s image quota) or to draw it as SVG.',
  'img.references':
    'For a picture of you or of something you show (an attached photo, a picture in your files), the assistant sends that picture to {provider} with the prompt, so that the result looks like it.',
  'img.noReferences':
    'This image model works from words alone: it cannot use a photo you attach, so a picture of you will not look like you.',
  'img.refused': 'The picture was not made. {reason}',

  // ── web search ──
  'search.title': 'Web search',
  'search.lead':
    'The assistant can look things up on the web when a question needs current facts. The results show under its step and the answer cites them; a result opens in a new tab. The app itself fetches no page.',
  'search.on': 'Search the web',
  'search.model': 'Model that searches',
  'search.noModel': 'This {provider} key lists no model that can search.',
  'search.sends':
    'A search sends {provider} only the query the assistant writes - never your conversation or your files - with your {provider} key.',
  'search.costGoogle':
    'Each search is a short Gemini call with Google Search. Google’s free tier allows about 20 searches a day per model and key; some models, and newer accounts, have no free searches.',
  'search.costAnthropic':
    'Anthropic bills $10 per 1,000 searches. An administrator of the account can switch web search off.',
  'search.costOpenai':
    'OpenAI bills $10 per 1,000 searches with a reasoning model, $25 without one.',
  'search.costOpenrouter':
    'OpenRouter bills each search to your credits (about $0.007 with its Exa search), also with a free model.',
  'search.costKimi': 'Moonshot AI bills $0.005 per search.',
  'search.costQwen':
    'Model Studio bills each search: $10 per 1,000 in Singapore, about $0.57 per 1,000 in Beijing.',
  'search.tokens':
    'The search model’s tokens come on top; they are counted in the answer’s usage, the per-search fees are not.',
  'search.failed': 'Web search did not run ({model}). {reason} The answer went on without it.',
  'search.quota':
    'The search quota of this model on this key is used up for now ({status}), or the key’s plan has none.',
  'search.notOffered':
    'This model is not available to this key ({status}): choose another model for search.',
  'search.disabled':
    'Web search is switched off for this account; its administrator can turn it on.',
  'search.action': 'Web search settings',
  'voice.title': 'Voice',
  'voice.lead': 'Speak instead of typing, and listen to the answers.',
  'voice.stt': 'Speech to text',
  'voice.sttNone': 'None of your providers turns speech into text here (Google and OpenAI do).',
  'voice.sttModel': 'Speech-to-text model',
  'voice.sttSends':
    'A recording goes to {provider} with your key, only when you use the microphone. It is not kept on this device unless you send it as a voice message.',
  'voice.sttCostOpenai':
    'OpenAI bills by the minute of audio: about $0.003 (gpt-4o-mini-transcribe) to $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google bills the audio as input tokens of the model (about 25 a second); a free-tier key has a daily limit.',
  'voice.dictation': 'Dictation: the microphone in the message box',
  'voice.engine': 'Recognised by',
  'voice.engineProvider': '{provider}, with your key',
  'voice.engineBrowser': "The browser's own speech service",
  'voice.engineBrowserNote':
    "With the browser's service your voice goes to the browser's maker - Google in Chrome, Apple in Safari - not to a provider you connected.",
  'voice.messages': 'Voice messages',
  'voice.messagesNote':
    '{provider} turns a voice message into text before the assistant reads it; the recording is kept with your files.',
  'voice.readTitle': 'Read aloud',
  'voice.read': 'A Listen button on each answer',
  'voice.readBy': 'Read by',
  'voice.readDevice': "This device's voices (free)",
  'voice.readDeviceNote':
    "Most of the browser's voices are on this device and work offline; an online one (marked) sends the text to the browser's maker.",
  'voice.online': 'online',
  'voice.readProvider': 'A voice of {provider}',
  'voice.readSends':
    "The answer's text goes to {provider} with your key each time you press Listen.",
  'voice.ttsModel': 'Text-to-speech model',
  'voice.ttsCostOpenai':
    'OpenAI bills by the text read: about $0.015 a minute (gpt-4o-mini-tts), $15 per million characters (tts-1).',
  'voice.ttsCostGoogle':
    'Google bills the speech as output tokens of the model; a free-tier key has a daily limit.',
  'voice.voice': 'Voice',
  'voice.voiceDefault': "the browser's default",
  'voice.noDeviceVoice':
    'This browser has no voice for this language: answers are read with its default voice.',
  'voice.cannotRead':
    "This browser cannot read aloud. Choose a provider's voice, or another browser.",
  'voice.failed': 'Speech to text did not work: {reason}',
  'voice.readFailed': 'Reading aloud did not work: {reason}',

  // ── settings ──
  'set.title': 'Settings',
  'set.back': 'Back to the chat',
  'set.closeConfirm': 'Close without saving? What you typed in the form will be lost.',
  'set.language': 'Language',
  'set.languageAuto': 'Automatic: {language}',
  'set.providers': 'Providers',
  'set.operator': 'Answers in the chat',
  'set.useForChat': 'Use for the chat',
  'set.connected': 'Connected',
  'set.connect': 'Connect',
  'set.recheck': 'Check the key',
  'set.keyOk': 'The key works.',
  'set.remove': 'Remove the key',
  'set.removeConfirm': 'Remove the key for {provider} from this device?',
  'set.models': 'Models',
  'set.data': 'Your data',
  'set.dataText':
    'Keys, chats and settings stay in this browser. Your messages go only to the providers whose models answer in the chat, each with its own key.',
  'set.dataFiles':
    'Files you add and files the assistant writes are also kept in this browser, and are deleted with everything else.',
  'set.deleteAll': 'Delete everything on this device',
  'set.deleteAllText':
    "Removes your keys, chats, model lists and settings from this browser, and the app's offline copy. Providers keep nothing of it.",
  'set.deleteAllConfirm':
    'Delete your keys, chats, model lists and settings from this device? This cannot be undone.',
  'legal.note': 'Free and open source, provided as is, with no warranty.',
  'legal.terms': 'Terms of use',
  'legal.support': 'Support the project',
  'set.deleteAllGo': 'Delete everything',
  'bk.backUpFirst': 'Back up first',
  'bk.title': 'Backup',
  'bk.lead':
    'One file with your chats, settings, model choices, skills and MCP servers - and, if you choose, your files and your keys. Keep it outside this browser: in Files, on a cloud drive or on a computer.',
  'bk.ios':
    'On iPhone and iPad, each copy of the app on the Home Screen keeps its own keys, chats and files: a copy added again starts empty, and removing a copy deletes what it holds. To move to a new copy, back up in the old one and restore in the new one.',
  'bk.last': 'Last backup: {date}',
  'bk.never': 'Last backup: never',
  'bk.backUp': 'Back up',
  'bk.restore': 'Restore from a backup',
  'bk.start': 'Moving from another copy of the app? Restore its backup here.',
  'bk.includeFiles': 'Include files',
  'bk.filesCount': 'Files: {count}, {size}',
  'bk.passphraseTitle': 'Keys (optional)',
  'bk.passphrase': 'Passphrase',
  'bk.passphraseAgain': 'Passphrase again',
  'bk.passphraseHint':
    'At least {min} characters. A few unrelated words are easy to remember and hard to guess.',
  'bk.strength.weak': 'Strength: weak',
  'bk.strength.fair': 'Strength: fair',
  'bk.strength.strong': 'Strength: strong',
  'bk.noKeys':
    'Without a passphrase the keys are not in this backup - you will enter them again after a restore.',
  'bk.withKeys':
    'Your keys and MCP header values go into the backup, encrypted with this passphrase. Without it nobody can read them, not even this app. Keep the passphrase apart from the file.',
  'bk.oauthNote': 'Sign-ins to MCP servers are never in a backup: after a restore, sign in again.',
  'bk.download': 'Download the backup',
  'bk.saved': 'Saved as {name}. Keep it outside this browser.',
  'bk.err.short': 'The passphrase is shorter than {min} characters.',
  'bk.err.mismatch': 'The two passphrases are not the same.',
  'bk.err.files':
    'Your files are more than {mb} MB together: too much for one backup. Untick “Include files”, or delete some files first.',
  'bk.err.failed': 'The backup could not be made. Nothing was saved.',
  'bk.restoreLead':
    'Choose a backup file this app made. Nothing is written before you have seen what is in it.',
  'bk.choose': 'Choose the backup file',
  'bk.made': 'Made on {date}.',
  'bk.part.chats': 'Chats: {count}',
  'bk.part.settings': 'Settings (yours are replaced)',
  'bk.part.models': 'Model choices: {count}',
  'bk.part.skills': 'Skills: {count}',
  'bk.part.mcp': 'MCP servers: {count}',
  'bk.part.memory': 'Notes: {count}',
  'bk.part.lessons': 'Lessons: {count}',
  'bk.part.bad': 'This part did not pass the checks and is left out.',
  'bk.replaceSkills': 'Replace my skills of the same name: {names}',
  'bk.merge':
    'Chats and files are added beside yours, and nothing of yours is overwritten. A chat that is in both stays in its newer version.',
  'bk.keysInside': 'Keys are in this backup, under a passphrase.',
  'bk.keysOutside': 'Keys are not in this backup - you will enter them again.',
  'bk.keysPassphrase': "The backup's passphrase",
  'bk.restoreNow': 'Restore',
  'bk.restoreNoKeys': 'Restore without the keys',
  'bk.err.notBackup': 'This file is not a backup of this app.',
  'bk.err.damaged':
    'This backup is damaged or was changed, so it cannot be read. Nothing was restored.',
  'bk.err.tooLarge': 'This file is larger than a backup of this app can be.',
  'bk.err.newer':
    'This backup was made by a newer version of the app. Reload the app to update it, then try again.',
  'bk.err.needPassphrase': "Type the backup's passphrase, or restore without the keys.",
  'bk.err.passphrase':
    'This passphrase does not open the keys of this backup. Nothing was restored.',
  'bk.err.write':
    'this part could not be written (is the storage full?), and nothing of it was kept.',
  'bk.done': 'Restored. Restart the app to see everything.',
  'bk.res.chats': 'Chats: {added} added, {updated} updated, {kept} kept as they were here.',
  'bk.res.files':
    'Files: {added} added ({renamed} of them beside a file of the same name), {same} were here already.',
  'bk.res.skills': 'Skills: {added} added, {replaced} replaced, {kept} of yours kept.',
  'bk.res.mcp': 'MCP servers: {added} added, {kept} were here already.',
  'bk.res.memory': 'Notes: {added} added, {kept} were here already.',
  'bk.res.memoryFull': 'The notes are full: {count} left out.',
  'bk.res.lessons': 'Lessons: {added} added, {kept} were here already.',
  'bk.res.lessonsFull': 'The lessons are full: {count} left out.',
  'bk.res.models': 'Model choices: restored.',
  'bk.res.settings': 'Settings: restored.',
  'bk.res.keys': 'Keys: {added} restored, {kept} kept (this device has its own).',
  'bk.res.noKeys': 'No keys were restored: enter them again in Settings, Providers.',
  'bk.res.signIn': 'MCP servers that sign in: sign in again in Settings, MCP servers.',
  'bk.res.noHeaders':
    'MCP servers whose header values were not in the backup cannot connect: remove them and add them again with their values.',
  'bk.restart': 'Restart the app',
  // ── skills and MCP servers ──
  'set.tabApp': 'App and data',
  'common.cancel': 'Cancel',
  'mem.title': 'Memory',
  'mem.lead':
    "The assistant's own memory, kept on this device. The assistant writes it itself: notes on what will help in a later chat - your projects, decisions taken, what you prefer - and lessons on how to do things here. The notes go to the model that answers with each request; a lesson only when the assistant picks it (until then, its name and when it applies). Each change shows in the chat with Undo, and you can correct or delete anything here.",
  'mem.on': 'Remember between chats',
  'mem.off':
    'Off: the assistant does not read its notes and lessons and writes no new ones. What is kept stays until you delete it.',
  'mem.notesTitle': 'What the assistant remembers',
  'mem.notesLead':
    'Notes it took in your chats: your projects, decisions, preferences. They go to the model with each request.',
  'mem.addOpen': 'Tell the assistant something to remember',
  'mem.addLabel': 'What should it remember?',
  'mem.add': 'Add',
  'mem.addHint':
    'One short note, for example "I use metric units" or "The garden project is due in May". Up to {max} characters.',
  'mem.count': 'Notes: {count} of {max}',
  'mem.none': 'No notes yet. The assistant writes one when something will help in a later chat.',
  'mem.byYou': 'Told by you · {date}',
  'mem.byAssistant': 'Noted by the assistant · {date}',
  'mem.edit': 'Edit',
  'mem.editLabel': 'The note',
  'mem.save': 'Save',
  'mem.lessonsTitle': 'What it has learned',
  'mem.lessonsLead':
    "Lessons it wrote down for itself: how to do a kind of task here, what worked. The model sees each lesson's name and when it applies; the assistant reads a lesson when it picks it.",
  'mem.lessonsCount': 'Lessons: {count} of {max}',
  'mem.lessonsNone':
    'No lessons yet. The assistant writes one down when it works out how to do something.',
  'mem.lessonBy': 'Written down by the assistant · {date}',
  'mem.lessonRevised': 'Rewritten, version {revision} · {date}',
  'mem.lessonFrom': 'From: {sources}',
  'mem.forgetAll': 'Forget everything',
  'mem.forgetAllConfirm':
    'Forget every note and every lesson the assistant keeps? This cannot be undone.',
  'mem.data':
    'Notes and lessons are part of a backup, as data like your chats: not under the passphrase. "Delete everything on this device" removes them too.',
  'mem.err.empty': 'Write the note first.',
  'mem.err.long': 'A note can be up to {max} characters. Split it into shorter ones.',
  'mem.err.secret': 'This looks like a password or a key. Memory never keeps one.',
  'mem.err.card': 'This looks like a card number. Memory never keeps one.',
  'mem.err.duplicate': 'This is remembered already.',
  'mem.err.full': 'The notes are full. Delete one to make room.',
  'mem.err.missing': 'This note is no longer in memory.',
  'mem.err.failed': 'This could not be saved. Try again.',
  'mem.err.lessonsFull': 'The lessons are full. Delete one to make room.',
  'mem.err.lessonChanged': 'This lesson has changed since: nothing was undone.',
  'ks.title': "The memory's index of your files and chats",
  'ks.lead':
    "The assistant can find things in your workspace's text files (notes, Markdown, CSV, JSON, HTML), in the text of PDFs you attached and in your past chats, without being told where they are. The index it searches lives on this device only and costs nothing: only what a search finds goes to the model that answers, like the rest of the chat. Files over {max} MB are left out.",
  'ks.on': 'Search my files and chats',
  'ks.off':
    'Off: the assistant cannot search your files and chats, and the index is deleted from this device. Turn it on to build it again.',
  'sk.title': 'Skills',
  'sk.lead':
    "A skill is a set of instructions for a kind of task. The assistant sees each skill's description and reads the rest only when a task needs it.",
  'sk.dataNote':
    'Everything in a skill is text. The app runs nothing from it: the assistant can read its files, and runs code only in its own sandbox, after asking you. A skill you add is your responsibility.',
  'sk.builtin': 'Built in',
  'sk.yours': 'Your skills',
  'sk.none': 'You have not added any skills yet.',
  'sk.add': 'Add a skill',
  'sk.addHint':
    'A Markdown file (.md), or a .zip or .skill archive with one or more skill folders (each with a SKILL.md).',
  'sk.use': 'Use the skill {name}',
  'sk.view': 'View',
  'sk.delete': 'Delete',
  'sk.deleteConfirm': 'Delete the skill {name} from this device?',
  'sk.files': 'Files: {count}',
  'sk.skipped': 'Left out (not text): {count}',
  'sk.reviewTitle': 'Add to your skills',
  'sk.name': 'Name',
  'sk.description': 'When to use it',
  'sk.save': 'Add',
  'sk.replace': 'Replace the skill you already have with this name',
  'sk.err.type': 'Choose a .md, .zip or .skill file.',
  'sk.err.archive': 'This file is not a ZIP archive, or it is damaged.',
  'sk.err.big':
    'The archive is too large: too many files, too many bytes, or it unpacks to far more than its size.',
  'sk.err.entry':
    'The archive has an entry that cannot be used: a path outside the archive, a link, or the same name twice.',
  'sk.err.encrypted':
    'The archive is protected with a password. Remove the password and try again.',
  'sk.err.method':
    'The archive uses a compression this app cannot read. Save it as a standard ZIP.',
  'sk.err.noSkill': 'No SKILL.md was found in the archive.',
  'sk.err.frontmatter':
    'SKILL.md must be text that starts with a name and a description between --- lines.',
  'sk.err.name':
    'A name is lowercase Latin letters, digits and single hyphens, up to 64 characters.',
  'sk.err.description': 'A description is needed, up to 1024 characters.',
  'sk.err.size': 'The skill is too large.',
  'sk.err.builtin': 'A built-in skill has this name. Choose another name.',
  'sk.err.limit': 'That is the most skills the app keeps. Delete one first.',
  'mcp.title': 'MCP servers',
  'mcp.lead':
    'Connect your own tool servers (Model Context Protocol, over HTTP). The assistant can then call their tools, and what it sends goes to that server. A server you add is your responsibility.',
  'mcp.empty': 'No servers yet.',
  'mcp.add': 'Add a server',
  'mcp.url': 'Address',
  'mcp.name': 'Name (optional)',
  'mcp.auth': 'Authorization',
  'mcp.authNone': 'None',
  'mcp.authHeaders': 'Headers',
  'mcp.authOauth': 'Sign in (OAuth)',
  'mcp.headerName': 'Header name',
  'mcp.headerValue': 'Value',
  'mcp.headerAdd': 'Add a header',
  'mcp.headersNote':
    'Values are encrypted and kept on this device, like your keys. They are sent only to this server.',
  'mcp.oauthNote':
    "You will be sent to the server's sign-in page and brought back here. The sign-in is kept encrypted on this device.",
  'mcp.connecting': 'Connecting…',
  'mcp.needsAuth': 'Sign-in needed',
  'mcp.notConnected': 'Not connected',
  'mcp.use': 'Use the server {name}',
  'mcp.reconnect': 'Connect again',
  'mcp.remove': 'Remove',
  'mcp.removeConfirm': 'Remove {name} from this device, with its headers and sign-in?',
  'mcp.signIn': 'Sign in',
  'mcp.signOut': 'Sign out',
  'mcp.tools': 'Tools: {count}',
  'mcp.readOnly': 'read-only',
  'mcp.toolsNote': 'A tool that is not marked read-only asks you before it runs.',
  'mcp.err.url':
    'Enter a web address like https://example.com/mcp, without a user name or password in it.',
  'mcp.err.insecure': 'Only https:// addresses can be used (http:// works for localhost only).',
  'mcp.err.duplicate': 'This server is already in the list.',
  'mcp.err.header':
    'Each header needs a name and a value on one line. Some names are set by the browser and cannot be used.',
  'mcp.err.limit': 'That is the most servers the app keeps. Remove one first.',
  'mcp.err.noAnswer':
    'No answer from the server. It is unreachable, or it does not allow requests from {origin} (its CORS settings must allow this address).',
  'mcp.err.corsHeaders':
    'Some requests got no answer. The server, or its sign-in server, must allow {origin} and the request headers in its CORS settings.',
  'mcp.err.elsewhere':
    'The server pointed the app to another address ({host}). That is not followed.',
  'mcp.err.unauthorized':
    'The server refused the request ({status}). Check the headers, or choose sign-in.',
  'mcp.err.status': 'The server answered with an error ({status}).',
  'mcp.err.timeout': 'The server did not answer in time.',
  'mcp.err.failed': 'Could not connect: this does not answer as an MCP server.',
  'mcp.err.oauth': 'Sign-in was not completed. Try again.',

  // ── install and offline ──
  'pwa.install': 'Install the app',
  'pwa.installShort': 'Install',
  'pwa.iosHint': 'To install: tap Share, then “Add to Home Screen”.',
  'pwa.installed': 'The app is installed on this device.',
  'pwa.updateReady': 'A new version of the app is ready.',
  'pwa.reload': 'Reload',
  'tabs.wiped':
    'Everything on this device was deleted in another tab of the app, so this one started again.',
  'tabs.restored':
    'A backup was restored in another tab of the app, so this one started again with it.',
  'app.crashed': 'Something went wrong on this screen.',
  'app.resetChat': 'Reset this chat',
  'pwa.offline':
    'You are offline. The app opens without a network, but answers need a connection to the provider.',

  // ── the chat components (AgentLabels of @dudko.dev/agent-web-react) ──
  'awr.status.idle': 'Idle',
  'awr.status.initializing': 'Getting ready…',
  'awr.status.ready': 'Ready',
  'awr.status.running': 'Working…',
  'awr.status.error': 'Could not start',
  'awr.history': 'Chats',
  'awr.newChat': 'New chat',
  'awr.totalUsage': 'Tokens this conversation used, by kind',
  'awr.showHistory': 'Show chats',
  'awr.close': 'Close',
  'awr.steps': { one: '{count} step', other: '{count} steps' },
  'awr.toolCalls': { one: '{count} tool call', other: '{count} tool calls' },
  'awr.answerThoughts': 'Thinking about the answer',
  'awr.answerStopped': 'Stopped.',
  'awr.stepThoughts': 'Thoughts',
  'awr.usageTitle': 'Tokens this answer used, by kind',
  'awr.planned': 'Plan',
  'awr.replanned': 'Plan changed: {reason}',
  'awr.placeholder': 'Message the assistant…  ( / for commands )',
  'awr.placeholderBusy': 'Tell the assistant something while it works…',
  'awr.message': 'Message',
  'awr.commands': 'Commands',
  'awr.commandsTitle': 'Commands ( / )',
  'awr.send': 'Send',
  'awr.steer': 'Send to the assistant',
  'awr.stop': 'Stop',
  'awr.dismiss': 'Dismiss',
  'awr.model': 'Model',
  'awr.toolConsent': 'Permission to run tools',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint': 'Run every tool without asking',
  'awr.mode.askWrites': 'Ask',
  'awr.mode.askWritesHint':
    'Run tools that only read; ask before anything that runs code or changes data',
  'awr.mode.askAll': 'Ask always',
  'awr.mode.askAllHint': 'Ask before every tool call',
  'awr.mode.readOnly': 'Read only',
  'awr.mode.readOnlyHint': 'Only tools that read; refuse the rest without asking',
  'awr.timerRunning': 'This answer so far',
  'awr.timerLast': 'The last answer took',
  'awr.compacted': 'The conversation was summarised to fit · {before} → {after} tokens',
  'awr.group.commands': 'Commands',
  'awr.group.consent': 'Permissions',
  'awr.cmd.compact': 'Summarise the conversation to free space',
  'awr.cmd.new': 'Clear this conversation',
  'awr.cmd.stop': 'Stop the current answer',
  'awr.cmd.autopilot': 'Run every tool without asking',
  'awr.cmd.ask': 'Ask before tools that run code or change data',
  'awr.cmd.askAll': 'Ask before every tool call',
  'awr.cmd.readOnly': 'Only read; refuse changes',
  'awr.historyEmpty': 'No saved chats yet.',
  'awr.deleteChat': 'Delete the chat',
  'awr.messagesCount': { one: '{count} message', other: '{count} messages' },
  'awr.approvalLead': 'The assistant wants to run',
  'awr.approve': 'Allow once',
  'awr.alwaysAllow': 'Always allow',
  'awr.deny': 'Deny',
  'awr.declinedReason': 'the user declined',
  'awr.readOnlyTool': 'read only',
  'awr.consentWaiting': 'waiting for your answer',
  'awr.consentAllowed': 'allowed',
  'awr.consentDenied': 'denied',
  'awr.consentDeniedReason': 'denied: {reason}',
  'awr.questionLead': 'The assistant asks you',
  'awr.questionSeveral': 'Pick one or more, then Send.',
  'awr.questionOther': 'Other…',
  'awr.questionOtherLabel': 'Your answer',
  'awr.questionSkip': 'Skip',
  'awr.questionExpiresIn': 'If you do not answer, the assistant decides by itself in {time}',
  'awr.questionRemote': 'Answered in the other tab, where the assistant is working.',
  'awr.questionAutomatic': 'The assistant went on without your answer: {reason}.',
  'awr.questionReasonTimeout': 'nobody answered in time',
  'awr.questionReasonFailed': 'the question could not be put to you',
  'awr.queuedWaiting': 'waiting for the assistant’s next step',
  'awr.queuedForSessionTab': 'waiting for the other tab to finish',
  'awr.queuedForSessionRun': 'waiting for the other answer to finish',
  'awr.queuedForOtherTab': 'waiting for the other tab to pick it up',
  'awr.noteRound': 'you said, between tool calls',
  'awr.noteStep': 'you said, after this step',
  'awr.noteFinal': 'you said, before the answer',
  'awr.undelivered': {
    one: 'Not delivered ({count} message)',
    other: 'Not delivered ({count} messages)',
  },
  'awr.sendUndelivered': 'Send now',
  'awr.discardUndelivered': 'Discard',
  'awr.remoteRunning':
    'The assistant is working on this chat in another tab: follow it here, write to it or stop it.',
  'awr.remoteWaitingConsent': 'It waits for your answer in the other tab.',
  'awr.remoteGone':
    'The tab where the assistant was working on this chat closed before it finished.',
  'awr.sessionBusyTab': 'Waiting for the other tab to finish this chat…',
  'awr.sessionBusyRun': 'Waiting for the other answer in this chat to finish…',
  'awr.fromAnotherTab': 'from another tab',
  'awr.failed': 'failed',
  'awr.toolCostTitle':
    'Estimated tokens of the arguments and of the result the model read, and how long the call took',
  'awr.tier.light': 'light',
  'awr.tier.standard': 'standard',
  'awr.tier.strong': 'strong',
  'awr.tierReason.planned': 'The planner chose this model for the step',
  'awr.tierReason.default': 'The planner did not rate this step, so it runs on the balanced model',
  'awr.tierReason.fallback': 'The model the planner asked for is not set, so the nearest one runs',
  'awr.escalation.blocked': 'it reported a blocker',
  'awr.escalation.emptyResult': 'it produced no result',
  'awr.escalation.toolArguments': 'its tool arguments kept failing',
  'awr.escalation.outputCut': 'its answer was cut off',
  'awr.escalation.error': 'the model call failed',
  'awr.escalated': 'Handed to a stronger model: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'What the earlier attempt wrote',
  'awr.escalations': { one: '{count} hand-over', other: '{count} hand-overs' },
  'awr.attemptTag': 'attempt {n}',
  'awr.replayed': 'not run again',
  'awr.replayedTitle':
    'This call had already succeeded in an earlier attempt, so it was not run twice: the model got the earlier result',
  'awr.replanFailed': 'Could not revise the plan, so the assistant went on with it',
  // files, attachments, what an answer wrote or made
  'awr.files': 'Files',
  'awr.showFiles': 'Show files',
  'awr.attachments': 'Attachments',
  'awr.dropHint': 'Drop files here to attach them',
  'awr.attach': 'Attach files',
  'awr.attachTitle': 'Attach files or pictures (you can also paste or drop them)',
  'awr.attachmentsOnly': '(attachments)',
  'awr.binaryText': '{name} is not a text file, so it cannot be attached as text.',
  'awr.downscaledFrom': 'reduced from {size}',
  'awr.convertedFrom': 'converted from {name}',
  'awr.tooManyImages': '{names}: not added - at most {max} pictures go in one message.',
  'awr.messageTooLarge': '{names}: not added - this message would be over {mb} MB.',
  'awr.filesEmpty': 'No files yet. What you attach and what the assistant writes appears here.',
  'awr.download': 'Download',
  'awr.delete': 'Delete',
  'awr.memorySaved': 'Remembered',
  'awr.memoryUpdated': 'Memory updated',
  'awr.memoryForgotten': 'Forgotten',
  'awr.memoryUndo': 'Undo',
  'awr.memoryUndone': 'Undone',
  'awr.lessonSaved': 'Learned',
  'awr.lessonUpdated': 'Lesson updated',
  'awr.lessonForgotten': 'Lesson forgotten',
  'awr.preview': 'Preview',
  'awr.remove': 'Remove {name}',
  'awr.noAttachmentsWhileBusy':
    'Files cannot be added while the assistant is working. Send them with your next message.',
  'awr.mediaImage': 'Picture made by the assistant: {path}',
  'awr.mediaReferences': 'Reference: {names}',
  'awr.mediaReferencesUnused': 'Not used - this image model takes no reference pictures: {names}',
  'awr.imageOpen': 'Open picture {name}',
  'awr.imagePrevious': 'Previous picture',
  'awr.imageNext': 'Next picture',
  'awr.imageZoom': 'Full size',
  'awr.imageCount': '{index} of {total}',
  'awr.filesWritten': 'Files written in this answer: {count}',
  'awr.filesCount': 'Files: {count}',
  'awr.showInFiles': 'Show in Files',
  'awr.kind.image': 'Picture',
  'awr.kind.text': 'Text',
  'awr.kind.file': 'File',
  'awr.fileOpen': 'Open {name}',
  'awr.fileDownload': 'Download {name}',
  'awr.fileGone': 'no longer in the files',
  'awr.fileNoPreview': 'This kind of file has no preview. Download it to open it.',
  'awr.fileCut': 'Only the first {chars} characters are shown. Download the file for the rest.',
  'awr.fileShowRest': 'Show the rest',
  'awr.fileShowLess': 'Show less',
  'awr.fileRendered': 'Formatted',
  'awr.fileSource': 'Source',
  'awr.closePreview': 'Close the preview',
  'awr.fileLines': 'Lines: {count}',
  'awr.htmlSourceNote': 'shown as text, nothing runs',
  'awr.htmlFrameTitle': 'HTML written by the assistant',
  'awr.htmlSandboxed': 'isolated',
  'awr.htmlNoNetwork': 'no network',
  'awr.htmlScriptsOff': 'scripts off',
  'awr.htmlLinkedFiles': 'linked files are not loaded: {names}',
  'awr.htmlTooLarge': 'This page is too large to preview. It is shown as its source.',
  'awr.htmlTaller': 'Make the preview taller',
  'awr.htmlShorter': 'Make the preview shorter',
  'awr.usageMedia': 'Pictures made: {count}',
  'awr.dictate': 'Dictate',
  'awr.dictateTitle': 'Dictate: speak, then edit the words before sending',
  'awr.stopDictation': 'Stop dictation',
  'awr.listening': 'Listening… tap the microphone again to finish',
  'awr.transcribing': 'Transcribing…',
  'awr.micDenied':
    "The microphone is blocked for this site. Allow it in the browser's site settings (the icon beside the address), then try again.",
  'awr.micMissing': 'No microphone was found on this device.',
  'awr.micBusy': 'The microphone is in use by another app.',
  'awr.micUnsupported': 'This browser cannot record audio on this page.',
  'awr.dictationFailed': 'Dictation did not work.',
  'awr.recordVoiceMessage': 'Record a voice message',
  'awr.voiceMessage': 'Voice message',
  'awr.recording': 'Recording {elapsed}',
  'awr.recordingDone': 'Attach the recording',
  'awr.recordingCancel': 'Discard the recording',
  'awr.recordingLimit': 'The recording reached its longest and was stopped; it is attached.',
  'awr.audioAttachment': 'Voice message {name}',
  'awr.transcriptOf': 'Transcript of {name}',
  'awr.transcriptNote':
    'What was said in your recording, as the speech-to-text model heard it. It may be misheard.',
  'awr.readAloud': 'Listen',
  'awr.readAloudPause': 'Pause',
  'awr.readAloudResume': 'Resume',
  'awr.readAloudStop': 'Stop reading',
  'awr.readAloudLoading': 'Preparing the audio…',
  'awr.readAloudCode': 'Here is a code block; it is not read out.',
  'awr.readAloudFailed': 'It could not be read aloud.',
} satisfies Record<string, Entry>

export type MessageKey = keyof typeof en

/** A locale's catalog: the same keys, a string where English has one, plural forms where it has those. */
export type Catalog = { [K in MessageKey]: (typeof en)[K] extends string ? string : PluralOf }

import type { Plural as PluralOf } from './types.ts'
