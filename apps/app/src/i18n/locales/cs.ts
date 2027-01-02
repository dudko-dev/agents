import type { Catalog } from '../en.ts'

/** Čeština. Vykání. */
const cs: Catalog = {
  'onb.title': 'Váš asistent přímo v prohlížeči',
  'onb.lead':
    'Připojte poskytovatele modelů vlastním klíčem API. Klíč je zašifrovaný a uložený v tomto zařízení a posílá se jen tomuto poskytovateli.',
  'onb.pick': 'Vyberte poskytovatele',
  'onb.more': 'Další poskytovatele můžete připojit později v nastavení.',
  'prov.google': 'Modely Gemini. Je k dispozici bezplatný tarif.',
  'prov.anthropic': 'Modely Claude.',
  'prov.openai': 'Modely GPT.',
  'prov.openrouter': 'Jeden klíč k modelům mnoha firem.',
  'prov.deepseek': 'Modely DeepSeek.',
  'prov.qwen': 'Modely Qwen od Alibaba Cloud.',
  'prov.kimi': 'Modely Kimi od Moonshot AI.',
  'prov.cloudflareGateway':
    'Váš Cloudflare AI Gateway: modely mnoha poskytovatelů přes jednu adresu a k tomu obrázky a řeč z Workers AI.',
  'prov.local':
    'Vaše vlastní servery kompatibilní s OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, brána: jeden nebo více, pro chat, obrázky nebo řeč. Obvykle bez klíče; na tomto počítači nic počítač neopustí.',
  'prov.localName': 'Váš server (kompatibilní s OpenAI)',
  'srv.add': 'Přidat server',
  'srv.edit': 'Upravit',
  'srv.editTitle': 'Upravit {server}',
  'srv.rowBlurb': 'Váš vlastní server kompatibilní s OpenAI.',
  'srv.removeConfirm':
    'Odebrat {server}? Jeho adresa, klíč, další hlavičky, seznam modelů a vlastní hlasy se smažou z tohoto zařízení a hlasy vytvořené na něm se smažou na serveru, pokud to jeho API umí.',
  'srv.name': 'Název',
  'srv.nameHint': 'Jak aplikace tento server nazývá, například „Ollama“ nebo „Obrázky“.',
  'srv.nameTaken': 'Tento název má už jiný z vašich serverů.',
  'srv.addressHelp':
    'https:// funguje s jakýmkoli hostitelem. Prosté http:// funguje jen s localhost a 127.0.0.1: tato stránka běží přes https a prohlížeč blokuje její požadavky na jakoukoli jinou http adresu (smíšený obsah).',
  'srv.keepSecret':
    'Nechte prázdné, abyste zachovali uloženou hodnotu. Zůstane jen, dokud je adresa stejná.',
  'srv.headerName': 'Název hlavičky',
  'srv.headerValue': 'Hodnota',
  'srv.headerAdd': 'Přidat hlavičku',
  'srv.headerRemove': 'Odebrat tuto hlavičku',
  'prov.webllmName': 'Chat v tomto zařízení',
  'prov.webllm':
    'Model pro chat ve vašem prohlížeči, stažený jednou z Hugging Face a GitHubu: bez klíče a to, co mu napíšete, zůstane v zařízení. Jen chat - bez obrázků, hledání na webu a hlasu přes něj.',
  'key.title': 'Připojit: {provider}',
  'key.apiKey': 'Klíč API',
  'key.getKey': 'Kde získat klíč',
  'key.show': 'Zobrazit',
  'key.hide': 'Skrýt',
  'key.connect': 'Připojit',
  'key.checking': 'Ověřuji…',
  'key.back': 'Zpět',
  'key.note':
    'Aplikace ověří klíč tak, že si od poskytovatele vyžádá seznam modelů. Potom klíč zašifrovaně uloží v tomto prohlížeči.',
  'key.required': 'Vyplňte toto pole.',
  'key.region': 'Region',
  'key.regionHint': 'Klíč funguje jen v regionu, kde byl vytvořen.',
  'key.baseUrl': 'Adresa serveru',
  'key.baseUrlHint':
    'Jeho adresa kompatibilní s OpenAI. Obyčejné http jen na localhost nebo 127.0.0.1.',
  'key.baseUrlHintApp': 'Jeho adresa kompatibilní s OpenAI.',
  'key.plainHttp': 'Obyčejné http: klíč a chat putují touto sítí nešifrovaně.',
  'key.apiKeyOptional': 'Klíč API (volitelný)',
  'key.apiKeyOptionalHint': 'Jen pokud jej server vyžaduje. Posílá se pouze na tuto adresu.',
  'key.window': 'Kontextové okno (tokeny)',
  'key.windowHint':
    'Zadejte okno, se kterým byl server spuštěn (jak, říká nápověda níže). Prázdné: co uvádí server, jinak 4 096.',
  'key.tools': 'Volání nástrojů',
  'key.toolsHint': 'Pokud si nejste jisti, nechte první: funguje s jakýmkoli modelem.',
  'key.images': 'Obrázky',
  'key.imageModel': 'Model obrázků (volitelné)',
  'key.imageModelHint':
    'Model na vašem serveru, který vytváří obrázky (POST /v1/images/generations). Prázdné: v seznamu se najde model, jehož název to říká.',
  'key.imageEdits': 'Referenční obrázky',
  'key.speechModel': 'Model řeči (volitelné)',
  'key.speechModelHint':
    'Model, kterým váš server čte nahlas (POST /v1/audio/speech), například tts-1-hd. Prázdné: v seznamu se najde model, jehož název to říká.',
  'key.headers': 'Další hlavičky (volitelné)',
  'key.headersHint':
    'Posílají se jen na adresu tohoto serveru - například CF-Access-Client-Id a CF-Access-Client-Secret pro bránu za Cloudflare Access. Taková brána musí v nastavení CORS povolit i původ tohoto webu.',
  'cfg.address': 'Adresa brány',
  'cfg.addressHint':
    'Adresa vaší brány na vaší doméně, například https://ai.example.com - s /compat i bez.',
  'cfg.token': 'Token brány (nepovinné)',
  'cfg.tokenHint':
    'Jen pro bránu s ověřováním: AI Gateway → vaše brána → Settings → Authenticated Gateway → Create token. Posílá se jako cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (nepovinné)',
  'cfg.accessIdHint':
    'Jen pro bránu za Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (nepovinné)',
  'cfg.accessSecretHint':
    'Zobrazí se jen jednou, při vytvoření servisního tokenu. Vyplňte obě pole Access, nebo žádné.',
  'cfg.imageModel': 'Model pro obrázky (nepovinné)',
  'cfg.imageModelHint':
    'ID modelu Workers AI, například @cf/black-forest-labs/flux-1-schnell. Seznam brány žádný obrazový model neuvádí, proto se několik známých nabízí i tak.',
  'cfg.help':
    'Použijte bránu na vlastní doméně (AI Gateway → vaše brána → Domains), která povoluje {origin}. Prohlížeč nemůže volat gateway.ai.cloudflare.com: nedovolí jinému webu číst své odpovědi.',
  'cfg.docs': 'Dokumentace Cloudflare AI Gateway',
  'region.international': 'Mezinárodní',
  'region.singapore': 'Mezinárodní (Singapur)',
  'region.china': 'Čína',
  'region.beijing': 'Čína (Peking)',
  'opt.toolsPrompted': 'Pomocí pokynů (jakýkoli model)',
  'opt.toolsNative': 'Nativní volání funkcí',
  'opt.imagesNo': 'Modely čtou jen text',
  'opt.imagesYes': 'Modely čtou i obrázky',
  'opt.editsNo': 'Jen z popisu',
  'opt.editsYes': 'Také z vašich obrázků (/v1/images/edits)',
  'local.note':
    'K ověření adresy si aplikace vyžádá od serveru seznam modelů. Adresa a klíč se pak uloží zašifrované v tomto prohlížeči.',
  'local.test': 'Vyzkoušet připojení',
  'local.testing': 'Zkouším…',
  'local.testOk': 'Server na {url} odpovídá. Modely: {count} - {models}',
  'local.testImages': 'Vytváří obrázky: {models}',
  'local.help.title': 'Jak spustit server pro tuto stránku',
  'local.help.intro':
    'Aplikace volá server přímo z této stránky: nic nejde přes nikoho jiného. Spusťte server, povolte mu tuto stránku ({origin}) a pak zadejte jeho adresu výše.',
  'local.help.address': 'Adresa:',
  'local.help.allow': 'Povolte mu tuto stránku:',
  'local.help.ollamaMac': 'Aplikace pro macOS: spusťte toto a pak restartujte Ollama:',
  'local.help.ollamaLinux':
    'Služba v Linuxu: spusťte systemctl edit ollama.service, přidejte tento řádek pod [Service], pak systemctl daemon-reload a restartujte Ollama:',
  'local.help.lmstudioApp':
    'V aplikaci: Developer → Server Settings → Enable CORS. Nebo server spusťte takto:',
  'local.help.llamaNote':
    'Přijímá každou stránku, pokud neběží s --tools, --agent nebo MCP; novější sestavení naslouchají na portu 9931.',
  'local.help.window':
    'Nastavte kontextové okno, které server skutečně používá (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge a Firefox se mohou zeptat, zda tento web smí přistupovat k zařízením ve vaší síti: povolte to.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) nedovolí webu přistupovat k serveru na vašem počítači: použijte Chrome, Edge nebo Firefox.',
  'local.help.lan':
    'Server na jiném počítači ve vaší síti (http://192.168…) odmítají prohlížeče i bezpečnostní zásady aplikace: dejte mu adresu https.',
  'local.help.more': 'Více v průvodci aplikací',
  'err.unauthorized':
    'Poskytovatel klíč nepřijal ({status}). Zkontrolujte, že je zkopírovaný celý.',
  'err.forbidden': 'Klíč k tomu nemá přístup (403). Zkontrolujte jeho oprávnění.',
  'err.rateLimited':
    'Poskytovatel zatím odmítá (429): příliš mnoho požadavků nebo vyčerpaná kvóta.',
  'err.noBalance':
    'Poskytovatel odmítl: zůstatek účtu je vyčerpán ({status}). Dobijte ho u poskytovatele a zkuste to znovu.',
  'err.contentFilter':
    'Filtr obsahu poskytovatele tento požadavek odmítl ({status}). Formulujte ho jinak a zkuste to znovu.',
  'err.notFound': 'Poskytovatel tuto adresu nezná (404).',
  'err.server': 'Poskytovatel odpověděl chybou ({status}). Zkuste to za chvíli znovu.',
  'err.network':
    'Poskytovatele se nepodařilo zastihnout. Zkontrolujte připojení; požadavek může blokovat i rozšíření prohlížeče.',
  'err.offline': 'Nejste připojeni k internetu. Připojte se a zkuste to znovu.',
  'err.noModels': 'Klíč funguje, ale poskytovatel nemá chatovací model, který umí volat nástroje.',
  'err.badResponse': 'Poskytovatel odpověděl jinak, než aplikace čekala.',
  'err.invalidCredential':
    'Některé údaje nemají tvar, který poskytovatel používá. Zkontrolujte je a zkuste to znovu.',
  'err.localUnreachable':
    'Na {url} nic neodpovědělo. Zkontrolujte, že server běží na této adrese a portu. V Safari se web k vašemu počítači nedostane: použijte Chrome, Edge nebo Firefox.',
  'err.localCors':
    'Server na {url} odpověděl, ale tuto stránku odmítl (CORS). Povolte mu {origin} - {fix} - a restartujte ho.',
  'err.localBlocked':
    'Prohlížeč tomuto webu nedovolí přístup k {url}. Povolte přístup k síti nebo k tomuto zařízení v nastavení webu (vedle adresního řádku) a zkuste to znovu.',
  'err.localUrlInvalid': 'Toto není adresa serveru. Zadejte například http://localhost:11434/v1.',
  'err.localUrlScheme': 'Lze použít jen adresy http:// a https://.',
  'err.localUrlInsecure':
    'Obyčejné http funguje jen na localhost nebo 127.0.0.1 (tento počítač): jinde je prohlížeče ze stránky https odmítají, stejně jako bezpečnostní zásady aplikace. Pro server na jiném počítači použijte https.',
  'err.localUrlUserinfo':
    'Nevkládejte do adresy uživatelské jméno ani heslo: klíč zadejte do jeho vlastního pole.',
  'err.localUrlQuery': 'Zadejte adresu bez ? nebo #.',
  'err.localUrlOutside':
    'Aplikace neodeslala požadavek mimo adresu serveru ({base}): klíč dostává jen tato adresa.',
  'err.localImageElsewhere':
    'Váš server odpověděl obrázkem na jiné adrese. Aplikace bere obrázky jen ze samotného serveru.',
  'err.localWindow': 'Kontextové okno je počet tokenů, od 2 048 výše.',
  'err.localNoModels':
    'Server odpovídá, ale neuvádí žádný použitelný model - ani pro chat, ani pro obrázky, ani pro řeč. Nejprve nějaký načtěte (například ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access potřebuje Client ID i Client Secret. Vyplňte obě pole, nebo obě nechte prázdná.',
  'err.cfHost':
    'Prohlížeč nemůže volat gateway.ai.cloudflare.com: nedovolí stránce {origin} číst své odpovědi (CORS). Použijte bránu na vlastní doméně (AI Gateway → vaše brána → Domains).',
  'err.cfCors':
    'Brána na {url} odpověděla, ale tuto stránku odmítla (CORS). Musí povolit {origin}. Pokud je za Cloudflare Access, zkontrolujte i Client ID a Client Secret.',
  'err.cfUnreachable': 'Na {url} nic neodpovědělo. Zkontrolujte adresu brány a připojení.',
  'err.cfRefused':
    'Brána odmítla přístup ({status}). Zkontrolujte token brány a Client ID a Client Secret služby Cloudflare Access.',
  'err.cfUrlInvalid': 'Tohle není adresa brány. Zadejte například https://ai.example.com.',
  'err.cfModel':
    'Model pro obrázky je ID ve Workers AI, například @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Tuto hlavičku nelze odeslat: {name}. Použijte jednoduchý název (písmena, číslice, pomlčky), který prohlížeč povoluje, s hodnotou na jednom řádku.',
  'err.serverSaid': '{server}: server odpověděl chybou ({status}): „{message}“',
  'err.localRun':
    'Váš server neodpověděl. Zkontrolujte, že stále běží a přijímá tuto stránku (Nastavení → Poskytovatelé).',
  'err.run':
    'Odpověď se nepodařilo dokončit. Zkuste to znovu; pokud se to opakuje, zkontrolujte poskytovatele a jeho modely v nastavení.',
  'err.runContext':
    'Tato konverzace je pro {model} příliš dlouhá (jeho okno má ~{window} tokenů), i když se dřívější část shrne. Začněte nový chat nebo vyberte model s větším oknem.',
  'err.runContextNoSize':
    'Tato konverzace je příliš dlouhá pro okno modelu {model}, i když se dřívější část shrne. Začněte nový chat nebo vyberte model s větším oknem.',
  'err.runOverhead':
    'Samotné pokyny a nástroje agenta potřebují asi {tokens} tokenů, víc, než pojme okno modelu {model}. Vyberte model s větším oknem nebo vypněte některé servery MCP a dovednosti.',
  'err.runNoPlan':
    '{model} nedodržel formát agenta: nenapsal plán, který by agent mohl přečíst. Zkuste to znovu nebo vyberte silnější model.',
  'err.runCutOff':
    '{model} byl useknut na {tokens} tokenech dřív, než dokončil plán. Vyberte silnější model nebo model s větším oknem.',
  'err.runCutAssumed':
    '{model} byl uříznut na {tokens} tokenech, než dokončil plán: jeho podíl okna {window} tokenů, které aplikace předpokládala, protože {server} žádné neuvádí. Pokud ho server spouští s větším oknem, zadejte ho v jemném nastavení tohoto modelu.',
  'err.runNoAnswer':
    '{model} nenapsal žádnou odpověď. Zkuste to znovu nebo vyberte silnější model.',
  'err.toolsRefused':
    '{server} odmítl volání nástrojů pro {model}. V Nastavení → Poskytovatelé nastavte volání nástrojů na „Pomocí pokynů“, nebo vyberte jiný model.',
  'tiers.title': 'Modely',
  'tiers.providerTitle': 'Modely poskytovatele {provider}',
  'tiers.lead': 'Vybrané pro vás z nabídky {provider}. Každý můžete změnit.',
  'tiers.leadAll':
    'Vybrané pro vás z nabídky vašich poskytovatelů. Pro každou roli můžete zvolit jakýkoli model kteréhokoli z nich.',
  'tiers.providerLead':
    'Model, který {provider} dává každé roli. Zvolte některý z jeho modelů a použije se pro tuto roli.',
  'tiers.allRoles': 'Role napříč všemi poskytovateli',
  'tiers.smart': 'Chytrý',
  'tiers.smartHint': 'Plánuje práci a píše odpověď.',
  'tiers.medium': 'Vyvážený',
  'tiers.mediumHint': 'Odvádí většinu práce.',
  'tiers.cheap': 'Rychlý',
  'tiers.single':
    'Chat používá na všechno model {model}. Tyto tři platí znovu, až v chatu zvolíte „Automaticky“.',
  'tiers.cheapHint': 'Jednoduché kroky za nejnižší cenu.',
  'tiers.thinkingHint': 'Volba přímo v chatu má přednost.',
  'tiers.thinkingDevice': 'Na tomto zařízení: určuje to model, ne zde.',
  'tiers.acrossHint':
    'Každá role se vybírá ze všech vašich poskytovatelů: nejsilnější model pro „Chytrý“, nejvýhodnější pro „Vyvážený“, nejlevnější pro „Rychlý“. Každé volání jde ke svému poskytovateli, s jeho vlastním klíčem.',
  'tiers.fallback':
    'Vámi zvolený model {model} ({provider}) teď není dostupný, takže pro tuto roli platí „Automaticky“.',
  'tiers.inUse': 'Používané',
  'tiers.inUseHere': 'Používá se',
  'tiers.inUseElsewhere': 'Používá se: {model} · {provider}',
  'tiers.auto': 'Automaticky',
  'tiers.chooseHere': 'Zvolte model…',
  'tiers.window': 'kontext: {tokens} tokenů',
  'tiers.count': {
    one: '{count} vhodný model',
    few: '{count} vhodné modely',
    many: '{count} vhodného modelu',
    other: '{count} vhodných modelů',
  },
  'tiers.reused':
    'Tento poskytovatel má méně než tři vhodné modely, takže jeden model zastává víc rolí.',
  'tiers.updated': 'Seznam z {date}',
  'tiers.refresh': 'Obnovit seznam',
  'tiers.continue': 'Začít konverzaci',
  'use.title': 'Používané modely',
  'use.lead':
    'Používají se jen modely zapnuté zde: z nich vybírá „Automaticky“ a jen ty aplikace nabízí. Zapnutá skupina přijímá i modely, které do ní server přidá.',
  'use.choose': 'Vybrat modely',
  'use.needed': {
    one: '{server} nabízí {count} model. Vyberte, které smí aplikace používat. Do té doby se používají jen modely, které jste si sami vybrali.',
    few: '{server} nabízí {count} modely. Vyberte, které smí aplikace používat. Do té doby se používají jen modely, které jste si sami vybrali.',
    many: '{server} nabízí {count} modelu. Vyberte, které smí aplikace používat. Do té doby se používají jen modely, které jste si sami vybrali.',
    other:
      '{server} nabízí {count} modelů. Vyberte, které smí aplikace používat. Do té doby se používají jen modely, které jste si sami vybrali.',
  },
  'use.noChat':
    'Žádný ze zapnutých modelů serveru {server} neumí vést chat. Vyberte, které modely smí aplikace používat.',
  'use.allUsed': {
    one: 'Používá se {count} model',
    few: 'Používají se všechny {count} modely',
    many: 'Používá se všech {count} modelu',
    other: 'Používá se všech {count} modelů',
  },
  'use.some': 'Používané: {used} z {total}',
  'use.all': 'Všechny',
  'use.none': 'Žádný',
  'use.group': 'Používat všechny modely skupiny {group}',
  'use.model': 'Používat {model}',
  'use.other': 'Bez skupiny',
  'use.count': '{used} z {total}',
  'use.named': 'Nastaveno v nastavení serveru',
  'use.pinned': 'Vždy se používá: pro obrázky a řeč',
  'unavail.message': 'Model {model} ({tier}) není s tímto klíčem dostupný.',
  'unavail.noBalance': '{model} ({tier}): zůstatek účtu {provider} je vyčerpán.',
  'unavail.refused': '{model} ({tier}): {provider} klíč nepřijal.',
  'unavail.action': 'Vybrat jiný model',
  'reason.newest': 'nejnovější {family}',
  'reason.newestPreview': 'nejnovější {family}, předběžná verze',
  'reason.cheapest': 'nejlevnější z těch, které volají nástroje',
  'reason.priciest': 'nejdražší, a tedy nejspíš nejschopnější',
  'reason.middle': 'cenou mezi zbylými dvěma',
  'reason.nearest': 'nejbližší ze zbývajících',
  'reason.reused': 'stejný jako „{tier}“',
  'reason.only': 'jediný vhodný model',
  'reason.override': 'vaše volba',
  'reason.across': '{reason}, nejlepší z vašich poskytovatelů pro tuto roli',
  'chat.emptyTitle': 'S čím pomoci?',
  'chat.voiceMessage': 'Hlasová zpráva',
  'chat.notHere':
    'Tento chat na tomto zařízení není. Chaty se ukládají v prohlížeči, ve kterém vznikly: odkaz na chat ho otevře jen tam.',
  'chats.stops': 'Odpovědi se ještě píší. Tímto je zastavíte.',
  'chat.emptyLead':
    'Ptejte se v jakémkoli jazyce. Pro přesné odpovědi — součty, data, úklid seznamu — umím spustit malý program.',
  'chat.try1': 'Kolik dní zbývá do konce roku?',
  'chat.try2': 'Seřaď tento seznam a odstraň duplicity: hruška, jablko, fík, jablko, kiwi, hruška',
  'chat.try3': 'Pomoz mi napsat zdvořilé odmítnutí pozvání',
  'chat.orchestrate': 'Spustit úlohu jako graf agentů',
  'chat.orchestrateHint': 'Popište úlohu pro graf agentů.',
  'chat.orchestrateExample':
    'Porovnej tři programovací jazyky pro backend:\n1. Shromáždi informace o nejpopulárnějších jazycích\n2. Vyber první 3 a paralelně vyber kritéria pro hodnocení jazyka\n3. Paralelně ohodnoť vybrané jazyky\n4. Nech hodnocení posoudit kritiky\n5. Sestav výsledek do pěkné HTML tabulky',
  'chat.settings': 'Nastavení',
  'chat.provider': 'Poskytovatel',
  'chat.auto': 'Automaticky',
  'chat.autoAcross': 'Automaticky napříč poskytovateli',
  'chat.autoAcrossShort': 'Automaticky · všichni',
  'chat.thinkingFallback': 'Výchozí ({level} není pro tyto modely k dispozici)',
  'chat.fitDone':
    'Přepnuto na {model} (okno ~{window} tokenů): dřívější konverzaci shrnul {by}, aby se vešla.',
  'chat.fitTooLong':
    'Přepnuto na {model} (okno ~{window} tokenů): i po shrnutí modelem {by} je tato konverzace pro něj příliš dlouhá. Začněte nový chat nebo vyberte model s větším oknem.',
  'chat.fitNone':
    'Tato konverzace je pro {model} příliš dlouhá (okno ~{window} tokenů) a žádný připojený model ji nedokázal shrnout. Začněte nový chat nebo vyberte model s větším oknem.',
  'chat.runWindow': 'okno ~{tokens}',
  'chat.runWindowCompacted': 'okno ~{tokens} · zhuštěno',
  'chat.fitOverhead':
    'Okno modelu {model} (~{window} tokenů) je příliš malé už jen pro pokyny a nástroje asistenta (asi {tokens} tokenů). Vyberte model s větším oknem.',
  'chat.fitOverheadDevice':
    'Okno modelu {model} (~{window} tokenů) je příliš malé pro pokyny a nástroje asistenta na tomto zařízení (asi {tokens} tokenů). Vyberte model s větším oknem.',
  'chat.noFileWritten': 'V této odpovědi nebyl zapsán žádný soubor.',
  'chat.tooSmall': 'na tento chat příliš malý',
  'chat.noToolCalls': 'nástroje pomocí pokynů',
  'models.showAll': 'Zobrazit všechny modely',
  'models.hideUnfit': 'Skrýt modely, které nezvládnou agenta',
  'models.hiddenNote':
    'Skryté modely, které nezvládnou agenta: {count}. Zapněte, abyste je viděli i s důvodem; vybrat některý můžete i tak.',
  'models.whyNotChat': 'není chatovací model',
  'models.whyNoTools': 'bez volání nástrojů',
  'models.whyTooSmall': 'na agenta příliš malý',
  'picker.title': 'Vyberte model',
  'picker.open': 'Hledat ve všech modelech…',
  'picker.search': 'Hledat modely',
  'picker.pinned': 'Připnuté',
  'picker.recent': 'Nedávné',
  'picker.pin': 'Připnout {model}',
  'picker.unpin': 'Odepnout {model}',
  'picker.none': 'Žádný model neodpovídá „{query}“.',
  'picker.tools': 'nástroje',
  'picker.vision': 'obrázky',
  'chat.allModels': 'Všechny modely…',
  'files.add': 'Přidat soubory',
  'files.downloadAll': 'Stáhnout vše (.zip)',
  'files.clear': 'Smazat všechny soubory',
  'files.clearConfirm': 'Smazat všechny soubory z tohoto zařízení? Nelze to vrátit zpět.',
  'files.note': 'Soubory zůstávají v tomto prohlížeči. Asistent je může číst a vytvářet nové.',
  'files.tooLarge': 'Soubor {name} je větší než {mb} MB, proto nebyl přidán.',
  'files.tooManyPixels': 'Obrázek {name} má více než {mp} megapixelů, proto nebyl přidán.',
  'files.originalNotKept':
    'Soubor {name} je větší než {mb} MB, proto se v tomto zařízení uložil jen jeho text - originál uložen nebyl.',
  'files.quota':
    'V tomto prohlížeči už není místo pro {name}. Smažte některé soubory a zkuste to znovu.',
  'files.failed': 'Soubor {name} se nepodařilo uložit.',
  'files.zipTooLarge':
    'Soubory mají dohromady více než {mb} MB: to je na jeden archiv v tomto prohlížeči příliš. Stáhněte je jednotlivě.',
  'files.zipFailed': 'Archiv se nepodařilo vytvořit.',
  'pdf.scanSeen': 'Sken · stránky, které asistent vidí: {shown} z {total}',
  'pdf.scanNoImages': 'Sken · tento model chatu neumí číst obrázky, takže ho asistent nevidí',
  'pdf.mixedSeen': 'Naskenované stránky, které asistent vidí jako obrázky: {shown} z {pages}',
  'pdf.mixedNoImages': 'Naskenované stránky, které tento model chatu nepřečte: {pages}',
  'pdf.scanReading': 'Čte se sken {name}: stránka {page} z {total}',
  'pdf.scanStop': 'Zastavit',
  'pdf.scanUnreadable':
    'Toto PDF je sken a žádnou jeho stránku se nepodařilo přečíst jako obrázek.',
  'pdf.scanProtected':
    'Toto PDF je chráněné heslem nebo omezeními, proto zde jeho naskenované stránky nelze přečíst. Kopii uloženou bez ochrany (například vytištěnou do PDF) přečíst lze.',
  'pdf.scanStopped': 'Zastaveno: z {name} nebylo nic přiloženo.',
  'pdf.failed':
    'Toto PDF se nepodařilo přečíst. Může být poškozené, chráněné heslem nebo příliš velké.',
  'att.noImages':
    'Model chatu neumí číst obrázky. Vyberte v Nastavení jiný model, nebo obrázek popište slovy.',
  'att.noFiles': 'Model chatu neumí číst tento druh souboru. Vložte místo toho jeho text.',
  'img.title': 'Obrázky',
  'img.lead':
    'Asistent může vytvářet obrázky pomocí obrazového modelu připojeného poskytovatele. Každý obrázek se platí vaším klíčem.',
  'img.leadOff':
    'Asistent může vytvářet obrázky pomocí obrazového modelu připojeného poskytovatele (každý obrázek se platí vaším klíčem), vašeho vlastního serveru nebo na tomto zařízení.',
  'img.leadServer':
    'Asistent vytváří obrázky pomocí obrazového modelu vašeho serveru {server}. Běží tam: žádný poskytovatel za to neúčtuje váš klíč.',
  'img.leadGateway':
    'Asistent vytváří obrázky obrazovým modelem Workers AI přes váš Cloudflare AI Gateway. Cloudflare je účtuje na váš účet.',
  'img.leadDevice':
    'Asistent vytváří obrázky pomocí {model} na tomto zařízení. Běží tady: zdarma a po stažení modelu i offline.',
  'img.off': 'Vypnuto',
  'img.model': 'Obrazový model',
  'img.auto': 'Automaticky: {model}',
  'img.none':
    'Žádný z připojených poskytovatelů zde neumí vytvářet obrázky. Umí to Google AI, OpenAI, OpenRouter a Cloudflare AI Gateway.',
  'img.noModel': 'Tento klíč {provider} nemá žádný obrazový model.',
  'img.pictures': 'Když požádám o obrázek',
  'img.picturesAsk': 'Zeptat se mě',
  'img.picturesGenerate': 'Vždy generovat',
  'img.picturesDraw': 'Vždy kreslit',
  'img.picturesNote':
    '„Zeptat se mě“: jednou za chat se asistent zeptá, zda obrázek vygenerovat (čerpá kvótu obrázků tohoto klíče), nebo ho nakreslit jako SVG.',
  'img.picturesNoteServer':
    '„Zeptat se mě“: jednou za chat se asistent zeptá, zda obrázek vygenerovat (udělá ho váš server), nebo ho nakreslit jako SVG.',
  'img.picturesNoteGateway':
    'Zeptat se: jednou za chat se asistent zeptá, zda má obrázek vygenerovat (udělá ho vaše brána, účtuje Cloudflare), nebo nakreslit jako SVG.',
  'img.picturesNoteDevice':
    '„Zeptat se mě“: jednou za chat se asistent zeptá, zda obrázek vygenerovat (vznikne na tomto zařízení, zdarma), nebo ho nakreslit jako SVG.',
  'img.deviceNote':
    'Obrázky vytváří {model} v tomto zařízení: popis se nikam neposílá a je to zdarma. Obrázek má 384 × 384 pixelů a trvá několik minut; chat ukazuje, jak daleko je, s tlačítkem Zastavit.',
  'img.deviceNoteCpu':
    'Obrázky vytváří {model} v tomto zařízení: popis se nikam neposílá a je to zdarma. Obrázek má 512 × 512 pixelů a trvá několik minut; chat ukazuje, jak daleko je, s tlačítkem Zastavit.',
  'img.deviceNote512':
    'Obrázky vytváří {model} v tomto zařízení: popis se nikam neposílá a je to zdarma. Obrázek má 512 × 512 pixelů a trvá několik minut; chat ukazuje, jak daleko je, s tlačítkem Zastavit.',
  'img.deviceNote1024':
    'Obrázky vytváří {model} v tomto zařízení: popis se nikam neposílá a je to zdarma. Obrázek má 1024 × 1024 pixelů a trvá několik minut; chat ukazuje, jak daleko je, s tlačítkem Zastavit.',
  'img.deviceOffer':
    'Obrázky lze vytvářet i v tomto zařízení, bez poskytovatele a bez odesílání: stáhněte {model} ({size}) níže a pak nahoře zvolte „{option}“. Běží na grafickém čipu a jeden obrázek trvá několik minut.',
  'img.deviceModel': 'Model v tomto zařízení',
  'img.deviceOfferCpu':
    'Obrázky lze vytvářet i v tomto zařízení, bez poskytovatele a bez odesílání: stáhněte {model} ({size}) níže a pak nahoře zvolte „{option}“. Běží na procesoru a jeden obrázek trvá několik minut.',
  'img.deviceAbsent':
    'Obrázky se mají vytvářet v tomto zařízení, ale {model} tu není - byl smazán, vymazal jej prohlížeč, nebo jde o jiné zařízení. Stáhněte jej níže, nebo zvolte poskytovatele: do té doby se žádné obrázky nevytvářejí.',
  'img.deviceMaking': 'Obrázek se vytváří v tomto zařízení: {percent} %',
  'img.deviceLoading': 'Načítá se {model} v tomto zařízení…',
  'img.references':
    'U obrázku s vámi nebo s něčím, co ukážete (přiložená fotka, obrázek z vašich souborů), asistent pošle tento obrázek spolu s popisem službě {provider}, aby se mu výsledek podobal.',
  'img.noReferences':
    'Tento obrázkový model pracuje jen se slovy: přiloženou fotku použít nemůže, takže obrázek s vámi se vám nebude podobat.',
  'img.refused': 'Obrázek nevznikl. {reason}',
  'search.title': 'Vyhledávání na webu',
  'search.lead':
    'Asistent umí hledat na webu, když otázka potřebuje aktuální fakta. Výsledky se zobrazí pod jeho krokem a odpověď je cituje; výsledek se otevře na nové kartě. Samotná aplikace žádnou stránku nenačítá.',
  'search.on': 'Hledat na webu',
  'search.model': 'Model, který vyhledává',
  'search.noModel': 'Tento klíč {provider} neuvádí žádný model, který umí vyhledávat.',
  'search.sends':
    'Vyhledávání posílá {provider} jen dotaz, který napíše asistent - nikdy vaši konverzaci ani vaše soubory - s vaším klíčem {provider}.',
  'search.costGoogle':
    'Každé hledání je krátké volání Gemini s Google Search. Bezplatná úroveň Googlu dovoluje asi 20 hledání denně na model a klíč; některé modely a novější účty žádná bezplatná hledání nemají.',
  'search.costAnthropic':
    'Anthropic účtuje 10 USD za 1 000 hledání. Správce účtu může vyhledávání na webu vypnout.',
  'search.costOpenai':
    'OpenAI účtuje 10 USD za 1 000 hledání s uvažujícím modelem, 25 USD bez něj.',
  'search.costOpenrouter':
    'OpenRouter strhává každé hledání z vašich kreditů (asi 0,007 USD s vyhledáváním Exa), i s bezplatným modelem.',
  'search.costKimi': 'Moonshot AI účtuje 0,005 USD za hledání.',
  'search.costQwen':
    'Model Studio účtuje každé hledání: 10 USD za 1 000 v Singapuru, asi 0,57 USD za 1 000 v Pekingu.',
  'search.tokens':
    'Tokeny vyhledávacího modelu jsou navíc; počítají se do spotřeby odpovědi, poplatky za hledání ne.',
  'search.failed':
    'Vyhledávání na webu neproběhlo ({model}). {reason} Odpověď pokračovala bez něj.',
  'search.quota':
    'Kvóta hledání tohoto modelu na tomto klíči je zatím vyčerpaná ({status}), nebo ji tarif klíče nemá.',
  'search.notOffered':
    'Tento model není pro tento klíč dostupný ({status}): vyberte jiný model pro vyhledávání.',
  'search.disabled': 'Vyhledávání na webu je pro tento účet vypnuté; jeho správce ho může zapnout.',
  'search.action': 'Nastavení vyhledávání',
  'voice.title': 'Hlas',
  'voice.lead': 'Mluvte místo psaní a poslouchejte odpovědi.',
  'voice.stt': 'Řeč na text',
  'voice.sttNone':
    'Žádný z vašich poskytovatelů zde nepřevádí řeč na text (Google, OpenAI, OpenRouter a Cloudflare AI Gateway ano).',
  'voice.sttModel': 'Model řeči na text',
  'voice.sttSound':
    'Zvuk jde do {provider} s vaším klíčem, jen když použijete mikrofon nebo přiložíte nahrávku. Co slyší mikrofon, se v tomto zařízení neuchovává.',
  'voice.sttCostOpenai': 'OpenAI účtuje za minutu zvuku: asi $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google účtuje zvuk jako vstupní tokeny modelu (asi 25 za sekundu); bezplatný klíč má denní limit.',
  'voice.sttCostOpenrouter':
    'Na tomto zařízení se nahrávka převede na soubor WAV; OpenRouter ji předá poskytovateli zvoleného modelu, který je požádán, aby zapsal jen to, co zaznělo. Účtuje se jako zvukový vstup tohoto modelu, za ceny, které pro něj OpenRouter uvádí.',
  'voice.dictation': 'Diktování: mikrofon v poli zprávy',
  'voice.engine': 'Rozpoznává',
  'voice.engineProvider': '{provider}, s vaším klíčem',
  'voice.engineGateway': 'Váš Cloudflare AI Gateway',
  'voice.engineBrowser': 'Vlastní řečová služba prohlížeče',
  'voice.engineBrowserNote':
    'Se službou prohlížeče jde váš hlas k jeho výrobci – Googlu v Chromu, Applu v Safari – ne k poskytovateli, kterého jste připojili.',
  'voice.readTitle': 'Předčítání',
  'voice.read': 'Tlačítko Poslechnout u každé odpovědi',
  'voice.readBy': 'Čte',
  'voice.readDevice': 'Hlasy tohoto zařízení (zdarma)',
  'voice.readDeviceNote':
    'Většina hlasů prohlížeče je v tomto zařízení a funguje offline; online hlas (označený) posílá text výrobci prohlížeče.',
  'voice.online': 'online',
  'voice.readProvider': 'Hlas {provider}',
  'voice.readClone': 'Váš hlas v tomto zařízení',
  'voice.readModel': 'Hlasový model v tomto zařízení',
  'voice.cloneNote':
    '{voice} čte anglicky v tomto zařízení: nic se neodesílá. Jiné jazyky čte hlas zařízení níže. První část chvíli trvá.',
  'voice.modelNote':
    '{model} čte v tomto zařízení zvoleným hlasem: nic se neposílá a je to zdarma. Jazyk, který nemá, přečte hlas zařízení níže. První část chvíli trvá.',
  'voice.cloneOther': 'Váš hlas v tomto zařízení mluví jen anglicky: tohle přečetl hlas zařízení.',
  'voice.modelOther': '{model} tímto jazykem nemluví: přečetl to hlas zařízení.',
  'voice.readSends':
    'Text odpovědi jde do {provider} s vaším klíčem pokaždé, když stisknete Poslechnout.',
  'voice.readSendsServer':
    'Text odpovědi jde na váš server {provider} pokaždé, když stisknete Poslechnout.',
  'voice.readSendsGateway':
    'Text odpovědi jde přes váš Cloudflare AI Gateway pokaždé, když stisknete Poslechnout.',
  'voice.sttSoundGateway':
    'Zvuk jde přes váš Cloudflare AI Gateway, jen když použijete mikrofon nebo přiložíte nahrávku. Co slyší mikrofon, se v tomto zařízení neuchovává.',
  'voice.sttCostCloudflare':
    'Workers AI účtuje za minutu zvuku: asi $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI účtuje za přečtený text: $0.015 (aura-1) nebo $0.030 (aura-2) za tisíc znaků.',
  'voice.ttsModel': 'Model textu na řeč',
  'voice.ttsCostOpenai':
    'OpenAI účtuje přečtený text: asi $0.015 za minutu (gpt-4o-mini-tts), $15 za milion znaků (tts-1).',
  'voice.ttsCostGoogle':
    'Google účtuje řeč jako výstupní tokeny modelu; bezplatný klíč má denní limit.',
  'voice.voice': 'Hlas',
  'voice.voiceDefault': 'výchozí hlas prohlížeče',
  'voice.noDeviceVoice':
    'Tento prohlížeč nemá hlas pro tento jazyk: odpovědi se čtou výchozím hlasem.',
  'voice.cannotRead':
    'Tento prohlížeč neumí předčítat. Zvolte hlas poskytovatele nebo jiný prohlížeč.',
  'voice.failed': 'Převod řeči na text nefungoval: {reason}',
  'voice.ttsCostLocal': 'Zdarma: čte váš vlastní server.',
  'voice.readFallback': 'Váš server neodpověděl, proto se tato odpověď čte hlasem tohoto zařízení.',
  'voice.readReplaced':
    '{provider} teď nemá k dispozici žádný hlas, proto se tato odpověď čte jiným hlasem.',
  'voice.readFailed': 'Předčítání nefungovalo: {reason}',
  'voice.notTranscript':
    'Model neodpověděl přepisem toho, co zaznělo: zvolte jiný model řeči na text v Nastavení → Hlas.',
  'voice.unreadable': 'Tento prohlížeč nahrávku nedokázal přečíst.',
  'voice.tooLong': 'Nahrávka je delší než 5 minut.',
  'voice.pendingStt':
    'Převod řeči na text je nastaven na {model}, který v tomto zařízení ještě není: diktování a režim „Na střídačku“ jsou vypnuté, dokud se nestáhne.',
  'voice.pendingRead':
    'Předčítání je nastaveno na {model}, který v tomto zařízení ještě není: dokud se nestáhne, čtou hlasy zařízení.',
  'voice.pendingSetup':
    '{model}, zvolený v Nastavení → Hlas, v tomto zařízení nemůže běžet: zvolte tam jiný model.',
  'voice.pendingAction': 'Nastavení hlasu',
  'talk.title': 'Rozhovor',
  'talk.lead':
    'Mluvte bez rukou: asistent poslouchá, odpovídá nahlas a znovu poslouchá. Co zazní, zůstane v chatu jako text. Zvuk se neukládá.',
  'talk.on': 'Hlasový rozhovor',
  'talk.way': 'Jak mluvit',
  'talk.wayLive': 'Streamování Google AI',
  'talk.wayChain': 'Rozpoznávání a čtení nahlas',
  'talk.price': 'Asi {price} za minutu',
  'talk.priceUnder': 'Méně než {price} za minutu',
  'talk.soundLive': 'Zvuk se streamuje do Google AI s vaším klíčem a Google odpovídá nahlas.',
  'talk.soundSent': 'Zvuk se posílá do {provider} s vaším klíčem, aby se přepsal na text.',
  'talk.soundServer': 'Zvuk se posílá na váš server, {provider}, aby se přepsal na text.',
  'talk.soundGateway': 'Zvuk jde přes váš Cloudflare AI Gateway, aby se přepsal na text.',
  'talk.soundHere': 'Řeč se rozpoznává v tomto zařízení a její zvuk se nikam neposílá.',
  'talk.readBy': '{provider} čte odpovědi nahlas a dostává jejich text.',
  'talk.readBrowser': 'Odpovědi čtou hlasy vašeho prohlížeče.',
  'talk.readHere': 'Odpovědi čte hlasový model v tomto zařízení.',
  'talk.none':
    'Abyste tu mohli mluvit, připojte Google AI nebo poskytovatele s rozpoznáváním řeči, nebo stáhněte řečový model.',
  'talk.name': 'Jméno asistenta',
  'talk.nameHint': 'Tím ho můžete oslovit. Prázdné: bez jména.',
  'talk.silence': 'Ukončit po tichu',
  'talk.max': 'Nejdelší rozhovor',
  'talk.minutes': '{count} min',
  'talk.strict': 'K vyslovenému „ano“ je třeba číslo',
  'talk.strictHint':
    'V rozhovoru řeknete „ano“ a číslo, které uslyšíte; v režimu Na střídačku akci povolí jen tlačítko.',
  'talk.needsPress': 'Tohle povolí jen tlačítko: vyslovené „ano“ nestačí.',
  'talk.bargeIn': 'Přerušovat čtení hlasem',
  'talk.bargeInOff': 'Vypnuto',
  'talk.bargeInOffHint': 'Při čtení odpovědi je mikrofon vypnutý. Čtení ukončí tlačítko stop.',
  'talk.bargeInAuto': 'Chytře',
  'talk.bargeInAutoHint':
    'Mluvte vteřinu či dvě a čtení se zastaví, a mluvte, až aplikace začne poslouchat: co řeknete přes čtení, se neodesílá. Jedno krátké slovo stačit nemusí a hlas jen o málo silnější než reproduktor ho nemusí zastavit vůbec. U některých hlasů, například hlasů tohoto zařízení, nedokáže váš hlas od čtení odlišit: mikrofon pak zůstane vypnutý. Když se zvuk čtení vrací s velkým zpožděním, jako u mnoha reproduktorů Bluetooth, hlasem ho nezastavíte: použijte tlačítko zastavení.',
  'talk.bargeInAlways': 'Vždy',
  'talk.bargeInAlwaysHint': 'Se sluchátky. Z reproduktoru asistent slyší sám sebe.',
  'talk.tasks': 'Více věcí najednou',
  'talk.tasksHint':
    'Během rozhovoru pracují na pozadí až 3 úlohy. Každá se zeptá, než něco změní; můžete se zeptat, jak to jde, nebo ji zastavit. Vypnuto: jedna věc po druhé.',
  'talk.tasksHintOne':
    'Během rozhovoru pracují úlohy na pozadí, jedna po druhé: ostatní čekají, až na ně přijde řada. Každá se zeptá, než něco změní; můžete se zeptat, jak to jde, nebo ji zastavit.',
  'talk.taskTokens': 'Rozpočet tokenů úloh',
  'talk.taskTokensHint':
    'Pro všechny úlohy jednoho rozhovoru dohromady. Až se vyčerpá, budete dotázáni, zda pokračovat.',
  'talk.tokens': '{tokens} tokenů',
  'talk.tokensNone': 'Bez omezení',
  'talk.autopilot': 'Autopilot v rozhovorech',
  'talk.autopilotHint': 'Akce běží bez dotazů, i ty nevratné. Varování se zobrazí jednou.',
  'talk.consentTitle': 'Posílat zvuk do {provider}?',
  'talk.consentKept': 'Zvuk se neukládá. Co zaznělo, se stane běžnými zprávami chatu.',
  'talk.consentAllow': 'Povolit a začít',
  'talk.autoTitle': 'Běží na autopilota',
  'talk.autoSoon': 'Spustí se po ohlášení, pokud nepromluvíte. Zrušíte slovem „{stop}“.',
  'talk.autoIn': 'Spustí se za {seconds} s, pokud nepromluvíte. Zrušíte slovem „{stop}“.',
  'talk.stop': 'Stop',
  'talk.errorKey':
    'Klíč {provider} chybí nebo byl odmítnut. Zkontrolujte ho v části „Poskytovatelé“.',
  'talk.errorOffline': 'Jste offline. Rozhovor potřebuje připojení.',
  'talk.errorStart': 'Rozhovor se nepodařilo zahájit.',
  'talk.modes':
    'Každý hlasový režim se zapíná vlastním tlačítkem pod polem zprávy. Tady vidíte, na čem který běží.',
  'talk.change': 'Změnit',
  'set.title': 'Nastavení',
  'set.back': 'Zpět do chatu',
  'set.closeConfirm': 'Zavřít bez uložení? To, co jste zadali do formuláře, se ztratí.',
  'set.language': 'Jazyk',
  'set.languageAuto': 'Automaticky: {language}',
  'set.appearance': 'Vzhled',
  'set.appearanceStandard': 'Standardní',
  'set.appearanceGlass': 'Sklo',
  'set.appearancePaper': 'Papír',
  'set.appearanceContrast': 'Vysoký kontrast',
  'set.appearanceNote':
    'Sklo se samo změní na plné, když zařízení žádá méně průhlednosti nebo vyšší kontrast.',
  'set.providers': 'Poskytovatelé',
  'set.operator': 'Odpovídá v chatu',
  'set.useForChat': 'Použít v chatu',
  'set.connected': 'Připojeno',
  'set.connect': 'Připojit',
  'set.recheck': 'Ověřit klíč',
  'set.replaceKey': 'Vyměnit klíč',
  'set.keyOk': 'Klíč funguje.',
  'set.remove': 'Odebrat klíč',
  'set.removeConfirm': 'Odebrat klíč pro {provider} z tohoto zařízení?',
  'set.models': 'Modely',
  'set.subagents': 'Pomocní agenti',
  'set.subagentsLead':
    'Asistent může spouštět pomocníky pro části úkolu. Běží na stejných modelech, čerpají rozpočet tohoto chatu a před změnami se ptají stejně jako asistent.',
  'set.tools': 'Nástroje',
  'set.toolsLead': 'Co asistent umí sám. Co vypnete, to nedostane.',
  'set.runJs': 'Spouštění JavaScriptu',
  'set.runJsLead': 'Přesné výpočty, data a rozbor údajů. Bez přístupu k síti.',
  'set.runSql': 'Tabulky SQL',
  'set.runSqlLead': 'Databáze v paměti pro součty, seskupování a pořadí. Trvá jeden úkol.',
  'set.workspace': 'Soubory',
  'set.workspaceLead':
    'Asistent čte vaše soubory a ukládá nové. Zůstávají v tomto zařízení. Vypnutím se nic nesmaže.',
  'set.webFetch': 'Čtení webů',
  'set.webFetchLead': 'Asistent otevírá stránky a čte je.',
  'set.hosts': 'Adresa webu',
  'set.hostsNote':
    '{wildcard} zahrnuje subdomény. Z prohlížeče lze číst jen weby, které to povolují.',
  'set.hostsNoteAccess':
    '{wildcard} zahrnuje subdomény. Číst lze jen weby, které to povolují nebo na kterých jste povolili rozšíření.',
  'set.hostsSecret': 'Vypadá to jako heslo nebo klíč.',
  'set.onlyAllowed': 'Jen povolené',
  'set.anySite': 'Jakékoli',
  'set.anySiteWarn':
    'Asistent pak může číst jakýkoli veřejný web a na stránce může být text napsaný tak, aby ho řídil.',
  'set.hostBad': 'Zadejte adresu webu, například en.wikipedia.org.',
  'set.hostDuplicate': '{host} už v seznamu je.',
  'set.hostsFull': 'Seznam je plný. Než přidáte další web, některý odeberte.',
  'set.hostLast': 'Poslední web v seznamu zůstává. Nechcete-li číst žádné weby, vypněte čtení.',
  'set.hostsAsk': 'Když bude potřeba web, který v seznamu není, asistent se zeptá v chatu.',
  'set.siteFromChat': 'přidáno z chatu',
  'set.keyAdd': 'Přidat klíč',
  'set.keyAddSite': 'Přidat web s klíčem',
  'set.keySites': 'Weby s klíči',
  'set.keyHeaders': 'Klíč přidán: {names}',
  'set.keyMissing': 'Klíč chybí',
  'set.keyWrites': 'Může měnit data',
  'set.keyListed': 'Web se v seznamu povolených objeví sám.',
  'set.keyHow': 'Jak posílat',
  'set.keyBearer': 'Bearer token',
  'set.keyCustom': 'Vlastní hlavička',
  'set.keyToken': 'Token',
  'set.keySaved': 'Uloženo',
  'set.keyReplace': 'Chcete-li ho nahradit, zadejte nový.',
  'set.keyPrivate': 'Asistent klíč nevidí. Posílá se jen na {host}.',
  'set.keyPrivateSite': 'Asistent klíč nevidí. Posílá se jen na tento web.',
  'set.keyCors': 'Fungují tu jen služby, které přijímají požadavky z prohlížeče.',
  'set.keyCorsAccess':
    'U služby, která nepřijímá požadavky z prohlížeče, otevřete její web na kartě a povolte tam rozšíření.',
  'set.keyMoreHeader': 'Přidat další hlavičku',
  'set.keyRemoveHeader': 'Odebrat hlavičku',
  'set.keyWrite': 'Povolit změny dat',
  'set.keyWriteNote':
    'Jinak může asistent jen číst. Změny se potvrzují podle obvyklých pravidel chatu.',
  'set.keyDeleteSite': 'Smazat web',
  'set.keyDelete': 'Smazat klíč',
  'set.keyDeleteAsk': 'Smazat {host}? Smaže se i klíč.',
  'set.keyDeleteLast': '{host} je jediný povolený web, takže v seznamu zůstane. Smaže se jen klíč.',
  'set.keyBadHost': 'Zadejte jednu přesnou adresu webu, například api.example.com, bez *.',
  'set.keyHasOne': '{host} už klíč má.',
  'set.keyTooMany': 'Klíče může mít nejvýše {max} webů.',
  'set.keyNoToken': 'Zadejte token.',
  'set.keyNoName': 'Zadejte název hlavičky.',
  'set.keyBadName': '{name} není název hlavičky.',
  'set.keyRefusedName': 'Prohlížeč nedovolí nastavit {name}.',
  'set.keyTwice': '{name} je uvedeno dvakrát.',
  'set.keyNoValue': 'Zadejte hodnotu hlavičky.',
  'set.keyBadValue': 'Hodnota je jeden řádek z latinských písmen, číslic a znaků.',
  'set.keyManyHeaders': 'Nejvýše {max} hlaviček pro jeden web.',
  'set.keyNotSaved': 'Klíč se nepodařilo uložit.',
  'chat.siteBlocked':
    '{host} prohlížeči neodpověděl. Fungují tu jen služby, které přijímají požadavky z prohlížeče; web také může být nedostupný.',
  'chat.siteBlockedAccess':
    '{host} neodpověděl. Pokud nepřijímá požadavky z prohlížeče, otevřete ho na kartě a povolte tam rozšíření; web také může být nedostupný.',
  'chat.siteBlockedWrite':
    'Změna se přesto mohla provést: než to zkusíte znovu, ověřte to na webu.',
  'set.siteListFull':
    'Seznam webů je plný, takže {host} se neuložil. Asistent ho zatím může číst a později se zeptá znovu.',
  'set.siteNotSaved':
    '{host} se nepodařilo přidat do seznamu webů. Asistent ho zatím může číst a později se zeptá znovu.',
  'set.ask': 'Otázky na vás',
  'set.askLead': 'Asistent se může doptat, když mu něco chybí.',
  'set.approvals': 'Schvalování',
  'set.approvalsLead': 'Kdy se ptát před akcí. Totéž se přepíná v chatu.',
  'set.data': 'Vaše data',
  'set.dataText':
    'Klíče, chaty a nastavení zůstávají v tomto prohlížeči. Zprávy jdou jen poskytovatelům, jejichž modely odpovídají v chatu, každému s jeho vlastním klíčem.',
  'set.dataFiles':
    'Soubory, které přidáte a které zapíše asistent, se také uchovávají v tomto prohlížeči a mažou se spolu se vším ostatním.',
  'set.deleteAll': 'Smazat vše v tomto zařízení',
  'set.deleteAllText':
    'Odstraní z tohoto prohlížeče vaše klíče, konverzace, seznamy modelů a nastavení i offline kopii aplikace. Poskytovatelé z toho nic neuchovávají.',
  'set.deleteAllConfirm':
    'Smazat vaše klíče, konverzace, seznamy modelů a nastavení z tohoto zařízení? Nelze to vrátit.',
  'legal.note': 'Zdarma a s otevřeným kódem, poskytováno tak, jak je, bez záruky.',
  'legal.terms': 'Podmínky použití',
  'legal.support': 'Podpořit projekt',
  'set.deleteAllGo': 'Smazat vše',
  'set.deleteHeld':
    'Ještě není smazáno vše: vaše data se stále používají. Zavřete ostatní karty a okna aplikace a mazání se dokončí samo.',
  'bk.backUpFirst': 'Nejdřív zálohovat',
  'bk.title': 'Záloha',
  'bk.lead':
    'Jeden soubor s vašimi chaty, nastavením, zvolenými modely, dovednostmi a servery MCP – a pokud chcete, i se soubory a klíči. Uchovávejte ho mimo tento prohlížeč: v Souborech, v cloudu nebo v počítači.',
  'bk.ios':
    'Na iPhonu a iPadu má každá kopie aplikace na ploše vlastní klíče, chaty a soubory: znovu přidaná kopie začíná prázdná a odstraněním kopie se smaže vše, co obsahuje. Chcete-li přejít na novou kopii, zálohujte ve staré a obnovte v nové.',
  'bk.last': 'Poslední záloha: {date}',
  'bk.never': 'Poslední záloha: zatím žádná',
  'bk.backUp': 'Zálohovat',
  'bk.restore': 'Obnovit ze zálohy',
  'bk.start': 'Přecházíte z jiné kopie aplikace? Obnovte zde její zálohu.',
  'bk.includeFiles': 'Zahrnout soubory',
  'bk.filesCount': 'Soubory: {count}, {size}',
  'bk.passphraseTitle': 'Klíče (nepovinné)',
  'bk.passphrase': 'Heslová fráze',
  'bk.passphraseAgain': 'Heslová fráze znovu',
  'bk.passphraseHint':
    'Alespoň {min} znaků. Několik nesouvisejících slov se snadno pamatuje a těžko uhádne.',
  'bk.strength.weak': 'Síla: slabá',
  'bk.strength.fair': 'Síla: střední',
  'bk.strength.strong': 'Síla: silná',
  'bk.noKeys': 'Bez heslové fráze nejsou klíče v této záloze – po obnovení je zadáte znovu.',
  'bk.withKeys':
    'Vaše klíče a hodnoty hlaviček MCP půjdou do zálohy, zašifrované touto heslovou frází. Bez ní je nikdo nepřečte, ani tato aplikace. Heslovou frázi uchovávejte odděleně od souboru.',
  'bk.oauthNote':
    'Přihlášení k serverům MCP nejsou nikdy součástí zálohy: po obnovení se přihlaste znovu.',
  'bk.download': 'Stáhnout zálohu',
  'bk.saved': 'Uloženo jako {name}. Uchovávejte ji mimo tento prohlížeč.',
  'bk.err.short': 'Heslová fráze je kratší než {min} znaků.',
  'bk.err.mismatch': 'Obě heslové fráze nejsou stejné.',
  'bk.err.files':
    'Vaše soubory mají dohromady přes {mb} MB: na jednu zálohu je to moc. Zrušte zaškrtnutí „Zahrnout soubory“, nebo nejdřív některé soubory smažte.',
  'bk.err.failed': 'Zálohu se nepodařilo vytvořit. Nic se neuložilo.',
  'bk.restoreLead':
    'Vyberte soubor zálohy z této aplikace. Nic se nezapíše, dokud neuvidíte, co obsahuje.',
  'bk.choose': 'Vybrat soubor zálohy',
  'bk.made': 'Vytvořeno {date}.',
  'bk.part.chats': 'Chaty: {count}',
  'bk.part.settings': 'Nastavení (vaše bude nahrazeno)',
  'bk.part.settingsOver': 'Nastavení (to, co je v záloze, nahradí vaše)',
  'bk.part.models': 'Zvolené modely: {count}',
  'bk.part.skills': 'Dovednosti: {count}',
  'bk.part.mcp': 'Servery MCP: {count}',
  'bk.part.memory': 'Poznámky: {count}',
  'bk.part.lessons': 'Lekce: {count}',
  'bk.part.bad': 'Tato část neprošla kontrolou a vynechává se.',
  'bk.replaceSkills': 'Nahradit mé dovednosti stejného názvu: {names}',
  'bk.fl.lead': 'Vytvořila ji aplikace ve Flutteru. Co tato aplikace nemá, zůstane stranou:',
  'bk.fl.chatSource': 'Chaty s agentem na serveru, vrátí se jako běžné chaty: {count}',
  'bk.fl.skillBuiltin': 'Dovednosti se jménem vestavěné dovednosti zde: {count}',
  'bk.fl.sse': 'MCP servery přes starší protokol HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'Model chatu na onom zařízení: stáhněte si model zde.',
  'bk.fl.backend': 'Server agenta: zde není poskytovatelem.',
  'bk.fl.look': 'Vzhled: tato aplikace si ponechá svůj.',
  'bk.fl.server': 'Adresa vašeho serveru se vrátí jen spolu s klíči.',
  'bk.fl.gateway': 'Adresa brány se vrátí jen spolu s klíči.',
  'bk.fl.settings':
    'Vlastní přepínače aplikace ve Flutteru, její kontextové okno a kola na krok, hlas onoho zařízení a ručně zadané modely.',
  'bk.fl.keysLeft': 'Klíče bez poskytovatele zde, vynechány: {count}',
  'bk.unread': 'Vynecháno, protože obnovení to nemůže převzít: {count}',
  'bk.leftOut': 'V souboru není, protože obnovení by to nepřijalo ({count}): {names}',
  'bk.merge':
    'Chaty a soubory se přidají vedle vašich a nic vašeho se nepřepíše. Chat, který je na obou místech, zůstane v novější verzi.',
  'bk.keysInside': 'Klíče jsou v této záloze, chráněné heslovou frází.',
  'bk.keysOutside': 'Klíče v této záloze nejsou – zadáte je znovu.',
  'bk.keysPassphrase': 'Heslová fráze zálohy',
  'bk.restoreNow': 'Obnovit',
  'bk.restoreNoKeys': 'Obnovit bez klíčů',
  'bk.err.notBackup': 'Tento soubor není zálohou této aplikace.',
  'bk.err.damaged':
    'Tato záloha je poškozená nebo byla změněna a nelze ji přečíst. Nic nebylo obnoveno.',
  'bk.err.tooLarge': 'Tento soubor je větší, než může být záloha této aplikace.',
  'bk.err.newer':
    'Tuto zálohu vytvořila novější verze aplikace. Načtěte aplikaci znovu, aby se aktualizovala, a zkuste to znovu.',
  'bk.err.needPassphrase': 'Zadejte heslovou frázi zálohy, nebo obnovte bez klíčů.',
  'bk.err.passphrase': 'Tato heslová fráze neotevře klíče této zálohy. Nic nebylo obnoveno.',
  'bk.err.write':
    'tuto část se nepodařilo zapsat (není úložiště plné?) a nic z ní nebylo zachováno.',
  'bk.done': 'Obnoveno. Spusťte aplikaci znovu, abyste viděli vše.',
  'bk.res.chats':
    'Chaty: přidáno – {added}, aktualizováno – {updated}, ponecháno beze změny – {kept}.',
  'bk.res.files':
    'Soubory: přidáno – {added} (z toho vedle souboru stejného názvu – {renamed}), už tu byly – {same}.',
  'bk.res.skills':
    'Dovednosti: přidáno – {added}, nahrazeno – {replaced}, vašich ponecháno – {kept}.',
  'bk.res.mcp': 'Servery MCP: přidáno – {added}, už tu byly – {kept}.',
  'bk.res.mcpAllow':
    'Obnovené servery MCP vracejí „Vždy povolit“ u některých svých nástrojů ({count}). Zkontrolujte je v Nastavení, Servery MCP.',
  'bk.res.memory': 'Poznámky: přidáno {added}, {kept} už tu bylo.',
  'bk.res.memoryFull': 'Poznámky jsou plné: vynecháno {count}.',
  'bk.res.lessons': 'Lekce: přidáno {added}, {kept} už tu bylo.',
  'bk.res.lessonsFull': 'Lekce jsou plné: vynecháno {count}.',
  'bk.res.models': 'Zvolené modely: obnoveny.',
  'bk.res.settings': 'Nastavení: obnoveno.',
  'bk.res.keys': 'Klíče: obnoveno – {added}, ponecháno – {kept} (toto zařízení má vlastní).',
  'bk.res.noKeys': 'Žádné klíče nebyly obnoveny: zadejte je znovu v Nastavení, Poskytovatelé.',
  'bk.res.signIn': 'Servery MCP s přihlášením: přihlaste se znovu v Nastavení, Servery MCP.',
  'bk.res.noHeaders':
    'Servery MCP, jejichž hodnoty hlaviček v záloze nebyly, se nemohou připojit: odeberte je a přidejte znovu i s hodnotami.',
  'bk.restart': 'Spustit aplikaci znovu',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplikace a data',
  'own.title': 'Vlastní hlas',
  'own.lead':
    'Odpovědi lze číst vlastním hlasem: váš server ({server}) ho vytvoří z krátké nahrávky vás, nebo použije hlas, který už má. Nahrávka jde jen na tento server, na {url}, a nikam jinam.',
  'own.needServer':
    'Nejprve připojte „{server}“ (Nastavení → Poskytovatelé), abyste mohli přidat vlastní hlas.',
  'own.how': 'Jak',
  'own.howVllm': 'Vytvořit z nahrávky (vLLM-Omni)',
  'own.howChatterbox': 'Vytvořit z nahrávky (Chatterbox TTS API)',
  'own.howNamed': 'Hlas, který můj server už má',
  'own.name': 'Název hlasu',
  'own.nameHint': 'Písmena, číslice, mezery, tečky, pomlčky nebo podtržítka; až 40.',
  'own.errTaken': 'Hlas s tímto názvem už máte.',
  'own.consent':
    'Používejte jen svůj vlastní hlas, nebo hlas toho, kdo vám jeho kopírování dovolil.',
  'own.chatHint': 'Nebo v chatu: připojte zvukový soubor a požádejte „udělej z toho můj hlas“.',
  'own.madeRecord': 'Hlas {name} vytvořen z vaší nahrávky na {server}.',
  'own.record': 'Nahrát',
  'own.stop': 'Zastavit',
  'own.pick': 'Vybrat zvukový soubor',
  'own.clipHint': 'Až {seconds} sekund, na tichém místě; nejvýš 10 MB.',
  'own.clipReady': 'Nahrávka je připravena ({size}). Odešle se až při vytvoření hlasu.',
  'own.keep': 'Ponechat nahrávku v tomto zařízení',
  'own.keepHint':
    'Vypnuto: nahrávka zmizí, jakmile je hlas hotový. Zapnuto: ponechána jen v tomto prohlížeči (nikdy v záloze) a smazána spolu s hlasem.',
  'own.create': 'Vytvořit hlas',
  'own.add': 'Přidat hlas',
  'own.created': 'Hlas {name} je připraven. Vyberte ho výše v poli Hlas.',
  'own.createdNotKept': 'Hlas {name} je připraven, ale tento prohlížeč nemohl nahrávku ponechat.',
  'own.failed': 'Hlas nebyl vytvořen. {reason}',
  'own.errName':
    'Dejte hlasu název: písmena, číslice, mezery, tečky, pomlčky nebo podtržítka, až 40.',
  'own.errClip': 'Nahrajte úryvek nebo vyberte zvukový soubor do 10 MB.',
  'own.micRefused': 'Mikrofon nebyl povolen.',
  'own.cloned': '{name} (klonovaný)',
  'own.onServer': '{name} (na vašem serveru)',
  'own.kept': 'nahrávka ponechána zde',
  'own.deleteAsk':
    'Smazat {name}? Nahrávka se smaže zde a váš server bude požádán o smazání hlasu.',
  'own.deleted': '{name} je smazán, zde i na vašem serveru.',
  'own.deletedNamed': '{name} je odebrán z tohoto seznamu; hlas zůstává na vašem serveru.',
  'own.deleteUnreached':
    '{name} je smazán zde, ale váš server neodpověděl: hlas tam může stále být.',
  'dv.title': 'Váš hlas v tomto zařízení',
  'dv.lead':
    'Vytvořte hlas z několika sekund vlastního klipu a poslouchejte jím odpovědi - vzniká zde, na grafickém čipu, pomocí Chatterboxu. Klip zůstává v tomto zařízení a nikam se neposílá. Jen angličtina.',
  'dv.leadMany':
    'Vytvořte hlas z několika sekund vlastního klipu a poslouchejte jím odpovědi - vzniká zde, na grafickém čipu, pomocí Chatterboxu. Klip zůstává v tomto zařízení a nikam se neposílá.',
  'dv.model': 'Model, který vytváří hlas',
  'dv.clipReady': 'Klip je připraven ({size}). Zůstává v tomto zařízení.',
  'dv.created': 'Hlas {name} je připraven. Nahoře u Čtení nahlas zvolte „{option}“.',
  'dv.notKept': 'Hlas nebyl vytvořen: tento prohlížeč nemohl klip uložit.',
  'dv.deleted': '{name} a jeho klip jsou z tohoto zařízení smazány.',
  'dv.deleteAsk': 'Smazat {name} a jeho klip z tohoto zařízení?',
  'common.cancel': 'Zrušit',
  'common.close': 'Zavřít',
  'common.delete': 'Smazat',
  'common.dismiss': 'Zavřít',
  'common.working': 'Pracuji…',
  'tune.title': 'Jemné nastavení',
  'tune.openFor': 'Jemné nastavení: {model}',
  'tune.lead':
    'Pokročilé. Aplikace to vše nastavuje sama: pole měňte, jen když tento model nefunguje dobře. Každé pole říká, co dává Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Uložit',
  'tune.reset': 'Vrátit na Auto',
  'tune.resetAll': 'Vrátit vše na Auto',
  'tune.errNumber': 'Zadejte celé číslo.',
  'tune.errRange': 'Použijte číslo od {min} do {max}.',
  'tune.window': 'Kontextové okno (tokeny)',
  'tune.windowNote':
    'Kolik model přečte najednou. Konverzace se mu přizpůsobí a zhustí dřív, než se zaplní.',
  'tune.srcProvider': 'Auto: ~{tokens} (od poskytovatele).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (předpoklad: server žádné neuvádí). Zadejte okno, se kterým ho server spouští.',
  'tune.srcDevice': '{tokens} (na tomto zařízení: určuje ho model, ne zde).',
  'tune.windowClamped':
    'Poskytovatel uvádí ~{tokens}: větší okno by odmítl, proto se použije ~{tokens}.',
  'tune.thinking': 'Přemýšlení',
  'tune.thinkingNote':
    'Tokeny přemýšlení se platí jako výstup: vyšší úroveň pomáhá u těžkých úloh, stojí víc a trvá déle.',
  'tune.thinkAutoOn': 'Auto: tento model přemýšlí sám ve výchozím stavu.',
  'tune.thinkAutoOff': 'Auto: nic se nežádá; rozhoduje poskytovatel.',
  'tune.optOff': 'Vypnuto',
  'tune.optLow': 'Nízká',
  'tune.optMedium': 'Střední',
  'tune.optHigh': 'Vysoká',
  'tune.optBudget': 'Rozpočet tokenů',
  'tune.budget': 'Rozpočet na přemýšlení (tokeny)',
  'tune.budgetNote':
    'Anthropic a Gemini berou přesný rozpočet; ostatní poskytovatelé přemýšlejí na Vysoká.',
  'tune.budgetTooBig': 'Tento rozpočet se nevejde (musí být pod {tokens}): použije se „{high}“.',
  'tune.cap': 'Strop výstupu jednoho volání (tokeny)',
  'tune.capNote': 'Nejvíc, co smí jedno volání napsat. Dlouhá odpověď nebo soubor potřebuje víc.',
  'tune.capAuto': 'Auto: asi {answer} na odpověď a {step} na krok (podíl okna).',
  'tune.capAutoThinks': 'Auto: bez stropu, dokud model přemýšlí – platí limit poskytovatele.',
  'tune.capClamped': 'Nad oknem (~{tokens}): použije se ~{tokens}.',
  'tune.tools': 'Volání nástrojů',
  'tune.toolsNote':
    'Nativní: vlastní volání funkcí modelu. Přes pokyny: JSON v textu, který umí napsat každý model.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Pokročilé',
  'adv.lead':
    'Jak agent pracuje na odpovědi. Auto je to, co aplikace dělá sama; měňte jen v případě potřeby.',
  'adv.compaction': 'Zhušťovat dlouhé konverzace',
  'adv.compactionNote':
    'Než se okno zaplní, starší část se shrne. Vypnuto: dlouhý chat se zastaví, jakmile se nevejde.',
  'adv.threshold': 'Zhustit při (% okna)',
  'adv.thresholdAuto': 'Auto: {value} %. Níže zhušťuje dřív, což častěji stojí shrnutí.',
  'adv.summariser': 'Kdo píše shrnutí',
  'adv.summariserAuto': 'Auto: model, který píše odpovědi ({model}).',
  'adv.loopNote':
    'Limity jedné odpovědi. Běh, který jeden dosáhne, se zastaví u dalšího kroku a přesto odpoví.',
  'adv.maxPlanSteps': 'Kroků v plánu',
  'adv.maxIterations': 'Provedených kroků na odpověď',
  'adv.maxRevisions': 'Úprav plánu na odpověď',
  'adv.maxToolCalls': 'Volání nástrojů na odpověď',
  'adv.helpersPerRun': 'Dalších modelů na odpověď',
  'adv.stepTimeout': 'Časový limit kroku (sekundy)',
  'adv.maxTotalTokens': 'Rozpočet tokenů na odpověď',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'bez limitu',
  'device.title': 'Modely v tomto zařízení',
  'device.lead':
    'Modely, které běží v tomto prohlížeči, na tomto zařízení. Každý se stáhne jednou - z Hugging Face, kód chatovacích modelů také z GitHubu - a pak funguje i offline.',
  'device.chatNote':
    'Běží na grafickém čipu zařízení (WebGPU). Menší a pomalejší než cloudové modely, s krátkou pamětí chatu. Jen chat - bez obrázků, hledání na webu a hlasu přes něj.',
  'device.checking': 'Zjišťujeme, co toto zařízení zvládne…',
  'device.noWebgpu':
    'Modely, které potřebují grafický čip - modely chatu a Whisper large v3 turbo - v tomto prohlížeči běžet nemohou: nemá WebGPU. Mají ho nové Chrome a Edge a také Safari 26. Nic se nestáhlo. Převod řeči na text a vyhledávání podle významu níže fungují i bez něj.',
  'device.noAdapter':
    'Modely, které potřebují grafický čip - modely chatu a Whisper large v3 turbo - tady běžet nemohou: tento prohlížeč má WebGPU, ale žádný grafický čip, který smí použít (možná je vypnutý, nebo čip není podporovaný). Nic se nestáhlo. Převod řeči na text a vyhledávání podle významu níže fungují i bez něj.',
  'device.memoryUnknown':
    'Tento prohlížeč neuvádí, kolik paměti zařízení má, proto se nabízejí jen modely, které potřebují nejvýš {limit} grafické paměti.',
  'device.size': 'Stažení {size} · potřebuje {memory} grafické paměti',
  'device.bits': '{bits}bitová verze',
  'device.window1k': 'krátká paměť: 1 024 tokenů',
  'device.math32': 'verze pro grafické čipy bez 16bitových čísel',
  'device.noF16':
    'Ne v tomto zařízení: jeho grafický čip nemá 16bitová čísla, která tato verze potřebuje.',
  'device.tooBig': 'Příliš velký pro paměť tohoto zařízení.',
  'device.window': 'kontext ~{window} tokenů na tomto zařízení',
  'device.windowTooSmall':
    'Ne pro chat: jeho okno ~{window} tokenů je příliš malé pro pokyny a nástroje asistenta (potřebuje {need}).',
  'device.windowMemory':
    'Ne pro chat na tomto zařízení: jeho grafická paměť pojme pro tento model okno jen ~{window} tokenů a asistent potřebuje {need}.',
  'device.unknownRow': 'Zde se nenabízí: prohlížeč neuvádí, zda na něj má zařízení dost paměti.',
  'device.showAll': 'Zobrazit všechny modely',
  'device.download': 'Stáhnout',
  'device.resume': 'Pokračovat ve stahování',
  'device.downloaded': 'V zařízení',
  'device.partial': 'Částečně staženo',
  'device.progress': 'Stahování a spouštění: {percent} %',
  'device.stop': 'Zastavit stahování',
  'device.stopped': 'Zastaveno. Co se stáhlo, zůstává v zařízení: pokračování stáhne jen zbytek.',
  'device.failed': 'Model se v tomto zařízení nepodařilo spustit.',
  'device.failedNetwork':
    'Stahování se přerušilo (připojení nebo server). Co se stáhlo, zůstává: pokračování stáhne jen zbytek.',
  'device.failedGpu':
    'Grafický čip tohoto zařízení model nezvládl (málo paměti nebo není podporován). Zkuste menší.',
  'device.ready': '{model} je připraven: odpovídá v tomto zařízení.',
  'device.kept': 'Tento prohlížeč si model ponechá, dokud ho nesmažete.',
  'device.mayEvict':
    'Prohlížeč neslíbil, že ho ponechá: když zařízení dojde místo, může model smazat - pak ho tu stáhněte znovu.',
  'device.continue': 'Pokračovat',
  'device.delete': 'Smazat model',
  'device.deleteConfirm': 'Smazat {model} z tohoto zařízení? Nové stažení stáhne vše znovu.',
  'device.consentTitle': 'Stáhnout {model}?',
  'device.consentText':
    'Stáhne se asi {size} z {hosts} (soubory modelu a jeho knihovna) a uloží se v tomto zařízení, v tomto prohlížeči - na měřeném připojení to stojí data. Pak tento model odpovídá v zařízení: co mu napíšete, se nikam neposílá. Aplikace dál posílá to, co jste zapnuli - modely jiných poskytovatelů, vaše servery MCP, hledání na webu. Model tu můžete kdykoli smazat.',
  'device.consentRuntime':
    'Aplikace v tomto zařízení uchovává také svůj chatovací engine ({size}), aby model fungoval offline i po aktualizaci aplikace. Smaže se spolu s posledním modelem.',
  'device.consentLicence': 'Stažením přijímáte licenci modelu:',
  'device.licenceLabel': 'Jeho licence:',
  'device.nonCommercial': 'Ne pro komerční použití: jeho licence dovoluje jen výzkum a hodnocení.',
  'device.commercialLimited':
    'Komerční použití jen pro organizace s ročním obratem pod 10 milionů dolarů (podle jeho licence).',
  'device.licenceOnCard': 'přečtěte si ji na kartě modelu',
  'device.consentOk': 'Stáhnout {size}',
  'device.remove': 'Odebrat i s modely',
  'device.removeConfirm':
    'Odebrat „Chat v tomto zařízení“ a smazat všechny modely stažené do tohoto zařízení?',
  'mem.title': 'Paměť',
  'mem.lead':
    'Vlastní paměť asistenta, uložená v tomto zařízení. Asistent si ji píše sám: poznámky o tom, co pomůže v některém dalším chatu – vaše projekty, přijatá rozhodnutí, čemu dáváte přednost – a lekce o tom, jak se tu co dělá. Poznámky jdou s každým požadavkem modelu, který odpovídá; lekce jen tehdy, když ji asistent vybere (do té doby jen její název a kdy platí). Každá změna se ukáže v chatu s tlačítkem „Zpět“ a tady můžete cokoli opravit nebo smazat.',
  'mem.on': 'Pamatovat si mezi chaty',
  'mem.off':
    'Vypnuto: asistent nečte své poznámky a lekce a nepíše nové. Co je uložené, zůstane, dokud to nesmažete.',
  'mem.notesTitle': 'Co si asistent pamatuje',
  'mem.notesLead':
    'Poznámky, které si dělal ve vašich chatech: vaše projekty, rozhodnutí, preference. Jdou modelu s každým požadavkem.',
  'mem.addOpen': 'Říct asistentovi, ať si něco zapamatuje',
  'mem.addLabel': 'Co si má zapamatovat?',
  'mem.add': 'Přidat',
  'mem.addHint':
    'Jedna krátká poznámka, například „Používám metrické jednotky“ nebo „Projekt zahrady je do května“. Nejvýše {max} znaků.',
  'mem.count': 'Poznámky: {count} z {max}',
  'mem.none': 'Zatím žádné poznámky. Asistent si jednu zapíše, když něco pomůže v dalším chatu.',
  'mem.byYou': 'Řekli jste vy · {date}',
  'mem.byAssistant': 'Zapsal asistent · {date}',
  'mem.edit': 'Upravit',
  'mem.editLabel': 'Poznámka',
  'mem.save': 'Uložit',
  'mem.lessonsTitle': 'Co se naučil',
  'mem.lessonsLead':
    'Lekce, které si sám zapsal: jak se tu dělá určitý druh úkolu, co fungovalo. Model vidí název každé lekce a kdy platí; asistent si lekci přečte, když ji vybere.',
  'mem.lessonsCount': 'Lekce: {count} z {max}',
  'mem.lessonsNone':
    'Zatím žádné lekce. Asistent si lekci zapíše, když přijde na to, jak něco udělat.',
  'mem.lessonBy': 'Zapsal asistent · {date}',
  'mem.lessonRevised': 'Přepsáno, verze {revision} · {date}',
  'mem.lessonFrom': 'Zdroje: {sources}',
  'mem.lessonSaved': 'Naučeno',
  'mem.lessonUpdated': 'Lekce aktualizována',
  'mem.lessonForgotten': 'Lekce zapomenuta',
  'mem.forgetAll': 'Zapomenout vše',
  'mem.forgetAllConfirm':
    'Zapomenout všechny poznámky a všechny lekce asistenta? Tuto akci nelze vrátit.',
  'mem.data':
    'Poznámky a lekce jsou součástí zálohy jako data, stejně jako vaše chaty: nejsou pod heslovou frází. „Smazat vše v tomto zařízení“ je smaže také.',
  'mem.err.empty': 'Nejdřív napište poznámku.',
  'mem.err.long': 'Poznámka může mít nejvýše {max} znaků. Rozdělte ji na kratší.',
  'mem.err.secret': 'Vypadá to jako heslo nebo klíč. Paměť takové věci nikdy neukládá.',
  'mem.err.card': 'Vypadá to jako číslo karty. Paměť ho nikdy neukládá.',
  'mem.err.duplicate': 'Tohle už si pamatuje.',
  'mem.err.full': 'Poznámky jsou plné. Smažte jednu, ať je místo.',
  'mem.err.missing': 'Tato poznámka už v paměti není.',
  'mem.err.failed': 'Nepodařilo se uložit. Zkuste to znovu.',
  'mem.err.forget': 'Nepodařilo se smazat. Zkuste to znovu.',
  'mem.err.lessonsFull': 'Lekce jsou plné. Smažte jednu, ať je místo.',
  'mem.err.lessonChanged': 'Tato lekce se od té doby změnila: nic nebylo vráceno.',
  'ks.title': 'Index paměti: vaše soubory a chaty',
  'ks.lead':
    'Asistent najde, co hledáte, v textových souborech vašeho pracovního prostoru (poznámky, Markdown, CSV, JSON, HTML), v textu připojených PDF a ve vašich dřívějších chatech, i když neřeknete, kde to je. Index, ve kterém hledá, je jen v tomto zařízení a nic nestojí: modelu, který odpovídá, jde jen to, co hledání najde, jako zbytek konverzace. Soubory nad {max} MB se vynechávají.',
  'ks.scans':
    'Naskenované PDF nemá text, takže v tomto hledání není: asistent čte jeho stránky jako obrázky v chatu, ke kterému jste ho přiložili.',
  'ks.on': 'Hledat v mých souborech a chatech',
  'ks.off':
    'Vypnuto: asistent nemůže hledat ve vašich souborech a chatech a index je z tohoto zařízení smazán. Zapněte, aby se znovu sestavil.',
  'ks.semTitle': 'Hledání podle významu',
  'ks.semLead':
    'Najde i to, co myslíte, nejen napsaná slova: „faktura od instalatéra“ může najít poznámku o „platbě za opravu potrubí“. Potřebuje připojeného poskytovatele, který vytváří embeddingy, nebo model stažený do tohoto zařízení, a je vypnuté, dokud ho nezapnete.',
  'ks.semOn': 'Hledání podle významu',
  'ks.semNoProvider':
    'Žádný z připojených poskytovatelů zde embeddingy nevytváří (Google, OpenAI, OpenRouter a Qwen ano). Připojte jednoho z nich, abyste to mohli zapnout; hledání podle slov funguje dál.',
  'ks.semModel': 'Model pro embeddingy',
  'ks.semNoModel': '{provider} pro tento klíč nenabízí žádný model pro embeddingy.',
  'ks.semNoAuto':
    'Žádný model od {provider} se tu nevybírá automaticky (vybral by se jen placený model pro mnoho jazyků s místem pro dlouhou část): vyberte jeden, abyste to mohli zapnout.',
  'ks.semUnread':
    'Modely pro embeddingy od {provider} teď nešlo načíst: nic se neposílá, dokud se nenačtou. Hledání podle slov funguje dál.',
  'ks.semOffProvider':
    'Hledání podle významu se samo vypnulo: {provider}, který vytvářel vektory, už není připojen nebo je už vytvářet nemůže. Nic nebylo odesláno jinému poskytovateli a vektory byly smazány. Zapněte je znovu a vyberte, kdo je bude vytvářet.',
  'ks.semOffModel':
    'Hledání podle významu se samo vypnulo: {model} už není v seznamu modelů {provider}. Nic nebylo odesláno jinému modelu a vektory byly smazány. Zapněte je znovu a vyberte model.',
  'ks.semOffUnsaved':
    'Hledání podle významu se samo vypnulo: nebyl uložen žádný poskytovatel, který by vytvářel vektory. Nic nebylo odesláno jinému poskytovateli a vektory byly smazány. Zapněte je znovu a vyberte, kdo je bude vytvářet.',
  'ks.semOffDevice':
    'Hledání podle významu se samo vypnulo: jeho model není v tomto zařízení - byl smazán, prohlížeč ho vymazal, nebo je to jiné zařízení (záloha ho nepřenáší). Poskytovateli se nic neposlalo a vektory byly smazány. Stáhněte model znovu, abyste ho zapnuli.',
  'od.title': 'V tomto zařízení',
  'pick.model': 'Model',
  'pick.choose': 'Vyberte model…',
  'pick.checking': 'Kontroluje se…',
  'pick.downloaded': 'Staženo',
  'pick.download': 'Stáhnout · {size}',
  'pick.downloading': 'Stahuje se {percent} %',
  'pick.needsDownload': 'Je třeba stáhnout · {size}',
  'pick.unavailable': 'Na tomto zařízení není k dispozici: {reason}',
  'pick.why.noWebgpu': 'chybí WebGPU',
  'pick.why.noF16': 'chybí shader-f16',
  'pick.why.memory': 'příliš málo paměti',
  'pick.why.memoryUnknown': 'prohlížeč neuvádí velikost paměti',
  'pick.why.unsupported': 'tento prohlížeč ho nedokáže spustit',
  'pick.why.notChat': 'není vhodný pro chat',
  'pick.redownload': 'Stáhnout znovu · {size}',
  'pick.needsNote':
    '{model} už na tomto zařízení není (smazán, nebo vymazán prohlížečem). Nic jiného se místo něj nepoužije: stáhněte ho znovu, nebo vyberte jiný.',
  'pick.manage': 'Spravovat stažené',
  'pick.keep': 'Ponechat současnou volbu',
  'pick.deviceLead':
    'Modely na tomto zařízení jsou zdarma a to, s čím pracují, zůstává zde. Model, který ještě není stažený, nejprve ukáže svou velikost, licenci a zdroj a vybere se, jakmile se stáhne.',
  'od.unsupported': 'Tento prohlížeč neumí spouštět modely v zařízení.',
  'od.tooBig':
    'Tento model je pro toto zařízení příliš velký: prohlížeč by kartu během běhu zavřel. Zvolte menší nebo poskytovatele.',
  'od.downloading': 'Stahování: {loaded} z {total}',
  'od.stop': 'Zastavit',
  'od.ready': 'Staženo: {size} v tomto zařízení.',
  'od.delete': 'Smazat stažený model',
  'od.stopped': 'Zastaveno. Soubory, které dorazily celé, zůstávají: další stahování naváže.',
  'od.failed': 'Stahování nedoběhlo. Nic poškozeného se neuchovává - zkuste to znovu.',
  'od.consentAsk': 'Stáhnout {model} do tohoto zařízení?',
  'od.consentWhat':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prohlížeči v tomto zařízení. Běží tady: vaše nahrávky a text vašich souborů a chatů se kvůli němu nikam neposílají. Co vytvoří, jde dál jako všechno, co napíšete: přepis do vaší zprávy, pasáže, které najde hledání, modelu chatu. Jeho běhové prostředí ({runtime}) pochází z tohoto webu.',
  'od.consentImages':
    '{size} z Hugging Face (huggingface.co), uloženo v tomto prohlížeči v tomto zařízení. Běží zde, na grafickém čipu: popisy vašich obrázků se nikam neposílají a je to zdarma. Za několik minut vytvoří čtvercový obrázek 384 × 384 pixelů. Jeho běhové prostředí ({runtime}) pochází z tohoto webu. Vytvořený obrázek jde dál jako každý obrázek: k modelu chatu, pokud čte obrázky.',
  'od.consentImagesCpu':
    '{size} z Hugging Face (huggingface.co), uloženo v tomto prohlížeči v tomto zařízení. Běží zde, na procesoru: popisy vašich obrázků se nikam neposílají a je to zdarma. Za několik minut vytvoří čtvercový obrázek 512 × 512 pixelů. Jeho běhové prostředí ({runtime}) pochází z tohoto webu. Vytvořený obrázek jde dál jako každý obrázek: k modelu chatu, pokud čte obrázky.',
  'od.consentImages512':
    '{size} z Hugging Face (huggingface.co), uloženo v tomto prohlížeči v tomto zařízení. Běží zde, na grafickém čipu: popisy vašich obrázků se nikam neposílají a je to zdarma. Za několik minut vytvoří čtvercový obrázek 512 × 512 pixelů. Jeho běhové prostředí ({runtime}) pochází z tohoto webu. Vytvořený obrázek jde dál jako každý obrázek: k modelu chatu, pokud čte obrázky.',
  'od.consentImages1024':
    '{size} z Hugging Face (huggingface.co), uloženo v tomto prohlížeči v tomto zařízení. Běží zde, na grafickém čipu: popisy vašich obrázků se nikam neposílají a je to zdarma. Za několik minut vytvoří čtvercový obrázek 1024 × 1024 pixelů. Jeho běhové prostředí ({runtime}) pochází z tohoto webu. Vytvořený obrázek jde dál jako každý obrázek: k modelu chatu, pokud čte obrázky.',
  'od.consentSpeech':
    '{size} z Hugging Face (huggingface.co), uloženo v tomto prohlížeči v tomto zařízení. Běží zde, na grafickém čipu: váš klip a text, který čte, se nikam neposílají a je to zdarma. Mluví jen anglicky. Jeho běhové prostředí ({runtime}) pochází z tohoto webu.',
  'od.consentSpeechMany':
    '{size} z Hugging Face (huggingface.co), uloženo v tomto prohlížeči v tomto zařízení. Běží zde, na grafickém čipu: váš klip a text, který čte, se nikam neposílají a je to zdarma. Jeho běhové prostředí ({runtime}) pochází z tohoto webu.',
  'od.consentReader':
    '{size} z Hugging Face (huggingface.co), uložené v tomto prohlížeči v tomto zařízení. Běží zde: text, který čte, se nikam neposílá, a je to zdarma. Jeho běhové prostředí ({runtime}) pochází z tohoto webu.',
  'od.license': 'Licence: {license}.',
  'od.imageLicence':
    '{license}: jakékoli zákonné použití, i komerční, ale ne použití, která zakazuje jeho příloha A - mezi nimi vojenské použití, ubližování nezletilým, obtěžování, dezinformace a diskriminace.',
  'od.imageLicenceRail':
    '{license}: jakékoli zákonné použití, i komerční, ale ne použití, která zakazuje jeho příloha A - mezi nimi ubližování nezletilým, obtěžování, dezinformace a diskriminace.',
  'od.imageLicenceGemma':
    '{license}; jeho textový kodér, Gemma 2, podle Podmínek použití Gemma: jakékoli zákonné použití, i komerční, ale ne použití, která zakazují její Zásady zakázaného použití - mimo jiné ubližování nezletilým, obtěžování, dezinformace, vydávání se za jiné a sexuálně explicitní obsah.',
  'od.ttsLicence':
    '{license}: jakékoli zákonné použití, i komerční, ale ne to, co zakazuje jeho příloha A - mimo jiné ubližování nezletilým, dezinformace, obtěžování, vydávání se za někoho bez jeho souhlasu a vydávání jeho řeči za nevytvořenou strojem.',
  'od.heavy':
    'Velký model pro toto zařízení: na iPhonu nebo zařízení s malou pamětí může prohlížeč kartu během běhu zavřít. Zkuste ho nejdřív na něčem krátkém.',
  'od.download': 'Stáhnout ({size})',
  'od.start': 'Stáhnout model ({size})…',
  'od.semNote':
    'Text indexovaných souborů a chatů převádí na vektory {model} v tomto zařízení: nic se kvůli tomu neposílá a je to zdarma. Co najde hledání, jde dál modelu chatu, jako u každého poskytovatele. Poprvé to chvíli trvá.',
  'od.semSwitchAsk':
    'Přepnout na {model} v tomto zařízení? Celý váš index jím bude znovu převeden na vektory - nic se neodesílá, ale chvíli to trvá - a dosud vytvořené vektory se smažou.',
  'od.semSwitch': 'Přepnout a vytvořit znovu',
  'od.first': 'Chcete-li to zapnout, nejprve stáhněte model.',
  'od.sttModel': 'Model v tomto zařízení',
  'od.sttNote':
    'Váš hlas převádí na text Whisper v tomto zařízení: nahrávka se neposílá a je to zdarma; text pak jde modelu chatu jako všechno, co napíšete. Whisper dostává jazyk aplikace ({language}) a jiný nerozpozná: chcete-li diktovat v jiném jazyce, změňte jazyk aplikace ({where}) nebo zvolte poskytovatele. Whisper base je rychlejší; Whisper small dělá méně chyb (v ruštině zhruba polovinu), ale je třikrát větší ke stažení i k práci.',
  'od.sttMissing': 'model není v tomto zařízení (stáhněte ho v Nastavení → Hlas)',
  'od.sttFailed': 'model v tomto zařízení se nepodařilo spustit (prohlížeči možná chybí paměť)',
  'od.sttTimeout': 'model v tomto zařízení běžel příliš dlouho a byl zastaven',
  'od.sttAbsent':
    'Rozpoznávání řeči je nastavené na toto zařízení, ale {model} tu není - byl smazán, prohlížeč ho vymazal, nebo je to jiné zařízení. Stáhněte ho níže, nebo zvolte poskytovatele: do té doby rozpoznávání řeči není.',
  'od.offline': 'Funguje offline: model a jeho běhové prostředí jsou uložené tady.',
  'od.gpuOnly':
    '{model} běží jen na grafickém čipu (WebGPU) a tento prohlížeč žádný, který smí použít, nemá: tady se nenabízí - na procesoru by byl příliš pomalý. Vyberte jiný model.',
  'od.gpuFirst':
    'Běží na grafickém čipu (WebGPU) s vlastním běhovým prostředím ({size}) z tohoto webu: stáhne se s prvním modelem, který ho potřebuje, a zůstane uložené s ním.',
  'od.sttGpu':
    'Whisper large v3 turbo dělá ze všech tří nejméně chyb; běží na grafickém čipu (WebGPU) a je to největší stahování ({size}).',
  'od.englishOnly': 'Pouze angličtina',
  'od.languages': 'Jazyky: {list}',
  'od.languagesMany': 'Asi 100 jazyků',
  'od.attribution': 'Uvedení autorství: {text}',
  'od.f16Only':
    '{model} potřebuje 16bitové výpočty na grafickém čipu (shader-f16), které tento nemá: zde se nenabízí. Zvolte jiný model.',
  'od.gpuMemoryUnsure':
    '{model} potřebuje asi {memory} grafické paměti, což tento prohlížeč před stažením ověřit nedokáže: na slabším grafickém čipu se nemusí spustit.',
  'od.sttNoteEnglish':
    'Váš hlas převádí na text {model} v tomto zařízení: nahrávka se neposílá a je to zdarma; text pak jde modelu chatu jako všechno, co napíšete. {model} rozumí jen angličtině: pro jiný jazyk zvolte jiný model nebo poskytovatele.',
  'od.sttNoteGiven':
    'Váš hlas převádí na text {model} v tomto zařízení: nahrávka se neposílá a je to zdarma; text pak jde modelu chatu jako všechno, co napíšete. {model} dostává jazyk aplikace ({language}) a jiný nerozpozná: chcete-li diktovat v jiném jazyce, změňte jazyk aplikace ({where}) nebo zvolte poskytovatele.',
  'od.sttNoteAuto':
    'Váš hlas převádí na text {model} v tomto zařízení: nahrávka se neposílá a je to zdarma; text pak jde modelu chatu jako všechno, co napíšete. {model} rozpozná jazyk sám, z těch, které uvádí jeho řádek.',
  'od.sttMore': 'Další modely převodu řeči na text',
  'od.ttsMore': 'Hlasové modely v tomto zařízení',
  'od.mayEvict':
    'Prohlížeč ho může odstranit, když v zařízení dojde místo - a Safari u webu, který není přidaný na plochu, po 7 dnech bez návštěvy. Lze ho stáhnout znovu.',
  'od.noSpace':
    'Málo místa: prohlížeč tomuto webu nechává {free} a model potřebuje {size}. Uvolněte místo, nebo zvolte poskytovatele.',
  'od.deleteAskSearch':
    'Smazat {model} ({size}) z tohoto zařízení? Hledání podle významu se vypne a jeho vektory se smažou. Můžete ho stáhnout znovu a zapnout.',
  'od.deleteAskVoice':
    'Smazat {model} ({size}) z tohoto zařízení? Rozpoznávání řeči v tomto zařízení skončí, dokud ho znovu nestáhnete - žádný poskytovatel ho nenahradí.',
  'od.deleteAskImages':
    'Smazat {model} ({size}) z tohoto zařízení? Obrázky v tomto zařízení se zastaví, dokud jej znovu nestáhnete - žádný poskytovatel je nepřevezme.',
  'od.deleteAskSpeech':
    'Smazat {model} ({size}) z tohoto zařízení? Vaše hlasy v tomto zařízení přestanou číst, dokud jej znovu nestáhnete; místo nich čte hlas zařízení.',
  'od.deleteAskReader':
    'Smazat {model} ({size}) z tohoto zařízení? Přestane předčítat, dokud jej znovu nestáhnete; místo něj čte hlas zařízení.',
  'od.cloneFailed':
    'váš hlas v tomto zařízení to nedokázal přečíst (zařízení může mít málo paměti)',
  'od.errMissing':
    'Hlasovou zprávu se nepodařilo přepsat: model není v tomto zařízení (stáhněte ho v Nastavení → Hlas).',
  'od.errTimeout':
    'Hlasovou zprávu se nepodařilo přepsat: model v tomto zařízení běžel příliš dlouho a byl zastaven.',
  'od.errFailed':
    'Hlasovou zprávu se nepodařilo přepsat: model v tomto zařízení nemohl běžet (prohlížeči možná chybí paměť).',
  'ks.semSends':
    'Když je zapnuté, text vašich indexovaných souborů a chatů se posílá do {provider} ({model}) s vaším klíčem, po několika částech, a mění se na vektory - řady čísel, které vyjadřují význam. Každé hledání pošle i svůj dotaz. Vektory zůstávají v tomto zařízení; záloha je neobsahuje (vytvoří se znovu z textu). Vypnutí je smaže.',
  'ks.semSwitchAsk':
    'Přejít na {provider} ({model})? Text celého vašeho indexu se tam znovu odešle s vaším klíčem a dosud vytvořené vektory se smažou.',
  'ks.semSwitch': 'Přejít a odeslat znovu',
  'ks.semCost':
    'K odeslání za to, co index nyní obsahuje: asi {tokens} tokenů, asi {cost} podle ceníku poskytovatele.',
  'ks.semCostUnknown': 'K odeslání za to, co index nyní obsahuje: asi {tokens} tokenů.',
  'ks.semProgress': 'Části indexu s vektory: {embedded} z {chunks}.',
  'ks.semStarting': 'Začne, když je otevřený chat.',
  'ks.semBuilding': 'Vytvářejí se vektory, po několika částech…',
  'ks.semWaiting': 'Byl dosažen minutový limit poskytovatele: další pokus za minutu.',
  'ks.semDone': 'Hotovo: celý index se prohledává i podle významu.',
  'ks.semPaused':
    'Zastaveno: nic se neposílá, dokud nebudete pokračovat (nebo znovu neotevřete aplikaci).',
  'ks.semFull': 'Bylo dosaženo limitu {max} vektorů: zbytek indexu se prohledává jen podle slov.',
  'ks.semFailed': 'Zastaveno: {reason} Hledání podle slov funguje jako dřív.',
  'ks.semFail.refused': 'poskytovatel odmítl klíč.',
  'ks.semFail.quota': 'byla vyčerpána kvóta poskytovatele.',
  'ks.semFail.noBalance': 'na účtu nezbývá žádný zůstatek.',
  'ks.semFail.notOffered': 'tento model není pro tento klíč dostupný.',
  'ks.semFail.network': 'poskytovatel neodpověděl.',
  'ks.semFail.unusable':
    'model poslal vektory, které nelze uložit (jiné velikosti, než bylo požadováno, nebo než mají uložené): zvolte jiný model pro embeddingy.',
  'ks.semFail.failed': 'odpověď poskytovatele nešlo použít.',
  'ks.semFail.deviceMissing': 'model už v tomto zařízení není.',
  'ks.semFail.deviceFailed': 'model v tomto zařízení nemohl běžet (prohlížeči možná chybí paměť).',
  'ks.semQueryFailed': 'Poslední hledání nemohlo použít význam, a tak hledalo jen podle slov.',
  'ks.semSent': 'Z této stránky zatím odesláno: {tokens} tokenů.',
  'ks.semSentAbout': 'Z této stránky zatím odesláno: asi {tokens} tokenů.',
  'ks.semStop': 'Zastavit',
  'ks.semResume': 'Pokračovat',
  'ks.semRetry': 'Zkusit znovu',
  'sk.title': 'Dovednosti',
  'sk.lead':
    'Dovednost je sada pokynů pro určitý druh úkolu. Asistent vidí popis každé dovednosti a zbytek čte, jen když to úkol potřebuje.',
  'sk.dataNote':
    'Vše v dovednosti je text. Aplikace z ní nic nespouští: asistent může číst její soubory a kód spouští jen ve vlastním sandboxu, poté co se vás zeptá. Za dovednost, kterou přidáte, odpovídáte vy.',
  'sk.builtin': 'Vestavěné',
  'sk.yours': 'Vaše dovednosti',
  'sk.none': 'Zatím jste nepřidali žádnou dovednost.',
  'sk.add': 'Přidat dovednost',
  'sk.addHint':
    'Soubor Markdown (.md), nebo archiv .zip či .skill s jednou nebo více složkami dovedností (každá se souborem SKILL.md).',
  'sk.use': 'Používat dovednost {name}',
  'sk.view': 'Zobrazit',
  'sk.delete': 'Smazat',
  'sk.deleteConfirm': 'Smazat dovednost {name} z tohoto zařízení?',
  'sk.files': 'Soubory: {count}',
  'sk.skipped': 'Vynecháno (není text): {count}',
  'sk.reviewTitle': 'Přidat k vašim dovednostem',
  'sk.name': 'Název',
  'sk.description': 'Kdy ji použít',
  'sk.save': 'Přidat',
  'sk.replace': 'Nahradit dovednost s tímto názvem, kterou už máte',
  'sk.err.type': 'Vyberte soubor .md, .zip nebo .skill.',
  'sk.err.archive': 'Tento soubor není archiv ZIP, nebo je poškozený.',
  'sk.err.big':
    'Archiv je příliš velký: příliš mnoho souborů, příliš mnoho bajtů, nebo se rozbalí do mnohonásobku své velikosti.',
  'sk.err.entry':
    'Archiv obsahuje položku, kterou nelze použít: cestu mimo archiv, odkaz nebo stejný název dvakrát.',
  'sk.err.encrypted': 'Archiv je chráněn heslem. Odeberte heslo a zkuste to znovu.',
  'sk.err.method':
    'Archiv používá kompresi, kterou tato aplikace neumí číst. Uložte jej jako běžný ZIP.',
  'sk.err.noSkill': 'V archivu nebyl nalezen žádný SKILL.md.',
  'sk.err.frontmatter': 'SKILL.md musí být text, který začíná názvem a popisem mezi řádky ---.',
  'sk.err.name':
    'Název tvoří malá latinská písmena, číslice a jednotlivé spojovníky, nejvýše 64 znaků.',
  'sk.err.description': 'Je potřeba popis, nejvýše 1024 znaků.',
  'sk.err.size': 'Dovednost je příliš velká.',
  'sk.err.builtin': 'Tento název má vestavěná dovednost. Zvolte jiný.',
  'sk.err.limit': 'Více dovedností aplikace neuchovává. Nejprve jednu smažte.',
  'mcp.title': 'Servery MCP',
  'mcp.lead':
    'Připojte vlastní servery nástrojů (Model Context Protocol, přes HTTP). Asistent pak může volat jejich nástroje a to, co odesílá, jde na daný server. Za server, který přidáte, odpovídáte vy.',
  'mcp.empty': 'Zatím žádné servery.',
  'mcp.add': 'Přidat server',
  'mcp.url': 'Adresa',
  'mcp.name': 'Název (nepovinný)',
  'mcp.auth': 'Autorizace',
  'mcp.authNone': 'Žádná',
  'mcp.authHeaders': 'Hlavičky',
  'mcp.authOauth': 'Přihlášení (OAuth)',
  'mcp.headerName': 'Název hlavičky',
  'mcp.headerValue': 'Hodnota',
  'mcp.headerAdd': 'Přidat hlavičku',
  'mcp.headersNote':
    'Hodnoty jsou šifrované a uložené v tomto zařízení, stejně jako vaše klíče. Odesílají se pouze tomuto serveru.',
  'mcp.oauthNote':
    'Budete přesměrováni na přihlašovací stránku serveru a pak zpět sem. Přihlášení je v tomto zařízení uloženo šifrovaně.',
  'mcp.connecting': 'Připojování…',
  'mcp.needsAuth': 'Je potřeba přihlášení',
  'mcp.notConnected': 'Nepřipojeno',
  'mcp.use': 'Používat server {name}',
  'mcp.reconnect': 'Připojit znovu',
  'mcp.refresh': 'Obnovit nástroje',
  'mcp.refreshHint':
    'Znovu načte nástroje, dovednosti a aplikace serveru přes stejné připojení: bez nového přihlášení a chat, který právě odpovídá, si své nástroje ponechá, dokud neskončí. Pokud je server nemůže znovu vypsat, připojí se od začátku: jeho nástroje na chvíli zmizí a volání v tu chvíli může selhat.',
  'mcp.remove': 'Odebrat',
  'mcp.removeConfirm': 'Odebrat {name} z tohoto zařízení i s jeho hlavičkami a přihlášením?',
  'mcp.signIn': 'Přihlásit se',
  'mcp.signOut': 'Odhlásit se',
  'mcp.tools': 'Nástroje: {count}',
  'mcp.readOnly': 'jen pro čtení',
  'mcp.toolsNote':
    'Každý nástroj se řídí režimem oprávnění chatu (nyní: {mode}), pokud mu nedáte vlastní oprávnění. Volání jeho aplikace se řídí stejným režimem. „Vždy se ptát“ se ptá pokaždé, i v režimu Auto, a to i u aplikací. Zablokovaný: asistentovi se nenabízí a volání jeho aplikace se odmítají. Změna platí od další zprávy.',
  'mcp.tool.appOnly': 'jen pro aplikaci',
  'mcp.tool.destructive': 'může mazat data',
  'mcp.tool.hasApp': 'má rozhraní',
  'mcp.tool.appOff': 'Jeho rozhraní se nezobrazuje: aplikace tohoto serveru jsou vypnuté.',
  'mcp.perm.for': 'Oprávnění pro {name}',
  'mcp.perm.mode': 'Podle režimu',
  'mcp.perm.allow': 'Vždy povolit',
  'mcp.perm.ask': 'Vždy se ptát',
  'mcp.perm.deny': 'Blokovat',
  'mcp.perm.warn':
    'Tento nástroj může na serveru mazat nebo měnit data. S „Vždy povolit“ se spustí bez ptaní v každém režimu.',
  'mcp.perm.warnConfirm': 'Přesto povolit',
  'mcp.perm.badName':
    'Pro název tohoto nástroje nelze oprávnění uložit (je příliš dlouhý nebo obsahuje znaky, které nelze uložit), proto se řídí režimem.',
  'mcp.perm.full':
    'Tento server už má {max} vlastních oprávnění. Nejdřív jedno vraťte na „Podle režimu“.',
  'mcp.perm.notListed':
    'Server tento nástroj teď neuvádí. Obnovte jeho nástroje a zkuste to znovu.',
  'mcp.perm.shared':
    'Jiný nástroj tohoto serveru má pro asistenta stejný název: pro oba platí přísnější z jejich dvou oprávnění.',
  'mcp.perm.kept':
    'Nástroje, které server teď neuvádí, ale mají uložené oprávnění: {count}. Jejich „Vždy se ptát“ a „Blokovat“ platí znovu, pokud je uvede; „Vždy povolit“ zmizí se svým nástrojem.',
  'mcp.perm.forget': 'Zapomenout je',
  'mcp.perm.custom': 'Vlastní',
  'mcp.perm.forGroup': 'Oprávnění pro každý nástroj ve skupině „{group}“',
  'mcp.perm.forAll': 'Oprávnění pro každý nástroj serveru {name}',
  'mcp.perm.warnMany':
    'Nástroje zde, které mohou na serveru mazat nebo měnit data: {count}. S „Vždy povolit“ se spustí bez ptaní v každém režimu.',
  'mcp.perm.batchFull':
    'Server si drží nejvýš {max} vlastních oprávnění a tímto by jich bylo {count}. Nic se nezměnilo: vyberte pro menší skupinu, nebo nejdřív vraťte některé nástroje na „Podle režimu“.',
  'mcp.perm.batchNotListed':
    'Server teď některé z těchto nástrojů neuvádí. Nic se nezměnilo: obnovte jeho nástroje a zkuste to znovu.',
  'mcp.perm.batchBadName':
    'Pro názvy některých z těchto nástrojů nelze oprávnění uložit. Nic se nezměnilo.',
  'mcp.groupsNote':
    'Každý nástroj je jen v jedné skupině, v první, která sedí: „Jen pro aplikaci“, „Mění nebo mažou data“ (s rozhraním i bez), „Interaktivní“, „Jen pro čtení“. „Vždy povolit“ u skupiny „Interaktivní“ nebo „Jen pro čtení“ proto nikdy nezahrne nástroj, který zapisuje. Oprávnění skupiny se nastaví každému jejímu nástroji; nástroj změněný samostatně udělá ze skupiny „Vlastní“ a ten, který server přidá později, začíná na „Podle režimu“.',
  'mcp.group.all': 'Všechny nástroje',
  'mcp.group.app': 'Jen pro aplikaci',
  'mcp.group.write': 'Mění nebo mažou data',
  'mcp.group.interactive': 'Interaktivní',
  'mcp.group.read': 'Jen pro čtení',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Nástroje v této skupině',
  'mcp.group.shown': 'Odpovídá: {shown} z {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Najít nástroj podle názvu',
  'mcp.filterNote':
    'Filtr jen zužuje seznam: oprávnění skupiny i „Všechny nástroje“ se dál nastaví každému nástroji skupiny nebo serveru, ať je zobrazen, nebo ne.',
  'mcp.now.assistant': 'Nyní pro asistenta: {what}',
  'mcp.now.app': 'Nyní pro jeho aplikaci: {what}',
  'mcp.effect.runs': 'spustí se bez ptaní',
  'mcp.effect.asks': 'nejdřív se vás zeptá',
  'mcp.effect.blocked': 'zablokovaný',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Ptát se',
  'mcp.mode.askAll': 'Ptát se vždy',
  'mcp.mode.readOnly': 'Jen čtení',
  'mcp.skills': 'Dovednosti z tohoto serveru',
  'mcp.skillsFor': 'Dovednosti serveru {name}',
  'mcp.skillsNote':
    'Experimentální. Dovednosti serveru se nabízejí asistentovi a než se k němu text některé dostane, zeptáme se vás v chatu. Zapnutí se připojí znovu, novějším protokolem (2026-07-28), pokud ho server má.',
  'mcp.apps': 'Aplikace z tohoto serveru',
  'mcp.appsFor': 'Aplikace serveru {name}',
  'mcp.appsNote':
    'Vlastní rozhraní nástroje, zobrazené v chatu v izolovaném rámci na jiném webu (agent-demo-apps.dudko.workers.dev): nemůže číst tento chat, vaše klíče ani soubory. Jeho nástroje se řídí oprávněním, které jste pro nástroje zvolili: v režimu Auto se spouštějí bez ptaní, v režimu Ptát se změna čeká na vaši odpověď a v režimu Jen čtení se odmítne. Oprávnění, které dáte jednotlivému nástroji v seznamu níže, má přednost před režimem. Ve výchozím stavu vypnuto.',
  'mcp.questionsNote':
    'Během volání nástroje vás server může požádat o vyplnění formuláře. Odpověď jde jen tomu serveru: nikdy asistentovi a neuchovává se.',
  'mcp.err.url':
    'Zadejte webovou adresu jako https://example.com/mcp, bez uživatelského jména a hesla.',
  'mcp.err.insecure': 'Lze použít jen adresy https:// (http:// funguje pouze pro localhost).',
  'mcp.err.duplicate': 'Tento server už v seznamu je.',
  'mcp.err.header':
    'Každá hlavička potřebuje název a hodnotu na jednom řádku. Některé názvy nastavuje prohlížeč a nelze je použít.',
  'mcp.err.limit': 'Více serverů aplikace neuchovává. Nejprve jeden odeberte.',
  'mcp.err.noAnswer':
    'Server neodpovídá. Je nedostupný, nebo nepovoluje požadavky z {origin} (jeho nastavení CORS musí tuto adresu povolit).',
  'mcp.err.corsHeaders':
    'Některé požadavky zůstaly bez odpovědi. Server, nebo jeho přihlašovací server, musí v nastavení CORS povolit {origin} a hlavičky požadavků.',
  'mcp.err.elsewhere': 'Server odkázal aplikaci na jinou adresu ({host}). Tam aplikace nejde.',
  'mcp.err.unauthorized':
    'Server požadavek odmítl ({status}). Zkontrolujte hlavičky, nebo zvolte přihlášení.',
  'mcp.err.status': 'Server odpověděl chybou ({status}).',
  'mcp.err.timeout': 'Server neodpověděl včas.',
  'mcp.err.failed': 'Připojení se nezdařilo: toto neodpovídá jako server MCP.',
  'mcp.err.notSaved':
    'Prohlížeč to neuložil: jeho úložiště pro tento web je plné nebo nedostupné. Nic se nezměnilo.',
  'mcp.err.oauth': 'Přihlášení nebylo dokončeno. Zkuste to znovu.',
  'pwa.install': 'Nainstalovat aplikaci',
  'pwa.installShort': 'Nainstalovat',
  'pwa.iosHint': 'Instalace: klepněte na Sdílet a pak na „Přidat na plochu“.',
  'pwa.installed': 'Aplikace je v tomto zařízení nainstalovaná.',
  'pwa.updateReady': 'Nová verze aplikace je připravena.',
  'pwa.reload': 'Načíst znovu',
  'tabs.wiped':
    'Vše v tomto zařízení bylo smazáno v jiné kartě aplikace, proto se tato karta spustila znovu.',
  'tabs.restored':
    'V jiné kartě aplikace byla obnovena záloha, proto se tato karta spustila znovu s ní.',
  'outdated.data':
    'Vaše data jsou stále tady, v tomto zařízení. Převzala je novější verze aplikace a tato starší stránka je neumí přečíst. Načtěte znovu a získáte novější verzi.',
  'outdated.still':
    'Tohle je stále starší verze. Zavřete ostatní karty a okna aplikace, zkontrolujte, že jste online, a načtěte znovu.',
  'app.crashed': 'Na této obrazovce se něco pokazilo.',
  'app.resetChat': 'Obnovit tuto konverzaci',
  'pwa.offline':
    'Jste offline. Aplikace se otevře i bez sítě, ale odpovědi potřebují spojení s poskytovatelem.',
  'dec.title': 'Rozhodnutí',
  'dec.lead':
    'Malý rychlý model odpovídá na uzavřené otázky agenta - potřebuje zpráva plán, je práce hotová - a když si není jistý, nechá je modelu chatu.',
  'dec.off': 'Vypnuto',
  'dec.sends':
    'Každá otázka - vaše zpráva, plán, dosavadní výsledky - jde s vaším klíčem do {provider}.',
  'dec.sendsServer':
    'Každá otázka jde na váš server {provider}, který musí vracet pravděpodobnosti tokenů (logprobs); server, který je nevrací, se nepoužije.',
  'dec.sendsDevice':
    'Zodpovězeno na tomto zařízení: nic se neodesílá. Malý klasifikátor - odpovídá, jen když si je jistý.',
  'od.consentDecisions':
    '{size} z Hugging Face (huggingface.co), uloženo v tomto prohlížeči na tomto zařízení. Běží zde: co čte, se kvůli tomu nikam neodesílá. Na uzavřené otázky agenta odpovídá, jen když si je jistý, a zbytek nechává modelu chatu. Jeho běhové prostředí ({runtime}) pochází z tohoto webu.',
  'od.deleteAskDecisions':
    'Smazat {model} ({size}) z tohoto zařízení? Rozhodování na tomto zařízení skončí, dokud jej znovu nestáhnete.',
  'self.chatModel': 'Model chatu',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Dovednost: {name}',
  'self.connectMcp': 'Připojit server MCP',
  'self.connectMcpText': 'Přidá server podle adresy. Klíč nebo přihlášení zadáte sami, v aplikaci.',
  'self.connectMcpNote': 'Připojujte jen server, kterému věříte: jeho odpovědi dostane model.',
  'self.serverOff': 'Vypnout server MCP',
  'self.serverOffText': 'Server zůstane v seznamu; asistent už jeho nástroje nedostane.',
  'self.server': 'Server',
  'self.connectProvider': 'Otevřít formulář pro připojení poskytovatele',
  'self.connectProviderText': 'Klíč tam zadáte sami; asistent ho nevidí.',
  'self.provider': 'Poskytovatel',
  'self.openSettings': 'Otevřít stránku nastavení',
  'self.openSettingsText': 'Zobrazí stránku; sama nic nemění.',
  'self.page': 'Stránka',
  'self.toolsWhere':
    'Každou změnu uvidíte dřív, než se provede. Nastavíte to na kartě „Servery MCP“, v části „Nastavení aplikace“.',
}

export default cs
