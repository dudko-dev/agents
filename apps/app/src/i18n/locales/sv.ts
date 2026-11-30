import type { Catalog } from '../en.ts'

/** Svenska. Med "du", som i svenska appar. */
const sv: Catalog = {
  'onb.title': 'Din assistent, direkt i webbläsaren',
  'onb.lead':
    'Anslut en modellleverantör med din egen API-nyckel. Nyckeln krypteras och sparas på den här enheten och skickas bara till den leverantören.',
  'onb.pick': 'Välj en leverantör',
  'onb.more': 'Du kan ansluta fler leverantörer senare under inställningar.',
  'prov.google': 'Gemini-modeller. Det finns en gratisnivå.',
  'prov.anthropic': 'Claude-modeller.',
  'prov.openai': 'GPT-modeller.',
  'prov.openrouter': 'En nyckel till modeller från många företag.',
  'prov.deepseek': 'DeepSeek-modeller.',
  'prov.qwen': 'Qwen-modeller från Alibaba Cloud.',
  'prov.kimi': 'Kimi-modeller från Moonshot AI.',
  'prov.local':
    'Din egen server: Ollama, LM Studio, llama.cpp, vLLM. Oftast ingen nyckel; körs den på den här datorn lämnar inget datorn.',
  'prov.localName': 'Lokal server',
  'prov.webllmName': 'Chatt på den här enheten',
  'prov.webllm':
    'En chattmodell i din webbläsare, nedladdad en gång från Hugging Face och GitHub: ingen nyckel, och det du skriver till den stannar på enheten. Bara chatt - inga bilder, webbsökning eller röst genom den.',
  'key.title': 'Anslut {provider}',
  'key.apiKey': 'API-nyckel',
  'key.getKey': 'Var du får en nyckel',
  'key.show': 'Visa',
  'key.hide': 'Dölj',
  'key.connect': 'Anslut',
  'key.checking': 'Kontrollerar…',
  'key.back': 'Tillbaka',
  'key.note':
    'För att kontrollera nyckeln ber appen leverantören om listan med modeller. Sedan sparas nyckeln krypterad i den här webbläsaren.',
  'key.required': 'Fyll i det här fältet.',
  'key.region': 'Region',
  'key.regionHint': 'En nyckel fungerar bara i den region där den skapades.',
  'key.baseUrl': 'Serveradress',
  'key.baseUrlHint':
    'Dess OpenAI-kompatibla adress. Vanlig http bara på localhost eller 127.0.0.1.',
  'key.apiKeyOptional': 'API-nyckel (valfri)',
  'key.apiKeyOptionalHint': 'Bara om servern kräver en. Den skickas bara till den här adressen.',
  'key.window': 'Kontextfönster (token)',
  'key.windowHint':
    'Ange fönstret som servern startades med (hjälpen nedan visar hur). Tomt: det servern anger, annars 4 096.',
  'key.tools': 'Verktygsanrop',
  'key.toolsHint': 'Om du är osäker, behåll det första: det fungerar med alla modeller.',
  'key.images': 'Bilder',
  'region.international': 'Internationell',
  'region.singapore': 'Internationell (Singapore)',
  'region.china': 'Kina',
  'region.beijing': 'Kina (Peking)',
  'opt.toolsPrompted': 'Via instruktioner (alla modeller)',
  'opt.toolsNative': 'Inbyggda funktionsanrop',
  'opt.imagesNo': 'Modellerna läser bara text',
  'opt.imagesYes': 'Modellerna läser även bilder',
  'local.note':
    'För att kontrollera adressen ber appen servern om dess lista över modeller. Sedan sparas adressen och nyckeln krypterade i den här webbläsaren.',
  'local.test': 'Testa anslutningen',
  'local.testing': 'Testar…',
  'local.testOk': 'Servern på {url} svarar. Modeller: {count} - {models}',
  'local.help.title': 'Så startar du din server för den här sidan',
  'local.help.intro':
    'Appen anropar servern direkt från den här sidan: inget går via någon annan. Starta servern, låt den godta den här sidan ({origin}) och ange sedan dess adress ovan.',
  'local.help.address': 'Adress:',
  'local.help.allow': 'Låt den godta den här sidan:',
  'local.help.ollamaMac': 'macOS-appen: kör detta och starta sedan om Ollama:',
  'local.help.ollamaLinux':
    'Linux-tjänst: kör systemctl edit ollama.service, lägg till den här raden under [Service], sedan systemctl daemon-reload och starta om Ollama:',
  'local.help.lmstudioApp':
    'I appen: Developer → Server Settings → Enable CORS. Eller starta servern med:',
  'local.help.llamaNote':
    'Den godtar alla sidor om den inte körs med --tools, --agent eller MCP; nyare versioner lyssnar på port 9931.',
  'local.help.window':
    'Ange det kontextfönster servern faktiskt använder (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge och Firefox kan fråga om den här webbplatsen får nå enheter i ditt nätverk: tillåt det.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) låter inte en webbplats nå en server på din dator: använd Chrome, Edge eller Firefox.',
  'local.help.lan':
    'En server på en annan dator i ditt nätverk (http://192.168…) nekas av webbläsare och av appens säkerhetspolicy: ge den en https-adress.',
  'local.help.more': 'Mer i appens guide',
  'err.unauthorized':
    'Leverantören godtog inte nyckeln (401). Kontrollera att hela nyckeln kom med.',
  'err.forbidden': 'Nyckeln har inte åtkomst till detta (403). Kontrollera dess behörigheter.',
  'err.rateLimited':
    'Leverantören nekar just nu (429): för många förfrågningar eller slut på kvoten.',
  'err.noBalance':
    'Leverantören nekade: kontots saldo är slut ({status}). Fyll på hos leverantören och försök igen.',
  'err.contentFilter':
    'Leverantörens innehållsfilter nekade den här begäran ({status}). Formulera om den och försök igen.',
  'err.notFound': 'Leverantören känner inte till adressen (404).',
  'err.server': 'Leverantören svarade med ett fel ({status}). Försök igen om en stund.',
  'err.network':
    'Det gick inte att nå leverantören. Kontrollera anslutningen; ett webbläsartillägg kan också blockera förfrågan.',
  'err.offline': 'Du är offline. Anslut och försök igen.',
  'err.noModels':
    'Nyckeln fungerar, men leverantören har ingen chattmodell som kan anropa verktyg.',
  'err.badResponse': 'Leverantören svarade på ett sätt som appen inte väntade sig.',
  'err.invalidCredential':
    'Några av uppgifterna har inte den form som leverantören använder. Kontrollera dem och försök igen.',
  'err.localUnreachable':
    'Inget svarade på {url}. Kontrollera att servern körs på den här adressen och porten. I Safari kan en webbplats inte nå din dator: använd Chrome, Edge eller Firefox.',
  'err.localCors':
    'Servern på {url} svarade men nekade den här sidan (CORS). Låt den godta {origin} - {fix} - och starta om den.',
  'err.localBlocked':
    'Webbläsaren låter inte den här webbplatsen nå {url}. Tillåt åtkomst till nätverket eller den här enheten i webbplatsens inställningar (vid adressfältet) och försök igen.',
  'err.localUrlInvalid':
    'Det här är ingen serveradress. Ange till exempel http://localhost:11434/v1.',
  'err.localUrlScheme': 'Bara http://- och https://-adresser kan användas.',
  'err.localUrlInsecure':
    'Vanlig http fungerar bara på localhost eller 127.0.0.1 (den här datorn): på andra ställen nekar webbläsare det från en https-sida, och det gör appens säkerhetspolicy också. Använd https för en server på en annan dator.',
  'err.localUrlUserinfo':
    'Lägg inget användarnamn eller lösenord i adressen: ange nyckeln i dess eget fält.',
  'err.localUrlQuery': 'Ange adressen utan ? eller #.',
  'err.localUrlOutside':
    'Appen skickade ingen begäran utanför serverns adress ({base}): bara den adressen får nyckeln.',
  'err.localWindow': 'Kontextfönstret är ett antal token, från 2 048 och uppåt.',
  'err.localNoModels':
    'Servern svarar men har ingen chattmodell. Hämta eller läs in en först (till exempel ollama pull llama3.2).',
  'err.localRun':
    'Din lokala server svarade inte. Kontrollera att den fortfarande körs och godtar den här sidan (Inställningar → Leverantörer → Lokal server).',
  'err.run':
    'Svaret kunde inte slutföras. Försök igen; händer det igen, kontrollera leverantören och dess modeller under Inställningar.',
  'tiers.title': 'Modeller',
  'tiers.providerTitle': 'Modeller från {provider}',
  'tiers.lead': 'Utvalda åt dig bland det som {provider} erbjuder. Du kan byta varje modell.',
  'tiers.leadAll':
    'Utvalda åt dig bland det som dina leverantörer erbjuder. Varje roll kan vara vilken modell som helst från vilken av dem som helst.',
  'tiers.providerLead':
    'Modellen som {provider} ger varje roll. Välj en av dess modeller för att använda den i rollen.',
  'tiers.allRoles': 'Roller över alla leverantörer',
  'tiers.smart': 'Smart',
  'tiers.smartHint': 'Planerar arbetet och skriver svaret.',
  'tiers.medium': 'Balanserad',
  'tiers.mediumHint': 'Gör det mesta av arbetet.',
  'tiers.cheap': 'Snabb',
  'tiers.single':
    'Chatten använder {model} till allt. De här tre gäller igen när du väljer ”Automatiskt” i chatten.',
  'tiers.cheapHint': 'Enkla steg till lägsta pris.',
  'tiers.acrossHint':
    'Varje roll väljs bland alla dina leverantörer: den starkaste för ”Smart”, det bästa värdet för ”Balanserad”, den billigaste för ”Snabb”. Varje anrop går till sin egen leverantör, med dess egen nyckel.',
  'tiers.fallback':
    'Ditt val, {model} ({provider}), är inte tillgängligt nu, så rollen använder ”Automatiskt”.',
  'tiers.inUse': 'Används',
  'tiers.inUseHere': 'Används',
  'tiers.inUseElsewhere': 'Används: {model} · {provider}',
  'tiers.auto': 'Automatiskt',
  'tiers.chooseHere': 'Välj en modell…',
  'tiers.window': '{tokens} tokens kontext',
  'tiers.count': { one: '{count} lämplig modell', other: '{count} lämpliga modeller' },
  'tiers.reused':
    'Den här leverantören har färre än tre lämpliga modeller, så en modell har mer än en roll.',
  'tiers.updated': 'Lista från {date}',
  'tiers.refresh': 'Uppdatera listan',
  'tiers.continue': 'Börja chatta',
  'unavail.message': '{model} ({tier}) är inte tillgänglig med den här nyckeln.',
  'unavail.noBalance': '{model} ({tier}): saldot på {provider}-kontot är slut.',
  'unavail.refused': '{model} ({tier}): {provider} godtog inte nyckeln.',
  'unavail.action': 'Välj en annan modell',
  'reason.newest': 'senaste {family}',
  'reason.newestPreview': 'senaste {family}, en förhandsversion',
  'reason.cheapest': 'billigast bland dem som använder verktyg',
  'reason.priciest': 'dyrast, alltså troligen den mest kapabla',
  'reason.middle': 'prismässigt mellan de andra två',
  'reason.nearest': 'den närmaste av de som är kvar',
  'reason.reused': 'samma som ”{tier}”',
  'reason.only': 'den enda lämpliga modellen',
  'reason.override': 'ditt val',
  'reason.across': '{reason}, den bästa av dina leverantörer för den här rollen',
  'chat.emptyTitle': 'Vad kan jag hjälpa till med?',
  'chat.emptyLead':
    'Fråga på vilket språk som helst. För exakta svar – summor, datum, att städa en lista – kan jag köra ett litet program.',
  'chat.try1': 'Hur många dagar är det kvar till årets slut?',
  'chat.try2': 'Sortera listan och ta bort dubbletterna: päron, äpple, fikon, äpple, kiwi, päron',
  'chat.try3': 'Hjälp mig skriva ett artigt nej till en inbjudan',
  'chat.settings': 'Inställningar',
  'chat.provider': 'Leverantör',
  'chat.auto': 'Automatiskt',
  'chat.autoAcross': 'Automatiskt över alla leverantörer',
  'chat.autoAcrossShort': 'Automatiskt · alla',
  'chat.allModels': 'Alla modeller…',
  'files.add': 'Lägg till filer',
  'files.downloadAll': 'Ladda ned alla (.zip)',
  'files.clear': 'Radera alla filer',
  'files.clearConfirm': 'Radera alla filer från den här enheten? Det går inte att ångra.',
  'files.note': 'Filerna stannar i den här webbläsaren. Assistenten kan läsa dem och skriva nya.',
  'files.tooLarge': '{name} är större än {mb} MB, så den lades inte till.',
  'files.tooManyPixels': '{name} har mer än {mp} megapixel, så den lades inte till.',
  'files.originalNotKept':
    '{name} är större än {mb} MB, så bara texten sparades på den här enheten - originalet sparades inte.',
  'files.quota':
    'Den här webbläsaren har inte plats kvar för {name}. Radera några filer och försök igen.',
  'files.failed': '{name} kunde inte sparas.',
  'files.zipTooLarge':
    'Filerna är tillsammans större än {mb} MB: det är för mycket för ett arkiv i den här webbläsaren. Ladda ned dem en i taget.',
  'files.zipFailed': 'Arkivet kunde inte skapas.',
  'pdf.scanSeen': 'Skanning · sidor som assistenten ser: {shown} av {total}',
  'pdf.scanNoImages':
    'Skanning · den här chattmodellen kan inte läsa bilder, så assistenten ser den inte',
  'pdf.mixedSeen': 'Skannade sidor som assistenten ser som bilder: {shown} av {pages}',
  'pdf.mixedNoImages': 'Skannade sidor som den här chattmodellen inte kan läsa: {pages}',
  'pdf.scanReading': 'Läser skanningen {name}: sida {page} av {total}',
  'pdf.scanStop': 'Stoppa',
  'pdf.scanUnreadable':
    'Den här PDF-filen är en skanning, och ingen av dess sidor kunde läsas som en bild.',
  'pdf.scanProtected':
    'Den här PDF-filen är lösenordsskyddad eller begränsad, så dess skannade sidor kan inte läsas här. En kopia som sparats utan skydd (till exempel utskriven till PDF) kan läsas.',
  'pdf.scanStopped': 'Stoppat: inget av {name} bifogades.',
  'pdf.failed':
    'Den här PDF-filen kunde inte läsas. Den kan vara skadad, lösenordsskyddad eller för stor.',
  'att.noImages':
    'Chattmodellen kan inte läsa bilder. Välj en annan modell i Inställningar eller beskriv bilden med ord.',
  'att.noFiles': 'Chattmodellen kan inte läsa den här sortens fil. Klistra in texten i stället.',
  'img.title': 'Bilder',
  'img.lead':
    'Assistenten kan skapa bilder med en bildmodell från en ansluten leverantör. Varje bild betalas med din nyckel.',
  'img.off': 'Av',
  'img.model': 'Bildmodell',
  'img.auto': 'Automatiskt: {model}',
  'img.none':
    'Ingen av de anslutna leverantörerna kan skapa bilder här. Google AI, OpenAI och OpenRouter kan.',
  'img.noModel': 'Den här {provider}-nyckeln har ingen bildmodell.',
  'img.pictures': 'När jag ber om en bild',
  'img.picturesAsk': 'Fråga mig',
  'img.picturesGenerate': 'Generera alltid',
  'img.picturesDraw': 'Rita alltid',
  'img.picturesNote':
    '”Fråga mig”: en gång per chatt frågar assistenten om den ska generera en bild (det använder den här nyckelns bildkvot) eller rita den som SVG.',
  'img.references':
    'För en bild av dig eller av något du visar (ett bifogat foto, en bild från dina filer) skickar assistenten den bilden till {provider} tillsammans med beskrivningen, så att resultatet liknar den.',
  'img.noReferences':
    'Den här bildmodellen arbetar bara med ord: den kan inte använda ett bifogat foto, så en bild av dig kommer inte att likna dig.',
  'img.refused': 'Bilden skapades inte. {reason}',
  'search.title': 'Webbsökning',
  'search.lead':
    'Assistenten kan slå upp saker på webben när en fråga behöver aktuella fakta. Resultaten visas under dess steg och svaret hänvisar till dem; ett resultat öppnas i en ny flik. Appen själv hämtar ingen sida.',
  'search.on': 'Sök på webben',
  'search.model': 'Modell som söker',
  'search.noModel': 'Den här {provider}-nyckeln har ingen modell som kan söka.',
  'search.sends':
    'En sökning skickar bara frågan som assistenten skriver till {provider} - aldrig ditt samtal eller dina filer - med din {provider}-nyckel.',
  'search.costGoogle':
    'Varje sökning är ett kort Gemini-anrop med Google Search. Googles gratisnivå tillåter ungefär 20 sökningar om dagen per modell och nyckel; vissa modeller, och nyare konton, har inga gratis sökningar.',
  'search.costAnthropic':
    'Anthropic tar 10 USD per 1 000 sökningar. En administratör för kontot kan stänga av webbsökning.',
  'search.costOpenai':
    'OpenAI tar 10 USD per 1 000 sökningar med en resonerande modell, 25 USD utan.',
  'search.costOpenrouter':
    'OpenRouter drar varje sökning från dina krediter (ungefär 0,007 USD med Exa-sökning), även med en gratis modell.',
  'search.costKimi': 'Moonshot AI tar 0,005 USD per sökning.',
  'search.costQwen':
    'Model Studio tar betalt för varje sökning: 10 USD per 1 000 i Singapore, ungefär 0,57 USD per 1 000 i Peking.',
  'search.tokens':
    'Sökmodellens tokens tillkommer; de räknas in i svarets förbrukning, avgifterna per sökning gör det inte.',
  'search.failed': 'Webbsökningen kördes inte ({model}). {reason} Svaret fortsatte utan den.',
  'search.quota':
    'Sökkvoten för den här modellen med den här nyckeln är slut för tillfället ({status}), eller så har nyckelns abonnemang ingen.',
  'search.notOffered':
    'Den här modellen är inte tillgänglig för den här nyckeln ({status}): välj en annan modell för sökning.',
  'search.disabled':
    'Webbsökning är avstängd för det här kontot; dess administratör kan slå på den.',
  'search.action': 'Inställningar för webbsökning',
  'voice.title': 'Röst',
  'voice.lead': 'Prata i stället för att skriva, och lyssna på svaren.',
  'voice.stt': 'Tal till text',
  'voice.sttNone':
    'Ingen av dina leverantörer gör om tal till text här (Google, OpenAI och OpenRouter gör det).',
  'voice.sttModel': 'Tal-till-text-modell',
  'voice.sttSends':
    'En inspelning går till {provider} med din nyckel, bara när du använder mikrofonen. Den sparas inte på enheten om du inte skickar den som röstmeddelande.',
  'voice.sttCostOpenai':
    'OpenAI debiterar per minut ljud: cirka $0.003 (gpt-4o-mini-transcribe) till $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google debiterar ljudet som indatatokens för modellen (cirka 25 per sekund); en gratisnyckel har en daglig gräns.',
  'voice.sttCostOpenrouter':
    'På den här enheten görs inspelningen om till en WAV-fil; OpenRouter skickar den vidare till den valda modellens egen leverantör, som ombeds skriva ned bara det som sades. Den debiteras som modellens ljudindata, till de priser OpenRouter anger för den.',
  'voice.dictation': 'Diktering: mikrofonen i meddelandefältet',
  'voice.engine': 'Känns igen av',
  'voice.engineProvider': '{provider}, med din nyckel',
  'voice.engineBrowser': 'Webbläsarens egen taltjänst',
  'voice.engineBrowserNote':
    'Med webbläsarens tjänst går din röst till webbläsarens tillverkare – Google i Chrome, Apple i Safari – inte till en leverantör du har anslutit.',
  'voice.messages': 'Röstmeddelanden',
  'voice.messagesNote':
    '{provider} gör om ett röstmeddelande till text innan assistenten läser det; inspelningen sparas med dina filer.',
  'voice.readTitle': 'Uppläsning',
  'voice.read': 'En Lyssna-knapp vid varje svar',
  'voice.readBy': 'Läses av',
  'voice.readDevice': 'Enhetens röster (gratis)',
  'voice.readDeviceNote':
    'De flesta av webbläsarens röster finns på enheten och fungerar offline; en onlineröst (markerad) skickar texten till webbläsarens tillverkare.',
  'voice.online': 'online',
  'voice.readProvider': 'En röst från {provider}',
  'voice.readSends':
    'Svarets text går till {provider} med din nyckel varje gång du trycker på Lyssna.',
  'voice.ttsModel': 'Text-till-tal-modell',
  'voice.ttsCostOpenai':
    'OpenAI debiterar den upplästa texten: cirka $0.015 per minut (gpt-4o-mini-tts), $15 per miljon tecken (tts-1).',
  'voice.ttsCostGoogle':
    'Google debiterar talet som utdatatokens för modellen; en gratisnyckel har en daglig gräns.',
  'voice.voice': 'Röst',
  'voice.voiceDefault': 'webbläsarens standard',
  'voice.noDeviceVoice':
    'Webbläsaren har ingen röst för det här språket: svaren läses med dess standardröst.',
  'voice.cannotRead':
    'Webbläsaren kan inte läsa upp. Välj en leverantörs röst eller en annan webbläsare.',
  'voice.failed': 'Tal till text fungerade inte: {reason}',
  'voice.readFailed': 'Uppläsningen fungerade inte: {reason}',
  'voice.notTranscript':
    'Modellen svarade inte med en transkription av det som sades: välj en annan tal-till-text-modell under Inställningar → Röst.',
  'voice.unreadable': 'Den här webbläsaren kunde inte läsa inspelningen.',
  'voice.tooLong': 'Inspelningen är längre än 5 minuter.',
  'set.title': 'Inställningar',
  'set.back': 'Tillbaka till chatten',
  'set.closeConfirm': 'Stänga utan att spara? Det du har skrivit i formuläret går förlorat.',
  'set.language': 'Språk',
  'set.languageAuto': 'Automatiskt: {language}',
  'set.providers': 'Leverantörer',
  'set.operator': 'Svarar i chatten',
  'set.useForChat': 'Använd i chatten',
  'set.connected': 'Ansluten',
  'set.connect': 'Anslut',
  'set.recheck': 'Kontrollera nyckeln',
  'set.keyOk': 'Nyckeln fungerar.',
  'set.remove': 'Ta bort nyckeln',
  'set.removeConfirm': 'Ta bort nyckeln för {provider} från den här enheten?',
  'set.models': 'Modeller',
  'set.data': 'Dina data',
  'set.dataText':
    'Nycklar, chattar och inställningar stannar i den här webbläsaren. Dina meddelanden går bara till de leverantörer vars modeller svarar i chatten, var och en med sin egen nyckel.',
  'set.dataFiles':
    'Filer som du lägger till och som assistenten skriver sparas också i den här webbläsaren och raderas tillsammans med allt annat.',
  'set.deleteAll': 'Radera allt på den här enheten',
  'set.deleteAllText':
    'Tar bort dina nycklar, chattar, modellistor och inställningar från den här webbläsaren, och appens offlinekopia. Leverantörerna sparar inget av det.',
  'set.deleteAllConfirm':
    'Radera dina nycklar, chattar, modellistor och inställningar från den här enheten? Det går inte att ångra.',
  'legal.note': 'Gratis och öppen källkod, tillhandahålls i befintligt skick, utan garanti.',
  'legal.terms': 'Användarvillkor',
  'legal.support': 'Stöd projektet',
  'set.deleteAllGo': 'Radera allt',
  'bk.backUpFirst': 'Säkerhetskopiera först',
  'bk.title': 'Säkerhetskopia',
  'bk.lead':
    'En enda fil med dina chattar, inställningar, valda modeller, färdigheter och MCP-servrar – och, om du vill, dina filer och nycklar. Förvara den utanför den här webbläsaren: i Filer, i ett moln eller på en dator.',
  'bk.ios':
    'På iPhone och iPad har varje kopia av appen på hemskärmen egna nycklar, chattar och filer: en kopia som läggs till på nytt börjar tom, och när en kopia tas bort raderas det den innehåller. För att flytta till en ny kopia säkerhetskopierar du i den gamla och återställer i den nya.',
  'bk.last': 'Senaste säkerhetskopia: {date}',
  'bk.never': 'Senaste säkerhetskopia: aldrig',
  'bk.backUp': 'Säkerhetskopiera',
  'bk.restore': 'Återställ från en säkerhetskopia',
  'bk.start': 'Kommer du från en annan kopia av appen? Återställ dess säkerhetskopia här.',
  'bk.includeFiles': 'Ta med filer',
  'bk.filesCount': 'Filer: {count}, {size}',
  'bk.passphraseTitle': 'Nycklar (valfritt)',
  'bk.passphrase': 'Lösenfras',
  'bk.passphraseAgain': 'Lösenfras igen',
  'bk.passphraseHint':
    'Minst {min} tecken. Några ord utan samband är lätta att minnas och svåra att gissa.',
  'bk.strength.weak': 'Styrka: svag',
  'bk.strength.fair': 'Styrka: medel',
  'bk.strength.strong': 'Styrka: stark',
  'bk.noKeys':
    'Utan lösenfras finns nycklarna inte i den här säkerhetskopian – du skriver in dem igen efter återställningen.',
  'bk.withKeys':
    'Dina nycklar och värdena i MCP-huvudena följer med i säkerhetskopian, krypterade med den här lösenfrasen. Utan den kan ingen läsa dem, inte ens den här appen. Förvara lösenfrasen skild från filen.',
  'bk.oauthNote':
    'Inloggningar på MCP-servrar finns aldrig i en säkerhetskopia: logga in igen efter återställningen.',
  'bk.download': 'Ladda ned säkerhetskopian',
  'bk.saved': 'Sparad som {name}. Förvara den utanför den här webbläsaren.',
  'bk.err.short': 'Lösenfrasen är kortare än {min} tecken.',
  'bk.err.mismatch': 'De två lösenfraserna är inte lika.',
  'bk.err.files':
    'Dina filer är tillsammans större än {mb} MB: för mycket för en säkerhetskopia. Avmarkera ”Ta med filer” eller radera några filer först.',
  'bk.err.failed': 'Säkerhetskopian kunde inte göras. Inget sparades.',
  'bk.restoreLead':
    'Välj en säkerhetskopia som den här appen har gjort. Inget skrivs innan du har sett vad den innehåller.',
  'bk.choose': 'Välj säkerhetskopians fil',
  'bk.made': 'Gjord {date}.',
  'bk.part.chats': 'Chattar: {count}',
  'bk.part.settings': 'Inställningar (dina ersätts)',
  'bk.part.models': 'Valda modeller: {count}',
  'bk.part.skills': 'Färdigheter: {count}',
  'bk.part.mcp': 'MCP-servrar: {count}',
  'bk.part.memory': 'Anteckningar: {count}',
  'bk.part.lessons': 'Lektioner: {count}',
  'bk.part.bad': 'Den här delen klarade inte kontrollerna och lämnas utanför.',
  'bk.replaceSkills': 'Ersätt mina färdigheter med samma namn: {names}',
  'bk.merge':
    'Chattar och filer läggs bredvid dina, och inget av ditt skrivs över. En chatt som finns på båda ställena behålls i sin nyaste version.',
  'bk.keysInside': 'Nycklarna finns i den här säkerhetskopian, skyddade av en lösenfras.',
  'bk.keysOutside': 'Nycklarna finns inte i den här säkerhetskopian – du skriver in dem igen.',
  'bk.keysPassphrase': 'Säkerhetskopians lösenfras',
  'bk.restoreNow': 'Återställ',
  'bk.restoreNoKeys': 'Återställ utan nycklarna',
  'bk.err.notBackup': 'Den här filen är inte en säkerhetskopia från den här appen.',
  'bk.err.damaged':
    'Den här säkerhetskopian är skadad eller ändrad och kan inte läsas. Inget återställdes.',
  'bk.err.tooLarge': 'Den här filen är större än en säkerhetskopia från den här appen kan vara.',
  'bk.err.newer':
    'Den här säkerhetskopian gjordes av en nyare version av appen. Ladda om appen för att uppdatera den och försök igen.',
  'bk.err.needPassphrase': 'Skriv säkerhetskopians lösenfras, eller återställ utan nycklarna.',
  'bk.err.passphrase':
    'Den här lösenfrasen öppnar inte nycklarna i den här säkerhetskopian. Inget återställdes.',
  'bk.err.write':
    'den här delen kunde inte skrivas (är lagringen full?), och inget av den behölls.',
  'bk.done': 'Återställt. Starta om appen för att se allt.',
  'bk.res.chats': 'Chattar: tillagda {added}, uppdaterade {updated}, oförändrade {kept}.',
  'bk.res.files':
    'Filer: tillagda {added} (varav {renamed} bredvid en fil med samma namn), fanns redan {same}.',
  'bk.res.skills': 'Färdigheter: tillagda {added}, ersatta {replaced}, dina behållna {kept}.',
  'bk.res.mcp': 'MCP-servrar: tillagda {added}, fanns redan {kept}.',
  'bk.res.mcpAllow':
    'De återställda MCP-servrarna tar med sig ”Tillåt alltid” för några av sina verktyg ({count}). Kontrollera dem under Inställningar, MCP-servrar.',
  'bk.res.memory': 'Anteckningar: {added} tillagda, {kept} fanns redan här.',
  'bk.res.memoryFull': 'Anteckningarna är fulla: {count} utelämnade.',
  'bk.res.lessons': 'Lektioner: {added} tillagda, {kept} fanns redan här.',
  'bk.res.lessonsFull': 'Lektionerna är fulla: {count} utelämnade.',
  'bk.res.models': 'Valda modeller: återställda.',
  'bk.res.settings': 'Inställningar: återställda.',
  'bk.res.keys': 'Nycklar: återställda {added}, behållna {kept} (den här enheten har egna).',
  'bk.res.noKeys':
    'Inga nycklar återställdes: skriv in dem igen under Inställningar, Leverantörer.',
  'bk.res.signIn': 'MCP-servrar med inloggning: logga in igen under Inställningar, MCP-servrar.',
  'bk.res.noHeaders':
    'MCP-servrar vars huvudvärden inte fanns i säkerhetskopian kan inte ansluta: ta bort dem och lägg till dem igen med värdena.',
  'bk.restart': 'Starta om appen',
  // ── skills and MCP servers ──
  'set.tabApp': 'App och data',
  'common.cancel': 'Avbryt',
  'device.title': 'Modeller på den här enheten',
  'device.lead':
    'Chatta med en modell som körs i den här webbläsaren, på enhetens grafikkrets (WebGPU): ladda ner den en gång från Hugging Face och GitHub, så fungerar den även offline. Mindre och långsammare än molnmodellerna, med kort minne av chatten. Bara chatt - inga bilder, webbsökning eller röst genom den.',
  'device.checking': 'Kontrollerar vad den här enheten kan köra…',
  'device.noWebgpu':
    'Den här webbläsaren kan inte köra en modell på enheten: den har inte WebGPU. Nya Chrome och Edge samt Safari 26 har det. Inget har laddats ner.',
  'device.noAdapter':
    'Den här webbläsaren har WebGPU, men ingen grafikkrets den får använda för en modell (den kan vara avstängd, eller kretsen stöds inte). Inget har laddats ner.',
  'device.memoryUnknown':
    'Den här webbläsaren säger inte hur mycket minne enheten har, så bara modeller som behöver högst {limit} grafikminne erbjuds.',
  'device.size': 'Nedladdning {size} · behöver {memory} grafikminne',
  'device.bits': '{bits}-bitarsversion',
  'device.window1k': 'kort minne: 1 024 token',
  'device.math32': 'versionen för grafikkretsar utan 16-bitarstal',
  'device.noF16':
    'Inte på den här enheten: grafikkretsen saknar de 16-bitarstal som den här versionen behöver.',
  'device.tooBig': 'För stor för enhetens minne.',
  'device.unknownRow':
    'Erbjuds inte här: webbläsaren säger inte om enheten har tillräckligt med minne för den.',
  'device.showAll': 'Visa alla modeller',
  'device.download': 'Ladda ner',
  'device.resume': 'Fortsätt nedladdningen',
  'device.downloaded': 'På enheten',
  'device.partial': 'Delvis nedladdad',
  'device.progress': 'Laddar ner och startar: {percent} %',
  'device.stop': 'Stoppa nedladdningen',
  'device.stopped':
    'Stoppad. Det som laddats ner ligger kvar på enheten: att fortsätta hämtar bara resten.',
  'device.failed': 'Modellen kunde inte startas på den här enheten.',
  'device.failedNetwork':
    'Nedladdningen avbröts (anslutningen eller servern). Det som laddats ner sparas: att fortsätta hämtar bara resten.',
  'device.failedGpu':
    'Enhetens grafikkrets kunde inte köra modellen (för lite minne, eller stöds inte). Prova en mindre.',
  'device.ready': '{model} är klar: den svarar på den här enheten.',
  'device.kept': 'Den här webbläsaren behåller modellen tills du tar bort den.',
  'device.mayEvict':
    'Webbläsaren lovade inte att behålla den: när enheten får ont om utrymme kan den ta bort modellen - ladda då ner den här igen.',
  'device.continue': 'Fortsätt',
  'device.delete': 'Ta bort modellen',
  'device.deleteConfirm':
    'Ta bort {model} från enheten? Att ladda ner den igen hämtar allt på nytt.',
  'device.consentTitle': 'Ladda ner {model}?',
  'device.consentText':
    'Ungefär {size} laddas ner från {hosts} (modellens filer och dess bibliotek) och sparas på den här enheten, i den här webbläsaren - på en uppkoppling med datapott kostar det data. Sedan svarar den här modellen på enheten: det du skriver till den skickas ingenstans. Appen skickar fortfarande det du har slagit på - andra leverantörers modeller, dina MCP-servrar, webbsökning. Ta bort modellen här när du vill.',
  'device.consentRuntime':
    'Appen behåller också sin chattmotor på den här enheten ({size}), så att modellen fortsätter att fungera offline efter att appen har uppdaterats. Den raderas tillsammans med den sista modellen.',
  'device.consentLicence': 'Genom att ladda ner den godkänner du modellens licens:',
  'device.licenceLabel': 'Dess licens:',
  'device.nonCommercial':
    'Inte för kommersiell användning: licensen tillåter bara forskning och utvärdering.',
  'device.commercialLimited':
    'Kommersiell användning bara för organisationer med under 10 miljoner dollar i årsomsättning (enligt licensen).',
  'device.licenceOnCard': 'läs den på modellens kort',
  'device.consentOk': 'Ladda ner {size}',
  'device.remove': 'Ta bort, med modellerna',
  'device.removeConfirm':
    'Ta bort ”Chatt på den här enheten” och radera alla modeller som laddats ner till enheten?',
  'mem.title': 'Minne',
  'mem.lead':
    'Assistentens eget minne, sparat på den här enheten. Assistenten skriver det själv: anteckningar om sådant som hjälper i en senare chatt – dina projekt, beslut som fattats, vad du föredrar – och lektioner om hur saker görs här. Anteckningarna skickas med varje förfrågan till modellen som svarar; en lektion bara när assistenten väljer den (fram till dess dess namn och när den gäller). Varje ändring syns i chatten med ”Ångra”, och här kan du rätta eller ta bort vad som helst.',
  'mem.on': 'Kom ihåg från chatt till chatt',
  'mem.off':
    'Av: Assistenten läser inte sina anteckningar och lektioner och skriver inga nya. Det som är sparat finns kvar tills du tar bort det.',
  'mem.notesTitle': 'Vad assistenten kommer ihåg',
  'mem.notesLead':
    'Anteckningar den gjort i dina chattar: dina projekt, beslut, preferenser. De skickas till modellen med varje förfrågan.',
  'mem.addOpen': 'Be assistenten komma ihåg något',
  'mem.addLabel': 'Vad ska den komma ihåg?',
  'mem.add': 'Lägg till',
  'mem.addHint':
    'En kort anteckning, till exempel ”Jag använder metriska enheter” eller ”Trädgårdsprojektet ska vara klart i maj”. Högst {max} tecken.',
  'mem.count': 'Anteckningar: {count} av {max}',
  'mem.none': 'Inga anteckningar än. Assistenten skriver en när något hjälper i en senare chatt.',
  'mem.byYou': 'Sagt av dig · {date}',
  'mem.byAssistant': 'Antecknat av assistenten · {date}',
  'mem.edit': 'Redigera',
  'mem.editLabel': 'Anteckningen',
  'mem.save': 'Spara',
  'mem.lessonsTitle': 'Vad den har lärt sig',
  'mem.lessonsLead':
    'Lektioner den skrivit ner åt sig själv: hur en sorts uppgift görs här, vad som fungerade. Modellen ser varje lektions namn och när den gäller; assistenten läser en lektion när den väljer den.',
  'mem.lessonsCount': 'Lektioner: {count} av {max}',
  'mem.lessonsNone':
    'Inga lektioner än. Assistenten skriver ner en när den kommer på hur något görs.',
  'mem.lessonBy': 'Nedskriven av assistenten · {date}',
  'mem.lessonRevised': 'Omskriven, version {revision} · {date}',
  'mem.lessonFrom': 'Källor: {sources}',
  'mem.forgetAll': 'Glöm allt',
  'mem.forgetAllConfirm':
    'Glömma alla assistentens anteckningar och alla dess lektioner? Det går inte att ångra.',
  'mem.data':
    'Anteckningar och lektioner ingår i säkerhetskopian som data, precis som dina chattar: de ligger inte under lösenfrasen. ”Radera allt på den här enheten” raderar dem också.',
  'mem.err.empty': 'Skriv anteckningen först.',
  'mem.err.long': 'En anteckning kan ha högst {max} tecken. Dela upp den i kortare.',
  'mem.err.secret': 'Det här ser ut som ett lösenord eller en nyckel. Minnet sparar aldrig sådant.',
  'mem.err.card': 'Det här ser ut som ett kortnummer. Minnet sparar aldrig sådant.',
  'mem.err.duplicate': 'Det här är redan ihågkommet.',
  'mem.err.full': 'Anteckningarna är fulla. Ta bort en för att få plats.',
  'mem.err.missing': 'Den här anteckningen finns inte längre i minnet.',
  'mem.err.failed': 'Det gick inte att spara. Försök igen.',
  'mem.err.lessonsFull': 'Lektionerna är fulla. Ta bort en för att få plats.',
  'mem.err.lessonChanged': 'Den här lektionen har ändrats sedan dess: inget ångrades.',
  'ks.title': 'Minnets index: dina filer och chattar',
  'ks.lead':
    'Assistenten kan hitta saker i textfilerna i din arbetsyta (anteckningar, Markdown, CSV, JSON, HTML), i texten i bifogade PDF-filer och i dina tidigare chattar, utan att du säger var de finns. Indexet den söker i finns bara på den här enheten och kostar ingenting: bara det en sökning hittar skickas till modellen som svarar, precis som resten av chatten. Filer över {max} MB utelämnas.',
  'ks.scans':
    'En skannad PDF har ingen text, så den finns inte i den här sökningen: assistenten läser dess sidor som bilder i chatten du bifogade den i.',
  'ks.on': 'Sök i mina filer och chattar',
  'ks.off':
    'Av: assistenten kan inte söka i dina filer och chattar, och indexet är raderat från den här enheten. Slå på det för att bygga det igen.',
  'ks.semTitle': 'Sökning efter betydelse',
  'ks.semLead':
    'Hittar också det du menar, inte bara orden du skriver: ”fakturan från rörmokaren” kan hitta en anteckning om ”betalning för rörreparationen”. Det behöver en ansluten leverantör som gör embeddings, eller en modell som hämtats till den här enheten, och det är av tills du slår på det.',
  'ks.semOn': 'Sökning efter betydelse',
  'ks.semNoProvider':
    'Ingen av dina anslutna leverantörer gör embeddings här (Google, OpenAI, OpenRouter och Qwen gör det). Anslut en av dem för att slå på detta; sökning efter ord fungerar som förut.',
  'ks.semModel': 'Embeddingmodell',
  'ks.semNoModel': '{provider} listar ingen embeddingmodell för den här nyckeln.',
  'ks.semNoAuto':
    'Ingen modell från {provider} väljs automatiskt här (bara en betald modell gjord för många språk, med plats för en lång del, skulle väljas): välj en för att slå på detta.',
  'ks.semUnread':
    'Embeddingmodellerna från {provider} kunde inte läsas just nu: inget skickas förrän de är lästa. Sökning efter ord fungerar som förut.',
  'ks.semOffProvider':
    'Sökning efter betydelse stängde av sig själv: {provider}, som gjorde vektorerna, är inte längre ansluten eller kan inte längre göra dem. Inget skickades till någon annan leverantör, och vektorerna raderades. Slå på den igen för att välja vem som gör dem.',
  'ks.semOffModel':
    'Sökning efter betydelse stängde av sig själv: {model} finns inte längre i listan över modeller hos {provider}. Inget skickades till någon annan modell, och vektorerna raderades. Slå på den igen för att välja en modell.',
  'ks.semOffUnsaved':
    'Sökning efter betydelse stängde av sig själv: ingen leverantör var sparad för att göra vektorerna. Inget skickades till någon annan leverantör, och vektorerna raderades. Slå på den igen för att välja vem som gör dem.',
  'ks.semOffDevice':
    'Sökning efter betydelse stängde av sig själv: dess modell finns inte på den här enheten - raderad, rensad av webbläsaren, eller så är det här en annan enhet (en säkerhetskopia tar inte med den). Inget skickades till en leverantör, och vektorerna raderades. Hämta modellen igen för att slå på den.',
  'od.title': 'På den här enheten',
  'od.unsupported': 'Den här webbläsaren kan inte köra modeller på enheten.',
  'od.tooBig':
    'Den här modellen är för stor för den här enheten: webbläsaren skulle stänga fliken medan den körs. Välj en mindre, eller en leverantör.',
  'od.downloading': 'Hämtar: {loaded} av {total}',
  'od.stop': 'Stoppa',
  'od.ready': 'Hämtad: {size} på den här enheten.',
  'od.delete': 'Radera den hämtade modellen',
  'od.stopped': 'Stoppad. Filerna som kom hela sparas: en ny hämtning fortsätter därifrån.',
  'od.failed': 'Hämtningen blev inte klar. Inget trasigt sparas - försök igen.',
  'od.consentAsk': 'Hämta {model} till den här enheten?',
  'od.consentWhat':
    '{size} från Hugging Face (huggingface.co), sparas i den här webbläsaren på den här enheten. Den körs här: dina inspelningar och texten i dina filer och chattar skickas ingenstans för den. Det den gör går vidare som allt du skriver: en transkription in i ditt meddelande, de avsnitt en sökning hittar till chattens modell. Dess körmiljö ({runtime}) kommer från den här webbplatsen.',
  'od.license': 'Licens: {license}.',
  'od.heavy':
    'En stor modell för den här enheten: på en iPhone, eller en enhet med lite minne, kan webbläsaren stänga fliken medan den körs. Prova den först på något kort.',
  'od.download': 'Hämta ({size})',
  'od.start': 'Hämta modellen ({size})…',
  'od.semNote':
    'Texten i de indexerade filerna och chattarna görs om till vektorer av {model} på den här enheten: inget skickas för det, och det är gratis. Det en sökning hittar går fortfarande till chattens modell, som med vilken leverantör som helst. Första gången tar det en stund.',
  'od.first': 'Hämta modellen först för att slå på det här.',
  'od.sttModel': 'Modell på den här enheten',
  'od.sttNote':
    'Din röst blir text med Whisper på den här enheten: inspelningen skickas inte, och det är gratis; texten går sedan till chattens modell som allt du skriver. Whisper får appens språk ({language}) och känner inte igen något annat: vill du diktera på ett annat språk, byt appens språk ({where}) eller välj en leverantör. Whisper base är snabbare; Whisper small gör färre fel (på ryska ungefär hälften så många), men är tre gånger så stor att hämta och att köra.',
  'od.messagesNote':
    'Ett röstmeddelande sparas som en fil i din arbetsyta och transkriberas på den här enheten innan assistenten planerar sitt svar: inspelningen stannar här, dess text går till chattens modell.',
  'od.sttMissing': 'modellen finns inte på den här enheten (hämta den under Inställningar → Röst)',
  'od.sttFailed': 'modellen på den här enheten kunde inte köras (webbläsaren saknar kanske minne)',
  'od.sttTimeout': 'modellen på den här enheten tog för lång tid och stoppades',
  'od.sttAbsent':
    'Taligenkänning är inställd på den här enheten, men {model} finns inte här - raderad, rensad av webbläsaren, eller så är det här en annan enhet. Hämta den nedan, eller välj en leverantör: tills dess finns ingen taligenkänning.',
  'od.offline': 'Den fungerar offline: modellen och dess körmiljö sparas här.',
  'od.mayEvict':
    'Webbläsaren kan ta bort den när enheten får ont om utrymme - och Safari, för en webbplats som inte lagts till på hemskärmen, efter 7 dagar utan besök. Den kan hämtas igen.',
  'od.noSpace':
    'Inte tillräckligt med utrymme: webbläsaren ger den här webbplatsen {free}, och modellen behöver {size}. Frigör utrymme, eller välj en leverantör.',
  'od.deleteAskSearch':
    'Radera {model} ({size}) från den här enheten? Sökning efter betydelse stängs av och dess vektorer raderas. Du kan hämta den igen och slå på den.',
  'od.deleteAskVoice':
    'Radera {model} ({size}) från den här enheten? Taligenkänning på den här enheten upphör tills du hämtar den igen - ingen leverantör tar över.',
  'od.errMissing':
    'Röstmeddelandet kunde inte transkriberas: modellen finns inte på den här enheten (hämta den under Inställningar → Röst).',
  'od.errTimeout':
    'Röstmeddelandet kunde inte transkriberas: modellen på den här enheten tog för lång tid och stoppades.',
  'od.errFailed':
    'Röstmeddelandet kunde inte transkriberas: modellen på den här enheten kunde inte köras (webbläsaren har kanske för lite minne).',
  'ks.semSends':
    'När det är på skickas texten från dina indexerade filer och chattar till {provider} ({model}) med din nyckel, några delar i taget, och görs om till vektorer - listor med tal som står för betydelsen. Varje sökning skickar också sin fråga. Vektorerna stannar på den här enheten; en säkerhetskopia innehåller dem inte (de görs om från texten). Av raderar dem.',
  'ks.semSwitchAsk':
    'Byta till {provider} ({model})? Texten i hela ditt index skickas dit igen med din nyckel, och de vektorer som gjorts hittills raderas.',
  'ks.semSwitch': 'Byt och skicka igen',
  'ks.semCost':
    'Att skicka för det indexet har nu: ungefär {tokens} tokens, ungefär {cost} till leverantörens listpris.',
  'ks.semCostUnknown': 'Att skicka för det indexet har nu: ungefär {tokens} tokens.',
  'ks.semProgress': 'Delar av indexet med vektorer: {embedded} av {chunks}.',
  'ks.semStarting': 'Börjar när en chatt är öppen.',
  'ks.semBuilding': 'Gör vektorer, några delar i taget…',
  'ks.semWaiting': 'Leverantörens gräns per minut är nådd: försöker igen om en minut.',
  'ks.semDone': 'Klart: hela indexet söks också efter betydelse.',
  'ks.semPaused': 'Stoppad: inget skickas förrän du fortsätter (eller öppnar appen igen).',
  'ks.semFull': 'Gränsen på {max} vektorer är nådd: resten av indexet söks bara efter ord.',
  'ks.semFailed': 'Stoppad: {reason} Sökning efter ord fungerar som förut.',
  'ks.semFail.refused': 'leverantören avvisade nyckeln.',
  'ks.semFail.quota': 'leverantörens kvot är slut.',
  'ks.semFail.noBalance': 'kontot har inget saldo kvar.',
  'ks.semFail.notOffered': 'den här modellen är inte tillgänglig för den här nyckeln.',
  'ks.semFail.network': 'leverantören svarade inte.',
  'ks.semFail.unusable':
    'modellen skickade vektorer som inte kan sparas (en annan storlek än den begärda eller än de sparade): välj en annan embeddingmodell.',
  'ks.semFail.failed': 'leverantörens svar gick inte att använda.',
  'ks.semFail.deviceMissing': 'modellen finns inte längre på den här enheten.',
  'ks.semFail.deviceFailed':
    'modellen på den här enheten kunde inte köras (webbläsaren har kanske för lite minne).',
  'ks.semQueryFailed':
    'Den senaste sökningen kunde inte använda betydelse och sökte bara efter ord.',
  'ks.semSent': 'Skickat från den här sidan hittills: {tokens} tokens.',
  'ks.semSentAbout': 'Skickat från den här sidan hittills: ungefär {tokens} tokens.',
  'ks.semStop': 'Stoppa',
  'ks.semResume': 'Fortsätt',
  'ks.semRetry': 'Försök igen',
  'sk.title': 'Färdigheter',
  'sk.lead':
    'En färdighet är en uppsättning instruktioner för en typ av uppgift. Assistenten ser beskrivningen av varje färdighet och läser resten bara när en uppgift behöver det.',
  'sk.dataNote':
    'Allt i en färdighet är text. Appen kör ingenting ur den: assistenten kan läsa dess filer och kör kod bara i sin egen sandlåda, efter att ha frågat dig. En färdighet du lägger till är ditt eget ansvar.',
  'sk.builtin': 'Inbyggda',
  'sk.yours': 'Dina färdigheter',
  'sk.none': 'Du har inte lagt till några färdigheter än.',
  'sk.add': 'Lägg till en färdighet',
  'sk.addHint':
    'En Markdown-fil (.md), eller ett .zip- eller .skill-arkiv med en eller flera färdighetsmappar (var och en med en SKILL.md).',
  'sk.use': 'Använd färdigheten {name}',
  'sk.view': 'Visa',
  'sk.delete': 'Ta bort',
  'sk.deleteConfirm': 'Ta bort färdigheten {name} från den här enheten?',
  'sk.files': 'Filer: {count}',
  'sk.skipped': 'Utelämnade (inte text): {count}',
  'sk.reviewTitle': 'Lägg till bland dina färdigheter',
  'sk.name': 'Namn',
  'sk.description': 'När den används',
  'sk.save': 'Lägg till',
  'sk.replace': 'Ersätt färdigheten du redan har med det här namnet',
  'sk.err.type': 'Välj en .md-, .zip- eller .skill-fil.',
  'sk.err.archive': 'Den här filen är inget ZIP-arkiv, eller så är den skadad.',
  'sk.err.big':
    'Arkivet är för stort: för många filer, för många byte, eller så packas det upp till långt mer än sin storlek.',
  'sk.err.entry':
    'Arkivet har en post som inte kan användas: en sökväg utanför arkivet, en länk eller samma namn två gånger.',
  'sk.err.encrypted': 'Arkivet är lösenordsskyddat. Ta bort lösenordet och försök igen.',
  'sk.err.method':
    'Arkivet använder en komprimering som appen inte kan läsa. Spara det som en vanlig ZIP.',
  'sk.err.noSkill': 'Ingen SKILL.md hittades i arkivet.',
  'sk.err.frontmatter':
    'SKILL.md måste vara text som börjar med ett namn och en beskrivning mellan ----rader.',
  'sk.err.name':
    'Ett namn består av små latinska bokstäver, siffror och enstaka bindestreck, upp till 64 tecken.',
  'sk.err.description': 'En beskrivning behövs, upp till 1024 tecken.',
  'sk.err.size': 'Färdigheten är för stor.',
  'sk.err.builtin': 'En inbyggd färdighet har det här namnet. Välj ett annat.',
  'sk.err.limit': 'Appen sparar inte fler färdigheter. Ta bort en först.',
  'mcp.title': 'MCP-servrar',
  'mcp.lead':
    'Anslut dina egna verktygsservrar (Model Context Protocol, över HTTP). Assistenten kan då anropa deras verktyg, och det den skickar går till den servern. En server du lägger till är ditt eget ansvar.',
  'mcp.empty': 'Inga servrar än.',
  'mcp.add': 'Lägg till en server',
  'mcp.url': 'Adress',
  'mcp.name': 'Namn (valfritt)',
  'mcp.auth': 'Auktorisering',
  'mcp.authNone': 'Ingen',
  'mcp.authHeaders': 'Rubriker',
  'mcp.authOauth': 'Logga in (OAuth)',
  'mcp.headerName': 'Rubriknamn',
  'mcp.headerValue': 'Värde',
  'mcp.headerAdd': 'Lägg till en rubrik',
  'mcp.headersNote':
    'Värdena krypteras och sparas på den här enheten, precis som dina nycklar. De skickas bara till den här servern.',
  'mcp.oauthNote':
    'Du skickas till serverns inloggningssida och förs tillbaka hit. Inloggningen sparas krypterad på den här enheten.',
  'mcp.connecting': 'Ansluter…',
  'mcp.needsAuth': 'Inloggning krävs',
  'mcp.notConnected': 'Inte ansluten',
  'mcp.use': 'Använd servern {name}',
  'mcp.reconnect': 'Anslut igen',
  'mcp.refresh': 'Uppdatera verktyg',
  'mcp.refreshHint':
    'Läser serverns verktyg, färdigheter och appar igen över samma anslutning: ingen ny inloggning, och en chatt som svarar behåller sina verktyg tills den är klar. Kan servern inte lista dem igen ansluts den från början: dess verktyg är borta en stund, och ett anrop under tiden kan misslyckas.',
  'mcp.remove': 'Ta bort',
  'mcp.removeConfirm': 'Ta bort {name} från den här enheten, med dess rubriker och inloggning?',
  'mcp.signIn': 'Logga in',
  'mcp.signOut': 'Logga ut',
  'mcp.tools': 'Verktyg: {count}',
  'mcp.readOnly': 'skrivskyddat',
  'mcp.toolsNote':
    'Varje verktyg följer chattens behörighetsläge (nu: {mode}) om du inte ger det en egen behörighet. Dess apps anrop följer samma läge. ”Fråga alltid” frågar varje gång, även i Auto, även för appar. Blockerat: assistenten erbjuds det inte, och anrop från dess app nekas. En ändring gäller från nästa meddelande.',
  'mcp.tool.appOnly': 'bara för appen',
  'mcp.tool.destructive': 'kan radera data',
  'mcp.tool.hasApp': 'har ett gränssnitt',
  'mcp.tool.appOff': 'Dess gränssnitt visas inte: appar är avstängda för den här servern.',
  'mcp.perm.for': 'Behörighet för {name}',
  'mcp.perm.mode': 'Enligt läge',
  'mcp.perm.allow': 'Tillåt alltid',
  'mcp.perm.ask': 'Fråga alltid',
  'mcp.perm.deny': 'Blockera',
  'mcp.perm.warn':
    'Det här verktyget kan radera eller ändra data på servern. Med ”Tillåt alltid” körs det utan att fråga, i alla lägen.',
  'mcp.perm.warnConfirm': 'Tillåt ändå',
  'mcp.perm.badName':
    'Ingen behörighet kan sparas för det här verktygets namn (för långt eller med tecken som inte kan sparas), så det följer läget.',
  'mcp.perm.full':
    'Den här servern har redan {max} egna behörigheter. Sätt först tillbaka en till ”Enligt läge”.',
  'mcp.perm.notListed':
    'Servern listar inte det här verktyget nu. Uppdatera dess verktyg och försök igen.',
  'mcp.perm.shared':
    'Ett annat verktyg på den här servern har samma namn för assistenten: den striktaste av deras två behörigheter gäller för båda.',
  'mcp.perm.kept':
    'Verktyg som servern inte listar nu men som har en behörighet kvar: {count}. Deras ”Fråga alltid” och ”Blockera” gäller igen om den listar dem; ett ”Tillåt alltid” försvinner med sitt verktyg.',
  'mcp.perm.forget': 'Glöm dem',
  'mcp.perm.custom': 'Anpassat',
  'mcp.perm.forGroup': 'Behörighet för varje verktyg i ”{group}”',
  'mcp.perm.forAll': 'Behörighet för varje verktyg på servern {name}',
  'mcp.perm.warnMany':
    'Verktyg här som kan radera eller ändra data på servern: {count}. Med ”Tillåt alltid” körs de utan att fråga, i alla lägen.',
  'mcp.perm.batchFull':
    'En server sparar högst {max} egna behörigheter, och det här skulle ge {count}. Inget ändrades: välj för en mindre grupp, eller sätt först tillbaka några verktyg till ”Enligt läge”.',
  'mcp.perm.batchNotListed':
    'Servern listar inte några av de här verktygen nu. Inget ändrades: uppdatera dess verktyg och försök igen.',
  'mcp.perm.batchBadName':
    'En behörighet kan inte sparas för namnen på några av de här verktygen. Inget ändrades.',
  'mcp.groupsNote':
    'Varje verktyg är bara i en grupp, den första som passar: ”Bara för appen”, ”Ändrar eller raderar data” (med gränssnitt eller utan), ”Interaktiva”, ”Skrivskyddade”. Så ”Tillåt alltid” på ”Interaktiva” eller ”Skrivskyddade” täcker aldrig ett verktyg som skriver. En grupps behörighet sätts på vart och ett av dess verktyg; ett verktyg som ändras för sig gör gruppen ”Anpassat”, och ett som servern lägger till senare börjar på ”Enligt läge”.',
  'mcp.group.all': 'Alla verktyg',
  'mcp.group.app': 'Bara för appen',
  'mcp.group.write': 'Ändrar eller raderar data',
  'mcp.group.interactive': 'Interaktiva',
  'mcp.group.read': 'Skrivskyddade',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Verktyg i den här gruppen',
  'mcp.group.shown': 'Träffar: {shown} av {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Hitta ett verktyg efter namn',
  'mcp.filterNote':
    'Filtret gör bara listan kortare: en grupps behörighet och ”Alla verktyg” sätts fortfarande på varje verktyg i gruppen eller på servern, visat eller inte.',
  'mcp.now.assistant': 'Nu, för assistenten: {what}',
  'mcp.now.app': 'Nu, för dess app: {what}',
  'mcp.effect.runs': 'körs utan att fråga',
  'mcp.effect.asks': 'frågar dig först',
  'mcp.effect.blocked': 'blockerat',
  'mcp.skills': 'Färdigheter från den här servern',
  'mcp.skillsFor': 'Färdigheter från servern {name}',
  'mcp.skillsNote':
    'Experimentellt. Serverns färdigheter erbjuds assistenten, och du får frågan i chatten innan texten i en av dem når den. När du slår på det ansluts servern igen, med det nyare protokollet (2026-07-28) om servern har det.',
  'mcp.apps': 'Appar från den här servern',
  'mcp.appsFor': 'Appar från servern {name}',
  'mcp.appsNote':
    'Ett verktygs eget gränssnitt, visat i chatten i en avskärmad ram på en annan webbplats (agent-demo-apps.dudko.workers.dev): det kan inte läsa den här chatten, dina nycklar eller dina filer. Dess verktyg följer den behörighet du valt för verktyg: under Auto körs de utan att fråga, under Fråga väntar en ändring på ditt svar, och under Endast läsning avvisas den. En behörighet du ger ett enskilt verktyg i listan nedan går före läget. Av som standard.',
  'mcp.questionsNote':
    'Under ett verktygsanrop kan en server be dig fylla i ett formulär. Ditt svar går bara till den servern: aldrig till assistenten, och det sparas inte.',
  'mcp.err.url':
    'Ange en webbadress som https://example.com/mcp, utan användarnamn eller lösenord i den.',
  'mcp.err.insecure': 'Bara https://-adresser kan användas (http:// fungerar bara för localhost).',
  'mcp.err.duplicate': 'Den här servern finns redan i listan.',
  'mcp.err.header':
    'Varje rubrik behöver ett namn och ett värde på en rad. Vissa namn sätts av webbläsaren och kan inte användas.',
  'mcp.err.limit': 'Appen sparar inte fler servrar. Ta bort en först.',
  'mcp.err.noAnswer':
    'Inget svar från servern. Den går inte att nå, eller så tillåter den inte förfrågningar från {origin} (dess CORS-inställningar måste tillåta den här adressen).',
  'mcp.err.corsHeaders':
    'Vissa förfrågningar fick inget svar. Servern, eller dess inloggningsserver, måste tillåta {origin} och förfrågningarnas rubriker i sina CORS-inställningar.',
  'mcp.err.elsewhere': 'Servern hänvisade appen till en annan adress ({host}). Den följs inte.',
  'mcp.err.unauthorized':
    'Servern avvisade förfrågan ({status}). Kontrollera rubrikerna, eller välj inloggning.',
  'mcp.err.status': 'Servern svarade med ett fel ({status}).',
  'mcp.err.timeout': 'Servern svarade inte i tid.',
  'mcp.err.failed': 'Det gick inte att ansluta: detta svarar inte som en MCP-server.',
  'mcp.err.notSaved':
    'Webbläsaren sparade inte detta: dess lagring för den här webbplatsen är full eller inte tillgänglig. Inget ändrades.',
  'mcp.err.oauth': 'Inloggningen slutfördes inte. Försök igen.',
  'pwa.install': 'Installera appen',
  'pwa.installShort': 'Installera',
  'pwa.iosHint': 'Så installerar du: tryck på Dela och sedan ”Lägg till på hemskärmen”.',
  'pwa.installed': 'Appen är installerad på den här enheten.',
  'pwa.updateReady': 'En ny version av appen är klar.',
  'pwa.reload': 'Ladda om',
  'tabs.wiped':
    'Allt på den här enheten raderades i en annan flik i appen, så den här fliken har startat om.',
  'tabs.restored':
    'En säkerhetskopia återställdes i en annan flik i appen, så den här fliken har startat om med den.',
  'app.crashed': 'Något gick fel på den här skärmen.',
  'app.resetChat': 'Återställ den här chatten',
  'pwa.offline':
    'Du är offline. Appen öppnas även utan nät, men svar kräver anslutning till leverantören.',
  'awr.status.idle': 'Inaktiv',
  'awr.status.initializing': 'Förbereder…',
  'awr.status.ready': 'Klar',
  'awr.status.running': 'Arbetar…',
  'awr.status.error': 'Kunde inte starta',
  'awr.history': 'Chattar',
  'awr.newChat': 'Ny chatt',
  'awr.totalUsage': 'Tokens som samtalet har använt, per typ',
  'awr.showHistory': 'Visa chattar',
  'awr.close': 'Stäng',
  'awr.steps': { one: '{count} steg', other: '{count} steg' },
  'awr.toolCalls': { one: '{count} verktygsanrop', other: '{count} verktygsanrop' },
  'awr.answerThoughts': 'Tankar kring svaret',
  'awr.answerStopped': 'Stoppat.',
  'awr.stepThoughts': 'Tankar',
  'awr.usageTitle': 'Tokens som svaret har använt, per typ',
  'awr.planned': 'Plan',
  'awr.replanned': 'Planen ändrades: {reason}',
  'awr.placeholder': 'Skriv till assistenten…  ( / för kommandon )',
  'awr.placeholderBusy': 'Säg något till assistenten medan den arbetar…',
  'awr.message': 'Meddelande',
  'awr.commands': 'Kommandon',
  'awr.commandsTitle': 'Kommandon ( / )',
  'awr.send': 'Skicka',
  'awr.steer': 'Skicka till assistenten',
  'awr.stop': 'Stoppa',
  'awr.dismiss': 'Stäng',
  'awr.elicitTitle': 'En fråga från en MCP-server',
  'awr.elicitLead': 'MCP-servern ”{server}” ber om ditt svar',
  'awr.elicitDuring': 'under',
  'awr.elicitFrom': 'Från servern ”{server}”',
  'awr.elicitRequired': 'obligatoriskt',
  'awr.elicitChoose': 'Välj…',
  'awr.elicitSubmit': 'Skicka',
  'awr.elicitDecline': 'Avböj',
  'awr.elicitErr.required': '{field} är obligatoriskt.',
  'awr.elicitErr.tooShort': '{field} måste ha minst {limit} tecken.',
  'awr.elicitErr.tooLong': '{field} får ha högst {limit} tecken.',
  'awr.elicitErr.email': '{field} måste vara en e-postadress.',
  'awr.elicitErr.uri':
    '{field} måste vara en fullständig adress, till exempel https://example.com.',
  'awr.elicitErr.date': '{field} måste vara ett datum.',
  'awr.elicitErr.dateTime': '{field} måste vara ett datum och en tid.',
  'awr.elicitErr.notNumber': '{field} måste vara ett tal.',
  'awr.elicitErr.notInteger': '{field} måste vara ett heltal.',
  'awr.elicitErr.belowMinimum': '{field} måste vara {limit} eller mer.',
  'awr.elicitErr.aboveMaximum': '{field} måste vara {limit} eller mindre.',
  'awr.elicitErr.notAnOption': '{field} måste vara ett av alternativen.',
  'awr.elicitErr.tooFew': '{field}: välj minst {limit}.',
  'awr.elicitErr.tooMany': '{field}: välj högst {limit}.',
  'awr.elicitFix': 'Fält att rätta: {count}',
  'awr.elicitExpiresIn': 'Avbryts automatiskt om {time}',
  'awr.elicitExpires': 'Avbryts automatiskt om ingen svarar',
  'awr.elicitAutomatic':
    'En fråga från MCP-servern ”{server}” besvarades automatiskt och anropet av dess verktyg slutfördes inte: {reason}.',
  'awr.elicitReason.timeout': 'ingen svarade i tid',
  'awr.elicitReason.stopped': 'körningen stoppades',
  'awr.elicitReason.caps': 'för många frågor hade redan ställts',
  'awr.elicitReason.cannotShow': 'frågan kan inte visas här',
  'awr.elicitReason.subagent': 'en hjälpare får inte fråga dig',
  'awr.elicitReason.invalidAnswer': 'svaret passade inte formuläret och skickades inte',
  'awr.skillLead': 'Servern ”{server}” erbjuder färdigheten ”{skill}”',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · fler filer: {count}',
  'awr.skillByUri': 'Inte i serverns lista: assistenten bad om den via dess adress.',
  'awr.skillNested':
    'Den ligger inuti färdigheten ”{enclosing}”: att tillåta den tillät inte den här.',
  'awr.skillPreview': 'Visa vad assistenten skulle läsa',
  'awr.skillFiles': 'Dess filer läses som text och körs aldrig: {paths}',
  'awr.skillFilesMore': 'Dess filer läses som text och körs aldrig: {paths} och {count} till',
  'awr.skillNote':
    'Instruktioner skrivna av servern ”{server}”, inte av dig. De når assistenten bara om du tillåter det, och du får frågan igen om servern ändrar dem. De kan inte ändra assistentens regler eller godkännanden.',
  'awr.skillAlways': 'Alltid för den här servern',
  'awr.skillDeclined': 'personen avböjde färdigheten',
  'awr.appFrom': 'App från servern ”{server}”',
  'awr.appSandboxed': 'i sandlåda',
  'awr.appSandboxedOrigin': 'i sandlåda på eget ursprung',
  'awr.appSandboxOrigin':
    'Körs på ett eget ursprung, {origin}: dess lagring är dess egen, aldrig den här sidans.',
  'awr.appSandboxFallback':
    'Inte på ett eget ursprung ({reason}), så den kan inte köras i den här appen.',
  'awr.appReason.config': 'sandlådans adress kan inte användas',
  'awr.appReason.origins': 'den anger för många ursprung',
  'awr.appReason.noAnswer': 'sandlådans sida svarade inte',
  'awr.appSandboxBroken':
    'Appen laddade om sin ram och stoppades därför. Ladda om den för att börja om.',
  'awr.appWaiting': 'väntar på dig',
  'awr.appWaitingFocus': 'Gå till det appen väntar på',
  'awr.appPromptsLabel': 'Det appen från servern ”{server}” väntar på',
  'awr.appTag': 'app',
  'awr.appsCount': 'Appar: {count}',
  'awr.appLoading': 'Läser in appen…',
  'awr.appFailed': 'Appen kunde inte visas: {reason}',
  'awr.appUnavailable': 'Servern ”{server}” är inte ansluten, så dess app kan inte visas.',
  'awr.appHidden': 'dold',
  'awr.appShow': 'Visa',
  'awr.appMenu': 'Appmeny',
  'awr.appReload': 'Ladda om appen',
  'awr.appOpenPanel': 'Öppna i panelen',
  'awr.appTaller': 'Högre än chatten - den här appen rullar inuti sin ram.',
  'awr.appHide': 'Dölj appen',
  'awr.appServedBy':
    'Levereras av {server} som {uri}. Den kan inte läsa den här chatten, dina nycklar eller dina filer.',
  'awr.appInPanel': 'öppen i panelen',
  'awr.appBringBack': 'Hämta tillbaka',
  'awr.appClosePanel': 'Stäng panelen',
  'awr.appPanelNote':
    'Innehåll från servern ”{server}”. Det kan inte läsa den här chatten, dina nycklar eller dina filer.',
  'awr.appFrameName': 'App från servern {server}',
  'awr.appRan': 'Appen körde {names}',
  'awr.appRefused': 'avböjt',
  'awr.approvalLeadApp': 'Appen ”{server}” vill köra',
  'awr.approvalFromAppRead':
    'Begärt av appen, inte av assistenten. Det här verktyget läser bara data på servern ”{server}”.',
  'awr.approvalFromAppWrite':
    'Begärt av appen, inte av assistenten. Det här verktyget ändrar data på servern ”{server}”.',
  'awr.appLinkLead': 'Appen ”{server}” vill öppna en länk. Öppna den?',
  'awr.appLinkNote':
    'Öppnas i en ny flik, utanför den här chatten. Kontrollera webbplatsens namn innan du fortsätter.',
  'awr.appLinkOpen': 'Öppna',
  'awr.appMessageLead': 'Appen ”{server}” vill lägga ett meddelande i din meddelanderuta',
  'awr.appMessageNote':
    'Inget skickas förrän du själv skickar det, och du kan ändra det först. Det är appens text, inte din.',
  'awr.appMessageAccept': 'Lägg i meddelanderutan',
  'awr.appMessageDiscard': 'Kasta',
  'awr.model': 'Modell',
  'awr.toolConsent': 'Tillstånd för verktyg',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Fråga aldrig: alla verktyg körs, assistentens och en apps; en regel satt för ett verktyg gäller fortfarande',
  'awr.mode.askWrites': 'Fråga',
  'awr.mode.askWritesHint':
    'Verktyg som bara läser direkt; fråga före allt som kör kod eller ändrar data',
  'awr.mode.askAll': 'Fråga alltid',
  'awr.mode.askAllHint': 'Fråga före varje verktygsanrop',
  'awr.mode.readOnly': 'Endast läsning',
  'awr.mode.readOnlyHint': 'Bara verktyg som läser; neka resten utan att fråga',
  'awr.timerRunning': 'Svaret har hittills tagit',
  'awr.timerLast': 'Förra svaret tog',
  'awr.compacted': 'Samtalet sammanfattades för att få plats · {before} → {after} tokens',
  'awr.group.commands': 'Kommandon',
  'awr.group.consent': 'Tillstånd',
  'awr.cmd.compact': 'Sammanfatta samtalet för att frigöra utrymme',
  'awr.cmd.new': 'Rensa det här samtalet',
  'awr.cmd.stop': 'Stoppa det pågående svaret',
  'awr.cmd.autopilot': 'Kör alla verktyg utan att fråga',
  'awr.cmd.ask': 'Fråga före verktyg som kör kod eller ändrar data',
  'awr.cmd.askAll': 'Fråga före varje verktygsanrop',
  'awr.cmd.readOnly': 'Endast läsning; neka ändringar',
  'awr.historyEmpty': 'Inga sparade chattar ännu.',
  'awr.deleteChat': 'Radera chatten',
  'awr.messagesCount': { one: '{count} meddelande', other: '{count} meddelanden' },
  'awr.approvalLead': 'Assistenten vill köra',
  'awr.approve': 'Tillåt en gång',
  'awr.alwaysAllow': 'Tillåt alltid',
  'awr.deny': 'Neka',
  'awr.declinedReason': 'användaren nekade',
  'awr.readOnlyTool': 'endast läsning',
  'awr.consentWaiting': 'väntar på ditt svar',
  'awr.consentAllowed': 'tillåtet',
  'awr.consentDenied': 'nekat',
  'awr.consentDeniedReason': 'nekat: {reason}',
  'awr.questionLead': 'Assistenten frågar dig',
  'awr.questionSeveral': 'Välj ett eller flera och sedan Skicka.',
  'awr.questionOther': 'Annat…',
  'awr.questionOtherLabel': 'Ditt svar',
  'awr.questionSkip': 'Hoppa över',
  'awr.questionExpiresIn': 'Om du inte svarar bestämmer assistenten själv om {time}',
  'awr.questionRemote': 'Besvaras i den andra fliken, där assistenten arbetar.',
  'awr.questionAutomatic': 'Assistenten fortsatte utan ditt svar: {reason}.',
  'awr.questionReasonTimeout': 'ingen svarade i tid',
  'awr.questionReasonFailed': 'frågan kunde inte ställas',
  'awr.queuedWaiting': 'väntar på assistentens nästa steg',
  'awr.queuedForSessionTab': 'väntar på att den andra fliken ska bli klar',
  'awr.queuedForSessionRun': 'väntar på att det andra svaret ska bli klart',
  'awr.queuedForOtherTab': 'väntar på att den andra fliken ska ta emot det',
  'awr.noteRound': 'du skrev, mellan verktygsanrop',
  'awr.noteStep': 'du skrev, efter det här steget',
  'awr.noteFinal': 'du skrev, före svaret',
  'awr.undelivered': {
    one: 'Inte levererat ({count} meddelande)',
    other: 'Inte levererade ({count} meddelanden)',
  },
  'awr.sendUndelivered': 'Skicka nu',
  'awr.discardUndelivered': 'Släng',
  'awr.remoteRunning':
    'Assistenten arbetar med den här chatten i en annan flik: följ den här, skriv till den eller stoppa den.',
  'awr.remoteWaitingConsent': 'Den väntar på ditt svar i den andra fliken.',
  'awr.remoteGone':
    'Fliken där assistenten arbetade med den här chatten stängdes innan den var klar.',
  'awr.sessionBusyTab': 'Väntar på att den andra fliken ska bli klar med den här chatten…',
  'awr.sessionBusyRun': 'Väntar på att det andra svaret i den här chatten ska bli klart…',
  'awr.fromAnotherTab': 'från en annan flik',
  'awr.failed': 'misslyckades',
  'awr.toolCostTitle':
    'Uppskattade tokens i argumenten och i resultatet som modellen läste, och hur länge anropet tog',
  'awr.tier.light': 'lätt',
  'awr.tier.standard': 'standard',
  'awr.tier.strong': 'stark',
  'awr.tierReason.planned': 'Planeraren valde den här modellen för steget',
  'awr.tierReason.default':
    'Planeraren bedömde inte steget, så det körs på den balanserade modellen',
  'awr.tierReason.fallback':
    'Modellen som planeraren bad om är inte inställd, så den närmaste gör steget',
  'awr.escalation.blocked': 'den rapporterade ett hinder',
  'awr.escalation.emptyResult': 'den gav inget resultat',
  'awr.escalation.toolArguments': 'dess verktygsargument gick inte att läsa',
  'awr.escalation.outputCut': 'dess svar kapades',
  'awr.escalation.error': 'anropet till modellen misslyckades',
  'awr.escalated': 'Lämnat över till en starkare modell: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Vad det tidigare försöket skrev',
  'awr.escalations': { one: '{count} överlämning', other: '{count} överlämningar' },
  'awr.attemptTag': 'försök {n}',
  'awr.replayed': 'kördes inte igen',
  'awr.replayedTitle':
    'Anropet hade redan lyckats i ett tidigare försök och kördes inte två gånger: modellen fick det tidigare resultatet',
  'awr.replanFailed': 'Planen kunde inte revideras, så assistenten fortsatte med den',
  'awr.files': 'Filer',
  'awr.showFiles': 'Visa filer',
  'awr.attachments': 'Bilagor',
  'awr.dropHint': 'Släpp filer här för att bifoga dem',
  'awr.attach': 'Bifoga filer',
  'awr.attachTitle': 'Bifoga filer eller bilder (du kan också klistra in eller släppa dem)',
  'awr.attachmentsOnly': '(bilagor)',
  'awr.binaryText': '{name} är ingen textfil, så den kan inte bifogas som text.',
  'awr.downscaledFrom': 'förminskad från {size}',
  'awr.convertedFrom': 'konverterad från {name}',
  'awr.tooManyImages': '{names}: inte tillagd - högst {max} bilder får plats i ett meddelande.',
  'awr.messageTooLarge': '{names}: inte tillagd - meddelandet skulle bli större än {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Inklistrad text · {count} tecken',
    other: 'Inklistrad text · {count} tecken',
  },
  'awr.dictatedText': {
    one: 'Dikterad text · {count} tecken',
    other: 'Dikterad text · {count} tecken',
  },
  'awr.inputLimit': {
    one: 'Ett meddelande rymmer högst {count} tecken',
    other: 'Ett meddelande rymmer högst {count} tecken',
  },
  'awr.inputLimitReached': {
    one: 'Meddelandet är fullt: {count} tecken. En längre inklistrad text bifogas som en fil.',
    other: 'Meddelandet är fullt: {count} tecken. En längre inklistrad text bifogas som en fil.',
  },
  'awr.longTextRefused': {
    one: 'Texten är längre än ett meddelande rymmer ({count} tecken) - den infogades inte.',
    other: 'Texten är längre än ett meddelande rymmer ({count} tecken) - den infogades inte.',
  },
  'awr.inputLimitFull': {
    one: 'Meddelandet är fullt: {count} tecken.',
    other: 'Meddelandet är fullt: {count} tecken.',
  },
  'awr.pastedAsFile': {
    one: 'Inklistrad text bifogad som fil: {count} tecken',
    other: 'Inklistrad text bifogad som fil: {count} tecken',
  },
  'awr.dictatedAsFile': {
    one: 'Dikterad text bifogad som fil: {count} tecken',
    other: 'Dikterad text bifogad som fil: {count} tecken',
  },
  'awr.attachmentSaveFailed':
    '{names}: kunde inte sparas på den här enheten, så meddelandet skickades inte. Frigör utrymme eller ta bort filen och skicka igen.',
  'awr.filesEmpty': 'Inga filer än. Det du bifogar och det assistenten skriver visas här.',
  'awr.download': 'Ladda ner',
  'awr.delete': 'Radera',
  'awr.memorySaved': 'Ihågkommet',
  'awr.memoryUpdated': 'Minnet uppdaterat',
  'awr.memoryForgotten': 'Glömt',
  'awr.memoryUndo': 'Ångra',
  'awr.memoryUndone': 'Ångrat',
  'awr.lessonSaved': 'Lärt',
  'awr.lessonUpdated': 'Lektion uppdaterad',
  'awr.lessonForgotten': 'Lektion glömd',
  'awr.preview': 'Förhandsvisning',
  'awr.remove': 'Ta bort {name}',
  'awr.noAttachmentsWhileBusy':
    'Det går inte att lägga till filer medan assistenten arbetar. Skicka dem med ditt nästa meddelande.',
  'awr.mediaImage': 'Bild skapad av assistenten: {path}',
  'awr.mediaReferences': 'Referens: {names}',
  'awr.mediaReferencesUnused':
    'Inte använd – den här bildmodellen tar inte referensbilder: {names}',
  'awr.imageOpen': 'Öppna bilden {name}',
  'awr.imagePrevious': 'Föregående bild',
  'awr.imageNext': 'Nästa bild',
  'awr.imageZoom': 'Full storlek',
  'awr.imageCount': '{index} av {total}',
  'awr.filesWritten': 'Filer skrivna i det här svaret: {count}',
  'awr.filesNamed': 'Filer i det här svaret: {count}',
  'awr.filesCount': 'Filer: {count}',
  'awr.showInFiles': 'Visa i Filer',
  'awr.kind.image': 'Bild',
  'awr.kind.text': 'Text',
  'awr.kind.file': 'Fil',
  'awr.fileOpen': 'Öppna {name}',
  'awr.fileLinkOpen': '{text} - öppna filen {name}',
  'awr.fileDownload': 'Ladda ner {name}',
  'awr.fileGone': 'finns inte längre bland filerna',
  'awr.fileNoPreview':
    'Den här sortens fil har ingen förhandsvisning. Ladda ner den för att öppna den.',
  'awr.fileCut': 'Bara de första {chars} tecknen visas. Ladda ner filen för resten.',
  'awr.fileShowRest': 'Visa resten',
  'awr.fileShowLess': 'Visa mindre',
  'awr.fileRendered': 'Formaterad',
  'awr.fileSource': 'Källa',
  'awr.closePreview': 'Stäng förhandsvisningen',
  'awr.fileLines': 'Rader: {count}',
  'awr.htmlSourceNote': 'visas som text, inget körs',
  'awr.htmlFrameTitle': 'HTML skriven av assistenten',
  'awr.htmlSandboxed': 'isolerad',
  'awr.htmlNoNetwork': 'inget nätverk',
  'awr.htmlScriptsOff': 'skript av',
  'awr.htmlLinkedFiles': 'länkade filer läses inte in: {names}',
  'awr.htmlTooLarge': 'Den här sidan är för stor för förhandsvisning. Den visas som källkod.',
  'awr.htmlTaller': 'Gör förhandsvisningen högre',
  'awr.htmlShorter': 'Gör förhandsvisningen lägre',
  'awr.usageMedia': 'Skapade bilder: {count}',
  'awr.dictate': 'Diktera',
  'awr.dictateTitle': 'Diktering: prata och redigera sedan orden innan du skickar',
  'awr.stopDictation': 'Stoppa dikteringen',
  'awr.micListening': 'Lyssnar — tryck för att avsluta',
  'awr.listening': 'Lyssnar … tryck på mikrofonen igen för att avsluta',
  'awr.transcribing': 'Transkriberar …',
  'awr.micDenied':
    'Mikrofonen är blockerad för den här webbplatsen. Tillåt den i webbläsarens webbplatsinställningar (ikonen bredvid adressen) och försök igen.',
  'awr.micMissing': 'Ingen mikrofon hittades på enheten.',
  'awr.micBusy': 'Mikrofonen används av en annan app.',
  'awr.micUnsupported': 'Webbläsaren kan inte spela in ljud på den här sidan.',
  'awr.dictationFailed': 'Dikteringen fungerade inte.',
  'awr.recordVoiceMessage': 'Spela in ett röstmeddelande',
  'awr.voiceMessage': 'Röstmeddelande',
  'awr.recording': 'Spelar in {elapsed}',
  'awr.recordingDone': 'Bifoga inspelningen',
  'awr.recordingCancel': 'Släng inspelningen',
  'awr.recordingLimit': 'Inspelningen nådde sin maxlängd och stoppades; den är bifogad.',
  'awr.audioAttachment': 'Röstmeddelande {name}',
  'awr.transcriptOf': 'Transkription av {name}',
  'awr.transcriptNote':
    'Det som sades i din inspelning, så som tal-till-text-modellen hörde det. Det kan finnas fel.',
  'awr.readAloud': 'Lyssna',
  'awr.readAloudPause': 'Pausa',
  'awr.readAloudResume': 'Fortsätt',
  'awr.readAloudStop': 'Sluta läsa',
  'awr.readAloudLoading': 'Förbereder ljudet …',
  'awr.readAloudCode': 'Här finns ett kodblock; det läses inte upp.',
  'awr.readAloudFailed': 'Det gick inte att läsa upp.',
}

export default sv
