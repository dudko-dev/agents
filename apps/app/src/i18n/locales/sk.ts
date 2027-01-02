import type { Catalog } from '../en.ts'

/** Slovenčina. Vykanie. */
const sk: Catalog = {
  'onb.title': 'Váš asistent priamo v prehliadači',
  'onb.lead':
    'Pripojte poskytovateľa modelov vlastným kľúčom API. Kľúč je zašifrovaný a uložený v tomto zariadení a posiela sa len tomuto poskytovateľovi.',
  'onb.pick': 'Vyberte poskytovateľa',
  'onb.more': 'Ďalších poskytovateľov môžete pripojiť neskôr v nastaveniach.',
  'prov.google': 'Modely Gemini. K dispozícii je bezplatný tarif.',
  'prov.anthropic': 'Modely Claude.',
  'prov.openai': 'Modely GPT.',
  'prov.openrouter': 'Jeden kľúč k modelom mnohých firiem.',
  'prov.deepseek': 'Modely DeepSeek.',
  'prov.qwen': 'Modely Qwen od Alibaba Cloud.',
  'prov.kimi': 'Modely Kimi od Moonshot AI.',
  'prov.cloudflareGateway':
    'Váš Cloudflare AI Gateway: modely mnohých poskytovateľov cez jednu adresu a k tomu obrázky a reč z Workers AI.',
  'prov.local':
    'Vaše vlastné servery kompatibilné s OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, brána: jeden alebo viac, na chat, obrázky alebo reč. Zvyčajne bez kľúča; na tomto počítači nič počítač neopustí.',
  'prov.localName': 'Váš server (kompatibilný s OpenAI)',
  'srv.add': 'Pridať server',
  'srv.edit': 'Upraviť',
  'srv.editTitle': 'Upraviť {server}',
  'srv.rowBlurb': 'Váš vlastný server kompatibilný s OpenAI.',
  'srv.removeConfirm':
    'Odstrániť {server}? Jeho adresa, kľúč, ďalšie hlavičky, zoznam modelov a vlastné hlasy sa vymažú z tohto zariadenia a hlasy vytvorené na ňom sa vymažú na serveri, ak to jeho API dovolí.',
  'srv.name': 'Názov',
  'srv.nameHint': 'Ako aplikácia nazýva tento server, napríklad „Ollama“ alebo „Obrázky“.',
  'srv.nameTaken': 'Tento názov už má iný z vašich serverov.',
  'srv.addressHelp':
    'https:// funguje s akýmkoľvek hostiteľom. Obyčajné http:// funguje len s localhost a 127.0.0.1: táto stránka beží cez https a prehliadač blokuje jej požiadavky na akúkoľvek inú http adresu (zmiešaný obsah).',
  'srv.keepSecret':
    'Nechajte prázdne, aby sa zachovala uložená hodnota. Zostane len, kým je adresa rovnaká.',
  'srv.headerName': 'Názov hlavičky',
  'srv.headerValue': 'Hodnota',
  'srv.headerAdd': 'Pridať hlavičku',
  'srv.headerRemove': 'Odstrániť túto hlavičku',
  'prov.webllmName': 'Chat v tomto zariadení',
  'prov.webllm':
    'Model na chat vo vašom prehliadači, stiahnutý raz z Hugging Face a GitHubu: bez kľúča a to, čo mu napíšete, zostane v zariadení. Len chat - bez obrázkov, hľadania na webe a hlasu cez neho.',
  'key.title': 'Pripojiť: {provider}',
  'key.apiKey': 'Kľúč API',
  'key.getKey': 'Kde získať kľúč',
  'key.show': 'Zobraziť',
  'key.hide': 'Skryť',
  'key.connect': 'Pripojiť',
  'key.checking': 'Overujem…',
  'key.back': 'Späť',
  'key.note':
    'Aplikácia overí kľúč tak, že si od poskytovateľa vyžiada zoznam modelov. Potom kľúč zašifrovane uloží v tomto prehliadači.',
  'key.required': 'Vyplňte toto pole.',
  'key.region': 'Región',
  'key.regionHint': 'Kľúč funguje len v regióne, v ktorom bol vytvorený.',
  'key.baseUrl': 'Adresa servera',
  'key.baseUrlHint':
    'Jeho adresa kompatibilná s OpenAI. Obyčajné http len na localhost alebo 127.0.0.1.',
  'key.baseUrlHintApp': 'Jeho adresa kompatibilná s OpenAI.',
  'key.plainHttp': 'Obyčajné http: kľúč a chat putujú touto sieťou nešifrované.',
  'key.apiKeyOptional': 'Kľúč API (voliteľný)',
  'key.apiKeyOptionalHint': 'Len ak ho server vyžaduje. Posiela sa iba na túto adresu.',
  'key.window': 'Kontextové okno (tokeny)',
  'key.windowHint':
    'Zadajte okno, s ktorým bol server spustený (ako, povie pomocník nižšie). Prázdne: čo uvádza server, inak 4 096.',
  'key.tools': 'Volania nástrojov',
  'key.toolsHint': 'Ak si nie ste istí, nechajte prvú: funguje s akýmkoľvek modelom.',
  'key.images': 'Obrázky',
  'key.imageModel': 'Model obrázkov (voliteľné)',
  'key.imageModelHint':
    'Model na vašom serveri, ktorý vytvára obrázky (POST /v1/images/generations). Prázdne: v zozname sa nájde model, ktorého názov to hovorí.',
  'key.imageEdits': 'Referenčné obrázky',
  'key.speechModel': 'Model reči (voliteľné)',
  'key.speechModelHint':
    'Model, ktorým váš server číta nahlas (POST /v1/audio/speech), napríklad tts-1-hd. Prázdne: v zozname sa nájde model, ktorého názov to hovorí.',
  'key.headers': 'Ďalšie hlavičky (voliteľné)',
  'key.headersHint':
    'Posielajú sa len na adresu tohto servera - napríklad CF-Access-Client-Id a CF-Access-Client-Secret pre bránu za Cloudflare Access. Taká brána musí v nastaveniach CORS povoliť aj pôvod tejto stránky.',
  'cfg.address': 'Adresa brány',
  'cfg.addressHint':
    'Adresa vašej brány na vašej doméne, napríklad https://ai.example.com - s /compat aj bez.',
  'cfg.token': 'Token brány (voliteľné)',
  'cfg.tokenHint':
    'Len pre bránu s overovaním: AI Gateway → vaša brána → Settings → Authenticated Gateway → Create token. Posiela sa ako cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (voliteľné)',
  'cfg.accessIdHint':
    'Len pre bránu za Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (voliteľné)',
  'cfg.accessSecretHint':
    'Zobrazí sa iba raz, pri vytvorení servisného tokenu. Vyplňte obe polia Access, alebo žiadne.',
  'cfg.imageModel': 'Model pre obrázky (voliteľné)',
  'cfg.imageModelHint':
    'ID modelu Workers AI, napríklad @cf/black-forest-labs/flux-1-schnell. Zoznam brány neuvádza žiadny obrazový model, preto sa niekoľko známych ponúka aj tak.',
  'cfg.help':
    'Použite bránu na vlastnej doméne (AI Gateway → vaša brána → Domains), ktorá povoľuje {origin}. Prehliadač nemôže volať gateway.ai.cloudflare.com: nedovolí inej stránke čítať svoje odpovede.',
  'cfg.docs': 'Dokumentácia Cloudflare AI Gateway',
  'region.international': 'Medzinárodný',
  'region.singapore': 'Medzinárodný (Singapur)',
  'region.china': 'Čína',
  'region.beijing': 'Čína (Peking)',
  'opt.toolsPrompted': 'Pomocou pokynov (akýkoľvek model)',
  'opt.toolsNative': 'Natívne volanie funkcií',
  'opt.imagesNo': 'Modely čítajú len text',
  'opt.imagesYes': 'Modely čítajú aj obrázky',
  'opt.editsNo': 'Len z opisu',
  'opt.editsYes': 'Aj z vašich obrázkov (/v1/images/edits)',
  'local.note':
    'Na overenie adresy si aplikácia vyžiada od servera zoznam modelov. Adresa a kľúč sa potom uložia zašifrované v tomto prehliadači.',
  'local.test': 'Otestovať pripojenie',
  'local.testing': 'Testujem…',
  'local.testOk': 'Server na {url} odpovedá. Modely: {count} - {models}',
  'local.testImages': 'Vytvára obrázky: {models}',
  'local.help.title': 'Ako spustiť server pre túto stránku',
  'local.help.intro':
    'Aplikácia volá server priamo z tejto stránky: nič nejde cez nikoho iného. Spustite server, povoľte mu túto stránku ({origin}) a potom zadajte jeho adresu vyššie.',
  'local.help.address': 'Adresa:',
  'local.help.allow': 'Povoľte mu túto stránku:',
  'local.help.ollamaMac': 'Aplikácia pre macOS: spustite toto a potom reštartujte Ollama:',
  'local.help.ollamaLinux':
    'Služba v Linuxe: spustite systemctl edit ollama.service, pridajte tento riadok pod [Service], potom systemctl daemon-reload a reštartujte Ollama:',
  'local.help.lmstudioApp':
    'V aplikácii: Developer → Server Settings → Enable CORS. Alebo spustite server takto:',
  'local.help.llamaNote':
    'Prijíma každú stránku, pokiaľ nebeží s --tools, --agent alebo MCP; novšie zostavenia počúvajú na porte 9931.',
  'local.help.window':
    'Nastavte kontextové okno, ktoré server naozaj používa (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge a Firefox sa môžu opýtať, či tento web smie pristupovať k zariadeniam vo vašej sieti: povoľte to.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) nedovolí webu pristupovať k serveru na vašom počítači: použite Chrome, Edge alebo Firefox.',
  'local.help.lan':
    'Server na inom počítači vo vašej sieti (http://192.168…) odmietajú prehliadače aj bezpečnostné pravidlá aplikácie: dajte mu adresu https.',
  'local.help.more': 'Viac v sprievodcovi aplikáciou',
  'err.unauthorized':
    'Poskytovateľ kľúč neprijal ({status}). Skontrolujte, či je skopírovaný celý.',
  'err.forbidden': 'Kľúč k tomu nemá prístup (403). Skontrolujte jeho oprávnenia.',
  'err.rateLimited':
    'Poskytovateľ zatiaľ odmieta (429): priveľa požiadaviek alebo vyčerpaná kvóta.',
  'err.noBalance':
    'Poskytovateľ odmietol: zostatok účtu je vyčerpaný ({status}). Dobite ho u poskytovateľa a skúste to znova.',
  'err.contentFilter':
    'Filter obsahu poskytovateľa túto požiadavku odmietol ({status}). Formulujte ju inak a skúste to znova.',
  'err.notFound': 'Poskytovateľ túto adresu nepozná (404).',
  'err.server': 'Poskytovateľ odpovedal chybou ({status}). Skúste to o chvíľu znova.',
  'err.network':
    'Poskytovateľa sa nepodarilo zastihnúť. Skontrolujte pripojenie; požiadavku môže blokovať aj rozšírenie prehliadača.',
  'err.offline': 'Nie ste pripojení na internet. Pripojte sa a skúste to znova.',
  'err.noModels':
    'Kľúč funguje, ale poskytovateľ nemá konverzačný model, ktorý vie volať nástroje.',
  'err.badResponse': 'Poskytovateľ odpovedal inak, než aplikácia čakala.',
  'err.invalidCredential':
    'Niektoré údaje nemajú tvar, ktorý poskytovateľ používa. Skontrolujte ich a skúste to znova.',
  'err.localUnreachable':
    'Na {url} nič neodpovedalo. Skontrolujte, či server beží na tejto adrese a porte. V Safari sa web k vášmu počítaču nedostane: použite Chrome, Edge alebo Firefox.',
  'err.localCors':
    'Server na {url} odpovedal, ale túto stránku odmietol (CORS). Povoľte mu {origin} - {fix} - a reštartujte ho.',
  'err.localBlocked':
    'Prehliadač tomuto webu nedovolí prístup k {url}. Povoľte prístup k sieti alebo k tomuto zariadeniu v nastaveniach webu (vedľa panela s adresou) a skúste to znova.',
  'err.localUrlInvalid': 'Toto nie je adresa servera. Zadajte napríklad http://localhost:11434/v1.',
  'err.localUrlScheme': 'Možno použiť len adresy http:// a https://.',
  'err.localUrlInsecure':
    'Obyčajné http funguje len na localhost alebo 127.0.0.1 (tento počítač): inde ho prehliadače zo stránky https odmietajú, rovnako ako bezpečnostné pravidlá aplikácie. Pre server na inom počítači použite https.',
  'err.localUrlUserinfo':
    'Nevkladajte do adresy používateľské meno ani heslo: kľúč zadajte do jeho vlastného poľa.',
  'err.localUrlQuery': 'Zadajte adresu bez ? alebo #.',
  'err.localUrlOutside':
    'Aplikácia neodoslala požiadavku mimo adresy servera ({base}): kľúč dostáva iba táto adresa.',
  'err.localImageElsewhere':
    'Váš server odpovedal obrázkom na inej adrese. Aplikácia berie obrázky len zo samotného servera.',
  'err.localWindow': 'Kontextové okno je počet tokenov, od 2 048 vyššie.',
  'err.localNoModels':
    'Server odpovedá, ale neuvádza žiadny použiteľný model - ani na chat, ani na obrázky, ani na reč. Najprv nejaký načítajte (napríklad ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access potrebuje Client ID aj Client Secret. Vyplňte obe polia, alebo obe nechajte prázdne.',
  'err.cfHost':
    'Prehliadač nemôže volať gateway.ai.cloudflare.com: nedovolí stránke {origin} čítať svoje odpovede (CORS). Použite bránu na vlastnej doméne (AI Gateway → vaša brána → Domains).',
  'err.cfCors':
    'Brána na {url} odpovedala, ale túto stránku odmietla (CORS). Musí povoliť {origin}. Ak je za Cloudflare Access, skontrolujte aj Client ID a Client Secret.',
  'err.cfUnreachable': 'Na {url} nič neodpovedalo. Skontrolujte adresu brány a pripojenie.',
  'err.cfRefused':
    'Brána odmietla prístup ({status}). Skontrolujte token brány a Client ID a Client Secret služby Cloudflare Access.',
  'err.cfUrlInvalid': 'Toto nie je adresa brány. Zadajte napríklad https://ai.example.com.',
  'err.cfModel':
    'Model pre obrázky je ID vo Workers AI, napríklad @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Túto hlavičku nemožno poslať: {name}. Použite jednoduchý názov (písmená, číslice, pomlčky), ktorý prehliadač povoľuje, s hodnotou na jednom riadku.',
  'err.serverSaid': '{server}: server odpovedal chybou ({status}): „{message}“',
  'err.localRun':
    'Váš server neodpovedal. Skontrolujte, či stále beží a prijíma túto stránku (Nastavenia → Poskytovatelia).',
  'err.run':
    'Odpoveď sa nepodarilo dokončiť. Skúste to znova; ak sa to opakuje, skontrolujte poskytovateľa a jeho modely v nastaveniach.',
  'err.runContext':
    'Táto konverzácia je pre {model} príliš dlhá (jeho okno má ~{window} tokenov), aj keď sa skoršia časť zhrnie. Začnite nový chat alebo vyberte model s väčším oknom.',
  'err.runContextNoSize':
    'Táto konverzácia je príliš dlhá pre okno modelu {model}, aj keď sa skoršia časť zhrnie. Začnite nový chat alebo vyberte model s väčším oknom.',
  'err.runOverhead':
    'Samotné pokyny a nástroje agenta potrebujú asi {tokens} tokenov, viac, než sa zmestí do okna modelu {model}. Vyberte model s väčším oknom alebo vypnite niektoré servery MCP a zručnosti.',
  'err.runNoPlan':
    '{model} nedodržal formát agenta: nenapísal plán, ktorý by agent vedel prečítať. Skúste to znova alebo vyberte silnejší model.',
  'err.runCutOff':
    '{model} bol prerušený na {tokens} tokenoch skôr, než dokončil plán. Vyberte silnejší model alebo model s väčším oknom.',
  'err.runCutAssumed':
    '{model} bol odrezaný na {tokens} tokenoch, kým dokončil plán: jeho podiel okna {window} tokenov, ktoré aplikácia predpokladala, lebo {server} žiadne neuvádza. Ak ho server spúšťa s väčším oknom, zadajte ho v jemných nastaveniach tohto modelu.',
  'err.runNoAnswer':
    '{model} nenapísal žiadnu odpoveď. Skúste to znova alebo vyberte silnejší model.',
  'err.toolsRefused':
    '{server} odmietol volania nástrojov pre {model}. V Nastavenia → Poskytovatelia nastavte volania nástrojov na „Pomocou pokynov“, alebo vyberte iný model.',
  'tiers.title': 'Modely',
  'tiers.providerTitle': 'Modely poskytovateľa {provider}',
  'tiers.lead': 'Vybrané pre vás z ponuky {provider}. Každý môžete zmeniť.',
  'tiers.leadAll':
    'Vybrané pre vás z ponuky vašich poskytovateľov. Pre každú rolu môžete zvoliť akýkoľvek model ktoréhokoľvek z nich.',
  'tiers.providerLead':
    'Model, ktorý {provider} dáva každej role. Zvoľte niektorý z jeho modelov a použije sa pre túto rolu.',
  'tiers.allRoles': 'Roly naprieč všetkými poskytovateľmi',
  'tiers.smart': 'Múdry',
  'tiers.smartHint': 'Plánuje prácu a píše odpoveď.',
  'tiers.medium': 'Vyvážený',
  'tiers.mediumHint': 'Robí väčšinu práce.',
  'tiers.cheap': 'Rýchly',
  'tiers.single':
    'Chat používa na všetko model {model}. Tieto tri platia znova, keď v chate zvolíte „Automaticky“.',
  'tiers.cheapHint': 'Jednoduché kroky za najnižšiu cenu.',
  'tiers.thinkingHint': 'Voľba priamo v chate má prednosť.',
  'tiers.thinkingDevice': 'Na tomto zariadení: určuje to model, nie tu.',
  'tiers.acrossHint':
    'Každá rola sa vyberá zo všetkých vašich poskytovateľov: najsilnejší model pre „Múdry“, najvýhodnejší pre „Vyvážený“, najlacnejší pre „Rýchly“. Každé volanie ide k svojmu poskytovateľovi, s jeho vlastným kľúčom.',
  'tiers.fallback':
    'Vami zvolený model {model} ({provider}) teraz nie je dostupný, preto pre túto rolu platí „Automaticky“.',
  'tiers.inUse': 'Používané',
  'tiers.inUseHere': 'Používa sa',
  'tiers.inUseElsewhere': 'Používa sa: {model} · {provider}',
  'tiers.auto': 'Automaticky',
  'tiers.chooseHere': 'Zvoľte model…',
  'tiers.window': 'kontext: {tokens} tokenov',
  'tiers.count': {
    one: '{count} vhodný model',
    few: '{count} vhodné modely',
    many: '{count} vhodného modelu',
    other: '{count} vhodných modelov',
  },
  'tiers.reused':
    'Tento poskytovateľ má menej ako tri vhodné modely, takže jeden model zastáva viac rolí.',
  'tiers.updated': 'Zoznam z {date}',
  'tiers.refresh': 'Obnoviť zoznam',
  'tiers.continue': 'Začať konverzáciu',
  'use.title': 'Používané modely',
  'use.lead':
    'Používajú sa len modely zapnuté tu: z nich vyberá „Automaticky“ a len tie aplikácia ponúka. Zapnutá skupina prijíma aj modely, ktoré do nej server pridá.',
  'use.choose': 'Vybrať modely',
  'use.needed': {
    one: '{server} ponúka {count} model. Vyberte, ktoré smie aplikácia používať. Dovtedy sa používajú len modely, ktoré ste si sami vybrali.',
    few: '{server} ponúka {count} modely. Vyberte, ktoré smie aplikácia používať. Dovtedy sa používajú len modely, ktoré ste si sami vybrali.',
    many: '{server} ponúka {count} modelu. Vyberte, ktoré smie aplikácia používať. Dovtedy sa používajú len modely, ktoré ste si sami vybrali.',
    other:
      '{server} ponúka {count} modelov. Vyberte, ktoré smie aplikácia používať. Dovtedy sa používajú len modely, ktoré ste si sami vybrali.',
  },
  'use.noChat':
    'Žiadny zo zapnutých modelov servera {server} nevie viesť chat. Vyberte, ktoré modely smie aplikácia používať.',
  'use.allUsed': {
    one: 'Používa sa {count} model',
    few: 'Používajú sa všetky {count} modely',
    many: 'Používa sa všetkých {count} modelu',
    other: 'Používa sa všetkých {count} modelov',
  },
  'use.some': 'Používané: {used} z {total}',
  'use.all': 'Všetky',
  'use.none': 'Žiadny',
  'use.group': 'Používať všetky modely skupiny {group}',
  'use.model': 'Používať {model}',
  'use.other': 'Bez skupiny',
  'use.count': '{used} z {total}',
  'use.named': 'Nastavené v nastaveniach servera',
  'use.pinned': 'Vždy sa používa: na obrázky a reč',
  'unavail.message': 'Model {model} ({tier}) nie je s týmto kľúčom dostupný.',
  'unavail.noBalance': '{model} ({tier}): zostatok účtu {provider} je vyčerpaný.',
  'unavail.refused': '{model} ({tier}): {provider} kľúč neprijal.',
  'unavail.action': 'Vybrať iný model',
  'reason.newest': 'najnovší {family}',
  'reason.newestPreview': 'najnovší {family}, predbežná verzia',
  'reason.cheapest': 'najlacnejší z tých, ktoré volajú nástroje',
  'reason.priciest': 'najdrahší, a teda asi najschopnejší',
  'reason.middle': 'cenou medzi zvyšnými dvoma',
  'reason.nearest': 'najbližší zo zvyšných',
  'reason.reused': 'rovnaký ako „{tier}“',
  'reason.only': 'jediný vhodný model',
  'reason.override': 'vaša voľba',
  'reason.across': '{reason}, najlepší z vašich poskytovateľov pre túto rolu',
  'chat.emptyTitle': 'S čím pomôcť?',
  'chat.voiceMessage': 'Hlasová správa',
  'chat.notHere':
    'Tento chat na tomto zariadení nie je. Chaty sa ukladajú v prehliadači, v ktorom vznikli: odkaz na chat ho otvorí len tam.',
  'chats.stops': 'Odpovede sa ešte píšu. Týmto ich zastavíte.',
  'chat.emptyLead':
    'Pýtajte sa v akomkoľvek jazyku. Na presné odpovede — súčty, dátumy, upratanie zoznamu — viem spustiť malý program.',
  'chat.try1': 'Koľko dní zostáva do konca roka?',
  'chat.try2': 'Zoraď tento zoznam a odstráň duplicity: hruška, jablko, figa, jablko, kivi, hruška',
  'chat.try3': 'Pomôž mi napísať zdvorilé odmietnutie pozvania',
  'chat.orchestrate': 'Spustiť úlohu ako graf agentov',
  'chat.orchestrateHint': 'Opíšte úlohu pre graf agentov.',
  'chat.orchestrateExample':
    'Porovnaj tri programovacie jazyky pre backend:\n1. Zhromaždi informácie o najpopulárnejších jazykoch\n2. Vyber prvé 3 a paralelne vyber kritériá na hodnotenie jazyka\n3. Paralelne ohodnoť vybrané jazyky\n4. Nechaj hodnotenia posúdiť kritikov\n5. Zostav výsledok do peknej HTML tabuľky',
  'chat.settings': 'Nastavenia',
  'chat.provider': 'Poskytovateľ',
  'chat.auto': 'Automaticky',
  'chat.autoAcross': 'Automaticky naprieč poskytovateľmi',
  'chat.autoAcrossShort': 'Automaticky · všetci',
  'chat.thinkingFallback': 'Predvolené ({level} nie je pre tieto modely k dispozícii)',
  'chat.fitDone':
    'Prepnuté na {model} (okno ~{window} tokenov): skoršiu konverzáciu zhrnul {by}, aby sa zmestila.',
  'chat.fitTooLong':
    'Prepnuté na {model} (okno ~{window} tokenov): aj po zhrnutí modelom {by} je táto konverzácia preň príliš dlhá. Začnite nový chat alebo vyberte model s väčším oknom.',
  'chat.fitNone':
    'Táto konverzácia je pre {model} príliš dlhá (okno ~{window} tokenov) a žiadny pripojený model ju nedokázal zhrnúť. Začnite nový chat alebo vyberte model s väčším oknom.',
  'chat.runWindow': 'okno ~{tokens}',
  'chat.runWindowCompacted': 'okno ~{tokens} · zhustené',
  'chat.fitOverhead':
    'Okno modelu {model} (~{window} tokenov) je príliš malé už len na pokyny a nástroje asistenta (asi {tokens} tokenov). Vyberte model s väčším oknom.',
  'chat.fitOverheadDevice':
    'Okno modelu {model} (~{window} tokenov) je príliš malé na pokyny a nástroje asistenta na tomto zariadení (asi {tokens} tokenov). Vyberte model s väčším oknom.',
  'chat.noFileWritten': 'V tejto odpovedi nebol zapísaný žiadny súbor.',
  'chat.tooSmall': 'na tento chat príliš malý',
  'chat.noToolCalls': 'nástroje pomocou pokynov',
  'models.showAll': 'Zobraziť všetky modely',
  'models.hideUnfit': 'Skryť modely, ktoré nezvládnu agenta',
  'models.hiddenNote':
    'Skryté modely, ktoré nezvládnu agenta: {count}. Zapnite, aby ste ich videli aj s dôvodom; vybrať niektorý môžete aj tak.',
  'models.whyNotChat': 'nie je chatovací model',
  'models.whyNoTools': 'bez volaní nástrojov',
  'models.whyTooSmall': 'na agenta príliš malý',
  'picker.title': 'Vyberte model',
  'picker.open': 'Hľadať vo všetkých modeloch…',
  'picker.search': 'Hľadať modely',
  'picker.pinned': 'Pripnuté',
  'picker.recent': 'Nedávne',
  'picker.pin': 'Pripnúť {model}',
  'picker.unpin': 'Odopnúť {model}',
  'picker.none': 'Žiadny model nezodpovedá „{query}“.',
  'picker.tools': 'nástroje',
  'picker.vision': 'obrázky',
  'chat.allModels': 'Všetky modely…',
  'files.add': 'Pridať súbory',
  'files.downloadAll': 'Stiahnuť všetko (.zip)',
  'files.clear': 'Vymazať všetky súbory',
  'files.clearConfirm': 'Vymazať všetky súbory z tohto zariadenia? Nedá sa to vrátiť späť.',
  'files.note': 'Súbory zostávajú v tomto prehliadači. Asistent ich môže čítať a vytvárať nové.',
  'files.tooLarge': 'Súbor {name} je väčší ako {mb} MB, preto nebol pridaný.',
  'files.tooManyPixels': 'Obrázok {name} má viac ako {mp} megapixelov, preto nebol pridaný.',
  'files.originalNotKept':
    'Súbor {name} je väčší ako {mb} MB, preto sa v tomto zariadení uložil len jeho text - originál uložený nebol.',
  'files.quota':
    'V tomto prehliadači už nie je miesto pre {name}. Vymažte niektoré súbory a skúste to znova.',
  'files.failed': 'Súbor {name} sa nepodarilo uložiť.',
  'files.zipTooLarge':
    'Súbory majú spolu viac ako {mb} MB: to je na jeden archív v tomto prehliadači priveľa. Stiahnite ich jednotlivo.',
  'files.zipFailed': 'Archív sa nepodarilo vytvoriť.',
  'pdf.scanSeen': 'Sken · strany, ktoré asistent vidí: {shown} z {total}',
  'pdf.scanNoImages': 'Sken · tento model chatu nečíta obrázky, takže ho asistent nevidí',
  'pdf.mixedSeen': 'Naskenované strany, ktoré asistent vidí ako obrázky: {shown} z {pages}',
  'pdf.mixedNoImages': 'Naskenované strany, ktoré tento model chatu neprečíta: {pages}',
  'pdf.scanReading': 'Číta sa sken {name}: strana {page} z {total}',
  'pdf.scanStop': 'Zastaviť',
  'pdf.scanUnreadable': 'Toto PDF je sken a žiadnu jeho stranu sa nepodarilo prečítať ako obrázok.',
  'pdf.scanProtected':
    'Toto PDF je chránené heslom alebo obmedzeniami, preto sa jeho naskenované strany tu nedajú prečítať. Kópiu uloženú bez ochrany (napríklad vytlačenú do PDF) prečítať možno.',
  'pdf.scanStopped': 'Zastavené: z {name} sa nič nepriložilo.',
  'pdf.failed':
    'Toto PDF sa nepodarilo prečítať. Môže byť poškodené, chránené heslom alebo príliš veľké.',
  'att.noImages':
    'Model chatu nevie čítať obrázky. Vyberte v Nastaveniach iný model alebo obrázok opíšte slovami.',
  'att.noFiles': 'Model chatu nevie čítať tento druh súboru. Vložte namiesto toho jeho text.',
  'img.title': 'Obrázky',
  'img.lead':
    'Asistent môže vytvárať obrázky pomocou obrazového modelu pripojeného poskytovateľa. Každý obrázok sa platí vaším kľúčom.',
  'img.leadOff':
    'Asistent môže vytvárať obrázky pomocou obrazového modelu pripojeného poskytovateľa (každý obrázok sa platí vaším kľúčom), vášho vlastného servera alebo na tomto zariadení.',
  'img.leadServer':
    'Asistent vytvára obrázky pomocou obrazového modelu vášho servera {server}. Beží tam: žiadny poskytovateľ za to neúčtuje váš kľúč.',
  'img.leadGateway':
    'Asistent vytvára obrázky obrazovým modelom Workers AI cez váš Cloudflare AI Gateway. Cloudflare ich účtuje na váš účet.',
  'img.leadDevice':
    'Asistent vytvára obrázky pomocou {model} na tomto zariadení. Beží tu: zadarmo a po stiahnutí modelu aj offline.',
  'img.off': 'Vypnuté',
  'img.model': 'Obrazový model',
  'img.auto': 'Automaticky: {model}',
  'img.none':
    'Žiadny z pripojených poskytovateľov tu nevie vytvárať obrázky. Vedia to Google AI, OpenAI, OpenRouter a Cloudflare AI Gateway.',
  'img.noModel': 'Tento kľúč {provider} nemá žiadny obrazový model.',
  'img.pictures': 'Keď požiadam o obrázok',
  'img.picturesAsk': 'Opýtať sa ma',
  'img.picturesGenerate': 'Vždy generovať',
  'img.picturesDraw': 'Vždy kresliť',
  'img.picturesNote':
    '„Opýtať sa ma“: raz za chat sa asistent opýta, či má obrázok vygenerovať (čerpá kvótu obrázkov tohto kľúča), alebo ho nakresliť ako SVG.',
  'img.picturesNoteServer':
    '„Opýtať sa ma“: raz za chat sa asistent opýta, či má obrázok vygenerovať (urobí ho váš server), alebo ho nakresliť ako SVG.',
  'img.picturesNoteGateway':
    'Spýtať sa: raz za chat sa asistent spýta, či má obrázok vygenerovať (urobí ho vaša brána, účtuje Cloudflare), alebo nakresliť ako SVG.',
  'img.picturesNoteDevice':
    '„Opýtať sa ma“: raz za chat sa asistent opýta, či má obrázok vygenerovať (vznikne na tomto zariadení, zadarmo), alebo ho nakresliť ako SVG.',
  'img.deviceNote':
    'Obrázky vytvára {model} v tomto zariadení: popis sa nikam neposiela a je to zadarmo. Obrázok má 384 × 384 pixelov a trvá niekoľko minút; chat ukazuje, ako ďaleko je, s tlačidlom Zastaviť.',
  'img.deviceNoteCpu':
    'Obrázky vytvára {model} v tomto zariadení: popis sa nikam neposiela a je to zadarmo. Obrázok má 512 × 512 pixelov a trvá niekoľko minút; chat ukazuje, ako ďaleko je, s tlačidlom Zastaviť.',
  'img.deviceNote512':
    'Obrázky vytvára {model} v tomto zariadení: popis sa nikam neposiela a je to zadarmo. Obrázok má 512 × 512 pixelov a trvá niekoľko minút; chat ukazuje, ako ďaleko je, s tlačidlom Zastaviť.',
  'img.deviceNote1024':
    'Obrázky vytvára {model} v tomto zariadení: popis sa nikam neposiela a je to zadarmo. Obrázok má 1024 × 1024 pixelov a trvá niekoľko minút; chat ukazuje, ako ďaleko je, s tlačidlom Zastaviť.',
  'img.deviceOffer':
    'Obrázky sa dajú vytvárať aj v tomto zariadení, bez poskytovateľa a bez odosielania: stiahnite {model} ({size}) nižšie a potom hore zvoľte „{option}“. Beží na grafickom čipe a jeden obrázok trvá niekoľko minút.',
  'img.deviceModel': 'Model v tomto zariadení',
  'img.deviceOfferCpu':
    'Obrázky sa dajú vytvárať aj v tomto zariadení, bez poskytovateľa a bez odosielania: stiahnite {model} ({size}) nižšie a potom hore zvoľte „{option}“. Beží na procesore a jeden obrázok trvá niekoľko minút.',
  'img.deviceAbsent':
    'Obrázky sa majú vytvárať v tomto zariadení, ale {model} tu nie je - bol odstránený, vymazal ho prehliadač, alebo ide o iné zariadenie. Stiahnite ho nižšie alebo zvoľte poskytovateľa: dovtedy sa obrázky nevytvárajú.',
  'img.deviceMaking': 'Obrázok sa vytvára v tomto zariadení: {percent} %',
  'img.deviceLoading': 'Načítava sa {model} v tomto zariadení…',
  'img.references':
    'Pri obrázku s vami alebo s niečím, čo ukážete (priložená fotka, obrázok z vašich súborov), asistent pošle tento obrázok spolu s popisom službe {provider}, aby sa mu výsledok podobal.',
  'img.noReferences':
    'Tento obrázkový model pracuje len so slovami: priloženú fotku použiť nemôže, takže obrázok s vami sa vám nebude podobať.',
  'img.refused': 'Obrázok nevznikol. {reason}',
  'search.title': 'Vyhľadávanie na webe',
  'search.lead':
    'Asistent dokáže hľadať na webe, keď otázka potrebuje aktuálne fakty. Výsledky sa zobrazia pod jeho krokom a odpoveď ich cituje; výsledok sa otvorí na novej karte. Samotná aplikácia nenačítava žiadnu stránku.',
  'search.on': 'Hľadať na webe',
  'search.model': 'Model, ktorý vyhľadáva',
  'search.noModel': 'Tento kľúč {provider} neuvádza žiadny model, ktorý vie vyhľadávať.',
  'search.sends':
    'Vyhľadávanie posiela {provider} len dopyt, ktorý napíše asistent - nikdy vašu konverzáciu ani vaše súbory - s vaším kľúčom {provider}.',
  'search.costGoogle':
    'Každé hľadanie je krátke volanie Gemini s Google Search. Bezplatná úroveň Googlu umožňuje asi 20 hľadaní denne na model a kľúč; niektoré modely a novšie účty nemajú žiadne bezplatné hľadania.',
  'search.costAnthropic':
    'Anthropic účtuje 10 USD za 1 000 hľadaní. Správca účtu môže vyhľadávanie na webe vypnúť.',
  'search.costOpenai':
    'OpenAI účtuje 10 USD za 1 000 hľadaní s uvažujúcim modelom, 25 USD bez neho.',
  'search.costOpenrouter':
    'OpenRouter strháva každé hľadanie z vašich kreditov (asi 0,007 USD s vyhľadávaním Exa), aj s bezplatným modelom.',
  'search.costKimi': 'Moonshot AI účtuje 0,005 USD za hľadanie.',
  'search.costQwen':
    'Model Studio účtuje každé hľadanie: 10 USD za 1 000 v Singapure, asi 0,57 USD za 1 000 v Pekingu.',
  'search.tokens':
    'Tokeny vyhľadávacieho modelu sú navyše; započítavajú sa do spotreby odpovede, poplatky za hľadanie nie.',
  'search.failed':
    'Vyhľadávanie na webe neprebehlo ({model}). {reason} Odpoveď pokračovala bez neho.',
  'search.quota':
    'Kvóta hľadania tohto modelu na tomto kľúči je zatiaľ vyčerpaná ({status}), alebo ju tarifa kľúča nemá.',
  'search.notOffered':
    'Tento model nie je pre tento kľúč dostupný ({status}): vyberte iný model na vyhľadávanie.',
  'search.disabled': 'Vyhľadávanie na webe je pre tento účet vypnuté; jeho správca ho môže zapnúť.',
  'search.action': 'Nastavenia vyhľadávania',
  'voice.title': 'Hlas',
  'voice.lead': 'Hovorte namiesto písania a počúvajte odpovede.',
  'voice.stt': 'Reč na text',
  'voice.sttNone':
    'Žiadny z vašich poskytovateľov tu neprevádza reč na text (Google, OpenAI, OpenRouter a Cloudflare AI Gateway áno).',
  'voice.sttModel': 'Model reči na text',
  'voice.sttSound':
    'Zvuk ide do {provider} s vaším kľúčom, len keď použijete mikrofón alebo priložíte nahrávku. To, čo počuje mikrofón, sa v zariadení neuchováva.',
  'voice.sttCostOpenai': 'OpenAI účtuje za minútu zvuku: asi $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google účtuje zvuk ako vstupné tokeny modelu (asi 25 za sekundu); bezplatný kľúč má denný limit.',
  'voice.sttCostOpenrouter':
    'V tomto zariadení sa nahrávka prevedie na súbor WAV; OpenRouter ju odovzdá poskytovateľovi zvoleného modelu, ktorý je požiadaný, aby zapísal len to, čo odznelo. Účtuje sa ako zvukový vstup tohto modelu, za ceny, ktoré preň OpenRouter uvádza.',
  'voice.dictation': 'Diktovanie: mikrofón v poli správy',
  'voice.engine': 'Rozpoznáva',
  'voice.engineProvider': '{provider}, s vaším kľúčom',
  'voice.engineGateway': 'Váš Cloudflare AI Gateway',
  'voice.engineBrowser': 'Vlastná rečová služba prehliadača',
  'voice.engineBrowserNote':
    'So službou prehliadača ide váš hlas k jeho výrobcovi – Googlu v Chrome, Applu v Safari – nie k poskytovateľovi, ktorého ste pripojili.',
  'voice.readTitle': 'Predčítanie',
  'voice.read': 'Tlačidlo Vypočuť pri každej odpovedi',
  'voice.readBy': 'Číta',
  'voice.readDevice': 'Hlasy tohto zariadenia (zadarmo)',
  'voice.readDeviceNote':
    'Väčšina hlasov prehliadača je v tomto zariadení a funguje offline; online hlas (označený) posiela text výrobcovi prehliadača.',
  'voice.online': 'online',
  'voice.readProvider': 'Hlas {provider}',
  'voice.readClone': 'Váš hlas v tomto zariadení',
  'voice.readModel': 'Hlasový model v tomto zariadení',
  'voice.cloneNote':
    '{voice} číta po anglicky v tomto zariadení: nič sa neposiela. Iné jazyky číta hlas zariadenia nižšie. Prvá časť chvíľu trvá.',
  'voice.modelNote':
    '{model} číta v tomto zariadení zvoleným hlasom: nič sa neposiela a je to zadarmo. Jazyk, ktorý nemá, prečíta hlas zariadenia nižšie. Prvá časť chvíľu trvá.',
  'voice.cloneOther':
    'Váš hlas v tomto zariadení hovorí len po anglicky: toto prečítal hlas zariadenia.',
  'voice.modelOther': '{model} týmto jazykom nehovorí: prečítal to hlas zariadenia.',
  'voice.readSends':
    'Text odpovede ide do {provider} s vaším kľúčom zakaždým, keď stlačíte Vypočuť.',
  'voice.readSendsServer':
    'Text odpovede ide na váš server {provider} zakaždým, keď stlačíte Vypočuť.',
  'voice.readSendsGateway':
    'Text odpovede ide cez váš Cloudflare AI Gateway zakaždým, keď stlačíte Vypočuť.',
  'voice.sttSoundGateway':
    'Zvuk ide cez váš Cloudflare AI Gateway, len keď použijete mikrofón alebo priložíte nahrávku. To, čo počuje mikrofón, sa v zariadení neuchováva.',
  'voice.sttCostCloudflare':
    'Workers AI účtuje za minútu zvuku: asi $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI účtuje za prečítaný text: $0.015 (aura-1) alebo $0.030 (aura-2) za tisíc znakov.',
  'voice.ttsModel': 'Model textu na reč',
  'voice.ttsCostOpenai':
    'OpenAI účtuje prečítaný text: asi $0.015 za minútu (gpt-4o-mini-tts), $15 za milión znakov (tts-1).',
  'voice.ttsCostGoogle':
    'Google účtuje reč ako výstupné tokeny modelu; bezplatný kľúč má denný limit.',
  'voice.voice': 'Hlas',
  'voice.voiceDefault': 'predvolený hlas prehliadača',
  'voice.noDeviceVoice':
    'Tento prehliadač nemá hlas pre tento jazyk: odpovede sa čítajú predvoleným hlasom.',
  'voice.cannotRead':
    'Tento prehliadač nevie predčítať. Zvoľte hlas poskytovateľa alebo iný prehliadač.',
  'voice.failed': 'Prevod reči na text nefungoval: {reason}',
  'voice.ttsCostLocal': 'Zadarmo: číta váš vlastný server.',
  'voice.readFallback':
    'Váš server neodpovedal, preto sa táto odpoveď číta hlasom tohto zariadenia.',
  'voice.readReplaced':
    '{provider} teraz nemá k dispozícii žiadny hlas, preto sa táto odpoveď číta iným hlasom.',
  'voice.readFailed': 'Predčítanie nefungovalo: {reason}',
  'voice.notTranscript':
    'Model neodpovedal prepisom toho, čo odznelo: zvoľte iný model reči na text v Nastavenia → Hlas.',
  'voice.unreadable': 'Tento prehliadač nahrávku nedokázal prečítať.',
  'voice.tooLong': 'Nahrávka je dlhšia ako 5 minút.',
  'voice.pendingStt':
    'Prevod reči na text je nastavený na {model}, ktorý v tomto zariadení ešte nie je: diktovanie a režim „Na striedačku“ sú vypnuté, kým sa nestiahne.',
  'voice.pendingRead':
    'Čítanie nahlas je nastavené na {model}, ktorý v tomto zariadení ešte nie je: kým sa nestiahne, čítajú hlasy zariadenia.',
  'voice.pendingSetup':
    '{model}, zvolený v Nastavenia → Hlas, nemôže v tomto zariadení bežať: zvoľte tam iný model.',
  'voice.pendingAction': 'Nastavenia hlasu',
  'talk.title': 'Rozhovor',
  'talk.lead':
    'Hovorte bez rúk: asistent počúva, odpovedá nahlas a znova počúva. Čo zaznie, zostane v čete ako text. Zvuk sa neukladá.',
  'talk.on': 'Hlasový rozhovor',
  'talk.way': 'Ako hovoriť',
  'talk.wayLive': 'Streamovanie Google AI',
  'talk.wayChain': 'Rozpoznávanie a čítanie nahlas',
  'talk.price': 'Asi {price} za minútu',
  'talk.priceUnder': 'Menej ako {price} za minútu',
  'talk.soundLive': 'Zvuk sa streamuje do Google AI s vaším kľúčom a Google odpovedá nahlas.',
  'talk.soundSent': 'Zvuk sa posiela do {provider} s vaším kľúčom, aby sa prepísal na text.',
  'talk.soundServer': 'Zvuk sa posiela na váš server, {provider}, aby sa prepísal na text.',
  'talk.soundGateway': 'Zvuk ide cez váš Cloudflare AI Gateway, aby sa prepísal na text.',
  'talk.soundHere': 'Reč sa rozpoznáva v tomto zariadení a jej zvuk sa nikam neposiela.',
  'talk.readBy': '{provider} číta odpovede nahlas a dostáva ich text.',
  'talk.readBrowser': 'Odpovede čítajú hlasy vášho prehliadača.',
  'talk.readHere': 'Odpovede číta hlasový model v tomto zariadení.',
  'talk.none':
    'Ak tu chcete hovoriť, pripojte Google AI alebo poskytovateľa s rozpoznávaním reči, alebo stiahnite rečový model.',
  'talk.name': 'Meno asistenta',
  'talk.nameHint': 'Ním ho môžete osloviť. Prázdne: bez mena.',
  'talk.silence': 'Ukončiť po tichu',
  'talk.max': 'Najdlhší rozhovor',
  'talk.minutes': '{count} min',
  'talk.strict': 'K vyslovenému „áno“ treba číslo',
  'talk.strictHint':
    'V rozhovore poviete „áno“ a číslo, ktoré počujete; v režime Na striedačku akciu povolí len tlačidlo.',
  'talk.needsPress': 'Toto povolí len tlačidlo: vyslovené „áno“ nestačí.',
  'talk.bargeIn': 'Prerušovať čítanie hlasom',
  'talk.bargeInOff': 'Vypnuté',
  'talk.bargeInOffHint':
    'Počas čítania odpovede je mikrofón vypnutý. Čítanie ukončí tlačidlo stop.',
  'talk.bargeInAuto': 'Inteligentne',
  'talk.bargeInAutoHint':
    'Hovorte sekundu či dve a čítanie sa zastaví, a hovorte, keď aplikácia začne počúvať: čo poviete cez čítanie, sa neodosiela. Jedno krátke slovo stačiť nemusí a hlas len o málo silnejší než reproduktor ho nemusí zastaviť vôbec. Pri niektorých hlasoch, napríklad hlasoch tohto zariadenia, nedokáže váš hlas od čítania odlíšiť: mikrofón potom zostane vypnutý. Keď sa zvuk čítania vracia s veľkým oneskorením, ako pri mnohých reproduktoroch Bluetooth, hlasom ho nezastavíte: použite tlačidlo zastavenia.',
  'talk.bargeInAlways': 'Vždy',
  'talk.bargeInAlwaysHint': 'So slúchadlami. Z reproduktora asistent počuje sám seba.',
  'talk.tasks': 'Viac vecí naraz',
  'talk.tasksHint':
    'Počas rozhovoru pracujú na pozadí až 3 úlohy. Každá sa opýta, skôr než niečo zmení; môžete sa opýtať, ako to ide, alebo ju zastaviť. Vypnuté: jedna vec po druhej.',
  'talk.tasksHintOne':
    'Počas rozhovoru pracujú úlohy na pozadí, jedna po druhej: ostatné čakajú, kým na ne príde rad. Každá sa opýta, skôr než niečo zmení; môžete sa opýtať, ako to ide, alebo ju zastaviť.',
  'talk.taskTokens': 'Rozpočet tokenov úloh',
  'talk.taskTokensHint':
    'Pre všetky úlohy jedného rozhovoru spolu. Keď sa minie, opýtame sa vás, či pokračovať.',
  'talk.tokens': '{tokens} tokenov',
  'talk.tokensNone': 'Bez obmedzenia',
  'talk.autopilot': 'Autopilot v rozhovoroch',
  'talk.autopilotHint': 'Akcie bežia bez otázok, aj tie nezvratné. Upozornenie sa zobrazí raz.',
  'talk.consentTitle': 'Posielať zvuk do {provider}?',
  'talk.consentKept': 'Zvuk sa neukladá. Čo zaznelo, sa stane bežnými správami čatu.',
  'talk.consentAllow': 'Povoliť a začať',
  'talk.autoTitle': 'Beží na autopilota',
  'talk.autoSoon': 'Spustí sa po ohlásení, ak neprehovoríte. Zrušíte slovom „{stop}“.',
  'talk.autoIn': 'Spustí sa o {seconds} s, ak neprehovoríte. Zrušíte slovom „{stop}“.',
  'talk.stop': 'Stop',
  'talk.errorKey':
    'Kľúč {provider} chýba alebo bol odmietnutý. Skontrolujte ho v časti „Poskytovatelia“.',
  'talk.errorOffline': 'Ste offline. Rozhovor potrebuje pripojenie.',
  'talk.errorStart': 'Rozhovor sa nepodarilo začať.',
  'talk.modes':
    'Každý hlasový režim sa zapína vlastným tlačidlom pod poľom správy. Tu vidíte, na čom ktorý beží.',
  'talk.change': 'Zmeniť',
  'set.title': 'Nastavenia',
  'set.back': 'Späť do chatu',
  'set.closeConfirm': 'Zavrieť bez uloženia? To, čo ste zadali do formulára, sa stratí.',
  'set.language': 'Jazyk',
  'set.languageAuto': 'Automaticky: {language}',
  'set.appearance': 'Vzhľad',
  'set.appearanceStandard': 'Štandardný',
  'set.appearanceGlass': 'Sklo',
  'set.appearancePaper': 'Papier',
  'set.appearanceContrast': 'Vysoký kontrast',
  'set.appearanceNote':
    'Sklo sa samo zmení na plné, keď zariadenie žiada menej priehľadnosti alebo vyšší kontrast.',
  'set.providers': 'Poskytovatelia',
  'set.operator': 'Odpovedá v chate',
  'set.useForChat': 'Použiť v chate',
  'set.connected': 'Pripojené',
  'set.connect': 'Pripojiť',
  'set.recheck': 'Overiť kľúč',
  'set.replaceKey': 'Vymeniť kľúč',
  'set.keyOk': 'Kľúč funguje.',
  'set.remove': 'Odstrániť kľúč',
  'set.removeConfirm': 'Odstrániť kľúč pre {provider} z tohto zariadenia?',
  'set.models': 'Modely',
  'set.subagents': 'Pomocní agenti',
  'set.subagentsLead':
    'Asistent môže spúšťať pomocníkov pre časti úlohy. Bežia na rovnakých modeloch, míňajú rozpočet tohto chatu a pred zmenami sa pýtajú rovnako ako asistent.',
  'set.tools': 'Nástroje',
  'set.toolsLead': 'Čo asistent vie sám. To, čo vypnete, nedostane.',
  'set.runJs': 'Spúšťanie JavaScriptu',
  'set.runJsLead': 'Presné výpočty, dátumy a rozbor údajov. Bez prístupu k sieti.',
  'set.runSql': 'Tabuľky SQL',
  'set.runSqlLead': 'Databáza v pamäti na súčty, zoskupovanie a poradia. Trvá jednu úlohu.',
  'set.workspace': 'Súbory',
  'set.workspaceLead':
    'Asistent číta vaše súbory a ukladá nové. Zostávajú v tomto zariadení. Vypnutím sa nič nevymaže.',
  'set.webFetch': 'Čítanie webov',
  'set.webFetchLead': 'Asistent otvára stránky a číta ich.',
  'set.hosts': 'Adresa webu',
  'set.hostsNote':
    '{wildcard} zahŕňa subdomény. Z prehliadača možno čítať len weby, ktoré to povoľujú.',
  'set.hostsNoteAccess':
    '{wildcard} zahŕňa subdomény. Čítať možno len weby, ktoré to povoľujú alebo na ktorých ste povolili rozšírenie.',
  'set.hostsSecret': 'Vyzerá to ako heslo alebo kľúč.',
  'set.onlyAllowed': 'Len povolené',
  'set.anySite': 'Akékoľvek',
  'set.anySiteWarn':
    'Asistent potom môže čítať akýkoľvek verejný web a na stránke môže byť text napísaný tak, aby ho riadil.',
  'set.hostBad': 'Zadajte adresu webu, napríklad en.wikipedia.org.',
  'set.hostDuplicate': '{host} už v zozname je.',
  'set.hostsFull': 'Zoznam je plný. Pred pridaním ďalšieho webu niektorý odstráňte.',
  'set.hostLast': 'Posledný web v zozname zostáva. Ak sa nemá čítať žiadny, vypnite čítanie.',
  'set.hostsAsk': 'Keď bude potrebný web, ktorý v zozname nie je, asistent sa opýta v chate.',
  'set.siteFromChat': 'pridaný z chatu',
  'set.keyAdd': 'Pridať kľúč',
  'set.keyAddSite': 'Pridať web s kľúčom',
  'set.keySites': 'Weby s kľúčmi',
  'set.keyHeaders': 'Kľúč pridaný: {names}',
  'set.keyMissing': 'Kľúč chýba',
  'set.keyWrites': 'Môže meniť údaje',
  'set.keyListed': 'Web sa v zozname povolených objaví sám.',
  'set.keyHow': 'Ako posielať',
  'set.keyBearer': 'Bearer token',
  'set.keyCustom': 'Vlastná hlavička',
  'set.keyToken': 'Token',
  'set.keySaved': 'Uložené',
  'set.keyReplace': 'Ak ho chcete nahradiť, zadajte nový.',
  'set.keyPrivate': 'Asistent kľúč nevidí. Posiela sa len na {host}.',
  'set.keyPrivateSite': 'Asistent kľúč nevidí. Posiela sa len na tento web.',
  'set.keyCors': 'Fungujú tu len služby, ktoré prijímajú požiadavky z prehliadača.',
  'set.keyCorsAccess':
    'Pri službe, ktorá neprijíma požiadavky z prehliadača, otvorte jej web na karte a povoľte tam rozšírenie.',
  'set.keyMoreHeader': 'Pridať ďalšiu hlavičku',
  'set.keyRemoveHeader': 'Odstrániť hlavičku',
  'set.keyWrite': 'Povoliť zmeny údajov',
  'set.keyWriteNote':
    'Inak môže asistent len čítať. Zmeny sa potvrdzujú podľa bežných pravidiel chatu.',
  'set.keyDeleteSite': 'Vymazať web',
  'set.keyDelete': 'Vymazať kľúč',
  'set.keyDeleteAsk': 'Vymazať {host}? Vymaže sa aj kľúč.',
  'set.keyDeleteLast':
    '{host} je jediný povolený web, preto v zozname zostane. Vymaže sa len kľúč.',
  'set.keyBadHost': 'Zadajte jednu presnú adresu webu, napríklad api.example.com, bez *.',
  'set.keyHasOne': '{host} už kľúč má.',
  'set.keyTooMany': 'Kľúče môže mať najviac {max} webov.',
  'set.keyNoToken': 'Zadajte token.',
  'set.keyNoName': 'Zadajte názov hlavičky.',
  'set.keyBadName': '{name} nie je názov hlavičky.',
  'set.keyRefusedName': 'Prehliadač nedovolí nastaviť {name}.',
  'set.keyTwice': '{name} je uvedené dvakrát.',
  'set.keyNoValue': 'Zadajte hodnotu hlavičky.',
  'set.keyBadValue': 'Hodnota je jeden riadok z latinských písmen, číslic a znakov.',
  'set.keyManyHeaders': 'Najviac {max} hlavičiek pre jeden web.',
  'set.keyNotSaved': 'Kľúč sa nepodarilo uložiť.',
  'chat.siteBlocked':
    '{host} prehliadaču neodpovedal. Fungujú tu len služby, ktoré prijímajú požiadavky z prehliadača; web tiež môže byť nedostupný.',
  'chat.siteBlockedAccess':
    '{host} neodpovedal. Ak neprijíma požiadavky z prehliadača, otvorte ho na karte a povoľte tam rozšírenie; web tiež môže byť nedostupný.',
  'chat.siteBlockedWrite':
    'Zmena sa napriek tomu mohla vykonať: skôr než to skúsite znova, overte to na webe.',
  'set.siteListFull':
    'Zoznam webov je plný, takže {host} sa neuložil. Asistent ho zatiaľ môže čítať a neskôr sa opýta znova.',
  'set.siteNotSaved':
    '{host} sa nepodarilo pridať do zoznamu webov. Asistent ho zatiaľ môže čítať a neskôr sa opýta znova.',
  'set.ask': 'Otázky pre vás',
  'set.askLead': 'Asistent sa môže opýtať, keď mu niečo chýba.',
  'set.approvals': 'Schvaľovanie',
  'set.approvalsLead': 'Kedy sa pýtať pred akciou. To isté sa prepína v chate.',
  'set.data': 'Vaše údaje',
  'set.dataText':
    'Kľúče, chaty a nastavenia zostávajú v tomto prehliadači. Správy idú len poskytovateľom, ktorých modely odpovedajú v chate, každému s jeho vlastným kľúčom.',
  'set.dataFiles':
    'Súbory, ktoré pridáte a ktoré zapíše asistent, sa tiež uchovávajú v tomto prehliadači a mažú sa spolu so všetkým ostatným.',
  'set.deleteAll': 'Vymazať všetko v tomto zariadení',
  'set.deleteAllText':
    'Odstráni z tohto prehliadača vaše kľúče, konverzácie, zoznamy modelov a nastavenia aj offline kópiu aplikácie. Poskytovatelia z toho nič neuchovávajú.',
  'set.deleteAllConfirm':
    'Vymazať vaše kľúče, konverzácie, zoznamy modelov a nastavenia z tohto zariadenia? Nedá sa to vrátiť.',
  'legal.note': 'Zadarmo a s otvoreným kódom, poskytované tak, ako je, bez záruky.',
  'legal.terms': 'Podmienky používania',
  'legal.support': 'Podporiť projekt',
  'set.deleteAllGo': 'Vymazať všetko',
  'set.deleteHeld':
    'Ešte nie je vymazané všetko: vaše údaje sa stále používajú. Zavrite ostatné karty a okná aplikácie a vymazávanie sa dokončí samo.',
  'bk.backUpFirst': 'Najprv zálohovať',
  'bk.title': 'Záloha',
  'bk.lead':
    'Jeden súbor s vašimi chatmi, nastaveniami, zvolenými modelmi, zručnosťami a servermi MCP – a ak chcete, aj so súbormi a kľúčmi. Uchovávajte ho mimo tohto prehliadača: v Súboroch, v cloude alebo v počítači.',
  'bk.ios':
    'Na iPhone a iPade má každá kópia aplikácie na ploche vlastné kľúče, chaty a súbory: znova pridaná kópia začína prázdna a odstránením kópie sa vymaže všetko, čo obsahuje. Ak chcete prejsť na novú kópiu, zálohujte v starej a obnovte v novej.',
  'bk.last': 'Posledná záloha: {date}',
  'bk.never': 'Posledná záloha: zatiaľ žiadna',
  'bk.backUp': 'Zálohovať',
  'bk.restore': 'Obnoviť zo zálohy',
  'bk.start': 'Prechádzate z inej kópie aplikácie? Obnovte tu jej zálohu.',
  'bk.includeFiles': 'Zahrnúť súbory',
  'bk.filesCount': 'Súbory: {count}, {size}',
  'bk.passphraseTitle': 'Kľúče (nepovinné)',
  'bk.passphrase': 'Heslová fráza',
  'bk.passphraseAgain': 'Heslová fráza znova',
  'bk.passphraseHint':
    'Aspoň {min} znakov. Niekoľko nesúvisiacich slov sa ľahko pamätá a ťažko uhádne.',
  'bk.strength.weak': 'Sila: slabá',
  'bk.strength.fair': 'Sila: stredná',
  'bk.strength.strong': 'Sila: silná',
  'bk.noKeys': 'Bez heslovej frázy nie sú kľúče v tejto zálohe – po obnovení ich zadáte znova.',
  'bk.withKeys':
    'Vaše kľúče a hodnoty hlavičiek MCP pôjdu do zálohy, zašifrované touto heslovou frázou. Bez nej ich nikto neprečíta, ani táto aplikácia. Heslovú frázu uchovávajte oddelene od súboru.',
  'bk.oauthNote':
    'Prihlásenia do serverov MCP nie sú nikdy v zálohe: po obnovení sa prihláste znova.',
  'bk.download': 'Stiahnuť zálohu',
  'bk.saved': 'Uložené ako {name}. Uchovávajte ju mimo tohto prehliadača.',
  'bk.err.short': 'Heslová fráza je kratšia ako {min} znakov.',
  'bk.err.mismatch': 'Obe heslové frázy nie sú rovnaké.',
  'bk.err.files':
    'Vaše súbory majú spolu viac ako {mb} MB: na jednu zálohu je to priveľa. Zrušte označenie „Zahrnúť súbory“ alebo najprv niektoré súbory vymažte.',
  'bk.err.failed': 'Zálohu sa nepodarilo vytvoriť. Nič sa neuložilo.',
  'bk.restoreLead':
    'Vyberte súbor zálohy z tejto aplikácie. Nič sa nezapíše, kým neuvidíte, čo obsahuje.',
  'bk.choose': 'Vybrať súbor zálohy',
  'bk.made': 'Vytvorené {date}.',
  'bk.part.chats': 'Chaty: {count}',
  'bk.part.settings': 'Nastavenia (vaše budú nahradené)',
  'bk.part.settingsOver': 'Nastavenia (tie, ktoré sú v zálohe, nahradia vaše)',
  'bk.part.models': 'Zvolené modely: {count}',
  'bk.part.skills': 'Zručnosti: {count}',
  'bk.part.mcp': 'Servery MCP: {count}',
  'bk.part.memory': 'Poznámky: {count}',
  'bk.part.lessons': 'Lekcie: {count}',
  'bk.part.bad': 'Táto časť neprešla kontrolou a vynecháva sa.',
  'bk.replaceSkills': 'Nahradiť moje zručnosti s rovnakým názvom: {names}',
  'bk.fl.lead': 'Vytvorila ju aplikácia vo Flutteri. Čo táto aplikácia nemá, zostane bokom:',
  'bk.fl.chatSource': 'Chaty s agentom na serveri, vrátia sa ako bežné chaty: {count}',
  'bk.fl.skillBuiltin': 'Zručnosti s menom vstavanej zručnosti tu: {count}',
  'bk.fl.sse': 'MCP servery cez starší protokol HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'Model chatu na tom zariadení: stiahnite si model tu.',
  'bk.fl.backend': 'Server agenta: tu nie je poskytovateľom.',
  'bk.fl.look': 'Vzhľad: táto aplikácia si ponechá svoj.',
  'bk.fl.server': 'Adresa vášho servera sa vráti len spolu s kľúčmi.',
  'bk.fl.gateway': 'Adresa brány sa vráti len spolu s kľúčmi.',
  'bk.fl.settings':
    'Vlastné prepínače aplikácie vo Flutteri, jej kontextové okno a kolá na krok, hlas onoho zariadenia a ručne zadané modely.',
  'bk.fl.keysLeft': 'Kľúče bez poskytovateľa tu, vynechané: {count}',
  'bk.unread': 'Vynechané, pretože obnovenie to nevie prevziať: {count}',
  'bk.leftOut': 'V súbore nie je, pretože obnovenie by to neprijalo ({count}): {names}',
  'bk.merge':
    'Chaty a súbory sa pridajú vedľa vašich a nič vaše sa neprepíše. Chat, ktorý je na oboch miestach, zostane v novšej verzii.',
  'bk.keysInside': 'Kľúče sú v tejto zálohe, chránené heslovou frázou.',
  'bk.keysOutside': 'Kľúče v tejto zálohe nie sú – zadáte ich znova.',
  'bk.keysPassphrase': 'Heslová fráza zálohy',
  'bk.restoreNow': 'Obnoviť',
  'bk.restoreNoKeys': 'Obnoviť bez kľúčov',
  'bk.err.notBackup': 'Tento súbor nie je zálohou tejto aplikácie.',
  'bk.err.damaged':
    'Táto záloha je poškodená alebo bola zmenená a nedá sa prečítať. Nič sa neobnovilo.',
  'bk.err.tooLarge': 'Tento súbor je väčší, než môže byť záloha tejto aplikácie.',
  'bk.err.newer':
    'Túto zálohu vytvorila novšia verzia aplikácie. Načítajte aplikáciu znova, aby sa aktualizovala, a skúste to znova.',
  'bk.err.needPassphrase': 'Zadajte heslovú frázu zálohy alebo obnovte bez kľúčov.',
  'bk.err.passphrase': 'Táto heslová fráza neotvorí kľúče tejto zálohy. Nič sa neobnovilo.',
  'bk.err.write':
    'túto časť sa nepodarilo zapísať (nie je úložisko plné?) a nič z nej sa nezachovalo.',
  'bk.done': 'Obnovené. Spustite aplikáciu znova, aby ste videli všetko.',
  'bk.res.chats':
    'Chaty: pridané – {added}, aktualizované – {updated}, ponechané bez zmeny – {kept}.',
  'bk.res.files':
    'Súbory: pridané – {added} (z toho vedľa súboru s rovnakým názvom – {renamed}), už tu boli – {same}.',
  'bk.res.skills':
    'Zručnosti: pridané – {added}, nahradené – {replaced}, vašich ponechaných – {kept}.',
  'bk.res.mcp': 'Servery MCP: pridané – {added}, už tu boli – {kept}.',
  'bk.res.mcpAllow':
    'Obnovené servery MCP vracajú „Vždy povoliť“ pri niektorých svojich nástrojoch ({count}). Skontrolujte ich v Nastaveniach, Servery MCP.',
  'bk.res.memory': 'Poznámky: pridané {added}, {kept} tu už bolo.',
  'bk.res.memoryFull': 'Poznámky sú plné: vynechané {count}.',
  'bk.res.lessons': 'Lekcie: pridané {added}, {kept} tu už bolo.',
  'bk.res.lessonsFull': 'Lekcie sú plné: vynechané {count}.',
  'bk.res.models': 'Zvolené modely: obnovené.',
  'bk.res.settings': 'Nastavenia: obnovené.',
  'bk.res.keys': 'Kľúče: obnovené – {added}, ponechané – {kept} (toto zariadenie má vlastné).',
  'bk.res.noKeys': 'Neobnovili sa žiadne kľúče: zadajte ich znova v Nastavenia, Poskytovatelia.',
  'bk.res.signIn': 'Servery MCP s prihlásením: prihláste sa znova v Nastavenia, Servery MCP.',
  'bk.res.noHeaders':
    'Servery MCP, ktorých hodnoty hlavičiek neboli v zálohe, sa nemôžu pripojiť: odstráňte ich a pridajte znova aj s hodnotami.',
  'bk.restart': 'Spustiť aplikáciu znova',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplikácia a údaje',
  'own.title': 'Vlastný hlas',
  'own.lead':
    'Odpovede sa dajú čítať vlastným hlasom: váš server ({server}) ho vytvorí z krátkej nahrávky vás, alebo použije hlas, ktorý už má. Nahrávka ide len na tento server, na {url}, a nikam inam.',
  'own.needServer':
    'Najprv pripojte „{server}“ (Nastavenia → Poskytovatelia), aby ste mohli pridať vlastný hlas.',
  'own.how': 'Ako',
  'own.howVllm': 'Vytvoriť z nahrávky (vLLM-Omni)',
  'own.howChatterbox': 'Vytvoriť z nahrávky (Chatterbox TTS API)',
  'own.howNamed': 'Hlas, ktorý môj server už má',
  'own.name': 'Názov hlasu',
  'own.nameHint': 'Písmená, číslice, medzery, bodky, pomlčky alebo podčiarkovníky; do 40.',
  'own.errTaken': 'Hlas s týmto názvom už máte.',
  'own.consent':
    'Používajte len svoj vlastný hlas, alebo hlas toho, kto vám jeho kopírovanie dovolil.',
  'own.chatHint': 'Alebo v chate: pripojte zvukový súbor a požiadajte „sprav z toho môj hlas“.',
  'own.madeRecord': 'Hlas {name} vytvorený z vašej nahrávky na {server}.',
  'own.record': 'Nahrať',
  'own.stop': 'Zastaviť',
  'own.pick': 'Vybrať zvukový súbor',
  'own.clipHint': 'Do {seconds} sekúnd, na tichom mieste; najviac 10 MB.',
  'own.clipReady': 'Nahrávka je pripravená ({size}). Odošle sa až pri vytvorení hlasu.',
  'own.keep': 'Ponechať nahrávku v tomto zariadení',
  'own.keepHint':
    'Vypnuté: nahrávka zmizne, keď je hlas hotový. Zapnuté: ponechaná len v tomto prehliadači (nikdy v zálohe) a zmazaná spolu s hlasom.',
  'own.create': 'Vytvoriť hlas',
  'own.add': 'Pridať hlas',
  'own.created': 'Hlas {name} je pripravený. Vyberte ho vyššie v poli Hlas.',
  'own.createdNotKept':
    'Hlas {name} je pripravený, ale tento prehliadač nemohol nahrávku ponechať.',
  'own.failed': 'Hlas nebol vytvorený. {reason}',
  'own.errName':
    'Dajte hlasu názov: písmená, číslice, medzery, bodky, pomlčky alebo podčiarkovníky, do 40.',
  'own.errClip': 'Nahrajte úryvok alebo vyberte zvukový súbor do 10 MB.',
  'own.micRefused': 'Mikrofón nebol povolený.',
  'own.cloned': '{name} (klonovaný)',
  'own.onServer': '{name} (na vašom serveri)',
  'own.kept': 'nahrávka ponechaná tu',
  'own.deleteAsk':
    'Zmazať {name}? Nahrávka sa zmaže tu a váš server bude požiadaný o zmazanie hlasu.',
  'own.deleted': '{name} je zmazaný, tu aj na vašom serveri.',
  'own.deletedNamed': '{name} je odstránený z tohto zoznamu; hlas zostáva na vašom serveri.',
  'own.deleteUnreached':
    '{name} je zmazaný tu, ale váš server neodpovedal: hlas tam môže stále byť.',
  'dv.title': 'Váš hlas v tomto zariadení',
  'dv.lead':
    'Vytvorte hlas z niekoľkých sekúnd vlastného klipu a počúvajte ním odpovede - vzniká tu, na grafickom čipe, pomocou Chatterboxu. Klip zostáva v tomto zariadení a nikam sa neposiela. Len angličtina.',
  'dv.leadMany':
    'Vytvorte hlas z niekoľkých sekúnd vlastného klipu a počúvajte ním odpovede - vzniká tu, na grafickom čipe, pomocou Chatterboxu. Klip zostáva v tomto zariadení a nikam sa neposiela.',
  'dv.model': 'Model, ktorý vytvára hlas',
  'dv.clipReady': 'Klip je pripravený ({size}). Zostáva v tomto zariadení.',
  'dv.created': 'Hlas {name} je pripravený. Hore pri Čítaní nahlas zvoľte „{option}“.',
  'dv.notKept': 'Hlas nebol vytvorený: tento prehliadač nemohol klip uložiť.',
  'dv.deleted': '{name} a jeho klip sú z tohto zariadenia odstránené.',
  'dv.deleteAsk': 'Odstrániť {name} a jeho klip z tohto zariadenia?',
  'common.cancel': 'Zrušiť',
  'common.close': 'Zavrieť',
  'common.delete': 'Vymazať',
  'common.dismiss': 'Zavrieť',
  'common.working': 'Pracujem…',
  'tune.title': 'Jemné nastavenia',
  'tune.openFor': 'Jemné nastavenia: {model}',
  'tune.lead':
    'Pokročilé. Aplikácia to všetko nastavuje sama: pole meňte, len keď tento model nefunguje dobre. Každé pole hovorí, čo dáva Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Uložiť',
  'tune.reset': 'Vrátiť na Auto',
  'tune.resetAll': 'Vrátiť všetko na Auto',
  'tune.errNumber': 'Zadajte celé číslo.',
  'tune.errRange': 'Použite číslo od {min} do {max}.',
  'tune.window': 'Kontextové okno (tokeny)',
  'tune.windowNote':
    'Koľko model prečíta naraz. Konverzácia sa mu prispôsobí a zhustí skôr, než sa zaplní.',
  'tune.srcProvider': 'Auto: ~{tokens} (od poskytovateľa).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (predpoklad: server žiadne neuvádza). Zadajte okno, s ktorým ho server spúšťa.',
  'tune.srcDevice': '{tokens} (na tomto zariadení: určuje ho model, nie tu).',
  'tune.windowClamped':
    'Poskytovateľ uvádza ~{tokens}: väčšie okno by odmietol, preto sa použije ~{tokens}.',
  'tune.thinking': 'Premýšľanie',
  'tune.thinkingNote':
    'Tokeny premýšľania sa platia ako výstup: vyššia úroveň pomáha pri ťažkých úlohách, stojí viac a trvá dlhšie.',
  'tune.thinkAutoOn': 'Auto: tento model premýšľa sám v predvolenom stave.',
  'tune.thinkAutoOff': 'Auto: nič sa nežiada; rozhoduje poskytovateľ.',
  'tune.optOff': 'Vypnuté',
  'tune.optLow': 'Nízka',
  'tune.optMedium': 'Stredná',
  'tune.optHigh': 'Vysoká',
  'tune.optBudget': 'Rozpočet tokenov',
  'tune.budget': 'Rozpočet na premýšľanie (tokeny)',
  'tune.budgetNote':
    'Anthropic a Gemini berú presný rozpočet; ostatní poskytovatelia premýšľajú na Vysoká.',
  'tune.budgetTooBig': 'Tento rozpočet sa nezmestí (musí byť pod {tokens}): použije sa „{high}“.',
  'tune.cap': 'Strop výstupu jedného volania (tokeny)',
  'tune.capNote':
    'Najviac, čo smie jedno volanie napísať. Dlhá odpoveď alebo súbor potrebuje viac.',
  'tune.capAuto': 'Auto: asi {answer} na odpoveď a {step} na krok (podiel okna).',
  'tune.capAutoThinks': 'Auto: bez stropu, kým model premýšľa – platí limit poskytovateľa.',
  'tune.capClamped': 'Nad oknom (~{tokens}): použije sa ~{tokens}.',
  'tune.tools': 'Volania nástrojov',
  'tune.toolsNote':
    'Natívne: vlastné volania funkcií modelu. Cez pokyny: JSON v texte, ktorý vie napísať každý model.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Pokročilé',
  'adv.lead':
    'Ako agent pracuje na odpovedi. Auto je to, čo aplikácia robí sama; meňte len v prípade potreby.',
  'adv.compaction': 'Zhusťovať dlhé konverzácie',
  'adv.compactionNote':
    'Kým sa okno zaplní, staršia časť sa zhrnie. Vypnuté: dlhý chat sa zastaví, keď sa už nezmestí.',
  'adv.threshold': 'Zhustiť pri (% okna)',
  'adv.thresholdAuto': 'Auto: {value} %. Nižšie zhusťuje skôr, čo častejšie stojí zhrnutie.',
  'adv.summariser': 'Kto píše zhrnutia',
  'adv.summariserAuto': 'Auto: model, ktorý píše odpovede ({model}).',
  'adv.loopNote':
    'Limity jednej odpovede. Beh, ktorý jeden dosiahne, sa zastaví pri ďalšom kroku a aj tak odpovie.',
  'adv.maxPlanSteps': 'Krokov v pláne',
  'adv.maxIterations': 'Vykonaných krokov na odpoveď',
  'adv.maxRevisions': 'Úprav plánu na odpoveď',
  'adv.maxToolCalls': 'Volaní nástrojov na odpoveď',
  'adv.helpersPerRun': 'Ďalších modelov na odpoveď',
  'adv.stepTimeout': 'Časový limit kroku (sekundy)',
  'adv.maxTotalTokens': 'Rozpočet tokenov na odpoveď',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'bez limitu',
  'device.title': 'Modely v tomto zariadení',
  'device.lead':
    'Modely, ktoré bežia v tomto prehliadači, na tomto zariadení. Každý sa stiahne raz - z Hugging Face, kód chatových modelov aj z GitHubu - a potom funguje aj offline.',
  'device.chatNote':
    'Beží na grafickom čipe zariadenia (WebGPU). Menší a pomalší než cloudové modely, s krátkou pamäťou chatu. Len chat - bez obrázkov, hľadania na webe a hlasu cez neho.',
  'device.checking': 'Zisťujeme, čo toto zariadenie zvládne…',
  'device.noWebgpu':
    'Modely, ktoré potrebujú grafický čip - modely chatu a Whisper large v3 turbo - v tomto prehliadači nemôžu bežať: nemá WebGPU. Majú ho nové Chrome a Edge a tiež Safari 26. Nič sa nestiahlo. Prevod reči na text a vyhľadávanie podľa významu nižšie fungujú aj bez neho.',
  'device.noAdapter':
    'Modely, ktoré potrebujú grafický čip - modely chatu a Whisper large v3 turbo - tu nemôžu bežať: tento prehliadač má WebGPU, ale žiadny grafický čip, ktorý smie použiť (možno je vypnutý alebo čip nie je podporovaný). Nič sa nestiahlo. Prevod reči na text a vyhľadávanie podľa významu nižšie fungujú aj bez neho.',
  'device.memoryUnknown':
    'Tento prehliadač neuvádza, koľko pamäte zariadenie má, preto sa ponúkajú len modely, ktoré potrebujú najviac {limit} grafickej pamäte.',
  'device.size': 'Stiahnutie {size} · potrebuje {memory} grafickej pamäte',
  'device.bits': '{bits}-bitová verzia',
  'device.window1k': 'krátka pamäť: 1 024 tokenov',
  'device.math32': 'verzia pre grafické čipy bez 16-bitových čísel',
  'device.noF16':
    'Nie v tomto zariadení: jeho grafický čip nemá 16-bitové čísla, ktoré táto verzia potrebuje.',
  'device.tooBig': 'Príliš veľký pre pamäť tohto zariadenia.',
  'device.window': 'kontext ~{window} tokenov na tomto zariadení',
  'device.windowTooSmall':
    'Nie na chat: jeho okno ~{window} tokenov je príliš malé na pokyny a nástroje asistenta (potrebuje {need}).',
  'device.windowMemory':
    'Nie na chat na tomto zariadení: jeho grafická pamäť pojme pre tento model okno len ~{window} tokenov a asistent potrebuje {need}.',
  'device.unknownRow': 'Tu sa neponúka: prehliadač neuvádza, či má zariadenie naň dosť pamäte.',
  'device.showAll': 'Zobraziť všetky modely',
  'device.download': 'Stiahnuť',
  'device.resume': 'Pokračovať v sťahovaní',
  'device.downloaded': 'V zariadení',
  'device.partial': 'Čiastočne stiahnuté',
  'device.progress': 'Sťahovanie a spúšťanie: {percent} %',
  'device.stop': 'Zastaviť sťahovanie',
  'device.stopped':
    'Zastavené. Čo sa stiahlo, zostáva v zariadení: pokračovanie stiahne len zvyšok.',
  'device.failed': 'Model sa v tomto zariadení nepodarilo spustiť.',
  'device.failedNetwork':
    'Sťahovanie sa prerušilo (pripojenie alebo server). Čo sa stiahlo, zostáva: pokračovanie stiahne len zvyšok.',
  'device.failedGpu':
    'Grafický čip tohto zariadenia model nezvládol (málo pamäte alebo nie je podporovaný). Skúste menší.',
  'device.ready': '{model} je pripravený: odpovedá v tomto zariadení.',
  'device.kept': 'Tento prehliadač si model ponechá, kým ho neodstránite.',
  'device.mayEvict':
    'Prehliadač nesľúbil, že si ho ponechá: keď zariadeniu dôjde miesto, môže model odstrániť - potom si ho tu stiahnite znova.',
  'device.continue': 'Pokračovať',
  'device.delete': 'Odstrániť model',
  'device.deleteConfirm':
    'Odstrániť {model} z tohto zariadenia? Nové stiahnutie stiahne všetko znova.',
  'device.consentTitle': 'Stiahnuť {model}?',
  'device.consentText':
    'Stiahne sa asi {size} z {hosts} (súbory modelu a jeho knižnica) a uloží sa v tomto zariadení, v tomto prehliadači - na meranom pripojení to stojí dáta. Potom tento model odpovedá v zariadení: čo mu napíšete, sa nikam neposiela. Aplikácia ďalej posiela to, čo ste zapli - modely iných poskytovateľov, vaše servery MCP, hľadanie na webe. Model tu môžete kedykoľvek odstrániť.',
  'device.consentRuntime':
    'Aplikácia v tomto zariadení uchováva aj svoj chatovací engine ({size}), aby model fungoval offline aj po aktualizácii aplikácie. Vymaže sa spolu s posledným modelom.',
  'device.consentLicence': 'Stiahnutím prijímate licenciu modelu:',
  'device.licenceLabel': 'Jeho licencia:',
  'device.nonCommercial':
    'Nie na komerčné použitie: jeho licencia dovoľuje len výskum a hodnotenie.',
  'device.commercialLimited':
    'Komerčné použitie len pre organizácie s ročným obratom pod 10 miliónov dolárov (podľa jeho licencie).',
  'device.licenceOnCard': 'prečítajte si ju na karte modelu',
  'device.consentOk': 'Stiahnuť {size}',
  'device.remove': 'Odstrániť aj s modelmi',
  'device.removeConfirm':
    'Odstrániť „Chat v tomto zariadení“ a všetky modely stiahnuté do tohto zariadenia?',
  'mem.title': 'Pamäť',
  'mem.lead':
    'Vlastná pamäť asistenta, uložená v tomto zariadení. Asistent si ju píše sám: poznámky o tom, čo pomôže v niektorom ďalšom čete – vaše projekty, prijaté rozhodnutia, čomu dávate prednosť – a lekcie o tom, ako sa tu čo robí. Poznámky idú s každou požiadavkou modelu, ktorý odpovedá; lekcia len vtedy, keď ju asistent vyberie (dovtedy len jej názov a kedy platí). Každá zmena sa ukáže v čete s tlačidlom „Späť“ a tu môžete čokoľvek opraviť alebo vymazať.',
  'mem.on': 'Pamätať si medzi četmi',
  'mem.off':
    'Vypnuté: asistent nečíta svoje poznámky a lekcie a nepíše nové. Čo je uložené, zostane, kým to nevymažete.',
  'mem.notesTitle': 'Čo si asistent pamätá',
  'mem.notesLead':
    'Poznámky, ktoré si robil vo vašich četoch: vaše projekty, rozhodnutia, preferencie. Idú modelu s každou požiadavkou.',
  'mem.addOpen': 'Povedať asistentovi, nech si niečo zapamätá',
  'mem.addLabel': 'Čo si má zapamätať?',
  'mem.add': 'Pridať',
  'mem.addHint':
    'Jedna krátka poznámka, napríklad „Používam metrické jednotky“ alebo „Projekt záhrady je do mája“. Najviac {max} znakov.',
  'mem.count': 'Poznámky: {count} z {max}',
  'mem.none': 'Zatiaľ žiadne poznámky. Asistent si jednu zapíše, keď niečo pomôže v ďalšom čete.',
  'mem.byYou': 'Povedali ste vy · {date}',
  'mem.byAssistant': 'Zapísal asistent · {date}',
  'mem.edit': 'Upraviť',
  'mem.editLabel': 'Poznámka',
  'mem.save': 'Uložiť',
  'mem.lessonsTitle': 'Čo sa naučil',
  'mem.lessonsLead':
    'Lekcie, ktoré si sám zapísal: ako sa tu robí určitý druh úlohy, čo fungovalo. Model vidí názov každej lekcie a kedy platí; asistent si lekciu prečíta, keď ju vyberie.',
  'mem.lessonsCount': 'Lekcie: {count} z {max}',
  'mem.lessonsNone':
    'Zatiaľ žiadne lekcie. Asistent si lekciu zapíše, keď príde na to, ako niečo urobiť.',
  'mem.lessonBy': 'Zapísal asistent · {date}',
  'mem.lessonRevised': 'Prepísané, verzia {revision} · {date}',
  'mem.lessonFrom': 'Zdroje: {sources}',
  'mem.lessonSaved': 'Naučené',
  'mem.lessonUpdated': 'Lekcia aktualizovaná',
  'mem.lessonForgotten': 'Lekcia zabudnutá',
  'mem.forgetAll': 'Zabudnúť všetko',
  'mem.forgetAllConfirm':
    'Zabudnúť všetky poznámky a všetky lekcie asistenta? Túto akciu nemožno vrátiť.',
  'mem.data':
    'Poznámky a lekcie sú súčasťou zálohy ako údaje, rovnako ako vaše čety: nie sú pod heslovou frázou. „Vymazať všetko v tomto zariadení“ ich vymaže tiež.',
  'mem.err.empty': 'Najprv napíšte poznámku.',
  'mem.err.long': 'Poznámka môže mať najviac {max} znakov. Rozdeľte ju na kratšie.',
  'mem.err.secret': 'Vyzerá to ako heslo alebo kľúč. Pamäť také veci nikdy neukladá.',
  'mem.err.card': 'Vyzerá to ako číslo karty. Pamäť ho nikdy neukladá.',
  'mem.err.duplicate': 'Toto si už pamätá.',
  'mem.err.full': 'Poznámky sú plné. Vymažte jednu, aby bolo miesto.',
  'mem.err.missing': 'Táto poznámka už v pamäti nie je.',
  'mem.err.failed': 'Nepodarilo sa uložiť. Skúste to znova.',
  'mem.err.forget': 'Nepodarilo sa vymazať. Skúste to znova.',
  'mem.err.lessonsFull': 'Lekcie sú plné. Vymažte jednu, aby bolo miesto.',
  'mem.err.lessonChanged': 'Táto lekcia sa odvtedy zmenila: nič sa nevrátilo.',
  'ks.title': 'Index pamäte: vaše súbory a čety',
  'ks.lead':
    'Asistent nájde, čo hľadáte, v textových súboroch vášho pracovného priestoru (poznámky, Markdown, CSV, JSON, HTML), v texte priložených PDF a vo vašich starších chatoch, aj keď nepoviete, kde to je. Index, v ktorom hľadá, je len v tomto zariadení a nič nestojí: modelu, ktorý odpovedá, ide len to, čo hľadanie nájde, ako zvyšok konverzácie. Súbory nad {max} MB sa vynechávajú.',
  'ks.scans':
    'Naskenované PDF nemá text, takže v tomto hľadaní nie je: asistent číta jeho strany ako obrázky v chate, ku ktorému ste ho priložili.',
  'ks.on': 'Hľadať v mojich súboroch a chatoch',
  'ks.off':
    'Vypnuté: asistent nemôže hľadať vo vašich súboroch a chatoch a index je z tohto zariadenia vymazaný. Zapnite, aby sa znova zostavil.',
  'ks.semTitle': 'Vyhľadávanie podľa významu',
  'ks.semLead':
    'Nájde aj to, čo myslíte, nielen napísané slová: „faktúra od inštalatéra“ môže nájsť poznámku o „platbe za opravu potrubia“. Potrebuje pripojeného poskytovateľa, ktorý vytvára embeddingy, alebo model stiahnutý do tohto zariadenia, a je vypnuté, kým ho nezapnete.',
  'ks.semOn': 'Vyhľadávanie podľa významu',
  'ks.semNoProvider':
    'Žiadny z pripojených poskytovateľov tu embeddingy nevytvára (Google, OpenAI, OpenRouter a Qwen áno). Pripojte jedného z nich, aby ste to mohli zapnúť; vyhľadávanie podľa slov funguje ďalej.',
  'ks.semModel': 'Model pre embeddingy',
  'ks.semNoModel': '{provider} pre tento kľúč neponúka žiadny model pre embeddingy.',
  'ks.semNoAuto':
    'Žiadny model od {provider} sa tu nevyberá automaticky (vybral by sa len platený model pre mnoho jazykov s miestom pre dlhú časť): vyberte jeden, aby ste to mohli zapnúť.',
  'ks.semUnread':
    'Modely pre embeddingy od {provider} sa teraz nepodarilo načítať: nič sa neposiela, kým sa nenačítajú. Vyhľadávanie podľa slov funguje ďalej.',
  'ks.semOffProvider':
    'Vyhľadávanie podľa významu sa samo vyplo: {provider}, ktorý vytváral vektory, už nie je pripojený alebo ich už nemôže vytvárať. Nič sa neodoslalo inému poskytovateľovi a vektory boli vymazané. Zapnite ho znova a vyberte, kto ich bude vytvárať.',
  'ks.semOffModel':
    'Vyhľadávanie podľa významu sa samo vyplo: {model} už nie je v zozname modelov {provider}. Nič sa neodoslalo inému modelu a vektory boli vymazané. Zapnite ho znova a vyberte model.',
  'ks.semOffUnsaved':
    'Vyhľadávanie podľa významu sa samo vyplo: nebol uložený žiadny poskytovateľ, ktorý by vytváral vektory. Nič sa neodoslalo inému poskytovateľovi a vektory boli vymazané. Zapnite ho znova a vyberte, kto ich bude vytvárať.',
  'ks.semOffDevice':
    'Hľadanie podľa významu sa samo vyplo: jeho model nie je v tomto zariadení - bol vymazaný, prehliadač ho odstránil alebo je to iné zariadenie (záloha ho neprenáša). Poskytovateľovi sa nič neposlalo a vektory boli vymazané. Stiahnite model znova, aby ste ho zapli.',
  'od.title': 'V tomto zariadení',
  'pick.model': 'Model',
  'pick.choose': 'Vyberte model…',
  'pick.checking': 'Kontroluje sa…',
  'pick.downloaded': 'Stiahnuté',
  'pick.download': 'Stiahnuť · {size}',
  'pick.downloading': 'Sťahuje sa {percent} %',
  'pick.needsDownload': 'Treba stiahnuť · {size}',
  'pick.unavailable': 'Na tomto zariadení nie je dostupný: {reason}',
  'pick.why.noWebgpu': 'chýba WebGPU',
  'pick.why.noF16': 'chýba shader-f16',
  'pick.why.memory': 'príliš málo pamäte',
  'pick.why.memoryUnknown': 'prehliadač neuvádza svoju pamäť',
  'pick.why.unsupported': 'tento prehliadač ho nedokáže spustiť',
  'pick.why.notChat': 'nie je vhodný na chat',
  'pick.redownload': 'Stiahnuť znova · {size}',
  'pick.needsNote':
    '{model} už na tomto zariadení nie je (odstránený alebo vymazaný prehliadačom). Nič iné sa namiesto neho nepoužije: stiahnite ho znova alebo vyberte iný.',
  'pick.manage': 'Spravovať stiahnuté',
  'pick.keep': 'Ponechať súčasnú voľbu',
  'pick.deviceLead':
    'Modely na tomto zariadení sú zadarmo a to, s čím pracujú, zostáva tu. Model, ktorý ešte nie je stiahnutý, najprv ukáže svoju veľkosť, licenciu a zdroj a vyberie sa po dokončení sťahovania.',
  'od.unsupported': 'Tento prehliadač nedokáže spúšťať modely v zariadení.',
  'od.tooBig':
    'Tento model je pre toto zariadenie príliš veľký: prehliadač by kartu počas behu zavrel. Vyberte menší alebo poskytovateľa.',
  'od.downloading': 'Sťahovanie: {loaded} z {total}',
  'od.stop': 'Zastaviť',
  'od.ready': 'Stiahnuté: {size} v tomto zariadení.',
  'od.delete': 'Odstrániť stiahnutý model',
  'od.stopped': 'Zastavené. Súbory, ktoré prišli celé, zostávajú: ďalšie sťahovanie nadviaže.',
  'od.failed': 'Sťahovanie sa nedokončilo. Nič poškodené sa neuchováva - skúste to znova.',
  'od.consentAsk': 'Stiahnuť {model} do tohto zariadenia?',
  'od.consentWhat':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači v tomto zariadení. Beží tu: vaše nahrávky a text vašich súborov a četov sa kvôli nemu nikam neposielajú. Čo vytvorí, ide ďalej ako všetko, čo napíšete: prepis do vašej správy, pasáže, ktoré nájde hľadanie, modelu četu. Jeho behové prostredie ({runtime}) pochádza z tohto webu.',
  'od.consentImages':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači v tomto zariadení. Beží tu, na grafickom čipe: popisy vašich obrázkov sa nikam neposielajú a je to zadarmo. Za niekoľko minút vytvorí štvorcový obrázok 384 × 384 pixelov. Jeho behové prostredie ({runtime}) pochádza z tejto stránky. Vytvorený obrázok ide ďalej ako každý obrázok: k modelu chatu, ak číta obrázky.',
  'od.consentImagesCpu':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači v tomto zariadení. Beží tu, na procesore: popisy vašich obrázkov sa nikam neposielajú a je to zadarmo. Za niekoľko minút vytvorí štvorcový obrázok 512 × 512 pixelov. Jeho behové prostredie ({runtime}) pochádza z tejto stránky. Vytvorený obrázok ide ďalej ako každý obrázok: k modelu chatu, ak číta obrázky.',
  'od.consentImages512':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači v tomto zariadení. Beží tu, na grafickom čipe: popisy vašich obrázkov sa nikam neposielajú a je to zadarmo. Za niekoľko minút vytvorí štvorcový obrázok 512 × 512 pixelov. Jeho behové prostredie ({runtime}) pochádza z tejto stránky. Vytvorený obrázok ide ďalej ako každý obrázok: k modelu chatu, ak číta obrázky.',
  'od.consentImages1024':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači v tomto zariadení. Beží tu, na grafickom čipe: popisy vašich obrázkov sa nikam neposielajú a je to zadarmo. Za niekoľko minút vytvorí štvorcový obrázok 1024 × 1024 pixelov. Jeho behové prostredie ({runtime}) pochádza z tejto stránky. Vytvorený obrázok ide ďalej ako každý obrázok: k modelu chatu, ak číta obrázky.',
  'od.consentSpeech':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači v tomto zariadení. Beží tu, na grafickom čipe: váš klip a text, ktorý číta, sa nikam neposielajú a je to zadarmo. Hovorí len po anglicky. Jeho behové prostredie ({runtime}) pochádza z tejto stránky.',
  'od.consentSpeechMany':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači v tomto zariadení. Beží tu, na grafickom čipe: váš klip a text, ktorý číta, sa nikam neposielajú a je to zadarmo. Jeho behové prostredie ({runtime}) pochádza z tejto stránky.',
  'od.consentReader':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači v tomto zariadení. Beží tu: text, ktorý číta, sa nikam neposiela a je to zadarmo. Jeho behové prostredie ({runtime}) pochádza z tohto webu.',
  'od.license': 'Licencia: {license}.',
  'od.imageLicence':
    '{license}: akékoľvek zákonné použitie, aj komerčné, ale nie použitia, ktoré zakazuje jeho príloha A - medzi nimi vojenské použitie, ubližovanie maloletým, obťažovanie, dezinformácie a diskriminácia.',
  'od.imageLicenceRail':
    '{license}: akékoľvek zákonné použitie, aj komerčné, ale nie použitia, ktoré zakazuje jeho príloha A - medzi nimi ubližovanie maloletým, obťažovanie, dezinformácie a diskriminácia.',
  'od.imageLicenceGemma':
    '{license}; jeho textový kódovač, Gemma 2, podľa Podmienok používania Gemma: akékoľvek zákonné použitie, aj komerčné, ale nie použitia, ktoré zakazujú jej Zásady zakázaného používania - okrem iného ubližovanie maloletým, obťažovanie, dezinformácie, vydávanie sa za iných a sexuálne explicitný obsah.',
  'od.ttsLicence':
    '{license}: akékoľvek zákonné použitie, aj komerčné, ale nie to, čo zakazuje jeho príloha A - okrem iného ubližovanie maloletým, dezinformácie, obťažovanie, vydávanie sa za niekoho bez jeho súhlasu a vydávanie jeho reči za nevytvorenú strojom.',
  'od.heavy':
    'Veľký model pre toto zariadenie: na iPhone alebo zariadení s malou pamäťou môže prehliadač kartu počas behu zavrieť. Skúste ho najprv na niečom krátkom.',
  'od.download': 'Stiahnuť ({size})',
  'od.start': 'Stiahnuť model ({size})…',
  'od.semNote':
    'Text indexovaných súborov a četov prevádza na vektory {model} v tomto zariadení: nič sa kvôli tomu neposiela a je to zadarmo. Čo nájde hľadanie, ide naďalej modelu četu, ako pri každom poskytovateľovi. Prvý raz to chvíľu trvá.',
  'od.semSwitchAsk':
    'Prepnúť na {model} v tomto zariadení? Celý váš index sa ním znova prevedie na vektory – nič sa neodosiela, ale chvíľu to trvá – a doteraz vytvorené vektory sa vymažú.',
  'od.semSwitch': 'Prepnúť a vytvoriť znova',
  'od.first': 'Ak to chcete zapnúť, najprv stiahnite model.',
  'od.sttModel': 'Model v tomto zariadení',
  'od.sttNote':
    'Váš hlas prevádza na text Whisper v tomto zariadení: nahrávka sa neposiela a je to zadarmo; text potom ide modelu četu ako všetko, čo napíšete. Whisper dostáva jazyk aplikácie ({language}) a iný nerozpozná: ak chcete diktovať v inom jazyku, zmeňte jazyk aplikácie ({where}) alebo vyberte poskytovateľa. Whisper base je rýchlejší; Whisper small robí menej chýb (v ruštine zhruba polovicu), ale je trikrát väčší na stiahnutie aj na prácu.',
  'od.sttMissing': 'model nie je v tomto zariadení (stiahnite ho v Nastavenia → Hlas)',
  'od.sttFailed': 'model v tomto zariadení sa nepodarilo spustiť (prehliadaču možno chýba pamäť)',
  'od.sttTimeout': 'model v tomto zariadení bežal príliš dlho a bol zastavený',
  'od.sttAbsent':
    'Rozpoznávanie reči je nastavené na toto zariadenie, ale {model} tu nie je - bol vymazaný, prehliadač ho odstránil alebo je to iné zariadenie. Stiahnite ho nižšie alebo vyberte poskytovateľa: dovtedy rozpoznávanie reči nie je.',
  'od.offline': 'Funguje offline: model a jeho behové prostredie sú uložené tu.',
  'od.gpuOnly':
    '{model} beží len na grafickom čipe (WebGPU) a tento prehliadač nemá žiadny, ktorý smie použiť: tu sa neponúka - na procesore by bol príliš pomalý. Vyberte iný model.',
  'od.gpuFirst':
    'Beží na grafickom čipe (WebGPU) s vlastným behovým prostredím ({size}) z tohto webu: stiahne sa s prvým modelom, ktorý ho potrebuje, a zostane uložené s ním.',
  'od.sttGpu':
    'Whisper large v3 turbo robí z troch najmenej chýb; beží na grafickom čipe (WebGPU) a je to najväčšie sťahovanie ({size}).',
  'od.englishOnly': 'Iba angličtina',
  'od.languages': 'Jazyky: {list}',
  'od.languagesMany': 'Asi 100 jazykov',
  'od.attribution': 'Uvedenie autorstva: {text}',
  'od.f16Only':
    '{model} potrebuje 16-bitové výpočty na grafickom čipe (shader-f16), ktoré tento nemá: tu sa neponúka. Vyberte iný model.',
  'od.gpuMemoryUnsure':
    '{model} potrebuje asi {memory} grafickej pamäte, čo tento prehliadač pred stiahnutím nedokáže overiť: na slabšom grafickom čipe sa nemusí spustiť.',
  'od.sttNoteEnglish':
    'Váš hlas prevádza na text {model} v tomto zariadení: nahrávka sa neposiela a je to zadarmo; text potom ide modelu četu ako všetko, čo napíšete. {model} rozumie len angličtine: pre iný jazyk vyberte iný model alebo poskytovateľa.',
  'od.sttNoteGiven':
    'Váš hlas prevádza na text {model} v tomto zariadení: nahrávka sa neposiela a je to zadarmo; text potom ide modelu četu ako všetko, čo napíšete. {model} dostáva jazyk aplikácie ({language}) a iný nerozpozná: ak chcete diktovať v inom jazyku, zmeňte jazyk aplikácie ({where}) alebo vyberte poskytovateľa.',
  'od.sttNoteAuto':
    'Váš hlas prevádza na text {model} v tomto zariadení: nahrávka sa neposiela a je to zadarmo; text potom ide modelu četu ako všetko, čo napíšete. {model} rozpozná jazyk sám, z tých, ktoré uvádza jeho riadok.',
  'od.sttMore': 'Ďalšie modely prevodu reči na text',
  'od.ttsMore': 'Hlasové modely v tomto zariadení',
  'od.mayEvict':
    'Prehliadač ho môže odstrániť, keď v zariadení dôjde miesto - a Safari pri webe, ktorý nie je pridaný na plochu, po 7 dňoch bez návštevy. Dá sa stiahnuť znova.',
  'od.noSpace':
    'Málo miesta: prehliadač tomuto webu necháva {free} a model potrebuje {size}. Uvoľnite miesto alebo vyberte poskytovateľa.',
  'od.deleteAskSearch':
    'Vymazať {model} ({size}) z tohto zariadenia? Hľadanie podľa významu sa vypne a jeho vektory sa vymažú. Môžete ho stiahnuť znova a zapnúť.',
  'od.deleteAskVoice':
    'Vymazať {model} ({size}) z tohto zariadenia? Rozpoznávanie reči v tomto zariadení skončí, kým ho znova nestiahnete - žiadny poskytovateľ ho nenahradí.',
  'od.deleteAskImages':
    'Odstrániť {model} ({size}) z tohto zariadenia? Obrázky v tomto zariadení sa zastavia, kým ho znova nestiahnete - žiadny poskytovateľ ich neprevezme.',
  'od.deleteAskSpeech':
    'Odstrániť {model} ({size}) z tohto zariadenia? Vaše hlasy v tomto zariadení prestanú čítať, kým ho znova nestiahnete; namiesto nich číta hlas zariadenia.',
  'od.deleteAskReader':
    'Odstrániť {model} ({size}) z tohto zariadenia? Prestane predčítať, kým ho znova nestiahnete; namiesto neho číta hlas zariadenia.',
  'od.cloneFailed':
    'váš hlas v tomto zariadení to nedokázal prečítať (zariadeniu môže chýbať pamäť)',
  'od.errMissing':
    'Hlasovú správu sa nepodarilo prepísať: model nie je v tomto zariadení (stiahnite ho v Nastavenia → Hlas).',
  'od.errTimeout':
    'Hlasovú správu sa nepodarilo prepísať: model v tomto zariadení bežal príliš dlho a bol zastavený.',
  'od.errFailed':
    'Hlasovú správu sa nepodarilo prepísať: model v tomto zariadení nemohol bežať (prehliadaču možno chýba pamäť).',
  'ks.semSends':
    'Keď je zapnuté, text vašich indexovaných súborov a chatov sa posiela do {provider} ({model}) s vaším kľúčom, po niekoľkých častiach, a mení sa na vektory - rady čísel, ktoré vyjadrujú význam. Každé hľadanie pošle aj svoj dopyt. Vektory zostávajú v tomto zariadení; záloha ich neobsahuje (vytvoria sa znova z textu). Vypnutie ich vymaže.',
  'ks.semSwitchAsk':
    'Prejsť na {provider} ({model})? Text celého vášho indexu sa tam znova odošle s vaším kľúčom a doteraz vytvorené vektory sa vymažú.',
  'ks.semSwitch': 'Prejsť a odoslať znova',
  'ks.semCost':
    'Na odoslanie toho, čo index teraz obsahuje: asi {tokens} tokenov, asi {cost} podľa cenníka poskytovateľa.',
  'ks.semCostUnknown': 'Na odoslanie toho, čo index teraz obsahuje: asi {tokens} tokenov.',
  'ks.semProgress': 'Časti indexu s vektormi: {embedded} z {chunks}.',
  'ks.semStarting': 'Začne, keď je otvorený chat.',
  'ks.semBuilding': 'Vytvárajú sa vektory, po niekoľkých častiach…',
  'ks.semWaiting': 'Dosiahol sa minútový limit poskytovateľa: ďalší pokus o minútu.',
  'ks.semDone': 'Hotovo: celý index sa prehľadáva aj podľa významu.',
  'ks.semPaused':
    'Zastavené: nič sa neposiela, kým nebudete pokračovať (alebo znova neotvoríte aplikáciu).',
  'ks.semFull': 'Dosiahol sa limit {max} vektorov: zvyšok indexu sa prehľadáva len podľa slov.',
  'ks.semFailed': 'Zastavené: {reason} Vyhľadávanie podľa slov funguje ako predtým.',
  'ks.semFail.refused': 'poskytovateľ odmietol kľúč.',
  'ks.semFail.quota': 'vyčerpala sa kvóta poskytovateľa.',
  'ks.semFail.noBalance': 'na účte nezostal žiadny zostatok.',
  'ks.semFail.notOffered': 'tento model nie je pre tento kľúč dostupný.',
  'ks.semFail.network': 'poskytovateľ neodpovedal.',
  'ks.semFail.unusable':
    'model poslal vektory, ktoré sa nedajú uložiť (inej veľkosti, než bola požadovaná, alebo než majú uložené): zvoľte iný model pre embeddingy.',
  'ks.semFail.failed': 'odpoveď poskytovateľa sa nedala použiť.',
  'ks.semFail.deviceMissing': 'model už v tomto zariadení nie je.',
  'ks.semFail.deviceFailed':
    'model v tomto zariadení nemohol bežať (prehliadaču možno chýba pamäť).',
  'ks.semQueryFailed': 'Posledné hľadanie nemohlo použiť význam, a tak hľadalo len podľa slov.',
  'ks.semSent': 'Z tejto stránky zatiaľ odoslané: {tokens} tokenov.',
  'ks.semSentAbout': 'Z tejto stránky zatiaľ odoslané: asi {tokens} tokenov.',
  'ks.semStop': 'Zastaviť',
  'ks.semResume': 'Pokračovať',
  'ks.semRetry': 'Skúsiť znova',
  'sk.title': 'Zručnosti',
  'sk.lead':
    'Zručnosť je súbor pokynov pre určitý druh úlohy. Asistent vidí opis každej zručnosti a zvyšok číta, len keď to úloha potrebuje.',
  'sk.dataNote':
    'Všetko v zručnosti je text. Aplikácia z nej nič nespúšťa: asistent môže čítať jej súbory a kód spúšťa len vo vlastnom sandboxe, po tom, čo sa vás opýta. Za zručnosť, ktorú pridáte, zodpovedáte vy.',
  'sk.builtin': 'Vstavané',
  'sk.yours': 'Vaše zručnosti',
  'sk.none': 'Zatiaľ ste nepridali žiadnu zručnosť.',
  'sk.add': 'Pridať zručnosť',
  'sk.addHint':
    'Súbor Markdown (.md), alebo archív .zip či .skill s jedným alebo viacerými priečinkami zručností (každý so súborom SKILL.md).',
  'sk.use': 'Používať zručnosť {name}',
  'sk.view': 'Zobraziť',
  'sk.delete': 'Vymazať',
  'sk.deleteConfirm': 'Vymazať zručnosť {name} z tohto zariadenia?',
  'sk.files': 'Súbory: {count}',
  'sk.skipped': 'Vynechané (nie je text): {count}',
  'sk.reviewTitle': 'Pridať k vašim zručnostiam',
  'sk.name': 'Názov',
  'sk.description': 'Kedy ju použiť',
  'sk.save': 'Pridať',
  'sk.replace': 'Nahradiť zručnosť s týmto názvom, ktorú už máte',
  'sk.err.type': 'Vyberte súbor .md, .zip alebo .skill.',
  'sk.err.archive': 'Tento súbor nie je archív ZIP, alebo je poškodený.',
  'sk.err.big':
    'Archív je príliš veľký: príliš veľa súborov, príliš veľa bajtov, alebo sa rozbalí do mnohonásobku svojej veľkosti.',
  'sk.err.entry':
    'Archív obsahuje položku, ktorú nemožno použiť: cestu mimo archívu, odkaz alebo rovnaký názov dvakrát.',
  'sk.err.encrypted': 'Archív je chránený heslom. Odstráňte heslo a skúste to znova.',
  'sk.err.method':
    'Archív používa kompresiu, ktorú táto aplikácia nevie čítať. Uložte ho ako bežný ZIP.',
  'sk.err.noSkill': 'V archíve sa nenašiel žiadny SKILL.md.',
  'sk.err.frontmatter':
    'SKILL.md musí byť text, ktorý sa začína názvom a opisom medzi riadkami ---.',
  'sk.err.name':
    'Názov tvoria malé latinské písmená, číslice a jednotlivé spojovníky, najviac 64 znakov.',
  'sk.err.description': 'Je potrebný opis, najviac 1024 znakov.',
  'sk.err.size': 'Zručnosť je príliš veľká.',
  'sk.err.builtin': 'Tento názov má vstavaná zručnosť. Zvoľte iný.',
  'sk.err.limit': 'Viac zručností aplikácia neuchováva. Najprv jednu vymažte.',
  'mcp.title': 'Servery MCP',
  'mcp.lead':
    'Pripojte vlastné servery nástrojov (Model Context Protocol, cez HTTP). Asistent potom môže volať ich nástroje a to, čo odosiela, ide na daný server. Za server, ktorý pridáte, zodpovedáte vy.',
  'mcp.empty': 'Zatiaľ žiadne servery.',
  'mcp.add': 'Pridať server',
  'mcp.url': 'Adresa',
  'mcp.name': 'Názov (nepovinný)',
  'mcp.auth': 'Autorizácia',
  'mcp.authNone': 'Žiadna',
  'mcp.authHeaders': 'Hlavičky',
  'mcp.authOauth': 'Prihlásenie (OAuth)',
  'mcp.headerName': 'Názov hlavičky',
  'mcp.headerValue': 'Hodnota',
  'mcp.headerAdd': 'Pridať hlavičku',
  'mcp.headersNote':
    'Hodnoty sú šifrované a uložené v tomto zariadení, rovnako ako vaše kľúče. Odosielajú sa iba tomuto serveru.',
  'mcp.oauthNote':
    'Budete presmerovaní na prihlasovaciu stránku servera a potom späť sem. Prihlásenie je v tomto zariadení uložené šifrovane.',
  'mcp.connecting': 'Pripája sa…',
  'mcp.needsAuth': 'Je potrebné prihlásenie',
  'mcp.notConnected': 'Nepripojené',
  'mcp.use': 'Používať server {name}',
  'mcp.reconnect': 'Pripojiť znova',
  'mcp.refresh': 'Obnoviť nástroje',
  'mcp.refreshHint':
    'Znova načíta nástroje, zručnosti a aplikácie servera cez to isté pripojenie: bez nového prihlásenia a chat, ktorý práve odpovedá, si svoje nástroje ponechá, kým neskončí. Ak ich server nemôže znova uviesť, pripojí sa od začiatku: jeho nástroje na chvíľu zmiznú a volanie v tej chvíli môže zlyhať.',
  'mcp.remove': 'Odstrániť',
  'mcp.removeConfirm': 'Odstrániť {name} z tohto zariadenia aj s jeho hlavičkami a prihlásením?',
  'mcp.signIn': 'Prihlásiť sa',
  'mcp.signOut': 'Odhlásiť sa',
  'mcp.tools': 'Nástroje: {count}',
  'mcp.readOnly': 'len na čítanie',
  'mcp.toolsNote':
    'Každý nástroj sa riadi režimom povolení četu (teraz: {mode}), ak mu nedáte vlastné povolenie. Volania jeho aplikácie sa riadia rovnakým režimom. „Vždy sa pýtať“ sa pýta zakaždým, aj v režime Auto, aj pri aplikáciách. Zablokovaný: asistentovi sa neponúka a volania jeho aplikácie sa odmietajú. Zmena platí od ďalšej správy.',
  'mcp.tool.appOnly': 'len pre aplikáciu',
  'mcp.tool.destructive': 'môže mazať údaje',
  'mcp.tool.hasApp': 'má rozhranie',
  'mcp.tool.appOff': 'Jeho rozhranie sa nezobrazuje: aplikácie tohto servera sú vypnuté.',
  'mcp.perm.for': 'Povolenie pre {name}',
  'mcp.perm.mode': 'Podľa režimu',
  'mcp.perm.allow': 'Vždy povoliť',
  'mcp.perm.ask': 'Vždy sa pýtať',
  'mcp.perm.deny': 'Zablokovať',
  'mcp.perm.warn':
    'Tento nástroj môže na serveri mazať alebo meniť údaje. S „Vždy povoliť“ sa spustí bez pýtania v každom režime.',
  'mcp.perm.warnConfirm': 'Napriek tomu povoliť',
  'mcp.perm.badName':
    'Pre názov tohto nástroja sa povolenie nedá uložiť (je príliš dlhý alebo má znaky, ktoré sa nedajú uložiť), preto sa riadi režimom.',
  'mcp.perm.full':
    'Tento server už má {max} vlastných povolení. Najprv jedno vráťte na „Podľa režimu“.',
  'mcp.perm.notListed':
    'Server tento nástroj teraz neuvádza. Obnovte jeho nástroje a skúste to znova.',
  'mcp.perm.shared':
    'Iný nástroj tohto servera má pre asistenta rovnaký názov: pre oba platí prísnejšie z ich dvoch povolení.',
  'mcp.perm.kept':
    'Nástroje, ktoré server teraz neuvádza, ale majú uložené povolenie: {count}. Ich „Vždy sa pýtať“ a „Zablokovať“ znova platia, ak ich uvedie; „Vždy povoliť“ zmizne so svojím nástrojom.',
  'mcp.perm.forget': 'Zabudnúť ich',
  'mcp.perm.custom': 'Vlastné',
  'mcp.perm.forGroup': 'Povolenie pre každý nástroj v skupine „{group}“',
  'mcp.perm.forAll': 'Povolenie pre každý nástroj servera {name}',
  'mcp.perm.warnMany':
    'Nástroje tu, ktoré môžu na serveri mazať alebo meniť údaje: {count}. S „Vždy povoliť“ sa spustia bez pýtania v každom režime.',
  'mcp.perm.batchFull':
    'Server si drží najviac {max} vlastných povolení a takto by ich bolo {count}. Nič sa nezmenilo: vyberte pre menšiu skupinu alebo najprv vráťte niektoré nástroje na „Podľa režimu“.',
  'mcp.perm.batchNotListed':
    'Server teraz niektoré z týchto nástrojov neuvádza. Nič sa nezmenilo: obnovte jeho nástroje a skúste to znova.',
  'mcp.perm.batchBadName':
    'Pre názvy niektorých z týchto nástrojov nemožno povolenie uložiť. Nič sa nezmenilo.',
  'mcp.groupsNote':
    'Každý nástroj je len v jednej skupine, v prvej, ktorá sedí: „Len pre aplikáciu“, „Menia alebo mažú údaje“ (s rozhraním aj bez), „Interaktívne“, „Len na čítanie“. „Vždy povoliť“ pri skupine „Interaktívne“ alebo „Len na čítanie“ preto nikdy nezahrnie nástroj, ktorý zapisuje. Povolenie skupiny sa nastaví každému jej nástroju; nástroj zmenený samostatne urobí zo skupiny „Vlastné“ a ten, ktorý server pridá neskôr, začína na „Podľa režimu“.',
  'mcp.group.all': 'Všetky nástroje',
  'mcp.group.app': 'Len pre aplikáciu',
  'mcp.group.write': 'Menia alebo mažú údaje',
  'mcp.group.interactive': 'Interaktívne',
  'mcp.group.read': 'Len na čítanie',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Nástroje v tejto skupine',
  'mcp.group.shown': 'Zodpovedá: {shown} z {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Nájsť nástroj podľa názvu',
  'mcp.filterNote':
    'Filter len zužuje zoznam: povolenie skupiny aj „Všetky nástroje“ sa naďalej nastavia každému nástroju skupiny alebo servera, či je zobrazený, alebo nie.',
  'mcp.now.assistant': 'Teraz pre asistenta: {what}',
  'mcp.now.app': 'Teraz pre jeho aplikáciu: {what}',
  'mcp.effect.runs': 'spustí sa bez pýtania',
  'mcp.effect.asks': 'najprv sa vás opýta',
  'mcp.effect.blocked': 'zablokovaný',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Pýtať sa',
  'mcp.mode.askAll': 'Pýtať sa vždy',
  'mcp.mode.readOnly': 'Len čítanie',
  'mcp.skills': 'Zručnosti z tohto servera',
  'mcp.skillsFor': 'Zručnosti servera {name}',
  'mcp.skillsNote':
    'Experimentálne. Zručnosti servera sa ponúkajú asistentovi a skôr než sa k nemu text niektorej dostane, opýtame sa vás v chate. Zapnutie sa pripojí znova, novším protokolom (2026-07-28), ak ho server má.',
  'mcp.apps': 'Aplikácie z tohto servera',
  'mcp.appsFor': 'Aplikácie servera {name}',
  'mcp.appsNote':
    'Vlastné rozhranie nástroja, zobrazené v chate v izolovanom rámci na inej stránke (agent-demo-apps.dudko.workers.dev): nemôže čítať tento chat, vaše kľúče ani súbory. Jeho nástroje sa riadia oprávnením, ktoré ste zvolili pre nástroje: v režime Auto sa spúšťajú bez pýtania, v režime Pýtať sa zmena čaká na vašu odpoveď a v režime Len čítanie sa odmietne. Povolenie, ktoré dáte jednotlivému nástroju v zozname nižšie, má prednosť pred režimom. Predvolene vypnuté.',
  'mcp.questionsNote':
    'Počas volania nástroja vás server môže požiadať o vyplnenie formulára. Odpoveď ide len tomu serveru: nikdy asistentovi a neuchováva sa.',
  'mcp.err.url':
    'Zadajte webovú adresu ako https://example.com/mcp, bez používateľského mena a hesla.',
  'mcp.err.insecure': 'Možno použiť len adresy https:// (http:// funguje iba pre localhost).',
  'mcp.err.duplicate': 'Tento server už v zozname je.',
  'mcp.err.header':
    'Každá hlavička potrebuje názov a hodnotu v jednom riadku. Niektoré názvy nastavuje prehliadač a nemožno ich použiť.',
  'mcp.err.limit': 'Viac serverov aplikácia neuchováva. Najprv jeden odstráňte.',
  'mcp.err.noAnswer':
    'Server neodpovedá. Je nedostupný, alebo nepovoľuje požiadavky z {origin} (jeho nastavenia CORS musia túto adresu povoliť).',
  'mcp.err.corsHeaders':
    'Niektoré požiadavky zostali bez odpovede. Server, alebo jeho prihlasovací server, musí v nastaveniach CORS povoliť {origin} a hlavičky požiadaviek.',
  'mcp.err.elsewhere': 'Server odkázal aplikáciu na inú adresu ({host}). Tam aplikácia nejde.',
  'mcp.err.unauthorized':
    'Server požiadavku odmietol ({status}). Skontrolujte hlavičky, alebo zvoľte prihlásenie.',
  'mcp.err.status': 'Server odpovedal chybou ({status}).',
  'mcp.err.timeout': 'Server neodpovedal včas.',
  'mcp.err.failed': 'Pripojenie sa nepodarilo: toto neodpovedá ako server MCP.',
  'mcp.err.notSaved':
    'Prehliadač to neuložil: jeho úložisko pre tento web je plné alebo nedostupné. Nič sa nezmenilo.',
  'mcp.err.oauth': 'Prihlásenie nebolo dokončené. Skúste to znova.',
  'pwa.install': 'Nainštalovať aplikáciu',
  'pwa.installShort': 'Nainštalovať',
  'pwa.iosHint': 'Inštalácia: ťuknite na Zdieľať a potom na „Pridať na plochu“.',
  'pwa.installed': 'Aplikácia je v tomto zariadení nainštalovaná.',
  'pwa.updateReady': 'Nová verzia aplikácie je pripravená.',
  'pwa.reload': 'Načítať znova',
  'tabs.wiped':
    'Všetko v tomto zariadení bolo vymazané na inej karte aplikácie, preto sa táto karta spustila znova.',
  'tabs.restored':
    'Na inej karte aplikácie bola obnovená záloha, preto sa táto karta spustila znova s ňou.',
  'outdated.data':
    'Vaše údaje sú stále tu, v tomto zariadení. Prevzala ich novšia verzia aplikácie a táto staršia stránka ich nedokáže prečítať. Načítajte znova a získate novšiu verziu.',
  'outdated.still':
    'Toto je stále staršia verzia. Zavrite ostatné karty a okná aplikácie, skontrolujte, či ste online, a načítajte znova.',
  'app.crashed': 'Na tejto obrazovke sa niečo pokazilo.',
  'app.resetChat': 'Obnoviť túto konverzáciu',
  'pwa.offline':
    'Ste offline. Aplikácia sa otvorí aj bez siete, ale odpovede potrebujú spojenie s poskytovateľom.',
  'dec.title': 'Rozhodnutia',
  'dec.lead':
    'Malý rýchly model odpovedá na uzavreté otázky agenta - potrebuje správa plán, je práca hotová - a keď si nie je istý, nechá ich modelu chatu.',
  'dec.off': 'Vypnuté',
  'dec.sends':
    'Každá otázka - vaša správa, plán, doterajšie výsledky - ide s vaším kľúčom do {provider}.',
  'dec.sendsServer':
    'Každá otázka ide na váš server {provider}, ktorý musí vracať pravdepodobnosti tokenov (logprobs); server, ktorý ich nevracia, sa nepoužije.',
  'dec.sendsDevice':
    'Zodpovedané na tomto zariadení: nič sa neodosiela. Malý klasifikátor - odpovedá, len keď si je istý.',
  'od.consentDecisions':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prehliadači na tomto zariadení. Beží tu: čo číta, sa kvôli tomu nikam neodosiela. Na uzavreté otázky agenta odpovedá, len keď si je istý, a zvyšok nechá modelu chatu. Jeho prostredie na spustenie ({runtime}) pochádza z tejto stránky.',
  'od.deleteAskDecisions':
    'Odstrániť {model} ({size}) z tohto zariadenia? Rozhodovanie na tomto zariadení sa zastaví, kým ho znova nestiahnete.',
  'self.chatModel': 'Model chatu',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Zručnosť: {name}',
  'self.connectMcp': 'Pripojiť server MCP',
  'self.connectMcpText':
    'Pridá server podľa adresy. Kľúč alebo prihlásenie zadáte sami, v aplikácii.',
  'self.connectMcpNote': 'Pripájajte len server, ktorému veríte: jeho odpovede dostane model.',
  'self.serverOff': 'Vypnúť server MCP',
  'self.serverOffText': 'Server zostane v zozname; asistent už jeho nástroje nedostane.',
  'self.server': 'Server',
  'self.connectProvider': 'Otvoriť formulár na pripojenie poskytovateľa',
  'self.connectProviderText': 'Kľúč tam zadáte sami; asistent ho nevidí.',
  'self.provider': 'Poskytovateľ',
  'self.openSettings': 'Otvoriť stránku nastavení',
  'self.openSettingsText': 'Zobrazí stránku; sama nič nemení.',
  'self.page': 'Stránka',
  'self.toolsWhere':
    'Každú zmenu uvidíte skôr, než sa vykoná. Nastavíte to na karte „Servery MCP“, v časti „Nastavenia aplikácie“.',
}

export default sk
