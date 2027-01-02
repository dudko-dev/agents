import type { Catalog } from '../en.ts'

/** Norsk bokmål. Med «du», som i norske apper. */
const nb: Catalog = {
  'onb.title': 'Din assistent, rett i nettleseren',
  'onb.lead':
    'Koble til en modelleverandør med din egen API-nøkkel. Nøkkelen krypteres og lagres på denne enheten, og den sendes bare til den leverandøren.',
  'onb.pick': 'Velg en leverandør',
  'onb.more': 'Du kan koble til flere leverandører senere i innstillingene.',
  'prov.google': 'Gemini-modeller. Det finnes et gratisnivå.',
  'prov.anthropic': 'Claude-modeller.',
  'prov.openai': 'GPT-modeller.',
  'prov.openrouter': 'Én nøkkel til modeller fra mange selskaper.',
  'prov.deepseek': 'DeepSeek-modeller.',
  'prov.qwen': 'Qwen-modeller fra Alibaba Cloud.',
  'prov.kimi': 'Kimi-modeller fra Moonshot AI.',
  'prov.cloudflareGateway':
    'Din Cloudflare AI Gateway: modeller fra mange leverandører bak én adresse, pluss bilder og tale fra Workers AI.',
  'prov.local':
    'Dine egne OpenAI-kompatible servere - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, en gateway: én eller flere, for chat, bilder eller tale. Vanligvis uten nøkkel; på denne datamaskinen forlater ingenting maskinen.',
  'prov.localName': 'Din server (OpenAI-kompatibel)',
  'srv.add': 'Legg til en server',
  'srv.edit': 'Rediger',
  'srv.editTitle': 'Rediger {server}',
  'srv.rowBlurb': 'Din egen OpenAI-kompatible server.',
  'srv.removeConfirm':
    'Fjerne {server}? Adresse, nøkkel, ekstra hoder, modelliste og egne stemmer slettes fra denne enheten, og stemmene som er laget på den, slettes på serveren der API-et kan.',
  'srv.name': 'Navn',
  'srv.nameHint': 'Hva appen kaller serveren, for eksempel «Ollama» eller «Bilder».',
  'srv.nameTaken': 'En annen av serverne dine har dette navnet.',
  'srv.addressHelp':
    'https:// virker med alle verter. Vanlig http:// virker bare med localhost og 127.0.0.1: denne siden lastes over https, og nettleseren blokkerer forespørslene dens til alle andre http-adresser (blandet innhold).',
  'srv.keepSecret':
    'La stå tomt for å beholde den lagrede verdien. Den beholdes bare så lenge adressen er den samme.',
  'srv.headerName': 'Hodenavn',
  'srv.headerValue': 'Verdi',
  'srv.headerAdd': 'Legg til et hode',
  'srv.headerRemove': 'Fjern dette hodet',
  'prov.webllmName': 'Chat på denne enheten',
  'prov.webllm':
    'En chatmodell i nettleseren din, lastet ned én gang fra Hugging Face og GitHub: ingen nøkkel, og det du skriver til den, blir på enheten. Bare chat - ingen bilder, nettsøk eller tale gjennom den.',
  'key.title': 'Koble til {provider}',
  'key.apiKey': 'API-nøkkel',
  'key.getKey': 'Hvor du får en nøkkel',
  'key.show': 'Vis',
  'key.hide': 'Skjul',
  'key.connect': 'Koble til',
  'key.checking': 'Sjekker…',
  'key.back': 'Tilbake',
  'key.note':
    'For å sjekke nøkkelen ber appen leverandøren om listen over modeller. Deretter lagres nøkkelen kryptert i denne nettleseren.',
  'key.required': 'Fyll ut dette feltet.',
  'key.region': 'Region',
  'key.regionHint': 'En nøkkel virker bare i regionen der den ble opprettet.',
  'key.baseUrl': 'Serveradresse',
  'key.baseUrlHint':
    'Den OpenAI-kompatible adressen. Vanlig http bare på localhost eller 127.0.0.1.',
  'key.baseUrlHintApp': 'Den OpenAI-kompatible adressen.',
  'key.plainHttp': 'Vanlig http: nøkkelen og chatten sendes ukryptert over dette nettverket.',
  'key.apiKeyOptional': 'API-nøkkel (valgfri)',
  'key.apiKeyOptionalHint': 'Bare hvis serveren ber om en. Den sendes bare til denne adressen.',
  'key.window': 'Kontekstvindu (tokens)',
  'key.windowHint':
    'Oppgi vinduet serveren ble startet med (hjelpen under viser hvordan). Tom: det serveren oppgir, ellers 4 096.',
  'key.tools': 'Verktøykall',
  'key.toolsHint': 'Er du usikker, behold den første: den fungerer med alle modeller.',
  'key.images': 'Bilder',
  'key.imageModel': 'Bildemodell (valgfritt)',
  'key.imageModelHint':
    'Modellen på serveren din som lager bilder (POST /v1/images/generations). Tom: en som har det i navnet, finnes i listen.',
  'key.imageEdits': 'Referansebilder',
  'key.speechModel': 'Talemodell (valgfritt)',
  'key.speechModelHint':
    'Modellen serveren din leser opp med (POST /v1/audio/speech), for eksempel tts-1-hd. Tom: en som har det i navnet, finnes i listen.',
  'key.headers': 'Ekstra hoder (valgfritt)',
  'key.headersHint':
    'Sendes bare til adressen til denne serveren - for eksempel CF-Access-Client-Id og CF-Access-Client-Secret for en gateway bak Cloudflare Access. En slik gateway må også tillate dette nettstedets opprinnelse i CORS-innstillingene.',
  'cfg.address': 'Adressen til gatewayen',
  'cfg.addressHint':
    'Adressen til gatewayen din på ditt eget domene, for eksempel https://ai.example.com - med eller uten /compat.',
  'cfg.token': 'Gateway-token (valgfritt)',
  'cfg.tokenHint':
    'Bare for en gateway med autentisering: AI Gateway → gatewayen din → Settings → Authenticated Gateway → Create token. Sendes som cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (valgfritt)',
  'cfg.accessIdHint':
    'Bare for en gateway bak Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (valgfritt)',
  'cfg.accessSecretHint':
    'Vises én gang, når tjenestetokenet opprettes. Fyll ut begge Access-feltene eller ingen av dem.',
  'cfg.imageModel': 'Bildemodell (valgfritt)',
  'cfg.imageModelHint':
    'ID-en til en Workers AI-modell, for eksempel @cf/black-forest-labs/flux-1-schnell. Listen fra gatewayen nevner ingen bildemodeller, så noen få kjente tilbys likevel.',
  'cfg.help':
    'Bruk en gateway på ditt eget domene (AI Gateway → gatewayen din → Domains) som tillater {origin}. En nettleser kan ikke kalle gateway.ai.cloudflare.com: den lar ikke et annet nettsted lese svarene sine.',
  'cfg.docs': 'Dokumentasjon for Cloudflare AI Gateway',
  'region.international': 'Internasjonal',
  'region.singapore': 'Internasjonal (Singapore)',
  'region.china': 'Kina',
  'region.beijing': 'Kina (Beijing)',
  'opt.toolsPrompted': 'Via instruksjoner (alle modeller)',
  'opt.toolsNative': 'Innebygd funksjonskall',
  'opt.imagesNo': 'Modellene leser bare tekst',
  'opt.imagesYes': 'Modellene leser også bilder',
  'opt.editsNo': 'Bare ut fra en beskrivelse',
  'opt.editsYes': 'Også ut fra bildene dine (/v1/images/edits)',
  'local.note':
    'For å sjekke adressen ber appen serveren om listen over modeller. Deretter lagres adressen og nøkkelen kryptert i denne nettleseren.',
  'local.test': 'Test tilkoblingen',
  'local.testing': 'Tester…',
  'local.testOk': 'Serveren på {url} svarer. Modeller: {count} - {models}',
  'local.testImages': 'Lager bilder: {models}',
  'local.help.title': 'Slik starter du serveren for denne siden',
  'local.help.intro':
    'Appen kaller serveren direkte fra denne siden: ingenting går via andre. Start serveren, la den godta denne siden ({origin}), og skriv inn adressen over.',
  'local.help.address': 'Adresse:',
  'local.help.allow': 'La den godta denne siden:',
  'local.help.ollamaMac': 'macOS-appen: kjør dette, og start deretter Ollama på nytt:',
  'local.help.ollamaLinux':
    'Linux-tjeneste: kjør systemctl edit ollama.service, legg til denne linjen under [Service], så systemctl daemon-reload og start Ollama på nytt:',
  'local.help.lmstudioApp':
    'I appen: Developer → Server Settings → Enable CORS. Eller start serveren med:',
  'local.help.llamaNote':
    'Den godtar alle sider med mindre den kjører med --tools, --agent eller MCP; nyere versjoner lytter på port 9931.',
  'local.help.window':
    'Angi kontekstvinduet serveren faktisk bruker (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge og Firefox kan spørre om dette nettstedet får nå enheter på nettverket ditt: tillat det.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) lar ikke et nettsted nå en server på datamaskinen din: bruk Chrome, Edge eller Firefox.',
  'local.help.lan':
    'En server på en annen datamaskin i nettverket (http://192.168…) avvises av nettlesere og av appens sikkerhetspolicy: gi den en https-adresse.',
  'local.help.more': 'Mer i appens veiledning',
  'err.unauthorized':
    'Leverandøren godtok ikke nøkkelen ({status}). Sjekk at hele nøkkelen ble kopiert.',
  'err.forbidden': 'Nøkkelen har ikke tilgang til dette (403). Sjekk tillatelsene dens.',
  'err.rateLimited':
    'Leverandøren avviser foreløpig (429): for mange forespørsler, eller kvoten er brukt opp.',
  'err.noBalance':
    'Leverandøren avslo: saldoen på kontoen er brukt opp ({status}). Fyll på hos leverandøren og prøv igjen.',
  'err.contentFilter':
    'Leverandørens innholdsfilter avviste denne forespørselen ({status}). Formuler den annerledes og prøv igjen.',
  'err.notFound': 'Leverandøren kjenner ikke denne adressen (404).',
  'err.server': 'Leverandøren svarte med en feil ({status}). Prøv igjen om litt.',
  'err.network':
    'Fikk ikke kontakt med leverandøren. Sjekk tilkoblingen; en nettleserutvidelse kan også blokkere forespørselen.',
  'err.offline': 'Du er frakoblet. Koble til, og prøv igjen.',
  'err.noModels': 'Nøkkelen virker, men leverandøren har ingen chatmodell som kan kalle verktøy.',
  'err.badResponse': 'Leverandøren svarte annerledes enn appen ventet.',
  'err.invalidCredential':
    'Noen av opplysningene har ikke formen leverandøren bruker. Sjekk dem og prøv igjen.',
  'err.localUnreachable':
    'Ingenting svarte på {url}. Sjekk at serveren kjører på denne adressen og porten. I Safari kan et nettsted ikke nå datamaskinen din: bruk Chrome, Edge eller Firefox.',
  'err.localCors':
    'Serveren på {url} svarte, men avviste denne siden (CORS). La den godta {origin} - {fix} - og start den på nytt.',
  'err.localBlocked':
    'Nettleseren lar ikke dette nettstedet nå {url}. Tillat tilgang til nettverket eller denne enheten i nettstedsinnstillingene (ved adressefeltet), og prøv igjen.',
  'err.localUrlInvalid':
    'Dette er ikke en serveradresse. Skriv for eksempel http://localhost:11434/v1.',
  'err.localUrlScheme': 'Bare http://- og https://-adresser kan brukes.',
  'err.localUrlInsecure':
    'Vanlig http fungerer bare på localhost eller 127.0.0.1 (denne datamaskinen): andre steder avviser nettlesere det fra en https-side, og det gjør appens sikkerhetspolicy også. Bruk https for en server på en annen datamaskin.',
  'err.localUrlUserinfo':
    'Ikke legg brukernavn eller passord i adressen: skriv nøkkelen i sitt eget felt.',
  'err.localUrlQuery': 'Skriv adressen uten ? eller #.',
  'err.localUrlOutside':
    'Appen sendte ingen forespørsel utenfor serverens adresse ({base}): bare den adressen får nøkkelen.',
  'err.localImageElsewhere':
    'Serveren din svarte med et bilde på en annen adresse. Appen henter bilder bare fra selve serveren.',
  'err.localWindow': 'Kontekstvinduet er et antall tokens, fra 2 048 og oppover.',
  'err.localNoModels':
    'Serveren svarer, men viser ingen brukbar modell - verken for chat, bilder eller tale. Last inn en først (for eksempel ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access trenger både Client ID og Client Secret. Fyll ut begge, eller la begge stå tomme.',
  'err.cfHost':
    'En nettleser kan ikke kalle gateway.ai.cloudflare.com: den lar ikke {origin} lese svarene sine (CORS). Bruk en gateway på ditt eget domene (AI Gateway → gatewayen din → Domains).',
  'err.cfCors':
    'Gatewayen på {url} svarte, men avviste denne siden (CORS). Den må tillate {origin}. Ligger den bak Cloudflare Access, så sjekk også Client ID og Client Secret.',
  'err.cfUnreachable':
    'Ingenting svarte på {url}. Sjekk adressen til gatewayen og tilkoblingen din.',
  'err.cfRefused':
    'Gatewayen nektet tilgang ({status}). Sjekk gateway-tokenet samt Client ID og Client Secret for Cloudflare Access.',
  'err.cfUrlInvalid':
    'Dette er ikke adressen til en gateway. Skriv inn en som https://ai.example.com.',
  'err.cfModel':
    'Bildemodellen er en Workers AI-ID, for eksempel @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Dette hodet kan ikke sendes: {name}. Bruk et enkelt navn (bokstaver, sifre, bindestreker) som nettleseren tillater, med en verdi på én linje.',
  'err.serverSaid': '{server} svarte med en feil ({status}): «{message}»',
  'err.localRun':
    'Serveren din svarte ikke. Sjekk at den fortsatt kjører og godtar denne siden (Innstillinger → Leverandører).',
  'err.run':
    'Svaret kunne ikke fullføres. Prøv igjen; skjer det igjen, sjekk leverandøren og modellene under Innstillinger.',
  'err.runContext':
    'Denne samtalen er for lang for {model} (vinduet er ~{window} tokens), selv med den tidligere delen oppsummert. Start en ny chat, eller velg en modell med større vindu.',
  'err.runContextNoSize':
    'Denne samtalen er for lang for vinduet til {model}, selv med den tidligere delen oppsummert. Start en ny chat, eller velg en modell med større vindu.',
  'err.runOverhead':
    'Agentens instruksjoner og verktøy alene trenger omtrent {tokens} tokens, mer enn vinduet til {model} rommer. Velg en modell med større vindu, eller slå av noen MCP-servere og ferdigheter.',
  'err.runNoPlan':
    '{model} fulgte ikke agentens format: den skrev ingen plan agenten kunne lese. Prøv igjen, eller velg en sterkere modell.',
  'err.runCutOff':
    '{model} ble kuttet ved {tokens} tokens før den var ferdig med planen. Velg en sterkere modell eller en med større vindu.',
  'err.runCutAssumed':
    '{model} ble avbrutt ved {tokens} tokener før planen var ferdig: dens andel av et vindu på {window} tokener som appen antok fordi {server} ikke oppgir noe. Kjører serveren den med et større vindu, angi det i finjusteringene for denne modellen.',
  'err.runNoAnswer': '{model} skrev ikke noe svar. Prøv igjen, eller velg en sterkere modell.',
  'err.toolsRefused':
    '{server} avviste verktøykall for {model}. I Innstillinger → Leverandører setter du verktøykall til «Via instruksjoner», eller velger en annen modell.',
  'tiers.title': 'Modeller',
  'tiers.providerTitle': 'Modeller fra {provider}',
  'tiers.lead': 'Valgt for deg blant det {provider} tilbyr. Du kan bytte hver av dem.',
  'tiers.leadAll':
    'Valgt for deg blant det leverandørene dine tilbyr. Hver rolle kan være en hvilken som helst modell fra en hvilken som helst av dem.',
  'tiers.providerLead':
    'Modellen {provider} gir hver rolle. Velg en av modellene dens for å bruke den i rollen.',
  'tiers.allRoles': 'Roller på tvers av alle leverandører',
  'tiers.smart': 'Smart',
  'tiers.smartHint': 'Planlegger arbeidet og skriver svaret.',
  'tiers.medium': 'Balansert',
  'tiers.mediumHint': 'Gjør det meste av arbeidet.',
  'tiers.cheap': 'Rask',
  'tiers.single':
    'Chatten bruker {model} til alt. Disse tre gjelder igjen når du velger «Automatisk» i chatten.',
  'tiers.cheapHint': 'Enkle trinn til lavest pris.',
  'tiers.thinkingHint': 'Valget i selve chatten går foran.',
  'tiers.thinkingDevice': 'På denne enheten: bestemt av modellen, ikke her.',
  'tiers.acrossHint':
    'Hver rolle velges blant alle leverandørene dine: den sterkeste for «Smart», den beste verdien for «Balansert», den billigste for «Rask». Hvert kall går til sin egen leverandør, med dens egen nøkkel.',
  'tiers.fallback':
    'Valget ditt, {model} ({provider}), er ikke tilgjengelig nå, så rollen bruker «Automatisk».',
  'tiers.inUse': 'I bruk',
  'tiers.inUseHere': 'I bruk',
  'tiers.inUseElsewhere': 'I bruk: {model} · {provider}',
  'tiers.auto': 'Automatisk',
  'tiers.chooseHere': 'Velg en modell…',
  'tiers.window': '{tokens} tokens kontekst',
  'tiers.count': { one: '{count} egnet modell', other: '{count} egnede modeller' },
  'tiers.reused':
    'Denne leverandøren har færre enn tre egnede modeller, så én modell har mer enn én rolle.',
  'tiers.updated': 'Liste fra {date}',
  'tiers.refresh': 'Oppdater listen',
  'tiers.continue': 'Begynn å chatte',
  'use.title': 'Modeller i bruk',
  'use.lead':
    'Bare modellene som er slått på her, brukes: «Automatisk» velger blant dem, og bare de vises i appen. En gruppe som er slått på, tar også med modellene serveren legger til i den.',
  'use.choose': 'Velg modeller',
  'use.needed': {
    one: '{server} tilbyr {count} modell. Velg hvilke appen kan bruke. Inntil da brukes bare modellene du selv har valgt.',
    other:
      '{server} tilbyr {count} modeller. Velg hvilke appen kan bruke. Inntil da brukes bare modellene du selv har valgt.',
  },
  'use.noChat':
    'Ingen av modellene som er i bruk på {server}, kan chatte. Velg hvilke modeller appen kan bruke.',
  'use.allUsed': {
    one: '{count} modell er i bruk',
    other: 'Alle {count} modeller er i bruk',
  },
  'use.some': 'I bruk: {used} av {total}',
  'use.all': 'Alle',
  'use.none': 'Ingen',
  'use.group': 'Bruk alle modeller i {group}',
  'use.model': 'Bruk {model}',
  'use.other': 'Uten gruppe',
  'use.count': '{used} av {total}',
  'use.named': 'Angitt i serverens innstillinger',
  'use.pinned': 'Alltid i bruk: for bilder og tale',
  'unavail.message': '{model} ({tier}) er ikke tilgjengelig med denne nøkkelen.',
  'unavail.noBalance': '{model} ({tier}): saldoen på {provider}-kontoen er brukt opp.',
  'unavail.refused': '{model} ({tier}): {provider} godtok ikke nøkkelen.',
  'unavail.action': 'Velg en annen modell',
  'reason.newest': 'nyeste {family}',
  'reason.newestPreview': 'nyeste {family}, en forhåndsversjon',
  'reason.cheapest': 'billigst blant dem som bruker verktøy',
  'reason.priciest': 'dyrest, så trolig den dyktigste',
  'reason.middle': 'prismessig mellom de to andre',
  'reason.nearest': 'den nærmeste av dem som er igjen',
  'reason.reused': 'den samme som «{tier}»',
  'reason.only': 'den eneste egnede modellen',
  'reason.override': 'ditt valg',
  'reason.across': '{reason}, den beste av leverandørene dine for denne rollen',
  'chat.emptyTitle': 'Hva kan jeg hjelpe med?',
  'chat.voiceMessage': 'Talemelding',
  'chat.notHere':
    'Denne samtalen finnes ikke på denne enheten. Samtaler lagres i nettleseren der de ble laget: en lenke til en samtale åpner den bare der.',
  'chats.stops': 'Det skrives fortsatt svar. Dette stopper dem.',
  'chat.emptyLead':
    'Spør på hvilket som helst språk. For nøyaktige svar – summer, datoer, å rydde i en liste – kan jeg kjøre et lite program.',
  'chat.try1': 'Hvor mange dager er det igjen av året?',
  'chat.try2': 'Sorter listen og fjern duplikatene: pære, eple, fiken, eple, kiwi, pære',
  'chat.try3': 'Hjelp meg å skrive et høflig nei til en invitasjon',
  'chat.orchestrate': 'Kjør en oppgave som en graf av agenter',
  'chat.orchestrateHint': 'Beskriv oppgaven for grafen av agenter.',
  'chat.orchestrateExample':
    'Sammenlign tre programmeringsspråk for backend:\n1. Samle informasjon om de mest populære språkene\n2. Velg topp 3, og velg samtidig kriteriene et språk skal vurderes etter\n3. Vurder de valgte språkene parallelt\n4. La kritikere gå gjennom vurderingene\n5. Sett sammen resultatet i en fin HTML-tabell',
  'chat.settings': 'Innstillinger',
  'chat.provider': 'Leverandør',
  'chat.auto': 'Automatisk',
  'chat.autoAcross': 'Automatisk på tvers av leverandører',
  'chat.autoAcrossShort': 'Automatisk · alle',
  'chat.thinkingFallback': 'Standard ({level} er ikke tilgjengelig for disse modellene)',
  'chat.fitDone':
    'Byttet til {model} (vindu ~{window} tokens): den tidligere samtalen ble oppsummert av {by} så den får plass.',
  'chat.fitTooLong':
    'Byttet til {model} (vindu ~{window} tokens): selv oppsummert av {by} er samtalen for lang for den. Start en ny chat, eller velg en modell med større vindu.',
  'chat.fitNone':
    'Denne samtalen er for lang for {model} (vindu ~{window} tokens), og ingen tilkoblet modell kunne oppsummere den. Start en ny chat, eller velg en modell med større vindu.',
  'chat.runWindow': 'vindu ~{tokens}',
  'chat.runWindowCompacted': 'vindu ~{tokens} · komprimert',
  'chat.fitOverhead':
    'Vinduet til {model} (~{window} tokens) er for lite bare for assistentens instruksjoner og verktøy (omtrent {tokens} tokens). Velg en modell med større vindu.',
  'chat.fitOverheadDevice':
    'Vinduet til {model} (~{window} tokens) er for lite for assistentens instruksjoner og verktøy på denne enheten (omtrent {tokens} tokens). Velg en modell med større vindu.',
  'chat.noFileWritten': 'Ingen fil ble skrevet i dette svaret.',
  'chat.tooSmall': 'for liten for denne chatten',
  'chat.noToolCalls': 'verktøy via instruksjoner',
  'models.showAll': 'Vis alle modeller',
  'models.hideUnfit': 'Skjul modeller som ikke kan kjøre agenten',
  'models.hiddenNote':
    'Skjulte modeller som ikke kan kjøre agenten: {count}. Slå på for å se dem med årsaken; du kan fortsatt velge en.',
  'models.whyNotChat': 'ikke en chatmodell',
  'models.whyNoTools': 'ingen verktøykall',
  'models.whyTooSmall': 'for liten for agenten',
  'picker.title': 'Velg en modell',
  'picker.open': 'Søk i alle modeller…',
  'picker.search': 'Søk etter modeller',
  'picker.pinned': 'Festet',
  'picker.recent': 'Nylige',
  'picker.pin': 'Fest {model}',
  'picker.unpin': 'Løsne {model}',
  'picker.none': 'Ingen modell samsvarer med «{query}».',
  'picker.tools': 'verktøy',
  'picker.vision': 'bilder',
  'chat.allModels': 'Alle modeller…',
  'files.add': 'Legg til filer',
  'files.downloadAll': 'Last ned alle (.zip)',
  'files.clear': 'Slett alle filer',
  'files.clearConfirm': 'Slette alle filer fra denne enheten? Dette kan ikke angres.',
  'files.note': 'Filene blir i denne nettleseren. Assistenten kan lese dem og skrive nye.',
  'files.tooLarge': '{name} er større enn {mb} MB, så den ble ikke lagt til.',
  'files.tooManyPixels': '{name} har mer enn {mp} megapiksler, så det ble ikke lagt til.',
  'files.originalNotKept':
    '{name} er større enn {mb} MB, så bare teksten ble lagret på denne enheten - originalen ble ikke lagret.',
  'files.quota': 'Denne nettleseren har ikke mer plass til {name}. Slett noen filer og prøv igjen.',
  'files.failed': '{name} kunne ikke lagres.',
  'files.zipTooLarge':
    'Filene er til sammen større enn {mb} MB: det er for mye for ett arkiv i denne nettleseren. Last dem ned én om gangen.',
  'files.zipFailed': 'Arkivet kunne ikke opprettes.',
  'pdf.scanSeen': 'Skanning · sider assistenten ser: {shown} av {total}',
  'pdf.scanNoImages':
    'Skanning · denne chatmodellen kan ikke lese bilder, så assistenten ser den ikke',
  'pdf.mixedSeen': 'Skannede sider assistenten ser som bilder: {shown} av {pages}',
  'pdf.mixedNoImages': 'Skannede sider denne chatmodellen ikke kan lese: {pages}',
  'pdf.scanReading': 'Leser skanningen {name}: side {page} av {total}',
  'pdf.scanStop': 'Stopp',
  'pdf.scanUnreadable': 'Denne PDF-en er en skanning, og ingen av sidene kunne leses som bilde.',
  'pdf.scanProtected':
    'Denne PDF-en er passordbeskyttet eller begrenset, så de skannede sidene kan ikke leses her. En kopi lagret uten beskyttelse (for eksempel skrevet ut til PDF) kan leses.',
  'pdf.scanStopped': 'Stoppet: ingenting av {name} ble lagt ved.',
  'pdf.failed':
    'Denne PDF-en kunne ikke leses. Den kan være skadet, passordbeskyttet eller for stor.',
  'att.noImages':
    'Chatmodellen kan ikke lese bilder. Velg en annen modell i Innstillinger, eller beskriv bildet med ord.',
  'att.noFiles': 'Chatmodellen kan ikke lese denne typen fil. Lim inn teksten i stedet.',
  'img.title': 'Bilder',
  'img.lead':
    'Assistenten kan lage bilder med en bildemodell fra en tilkoblet leverandør. Hvert bilde betales med nøkkelen din.',
  'img.leadOff':
    'Assistenten kan lage bilder med en bildemodell fra en tilkoblet leverandør (hvert bilde betales med nøkkelen din), fra din egen server eller på denne enheten.',
  'img.leadServer':
    'Assistenten lager bilder med en bildemodell på serveren din, {server}. Den kjører der: ingen leverandør fakturerer en nøkkel du har for det.',
  'img.leadGateway':
    'Assistenten lager bilder med en bildemodell fra Workers AI gjennom din Cloudflare AI Gateway. Cloudflare fakturerer kontoen din for det.',
  'img.leadDevice':
    'Assistenten lager bilder med {model} på denne enheten. Den kjører her: gratis, og uten nett når modellen er lastet ned.',
  'img.off': 'Av',
  'img.model': 'Bildemodell',
  'img.auto': 'Automatisk: {model}',
  'img.none':
    'Ingen av de tilkoblede leverandørene kan lage bilder her. Google AI, OpenAI, OpenRouter og Cloudflare AI Gateway kan.',
  'img.noModel': 'Denne {provider}-nøkkelen har ingen bildemodell.',
  'img.pictures': 'Når jeg ber om et bilde',
  'img.picturesAsk': 'Spør meg',
  'img.picturesGenerate': 'Alltid generer',
  'img.picturesDraw': 'Alltid tegn',
  'img.picturesNote':
    '«Spør meg»: én gang per chat spør assistenten om den skal generere et bilde (det bruker bildekvoten til denne nøkkelen) eller tegne det som SVG.',
  'img.picturesNoteServer':
    '«Spør meg»: én gang per chat spør assistenten om den skal generere et bilde (serveren din lager det) eller tegne det som SVG.',
  'img.picturesNoteGateway':
    'Spør meg: én gang per chat spør assistenten om den skal generere et bilde (gatewayen din lager det, Cloudflare fakturerer) eller tegne det som SVG.',
  'img.picturesNoteDevice':
    '«Spør meg»: én gang per chat spør assistenten om den skal generere et bilde (lages på denne enheten, gratis) eller tegne det som SVG.',
  'img.deviceNote':
    'Bilder lages av {model} på denne enheten: beskrivelsen sendes ingen steder, og det er gratis. Et bilde er 384 × 384 piksler og tar noen minutter; chatten viser hvor langt det har kommet, med Stopp.',
  'img.deviceNoteCpu':
    'Bilder lages av {model} på denne enheten: beskrivelsen sendes ingen steder, og det er gratis. Et bilde er 512 × 512 piksler og tar noen minutter; chatten viser hvor langt det har kommet, med Stopp.',
  'img.deviceNote512':
    'Bilder lages av {model} på denne enheten: beskrivelsen sendes ingen steder, og det er gratis. Et bilde er 512 × 512 piksler og tar noen minutter; chatten viser hvor langt det har kommet, med Stopp.',
  'img.deviceNote1024':
    'Bilder lages av {model} på denne enheten: beskrivelsen sendes ingen steder, og det er gratis. Et bilde er 1024 × 1024 piksler og tar noen minutter; chatten viser hvor langt det har kommet, med Stopp.',
  'img.deviceOffer':
    'Bilder kan også lages på denne enheten, uten leverandør og uten at noe sendes: last ned {model} ({size}) nedenfor, og velg så «{option}» ovenfor. Den kjører på grafikkbrikken og bruker noen minutter per bilde.',
  'img.deviceModel': 'Modell på denne enheten',
  'img.deviceOfferCpu':
    'Bilder kan også lages på denne enheten, uten leverandør og uten at noe sendes: last ned {model} ({size}) nedenfor, og velg så «{option}» ovenfor. Den kjører på prosessoren og bruker noen minutter per bilde.',
  'img.deviceAbsent':
    'Bilder skal lages på denne enheten, men {model} er ikke her - slettet, fjernet av nettleseren, eller dette er en annen enhet. Last den ned nedenfor, eller velg en leverandør: inntil da lages ingen bilder.',
  'img.deviceMaking': 'Bildet lages på denne enheten: {percent} %',
  'img.deviceLoading': 'Laster inn {model} på denne enheten…',
  'img.references':
    'For et bilde av deg eller av noe du viser (et vedlagt bilde, et bilde fra filene dine), sender assistenten det bildet til {provider} sammen med beskrivelsen, så resultatet ligner på det.',
  'img.noReferences':
    'Denne bildemodellen arbeider bare med ord: den kan ikke bruke et vedlagt bilde, så et bilde av deg vil ikke ligne på deg.',
  'img.refused': 'Bildet ble ikke laget. {reason}',
  'search.title': 'Nettsøk',
  'search.lead':
    'Assistenten kan slå opp på nettet når et spørsmål trenger oppdaterte fakta. Resultatene vises under steget, og svaret viser til dem; et resultat åpnes i en ny fane. Appen selv henter ingen side.',
  'search.on': 'Søk på nettet',
  'search.model': 'Modell som søker',
  'search.noModel': 'Denne {provider}-nøkkelen har ingen modell som kan søke.',
  'search.sends':
    'Et søk sender {provider} bare søket assistenten skriver - aldri samtalen eller filene dine - med {provider}-nøkkelen din.',
  'search.costGoogle':
    'Hvert søk er et kort Gemini-kall med Google Search. Googles gratisnivå tillater rundt 20 søk om dagen per modell og nøkkel; noen modeller, og nyere kontoer, har ingen gratis søk.',
  'search.costAnthropic':
    'Anthropic tar 10 USD per 1 000 søk. En administrator for kontoen kan slå av nettsøk.',
  'search.costOpenai': 'OpenAI tar 10 USD per 1 000 søk med en resonnerende modell, 25 USD uten.',
  'search.costOpenrouter':
    'OpenRouter trekker hvert søk fra kredittene dine (rundt 0,007 USD med Exa-søk), også med en gratis modell.',
  'search.costKimi': 'Moonshot AI tar 0,005 USD per søk.',
  'search.costQwen':
    'Model Studio tar betalt for hvert søk: 10 USD per 1 000 i Singapore, rundt 0,57 USD per 1 000 i Beijing.',
  'search.tokens':
    'Søkemodellens tokens kommer i tillegg; de telles med i svarets forbruk, gebyrene per søk gjør ikke.',
  'search.failed': 'Nettsøket ble ikke kjørt ({model}). {reason} Svaret fortsatte uten det.',
  'search.quota':
    'Søkekvoten for denne modellen med denne nøkkelen er brukt opp foreløpig ({status}), eller nøkkelens abonnement har ingen.',
  'search.notOffered':
    'Denne modellen er ikke tilgjengelig for denne nøkkelen ({status}): velg en annen modell for søk.',
  'search.disabled': 'Nettsøk er slått av for denne kontoen; administratoren kan slå det på.',
  'search.action': 'Innstillinger for nettsøk',
  'voice.title': 'Tale',
  'voice.lead': 'Snakk i stedet for å skrive, og lytt til svarene.',
  'voice.stt': 'Tale til tekst',
  'voice.sttNone':
    'Ingen av leverandørene dine gjør tale om til tekst her (Google, OpenAI, OpenRouter og Cloudflare AI Gateway gjør det).',
  'voice.sttModel': 'Tale-til-tekst-modell',
  'voice.sttSound':
    'Lyden går til {provider} med nøkkelen din, bare når du bruker mikrofonen eller legger ved et opptak. Det mikrofonen hører, lagres ikke på enheten.',
  'voice.sttCostOpenai': 'OpenAI tar betalt per minutt lyd: omtrent $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google tar betalt for lyden som inndata-tokens til modellen (omtrent 25 i sekundet); en gratisnøkkel har en daglig grense.',
  'voice.sttCostOpenrouter':
    'På denne enheten blir opptaket gjort om til en WAV-fil; OpenRouter sender det videre til leverandøren av modellen du har valgt, som blir bedt om å skrive ned bare det som ble sagt. Det faktureres som lydinndata for modellen, til prisene OpenRouter oppgir for den.',
  'voice.dictation': 'Diktering: mikrofonen i meldingsfeltet',
  'voice.engine': 'Gjenkjennes av',
  'voice.engineProvider': '{provider}, med nøkkelen din',
  'voice.engineGateway': 'Din Cloudflare AI Gateway',
  'voice.engineBrowser': 'Nettleserens egen taletjeneste',
  'voice.engineBrowserNote':
    'Med nettleserens tjeneste går stemmen din til produsenten av nettleseren – Google i Chrome, Apple i Safari – ikke til en leverandør du har koblet til.',
  'voice.readTitle': 'Høytlesning',
  'voice.read': 'En Lytt-knapp på hvert svar',
  'voice.readBy': 'Leses av',
  'voice.readDevice': 'Stemmene på denne enheten (gratis)',
  'voice.readDeviceNote':
    'De fleste av nettleserens stemmer ligger på enheten og virker uten nett; en nettstemme (merket) sender teksten til produsenten av nettleseren.',
  'voice.online': 'på nett',
  'voice.readProvider': 'En stemme fra {provider}',
  'voice.readClone': 'Din stemme på denne enheten',
  'voice.readModel': 'En stemmemodell på denne enheten',
  'voice.cloneNote':
    '{voice} leser engelsk på denne enheten: ingenting sendes. Andre språk leses av enhetens stemme nedenfor. Første bit tar litt tid.',
  'voice.modelNote':
    '{model} leser på denne enheten med den valgte stemmen: ingenting sendes, og det er gratis. Et språk den ikke har, leses av enhetens stemme nedenfor. Den første biten tar litt tid.',
  'voice.cloneOther':
    'Din stemme på denne enheten snakker bare engelsk: dette ble lest av enhetens stemme.',
  'voice.modelOther': '{model} snakker ikke dette språket: det ble lest av enhetens stemme.',
  'voice.readSends': 'Svarteksten går til {provider} med nøkkelen din hver gang du trykker Lytt.',
  'voice.readSendsServer':
    'Svarteksten går til serveren din, {provider}, hver gang du trykker Lytt.',
  'voice.readSendsGateway':
    'Svarteksten går gjennom din Cloudflare AI Gateway hver gang du trykker Lytt.',
  'voice.sttSoundGateway':
    'Lyden går gjennom din Cloudflare AI Gateway, bare når du bruker mikrofonen eller legger ved et opptak. Det mikrofonen hører, lagres ikke på enheten.',
  'voice.sttCostCloudflare':
    'Workers AI tar betalt per minutt lyd: omtrent $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI tar betalt etter teksten som leses: $0.015 (aura-1) eller $0.030 (aura-2) per tusen tegn.',
  'voice.ttsModel': 'Tekst-til-tale-modell',
  'voice.ttsCostOpenai':
    'OpenAI tar betalt for teksten som leses: omtrent $0.015 per minutt (gpt-4o-mini-tts), $15 per million tegn (tts-1).',
  'voice.ttsCostGoogle':
    'Google tar betalt for talen som utdata-tokens fra modellen; en gratisnøkkel har en daglig grense.',
  'voice.voice': 'Stemme',
  'voice.voiceDefault': 'nettleserens standard',
  'voice.noDeviceVoice':
    'Denne nettleseren har ingen stemme for dette språket: svarene leses med standardstemmen.',
  'voice.cannotRead':
    'Denne nettleseren kan ikke lese høyt. Velg en leverandørs stemme eller en annen nettleser.',
  'voice.failed': 'Tale til tekst virket ikke: {reason}',
  'voice.ttsCostLocal': 'Gratis: din egen server leser opp.',
  'voice.readFallback':
    'Serveren din svarte ikke, så dette svaret leses opp med stemmen til denne enheten.',
  'voice.readReplaced':
    '{provider} har ingen stemme tilgjengelig nå, så dette svaret leses opp med en annen stemme.',
  'voice.readFailed': 'Høytlesningen virket ikke: {reason}',
  'voice.notTranscript':
    'Modellen svarte ikke med en transkripsjon av det som ble sagt: velg en annen tale-til-tekst-modell under Innstillinger → Tale.',
  'voice.unreadable': 'Denne nettleseren kunne ikke lese opptaket.',
  'voice.tooLong': 'Opptaket er lengre enn 5 minutter.',
  'voice.pendingStt':
    'Tale til tekst er satt til {model}, som ennå ikke er på denne enheten: diktering og modusen «Etter tur» er av til den er lastet ned.',
  'voice.pendingRead':
    'Opplesning er satt til {model}, som ennå ikke er på denne enheten: til den er lastet ned, leser enhetens stemmer.',
  'voice.pendingSetup':
    '{model}, valgt under Innstillinger → Stemme, kan ikke kjøre på denne enheten: velg en annen modell der.',
  'voice.pendingAction': 'Stemmeinnstillinger',
  'talk.title': 'Samtale',
  'talk.lead':
    'Snakk håndfritt: assistenten lytter, svarer høyt og lytter igjen. Det som blir sagt, blir værende i chatten som tekst. Lyden lagres ikke.',
  'talk.on': 'Stemmesamtale',
  'talk.way': 'Slik snakker du',
  'talk.wayLive': 'Google AI-strømming',
  'talk.wayChain': 'Gjenkjenning og opplesing',
  'talk.price': 'Omtrent {price} per minutt',
  'talk.priceUnder': 'Under {price} per minutt',
  'talk.soundLive': 'Lyden strømmes til Google AI med din nøkkel, og Google svarer høyt.',
  'talk.soundSent': 'Lyden sendes til {provider} med din nøkkel for å bli skrevet ut som tekst.',
  'talk.soundServer': 'Lyden sendes til serveren din, {provider}, for å bli skrevet ut som tekst.',
  'talk.soundGateway':
    'Lyden går gjennom din Cloudflare AI Gateway for å bli skrevet ut som tekst.',
  'talk.soundHere': 'Tale gjenkjennes på denne enheten, og lyden sendes ingen steder.',
  'talk.readBy': '{provider} leser svarene høyt og får teksten deres.',
  'talk.readBrowser': 'Stemmene i nettleseren din leser opp svarene.',
  'talk.readHere': 'En stemmemodell på denne enheten leser opp svarene.',
  'talk.none':
    'For å snakke her må du koble til Google AI eller en leverandør med talegjenkjenning, eller laste ned en talemodell.',
  'talk.name': 'Navnet på assistenten',
  'talk.nameHint': 'Du kan tiltale den med navnet. Tomt: ikke noe navn.',
  'talk.silence': 'Avslutt etter stillhet i',
  'talk.max': 'Lengste samtale',
  'talk.minutes': '{count} min',
  'talk.strict': 'Et muntlig ja trenger også et tall',
  'talk.strictHint':
    'I en samtale sier du «ja» og tallet du hører; etter tur er det bare en knapp som tillater det.',
  'talk.needsPress': 'Dette tillates bare med en knapp: et muntlig «ja» er ikke nok.',
  'talk.bargeIn': 'Avbryt opplesningen med stemmen',
  'talk.bargeInOff': 'Av',
  'talk.bargeInOffHint':
    'Mikrofonen er lukket mens et svar leses opp. Stoppknappen avslutter opplesningen.',
  'talk.bargeInAuto': 'Smart',
  'talk.bargeInAutoHint':
    'Snakk i et sekund eller to for å stoppe opplesningen, og snakk når appen lytter: det du sier oppå opplesningen, sendes ikke. Ett kort ord er kanskje ikke nok, og en stemme som bare er litt høyere enn høyttaleren, stopper den kanskje ikke i det hele tatt. Med noen stemmer, som enhetens egne, kan den ikke skille stemmen din fra opplesningen: da forblir mikrofonen lukket. Når lyden av opplesningen kommer svært forsinket tilbake, som med mange Bluetooth-høyttalere, stopper ikke stemmen din den: bruk stoppknappen.',
  'talk.bargeInAlways': 'Alltid',
  'talk.bargeInAlwaysHint': 'Med hodetelefoner. Fra en høyttaler hører assistenten seg selv.',
  'talk.tasks': 'Flere ting på én gang',
  'talk.tasksHint':
    'Opptil 3 oppgaver arbeider i bakgrunnen mens du snakker. Hver av dem spør før den endrer noe, og du kan spørre hvordan det går, eller stoppe den. Av: én ting om gangen.',
  'talk.tasksHintOne':
    'Oppgavene arbeider i bakgrunnen mens du snakker, én om gangen: de andre venter på tur. Hver av dem spør før den endrer noe, og du kan spørre hvordan det går, eller stoppe den.',
  'talk.taskTokens': 'Tokenbudsjett for oppgavene',
  'talk.taskTokensHint':
    'For alle oppgavene i en samtale til sammen. Når det er brukt opp, blir du spurt om det skal fortsette.',
  'talk.tokens': '{tokens} tokener',
  'talk.tokensNone': 'Ingen grense',
  'talk.autopilot': 'Autopilot i samtaler',
  'talk.autopilotHint':
    'Handlinger kjøres uten spørsmål, også de som ikke kan angres. En advarsel vises én gang.',
  'talk.consentTitle': 'Sende lyden til {provider}?',
  'talk.consentKept': 'Lyden lagres ikke. Det som ble sagt, blir vanlige meldinger i chatten.',
  'talk.consentAllow': 'Tillat og start',
  'talk.autoTitle': 'Kjører på autopilot',
  'talk.autoSoon':
    'Det kjøres etter kunngjøringen hvis du ikke sier noe. Si «{stop}» for å avbryte.',
  'talk.autoIn': 'Det kjøres om {seconds} s hvis du ikke sier noe. Si «{stop}» for å avbryte.',
  'talk.stop': 'Stopp',
  'talk.errorKey':
    'Nøkkelen til {provider} mangler eller ble avvist. Sjekk den under «Leverandører».',
  'talk.errorOffline': 'Du er frakoblet. En samtale trenger tilkobling.',
  'talk.errorStart': 'Samtalen kunne ikke starte.',
  'talk.modes':
    'Hver stemmemodus slås på med sin egen knapp under meldingsfeltet. Her ser du hva hver av dem kjører på.',
  'talk.change': 'Endre',
  'set.title': 'Innstillinger',
  'set.back': 'Tilbake til chatten',
  'set.closeConfirm': 'Lukke uten å lagre? Det du har skrevet i skjemaet, går tapt.',
  'set.language': 'Språk',
  'set.languageAuto': 'Automatisk: {language}',
  'set.appearance': 'Utseende',
  'set.appearanceStandard': 'Standard',
  'set.appearanceGlass': 'Glass',
  'set.appearancePaper': 'Papir',
  'set.appearanceContrast': 'Høy kontrast',
  'set.appearanceNote':
    'Glass blir helt av seg selv når enheten din ber om mindre gjennomsiktighet eller mer kontrast.',
  'set.providers': 'Leverandører',
  'set.operator': 'Svarer i chatten',
  'set.useForChat': 'Bruk i chatten',
  'set.connected': 'Tilkoblet',
  'set.connect': 'Koble til',
  'set.recheck': 'Sjekk nøkkelen',
  'set.replaceKey': 'Bytt ut nøkkelen',
  'set.keyOk': 'Nøkkelen virker.',
  'set.remove': 'Fjern nøkkelen',
  'set.removeConfirm': 'Fjerne nøkkelen for {provider} fra denne enheten?',
  'set.models': 'Modeller',
  'set.subagents': 'Hjelpeagenter',
  'set.subagentsLead':
    'Assistenten kan starte hjelpere for deler av en oppgave. De kjører på de samme modellene, bruker budsjettet til denne chatten og spør før endringer, akkurat som assistenten.',
  'set.tools': 'Verktøy',
  'set.toolsLead': 'Det assistenten kan selv. Slår du av noe, får den det ikke.',
  'set.runJs': 'Kjør JavaScript',
  'set.runJsLead': 'Nøyaktige beregninger, datoer og tolking av data. Uten nettilgang.',
  'set.runSql': 'SQL-tabeller',
  'set.runSqlLead':
    'En database i minnet for summer, gruppering og rangering. Den varer én oppgave.',
  'set.workspace': 'Filer',
  'set.workspaceLead':
    'Assistenten leser filene dine og lagrer nye. De blir på denne enheten. Å slå det av sletter ingenting.',
  'set.webFetch': 'Lesing av nettsteder',
  'set.webFetchLead': 'Assistenten åpner sider og leser dem.',
  'set.hosts': 'Nettstedets adresse',
  'set.hostsNote':
    '{wildcard} dekker underdomener. I en nettleser kan bare nettsteder som tillater det, leses.',
  'set.hostsNoteAccess':
    '{wildcard} dekker underdomener. Bare nettsteder som tillater det, eller der du har tillatt utvidelsen, kan leses.',
  'set.hostsSecret': 'Dette ser ut som et passord eller en nøkkel.',
  'set.onlyAllowed': 'Bare tillatte',
  'set.anySite': 'Alle',
  'set.anySiteWarn':
    'Da kan assistenten lese alle offentlige nettsteder, og en side kan ha tekst som er skrevet for å styre den.',
  'set.hostBad': 'Skriv inn en nettadresse, for eksempel en.wikipedia.org.',
  'set.hostDuplicate': '{host} er allerede på listen.',
  'set.hostsFull': 'Listen er full. Fjern et nettsted for å legge til et annet.',
  'set.hostLast':
    'Det siste nettstedet blir på listen. Slå av lesing hvis ingen nettsteder skal leses.',
  'set.hostsAsk': 'Trengs det et nettsted som ikke er på listen, spør assistenten i chatten.',
  'set.siteFromChat': 'lagt til fra chatten',
  'set.keyAdd': 'Legg til en nøkkel',
  'set.keyAddSite': 'Legg til et nettsted med nøkkel',
  'set.keySites': 'Nettsteder med nøkler',
  'set.keyHeaders': 'Nøkkel lagt til: {names}',
  'set.keyMissing': 'Nøkkelen mangler',
  'set.keyWrites': 'Kan endre data',
  'set.keyListed': 'Nettstedet dukker opp av seg selv i listen over tillatte.',
  'set.keyHow': 'Hvordan den sendes',
  'set.keyBearer': 'Bearer-token',
  'set.keyCustom': 'Egen header',
  'set.keyToken': 'Token',
  'set.keySaved': 'Lagret',
  'set.keyReplace': 'Skriv en ny for å erstatte den.',
  'set.keyPrivate': 'Assistenten ser ikke nøkkelen. Den sendes bare til {host}.',
  'set.keyPrivateSite': 'Assistenten ser ikke nøkkelen. Den sendes bare til dette nettstedet.',
  'set.keyCors': 'Her virker bare tjenester som tar imot forespørsler fra en nettleser.',
  'set.keyCorsAccess':
    'For en tjeneste som ikke tar imot forespørsler fra en nettleser: Åpne nettstedet i en fane og tillat utvidelsen der.',
  'set.keyMoreHeader': 'Legg til enda en header',
  'set.keyRemoveHeader': 'Fjern headeren',
  'set.keyWrite': 'Tillat endring av data',
  'set.keyWriteNote':
    'Ellers kan assistenten bare lese. Endringer bekreftes etter de vanlige reglene i chatten.',
  'set.keyDeleteSite': 'Slett nettstedet',
  'set.keyDelete': 'Slett nøkkelen',
  'set.keyDeleteAsk': 'Slette {host}? Nøkkelen slettes også.',
  'set.keyDeleteLast':
    '{host} er det eneste tillatte nettstedet og blir derfor på listen. Bare nøkkelen slettes.',
  'set.keyBadHost': 'Skriv én nøyaktig adresse, for eksempel api.example.com, uten *.',
  'set.keyHasOne': '{host} har allerede en nøkkel.',
  'set.keyTooMany': 'Høyst {max} nettsteder kan ha nøkler.',
  'set.keyNoToken': 'Skriv inn tokenet.',
  'set.keyNoName': 'Skriv inn navnet på headeren.',
  'set.keyBadName': '{name} er ikke et headernavn.',
  'set.keyRefusedName': 'En nettleser lar ikke {name} settes.',
  'set.keyTwice': '{name} står to ganger.',
  'set.keyNoValue': 'Skriv inn verdien til headeren.',
  'set.keyBadValue': 'En verdi er én linje med latinske bokstaver, tall og tegn.',
  'set.keyManyHeaders': 'Høyst {max} headere for ett nettsted.',
  'set.keyNotSaved': 'Nøkkelen kunne ikke lagres.',
  'chat.siteBlocked':
    '{host} svarte ikke nettleseren. Her virker bare tjenester som tar imot forespørsler fra en nettleser; nettstedet kan også være nede.',
  'chat.siteBlockedAccess':
    '{host} svarte ikke. Hvis den ikke tar imot forespørsler fra en nettleser, åpne den i en fane og tillat utvidelsen der; nettstedet kan også være nede.',
  'chat.siteBlockedWrite':
    'Endringen kan likevel ha blitt gjort: sjekk på nettstedet før du prøver igjen.',
  'set.siteListFull':
    'Listen over nettsteder er full, så {host} ble ikke lagret. Assistenten kan lese det inntil videre og spør igjen senere.',
  'set.siteNotSaved':
    '{host} kunne ikke legges til i listen over nettsteder. Assistenten kan lese det inntil videre og spør igjen senere.',
  'set.ask': 'Spørsmål til deg',
  'set.askLead': 'Assistenten kan spørre deg når den mangler noe.',
  'set.approvals': 'Godkjenninger',
  'set.approvalsLead': 'Når det skal spørres før en handling. Det samme byttes i chatten.',
  'set.data': 'Dine data',
  'set.dataText':
    'Nøkler, chatter og innstillinger blir i denne nettleseren. Meldingene dine går bare til leverandørene som har modeller som svarer i chatten, hver med sin egen nøkkel.',
  'set.dataFiles':
    'Filer du legger til og filer assistenten skriver, lagres også i denne nettleseren og slettes sammen med alt annet.',
  'set.deleteAll': 'Slett alt på denne enheten',
  'set.deleteAllText':
    'Fjerner nøklene, chattene, modellistene og innstillingene dine fra denne nettleseren, og appens frakoblede kopi. Leverandørene lagrer ingenting av det.',
  'set.deleteAllConfirm':
    'Slette nøklene, chattene, modellistene og innstillingene dine fra denne enheten? Dette kan ikke angres.',
  'legal.note': 'Gratis og åpen kildekode, leveres som den er, uten garanti.',
  'legal.terms': 'Bruksvilkår',
  'legal.support': 'Støtt prosjektet',
  'set.deleteAllGo': 'Slett alt',
  'set.deleteHeld':
    'Ikke alt er slettet ennå: dataene dine er fortsatt i bruk. Lukk appens andre faner og vinduer, så fullføres slettingen av seg selv.',
  'bk.backUpFirst': 'Ta sikkerhetskopi først',
  'bk.title': 'Sikkerhetskopi',
  'bk.lead':
    'Én fil med chattene, innstillingene, de valgte modellene, ferdighetene og MCP-serverne dine – og, om du vil, filene og nøklene dine. Oppbevar den utenfor denne nettleseren: i Filer, i en sky eller på en datamaskin.',
  'bk.ios':
    'På iPhone og iPad har hver kopi av appen på Hjem-skjermen sine egne nøkler, chatter og filer: en kopi som legges til på nytt, starter tom, og når en kopi fjernes, slettes det den inneholder. For å flytte til en ny kopi tar du sikkerhetskopi i den gamle og gjenoppretter i den nye.',
  'bk.last': 'Siste sikkerhetskopi: {date}',
  'bk.never': 'Siste sikkerhetskopi: aldri',
  'bk.backUp': 'Ta sikkerhetskopi',
  'bk.restore': 'Gjenopprett fra en sikkerhetskopi',
  'bk.start': 'Kommer du fra en annen kopi av appen? Gjenopprett sikkerhetskopien dens her.',
  'bk.includeFiles': 'Ta med filer',
  'bk.filesCount': 'Filer: {count}, {size}',
  'bk.passphraseTitle': 'Nøkler (valgfritt)',
  'bk.passphrase': 'Passordfrase',
  'bk.passphraseAgain': 'Passordfrase igjen',
  'bk.passphraseHint':
    'Minst {min} tegn. Noen ord uten sammenheng er lette å huske og vanskelige å gjette.',
  'bk.strength.weak': 'Styrke: svak',
  'bk.strength.fair': 'Styrke: middels',
  'bk.strength.strong': 'Styrke: sterk',
  'bk.noKeys':
    'Uten passordfrase er nøklene ikke i denne sikkerhetskopien – du må skrive dem inn igjen etter gjenopprettingen.',
  'bk.withKeys':
    'Nøklene dine og verdiene i MCP-hodene kommer med i sikkerhetskopien, kryptert med denne passordfrasen. Uten den kan ingen lese dem, heller ikke denne appen. Oppbevar passordfrasen atskilt fra filen.',
  'bk.oauthNote':
    'Pålogginger til MCP-servere er aldri med i en sikkerhetskopi: logg på igjen etter gjenopprettingen.',
  'bk.download': 'Last ned sikkerhetskopien',
  'bk.saved': 'Lagret som {name}. Oppbevar den utenfor denne nettleseren.',
  'bk.err.short': 'Passordfrasen er kortere enn {min} tegn.',
  'bk.err.mismatch': 'De to passordfrasene er ikke like.',
  'bk.err.files':
    'Filene dine er til sammen større enn {mb} MB: for mye for én sikkerhetskopi. Fjern haken ved «Ta med filer», eller slett noen filer først.',
  'bk.err.failed': 'Sikkerhetskopien kunne ikke lages. Ingenting ble lagret.',
  'bk.restoreLead':
    'Velg en sikkerhetskopi denne appen har laget. Ingenting skrives før du har sett hva den inneholder.',
  'bk.choose': 'Velg filen med sikkerhetskopien',
  'bk.made': 'Laget {date}.',
  'bk.part.chats': 'Chatter: {count}',
  'bk.part.settings': 'Innstillinger (dine erstattes)',
  'bk.part.settingsOver': 'Innstillinger (de i sikkerhetskopien erstatter dine)',
  'bk.part.models': 'Valgte modeller: {count}',
  'bk.part.skills': 'Ferdigheter: {count}',
  'bk.part.mcp': 'MCP-servere: {count}',
  'bk.part.memory': 'Notater: {count}',
  'bk.part.lessons': 'Leksjoner: {count}',
  'bk.part.bad': 'Denne delen besto ikke kontrollen og utelates.',
  'bk.replaceSkills': 'Erstatt ferdighetene mine med samme navn: {names}',
  'bk.fl.lead': 'Laget av Flutter-appen. Det denne appen ikke har, holdes utenfor:',
  'bk.fl.chatSource':
    'Chatter med en agent på en server, kommer tilbake som vanlige chatter: {count}',
  'bk.fl.skillBuiltin': 'Ferdigheter med navnet på en innebygd ferdighet her: {count}',
  'bk.fl.sse': 'MCP-servere over den eldre HTTP+SSE-protokollen: {count}',
  'bk.fl.deviceChat': 'Chattemodellen på den enheten: last ned en her.',
  'bk.fl.backend': 'Agentserveren: den er ikke en leverandør her.',
  'bk.fl.look': 'Utseendet: denne appen beholder sitt eget.',
  'bk.fl.server': 'Adressen til serveren din kommer bare tilbake sammen med nøklene.',
  'bk.fl.gateway': 'Adressen til gatewayen kommer bare tilbake sammen med nøklene.',
  'bk.fl.settings':
    'Flutter-appens egne brytere, kontekstvinduet og rundene per trinn, stemmen på den enheten og modeller skrevet inn for hånd.',
  'bk.fl.keysLeft': 'Nøkler uten leverandør her, utelatt: {count}',
  'bk.unread': 'Utelatt, fordi en gjenoppretting ikke kan ta dem: {count}',
  'bk.leftOut': 'Ikke i filen, fordi en gjenoppretting ikke ville ta dem ({count}): {names}',
  'bk.merge':
    'Chatter og filer legges ved siden av dine, og ingenting av ditt overskrives. En chat som finnes begge steder, beholdes i den nyeste utgaven.',
  'bk.keysInside': 'Nøklene er i denne sikkerhetskopien, beskyttet av en passordfrase.',
  'bk.keysOutside': 'Nøklene er ikke i denne sikkerhetskopien – du må skrive dem inn igjen.',
  'bk.keysPassphrase': 'Passordfrasen til sikkerhetskopien',
  'bk.restoreNow': 'Gjenopprett',
  'bk.restoreNoKeys': 'Gjenopprett uten nøklene',
  'bk.err.notBackup': 'Denne filen er ikke en sikkerhetskopi fra denne appen.',
  'bk.err.damaged':
    'Denne sikkerhetskopien er skadet eller endret og kan ikke leses. Ingenting ble gjenopprettet.',
  'bk.err.tooLarge': 'Denne filen er større enn en sikkerhetskopi fra denne appen kan være.',
  'bk.err.newer':
    'Denne sikkerhetskopien er laget av en nyere versjon av appen. Last inn appen på nytt for å oppdatere den, og prøv igjen.',
  'bk.err.needPassphrase':
    'Skriv inn passordfrasen til sikkerhetskopien, eller gjenopprett uten nøklene.',
  'bk.err.passphrase':
    'Denne passordfrasen åpner ikke nøklene i denne sikkerhetskopien. Ingenting ble gjenopprettet.',
  'bk.err.write':
    'denne delen kunne ikke skrives (er lagringen full?), og ingenting av den ble beholdt.',
  'bk.done': 'Gjenopprettet. Start appen på nytt for å se alt.',
  'bk.res.chats': 'Chatter: lagt til {added}, oppdatert {updated}, uendret {kept}.',
  'bk.res.files':
    'Filer: lagt til {added} (av dem {renamed} ved siden av en fil med samme navn), fantes fra før {same}.',
  'bk.res.skills': 'Ferdigheter: lagt til {added}, erstattet {replaced}, dine beholdt {kept}.',
  'bk.res.mcp': 'MCP-servere: lagt til {added}, fantes fra før {kept}.',
  'bk.res.mcpAllow':
    'De gjenopprettede MCP-serverne tar med «Tillat alltid» for noen av verktøyene sine ({count}). Sjekk dem under Innstillinger, MCP-servere.',
  'bk.res.memory': 'Notater: {added} lagt til, {kept} var her allerede.',
  'bk.res.memoryFull': 'Notatene er fulle: {count} utelatt.',
  'bk.res.lessons': 'Leksjoner: {added} lagt til, {kept} var her allerede.',
  'bk.res.lessonsFull': 'Leksjonene er fulle: {count} utelatt.',
  'bk.res.models': 'Valgte modeller: gjenopprettet.',
  'bk.res.settings': 'Innstillinger: gjenopprettet.',
  'bk.res.keys': 'Nøkler: gjenopprettet {added}, beholdt {kept} (denne enheten har egne).',
  'bk.res.noKeys':
    'Ingen nøkler ble gjenopprettet: skriv dem inn igjen under Innstillinger, Leverandører.',
  'bk.res.signIn': 'MCP-servere med pålogging: logg på igjen under Innstillinger, MCP-servere.',
  'bk.res.noHeaders':
    'MCP-servere der verdiene i hodene ikke var i sikkerhetskopien, kan ikke koble til: fjern dem og legg dem til igjen med verdiene.',
  'bk.restart': 'Start appen på nytt',
  // ── skills and MCP servers ──
  'set.tabApp': 'App og data',
  'own.title': 'En egen stemme',
  'own.lead':
    'Svar kan leses opp med en egen stemme: serveren din ({server}) lager den av et kort opptak av deg, eller bruker en stemme den allerede har. Opptaket går bare til den serveren, på {url}, og ingen andre steder.',
  'own.needServer':
    'Koble først til «{server}» (Innstillinger → Leverandører) for å legge til en egen stemme.',
  'own.how': 'Hvordan',
  'own.howVllm': 'Lag den av et opptak (vLLM-Omni)',
  'own.howChatterbox': 'Lag den av et opptak (Chatterbox TTS API)',
  'own.howNamed': 'En stemme serveren min allerede har',
  'own.name': 'Navn på stemmen',
  'own.nameHint': 'Bokstaver, tall, mellomrom, punktum, bindestrek eller understrek; opptil 40.',
  'own.errTaken': 'Du har allerede en stemme med dette navnet.',
  'own.consent': 'Bruk bare din egen stemme, eller en som eieren har gitt deg lov til å kopiere.',
  'own.chatHint': 'Eller i chatten: legg ved en lydfil og be om «lag stemmen min av dette».',
  'own.madeRecord': 'Stemmen {name} laget av opptaket ditt på {server}.',
  'own.record': 'Ta opp',
  'own.stop': 'Stopp',
  'own.pick': 'Velg en lydfil',
  'own.clipHint': 'Opptil {seconds} sekunder, et stille sted; høyst 10 MB.',
  'own.clipReady': 'Opptaket er klart ({size}). Det sendes først når du lager stemmen.',
  'own.keep': 'Behold opptaket på denne enheten',
  'own.keepHint':
    'Av: opptaket er borte når stemmen er laget. På: lagret bare i denne nettleseren (aldri i en sikkerhetskopi) og slettet med stemmen.',
  'own.create': 'Lag stemmen',
  'own.add': 'Legg til stemmen',
  'own.created': 'Stemmen {name} er klar. Velg den over, under Stemme.',
  'own.createdNotKept':
    'Stemmen {name} er klar, men denne nettleseren kunne ikke beholde opptaket.',
  'own.failed': 'Stemmen ble ikke laget. {reason}',
  'own.errName':
    'Gi stemmen et navn: bokstaver, tall, mellomrom, punktum, bindestrek eller understrek, opptil 40.',
  'own.errClip': 'Ta opp et klipp eller velg en lydfil på høyst 10 MB.',
  'own.micRefused': 'Mikrofonen ble ikke tillatt.',
  'own.cloned': '{name} (klonet)',
  'own.onServer': '{name} (på serveren din)',
  'own.kept': 'opptak beholdt her',
  'own.deleteAsk':
    'Slette {name}? Opptaket slettes her, og serveren din blir bedt om å slette stemmen.',
  'own.deleted': '{name} er slettet, her og på serveren din.',
  'own.deletedNamed': '{name} er fjernet fra listen; stemmen blir værende på serveren din.',
  'own.deleteUnreached':
    '{name} er slettet her, men serveren din svarte ikke: stemmen kan fortsatt være der.',
  'dv.title': 'Din stemme på denne enheten',
  'dv.lead':
    'Lag en stemme av noen sekunder av ditt eget klipp, og hør svar i den - laget her, på grafikkbrikken, av Chatterbox. Klippet blir på denne enheten og sendes aldri noe sted. Bare engelsk.',
  'dv.leadMany':
    'Lag en stemme av noen sekunder av ditt eget klipp, og hør svar i den - laget her, på grafikkbrikken, av Chatterbox. Klippet blir på denne enheten og sendes aldri noe sted.',
  'dv.model': 'Modell som lager stemmen',
  'dv.clipReady': 'Klippet er klart ({size}). Det blir på denne enheten.',
  'dv.created': 'Stemmen {name} er klar. Velg «{option}» under Opplesning ovenfor.',
  'dv.notKept': 'Stemmen ble ikke laget: denne nettleseren kunne ikke beholde klippet.',
  'dv.deleted': '{name} og klippet er slettet fra denne enheten.',
  'dv.deleteAsk': 'Slette {name} og klippet fra denne enheten?',
  'common.cancel': 'Avbryt',
  'common.close': 'Lukk',
  'common.delete': 'Slett',
  'common.dismiss': 'Lukk',
  'common.working': 'Arbeider…',
  'tune.title': 'Finjusteringer',
  'tune.openFor': 'Finjusteringer for {model}',
  'tune.lead':
    'Avansert. Appen stiller inn alt dette selv: endre et felt bare hvis modellen ikke fungerer godt. Hvert felt sier hva Auto gir.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Lagre',
  'tune.reset': 'Tilbake til Auto',
  'tune.resetAll': 'Sett alt tilbake til Auto',
  'tune.errNumber': 'Skriv et heltall.',
  'tune.errRange': 'Bruk et tall fra {min} til {max}.',
  'tune.window': 'Kontekstvindu (tokener)',
  'tune.windowNote':
    'Hvor mye modellen leser om gangen. Samtalen tilpasses det og komprimeres før det er fullt.',
  'tune.srcProvider': 'Auto: ~{tokens} (fra leverandøren).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (antatt: serveren oppgir ikke noe). Angi vinduet serveren kjører den med.',
  'tune.srcDevice': '{tokens} (på denne enheten: bestemt av modellen, ikke her).',
  'tune.windowClamped':
    'Leverandøren oppgir ~{tokens}: et større vindu ville blitt avvist, så ~{tokens} brukes.',
  'tune.thinking': 'Tenking',
  'tune.thinkingNote':
    'Tenketokener betales som utdata: et høyere nivå hjelper på vanskelige oppgaver, koster mer og tar lengre tid.',
  'tune.thinkAutoOn': 'Auto: modellen tenker av seg selv som standard.',
  'tune.thinkAutoOff': 'Auto: ingenting bes om; leverandøren bestemmer.',
  'tune.optOff': 'Av',
  'tune.optLow': 'Lav',
  'tune.optMedium': 'Middels',
  'tune.optHigh': 'Høy',
  'tune.optBudget': 'Et tokenbudsjett',
  'tune.budget': 'Tenkebudsjett (tokener)',
  'tune.budgetNote':
    'Anthropic og Gemini tar et nøyaktig budsjett; andre leverandører tenker på Høy.',
  'tune.budgetTooBig': 'Dette budsjettet er for stort (det må være under {tokens}): {high} brukes.',
  'tune.cap': 'Utdatatak for ett kall (tokener)',
  'tune.capNote': 'Det meste ett kall kan skrive. Et langt svar eller en lang fil trenger mer.',
  'tune.capAuto': 'Auto: omtrent {answer} for et svar og {step} for et steg (en del av vinduet).',
  'tune.capAutoThinks': 'Auto: ingen tak mens modellen tenker – leverandørens grense gjelder.',
  'tune.capClamped': 'Over vinduet (~{tokens}): ~{tokens} brukes.',
  'tune.tools': 'Verktøykall',
  'tune.toolsNote':
    'Innebygde: modellens egne funksjonskall. Via instruksjoner: JSON i teksten, som enhver modell kan skrive.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Avansert',
  'adv.lead':
    'Hvordan agenten jobber seg fram til et svar. Auto er det appen gjør selv; endre bare når du trenger det.',
  'adv.compaction': 'Komprimer lange samtaler',
  'adv.compactionNote':
    'Før vinduet er fullt, oppsummeres den tidligere delen. Av: en lang chat stopper når den ikke lenger får plass.',
  'adv.threshold': 'Komprimer ved (% av vinduet)',
  'adv.thresholdAuto':
    'Auto: {value} %. Lavere komprimerer tidligere, som oftere koster et sammendrag.',
  'adv.summariser': 'Hvem skriver sammendragene',
  'adv.summariserAuto': 'Auto: modellen som skriver svarene ({model}).',
  'adv.loopNote':
    'Grenser for ett svar. En kjøring som når en, stopper ved neste steg og svarer likevel.',
  'adv.maxPlanSteps': 'Steg i en plan',
  'adv.maxIterations': 'Utførte steg per svar',
  'adv.maxRevisions': 'Planrevisjoner per svar',
  'adv.maxToolCalls': 'Verktøykall per svar',
  'adv.helpersPerRun': 'Andre modeller per svar',
  'adv.stepTimeout': 'Tidsgrense for et steg (sekunder)',
  'adv.maxTotalTokens': 'Tokenbudsjett per svar',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'ingen grense',
  'device.title': 'Modeller på denne enheten',
  'device.lead':
    'Modeller som kjører i denne nettleseren, på denne enheten. Hver lastes ned én gang - fra Hugging Face, chatmodellenes kode også fra GitHub - og virker deretter også uten nett.',
  'device.chatNote':
    'Kjører på enhetens grafikkbrikke (WebGPU). Mindre og tregere enn skymodellene, med kort minne av samtalen. Bare chat - ingen bilder, nettsøk eller tale gjennom den.',
  'device.checking': 'Sjekker hva denne enheten kan kjøre…',
  'device.noWebgpu':
    'Modellene som trenger grafikkbrikken - chattemodellene og Whisper large v3 turbo - kan ikke kjøre i denne nettleseren: den har ikke WebGPU. Nye Chrome og Edge, og Safari 26, har det. Ingenting er lastet ned. Tale til tekst og søk etter betydning nedenfor virker uten.',
  'device.noAdapter':
    'Modellene som trenger grafikkbrikken - chattemodellene og Whisper large v3 turbo - kan ikke kjøre her: denne nettleseren har WebGPU, men ingen grafikkbrikke den får bruke (den kan være slått av, eller brikken støttes ikke). Ingenting er lastet ned. Tale til tekst og søk etter betydning nedenfor virker uten.',
  'device.memoryUnknown':
    'Denne nettleseren oppgir ikke hvor mye minne enheten har, så bare modeller som trenger høyst {limit} grafikkminne, tilbys.',
  'device.size': 'Nedlasting {size} · trenger {memory} grafikkminne',
  'device.bits': '{bits}-biters utgave',
  'device.window1k': 'kort hukommelse: 1024 tokener',
  'device.math32': 'utgaven for grafikkbrikker uten 16-biters tall',
  'device.noF16':
    'Ikke på denne enheten: grafikkbrikken mangler 16-biters tall som denne utgaven trenger.',
  'device.tooBig': 'For stor for minnet på denne enheten.',
  'device.window': 'kontekst ~{window} tokens på denne enheten',
  'device.windowTooSmall':
    'Ikke for chat: vinduet på ~{window} tokens er for lite for assistentens instruksjoner og verktøy (den trenger {need}).',
  'device.windowMemory':
    'Ikke for chat på denne enheten: grafikkminnet rommer bare et vindu på ~{window} tokens for denne modellen, og assistenten trenger {need}.',
  'device.unknownRow': 'Tilbys ikke her: nettleseren oppgir ikke om enheten har nok minne til den.',
  'device.showAll': 'Vis alle modeller',
  'device.download': 'Last ned',
  'device.resume': 'Fortsett nedlastingen',
  'device.downloaded': 'På enheten',
  'device.partial': 'Delvis lastet ned',
  'device.progress': 'Laster ned og starter: {percent} %',
  'device.stop': 'Stopp nedlastingen',
  'device.stopped':
    'Stoppet. Det som ble lastet ned, blir på enheten: å fortsette henter bare resten.',
  'device.failed': 'Modellen kunne ikke startes på denne enheten.',
  'device.failedNetwork':
    'Nedlastingen ble avbrutt (tilkoblingen eller serveren). Det som ble lastet ned, er tatt vare på: å fortsette henter bare resten.',
  'device.failedGpu':
    'Grafikkbrikken på denne enheten kunne ikke kjøre modellen (for lite minne, eller ikke støttet). Prøv en mindre.',
  'device.ready': '{model} er klar: den svarer på denne enheten.',
  'device.kept': 'Denne nettleseren beholder modellen til du sletter den.',
  'device.mayEvict':
    'Nettleseren lovet ikke å beholde den: når enheten får lite plass, kan den slette modellen - last den da ned her igjen.',
  'device.continue': 'Fortsett',
  'device.delete': 'Slett modellen',
  'device.deleteConfirm':
    'Slette {model} fra denne enheten? Å laste den ned igjen henter alt på nytt.',
  'device.consentTitle': 'Laste ned {model}?',
  'device.consentText':
    'Omtrent {size} lastes ned fra {hosts} (modellens filer og biblioteket) og lagres på denne enheten, i denne nettleseren - på en målt tilkobling koster det data. Deretter svarer denne modellen på enheten: det du skriver til den, sendes ingen steder. Appen sender fortsatt det du har slått på - andre leverandørers modeller, MCP-serverne dine, nettsøk. Slett modellen her når som helst.',
  'device.consentRuntime':
    'Appen beholder også chatmotoren sin på denne enheten ({size}), slik at modellen fortsatt virker uten nett etter at appen er oppdatert. Den slettes sammen med den siste modellen.',
  'device.consentLicence': 'Ved å laste den ned godtar du modellens lisens:',
  'device.licenceLabel': 'Lisensen:',
  'device.nonCommercial':
    'Ikke for kommersiell bruk: lisensen tillater bare forskning og evaluering.',
  'device.commercialLimited':
    'Kommersiell bruk bare for organisasjoner med under 10 millioner dollar i årlig omsetning (ifølge lisensen).',
  'device.licenceOnCard': 'les den på modellens kort',
  'device.consentOk': 'Last ned {size}',
  'device.remove': 'Fjern, med modellene',
  'device.removeConfirm':
    'Fjerne «Chat på denne enheten» og slette alle modeller lastet ned til denne enheten?',
  'mem.title': 'Minne',
  'mem.lead':
    'Assistentens eget minne, lagret på denne enheten. Assistenten skriver det selv: notater om det som vil hjelpe i en senere chat – prosjektene dine, beslutninger som er tatt, hva du foretrekker – og leksjoner om hvordan ting gjøres her. Notatene sendes med hver forespørsel til modellen som svarer; en leksjon bare når assistenten velger den (til da navnet og når den gjelder). Hver endring vises i chatten med «Angre», og her kan du rette eller slette alt.',
  'mem.on': 'Husk fra chat til chat',
  'mem.off':
    'Av: Assistenten leser ikke notatene og leksjonene sine og skriver ingen nye. Det som er lagret, blir til du sletter det.',
  'mem.notesTitle': 'Hva assistenten husker',
  'mem.notesLead':
    'Notater den har tatt i chattene dine: prosjektene dine, beslutninger, preferanser. De sendes til modellen med hver forespørsel.',
  'mem.addOpen': 'Be assistenten huske noe',
  'mem.addLabel': 'Hva skal den huske?',
  'mem.add': 'Legg til',
  'mem.addHint':
    'Ett kort notat, for eksempel «Jeg bruker metriske enheter» eller «Hageprosjektet skal være ferdig i mai». Opptil {max} tegn.',
  'mem.count': 'Notater: {count} av {max}',
  'mem.none': 'Ingen notater ennå. Assistenten skriver ett når noe vil hjelpe i en senere chat.',
  'mem.byYou': 'Sagt av deg · {date}',
  'mem.byAssistant': 'Notert av assistenten · {date}',
  'mem.edit': 'Rediger',
  'mem.editLabel': 'Notatet',
  'mem.save': 'Lagre',
  'mem.lessonsTitle': 'Hva den har lært',
  'mem.lessonsLead':
    'Leksjoner den har skrevet ned til seg selv: hvordan en type oppgave gjøres her, hva som virket. Modellen ser navnet på hver leksjon og når den gjelder; assistenten leser en leksjon når den velger den.',
  'mem.lessonsCount': 'Leksjoner: {count} av {max}',
  'mem.lessonsNone':
    'Ingen leksjoner ennå. Assistenten skriver ned en når den finner ut hvordan noe gjøres.',
  'mem.lessonBy': 'Skrevet ned av assistenten · {date}',
  'mem.lessonRevised': 'Omskrevet, versjon {revision} · {date}',
  'mem.lessonFrom': 'Kilder: {sources}',
  'mem.lessonSaved': 'Lært',
  'mem.lessonUpdated': 'Leksjon oppdatert',
  'mem.lessonForgotten': 'Leksjon glemt',
  'mem.forgetAll': 'Glem alt',
  'mem.forgetAllConfirm':
    'Glemme alle notatene og alle leksjonene til assistenten? Dette kan ikke angres.',
  'mem.data':
    'Notater og leksjoner er en del av sikkerhetskopien som data, som chattene dine: de er ikke under passordfrasen. «Slett alt på denne enheten» sletter dem også.',
  'mem.err.empty': 'Skriv notatet først.',
  'mem.err.long': 'Et notat kan ha opptil {max} tegn. Del det opp i kortere.',
  'mem.err.secret': 'Dette ser ut som et passord eller en nøkkel. Minnet lagrer aldri slikt.',
  'mem.err.card': 'Dette ser ut som et kortnummer. Minnet lagrer aldri slikt.',
  'mem.err.duplicate': 'Dette er allerede husket.',
  'mem.err.full': 'Notatene er fulle. Slett ett for å gi plass.',
  'mem.err.missing': 'Dette notatet er ikke lenger i minnet.',
  'mem.err.failed': 'Det kunne ikke lagres. Prøv igjen.',
  'mem.err.forget': 'Det kunne ikke slettes. Prøv igjen.',
  'mem.err.lessonsFull': 'Leksjonene er fulle. Slett en for å gi plass.',
  'mem.err.lessonChanged': 'Denne leksjonen er endret siden: ingenting ble angret.',
  'ks.title': 'Minnets indeks: filene og chattene dine',
  'ks.lead':
    'Assistenten kan finne ting i tekstfilene i arbeidsområdet ditt (notater, Markdown, CSV, JSON, HTML), i teksten fra vedlagte PDF-er og i de tidligere chattene dine, uten at du sier hvor de er. Indeksen den søker i, ligger bare på denne enheten og koster ingenting: bare det et søk finner, går til modellen som svarer, som resten av chatten. Filer over {max} MB utelates.',
  'ks.scans':
    'En skannet PDF har ingen tekst, så den er ikke med i dette søket: assistenten leser sidene som bilder i chatten du la den ved i.',
  'ks.on': 'Søk i filene og chattene mine',
  'ks.off':
    'Av: assistenten kan ikke søke i filene og chattene dine, og indeksen er slettet fra denne enheten. Slå det på for å bygge den på nytt.',
  'ks.semTitle': 'Søk etter betydning',
  'ks.semLead':
    'Finner også det du mener, ikke bare ordene du skriver: «regningen fra rørleggeren» kan finne et notat om «betaling for reparasjon av røret». Det trenger en tilkoblet leverandør som lager embeddings, eller en modell lastet ned til denne enheten, og det er av til du slår det på.',
  'ks.semOn': 'Søk etter betydning',
  'ks.semNoProvider':
    'Ingen av de tilkoblede leverandørene lager embeddings her (Google, OpenAI, OpenRouter og Qwen gjør det). Koble til en av dem for å slå dette på; søk etter ord virker som før.',
  'ks.semModel': 'Embedding-modell',
  'ks.semNoModel': '{provider} viser ingen embedding-modell for denne nøkkelen.',
  'ks.semNoAuto':
    'Ingen modell fra {provider} velges automatisk her (bare en betalt modell laget for mange språk, med plass til en lang del, ville blitt valgt): velg en for å slå dette på.',
  'ks.semUnread':
    'Embedding-modellene fra {provider} kunne ikke leses akkurat nå: ingenting sendes før de er lest. Søk etter ord virker som før.',
  'ks.semOffProvider':
    'Søk etter betydning slo seg av selv: {provider}, som laget vektorene, er ikke lenger tilkoblet eller kan ikke lenger lage dem. Ingenting ble sendt til en annen leverandør, og vektorene ble slettet. Slå det på igjen for å velge hvem som lager dem.',
  'ks.semOffModel':
    'Søk etter betydning slo seg av selv: {model} er ikke lenger på listen over modeller hos {provider}. Ingenting ble sendt til en annen modell, og vektorene ble slettet. Slå det på igjen for å velge en modell.',
  'ks.semOffUnsaved':
    'Søk etter betydning slo seg av selv: ingen leverandør var lagret for å lage vektorene. Ingenting ble sendt til en annen leverandør, og vektorene ble slettet. Slå det på igjen for å velge hvem som lager dem.',
  'ks.semOffDevice':
    'Søk etter betydning slo seg av selv: modellen er ikke på denne enheten - slettet, ryddet bort av nettleseren, eller dette er en annen enhet (en sikkerhetskopi tar den ikke med). Ingenting ble sendt til en leverandør, og vektorene ble slettet. Last ned modellen igjen for å slå det på.',
  'od.title': 'På denne enheten',
  'pick.model': 'Modell',
  'pick.choose': 'Velg en modell…',
  'pick.checking': 'Sjekker…',
  'pick.downloaded': 'Lastet ned',
  'pick.download': 'Last ned · {size}',
  'pick.downloading': 'Laster ned {percent} %',
  'pick.needsDownload': 'Må lastes ned · {size}',
  'pick.unavailable': 'Ikke tilgjengelig på denne enheten: {reason}',
  'pick.why.noWebgpu': 'ingen WebGPU',
  'pick.why.noF16': 'ingen shader-f16',
  'pick.why.memory': 'for lite minne',
  'pick.why.memoryUnknown': 'nettleseren oppgir ikke minnet sitt',
  'pick.why.unsupported': 'denne nettleseren kan ikke kjøre den',
  'pick.why.notChat': 'ikke egnet for chat',
  'pick.redownload': 'Last ned på nytt · {size}',
  'pick.needsNote':
    '{model} er ikke lenger på denne enheten (slettet, eller fjernet av nettleseren). Ingenting annet brukes i stedet: last den ned på nytt, eller velg en annen.',
  'pick.manage': 'Administrer nedlastinger',
  'pick.keep': 'Behold nåværende valg',
  'pick.deviceLead':
    'Modeller på denne enheten er gratis, og det de jobber med, blir her. En modell som ikke er lastet ned ennå, viser først størrelse, lisens og kilde, og velges når nedlastingen er ferdig.',
  'od.unsupported': 'Denne nettleseren kan ikke kjøre modeller på enheten.',
  'od.tooBig':
    'Denne modellen er for stor for denne enheten: nettleseren ville lukket fanen mens den kjører. Velg en mindre, eller en leverandør.',
  'od.downloading': 'Laster ned: {loaded} av {total}',
  'od.stop': 'Stopp',
  'od.ready': 'Lastet ned: {size} på denne enheten.',
  'od.delete': 'Slett den nedlastede modellen',
  'od.stopped': 'Stoppet. Filene som kom hele, beholdes: en ny nedlasting fortsetter derfra.',
  'od.failed': 'Nedlastingen ble ikke ferdig. Ingenting ødelagt beholdes - prøv igjen.',
  'od.consentAsk': 'Laste ned {model} til denne enheten?',
  'od.consentWhat':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her: opptakene dine og teksten i filene og chattene dine sendes ingen steder for den. Det den lager, går videre som alt du skriver: en transkripsjon inn i meldingen din, avsnittene et søk finner til chattens modell. Kjøremiljøet ({runtime}) kommer fra dette nettstedet.',
  'od.consentImages':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her, på grafikkbrikken: beskrivelsene av bildene dine sendes ingen steder, og det er gratis. Den lager et kvadratisk bilde på 384 × 384 piksler på noen minutter. Kjøremiljøet ({runtime}) kommer fra dette nettstedet. Bildet den lager, går videre som ethvert bilde: til chattens modell, hvis den leser bilder.',
  'od.consentImagesCpu':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her, på prosessoren: beskrivelsene av bildene dine sendes ingen steder, og det er gratis. Den lager et kvadratisk bilde på 512 × 512 piksler på noen minutter. Kjøremiljøet ({runtime}) kommer fra dette nettstedet. Bildet den lager, går videre som ethvert bilde: til chattens modell, hvis den leser bilder.',
  'od.consentImages512':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her, på grafikkbrikken: beskrivelsene av bildene dine sendes ingen steder, og det er gratis. Den lager et kvadratisk bilde på 512 × 512 piksler på noen minutter. Kjøremiljøet ({runtime}) kommer fra dette nettstedet. Bildet den lager, går videre som ethvert bilde: til chattens modell, hvis den leser bilder.',
  'od.consentImages1024':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her, på grafikkbrikken: beskrivelsene av bildene dine sendes ingen steder, og det er gratis. Den lager et kvadratisk bilde på 1024 × 1024 piksler på noen minutter. Kjøremiljøet ({runtime}) kommer fra dette nettstedet. Bildet den lager, går videre som ethvert bilde: til chattens modell, hvis den leser bilder.',
  'od.consentSpeech':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her, på grafikkbrikken: klippet ditt og teksten den leser sendes ingen steder, og det er gratis. Den snakker bare engelsk. Kjøremiljøet ({runtime}) kommer fra dette nettstedet.',
  'od.consentSpeechMany':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her, på grafikkbrikken: klippet ditt og teksten den leser sendes ingen steder, og det er gratis. Kjøremiljøet ({runtime}) kommer fra dette nettstedet.',
  'od.consentReader':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her: teksten den leser, sendes ingen steder, og det er gratis. Kjøremiljøet ({runtime}) kommer fra dette nettstedet.',
  'od.license': 'Lisens: {license}.',
  'od.imageLicence':
    '{license}: all lovlig bruk, også kommersiell, men ikke bruken vedlegg A forbyr - blant annet militær bruk, skade på mindreårige, trakassering, desinformasjon og diskriminering.',
  'od.imageLicenceRail':
    '{license}: all lovlig bruk, også kommersiell, men ikke bruken vedlegg A forbyr - blant annet skade på mindreårige, trakassering, desinformasjon og diskriminering.',
  'od.imageLicenceGemma':
    '{license}; tekstkoderen, Gemma 2, under Gemmas bruksvilkår: all lovlig bruk, også kommersiell, men ikke bruk som retningslinjene for forbudt bruk forbyr - blant annet å skade mindreårige, trakassering, desinformasjon, å utgi seg for andre og seksuelt eksplisitt innhold.',
  'od.ttsLicence':
    '{license}: all lovlig bruk, også kommersiell, men ikke bruken vedlegg A forbyr - blant annet å skade mindreårige, desinformasjon, trakassering, å utgi seg for noen uten samtykke og å utgi talen for ikke maskinlaget.',
  'od.heavy':
    'En stor modell for denne enheten: på en iPhone, eller en enhet med lite minne, kan nettleseren lukke fanen mens den kjører. Prøv den først på noe kort.',
  'od.download': 'Last ned ({size})',
  'od.start': 'Last ned modellen ({size})…',
  'od.semNote':
    'Teksten i de indekserte filene og chattene gjøres om til vektorer av {model} på denne enheten: ingenting sendes for det, og det er gratis. Det et søk finner, går fortsatt til chattens modell, som med enhver leverandør. Første gang tar det litt tid.',
  'od.semSwitchAsk':
    'Bytte til {model} på denne enheten? Hele indeksen din gjøres om til vektorer igjen av den – ingenting sendes, men det tar litt tid – og vektorene som er laget så langt, slettes.',
  'od.semSwitch': 'Bytt og lag på nytt',
  'od.first': 'Last ned modellen først for å slå dette på.',
  'od.sttModel': 'Modell på denne enheten',
  'od.sttNote':
    'Stemmen din gjøres om til tekst av Whisper på denne enheten: opptaket sendes ikke, og det er gratis; teksten går så til chattens modell som alt du skriver. Whisper får appens språk ({language}) og gjenkjenner ikke andre: vil du diktere på et annet språk, bytt appens språk ({where}) eller velg en leverandør. Whisper base er raskere; Whisper small gjør færre feil (på russisk omtrent halvparten), men er tre ganger så stor å laste ned og å kjøre.',
  'od.sttMissing': 'modellen er ikke på denne enheten (last den ned i Innstillinger → Stemme)',
  'od.sttFailed': 'modellen på denne enheten kunne ikke kjøre (nettleseren mangler kanskje minne)',
  'od.sttTimeout': 'modellen på denne enheten brukte for lang tid og ble stoppet',
  'od.sttAbsent':
    'Talegjenkjenning er satt til denne enheten, men {model} er ikke her - slettet, ryddet bort av nettleseren, eller dette er en annen enhet. Last den ned nedenfor, eller velg en leverandør: til da er det ingen talegjenkjenning.',
  'od.offline': 'Den virker uten nett: modellen og kjøremiljøet lagres her.',
  'od.gpuOnly':
    '{model} kjører bare på grafikkbrikken (WebGPU), og denne nettleseren har ingen den får bruke: den tilbys ikke her - på prosessoren ville den vært altfor treg. Velg en annen modell.',
  'od.gpuFirst':
    'Den kjører på grafikkbrikken (WebGPU), med et eget kjøremiljø ({size}) fra dette nettstedet: det lastes ned med den første modellen som trenger det, og lagres sammen med den.',
  'od.sttGpu':
    'Whisper large v3 turbo gjør færrest feil av de tre; den kjører på grafikkbrikken (WebGPU) og er den største nedlastingen ({size}).',
  'od.englishOnly': 'Bare engelsk',
  'od.languages': 'Språk: {list}',
  'od.languagesMany': 'Rundt 100 språk',
  'od.attribution': 'Kreditering: {text}',
  'od.f16Only':
    '{model} trenger 16-bits regning på grafikkbrikken (shader-f16), som denne ikke har: den tilbys ikke her. Velg en annen modell.',
  'od.gpuMemoryUnsure':
    '{model} trenger omtrent {memory} grafikkminne, noe denne nettleseren ikke kan sjekke før nedlastingen: på en svakere grafikkbrikke starter den kanskje ikke.',
  'od.sttNoteEnglish':
    'Stemmen din gjøres om til tekst av {model} på denne enheten: opptaket sendes ikke, og det er gratis; teksten går så til chattens modell som alt du skriver. {model} forstår bare engelsk: for et annet språk, velg en annen modell eller en leverandør.',
  'od.sttNoteGiven':
    'Stemmen din gjøres om til tekst av {model} på denne enheten: opptaket sendes ikke, og det er gratis; teksten går så til chattens modell som alt du skriver. {model} får appens språk ({language}) og gjenkjenner ikke andre: vil du diktere på et annet språk, bytt appens språk ({where}) eller velg en leverandør.',
  'od.sttNoteAuto':
    'Stemmen din gjøres om til tekst av {model} på denne enheten: opptaket sendes ikke, og det er gratis; teksten går så til chattens modell som alt du skriver. {model} finner språket selv, blant dem raden dens nevner.',
  'od.sttMore': 'Andre modeller for tale til tekst',
  'od.ttsMore': 'Stemmemodeller på denne enheten',
  'od.mayEvict':
    'Nettleseren kan fjerne den når enheten får lite plass - og Safari, for et nettsted som ikke er lagt til på Hjem-skjermen, etter 7 dager uten besøk. Den kan lastes ned igjen.',
  'od.noSpace':
    'Ikke nok plass: nettleseren gir dette nettstedet {free}, og modellen trenger {size}. Frigjør plass, eller velg en leverandør.',
  'od.deleteAskSearch':
    'Slette {model} ({size}) fra denne enheten? Søk etter betydning slås av, og vektorene slettes. Du kan laste den ned igjen og slå det på.',
  'od.deleteAskVoice':
    'Slette {model} ({size}) fra denne enheten? Talegjenkjenning på denne enheten stopper til du laster den ned igjen - ingen leverandør tar over.',
  'od.deleteAskImages':
    'Slette {model} ({size}) fra denne enheten? Bilder på denne enheten stopper til du laster den ned igjen - ingen leverandør tar over.',
  'od.deleteAskSpeech':
    'Slette {model} ({size}) fra denne enheten? Stemmene dine på denne enheten slutter å lese til du laster den ned igjen; enhetens stemme leser i stedet.',
  'od.deleteAskReader':
    'Slette {model} ({size}) fra denne enheten? Den slutter å lese høyt til du laster den ned igjen; enhetens stemme leser i stedet.',
  'od.cloneFailed':
    'din stemme på denne enheten kunne ikke lese det (enheten mangler kanskje minne)',
  'od.errMissing':
    'Talemeldingen kunne ikke transkriberes: modellen er ikke på denne enheten (last den ned i Innstillinger → Stemme).',
  'od.errTimeout':
    'Talemeldingen kunne ikke transkriberes: modellen på denne enheten brukte for lang tid og ble stoppet.',
  'od.errFailed':
    'Talemeldingen kunne ikke transkriberes: modellen på denne enheten kunne ikke kjøre (nettleseren mangler kanskje minne).',
  'ks.semSends':
    'Når det er på, sendes teksten fra de indekserte filene og chattene dine til {provider} ({model}) med nøkkelen din, noen deler om gangen, og gjøres om til vektorer - lister med tall som står for betydningen. Hvert søk sender også spørringen sin. Vektorene blir på denne enheten; en sikkerhetskopi har dem ikke med (de lages på nytt fra teksten). Av sletter dem.',
  'ks.semSwitchAsk':
    'Bytte til {provider} ({model})? Teksten i hele indeksen din sendes dit på nytt med nøkkelen din, og vektorene som er laget så langt, slettes.',
  'ks.semSwitch': 'Bytt og send på nytt',
  'ks.semCost':
    'Å sende for det indeksen har nå: omtrent {tokens} tokens, omtrent {cost} til leverandørens listepris.',
  'ks.semCostUnknown': 'Å sende for det indeksen har nå: omtrent {tokens} tokens.',
  'ks.semProgress': 'Deler av indeksen med vektorer: {embedded} av {chunks}.',
  'ks.semStarting': 'Starter når en chat er åpen.',
  'ks.semBuilding': 'Lager vektorer, noen deler om gangen…',
  'ks.semWaiting': 'Leverandørens grense per minutt er nådd: prøver igjen om et minutt.',
  'ks.semDone': 'Klar: hele indeksen søkes også etter betydning.',
  'ks.semPaused': 'Stoppet: ingenting sendes før du fortsetter (eller åpner appen igjen).',
  'ks.semFull': 'Grensen på {max} vektorer er nådd: resten av indeksen søkes bare etter ord.',
  'ks.semFailed': 'Stoppet: {reason} Søk etter ord virker som før.',
  'ks.semFail.refused': 'leverandøren avviste nøkkelen.',
  'ks.semFail.quota': 'leverandørens kvote er brukt opp.',
  'ks.semFail.noBalance': 'kontoen har ingen saldo igjen.',
  'ks.semFail.notOffered': 'denne modellen er ikke tilgjengelig for denne nøkkelen.',
  'ks.semFail.network': 'leverandøren svarte ikke.',
  'ks.semFail.unusable':
    'modellen sendte vektorer som ikke kan lagres (en annen størrelse enn den som ble bedt om, eller enn de lagrede): velg en annen embedding-modell.',
  'ks.semFail.failed': 'leverandørens svar kunne ikke brukes.',
  'ks.semFail.deviceMissing': 'modellen er ikke lenger på denne enheten.',
  'ks.semFail.deviceFailed':
    'modellen på denne enheten kunne ikke kjøre (nettleseren mangler kanskje minne).',
  'ks.semQueryFailed': 'Det siste søket kunne ikke bruke betydning og søkte bare etter ord.',
  'ks.semSent': 'Sendt fra denne siden så langt: {tokens} tokens.',
  'ks.semSentAbout': 'Sendt fra denne siden så langt: omtrent {tokens} tokens.',
  'ks.semStop': 'Stopp',
  'ks.semResume': 'Fortsett',
  'ks.semRetry': 'Prøv igjen',
  'sk.title': 'Ferdigheter',
  'sk.lead':
    'En ferdighet er et sett instruksjoner for en type oppgave. Assistenten ser beskrivelsen av hver ferdighet og leser resten bare når en oppgave trenger det.',
  'sk.dataNote':
    'Alt i en ferdighet er tekst. Appen kjører ingenting fra den: assistenten kan lese filene og kjører kode bare i sin egen sandkasse, etter å ha spurt deg. En ferdighet du legger til, er ditt eget ansvar.',
  'sk.builtin': 'Innebygde',
  'sk.yours': 'Dine ferdigheter',
  'sk.none': 'Du har ikke lagt til noen ferdigheter ennå.',
  'sk.add': 'Legg til en ferdighet',
  'sk.addHint':
    'En Markdown-fil (.md), eller et .zip- eller .skill-arkiv med én eller flere ferdighetsmapper (hver med en SKILL.md).',
  'sk.use': 'Bruk ferdigheten {name}',
  'sk.view': 'Vis',
  'sk.delete': 'Slett',
  'sk.deleteConfirm': 'Slette ferdigheten {name} fra denne enheten?',
  'sk.files': 'Filer: {count}',
  'sk.skipped': 'Utelatt (ikke tekst): {count}',
  'sk.reviewTitle': 'Legg til i ferdighetene dine',
  'sk.name': 'Navn',
  'sk.description': 'Når den brukes',
  'sk.save': 'Legg til',
  'sk.replace': 'Erstatt ferdigheten du allerede har med dette navnet',
  'sk.err.type': 'Velg en .md-, .zip- eller .skill-fil.',
  'sk.err.archive': 'Denne filen er ikke et ZIP-arkiv, eller den er skadet.',
  'sk.err.big':
    'Arkivet er for stort: for mange filer, for mange byte, eller det pakkes ut til langt mer enn størrelsen sin.',
  'sk.err.entry':
    'Arkivet har en oppføring som ikke kan brukes: en bane utenfor arkivet, en lenke eller samme navn to ganger.',
  'sk.err.encrypted': 'Arkivet er beskyttet med passord. Fjern passordet og prøv igjen.',
  'sk.err.method':
    'Arkivet bruker en komprimering denne appen ikke kan lese. Lagre det som en vanlig ZIP.',
  'sk.err.noSkill': 'Fant ingen SKILL.md i arkivet.',
  'sk.err.frontmatter':
    'SKILL.md må være tekst som begynner med et navn og en beskrivelse mellom ----linjer.',
  'sk.err.name':
    'Et navn består av små latinske bokstaver, sifre og enkle bindestreker, opptil 64 tegn.',
  'sk.err.description': 'En beskrivelse trengs, opptil 1024 tegn.',
  'sk.err.size': 'Ferdigheten er for stor.',
  'sk.err.builtin': 'En innebygd ferdighet har dette navnet. Velg et annet.',
  'sk.err.limit': 'Appen lagrer ikke flere ferdigheter. Slett en først.',
  'mcp.title': 'MCP-servere',
  'mcp.lead':
    'Koble til dine egne verktøyservere (Model Context Protocol, over HTTP). Assistenten kan da kalle verktøyene deres, og det den sender, går til den serveren. En server du legger til, er ditt eget ansvar.',
  'mcp.empty': 'Ingen servere ennå.',
  'mcp.add': 'Legg til en server',
  'mcp.url': 'Adresse',
  'mcp.name': 'Navn (valgfritt)',
  'mcp.auth': 'Autorisasjon',
  'mcp.authNone': 'Ingen',
  'mcp.authHeaders': 'Hoder',
  'mcp.authOauth': 'Logg inn (OAuth)',
  'mcp.headerName': 'Hodenavn',
  'mcp.headerValue': 'Verdi',
  'mcp.headerAdd': 'Legg til et hode',
  'mcp.headersNote':
    'Verdiene krypteres og lagres på denne enheten, som nøklene dine. De sendes bare til denne serveren.',
  'mcp.oauthNote':
    'Du sendes til serverens påloggingsside og tilbake hit. Påloggingen lagres kryptert på denne enheten.',
  'mcp.connecting': 'Kobler til…',
  'mcp.needsAuth': 'Pålogging trengs',
  'mcp.notConnected': 'Ikke tilkoblet',
  'mcp.use': 'Bruk serveren {name}',
  'mcp.reconnect': 'Koble til på nytt',
  'mcp.refresh': 'Oppdater verktøy',
  'mcp.refreshHint':
    'Leser serverens verktøy, ferdigheter og apper på nytt over samme tilkobling: ingen ny pålogging, og en chat som svarer, beholder verktøyene sine til den er ferdig. Kan ikke serveren liste dem igjen, kobles den til på nytt: verktøyene er borte et øyeblikk, og et kall i mellomtiden kan mislykkes.',
  'mcp.remove': 'Fjern',
  'mcp.removeConfirm': 'Fjerne {name} fra denne enheten, med hodene og påloggingen?',
  'mcp.signIn': 'Logg inn',
  'mcp.signOut': 'Logg ut',
  'mcp.tools': 'Verktøy: {count}',
  'mcp.readOnly': 'skrivebeskyttet',
  'mcp.toolsNote':
    'Hvert verktøy følger chattens tillatelsesmodus (nå: {mode}) med mindre du gir det en egen tillatelse. Appens kall følger samme modus. «Spør alltid» spør hver gang, også i Auto, også for apper. Blokkert: assistenten får det ikke tilbudt, og kall fra appen dens avvises. En endring gjelder fra neste melding.',
  'mcp.tool.appOnly': 'bare for appen',
  'mcp.tool.destructive': 'kan slette data',
  'mcp.tool.hasApp': 'har et grensesnitt',
  'mcp.tool.appOff': 'Grensesnittet vises ikke: apper er slått av for denne serveren.',
  'mcp.perm.for': 'Tillatelse for {name}',
  'mcp.perm.mode': 'Etter modus',
  'mcp.perm.allow': 'Tillat alltid',
  'mcp.perm.ask': 'Spør alltid',
  'mcp.perm.deny': 'Blokker',
  'mcp.perm.warn':
    'Dette verktøyet kan slette eller endre data på serveren. Med «Tillat alltid» kjører det uten å spørre, i alle moduser.',
  'mcp.perm.warnConfirm': 'Tillat likevel',
  'mcp.perm.badName':
    'Det kan ikke lagres en tillatelse for navnet på dette verktøyet (for langt eller med tegn som ikke kan lagres), så det følger modusen.',
  'mcp.perm.full':
    'Denne serveren har allerede {max} egne tillatelser. Sett først én tilbake til «Etter modus».',
  'mcp.perm.notListed':
    'Serveren lister ikke dette verktøyet nå. Oppdater verktøyene og prøv igjen.',
  'mcp.perm.shared':
    'Et annet verktøy på denne serveren har samme navn for assistenten: den strengeste av de to tillatelsene gjelder for begge.',
  'mcp.perm.kept':
    'Verktøy serveren ikke lister nå, men som har en tillatelse: {count}. «Spør alltid» og «Blokker» gjelder igjen hvis den lister dem; en «Tillat alltid» forsvinner med verktøyet sitt.',
  'mcp.perm.forget': 'Glem dem',
  'mcp.perm.custom': 'Tilpasset',
  'mcp.perm.forGroup': 'Tillatelse for hvert verktøy i «{group}»',
  'mcp.perm.forAll': 'Tillatelse for hvert verktøy på serveren {name}',
  'mcp.perm.warnMany':
    'Verktøy her som kan slette eller endre data på serveren: {count}. Med «Tillat alltid» kjører de uten å spørre, i alle moduser.',
  'mcp.perm.batchFull':
    'En server beholder høyst {max} egne tillatelser, og dette ville gi {count}. Ingenting ble endret: velg for en mindre gruppe, eller sett først noen verktøy tilbake til «Etter modus».',
  'mcp.perm.batchNotListed':
    'Serveren viser ikke noen av disse verktøyene nå. Ingenting ble endret: oppdater verktøyene, og prøv igjen.',
  'mcp.perm.batchBadName':
    'Det kan ikke lagres en tillatelse for navnene til noen av disse verktøyene. Ingenting ble endret.',
  'mcp.groupsNote':
    'Hvert verktøy er bare i én gruppe, den første som passer: «Bare for appen», «Endrer eller sletter data» (med grensesnitt eller uten), «Interaktive», «Skrivebeskyttet». Så «Tillat alltid» på «Interaktive» eller «Skrivebeskyttet» dekker aldri et verktøy som skriver. En gruppes tillatelse settes på hvert av verktøyene i den; et verktøy endret for seg gjør gruppen «Tilpasset», og et som serveren legger til senere, starter «Etter modus».',
  'mcp.group.all': 'Alle verktøy',
  'mcp.group.app': 'Bare for appen',
  'mcp.group.write': 'Endrer eller sletter data',
  'mcp.group.interactive': 'Interaktive',
  'mcp.group.read': 'Skrivebeskyttet',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Verktøy i denne gruppen',
  'mcp.group.shown': 'Treff: {shown} av {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Finn et verktøy etter navn',
  'mcp.filterNote':
    'Filteret gjør bare listen kortere: en gruppes tillatelse og «Alle verktøy» settes fortsatt på hvert verktøy i gruppen eller på serveren, vist eller ikke.',
  'mcp.now.assistant': 'Nå, for assistenten: {what}',
  'mcp.now.app': 'Nå, for appen dens: {what}',
  'mcp.effect.runs': 'kjører uten å spørre',
  'mcp.effect.asks': 'spør deg først',
  'mcp.effect.blocked': 'blokkert',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Spør',
  'mcp.mode.askAll': 'Spør alltid',
  'mcp.mode.readOnly': 'Bare lesing',
  'mcp.skills': 'Ferdigheter fra denne serveren',
  'mcp.skillsFor': 'Ferdigheter fra serveren {name}',
  'mcp.skillsNote':
    'Eksperimentelt. Serverens ferdigheter tilbys assistenten, og du blir spurt i chatten før teksten i en av dem når den. Når du slår det på, kobles det til på nytt, med den nyere protokollen (2026-07-28) hvis serveren har den.',
  'mcp.apps': 'Apper fra denne serveren',
  'mcp.appsFor': 'Apper fra serveren {name}',
  'mcp.appsNote':
    'Et verktøys eget grensesnitt, vist i chatten i en avskjermet ramme på et annet nettsted (agent-demo-apps.dudko.workers.dev): det kan ikke lese denne chatten, nøklene eller filene dine. Verktøyene følger tillatelsen du har valgt for verktøy: under Auto kjører de uten å spørre, under Spør venter en endring på svaret ditt, og under Bare lesing blir den avvist. En tillatelse du gir ett verktøy i listen nedenfor, går foran modusen. Av som standard.',
  'mcp.questionsNote':
    'Under et verktøykall kan en server be deg fylle ut et skjema. Svaret ditt går bare til den serveren: aldri til assistenten, og det lagres ikke.',
  'mcp.err.url':
    'Skriv inn en nettadresse som https://example.com/mcp, uten brukernavn eller passord i den.',
  'mcp.err.insecure': 'Bare https://-adresser kan brukes (http:// virker bare for localhost).',
  'mcp.err.duplicate': 'Denne serveren er allerede i listen.',
  'mcp.err.header':
    'Hvert hode trenger et navn og en verdi på én linje. Noen navn settes av nettleseren og kan ikke brukes.',
  'mcp.err.limit': 'Appen lagrer ikke flere servere. Fjern en først.',
  'mcp.err.noAnswer':
    'Ikke noe svar fra serveren. Den kan ikke nås, eller den tillater ikke forespørsler fra {origin} (CORS-innstillingene må tillate denne adressen).',
  'mcp.err.corsHeaders':
    'Noen forespørsler fikk ikke svar. Serveren, eller påloggingsserveren dens, må tillate {origin} og forespørselshodene i CORS-innstillingene.',
  'mcp.err.elsewhere': 'Serveren viste appen til en annen adresse ({host}). Den følges ikke.',
  'mcp.err.unauthorized':
    'Serveren avviste forespørselen ({status}). Sjekk hodene, eller velg pålogging.',
  'mcp.err.status': 'Serveren svarte med en feil ({status}).',
  'mcp.err.timeout': 'Serveren svarte ikke i tide.',
  'mcp.err.failed': 'Kunne ikke koble til: dette svarer ikke som en MCP-server.',
  'mcp.err.notSaved':
    'Nettleseren lagret ikke dette: lagringsplassen for dette nettstedet er full eller utilgjengelig. Ingenting ble endret.',
  'mcp.err.oauth': 'Påloggingen ble ikke fullført. Prøv igjen.',
  'pwa.install': 'Installer appen',
  'pwa.installShort': 'Installer',
  'pwa.iosHint': 'Slik installerer du: trykk på Del og så «Legg til på Hjem-skjerm».',
  'pwa.installed': 'Appen er installert på denne enheten.',
  'pwa.updateReady': 'En ny versjon av appen er klar.',
  'pwa.reload': 'Last inn på nytt',
  'tabs.wiped':
    'Alt på denne enheten ble slettet i en annen fane i appen, så denne fanen har startet på nytt.',
  'tabs.restored':
    'En sikkerhetskopi ble gjenopprettet i en annen fane i appen, så denne fanen har startet på nytt med den.',
  'outdated.data':
    'Dataene dine er fortsatt her, på denne enheten. En nyere versjon av appen har tatt dem over, og denne eldre siden kan ikke lese dem. Last inn på nytt for å få den nyere versjonen.',
  'outdated.still':
    'Dette er fortsatt den eldre versjonen. Lukk appens andre faner og vinduer, sjekk at du er på nett, og last inn på nytt.',
  'app.crashed': 'Noe gikk galt på denne skjermen.',
  'app.resetChat': 'Tilbakestill denne chatten',
  'pwa.offline':
    'Du er frakoblet. Appen åpnes også uten nett, men svar krever forbindelse med leverandøren.',
  'dec.title': 'Beslutninger',
  'dec.lead':
    'En liten, rask modell svarer på agentens lukkede spørsmål - trenger en melding en plan, er arbeidet ferdig - og overlater dem til chattens modell når den ikke er sikker.',
  'dec.off': 'Av',
  'dec.sends':
    'Hvert spørsmål - meldingen din, planen, resultatene så langt - går til {provider} med nøkkelen din.',
  'dec.sendsServer':
    'Hvert spørsmål går til serveren din {provider}, som må returnere tokensannsynligheter (logprobs); en server uten dem brukes ikke.',
  'dec.sendsDevice':
    'Besvares på denne enheten: ingenting sendes. En liten klassifikator - den svarer bare når den er sikker.',
  'od.consentDecisions':
    '{size} fra Hugging Face (huggingface.co), lagret i denne nettleseren på denne enheten. Den kjører her: det den leser, sendes ingen steder for den. Den svarer på agentens lukkede spørsmål bare når den er sikker, og overlater resten til chattens modell. Kjøretidsmiljøet ({runtime}) kommer fra dette nettstedet.',
  'od.deleteAskDecisions':
    'Slette {model} ({size}) fra denne enheten? Beslutninger på denne enheten stopper til du laster den ned igjen.',
  'self.chatModel': 'Chatmodell',
  'self.roleModel': 'Modell: {role}',
  'self.skill': 'Ferdighet: {name}',
  'self.connectMcp': 'Koble til en MCP-server',
  'self.connectMcpText':
    'Legger til en server etter adressen. Nøkkel eller innlogging skriver du selv inn i appen.',
  'self.connectMcpNote': 'Koble bare til en server du stoler på: det den svarer, går til modellen.',
  'self.serverOff': 'Slå av en MCP-server',
  'self.serverOffText':
    'Serveren blir stående i listen; assistenten får ikke lenger verktøyene dens.',
  'self.server': 'Server',
  'self.connectProvider': 'Åpne skjemaet for å koble til en leverandør',
  'self.connectProviderText': 'Nøkkelen skriver du selv inn der; assistenten ser den aldri.',
  'self.provider': 'Leverandør',
  'self.openSettings': 'Åpne en side i innstillingene',
  'self.openSettingsText': 'Viser siden; endrer ingenting av seg selv.',
  'self.page': 'Side',
  'self.toolsWhere':
    'Du ser hver endring før den gjøres. Settes opp på fanen «MCP-servere», under «Appinnstillinger».',
}

export default nb
