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
  'prov.cloudflareGateway':
    'Din Cloudflare AI Gateway: modeller från många leverantörer bakom en adress, plus bilder och tal från Workers AI.',
  'prov.local':
    'Dina egna OpenAI-kompatibla servrar - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, en gateway: en eller flera, för chatt, bilder eller tal. Oftast utan nyckel; på den här datorn lämnar inget datorn.',
  'prov.localName': 'Din server (OpenAI-kompatibel)',
  'srv.add': 'Lägg till en server',
  'srv.edit': 'Redigera',
  'srv.editTitle': 'Redigera {server}',
  'srv.rowBlurb': 'Din egen OpenAI-kompatibla server.',
  'srv.removeConfirm':
    'Ta bort {server}? Adress, nyckel, extra rubriker, modellista och egna röster raderas från den här enheten, och rösterna som skapats på den raderas på servern där dess API kan.',
  'srv.name': 'Namn',
  'srv.nameHint': 'Vad appen kallar servern, till exempel ”Ollama” eller ”Bilder”.',
  'srv.nameTaken': 'En annan av dina servrar har det här namnet.',
  'srv.addressHelp':
    'https:// fungerar med alla värdar. Vanlig http:// fungerar bara med localhost och 127.0.0.1: den här sidan hämtas över https, och webbläsaren blockerar dess förfrågningar till alla andra http-adresser (blandat innehåll).',
  'srv.keepSecret':
    'Lämna tomt för att behålla det sparade värdet. Det behålls bara så länge adressen är densamma.',
  'srv.headerName': 'Rubriknamn',
  'srv.headerValue': 'Värde',
  'srv.headerAdd': 'Lägg till en rubrik',
  'srv.headerRemove': 'Ta bort den här rubriken',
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
  'key.baseUrlHintApp': 'Dess OpenAI-kompatibla adress.',
  'key.plainHttp': 'Vanlig http: nyckeln och chatten skickas okrypterade över det här nätverket.',
  'key.apiKeyOptional': 'API-nyckel (valfri)',
  'key.apiKeyOptionalHint': 'Bara om servern kräver en. Den skickas bara till den här adressen.',
  'key.window': 'Kontextfönster (token)',
  'key.windowHint':
    'Ange fönstret som servern startades med (hjälpen nedan visar hur). Tomt: det servern anger, annars 4 096.',
  'key.tools': 'Verktygsanrop',
  'key.toolsHint': 'Om du är osäker, behåll det första: det fungerar med alla modeller.',
  'key.images': 'Bilder',
  'key.imageModel': 'Bildmodell (valfritt)',
  'key.imageModelHint':
    'Modellen på din server som skapar bilder (POST /v1/images/generations). Tomt: en vars namn säger det hittas i listan.',
  'key.imageEdits': 'Referensbilder',
  'key.speechModel': 'Talmodell (valfritt)',
  'key.speechModelHint':
    'Modellen din server läser upp med (POST /v1/audio/speech), till exempel tts-1-hd. Tomt: en vars namn säger det hittas i listan.',
  'key.headers': 'Extra rubriker (valfritt)',
  'key.headersHint':
    'Skickas bara till den här serverns adress - till exempel CF-Access-Client-Id och CF-Access-Client-Secret för en gateway bakom Cloudflare Access. En sådan gateway måste också tillåta den här webbplatsens ursprung i sina CORS-inställningar.',
  'cfg.address': 'Gatewayens adress',
  'cfg.addressHint':
    'Adressen till din gateway på din egen domän, till exempel https://ai.example.com - med eller utan /compat.',
  'cfg.token': 'Gateway-token (valfritt)',
  'cfg.tokenHint':
    'Bara för en gateway med autentisering: AI Gateway → din gateway → Settings → Authenticated Gateway → Create token. Skickas som cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (valfritt)',
  'cfg.accessIdHint':
    'Bara för en gateway bakom Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (valfritt)',
  'cfg.accessSecretHint':
    'Visas en gång, när tjänstetokenet skapas. Fyll i båda Access-fälten eller inget av dem.',
  'cfg.imageModel': 'Bildmodell (valfri)',
  'cfg.imageModelHint':
    'ID för en Workers AI-modell, till exempel @cf/black-forest-labs/flux-1-schnell. Gatewayens lista nämner inga bildmodeller, så några kända erbjuds ändå.',
  'cfg.help':
    'Använd en gateway på din egen domän (AI Gateway → din gateway → Domains) som tillåter {origin}. En webbläsare kan inte anropa gateway.ai.cloudflare.com: den låter inte en annan webbplats läsa dess svar.',
  'cfg.docs': 'Dokumentation för Cloudflare AI Gateway',
  'region.international': 'Internationell',
  'region.singapore': 'Internationell (Singapore)',
  'region.china': 'Kina',
  'region.beijing': 'Kina (Peking)',
  'opt.toolsPrompted': 'Via instruktioner (alla modeller)',
  'opt.toolsNative': 'Inbyggda funktionsanrop',
  'opt.imagesNo': 'Modellerna läser bara text',
  'opt.imagesYes': 'Modellerna läser även bilder',
  'opt.editsNo': 'Bara utifrån en beskrivning',
  'opt.editsYes': 'Även utifrån dina bilder (/v1/images/edits)',
  'local.note':
    'För att kontrollera adressen ber appen servern om dess lista över modeller. Sedan sparas adressen och nyckeln krypterade i den här webbläsaren.',
  'local.test': 'Testa anslutningen',
  'local.testing': 'Testar…',
  'local.testOk': 'Servern på {url} svarar. Modeller: {count} - {models}',
  'local.testImages': 'Skapar bilder: {models}',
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
    'Leverantören godtog inte nyckeln ({status}). Kontrollera att hela nyckeln kom med.',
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
  'err.localImageElsewhere':
    'Din server svarade med en bild på en annan adress. Appen hämtar bilder bara från själva servern.',
  'err.localWindow': 'Kontextfönstret är ett antal token, från 2 048 och uppåt.',
  'err.localNoModels':
    'Servern svarar men listar ingen användbar modell - varken för chatt, bilder eller tal. Läs in en först (till exempel ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access behöver både Client ID och Client Secret. Fyll i båda eller lämna båda tomma.',
  'err.cfHost':
    'En webbläsare kan inte anropa gateway.ai.cloudflare.com: den låter inte {origin} läsa dess svar (CORS). Använd en gateway på din egen domän (AI Gateway → din gateway → Domains).',
  'err.cfCors':
    'Gatewayen på {url} svarade men avvisade den här sidan (CORS). Den måste tillåta {origin}. Ligger den bakom Cloudflare Access, kontrollera även Client ID och Client Secret.',
  'err.cfUnreachable': 'Inget svarade på {url}. Kontrollera gatewayens adress och din anslutning.',
  'err.cfRefused':
    'Gatewayen nekade åtkomst ({status}). Kontrollera gateway-tokenet samt Client ID och Client Secret för Cloudflare Access.',
  'err.cfUrlInvalid':
    'Det här är inte adressen till en gateway. Ange till exempel https://ai.example.com.',
  'err.cfModel':
    'Bildmodellen är ett Workers AI-ID, till exempel @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Den här rubriken kan inte skickas: {name}. Använd ett enkelt namn (bokstäver, siffror, bindestreck) som webbläsaren tillåter, med ett värde på en rad.',
  'err.serverSaid': '{server} svarade med ett fel ({status}): ”{message}”',
  'err.localRun':
    'Din server svarade inte. Kontrollera att den fortfarande körs och accepterar den här sidan (Inställningar → Leverantörer).',
  'err.run':
    'Svaret kunde inte slutföras. Försök igen; händer det igen, kontrollera leverantören och dess modeller under Inställningar.',
  'err.runContext':
    'Den här konversationen är för lång för {model} (dess fönster är ~{window} token), även med den tidigare delen sammanfattad. Starta en ny chatt eller välj en modell med större fönster.',
  'err.runContextNoSize':
    'Den här konversationen är för lång för fönstret i {model}, även med den tidigare delen sammanfattad. Starta en ny chatt eller välj en modell med större fönster.',
  'err.runOverhead':
    'Bara agentens instruktioner och verktyg behöver omkring {tokens} token, mer än fönstret i {model} rymmer. Välj en modell med större fönster eller stäng av några MCP-servrar och färdigheter.',
  'err.runNoPlan':
    '{model} följde inte agentens format: den skrev ingen plan som agenten kunde läsa. Försök igen eller välj en starkare modell.',
  'err.runCutOff':
    '{model} klipptes av vid {tokens} token innan planen var klar. Välj en starkare modell eller en med större fönster.',
  'err.runCutAssumed':
    '{model} avbröts vid {tokens} token innan planen var klar: dess del av ett fönster på {window} token som appen antog eftersom {server} inte anger något. Om servern kör den med ett större fönster, ange det i finjusteringarna för den här modellen.',
  'err.runNoAnswer': '{model} skrev inget svar. Försök igen eller välj en starkare modell.',
  'err.toolsRefused':
    '{server} avvisade verktygsanrop för {model}. Under Inställningar → Leverantörer ställer du in verktygsanrop på ”Via instruktioner” eller väljer en annan modell.',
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
  'tiers.thinkingHint': 'Valet i själva chatten går före.',
  'tiers.thinkingDevice': 'På den här enheten: bestäms av modellen, inte här.',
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
  'use.title': 'Modeller som används',
  'use.lead':
    'Bara modellerna som är påslagna här används: ”Automatiskt” väljer bland dem, och bara de visas i appen. En påslagen grupp får också med modellerna som servern lägger till i den.',
  'use.choose': 'Välj modeller',
  'use.needed': {
    one: '{server} erbjuder {count} modell. Välj vilka appen får använda. Tills dess används bara modellerna du själv har valt.',
    other:
      '{server} erbjuder {count} modeller. Välj vilka appen får använda. Tills dess används bara modellerna du själv har valt.',
  },
  'use.noChat':
    'Ingen av modellerna som används på {server} kan chatta. Välj vilka modeller appen får använda.',
  'use.allUsed': {
    one: '{count} modell används',
    other: 'Alla {count} modeller används',
  },
  'use.some': 'Används: {used} av {total}',
  'use.all': 'Alla',
  'use.none': 'Inga',
  'use.group': 'Använd alla modeller i {group}',
  'use.model': 'Använd {model}',
  'use.other': 'Ingen grupp',
  'use.count': '{used} av {total}',
  'use.named': 'Angiven i serverns inställningar',
  'use.pinned': 'Alltid i bruk: för bilder och tal',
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
  'chat.voiceMessage': 'Röstmeddelande',
  'chat.notHere':
    'Den här chatten finns inte på den här enheten. Chattar sparas i webbläsaren där de skapades: en länk till en chatt öppnar den bara där.',
  'chats.stops': 'Svar skrivs fortfarande. Det här stoppar dem.',
  'chat.emptyLead':
    'Fråga på vilket språk som helst. För exakta svar – summor, datum, att städa en lista – kan jag köra ett litet program.',
  'chat.try1': 'Hur många dagar är det kvar till årets slut?',
  'chat.try2': 'Sortera listan och ta bort dubbletterna: päron, äpple, fikon, äpple, kiwi, päron',
  'chat.try3': 'Hjälp mig skriva ett artigt nej till en inbjudan',
  'chat.orchestrate': 'Kör en uppgift som en graf av agenter',
  'chat.orchestrateHint': 'Beskriv uppgiften för grafen av agenter.',
  'chat.orchestrateExample':
    'Jämför tre programmeringsspråk för backend:\n1. Samla information om de mest populära språken\n2. Välj topp 3 och välj samtidigt kriterierna ett språk ska bedömas efter\n3. Bedöm de valda språken parallellt\n4. Låt kritiker granska bedömningarna\n5. Sammanställ resultatet i en snygg HTML-tabell',
  'chat.settings': 'Inställningar',
  'chat.provider': 'Leverantör',
  'chat.auto': 'Automatiskt',
  'chat.autoAcross': 'Automatiskt över alla leverantörer',
  'chat.autoAcrossShort': 'Automatiskt · alla',
  'chat.thinkingFallback': 'Standard ({level} är inte tillgängligt för dessa modeller)',
  'chat.fitDone':
    'Bytte till {model} (fönster ~{window} token): den tidigare konversationen sammanfattades av {by} så att den får plats.',
  'chat.fitTooLong':
    'Bytte till {model} (fönster ~{window} token): även sammanfattad av {by} är konversationen för lång för den. Starta en ny chatt eller välj en modell med större fönster.',
  'chat.fitNone':
    'Den här konversationen är för lång för {model} (fönster ~{window} token), och ingen ansluten modell kunde sammanfatta den. Starta en ny chatt eller välj en modell med större fönster.',
  'chat.runWindow': 'fönster ~{tokens}',
  'chat.runWindowCompacted': 'fönster ~{tokens} · komprimerat',
  'chat.fitOverhead':
    'Fönstret för {model} (~{window} tokens) är för litet redan för assistentens instruktioner och verktyg (cirka {tokens} tokens). Välj en modell med större fönster.',
  'chat.fitOverheadDevice':
    'Fönstret för {model} (~{window} tokens) är för litet för assistentens instruktioner och verktyg på den här enheten (cirka {tokens} tokens). Välj en modell med större fönster.',
  'chat.noFileWritten': 'Ingen fil skrevs i det här svaret.',
  'chat.tooSmall': 'för liten för den här chatten',
  'chat.noToolCalls': 'verktyg via instruktioner',
  'models.showAll': 'Visa alla modeller',
  'models.hideUnfit': 'Dölj modeller som inte kan köra agenten',
  'models.hiddenNote':
    'Dolda modeller som inte kan köra agenten: {count}. Slå på för att se dem med orsaken; du kan ändå välja en.',
  'models.whyNotChat': 'inte en chattmodell',
  'models.whyNoTools': 'inga verktygsanrop',
  'models.whyTooSmall': 'för liten för agenten',
  'picker.title': 'Välj en modell',
  'picker.open': 'Sök bland alla modeller…',
  'picker.search': 'Sök modeller',
  'picker.pinned': 'Fästa',
  'picker.recent': 'Senaste',
  'picker.pin': 'Fäst {model}',
  'picker.unpin': 'Lossa {model}',
  'picker.none': 'Ingen modell matchar ”{query}”.',
  'picker.tools': 'verktyg',
  'picker.vision': 'bilder',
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
  'img.leadOff':
    'Assistenten kan skapa bilder med en bildmodell från en ansluten leverantör (varje bild betalas med din nyckel), från din egen server eller på den här enheten.',
  'img.leadServer':
    'Assistenten skapar bilder med en bildmodell på din server, {server}. Den körs där: ingen leverantör debiterar någon nyckel du har för det.',
  'img.leadGateway':
    'Assistenten skapar bilder med en bildmodell från Workers AI via din Cloudflare AI Gateway. Cloudflare debiterar det på ditt konto.',
  'img.leadDevice':
    'Assistenten skapar bilder med {model} på den här enheten. Den körs här: gratis, och offline när modellen är nedladdad.',
  'img.off': 'Av',
  'img.model': 'Bildmodell',
  'img.auto': 'Automatiskt: {model}',
  'img.none':
    'Ingen av de anslutna leverantörerna kan skapa bilder här. Google AI, OpenAI, OpenRouter och Cloudflare AI Gateway kan.',
  'img.noModel': 'Den här {provider}-nyckeln har ingen bildmodell.',
  'img.pictures': 'När jag ber om en bild',
  'img.picturesAsk': 'Fråga mig',
  'img.picturesGenerate': 'Generera alltid',
  'img.picturesDraw': 'Rita alltid',
  'img.picturesNote':
    '”Fråga mig”: en gång per chatt frågar assistenten om den ska generera en bild (det använder den här nyckelns bildkvot) eller rita den som SVG.',
  'img.picturesNoteServer':
    '”Fråga mig”: en gång per chatt frågar assistenten om den ska generera en bild (din server gör den) eller rita den som SVG.',
  'img.picturesNoteGateway':
    'Fråga mig: en gång per chatt frågar assistenten om den ska generera en bild (din gateway gör den, Cloudflare debiterar) eller rita den som SVG.',
  'img.picturesNoteDevice':
    '”Fråga mig”: en gång per chatt frågar assistenten om den ska generera en bild (görs på den här enheten, gratis) eller rita den som SVG.',
  'img.deviceNote':
    'Bilder skapas av {model} på den här enheten: beskrivningen skickas ingenstans, och det är gratis. En bild är 384 × 384 pixlar och tar några minuter; chatten visar hur långt den har kommit, med Stoppa.',
  'img.deviceNoteCpu':
    'Bilder skapas av {model} på den här enheten: beskrivningen skickas ingenstans, och det är gratis. En bild är 512 × 512 pixlar och tar några minuter; chatten visar hur långt den har kommit, med Stoppa.',
  'img.deviceNote512':
    'Bilder skapas av {model} på den här enheten: beskrivningen skickas ingenstans, och det är gratis. En bild är 512 × 512 pixlar och tar några minuter; chatten visar hur långt den har kommit, med Stoppa.',
  'img.deviceNote1024':
    'Bilder skapas av {model} på den här enheten: beskrivningen skickas ingenstans, och det är gratis. En bild är 1024 × 1024 pixlar och tar några minuter; chatten visar hur långt den har kommit, med Stoppa.',
  'img.deviceOffer':
    'Bilder kan också skapas på den här enheten, utan leverantör och utan att något skickas: ladda ned {model} ({size}) nedan och välj sedan ”{option}” ovan. Den körs på grafikkretsen och tar några minuter per bild.',
  'img.deviceModel': 'Modell på den här enheten',
  'img.deviceOfferCpu':
    'Bilder kan också skapas på den här enheten, utan leverantör och utan att något skickas: ladda ned {model} ({size}) nedan och välj sedan ”{option}” ovan. Den körs på processorn och tar några minuter per bild.',
  'img.deviceAbsent':
    'Bilder ska skapas på den här enheten, men {model} finns inte här - raderad, rensad av webbläsaren eller så är det en annan enhet. Ladda ned den nedan eller välj en leverantör: tills dess skapas inga bilder.',
  'img.deviceMaking': 'Bilden skapas på den här enheten: {percent} %',
  'img.deviceLoading': 'Läser in {model} på den här enheten…',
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
    'Ingen av dina leverantörer gör om tal till text här (Google, OpenAI, OpenRouter och Cloudflare AI Gateway gör det).',
  'voice.sttModel': 'Tal-till-text-modell',
  'voice.sttSound':
    'Ljudet går till {provider} med din nyckel, bara när du använder mikrofonen eller bifogar en inspelning. Det som mikrofonen hör sparas inte på enheten.',
  'voice.sttCostOpenai': 'OpenAI debiterar per minut ljud: cirka $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google debiterar ljudet som indatatokens för modellen (cirka 25 per sekund); en gratisnyckel har en daglig gräns.',
  'voice.sttCostOpenrouter':
    'På den här enheten görs inspelningen om till en WAV-fil; OpenRouter skickar den vidare till den valda modellens egen leverantör, som ombeds skriva ned bara det som sades. Den debiteras som modellens ljudindata, till de priser OpenRouter anger för den.',
  'voice.dictation': 'Diktering: mikrofonen i meddelandefältet',
  'voice.engine': 'Känns igen av',
  'voice.engineProvider': '{provider}, med din nyckel',
  'voice.engineGateway': 'Din Cloudflare AI Gateway',
  'voice.engineBrowser': 'Webbläsarens egen taltjänst',
  'voice.engineBrowserNote':
    'Med webbläsarens tjänst går din röst till webbläsarens tillverkare – Google i Chrome, Apple i Safari – inte till en leverantör du har anslutit.',
  'voice.readTitle': 'Uppläsning',
  'voice.read': 'En Lyssna-knapp vid varje svar',
  'voice.readBy': 'Läses av',
  'voice.readDevice': 'Enhetens röster (gratis)',
  'voice.readDeviceNote':
    'De flesta av webbläsarens röster finns på enheten och fungerar offline; en onlineröst (markerad) skickar texten till webbläsarens tillverkare.',
  'voice.online': 'online',
  'voice.readProvider': 'En röst från {provider}',
  'voice.readClone': 'Din röst på den här enheten',
  'voice.readModel': 'En röstmodell på den här enheten',
  'voice.cloneNote':
    '{voice} läser engelska på den här enheten: inget skickas. Andra språk läses av enhetens röst nedan. Första biten tar en stund.',
  'voice.modelNote':
    '{model} läser på den här enheten med den valda rösten: inget skickas, och det är gratis. Ett språk den inte har läses av enhetens röst nedan. Den första delen tar en stund.',
  'voice.cloneOther':
    'Din röst på den här enheten talar bara engelska: detta lästes av enhetens röst.',
  'voice.modelOther': '{model} talar inte det här språket: enhetens röst läste upp det.',
  'voice.readSends':
    'Svarets text går till {provider} med din nyckel varje gång du trycker på Lyssna.',
  'voice.readSendsServer':
    'Svarets text går till din server, {provider}, varje gång du trycker på Lyssna.',
  'voice.readSendsGateway':
    'Svarets text går genom din Cloudflare AI Gateway varje gång du trycker på Lyssna.',
  'voice.sttSoundGateway':
    'Ljudet går genom din Cloudflare AI Gateway, bara när du använder mikrofonen eller bifogar en inspelning. Det som mikrofonen hör sparas inte på enheten.',
  'voice.sttCostCloudflare':
    'Workers AI debiterar per minut ljud: cirka $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI debiterar efter den upplästa texten: $0.015 (aura-1) eller $0.030 (aura-2) per tusen tecken.',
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
  'voice.ttsCostLocal': 'Gratis: din egen server läser upp.',
  'voice.readFallback': 'Din server svarade inte, så det här svaret läses upp med enhetens röst.',
  'voice.readReplaced':
    '{provider} har ingen röst tillgänglig just nu, så det här svaret läses upp med en annan röst.',
  'voice.readFailed': 'Uppläsningen fungerade inte: {reason}',
  'voice.notTranscript':
    'Modellen svarade inte med en transkription av det som sades: välj en annan tal-till-text-modell under Inställningar → Röst.',
  'voice.unreadable': 'Den här webbläsaren kunde inte läsa inspelningen.',
  'voice.tooLong': 'Inspelningen är längre än 5 minuter.',
  'voice.pendingStt':
    'Tal till text är inställt på {model}, som ännu inte finns på den här enheten: diktering och läget ”Turvis” är av tills den har laddats ned.',
  'voice.pendingRead':
    'Uppläsning är inställd på {model}, som ännu inte finns på den här enheten: tills den har laddats ned läser enhetens röster.',
  'voice.pendingSetup':
    '{model}, vald under Inställningar → Röst, kan inte köras på den här enheten: välj en annan modell där.',
  'voice.pendingAction': 'Röstinställningar',
  'talk.title': 'Samtal',
  'talk.lead':
    'Prata handsfree: assistenten lyssnar, svarar högt och lyssnar igen. Det som sägs finns kvar i chatten som text. Ljudet sparas inte.',
  'talk.on': 'Röstsamtal',
  'talk.way': 'Så pratar du',
  'talk.wayLive': 'Google AI-strömning',
  'talk.wayChain': 'Igenkänning och uppläsning',
  'talk.price': 'Cirka {price} per minut',
  'talk.priceUnder': 'Under {price} per minut',
  'talk.soundLive': 'Ljudet strömmas till Google AI med din nyckel, och Google svarar högt.',
  'talk.soundSent': 'Ljudet skickas till {provider} med din nyckel för att skrivas ut som text.',
  'talk.soundServer': 'Ljudet skickas till din server, {provider}, för att skrivas ut som text.',
  'talk.soundGateway': 'Ljudet går via din Cloudflare AI Gateway för att skrivas ut som text.',
  'talk.soundHere': 'Talet känns igen på den här enheten och ljudet skickas ingenstans.',
  'talk.readBy': '{provider} läser upp svaren och får deras text.',
  'talk.readBrowser': 'Webbläsarens röster läser upp svaren.',
  'talk.readHere': 'En röstmodell på den här enheten läser upp svaren.',
  'talk.none':
    'För att prata här, anslut Google AI eller en leverantör med taligenkänning, eller ladda ned en talmodell.',
  'talk.name': 'Assistentens namn',
  'talk.nameHint': 'Du kan tilltala den med namnet. Tomt: inget namn.',
  'talk.silence': 'Avsluta efter tystnad i',
  'talk.max': 'Längsta samtal',
  'talk.minutes': '{count} min',
  'talk.strict': 'Ett muntligt ja kräver också ett tal',
  'talk.strictHint':
    'I ett samtal säger du ”ja” och talet du hör; turvis är det bara en knapp som tillåter det.',
  'talk.needsPress': 'Det här tillåts bara med en knapp: ett muntligt ”ja” räcker inte.',
  'talk.bargeIn': 'Avbryt uppläsningen med rösten',
  'talk.bargeInOff': 'Av',
  'talk.bargeInOffHint':
    'Mikrofonen är stängd medan ett svar läses upp. Stoppknappen avslutar uppläsningen.',
  'talk.bargeInAuto': 'Smart',
  'talk.bargeInAutoHint':
    'Prata i en sekund eller två för att stoppa uppläsningen och prata när appen lyssnar: det du säger ovanpå uppläsningen skickas inte. Ett enda kort ord räcker kanske inte, och en röst som bara är lite starkare än högtalaren stoppar den kanske inte alls. Med vissa röster, som enhetens egna, kan den inte skilja din röst från uppläsningen: då förblir mikrofonen stängd. När ljudet från uppläsningen kommer tillbaka med stor fördröjning, som med många Bluetooth-högtalare, stoppar rösten den inte: använd stoppknappen.',
  'talk.bargeInAlways': 'Alltid',
  'talk.bargeInAlwaysHint': 'Med hörlurar. Från en högtalare hör assistenten sig själv.',
  'talk.tasks': 'Flera saker samtidigt',
  'talk.tasksHint':
    'Upp till 3 uppgifter arbetar i bakgrunden medan du pratar. Var och en frågar innan den ändrar något, och du kan fråga hur det går eller stoppa den. Av: en sak i taget.',
  'talk.tasksHintOne':
    'Uppgifterna arbetar i bakgrunden medan du pratar, en i taget: de andra väntar på sin tur. Var och en frågar innan den ändrar något, och du kan fråga hur det går eller stoppa den.',
  'talk.taskTokens': 'Tokenbudget för uppgifterna',
  'talk.taskTokensHint':
    'För alla uppgifter i ett samtal tillsammans. När den är slut får du frågan om det ska fortsätta.',
  'talk.tokens': '{tokens} tokens',
  'talk.tokensNone': 'Ingen gräns',
  'talk.autopilot': 'Autopilot i samtal',
  'talk.autopilotHint':
    'Åtgärder körs utan frågor, även sådana som inte går att ångra. En varning visas en gång.',
  'talk.consentTitle': 'Skicka ljudet till {provider}?',
  'talk.consentKept': 'Ljudet sparas inte. Det som sagts blir vanliga meddelanden i chatten.',
  'talk.consentAllow': 'Tillåt och starta',
  'talk.autoTitle': 'Körs på autopilot',
  'talk.autoSoon':
    'Det körs efter annonseringen om du inte säger något. Säg ”{stop}” för att avbryta.',
  'talk.autoIn': 'Det körs om {seconds} s om du inte säger något. Säg ”{stop}” för att avbryta.',
  'talk.stop': 'Stoppa',
  'talk.errorKey':
    'Nyckeln för {provider} saknas eller avvisades. Kontrollera den under ”Leverantörer”.',
  'talk.errorOffline': 'Du är offline. Ett samtal kräver anslutning.',
  'talk.errorStart': 'Samtalet kunde inte starta.',
  'talk.modes':
    'Varje röstläge slås på med sin egen knapp under meddelandefältet. Här ser du vad vart och ett körs på.',
  'talk.change': 'Ändra',
  'set.title': 'Inställningar',
  'set.back': 'Tillbaka till chatten',
  'set.closeConfirm': 'Stänga utan att spara? Det du har skrivit i formuläret går förlorat.',
  'set.language': 'Språk',
  'set.languageAuto': 'Automatiskt: {language}',
  'set.appearance': 'Utseende',
  'set.appearanceStandard': 'Standard',
  'set.appearanceGlass': 'Glas',
  'set.appearancePaper': 'Papper',
  'set.appearanceContrast': 'Hög kontrast',
  'set.appearanceNote':
    'Glas blir helt av sig självt när din enhet ber om mindre genomskinlighet eller mer kontrast.',
  'set.providers': 'Leverantörer',
  'set.operator': 'Svarar i chatten',
  'set.useForChat': 'Använd i chatten',
  'set.connected': 'Ansluten',
  'set.connect': 'Anslut',
  'set.recheck': 'Kontrollera nyckeln',
  'set.replaceKey': 'Byt ut nyckeln',
  'set.keyOk': 'Nyckeln fungerar.',
  'set.remove': 'Ta bort nyckeln',
  'set.removeConfirm': 'Ta bort nyckeln för {provider} från den här enheten?',
  'set.models': 'Modeller',
  'set.subagents': 'Hjälpagenter',
  'set.subagentsLead':
    'Assistenten kan starta hjälpare för delar av en uppgift. De körs på samma modeller, använder den här chattens budget och frågar före ändringar, precis som assistenten.',
  'set.tools': 'Verktyg',
  'set.toolsLead': 'Det assistenten kan göra själv. Det du stänger av får den inte.',
  'set.runJs': 'Kör JavaScript',
  'set.runJsLead': 'Exakta beräkningar, datum och tolkning av data. Utan nätåtkomst.',
  'set.runSql': 'SQL-tabeller',
  'set.runSqlLead':
    'En databas i minnet för summor, gruppering och rangordning. Den finns under en uppgift.',
  'set.workspace': 'Filer',
  'set.workspaceLead':
    'Assistenten läser dina filer och sparar nya. De stannar på den här enheten. Att stänga av det raderar ingenting.',
  'set.webFetch': 'Läsning av webbplatser',
  'set.webFetchLead': 'Assistenten öppnar sidor och läser dem.',
  'set.hosts': 'Webbplatsens adress',
  'set.hostsNote':
    '{wildcard} omfattar underdomäner. I en webbläsare kan bara webbplatser som tillåter det läsas.',
  'set.hostsNoteAccess':
    '{wildcard} omfattar underdomäner. Bara webbplatser som tillåter det, eller där du har tillåtit tillägget, kan läsas.',
  'set.hostsSecret': 'Det här ser ut som ett lösenord eller en nyckel.',
  'set.onlyAllowed': 'Bara tillåtna',
  'set.anySite': 'Alla',
  'set.anySiteWarn':
    'Då kan assistenten läsa vilken offentlig webbplats som helst, och en sida kan ha text som är skriven för att styra den.',
  'set.hostBad': 'Ange en webbadress, till exempel en.wikipedia.org.',
  'set.hostDuplicate': '{host} finns redan i listan.',
  'set.hostsFull': 'Listan är full. Ta bort en webbplats för att lägga till en annan.',
  'set.hostLast':
    'Den sista webbplatsen stannar i listan. Stäng av läsningen om ingen webbplats ska läsas.',
  'set.hostsAsk': 'Behövs en webbplats som inte finns i listan frågar assistenten i chatten.',
  'set.siteFromChat': 'tillagd från chatten',
  'set.keyAdd': 'Lägg till en nyckel',
  'set.keyAddSite': 'Lägg till en webbplats med nyckel',
  'set.keySites': 'Webbplatser med nycklar',
  'set.keyHeaders': 'Nyckel tillagd: {names}',
  'set.keyMissing': 'Nyckeln saknas',
  'set.keyWrites': 'Får ändra data',
  'set.keyListed': 'Webbplatsen visas av sig själv i listan över tillåtna.',
  'set.keyHow': 'Hur den skickas',
  'set.keyBearer': 'Bearer-token',
  'set.keyCustom': 'Eget huvud',
  'set.keyToken': 'Token',
  'set.keySaved': 'Sparad',
  'set.keyReplace': 'Skriv en ny för att ersätta den.',
  'set.keyPrivate': 'Assistenten ser inte nyckeln. Den skickas bara till {host}.',
  'set.keyPrivateSite': 'Assistenten ser inte nyckeln. Den skickas bara till den här webbplatsen.',
  'set.keyCors': 'Här fungerar bara tjänster som tar emot anrop från en webbläsare.',
  'set.keyCorsAccess':
    'För en tjänst som inte tar emot anrop från en webbläsare: öppna dess webbplats i en flik och tillåt tillägget där.',
  'set.keyMoreHeader': 'Lägg till ett huvud till',
  'set.keyRemoveHeader': 'Ta bort huvudet',
  'set.keyWrite': 'Tillåt att data ändras',
  'set.keyWriteNote':
    'Annars kan assistenten bara läsa. Ändringar bekräftas enligt chattens vanliga regler.',
  'set.keyDeleteSite': 'Ta bort webbplatsen',
  'set.keyDelete': 'Ta bort nyckeln',
  'set.keyDeleteAsk': 'Ta bort {host}? Nyckeln tas också bort.',
  'set.keyDeleteLast':
    '{host} är den enda tillåtna webbplatsen och stannar därför i listan. Bara nyckeln tas bort.',
  'set.keyBadHost': 'Ange en exakt adress, till exempel api.example.com, utan *.',
  'set.keyHasOne': '{host} har redan en nyckel.',
  'set.keyTooMany': 'Högst {max} webbplatser kan ha nycklar.',
  'set.keyNoToken': 'Skriv token.',
  'set.keyNoName': 'Skriv huvudets namn.',
  'set.keyBadName': '{name} är inte ett huvudnamn.',
  'set.keyRefusedName': 'En webbläsare tillåter inte att {name} sätts.',
  'set.keyTwice': '{name} står två gånger.',
  'set.keyNoValue': 'Skriv huvudets värde.',
  'set.keyBadValue': 'Ett värde är en rad med latinska bokstäver, siffror och tecken.',
  'set.keyManyHeaders': 'Högst {max} huvuden för en webbplats.',
  'set.keyNotSaved': 'Nyckeln kunde inte sparas.',
  'chat.siteBlocked':
    '{host} svarade inte webbläsaren. Här fungerar bara tjänster som tar emot anrop från en webbläsare; webbplatsen kan också ligga nere.',
  'chat.siteBlockedAccess':
    '{host} svarade inte. Om den inte tar emot anrop från en webbläsare, öppna den i en flik och tillåt tillägget där; webbplatsen kan också ligga nere.',
  'chat.siteBlockedWrite':
    'Ändringen kan ändå ha gjorts: kontrollera på webbplatsen innan du försöker igen.',
  'set.siteListFull':
    'Listan över webbplatser är full, så {host} sparades inte. Assistenten kan läsa den tills vidare och frågar igen senare.',
  'set.siteNotSaved':
    '{host} kunde inte läggas till i listan över webbplatser. Assistenten kan läsa den tills vidare och frågar igen senare.',
  'set.ask': 'Frågor till dig',
  'set.askLead': 'Assistenten kan fråga dig när den saknar något.',
  'set.approvals': 'Godkännanden',
  'set.approvalsLead': 'När den ska fråga före en åtgärd. Samma sak växlas i chatten.',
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
  'set.deleteHeld':
    'Allt är inte raderat än: dina uppgifter används fortfarande. Stäng appens andra flikar och fönster, så slutförs raderingen av sig själv.',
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
  'bk.part.settingsOver': 'Inställningar (de i säkerhetskopian ersätter dina)',
  'bk.part.models': 'Valda modeller: {count}',
  'bk.part.skills': 'Färdigheter: {count}',
  'bk.part.mcp': 'MCP-servrar: {count}',
  'bk.part.memory': 'Anteckningar: {count}',
  'bk.part.lessons': 'Lektioner: {count}',
  'bk.part.bad': 'Den här delen klarade inte kontrollerna och lämnas utanför.',
  'bk.replaceSkills': 'Ersätt mina färdigheter med samma namn: {names}',
  'bk.fl.lead': 'Gjord av Flutter-appen. Det som den här appen inte har lämnas utanför:',
  'bk.fl.chatSource': 'Chattar med en agent på en server, tillbaka som vanliga chattar: {count}',
  'bk.fl.skillBuiltin': 'Färdigheter med namnet på en inbyggd färdighet här: {count}',
  'bk.fl.sse': 'MCP-servrar över det äldre HTTP+SSE-protokollet: {count}',
  'bk.fl.deviceChat': 'Chattmodellen på den enheten: ladda ned en här.',
  'bk.fl.backend': 'Agentservern: den är inte en leverantör här.',
  'bk.fl.look': 'Utseendet: den här appen behåller sitt eget.',
  'bk.fl.server': 'Din servers adress kommer bara tillbaka med nycklarna.',
  'bk.fl.gateway': 'Gatewayens adress kommer bara tillbaka med nycklarna.',
  'bk.fl.settings':
    'Flutter-appens egna reglage, dess kontextfönster och rundor per steg, den enhetens röst och modeller inskrivna för hand.',
  'bk.fl.keysLeft': 'Nycklar utan leverantör här, utelämnade: {count}',
  'bk.unread': 'Utelämnade, eftersom en återställning inte kan ta emot dem: {count}',
  'bk.leftOut':
    'Finns inte i filen, eftersom en återställning inte skulle ta emot dem ({count}): {names}',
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
  'own.title': 'En egen röst',
  'own.lead':
    'Svar kan läsas upp med en egen röst: din server ({server}) gör den av ett kort klipp av dig, eller använder en röst den redan har. Klippet går bara till den servern, på {url}, och ingen annanstans.',
  'own.needServer':
    'Anslut först ”{server}” (Inställningar → Leverantörer) för att lägga till en egen röst.',
  'own.how': 'Hur',
  'own.howVllm': 'Gör den av ett klipp (vLLM-Omni)',
  'own.howChatterbox': 'Gör den av ett klipp (Chatterbox TTS API)',
  'own.howNamed': 'En röst min server redan har',
  'own.name': 'Röstens namn',
  'own.nameHint':
    'Bokstäver, siffror, mellanslag, punkter, bindestreck eller understreck; upp till 40.',
  'own.errTaken': 'Du har redan en röst med det namnet.',
  'own.consent': 'Använd bara din egen röst, eller en vars ägare har gett dig lov att kopiera den.',
  'own.chatHint': 'Eller i chatten: bifoga en ljudfil och be om ”gör min röst av det här”.',
  'own.madeRecord': 'Rösten {name} gjord av din inspelning på {server}.',
  'own.record': 'Spela in',
  'own.stop': 'Stoppa',
  'own.pick': 'Välj en ljudfil',
  'own.clipHint': 'Upp till {seconds} sekunder, på en tyst plats; högst 10 MB.',
  'own.clipReady': 'Klippet är klart ({size}). Det skickas först när du gör rösten.',
  'own.keep': 'Behåll klippet på den här enheten',
  'own.keepHint':
    'Av: klippet försvinner när rösten är gjord. På: sparas bara i den här webbläsaren (aldrig i en säkerhetskopia) och raderas med rösten.',
  'own.create': 'Gör rösten',
  'own.add': 'Lägg till rösten',
  'own.created': 'Rösten {name} är klar. Välj den ovan under Röst.',
  'own.createdNotKept': 'Rösten {name} är klar, men webbläsaren kunde inte behålla klippet.',
  'own.failed': 'Rösten gjordes inte. {reason}',
  'own.errName':
    'Ge rösten ett namn: bokstäver, siffror, mellanslag, punkter, bindestreck eller understreck, upp till 40.',
  'own.errClip': 'Spela in ett klipp eller välj en ljudfil på högst 10 MB.',
  'own.micRefused': 'Mikrofonen tilläts inte.',
  'own.cloned': '{name} (klonad)',
  'own.onServer': '{name} (på din server)',
  'own.kept': 'klipp sparat här',
  'own.deleteAsk': 'Radera {name}? Klippet raderas här och din server ombeds radera rösten.',
  'own.deleted': '{name} är raderad, här och på din server.',
  'own.deletedNamed': '{name} är borttagen från listan; rösten finns kvar på din server.',
  'own.deleteUnreached':
    '{name} är raderad här, men din server svarade inte: rösten kan finnas kvar där.',
  'dv.title': 'Din röst på den här enheten',
  'dv.lead':
    'Gör en röst av några sekunder av ditt eget klipp och hör svar i den - görs här, på grafikkretsen, av Chatterbox. Klippet stannar på den här enheten och skickas aldrig någonstans. Endast engelska.',
  'dv.leadMany':
    'Gör en röst av några sekunder av ditt eget klipp och hör svar i den - görs här, på grafikkretsen, av Chatterbox. Klippet stannar på den här enheten och skickas aldrig någonstans.',
  'dv.model': 'Modell som gör rösten',
  'dv.clipReady': 'Klippet är klart ({size}). Det stannar på den här enheten.',
  'dv.created': 'Rösten {name} är klar. Välj ”{option}” under Läs upp ovan.',
  'dv.notKept': 'Rösten skapades inte: den här webbläsaren kunde inte spara klippet.',
  'dv.deleted': '{name} och dess klipp är raderade från den här enheten.',
  'dv.deleteAsk': 'Radera {name} och dess klipp från den här enheten?',
  'common.cancel': 'Avbryt',
  'common.close': 'Stäng',
  'common.delete': 'Radera',
  'common.dismiss': 'Stäng',
  'common.working': 'Arbetar…',
  'tune.title': 'Finjusteringar',
  'tune.openFor': 'Finjusteringar för {model}',
  'tune.lead':
    'Avancerat. Appen ställer in allt detta själv: ändra ett fält bara om modellen inte fungerar bra. Varje fält säger vad Auto ger.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Spara',
  'tune.reset': 'Återställ till Auto',
  'tune.resetAll': 'Återställ allt till Auto',
  'tune.errNumber': 'Skriv ett heltal.',
  'tune.errRange': 'Använd ett tal från {min} till {max}.',
  'tune.window': 'Kontextfönster (token)',
  'tune.windowNote':
    'Hur mycket modellen läser på en gång. Samtalet anpassas till det och komprimeras innan det är fullt.',
  'tune.srcProvider': 'Auto: ~{tokens} (från leverantören).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (antaget: servern anger inget). Ange fönstret servern kör den med.',
  'tune.srcDevice': '{tokens} (på den här enheten: bestäms av modellen, inte här).',
  'tune.windowClamped':
    'Leverantören anger ~{tokens}: ett större fönster skulle nekas, så ~{tokens} används.',
  'tune.thinking': 'Tänkande',
  'tune.thinkingNote':
    'Tänkande-token betalas som utdata: en högre nivå hjälper vid svåra uppgifter, kostar mer och tar längre tid.',
  'tune.thinkAutoOn': 'Auto: modellen tänker av sig själv som standard.',
  'tune.thinkAutoOff': 'Auto: inget begärs; leverantören avgör.',
  'tune.optOff': 'Av',
  'tune.optLow': 'Låg',
  'tune.optMedium': 'Medel',
  'tune.optHigh': 'Hög',
  'tune.optBudget': 'En tokenbudget',
  'tune.budget': 'Tänkbudget (token)',
  'tune.budgetNote': 'Anthropic och Gemini tar en exakt budget; andra leverantörer tänker på Hög.',
  'tune.budgetTooBig':
    'Den här budgeten får inte plats (den måste vara under {tokens}): {high} används.',
  'tune.cap': 'Utdatatak för ett anrop (token)',
  'tune.capNote': 'Det mesta ett anrop får skriva. Ett långt svar eller en lång fil behöver mer.',
  'tune.capAuto': 'Auto: cirka {answer} för ett svar och {step} för ett steg (en del av fönstret).',
  'tune.capAutoThinks': 'Auto: inget tak medan modellen tänker – leverantörens gräns gäller.',
  'tune.capClamped': 'Över fönstret (~{tokens}): ~{tokens} används.',
  'tune.tools': 'Verktygsanrop',
  'tune.toolsNote':
    'Inbyggda: modellens egna funktionsanrop. Via instruktioner: JSON i texten, som alla modeller kan skriva.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Avancerat',
  'adv.lead':
    'Hur agenten arbetar fram ett svar. Auto är vad appen gör själv; ändra bara när du behöver.',
  'adv.compaction': 'Komprimera långa samtal',
  'adv.compactionNote':
    'Innan fönstret är fullt sammanfattas den tidigare delen. Av: en lång chatt stannar när den inte längre får plats.',
  'adv.threshold': 'Komprimera vid (% av fönstret)',
  'adv.thresholdAuto':
    'Auto: {value} %. Lägre komprimerar tidigare, vilket oftare kostar en sammanfattning.',
  'adv.summariser': 'Vem som skriver sammanfattningarna',
  'adv.summariserAuto': 'Auto: modellen som skriver svaren ({model}).',
  'adv.loopNote':
    'Gränser för ett svar. En körning som når en stannar vid nästa steg och svarar ändå.',
  'adv.maxPlanSteps': 'Steg i en plan',
  'adv.maxIterations': 'Utförda steg per svar',
  'adv.maxRevisions': 'Planrevideringar per svar',
  'adv.maxToolCalls': 'Verktygsanrop per svar',
  'adv.helpersPerRun': 'Andra modeller per svar',
  'adv.stepTimeout': 'Tidsgräns för ett steg (sekunder)',
  'adv.maxTotalTokens': 'Tokenbudget per svar',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'ingen gräns',
  'device.title': 'Modeller på den här enheten',
  'device.lead':
    'Modeller som körs i den här webbläsaren, på den här enheten. Var och en laddas ner en gång - från Hugging Face, chattmodellernas kod även från GitHub - och fungerar sedan även offline.',
  'device.chatNote':
    'Körs på enhetens grafikkrets (WebGPU). Mindre och långsammare än molnmodellerna, med kort minne av chatten. Bara chatt - inga bilder, webbsökning eller röst genom den.',
  'device.checking': 'Kontrollerar vad den här enheten kan köra…',
  'device.noWebgpu':
    'Modellerna som behöver grafikkretsen - chattmodellerna och Whisper large v3 turbo - kan inte köras i den här webbläsaren: den har inte WebGPU. Nya Chrome och Edge, och Safari 26, har det. Inget har laddats ned. Tal till text och sökning efter betydelse nedan fungerar utan.',
  'device.noAdapter':
    'Modellerna som behöver grafikkretsen - chattmodellerna och Whisper large v3 turbo - kan inte köras här: den här webbläsaren har WebGPU, men ingen grafikkrets den får använda (den kan vara avstängd, eller så stöds inte kretsen). Inget har laddats ned. Tal till text och sökning efter betydelse nedan fungerar utan.',
  'device.memoryUnknown':
    'Den här webbläsaren säger inte hur mycket minne enheten har, så bara modeller som behöver högst {limit} grafikminne erbjuds.',
  'device.size': 'Nedladdning {size} · behöver {memory} grafikminne',
  'device.bits': '{bits}-bitarsversion',
  'device.window1k': 'kort minne: 1 024 token',
  'device.math32': 'versionen för grafikkretsar utan 16-bitarstal',
  'device.noF16':
    'Inte på den här enheten: grafikkretsen saknar de 16-bitarstal som den här versionen behöver.',
  'device.tooBig': 'För stor för enhetens minne.',
  'device.window': 'kontext ~{window} tokens på den här enheten',
  'device.windowTooSmall':
    'Inte för chatt: dess fönster på ~{window} tokens är för litet för assistentens instruktioner och verktyg (den behöver {need}).',
  'device.windowMemory':
    'Inte för chatt på den här enheten: dess grafikminne rymmer bara ett fönster på ~{window} tokens för den här modellen, och assistenten behöver {need}.',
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
  'mem.lessonSaved': 'Lärt',
  'mem.lessonUpdated': 'Lektion uppdaterad',
  'mem.lessonForgotten': 'Lektion glömd',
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
  'mem.err.forget': 'Det gick inte att ta bort. Försök igen.',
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
  'pick.model': 'Modell',
  'pick.choose': 'Välj en modell…',
  'pick.checking': 'Kontrollerar…',
  'pick.downloaded': 'Nedladdad',
  'pick.download': 'Ladda ned · {size}',
  'pick.downloading': 'Laddar ned {percent} %',
  'pick.needsDownload': 'Behöver laddas ned · {size}',
  'pick.unavailable': 'Inte tillgänglig på den här enheten: {reason}',
  'pick.why.noWebgpu': 'ingen WebGPU',
  'pick.why.noF16': 'ingen shader-f16',
  'pick.why.memory': 'för lite minne',
  'pick.why.memoryUnknown': 'webbläsaren anger inte sitt minne',
  'pick.why.unsupported': 'den här webbläsaren kan inte köra den',
  'pick.why.notChat': 'inte lämplig för chatt',
  'pick.redownload': 'Ladda ned igen · {size}',
  'pick.needsNote':
    '{model} finns inte längre på den här enheten (raderad eller rensad av webbläsaren). Inget annat används i stället: ladda ned den igen eller välj en annan.',
  'pick.manage': 'Hantera nedladdningar',
  'pick.keep': 'Behåll nuvarande val',
  'pick.deviceLead':
    'Modeller på den här enheten är gratis, och det de arbetar med stannar här. En modell som inte är nedladdad ännu visar först storlek, licens och källa och väljs när nedladdningen är klar.',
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
  'od.consentImages':
    '{size} från Hugging Face (huggingface.co), sparas i den här webbläsaren på den här enheten. Den körs här, på grafikkretsen: beskrivningarna av dina bilder skickas ingenstans, och det är gratis. Den gör en kvadratisk bild på 384 × 384 pixlar på några minuter. Dess körmiljö ({runtime}) kommer från den här webbplatsen. Bilden den gör går vidare som vilken bild som helst: till chattens modell, om den läser bilder.',
  'od.consentImagesCpu':
    '{size} från Hugging Face (huggingface.co), sparas i den här webbläsaren på den här enheten. Den körs här, på processorn: beskrivningarna av dina bilder skickas ingenstans, och det är gratis. Den gör en kvadratisk bild på 512 × 512 pixlar på några minuter. Dess körmiljö ({runtime}) kommer från den här webbplatsen. Bilden den gör går vidare som vilken bild som helst: till chattens modell, om den läser bilder.',
  'od.consentImages512':
    '{size} från Hugging Face (huggingface.co), sparas i den här webbläsaren på den här enheten. Den körs här, på grafikkretsen: beskrivningarna av dina bilder skickas ingenstans, och det är gratis. Den gör en kvadratisk bild på 512 × 512 pixlar på några minuter. Dess körmiljö ({runtime}) kommer från den här webbplatsen. Bilden den gör går vidare som vilken bild som helst: till chattens modell, om den läser bilder.',
  'od.consentImages1024':
    '{size} från Hugging Face (huggingface.co), sparas i den här webbläsaren på den här enheten. Den körs här, på grafikkretsen: beskrivningarna av dina bilder skickas ingenstans, och det är gratis. Den gör en kvadratisk bild på 1024 × 1024 pixlar på några minuter. Dess körmiljö ({runtime}) kommer från den här webbplatsen. Bilden den gör går vidare som vilken bild som helst: till chattens modell, om den läser bilder.',
  'od.consentSpeech':
    '{size} från Hugging Face (huggingface.co), sparas i den här webbläsaren på den här enheten. Den körs här, på grafikkretsen: ditt klipp och texten den läser skickas ingenstans, och det är gratis. Den talar bara engelska. Dess körmiljö ({runtime}) kommer från den här webbplatsen.',
  'od.consentSpeechMany':
    '{size} från Hugging Face (huggingface.co), sparas i den här webbläsaren på den här enheten. Den körs här, på grafikkretsen: ditt klipp och texten den läser skickas ingenstans, och det är gratis. Dess körmiljö ({runtime}) kommer från den här webbplatsen.',
  'od.consentReader':
    '{size} från Hugging Face (huggingface.co), sparas i den här webbläsaren på den här enheten. Den körs här: texten den läser skickas ingenstans, och det är gratis. Dess körmiljö ({runtime}) kommer från den här webbplatsen.',
  'od.license': 'Licens: {license}.',
  'od.imageLicence':
    '{license}: all laglig användning, även kommersiell, men inte den användning som bilaga A förbjuder - bland annat militär användning, att skada minderåriga, trakasserier, desinformation och diskriminering.',
  'od.imageLicenceRail':
    '{license}: all laglig användning, även kommersiell, men inte den användning som bilaga A förbjuder - bland annat att skada minderåriga, trakasserier, desinformation och diskriminering.',
  'od.imageLicenceGemma':
    '{license}; dess textkodare, Gemma 2, under Gemmas användarvillkor: all laglig användning, även kommersiell, men inte de användningar som dess policy för förbjuden användning förbjuder - bland annat att skada minderåriga, trakasserier, desinformation, att utge sig för någon annan och sexuellt explicit innehåll.',
  'od.ttsLicence':
    '{license}: all laglig användning, även kommersiell, men inte de användningar som dess bilaga A förbjuder - bland annat att skada minderåriga, desinformation, trakasserier, att utge sig för någon utan samtycke och att utge talet för att inte vara maskingjort.',
  'od.heavy':
    'En stor modell för den här enheten: på en iPhone, eller en enhet med lite minne, kan webbläsaren stänga fliken medan den körs. Prova den först på något kort.',
  'od.download': 'Hämta ({size})',
  'od.start': 'Hämta modellen ({size})…',
  'od.semNote':
    'Texten i de indexerade filerna och chattarna görs om till vektorer av {model} på den här enheten: inget skickas för det, och det är gratis. Det en sökning hittar går fortfarande till chattens modell, som med vilken leverantör som helst. Första gången tar det en stund.',
  'od.semSwitchAsk':
    'Byta till {model} på den här enheten? Hela ditt index görs om till vektorer igen av den – inget skickas, men det tar en stund – och de vektorer som gjorts hittills raderas.',
  'od.semSwitch': 'Byt och gör om',
  'od.first': 'Hämta modellen först för att slå på det här.',
  'od.sttModel': 'Modell på den här enheten',
  'od.sttNote':
    'Din röst blir text med Whisper på den här enheten: inspelningen skickas inte, och det är gratis; texten går sedan till chattens modell som allt du skriver. Whisper får appens språk ({language}) och känner inte igen något annat: vill du diktera på ett annat språk, byt appens språk ({where}) eller välj en leverantör. Whisper base är snabbare; Whisper small gör färre fel (på ryska ungefär hälften så många), men är tre gånger så stor att hämta och att köra.',
  'od.sttMissing': 'modellen finns inte på den här enheten (hämta den under Inställningar → Röst)',
  'od.sttFailed': 'modellen på den här enheten kunde inte köras (webbläsaren saknar kanske minne)',
  'od.sttTimeout': 'modellen på den här enheten tog för lång tid och stoppades',
  'od.sttAbsent':
    'Taligenkänning är inställd på den här enheten, men {model} finns inte här - raderad, rensad av webbläsaren, eller så är det här en annan enhet. Hämta den nedan, eller välj en leverantör: tills dess finns ingen taligenkänning.',
  'od.offline': 'Den fungerar offline: modellen och dess körmiljö sparas här.',
  'od.gpuOnly':
    '{model} körs bara på grafikkretsen (WebGPU), och den här webbläsaren har ingen den får använda: den erbjuds inte här - på processorn skulle den vara alldeles för långsam. Välj en annan modell.',
  'od.gpuFirst':
    'Den körs på grafikkretsen (WebGPU), med en egen körmiljö ({size}) från den här webbplatsen: den laddas ned med den första modellen som behöver den och sparas med den.',
  'od.sttGpu':
    'Whisper large v3 turbo gör minst fel av de tre; den körs på grafikkretsen (WebGPU) och är den största nedladdningen ({size}).',
  'od.englishOnly': 'Endast engelska',
  'od.languages': 'Språk: {list}',
  'od.languagesMany': 'Ett hundratal språk',
  'od.attribution': 'Erkännande: {text}',
  'od.f16Only':
    '{model} behöver 16-bitars beräkning på grafikkretsen (shader-f16), som den här inte har: den erbjuds inte här. Välj en annan modell.',
  'od.gpuMemoryUnsure':
    '{model} behöver ungefär {memory} grafikminne, vilket den här webbläsaren inte kan kontrollera före nedladdningen: på en svagare grafikkrets kanske den inte startar.',
  'od.sttNoteEnglish':
    'Din röst blir text med {model} på den här enheten: inspelningen skickas inte, och det är gratis; texten går sedan till chattens modell som allt du skriver. {model} förstår bara engelska: för ett annat språk, välj en annan modell eller en leverantör.',
  'od.sttNoteGiven':
    'Din röst blir text med {model} på den här enheten: inspelningen skickas inte, och det är gratis; texten går sedan till chattens modell som allt du skriver. {model} får appens språk ({language}) och känner inte igen något annat: vill du diktera på ett annat språk, byt appens språk ({where}) eller välj en leverantör.',
  'od.sttNoteAuto':
    'Din röst blir text med {model} på den här enheten: inspelningen skickas inte, och det är gratis; texten går sedan till chattens modell som allt du skriver. {model} känner själv igen språket, bland dem som dess rad listar.',
  'od.sttMore': 'Andra modeller för tal till text',
  'od.ttsMore': 'Röstmodeller på den här enheten',
  'od.mayEvict':
    'Webbläsaren kan ta bort den när enheten får ont om utrymme - och Safari, för en webbplats som inte lagts till på hemskärmen, efter 7 dagar utan besök. Den kan hämtas igen.',
  'od.noSpace':
    'Inte tillräckligt med utrymme: webbläsaren ger den här webbplatsen {free}, och modellen behöver {size}. Frigör utrymme, eller välj en leverantör.',
  'od.deleteAskSearch':
    'Radera {model} ({size}) från den här enheten? Sökning efter betydelse stängs av och dess vektorer raderas. Du kan hämta den igen och slå på den.',
  'od.deleteAskVoice':
    'Radera {model} ({size}) från den här enheten? Taligenkänning på den här enheten upphör tills du hämtar den igen - ingen leverantör tar över.',
  'od.deleteAskImages':
    'Radera {model} ({size}) från den här enheten? Bilder på den här enheten stannar tills du laddar ned den igen - ingen leverantör tar över.',
  'od.deleteAskSpeech':
    'Radera {model} ({size}) från den här enheten? Dina röster på den här enheten slutar läsa tills du laddar ned den igen; enhetens röst läser i stället.',
  'od.deleteAskReader':
    'Ta bort {model} ({size}) från den här enheten? Den slutar läsa upp tills du laddar ned den igen; enhetens röst läser i stället.',
  'od.cloneFailed':
    'din röst på den här enheten kunde inte läsa det (enheten har kanske för lite minne)',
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
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Fråga',
  'mcp.mode.askAll': 'Fråga alltid',
  'mcp.mode.readOnly': 'Endast läsning',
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
  'outdated.data':
    'Dina data finns kvar här, på den här enheten. En nyare version av appen har tagit över dem, och den här äldre sidan kan inte läsa dem. Läs in igen för att få den nyare versionen.',
  'outdated.still':
    'Det här är fortfarande den äldre versionen. Stäng appens andra flikar och fönster, kontrollera att du är online och läs sedan in igen.',
  'app.crashed': 'Något gick fel på den här skärmen.',
  'app.resetChat': 'Återställ den här chatten',
  'pwa.offline':
    'Du är offline. Appen öppnas även utan nät, men svar kräver anslutning till leverantören.',
  'dec.title': 'Beslut',
  'dec.lead':
    'En liten, snabb modell besvarar agentens slutna frågor - behöver ett meddelande en plan, är arbetet klart - och lämnar dem åt chattens modell när den inte är säker.',
  'dec.off': 'Av',
  'dec.sends':
    'Varje fråga - ditt meddelande, planen, resultaten hittills - går till {provider} med din nyckel.',
  'dec.sendsServer':
    'Varje fråga går till din server {provider}, som måste returnera tokensannolikheter (logprobs); en server utan dem används inte.',
  'dec.sendsDevice':
    'Besvaras på den här enheten: inget skickas. En liten klassificerare - den svarar bara när den är säker.',
  'od.consentDecisions':
    '{size} från Hugging Face (huggingface.co), sparat i den här webbläsaren på den här enheten. Den körs här: det den läser skickas ingenstans för den. Den besvarar agentens slutna frågor bara när den är säker och lämnar resten åt chattens modell. Dess körmiljö ({runtime}) kommer från den här webbplatsen.',
  'od.deleteAskDecisions':
    'Ta bort {model} ({size}) från den här enheten? Beslut på den här enheten upphör tills du laddar ned den igen.',
  'self.chatModel': 'Chattmodell',
  'self.roleModel': 'Modell: {role}',
  'self.skill': 'Färdighet: {name}',
  'self.connectMcp': 'Anslut en MCP-server',
  'self.connectMcpText':
    'Lägger till en server efter adress. Nyckel eller inloggning skriver du själv in i appen.',
  'self.connectMcpNote': 'Anslut bara en server du litar på: det den svarar går till modellen.',
  'self.serverOff': 'Stäng av en MCP-server',
  'self.serverOffText': 'Servern finns kvar i listan; assistenten får inte längre dess verktyg.',
  'self.server': 'Server',
  'self.connectProvider': 'Öppna formuläret för att ansluta en leverantör',
  'self.connectProviderText': 'Nyckeln skriver du själv in där; assistenten ser den aldrig.',
  'self.provider': 'Leverantör',
  'self.openSettings': 'Öppna en sida i inställningarna',
  'self.openSettingsText': 'Visar sidan; ändrar inget i sig.',
  'self.page': 'Sida',
  'self.toolsWhere':
    'Du ser varje ändring innan den görs. Ställs in på fliken ”MCP-servrar” under ”Appinställningar”.',
}

export default sv
