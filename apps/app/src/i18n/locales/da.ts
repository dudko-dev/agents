import type { Catalog } from '../en.ts'

/** Dansk. Med "du", som i danske apps. */
const da: Catalog = {
  'onb.title': 'Din assistent, lige her i browseren',
  'onb.lead':
    'Forbind en modeludbyder med din egen API-nøgle. Nøglen krypteres og gemmes på denne enhed og sendes kun til den udbyder.',
  'onb.pick': 'Vælg en udbyder',
  'onb.more': 'Du kan forbinde flere udbydere senere under indstillinger.',
  'prov.google': 'Gemini-modeller. Der er en gratis plan.',
  'prov.anthropic': 'Claude-modeller.',
  'prov.openai': 'GPT-modeller.',
  'prov.openrouter': 'Én nøgle til modeller fra mange firmaer.',
  'prov.deepseek': 'DeepSeek-modeller.',
  'prov.qwen': 'Qwen-modeller fra Alibaba Cloud.',
  'prov.kimi': 'Kimi-modeller fra Moonshot AI.',
  'prov.cloudflareGateway':
    'Din Cloudflare AI Gateway: modeller fra mange udbydere bag én adresse, plus billeder og tale fra Workers AI.',
  'prov.local':
    'Dine egne OpenAI-kompatible servere - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, en gateway: én eller flere, til chat, billeder eller tale. Som regel uden nøgle; på denne computer forlader intet computeren.',
  'prov.localName': 'Din server (OpenAI-kompatibel)',
  'srv.add': 'Tilføj en server',
  'srv.edit': 'Rediger',
  'srv.editTitle': 'Rediger {server}',
  'srv.rowBlurb': 'Din egen OpenAI-kompatible server.',
  'srv.removeConfirm':
    'Fjern {server}? Adresse, nøgle, ekstra headere, modelliste og egne stemmer slettes fra denne enhed, og de stemmer, der er lavet på den, slettes på serveren, hvor dens API kan.',
  'srv.name': 'Navn',
  'srv.nameHint': 'Hvad appen kalder serveren, for eksempel “Ollama” eller “Billeder”.',
  'srv.nameTaken': 'En anden af dine servere har dette navn.',
  'srv.addressHelp':
    'https:// virker med enhver vært. Almindelig http:// virker kun med localhost og 127.0.0.1: denne side hentes over https, og browseren blokerer dens forespørgsler til enhver anden http-adresse (blandet indhold).',
  'srv.keepSecret':
    'Lad stå tomt for at beholde den gemte værdi. Den beholdes kun, så længe adressen er den samme.',
  'srv.headerName': 'Headernavn',
  'srv.headerValue': 'Værdi',
  'srv.headerAdd': 'Tilføj en header',
  'srv.headerRemove': 'Fjern denne header',
  'prov.webllmName': 'Chat på denne enhed',
  'prov.webllm':
    'En chatmodel i din browser, hentet én gang fra Hugging Face og GitHub: ingen nøgle, og det, du skriver til den, bliver på enheden. Kun chat - ingen billeder, websøgning eller stemme gennem den.',
  'key.title': 'Forbind {provider}',
  'key.apiKey': 'API-nøgle',
  'key.getKey': 'Hvor du får en nøgle',
  'key.show': 'Vis',
  'key.hide': 'Skjul',
  'key.connect': 'Forbind',
  'key.checking': 'Tjekker…',
  'key.back': 'Tilbage',
  'key.note':
    'For at tjekke nøglen beder appen udbyderen om listen over modeller. Derefter gemmes nøglen krypteret i denne browser.',
  'key.required': 'Udfyld dette felt.',
  'key.region': 'Region',
  'key.regionHint': 'En nøgle virker kun i den region, hvor den er oprettet.',
  'key.baseUrl': 'Serveradresse',
  'key.baseUrlHint':
    'Dens OpenAI-kompatible adresse. Almindelig http kun på localhost eller 127.0.0.1.',
  'key.baseUrlHintApp': 'Dens OpenAI-kompatible adresse.',
  'key.plainHttp': 'Almindelig http: nøglen og chatten sendes ukrypteret over dette netværk.',
  'key.apiKeyOptional': 'API-nøgle (valgfri)',
  'key.apiKeyOptionalHint': 'Kun hvis serveren beder om en. Den sendes kun til denne adresse.',
  'key.window': 'Kontekstvindue (tokens)',
  'key.windowHint':
    'Angiv det vindue, serveren blev startet med (hjælpen nedenfor viser hvordan). Tom: hvad serveren oplyser, ellers 4.096.',
  'key.tools': 'Værktøjskald',
  'key.toolsHint': 'Er du i tvivl, så behold den første: den virker med alle modeller.',
  'key.images': 'Billeder',
  'key.imageModel': 'Billedmodel (valgfrit)',
  'key.imageModelHint':
    'Modellen på din server, der laver billeder (POST /v1/images/generations). Tom: en, hvis navn siger det, findes i dens liste.',
  'key.imageEdits': 'Referencebilleder',
  'key.speechModel': 'Talemodel (valgfrit)',
  'key.speechModelHint':
    'Modellen, din server læser op med (POST /v1/audio/speech), for eksempel tts-1-hd. Tom: en, hvis navn siger det, findes i dens liste.',
  'key.headers': 'Ekstra headere (valgfrit)',
  'key.headersHint':
    'Sendes kun til denne servers adresse - for eksempel CF-Access-Client-Id og CF-Access-Client-Secret til en gateway bag Cloudflare Access. Sådan en gateway skal også tillade dette websteds oprindelse i sine CORS-indstillinger.',
  'cfg.address': 'Gatewayens adresse',
  'cfg.addressHint':
    'Din gateways adresse på dit eget domæne, for eksempel https://ai.example.com - med eller uden /compat.',
  'cfg.token': 'Gateway-token (valgfrit)',
  'cfg.tokenHint':
    'Kun til en gateway med godkendelse: AI Gateway → din gateway → Settings → Authenticated Gateway → Create token. Sendes som cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (valgfrit)',
  'cfg.accessIdHint':
    'Kun til en gateway bag Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (valgfrit)',
  'cfg.accessSecretHint':
    'Vises én gang, når tjenestetokenet oprettes. Udfyld begge Access-felter eller ingen af dem.',
  'cfg.imageModel': 'Billedmodel (valgfri)',
  'cfg.imageModelHint':
    'Id for en Workers AI-model, for eksempel @cf/black-forest-labs/flux-1-schnell. Gatewayens liste nævner ingen billedmodeller, så nogle få kendte tilbydes alligevel.',
  'cfg.help':
    'Brug en gateway på dit eget domæne (AI Gateway → din gateway → Domains), som tillader {origin}. En browser kan ikke kalde gateway.ai.cloudflare.com: den lader ikke et andet websted læse sine svar.',
  'cfg.docs': 'Dokumentation til Cloudflare AI Gateway',
  'region.international': 'International',
  'region.singapore': 'International (Singapore)',
  'region.china': 'Kina',
  'region.beijing': 'Kina (Beijing)',
  'opt.toolsPrompted': 'Via instruktioner (alle modeller)',
  'opt.toolsNative': 'Indbygget funktionskald',
  'opt.imagesNo': 'Modellerne læser kun tekst',
  'opt.imagesYes': 'Modellerne læser også billeder',
  'opt.editsNo': 'Kun ud fra en beskrivelse',
  'opt.editsYes': 'Også ud fra dine billeder (/v1/images/edits)',
  'local.note':
    'For at tjekke adressen beder appen serveren om dens liste over modeller. Derefter gemmes adressen og nøglen krypteret i denne browser.',
  'local.test': 'Test forbindelsen',
  'local.testing': 'Tester…',
  'local.testOk': 'Serveren på {url} svarer. Modeller: {count} - {models}',
  'local.testImages': 'Laver billeder: {models}',
  'local.help.title': 'Sådan starter du din server til denne side',
  'local.help.intro':
    'Appen kalder serveren direkte fra denne side: intet går gennem andre. Start serveren, lad den acceptere denne side ({origin}), og indtast derefter dens adresse ovenfor.',
  'local.help.address': 'Adresse:',
  'local.help.allow': 'Lad den acceptere denne side:',
  'local.help.ollamaMac': 'macOS-appen: kør dette, og genstart så Ollama:',
  'local.help.ollamaLinux':
    'Linux-tjeneste: kør systemctl edit ollama.service, tilføj denne linje under [Service], kør så systemctl daemon-reload og genstart Ollama:',
  'local.help.lmstudioApp':
    'I appen: Developer → Server Settings → Enable CORS. Eller start serveren med:',
  'local.help.llamaNote':
    'Den accepterer alle sider, medmindre den kører med --tools, --agent eller MCP; nyere versioner lytter på port 9931.',
  'local.help.window':
    'Angiv det kontekstvindue, serveren faktisk bruger (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge og Firefox kan spørge, om dette websted må nå enheder på dit netværk: tillad det.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) lader ikke et websted nå en server på din computer: brug Chrome, Edge eller Firefox.',
  'local.help.lan':
    'En server på en anden computer på dit netværk (http://192.168…) afvises af browsere og af appens sikkerhedspolitik: giv den en https-adresse.',
  'local.help.more': 'Mere i appens vejledning',
  'err.unauthorized': 'Udbyderen godtog ikke nøglen ({status}). Tjek, at den er kopieret helt.',
  'err.forbidden': 'Nøglen har ikke adgang til dette (403). Tjek dens tilladelser.',
  'err.rateLimited':
    'Udbyderen afviser lige nu (429): for mange forespørgsler, eller kvoten er brugt op.',
  'err.noBalance':
    'Udbyderen afviste: kontoens saldo er brugt op ({status}). Fyld den op hos udbyderen, og prøv igen.',
  'err.contentFilter':
    'Udbyderens indholdsfilter afviste denne forespørgsel ({status}). Formulér den anderledes, og prøv igen.',
  'err.notFound': 'Udbyderen kender ikke denne adresse (404).',
  'err.server': 'Udbyderen svarede med en fejl ({status}). Prøv igen om lidt.',
  'err.network':
    'Udbyderen kunne ikke nås. Tjek forbindelsen; en browserudvidelse kan også blokere forespørgslen.',
  'err.offline': 'Du er offline. Opret forbindelse, og prøv igen.',
  'err.noModels': 'Nøglen virker, men udbyderen har ingen chatmodel, der kan kalde værktøjer.',
  'err.badResponse': 'Udbyderen svarede anderledes, end appen forventede.',
  'err.invalidCredential':
    'Nogle af oplysningerne har ikke den form, udbyderen bruger. Tjek dem, og prøv igen.',
  'err.localUnreachable':
    'Intet svarede på {url}. Tjek, at serveren kører på denne adresse og port. I Safari kan et websted ikke nå din computer: brug Chrome, Edge eller Firefox.',
  'err.localCors':
    'Serveren på {url} svarede, men afviste denne side (CORS). Lad den acceptere {origin} - {fix} - og genstart den.',
  'err.localBlocked':
    'Browseren lader ikke dette websted nå {url}. Tillad adgang til dit netværk eller denne enhed i webstedets indstillinger (ved adresselinjen), og prøv igen.',
  'err.localUrlInvalid': 'Det er ikke en serveradresse. Indtast fx http://localhost:11434/v1.',
  'err.localUrlScheme': 'Kun http://- og https://-adresser kan bruges.',
  'err.localUrlInsecure':
    'Almindelig http virker kun på localhost eller 127.0.0.1 (denne computer): andre steder afviser browsere det fra en https-side, og det gør appens sikkerhedspolitik også. Brug https til en server på en anden computer.',
  'err.localUrlUserinfo':
    'Sæt ikke brugernavn eller adgangskode i adressen: indtast nøglen i dens eget felt.',
  'err.localUrlQuery': 'Indtast adressen uden ? eller #.',
  'err.localUrlOutside':
    'Appen sendte ingen forespørgsel uden for serverens adresse ({base}): kun den adresse får nøglen.',
  'err.localImageElsewhere':
    'Din server svarede med et billede på en anden adresse. Appen henter kun billeder fra selve serveren.',
  'err.localWindow': 'Kontekstvinduet er et antal tokens, fra 2.048 og op.',
  'err.localNoModels':
    'Serveren svarer, men viser ingen brugbar model - hverken til chat, billeder eller tale. Indlæs en først (for eksempel ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access kræver både Client ID og Client Secret. Udfyld begge, eller lad begge stå tomme.',
  'err.cfHost':
    'En browser kan ikke kalde gateway.ai.cloudflare.com: den lader ikke {origin} læse sine svar (CORS). Brug en gateway på dit eget domæne (AI Gateway → din gateway → Domains).',
  'err.cfCors':
    'Gatewayen på {url} svarede, men afviste denne side (CORS). Den skal tillade {origin}. Er den bag Cloudflare Access, så tjek også Client ID og Client Secret.',
  'err.cfUnreachable': 'Intet svarede på {url}. Tjek gatewayens adresse og din forbindelse.',
  'err.cfRefused':
    'Gatewayen nægtede adgang ({status}). Tjek gateway-tokenet samt Client ID og Client Secret til Cloudflare Access.',
  'err.cfUrlInvalid': 'Det er ikke adressen på en gateway. Skriv en som https://ai.example.com.',
  'err.cfModel':
    'Billedmodellen er et Workers AI-id, for eksempel @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Denne header kan ikke sendes: {name}. Brug et enkelt navn (bogstaver, tal, bindestreger), som browseren tillader, med en værdi på én linje.',
  'err.serverSaid': '{server} svarede med en fejl ({status}): “{message}”',
  'err.localRun':
    'Din server svarede ikke. Tjek, at den stadig kører og accepterer denne side (Indstillinger → Udbydere).',
  'err.run':
    'Svaret kunne ikke gøres færdigt. Prøv igen; sker det igen, så tjek udbyderen og dens modeller under Indstillinger.',
  'err.runContext':
    'Denne samtale er for lang til {model} (dens vindue er ~{window} tokens), selv med den tidligere del opsummeret. Start en ny chat, eller vælg en model med et større vindue.',
  'err.runContextNoSize':
    'Denne samtale er for lang til vinduet i {model}, selv med den tidligere del opsummeret. Start en ny chat, eller vælg en model med et større vindue.',
  'err.runOverhead':
    'Agentens instruktioner og værktøjer alene kræver omkring {tokens} tokens, mere end vinduet i {model} kan rumme. Vælg en model med et større vindue, eller slå nogle MCP-servere og færdigheder fra.',
  'err.runNoPlan':
    '{model} fulgte ikke agentens format: den skrev ingen plan, agenten kunne læse. Prøv igen, eller vælg en stærkere model.',
  'err.runCutOff':
    '{model} blev afbrudt ved {tokens} tokens, før den var færdig med sin plan. Vælg en stærkere model eller en med et større vindue.',
  'err.runCutAssumed':
    '{model} blev afbrudt ved {tokens} tokens, før planen var færdig: dens andel af et vindue på {window} tokens, som appen antog, fordi {server} ikke angiver noget. Kører serveren den med et større vindue, så angiv det i finindstillingerne for denne model.',
  'err.runNoAnswer': '{model} skrev intet svar. Prøv igen, eller vælg en stærkere model.',
  'err.toolsRefused':
    '{server} afviste værktøjskald for {model}. Under Indstillinger → Udbydere skal du sætte værktøjskald til “Via instruktioner” eller vælge en anden model.',
  'tiers.title': 'Modeller',
  'tiers.providerTitle': 'Modeller fra {provider}',
  'tiers.lead': 'Valgt til dig blandt det, {provider} tilbyder. Du kan skifte hver af dem.',
  'tiers.leadAll':
    'Valgt til dig blandt det, dine udbydere tilbyder. Hver rolle kan være en hvilken som helst model fra en hvilken som helst af dem.',
  'tiers.providerLead':
    'Den model, {provider} giver hver rolle. Vælg en af dens modeller for at bruge den til rollen.',
  'tiers.allRoles': 'Roller på tværs af alle udbydere',
  'tiers.smart': 'Klog',
  'tiers.smartHint': 'Planlægger arbejdet og skriver svaret.',
  'tiers.medium': 'Afbalanceret',
  'tiers.mediumHint': 'Laver det meste af arbejdet.',
  'tiers.cheap': 'Hurtig',
  'tiers.single':
    'Chatten bruger {model} til alt. Disse tre gælder igen, når du vælger “Automatisk” i chatten.',
  'tiers.cheapHint': 'Enkle trin til den laveste pris.',
  'tiers.thinkingHint': 'Valget i selve chatten går forud.',
  'tiers.thinkingDevice': 'På denne enhed: bestemt af modellen, ikke her.',
  'tiers.acrossHint':
    'Hver rolle vælges blandt alle dine udbydere: den stærkeste til “Klog”, den bedste pris for kvaliteten til “Afbalanceret”, den billigste til “Hurtig”. Hvert kald går til sin egen udbyder med dens egen nøgle.',
  'tiers.fallback':
    'Dit valg, {model} ({provider}), er ikke tilgængeligt nu, så rollen bruger “Automatisk”.',
  'tiers.inUse': 'I brug',
  'tiers.inUseHere': 'I brug',
  'tiers.inUseElsewhere': 'I brug: {model} · {provider}',
  'tiers.auto': 'Automatisk',
  'tiers.chooseHere': 'Vælg en model…',
  'tiers.window': '{tokens} tokens kontekst',
  'tiers.count': { one: '{count} egnet model', other: '{count} egnede modeller' },
  'tiers.reused':
    'Denne udbyder har færre end tre egnede modeller, så én model har mere end én rolle.',
  'tiers.updated': 'Liste fra {date}',
  'tiers.refresh': 'Opdater listen',
  'tiers.continue': 'Begynd at chatte',
  'use.title': 'Modeller i brug',
  'use.lead':
    'Kun de modeller, der er slået til her, bruges: “Automatisk” vælger blandt dem, og kun de vises i appen. En gruppe, der er slået til, får også de modeller med, som serveren føjer til den.',
  'use.choose': 'Vælg modeller',
  'use.needed': {
    one: '{server} tilbyder {count} model. Vælg, hvilke appen må bruge. Indtil da bruges kun de modeller, du selv har valgt.',
    other:
      '{server} tilbyder {count} modeller. Vælg, hvilke appen må bruge. Indtil da bruges kun de modeller, du selv har valgt.',
  },
  'use.noChat':
    'Ingen af de modeller, der er i brug på {server}, kan chatte. Vælg, hvilke modeller appen må bruge.',
  'use.allUsed': {
    one: '{count} model er i brug',
    other: 'Alle {count} modeller er i brug',
  },
  'use.some': 'I brug: {used} af {total}',
  'use.all': 'Alle',
  'use.none': 'Ingen',
  'use.group': 'Brug alle modeller i {group}',
  'use.model': 'Brug {model}',
  'use.other': 'Uden gruppe',
  'use.count': '{used} af {total}',
  'use.named': 'Angivet i serverens indstillinger',
  'use.pinned': 'Altid i brug: til billeder og tale',
  'unavail.message': '{model} ({tier}) er ikke tilgængelig med denne nøgle.',
  'unavail.noBalance': '{model} ({tier}): saldoen på {provider}-kontoen er brugt op.',
  'unavail.refused': '{model} ({tier}): {provider} accepterede ikke nøglen.',
  'unavail.action': 'Vælg en anden model',
  'reason.newest': 'nyeste {family}',
  'reason.newestPreview': 'nyeste {family}, en prøveversion',
  'reason.cheapest': 'billigste blandt dem, der bruger værktøjer',
  'reason.priciest': 'dyreste, så nok den mest kompetente',
  'reason.middle': 'prismæssigt mellem de to andre',
  'reason.nearest': 'den nærmeste af dem, der er tilbage',
  'reason.reused': 'den samme som "{tier}"',
  'reason.only': 'den eneste egnede model',
  'reason.override': 'dit valg',
  'reason.across': '{reason}, den bedste blandt dine udbydere til denne rolle',
  'chat.emptyTitle': 'Hvad kan jeg hjælpe med?',
  'chat.voiceMessage': 'Talebesked',
  'chat.notHere':
    'Denne chat findes ikke på denne enhed. Chats gemmes i den browser, de blev oprettet i: et link til en chat åbner den kun dér.',
  'chats.stops': 'Der skrives stadig svar. Det stopper dem.',
  'chat.emptyLead':
    'Spørg på et hvilket som helst sprog. Til præcise svar – summer, datoer, at rydde op i en liste – kan jeg køre et lille program.',
  'chat.try1': 'Hvor mange dage er der tilbage af året?',
  'chat.try2': 'Sortér listen, og fjern dubletterne: pære, æble, figen, æble, kiwi, pære',
  'chat.try3': 'Hjælp mig med at skrive et høfligt afslag på en invitation',
  'chat.orchestrate': 'Kør en opgave som en graf af agenter',
  'chat.orchestrateHint': 'Beskriv opgaven for grafen af agenter.',
  'chat.orchestrateExample':
    'Sammenlign tre programmeringssprog til backend:\n1. Indsaml information om de mest populære sprog\n2. Vælg top 3, og vælg samtidig kriterierne et sprog skal bedømmes på\n3. Bedøm de valgte sprog parallelt\n4. Lad kritikere gennemgå bedømmelserne\n5. Saml resultatet i en flot HTML-tabel',
  'chat.settings': 'Indstillinger',
  'chat.provider': 'Udbyder',
  'chat.auto': 'Automatisk',
  'chat.autoAcross': 'Automatisk på tværs af udbydere',
  'chat.autoAcrossShort': 'Automatisk · alle',
  'chat.thinkingFallback': 'Standard ({level} er ikke tilgængelig for disse modeller)',
  'chat.fitDone':
    'Skiftet til {model} (vindue ~{window} tokens): den tidligere samtale blev opsummeret af {by}, så den passer.',
  'chat.fitTooLong':
    'Skiftet til {model} (vindue ~{window} tokens): selv opsummeret af {by} er samtalen for lang til den. Start en ny chat, eller vælg en model med et større vindue.',
  'chat.fitNone':
    'Denne samtale er for lang til {model} (vindue ~{window} tokens), og ingen tilsluttet model kunne opsummere den. Start en ny chat, eller vælg en model med et større vindue.',
  'chat.runWindow': 'vindue ~{tokens}',
  'chat.runWindowCompacted': 'vindue ~{tokens} · komprimeret',
  'chat.fitOverhead':
    'Vinduet for {model} (~{window} tokens) er for lille alene til assistentens instruktioner og værktøjer (omkring {tokens} tokens). Vælg en model med et større vindue.',
  'chat.fitOverheadDevice':
    'Vinduet for {model} (~{window} tokens) er for lille til assistentens instruktioner og værktøjer på denne enhed (omkring {tokens} tokens). Vælg en model med et større vindue.',
  'chat.noFileWritten': 'Der blev ikke skrevet nogen fil i dette svar.',
  'chat.tooSmall': 'for lille til denne chat',
  'chat.noToolCalls': 'værktøjer via instruktioner',
  'models.showAll': 'Vis alle modeller',
  'models.hideUnfit': 'Skjul modeller, der ikke kan køre agenten',
  'models.hiddenNote':
    'Skjulte modeller, der ikke kan køre agenten: {count}. Slå til for at se dem med årsagen; du kan stadig vælge en.',
  'models.whyNotChat': 'ikke en chatmodel',
  'models.whyNoTools': 'ingen værktøjskald',
  'models.whyTooSmall': 'for lille til agenten',
  'picker.title': 'Vælg en model',
  'picker.open': 'Søg i alle modeller…',
  'picker.search': 'Søg efter modeller',
  'picker.pinned': 'Fastgjorte',
  'picker.recent': 'Seneste',
  'picker.pin': 'Fastgør {model}',
  'picker.unpin': 'Frigør {model}',
  'picker.none': 'Ingen model matcher “{query}”.',
  'picker.tools': 'værktøjer',
  'picker.vision': 'billeder',
  'chat.allModels': 'Alle modeller…',
  'files.add': 'Tilføj filer',
  'files.downloadAll': 'Hent alle (.zip)',
  'files.clear': 'Slet alle filer',
  'files.clearConfirm': 'Slet alle filer fra denne enhed? Det kan ikke fortrydes.',
  'files.note': 'Filerne bliver i denne browser. Assistenten kan læse dem og skrive nye.',
  'files.tooLarge': '{name} er større end {mb} MB, så den blev ikke tilføjet.',
  'files.tooManyPixels': '{name} har mere end {mp} megapixel, så det blev ikke tilføjet.',
  'files.originalNotKept':
    '{name} er større end {mb} MB, så kun teksten blev gemt på denne enhed - originalen blev ikke gemt.',
  'files.quota': 'Denne browser har ikke mere plads til {name}. Slet nogle filer, og prøv igen.',
  'files.failed': '{name} kunne ikke gemmes.',
  'files.zipTooLarge':
    'Filerne fylder tilsammen mere end {mb} MB: det er for meget til ét arkiv i denne browser. Hent dem én ad gangen.',
  'files.zipFailed': 'Arkivet kunne ikke oprettes.',
  'pdf.scanSeen': 'Scanning · sider, assistenten ser: {shown} af {total}',
  'pdf.scanNoImages':
    'Scanning · denne chatmodel kan ikke læse billeder, så assistenten kan ikke se den',
  'pdf.mixedSeen': 'Scannede sider, assistenten ser som billeder: {shown} af {pages}',
  'pdf.mixedNoImages': 'Scannede sider, denne chatmodel ikke kan læse: {pages}',
  'pdf.scanReading': 'Læser scanningen {name}: side {page} af {total}',
  'pdf.scanStop': 'Stop',
  'pdf.scanUnreadable':
    'Denne PDF er en scanning, og ingen af dens sider kunne læses som et billede.',
  'pdf.scanProtected':
    'Denne PDF er beskyttet med adgangskode eller begrænset, så dens scannede sider kan ikke læses her. En kopi gemt uden beskyttelse (for eksempel udskrevet til PDF) kan læses.',
  'pdf.scanStopped': 'Stoppet: intet af {name} blev vedhæftet.',
  'pdf.failed':
    'Denne PDF kunne ikke læses. Den kan være beskadiget, beskyttet med adgangskode eller for stor.',
  'att.noImages':
    'Chatmodellen kan ikke læse billeder. Vælg en anden model i Indstillinger, eller beskriv billedet med ord.',
  'att.noFiles': 'Chatmodellen kan ikke læse denne slags fil. Indsæt teksten i stedet.',
  'img.title': 'Billeder',
  'img.lead':
    'Assistenten kan lave billeder med en billedmodel fra en tilsluttet udbyder. Hvert billede betales med din nøgle.',
  'img.leadOff':
    'Assistenten kan lave billeder med en billedmodel fra en tilsluttet udbyder (hvert billede betales med din nøgle), fra din egen server eller på denne enhed.',
  'img.leadServer':
    'Assistenten laver billeder med en billedmodel på din server, {server}. Den kører der: ingen udbyder opkræver noget via din nøgle.',
  'img.leadGateway':
    'Assistenten laver billeder med en billedmodel fra Workers AI via din Cloudflare AI Gateway. Cloudflare opkræver det på din konto.',
  'img.leadDevice':
    'Assistenten laver billeder med {model} på denne enhed. Den kører her: gratis og offline, når modellen er hentet.',
  'img.off': 'Fra',
  'img.model': 'Billedmodel',
  'img.auto': 'Automatisk: {model}',
  'img.none':
    'Ingen af de tilsluttede udbydere kan lave billeder her. Google AI, OpenAI, OpenRouter og Cloudflare AI Gateway kan.',
  'img.noModel': 'Denne {provider}-nøgle har ingen billedmodel.',
  'img.pictures': 'Når jeg beder om et billede',
  'img.picturesAsk': 'Spørg mig',
  'img.picturesGenerate': 'Generer altid',
  'img.picturesDraw': 'Tegn altid',
  'img.picturesNote':
    '»Spørg mig«: én gang pr. chat spørger assistenten, om den skal generere et billede (det bruger denne nøgles billedkvote) eller tegne det som SVG.',
  'img.picturesNoteServer':
    '»Spørg mig«: én gang pr. chat spørger assistenten, om den skal generere et billede (din server laver det) eller tegne det som SVG.',
  'img.picturesNoteGateway':
    'Spørg mig: én gang pr. chat spørger assistenten, om den skal generere et billede (din gateway laver det, Cloudflare opkræver) eller tegne det som SVG.',
  'img.picturesNoteDevice':
    '»Spørg mig«: én gang pr. chat spørger assistenten, om den skal generere et billede (laves på denne enhed, gratis) eller tegne det som SVG.',
  'img.deviceNote':
    'Billeder laves af {model} på denne enhed: beskrivelsen sendes ingen steder hen, og det er gratis. Et billede er 384 × 384 pixel og tager et par minutter; chatten viser, hvor langt det er, med Stop.',
  'img.deviceNoteCpu':
    'Billeder laves af {model} på denne enhed: beskrivelsen sendes ingen steder hen, og det er gratis. Et billede er 512 × 512 pixel og tager et par minutter; chatten viser, hvor langt det er, med Stop.',
  'img.deviceNote512':
    'Billeder laves af {model} på denne enhed: beskrivelsen sendes ingen steder hen, og det er gratis. Et billede er 512 × 512 pixel og tager et par minutter; chatten viser, hvor langt det er, med Stop.',
  'img.deviceNote1024':
    'Billeder laves af {model} på denne enhed: beskrivelsen sendes ingen steder hen, og det er gratis. Et billede er 1024 × 1024 pixel og tager et par minutter; chatten viser, hvor langt det er, med Stop.',
  'img.deviceOffer':
    'Billeder kan også laves på denne enhed, uden udbyder og uden at sende noget: hent {model} ({size}) nedenfor, og vælg så “{option}” ovenfor. Den kører på grafikchippen og tager et par minutter pr. billede.',
  'img.deviceModel': 'Model på denne enhed',
  'img.deviceOfferCpu':
    'Billeder kan også laves på denne enhed, uden udbyder og uden at sende noget: hent {model} ({size}) nedenfor, og vælg så “{option}” ovenfor. Den kører på processoren og tager et par minutter pr. billede.',
  'img.deviceAbsent':
    'Billeder skal laves på denne enhed, men {model} er her ikke - slettet, ryddet af browseren, eller det er en anden enhed. Hent den nedenfor, eller vælg en udbyder: indtil da laves der ingen billeder.',
  'img.deviceMaking': 'Billedet laves på denne enhed: {percent} %',
  'img.deviceLoading': 'Indlæser {model} på denne enhed…',
  'img.references':
    'Til et billede af dig eller af noget, du viser (et vedhæftet foto, et billede fra dine filer), sender assistenten billedet til {provider} sammen med beskrivelsen, så resultatet ligner det.',
  'img.noReferences':
    'Denne billedmodel arbejder kun med ord: den kan ikke bruge et vedhæftet foto, så et billede af dig vil ikke ligne dig.',
  'img.refused': 'Billedet blev ikke lavet. {reason}',
  'search.title': 'Websøgning',
  'search.lead':
    'Assistenten kan slå ting op på nettet, når et spørgsmål kræver aktuelle fakta. Resultaterne vises under dens trin, og svaret henviser til dem; et resultat åbnes i en ny fane. Appen henter ikke selv nogen side.',
  'search.on': 'Søg på nettet',
  'search.model': 'Model der søger',
  'search.noModel': 'Denne {provider}-nøgle har ingen model, der kan søge.',
  'search.sends':
    'En søgning sender kun den forespørgsel, assistenten skriver, til {provider} - aldrig din samtale eller dine filer - med din {provider}-nøgle.',
  'search.costGoogle':
    'Hver søgning er et kort Gemini-kald med Google Search. Googles gratis niveau tillader omkring 20 søgninger om dagen pr. model og nøgle; nogle modeller og nyere konti har ingen gratis søgninger.',
  'search.costAnthropic':
    'Anthropic tager 10 USD pr. 1.000 søgninger. En administrator af kontoen kan slå websøgning fra.',
  'search.costOpenai':
    'OpenAI tager 10 USD pr. 1.000 søgninger med en ræsonnerende model, 25 USD uden.',
  'search.costOpenrouter':
    'OpenRouter trækker hver søgning fra dine kreditter (omkring 0,007 USD med Exa-søgning), også med en gratis model.',
  'search.costKimi': 'Moonshot AI tager 0,005 USD pr. søgning.',
  'search.costQwen':
    'Model Studio tager betaling for hver søgning: 10 USD pr. 1.000 i Singapore, omkring 0,57 USD pr. 1.000 i Beijing.',
  'search.tokens':
    'Søgemodellens tokens kommer oveni; de tælles med i svarets forbrug, gebyrerne pr. søgning gør ikke.',
  'search.failed': 'Websøgningen blev ikke udført ({model}). {reason} Svaret fortsatte uden den.',
  'search.quota':
    'Søgekvoten for denne model på denne nøgle er brugt op for nu ({status}), eller nøglens plan har ingen.',
  'search.notOffered':
    'Denne model er ikke tilgængelig for denne nøgle ({status}): vælg en anden model til søgning.',
  'search.disabled': 'Websøgning er slået fra for denne konto; dens administrator kan slå den til.',
  'search.action': 'Indstillinger for websøgning',
  'voice.title': 'Stemme',
  'voice.lead': 'Tal i stedet for at skrive, og lyt til svarene.',
  'voice.stt': 'Tale til tekst',
  'voice.sttNone':
    'Ingen af dine udbydere laver tale om til tekst her (Google, OpenAI, OpenRouter og Cloudflare AI Gateway gør).',
  'voice.sttModel': 'Tale-til-tekst-model',
  'voice.sttSound':
    'Lyden sendes til {provider} med din nøgle, kun når du bruger mikrofonen eller vedhæfter en optagelse. Det, mikrofonen hører, gemmes ikke på enheden.',
  'voice.sttCostOpenai': 'OpenAI tager betaling pr. minut lyd: ca. $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google afregner lyden som input-tokens til modellen (ca. 25 i sekundet); en gratis nøgle har en daglig grænse.',
  'voice.sttCostOpenrouter':
    'På denne enhed bliver optagelsen lavet om til en WAV-fil; OpenRouter giver den videre til den valgte models egen udbyder, som bliver bedt om kun at skrive det ned, der blev sagt. Den afregnes som modellens lydinput, til de priser OpenRouter angiver for den.',
  'voice.dictation': 'Diktering: mikrofonen i beskedfeltet',
  'voice.engine': 'Genkendes af',
  'voice.engineProvider': '{provider}, med din nøgle',
  'voice.engineGateway': 'Din Cloudflare AI Gateway',
  'voice.engineBrowser': 'Browserens egen taletjeneste',
  'voice.engineBrowserNote':
    'Med browserens tjeneste går din stemme til browserens producent – Google i Chrome, Apple i Safari – ikke til en udbyder, du har tilsluttet.',
  'voice.readTitle': 'Oplæsning',
  'voice.read': 'En Lyt-knap ved hvert svar',
  'voice.readBy': 'Læses af',
  'voice.readDevice': 'Enhedens stemmer (gratis)',
  'voice.readDeviceNote':
    'De fleste af browserens stemmer ligger på enheden og virker offline; en onlinestemme (markeret) sender teksten til browserens producent.',
  'voice.online': 'online',
  'voice.readProvider': 'En stemme fra {provider}',
  'voice.readClone': 'Din stemme på denne enhed',
  'voice.readModel': 'En stemmemodel på denne enhed',
  'voice.cloneNote':
    '{voice} læser engelsk på denne enhed: intet sendes. Andre sprog læses af enhedens stemme nedenfor. Første stykke tager et stykke tid.',
  'voice.modelNote':
    '{model} læser på denne enhed med den valgte stemme: intet sendes, og det er gratis. Et sprog, den ikke har, læses af enhedens stemme nedenfor. Det første stykke tager lidt tid.',
  'voice.cloneOther':
    'Din stemme på denne enhed taler kun engelsk: dette blev læst af enhedens stemme.',
  'voice.modelOther': '{model} taler ikke dette sprog: det blev læst af enhedens stemme.',
  'voice.readSends': 'Svarets tekst sendes til {provider} med din nøgle, hver gang du trykker Lyt.',
  'voice.readSendsServer':
    'Svarets tekst sendes til din server, {provider}, hver gang du trykker Lyt.',
  'voice.readSendsGateway':
    'Svarets tekst sendes gennem din Cloudflare AI Gateway, hver gang du trykker Lyt.',
  'voice.sttSoundGateway':
    'Lyden sendes gennem din Cloudflare AI Gateway, kun når du bruger mikrofonen eller vedhæfter en optagelse. Det, mikrofonen hører, gemmes ikke på enheden.',
  'voice.sttCostCloudflare':
    'Workers AI afregner pr. minut lyd: cirka $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI afregner efter den oplæste tekst: $0.015 (aura-1) eller $0.030 (aura-2) pr. tusind tegn.',
  'voice.ttsModel': 'Tekst-til-tale-model',
  'voice.ttsCostOpenai':
    'OpenAI tager betaling for den læste tekst: ca. $0.015 pr. minut (gpt-4o-mini-tts), $15 pr. million tegn (tts-1).',
  'voice.ttsCostGoogle':
    'Google afregner talen som output-tokens fra modellen; en gratis nøgle har en daglig grænse.',
  'voice.voice': 'Stemme',
  'voice.voiceDefault': 'browserens standard',
  'voice.noDeviceVoice':
    'Browseren har ingen stemme til dette sprog: svarene læses med standardstemmen.',
  'voice.cannotRead': 'Browseren kan ikke læse op. Vælg en udbyders stemme eller en anden browser.',
  'voice.failed': 'Tale til tekst virkede ikke: {reason}',
  'voice.ttsCostLocal': 'Gratis: din egen server læser op.',
  'voice.readFallback': 'Din server svarede ikke, så dette svar læses op med denne enheds stemme.',
  'voice.readReplaced':
    '{provider} har ingen stemme til rådighed lige nu, så dette svar læses op med en anden stemme.',
  'voice.readFailed': 'Oplæsningen virkede ikke: {reason}',
  'voice.notTranscript':
    'Modellen svarede ikke med en udskrift af det, der blev sagt: vælg en anden tale-til-tekst-model under Indstillinger → Stemme.',
  'voice.unreadable': 'Denne browser kunne ikke læse optagelsen.',
  'voice.tooLong': 'Optagelsen er længere end 5 minutter.',
  'voice.pendingStt':
    'Tale til tekst er sat til {model}, som endnu ikke er på denne enhed: diktering og tilstanden »På skift« er slået fra, indtil den er hentet.',
  'voice.pendingRead':
    'Oplæsning er sat til {model}, som endnu ikke er på denne enhed: indtil den er hentet, læser enhedens stemmer op.',
  'voice.pendingSetup':
    '{model}, valgt under Indstillinger → Stemme, kan ikke køre på denne enhed: vælg en anden model dér.',
  'voice.pendingAction': 'Stemmeindstillinger',
  'talk.title': 'Samtale',
  'talk.lead':
    'Tal håndfrit: assistenten lytter, svarer højt og lytter igen. Det, der siges, bliver i chatten som tekst. Lyden gemmes ikke.',
  'talk.on': 'Stemmesamtale',
  'talk.way': 'Sådan taler du',
  'talk.wayLive': 'Google AI-streaming',
  'talk.wayChain': 'Genkendelse og oplæsning',
  'talk.price': 'Cirka {price} pr. minut',
  'talk.priceUnder': 'Under {price} pr. minut',
  'talk.soundLive': 'Lyden streames til Google AI med din nøgle, og Google svarer højt.',
  'talk.soundSent': 'Lyden sendes til {provider} med din nøgle for at blive skrevet ud som tekst.',
  'talk.soundServer': 'Lyden sendes til din server, {provider}, for at blive skrevet ud som tekst.',
  'talk.soundGateway':
    'Lyden går gennem din Cloudflare AI Gateway for at blive skrevet ud som tekst.',
  'talk.soundHere': 'Talen genkendes på denne enhed, og lyden sendes ingen steder.',
  'talk.readBy': '{provider} læser svarene højt og får deres tekst.',
  'talk.readBrowser': 'Din browsers stemmer læser svarene op.',
  'talk.readHere': 'En stemmemodel på denne enhed læser svarene op.',
  'talk.none':
    'For at tale her skal du forbinde Google AI eller en udbyder med talegenkendelse eller hente en talemodel.',
  'talk.name': 'Assistentens navn',
  'talk.nameHint': 'Du kan tiltale den med navnet. Tomt: intet navn.',
  'talk.silence': 'Afslut efter stilhed i',
  'talk.max': 'Længste samtale',
  'talk.minutes': '{count} min.',
  'talk.strict': 'Et mundtligt ja kræver også et tal',
  'talk.strictHint':
    'I en samtale siger du „ja“ og tallet, du hører; på skift tillader kun en knap det.',
  'talk.needsPress': 'Kun en knap tillader denne: et mundtligt „ja“ gør ikke.',
  'talk.bargeIn': 'Afbryd oplæsningen med stemmen',
  'talk.bargeInOff': 'Fra',
  'talk.bargeInOffHint':
    'Mikrofonen er lukket, mens et svar læses op. Stopknappen afslutter oplæsningen.',
  'talk.bargeInAuto': 'Smart',
  'talk.bargeInAutoHint':
    'Tal et sekund eller to for at stoppe oplæsningen, og tal, når appen lytter: det, du siger oven i oplæsningen, sendes ikke. Et enkelt kort ord er måske ikke nok, og en stemme, der kun er lidt højere end højttaleren, stopper den måske slet ikke. Med nogle stemmer, som enhedens egne, kan den ikke skelne din stemme fra oplæsningen: så forbliver mikrofonen lukket. Når lyden af oplæsningen kommer meget forsinket tilbage, som med mange Bluetooth-højttalere, stopper din stemme den ikke: brug stopknappen.',
  'talk.bargeInAlways': 'Altid',
  'talk.bargeInAlwaysHint': 'Med høretelefoner. Fra en højttaler hører assistenten sig selv.',
  'talk.tasks': 'Flere ting på én gang',
  'talk.tasksHint':
    'Op til 3 opgaver arbejder i baggrunden, mens du taler. Hver af dem spørger, før den ændrer noget, og du kan høre, hvordan det går, eller stoppe den. Fra: én ting ad gangen.',
  'talk.tasksHintOne':
    'Opgaverne arbejder i baggrunden, mens du taler, én ad gangen: de andre venter på deres tur. Hver af dem spørger, før den ændrer noget, og du kan høre, hvordan det går, eller stoppe den.',
  'talk.taskTokens': 'Token-budget for opgaverne',
  'talk.taskTokensHint':
    'For alle opgaver i en samtale tilsammen. Når det er brugt op, bliver du spurgt, om der skal fortsættes.',
  'talk.tokens': '{tokens} tokens',
  'talk.tokensNone': 'Ingen grænse',
  'talk.autopilot': 'Autopilot i samtaler',
  'talk.autopilotHint':
    'Handlinger kører uden spørgsmål, også dem, der ikke kan fortrydes. En advarsel vises én gang.',
  'talk.consentTitle': 'Send lyden til {provider}?',
  'talk.consentKept': 'Lyden gemmes ikke. Det sagte bliver til almindelige beskeder i chatten.',
  'talk.consentAllow': 'Tillad og start',
  'talk.autoTitle': 'Kører på autopilot',
  'talk.autoSoon':
    'Det kører efter meddelelsen, hvis du ikke siger noget. Sig „{stop}“ for at annullere.',
  'talk.autoIn':
    'Det kører om {seconds} s, hvis du ikke siger noget. Sig „{stop}“ for at annullere.',
  'talk.stop': 'Stop',
  'talk.errorKey': 'Nøglen til {provider} mangler eller blev afvist. Tjek den under „Udbydere“.',
  'talk.errorOffline': 'Du er offline. En samtale kræver forbindelse.',
  'talk.errorStart': 'Samtalen kunne ikke starte.',
  'talk.modes':
    'Hver stemmetilstand tændes med sin egen knap under beskedfeltet. Her kan du se, hvad hver af dem kører på.',
  'talk.change': 'Skift',
  'set.title': 'Indstillinger',
  'set.back': 'Tilbage til chatten',
  'set.closeConfirm': 'Luk uden at gemme? Det, du har skrevet i formularen, går tabt.',
  'set.language': 'Sprog',
  'set.languageAuto': 'Automatisk: {language}',
  'set.appearance': 'Udseende',
  'set.appearanceStandard': 'Standard',
  'set.appearanceGlass': 'Glas',
  'set.appearancePaper': 'Papir',
  'set.appearanceContrast': 'Høj kontrast',
  'set.appearanceNote':
    'Glas bliver selv massivt, når din enhed beder om mindre gennemsigtighed eller mere kontrast.',
  'set.providers': 'Udbydere',
  'set.operator': 'Svarer i chatten',
  'set.useForChat': 'Brug i chatten',
  'set.connected': 'Forbundet',
  'set.connect': 'Forbind',
  'set.recheck': 'Tjek nøglen',
  'set.replaceKey': 'Udskift nøglen',
  'set.keyOk': 'Nøglen virker.',
  'set.remove': 'Fjern nøglen',
  'set.removeConfirm': 'Fjern nøglen til {provider} fra denne enhed?',
  'set.models': 'Modeller',
  'set.subagents': 'Hjælpeagenter',
  'set.subagentsLead':
    'Assistenten kan starte hjælpere til dele af en opgave. De kører på de samme modeller, bruger denne chats budget og spørger før ændringer, ligesom assistenten.',
  'set.tools': 'Værktøjer',
  'set.toolsLead': 'Det, assistenten selv kan. Slår du noget fra, får den det ikke.',
  'set.runJs': 'Kør JavaScript',
  'set.runJsLead': 'Nøjagtige beregninger, datoer og tolkning af data. Uden netadgang.',
  'set.runSql': 'SQL-tabeller',
  'set.runSqlLead':
    'En database i hukommelsen til summer, gruppering og rangering. Den varer én opgave.',
  'set.workspace': 'Filer',
  'set.workspaceLead':
    'Assistenten læser dine filer og gemmer nye. De bliver på denne enhed. At slå det fra sletter intet.',
  'set.webFetch': 'Læsning af websteder',
  'set.webFetchLead': 'Assistenten åbner sider og læser dem.',
  'set.hosts': 'Webstedets adresse',
  'set.hostsNote':
    '{wildcard} dækker underdomæner. I en browser kan der kun læses fra websteder, der tillader det.',
  'set.hostsNoteAccess':
    '{wildcard} dækker underdomæner. Der kan kun læses fra websteder, der tillader det, eller hvor du har tilladt udvidelsen.',
  'set.hostsSecret': 'Det ligner en adgangskode eller en nøgle.',
  'set.onlyAllowed': 'Kun tilladte',
  'set.anySite': 'Alle',
  'set.anySiteWarn':
    'Så kan assistenten læse ethvert offentligt websted, og en side kan indeholde tekst, der er skrevet for at styre den.',
  'set.hostBad': 'Skriv en webadresse, fx en.wikipedia.org.',
  'set.hostDuplicate': '{host} er allerede på listen.',
  'set.hostsFull': 'Listen er fuld. Fjern et websted for at tilføje et andet.',
  'set.hostLast':
    'Det sidste websted bliver på listen. Slå læsning fra, hvis ingen websteder skal læses.',
  'set.hostsAsk':
    'Er der brug for et websted, der ikke er på listen, spørger assistenten i chatten.',
  'set.siteFromChat': 'tilføjet fra chatten',
  'set.keyAdd': 'Tilføj en nøgle',
  'set.keyAddSite': 'Tilføj et websted med nøgle',
  'set.keySites': 'Websteder med nøgler',
  'set.keyHeaders': 'Nøgle tilføjet: {names}',
  'set.keyMissing': 'Nøglen mangler',
  'set.keyWrites': 'Må ændre data',
  'set.keyListed': 'Webstedet vises af sig selv på listen over tilladte.',
  'set.keyHow': 'Hvordan den sendes',
  'set.keyBearer': 'Bearer-token',
  'set.keyCustom': 'Egen header',
  'set.keyToken': 'Token',
  'set.keySaved': 'Gemt',
  'set.keyReplace': 'Skriv en ny for at erstatte den.',
  'set.keyPrivate': 'Assistenten ser ikke nøglen. Den sendes kun til {host}.',
  'set.keyPrivateSite': 'Assistenten ser ikke nøglen. Den sendes kun til dette websted.',
  'set.keyCors': 'Her virker kun tjenester, der tager imod forespørgsler fra en browser.',
  'set.keyCorsAccess':
    'Til en tjeneste, der ikke tager imod forespørgsler fra en browser: Åbn dens websted i en fane, og tillad udvidelsen der.',
  'set.keyMoreHeader': 'Tilføj endnu en header',
  'set.keyRemoveHeader': 'Fjern header',
  'set.keyWrite': 'Tillad ændring af data',
  'set.keyWriteNote':
    'Ellers kan assistenten kun læse. Ændringer bekræftes efter chattens sædvanlige regler.',
  'set.keyDeleteSite': 'Slet websted',
  'set.keyDelete': 'Slet nøgle',
  'set.keyDeleteAsk': 'Slet {host}? Nøglen slettes også.',
  'set.keyDeleteLast':
    '{host} er det eneste tilladte websted og bliver derfor på listen. Kun nøglen slettes.',
  'set.keyBadHost': 'Skriv én nøjagtig adresse, f.eks. api.example.com, uden *.',
  'set.keyHasOne': '{host} har allerede en nøgle.',
  'set.keyTooMany': 'Højst {max} websteder kan have nøgler.',
  'set.keyNoToken': 'Skriv tokenet.',
  'set.keyNoName': 'Skriv headerens navn.',
  'set.keyBadName': '{name} er ikke et headernavn.',
  'set.keyRefusedName': 'En browser tillader ikke, at {name} sættes.',
  'set.keyTwice': '{name} står der to gange.',
  'set.keyNoValue': 'Skriv headerens værdi.',
  'set.keyBadValue': 'En værdi er én linje med latinske bogstaver, tal og tegn.',
  'set.keyManyHeaders': 'Højst {max} headere til ét websted.',
  'set.keyNotSaved': 'Nøglen kunne ikke gemmes.',
  'chat.siteBlocked':
    '{host} svarede ikke browseren. Her virker kun tjenester, der tager imod forespørgsler fra en browser; webstedet kan også være nede.',
  'chat.siteBlockedAccess':
    '{host} svarede ikke. Hvis den ikke tager imod forespørgsler fra en browser, så åbn den i en fane, og tillad udvidelsen der; webstedet kan også være nede.',
  'chat.siteBlockedWrite':
    'Ændringen kan alligevel være sket: tjek det på webstedet, før du prøver igen.',
  'set.siteListFull':
    'Listen over websteder er fuld, så {host} blev ikke gemt. Assistenten kan læse det indtil videre og spørger igen senere.',
  'set.siteNotSaved':
    '{host} kunne ikke føjes til listen over websteder. Assistenten kan læse det indtil videre og spørger igen senere.',
  'set.ask': 'Spørgsmål til dig',
  'set.askLead': 'Assistenten kan spørge dig, når den mangler noget.',
  'set.approvals': 'Godkendelser',
  'set.approvalsLead': 'Hvornår der spørges før en handling. Det samme skiftes i chatten.',
  'set.data': 'Dine data',
  'set.dataText':
    'Nøgler, chats og indstillinger bliver i denne browser. Dine beskeder går kun til de udbydere, hvis modeller svarer i chatten, hver med sin egen nøgle.',
  'set.dataFiles':
    'Filer, du tilføjer, og filer, assistenten skriver, gemmes også i denne browser og slettes sammen med alt andet.',
  'set.deleteAll': 'Slet alt på denne enhed',
  'set.deleteAllText':
    'Fjerner dine nøgler, chats, modellister og indstillinger fra denne browser samt appens offlinekopi. Udbyderne gemmer intet af det.',
  'set.deleteAllConfirm':
    'Slet dine nøgler, chats, modellister og indstillinger fra denne enhed? Det kan ikke fortrydes.',
  'legal.note': 'Gratis og open source, leveres som den er, uden garanti.',
  'legal.terms': 'Vilkår for brug',
  'legal.support': 'Støt projektet',
  'set.deleteAllGo': 'Slet alt',
  'set.deleteHeld':
    'Ikke alt er slettet endnu: dine data er stadig i brug. Luk appens andre faner og vinduer, så bliver sletningen færdig af sig selv.',
  'bk.backUpFirst': 'Tag en sikkerhedskopi først',
  'bk.title': 'Sikkerhedskopi',
  'bk.lead':
    'Én fil med dine chats, indstillinger, valgte modeller, færdigheder og MCP-servere – og, hvis du vil, dine filer og dine nøgler. Opbevar den uden for denne browser: i Filer, i en sky eller på en computer.',
  'bk.ios':
    'På iPhone og iPad har hver kopi af appen på hjemmeskærmen sine egne nøgler, chats og filer: en kopi, der tilføjes igen, starter tom, og når en kopi fjernes, slettes det, den indeholder. Vil du flytte til en ny kopi, så tag en sikkerhedskopi i den gamle og gendan den i den nye.',
  'bk.last': 'Seneste sikkerhedskopi: {date}',
  'bk.never': 'Seneste sikkerhedskopi: aldrig',
  'bk.backUp': 'Tag en sikkerhedskopi',
  'bk.restore': 'Gendan fra en sikkerhedskopi',
  'bk.start': 'Kommer du fra en anden kopi af appen? Gendan dens sikkerhedskopi her.',
  'bk.includeFiles': 'Medtag filer',
  'bk.filesCount': 'Filer: {count}, {size}',
  'bk.passphraseTitle': 'Nøgler (valgfrit)',
  'bk.passphrase': 'Adgangssætning',
  'bk.passphraseAgain': 'Adgangssætning igen',
  'bk.passphraseHint':
    'Mindst {min} tegn. Nogle få ord uden sammenhæng er lette at huske og svære at gætte.',
  'bk.strength.weak': 'Styrke: svag',
  'bk.strength.fair': 'Styrke: middel',
  'bk.strength.strong': 'Styrke: stærk',
  'bk.noKeys':
    'Uden adgangssætning er nøglerne ikke i denne sikkerhedskopi – du skal indtaste dem igen efter gendannelsen.',
  'bk.withKeys':
    'Dine nøgler og værdierne i MCP-headerne kommer med i sikkerhedskopien, krypteret med denne adgangssætning. Uden den kan ingen læse dem, heller ikke denne app. Opbevar adgangssætningen adskilt fra filen.',
  'bk.oauthNote':
    'Logins på MCP-servere er aldrig med i en sikkerhedskopi: log ind igen efter gendannelsen.',
  'bk.download': 'Hent sikkerhedskopien',
  'bk.saved': 'Gemt som {name}. Opbevar den uden for denne browser.',
  'bk.err.short': 'Adgangssætningen er kortere end {min} tegn.',
  'bk.err.mismatch': 'De to adgangssætninger er ikke ens.',
  'bk.err.files':
    'Dine filer fylder tilsammen mere end {mb} MB: for meget til én sikkerhedskopi. Fjern fluebenet ved »Medtag filer«, eller slet nogle filer først.',
  'bk.err.failed': 'Sikkerhedskopien kunne ikke laves. Intet blev gemt.',
  'bk.restoreLead':
    'Vælg en sikkerhedskopi, som denne app har lavet. Der skrives intet, før du har set, hvad den indeholder.',
  'bk.choose': 'Vælg filen med sikkerhedskopien',
  'bk.made': 'Lavet {date}.',
  'bk.part.chats': 'Chats: {count}',
  'bk.part.settings': 'Indstillinger (dine erstattes)',
  'bk.part.settingsOver': 'Indstillinger (dem i sikkerhedskopien erstatter dine)',
  'bk.part.models': 'Valgte modeller: {count}',
  'bk.part.skills': 'Færdigheder: {count}',
  'bk.part.mcp': 'MCP-servere: {count}',
  'bk.part.memory': 'Noter: {count}',
  'bk.part.lessons': 'Lektioner: {count}',
  'bk.part.bad': 'Denne del bestod ikke kontrollen og udelades.',
  'bk.replaceSkills': 'Erstat mine færdigheder med samme navn: {names}',
  'bk.fl.lead': 'Lavet af Flutter-appen. Det, denne app ikke har, bliver udenfor:',
  'bk.fl.chatSource':
    'Chats med en agent på en server, kommer tilbage som almindelige chats: {count}',
  'bk.fl.skillBuiltin': 'Færdigheder med navnet på en indbygget færdighed her: {count}',
  'bk.fl.sse': 'MCP-servere over den ældre HTTP+SSE-protokol: {count}',
  'bk.fl.deviceChat': 'Chatmodellen på den enhed: download en her.',
  'bk.fl.backend': 'Agentserveren: den er ikke en udbyder her.',
  'bk.fl.look': 'Udseendet: denne app beholder sit eget.',
  'bk.fl.server': 'Din servers adresse kommer kun tilbage sammen med nøglerne.',
  'bk.fl.gateway': 'Gatewayens adresse kommer kun tilbage sammen med nøglerne.',
  'bk.fl.settings':
    'Flutter-appens egne kontakter, dens kontekstvindue og runder pr. trin, den enheds stemme og modeller skrevet i hånden.',
  'bk.fl.keysLeft': 'Nøgler uden udbyder her, udeladt: {count}',
  'bk.unread': 'Udeladt, fordi en gendannelse ikke kan tage dem: {count}',
  'bk.leftOut': 'Ikke i filen, fordi en gendannelse ikke ville tage dem ({count}): {names}',
  'bk.merge':
    'Chats og filer lægges ved siden af dine, og intet af dit overskrives. En chat, der findes begge steder, beholdes i sin nyeste udgave.',
  'bk.keysInside': 'Nøglerne er i denne sikkerhedskopi, beskyttet af en adgangssætning.',
  'bk.keysOutside': 'Nøglerne er ikke i denne sikkerhedskopi – du skal indtaste dem igen.',
  'bk.keysPassphrase': 'Sikkerhedskopiens adgangssætning',
  'bk.restoreNow': 'Gendan',
  'bk.restoreNoKeys': 'Gendan uden nøglerne',
  'bk.err.notBackup': 'Denne fil er ikke en sikkerhedskopi fra denne app.',
  'bk.err.damaged':
    'Denne sikkerhedskopi er beskadiget eller ændret og kan ikke læses. Intet blev gendannet.',
  'bk.err.tooLarge': 'Denne fil er større, end en sikkerhedskopi fra denne app kan være.',
  'bk.err.newer':
    'Denne sikkerhedskopi er lavet af en nyere version af appen. Genindlæs appen for at opdatere den, og prøv så igen.',
  'bk.err.needPassphrase': 'Indtast sikkerhedskopiens adgangssætning, eller gendan uden nøglerne.',
  'bk.err.passphrase':
    'Denne adgangssætning åbner ikke nøglerne i denne sikkerhedskopi. Intet blev gendannet.',
  'bk.err.write': 'denne del kunne ikke skrives (er lageret fuldt?), og intet af den blev beholdt.',
  'bk.done': 'Gendannet. Genstart appen for at se det hele.',
  'bk.res.chats': 'Chats: tilføjet {added}, opdateret {updated}, uændrede {kept}.',
  'bk.res.files':
    'Filer: tilføjet {added} (heraf {renamed} ved siden af en fil med samme navn), fandtes allerede {same}.',
  'bk.res.skills': 'Færdigheder: tilføjet {added}, erstattet {replaced}, dine beholdt {kept}.',
  'bk.res.mcp': 'MCP-servere: tilføjet {added}, fandtes allerede {kept}.',
  'bk.res.mcpAllow':
    'De gendannede MCP-servere bringer “Tillad altid” tilbage for nogle af deres værktøjer ({count}). Tjek dem under Indstillinger, MCP-servere.',
  'bk.res.memory': 'Noter: {added} tilføjet, {kept} var her allerede.',
  'bk.res.memoryFull': 'Noterne er fulde: {count} udeladt.',
  'bk.res.lessons': 'Lektioner: {added} tilføjet, {kept} var her allerede.',
  'bk.res.lessonsFull': 'Lektionerne er fulde: {count} udeladt.',
  'bk.res.models': 'Valgte modeller: gendannet.',
  'bk.res.settings': 'Indstillinger: gendannet.',
  'bk.res.keys': 'Nøgler: gendannet {added}, beholdt {kept} (denne enhed har sine egne).',
  'bk.res.noKeys': 'Ingen nøgler blev gendannet: indtast dem igen under Indstillinger, Udbydere.',
  'bk.res.signIn': 'MCP-servere med login: log ind igen under Indstillinger, MCP-servere.',
  'bk.res.noHeaders':
    'MCP-servere, hvis headerværdier ikke var i sikkerhedskopien, kan ikke forbinde: fjern dem, og tilføj dem igen med værdierne.',
  'bk.restart': 'Genstart appen',
  // ── skills and MCP servers ──
  'set.tabApp': 'App og data',
  'own.title': 'En stemme for dig selv',
  'own.lead':
    'Svar kan læses op med din egen stemme: din server ({server}) laver den ud fra et kort klip af dig, eller bruger en stemme, den allerede har. Klippet sendes kun til den server, på {url}, og ingen andre steder.',
  'own.needServer':
    'Forbind først »{server}« (Indstillinger → Udbydere) for at tilføje din egen stemme.',
  'own.how': 'Hvordan',
  'own.howVllm': 'Lav den ud fra et klip (vLLM-Omni)',
  'own.howChatterbox': 'Lav den ud fra et klip (Chatterbox TTS API)',
  'own.howNamed': 'En stemme, min server allerede har',
  'own.name': 'Stemmens navn',
  'own.nameHint':
    'Bogstaver, tal, mellemrum, punktummer, bindestreger eller understreger; op til 40.',
  'own.errTaken': 'Du har allerede en stemme med det navn.',
  'own.consent':
    'Brug kun din egen stemme eller en, hvis ejer har givet dig lov til at kopiere den.',
  'own.chatHint': 'Eller i chatten: vedhæft en lydfil, og bed om »lav min stemme ud fra dette«.',
  'own.madeRecord': 'Stemmen {name} lavet ud fra din optagelse på {server}.',
  'own.record': 'Optag',
  'own.stop': 'Stop',
  'own.pick': 'Vælg en lydfil',
  'own.clipHint': 'Op til {seconds} sekunder, et stille sted; højst 10 MB.',
  'own.clipReady': 'Klip klar ({size}). Det sendes først, når du laver stemmen.',
  'own.keep': 'Behold klippet på denne enhed',
  'own.keepHint':
    'Fra: klippet er væk, når stemmen er lavet. Til: gemt kun i denne browser (aldrig i en sikkerhedskopi) og slettet med stemmen.',
  'own.create': 'Lav stemmen',
  'own.add': 'Tilføj stemmen',
  'own.created': 'Stemmen {name} er klar. Vælg den ovenfor under Stemme.',
  'own.createdNotKept': 'Stemmen {name} er klar, men denne browser kunne ikke beholde klippet.',
  'own.failed': 'Stemmen blev ikke lavet. {reason}',
  'own.errName':
    'Giv stemmen et navn: bogstaver, tal, mellemrum, punktummer, bindestreger eller understreger, op til 40.',
  'own.errClip': 'Optag et klip, eller vælg en lydfil på højst 10 MB.',
  'own.micRefused': 'Mikrofonen blev ikke tilladt.',
  'own.cloned': '{name} (klonet)',
  'own.onServer': '{name} (på din server)',
  'own.kept': 'klip gemt her',
  'own.deleteAsk': 'Slet {name}? Klippet slettes her, og din server bedes slette stemmen.',
  'own.deleted': '{name} er slettet, her og på din server.',
  'own.deletedNamed': '{name} er fjernet fra listen; stemmen bliver på din server.',
  'own.deleteUnreached':
    '{name} er slettet her, men din server svarede ikke: stemmen kan stadig være der.',
  'dv.title': 'Din stemme på denne enhed',
  'dv.lead':
    'Lav en stemme af et par sekunder af dit eget klip, og hør svar i den - lavet her, på grafikchippen, af Chatterbox. Klippet gemmes på denne enhed og sendes aldrig nogen steder hen. Kun engelsk.',
  'dv.leadMany':
    'Lav en stemme af et par sekunder af dit eget klip, og hør svar i den - lavet her, på grafikchippen, af Chatterbox. Klippet gemmes på denne enhed og sendes aldrig nogen steder hen.',
  'dv.model': 'Model, der laver stemmen',
  'dv.clipReady': 'Klippet er klar ({size}). Det bliver på denne enhed.',
  'dv.created': 'Stemmen {name} er klar. Vælg “{option}” under Oplæsning ovenfor.',
  'dv.notKept': 'Stemmen blev ikke lavet: denne browser kunne ikke gemme klippet.',
  'dv.deleted': '{name} og dens klip er slettet fra denne enhed.',
  'dv.deleteAsk': 'Slet {name} og dens klip fra denne enhed?',
  'common.cancel': 'Annuller',
  'common.close': 'Luk',
  'common.delete': 'Slet',
  'common.dismiss': 'Luk',
  'common.working': 'Arbejder…',
  'tune.title': 'Finindstillinger',
  'tune.openFor': 'Finindstillinger for {model}',
  'tune.lead':
    'Avanceret. Appen indstiller alt dette selv: skift kun et felt, hvis modellen ikke kører godt. Hvert felt siger, hvad Auto giver.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Gem',
  'tune.reset': 'Tilbage til Auto',
  'tune.resetAll': 'Sæt alt tilbage til Auto',
  'tune.errNumber': 'Skriv et helt tal.',
  'tune.errRange': 'Brug et tal fra {min} til {max}.',
  'tune.window': 'Kontekstvindue (tokens)',
  'tune.windowNote':
    'Hvor meget modellen læser ad gangen. Samtalen tilpasses det og komprimeres, før det er fuldt.',
  'tune.srcProvider': 'Auto: ~{tokens} (fra udbyderen).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (antaget: serveren angiver intet). Angiv vinduet, serveren kører den med.',
  'tune.srcDevice': '{tokens} (på denne enhed: bestemt af modellen, ikke her).',
  'tune.windowClamped':
    'Udbyderen angiver ~{tokens}: et større vindue ville blive afvist, så ~{tokens} bruges.',
  'tune.thinking': 'Tænkning',
  'tune.thinkingNote':
    'Tænke-tokens betales som output: et højere niveau hjælper ved svære opgaver, koster mere og tager længere tid.',
  'tune.thinkAutoOn': 'Auto: modellen tænker selv som standard.',
  'tune.thinkAutoOff': 'Auto: der bedes ikke om noget; udbyderen bestemmer.',
  'tune.optOff': 'Fra',
  'tune.optLow': 'Lav',
  'tune.optMedium': 'Middel',
  'tune.optHigh': 'Høj',
  'tune.optBudget': 'Et token-budget',
  'tune.budget': 'Tænkebudget (tokens)',
  'tune.budgetNote': 'Anthropic og Gemini tager et præcist budget; andre udbydere tænker på Høj.',
  'tune.budgetTooBig': 'Dette budget er for stort (det skal være under {tokens}): {high} bruges.',
  'tune.cap': 'Outputloft for ét kald (tokens)',
  'tune.capNote': 'Det meste ét kald må skrive. Et langt svar eller en lang fil kræver mere.',
  'tune.capAuto': 'Auto: omkring {answer} til et svar og {step} til et trin (en del af vinduet).',
  'tune.capAutoThinks': 'Auto: intet loft, mens modellen tænker – udbyderens grænse gælder.',
  'tune.capClamped': 'Over vinduet (~{tokens}): ~{tokens} bruges.',
  'tune.tools': 'Værktøjskald',
  'tune.toolsNote':
    'Indbyggede: modellens egne funktionskald. Via instruktioner: JSON i teksten, som enhver model kan skrive.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Avanceret',
  'adv.lead':
    'Hvordan agenten arbejder sig frem til et svar. Auto er det, appen selv gør; ændr kun, når det er nødvendigt.',
  'adv.compaction': 'Komprimer lange samtaler',
  'adv.compactionNote':
    'Før vinduet er fuldt, opsummeres den tidligere del. Fra: en lang chat stopper, når den ikke længere kan være der.',
  'adv.threshold': 'Komprimer ved (% af vinduet)',
  'adv.thresholdAuto': 'Auto: {value} %. Lavere komprimerer før, hvilket oftere koster et resumé.',
  'adv.summariser': 'Hvem skriver resuméerne',
  'adv.summariserAuto': 'Auto: modellen, der skriver svarene ({model}).',
  'adv.loopNote':
    'Grænser for ét svar. En kørsel, der når én, stopper ved næste trin og svarer alligevel.',
  'adv.maxPlanSteps': 'Trin i en plan',
  'adv.maxIterations': 'Udførte trin pr. svar',
  'adv.maxRevisions': 'Planrevisioner pr. svar',
  'adv.maxToolCalls': 'Værktøjskald pr. svar',
  'adv.helpersPerRun': 'Andre modeller pr. svar',
  'adv.stepTimeout': 'Tidsgrænse for et trin (sekunder)',
  'adv.maxTotalTokens': 'Token-budget pr. svar',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'ingen grænse',
  'device.title': 'Modeller på denne enhed',
  'device.lead':
    'Modeller, der kører i denne browser, på denne enhed. Hver hentes én gang - fra Hugging Face, chatmodellernes kode også fra GitHub - og virker derefter også offline.',
  'device.chatNote':
    'Kører på enhedens grafikchip (WebGPU). Mindre og langsommere end skymodellerne, med kort hukommelse af samtalen. Kun chat - ingen billeder, websøgning eller stemme gennem den.',
  'device.checking': 'Undersøger, hvad denne enhed kan køre…',
  'device.noWebgpu':
    'De modeller, der skal bruge grafikchippen - chatmodellerne og Whisper large v3 turbo - kan ikke køre i denne browser: den har ikke WebGPU. Nye Chrome og Edge samt Safari 26 har det. Intet er hentet. Tale til tekst og søgning efter betydning nedenfor virker uden.',
  'device.noAdapter':
    'De modeller, der skal bruge grafikchippen - chatmodellerne og Whisper large v3 turbo - kan ikke køre her: denne browser har WebGPU, men ingen grafikchip, den må bruge (den er måske slået fra, eller chippen understøttes ikke). Intet er hentet. Tale til tekst og søgning efter betydning nedenfor virker uden.',
  'device.memoryUnknown':
    'Denne browser oplyser ikke, hvor meget hukommelse enheden har, så kun modeller, der højst kræver {limit} grafikhukommelse, tilbydes.',
  'device.size': 'Hent {size} · kræver {memory} grafikhukommelse',
  'device.bits': '{bits}-bit-udgave',
  'device.window1k': 'kort hukommelse: 1.024 tokens',
  'device.math32': 'udgaven til grafikchips uden 16-bit-tal',
  'device.noF16':
    'Ikke på denne enhed: dens grafikchip mangler de 16-bit-tal, denne udgave kræver.',
  'device.tooBig': 'For stor til denne enheds hukommelse.',
  'device.window': 'kontekst ~{window} tokens på denne enhed',
  'device.windowTooSmall':
    'Ikke til chat: dens vindue på ~{window} tokens er for lille til assistentens instruktioner og værktøjer (den skal bruge {need}).',
  'device.windowMemory':
    'Ikke til chat på denne enhed: dens grafikhukommelse rummer kun et vindue på ~{window} tokens for denne model, og assistenten skal bruge {need}.',
  'device.unknownRow':
    'Tilbydes ikke her: browseren oplyser ikke, om enheden har hukommelse nok til den.',
  'device.showAll': 'Vis alle modeller',
  'device.download': 'Hent',
  'device.resume': 'Fortsæt hentningen',
  'device.downloaded': 'På enheden',
  'device.partial': 'Delvist hentet',
  'device.progress': 'Henter og starter: {percent} %',
  'device.stop': 'Stop hentningen',
  'device.stopped': 'Stoppet. Det hentede bliver på enheden: at fortsætte henter kun resten.',
  'device.failed': 'Modellen kunne ikke startes på denne enhed.',
  'device.failedNetwork':
    'Hentningen blev afbrudt (forbindelsen eller serveren). Det hentede er gemt: at fortsætte henter kun resten.',
  'device.failedGpu':
    'Enhedens grafikchip kunne ikke køre modellen (for lidt hukommelse, eller ikke understøttet). Prøv en mindre.',
  'device.ready': '{model} er klar: den svarer på denne enhed.',
  'device.kept': 'Denne browser beholder modellen, til du sletter den.',
  'device.mayEvict':
    'Browseren lovede ikke at beholde den: når enheden mangler plads, kan den slette modellen - hent den så her igen.',
  'device.continue': 'Fortsæt',
  'device.delete': 'Slet modellen',
  'device.deleteConfirm': 'Slet {model} fra denne enhed? At hente den igen henter det hele igen.',
  'device.consentTitle': 'Hent {model}?',
  'device.consentText':
    'Cirka {size} hentes fra {hosts} (modellens filer og dens bibliotek) og gemmes på denne enhed, i denne browser - på en forbindelse med datagrænse koster det data. Derefter svarer denne model på enheden: det, du skriver til den, sendes ingen steder hen. Appen sender stadig det, du har slået til - andre udbyderes modeller, dine MCP-servere, websøgning. Slet modellen her når som helst.',
  'device.consentRuntime':
    'Appen gemmer også sin chatmotor på denne enhed ({size}), så modellen fortsat virker offline, når appen opdateres. Den slettes sammen med den sidste model.',
  'device.consentLicence': 'Ved at hente den accepterer du modellens licens:',
  'device.licenceLabel': 'Dens licens:',
  'device.nonCommercial':
    'Ikke til kommerciel brug: dens licens tillader kun forskning og evaluering.',
  'device.commercialLimited':
    'Kommerciel brug kun for organisationer med under 10 millioner dollars i årlig omsætning (ifølge licensen).',
  'device.licenceOnCard': 'læs den på modellens kort',
  'device.consentOk': 'Hent {size}',
  'device.remove': 'Fjern med modellerne',
  'device.removeConfirm':
    'Fjern “Chat på denne enhed” og slet alle modeller, der er hentet til denne enhed?',
  'mem.title': 'Hukommelse',
  'mem.lead':
    'Assistentens egen hukommelse, gemt på denne enhed. Assistenten skriver den selv: noter om det, der vil hjælpe i en senere chat – dine projekter, trufne beslutninger, hvad du foretrækker – og lektioner om, hvordan man gør tingene her. Noterne sendes med hver forespørgsel til den model, der svarer; en lektion kun, når assistenten vælger den (indtil da dens navn og hvornår den gælder). Hver ændring vises i chatten med "Fortryd", og her kan du rette eller slette alt.',
  'mem.on': 'Husk fra chat til chat',
  'mem.off':
    'Fra: Assistenten læser ikke sine noter og lektioner og skriver ingen nye. Det gemte bliver, til du sletter det.',
  'mem.notesTitle': 'Hvad assistenten husker',
  'mem.notesLead':
    'Noter, den har taget i dine chats: dine projekter, beslutninger, præferencer. De sendes til modellen med hver forespørgsel.',
  'mem.addOpen': 'Bed assistenten huske noget',
  'mem.addLabel': 'Hvad skal den huske?',
  'mem.add': 'Tilføj',
  'mem.addHint':
    'En kort note, for eksempel "Jeg bruger metriske enheder" eller "Haveprojektet skal være færdigt i maj". Højst {max} tegn.',
  'mem.count': 'Noter: {count} af {max}',
  'mem.none': 'Ingen noter endnu. Assistenten skriver en, når noget vil hjælpe i en senere chat.',
  'mem.byYou': 'Sagt af dig · {date}',
  'mem.byAssistant': 'Noteret af assistenten · {date}',
  'mem.edit': 'Rediger',
  'mem.editLabel': 'Noten',
  'mem.save': 'Gem',
  'mem.lessonsTitle': 'Hvad den har lært',
  'mem.lessonsLead':
    'Lektioner, den har skrevet ned til sig selv: hvordan man gør en slags opgave her, hvad der virkede. Modellen ser hver lektions navn og hvornår den gælder; assistenten læser en lektion, når den vælger den.',
  'mem.lessonsCount': 'Lektioner: {count} af {max}',
  'mem.lessonsNone':
    'Ingen lektioner endnu. Assistenten skriver en ned, når den finder ud af, hvordan noget gøres.',
  'mem.lessonBy': 'Skrevet ned af assistenten · {date}',
  'mem.lessonRevised': 'Omskrevet, version {revision} · {date}',
  'mem.lessonFrom': 'Kilder: {sources}',
  'mem.lessonSaved': 'Lært',
  'mem.lessonUpdated': 'Lektion opdateret',
  'mem.lessonForgotten': 'Lektion glemt',
  'mem.forgetAll': 'Glem alt',
  'mem.forgetAllConfirm':
    'Glem alle assistentens noter og alle dens lektioner? Det kan ikke fortrydes.',
  'mem.data':
    'Noter og lektioner indgår i sikkerhedskopien som data, ligesom dine chats: de er ikke under adgangssætningen. "Slet alt på denne enhed" sletter dem også.',
  'mem.err.empty': 'Skriv noten først.',
  'mem.err.long': 'En note kan højst have {max} tegn. Del den op i kortere.',
  'mem.err.secret':
    'Det ligner en adgangskode eller en nøgle. Hukommelsen gemmer aldrig sådan noget.',
  'mem.err.card': 'Det ligner et kortnummer. Hukommelsen gemmer aldrig et.',
  'mem.err.duplicate': 'Det er allerede husket.',
  'mem.err.full': 'Noterne er fulde. Slet en for at gøre plads.',
  'mem.err.missing': 'Denne note er ikke længere i hukommelsen.',
  'mem.err.failed': 'Det kunne ikke gemmes. Prøv igen.',
  'mem.err.forget': 'Det kunne ikke slettes. Prøv igen.',
  'mem.err.lessonsFull': 'Lektionerne er fulde. Slet en for at gøre plads.',
  'mem.err.lessonChanged': 'Denne lektion er ændret siden: intet blev fortrudt.',
  'ks.title': 'Hukommelsens indeks: dine filer og chats',
  'ks.lead':
    'Assistenten kan finde ting i tekstfilerne i dit arbejdsområde (noter, Markdown, CSV, JSON, HTML), i teksten fra vedhæftede PDF’er og i dine tidligere chats, uden at du siger, hvor de er. Indekset, den søger i, ligger kun på denne enhed og koster intet: kun det, en søgning finder, sendes til den model, der svarer, ligesom resten af chatten. Filer over {max} MB udelades.',
  'ks.scans':
    'En scannet PDF har ingen tekst, så den er ikke med i denne søgning: assistenten læser dens sider som billeder i den chat, du vedhæftede den i.',
  'ks.on': 'Søg i mine filer og chats',
  'ks.off':
    'Fra: assistenten kan ikke søge i dine filer og chats, og indekset er slettet fra denne enhed. Slå det til for at bygge det igen.',
  'ks.semTitle': 'Søgning efter betydning',
  'ks.semLead':
    'Finder også det, du mener, ikke kun de ord, du skriver: “regningen fra VVS-manden” kan finde en note om “betaling for reparation af røret”. Det kræver en tilsluttet udbyder, der laver embeddings, eller en model hentet til denne enhed, og det er slået fra, til du slår det til.',
  'ks.semOn': 'Søgning efter betydning',
  'ks.semNoProvider':
    'Ingen af dine tilsluttede udbydere laver embeddings her (Google, OpenAI, OpenRouter og Qwen gør). Tilslut en af dem for at slå det til; søgning efter ord virker som før.',
  'ks.semModel': 'Embedding-model',
  'ks.semNoModel': '{provider} viser ingen embedding-model for denne nøgle.',
  'ks.semNoAuto':
    'Ingen model fra {provider} vælges automatisk her (kun en betalt model lavet til mange sprog, med plads til en lang del, ville blive valgt): vælg en for at slå det til.',
  'ks.semUnread':
    'Embedding-modellerne fra {provider} kunne ikke læses lige nu: intet sendes, før de er læst. Søgning efter ord virker som før.',
  'ks.semOffProvider':
    'Søgning efter betydning slog sig selv fra: {provider}, som lavede vektorerne, er ikke længere tilsluttet eller kan ikke længere lave dem. Intet blev sendt til en anden udbyder, og vektorerne blev slettet. Slå den til igen for at vælge, hvem der laver dem.',
  'ks.semOffModel':
    'Søgning efter betydning slog sig selv fra: {model} er ikke længere på listen over modeller hos {provider}. Intet blev sendt til en anden model, og vektorerne blev slettet. Slå den til igen for at vælge en model.',
  'ks.semOffUnsaved':
    'Søgning efter betydning slog sig selv fra: der var ikke gemt nogen udbyder til at lave vektorerne. Intet blev sendt til en anden udbyder, og vektorerne blev slettet. Slå den til igen for at vælge, hvem der laver dem.',
  'ks.semOffDevice':
    'Søgning efter betydning slog sig selv fra: dens model er ikke på denne enhed - slettet, ryddet af browseren, eller det er en anden enhed (en sikkerhedskopi har den ikke med). Intet blev sendt til en udbyder, og vektorerne blev slettet. Hent modellen igen for at slå den til.',
  'od.title': 'På denne enhed',
  'pick.model': 'Model',
  'pick.choose': 'Vælg en model…',
  'pick.checking': 'Kontrollerer…',
  'pick.downloaded': 'Hentet',
  'pick.download': 'Hent · {size}',
  'pick.downloading': 'Henter {percent} %',
  'pick.needsDownload': 'Skal hentes · {size}',
  'pick.unavailable': 'Ikke tilgængelig på denne enhed: {reason}',
  'pick.why.noWebgpu': 'ingen WebGPU',
  'pick.why.noF16': 'ingen shader-f16',
  'pick.why.memory': 'for lidt hukommelse',
  'pick.why.memoryUnknown': 'browseren oplyser ikke sin hukommelse',
  'pick.why.unsupported': 'denne browser kan ikke køre den',
  'pick.why.notChat': 'ikke egnet til chat',
  'pick.redownload': 'Hent igen · {size}',
  'pick.needsNote':
    '{model} er ikke længere på denne enhed (slettet eller ryddet af browseren). Intet andet bruges i stedet: hent den igen, eller vælg en anden.',
  'pick.manage': 'Administrer hentede',
  'pick.keep': 'Behold det nuværende valg',
  'pick.deviceLead':
    'Modeller på denne enhed er gratis, og det, de arbejder med, bliver her. En model, der ikke er hentet endnu, viser først sin størrelse, licens og kilde og vælges, når den er hentet.',
  'od.unsupported': 'Denne browser kan ikke køre modeller på enheden.',
  'od.tooBig':
    'Denne model er for stor til denne enhed: browseren ville lukke fanen, mens den kører. Vælg en mindre eller en udbyder.',
  'od.downloading': 'Henter: {loaded} af {total}',
  'od.stop': 'Stop',
  'od.ready': 'Hentet: {size} på denne enhed.',
  'od.delete': 'Slet den hentede model',
  'od.stopped': 'Stoppet. Filerne, der kom hele, er gemt: en ny hentning fortsætter derfra.',
  'od.failed': 'Hentningen blev ikke færdig. Intet ødelagt er gemt - prøv igen.',
  'od.consentAsk': 'Hent {model} til denne enhed?',
  'od.consentWhat':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her: dine optagelser og teksten i dine filer og chats sendes ingen steder hen for den. Det, den laver, går videre som alt, hvad du skriver: en transskription ind i din besked, de passager en søgning finder til chattens model. Dens afviklingsmiljø ({runtime}) kommer fra dette websted.',
  'od.consentImages':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her, på grafikchippen: beskrivelserne af dine billeder sendes ingen steder hen, og det er gratis. Den laver et kvadratisk billede på 384 × 384 pixel på et par minutter. Dens kørselsmiljø ({runtime}) kommer fra dette websted. Billedet, den laver, går videre som ethvert billede: til chattens model, hvis den læser billeder.',
  'od.consentImagesCpu':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her, på processoren: beskrivelserne af dine billeder sendes ingen steder hen, og det er gratis. Den laver et kvadratisk billede på 512 × 512 pixel på et par minutter. Dens kørselsmiljø ({runtime}) kommer fra dette websted. Billedet, den laver, går videre som ethvert billede: til chattens model, hvis den læser billeder.',
  'od.consentImages512':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her, på grafikchippen: beskrivelserne af dine billeder sendes ingen steder hen, og det er gratis. Den laver et kvadratisk billede på 512 × 512 pixel på et par minutter. Dens kørselsmiljø ({runtime}) kommer fra dette websted. Billedet, den laver, går videre som ethvert billede: til chattens model, hvis den læser billeder.',
  'od.consentImages1024':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her, på grafikchippen: beskrivelserne af dine billeder sendes ingen steder hen, og det er gratis. Den laver et kvadratisk billede på 1024 × 1024 pixel på et par minutter. Dens kørselsmiljø ({runtime}) kommer fra dette websted. Billedet, den laver, går videre som ethvert billede: til chattens model, hvis den læser billeder.',
  'od.consentSpeech':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her, på grafikchippen: dit klip og teksten, den læser, sendes ingen steder hen, og det er gratis. Den taler kun engelsk. Dens kørselsmiljø ({runtime}) kommer fra dette websted.',
  'od.consentSpeechMany':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her, på grafikchippen: dit klip og teksten, den læser, sendes ingen steder hen, og det er gratis. Dens kørselsmiljø ({runtime}) kommer fra dette websted.',
  'od.consentReader':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her: teksten, den læser, sendes ingen steder hen, og det er gratis. Dens afviklingsmiljø ({runtime}) kommer fra dette websted.',
  'od.license': 'Licens: {license}.',
  'od.imageLicence':
    '{license}: enhver lovlig brug, også kommerciel, men ikke de former for brug, som bilag A forbyder - blandt andet militær brug, skade på mindreårige, chikane, desinformation og diskrimination.',
  'od.imageLicenceRail':
    '{license}: enhver lovlig brug, også kommerciel, men ikke de former for brug, som bilag A forbyder - blandt andet skade på mindreårige, chikane, desinformation og diskrimination.',
  'od.imageLicenceGemma':
    '{license}; dens tekstkoder, Gemma 2, under Gemmas brugsvilkår: enhver lovlig brug, også kommerciel, men ikke de anvendelser dens politik for forbudt brug forbyder - blandt andet at skade mindreårige, chikane, desinformation, at udgive sig for andre og seksuelt eksplicit indhold.',
  'od.ttsLicence':
    '{license}: enhver lovlig brug, også kommerciel, men ikke de anvendelser, dets bilag A forbyder - blandt andet at skade mindreårige, desinformation, chikane, at udgive sig for en anden uden samtykke og at udgive dens tale for ikke maskinskabt.',
  'od.heavy':
    'En stor model til denne enhed: på en iPhone eller en enhed med lidt hukommelse kan browseren lukke fanen, mens den kører. Prøv den først på noget kort.',
  'od.download': 'Hent ({size})',
  'od.start': 'Hent modellen ({size})…',
  'od.semNote':
    'Teksten i de indekserede filer og chats gøres til vektorer af {model} på denne enhed: intet sendes for det, og det er gratis. Det, en søgning finder, går stadig til chattens model, som med enhver udbyder. Første gang tager det et stykke tid.',
  'od.semSwitchAsk':
    'Skift til {model} på denne enhed? Hele dit indeks laves om til vektorer igen af den - intet sendes, men det tager et stykke tid - og de vektorer, der er lavet indtil nu, slettes.',
  'od.semSwitch': 'Skift og lav igen',
  'od.first': 'Hent først modellen for at slå det til.',
  'od.sttModel': 'Model på denne enhed',
  'od.sttNote':
    'Din stemme gøres til tekst af Whisper på denne enhed: optagelsen sendes ikke, og det er gratis; teksten går derefter til chattens model som alt, hvad du skriver. Whisper får appens sprog ({language}) og genkender ikke andre: vil du diktere på et andet sprog, så skift appens sprog ({where}) eller vælg en udbyder. Whisper base er hurtigere; Whisper small laver færre fejl (på russisk omkring halvt så mange), men er tre gange så stor at hente og at køre.',
  'od.sttMissing': 'modellen er ikke på denne enhed (hent den under Indstillinger → Stemme)',
  'od.sttFailed': 'modellen på denne enhed kunne ikke køre (browseren mangler måske hukommelse)',
  'od.sttTimeout': 'modellen på denne enhed tog for lang tid og blev stoppet',
  'od.sttAbsent':
    'Talegenkendelse er sat til denne enhed, men {model} er her ikke - slettet, ryddet af browseren, eller det er en anden enhed. Hent den herunder, eller vælg en udbyder: indtil da er der ingen talegenkendelse.',
  'od.offline': 'Den virker offline: modellen og dens afviklingsmiljø gemmes her.',
  'od.gpuOnly':
    '{model} kører kun på grafikchippen (WebGPU), og denne browser har ingen, den må bruge: den tilbydes ikke her - på processoren ville den være alt for langsom. Vælg en anden model.',
  'od.gpuFirst':
    'Den kører på grafikchippen (WebGPU) med sit eget kørselsmiljø ({size}) fra dette websted: det hentes med den første model, der skal bruge det, og gemmes sammen med den.',
  'od.sttGpu':
    'Whisper large v3 turbo laver færrest fejl af de tre; den kører på grafikchippen (WebGPU) og er den største download ({size}).',
  'od.englishOnly': 'Kun engelsk',
  'od.languages': 'Sprog: {list}',
  'od.languagesMany': 'Omkring 100 sprog',
  'od.attribution': 'Kreditering: {text}',
  'od.f16Only':
    '{model} kræver 16-bit beregning på grafikchippen (shader-f16), som denne ikke har: den tilbydes ikke her. Vælg en anden model.',
  'od.gpuMemoryUnsure':
    '{model} kræver omkring {memory} grafikhukommelse, hvilket denne browser ikke kan kontrollere før downloadet: på en svagere grafikchip starter den måske ikke.',
  'od.sttNoteEnglish':
    'Din stemme gøres til tekst af {model} på denne enhed: optagelsen sendes ikke, og det er gratis; teksten går derefter til chattens model som alt, hvad du skriver. {model} forstår kun engelsk: til et andet sprog skal du vælge en anden model eller en udbyder.',
  'od.sttNoteGiven':
    'Din stemme gøres til tekst af {model} på denne enhed: optagelsen sendes ikke, og det er gratis; teksten går derefter til chattens model som alt, hvad du skriver. {model} får appens sprog ({language}) og genkender ikke andre: vil du diktere på et andet sprog, så skift appens sprog ({where}) eller vælg en udbyder.',
  'od.sttNoteAuto':
    'Din stemme gøres til tekst af {model} på denne enhed: optagelsen sendes ikke, og det er gratis; teksten går derefter til chattens model som alt, hvad du skriver. {model} finder selv sproget blandt dem, dens række nævner.',
  'od.sttMore': 'Andre modeller til tale til tekst',
  'od.ttsMore': 'Stemmemodeller på denne enhed',
  'od.mayEvict':
    'Browseren kan fjerne den, når enheden mangler plads - og Safari, for et websted der ikke er føjet til hjemmeskærmen, efter 7 dage uden besøg. Den kan hentes igen.',
  'od.noSpace':
    'Ikke plads nok: browseren giver dette websted {free}, og modellen kræver {size}. Frigør plads, eller vælg en udbyder.',
  'od.deleteAskSearch':
    'Slet {model} ({size}) fra denne enhed? Søgning efter betydning slås fra, og dens vektorer slettes. Du kan hente den igen og slå den til.',
  'od.deleteAskVoice':
    'Slet {model} ({size}) fra denne enhed? Talegenkendelse på denne enhed stopper, til du henter den igen - ingen udbyder tager over.',
  'od.deleteAskImages':
    'Slet {model} ({size}) fra denne enhed? Billeder på denne enhed stopper, indtil du henter den igen - ingen udbyder tager over.',
  'od.deleteAskSpeech':
    'Slet {model} ({size}) fra denne enhed? Dine stemmer på denne enhed holder op med at læse, til du henter den igen; enhedens stemme læser i stedet.',
  'od.deleteAskReader':
    'Slet {model} ({size}) fra denne enhed? Den holder op med at læse højt, indtil du henter den igen; enhedens stemme læser i stedet.',
  'od.cloneFailed':
    'din stemme på denne enhed kunne ikke læse det (enheden mangler måske hukommelse)',
  'od.errMissing':
    'Talebeskeden kunne ikke transskriberes: modellen er ikke på denne enhed (hent den under Indstillinger → Stemme).',
  'od.errTimeout':
    'Talebeskeden kunne ikke transskriberes: modellen på denne enhed tog for lang tid og blev stoppet.',
  'od.errFailed':
    'Talebeskeden kunne ikke transskriberes: modellen på denne enhed kunne ikke køre (browseren mangler måske hukommelse).',
  'ks.semSends':
    'Når det er slået til, sendes teksten fra dine indekserede filer og chats til {provider} ({model}) med din nøgle, nogle dele ad gangen, og laves om til vektorer - lister af tal, der står for betydningen. Hver søgning sender også sin forespørgsel. Vektorerne bliver på denne enhed; en backup indeholder dem ikke (de laves igen ud fra teksten). Slår du det fra, slettes de.',
  'ks.semSwitchAsk':
    'Skift til {provider} ({model})? Teksten i hele dit indeks sendes dertil igen med din nøgle, og de vektorer, der er lavet indtil nu, slettes.',
  'ks.semSwitch': 'Skift og send igen',
  'ks.semCost':
    'At sende for det, indekset rummer nu: omkring {tokens} tokens, omkring {cost} til udbyderens listepris.',
  'ks.semCostUnknown': 'At sende for det, indekset rummer nu: omkring {tokens} tokens.',
  'ks.semProgress': 'Dele af indekset med vektorer: {embedded} af {chunks}.',
  'ks.semStarting': 'Starter, når en chat er åben.',
  'ks.semBuilding': 'Laver vektorer, nogle dele ad gangen…',
  'ks.semWaiting': 'Udbyderens grænse pr. minut er nået: prøver igen om et minut.',
  'ks.semDone': 'Klar: hele indekset søges også efter betydning.',
  'ks.semPaused': 'Stoppet: intet sendes, før du fortsætter (eller åbner appen igen).',
  'ks.semFull': 'Grænsen på {max} vektorer er nået: resten af indekset søges kun efter ord.',
  'ks.semFailed': 'Stoppet: {reason} Søgning efter ord virker som før.',
  'ks.semFail.refused': 'udbyderen afviste nøglen.',
  'ks.semFail.quota': 'udbyderens kvote er brugt.',
  'ks.semFail.noBalance': 'kontoen har ingen saldo tilbage.',
  'ks.semFail.notOffered': 'denne model er ikke tilgængelig for denne nøgle.',
  'ks.semFail.network': 'udbyderen svarede ikke.',
  'ks.semFail.unusable':
    'modellen sendte vektorer, der ikke kan gemmes (en anden størrelse end den bedte om eller end de gemte): vælg en anden embedding-model.',
  'ks.semFail.failed': 'udbyderens svar kunne ikke bruges.',
  'ks.semFail.deviceMissing': 'modellen er ikke længere på denne enhed.',
  'ks.semFail.deviceFailed':
    'modellen på denne enhed kunne ikke køre (browseren mangler måske hukommelse).',
  'ks.semQueryFailed': 'Den seneste søgning kunne ikke bruge betydning og søgte kun efter ord.',
  'ks.semSent': 'Sendt fra denne side indtil nu: {tokens} tokens.',
  'ks.semSentAbout': 'Sendt fra denne side indtil nu: omkring {tokens} tokens.',
  'ks.semStop': 'Stop',
  'ks.semResume': 'Fortsæt',
  'ks.semRetry': 'Prøv igen',
  'sk.title': 'Færdigheder',
  'sk.lead':
    'En færdighed er et sæt instruktioner til en type opgave. Assistenten ser beskrivelsen af hver færdighed og læser resten, kun når en opgave har brug for det.',
  'sk.dataNote':
    'Alt i en færdighed er tekst. Appen kører intet fra den: assistenten kan læse dens filer og kører kun kode i sin egen sandkasse, efter at have spurgt dig. En færdighed, du tilføjer, er dit eget ansvar.',
  'sk.builtin': 'Indbyggede',
  'sk.yours': 'Dine færdigheder',
  'sk.none': 'Du har ikke tilføjet nogen færdigheder endnu.',
  'sk.add': 'Tilføj en færdighed',
  'sk.addHint':
    'En Markdown-fil (.md) eller et .zip- eller .skill-arkiv med en eller flere færdighedsmapper (hver med en SKILL.md).',
  'sk.use': 'Brug færdigheden {name}',
  'sk.view': 'Vis',
  'sk.delete': 'Slet',
  'sk.deleteConfirm': 'Slet færdigheden {name} fra denne enhed?',
  'sk.files': 'Filer: {count}',
  'sk.skipped': 'Udeladt (ikke tekst): {count}',
  'sk.reviewTitle': 'Føj til dine færdigheder',
  'sk.name': 'Navn',
  'sk.description': 'Hvornår den bruges',
  'sk.save': 'Tilføj',
  'sk.replace': 'Erstat den færdighed, du allerede har med dette navn',
  'sk.err.type': 'Vælg en .md-, .zip- eller .skill-fil.',
  'sk.err.archive': 'Denne fil er ikke et ZIP-arkiv, eller den er beskadiget.',
  'sk.err.big':
    'Arkivet er for stort: for mange filer, for mange bytes, eller det pakkes ud til langt mere end sin størrelse.',
  'sk.err.entry':
    'Arkivet har en post, der ikke kan bruges: en sti uden for arkivet, et link eller det samme navn to gange.',
  'sk.err.encrypted': 'Arkivet er beskyttet med en adgangskode. Fjern adgangskoden, og prøv igen.',
  'sk.err.method':
    'Arkivet bruger en komprimering, som denne app ikke kan læse. Gem det som en almindelig ZIP.',
  'sk.err.noSkill': 'Der blev ikke fundet nogen SKILL.md i arkivet.',
  'sk.err.frontmatter':
    'SKILL.md skal være tekst, der begynder med et navn og en beskrivelse mellem ----linjer.',
  'sk.err.name':
    'Et navn består af små latinske bogstaver, cifre og enkelte bindestreger, op til 64 tegn.',
  'sk.err.description': 'Der skal være en beskrivelse, op til 1024 tegn.',
  'sk.err.size': 'Færdigheden er for stor.',
  'sk.err.builtin': 'En indbygget færdighed har dette navn. Vælg et andet.',
  'sk.err.limit': 'Appen gemmer ikke flere færdigheder. Slet en først.',
  'mcp.title': 'MCP-servere',
  'mcp.lead':
    'Tilslut dine egne værktøjsservere (Model Context Protocol, over HTTP). Assistenten kan så kalde deres værktøjer, og det, den sender, går til den server. En server, du tilføjer, er dit eget ansvar.',
  'mcp.empty': 'Ingen servere endnu.',
  'mcp.add': 'Tilføj en server',
  'mcp.url': 'Adresse',
  'mcp.name': 'Navn (valgfrit)',
  'mcp.auth': 'Godkendelse',
  'mcp.authNone': 'Ingen',
  'mcp.authHeaders': 'Headere',
  'mcp.authOauth': 'Log ind (OAuth)',
  'mcp.headerName': 'Headernavn',
  'mcp.headerValue': 'Værdi',
  'mcp.headerAdd': 'Tilføj en header',
  'mcp.headersNote':
    'Værdierne krypteres og gemmes på denne enhed, ligesom dine nøgler. De sendes kun til denne server.',
  'mcp.oauthNote':
    'Du sendes til serverens loginside og føres tilbage hertil. Loginnet gemmes krypteret på denne enhed.',
  'mcp.connecting': 'Forbinder…',
  'mcp.needsAuth': 'Login er nødvendigt',
  'mcp.notConnected': 'Ikke forbundet',
  'mcp.use': 'Brug serveren {name}',
  'mcp.reconnect': 'Forbind igen',
  'mcp.refresh': 'Opdater værktøjer',
  'mcp.refreshHint':
    'Læser serverens værktøjer, færdigheder og apps igen over den samme forbindelse: intet nyt login, og en chat, der svarer, beholder sine værktøjer, til den er færdig. Kan serveren ikke vise dem igen, forbindes den forfra: dens værktøjer er væk et øjeblik, og et kald i mellemtiden kan mislykkes.',
  'mcp.remove': 'Fjern',
  'mcp.removeConfirm': 'Fjern {name} fra denne enhed sammen med dens headere og login?',
  'mcp.signIn': 'Log ind',
  'mcp.signOut': 'Log ud',
  'mcp.tools': 'Værktøjer: {count}',
  'mcp.readOnly': 'skrivebeskyttet',
  'mcp.toolsNote':
    'Hvert værktøj følger chattens tilladelsestilstand (nu: {mode}), medmindre du giver det sin egen tilladelse. Dens apps kald følger samme tilstand. “Spørg altid” spørger hver gang, også i Auto, også for apps. Blokeret: assistenten får det ikke tilbudt, og dets apps kald afvises. En ændring gælder fra næste besked.',
  'mcp.tool.appOnly': 'kun til appen',
  'mcp.tool.destructive': 'kan slette data',
  'mcp.tool.hasApp': 'har en brugerflade',
  'mcp.tool.appOff': 'Dens brugerflade vises ikke: apps er slået fra for denne server.',
  'mcp.perm.for': 'Tilladelse for {name}',
  'mcp.perm.mode': 'Efter tilstand',
  'mcp.perm.allow': 'Tillad altid',
  'mcp.perm.ask': 'Spørg altid',
  'mcp.perm.deny': 'Bloker',
  'mcp.perm.warn':
    'Dette værktøj kan slette eller ændre data på serveren. Med “Tillad altid” kører det uden at spørge, i alle tilstande.',
  'mcp.perm.warnConfirm': 'Tillad alligevel',
  'mcp.perm.badName':
    'Der kan ikke gemmes en tilladelse for dette værktøjs navn (for langt eller med tegn, der ikke kan gemmes), så det følger tilstanden.',
  'mcp.perm.full':
    'Denne server har allerede {max} egne tilladelser. Sæt først én tilbage til “Efter tilstand”.',
  'mcp.perm.notListed':
    'Serveren viser ikke dette værktøj nu. Opdater dens værktøjer, og prøv igen.',
  'mcp.perm.shared':
    'Et andet værktøj på denne server har samme navn for assistenten: den strengeste af deres to tilladelser gælder for begge.',
  'mcp.perm.kept':
    'Værktøjer, som serveren ikke viser nu, men som har en tilladelse: {count}. Deres “Spørg altid” og “Bloker” gælder igen, hvis den viser dem; en “Tillad altid” forsvinder med sit værktøj.',
  'mcp.perm.forget': 'Glem dem',
  'mcp.perm.custom': 'Tilpasset',
  'mcp.perm.forGroup': 'Tilladelse for hvert værktøj i “{group}”',
  'mcp.perm.forAll': 'Tilladelse for hvert værktøj på serveren {name}',
  'mcp.perm.warnMany':
    'Værktøjer her, der kan slette eller ændre data på serveren: {count}. Med “Tillad altid” kører de uden at spørge, i alle tilstande.',
  'mcp.perm.batchFull':
    'En server gemmer højst {max} egne tilladelser, og dette ville give {count}. Intet blev ændret: vælg for en mindre gruppe, eller sæt først nogle værktøjer tilbage til “Efter tilstand”.',
  'mcp.perm.batchNotListed':
    'Serveren viser ikke nogle af disse værktøjer nu. Intet blev ændret: opdater dens værktøjer, og prøv igen.',
  'mcp.perm.batchBadName':
    'Der kan ikke gemmes en tilladelse for nogle af disse værktøjers navne. Intet blev ændret.',
  'mcp.groupsNote':
    'Hvert værktøj er kun i én gruppe, den første der passer: “Kun til appen”, “Ændrer eller sletter data” (med brugerflade eller uden), “Interaktive”, “Skrivebeskyttede”. Så “Tillad altid” på “Interaktive” eller “Skrivebeskyttede” dækker aldrig et værktøj, der skriver. En gruppes tilladelse sættes på hvert af dens værktøjer; et værktøj ændret for sig selv gør gruppen “Tilpasset”, og et, serveren tilføjer senere, starter “Efter tilstand”.',
  'mcp.group.all': 'Alle værktøjer',
  'mcp.group.app': 'Kun til appen',
  'mcp.group.write': 'Ændrer eller sletter data',
  'mcp.group.interactive': 'Interaktive',
  'mcp.group.read': 'Skrivebeskyttede',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Værktøjer i denne gruppe',
  'mcp.group.shown': 'Matcher: {shown} af {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Find et værktøj efter navn',
  'mcp.filterNote':
    'Filteret gør kun listen kortere: en gruppes tilladelse og “Alle værktøjer” sættes stadig på hvert værktøj i gruppen eller på serveren, vist eller ej.',
  'mcp.now.assistant': 'Nu, for assistenten: {what}',
  'mcp.now.app': 'Nu, for dens app: {what}',
  'mcp.effect.runs': 'kører uden at spørge',
  'mcp.effect.asks': 'spørger dig først',
  'mcp.effect.blocked': 'blokeret',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Spørg',
  'mcp.mode.askAll': 'Spørg altid',
  'mcp.mode.readOnly': 'Kun læsning',
  'mcp.skills': 'Færdigheder fra denne server',
  'mcp.skillsFor': 'Færdigheder fra serveren {name}',
  'mcp.skillsNote':
    'Eksperimentelt. Serverens færdigheder tilbydes assistenten, og du bliver spurgt i chatten, før teksten i en af dem når den. Når du slår det til, forbindes der igen, med den nyere protokol (2026-07-28), hvis serveren har den.',
  'mcp.apps': 'Apps fra denne server',
  'mcp.appsFor': 'Apps fra serveren {name}',
  'mcp.appsNote':
    'Et værktøjs egen brugerflade, vist i chatten i en afskærmet ramme på et andet websted (agent-demo-apps.dudko.workers.dev): den kan ikke læse denne chat, dine nøgler eller dine filer. Dens værktøjer følger den tilladelse, du har valgt for værktøjer: under Auto kører de uden at spørge, under Spørg venter en ændring på dit svar, og under Kun læsning bliver den afvist. En tilladelse, du giver et enkelt værktøj på listen nedenfor, går forud for tilstanden. Slået fra som standard.',
  'mcp.questionsNote':
    'Under et værktøjskald kan en server bede dig udfylde en formular. Dit svar går kun til den server: aldrig til assistenten, og det gemmes ikke.',
  'mcp.err.url':
    'Indtast en webadresse som https://example.com/mcp, uden brugernavn eller adgangskode i den.',
  'mcp.err.insecure': 'Kun https://-adresser kan bruges (http:// virker kun for localhost).',
  'mcp.err.duplicate': 'Denne server er allerede på listen.',
  'mcp.err.header':
    'Hver header skal have et navn og en værdi på én linje. Nogle navne sættes af browseren og kan ikke bruges.',
  'mcp.err.limit': 'Appen gemmer ikke flere servere. Fjern en først.',
  'mcp.err.noAnswer':
    'Intet svar fra serveren. Den kan ikke nås, eller den tillader ikke anmodninger fra {origin} (dens CORS-indstillinger skal tillade denne adresse).',
  'mcp.err.corsHeaders':
    'Nogle anmodninger fik intet svar. Serveren, eller dens loginserver, skal tillade {origin} og anmodningernes headere i sine CORS-indstillinger.',
  'mcp.err.elsewhere': 'Serveren henviste appen til en anden adresse ({host}). Den følges ikke.',
  'mcp.err.unauthorized':
    'Serveren afviste anmodningen ({status}). Tjek headerne, eller vælg login.',
  'mcp.err.status': 'Serveren svarede med en fejl ({status}).',
  'mcp.err.timeout': 'Serveren svarede ikke i tide.',
  'mcp.err.failed': 'Kunne ikke forbinde: dette svarer ikke som en MCP-server.',
  'mcp.err.notSaved':
    'Browseren gemte ikke dette: dens lager til dette websted er fuldt eller ikke tilgængeligt. Intet blev ændret.',
  'mcp.err.oauth': 'Loginnet blev ikke gennemført. Prøv igen.',
  'pwa.install': 'Installer appen',
  'pwa.installShort': 'Installer',
  'pwa.iosHint': 'Installér sådan: tryk på Del, og vælg "Føj til hjemmeskærm".',
  'pwa.installed': 'Appen er installeret på denne enhed.',
  'pwa.updateReady': 'En ny version af appen er klar.',
  'pwa.reload': 'Genindlæs',
  'tabs.wiped':
    'Alt på denne enhed blev slettet i en anden fane i appen, så denne fane er startet forfra.',
  'tabs.restored':
    'En sikkerhedskopi blev gendannet i en anden fane i appen, så denne fane er startet forfra med den.',
  'outdated.data':
    'Dine data er her stadig, på denne enhed. En nyere version af appen har overtaget dem, og denne ældre side kan ikke læse dem. Genindlæs for at få den nyere version.',
  'outdated.still':
    'Det er stadig den ældre version. Luk appens andre faner og vinduer, tjek at du er online, og genindlæs.',
  'app.crashed': 'Noget gik galt på denne skærm.',
  'app.resetChat': 'Nulstil denne chat',
  'pwa.offline':
    'Du er offline. Appen åbner også uden net, men svar kræver forbindelse til udbyderen.',
  'dec.title': 'Beslutninger',
  'dec.lead':
    'En lille, hurtig model besvarer agentens lukkede spørgsmål - skal en besked have en plan, er arbejdet færdigt - og overlader dem til chattens model, når den ikke er sikker.',
  'dec.off': 'Fra',
  'dec.sends':
    'Hvert spørgsmål - din besked, planen, resultaterne indtil nu - sendes til {provider} med din nøgle.',
  'dec.sendsServer':
    'Hvert spørgsmål sendes til din server {provider}, som skal returnere token-sandsynligheder (logprobs); en server uden dem bruges ikke.',
  'dec.sendsDevice':
    'Besvares på denne enhed: intet sendes. En lille klassifikator - den svarer kun, når den er sikker.',
  'od.consentDecisions':
    '{size} fra Hugging Face (huggingface.co), gemt i denne browser på denne enhed. Den kører her: det, den læser, sendes ingen steder hen for den. Den besvarer agentens lukkede spørgsmål kun, når den er sikker, og overlader resten til chattens model. Dens køretidsmiljø ({runtime}) kommer fra dette websted.',
  'od.deleteAskDecisions':
    'Slet {model} ({size}) fra denne enhed? Beslutninger på denne enhed stopper, indtil du henter den igen.',
  'self.chatModel': 'Chatmodel',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Færdighed: {name}',
  'self.connectMcp': 'Forbind en MCP-server',
  'self.connectMcpText':
    'Tilføjer en server efter dens adresse. Nøgle eller login indtaster du selv i appen.',
  'self.connectMcpNote': 'Forbind kun en server, du stoler på: det, den svarer, går til modellen.',
  'self.serverOff': 'Slå en MCP-server fra',
  'self.serverOffText': 'Serveren bliver på listen; assistenten får ikke længere dens værktøjer.',
  'self.server': 'Server',
  'self.connectProvider': 'Åbn formularen til at forbinde en udbyder',
  'self.connectProviderText': 'Nøglen skriver du selv dér; assistenten ser den aldrig.',
  'self.provider': 'Udbyder',
  'self.openSettings': 'Åbn en side i indstillingerne',
  'self.openSettingsText': 'Viser siden; ændrer intet af sig selv.',
  'self.page': 'Side',
  'self.toolsWhere':
    'Du ser hver ændring, før den foretages. Sættes op på fanen “MCP-servere” under “Appindstillinger”.',
}

export default da
