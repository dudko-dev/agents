import type { Catalog } from '../en.ts'

/** Nederlands. Met "je", zoals in gangbare apps. */
const nl: Catalog = {
  'onb.title': 'Je assistent, gewoon in je browser',
  'onb.lead':
    'Koppel een modelaanbieder met je eigen API-sleutel. De sleutel wordt versleuteld op dit apparaat bewaard en alleen naar die aanbieder gestuurd.',
  'onb.pick': 'Kies een aanbieder',
  'onb.more': 'Meer aanbieders kun je later koppelen in de instellingen.',
  'prov.google': 'Gemini-modellen. Er is een gratis abonnement.',
  'prov.anthropic': 'Claude-modellen.',
  'prov.openai': 'GPT-modellen.',
  'prov.openrouter': 'Eén sleutel voor modellen van veel bedrijven.',
  'prov.deepseek': 'DeepSeek-modellen.',
  'prov.qwen': 'Qwen-modellen van Alibaba Cloud.',
  'prov.kimi': 'Kimi-modellen van Moonshot AI.',
  'prov.local':
    'Je eigen server: Ollama, LM Studio, llama.cpp, vLLM. Meestal geen sleutel; draait hij op deze computer, dan verlaat niets de computer.',
  'prov.localName': 'Lokale server',
  'prov.webllmName': 'Chat op dit apparaat',
  'prov.webllm':
    'Een chatmodel in je browser, één keer gedownload van Hugging Face en GitHub: geen sleutel, en wat je ernaar schrijft blijft op het apparaat. Alleen chat - geen afbeeldingen, zoeken op het web of spraak via dit model.',
  'key.title': '{provider} koppelen',
  'key.apiKey': 'API-sleutel',
  'key.getKey': 'Waar je een sleutel krijgt',
  'key.show': 'Tonen',
  'key.hide': 'Verbergen',
  'key.connect': 'Koppelen',
  'key.checking': 'Controleren…',
  'key.back': 'Terug',
  'key.note':
    'Om de sleutel te controleren vraagt de app de aanbieder om zijn lijst met modellen. Daarna wordt de sleutel versleuteld in deze browser bewaard.',
  'key.required': 'Vul dit veld in.',
  'key.region': 'Regio',
  'key.regionHint': 'Een sleutel werkt alleen in de regio waar hij is aangemaakt.',
  'key.baseUrl': 'Serveradres',
  'key.baseUrlHint': 'Het OpenAI-compatibele adres. Gewone http alleen op localhost of 127.0.0.1.',
  'key.apiKeyOptional': 'API-sleutel (optioneel)',
  'key.apiKeyOptionalHint': 'Alleen als de server erom vraagt. Hij gaat alleen naar dit adres.',
  'key.window': 'Contextvenster (tokens)',
  'key.windowHint':
    'Vul het venster in waarmee de server is gestart (de hulp hieronder zegt hoe). Leeg: wat de server opgeeft, anders 4.096.',
  'key.tools': 'Toolaanroepen',
  'key.toolsHint': 'Twijfel je, laat dan de eerste staan: die werkt met elk model.',
  'key.images': 'Afbeeldingen',
  'region.international': 'Internationaal',
  'region.singapore': 'Internationaal (Singapore)',
  'region.china': 'China',
  'region.beijing': 'China (Peking)',
  'opt.toolsPrompted': 'Via instructies (elk model)',
  'opt.toolsNative': 'Native function calling',
  'opt.imagesNo': 'De modellen lezen alleen tekst',
  'opt.imagesYes': 'De modellen lezen ook afbeeldingen',
  'local.note':
    'Om het adres te controleren vraagt de app de server om zijn lijst met modellen. Daarna worden adres en sleutel versleuteld in deze browser bewaard.',
  'local.test': 'Verbinding testen',
  'local.testing': 'Testen…',
  'local.testOk': 'De server op {url} antwoordt. Modellen: {count} - {models}',
  'local.help.title': 'Zo start je je server voor deze pagina',
  'local.help.intro':
    'De app roept de server rechtstreeks vanaf deze pagina aan: niets loopt via anderen. Start de server, laat hem deze pagina ({origin}) toestaan en vul hierboven zijn adres in.',
  'local.help.address': 'Adres:',
  'local.help.allow': 'Laat hem deze pagina toestaan:',
  'local.help.ollamaMac': 'macOS-app: voer dit uit en start Ollama daarna opnieuw:',
  'local.help.ollamaLinux':
    'Linux-service: voer systemctl edit ollama.service uit, voeg deze regel toe onder [Service], daarna systemctl daemon-reload en start Ollama opnieuw:',
  'local.help.lmstudioApp':
    'In de app: Developer → Server Settings → Enable CORS. Of start de server met:',
  'local.help.llamaNote':
    'Hij staat elke pagina toe, tenzij hij draait met --tools, --agent of MCP; nieuwere builds luisteren op poort 9931.',
  'local.help.window':
    'Vul het contextvenster in dat de server echt gebruikt (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge en Firefox kunnen vragen of deze site apparaten in je netwerk mag bereiken: sta het toe.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) laat een website geen server op je computer bereiken: gebruik Chrome, Edge of Firefox.',
  'local.help.lan':
    'Een server op een andere computer in je netwerk (http://192.168…) wordt geweigerd door browsers en door het beveiligingsbeleid van de app: geef hem een https-adres.',
  'local.help.more': 'Meer in de handleiding van de app',
  'err.unauthorized':
    'De aanbieder accepteerde de sleutel niet (401). Controleer of je hem helemaal hebt gekopieerd.',
  'err.forbidden': 'De sleutel heeft hier geen toegang toe (403). Controleer de rechten ervan.',
  'err.rateLimited': 'De aanbieder weigert voorlopig (429): te veel verzoeken of het tegoed is op.',
  'err.noBalance':
    'De aanbieder weigerde: het saldo van het account is op ({status}). Vul het aan bij de aanbieder en probeer het opnieuw.',
  'err.contentFilter':
    'Het inhoudsfilter van de aanbieder weigerde dit verzoek ({status}). Formuleer het anders en probeer het opnieuw.',
  'err.notFound': 'De aanbieder kent dit adres niet (404).',
  'err.server': 'De aanbieder antwoordde met een fout ({status}). Probeer het straks opnieuw.',
  'err.network':
    'De aanbieder is niet bereikbaar. Controleer de verbinding; ook een browserextensie kan het verzoek blokkeren.',
  'err.offline': 'Je bent offline. Maak verbinding en probeer het opnieuw.',
  'err.noModels':
    'De sleutel werkt, maar de aanbieder heeft geen chatmodel dat tools kan aanroepen.',
  'err.badResponse': 'De aanbieder antwoordde anders dan de app verwachtte.',
  'err.invalidCredential':
    'Sommige gegevens hebben niet de vorm die de aanbieder gebruikt. Controleer ze en probeer het opnieuw.',
  'err.localUnreachable':
    'Niets antwoordde op {url}. Controleer of de server op dit adres en deze poort draait. In Safari kan een website je computer niet bereiken: gebruik Chrome, Edge of Firefox.',
  'err.localCors':
    'De server op {url} antwoordde maar weigerde deze pagina (CORS). Sta {origin} toe - {fix} - en start hem opnieuw.',
  'err.localBlocked':
    'De browser laat deze site {url} niet bereiken. Sta toegang tot je netwerk of dit apparaat toe in de site-instellingen (naast de adresbalk) en probeer het opnieuw.',
  'err.localUrlInvalid': 'Dit is geen serveradres. Vul er een in zoals http://localhost:11434/v1.',
  'err.localUrlScheme': 'Alleen http://- en https://-adressen kunnen worden gebruikt.',
  'err.localUrlInsecure':
    'Gewone http werkt alleen op localhost of 127.0.0.1 (deze computer): elders weigeren browsers het vanaf een https-pagina, en het beveiligingsbeleid van de app ook. Gebruik https voor een server op een andere computer.',
  'err.localUrlUserinfo':
    'Zet geen gebruikersnaam of wachtwoord in het adres: vul de sleutel in zijn eigen veld in.',
  'err.localUrlQuery': 'Vul het adres in zonder ? of #.',
  'err.localUrlOutside':
    'De app heeft geen verzoek buiten het adres van de server ({base}) verstuurd: alleen dat adres krijgt de sleutel.',
  'err.localWindow': 'Het contextvenster is een aantal tokens, vanaf 2.048.',
  'err.localNoModels':
    'De server antwoordt, maar heeft geen chatmodel. Download of laad er eerst een (bijvoorbeeld ollama pull llama3.2).',
  'err.localRun':
    'Je lokale server antwoordde niet. Controleer of hij nog draait en deze pagina toestaat (Instellingen → Aanbieders → Lokale server).',
  'err.run':
    'Het antwoord kon niet worden afgemaakt. Probeer het opnieuw; gebeurt het vaker, controleer dan de aanbieder en zijn modellen bij Instellingen.',
  'tiers.title': 'Modellen',
  'tiers.providerTitle': 'Modellen van {provider}',
  'tiers.lead': 'Voor je gekozen uit het aanbod van {provider}. Je kunt ze allemaal wijzigen.',
  'tiers.leadAll':
    'Voor je gekozen uit het aanbod van je aanbieders. Elke rol kan elk model van elk van hen zijn.',
  'tiers.providerLead':
    'Het model dat {provider} elke rol geeft. Kies een van zijn modellen om het voor die rol te gebruiken.',
  'tiers.allRoles': 'Rollen over alle aanbieders',
  'tiers.smart': 'Slim',
  'tiers.smartHint': 'Plant het werk en schrijft het antwoord.',
  'tiers.medium': 'Gebalanceerd',
  'tiers.mediumHint': 'Doet het meeste werk.',
  'tiers.cheap': 'Snel',
  'tiers.single':
    'De chat gebruikt {model} voor alles. Deze drie gelden weer wanneer je in de chat ‘Automatisch’ kiest.',
  'tiers.cheapHint': 'Eenvoudige stappen, tegen de laagste prijs.',
  'tiers.acrossHint':
    'Elke rol wordt gekozen uit al je aanbieders: het sterkste model voor ‘Slim’, de beste prijs-kwaliteit voor ‘Gebalanceerd’, het goedkoopste voor ‘Snel’. Elke aanroep gaat naar zijn eigen aanbieder, met diens eigen sleutel.',
  'tiers.fallback':
    'Je keuze, {model} ({provider}), is nu niet beschikbaar, dus voor deze rol geldt ‘Automatisch’.',
  'tiers.inUse': 'In gebruik',
  'tiers.inUseHere': 'In gebruik',
  'tiers.inUseElsewhere': 'In gebruik: {model} · {provider}',
  'tiers.auto': 'Automatisch',
  'tiers.chooseHere': 'Kies een model…',
  'tiers.window': '{tokens} tokens context',
  'tiers.count': { one: '{count} geschikt model', other: '{count} geschikte modellen' },
  'tiers.reused':
    'Deze aanbieder heeft minder dan drie geschikte modellen, dus één model heeft meer dan één rol.',
  'tiers.updated': 'Lijst van {date}',
  'tiers.refresh': 'Lijst vernieuwen',
  'tiers.continue': 'Begin met chatten',
  'unavail.message': '{model} ({tier}) is niet beschikbaar met deze sleutel.',
  'unavail.noBalance': '{model} ({tier}): het saldo van het {provider}-account is op.',
  'unavail.refused': '{model} ({tier}): {provider} accepteerde de sleutel niet.',
  'unavail.action': 'Kies een ander model',
  'reason.newest': 'nieuwste {family}',
  'reason.newestPreview': 'nieuwste {family}, een preview',
  'reason.cheapest': 'goedkoopste van de modellen die tools gebruiken',
  'reason.priciest': 'duurste, dus waarschijnlijk het sterkste',
  'reason.middle': 'qua prijs tussen de andere twee',
  'reason.nearest': 'het dichtstbijzijnde dat overbleef',
  'reason.reused': 'hetzelfde als ‘{tier}’',
  'reason.only': 'het enige geschikte model',
  'reason.override': 'jouw keuze',
  'reason.across': '{reason}, de beste van je aanbieders voor deze rol',
  'chat.emptyTitle': 'Waarmee kan ik helpen?',
  'chat.emptyLead':
    'Vraag het in elke taal. Voor exacte antwoorden, zoals sommen, datums of een lijst opruimen, kan ik een klein programma draaien.',
  'chat.try1': 'Hoeveel dagen is het nog tot het einde van het jaar?',
  'chat.try2': 'Sorteer deze lijst en haal de dubbele weg: peer, appel, vijg, appel, kiwi, peer',
  'chat.try3': 'Help me een beleefde afwijzing van een uitnodiging te schrijven',
  'chat.settings': 'Instellingen',
  'chat.provider': 'Aanbieder',
  'chat.auto': 'Automatisch',
  'chat.autoAcross': 'Automatisch over alle aanbieders',
  'chat.autoAcrossShort': 'Automatisch · alle',
  'chat.allModels': 'Alle modellen…',
  'files.add': 'Bestanden toevoegen',
  'files.downloadAll': 'Alles downloaden (.zip)',
  'files.clear': 'Alle bestanden verwijderen',
  'files.clearConfirm':
    'Alle bestanden van dit apparaat verwijderen? Dit kan niet ongedaan worden gemaakt.',
  'files.note': 'Bestanden blijven in deze browser. De assistent kan ze lezen en nieuwe schrijven.',
  'files.tooLarge': '{name} is groter dan {mb} MB en is daarom niet toegevoegd.',
  'files.tooManyPixels': '{name} heeft meer dan {mp} megapixel en is daarom niet toegevoegd.',
  'files.originalNotKept':
    '{name} is groter dan {mb} MB, daarom is op dit apparaat alleen de tekst bewaard - het origineel niet.',
  'files.quota':
    'Deze browser heeft geen ruimte meer voor {name}. Verwijder wat bestanden en probeer het opnieuw.',
  'files.failed': '{name} kon niet worden opgeslagen.',
  'files.zipTooLarge':
    'De bestanden zijn samen groter dan {mb} MB: te veel voor één archief in deze browser. Download ze één voor één.',
  'files.zipFailed': 'Het archief kon niet worden gemaakt.',
  'pdf.scanSeen': 'Scan · pagina’s die de assistent ziet: {shown} van {total}',
  'pdf.scanNoImages':
    'Scan · dit chatmodel kan geen afbeeldingen lezen, dus de assistent ziet hem niet',
  'pdf.mixedSeen': 'Gescande pagina’s die de assistent als afbeeldingen ziet: {shown} van {pages}',
  'pdf.mixedNoImages': 'Gescande pagina’s die dit chatmodel niet kan lezen: {pages}',
  'pdf.scanReading': 'De scan {name} wordt gelezen: pagina {page} van {total}',
  'pdf.scanStop': 'Stoppen',
  'pdf.scanUnreadable':
    'Deze pdf is een scan, en geen van de pagina’s kon als afbeelding worden gelezen.',
  'pdf.scanProtected':
    'Deze PDF is met een wachtwoord beveiligd of beperkt, dus de gescande pagina’s kunnen hier niet worden gelezen. Een kopie die zonder beveiliging is opgeslagen (bijvoorbeeld afgedrukt als PDF) wel.',
  'pdf.scanStopped': 'Gestopt: er is niets van {name} bijgevoegd.',
  'pdf.failed':
    'Deze pdf kon niet worden gelezen. Hij is mogelijk beschadigd, beveiligd met een wachtwoord of te groot.',
  'att.noImages':
    'Het chatmodel kan geen afbeeldingen lezen. Kies een ander model in Instellingen of beschrijf de afbeelding in woorden.',
  'att.noFiles': 'Het chatmodel kan dit soort bestand niet lezen. Plak in plaats daarvan de tekst.',
  'img.title': 'Afbeeldingen',
  'img.lead':
    'De assistent kan afbeeldingen maken met een afbeeldingsmodel van een verbonden aanbieder. Elke afbeelding wordt betaald met je sleutel.',
  'img.off': 'Uit',
  'img.model': 'Afbeeldingsmodel',
  'img.auto': 'Automatisch: {model}',
  'img.none':
    'Geen van de verbonden aanbieders kan hier afbeeldingen maken. Google AI, OpenAI en OpenRouter kunnen dat wel.',
  'img.noModel': 'Deze sleutel van {provider} heeft geen afbeeldingsmodel.',
  'img.pictures': 'Als ik om een afbeelding vraag',
  'img.picturesAsk': 'Vraag het mij',
  'img.picturesGenerate': 'Altijd genereren',
  'img.picturesDraw': 'Altijd tekenen',
  'img.picturesNote':
    '‘Vraag het mij’: één keer per chat vraagt de assistent of hij een afbeelding moet genereren (dat gebruikt het afbeeldingsquotum van deze sleutel) of tekenen als SVG.',
  'img.references':
    'Voor een afbeelding van jou of van iets wat je laat zien (een bijgevoegde foto, een afbeelding uit je bestanden) stuurt de assistent die afbeelding samen met de beschrijving naar {provider}, zodat het resultaat erop lijkt.',
  'img.noReferences':
    'Dit afbeeldingsmodel werkt alleen met woorden: het kan geen bijgevoegde foto gebruiken, dus een afbeelding van jou zal niet op je lijken.',
  'img.refused': 'De afbeelding is niet gemaakt. {reason}',
  'search.title': 'Zoeken op het web',
  'search.lead':
    'De assistent kan dingen op het web opzoeken als een vraag actuele feiten nodig heeft. De resultaten staan onder zijn stap en het antwoord noemt ze als bron; een resultaat opent in een nieuw tabblad. De app zelf haalt geen enkele pagina op.',
  'search.on': 'Op het web zoeken',
  'search.model': 'Model dat zoekt',
  'search.noModel': 'Deze {provider}-sleutel heeft geen model dat kan zoeken.',
  'search.sends':
    'Een zoekopdracht stuurt {provider} alleen de zoekvraag die de assistent schrijft - nooit je gesprek of je bestanden - met je {provider}-sleutel.',
  'search.costGoogle':
    'Elke zoekopdracht is een korte Gemini-aanroep met Google Search. De gratis laag van Google staat ongeveer 20 zoekopdrachten per dag per model en sleutel toe; sommige modellen, en nieuwere accounts, hebben geen gratis zoekopdrachten.',
  'search.costAnthropic':
    'Anthropic rekent 10 USD per 1.000 zoekopdrachten. Een beheerder van het account kan zoeken op het web uitzetten.',
  'search.costOpenai':
    'OpenAI rekent 10 USD per 1.000 zoekopdrachten met een redeneermodel, 25 USD zonder.',
  'search.costOpenrouter':
    'OpenRouter rekent elke zoekopdracht af van je tegoed (ongeveer 0,007 USD met de Exa-zoekfunctie), ook met een gratis model.',
  'search.costKimi': 'Moonshot AI rekent 0,005 USD per zoekopdracht.',
  'search.costQwen':
    'Model Studio rekent elke zoekopdracht af: 10 USD per 1.000 in Singapore, ongeveer 0,57 USD per 1.000 in Beijing.',
  'search.tokens':
    'De tokens van het zoekmodel komen erbij; ze tellen mee in het verbruik van het antwoord, de kosten per zoekopdracht niet.',
  'search.failed':
    'Zoeken op het web is niet uitgevoerd ({model}). {reason} Het antwoord ging zonder verder.',
  'search.quota':
    'Het zoekquotum van dit model met deze sleutel is voorlopig op ({status}), of het abonnement van de sleutel heeft er geen.',
  'search.notOffered':
    'Dit model is niet beschikbaar voor deze sleutel ({status}): kies een ander model om te zoeken.',
  'search.disabled':
    'Zoeken op het web staat uit voor dit account; de beheerder ervan kan het aanzetten.',
  'search.action': 'Instellingen voor zoeken op het web',
  'voice.title': 'Spraak',
  'voice.lead': 'Spreek in plaats van te typen, en luister naar de antwoorden.',
  'voice.stt': 'Spraak naar tekst',
  'voice.sttNone':
    'Geen van uw aanbieders zet hier spraak om in tekst (Google, OpenAI en OpenRouter wel).',
  'voice.sttModel': 'Spraak-naar-tekstmodel',
  'voice.sttSends':
    'Een opname gaat met uw sleutel naar {provider}, alleen als u de microfoon gebruikt. Hij blijft niet op dit apparaat, tenzij u hem als spraakbericht verstuurt.',
  'voice.sttCostOpenai':
    'OpenAI rekent per minuut audio: ongeveer $0.003 (gpt-4o-mini-transcribe) tot $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google rekent de audio als invoertokens van het model (ongeveer 25 per seconde); een gratis sleutel heeft een daglimiet.',
  'voice.sttCostOpenrouter':
    'Op dit apparaat wordt de opname een WAV-bestand; OpenRouter geeft het door aan de aanbieder van het gekozen model, die wordt gevraagd alleen op te schrijven wat er werd gezegd. Het wordt gefactureerd als audio-invoer van dat model, tegen de prijzen die OpenRouter ervoor vermeldt.',
  'voice.dictation': 'Dicteren: de microfoon in het berichtvak',
  'voice.engine': 'Herkend door',
  'voice.engineProvider': '{provider}, met uw sleutel',
  'voice.engineBrowser': 'De eigen spraakdienst van de browser',
  'voice.engineBrowserNote':
    'Met de dienst van de browser gaat uw stem naar de maker van de browser – Google in Chrome, Apple in Safari – niet naar een aanbieder die u hebt gekoppeld.',
  'voice.messages': 'Spraakberichten',
  'voice.messagesNote':
    '{provider} zet een spraakbericht om in tekst voordat de assistent het leest; de opname blijft bij uw bestanden.',
  'voice.readTitle': 'Voorlezen',
  'voice.read': 'Een knop Luisteren bij elk antwoord',
  'voice.readBy': 'Voorgelezen door',
  'voice.readDevice': 'De stemmen van dit apparaat (gratis)',
  'voice.readDeviceNote':
    'De meeste stemmen van de browser staan op dit apparaat en werken offline; een online stem (gemarkeerd) stuurt de tekst naar de maker van de browser.',
  'voice.online': 'online',
  'voice.readProvider': 'Een stem van {provider}',
  'voice.readSends':
    'De tekst van het antwoord gaat met uw sleutel naar {provider}, elke keer dat u op Luisteren drukt.',
  'voice.ttsModel': 'Tekst-naar-spraakmodel',
  'voice.ttsCostOpenai':
    'OpenAI rekent de voorgelezen tekst af: ongeveer $0.015 per minuut (gpt-4o-mini-tts), $15 per miljoen tekens (tts-1).',
  'voice.ttsCostGoogle':
    'Google rekent de spraak als uitvoertokens van het model; een gratis sleutel heeft een daglimiet.',
  'voice.voice': 'Stem',
  'voice.voiceDefault': 'de standaardstem van de browser',
  'voice.noDeviceVoice':
    'Deze browser heeft geen stem voor deze taal: antwoorden worden voorgelezen met de standaardstem.',
  'voice.cannotRead':
    'Deze browser kan niet voorlezen. Kies de stem van een aanbieder of een andere browser.',
  'voice.failed': 'Spraak naar tekst werkte niet: {reason}',
  'voice.readFailed': 'Voorlezen werkte niet: {reason}',
  'voice.notTranscript':
    'Het model antwoordde niet met een transcriptie van wat er werd gezegd: kies een ander spraak-naar-tekstmodel bij Instellingen → Spraak.',
  'voice.unreadable': 'Deze browser kon de opname niet lezen.',
  'voice.tooLong': 'De opname duurt langer dan 5 minuten.',
  'set.title': 'Instellingen',
  'set.back': 'Terug naar de chat',
  'set.closeConfirm':
    'Sluiten zonder op te slaan? Wat je in het formulier hebt getypt, gaat verloren.',
  'set.language': 'Taal',
  'set.languageAuto': 'Automatisch: {language}',
  'set.providers': 'Aanbieders',
  'set.operator': 'Antwoordt in de chat',
  'set.useForChat': 'Gebruiken in de chat',
  'set.connected': 'Gekoppeld',
  'set.connect': 'Koppelen',
  'set.recheck': 'Sleutel controleren',
  'set.keyOk': 'De sleutel werkt.',
  'set.remove': 'Sleutel verwijderen',
  'set.removeConfirm': 'De sleutel voor {provider} van dit apparaat verwijderen?',
  'set.models': 'Modellen',
  'set.data': 'Je gegevens',
  'set.dataText':
    'Sleutels, chats en instellingen blijven in deze browser. Je berichten gaan alleen naar de aanbieders van wie de modellen in de chat antwoorden, elk met hun eigen sleutel.',
  'set.dataFiles':
    'Bestanden die je toevoegt en die de assistent schrijft, worden ook in deze browser bewaard en met al het andere verwijderd.',
  'set.deleteAll': 'Alles op dit apparaat verwijderen',
  'set.deleteAllText':
    'Verwijdert je sleutels, chats, modellijsten en instellingen uit deze browser, en de offline kopie van de app. Aanbieders bewaren hier niets van.',
  'set.deleteAllConfirm':
    'Je sleutels, chats, modellijsten en instellingen van dit apparaat verwijderen? Dit kan niet ongedaan worden gemaakt.',
  'legal.note': 'Gratis en open source, geleverd zoals het is, zonder garantie.',
  'legal.terms': 'Gebruiksvoorwaarden',
  'legal.support': 'Het project steunen',
  'set.deleteAllGo': 'Alles verwijderen',
  'bk.backUpFirst': 'Eerst een back-up maken',
  'bk.title': 'Back-up',
  'bk.lead':
    'Eén bestand met je chats, instellingen, gekozen modellen, vaardigheden en MCP-servers – en, als je wilt, je bestanden en je sleutels. Bewaar het buiten deze browser: in Bestanden, in een cloud of op een computer.',
  'bk.ios':
    'Op iPhone en iPad heeft elke kopie van de app op het beginscherm eigen sleutels, chats en bestanden: een opnieuw toegevoegde kopie begint leeg, en een kopie verwijderen wist wat erin zit. Om naar een nieuwe kopie te gaan, maak je een back-up in de oude en zet je die terug in de nieuwe.',
  'bk.last': 'Laatste back-up: {date}',
  'bk.never': 'Laatste back-up: nog nooit',
  'bk.backUp': 'Back-up maken',
  'bk.restore': 'Terugzetten uit een back-up',
  'bk.start': 'Kom je van een andere kopie van de app? Zet hier de back-up daarvan terug.',
  'bk.includeFiles': 'Bestanden meenemen',
  'bk.filesCount': 'Bestanden: {count}, {size}',
  'bk.passphraseTitle': 'Sleutels (optioneel)',
  'bk.passphrase': 'Wachtwoordzin',
  'bk.passphraseAgain': 'Wachtwoordzin nogmaals',
  'bk.passphraseHint':
    'Minstens {min} tekens. Een paar losse woorden zijn makkelijk te onthouden en moeilijk te raden.',
  'bk.strength.weak': 'Sterkte: zwak',
  'bk.strength.fair': 'Sterkte: redelijk',
  'bk.strength.strong': 'Sterkte: sterk',
  'bk.noKeys':
    'Zonder wachtwoordzin zitten de sleutels niet in deze back-up – na het terugzetten voer je ze opnieuw in.',
  'bk.withKeys':
    'Je sleutels en de waarden van de MCP-headers gaan in de back-up, versleuteld met deze wachtwoordzin. Zonder die zin kan niemand ze lezen, ook deze app niet. Bewaar de wachtwoordzin los van het bestand.',
  'bk.oauthNote':
    'Aanmeldingen bij MCP-servers zitten nooit in een back-up: meld je na het terugzetten opnieuw aan.',
  'bk.download': 'Back-up downloaden',
  'bk.saved': 'Opgeslagen als {name}. Bewaar het buiten deze browser.',
  'bk.err.short': 'De wachtwoordzin is korter dan {min} tekens.',
  'bk.err.mismatch': 'De twee wachtwoordzinnen zijn niet gelijk.',
  'bk.err.files':
    'Je bestanden zijn samen groter dan {mb} MB: te veel voor één back-up. Vink ‘Bestanden meenemen’ uit of verwijder eerst wat bestanden.',
  'bk.err.failed': 'De back-up kon niet worden gemaakt. Er is niets opgeslagen.',
  'bk.restoreLead':
    'Kies een back-upbestand van deze app. Er wordt niets geschreven voordat je hebt gezien wat erin zit.',
  'bk.choose': 'Back-upbestand kiezen',
  'bk.made': 'Gemaakt op {date}.',
  'bk.part.chats': 'Chats: {count}',
  'bk.part.settings': 'Instellingen (de jouwe worden vervangen)',
  'bk.part.models': 'Gekozen modellen: {count}',
  'bk.part.skills': 'Vaardigheden: {count}',
  'bk.part.mcp': 'MCP-servers: {count}',
  'bk.part.memory': 'Notities: {count}',
  'bk.part.lessons': 'Lessen: {count}',
  'bk.part.bad': 'Dit deel kwam niet door de controles en blijft erbuiten.',
  'bk.replaceSkills': 'Mijn vaardigheden met dezelfde naam vervangen: {names}',
  'bk.merge':
    'Chats en bestanden komen naast de jouwe en niets van jou wordt overschreven. Een chat die aan beide kanten staat, blijft in zijn nieuwste versie.',
  'bk.keysInside': 'De sleutels zitten in deze back-up, beschermd met een wachtwoordzin.',
  'bk.keysOutside': 'De sleutels zitten niet in deze back-up – je voert ze opnieuw in.',
  'bk.keysPassphrase': 'Wachtwoordzin van de back-up',
  'bk.restoreNow': 'Terugzetten',
  'bk.restoreNoKeys': 'Terugzetten zonder sleutels',
  'bk.err.notBackup': 'Dit bestand is geen back-up van deze app.',
  'bk.err.damaged':
    'Deze back-up is beschadigd of gewijzigd en kan niet worden gelezen. Er is niets teruggezet.',
  'bk.err.tooLarge': 'Dit bestand is groter dan een back-up van deze app kan zijn.',
  'bk.err.newer':
    'Deze back-up is gemaakt door een nieuwere versie van de app. Laad de app opnieuw om hem bij te werken en probeer het dan nog eens.',
  'bk.err.needPassphrase': 'Voer de wachtwoordzin van de back-up in, of zet terug zonder sleutels.',
  'bk.err.passphrase':
    'Deze wachtwoordzin opent de sleutels van deze back-up niet. Er is niets teruggezet.',
  'bk.err.write':
    'dit deel kon niet worden geschreven (is de opslag vol?) en er is niets van bewaard.',
  'bk.done': 'Teruggezet. Start de app opnieuw om alles te zien.',
  'bk.res.chats': 'Chats: toegevoegd {added}, bijgewerkt {updated}, ongewijzigd gelaten {kept}.',
  'bk.res.files':
    'Bestanden: toegevoegd {added} (waarvan {renamed} naast een bestand met dezelfde naam), al aanwezig {same}.',
  'bk.res.skills':
    'Vaardigheden: toegevoegd {added}, vervangen {replaced}, die van jou behouden {kept}.',
  'bk.res.mcp': 'MCP-servers: toegevoegd {added}, al aanwezig {kept}.',
  'bk.res.mcpAllow':
    'De herstelde MCP-servers brengen ‘Altijd toestaan’ terug voor een deel van hun tools ({count}). Controleer ze in Instellingen, MCP-servers.',
  'bk.res.memory': 'Notities: {added} toegevoegd, {kept} waren er al.',
  'bk.res.memoryFull': 'De notities zijn vol: {count} weggelaten.',
  'bk.res.lessons': 'Lessen: {added} toegevoegd, {kept} waren er al.',
  'bk.res.lessonsFull': 'De lessen zijn vol: {count} weggelaten.',
  'bk.res.models': 'Gekozen modellen: teruggezet.',
  'bk.res.settings': 'Instellingen: teruggezet.',
  'bk.res.keys':
    'Sleutels: teruggezet {added}, behouden {kept} (dit apparaat heeft eigen sleutels).',
  'bk.res.noKeys':
    'Er zijn geen sleutels teruggezet: voer ze opnieuw in bij Instellingen, Aanbieders.',
  'bk.res.signIn': 'MCP-servers met aanmelding: meld je opnieuw aan bij Instellingen, MCP-servers.',
  'bk.res.noHeaders':
    'MCP-servers waarvan de headerwaarden niet in de back-up zaten, kunnen geen verbinding maken: verwijder ze en voeg ze opnieuw toe met hun waarden.',
  'bk.restart': 'App opnieuw starten',
  // ── skills and MCP servers ──
  'set.tabApp': 'App en gegevens',
  'common.cancel': 'Annuleren',
  'device.title': 'Modellen op dit apparaat',
  'device.lead':
    'Chat met een model dat in deze browser draait, op de grafische chip van het apparaat (WebGPU): download het één keer van Hugging Face en GitHub, en het werkt ook offline. Kleiner en trager dan de cloudmodellen, met een kort geheugen van het gesprek. Alleen chat - geen afbeeldingen, zoeken op het web of spraak via dit model.',
  'device.checking': 'Nagaan wat dit apparaat kan draaien…',
  'device.noWebgpu':
    'Deze browser kan geen model op dit apparaat draaien: hij heeft geen WebGPU. Recente versies van Chrome en Edge, en Safari 26, hebben het wel. Er is niets gedownload.',
  'device.noAdapter':
    'Deze browser heeft WebGPU, maar geen grafische chip die hij voor een model mag gebruiken (misschien uitgeschakeld, of de chip wordt niet ondersteund). Er is niets gedownload.',
  'device.memoryUnknown':
    'Deze browser zegt niet hoeveel geheugen het apparaat heeft, dus alleen modellen die hoogstens {limit} grafisch geheugen nodig hebben, worden aangeboden.',
  'device.size': 'Download {size} · heeft {memory} grafisch geheugen nodig',
  'device.bits': '{bits}-bitsversie',
  'device.window1k': 'kort geheugen: 1024 tokens',
  'device.math32': 'de versie voor grafische chips zonder 16-bits getallen',
  'device.noF16':
    'Niet op dit apparaat: de grafische chip mist de 16-bits getallen die deze versie nodig heeft.',
  'device.tooBig': 'Te groot voor het geheugen van dit apparaat.',
  'device.unknownRow':
    'Hier niet aangeboden: de browser zegt niet of het apparaat er genoeg geheugen voor heeft.',
  'device.showAll': 'Alle modellen tonen',
  'device.download': 'Downloaden',
  'device.resume': 'Download hervatten',
  'device.downloaded': 'Op het apparaat',
  'device.partial': 'Gedeeltelijk gedownload',
  'device.progress': 'Downloaden en starten: {percent}%',
  'device.stop': 'Download stoppen',
  'device.stopped':
    'Gestopt. Wat gedownload is, blijft op het apparaat: hervatten haalt alleen de rest op.',
  'device.failed': 'Het model kon op dit apparaat niet worden gestart.',
  'device.failedNetwork':
    'De download brak af (de verbinding of de server). Wat gedownload is, blijft bewaard: hervatten haalt alleen de rest op.',
  'device.failedGpu':
    'De grafische chip van dit apparaat kon het model niet draaien (te weinig geheugen, of niet ondersteund). Probeer een kleiner model.',
  'device.ready': '{model} is klaar: het antwoordt op dit apparaat.',
  'device.kept': 'Deze browser bewaart het model tot je het verwijdert.',
  'device.mayEvict':
    'De browser heeft niet beloofd het te bewaren: als het apparaat te weinig ruimte heeft, kan hij het model verwijderen - download het dan hier opnieuw.',
  'device.continue': 'Verder',
  'device.delete': 'Model verwijderen',
  'device.deleteConfirm':
    '{model} van dit apparaat verwijderen? Opnieuw downloaden haalt alles opnieuw op.',
  'device.consentTitle': '{model} downloaden?',
  'device.consentText':
    'Ongeveer {size} wordt gedownload van {hosts} (de bestanden van het model en de bibliotheek) en bewaard op dit apparaat, in deze browser - op een verbinding met een databundel kost dat data. Daarna antwoordt dit model op het apparaat: wat je ernaar schrijft, wordt nergens heen gestuurd. De app stuurt nog steeds wat je hebt aangezet - modellen van andere aanbieders, je MCP-servers, zoeken op het web. Verwijder het model hier wanneer je wilt.',
  'device.consentRuntime':
    'De app bewaart ook zijn chatengine op dit apparaat ({size}), zodat het model offline blijft werken nadat de app is bijgewerkt. Hij wordt samen met het laatste model verwijderd.',
  'device.consentLicence': 'Door het te downloaden ga je akkoord met de licentie van het model:',
  'device.licenceLabel': 'De licentie:',
  'device.nonCommercial':
    'Niet voor commercieel gebruik: de licentie staat alleen onderzoek en evaluatie toe.',
  'device.commercialLimited':
    'Commercieel gebruik alleen voor organisaties met minder dan 10 miljoen dollar jaaromzet (volgens de licentie).',
  'device.licenceOnCard': 'lees die op de modelkaart',
  'device.consentOk': '{size} downloaden',
  'device.remove': 'Verwijderen, met de modellen',
  'device.removeConfirm':
    '“Chat op dit apparaat” verwijderen en alle modellen wissen die naar dit apparaat zijn gedownload?',
  'mem.title': 'Geheugen',
  'mem.lead':
    'Het eigen geheugen van de assistent, bewaard op dit apparaat. De assistent schrijft het zelf: notities over wat in een latere chat helpt – je projecten, genomen beslissingen, wat je voorkeur heeft – en lessen over hoe je hier dingen doet. De notities gaan bij elke aanvraag naar het model dat antwoordt; een les alleen als de assistent die kiest (tot dan de naam en wanneer die geldt). Elke wijziging verschijnt in de chat met "Ongedaan maken", en hier kun je alles verbeteren of verwijderen.',
  'mem.on': 'Onthouden van chat tot chat',
  'mem.off':
    'Uit: de assistent leest zijn notities en lessen niet en schrijft geen nieuwe. Wat bewaard is, blijft tot je het verwijdert.',
  'mem.notesTitle': 'Wat de assistent onthoudt',
  'mem.notesLead':
    'Notities die hij in je chats maakte: je projecten, beslissingen, voorkeuren. Ze gaan bij elke aanvraag naar het model.',
  'mem.addOpen': 'De assistent iets laten onthouden',
  'mem.addLabel': 'Wat moet hij onthouden?',
  'mem.add': 'Toevoegen',
  'mem.addHint':
    'Eén korte notitie, bijvoorbeeld "Ik gebruik metrische eenheden" of "Het tuinproject moet in mei af zijn". Tot {max} tekens.',
  'mem.count': 'Notities: {count} van {max}',
  'mem.none': 'Nog geen notities. De assistent schrijft er een als iets in een latere chat helpt.',
  'mem.byYou': 'Door jou gezegd · {date}',
  'mem.byAssistant': 'Door de assistent genoteerd · {date}',
  'mem.edit': 'Bewerken',
  'mem.editLabel': 'De notitie',
  'mem.save': 'Opslaan',
  'mem.lessonsTitle': 'Wat hij heeft geleerd',
  'mem.lessonsLead':
    'Lessen die hij voor zichzelf opschreef: hoe je hier een soort taak doet, wat werkte. Het model ziet de naam van elke les en wanneer die geldt; de assistent leest een les als hij die kiest.',
  'mem.lessonsCount': 'Lessen: {count} van {max}',
  'mem.lessonsNone':
    'Nog geen lessen. De assistent schrijft er een op als hij uitvindt hoe iets moet.',
  'mem.lessonBy': 'Door de assistent opgeschreven · {date}',
  'mem.lessonRevised': 'Herschreven, versie {revision} · {date}',
  'mem.lessonFrom': 'Bronnen: {sources}',
  'mem.forgetAll': 'Alles vergeten',
  'mem.forgetAllConfirm':
    'Alle notities en alle lessen van de assistent vergeten? Dit kan niet ongedaan worden gemaakt.',
  'mem.data':
    'Notities en lessen zitten als gegevens in de back-up, net als je chats: ze vallen niet onder de wachtwoordzin. "Alles op dit apparaat verwijderen" verwijdert ze ook.',
  'mem.err.empty': 'Schrijf eerst de notitie.',
  'mem.err.long': 'Een notitie mag tot {max} tekens lang zijn. Splits haar in kortere.',
  'mem.err.secret': 'Dit lijkt op een wachtwoord of een sleutel. Het geheugen bewaart die nooit.',
  'mem.err.card': 'Dit lijkt op een kaartnummer. Het geheugen bewaart dat nooit.',
  'mem.err.duplicate': 'Dit is al onthouden.',
  'mem.err.full': 'De notities zijn vol. Verwijder er een om ruimte te maken.',
  'mem.err.missing': 'Deze notitie staat niet meer in het geheugen.',
  'mem.err.failed': 'Dit kon niet worden opgeslagen. Probeer het opnieuw.',
  'mem.err.lessonsFull': 'De lessen zijn vol. Verwijder er een om ruimte te maken.',
  'mem.err.lessonChanged': 'Deze les is sindsdien veranderd: er is niets ongedaan gemaakt.',
  'ks.title': 'De index van het geheugen: je bestanden en chats',
  'ks.lead':
    'De assistent kan dingen vinden in de tekstbestanden van je werkruimte (notities, Markdown, CSV, JSON, HTML), in de tekst van bijgevoegde pdf’s en in je eerdere chats, zonder dat je zegt waar ze staan. De index waarin hij zoekt staat alleen op dit apparaat en kost niets: alleen wat een zoekopdracht vindt, gaat naar het model dat antwoordt, net als de rest van de chat. Bestanden groter dan {max} MB worden overgeslagen.',
  'ks.scans':
    'Een gescande pdf heeft geen tekst en zit dus niet in deze zoekfunctie: de assistent leest de pagina’s als afbeeldingen in de chat waarin u hem hebt bijgevoegd.',
  'ks.on': 'Zoek in mijn bestanden en chats',
  'ks.off':
    'Uit: de assistent kan niet in je bestanden en chats zoeken, en de index is van dit apparaat verwijderd. Zet het aan om hem opnieuw op te bouwen.',
  'ks.semTitle': 'Zoeken op betekenis',
  'ks.semLead':
    'Vindt ook wat u bedoelt, niet alleen de getypte woorden: ‘de factuur van de loodgieter’ kan een notitie over ‘betaling voor de reparatie van de leiding’ vinden. Er is een verbonden aanbieder nodig die embeddings maakt, of een model dat op dit apparaat is gedownload, en het staat uit tot u het aanzet.',
  'ks.semOn': 'Zoeken op betekenis',
  'ks.semNoProvider':
    'Geen van uw verbonden aanbieders maakt hier embeddings (Google, OpenAI, OpenRouter en Qwen wel). Verbind er een om dit aan te zetten; zoeken op woorden werkt zoals het is.',
  'ks.semModel': 'Embeddingmodel',
  'ks.semNoModel': '{provider} geeft geen embeddingmodel voor deze sleutel.',
  'ks.semNoAuto':
    'Hier wordt geen model van {provider} automatisch gekozen (alleen een betaald model voor veel talen, met ruimte voor een lang deel, zou dat zijn): kies er een om dit aan te zetten.',
  'ks.semUnread':
    'De embeddingmodellen van {provider} konden nu niet gelezen worden: er wordt niets verstuurd tot ze gelezen zijn. Zoeken op woorden werkt zoals het is.',
  'ks.semOffProvider':
    'Zoeken op betekenis is vanzelf uitgegaan: {provider}, die de vectoren maakte, is niet meer verbonden of kan ze niet meer maken. Er is niets naar een andere aanbieder gestuurd en de vectoren zijn verwijderd. Zet het weer aan om te kiezen wie ze maakt.',
  'ks.semOffModel':
    'Zoeken op betekenis is vanzelf uitgegaan: {model} staat niet meer in de lijst met modellen van {provider}. Er is niets naar een ander model gestuurd en de vectoren zijn verwijderd. Zet het weer aan om een model te kiezen.',
  'ks.semOffUnsaved':
    'Zoeken op betekenis is vanzelf uitgegaan: er was geen aanbieder opgeslagen om de vectoren te maken. Er is niets naar een andere aanbieder gestuurd en de vectoren zijn verwijderd. Zet het weer aan om te kiezen wie ze maakt.',
  'ks.semOffDevice':
    'Zoeken op betekenis is vanzelf uitgegaan: het model staat niet op dit apparaat - verwijderd, door de browser gewist, of dit is een ander apparaat (een back-up neemt het niet mee). Er is niets naar een aanbieder gestuurd en de vectoren zijn verwijderd. Download het model opnieuw om het weer aan te zetten.',
  'od.title': 'Op dit apparaat',
  'od.unsupported': 'Deze browser kan geen modellen op het apparaat draaien.',
  'od.tooBig':
    'Dit model is te groot voor dit apparaat: de browser zou het tabblad sluiten terwijl het draait. Kies een kleiner model of een provider.',
  'od.downloading': 'Downloaden: {loaded} van {total}',
  'od.stop': 'Stoppen',
  'od.ready': 'Gedownload: {size} op dit apparaat.',
  'od.delete': 'Gedownload model verwijderen',
  'od.stopped':
    'Gestopt. De bestanden die heel zijn aangekomen blijven bewaard: opnieuw downloaden gaat daar verder.',
  'od.failed':
    'Het downloaden is niet afgerond. Er blijft niets beschadigds achter - probeer het opnieuw.',
  'od.consentAsk': '{model} naar dit apparaat downloaden?',
  'od.consentWhat':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Het draait hier: je opnamen en de tekst van je bestanden en chats worden er nergens heen voor gestuurd. Wat het maakt, gaat verder zoals alles wat je schrijft: een transcriptie in je bericht, de passages die een zoekopdracht vindt naar het model van de chat. De runtime ({runtime}) komt van deze site.',
  'od.license': 'Licentie: {license}.',
  'od.heavy':
    'Een groot model voor dit apparaat: op een iPhone, of een apparaat met weinig geheugen, kan de browser het tabblad sluiten terwijl het draait. Probeer het eerst op iets korts.',
  'od.download': 'Downloaden ({size})',
  'od.start': 'Het model downloaden ({size})…',
  'od.semNote':
    'De tekst van de geïndexeerde bestanden en chats wordt door {model} op dit apparaat omgezet in vectoren: daarvoor wordt niets verstuurd, en het is gratis. Wat een zoekopdracht vindt, gaat nog steeds naar het model van de chat, zoals bij elke aanbieder. De eerste keer duurt het even.',
  'od.first': 'Download eerst het model om dit aan te zetten.',
  'od.sttModel': 'Model op dit apparaat',
  'od.sttNote':
    'Je stem wordt door Whisper op dit apparaat omgezet in tekst: de opname wordt niet verstuurd en het is gratis; de tekst gaat daarna naar het model van de chat zoals alles wat je typt. Whisper krijgt de taal van de app ({language}) en herkent geen andere: wil je in een andere taal dicteren, wissel dan de taal van de app ({where}) of kies een aanbieder. Whisper base is sneller; Whisper small maakt minder fouten (in het Russisch ongeveer de helft), maar is drie keer zo groot om te downloaden en om te draaien.',
  'od.messagesNote':
    'Een spraakbericht wordt bewaard als bestand van je werkruimte en op dit apparaat getranscribeerd voordat de assistent zijn antwoord plant: de opname blijft hier, de tekst gaat naar het model van de chat.',
  'od.sttMissing': 'het model staat niet op dit apparaat (download het in Instellingen → Spraak)',
  'od.sttFailed':
    'het model op dit apparaat kon niet draaien (de browser heeft misschien te weinig geheugen)',
  'od.sttTimeout': 'het model op dit apparaat deed er te lang over en is gestopt',
  'od.sttAbsent':
    'Spraakherkenning staat op dit apparaat, maar {model} is hier niet - verwijderd, door de browser gewist, of dit is een ander apparaat. Download het hieronder, of kies een aanbieder: tot dan is er geen spraakherkenning.',
  'od.offline': 'Het werkt offline: het model en de runtime worden hier bewaard.',
  'od.mayEvict':
    'De browser kan het verwijderen als het apparaat ruimte tekortkomt - en Safari, voor een site die niet op het beginscherm staat, na 7 dagen zonder bezoek. Het kan opnieuw worden gedownload.',
  'od.noSpace':
    'Niet genoeg ruimte: de browser laat deze site {free}, en het model heeft {size} nodig. Maak ruimte vrij, of kies een aanbieder.',
  'od.deleteAskSearch':
    '{model} ({size}) van dit apparaat verwijderen? Zoeken op betekenis gaat uit en de vectoren worden verwijderd. Je kunt het opnieuw downloaden en het weer aanzetten.',
  'od.deleteAskVoice':
    '{model} ({size}) van dit apparaat verwijderen? Spraakherkenning op dit apparaat stopt tot je het opnieuw downloadt - geen aanbieder neemt het over.',
  'od.errMissing':
    'Het spraakbericht kon niet worden getranscribeerd: het model staat niet op dit apparaat (download het in Instellingen → Spraak).',
  'od.errTimeout':
    'Het spraakbericht kon niet worden getranscribeerd: het model op dit apparaat deed er te lang over en is gestopt.',
  'od.errFailed':
    'Het spraakbericht kon niet worden getranscribeerd: het model op dit apparaat kon niet draaien (de browser heeft misschien te weinig geheugen).',
  'ks.semSends':
    'Aan wordt de tekst van uw geïndexeerde bestanden en chats met uw sleutel naar {provider} ({model}) gestuurd, een paar delen tegelijk, en omgezet in vectoren - reeksen getallen die voor de betekenis staan. Elke zoekopdracht stuurt ook haar vraag. De vectoren blijven op dit apparaat; een back-up bevat ze niet (ze worden opnieuw uit de tekst gemaakt). Uitzetten verwijdert ze.',
  'ks.semSwitchAsk':
    'Overstappen naar {provider} ({model})? De tekst van uw hele index wordt er opnieuw met uw sleutel naartoe gestuurd, en de vectoren die tot nu toe zijn gemaakt, worden verwijderd.',
  'ks.semSwitch': 'Overstappen en opnieuw sturen',
  'ks.semCost':
    'Te versturen voor wat de index nu bevat: ongeveer {tokens} tokens, ongeveer {cost} tegen de catalogusprijs van de aanbieder.',
  'ks.semCostUnknown': 'Te versturen voor wat de index nu bevat: ongeveer {tokens} tokens.',
  'ks.semProgress': 'Delen van de index met vectoren: {embedded} van {chunks}.',
  'ks.semStarting': 'Begint als er een chat open is.',
  'ks.semBuilding': 'Vectoren worden gemaakt, een paar delen tegelijk…',
  'ks.semWaiting': 'De limiet per minuut van de aanbieder is bereikt: over een minuut opnieuw.',
  'ks.semDone': 'Klaar: de hele index wordt ook op betekenis doorzocht.',
  'ks.semPaused': 'Gestopt: er wordt niets verstuurd tot u hervat (of de app opnieuw opent).',
  'ks.semFull':
    'De grens van {max} vectoren is bereikt: de rest van de index wordt alleen op woorden doorzocht.',
  'ks.semFailed': 'Gestopt: {reason} Zoeken op woorden werkt zoals voorheen.',
  'ks.semFail.refused': 'de aanbieder heeft de sleutel geweigerd.',
  'ks.semFail.quota': 'het quotum van de aanbieder is bereikt.',
  'ks.semFail.noBalance': 'het account heeft geen tegoed meer.',
  'ks.semFail.notOffered': 'dit model is niet beschikbaar voor deze sleutel.',
  'ks.semFail.network': 'de aanbieder antwoordde niet.',
  'ks.semFail.unusable':
    'het model stuurde vectoren die niet bewaard kunnen worden (een andere grootte dan gevraagd of dan die van de bewaarde): kies een ander embeddingmodel.',
  'ks.semFail.failed': 'het antwoord van de aanbieder was niet bruikbaar.',
  'ks.semFail.deviceMissing': 'het model staat niet meer op dit apparaat.',
  'ks.semFail.deviceFailed':
    'het model op dit apparaat kon niet draaien (de browser heeft misschien te weinig geheugen).',
  'ks.semQueryFailed':
    'De laatste zoekopdracht kon de betekenis niet gebruiken en zocht alleen op woorden.',
  'ks.semSent': 'Tot nu toe vanaf deze pagina verstuurd: {tokens} tokens.',
  'ks.semSentAbout': 'Tot nu toe vanaf deze pagina verstuurd: ongeveer {tokens} tokens.',
  'ks.semStop': 'Stoppen',
  'ks.semResume': 'Hervatten',
  'ks.semRetry': 'Opnieuw proberen',
  'sk.title': 'Vaardigheden',
  'sk.lead':
    'Een vaardigheid is een set instructies voor een soort taak. De assistent ziet de beschrijving van elke vaardigheid en leest de rest alleen wanneer een taak die nodig heeft.',
  'sk.dataNote':
    'Alles in een vaardigheid is tekst. De app voert er niets uit: de assistent kan de bestanden lezen en voert code alleen uit in zijn eigen sandbox, nadat hij het je heeft gevraagd. Een vaardigheid die je toevoegt is je eigen verantwoordelijkheid.',
  'sk.builtin': 'Ingebouwd',
  'sk.yours': 'Jouw vaardigheden',
  'sk.none': 'Je hebt nog geen vaardigheden toegevoegd.',
  'sk.add': 'Vaardigheid toevoegen',
  'sk.addHint':
    'Een Markdown-bestand (.md), of een .zip- of .skill-archief met een of meer vaardigheidsmappen (elk met een SKILL.md).',
  'sk.use': 'De vaardigheid {name} gebruiken',
  'sk.view': 'Bekijken',
  'sk.delete': 'Verwijderen',
  'sk.deleteConfirm': 'De vaardigheid {name} van dit apparaat verwijderen?',
  'sk.files': 'Bestanden: {count}',
  'sk.skipped': 'Weggelaten (geen tekst): {count}',
  'sk.reviewTitle': 'Toevoegen aan je vaardigheden',
  'sk.name': 'Naam',
  'sk.description': 'Wanneer te gebruiken',
  'sk.save': 'Toevoegen',
  'sk.replace': 'De vaardigheid die je al hebt met deze naam vervangen',
  'sk.err.type': 'Kies een .md-, .zip- of .skill-bestand.',
  'sk.err.archive': 'Dit bestand is geen ZIP-archief, of het is beschadigd.',
  'sk.err.big':
    'Het archief is te groot: te veel bestanden, te veel bytes, of het pakt uit tot veel meer dan zijn grootte.',
  'sk.err.entry':
    'Het archief bevat een item dat niet kan worden gebruikt: een pad buiten het archief, een koppeling of dezelfde naam twee keer.',
  'sk.err.encrypted':
    'Het archief is beveiligd met een wachtwoord. Verwijder het wachtwoord en probeer het opnieuw.',
  'sk.err.method':
    'Het archief gebruikt een compressie die deze app niet kan lezen. Sla het op als een standaard ZIP.',
  'sk.err.noSkill': 'Er is geen SKILL.md gevonden in het archief.',
  'sk.err.frontmatter':
    'SKILL.md moet tekst zijn die begint met een naam en een beschrijving tussen ----regels.',
  'sk.err.name':
    'Een naam bestaat uit kleine Latijnse letters, cijfers en losse koppeltekens, tot 64 tekens.',
  'sk.err.description': 'Een beschrijving is nodig, tot 1024 tekens.',
  'sk.err.size': 'De vaardigheid is te groot.',
  'sk.err.builtin': 'Een ingebouwde vaardigheid heeft deze naam. Kies een andere.',
  'sk.err.limit': 'Meer vaardigheden bewaart de app niet. Verwijder er eerst een.',
  'mcp.title': 'MCP-servers',
  'mcp.lead':
    'Verbind je eigen toolservers (Model Context Protocol, via HTTP). De assistent kan dan hun tools aanroepen, en wat hij stuurt gaat naar die server. Een server die je toevoegt is je eigen verantwoordelijkheid.',
  'mcp.empty': 'Nog geen servers.',
  'mcp.add': 'Server toevoegen',
  'mcp.url': 'Adres',
  'mcp.name': 'Naam (optioneel)',
  'mcp.auth': 'Autorisatie',
  'mcp.authNone': 'Geen',
  'mcp.authHeaders': 'Headers',
  'mcp.authOauth': 'Inloggen (OAuth)',
  'mcp.headerName': 'Headernaam',
  'mcp.headerValue': 'Waarde',
  'mcp.headerAdd': 'Header toevoegen',
  'mcp.headersNote':
    'Waarden worden versleuteld op dit apparaat bewaard, net als je sleutels. Ze worden alleen naar deze server gestuurd.',
  'mcp.oauthNote':
    'Je wordt naar de inlogpagina van de server gestuurd en hier teruggebracht. De aanmelding wordt versleuteld op dit apparaat bewaard.',
  'mcp.connecting': 'Verbinden…',
  'mcp.needsAuth': 'Inloggen nodig',
  'mcp.notConnected': 'Niet verbonden',
  'mcp.use': 'De server {name} gebruiken',
  'mcp.reconnect': 'Opnieuw verbinden',
  'mcp.refresh': 'Tools vernieuwen',
  'mcp.refreshHint':
    'Leest de tools, skills en apps van de server opnieuw via dezelfde verbinding: geen nieuwe aanmelding, en een chat die antwoordt houdt zijn tools tot hij klaar is. Kan de server ze niet opnieuw opgeven, dan wordt hij van voren af aan verbonden: zijn tools zijn even weg, en een aanroep op dat moment kan mislukken.',
  'mcp.remove': 'Verwijderen',
  'mcp.removeConfirm': '{name} van dit apparaat verwijderen, met zijn headers en aanmelding?',
  'mcp.signIn': 'Inloggen',
  'mcp.signOut': 'Uitloggen',
  'mcp.tools': 'Tools: {count}',
  'mcp.readOnly': 'alleen-lezen',
  'mcp.toolsNote':
    'Elke tool volgt de toestemmingsmodus van de chat (nu: {mode}), tenzij je hem een eigen toestemming geeft. De aanroepen van zijn app volgen dezelfde modus. ‘Altijd vragen’ vraagt elke keer, ook bij Auto, ook voor apps. Geblokkeerd: de assistent krijgt hem niet aangeboden en aanroepen van zijn app worden geweigerd. Een wijziging geldt vanaf het volgende bericht.',
  'mcp.tool.appOnly': 'alleen voor de app',
  'mcp.tool.destructive': 'kan gegevens wissen',
  'mcp.tool.hasApp': 'heeft een interface',
  'mcp.tool.appOff': 'De interface wordt niet getoond: apps staan uit voor deze server.',
  'mcp.perm.for': 'Toestemming voor {name}',
  'mcp.perm.mode': 'Volgens modus',
  'mcp.perm.allow': 'Altijd toestaan',
  'mcp.perm.ask': 'Altijd vragen',
  'mcp.perm.deny': 'Blokkeren',
  'mcp.perm.warn':
    'Deze tool kan gegevens op de server wissen of wijzigen. Met ‘Altijd toestaan’ draait hij zonder te vragen, in elke modus.',
  'mcp.perm.warnConfirm': 'Toch toestaan',
  'mcp.perm.badName':
    'Voor de naam van deze tool kan geen toestemming worden bewaard (te lang, of met tekens die niet kunnen worden opgeslagen), dus hij volgt de modus.',
  'mcp.perm.full':
    'Deze server heeft al {max} eigen toestemmingen. Zet er eerst een terug op ‘Volgens modus’.',
  'mcp.perm.notListed':
    'De server geeft deze tool nu niet op. Vernieuw de tools en probeer het opnieuw.',
  'mcp.perm.shared':
    'Een andere tool van deze server heeft voor de assistent dezelfde naam: de strengste van hun twee toestemmingen geldt voor beide.',
  'mcp.perm.kept':
    'Tools die de server nu niet opgeeft en die een toestemming houden: {count}. Hun ‘Altijd vragen’ en ‘Blokkeren’ gelden weer als hij ze opgeeft; een ‘Altijd toestaan’ verdwijnt met zijn tool.',
  'mcp.perm.forget': 'Vergeten',
  'mcp.perm.custom': 'Aangepast',
  'mcp.perm.forGroup': 'Toestemming voor elke tool in ‘{group}’',
  'mcp.perm.forAll': 'Toestemming voor elke tool van de server {name}',
  'mcp.perm.warnMany':
    'Tools hier die gegevens op de server kunnen wissen of wijzigen: {count}. Met ‘Altijd toestaan’ draaien ze zonder te vragen, in elke modus.',
  'mcp.perm.batchFull':
    'Een server bewaart hoogstens {max} eigen toestemmingen, en dit zou er {count} maken. Er is niets gewijzigd: kies voor een kleinere groep, of zet eerst enkele tools terug op ‘Volgens modus’.',
  'mcp.perm.batchNotListed':
    'De server toont sommige van deze tools nu niet. Er is niets gewijzigd: vernieuw zijn tools en probeer het opnieuw.',
  'mcp.perm.batchBadName':
    'Voor de namen van sommige van deze tools kan geen toestemming worden bewaard. Er is niets gewijzigd.',
  'mcp.groupsNote':
    'Elke tool zit in maar één groep, de eerste die past: ‘Alleen voor de app’, ‘Wijzigen of wissen gegevens’ (met interface of zonder), ‘Interactief’, ‘Alleen-lezen’. Zo dekt ‘Altijd toestaan’ op ‘Interactief’ of ‘Alleen-lezen’ nooit een tool die schrijft. De toestemming van een groep wordt op elk van zijn tools gezet; een tool die apart is gewijzigd maakt de groep ‘Aangepast’, en een tool die de server later toevoegt begint op ‘Volgens modus’.',
  'mcp.group.all': 'Alle tools',
  'mcp.group.app': 'Alleen voor de app',
  'mcp.group.write': 'Wijzigen of wissen gegevens',
  'mcp.group.interactive': 'Interactief',
  'mcp.group.read': 'Alleen-lezen',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Tools in deze groep',
  'mcp.group.shown': 'Komen overeen: {shown} van {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Zoek een tool op naam',
  'mcp.filterNote':
    'Het filter maakt alleen de lijst korter: de toestemming van een groep, en ‘Alle tools’, gelden nog steeds voor elke tool van de groep of de server, getoond of niet.',
  'mcp.now.assistant': 'Nu, voor de assistent: {what}',
  'mcp.now.app': 'Nu, voor zijn app: {what}',
  'mcp.effect.runs': 'draait zonder te vragen',
  'mcp.effect.asks': 'vraagt het je eerst',
  'mcp.effect.blocked': 'geblokkeerd',
  'mcp.skills': 'Vaardigheden van deze server',
  'mcp.skillsFor': 'Vaardigheden van de server {name}',
  'mcp.skillsNote':
    'Experimenteel. De vaardigheden van de server worden de assistent aangeboden, en je wordt in de chat gevraagd voordat de tekst van een vaardigheid hem bereikt. Aanzetten verbindt opnieuw, met het nieuwere protocol (2026-07-28) als de server dat heeft.',
  'mcp.apps': 'Apps van deze server',
  'mcp.appsFor': 'Apps van de server {name}',
  'mcp.appsNote':
    'De eigen interface van een tool, in de chat getoond in een afgeschermd frame op een andere site (agent-demo-apps.dudko.workers.dev): die kan deze chat, je sleutels en je bestanden niet lezen. De tools volgen de toestemming die je voor tools hebt gekozen: onder Auto draaien ze zonder te vragen, onder Vragen wacht een wijziging op je antwoord en onder Alleen lezen wordt die geweigerd. Een toestemming die je een tool in de lijst hieronder geeft, gaat voor de modus. Standaard uit.',
  'mcp.questionsNote':
    'Tijdens een toolaanroep kan een server je vragen een formulier in te vullen. Je antwoord gaat alleen naar die server: nooit naar de assistent, en het wordt niet bewaard.',
  'mcp.err.url':
    'Voer een webadres in zoals https://example.com/mcp, zonder gebruikersnaam of wachtwoord erin.',
  'mcp.err.insecure':
    'Alleen https://-adressen kunnen worden gebruikt (http:// werkt alleen voor localhost).',
  'mcp.err.duplicate': 'Deze server staat al in de lijst.',
  'mcp.err.header':
    'Elke header heeft een naam en een waarde op één regel nodig. Sommige namen worden door de browser gezet en kunnen niet worden gebruikt.',
  'mcp.err.limit': 'Meer servers bewaart de app niet. Verwijder er eerst een.',
  'mcp.err.noAnswer':
    'Geen antwoord van de server. Hij is onbereikbaar, of hij staat geen verzoeken vanaf {origin} toe (zijn CORS-instellingen moeten dit adres toestaan).',
  'mcp.err.corsHeaders':
    'Sommige verzoeken kregen geen antwoord. De server, of zijn inlogserver, moet {origin} en de verzoekheaders toestaan in zijn CORS-instellingen.',
  'mcp.err.elsewhere':
    'De server verwees de app naar een ander adres ({host}). Dat wordt niet gevolgd.',
  'mcp.err.unauthorized':
    'De server weigerde het verzoek ({status}). Controleer de headers, of kies inloggen.',
  'mcp.err.status': 'De server antwoordde met een fout ({status}).',
  'mcp.err.timeout': 'De server antwoordde niet op tijd.',
  'mcp.err.failed': 'Verbinden lukte niet: dit antwoordt niet als een MCP-server.',
  'mcp.err.notSaved':
    'De browser heeft dit niet opgeslagen: zijn opslag voor deze site is vol of niet beschikbaar. Er is niets gewijzigd.',
  'mcp.err.oauth': 'Het inloggen is niet voltooid. Probeer het opnieuw.',
  'pwa.install': 'App installeren',
  'pwa.installShort': 'Installeren',
  'pwa.iosHint': 'Installeren: tik op Deel en daarna op ‘Zet op beginscherm’.',
  'pwa.installed': 'De app is op dit apparaat geïnstalleerd.',
  'pwa.updateReady': 'Er is een nieuwe versie van de app klaar.',
  'pwa.reload': 'Opnieuw laden',
  'tabs.wiped':
    'Alles op dit apparaat is verwijderd in een ander tabblad van de app, dus dit tabblad is opnieuw begonnen.',
  'tabs.restored':
    'In een ander tabblad van de app is een back-up teruggezet, dus dit tabblad is ermee opnieuw begonnen.',
  'app.crashed': 'Er ging iets mis op dit scherm.',
  'app.resetChat': 'Deze chat resetten',
  'pwa.offline':
    'Je bent offline. De app opent ook zonder netwerk, maar antwoorden hebben een verbinding met de aanbieder nodig.',
  'awr.status.idle': 'Inactief',
  'awr.status.initializing': 'Voorbereiden…',
  'awr.status.ready': 'Klaar',
  'awr.status.running': 'Bezig…',
  'awr.status.error': 'Starten mislukt',
  'awr.history': 'Chats',
  'awr.newChat': 'Nieuwe chat',
  'awr.totalUsage': 'Tokens gebruikt in dit gesprek, per soort',
  'awr.showHistory': 'Chats tonen',
  'awr.close': 'Sluiten',
  'awr.steps': { one: '{count} stap', other: '{count} stappen' },
  'awr.toolCalls': { one: '{count} toolaanroep', other: '{count} toolaanroepen' },
  'awr.answerThoughts': 'Gedachten over het antwoord',
  'awr.answerStopped': 'Gestopt.',
  'awr.stepThoughts': 'Gedachten',
  'awr.usageTitle': 'Tokens gebruikt voor dit antwoord, per soort',
  'awr.planned': 'Plan',
  'awr.replanned': 'Plan aangepast: {reason}',
  'awr.placeholder': 'Stuur de assistent een bericht…  ( / voor opdrachten )',
  'awr.placeholderBusy': 'Zeg iets tegen de assistent terwijl hij werkt…',
  'awr.message': 'Bericht',
  'awr.commands': 'Opdrachten',
  'awr.commandsTitle': 'Opdrachten ( / )',
  'awr.send': 'Versturen',
  'awr.steer': 'Naar de assistent sturen',
  'awr.stop': 'Stoppen',
  'awr.dismiss': 'Sluiten',
  'awr.elicitTitle': 'Een vraag van een MCP-server',
  'awr.elicitLead': 'De MCP-server ‘{server}’ vraagt om je invoer',
  'awr.elicitDuring': 'tijdens',
  'awr.elicitFrom': 'Van de server ‘{server}’',
  'awr.elicitRequired': 'verplicht',
  'awr.elicitChoose': 'Kies…',
  'awr.elicitSubmit': 'Versturen',
  'awr.elicitDecline': 'Weigeren',
  'awr.elicitErr.required': '{field} is verplicht.',
  'awr.elicitErr.tooShort': '{field} moet minstens {limit} tekens hebben.',
  'awr.elicitErr.tooLong': '{field} mag hoogstens {limit} tekens hebben.',
  'awr.elicitErr.email': '{field} moet een e-mailadres zijn.',
  'awr.elicitErr.uri': '{field} moet een volledig adres zijn, zoals https://example.com.',
  'awr.elicitErr.date': '{field} moet een datum zijn.',
  'awr.elicitErr.dateTime': '{field} moet een datum en tijd zijn.',
  'awr.elicitErr.notNumber': '{field} moet een getal zijn.',
  'awr.elicitErr.notInteger': '{field} moet een geheel getal zijn.',
  'awr.elicitErr.belowMinimum': '{field} moet {limit} of meer zijn.',
  'awr.elicitErr.aboveMaximum': '{field} moet {limit} of minder zijn.',
  'awr.elicitErr.notAnOption': '{field} moet een van de opties zijn.',
  'awr.elicitErr.tooFew': '{field}: kies er minstens {limit}.',
  'awr.elicitErr.tooMany': '{field}: kies er hoogstens {limit}.',
  'awr.elicitFix': 'Te verbeteren velden: {count}',
  'awr.elicitExpiresIn': 'Wordt automatisch geannuleerd over {time}',
  'awr.elicitExpires': 'Wordt automatisch geannuleerd als er geen antwoord komt',
  'awr.elicitAutomatic':
    'Een vraag van de MCP-server ‘{server}’ is automatisch beantwoord en de aanroep van zijn tool is niet afgerond: {reason}.',
  'awr.elicitReason.timeout': 'niemand antwoordde op tijd',
  'awr.elicitReason.stopped': 'de uitvoering is gestopt',
  'awr.elicitReason.caps': 'er waren al te veel vragen gesteld',
  'awr.elicitReason.cannotShow': 'de vraag kan hier niet worden getoond',
  'awr.elicitReason.subagent': 'een helper mag jou niets vragen',
  'awr.elicitReason.invalidAnswer':
    'het antwoord paste niet bij het formulier en is niet verstuurd',
  'awr.skillLead': 'De server ‘{server}’ biedt de vaardigheid ‘{skill}’ aan',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · meer bestanden: {count}',
  'awr.skillByUri': 'Niet in de lijst van de server: de assistent vroeg erom via het adres.',
  'awr.skillNested':
    'Hij zit in de vaardigheid ‘{enclosing}’: toestemming voor die gaf geen toestemming voor deze.',
  'awr.skillPreview': 'Tonen wat de assistent zou lezen',
  'awr.skillFiles': 'De bestanden worden als tekst gelezen en nooit uitgevoerd: {paths}',
  'awr.skillFilesMore':
    'De bestanden worden als tekst gelezen en nooit uitgevoerd: {paths} en nog {count}',
  'awr.skillNote':
    'Instructies geschreven door de server ‘{server}’, niet door jou. Ze bereiken de assistent alleen als je het toestaat, en je wordt opnieuw gevraagd als de server ze wijzigt. Ze kunnen de regels en toestemmingen van de assistent niet veranderen.',
  'awr.skillAlways': 'Altijd voor deze server',
  'awr.skillDeclined': 'de persoon weigerde de vaardigheid',
  'awr.appFrom': 'App van de server ‘{server}’',
  'awr.appSandboxed': 'in een sandbox',
  'awr.appSandboxedOrigin': 'in een sandbox met een eigen oorsprong',
  'awr.appSandboxOrigin':
    'Draait op een eigen oorsprong, {origin}: de opslag is van de app zelf, nooit van deze pagina.',
  'awr.appSandboxFallback':
    'Niet op een eigen oorsprong ({reason}), dus de app kan hier niet draaien.',
  'awr.appReason.config': 'het sandboxadres is niet bruikbaar',
  'awr.appReason.origins': 'de app geeft te veel oorsprongen op',
  'awr.appReason.noAnswer': 'de sandboxpagina antwoordde niet',
  'awr.appSandboxBroken':
    'De app laadde haar frame opnieuw en is daarom gestopt. Laad haar opnieuw om opnieuw te beginnen.',
  'awr.appWaiting': 'wacht op jou',
  'awr.appWaitingFocus': 'Ga naar waar de app op wacht',
  'awr.appPromptsLabel': 'Waar de app van de server ‘{server}’ op wacht',
  'awr.appTag': 'app',
  'awr.appsCount': 'Apps: {count}',
  'awr.appLoading': 'App laden…',
  'awr.appFailed': 'De app kon niet worden getoond: {reason}',
  'awr.appUnavailable':
    'De server ‘{server}’ is niet verbonden, dus de app kan niet worden getoond.',
  'awr.appHidden': 'verborgen',
  'awr.appShow': 'Tonen',
  'awr.appMenu': 'App-menu',
  'awr.appReload': 'App opnieuw laden',
  'awr.appOpenPanel': 'In het paneel openen',
  'awr.appTaller': 'Hoger dan de chat - deze app scrolt binnen zijn frame.',
  'awr.appHide': 'App verbergen',
  'awr.appServedBy':
    'Geleverd door {server} als {uri}. Ze kan deze chat, je sleutels en je bestanden niet lezen.',
  'awr.appInPanel': 'geopend in het paneel',
  'awr.appBringBack': 'Terughalen',
  'awr.appClosePanel': 'Paneel sluiten',
  'awr.appPanelNote':
    'Inhoud van de server ‘{server}’. Die kan deze chat, je sleutels en je bestanden niet lezen.',
  'awr.appFrameName': 'App van de server {server}',
  'awr.appRan': 'De app voerde {names} uit',
  'awr.appRefused': 'geweigerd',
  'awr.approvalLeadApp': 'De app ‘{server}’ wil uitvoeren:',
  'awr.approvalFromAppRead':
    'Gevraagd door de app, niet door de assistent. Deze tool leest alleen gegevens op de server ‘{server}’.',
  'awr.approvalFromAppWrite':
    'Gevraagd door de app, niet door de assistent. Deze tool wijzigt gegevens op de server ‘{server}’.',
  'awr.appLinkLead': 'De app ‘{server}’ wil een link openen. Openen?',
  'awr.appLinkNote':
    'Opent in een nieuw tabblad, buiten deze chat. Controleer de naam van de site voordat je verdergaat.',
  'awr.appLinkOpen': 'Openen',
  'awr.appMessageLead': 'De app ‘{server}’ wil een bericht in je invoerveld zetten',
  'awr.appMessageNote':
    'Er wordt niets verstuurd tot je het zelf verstuurt, en je kunt het eerst aanpassen. Het is de tekst van de app, niet de jouwe.',
  'awr.appMessageAccept': 'In het invoerveld zetten',
  'awr.appMessageDiscard': 'Weggooien',
  'awr.model': 'Model',
  'awr.toolConsent': 'Toestemming voor tools',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Nooit vragen: elke tool draait, van de assistent en van een app; een regel voor een tool blijft gelden',
  'awr.mode.askWrites': 'Vragen',
  'awr.mode.askWritesHint':
    'Tools die alleen lezen meteen; vragen vóór alles wat code uitvoert of gegevens wijzigt',
  'awr.mode.askAll': 'Altijd vragen',
  'awr.mode.askAllHint': 'Vóór elke toolaanroep vragen',
  'awr.mode.readOnly': 'Alleen lezen',
  'awr.mode.readOnlyHint': 'Alleen tools die lezen; de rest zonder vragen weigeren',
  'awr.timerRunning': 'Dit antwoord duurt nu',
  'awr.timerLast': 'Het vorige antwoord duurde',
  'awr.compacted': 'Het gesprek is samengevat zodat het past · {before} → {after} tokens',
  'awr.group.commands': 'Opdrachten',
  'awr.group.consent': 'Toestemmingen',
  'awr.cmd.compact': 'Het gesprek samenvatten om ruimte vrij te maken',
  'awr.cmd.new': 'Dit gesprek leegmaken',
  'awr.cmd.stop': 'Het huidige antwoord stoppen',
  'awr.cmd.autopilot': 'Elke tool uitvoeren zonder te vragen',
  'awr.cmd.ask': 'Vragen vóór tools die code uitvoeren of gegevens wijzigen',
  'awr.cmd.askAll': 'Vóór elke toolaanroep vragen',
  'awr.cmd.readOnly': 'Alleen lezen; wijzigingen weigeren',
  'awr.historyEmpty': 'Nog geen bewaarde chats.',
  'awr.deleteChat': 'Chat verwijderen',
  'awr.messagesCount': { one: '{count} bericht', other: '{count} berichten' },
  'awr.approvalLead': 'De assistent wil uitvoeren:',
  'awr.approve': 'Eén keer toestaan',
  'awr.alwaysAllow': 'Altijd toestaan',
  'awr.deny': 'Weigeren',
  'awr.declinedReason': 'de gebruiker weigerde',
  'awr.readOnlyTool': 'alleen lezen',
  'awr.consentWaiting': 'wacht op je antwoord',
  'awr.consentAllowed': 'toegestaan',
  'awr.consentDenied': 'geweigerd',
  'awr.consentDeniedReason': 'geweigerd: {reason}',
  'awr.questionLead': 'De assistent vraagt je',
  'awr.questionSeveral': 'Kies er een of meer, dan Versturen.',
  'awr.questionOther': 'Anders…',
  'awr.questionOtherLabel': 'Je antwoord',
  'awr.questionSkip': 'Overslaan',
  'awr.questionExpiresIn': 'Als je niet antwoordt, beslist de assistent over {time} zelf',
  'awr.questionRemote': 'Wordt beantwoord in het andere tabblad, waar de assistent werkt.',
  'awr.questionAutomatic': 'De assistent ging verder zonder je antwoord: {reason}.',
  'awr.questionReasonTimeout': 'niemand antwoordde op tijd',
  'awr.questionReasonFailed': 'de vraag kon niet worden gesteld',
  'awr.queuedWaiting': 'wacht op de volgende stap van de assistent',
  'awr.queuedForSessionTab': 'wacht tot het andere tabblad klaar is',
  'awr.queuedForSessionRun': 'wacht tot het andere antwoord klaar is',
  'awr.queuedForOtherTab': 'wacht tot het andere tabblad het oppakt',
  'awr.noteRound': 'je zei, tussen toolaanroepen',
  'awr.noteStep': 'je zei, na deze stap',
  'awr.noteFinal': 'je zei, vóór het antwoord',
  'awr.undelivered': {
    one: 'Niet afgeleverd ({count} bericht)',
    other: 'Niet afgeleverd ({count} berichten)',
  },
  'awr.sendUndelivered': 'Nu versturen',
  'awr.discardUndelivered': 'Weggooien',
  'awr.remoteRunning':
    'De assistent werkt in een ander tabblad aan deze chat: volg hem hier, schrijf hem of stop hem.',
  'awr.remoteWaitingConsent': 'Hij wacht op je antwoord in het andere tabblad.',
  'awr.remoteGone':
    'Het tabblad waarin de assistent aan deze chat werkte, is gesloten voordat hij klaar was.',
  'awr.sessionBusyTab': 'Wachten tot het andere tabblad klaar is met deze chat…',
  'awr.sessionBusyRun': 'Wachten tot het andere antwoord in deze chat klaar is…',
  'awr.fromAnotherTab': 'vanuit een ander tabblad',
  'awr.failed': 'mislukt',
  'awr.toolCostTitle':
    'Geschatte tokens van de argumenten en van het resultaat dat het model las, en hoe lang de aanroep duurde',
  'awr.tier.light': 'licht',
  'awr.tier.standard': 'standaard',
  'awr.tier.strong': 'sterk',
  'awr.tierReason.planned': 'De planner koos dit model voor deze stap',
  'awr.tierReason.default':
    'De planner beoordeelde deze stap niet, dus hij draait op het gebalanceerde model',
  'awr.tierReason.fallback':
    'Het model dat de planner vroeg is niet ingesteld, dus het dichtstbijzijnde doet de stap',
  'awr.escalation.blocked': 'het meldde een obstakel',
  'awr.escalation.emptyResult': 'het gaf geen resultaat',
  'awr.escalation.toolArguments': 'de argumenten van zijn toolaanroepen bleven onleesbaar',
  'awr.escalation.outputCut': 'zijn antwoord werd afgekapt',
  'awr.escalation.error': 'de aanroep van het model mislukte',
  'awr.escalated': 'Overgedragen aan een sterker model: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Wat de eerdere poging schreef',
  'awr.escalations': { one: '{count} overdracht', other: '{count} overdrachten' },
  'awr.attemptTag': 'poging {n}',
  'awr.replayed': 'niet opnieuw uitgevoerd',
  'awr.replayedTitle':
    'Deze aanroep was in een eerdere poging al gelukt en is niet twee keer uitgevoerd: het model kreeg het eerdere resultaat',
  'awr.replanFailed': 'Het plan kon niet worden herzien, dus de assistent ging ermee verder',
  'awr.files': 'Bestanden',
  'awr.showFiles': 'Bestanden tonen',
  'awr.attachments': 'Bijlagen',
  'awr.dropHint': 'Zet bestanden hier neer om ze bij te voegen',
  'awr.attach': 'Bestanden bijvoegen',
  'awr.attachTitle': 'Bestanden of afbeeldingen bijvoegen (plakken of neerzetten kan ook)',
  'awr.attachmentsOnly': '(bijlagen)',
  'awr.binaryText': '{name} is geen tekstbestand en kan daarom niet als tekst worden bijgevoegd.',
  'awr.downscaledFrom': 'verkleind van {size}',
  'awr.convertedFrom': 'omgezet uit {name}',
  'awr.tooManyImages':
    '{names}: niet toegevoegd - in één bericht passen hooguit {max} afbeeldingen.',
  'awr.messageTooLarge': '{names}: niet toegevoegd - het bericht zou groter worden dan {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Geplakte tekst · {count} teken',
    other: 'Geplakte tekst · {count} tekens',
  },
  'awr.dictatedText': {
    one: 'Gedicteerde tekst · {count} teken',
    other: 'Gedicteerde tekst · {count} tekens',
  },
  'awr.inputLimit': {
    one: 'Een bericht bevat maximaal {count} teken',
    other: 'Een bericht bevat maximaal {count} tekens',
  },
  'awr.inputLimitReached': {
    one: 'Het bericht is vol: {count} teken. Een langere geplakte tekst wordt als bestand bijgevoegd.',
    other:
      'Het bericht is vol: {count} tekens. Een langere geplakte tekst wordt als bestand bijgevoegd.',
  },
  'awr.longTextRefused': {
    one: 'De tekst is langer dan een bericht kan bevatten ({count} teken) - hij is niet ingevoegd.',
    other:
      'De tekst is langer dan een bericht kan bevatten ({count} tekens) - hij is niet ingevoegd.',
  },
  'awr.inputLimitFull': {
    one: 'Het bericht is vol: {count} teken.',
    other: 'Het bericht is vol: {count} tekens.',
  },
  'awr.pastedAsFile': {
    one: 'Geplakte tekst als bestand bijgevoegd: {count} teken',
    other: 'Geplakte tekst als bestand bijgevoegd: {count} tekens',
  },
  'awr.dictatedAsFile': {
    one: 'Gedicteerde tekst als bestand bijgevoegd: {count} teken',
    other: 'Gedicteerde tekst als bestand bijgevoegd: {count} tekens',
  },
  'awr.attachmentSaveFailed':
    '{names}: kon niet op dit apparaat worden opgeslagen, dus het bericht is niet verstuurd. Maak ruimte vrij of verwijder het bestand en verstuur opnieuw.',
  'awr.filesEmpty':
    'Nog geen bestanden. Wat je bijvoegt en wat de assistent schrijft, verschijnt hier.',
  'awr.download': 'Downloaden',
  'awr.delete': 'Verwijderen',
  'awr.memorySaved': 'Onthouden',
  'awr.memoryUpdated': 'Geheugen bijgewerkt',
  'awr.memoryForgotten': 'Vergeten',
  'awr.memoryUndo': 'Ongedaan maken',
  'awr.memoryUndone': 'Ongedaan gemaakt',
  'awr.lessonSaved': 'Geleerd',
  'awr.lessonUpdated': 'Les bijgewerkt',
  'awr.lessonForgotten': 'Les vergeten',
  'awr.preview': 'Voorbeeld',
  'awr.remove': '{name} verwijderen',
  'awr.noAttachmentsWhileBusy':
    'Je kunt geen bestanden toevoegen terwijl de assistent werkt. Stuur ze mee met je volgende bericht.',
  'awr.mediaImage': 'Afbeelding gemaakt door de assistent: {path}',
  'awr.mediaReferences': 'Referentie: {names}',
  'awr.mediaReferencesUnused':
    'Niet gebruikt – dit afbeeldingsmodel neemt geen referentieafbeeldingen: {names}',
  'awr.imageOpen': 'Afbeelding {name} openen',
  'awr.imagePrevious': 'Vorige afbeelding',
  'awr.imageNext': 'Volgende afbeelding',
  'awr.imageZoom': 'Volledige grootte',
  'awr.imageCount': '{index} van {total}',
  'awr.filesWritten': 'Bestanden geschreven in dit antwoord: {count}',
  'awr.filesNamed': 'Bestanden in dit antwoord: {count}',
  'awr.filesCount': 'Bestanden: {count}',
  'awr.showInFiles': 'Tonen in Bestanden',
  'awr.kind.image': 'Afbeelding',
  'awr.kind.text': 'Tekst',
  'awr.kind.file': 'Bestand',
  'awr.fileOpen': '{name} openen',
  'awr.fileLinkOpen': '{text} - bestand {name} openen',
  'awr.fileDownload': '{name} downloaden',
  'awr.fileGone': 'staat niet meer bij de bestanden',
  'awr.fileNoPreview': 'Dit soort bestand heeft geen voorbeeld. Download het om het te openen.',
  'awr.fileCut':
    'Alleen de eerste {chars} tekens worden getoond. Download het bestand voor de rest.',
  'awr.fileShowRest': 'De rest tonen',
  'awr.fileShowLess': 'Minder tonen',
  'awr.fileRendered': 'Opgemaakt',
  'awr.fileSource': 'Bron',
  'awr.closePreview': 'Voorbeeld sluiten',
  'awr.fileLines': 'Regels: {count}',
  'awr.htmlSourceNote': 'getoond als tekst, er wordt niets uitgevoerd',
  'awr.htmlFrameTitle': 'HTML geschreven door de assistent',
  'awr.htmlSandboxed': 'geïsoleerd',
  'awr.htmlNoNetwork': 'geen netwerk',
  'awr.htmlScriptsOff': 'scripts uit',
  'awr.htmlLinkedFiles': 'gekoppelde bestanden worden niet geladen: {names}',
  'awr.htmlTooLarge': 'Deze pagina is te groot voor een voorbeeld. De broncode wordt getoond.',
  'awr.htmlTaller': 'Voorbeeld hoger maken',
  'awr.htmlShorter': 'Voorbeeld lager maken',
  'awr.usageMedia': 'Gemaakte afbeeldingen: {count}',
  'awr.dictate': 'Dicteren',
  'awr.dictateTitle': 'Dicteren: spreek, bewerk daarna de woorden voor het versturen',
  'awr.stopDictation': 'Dicteren stoppen',
  'awr.micListening': 'Luistert — tik om te stoppen',
  'awr.listening': 'Luistert… tik nog eens op de microfoon om te stoppen',
  'awr.transcribing': 'Bezig met uitschrijven…',
  'awr.micDenied':
    'De microfoon is geblokkeerd voor deze site. Sta hem toe in de site-instellingen van de browser (het pictogram naast het adres) en probeer het opnieuw.',
  'awr.micMissing': 'Op dit apparaat is geen microfoon gevonden.',
  'awr.micBusy': 'De microfoon wordt door een andere app gebruikt.',
  'awr.micUnsupported': 'Deze browser kan op deze pagina geen audio opnemen.',
  'awr.dictationFailed': 'Dicteren werkte niet.',
  'awr.recordVoiceMessage': 'Spraakbericht opnemen',
  'awr.voiceMessage': 'Spraakbericht',
  'awr.recording': 'Opname {elapsed}',
  'awr.recordingDone': 'Opname bijvoegen',
  'awr.recordingCancel': 'Opname weggooien',
  'awr.recordingLimit': 'De opname bereikte de maximale lengte en is gestopt; hij is bijgevoegd.',
  'awr.audioAttachment': 'Spraakbericht {name}',
  'awr.transcriptOf': 'Uitgeschreven tekst van {name}',
  'awr.transcriptNote':
    'Wat er in uw opname werd gezegd, zoals het spraak-naar-tekstmodel het hoorde. Er kunnen fouten in zitten.',
  'awr.readAloud': 'Luisteren',
  'awr.readAloudPause': 'Pauzeren',
  'awr.readAloudResume': 'Hervatten',
  'awr.readAloudStop': 'Voorlezen stoppen',
  'awr.readAloudLoading': 'Audio wordt voorbereid…',
  'awr.readAloudCode': 'Hier staat een codeblok; dat wordt niet voorgelezen.',
  'awr.readAloudFailed': 'Het kon niet worden voorgelezen.',
}

export default nl
