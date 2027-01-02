import type { Entry } from './types.ts'

/**
 * The source catalog: every string of the app, in English. Every other locale is a catalog of
 * exactly these keys (`Catalog`), loaded as a chunk of its own (`catalogs.ts`).
 *
 * - `{name}` is a placeholder; a translation keeps exactly the same placeholders.
 * - An object is a plural entry: one form per `Intl.PluralRules` category of the language
 *   (English: `one`, `other`); `{count}` is the number it is chosen by.
 * - The chat components' strings (`AgentLabels`) are not here: they are the package's own
 *   translation (`@dudko.dev/agent-web-ui/locales/<tag>`, `agent-labels.ts`). Only the empty
 *   chat's title (`chat.emptyTitle`) is the app's.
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
  'prov.cloudflareGateway':
    'Your Cloudflare AI Gateway: the models of many vendors through one address, with pictures and speech from Workers AI.',
  'prov.local':
    'Your own OpenAI-compatible servers - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, a gateway: one or several, for chat, pictures or speech. Usually no key; on this computer, nothing leaves it.',
  'prov.localName': 'Your server (OpenAI-compatible)',
  'srv.add': 'Add a server',
  'srv.edit': 'Edit',
  'srv.editTitle': 'Edit {server}',
  'srv.rowBlurb': 'Your own OpenAI-compatible server.',
  'srv.removeConfirm':
    'Remove {server}? Its address, key, extra headers, model list and its own voices are deleted from this device, and the voices made on it are deleted on the server where its API can.',
  'srv.name': 'Name',
  'srv.nameHint': 'What the app calls this server, for example “Ollama” or “Pictures”.',
  'srv.nameTaken': 'Another of your servers has this name.',
  'srv.addressHelp':
    'https:// works for any host. Plain http:// works only for localhost and 127.0.0.1: this page is served over https, and the browser blocks requests from it to any other plain-http address (mixed content).',
  'srv.keepSecret':
    'Leave empty to keep the stored value. It is kept only while the address stays the same.',
  'srv.headerName': 'Header name',
  'srv.headerValue': 'Value',
  'srv.headerAdd': 'Add a header',
  'srv.headerRemove': 'Remove this header',
  'prov.webllmName': 'Chat on this device',
  'prov.webllm':
    'A chat model in your browser, downloaded once from Hugging Face and GitHub: no key, and what you write to it stays on the device. Chat only - no pictures, web search or voice through it.',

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
  'key.baseUrl': 'Server address',
  'key.baseUrlHint': 'Its OpenAI-compatible address. Plain http only at localhost or 127.0.0.1.',
  'key.baseUrlHintApp': 'Its OpenAI-compatible address.',
  'key.plainHttp': 'Plain http: the key and the chat travel unencrypted over this network.',
  'key.apiKeyOptional': 'API key (optional)',
  'key.apiKeyOptionalHint': 'Only if the server asks for one. It is sent to this address only.',
  'key.window': 'Context window (tokens)',
  'key.windowHint':
    'Set it to the window the server was started with (the help below says how). Empty: what the server lists, else 4,096.',
  'key.tools': 'Tool calls',
  'key.toolsHint': 'If unsure, keep the first: it works with any model.',
  'key.images': 'Pictures',
  'key.imageModel': 'Image model (optional)',
  'key.imageModelHint':
    'The model on your server that makes images (POST /v1/images/generations). Empty: one whose name says so is found in its list.',
  'key.imageEdits': 'Reference images',
  'key.speechModel': 'Speech model (optional)',
  'key.speechModelHint':
    'The model your server reads aloud with (POST /v1/audio/speech), for example tts-1-hd. Empty: one whose name says so is found in its list.',
  'key.headers': 'Extra headers (optional)',
  'key.headersHint':
    'Sent to this server’s address only - for example CF-Access-Client-Id and CF-Access-Client-Secret for a gateway behind Cloudflare Access. Such a gateway must also allow this site’s origin in its CORS settings.',
  'cfg.address': 'Gateway address',
  'cfg.addressHint':
    'Your gateway’s address on your own domain, for example https://ai.example.com - with or without /compat.',
  'cfg.token': 'Gateway token (optional)',
  'cfg.tokenHint':
    'Only for an authenticated gateway: AI Gateway → your gateway → Settings → Authenticated Gateway → Create token. Sent as cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (optional)',
  'cfg.accessIdHint':
    'Only for a gateway behind Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (optional)',
  'cfg.accessSecretHint':
    'Shown once, when the service token is made. Fill in both Access fields, or neither.',
  'cfg.imageModel': 'Picture model (optional)',
  'cfg.imageModelHint':
    'A Workers AI model id, for example @cf/black-forest-labs/flux-1-schnell. The gateway’s list names no picture model, so a few known ones are offered anyway.',
  'cfg.help':
    'Use a gateway on your own domain (AI Gateway → your gateway → Domains) that allows {origin}. A browser cannot call gateway.ai.cloudflare.com: it does not let another site read its answers.',
  'cfg.docs': 'Cloudflare AI Gateway documentation',
  'region.international': 'International',
  'region.singapore': 'International (Singapore)',
  'region.china': 'China',
  'region.beijing': 'China (Beijing)',
  'opt.toolsPrompted': 'Through instructions (any model)',
  'opt.toolsNative': 'Native function calling',
  'opt.imagesNo': 'The models read text only',
  'opt.imagesYes': 'The models also read pictures',
  'opt.editsNo': 'From a description only',
  'opt.editsYes': 'Also from your images (/v1/images/edits)',
  'local.note':
    'To check the address, the app asks the server for its list of models. Then the address and the key are stored encrypted in this browser.',
  'local.test': 'Test connection',
  'local.testing': 'Testing…',
  'local.testOk': 'The server at {url} answers. Models: {count} - {models}',
  'local.testImages': 'Makes images: {models}',
  'local.help.title': 'How to start your server for this page',
  'local.help.intro':
    'The app calls the server straight from this page: nothing goes through anyone else. Start the server, let it accept this page ({origin}), then enter its address above.',
  'local.help.address': 'Address:',
  'local.help.allow': 'Let it accept this page:',
  'local.help.ollamaMac': 'macOS app: run this, then restart Ollama:',
  'local.help.ollamaLinux':
    'Linux service: run systemctl edit ollama.service, add this line under [Service], then systemctl daemon-reload and restart Ollama:',
  'local.help.lmstudioApp':
    'In the app: Developer → Server Settings → Enable CORS. Or start the server with:',
  'local.help.llamaNote':
    'It accepts every page unless it runs with --tools, --agent or MCP; newer builds listen on port 9931.',
  'local.help.window':
    'Set the context window to the one the server really uses (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge and Firefox may ask whether this site may reach devices on your network: allow it.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) does not let a website reach a server on your computer: use Chrome, Edge or Firefox.',
  'local.help.lan':
    'A server on another computer of your network (http://192.168…) is refused by browsers and by the app’s security policy: give it an https address.',
  'local.help.more': 'More in the app’s guide',

  // ── errors, in words ──
  'err.unauthorized':
    'The provider did not accept the key ({status}). Check that it was copied whole.',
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
  'err.localUnreachable':
    'Nothing answered at {url}. Check that the server is running on this address and port. In Safari a website cannot reach your computer: use Chrome, Edge or Firefox.',
  'err.localCors':
    'The server at {url} answered but refused this page (CORS). Let it accept {origin} - {fix} - and restart it.',
  'err.localBlocked':
    'The browser does not let this site reach {url}. Allow access to your network or this device in the site’s settings (next to the address bar), then try again.',
  'err.localUrlInvalid': 'This is not a server address. Enter one like http://localhost:11434/v1.',
  'err.localUrlScheme': 'Only http:// and https:// addresses can be used.',
  'err.localUrlInsecure':
    'Plain http works only at localhost or 127.0.0.1 (this computer): from an https page browsers refuse it elsewhere, and so does the app’s security policy. For a server on another computer use https.',
  'err.localUrlUserinfo':
    'Put no user name or password in the address: enter the key in its own field.',
  'err.localUrlQuery': 'Enter the address without ? or #.',
  'err.localUrlOutside':
    'The app did not send a request outside the server’s address ({base}): only that address gets the key.',
  'err.localImageElsewhere':
    'Your server answered with an image at another address. The app takes images only from the server itself.',
  'err.localHeader':
    'This header cannot be sent: {name}. Use a plain name (letters, digits, dashes) the browser allows, with a value on one line.',
  'err.localWindow': 'The context window is a number of tokens, from 2,048 up.',
  'err.localNoModels':
    'The server answers, but lists no model to use - no chat, image or speech model. Pull or load one on it first (for example ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access needs both the Client ID and the Client Secret. Fill in both, or leave both empty.',
  'err.cfHost':
    'A browser cannot call gateway.ai.cloudflare.com: it does not let {origin} read its answers (CORS). Use a gateway on your own domain (AI Gateway → your gateway → Domains).',
  'err.cfCors':
    'The gateway at {url} answered but refused this page (CORS). It must allow {origin}. Behind Cloudflare Access, check the Client ID and the Client Secret too.',
  'err.cfUnreachable':
    'Nothing answered at {url}. Check the gateway’s address and your connection.',
  'err.cfRefused':
    'The gateway refused access ({status}). Check the gateway token, and the Client ID and Client Secret of Cloudflare Access.',
  'err.cfUrlInvalid': 'This is not a gateway address. Enter one like https://ai.example.com.',
  'err.cfModel': 'The picture model is a Workers AI id, like @cf/black-forest-labs/flux-1-schnell.',
  'err.serverSaid': '{server} answered with an error ({status}): “{message}”',
  'err.localRun':
    'Your server did not answer. Check that it is still running and accepts this page (Settings → Providers).',
  'err.run':
    'The answer could not be finished. Try again; if it keeps happening, check the provider and its models in Settings.',
  'err.runContext':
    'This conversation is too long for {model} (its window is ~{window} tokens), even with the earlier part summarised. Start a new chat, or pick a model with a larger window.',
  'err.runContextNoSize':
    'This conversation is too long for the window of {model}, even with the earlier part summarised. Start a new chat, or pick a model with a larger window.',
  'err.runOverhead':
    "The agent's instructions and tools alone need about {tokens} tokens, more than the window of {model} holds. Pick a model with a larger window, or turn off some MCP servers and skills.",
  'err.runNoPlan':
    "{model} did not follow the agent's format: it wrote no plan the agent could read. Try again, or pick a stronger model.",
  'err.runCutOff':
    '{model} was cut off at {tokens} tokens before it finished its plan. Pick a stronger model, or one with a larger window.',
  'err.runCutAssumed':
    "{model} was cut off at {tokens} tokens before it finished its plan: its share of a {window}-token window, which the app assumed because {server} names none. If the server runs it with a larger window, set it in this model's fine settings.",
  'err.runNoAnswer': '{model} wrote no answer. Try again, or pick a stronger model.',
  'err.toolsRefused':
    '{server} refused tool calls for {model}. In Settings → Providers, set its tool calls to “Through instructions”, or pick another model.',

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
  'tiers.thinkingHint': 'A level picked in the chat wins.',
  'tiers.thinkingDevice': 'On this device: set by the model, not here.',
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
  'use.title': 'Models in use',
  'use.lead':
    'Only the models switched on here are used: Automatic picks from them, and only they are listed in the app. A group that is switched on also takes in the models the server adds to it.',
  'use.choose': 'Choose models',
  'use.needed': {
    one: '{server} lists {count} model. Choose which of them the app may use. Until then only the models you picked yourself are used.',
    other:
      '{server} lists {count} models. Choose which of them the app may use. Until then only the models you picked yourself are used.',
  },
  'use.noChat':
    'None of the models in use on {server} can chat. Choose which models the app may use.',
  'use.allUsed': {
    one: '{count} model is in use',
    other: 'All {count} models are in use',
  },
  'use.some': 'In use: {used} of {total}',
  'use.all': 'All',
  'use.none': 'None',
  'use.group': 'Use every model of {group}',
  'use.model': 'Use {model}',
  'use.other': 'No group',
  'use.count': '{used} of {total}',
  'use.named': 'Set in the server’s settings',
  'use.pinned': 'Always in use: for pictures and speech',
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
  'chat.voiceMessage': 'Voice message',
  'chat.notHere':
    'This chat is not on this device. Chats are kept in the browser they were made in: a link to one opens it only there.',
  'chats.stops': 'Answers are still being written. This stops them.',
  'chat.emptyLead':
    'Ask in any language. For exact answers, like sums, dates or tidying a list, I can run a small program.',
  'chat.try1': 'How many days are left until the end of the year?',
  'chat.try2': 'Sort this list and remove the duplicates: pear, apple, fig, apple, kiwi, pear',
  'chat.try3': 'Help me write a polite reply that declines an invitation',
  'chat.orchestrate': 'Run a task as a graph of agents',
  'chat.orchestrateHint': 'Describe the task for the graph of agents.',
  'chat.orchestrateExample':
    'Compare three programming languages for the backend:\n1. Collect information on the top languages by popularity\n2. Pick the top 3, and in parallel choose the criteria to judge a language by\n3. Score the chosen languages in parallel\n4. Run critics over the scores\n5. Assemble the result into a nice HTML table',
  'chat.settings': 'Settings',
  'chat.provider': 'Provider',
  'chat.auto': 'Auto',
  'chat.autoAcross': 'Auto across providers',
  'chat.autoAcrossShort': 'Auto · all',
  'chat.thinkingFallback': 'Default ({level} not available for these models)',
  'chat.fitDone':
    'Switched to {model} (window ~{window} tokens): the earlier conversation was summarised by {by} to fit.',
  'chat.fitTooLong':
    'Switched to {model} (window ~{window} tokens): even summarised by {by}, this conversation is too long for it. Start a new chat, or pick a model with a larger window.',
  'chat.fitNone':
    'This conversation is too long for {model} (window ~{window} tokens), and no connected model could summarise it. Start a new chat, or pick a model with a larger window.',
  'chat.runWindow': 'window ~{tokens}',
  'chat.runWindowCompacted': 'window ~{tokens} · compacted',
  'chat.fitOverhead':
    'The window of {model} (~{window} tokens) is too small for the assistant’s instructions and tools alone (about {tokens} tokens). Pick a model with a larger window.',
  'chat.fitOverheadDevice':
    'The window of {model} (~{window} tokens) is too small for the assistant’s instructions and tools on this device (about {tokens} tokens). Pick a model with a larger window.',
  'chat.noFileWritten': 'No file was written in this answer.',
  'chat.tooSmall': 'too small for this chat',
  'chat.noToolCalls': 'tools through instructions',
  'models.showAll': 'Show all models',
  'models.hideUnfit': 'Hide models that cannot run the agent',
  'models.hiddenNote':
    'Models that cannot run the agent are hidden: {count}. Switch this on to list them with the reason; you can still pick one.',
  'models.whyNotChat': 'not a chat model',
  'models.whyNoTools': 'no tool calling',
  'models.whyTooSmall': 'too small for the agent',
  'picker.title': 'Choose a model',
  'picker.open': 'Search all models…',
  'picker.search': 'Search models',
  'picker.pinned': 'Pinned',
  'picker.recent': 'Recent',
  'picker.pin': 'Pin {model}',
  'picker.unpin': 'Unpin {model}',
  'picker.none': 'No model matches “{query}”.',
  'picker.tools': 'tools',
  'picker.vision': 'vision',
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
  'pdf.scanSeen': 'Scan · pages the assistant sees: {shown} of {total}',
  'pdf.scanNoImages': 'Scan · this chat model cannot read pictures, so the assistant cannot see it',
  'pdf.mixedSeen': 'Scanned pages the assistant sees as pictures: {shown} of {pages}',
  'pdf.mixedNoImages': 'Scanned pages this chat model cannot read: {pages}',
  'pdf.scanReading': 'Reading the scan {name}: page {page} of {total}',
  'pdf.scanStop': 'Stop',
  'pdf.scanUnreadable': 'This PDF is a scan, and none of its pages could be read as a picture.',
  'pdf.scanProtected':
    'This PDF is password-protected or restricted, so its scanned pages cannot be read here. A copy saved without protection (for example, printed to PDF) can be.',
  'pdf.scanStopped': 'Stopped: nothing of {name} was attached.',
  'pdf.failed':
    'This PDF could not be read. It may be damaged, protected with a password, or too large.',
  'att.noImages':
    'The chat model cannot read images. Choose another model in Settings, or describe the picture in words.',
  'att.noFiles': 'The chat model cannot read this kind of file. Paste its text instead.',
  'img.title': 'Images',
  'img.lead':
    'The assistant can make pictures with an image model of a connected provider. Each picture is paid for with your key.',
  'img.leadOff':
    'The assistant can make pictures with an image model of a connected provider (each picture paid for with your key), of your own server, or on this device.',
  'img.leadServer':
    'The assistant makes pictures with an image model of your server, {server}. It runs there: no provider bills a key of yours for it.',
  'img.leadGateway':
    'The assistant makes pictures with a Workers AI image model through your Cloudflare AI Gateway. Cloudflare bills it to your account.',
  'img.leadDevice':
    'The assistant makes pictures with {model} on this device. It runs here: free, and offline once the model is downloaded.',
  'img.off': 'Off',
  'img.model': 'Image model',
  'img.auto': 'Automatic: {model}',
  'img.none':
    'None of the connected providers can make images here. Google AI, OpenAI, OpenRouter and Cloudflare AI Gateway can.',
  'img.noModel': 'This {provider} key lists no image model.',
  'img.pictures': 'When I ask for a picture',
  'img.picturesAsk': 'Ask me',
  'img.picturesGenerate': 'Always generate',
  'img.picturesDraw': 'Always draw',
  'img.picturesNote':
    'Ask me: once per chat, the assistant asks whether to generate an image (it uses this key’s image quota) or to draw it as SVG.',
  'img.picturesNoteServer':
    'Ask me: once per chat, the assistant asks whether to generate an image (your server makes it) or to draw it as SVG.',
  'img.picturesNoteGateway':
    'Ask me: once per chat, the assistant asks whether to generate an image (your gateway makes it, Cloudflare bills it) or to draw it as SVG.',
  'img.picturesNoteDevice':
    'Ask me: once per chat, the assistant asks whether to generate an image (made on this device, free) or to draw it as SVG.',
  'img.deviceNote':
    'Pictures are made by {model} on this device: the description is not sent anywhere, and it is free. A picture is 384 × 384 pixels and takes a few minutes; the chat shows how far it is, with Stop.',
  'img.deviceNoteCpu':
    'Pictures are made by {model} on this device: the description is not sent anywhere, and it is free. A picture is 512 × 512 pixels and takes a few minutes; the chat shows how far it is, with Stop.',
  'img.deviceNote512':
    'Pictures are made by {model} on this device: the description is not sent anywhere, and it is free. A picture is 512 × 512 pixels and takes a few minutes; the chat shows how far it is, with Stop.',
  'img.deviceNote1024':
    'Pictures are made by {model} on this device: the description is not sent anywhere, and it is free. A picture is 1024 × 1024 pixels and takes a few minutes; the chat shows how far it is, with Stop.',
  'img.deviceOffer':
    'Pictures can also be made on this device, with no provider and nothing sent: download {model} ({size}) below, then choose “{option}” above. It runs on the graphics chip and takes a few minutes a picture.',
  'img.deviceModel': 'Model on this device',
  'img.deviceOfferCpu':
    'Pictures can also be made on this device, with no provider and nothing sent: download {model} ({size}) below, then choose “{option}” above. It runs on the processor and takes a few minutes a picture.',
  'img.deviceAbsent':
    'Pictures are set to be made on this device, but {model} is not here - deleted, cleared by the browser, or this is another device. Download it below, or choose a provider: until then no pictures are made.',
  'img.deviceMaking': 'Making the picture on this device: {percent}%',
  'img.deviceLoading': 'Loading {model} on this device…',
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
  'voice.sttNone':
    'None of your providers turns speech into text here (Google, OpenAI, OpenRouter and Cloudflare AI Gateway do).',
  'voice.sttModel': 'Speech-to-text model',
  'voice.sttSound':
    'Sound goes to {provider} with your key, only when you use the microphone or attach a recording. What the microphone hears is not kept on this device.',
  'voice.sttCostOpenai': 'OpenAI bills by the minute of audio: about $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google bills the audio as input tokens of the model (about 25 a second); a free-tier key has a daily limit.',
  'voice.sttCostOpenrouter':
    "On this device the recording is turned into a WAV file; OpenRouter passes it to the chosen model's own provider, which is asked to write down only what was said. It is billed as that model's audio input, at the prices OpenRouter lists for it.",
  'voice.dictation': 'Dictation: the microphone in the message box',
  'voice.engine': 'Recognised by',
  'voice.engineProvider': '{provider}, with your key',
  'voice.engineGateway': 'Your Cloudflare AI Gateway',
  'voice.engineBrowser': "The browser's own speech service",
  'voice.engineBrowserNote':
    "With the browser's service your voice goes to the browser's maker - Google in Chrome, Apple in Safari - not to a provider you connected.",
  'voice.readTitle': 'Read aloud',
  'voice.read': 'A Listen button on each answer',
  'voice.readBy': 'Read by',
  'voice.readDevice': "This device's voices (free)",
  'voice.readDeviceNote':
    "Most of the browser's voices are on this device and work offline; an online one (marked) sends the text to the browser's maker.",
  'voice.online': 'online',
  'voice.readProvider': 'A voice of {provider}',
  'voice.readClone': 'Your voice on this device',
  'voice.readModel': 'A voice model on this device',
  'voice.cloneNote':
    '{voice} reads English on this device: nothing is sent. Other languages are read by the device’s voice below. The first piece takes a while.',
  'voice.modelNote':
    '{model} reads on this device in the voice chosen: nothing is sent, and it is free. A language it does not have is read by the device’s voice below. The first piece takes a while.',
  'voice.cloneOther':
    'Your voice on this device speaks English only: this was read by the device’s voice.',
  'voice.modelOther': '{model} does not speak this language: it was read by the device’s voice.',
  'voice.readSends':
    "The answer's text goes to {provider} with your key each time you press Listen.",
  'voice.readSendsServer':
    "The answer's text goes to your server, {provider}, each time you press Listen.",
  'voice.readSendsGateway':
    'The answer’s text goes through your Cloudflare AI Gateway each time you press Listen.',
  'voice.sttSoundGateway':
    'Sound goes through your Cloudflare AI Gateway, only when you use the microphone or attach a recording. What the microphone hears is not kept on this device.',
  'voice.sttCostCloudflare':
    'Workers AI bills by the minute of audio: about $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI bills by the text read: $0.015 (aura-1) or $0.030 (aura-2) per thousand characters.',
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
  'voice.ttsCostLocal': 'Free: your own server reads it.',
  'voice.readFallback':
    "Your server did not answer, so this answer is read with this device's voice.",
  'voice.readReplaced':
    '{provider} has no voice available now, so this answer is read with another voice.',
  'voice.readFailed': 'Reading aloud did not work: {reason}',
  'voice.notTranscript':
    'The model did not answer with a transcript of what was said: choose another speech-to-text model in Settings → Voice.',
  'voice.unreadable': 'This browser could not read the recording.',
  'voice.tooLong': 'The recording is longer than 5 minutes.',
  'voice.pendingStt':
    'Speech to text is set to {model}, which is not on this device yet: dictation and voice turn by turn are off until it is downloaded.',
  'voice.pendingRead':
    'Read aloud is set to {model}, which is not on this device yet: the device’s voices read until it is downloaded.',
  'voice.pendingSetup':
    '{model}, chosen in Settings → Voice, cannot run on this device: choose another model there.',
  'voice.pendingAction': 'Open Voice',
  'talk.title': 'Conversation',
  'talk.lead':
    'Talk hands free: the assistant listens, answers aloud and listens again. What is said stays in the chat as text. The sound is not stored.',
  'talk.on': 'Voice conversation',
  'talk.way': 'How to talk',
  'talk.wayLive': 'Google AI streaming',
  'talk.wayChain': 'Recognition and read aloud',
  'talk.price': 'About {price} a minute',
  'talk.priceUnder': 'Under {price} a minute',
  'talk.soundLive': 'Sound is streamed to Google AI with your key, and Google answers aloud.',
  'talk.soundSent': 'Sound is sent to {provider} with your key to be written down.',
  'talk.soundServer': 'Sound is sent to your server, {provider}, to be written down.',
  'talk.soundGateway': 'Sound goes through your Cloudflare AI Gateway to be written down.',
  'talk.soundHere': 'Speech is recognized on this device, and its sound is not sent anywhere.',
  'talk.readBy': '{provider} reads the answers aloud and gets their text.',
  'talk.readBrowser': 'Your browser’s voices read the answers aloud.',
  'talk.readHere': 'A voice model on this device reads the answers aloud.',
  'talk.none':
    'To talk here, connect Google AI or a provider that recognizes speech, or download a speech model.',
  'talk.name': 'Name of the assistant',
  'talk.nameHint': 'Call the assistant by it. Empty: no name.',
  'talk.silence': 'End after silence of',
  'talk.max': 'Longest conversation',
  'talk.minutes': '{count} min',
  'talk.strict': 'A spoken yes needs a number too',
  'talk.strictHint':
    'In a conversation you say yes and the number you hear; turn by turn, only a button allows it.',
  'talk.needsPress': 'Only a button allows this one: a spoken yes does not.',
  'talk.bargeIn': 'Interrupt the reading by voice',
  'talk.bargeInOff': 'Off',
  'talk.bargeInOffHint':
    'The microphone is closed while an answer is read. The stop button ends the reading.',
  'talk.bargeInAuto': 'Smart',
  'talk.bargeInAutoHint':
    'Keep talking for a second or two to stop the reading, then speak once it listens: what you say over the reading is not sent. A single short word may not stop it, and a voice barely louder than the speaker may not stop it at all. With some voices, such as this device’s own, your voice cannot be told from the reading, and the microphone stays closed. Where the reading comes back very late, as over many Bluetooth speakers, your voice does not stop it: use the stop button.',
  'talk.bargeInAlways': 'Always',
  'talk.bargeInAlwaysHint': 'With headphones. On a loudspeaker the assistant hears itself.',
  'talk.tasks': 'Several things at once',
  'talk.tasksHint':
    'Up to 3 tasks work in the background while you talk. Each asks before it changes something, and you can ask how it is going or stop it. Off: one thing at a time.',
  'talk.tasksHintOne':
    'Tasks work in the background while you talk, one at a time: the others wait their turn. Each asks before it changes something, and you can ask how it is going or stop it.',
  'talk.taskTokens': 'Token budget of the tasks',
  'talk.taskTokensHint':
    'For all tasks of one conversation together. When it is used up, you are asked whether to go on.',
  'talk.tokens': '{tokens} tokens',
  'talk.tokensNone': 'No limit',
  'talk.autopilot': 'Autopilot in conversations',
  'talk.autopilotHint':
    'Actions run without questions, also ones that cannot be undone. A warning is shown once.',
  'talk.consentTitle': 'Send the sound to {provider}?',
  'talk.consentKept':
    'The sound is not stored. What was said becomes ordinary messages of the chat.',
  'talk.consentAllow': 'Allow and start',
  'talk.autoTitle': 'Running on autopilot',
  'talk.autoSoon': 'It runs after the announcement unless you speak. Say “{stop}” to cancel.',
  'talk.autoIn': 'It runs in {seconds} s unless you speak. Say “{stop}” to cancel.',
  'talk.stop': 'Stop',
  'talk.errorKey': 'The {provider} key is missing or was refused. Check it under Providers.',
  'talk.errorOffline': 'You are offline. A conversation needs a connection.',
  'talk.errorStart': 'The conversation could not start.',
  'talk.modes':
    'Each voice mode is switched on by its own button under the message box. Here is what each one runs on.',
  'talk.change': 'Change',

  // ── settings ──
  'set.title': 'Settings',
  'set.back': 'Back to the chat',
  'set.closeConfirm': 'Close without saving? What you typed in the form will be lost.',
  'set.language': 'Language',
  'set.languageAuto': 'Automatic: {language}',
  'set.appearance': 'Appearance',
  'set.appearanceStandard': 'Standard',
  'set.appearanceGlass': 'Glass',
  'set.appearancePaper': 'Paper',
  'set.appearanceContrast': 'High contrast',
  'set.appearanceNote':
    'Glass turns solid by itself when your device asks for less transparency or more contrast.',
  'set.providers': 'Providers',
  'set.operator': 'Answers in the chat',
  'set.useForChat': 'Use for the chat',
  'set.connected': 'Connected',
  'set.connect': 'Connect',
  'set.recheck': 'Check the key',
  'set.replaceKey': 'Replace the key',
  'set.keyOk': 'The key works.',
  'set.remove': 'Remove the key',
  'set.removeConfirm': 'Remove the key for {provider} from this device?',
  'set.models': 'Models',
  'set.subagents': 'Helper agents',
  'set.subagentsLead':
    "The assistant may start helpers for parts of a task. They run on the same models, spend this chat's budget and ask before changes, just as the assistant does.",
  'set.tools': 'Tools',
  'set.toolsLead':
    'What the assistant can do by itself. Switch something off and it does not get it.',
  'set.runJs': 'Run JavaScript',
  'set.runJsLead': 'Exact arithmetic, dates and parsing. No network access.',
  'set.runSql': 'SQL tables',
  'set.runSqlLead': 'A database in memory for totals, grouping and ranking. It lasts for one task.',
  'set.workspace': 'Files',
  'set.workspaceLead':
    'The assistant reads your files and saves new ones. They are kept on this device. Turning it off deletes nothing.',
  'set.webFetch': 'Reading sites',
  'set.webFetchLead': 'The assistant opens pages and reads them.',
  'set.hosts': 'Site address',
  'set.hostsNote':
    '{wildcard} covers subdomains. In a browser, only sites that allow it can be read.',
  'set.hostsNoteAccess':
    '{wildcard} covers subdomains. Only sites that allow it, or where you have allowed the extension, can be read.',
  'set.hostsSecret': 'This looks like a password or a key.',
  'set.onlyAllowed': 'Only allowed',
  'set.anySite': 'Any',
  'set.anySiteWarn':
    'The assistant can then read any public site, and a page can hold text written to steer it.',
  'set.hostBad': 'Enter a site address such as en.wikipedia.org.',
  'set.hostDuplicate': '{host} is already on the list.',
  'set.hostsFull': 'The list is full. Remove a site to add another.',
  'set.hostLast': 'The last site stays on the list. To read no sites, switch reading off.',
  'set.hostsAsk': 'For a site that is not on the list, the assistant asks in the chat.',
  'set.siteFromChat': 'added from chat',
  'set.keyAdd': 'Add a key',
  'set.keyAddSite': 'Add a site with a key',
  'set.keySites': 'Sites with keys',
  'set.keyHeaders': 'Key added: {names}',
  'set.keyMissing': 'Key missing',
  'set.keyWrites': 'Can change data',
  'set.keyListed': 'The site appears in the allowed list by itself.',
  'set.keyHow': 'How to send it',
  'set.keyBearer': 'Bearer token',
  'set.keyCustom': 'Custom header',
  'set.keyToken': 'Token',
  'set.keySaved': 'Saved',
  'set.keyReplace': 'To replace it, type a new one.',
  'set.keyPrivate': 'The assistant does not see the key. It is sent only to {host}.',
  'set.keyPrivateSite': 'The assistant does not see the key. It is sent only to this site.',
  'set.keyCors': 'Only services that accept requests from a browser work here.',
  'set.keyCorsAccess':
    'For a service that does not accept requests from a browser, open its site in a tab and allow the extension there.',
  'set.keyMoreHeader': 'Add another header',
  'set.keyRemoveHeader': 'Remove header',
  'set.keyWrite': 'Allow changing data',
  'set.keyWriteNote':
    'Otherwise the assistant can only read. Changes are confirmed by the chat’s usual rules.',
  'set.keyDeleteSite': 'Delete site',
  'set.keyDelete': 'Delete key',
  'set.keyDeleteAsk': 'Delete {host}? Its key is deleted too.',
  'set.keyDeleteLast':
    '{host} is the only allowed site, so it stays on the list. Its key is deleted.',
  'set.keyBadHost': 'Enter one exact site address, such as api.example.com, without *.',
  'set.keyHasOne': '{host} already has a key.',
  'set.keyTooMany': 'No more than {max} sites can have keys.',
  'set.keyNoToken': 'Type the token.',
  'set.keyNoName': 'Type the header name.',
  'set.keyBadName': '{name} is not a header name.',
  'set.keyRefusedName': 'A browser does not let {name} be set.',
  'set.keyTwice': '{name} is named twice.',
  'set.keyNoValue': 'Type the header’s value.',
  'set.keyBadValue': 'A value is one line of Latin letters, digits and signs.',
  'set.keyManyHeaders': 'No more than {max} headers for one site.',
  'set.keyNotSaved': 'The key could not be saved.',
  'chat.siteBlocked':
    '{host} did not answer the browser. Only services that accept requests from a browser work here; the site may also be down.',
  'chat.siteBlockedAccess':
    '{host} did not answer. If it does not accept requests from a browser, open it in a tab and allow the extension there; the site may also be down.',
  'chat.siteBlockedWrite':
    'The change may still have been made: check on the site before trying again.',
  'set.siteListFull':
    'The list of sites is full, so {host} was not saved. The assistant can read it for now and asks again later.',
  'set.siteNotSaved':
    '{host} could not be added to the list of sites. The assistant can read it for now and asks again later.',
  'set.ask': 'Questions to you',
  'set.askLead': 'The assistant can check with you when it is missing something.',
  'set.approvals': 'Approvals',
  'set.approvalsLead': 'When to ask before an action. The same switch is in the chat.',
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
  'set.deleteHeld':
    'Not everything is deleted yet: your data is still in use. Close the other tabs and windows of the app, and the deletion finishes by itself.',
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
  'bk.part.settingsOver': 'Settings (those in the backup replace yours)',
  'bk.part.models': 'Model choices: {count}',
  'bk.part.skills': 'Skills: {count}',
  'bk.part.mcp': 'MCP servers: {count}',
  'bk.part.memory': 'Notes: {count}',
  'bk.part.lessons': 'Lessons: {count}',
  'bk.part.bad': 'This part did not pass the checks and is left out.',
  'bk.replaceSkills': 'Replace my skills of the same name: {names}',
  'bk.fl.lead': 'Made by the Flutter app. What this app does not have stays out:',
  'bk.fl.chatSource': 'Chats with an agent on a server, back as plain chats: {count}',
  'bk.fl.skillBuiltin': 'Skills named as a built-in skill here: {count}',
  'bk.fl.sse': 'MCP servers over the older HTTP+SSE transport: {count}',
  'bk.fl.deviceChat': 'The chat model on that device: download one here.',
  'bk.fl.backend': 'The agent server: it is not a provider here.',
  'bk.fl.look': 'Its look: this app keeps its own.',
  'bk.fl.server': "Your server's address comes back only with the keys.",
  'bk.fl.gateway': "The gateway's address comes back only with the keys.",
  'bk.fl.settings':
    "The Flutter app's own switches, its context window and rounds per step, the voice of that device and models typed by hand.",
  'bk.fl.keysLeft': 'Keys with no provider here, left out: {count}',
  'bk.unread': 'Left out, as a restore cannot take them: {count}',
  'bk.leftOut': 'Not in the file, as a restore would not take them ({count}): {names}',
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
  'bk.res.mcpAllow':
    'The restored MCP servers bring back “Always allow” for some of their tools ({count}). Check them in Settings, MCP servers.',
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
  'own.title': 'A voice of your own',
  'own.lead':
    'Answers can be read in a voice of your own: your server ({server}) makes it from a short clip of you, or uses a voice it already has. The clip goes to that server only, at {url}, and nowhere else.',
  'own.needServer': 'Connect “{server}” first (Settings → Providers) to add a voice of your own.',
  'own.how': 'How',
  'own.howVllm': 'Make it from a clip (vLLM-Omni)',
  'own.howChatterbox': 'Make it from a clip (Chatterbox TTS API)',
  'own.howNamed': 'A voice my server already has',
  'own.name': 'Name of the voice',
  'own.nameHint': 'Letters, digits, spaces, dots, dashes or underscores; up to 40.',
  'own.errTaken': 'You already have a voice of this name.',
  'own.consent': 'Use only your own voice, or one whose speaker has allowed you to copy it.',
  'own.chatHint': 'Or in the chat: attach an audio file and ask “make my voice from this”.',
  'own.madeRecord': 'Made voice {name} from your recording on {server}.',
  'own.record': 'Record',
  'own.stop': 'Stop',
  'own.pick': 'Choose an audio file',
  'own.clipHint': 'Up to {seconds} seconds, in a quiet place; 10 MB at most.',
  'own.clipReady': 'Clip ready ({size}). It is sent only when you make the voice.',
  'own.keep': 'Keep the clip on this device',
  'own.keepHint':
    'Off: the clip is gone once the voice is made. On: kept in this browser only (never in a backup), and deleted with the voice.',
  'own.create': 'Make the voice',
  'own.add': 'Add the voice',
  'own.created': 'The voice {name} is ready. Choose it under Voice above.',
  'own.createdNotKept': 'The voice {name} is ready, but this browser could not keep the clip.',
  'own.failed': 'The voice was not made. {reason}',
  'own.errName':
    'Give the voice a name: letters, digits, spaces, dots, dashes or underscores, up to 40.',
  'own.errClip': 'Record a clip or choose an audio file of up to 10 MB.',
  'own.micRefused': 'The microphone was not allowed.',
  'own.cloned': '{name} (cloned)',
  'own.onServer': '{name} (on your server)',
  'own.kept': 'clip kept here',
  'own.deleteAsk':
    'Delete {name}? Its clip is deleted here and your server is asked to delete the voice.',
  'own.deleted': '{name} is deleted, here and on your server.',
  'own.deletedNamed': '{name} is removed from this list; the voice stays on your server.',
  'own.deleteUnreached':
    '{name} is deleted here, but your server did not answer: the voice may still be on it.',
  'dv.title': 'Your voice on this device',
  'dv.lead':
    'Make a voice from a few seconds of your own clip and hear answers in it - made here, on the graphics chip, by Chatterbox. The clip is kept on this device to make the voice and is never sent anywhere. English only.',
  'dv.leadMany':
    'Make a voice from a few seconds of your own clip and hear answers in it - made here, on the graphics chip, by Chatterbox. The clip is kept on this device to make the voice and is never sent anywhere.',
  'dv.model': 'Model that makes the voice',
  'dv.clipReady': 'Clip ready ({size}). It stays on this device.',
  'dv.created': 'The voice {name} is ready. Choose “{option}” under Read aloud above.',
  'dv.notKept': 'The voice was not made: this browser could not keep the clip.',
  'dv.deleted': '{name} and its clip are deleted from this device.',
  'dv.deleteAsk': 'Delete {name} and its clip from this device?',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.delete': 'Delete',
  'common.dismiss': 'Dismiss',
  'common.working': 'Working…',
  'tune.title': 'Fine settings',
  'tune.openFor': 'Fine-tune {model}',
  'tune.lead':
    'Advanced. The app sets all of this by itself: change a field only when this model does not run well. Each field says what Auto gives.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Save',
  'tune.reset': 'Reset to Auto',
  'tune.resetAll': 'Reset all to Auto',
  'tune.errNumber': 'Type a whole number.',
  'tune.errRange': 'Use a number from {min} to {max}.',
  'tune.window': 'Context window (tokens)',
  'tune.windowNote':
    'How much the model reads at once. The conversation is fitted to it and compacted before it is full.',
  'tune.srcProvider': 'Auto: ~{tokens} (from the provider).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (assumed: the server names none). Set the window the server runs it with.',
  'tune.srcDevice': '{tokens} (on this device: set by the model, not here).',
  'tune.windowClamped':
    'The provider lists ~{tokens}: a larger window would be refused, so ~{tokens} is used.',
  'tune.thinking': 'Thinking',
  'tune.thinkingNote':
    'Thinking tokens are paid for as output: a higher level helps on hard tasks, costs more and takes longer.',
  'tune.thinkAutoOn': 'Auto: this model thinks by its own default.',
  'tune.thinkAutoOff': 'Auto: nothing is asked; the provider decides.',
  'tune.optOff': 'Off',
  'tune.optLow': 'Low',
  'tune.optMedium': 'Medium',
  'tune.optHigh': 'High',
  'tune.optBudget': 'A token budget',
  'tune.budget': 'Thinking budget (tokens)',
  'tune.budgetNote': 'Anthropic and Gemini take an exact budget; other providers think at High.',
  'tune.budgetTooBig': 'This budget does not fit (it must be under {tokens}): {high} is used.',
  'tune.cap': 'Output cap of one call (tokens)',
  'tune.capNote': 'The most one call may write. A long answer or file needs more.',
  'tune.capAuto':
    'Auto: about {answer} for an answer and {step} for a step (a share of the window).',
  'tune.capAutoThinks': "Auto: no cap while the model thinks - the provider's own limit applies.",
  'tune.capClamped': 'Above the window (~{tokens}): ~{tokens} is used.',
  'tune.tools': 'Tool calls',
  'tune.toolsNote':
    "Native: the model's own function calls. Through instructions: JSON in its text, which any model can write.",
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Advanced',
  'adv.lead':
    'How the agent works through an answer. Auto is what the app does by itself; change these only when you need to.',
  'adv.compaction': 'Compact long conversations',
  'adv.compactionNote':
    'Before the window is full, the earlier part is summarised. Off: a long chat stops once it no longer fits.',
  'adv.threshold': 'Compact at (% of the window)',
  'adv.thresholdAuto': 'Auto: {value}%. Lower compacts sooner, which costs a summary more often.',
  'adv.summariser': 'Who writes the summaries',
  'adv.summariserAuto': 'Auto: the model that writes the answers ({model}).',
  'adv.loopNote':
    'Limits of one answer. A run that reaches one stops at the next step and still answers.',
  'adv.maxPlanSteps': 'Steps in a plan',
  'adv.maxIterations': 'Steps run per answer',
  'adv.maxRevisions': 'Plan revisions per answer',
  'adv.maxToolCalls': 'Tool calls per answer',
  'adv.helpersPerRun': 'Other models asked per answer',
  'adv.stepTimeout': 'Time limit of a step (seconds)',
  'adv.maxTotalTokens': 'Token budget per answer',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'no limit',
  'device.title': 'Models on this device',
  'device.lead':
    'Models that run in this browser, on this device. Each is downloaded once - from Hugging Face, the chat models’ code from GitHub too - and then works offline as well.',
  'device.chatNote':
    'Runs on this device’s graphics chip (WebGPU). Smaller and slower than the cloud models, with a short memory of the chat. Chat only - no pictures, web search or voice through it.',
  'device.checking': 'Checking what this device can run…',
  'device.noWebgpu':
    'The models that need the graphics chip - the chat models and Whisper large v3 turbo - cannot run in this browser: it has no WebGPU. Recent Chrome and Edge, and Safari 26, have it. Nothing was downloaded. Speech to text and search by meaning, below, work without it.',
  'device.noAdapter':
    'The models that need the graphics chip - the chat models and Whisper large v3 turbo - cannot run here: this browser has WebGPU, but no graphics chip it may use (it may be switched off, or the chip is not supported). Nothing was downloaded. Speech to text and search by meaning, below, work without it.',
  'device.memoryUnknown':
    'This browser does not say how much memory this device has, so only the models that need at most {limit} of graphics memory are offered.',
  'device.size': 'Download {size} · needs {memory} of graphics memory',
  'device.bits': '{bits}-bit',
  'device.window1k': 'a short memory: 1,024 tokens',
  'device.math32': 'the build for graphics chips without 16-bit numbers',
  'device.noF16':
    'Not on this device: its graphics chip lacks the 16-bit numbers this build needs.',
  'device.tooBig': 'Too large for this device’s memory.',
  'device.window': 'context ~{window} tokens on this device',
  'device.windowTooSmall':
    'Not for chat: its window of ~{window} tokens is too small for the assistant’s instructions and tools (it needs {need}).',
  'device.windowMemory':
    'Not for chat on this device: its graphics memory holds a window of only ~{window} tokens for this model, and the assistant needs {need}.',
  'device.unknownRow':
    'Not offered here: this browser does not say whether the device has the memory for it.',
  'device.showAll': 'Show all models',
  'device.download': 'Download',
  'device.resume': 'Continue the download',
  'device.downloaded': 'On the device',
  'device.partial': 'Partly downloaded',
  'device.progress': 'Downloading and starting: {percent}%',
  'device.stop': 'Stop the download',
  'device.stopped':
    'Stopped. What was downloaded stays on the device: continuing fetches only the rest.',
  'device.failed': 'The model could not be started on this device.',
  'device.failedNetwork':
    'The download broke off (the connection, or the server). What was downloaded is kept: continuing fetches only the rest.',
  'device.failedGpu':
    'This device’s graphics chip could not run the model (too little memory, or not supported). Try a smaller one.',
  'device.ready': '{model} is ready: it answers on this device.',
  'device.kept': 'This browser keeps the model until you delete it.',
  'device.mayEvict':
    'This browser did not promise to keep it: when the device runs short of space it may delete the model - then download it here again.',
  'device.continue': 'Continue',
  'device.delete': 'Delete the model',
  'device.deleteConfirm':
    'Delete {model} from this device? Downloading it again fetches it all again.',
  'device.consentTitle': 'Download {model}?',
  'device.consentText':
    'About {size} will be downloaded from {hosts} (the model’s files and its library) and kept on this device, in this browser - on a metered connection it costs data. Once it is here, this model answers on the device: what you write to it is sent nowhere. The app still sends what you turned on - other providers’ models, your MCP servers, web search. Delete the model here at any time.',
  'device.consentRuntime':
    'The app also keeps its chat engine on this device ({size}), so the model keeps working offline after the app updates. It is deleted with the last model.',
  'device.consentLicence': 'By downloading it you accept the model’s licence:',
  'device.licenceLabel': 'Its licence:',
  'device.nonCommercial':
    'Not for commercial use: its licence allows research and evaluation only.',
  'device.commercialLimited':
    'Commercial use only for organisations under $10 million in annual revenue (its licence).',
  'device.licenceOnCard': 'read it on the model’s card',
  'device.consentOk': 'Download {size}',
  'device.remove': 'Remove, with its models',
  'device.removeConfirm':
    'Remove “Chat on this device” and delete every model downloaded to this device?',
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
  'mem.lessonSaved': 'Learned',
  'mem.lessonUpdated': 'Lesson updated',
  'mem.lessonForgotten': 'Lesson forgotten',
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
  'mem.err.forget': 'This could not be deleted. Try again.',
  'mem.err.lessonsFull': 'The lessons are full. Delete one to make room.',
  'mem.err.lessonChanged': 'This lesson has changed since: nothing was undone.',
  'ks.title': "The memory's index of your files and chats",
  'ks.lead':
    "The assistant can find things in your workspace's text files (notes, Markdown, CSV, JSON, HTML), in the text of PDFs you attached and in your past chats, without being told where they are. The index it searches lives on this device only and costs nothing: only what a search finds goes to the model that answers, like the rest of the chat. Files over {max} MB are left out.",
  'ks.scans':
    'A scanned PDF has no text, so it is not in this search: the assistant reads its pages as pictures in the chat you attached it to.',
  'ks.on': 'Search my files and chats',
  'ks.off':
    'Off: the assistant cannot search your files and chats, and the index is deleted from this device. Turn it on to build it again.',
  'ks.semTitle': 'Search by meaning',
  'ks.semLead':
    'Also finds what you mean, not only the words you type: “the invoice from the plumber” can find a note about “payment for the pipe repair”. It needs a connected provider that makes embeddings, or a model downloaded to this device, and it is off until you turn it on.',
  'ks.semOn': 'Search by meaning',
  'ks.semNoProvider':
    'None of your connected providers makes embeddings here (Google, OpenAI, OpenRouter and Qwen do). Connect one of them to turn this on; search by words works as it is.',
  'ks.semModel': 'Embedding model',
  'ks.semNoModel': '{provider} lists no embedding model for this key.',
  'ks.semNoAuto':
    'No model of {provider} is chosen automatically here (only a paid one made for many languages, with room for a long part, would be): choose one to turn this on.',
  'ks.semUnread':
    'The embedding models of {provider} could not be read just now: nothing is sent until they are. Search by words works as it is.',
  'ks.semOffProvider':
    'Search by meaning turned itself off: {provider}, which made the vectors, is no longer connected or can no longer make them. Nothing was sent to another provider, and the vectors were deleted. Turn it on again to choose who makes them.',
  'ks.semOffModel':
    'Search by meaning turned itself off: {model} is no longer in the list of models of {provider}. Nothing was sent to another model, and the vectors were deleted. Turn it on again to choose a model.',
  'ks.semOffUnsaved':
    'Search by meaning turned itself off: no provider was saved to make the vectors. Nothing was sent to another provider, and the vectors were deleted. Turn it on again to choose who makes them.',
  'ks.semOffDevice':
    'Search by meaning turned itself off: its model is not on this device - deleted, cleared by the browser, or this is another device (a backup does not carry it). Nothing was sent to a provider, and the vectors were deleted. Download the model again to turn it back on.',
  'od.title': 'On this device',
  'pick.model': 'Model',
  'pick.choose': 'Choose a model…',
  'pick.checking': 'Checking…',
  'pick.downloaded': 'Downloaded',
  'pick.download': 'Download · {size}',
  'pick.downloading': 'Downloading {percent}%',
  'pick.needsDownload': 'Needs download · {size}',
  'pick.unavailable': 'Not available on this device: {reason}',
  'pick.why.noWebgpu': 'no WebGPU',
  'pick.why.noF16': 'no shader-f16',
  'pick.why.memory': 'too little memory',
  'pick.why.memoryUnknown': 'the browser does not say its memory',
  'pick.why.unsupported': 'this browser cannot run it',
  'pick.why.notChat': 'not suitable for chat',
  'pick.redownload': 'Download again · {size}',
  'pick.needsNote':
    '{model} is no longer on this device (deleted, or cleared by the browser). Nothing else is used instead: download it again, or choose another.',
  'pick.manage': 'Manage downloads',
  'pick.keep': 'Keep the current choice',
  'pick.deviceLead':
    'Models on this device are free, and what they work on stays here. A model that is not downloaded yet shows its size, licence and source first, and is chosen once the download is done.',
  'od.unsupported': 'This browser cannot run models on the device.',
  'od.tooBig':
    'This model is too big for this device: the browser would close the tab while it runs. Choose a smaller one, or a provider.',
  'od.downloading': 'Downloading: {loaded} of {total}',
  'od.stop': 'Stop',
  'od.ready': 'Downloaded: {size} on this device.',
  'od.delete': 'Delete the downloaded model',
  'od.stopped':
    'Stopped. The files that arrived whole are kept: downloading again goes on from there.',
  'od.failed': 'The download did not finish. Nothing broken is kept - try again.',
  'od.consentAsk': 'Download {model} to this device?',
  'od.consentWhat':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here: your recordings and the text of your files and chats are not sent anywhere for it. What it makes goes on like anything you write: a transcript into your message, the passages a search finds to the chat’s model. Its runtime ({runtime}) comes from this site.',
  'od.consentImages':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here, on the graphics chip: the descriptions of your pictures are not sent anywhere for it, and it is free. It makes a square picture of 384 × 384 pixels in a few minutes. Its runtime ({runtime}) comes from this site. The picture it makes goes on like any picture: to the chat’s model, when it reads pictures.',
  'od.consentImagesCpu':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here, on the processor: the descriptions of your pictures are not sent anywhere for it, and it is free. It makes a square picture of 512 × 512 pixels in a few minutes. Its runtime ({runtime}) comes from this site. The picture it makes goes on like any picture: to the chat’s model, when it reads pictures.',
  'od.consentImages512':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here, on the graphics chip: the descriptions of your pictures are not sent anywhere for it, and it is free. It makes a square picture of 512 × 512 pixels in a few minutes. Its runtime ({runtime}) comes from this site. The picture it makes goes on like any picture: to the chat’s model, when it reads pictures.',
  'od.consentImages1024':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here, on the graphics chip: the descriptions of your pictures are not sent anywhere for it, and it is free. It makes a square picture of 1024 × 1024 pixels in a few minutes. Its runtime ({runtime}) comes from this site. The picture it makes goes on like any picture: to the chat’s model, when it reads pictures.',
  'od.consentSpeech':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here, on the graphics chip: your clip and the text it reads are not sent anywhere for it, and it is free. It speaks English only. Its runtime ({runtime}) comes from this site.',
  'od.consentSpeechMany':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here, on the graphics chip: your clip and the text it reads are not sent anywhere for it, and it is free. Its runtime ({runtime}) comes from this site.',
  'od.consentReader':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here: the text it reads is not sent anywhere for it, and it is free. Its runtime ({runtime}) comes from this site.',
  'od.license': 'Licence: {license}.',
  'od.imageLicence':
    '{license}: any lawful use, commercial too, but not the uses its Attachment A forbids - among them military use, harming minors, harassment, disinformation and discrimination.',
  'od.imageLicenceRail':
    '{license}: any lawful use, commercial too, but not the uses its Attachment A forbids - among them harming minors, harassment, disinformation and discrimination.',
  'od.imageLicenceGemma':
    '{license}; its text encoder, Gemma 2, under the Gemma Terms of Use: any lawful use, commercial too, but not the uses its Prohibited Use Policy forbids - among them harming minors, harassment, disinformation, impersonation and sexually explicit content.',
  'od.ttsLicence':
    '{license}: any lawful use, commercial too, but not the uses its Attachment A forbids - among them harming minors, disinformation, harassment, impersonating someone without their consent, and passing its speech off as not machine-made.',
  'od.heavy':
    'A big model for this device: on an iPhone, or a device with little memory, the browser may close the tab while it runs. Try it on something short first.',
  'od.download': 'Download ({size})',
  'od.start': 'Download the model ({size})…',
  'od.semNote':
    'The text of the indexed files and chats is turned into vectors by {model} on this device: nothing is sent to make them, and it is free. What a search finds still goes to the chat’s model, as with any provider. The first time it takes a while.',
  'od.semSwitchAsk':
    'Switch to {model} on this device? Your whole index is turned into vectors again by it - nothing is sent, but it takes a while - and the vectors made so far are deleted.',
  'od.semSwitch': 'Switch and make again',
  'od.first': 'Download the model first to turn this on.',
  'od.sttModel': 'Model on this device',
  'od.sttNote':
    'Your voice is turned into text by Whisper on this device: the recording is not sent, and it is free; the text then goes to the chat’s model like anything you type. Whisper is told the app’s language ({language}) and does not detect another: to dictate in another language, switch the app’s language ({where}) or choose a provider. Whisper base is quicker; Whisper small makes fewer mistakes (in Russian about half as many) but is three times the download and the work.',
  'od.sttMissing': 'the model is not on this device (download it in Settings → Voice)',
  'od.sttFailed': 'the model on this device could not run (the browser may be short of memory)',
  'od.sttTimeout': 'the model on this device took too long and was stopped',
  'od.sttAbsent':
    'Speech to text is set to run on this device, but {model} is not here - deleted, cleared by the browser, or this is another device. Download it below, or choose a provider: until then there is no speech to text.',
  'od.offline': 'It works offline: the model and its runtime are kept here.',
  'od.gpuOnly':
    '{model} runs on the graphics chip only (WebGPU), and this browser has none it may use: it is not offered here - on the processor it would be far too slow. Choose another model.',
  'od.gpuFirst':
    'It runs on the graphics chip (WebGPU), with a runtime of its own ({size}) from this site: downloaded with the first model that needs it, then kept with it.',
  'od.sttGpu':
    'Whisper large v3 turbo makes the fewest mistakes of the three; it runs on the graphics chip (WebGPU) and is the biggest download ({size}).',
  'od.englishOnly': 'English only',
  'od.languages': 'Languages: {list}',
  'od.languagesMany': 'About 100 languages',
  'od.attribution': 'Attribution: {text}',
  'od.f16Only':
    '{model} needs 16-bit math on the graphics chip (shader-f16), which this one does not have: it is not offered here. Choose another model.',
  'od.gpuMemoryUnsure':
    '{model} needs about {memory} of graphics memory, which this browser cannot check before the download: on a weaker graphics chip it may not start.',
  'od.sttNoteEnglish':
    'Your voice is turned into text by {model} on this device: the recording is not sent, and it is free; the text then goes to the chat’s model like anything you type. {model} understands English only: for another language, choose another model or a provider.',
  'od.sttNoteGiven':
    'Your voice is turned into text by {model} on this device: the recording is not sent, and it is free; the text then goes to the chat’s model like anything you type. {model} is told the app’s language ({language}) and does not detect another: to dictate in another language, switch the app’s language ({where}) or choose a provider.',
  'od.sttNoteAuto':
    'Your voice is turned into text by {model} on this device: the recording is not sent, and it is free; the text then goes to the chat’s model like anything you type. {model} finds the language by itself, among those its row lists.',
  'od.sttMore': 'Other models of speech to text',
  'od.ttsMore': 'Voice models on this device',
  'od.mayEvict':
    'The browser may remove it when the device runs short of space - and Safari, for a site not added to the Home Screen, after 7 days without a visit. It can be downloaded again.',
  'od.noSpace':
    'Not enough room: the browser leaves this site {free}, and the model needs {size}. Free some space, or choose a provider.',
  'od.deleteAskSearch':
    'Delete {model} ({size}) from this device? Search by meaning turns off and its vectors are deleted. You can download it again and turn it back on.',
  'od.deleteAskVoice':
    'Delete {model} ({size}) from this device? Speech to text on this device stops until you download it again - no provider takes over.',
  'od.deleteAskImages':
    'Delete {model} ({size}) from this device? Pictures on this device stop until you download it again - no provider takes over.',
  'od.deleteAskSpeech':
    'Delete {model} ({size}) from this device? Your voices on this device stop reading until you download it again; the device’s voice reads instead.',
  'od.deleteAskReader':
    'Delete {model} ({size}) from this device? It stops reading aloud until you download it again; the device’s voice reads instead.',
  'od.cloneFailed':
    'your voice on this device could not read it (the device may be short of memory)',
  'od.errMissing':
    'The voice message could not be transcribed: the model is not on this device (download it in Settings → Voice).',
  'od.errTimeout':
    'The voice message could not be transcribed: the model on this device took too long and was stopped.',
  'od.errFailed':
    'The voice message could not be transcribed: the model on this device could not run (the browser may be short of memory).',
  'ks.semSends':
    'On, the text of your indexed files and chats is sent to {provider} ({model}) with your key, a few parts at a time, and turned into vectors - lists of numbers that stand for the meaning. Each search sends its query too. The vectors stay on this device; a backup does not carry them (they are made again from the text). Off deletes them.',
  'ks.semSwitchAsk':
    'Switch to {provider} ({model})? The text of your whole index is sent to it again with your key, and the vectors made so far are deleted.',
  'ks.semSwitch': 'Switch and send again',
  'ks.semCost':
    'To send for what the index holds now: about {tokens} tokens, about {cost} at the provider’s list price.',
  'ks.semCostUnknown': 'To send for what the index holds now: about {tokens} tokens.',
  'ks.semProgress': 'Parts of the index with vectors: {embedded} of {chunks}.',
  'ks.semStarting': 'Starts when a chat is open.',
  'ks.semBuilding': 'Making vectors, a few parts at a time…',
  'ks.semWaiting': 'The provider’s per-minute limit was reached: trying again in a minute.',
  'ks.semDone': 'Ready: the whole index is searched by meaning too.',
  'ks.semPaused': 'Stopped: nothing is sent until you resume (or open the app again).',
  'ks.semFull':
    'The cap of {max} vectors is reached: the rest of the index is searched by words only.',
  'ks.semFailed': 'Stopped: {reason} Search by words works as before.',
  'ks.semFail.refused': 'the provider refused the key.',
  'ks.semFail.quota': 'the provider’s quota was reached.',
  'ks.semFail.noBalance': 'the account has no balance left.',
  'ks.semFail.notOffered': 'this model is not available to this key.',
  'ks.semFail.network': 'the provider did not answer.',
  'ks.semFail.unusable':
    'the model sent vectors that cannot be kept (another size than asked for, or than the ones kept): choose another embedding model.',
  'ks.semFail.failed': 'the provider’s answer could not be used.',
  'ks.semFail.deviceMissing': 'the model is not on this device any more.',
  'ks.semFail.deviceFailed':
    'the model on this device could not run (the browser may be short of memory).',
  'ks.semQueryFailed': 'The last search could not use meaning, so it searched by words only.',
  'ks.semSent': 'Sent from this page so far: {tokens} tokens.',
  'ks.semSentAbout': 'Sent from this page so far: about {tokens} tokens.',
  'ks.semStop': 'Stop',
  'ks.semResume': 'Resume',
  'ks.semRetry': 'Try again',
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
  'mcp.refresh': 'Refresh tools',
  'mcp.refreshHint':
    'Reads the server’s tools, skills and apps again over the same connection: no new sign-in, and a chat that is answering keeps the tools it has until it finishes. If the server cannot list them again, it is connected from scratch: its tools are gone for a moment, and a call made then may fail.',
  'mcp.remove': 'Remove',
  'mcp.removeConfirm': 'Remove {name} from this device, with its headers and sign-in?',
  'mcp.signIn': 'Sign in',
  'mcp.signOut': 'Sign out',
  'mcp.tools': 'Tools: {count}',
  'mcp.readOnly': 'read-only',
  'mcp.toolsNote':
    'Each tool follows the chat’s permission mode (now: {mode}) unless you give it a permission of its own. Its app’s calls follow the same mode. “Always ask” asks every time, even under Auto, apps included. Blocked: the assistant is not offered it, and its app’s calls are refused. A change applies from the next message.',
  'mcp.tool.appOnly': 'for the app only',
  'mcp.tool.destructive': 'may delete data',
  'mcp.tool.hasApp': 'has an interface',
  'mcp.tool.appOff': 'Its interface is not shown: apps are off for this server.',
  'mcp.perm.for': 'Permission for {name}',
  'mcp.perm.mode': 'By mode',
  'mcp.perm.allow': 'Always allow',
  'mcp.perm.ask': 'Always ask',
  'mcp.perm.deny': 'Block',
  'mcp.perm.warn':
    'This tool may delete or change data on the server. With “Always allow” it runs without asking, in every mode.',
  'mcp.perm.warnConfirm': 'Allow anyway',
  'mcp.perm.badName':
    'A permission cannot be kept for this tool’s name (too long, or with characters that cannot be stored), so it follows the mode.',
  'mcp.perm.full':
    'This server already has {max} permissions of its own. Set one back to “By mode” first.',
  'mcp.perm.notListed': 'The server does not list this tool now. Refresh its tools and try again.',
  'mcp.perm.shared':
    'Another tool of this server has the same name for the assistant: the stricter of their two permissions applies to both.',
  'mcp.perm.kept':
    'Tools the server does not list now that keep a permission: {count}. Their “Always ask” and “Block” apply again if it lists them; an “Always allow” goes with its tool.',
  'mcp.perm.forget': 'Forget them',
  'mcp.perm.custom': 'Custom',
  'mcp.perm.forGroup': 'Permission for every tool in “{group}”',
  'mcp.perm.forAll': 'Permission for every tool of {name}',
  'mcp.perm.warnMany':
    'Tools here that may delete or change data on the server: {count}. With “Always allow” they run without asking, in every mode.',
  'mcp.perm.batchFull':
    'A server keeps at most {max} permissions of its own, and this would make {count}. Nothing was changed: choose for a smaller group, or set some tools back to “By mode” first.',
  'mcp.perm.batchNotListed':
    'The server does not list some of these tools now. Nothing was changed: refresh its tools and try again.',
  'mcp.perm.batchBadName':
    'A permission cannot be kept for some of these tools’ names. Nothing was changed.',
  'mcp.groupsNote':
    'Each tool is in one group only, the first that fits: “For the app only”, “Changes or deletes data” (with an interface or not), “Interactive”, “Read-only”. So “Always allow” on “Interactive” or “Read-only” never covers a tool that writes. A group’s permission is set on each of its tools; a tool changed on its own makes the group “Custom”, and one the server adds later starts “By mode”.',
  'mcp.group.all': 'All tools',
  'mcp.group.app': 'For the app only',
  'mcp.group.write': 'Changes or deletes data',
  'mcp.group.interactive': 'Interactive',
  'mcp.group.read': 'Read-only',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Tools in this group',
  'mcp.group.shown': 'Matching: {shown} of {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Find a tool by name',
  'mcp.filterNote':
    'The filter only narrows the list: a group’s permission, and “All tools”, are still set on every tool of the group or of the server, shown or not.',
  'mcp.now.assistant': 'Now, for the assistant: {what}',
  'mcp.now.app': 'Now, for its app: {what}',
  'mcp.effect.runs': 'runs without asking',
  'mcp.effect.asks': 'asks you first',
  'mcp.effect.blocked': 'blocked',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Ask',
  'mcp.mode.askAll': 'Ask always',
  'mcp.mode.readOnly': 'Read only',
  'mcp.skills': 'Skills from this server',
  'mcp.skillsFor': 'Skills of the server {name}',
  'mcp.skillsNote':
    'Experimental. The server’s skills are offered to the assistant, and you are asked in the chat before the text of one reaches it. Turning this on connects again, with the newer protocol (2026-07-28) where the server has it.',
  'mcp.apps': 'Apps from this server',
  'mcp.appsFor': 'Apps of the server {name}',
  'mcp.appsNote':
    'A tool’s own interface, shown in the chat in a sandboxed frame on another site (agent-demo-apps.dudko.workers.dev): it cannot read this chat, your keys or your files. Its tools follow the permission you chose for tools: under Auto they run without asking, under Ask a change waits for your answer, under Read only it is refused. A permission you give one tool in the list below comes before the mode. Off by default.',
  'mcp.questionsNote':
    'During a tool call a server may ask you to fill in a form. Your answer goes to that server only: never to the assistant, and it is not kept.',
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
  'mcp.err.notSaved':
    'The browser did not save this: its storage for this site is full or not available. Nothing was changed.',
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
  // ── a page older than the data on the device (ui/OutdatedPage.tsx) ──
  'outdated.data':
    'Your data is still here, on this device. A newer version of the app has taken it over, and this older page cannot read it. Reload to get the newer version.',
  'outdated.still':
    'This is still the older version. Close the other tabs and windows of the app, make sure you are online, then reload.',
  'app.crashed': 'Something went wrong on this screen.',
  'app.resetChat': 'Reset this chat',
  'pwa.offline':
    'You are offline. The app opens without a network, but answers need a connection to the provider.',
  'dec.title': 'Decisions',
  'dec.lead':
    'A small, fast model answers the agent’s closed questions - does a message need a plan, is the work done - and leaves them to the chat’s model when it is not sure.',
  'dec.off': 'Off',
  'dec.sends':
    'Each question - your message, the plan, the results so far - goes to {provider} with your key.',
  'dec.sendsServer':
    'Each question goes to your server {provider}, which must return token probabilities (logprobs); one that does not is not used.',
  'dec.sendsDevice':
    'Answered on this device: nothing is sent. A small classifier - it answers only when it is sure.',
  'od.consentDecisions':
    '{size} from Hugging Face (huggingface.co), kept in this browser on this device. It runs here: what it reads is not sent anywhere for it. It answers the agent’s closed questions only when it is sure, and leaves the rest to the chat’s model. Its runtime ({runtime}) comes from this site.',
  'od.deleteAskDecisions':
    'Delete {model} ({size}) from this device? Decisions on this device stop until you download it again.',
  'self.chatModel': 'Chat model',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Skill: {name}',
  'self.connectMcp': 'Connect an MCP server',
  'self.connectMcpText':
    'Adds a server by its address. You type a key or sign in yourself, in the app.',
  'self.connectMcpNote': 'Connect only a server you trust: what it answers goes to the model.',
  'self.serverOff': 'Switch off an MCP server',
  'self.serverOffText': 'The server stays in the list; the assistant no longer gets its tools.',
  'self.server': 'Server',
  'self.connectProvider': 'Open the form to connect a provider',
  'self.connectProviderText': 'You type the key there yourself; the assistant never sees it.',
  'self.provider': 'Provider',
  'self.openSettings': 'Open a Settings page',
  'self.openSettingsText': 'Shows the page; it changes nothing by itself.',
  'self.page': 'Page',
  'self.toolsWhere':
    'You see each change before it is made. Set up on the MCP servers tab, under “App settings”.',
} satisfies Record<string, Entry>

export type MessageKey = keyof typeof en

/** A locale's catalog: the same keys, a string where English has one, plural forms where it has those. */
export type Catalog = { [K in MessageKey]: (typeof en)[K] extends string ? string : PluralOf }

import type { Plural as PluralOf } from './types.ts'
