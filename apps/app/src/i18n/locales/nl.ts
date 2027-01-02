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
  'prov.cloudflareGateway':
    'Uw Cloudflare AI Gateway: de modellen van veel aanbieders achter één adres, plus afbeeldingen en spraak van Workers AI.',
  'prov.local':
    'Je eigen OpenAI-compatibele servers - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, een gateway: één of meer, voor chat, afbeeldingen of spraak. Meestal zonder sleutel; op deze computer verlaat niets de computer.',
  'prov.localName': 'Je server (OpenAI-compatibel)',
  'srv.add': 'Server toevoegen',
  'srv.edit': 'Bewerken',
  'srv.editTitle': '{server} bewerken',
  'srv.rowBlurb': 'Je eigen OpenAI-compatibele server.',
  'srv.removeConfirm':
    '{server} verwijderen? Het adres, de sleutel, extra headers, de modellenlijst en de eigen stemmen worden van dit apparaat verwijderd, en de stemmen die erop gemaakt zijn worden op de server verwijderd waar de API dat kan.',
  'srv.name': 'Naam',
  'srv.nameHint': 'Hoe de app deze server noemt, bijvoorbeeld ‘Ollama’ of ‘Afbeeldingen’.',
  'srv.nameTaken': 'Een andere server van je heeft deze naam.',
  'srv.addressHelp':
    'https:// werkt met elke host. Gewoon http:// werkt alleen met localhost en 127.0.0.1: deze pagina wordt via https geladen en de browser blokkeert verzoeken ervan naar elk ander http-adres (gemengde inhoud).',
  'srv.keepSecret':
    'Laat leeg om de opgeslagen waarde te houden. Die blijft alleen zolang het adres hetzelfde is.',
  'srv.headerName': 'Headernaam',
  'srv.headerValue': 'Waarde',
  'srv.headerAdd': 'Header toevoegen',
  'srv.headerRemove': 'Deze header verwijderen',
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
  'key.baseUrlHintApp': 'Het OpenAI-compatibele adres.',
  'key.plainHttp': 'Gewone http: de sleutel en de chat gaan onversleuteld over dit netwerk.',
  'key.apiKeyOptional': 'API-sleutel (optioneel)',
  'key.apiKeyOptionalHint': 'Alleen als de server erom vraagt. Hij gaat alleen naar dit adres.',
  'key.window': 'Contextvenster (tokens)',
  'key.windowHint':
    'Vul het venster in waarmee de server is gestart (de hulp hieronder zegt hoe). Leeg: wat de server opgeeft, anders 4.096.',
  'key.tools': 'Toolaanroepen',
  'key.toolsHint': 'Twijfel je, laat dan de eerste staan: die werkt met elk model.',
  'key.images': 'Afbeeldingen',
  'key.imageModel': 'Beeldmodel (optioneel)',
  'key.imageModelHint':
    'Het model op je server dat afbeeldingen maakt (POST /v1/images/generations). Leeg: een model waarvan de naam het zegt wordt in de lijst gezocht.',
  'key.imageEdits': 'Referentieafbeeldingen',
  'key.speechModel': 'Spraakmodel (optioneel)',
  'key.speechModelHint':
    'Het model waarmee je server voorleest (POST /v1/audio/speech), bijvoorbeeld tts-1-hd. Leeg: een model waarvan de naam het zegt wordt in de lijst gezocht.',
  'key.headers': 'Extra headers (optioneel)',
  'key.headersHint':
    'Alleen naar het adres van deze server gestuurd - bijvoorbeeld CF-Access-Client-Id en CF-Access-Client-Secret voor een gateway achter Cloudflare Access. Zo’n gateway moet in zijn CORS-instellingen ook de herkomst van deze site toestaan.',
  'cfg.address': 'Adres van de gateway',
  'cfg.addressHint':
    'Het adres van uw gateway op uw eigen domein, bijvoorbeeld https://ai.example.com - met of zonder /compat.',
  'cfg.token': 'Gatewaytoken (optioneel)',
  'cfg.tokenHint':
    'Alleen voor een gateway met authenticatie: AI Gateway → uw gateway → Settings → Authenticated Gateway → Create token. Wordt verstuurd als cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (optioneel)',
  'cfg.accessIdHint':
    'Alleen voor een gateway achter Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (optioneel)',
  'cfg.accessSecretHint':
    'Wordt één keer getoond, bij het aanmaken van het servicetoken. Vul beide Access-velden in, of geen van beide.',
  'cfg.imageModel': 'Afbeeldingsmodel (optioneel)',
  'cfg.imageModelHint':
    'De ID van een Workers AI-model, bijvoorbeeld @cf/black-forest-labs/flux-1-schnell. De lijst van de gateway noemt geen afbeeldingsmodellen, daarom worden enkele bekende toch aangeboden.',
  'cfg.help':
    'Gebruik een gateway op uw eigen domein (AI Gateway → uw gateway → Domains) die {origin} toelaat. Een browser kan gateway.ai.cloudflare.com niet aanroepen: die laat een andere site de antwoorden niet lezen.',
  'cfg.docs': 'Documentatie van Cloudflare AI Gateway',
  'region.international': 'Internationaal',
  'region.singapore': 'Internationaal (Singapore)',
  'region.china': 'China',
  'region.beijing': 'China (Peking)',
  'opt.toolsPrompted': 'Via instructies (elk model)',
  'opt.toolsNative': 'Native function calling',
  'opt.imagesNo': 'De modellen lezen alleen tekst',
  'opt.imagesYes': 'De modellen lezen ook afbeeldingen',
  'opt.editsNo': 'Alleen vanuit een beschrijving',
  'opt.editsYes': 'Ook vanuit je afbeeldingen (/v1/images/edits)',
  'local.note':
    'Om het adres te controleren vraagt de app de server om zijn lijst met modellen. Daarna worden adres en sleutel versleuteld in deze browser bewaard.',
  'local.test': 'Verbinding testen',
  'local.testing': 'Testen…',
  'local.testOk': 'De server op {url} antwoordt. Modellen: {count} - {models}',
  'local.testImages': 'Maakt afbeeldingen: {models}',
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
    'De aanbieder accepteerde de sleutel niet ({status}). Controleer of je hem helemaal hebt gekopieerd.',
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
  'err.localImageElsewhere':
    'Je server antwoordde met een afbeelding op een ander adres. De app haalt afbeeldingen alleen van de server zelf.',
  'err.localWindow': 'Het contextvenster is een aantal tokens, vanaf 2.048.',
  'err.localNoModels':
    'De server antwoordt, maar noemt geen bruikbaar model - geen chat-, beeld- of spraakmodel. Laad er eerst een (bijvoorbeeld ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access heeft zowel de Client ID als de Client Secret nodig. Vul beide in of laat beide leeg.',
  'err.cfHost':
    'Een browser kan gateway.ai.cloudflare.com niet aanroepen: die laat {origin} de antwoorden niet lezen (CORS). Gebruik een gateway op uw eigen domein (AI Gateway → uw gateway → Domains).',
  'err.cfCors':
    'De gateway op {url} antwoordde, maar weigerde deze pagina (CORS). Hij moet {origin} toelaten. Staat hij achter Cloudflare Access, controleer dan ook de Client ID en de Client Secret.',
  'err.cfUnreachable':
    'Niets antwoordde op {url}. Controleer het adres van de gateway en uw verbinding.',
  'err.cfRefused':
    'De gateway weigerde de toegang ({status}). Controleer het gatewaytoken en de Client ID en Client Secret van Cloudflare Access.',
  'err.cfUrlInvalid':
    'Dit is geen adres van een gateway. Voer er een in zoals https://ai.example.com.',
  'err.cfModel':
    'Het afbeeldingsmodel is een Workers AI-ID, zoals @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Deze header kan niet worden verstuurd: {name}. Gebruik een eenvoudige naam (letters, cijfers, streepjes) die de browser toestaat, met een waarde op één regel.',
  'err.serverSaid': '{server} antwoordde met een fout ({status}): “{message}”',
  'err.localRun':
    'Je server antwoordde niet. Controleer of hij nog draait en deze pagina accepteert (Instellingen → Aanbieders).',
  'err.run':
    'Het antwoord kon niet worden afgemaakt. Probeer het opnieuw; gebeurt het vaker, controleer dan de aanbieder en zijn modellen bij Instellingen.',
  'err.runContext':
    'Dit gesprek is te lang voor {model} (het venster is ~{window} tokens), zelfs met het eerdere deel samengevat. Begin een nieuwe chat of kies een model met een groter venster.',
  'err.runContextNoSize':
    'Dit gesprek is te lang voor het venster van {model}, zelfs met het eerdere deel samengevat. Begin een nieuwe chat of kies een model met een groter venster.',
  'err.runOverhead':
    'Alleen al de instructies en tools van de agent hebben ongeveer {tokens} tokens nodig, meer dan het venster van {model} bevat. Kies een model met een groter venster of zet enkele MCP-servers en vaardigheden uit.',
  'err.runNoPlan':
    '{model} volgde het formaat van de agent niet: het schreef geen plan dat de agent kon lezen. Probeer het opnieuw of kies een sterker model.',
  'err.runCutOff':
    '{model} werd afgebroken bij {tokens} tokens voordat het plan af was. Kies een sterker model of een met een groter venster.',
  'err.runCutAssumed':
    '{model} werd afgebroken bij {tokens} tokens voordat het plan klaar was: zijn deel van een venster van {window} tokens dat de app aannam omdat {server} er geen noemt. Draait de server het met een groter venster, vul het dan in bij de fijnafstelling van dit model.',
  'err.runNoAnswer':
    '{model} schreef geen antwoord. Probeer het opnieuw of kies een sterker model.',
  'err.toolsRefused':
    '{server} weigerde toolaanroepen voor {model}. Zet in Instellingen → Aanbieders de toolaanroepen op “Via instructies”, of kies een ander model.',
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
  'tiers.thinkingHint': 'De keuze in de chat gaat voor.',
  'tiers.thinkingDevice': 'Op dit apparaat: bepaald door het model, niet hier.',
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
  'use.title': 'Modellen in gebruik',
  'use.lead':
    'Alleen de modellen die hier aanstaan worden gebruikt: ‘Automatisch’ kiest daaruit en alleen die staan in de app. Een groep die aanstaat, neemt ook de modellen mee die de server eraan toevoegt.',
  'use.choose': 'Modellen kiezen',
  'use.needed': {
    one: '{server} biedt {count} model aan. Kies welke de app mag gebruiken. Tot dan worden alleen de modellen gebruikt die je zelf hebt gekozen.',
    other:
      '{server} biedt {count} modellen aan. Kies welke de app mag gebruiken. Tot dan worden alleen de modellen gebruikt die je zelf hebt gekozen.',
  },
  'use.noChat':
    'Geen van de modellen die op {server} in gebruik zijn, kan chatten. Kies welke modellen de app mag gebruiken.',
  'use.allUsed': {
    one: '{count} model is in gebruik',
    other: 'Alle {count} modellen zijn in gebruik',
  },
  'use.some': 'In gebruik: {used} van {total}',
  'use.all': 'Alles',
  'use.none': 'Geen',
  'use.group': 'Alle modellen van {group} gebruiken',
  'use.model': '{model} gebruiken',
  'use.other': 'Zonder groep',
  'use.count': '{used} van {total}',
  'use.named': 'Ingesteld in de instellingen van de server',
  'use.pinned': 'Altijd in gebruik: voor afbeeldingen en spraak',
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
  'chat.voiceMessage': 'Spraakbericht',
  'chat.notHere':
    'Dit gesprek staat niet op dit apparaat. Gesprekken blijven in de browser waarin ze zijn gemaakt: een link naar een gesprek opent het alleen daar.',
  'chats.stops': 'Er worden nog antwoorden geschreven. Hiermee stoppen ze.',
  'chat.emptyLead':
    'Vraag het in elke taal. Voor exacte antwoorden, zoals sommen, datums of een lijst opruimen, kan ik een klein programma draaien.',
  'chat.try1': 'Hoeveel dagen is het nog tot het einde van het jaar?',
  'chat.try2': 'Sorteer deze lijst en haal de dubbele weg: peer, appel, vijg, appel, kiwi, peer',
  'chat.try3': 'Help me een beleefde afwijzing van een uitnodiging te schrijven',
  'chat.orchestrate': 'Een taak uitvoeren als een graaf van agenten',
  'chat.orchestrateHint': 'Beschrijf de taak voor de graaf van agenten.',
  'chat.orchestrateExample':
    'Vergelijk drie programmeertalen voor de backend:\n1. Verzamel informatie over de populairste talen\n2. Kies de top 3 en kies tegelijk de criteria om een taal op te beoordelen\n3. Beoordeel de gekozen talen parallel\n4. Laat critici de beoordelingen nakijken\n5. Zet het resultaat in een mooie HTML-tabel',
  'chat.settings': 'Instellingen',
  'chat.provider': 'Aanbieder',
  'chat.auto': 'Automatisch',
  'chat.autoAcross': 'Automatisch over alle aanbieders',
  'chat.autoAcrossShort': 'Automatisch · alle',
  'chat.thinkingFallback': 'Standaard ({level} niet beschikbaar voor deze modellen)',
  'chat.fitDone':
    'Overgeschakeld naar {model} (venster ~{window} tokens): het eerdere gesprek is door {by} samengevat zodat het past.',
  'chat.fitTooLong':
    'Overgeschakeld naar {model} (venster ~{window} tokens): zelfs samengevat door {by} is dit gesprek er te lang voor. Begin een nieuwe chat of kies een model met een groter venster.',
  'chat.fitNone':
    'Dit gesprek is te lang voor {model} (venster ~{window} tokens) en geen enkel verbonden model kon het samenvatten. Begin een nieuwe chat of kies een model met een groter venster.',
  'chat.runWindow': 'venster ~{tokens}',
  'chat.runWindowCompacted': 'venster ~{tokens} · ingekort',
  'chat.fitOverhead':
    'Het venster van {model} (~{window} tokens) is al te klein voor alleen de instructies en hulpmiddelen van de assistent (ongeveer {tokens} tokens). Kies een model met een groter venster.',
  'chat.fitOverheadDevice':
    'Het venster van {model} (~{window} tokens) is te klein voor de instructies en hulpmiddelen van de assistent op dit apparaat (ongeveer {tokens} tokens). Kies een model met een groter venster.',
  'chat.noFileWritten': 'In dit antwoord is geen bestand geschreven.',
  'chat.tooSmall': 'te klein voor deze chat',
  'chat.noToolCalls': 'tools via instructies',
  'models.showAll': 'Alle modellen tonen',
  'models.hideUnfit': 'Modellen verbergen die de agent niet kunnen draaien',
  'models.hiddenNote':
    'Verborgen modellen die de agent niet kunnen draaien: {count}. Zet aan om ze met de reden te zien; je kunt er nog steeds een kiezen.',
  'models.whyNotChat': 'geen chatmodel',
  'models.whyNoTools': 'geen toolaanroepen',
  'models.whyTooSmall': 'te klein voor de agent',
  'picker.title': 'Kies een model',
  'picker.open': 'Zoek in alle modellen…',
  'picker.search': 'Modellen zoeken',
  'picker.pinned': 'Vastgezet',
  'picker.recent': 'Recent',
  'picker.pin': '{model} vastzetten',
  'picker.unpin': '{model} losmaken',
  'picker.none': 'Geen model komt overeen met “{query}”.',
  'picker.tools': 'tools',
  'picker.vision': 'beelden',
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
  'img.leadOff':
    'De assistent kan afbeeldingen maken met een afbeeldingsmodel van een verbonden aanbieder (elke afbeelding wordt betaald met je sleutel), van je eigen server of op dit apparaat.',
  'img.leadServer':
    'De assistent maakt afbeeldingen met een afbeeldingsmodel van je server, {server}. Het draait daar: geen aanbieder rekent iets af op een sleutel van jou.',
  'img.leadGateway':
    'De assistent maakt afbeeldingen met een afbeeldingsmodel van Workers AI via uw Cloudflare AI Gateway. Cloudflare brengt ze op uw account in rekening.',
  'img.leadDevice':
    'De assistent maakt afbeeldingen met {model} op dit apparaat. Het draait hier: gratis, en offline zodra het model is gedownload.',
  'img.off': 'Uit',
  'img.model': 'Afbeeldingsmodel',
  'img.auto': 'Automatisch: {model}',
  'img.none':
    'Geen van de verbonden aanbieders kan hier afbeeldingen maken. Google AI, OpenAI, OpenRouter en Cloudflare AI Gateway kunnen dat wel.',
  'img.noModel': 'Deze sleutel van {provider} heeft geen afbeeldingsmodel.',
  'img.pictures': 'Als ik om een afbeelding vraag',
  'img.picturesAsk': 'Vraag het mij',
  'img.picturesGenerate': 'Altijd genereren',
  'img.picturesDraw': 'Altijd tekenen',
  'img.picturesNote':
    '‘Vraag het mij’: één keer per chat vraagt de assistent of hij een afbeelding moet genereren (dat gebruikt het afbeeldingsquotum van deze sleutel) of tekenen als SVG.',
  'img.picturesNoteServer':
    '‘Vraag het mij’: één keer per chat vraagt de assistent of hij een afbeelding moet genereren (je server maakt die) of tekenen als SVG.',
  'img.picturesNoteGateway':
    'Vraag het mij: één keer per chat vraagt de assistent of hij een afbeelding moet genereren (uw gateway maakt die, Cloudflare rekent af) of als SVG moet tekenen.',
  'img.picturesNoteDevice':
    '‘Vraag het mij’: één keer per chat vraagt de assistent of hij een afbeelding moet genereren (gemaakt op dit apparaat, gratis) of tekenen als SVG.',
  'img.deviceNote':
    'Afbeeldingen worden gemaakt door {model} op dit apparaat: de beschrijving wordt nergens heen gestuurd en het is gratis. Een afbeelding is 384 × 384 pixels en duurt een paar minuten; de chat toont hoe ver het is, met Stoppen.',
  'img.deviceNoteCpu':
    'Afbeeldingen worden gemaakt door {model} op dit apparaat: de beschrijving wordt nergens heen gestuurd en het is gratis. Een afbeelding is 512 × 512 pixels en duurt een paar minuten; de chat toont hoe ver het is, met Stoppen.',
  'img.deviceNote512':
    'Afbeeldingen worden gemaakt door {model} op dit apparaat: de beschrijving wordt nergens heen gestuurd en het is gratis. Een afbeelding is 512 × 512 pixels en duurt een paar minuten; de chat toont hoe ver het is, met Stoppen.',
  'img.deviceNote1024':
    'Afbeeldingen worden gemaakt door {model} op dit apparaat: de beschrijving wordt nergens heen gestuurd en het is gratis. Een afbeelding is 1024 × 1024 pixels en duurt een paar minuten; de chat toont hoe ver het is, met Stoppen.',
  'img.deviceOffer':
    'Afbeeldingen kunnen ook op dit apparaat worden gemaakt, zonder provider en zonder iets te versturen: download {model} ({size}) hieronder en kies dan hierboven ‘{option}’. Het draait op de grafische chip en duurt een paar minuten per afbeelding.',
  'img.deviceModel': 'Model op dit apparaat',
  'img.deviceOfferCpu':
    'Afbeeldingen kunnen ook op dit apparaat worden gemaakt, zonder provider en zonder iets te versturen: download {model} ({size}) hieronder en kies dan hierboven ‘{option}’. Het draait op de processor en duurt een paar minuten per afbeelding.',
  'img.deviceAbsent':
    'Afbeeldingen moeten op dit apparaat worden gemaakt, maar {model} is hier niet - verwijderd, gewist door de browser, of dit is een ander apparaat. Download het hieronder of kies een provider: tot die tijd worden er geen afbeeldingen gemaakt.',
  'img.deviceMaking': 'De afbeelding wordt op dit apparaat gemaakt: {percent}%',
  'img.deviceLoading': '{model} wordt op dit apparaat geladen…',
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
    'Geen van uw aanbieders zet hier spraak om in tekst (Google, OpenAI, OpenRouter en Cloudflare AI Gateway wel).',
  'voice.sttModel': 'Spraak-naar-tekstmodel',
  'voice.sttSound':
    'Het geluid gaat met uw sleutel naar {provider}, alleen als u de microfoon gebruikt of een opname bijvoegt. Wat de microfoon hoort, blijft niet op dit apparaat.',
  'voice.sttCostOpenai': 'OpenAI rekent per minuut audio: ongeveer $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google rekent de audio als invoertokens van het model (ongeveer 25 per seconde); een gratis sleutel heeft een daglimiet.',
  'voice.sttCostOpenrouter':
    'Op dit apparaat wordt de opname een WAV-bestand; OpenRouter geeft het door aan de aanbieder van het gekozen model, die wordt gevraagd alleen op te schrijven wat er werd gezegd. Het wordt gefactureerd als audio-invoer van dat model, tegen de prijzen die OpenRouter ervoor vermeldt.',
  'voice.dictation': 'Dicteren: de microfoon in het berichtvak',
  'voice.engine': 'Herkend door',
  'voice.engineProvider': '{provider}, met uw sleutel',
  'voice.engineGateway': 'Uw Cloudflare AI Gateway',
  'voice.engineBrowser': 'De eigen spraakdienst van de browser',
  'voice.engineBrowserNote':
    'Met de dienst van de browser gaat uw stem naar de maker van de browser – Google in Chrome, Apple in Safari – niet naar een aanbieder die u hebt gekoppeld.',
  'voice.readTitle': 'Voorlezen',
  'voice.read': 'Een knop Luisteren bij elk antwoord',
  'voice.readBy': 'Voorgelezen door',
  'voice.readDevice': 'De stemmen van dit apparaat (gratis)',
  'voice.readDeviceNote':
    'De meeste stemmen van de browser staan op dit apparaat en werken offline; een online stem (gemarkeerd) stuurt de tekst naar de maker van de browser.',
  'voice.online': 'online',
  'voice.readProvider': 'Een stem van {provider}',
  'voice.readClone': 'Uw stem op dit apparaat',
  'voice.readModel': 'Een stemmodel op dit apparaat',
  'voice.cloneNote':
    '{voice} leest Engels voor op dit apparaat: er wordt niets verstuurd. Andere talen leest de stem van het apparaat hieronder. Het eerste stuk duurt even.',
  'voice.modelNote':
    '{model} leest op dit apparaat voor met de gekozen stem: er wordt niets verstuurd en het is gratis. Een taal die het niet heeft, leest de stem van het apparaat hieronder. Het eerste stuk duurt even.',
  'voice.cloneOther':
    'Uw stem op dit apparaat spreekt alleen Engels: dit is voorgelezen door de stem van het apparaat.',
  'voice.modelOther': '{model} spreekt deze taal niet: de stem van het apparaat las het voor.',
  'voice.readSends':
    'De tekst van het antwoord gaat met uw sleutel naar {provider}, elke keer dat u op Luisteren drukt.',
  'voice.readSendsServer':
    'De tekst van het antwoord gaat naar uw server, {provider}, elke keer dat u op Luisteren drukt.',
  'voice.readSendsGateway':
    'De tekst van het antwoord gaat via uw Cloudflare AI Gateway, elke keer dat u op Luisteren drukt.',
  'voice.sttSoundGateway':
    'Het geluid gaat via uw Cloudflare AI Gateway, alleen wanneer u de microfoon gebruikt of een opname bijvoegt. Wat de microfoon hoort, blijft niet op dit apparaat.',
  'voice.sttCostCloudflare':
    'Workers AI rekent per minuut audio: ongeveer $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI rekent per gelezen tekst: $0.015 (aura-1) of $0.030 (aura-2) per duizend tekens.',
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
  'voice.ttsCostLocal': 'Gratis: je eigen server leest voor.',
  'voice.readFallback':
    'Je server antwoordde niet, dus dit antwoord wordt voorgelezen met de stem van dit apparaat.',
  'voice.readReplaced':
    '{provider} heeft nu geen stem beschikbaar, dus dit antwoord wordt met een andere stem voorgelezen.',
  'voice.readFailed': 'Voorlezen werkte niet: {reason}',
  'voice.notTranscript':
    'Het model antwoordde niet met een transcriptie van wat er werd gezegd: kies een ander spraak-naar-tekstmodel bij Instellingen → Spraak.',
  'voice.unreadable': 'Deze browser kon de opname niet lezen.',
  'voice.tooLong': 'De opname duurt langer dan 5 minuten.',
  'voice.pendingStt':
    'Spraak naar tekst staat op {model}, dat nog niet op dit apparaat staat: dicteren en de modus ‘Om de beurt’ staan uit tot het is gedownload.',
  'voice.pendingRead':
    'Voorlezen staat op {model}, dat nog niet op dit apparaat staat: tot het is gedownload, lezen de stemmen van het apparaat voor.',
  'voice.pendingSetup':
    '{model}, gekozen bij Instellingen → Spraak, kan niet op dit apparaat draaien: kies daar een ander model.',
  'voice.pendingAction': 'Spraakinstellingen',
  'talk.title': 'Gesprek',
  'talk.lead':
    'Praat handsfree: de assistent luistert, antwoordt hardop en luistert weer. Wat gezegd wordt blijft als tekst in de chat. Het geluid wordt niet bewaard.',
  'talk.on': 'Spraakgesprek',
  'talk.way': 'Manier van praten',
  'talk.wayLive': 'Google AI-streaming',
  'talk.wayChain': 'Herkennen en voorlezen',
  'talk.price': 'Ongeveer {price} per minuut',
  'talk.priceUnder': 'Minder dan {price} per minuut',
  'talk.soundLive':
    'Geluid wordt met uw sleutel naar Google AI gestreamd, en Google antwoordt hardop.',
  'talk.soundSent': 'Geluid wordt met uw sleutel naar {provider} gestuurd om het uit te schrijven.',
  'talk.soundServer': 'Geluid wordt naar uw server, {provider}, gestuurd om het uit te schrijven.',
  'talk.soundGateway': 'Geluid gaat via uw Cloudflare AI Gateway om te worden uitgeschreven.',
  'talk.soundHere':
    'Spraak wordt op dit apparaat herkend en het geluid ervan wordt nergens heen gestuurd.',
  'talk.readBy': '{provider} leest de antwoorden voor en ontvangt de tekst ervan.',
  'talk.readBrowser': 'De stemmen van uw browser lezen de antwoorden voor.',
  'talk.readHere': 'Een spraakmodel op dit apparaat leest de antwoorden voor.',
  'talk.none':
    'Verbind Google AI of een aanbieder met spraakherkenning, of download een spraakmodel, om hier te praten.',
  'talk.name': 'Naam van de assistent',
  'talk.nameHint': 'U kunt hem zo aanspreken. Leeg: geen naam.',
  'talk.silence': 'Stoppen na een stilte van',
  'talk.max': 'Langste gesprek',
  'talk.minutes': '{count} min',
  'talk.strict': 'Bij een gesproken ja hoort ook een getal',
  'talk.strictHint':
    'In een gesprek zegt u „ja” en het getal dat u hoort; om de beurt staat alleen een knop het toe.',
  'talk.needsPress':
    'Dit kan alleen met een knop worden toegestaan: een gesproken „ja” is niet genoeg.',
  'talk.bargeIn': 'Voorlezen met je stem onderbreken',
  'talk.bargeInOff': 'Uit',
  'talk.bargeInOffHint':
    'De microfoon is dicht terwijl een antwoord wordt voorgelezen. De stopknop beëindigt het voorlezen.',
  'talk.bargeInAuto': 'Slim',
  'talk.bargeInAutoHint':
    'Blijf een seconde of twee praten om het voorlezen te stoppen en spreek zodra de app luistert: wat u over het voorlezen heen zegt, wordt niet verzonden. Eén kort woord is misschien niet genoeg, en een stem die nauwelijks luider is dan de luidspreker, stopt het misschien helemaal niet. Bij sommige stemmen, zoals die van het apparaat, kan de app uw stem niet van het voorlezen onderscheiden: dan blijft de microfoon dicht. Komt het geluid van het voorlezen sterk vertraagd terug, zoals bij veel Bluetooth-luidsprekers, dan stopt uw stem het niet: gebruik de stopknop.',
  'talk.bargeInAlways': 'Altijd',
  'talk.bargeInAlwaysHint': 'Met een koptelefoon. Via een luidspreker hoort de assistent zichzelf.',
  'talk.tasks': 'Meerdere dingen tegelijk',
  'talk.tasksHint':
    'Tot 3 taken werken op de achtergrond terwijl u praat. Elke taak vraagt het voordat er iets verandert, en u kunt vragen hoe het gaat of de taak stoppen. Uit: één ding tegelijk.',
  'talk.tasksHintOne':
    'Taken werken op de achtergrond terwijl u praat, één tegelijk: de andere wachten op hun beurt. Elke taak vraagt het voordat er iets verandert, en u kunt vragen hoe het gaat of de taak stoppen.',
  'talk.taskTokens': 'Tokenbudget van de taken',
  'talk.taskTokensHint':
    'Voor alle taken van een gesprek samen. Als het op is, wordt u gevraagd of het verder moet.',
  'talk.tokens': '{tokens} tokens',
  'talk.tokensNone': 'Geen limiet',
  'talk.autopilot': 'Automatische piloot in gesprekken',
  'talk.autopilotHint':
    'Acties lopen zonder vragen, ook onomkeerbare. Eenmaal verschijnt een waarschuwing.',
  'talk.consentTitle': 'Geluid naar {provider} sturen?',
  'talk.consentKept':
    'Het geluid wordt niet bewaard. Wat gezegd is, wordt gewone berichten van de chat.',
  'talk.consentAllow': 'Toestaan en starten',
  'talk.autoTitle': 'Op de automatische piloot',
  'talk.autoSoon':
    'Dit wordt na de aankondiging uitgevoerd als u niets zegt. Zeg „{stop}” om te annuleren.',
  'talk.autoIn':
    'Dit wordt over {seconds} s uitgevoerd als u niets zegt. Zeg „{stop}” om te annuleren.',
  'talk.stop': 'Stoppen',
  'talk.errorKey':
    'De sleutel van {provider} ontbreekt of is geweigerd. Controleer hem bij „Aanbieders”.',
  'talk.errorOffline': 'U bent offline. Voor een gesprek is verbinding nodig.',
  'talk.errorStart': 'Het gesprek kon niet beginnen.',
  'talk.modes':
    'Elke spraakmodus heeft een eigen knop onder het berichtveld. Hier ziet u waarop elke modus draait.',
  'talk.change': 'Wijzigen',
  'set.title': 'Instellingen',
  'set.back': 'Terug naar de chat',
  'set.closeConfirm':
    'Sluiten zonder op te slaan? Wat je in het formulier hebt getypt, gaat verloren.',
  'set.language': 'Taal',
  'set.languageAuto': 'Automatisch: {language}',
  'set.appearance': 'Weergave',
  'set.appearanceStandard': 'Standaard',
  'set.appearanceGlass': 'Glas',
  'set.appearancePaper': 'Papier',
  'set.appearanceContrast': 'Hoog contrast',
  'set.appearanceNote':
    'Glas wordt vanzelf dekkend als je apparaat om minder transparantie of meer contrast vraagt.',
  'set.providers': 'Aanbieders',
  'set.operator': 'Antwoordt in de chat',
  'set.useForChat': 'Gebruiken in de chat',
  'set.connected': 'Gekoppeld',
  'set.connect': 'Koppelen',
  'set.recheck': 'Sleutel controleren',
  'set.replaceKey': 'Sleutel vervangen',
  'set.keyOk': 'De sleutel werkt.',
  'set.remove': 'Sleutel verwijderen',
  'set.removeConfirm': 'De sleutel voor {provider} van dit apparaat verwijderen?',
  'set.models': 'Modellen',
  'set.subagents': 'Hulpagenten',
  'set.subagentsLead':
    'De assistent kan helpers starten voor delen van een taak. Ze draaien op dezelfde modellen, gebruiken het budget van deze chat en vragen eerst toestemming voor wijzigingen, net als de assistent.',
  'set.tools': 'Hulpmiddelen',
  'set.toolsLead': 'Wat de assistent zelf kan. Wat u uitzet, krijgt hij niet.',
  'set.runJs': 'JavaScript uitvoeren',
  'set.runJsLead': 'Exacte berekeningen, datums en gegevens ontleden. Zonder netwerktoegang.',
  'set.runSql': 'SQL-tabellen',
  'set.runSqlLead':
    'Een database in het geheugen voor totalen, groeperen en ranglijsten. Ze blijft één taak bestaan.',
  'set.workspace': 'Bestanden',
  'set.workspaceLead':
    'De assistent leest uw bestanden en bewaart nieuwe. Ze blijven op dit apparaat. Uitzetten verwijdert niets.',
  'set.webFetch': 'Websites lezen',
  'set.webFetchLead': 'De assistent opent pagina’s en leest ze.',
  'set.hosts': 'Adres van de site',
  'set.hostsNote':
    '{wildcard} omvat subdomeinen. In een browser kunnen alleen sites worden gelezen die dat toestaan.',
  'set.hostsNoteAccess':
    '{wildcard} omvat subdomeinen. Alleen sites die dat toestaan of waarop je de extensie hebt toegestaan, kunnen worden gelezen.',
  'set.hostsSecret': 'Dit lijkt op een wachtwoord of een sleutel.',
  'set.onlyAllowed': 'Alleen toegestane',
  'set.anySite': 'Alle',
  'set.anySiteWarn':
    'De assistent kan dan elke openbare site lezen, en een pagina kan tekst bevatten die bedoeld is om hem te sturen.',
  'set.hostBad': 'Voer het adres van een site in, bijvoorbeeld en.wikipedia.org.',
  'set.hostDuplicate': '{host} staat al in de lijst.',
  'set.hostsFull': 'De lijst is vol. Verwijder een site om een andere toe te voegen.',
  'set.hostLast':
    'De laatste site blijft in de lijst. Zet lezen uit als er geen site gelezen mag worden.',
  'set.hostsAsk':
    'Is er een site nodig die niet in de lijst staat, dan vraagt de assistent het in de chat.',
  'set.siteFromChat': 'toegevoegd vanuit de chat',
  'set.keyAdd': 'Sleutel toevoegen',
  'set.keyAddSite': 'Site met sleutel toevoegen',
  'set.keySites': 'Sites met sleutels',
  'set.keyHeaders': 'Sleutel toegevoegd: {names}',
  'set.keyMissing': 'Sleutel ontbreekt',
  'set.keyWrites': 'Mag gegevens wijzigen',
  'set.keyListed': 'De site verschijnt vanzelf in de lijst met toegestane sites.',
  'set.keyHow': 'Hoe versturen',
  'set.keyBearer': 'Bearer-token',
  'set.keyCustom': 'Eigen header',
  'set.keyToken': 'Token',
  'set.keySaved': 'Opgeslagen',
  'set.keyReplace': 'Typ een nieuwe om hem te vervangen.',
  'set.keyPrivate': 'De assistent ziet de sleutel niet. Hij gaat alleen naar {host}.',
  'set.keyPrivateSite': 'De assistent ziet de sleutel niet. Hij gaat alleen naar deze site.',
  'set.keyCors': 'Hier werken alleen diensten die verzoeken uit een browser aannemen.',
  'set.keyCorsAccess':
    'Voor een dienst die geen verzoeken uit een browser aanneemt, open je de site in een tabblad en sta je daar de extensie toe.',
  'set.keyMoreHeader': 'Nog een header toevoegen',
  'set.keyRemoveHeader': 'Header verwijderen',
  'set.keyWrite': 'Wijzigen van gegevens toestaan',
  'set.keyWriteNote':
    'Anders kan de assistent alleen lezen. Wijzigingen worden volgens de gewone regels van de chat bevestigd.',
  'set.keyDeleteSite': 'Site verwijderen',
  'set.keyDelete': 'Sleutel verwijderen',
  'set.keyDeleteAsk': '{host} verwijderen? De sleutel wordt ook verwijderd.',
  'set.keyDeleteLast':
    '{host} is de enige toegestane site en blijft daarom in de lijst. Alleen de sleutel wordt verwijderd.',
  'set.keyBadHost': 'Voer één exact adres in, zoals api.example.com, zonder *.',
  'set.keyHasOne': '{host} heeft al een sleutel.',
  'set.keyTooMany': 'Niet meer dan {max} sites kunnen een sleutel hebben.',
  'set.keyNoToken': 'Typ het token.',
  'set.keyNoName': 'Typ de headernaam.',
  'set.keyBadName': '{name} is geen headernaam.',
  'set.keyRefusedName': 'Een browser laat niet toe {name} in te stellen.',
  'set.keyTwice': '{name} staat er twee keer in.',
  'set.keyNoValue': 'Typ de waarde van de header.',
  'set.keyBadValue': 'Een waarde is één regel met Latijnse letters, cijfers en tekens.',
  'set.keyManyHeaders': 'Niet meer dan {max} headers per site.',
  'set.keyNotSaved': 'De sleutel kon niet worden opgeslagen.',
  'chat.siteBlocked':
    '{host} gaf de browser geen antwoord. Hier werken alleen diensten die verzoeken uit een browser aannemen; de site kan ook onbereikbaar zijn.',
  'chat.siteBlockedAccess':
    '{host} gaf geen antwoord. Als het geen verzoeken uit een browser aanneemt, open het dan in een tabblad en sta daar de extensie toe; de site kan ook onbereikbaar zijn.',
  'chat.siteBlockedWrite':
    'De wijziging is misschien toch doorgevoerd: controleer het op de site voordat u het opnieuw probeert.',
  'set.siteListFull':
    'De lijst met sites is vol, dus {host} is niet opgeslagen. De assistent kan de site voorlopig lezen en vraagt het later opnieuw.',
  'set.siteNotSaved':
    '{host} kon niet aan de lijst met sites worden toegevoegd. De assistent kan de site voorlopig lezen en vraagt het later opnieuw.',
  'set.ask': 'Vragen aan u',
  'set.askLead': 'De assistent kan bij u navragen wanneer hij iets mist.',
  'set.approvals': 'Bevestigingen',
  'set.approvalsLead': 'Wanneer er vóór een actie wordt gevraagd. Dezelfde keuze staat in de chat.',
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
  'set.deleteHeld':
    'Nog niet alles is verwijderd: je gegevens zijn nog in gebruik. Sluit de andere tabbladen en vensters van de app, dan wordt het verwijderen vanzelf voltooid.',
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
  'bk.part.settingsOver': 'Instellingen (die in de back-up vervangen de jouwe)',
  'bk.part.models': 'Gekozen modellen: {count}',
  'bk.part.skills': 'Vaardigheden: {count}',
  'bk.part.mcp': 'MCP-servers: {count}',
  'bk.part.memory': 'Notities: {count}',
  'bk.part.lessons': 'Lessen: {count}',
  'bk.part.bad': 'Dit deel kwam niet door de controles en blijft erbuiten.',
  'bk.replaceSkills': 'Mijn vaardigheden met dezelfde naam vervangen: {names}',
  'bk.fl.lead': 'Gemaakt door de Flutter-app. Wat deze app niet heeft, blijft buiten:',
  'bk.fl.chatSource': 'Chats met een agent op een server, terug als gewone chats: {count}',
  'bk.fl.skillBuiltin': 'Vaardigheden met de naam van een ingebouwde vaardigheid hier: {count}',
  'bk.fl.sse': 'MCP-servers via het oudere HTTP+SSE-protocol: {count}',
  'bk.fl.deviceChat': 'Het chatmodel op dat apparaat: download er hier een.',
  'bk.fl.backend': 'De agentserver: die is hier geen aanbieder.',
  'bk.fl.look': 'De weergave: deze app houdt de eigen weergave.',
  'bk.fl.server': 'Het adres van je server komt alleen met de sleutels terug.',
  'bk.fl.gateway': 'Het adres van de gateway komt alleen met de sleutels terug.',
  'bk.fl.settings':
    'De eigen schakelaars van de Flutter-app, het contextvenster en de rondes per stap, de stem van dat apparaat en met de hand getypte modellen.',
  'bk.fl.keysLeft': 'Sleutels zonder aanbieder hier, weggelaten: {count}',
  'bk.unread': 'Weggelaten, omdat terugzetten ze niet kan overnemen: {count}',
  'bk.leftOut': 'Niet in het bestand, omdat terugzetten ze niet zou overnemen ({count}): {names}',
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
  'own.title': 'Een eigen stem',
  'own.lead':
    'Antwoorden kunnen worden voorgelezen met een eigen stem: je server ({server}) maakt die van een korte opname van jou, of gebruikt een stem die hij al heeft. De opname gaat alleen naar die server, op {url}, en nergens anders heen.',
  'own.needServer':
    'Verbind eerst „{server}” (Instellingen → Aanbieders) om een eigen stem toe te voegen.',
  'own.how': 'Hoe',
  'own.howVllm': 'Maken van een opname (vLLM-Omni)',
  'own.howChatterbox': 'Maken van een opname (Chatterbox TTS API)',
  'own.howNamed': 'Een stem die mijn server al heeft',
  'own.name': 'Naam van de stem',
  'own.nameHint': 'Letters, cijfers, spaties, punten, streepjes of onderstrepingstekens; tot 40.',
  'own.errTaken': 'Je hebt al een stem met deze naam.',
  'own.consent':
    'Gebruik alleen je eigen stem, of een stem waarvan de spreker je toestemming gaf om hem te kopiëren.',
  'own.chatHint': 'Of in de chat: voeg een audiobestand toe en vraag „maak mijn stem hiervan”.',
  'own.madeRecord': 'Stem {name} gemaakt van je opname op {server}.',
  'own.record': 'Opnemen',
  'own.stop': 'Stoppen',
  'own.pick': 'Audiobestand kiezen',
  'own.clipHint': 'Tot {seconds} seconden, op een stille plek; hoogstens 10 MB.',
  'own.clipReady': 'Opname klaar ({size}). Die wordt pas verstuurd als je de stem maakt.',
  'own.keep': 'De opname op dit apparaat bewaren',
  'own.keepHint':
    'Uit: de opname is weg zodra de stem gemaakt is. Aan: alleen in deze browser bewaard (nooit in een back-up) en met de stem verwijderd.',
  'own.create': 'Stem maken',
  'own.add': 'Stem toevoegen',
  'own.created': 'De stem {name} is klaar. Kies hem hierboven onder Stem.',
  'own.createdNotKept': 'De stem {name} is klaar, maar deze browser kon de opname niet bewaren.',
  'own.failed': 'De stem is niet gemaakt. {reason}',
  'own.errName':
    'Geef de stem een naam: letters, cijfers, spaties, punten, streepjes of onderstrepingstekens, tot 40.',
  'own.errClip': 'Neem een opname op of kies een audiobestand van hoogstens 10 MB.',
  'own.micRefused': 'De microfoon werd niet toegestaan.',
  'own.cloned': '{name} (gekloond)',
  'own.onServer': '{name} (op je server)',
  'own.kept': 'opname hier bewaard',
  'own.deleteAsk':
    '{name} verwijderen? De opname wordt hier verwijderd en je server wordt gevraagd de stem te verwijderen.',
  'own.deleted': '{name} is verwijderd, hier en op je server.',
  'own.deletedNamed': '{name} is uit deze lijst gehaald; de stem blijft op je server.',
  'own.deleteUnreached':
    '{name} is hier verwijderd, maar je server antwoordde niet: de stem staat er misschien nog.',
  'dv.title': 'Uw stem op dit apparaat',
  'dv.lead':
    'Maak een stem van een paar seconden van uw eigen opname en hoor de antwoorden ermee - hier gemaakt, op de grafische chip, door Chatterbox. De opname blijft op dit apparaat en wordt nergens heen gestuurd. Alleen Engels.',
  'dv.leadMany':
    'Maak een stem van een paar seconden van uw eigen opname en hoor de antwoorden ermee - hier gemaakt, op de grafische chip, door Chatterbox. De opname blijft op dit apparaat en wordt nergens heen gestuurd.',
  'dv.model': 'Model dat de stem maakt',
  'dv.clipReady': 'Opname klaar ({size}). Die blijft op dit apparaat.',
  'dv.created': 'De stem {name} is klaar. Kies ‘{option}’ bij Voorlezen hierboven.',
  'dv.notKept': 'De stem is niet gemaakt: deze browser kon de opname niet bewaren.',
  'dv.deleted': '{name} en de opname zijn van dit apparaat verwijderd.',
  'dv.deleteAsk': '{name} en de opname van dit apparaat verwijderen?',
  'common.cancel': 'Annuleren',
  'common.close': 'Sluiten',
  'common.delete': 'Verwijderen',
  'common.dismiss': 'Sluiten',
  'common.working': 'Bezig…',
  'tune.title': 'Fijnafstelling',
  'tune.openFor': 'Fijnafstelling van {model}',
  'tune.lead':
    'Geavanceerd. De app stelt dit allemaal zelf in: wijzig een veld alleen als dit model niet goed werkt. Elk veld zegt wat Auto geeft.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Opslaan',
  'tune.reset': 'Terug naar Auto',
  'tune.resetAll': 'Alles terug naar Auto',
  'tune.errNumber': 'Typ een geheel getal.',
  'tune.errRange': 'Gebruik een getal van {min} tot {max}.',
  'tune.window': 'Contextvenster (tokens)',
  'tune.windowNote':
    'Hoeveel het model in één keer leest. Het gesprek wordt erop afgestemd en ingekort voordat het vol is.',
  'tune.srcProvider': 'Auto: ~{tokens} (van de aanbieder).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (aangenomen: de server noemt er geen). Vul het venster in waarmee de server het draait.',
  'tune.srcDevice': '{tokens} (op dit apparaat: bepaald door het model, niet hier).',
  'tune.windowClamped':
    'De aanbieder noemt ~{tokens}: een groter venster zou worden geweigerd, dus wordt ~{tokens} gebruikt.',
  'tune.thinking': 'Nadenken',
  'tune.thinkingNote':
    'Denktokens worden betaald als uitvoer: een hoger niveau helpt bij moeilijke taken, kost meer en duurt langer.',
  'tune.thinkAutoOn': 'Auto: dit model denkt standaard uit zichzelf.',
  'tune.thinkAutoOff': 'Auto: er wordt niets gevraagd; de aanbieder beslist.',
  'tune.optOff': 'Uit',
  'tune.optLow': 'Laag',
  'tune.optMedium': 'Gemiddeld',
  'tune.optHigh': 'Hoog',
  'tune.optBudget': 'Een tokenbudget',
  'tune.budget': 'Denkbudget (tokens)',
  'tune.budgetNote':
    'Anthropic en Gemini nemen een exact budget; andere aanbieders denken op Hoog.',
  'tune.budgetTooBig':
    'Dit budget past niet (het moet onder {tokens} blijven): {high} wordt gebruikt.',
  'tune.cap': 'Uitvoerlimiet van één aanroep (tokens)',
  'tune.capNote':
    'Het meeste dat één aanroep mag schrijven. Een lang antwoord of bestand heeft meer nodig.',
  'tune.capAuto':
    'Auto: ongeveer {answer} voor een antwoord en {step} voor een stap (een deel van het venster).',
  'tune.capAutoThinks':
    'Auto: geen limiet zolang het model denkt – de limiet van de aanbieder geldt.',
  'tune.capClamped': 'Boven het venster (~{tokens}): ~{tokens} wordt gebruikt.',
  'tune.tools': 'Toolaanroepen',
  'tune.toolsNote':
    'Native: de eigen functieaanroepen van het model. Via instructies: JSON in de tekst, die elk model kan schrijven.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Geavanceerd',
  'adv.lead':
    'Hoe de agent een antwoord uitwerkt. Auto is wat de app zelf doet; wijzig dit alleen als het nodig is.',
  'adv.compaction': 'Lange gesprekken inkorten',
  'adv.compactionNote':
    'Voordat het venster vol is, wordt het eerdere deel samengevat. Uit: een lange chat stopt zodra hij niet meer past.',
  'adv.threshold': 'Inkorten bij (% van het venster)',
  'adv.thresholdAuto': 'Auto: {value}%. Lager kort eerder in, wat vaker een samenvatting kost.',
  'adv.summariser': 'Wie de samenvattingen schrijft',
  'adv.summariserAuto': 'Auto: het model dat de antwoorden schrijft ({model}).',
  'adv.loopNote':
    'Grenzen van één antwoord. Een run die er een bereikt, stopt bij de volgende stap en antwoordt toch.',
  'adv.maxPlanSteps': 'Stappen in een plan',
  'adv.maxIterations': 'Uitgevoerde stappen per antwoord',
  'adv.maxRevisions': 'Planherzieningen per antwoord',
  'adv.maxToolCalls': 'Toolaanroepen per antwoord',
  'adv.helpersPerRun': 'Andere modellen per antwoord',
  'adv.stepTimeout': 'Tijdslimiet van een stap (seconden)',
  'adv.maxTotalTokens': 'Tokenbudget per antwoord',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'geen limiet',
  'device.title': 'Modellen op dit apparaat',
  'device.lead':
    'Modellen die in deze browser draaien, op dit apparaat. Elk wordt één keer gedownload - van Hugging Face, de code van de chatmodellen ook van GitHub - en werkt daarna ook offline.',
  'device.chatNote':
    'Draait op de grafische chip van het apparaat (WebGPU). Kleiner en trager dan de cloudmodellen, met een kort geheugen van het gesprek. Alleen chat - geen afbeeldingen, zoeken op het web of spraak via dit model.',
  'device.checking': 'Nagaan wat dit apparaat kan draaien…',
  'device.noWebgpu':
    'De modellen die de grafische chip nodig hebben - de chatmodellen en Whisper large v3 turbo - kunnen niet werken in deze browser: hij heeft geen WebGPU. Recente Chrome en Edge, en Safari 26, hebben het. Er is niets gedownload. Spraak naar tekst en zoeken op betekenis hieronder werken zonder.',
  'device.noAdapter':
    'De modellen die de grafische chip nodig hebben - de chatmodellen en Whisper large v3 turbo - kunnen hier niet werken: deze browser heeft WebGPU, maar geen grafische chip die hij mag gebruiken (misschien staat hij uit, of wordt de chip niet ondersteund). Er is niets gedownload. Spraak naar tekst en zoeken op betekenis hieronder werken zonder.',
  'device.memoryUnknown':
    'Deze browser zegt niet hoeveel geheugen het apparaat heeft, dus alleen modellen die hoogstens {limit} grafisch geheugen nodig hebben, worden aangeboden.',
  'device.size': 'Download {size} · heeft {memory} grafisch geheugen nodig',
  'device.bits': '{bits}-bitsversie',
  'device.window1k': 'kort geheugen: 1024 tokens',
  'device.math32': 'de versie voor grafische chips zonder 16-bits getallen',
  'device.noF16':
    'Niet op dit apparaat: de grafische chip mist de 16-bits getallen die deze versie nodig heeft.',
  'device.tooBig': 'Te groot voor het geheugen van dit apparaat.',
  'device.window': 'context van ~{window} tokens op dit apparaat',
  'device.windowTooSmall':
    'Niet voor de chat: het venster van ~{window} tokens is te klein voor de instructies en hulpmiddelen van de assistent (die heeft {need} nodig).',
  'device.windowMemory':
    'Niet voor de chat op dit apparaat: het grafische geheugen houdt voor dit model maar een venster van ~{window} tokens, en de assistent heeft {need} nodig.',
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
  'mem.lessonSaved': 'Geleerd',
  'mem.lessonUpdated': 'Les bijgewerkt',
  'mem.lessonForgotten': 'Les vergeten',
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
  'mem.err.forget': 'Dit kon niet worden verwijderd. Probeer het opnieuw.',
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
  'pick.model': 'Model',
  'pick.choose': 'Kies een model…',
  'pick.checking': 'Controleren…',
  'pick.downloaded': 'Gedownload',
  'pick.download': 'Downloaden · {size}',
  'pick.downloading': 'Downloaden {percent}%',
  'pick.needsDownload': 'Moet gedownload worden · {size}',
  'pick.unavailable': 'Niet beschikbaar op dit apparaat: {reason}',
  'pick.why.noWebgpu': 'geen WebGPU',
  'pick.why.noF16': 'geen shader-f16',
  'pick.why.memory': 'te weinig geheugen',
  'pick.why.memoryUnknown': 'de browser vermeldt zijn geheugen niet',
  'pick.why.unsupported': 'deze browser kan het niet uitvoeren',
  'pick.why.notChat': 'niet geschikt voor chat',
  'pick.redownload': 'Opnieuw downloaden · {size}',
  'pick.needsNote':
    '{model} staat niet meer op dit apparaat (verwijderd of door de browser gewist). Er wordt niets anders voor in de plaats gebruikt: download het opnieuw of kies een ander.',
  'pick.manage': 'Downloads beheren',
  'pick.keep': 'Huidige keuze behouden',
  'pick.deviceLead':
    'Modellen op dit apparaat zijn gratis, en waar ze aan werken blijft hier. Een model dat nog niet gedownload is, toont eerst zijn grootte, licentie en herkomst, en wordt gekozen zodra de download klaar is.',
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
  'od.consentImages':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Het draait hier, op de grafische chip: de beschrijvingen van uw afbeeldingen worden nergens heen gestuurd, en het is gratis. Het maakt in een paar minuten een vierkante afbeelding van 384 × 384 pixels. De runtime ({runtime}) komt van deze site. De gemaakte afbeelding gaat verder zoals elke afbeelding: naar het model van de chat, als dat afbeeldingen leest.',
  'od.consentImagesCpu':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Het draait hier, op de processor: de beschrijvingen van uw afbeeldingen worden nergens heen gestuurd, en het is gratis. Het maakt in een paar minuten een vierkante afbeelding van 512 × 512 pixels. De runtime ({runtime}) komt van deze site. De gemaakte afbeelding gaat verder zoals elke afbeelding: naar het model van de chat, als dat afbeeldingen leest.',
  'od.consentImages512':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Het draait hier, op de grafische chip: de beschrijvingen van uw afbeeldingen worden nergens heen gestuurd, en het is gratis. Het maakt in een paar minuten een vierkante afbeelding van 512 × 512 pixels. De runtime ({runtime}) komt van deze site. De gemaakte afbeelding gaat verder zoals elke afbeelding: naar het model van de chat, als dat afbeeldingen leest.',
  'od.consentImages1024':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Het draait hier, op de grafische chip: de beschrijvingen van uw afbeeldingen worden nergens heen gestuurd, en het is gratis. Het maakt in een paar minuten een vierkante afbeelding van 1024 × 1024 pixels. De runtime ({runtime}) komt van deze site. De gemaakte afbeelding gaat verder zoals elke afbeelding: naar het model van de chat, als dat afbeeldingen leest.',
  'od.consentSpeech':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Het draait hier, op de grafische chip: uw opname en de tekst die het voorleest worden nergens heen gestuurd, en het is gratis. Het spreekt alleen Engels. De runtime ({runtime}) komt van deze site.',
  'od.consentSpeechMany':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Het draait hier, op de grafische chip: uw opname en de tekst die het voorleest worden nergens heen gestuurd, en het is gratis. De runtime ({runtime}) komt van deze site.',
  'od.consentReader':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Het draait hier: de tekst die het voorleest wordt nergens heen gestuurd, en het is gratis. De runtime ({runtime}) komt van deze site.',
  'od.license': 'Licentie: {license}.',
  'od.imageLicence':
    '{license}: elk rechtmatig gebruik, ook commercieel, maar niet het gebruik dat bijlage A verbiedt - waaronder militair gebruik, minderjarigen schaden, intimidatie, desinformatie en discriminatie.',
  'od.imageLicenceRail':
    '{license}: elk rechtmatig gebruik, ook commercieel, maar niet het gebruik dat bijlage A verbiedt - waaronder minderjarigen schaden, intimidatie, desinformatie en discriminatie.',
  'od.imageLicenceGemma':
    '{license}; de tekstencoder, Gemma 2, valt onder de Gemma-gebruiksvoorwaarden: elk rechtmatig gebruik, ook commercieel, maar niet het gebruik dat het beleid voor verboden gebruik verbiedt - waaronder minderjarigen schaden, intimidatie, desinformatie, je voordoen als een ander en seksueel expliciete inhoud.',
  'od.ttsLicence':
    '{license}: elk rechtmatig gebruik, ook commercieel, maar niet wat de bijlage A verbiedt - waaronder minderjarigen schaden, desinformatie, intimidatie, je zonder toestemming voor iemand anders uitgeven en de spraak laten doorgaan voor niet door een machine gemaakt.',
  'od.heavy':
    'Een groot model voor dit apparaat: op een iPhone, of een apparaat met weinig geheugen, kan de browser het tabblad sluiten terwijl het draait. Probeer het eerst op iets korts.',
  'od.download': 'Downloaden ({size})',
  'od.start': 'Het model downloaden ({size})…',
  'od.semNote':
    'De tekst van de geïndexeerde bestanden en chats wordt door {model} op dit apparaat omgezet in vectoren: daarvoor wordt niets verstuurd, en het is gratis. Wat een zoekopdracht vindt, gaat nog steeds naar het model van de chat, zoals bij elke aanbieder. De eerste keer duurt het even.',
  'od.semSwitchAsk':
    'Overschakelen naar {model} op dit apparaat? Je hele index wordt er opnieuw mee omgezet in vectoren – er wordt niets verzonden, maar het duurt even – en de vectoren die tot nu toe zijn gemaakt, worden verwijderd.',
  'od.semSwitch': 'Overschakelen en opnieuw maken',
  'od.first': 'Download eerst het model om dit aan te zetten.',
  'od.sttModel': 'Model op dit apparaat',
  'od.sttNote':
    'Je stem wordt door Whisper op dit apparaat omgezet in tekst: de opname wordt niet verstuurd en het is gratis; de tekst gaat daarna naar het model van de chat zoals alles wat je typt. Whisper krijgt de taal van de app ({language}) en herkent geen andere: wil je in een andere taal dicteren, wissel dan de taal van de app ({where}) of kies een aanbieder. Whisper base is sneller; Whisper small maakt minder fouten (in het Russisch ongeveer de helft), maar is drie keer zo groot om te downloaden en om te draaien.',
  'od.sttMissing': 'het model staat niet op dit apparaat (download het in Instellingen → Spraak)',
  'od.sttFailed':
    'het model op dit apparaat kon niet draaien (de browser heeft misschien te weinig geheugen)',
  'od.sttTimeout': 'het model op dit apparaat deed er te lang over en is gestopt',
  'od.sttAbsent':
    'Spraakherkenning staat op dit apparaat, maar {model} is hier niet - verwijderd, door de browser gewist, of dit is een ander apparaat. Download het hieronder, of kies een aanbieder: tot dan is er geen spraakherkenning.',
  'od.offline': 'Het werkt offline: het model en de runtime worden hier bewaard.',
  'od.gpuOnly':
    '{model} werkt alleen op de grafische chip (WebGPU), en deze browser heeft er geen die hij mag gebruiken: het wordt hier niet aangeboden - op de processor zou het veel te traag zijn. Kies een ander model.',
  'od.gpuFirst':
    'Het werkt op de grafische chip (WebGPU), met een eigen runtime ({size}) van deze site: die wordt gedownload met het eerste model dat hem nodig heeft en daarbij bewaard.',
  'od.sttGpu':
    'Whisper large v3 turbo maakt de minste fouten van de drie; het werkt op de grafische chip (WebGPU) en is de grootste download ({size}).',
  'od.englishOnly': 'Alleen Engels',
  'od.languages': 'Talen: {list}',
  'od.languagesMany': 'Zo’n 100 talen',
  'od.attribution': 'Naamsvermelding: {text}',
  'od.f16Only':
    '{model} heeft 16-bits rekenwerk op de grafische chip nodig (shader-f16), en deze heeft dat niet: het wordt hier niet aangeboden. Kies een ander model.',
  'od.gpuMemoryUnsure':
    '{model} heeft ongeveer {memory} grafisch geheugen nodig, wat deze browser vóór de download niet kan controleren: op een zwakkere grafische chip start het misschien niet.',
  'od.sttNoteEnglish':
    'Je stem wordt door {model} op dit apparaat omgezet in tekst: de opname wordt niet verstuurd en het is gratis; de tekst gaat daarna naar het model van de chat zoals alles wat je typt. {model} begrijpt alleen Engels: kies voor een andere taal een ander model of een aanbieder.',
  'od.sttNoteGiven':
    'Je stem wordt door {model} op dit apparaat omgezet in tekst: de opname wordt niet verstuurd en het is gratis; de tekst gaat daarna naar het model van de chat zoals alles wat je typt. {model} krijgt de taal van de app ({language}) en herkent geen andere: wil je in een andere taal dicteren, wissel dan de taal van de app ({where}) of kies een aanbieder.',
  'od.sttNoteAuto':
    'Je stem wordt door {model} op dit apparaat omgezet in tekst: de opname wordt niet verstuurd en het is gratis; de tekst gaat daarna naar het model van de chat zoals alles wat je typt. {model} herkent de taal zelf, uit de talen die zijn regel noemt.',
  'od.sttMore': 'Andere modellen voor spraak naar tekst',
  'od.ttsMore': 'Stemmodellen op dit apparaat',
  'od.mayEvict':
    'De browser kan het verwijderen als het apparaat ruimte tekortkomt - en Safari, voor een site die niet op het beginscherm staat, na 7 dagen zonder bezoek. Het kan opnieuw worden gedownload.',
  'od.noSpace':
    'Niet genoeg ruimte: de browser laat deze site {free}, en het model heeft {size} nodig. Maak ruimte vrij, of kies een aanbieder.',
  'od.deleteAskSearch':
    '{model} ({size}) van dit apparaat verwijderen? Zoeken op betekenis gaat uit en de vectoren worden verwijderd. Je kunt het opnieuw downloaden en het weer aanzetten.',
  'od.deleteAskVoice':
    '{model} ({size}) van dit apparaat verwijderen? Spraakherkenning op dit apparaat stopt tot je het opnieuw downloadt - geen aanbieder neemt het over.',
  'od.deleteAskImages':
    '{model} ({size}) van dit apparaat verwijderen? Afbeeldingen op dit apparaat stoppen tot u het opnieuw downloadt - geen enkele provider neemt het over.',
  'od.deleteAskSpeech':
    '{model} ({size}) van dit apparaat verwijderen? Uw stemmen op dit apparaat lezen niet meer voor tot u het opnieuw downloadt; de stem van het apparaat leest dan.',
  'od.deleteAskReader':
    '{model} ({size}) van dit apparaat verwijderen? Het leest niet meer voor tot je het opnieuw downloadt; de stem van het apparaat leest in plaats daarvan.',
  'od.cloneFailed':
    'uw stem op dit apparaat kon het niet voorlezen (het apparaat heeft misschien te weinig geheugen)',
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
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Vragen',
  'mcp.mode.askAll': 'Altijd vragen',
  'mcp.mode.readOnly': 'Alleen lezen',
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
  'outdated.data':
    'Je gegevens staan nog steeds hier, op dit apparaat. Een nieuwere versie van de app heeft ze overgenomen en deze oudere pagina kan ze niet lezen. Laad opnieuw om de nieuwere versie te krijgen.',
  'outdated.still':
    'Dit is nog steeds de oudere versie. Sluit de andere tabbladen en vensters van de app, controleer of je online bent en laad dan opnieuw.',
  'app.crashed': 'Er ging iets mis op dit scherm.',
  'app.resetChat': 'Deze chat resetten',
  'pwa.offline':
    'Je bent offline. De app opent ook zonder netwerk, maar antwoorden hebben een verbinding met de aanbieder nodig.',
  'dec.title': 'Beslissingen',
  'dec.lead':
    'Een klein, snel model beantwoordt de gesloten vragen van de agent - heeft een bericht een plan nodig, is het werk klaar - en laat ze aan het model van de chat over als het niet zeker is.',
  'dec.off': 'Uit',
  'dec.sends':
    'Elke vraag - je bericht, het plan, de resultaten tot nu toe - gaat met je sleutel naar {provider}.',
  'dec.sendsServer':
    'Elke vraag gaat naar je server {provider}, die tokenkansen (logprobs) moet teruggeven; een server die dat niet doet, wordt niet gebruikt.',
  'dec.sendsDevice':
    'Beantwoord op dit apparaat: er wordt niets verstuurd. Een kleine classifier - hij antwoordt alleen als hij zeker is.',
  'od.consentDecisions':
    '{size} van Hugging Face (huggingface.co), bewaard in deze browser op dit apparaat. Hij draait hier: wat hij leest, wordt daarvoor nergens heen gestuurd. Hij beantwoordt de gesloten vragen van de agent alleen als hij zeker is, en laat de rest aan het model van de chat over. Zijn runtime ({runtime}) komt van deze site.',
  'od.deleteAskDecisions':
    '{model} ({size}) van dit apparaat verwijderen? Beslissingen op dit apparaat stoppen totdat je het opnieuw downloadt.',
  'self.chatModel': 'Chatmodel',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Vaardigheid: {name}',
  'self.connectMcp': 'Een MCP-server verbinden',
  'self.connectMcpText':
    'Voegt een server toe op adres. Een sleutel of aanmelding vul je zelf in, in de app.',
  'self.connectMcpNote':
    'Verbind alleen een server die je vertrouwt: wat hij antwoordt gaat naar het model.',
  'self.serverOff': 'Een MCP-server uitzetten',
  'self.serverOffText': 'De server blijft in de lijst; de assistent krijgt zijn tools niet meer.',
  'self.server': 'Server',
  'self.connectProvider': 'Het formulier openen om een aanbieder te verbinden',
  'self.connectProviderText': 'Je typt de sleutel daar zelf; de assistent ziet hem nooit.',
  'self.provider': 'Aanbieder',
  'self.openSettings': 'Een pagina van de instellingen openen',
  'self.openSettingsText': 'Toont de pagina; verandert zelf niets.',
  'self.page': 'Pagina',
  'self.toolsWhere':
    'Je ziet elke wijziging voordat ze wordt gedaan. In te stellen op het tabblad ‘MCP-servers’, onder ‘App-instellingen’.',
}

export default nl
