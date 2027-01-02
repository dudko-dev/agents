import type { Catalog } from '../en.ts'

/** Română. Forma de politețe (dumneavoastră, imperativ la plural). */
const ro: Catalog = {
  'onb.title': 'Asistentul dumneavoastră, chiar în browser',
  'onb.lead':
    'Conectați un furnizor de modele cu propria cheie API. Cheia este criptată și păstrată pe acest dispozitiv și este trimisă doar acelui furnizor.',
  'onb.pick': 'Alegeți un furnizor',
  'onb.more': 'Puteți conecta și alți furnizori mai târziu, din setări.',
  'prov.google': 'Modele Gemini. Există un plan gratuit.',
  'prov.anthropic': 'Modele Claude.',
  'prov.openai': 'Modele GPT.',
  'prov.openrouter': 'O singură cheie pentru modelele multor companii.',
  'prov.deepseek': 'Modele DeepSeek.',
  'prov.qwen': 'Modele Qwen de la Alibaba Cloud.',
  'prov.kimi': 'Modele Kimi de la Moonshot AI.',
  'prov.cloudflareGateway':
    'Cloudflare AI Gateway al dvs.: modelele multor furnizori la o singură adresă, plus imagini și voce din Workers AI.',
  'prov.local':
    'Propriile tale servere compatibile OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, un gateway: unul sau mai multe, pentru chat, imagini sau voce. De obicei fără cheie; pe acest computer nimic nu iese din computer.',
  'prov.localName': 'Serverul tău (compatibil OpenAI)',
  'srv.add': 'Adaugă un server',
  'srv.edit': 'Editează',
  'srv.editTitle': 'Editează {server}',
  'srv.rowBlurb': 'Propriul tău server compatibil OpenAI.',
  'srv.removeConfirm':
    'Elimini {server}? Adresa, cheia, antetele suplimentare, lista de modele și vocile proprii sunt șterse de pe acest dispozitiv, iar vocile create pe el sunt șterse pe server acolo unde API-ul său poate.',
  'srv.name': 'Nume',
  'srv.nameHint': 'Cum numește aplicația acest server, de exemplu „Ollama” sau „Imagini”.',
  'srv.nameTaken': 'Alt server al tău are deja acest nume.',
  'srv.addressHelp':
    'https:// funcționează cu orice gazdă. http:// simplu funcționează doar cu localhost și 127.0.0.1: această pagină e servită prin https, iar browserul blochează cererile ei către orice altă adresă http (conținut mixt).',
  'srv.keepSecret':
    'Lasă gol pentru a păstra valoarea salvată. Rămâne doar cât timp adresa e aceeași.',
  'srv.headerName': 'Numele antetului',
  'srv.headerValue': 'Valoare',
  'srv.headerAdd': 'Adaugă un antet',
  'srv.headerRemove': 'Elimină acest antet',
  'prov.webllmName': 'Chat pe acest dispozitiv',
  'prov.webllm':
    'Un model de chat în browserul tău, descărcat o dată de pe Hugging Face și GitHub: fără cheie, iar ce îi scrii rămâne pe dispozitiv. Doar chat - fără imagini, căutare pe web sau voce prin el.',
  'key.title': 'Conectare: {provider}',
  'key.apiKey': 'Cheie API',
  'key.getKey': 'De unde obțineți o cheie',
  'key.show': 'Afișați',
  'key.hide': 'Ascundeți',
  'key.connect': 'Conectați',
  'key.checking': 'Se verifică…',
  'key.back': 'Înapoi',
  'key.note':
    'Pentru a verifica cheia, aplicația cere furnizorului lista de modele. Apoi cheia este păstrată criptat în acest browser.',
  'key.required': 'Completați acest câmp.',
  'key.region': 'Regiune',
  'key.regionHint': 'O cheie funcționează doar în regiunea în care a fost creată.',
  'key.baseUrl': 'Adresa serverului',
  'key.baseUrlHint':
    'Adresa sa compatibilă cu OpenAI. http simplu doar pe localhost sau 127.0.0.1.',
  'key.baseUrlHintApp': 'Adresa sa compatibilă cu OpenAI.',
  'key.plainHttp': 'http simplu: cheia și chatul circulă necriptate prin această rețea.',
  'key.apiKeyOptional': 'Cheie API (opțională)',
  'key.apiKeyOptionalHint': 'Doar dacă serverul cere una. Este trimisă numai la această adresă.',
  'key.window': 'Fereastră de context (tokeni)',
  'key.windowHint':
    'Setează fereastra cu care a fost pornit serverul (ajutorul de mai jos spune cum). Gol: ce indică serverul, altfel 4.096.',
  'key.tools': 'Apeluri de instrumente',
  'key.toolsHint': 'Dacă nu ești sigur, păstrează prima: merge cu orice model.',
  'key.images': 'Imagini',
  'key.imageModel': 'Model de imagini (opțional)',
  'key.imageModelHint':
    'Modelul de pe serverul tău care face imagini (POST /v1/images/generations). Gol: se caută în listă unul al cărui nume o spune.',
  'key.imageEdits': 'Imagini de referință',
  'key.speechModel': 'Model de vorbire (opțional)',
  'key.speechModelHint':
    'Modelul cu care serverul tău citește cu voce tare (POST /v1/audio/speech), de exemplu tts-1-hd. Gol: se caută în listă unul al cărui nume o spune.',
  'key.headers': 'Antete suplimentare (opțional)',
  'key.headersHint':
    'Trimise doar la adresa acestui server - de exemplu CF-Access-Client-Id și CF-Access-Client-Secret pentru un gateway în spatele Cloudflare Access. Un astfel de gateway trebuie să permită și originea acestui site în setările CORS.',
  'cfg.address': 'Adresa gateway-ului',
  'cfg.addressHint':
    'Adresa gateway-ului pe domeniul dvs., de exemplu https://ai.example.com - cu sau fără /compat.',
  'cfg.token': 'Token de gateway (opțional)',
  'cfg.tokenHint':
    'Doar pentru un gateway cu autentificare: AI Gateway → gateway-ul dvs. → Settings → Authenticated Gateway → Create token. Se trimite ca cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (opțional)',
  'cfg.accessIdHint':
    'Doar pentru un gateway aflat în spatele Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (opțional)',
  'cfg.accessSecretHint':
    'Se arată o singură dată, la crearea tokenului de serviciu. Completați ambele câmpuri Access sau niciunul.',
  'cfg.imageModel': 'Model de imagini (opțional)',
  'cfg.imageModelHint':
    'ID-ul unui model Workers AI, de exemplu @cf/black-forest-labs/flux-1-schnell. Lista gateway-ului nu numește modele de imagini, așa că sunt oferite oricum câteva cunoscute.',
  'cfg.help':
    'Folosiți un gateway pe domeniul dvs. (AI Gateway → gateway-ul dvs. → Domains) care permite {origin}. Un browser nu poate apela gateway.ai.cloudflare.com: acesta nu lasă alt site să-i citească răspunsurile.',
  'cfg.docs': 'Documentația Cloudflare AI Gateway',
  'region.international': 'Internațional',
  'region.singapore': 'Internațional (Singapore)',
  'region.china': 'China',
  'region.beijing': 'China (Beijing)',
  'opt.toolsPrompted': 'Prin instrucțiuni (orice model)',
  'opt.toolsNative': 'Apelare nativă de funcții',
  'opt.imagesNo': 'Modelele citesc doar text',
  'opt.imagesYes': 'Modelele citesc și imagini',
  'opt.editsNo': 'Doar dintr-o descriere',
  'opt.editsYes': 'Și din imaginile tale (/v1/images/edits)',
  'local.note':
    'Pentru a verifica adresa, aplicația cere serverului lista de modele. Apoi adresa și cheia sunt păstrate criptat în acest browser.',
  'local.test': 'Testează conexiunea',
  'local.testing': 'Se testează…',
  'local.testOk': 'Serverul de la {url} răspunde. Modele: {count} - {models}',
  'local.testImages': 'Face imagini: {models}',
  'local.help.title': 'Cum pornești serverul pentru această pagină',
  'local.help.intro':
    'Aplicația apelează serverul direct din această pagină: nimic nu trece prin altcineva. Pornește serverul, lasă-l să accepte această pagină ({origin}), apoi introdu adresa lui mai sus.',
  'local.help.address': 'Adresă:',
  'local.help.allow': 'Lasă-l să accepte această pagină:',
  'local.help.ollamaMac': 'Aplicația macOS: rulează asta, apoi repornește Ollama:',
  'local.help.ollamaLinux':
    'Serviciu Linux: rulează systemctl edit ollama.service, adaugă această linie sub [Service], apoi systemctl daemon-reload și repornește Ollama:',
  'local.help.lmstudioApp':
    'În aplicație: Developer → Server Settings → Enable CORS. Sau pornește serverul cu:',
  'local.help.llamaNote':
    'Acceptă orice pagină, cu excepția cazului în care rulează cu --tools, --agent sau MCP; versiunile noi ascultă pe portul 9931.',
  'local.help.window':
    'Setează fereastra de context pe care serverul o folosește cu adevărat (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge și Firefox pot întreba dacă acest site poate accesa dispozitive din rețeaua ta: permite.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) nu lasă un site să acceseze un server de pe computerul tău: folosește Chrome, Edge sau Firefox.',
  'local.help.lan':
    'Un server de pe alt computer din rețeaua ta (http://192.168…) este refuzat de browsere și de politica de securitate a aplicației: dă-i o adresă https.',
  'local.help.more': 'Mai multe în ghidul aplicației',
  'err.unauthorized':
    'Furnizorul nu a acceptat cheia ({status}). Verificați dacă a fost copiată întreagă.',
  'err.forbidden': 'Cheia nu are acces la aceasta (403). Verificați-i permisiunile.',
  'err.rateLimited': 'Furnizorul refuză deocamdată (429): prea multe cereri sau cota s-a epuizat.',
  'err.noBalance':
    'Furnizorul a refuzat: soldul contului s-a epuizat ({status}). Reîncărcați-l la furnizor și încercați din nou.',
  'err.contentFilter':
    'Filtrul de conținut al furnizorului a refuzat această cerere ({status}). Reformulați-o și încercați din nou.',
  'err.notFound': 'Furnizorul nu cunoaște această adresă (404).',
  'err.server': 'Furnizorul a răspuns cu o eroare ({status}). Încercați din nou puțin mai târziu.',
  'err.network':
    'Furnizorul nu a putut fi contactat. Verificați conexiunea; cererea poate fi blocată și de o extensie a browserului.',
  'err.offline': 'Nu sunteți conectat la internet. Conectați-vă și încercați din nou.',
  'err.noModels':
    'Cheia funcționează, dar furnizorul nu are niciun model de chat care să poată apela instrumente.',
  'err.badResponse': 'Furnizorul a răspuns altfel decât se aștepta aplicația.',
  'err.invalidCredential':
    'Unele date nu sunt în forma folosită de furnizor. Verificați-le și încercați din nou.',
  'err.localUnreachable':
    'Nimic nu a răspuns la {url}. Verifică dacă serverul rulează la această adresă și port. În Safari un site nu poate ajunge la computerul tău: folosește Chrome, Edge sau Firefox.',
  'err.localCors':
    'Serverul de la {url} a răspuns, dar a refuzat această pagină (CORS). Lasă-l să accepte {origin} - {fix} - și repornește-l.',
  'err.localBlocked':
    'Browserul nu lasă acest site să acceseze {url}. Permite accesul la rețea sau la acest dispozitiv în setările site-ului (lângă bara de adrese), apoi încearcă din nou.',
  'err.localUrlInvalid':
    'Aceasta nu este o adresă de server. Introdu una ca http://localhost:11434/v1.',
  'err.localUrlScheme': 'Se pot folosi doar adrese http:// și https://.',
  'err.localUrlInsecure':
    'http simplu funcționează doar pe localhost sau 127.0.0.1 (acest computer): în rest browserele îl refuză dintr-o pagină https, la fel și politica de securitate a aplicației. Pentru un server pe alt computer folosește https.',
  'err.localUrlUserinfo':
    'Nu pune nume de utilizator sau parolă în adresă: introdu cheia în câmpul ei.',
  'err.localUrlQuery': 'Introdu adresa fără ? sau #.',
  'err.localUrlOutside':
    'Aplicația nu a trimis nicio cerere în afara adresei serverului ({base}): doar acea adresă primește cheia.',
  'err.localImageElsewhere':
    'Serverul tău a răspuns cu o imagine la altă adresă. Aplicația ia imagini doar de la serverul însuși.',
  'err.localWindow': 'Fereastra de context este un număr de tokeni, de la 2.048 în sus.',
  'err.localNoModels':
    'Serverul răspunde, dar nu listează niciun model utilizabil - nici de chat, nici de imagini, nici de voce. Încarcă mai întâi unul (de exemplu ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access are nevoie și de Client ID, și de Client Secret. Completați-le pe amândouă sau lăsați-le pe amândouă goale.',
  'err.cfHost':
    'Un browser nu poate apela gateway.ai.cloudflare.com: acesta nu lasă {origin} să-i citească răspunsurile (CORS). Folosiți un gateway pe domeniul dvs. (AI Gateway → gateway-ul dvs. → Domains).',
  'err.cfCors':
    'Gateway-ul de la {url} a răspuns, dar a refuzat această pagină (CORS). Trebuie să permită {origin}. În spatele Cloudflare Access, verificați și Client ID și Client Secret.',
  'err.cfUnreachable': 'Nimic nu a răspuns la {url}. Verificați adresa gateway-ului și conexiunea.',
  'err.cfRefused':
    'Gateway-ul a refuzat accesul ({status}). Verificați tokenul de gateway, precum și Client ID și Client Secret de la Cloudflare Access.',
  'err.cfUrlInvalid':
    'Aceasta nu este adresa unui gateway. Introduceți una ca https://ai.example.com.',
  'err.cfModel':
    'Modelul de imagini este un ID Workers AI, de exemplu @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Acest antet nu poate fi trimis: {name}. Folosește un nume simplu (litere, cifre, cratime) permis de browser, cu o valoare pe un singur rând.',
  'err.serverSaid': '{server} a răspuns cu o eroare ({status}): „{message}”',
  'err.localRun':
    'Serverul tău nu a răspuns. Verifică dacă încă rulează și acceptă această pagină (Setări → Furnizori).',
  'err.run':
    'Răspunsul nu a putut fi terminat. Încercați din nou; dacă se repetă, verificați furnizorul și modelele lui în setări.',
  'err.runContext':
    'Această conversație este prea lungă pentru {model} (fereastra sa are ~{window} tokeni), chiar și cu partea anterioară rezumată. Începeți un chat nou sau alegeți un model cu o fereastră mai mare.',
  'err.runContextNoSize':
    'Această conversație este prea lungă pentru fereastra lui {model}, chiar și cu partea anterioară rezumată. Începeți un chat nou sau alegeți un model cu o fereastră mai mare.',
  'err.runOverhead':
    'Doar instrucțiunile și instrumentele agentului necesită aproximativ {tokens} tokeni, mai mult decât încape în fereastra lui {model}. Alegeți un model cu o fereastră mai mare sau dezactivați unele servere MCP și abilități.',
  'err.runNoPlan':
    '{model} nu a respectat formatul agentului: nu a scris niciun plan pe care agentul să-l poată citi. Încercați din nou sau alegeți un model mai puternic.',
  'err.runCutOff':
    '{model} a fost întrerupt la {tokens} tokeni înainte să-și termine planul. Alegeți un model mai puternic sau unul cu o fereastră mai mare.',
  'err.runCutAssumed':
    '{model} a fost tăiat la {tokens} tokeni înainte să-și termine planul: partea sa dintr-o fereastră de {window} tokeni pe care aplicația a presupus-o pentru că {server} nu indică niciuna. Dacă serverul îl rulează cu o fereastră mai mare, introduceți-o în setările fine ale acestui model.',
  'err.runNoAnswer':
    '{model} nu a scris niciun răspuns. Încercați din nou sau alegeți un model mai puternic.',
  'err.toolsRefused':
    '{server} a refuzat apelurile de instrumente pentru {model}. În Setări → Furnizori, setați apelurile de instrumente la „Prin instrucțiuni” sau alegeți alt model.',
  'tiers.title': 'Modele',
  'tiers.providerTitle': 'Modelele {provider}',
  'tiers.lead': 'Alese pentru dumneavoastră din oferta {provider}. Le puteți schimba pe oricare.',
  'tiers.leadAll':
    'Alese pentru dumneavoastră din oferta furnizorilor dumneavoastră. Pentru fiecare rol puteți alege orice model al oricăruia dintre ei.',
  'tiers.providerLead':
    'Modelul pe care {provider} îl dă fiecărui rol. Alegeți unul dintre modelele sale pentru a-l folosi în acest rol.',
  'tiers.allRoles': 'Roluri de la toți furnizorii',
  'tiers.smart': 'Inteligent',
  'tiers.smartHint': 'Planifică munca și scrie răspunsul.',
  'tiers.medium': 'Echilibrat',
  'tiers.mediumHint': 'Face cea mai mare parte a muncii.',
  'tiers.cheap': 'Rapid',
  'tiers.single':
    'Chatul folosește {model} pentru tot. Acestea trei se aplică din nou când alegeți „Automat” în chat.',
  'tiers.cheapHint': 'Pași simpli, la cel mai mic cost.',
  'tiers.thinkingHint': 'Alegerea din chat are prioritate.',
  'tiers.thinkingDevice': 'Pe acest dispozitiv: o stabilește modelul, nu aici.',
  'tiers.acrossHint':
    'Fiecare rol este ales dintre toți furnizorii dumneavoastră: cel mai puternic model pentru „Inteligent”, cel mai avantajos pentru „Echilibrat”, cel mai ieftin pentru „Rapid”. Fiecare apel merge la furnizorul său, cu propria cheie.',
  'tiers.fallback':
    'Modelul ales de dumneavoastră, {model} ({provider}), nu este disponibil acum, așa că pentru acest rol se folosește „Automat”.',
  'tiers.inUse': 'În uz',
  'tiers.inUseHere': 'În uz',
  'tiers.inUseElsewhere': 'În uz: {model} · {provider}',
  'tiers.auto': 'Automat',
  'tiers.chooseHere': 'Alegeți un model…',
  'tiers.window': 'context: {tokens} tokenuri',
  'tiers.count': {
    one: '{count} model potrivit',
    few: '{count} modele potrivite',
    other: '{count} de modele potrivite',
  },
  'tiers.reused':
    'Acest furnizor are mai puțin de trei modele potrivite, așa că un model are mai multe roluri.',
  'tiers.updated': 'Listă din {date}',
  'tiers.refresh': 'Reîmprospătați lista',
  'tiers.continue': 'Începeți conversația',
  'use.title': 'Modele în uz',
  'use.lead':
    'Se folosesc doar modelele activate aici: „Automat” alege dintre ele și numai ele apar în aplicație. Un grup activat preia și modelele pe care serverul i le adaugă.',
  'use.choose': 'Alegeți modelele',
  'use.needed': {
    one: '{server} oferă {count} model. Alegeți pe care le poate folosi aplicația. Până atunci se folosesc doar modelele alese de dumneavoastră.',
    few: '{server} oferă {count} modele. Alegeți pe care le poate folosi aplicația. Până atunci se folosesc doar modelele alese de dumneavoastră.',
    other:
      '{server} oferă {count} de modele. Alegeți pe care le poate folosi aplicația. Până atunci se folosesc doar modelele alese de dumneavoastră.',
  },
  'use.noChat':
    'Niciunul dintre modelele în uz de pe {server} nu poate conversa. Alegeți ce modele poate folosi aplicația.',
  'use.allUsed': {
    one: '{count} model este în uz',
    few: 'Toate cele {count} modele sunt în uz',
    other: 'Toate cele {count} de modele sunt în uz',
  },
  'use.some': 'În uz: {used} din {total}',
  'use.all': 'Toate',
  'use.none': 'Niciunul',
  'use.group': 'Folosiți toate modelele din {group}',
  'use.model': 'Folosiți {model}',
  'use.other': 'Fără grup',
  'use.count': '{used} din {total}',
  'use.named': 'Stabilit în setările serverului',
  'use.pinned': 'Mereu în uz: pentru imagini și voce',
  'unavail.message': 'Modelul {model} ({tier}) nu este disponibil cu această cheie.',
  'unavail.noBalance': '{model} ({tier}): soldul contului {provider} s-a epuizat.',
  'unavail.refused': '{model} ({tier}): {provider} nu a acceptat cheia.',
  'unavail.action': 'Alegeți alt model',
  'reason.newest': 'cel mai nou {family}',
  'reason.newestPreview': 'cel mai nou {family}, versiune preliminară',
  'reason.cheapest': 'cel mai ieftin dintre cele care apelează instrumente',
  'reason.priciest': 'cel mai scump, deci probabil cel mai capabil',
  'reason.middle': 'cu prețul între celelalte două',
  'reason.nearest': 'cel mai apropiat dintre cele rămase',
  'reason.reused': 'același cu „{tier}”',
  'reason.only': 'singurul model potrivit',
  'reason.override': 'alegerea dumneavoastră',
  'reason.across': '{reason}, cel mai bun dintre furnizorii dumneavoastră pentru acest rol',
  'chat.emptyTitle': 'Cu ce vă pot ajuta?',
  'chat.voiceMessage': 'Mesaj vocal',
  'chat.notHere':
    'Această conversație nu este pe acest dispozitiv. Conversațiile rămân în browserul în care au fost create: un link către o conversație o deschide doar acolo.',
  'chats.stops': 'Se scriu încă răspunsuri. Aceasta le oprește.',
  'chat.emptyLead':
    'Întrebați în orice limbă. Pentru răspunsuri exacte — sume, date, ordonarea unei liste — pot rula un mic program.',
  'chat.try1': 'Câte zile au mai rămas până la sfârșitul anului?',
  'chat.try2': 'Sortează lista și elimină dublurile: pară, măr, smochină, măr, kiwi, pară',
  'chat.try3': 'Ajută-mă să scriu un refuz politicos la o invitație',
  'chat.orchestrate': 'Rulează o sarcină ca graf de agenți',
  'chat.orchestrateHint': 'Descrieți sarcina pentru graful de agenți.',
  'chat.orchestrateExample':
    'Compară trei limbaje de programare pentru backend:\n1. Adună informații despre cele mai populare limbaje\n2. Alege primele 3 și, în paralel, criteriile după care se evaluează un limbaj\n3. Evaluează în paralel limbajele alese\n4. Pune critici să revizuiască evaluările\n5. Adună rezultatul într-un tabel HTML frumos',
  'chat.settings': 'Setări',
  'chat.provider': 'Furnizor',
  'chat.auto': 'Automat',
  'chat.autoAcross': 'Automat, de la toți furnizorii',
  'chat.autoAcrossShort': 'Automat · toți',
  'chat.thinkingFallback': 'Implicit ({level} nu este disponibil pentru aceste modele)',
  'chat.fitDone':
    'S-a trecut la {model} (fereastră ~{window} tokeni): conversația anterioară a fost rezumată de {by} ca să încapă.',
  'chat.fitTooLong':
    'S-a trecut la {model} (fereastră ~{window} tokeni): chiar rezumată de {by}, conversația este prea lungă pentru el. Începeți un chat nou sau alegeți un model cu o fereastră mai mare.',
  'chat.fitNone':
    'Această conversație este prea lungă pentru {model} (fereastră ~{window} tokeni) și niciun model conectat nu a putut-o rezuma. Începeți un chat nou sau alegeți un model cu o fereastră mai mare.',
  'chat.runWindow': 'fereastră ~{tokens}',
  'chat.runWindowCompacted': 'fereastră ~{tokens} · compactată',
  'chat.fitOverhead':
    'Fereastra lui {model} (~{window} tokeni) este prea mică chiar și numai pentru instrucțiunile și instrumentele asistentului (circa {tokens} tokeni). Alegeți un model cu o fereastră mai mare.',
  'chat.fitOverheadDevice':
    'Fereastra lui {model} (~{window} tokeni) este prea mică pentru instrucțiunile și instrumentele asistentului pe acest dispozitiv (circa {tokens} tokeni). Alegeți un model cu o fereastră mai mare.',
  'chat.noFileWritten': 'În acest răspuns nu a fost scris niciun fișier.',
  'chat.tooSmall': 'prea mic pentru acest chat',
  'chat.noToolCalls': 'instrumente prin instrucțiuni',
  'models.showAll': 'Afișează toate modelele',
  'models.hideUnfit': 'Ascunde modelele care nu pot rula agentul',
  'models.hiddenNote':
    'Modele ascunse care nu pot rula agentul: {count}. Activați pentru a le vedea cu motivul; puteți alege totuși unul.',
  'models.whyNotChat': 'nu este model de chat',
  'models.whyNoTools': 'fără apeluri de instrumente',
  'models.whyTooSmall': 'prea mic pentru agent',
  'picker.title': 'Alegeți un model',
  'picker.open': 'Căutați în toate modelele…',
  'picker.search': 'Căutați modele',
  'picker.pinned': 'Fixate',
  'picker.recent': 'Recente',
  'picker.pin': 'Fixați {model}',
  'picker.unpin': 'Anulați fixarea {model}',
  'picker.none': 'Niciun model nu se potrivește cu „{query}”.',
  'picker.tools': 'instrumente',
  'picker.vision': 'imagini',
  'chat.allModels': 'Toate modelele…',
  'files.add': 'Adăugați fișiere',
  'files.downloadAll': 'Descarcă tot (.zip)',
  'files.clear': 'Ștergeți toate fișierele',
  'files.clearConfirm':
    'Ștergeți toate fișierele de pe acest dispozitiv? Acțiunea nu poate fi anulată.',
  'files.note':
    'Fișierele rămân în acest browser. Asistentul le poate citi și poate scrie altele noi.',
  'files.tooLarge': '{name} este mai mare de {mb} MB, așa că nu a fost adăugat.',
  'files.tooManyPixels': '{name} are peste {mp} megapixeli, așa că nu a fost adăugat.',
  'files.originalNotKept':
    '{name} este mai mare de {mb} MB, așa că pe acest dispozitiv a fost păstrat doar textul - originalul nu a fost salvat.',
  'files.quota':
    'Acest browser nu mai are loc pentru {name}. Ștergeți câteva fișiere și încercați din nou.',
  'files.failed': '{name} nu a putut fi salvat.',
  'files.zipTooLarge':
    'Fișierele au împreună peste {mb} MB: prea mult pentru o singură arhivă în acest browser. Descarcă-le pe rând.',
  'files.zipFailed': 'Arhiva nu a putut fi creată.',
  'pdf.scanSeen': 'Scanare · pagini pe care asistentul le vede: {shown} din {total}',
  'pdf.scanNoImages': 'Scanare · acest model de chat nu citește imagini, deci asistentul nu o vede',
  'pdf.mixedSeen': 'Pagini scanate pe care asistentul le vede ca imagini: {shown} din {pages}',
  'pdf.mixedNoImages': 'Pagini scanate pe care acest model de chat nu le poate citi: {pages}',
  'pdf.scanReading': 'Se citește scanarea {name}: pagina {page} din {total}',
  'pdf.scanStop': 'Oprește',
  'pdf.scanUnreadable':
    'Acest PDF este o scanare și niciuna dintre paginile sale nu a putut fi citită ca imagine.',
  'pdf.scanProtected':
    'Acest PDF este protejat cu parolă sau are restricții, așa că paginile sale scanate nu pot fi citite aici. O copie salvată fără protecție (de exemplu, tipărită ca PDF) poate fi citită.',
  'pdf.scanStopped': 'Oprit: nimic din {name} nu a fost atașat.',
  'pdf.failed':
    'Acest PDF nu a putut fi citit. Poate fi deteriorat, protejat cu parolă sau prea mare.',
  'att.noImages':
    'Modelul de chat nu poate citi imagini. Alegeți alt model în Setări sau descrieți imaginea în cuvinte.',
  'att.noFiles': 'Modelul de chat nu poate citi acest tip de fișier. Lipiți în schimb textul lui.',
  'img.title': 'Imagini',
  'img.lead':
    'Asistentul poate crea imagini cu un model de imagini al unui furnizor conectat. Fiecare imagine se plătește cu cheia dumneavoastră.',
  'img.leadOff':
    'Asistentul poate crea imagini cu un model de imagini al unui furnizor conectat (fiecare imagine se plătește cu cheia dumneavoastră), al propriului server sau pe acest dispozitiv.',
  'img.leadServer':
    'Asistentul creează imagini cu un model de imagini al serverului dumneavoastră, {server}. Rulează acolo: niciun furnizor nu facturează nimic pe o cheie a dumneavoastră.',
  'img.leadGateway':
    'Asistentul creează imagini cu un model de imagini Workers AI prin Cloudflare AI Gateway al dvs. Cloudflare le facturează în contul dvs.',
  'img.leadDevice':
    'Asistentul creează imagini cu {model} pe acest dispozitiv. Rulează aici: gratuit și offline după ce modelul este descărcat.',
  'img.off': 'Dezactivat',
  'img.model': 'Model de imagini',
  'img.auto': 'Automat: {model}',
  'img.none':
    'Niciunul dintre furnizorii conectați nu poate crea imagini aici. Google AI, OpenAI, OpenRouter și Cloudflare AI Gateway pot.',
  'img.noModel': 'Această cheie {provider} nu are niciun model de imagini.',
  'img.pictures': 'Când cer o imagine',
  'img.picturesAsk': 'Să mă întrebe',
  'img.picturesGenerate': 'Să genereze mereu',
  'img.picturesDraw': 'Să deseneze mereu',
  'img.picturesNote':
    '„Să mă întrebe”: o dată pe conversație, asistentul întreabă dacă să genereze o imagine (folosește cota de imagini a acestei chei) sau să o deseneze ca SVG.',
  'img.picturesNoteServer':
    '„Să mă întrebe”: o dată pe conversație, asistentul întreabă dacă să genereze o imagine (o face serverul dumneavoastră) sau să o deseneze ca SVG.',
  'img.picturesNoteGateway':
    'Întreabă-mă: o dată pe conversație, asistentul întreabă dacă să genereze o imagine (o face gateway-ul dvs., o facturează Cloudflare) sau să o deseneze ca SVG.',
  'img.picturesNoteDevice':
    '„Să mă întrebe”: o dată pe conversație, asistentul întreabă dacă să genereze o imagine (făcută pe acest dispozitiv, gratuit) sau să o deseneze ca SVG.',
  'img.deviceNote':
    'Imaginile le face {model} pe acest dispozitiv: descrierea nu este trimisă nicăieri și este gratuit. O imagine are 384 × 384 pixeli și durează câteva minute; chatul arată cât s-a făcut, cu Oprește.',
  'img.deviceNoteCpu':
    'Imaginile le face {model} pe acest dispozitiv: descrierea nu este trimisă nicăieri și este gratuit. O imagine are 512 × 512 pixeli și durează câteva minute; chatul arată cât s-a făcut, cu Oprește.',
  'img.deviceNote512':
    'Imaginile le face {model} pe acest dispozitiv: descrierea nu este trimisă nicăieri și este gratuit. O imagine are 512 × 512 pixeli și durează câteva minute; chatul arată cât s-a făcut, cu Oprește.',
  'img.deviceNote1024':
    'Imaginile le face {model} pe acest dispozitiv: descrierea nu este trimisă nicăieri și este gratuit. O imagine are 1024 × 1024 pixeli și durează câteva minute; chatul arată cât s-a făcut, cu Oprește.',
  'img.deviceOffer':
    'Imaginile se pot face și pe acest dispozitiv, fără furnizor și fără să se trimită ceva: descărcați {model} ({size}) mai jos, apoi alegeți „{option}” mai sus. Rulează pe cipul grafic și durează câteva minute pe imagine.',
  'img.deviceModel': 'Model pe acest dispozitiv',
  'img.deviceOfferCpu':
    'Imaginile se pot face și pe acest dispozitiv, fără furnizor și fără să se trimită ceva: descărcați {model} ({size}) mai jos, apoi alegeți „{option}” mai sus. Rulează pe procesor și durează câteva minute pe imagine.',
  'img.deviceAbsent':
    'Imaginile trebuie făcute pe acest dispozitiv, dar {model} nu este aici - șters, curățat de browser sau acesta este alt dispozitiv. Descărcați-l mai jos sau alegeți un furnizor: până atunci nu se fac imagini.',
  'img.deviceMaking': 'Imaginea se face pe acest dispozitiv: {percent}%',
  'img.deviceLoading': 'Se încarcă {model} pe acest dispozitiv…',
  'img.references':
    'Pentru o imagine cu dumneavoastră sau cu ceva ce arătați (o fotografie atașată, o imagine din fișierele dumneavoastră), asistentul trimite acea imagine la {provider} împreună cu descrierea, ca rezultatul să semene cu ea.',
  'img.noReferences':
    'Acest model de imagini lucrează doar cu cuvinte: nu poate folosi o fotografie atașată, așa că o imagine cu dumneavoastră nu vă va semăna.',
  'img.refused': 'Imaginea nu a fost creată. {reason}',
  'search.title': 'Căutare pe web',
  'search.lead':
    'Asistentul poate căuta pe web când o întrebare are nevoie de informații actuale. Rezultatele apar sub pasul lui, iar răspunsul le citează; un rezultat se deschide într-o filă nouă. Aplicația însăși nu descarcă nicio pagină.',
  'search.on': 'Caută pe web',
  'search.model': 'Modelul care caută',
  'search.noModel': 'Această cheie {provider} nu are niciun model care poate căuta.',
  'search.sends':
    'O căutare trimite la {provider} doar interogarea scrisă de asistent - niciodată conversația sau fișierele dumneavoastră - cu cheia dumneavoastră {provider}.',
  'search.costGoogle':
    'Fiecare căutare este un apel scurt către Gemini cu Google Search. Nivelul gratuit Google permite aproximativ 20 de căutări pe zi pentru fiecare model și cheie; unele modele, și conturile mai noi, nu au căutări gratuite.',
  'search.costAnthropic':
    'Anthropic taxează 10 USD pentru 1.000 de căutări. Un administrator al contului poate dezactiva căutarea pe web.',
  'search.costOpenai':
    'OpenAI taxează 10 USD pentru 1.000 de căutări cu un model de raționament, 25 USD fără.',
  'search.costOpenrouter':
    'OpenRouter scade fiecare căutare din creditele dumneavoastră (circa 0,007 USD cu căutarea Exa), și cu un model gratuit.',
  'search.costKimi': 'Moonshot AI taxează 0,005 USD pe căutare.',
  'search.costQwen':
    'Model Studio taxează fiecare căutare: 10 USD pentru 1.000 în Singapore, circa 0,57 USD pentru 1.000 în Beijing.',
  'search.tokens':
    'Tokenii modelului de căutare se adaugă; ei intră în consumul răspunsului, taxele pe căutare nu.',
  'search.failed': 'Căutarea pe web nu a rulat ({model}). {reason} Răspunsul a continuat fără ea.',
  'search.quota':
    'Cota de căutare a acestui model cu această cheie s-a epuizat deocamdată ({status}) sau planul cheii nu are niciuna.',
  'search.notOffered':
    'Acest model nu este disponibil pentru această cheie ({status}): alegeți alt model pentru căutare.',
  'search.disabled':
    'Căutarea pe web este dezactivată pentru acest cont; administratorul lui o poate activa.',
  'search.action': 'Setările căutării pe web',
  'voice.title': 'Voce',
  'voice.lead': 'Vorbiți în loc să tastați și ascultați răspunsurile.',
  'voice.stt': 'Vorbire în text',
  'voice.sttNone':
    'Niciunul dintre furnizorii dvs. nu transformă aici vorbirea în text (Google, OpenAI, OpenRouter și Cloudflare AI Gateway o fac).',
  'voice.sttModel': 'Model vorbire în text',
  'voice.sttSound':
    'Sunetul ajunge la {provider} cu cheia dvs., doar când folosiți microfonul sau atașați o înregistrare. Ce aude microfonul nu este păstrat pe acest dispozitiv.',
  'voice.sttCostOpenai': 'OpenAI taxează pe minut de audio: circa $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google taxează audioul ca tokeni de intrare ai modelului (circa 25 pe secundă); o cheie gratuită are o limită zilnică.',
  'voice.sttCostOpenrouter':
    'Pe acest dispozitiv înregistrarea devine un fișier WAV; OpenRouter o transmite furnizorului modelului ales, căruia i se cere să scrie doar ce s-a spus. Se facturează ca intrare audio a acelui model, la prețurile pe care OpenRouter le indică pentru el.',
  'voice.dictation': 'Dictare: microfonul din caseta de mesaj',
  'voice.engine': 'Recunoscut de',
  'voice.engineProvider': '{provider}, cu cheia dvs.',
  'voice.engineGateway': 'Cloudflare AI Gateway al dvs.',
  'voice.engineBrowser': 'Serviciul de voce al browserului',
  'voice.engineBrowserNote':
    'Cu serviciul browserului, vocea dvs. merge la producătorul browserului – Google în Chrome, Apple în Safari –, nu la un furnizor pe care l-ați conectat.',
  'voice.readTitle': 'Citire cu voce tare',
  'voice.read': 'Un buton Ascultă la fiecare răspuns',
  'voice.readBy': 'Citit de',
  'voice.readDevice': 'Vocile acestui dispozitiv (gratuit)',
  'voice.readDeviceNote':
    'Majoritatea vocilor browserului sunt pe acest dispozitiv și merg offline; o voce online (marcată) trimite textul producătorului browserului.',
  'voice.online': 'online',
  'voice.readProvider': 'O voce {provider}',
  'voice.readClone': 'Vocea dvs. pe acest dispozitiv',
  'voice.readModel': 'Un model de voce pe acest dispozitiv',
  'voice.cloneNote':
    '{voice} citește în engleză pe acest dispozitiv: nu se trimite nimic. Celelalte limbi sunt citite de vocea dispozitivului, mai jos. Prima bucată durează puțin.',
  'voice.modelNote':
    '{model} citește pe acest dispozitiv cu vocea aleasă: nu se trimite nimic și e gratuit. O limbă pe care nu o are e citită de vocea dispozitivului de mai jos. Prima bucată durează puțin.',
  'voice.cloneOther':
    'Vocea dvs. pe acest dispozitiv vorbește doar engleză: asta a fost citit de vocea dispozitivului.',
  'voice.modelOther': '{model} nu vorbește această limbă: a citit-o vocea dispozitivului.',
  'voice.readSends':
    'Textul răspunsului merge la {provider} cu cheia dvs. de fiecare dată când apăsați Ascultă.',
  'voice.readSendsServer':
    'Textul răspunsului merge la serverul dvs., {provider}, de fiecare dată când apăsați Ascultă.',
  'voice.readSendsGateway':
    'Textul răspunsului trece prin Cloudflare AI Gateway al dvs. de fiecare dată când apăsați Ascultă.',
  'voice.sttSoundGateway':
    'Sunetul trece prin Cloudflare AI Gateway al dvs., doar când folosiți microfonul sau atașați o înregistrare. Ce aude microfonul nu este păstrat pe acest dispozitiv.',
  'voice.sttCostCloudflare':
    'Workers AI taxează la minutul de audio: circa $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI taxează după textul citit: $0.015 (aura-1) sau $0.030 (aura-2) la o mie de caractere.',
  'voice.ttsModel': 'Model text în vorbire',
  'voice.ttsCostOpenai':
    'OpenAI taxează textul citit: circa $0.015 pe minut (gpt-4o-mini-tts), $15 pe milion de caractere (tts-1).',
  'voice.ttsCostGoogle':
    'Google taxează vorbirea ca tokeni de ieșire ai modelului; o cheie gratuită are o limită zilnică.',
  'voice.voice': 'Voce',
  'voice.voiceDefault': 'vocea implicită a browserului',
  'voice.noDeviceVoice':
    'Acest browser nu are voce pentru această limbă: răspunsurile sunt citite cu vocea sa implicită.',
  'voice.cannotRead':
    'Acest browser nu poate citi cu voce tare. Alegeți vocea unui furnizor sau alt browser.',
  'voice.failed': 'Vorbirea în text nu a mers: {reason}',
  'voice.ttsCostLocal': 'Gratuit: citește propriul tău server.',
  'voice.readFallback':
    'Serverul tău nu a răspuns, așa că acest răspuns e citit cu vocea acestui dispozitiv.',
  'voice.readReplaced':
    '{provider} nu are acum o voce disponibilă, așa că acest răspuns e citit cu altă voce.',
  'voice.readFailed': 'Citirea cu voce tare nu a mers: {reason}',
  'voice.notTranscript':
    'Modelul nu a răspuns cu o transcriere a ce s-a spus: alegeți alt model de vorbire în text în Setări → Voce.',
  'voice.unreadable': 'Acest browser nu a putut citi înregistrarea.',
  'voice.tooLong': 'Înregistrarea depășește 5 minute.',
  'voice.pendingStt':
    'Transcrierea vocii folosește {model}, care nu este încă pe acest dispozitiv: dictarea și modul „Pe rând” sunt oprite până când îl descărcați.',
  'voice.pendingRead':
    'Citirea cu voce tare folosește {model}, care nu este încă pe acest dispozitiv: până când îl descărcați, citesc vocile dispozitivului.',
  'voice.pendingSetup':
    '{model}, ales în Setări → Voce, nu poate rula pe acest dispozitiv: alegeți acolo alt model.',
  'voice.pendingAction': 'Setări voce',
  'talk.title': 'Conversație',
  'talk.lead':
    'Vorbiți cu mâinile libere: asistentul ascultă, răspunde cu voce tare și ascultă din nou. Ce se spune rămâne în chat ca text. Sunetul nu este păstrat.',
  'talk.on': 'Conversație vocală',
  'talk.way': 'Cum vorbiți',
  'talk.wayLive': 'Streaming Google AI',
  'talk.wayChain': 'Recunoaștere și citire cu voce tare',
  'talk.price': 'Circa {price} pe minut',
  'talk.priceUnder': 'Sub {price} pe minut',
  'talk.soundLive':
    'Sunetul este transmis către Google AI cu cheia dumneavoastră, iar Google răspunde cu voce tare.',
  'talk.soundSent':
    'Sunetul este trimis către {provider} cu cheia dumneavoastră, pentru a fi transcris.',
  'talk.soundServer':
    'Sunetul este trimis către serverul dumneavoastră, {provider}, pentru a fi transcris.',
  'talk.soundGateway':
    'Sunetul trece prin Cloudflare AI Gateway al dumneavoastră pentru a fi transcris.',
  'talk.soundHere':
    'Vorbirea este recunoscută pe acest dispozitiv, iar sunetul ei nu este trimis nicăieri.',
  'talk.readBy': '{provider} citește răspunsurile cu voce tare și primește textul lor.',
  'talk.readBrowser': 'Vocile browserului citesc răspunsurile.',
  'talk.readHere': 'Un model vocal de pe acest dispozitiv citește răspunsurile.',
  'talk.none':
    'Ca să vorbiți aici, conectați Google AI sau un furnizor care recunoaște vorbirea, ori descărcați un model vocal.',
  'talk.name': 'Numele asistentului',
  'talk.nameHint': 'Îi puteți spune pe nume. Gol: fără nume.',
  'talk.silence': 'Încheie după o liniște de',
  'talk.max': 'Durata maximă a conversației',
  'talk.minutes': '{count} min',
  'talk.strict': 'La un „da” rostit e nevoie de un număr',
  'talk.strictHint':
    'Într-o conversație spuneți „da” și numărul pe care îl auziți; pe rând, doar un buton o permite.',
  'talk.needsPress': 'Aceasta o permite doar un buton: un „da” rostit nu ajunge.',
  'talk.bargeIn': 'Întrerupe citirea cu vocea',
  'talk.bargeInOff': 'Dezactivat',
  'talk.bargeInOffHint':
    'Microfonul este închis cât timp se citește un răspuns. Butonul de oprire încheie citirea.',
  'talk.bargeInAuto': 'Inteligent',
  'talk.bargeInAutoHint':
    'Continuați să vorbiți una-două secunde ca să opriți citirea și vorbiți când aplicația ascultă din nou: ce spuneți peste citire nu se trimite. Un singur cuvânt scurt poate să nu ajungă, iar o voce abia mai puternică decât difuzorul poate să nu o oprească deloc. Cu unele voci, precum cele ale dispozitivului, nu poate deosebi vocea dumneavoastră de citire: atunci microfonul rămâne închis. Când sunetul citirii se întoarce cu mare întârziere, ca la multe difuzoare Bluetooth, vocea nu o oprește: folosiți butonul de oprire.',
  'talk.bargeInAlways': 'Mereu',
  'talk.bargeInAlwaysHint': 'Cu căști. Pe difuzor, asistentul se aude pe sine.',
  'talk.tasks': 'Mai multe lucruri deodată',
  'talk.tasksHint':
    'Până la 3 sarcini lucrează în fundal în timp ce vorbiți. Fiecare întreabă înainte de a schimba ceva și puteți întreba cum merge sau o puteți opri. Dezactivat: câte un lucru pe rând.',
  'talk.tasksHintOne':
    'Sarcinile lucrează în fundal în timp ce vorbiți, pe rând: celelalte își așteaptă rândul. Fiecare întreabă înainte de a schimba ceva și puteți întreba cum merge sau o puteți opri.',
  'talk.taskTokens': 'Bugetul de tokeni al sarcinilor',
  'talk.taskTokensHint':
    'Pentru toate sarcinile unei conversații la un loc. Când se termină, sunteți întrebat dacă să continue.',
  'talk.tokens': '{tokens} tokeni',
  'talk.tokensNone': 'Fără limită',
  'talk.autopilot': 'Pilot automat în conversații',
  'talk.autopilotHint':
    'Acțiunile rulează fără întrebări, inclusiv cele ireversibile. Avertismentul apare o singură dată.',
  'talk.consentTitle': 'Trimiteți sunetul către {provider}?',
  'talk.consentKept': 'Sunetul nu este păstrat. Ce s-a spus devine mesaje obișnuite ale chatului.',
  'talk.consentAllow': 'Permite și începe',
  'talk.autoTitle': 'Rulează pe pilot automat',
  'talk.autoSoon': 'Rulează după anunț, dacă nu vorbiți. Spuneți „{stop}” ca să anulați.',
  'talk.autoIn': 'Rulează în {seconds} s, dacă nu vorbiți. Spuneți „{stop}” ca să anulați.',
  'talk.stop': 'Stop',
  'talk.errorKey': 'Cheia {provider} lipsește sau a fost refuzată. Verificați-o la „Furnizori”.',
  'talk.errorOffline': 'Sunteți offline. O conversație are nevoie de conexiune.',
  'talk.errorStart': 'Conversația nu a putut începe.',
  'talk.modes':
    'Fiecare mod vocal se pornește cu butonul lui de sub câmpul de mesaj. Aici se vede pe ce rulează fiecare.',
  'talk.change': 'Modificați',
  'set.title': 'Setări',
  'set.back': 'Înapoi la conversație',
  'set.closeConfirm': 'Închideți fără a salva? Ce ați scris în formular se va pierde.',
  'set.language': 'Limbă',
  'set.languageAuto': 'Automat: {language}',
  'set.appearance': 'Aspect',
  'set.appearanceStandard': 'Standard',
  'set.appearanceGlass': 'Sticlă',
  'set.appearancePaper': 'Hârtie',
  'set.appearanceContrast': 'Contrast ridicat',
  'set.appearanceNote':
    'Sticla devine opacă de la sine când dispozitivul cere mai puțină transparență sau mai mult contrast.',
  'set.providers': 'Furnizori',
  'set.operator': 'Răspunde în conversație',
  'set.useForChat': 'Folosiți în conversație',
  'set.connected': 'Conectat',
  'set.connect': 'Conectați',
  'set.recheck': 'Verificați cheia',
  'set.replaceKey': 'Înlocuiți cheia',
  'set.keyOk': 'Cheia funcționează.',
  'set.remove': 'Eliminați cheia',
  'set.removeConfirm': 'Eliminați cheia pentru {provider} de pe acest dispozitiv?',
  'set.models': 'Modele',
  'set.subagents': 'Agenți ajutători',
  'set.subagentsLead':
    'Asistentul poate porni ajutoare pentru părți ale unei sarcini. Ele rulează pe aceleași modele, consumă bugetul acestei conversații și cer permisiunea înainte de modificări, la fel ca asistentul.',
  'set.tools': 'Instrumente',
  'set.toolsLead': 'Ce poate face asistentul singur. Ce opriți nu mai primește.',
  'set.runJs': 'Rulare JavaScript',
  'set.runJsLead':
    'Calcule exacte, date calendaristice și prelucrare de date. Fără acces la rețea.',
  'set.runSql': 'Tabele SQL',
  'set.runSqlLead':
    'O bază de date în memorie pentru totaluri, grupări și clasamente. Ține o sarcină.',
  'set.workspace': 'Fișiere',
  'set.workspaceLead':
    'Asistentul citește fișierele dumneavoastră și salvează altele noi. Rămân pe acest dispozitiv. Oprirea nu șterge nimic.',
  'set.webFetch': 'Citirea site-urilor',
  'set.webFetchLead': 'Asistentul deschide pagini și le citește.',
  'set.hosts': 'Adresa site-ului',
  'set.hostsNote':
    '{wildcard} include subdomeniile. Dintr-un browser pot fi citite doar site-urile care permit asta.',
  'set.hostsNoteAccess':
    '{wildcard} include subdomeniile. Pot fi citite doar site-urile care permit asta sau pe care ați permis extensia.',
  'set.hostsSecret': 'Pare o parolă sau o cheie.',
  'set.onlyAllowed': 'Doar cele permise',
  'set.anySite': 'Oricare',
  'set.anySiteWarn':
    'Asistentul poate citi atunci orice site public, iar o pagină poate conține text scris ca să îl dirijeze.',
  'set.hostBad': 'Introduceți adresa unui site, de exemplu en.wikipedia.org.',
  'set.hostDuplicate': '{host} este deja în listă.',
  'set.hostsFull': 'Lista este plină. Eliminați un site ca să adăugați altul.',
  'set.hostLast': 'Ultimul site rămâne în listă. Ca să nu fie citit niciunul, opriți citirea.',
  'set.hostsAsk':
    'Dacă e nevoie de un site care nu este în listă, asistentul întreabă în conversație.',
  'set.siteFromChat': 'adăugat din conversație',
  'set.keyAdd': 'Adăugați o cheie',
  'set.keyAddSite': 'Adăugați un site cu cheie',
  'set.keySites': 'Site-uri cu chei',
  'set.keyHeaders': 'Cheie adăugată: {names}',
  'set.keyMissing': 'Cheia lipsește',
  'set.keyWrites': 'Poate modifica date',
  'set.keyListed': 'Site-ul apare singur în lista celor permise.',
  'set.keyHow': 'Cum se trimite',
  'set.keyBearer': 'Token Bearer',
  'set.keyCustom': 'Antet propriu',
  'set.keyToken': 'Token',
  'set.keySaved': 'Salvat',
  'set.keyReplace': 'Ca să îl înlocuiți, scrieți unul nou.',
  'set.keyPrivate': 'Asistentul nu vede cheia. Se trimite numai la {host}.',
  'set.keyPrivateSite': 'Asistentul nu vede cheia. Se trimite numai la acest site.',
  'set.keyCors': 'Aici merg numai serviciile care acceptă cereri dintr-un browser.',
  'set.keyCorsAccess':
    'Pentru un serviciu care nu acceptă cereri dintr-un browser, deschideți site-ul lui într-o filă și permiteți acolo extensia.',
  'set.keyMoreHeader': 'Adăugați încă un antet',
  'set.keyRemoveHeader': 'Eliminați antetul',
  'set.keyWrite': 'Permiteți modificarea datelor',
  'set.keyWriteNote':
    'Altfel asistentul poate doar să citească. Modificările se confirmă după regulile obișnuite ale conversației.',
  'set.keyDeleteSite': 'Ștergeți site-ul',
  'set.keyDelete': 'Ștergeți cheia',
  'set.keyDeleteAsk': 'Ștergeți {host}? Se șterge și cheia.',
  'set.keyDeleteLast':
    '{host} este singurul site permis, așa că rămâne în listă. Se șterge numai cheia.',
  'set.keyBadHost': 'Scrieți o singură adresă exactă, de exemplu api.example.com, fără *.',
  'set.keyHasOne': '{host} are deja o cheie.',
  'set.keyTooMany': 'Cel mult {max} site-uri pot avea chei.',
  'set.keyNoToken': 'Scrieți tokenul.',
  'set.keyNoName': 'Scrieți numele antetului.',
  'set.keyBadName': '{name} nu este un nume de antet.',
  'set.keyRefusedName': 'Browserul nu permite setarea {name}.',
  'set.keyTwice': '{name} apare de două ori.',
  'set.keyNoValue': 'Scrieți valoarea antetului.',
  'set.keyBadValue': 'O valoare este un singur rând de litere latine, cifre și semne.',
  'set.keyManyHeaders': 'Cel mult {max} antete pentru un site.',
  'set.keyNotSaved': 'Cheia nu a putut fi salvată.',
  'chat.siteBlocked':
    '{host} nu a răspuns browserului. Aici merg numai serviciile care acceptă cereri dintr-un browser; se poate și ca site-ul să nu funcționeze.',
  'chat.siteBlockedAccess':
    '{host} nu a răspuns. Dacă nu acceptă cereri dintr-un browser, deschideți-l într-o filă și permiteți acolo extensia; se poate și ca site-ul să nu funcționeze.',
  'chat.siteBlockedWrite':
    'Modificarea s-ar putea să fi fost totuși făcută: verificați pe site înainte de a încerca din nou.',
  'set.siteListFull':
    'Lista de site-uri este plină, așa că {host} nu a fost salvat. Deocamdată asistentul îl poate citi, iar mai târziu va întreba din nou.',
  'set.siteNotSaved':
    '{host} nu a putut fi adăugat în lista de site-uri. Deocamdată asistentul îl poate citi, iar mai târziu va întreba din nou.',
  'set.ask': 'Întrebări pentru dumneavoastră',
  'set.askLead': 'Asistentul vă poate întreba când îi lipsește ceva.',
  'set.approvals': 'Aprobări',
  'set.approvalsLead':
    'Când să întrebe înaintea unei acțiuni. Același comutator este în conversație.',
  'set.data': 'Datele dumneavoastră',
  'set.dataText':
    'Cheile, conversațiile și setările rămân în acest browser. Mesajele ajung doar la furnizorii ale căror modele răspund în conversație, fiecare cu propria cheie.',
  'set.dataFiles':
    'Fișierele pe care le adăugați și cele scrise de asistent sunt păstrate tot în acest browser și sunt șterse împreună cu restul.',
  'set.deleteAll': 'Ștergeți tot de pe acest dispozitiv',
  'set.deleteAllText':
    'Elimină din acest browser cheile, conversațiile, listele de modele și setările dumneavoastră, precum și copia offline a aplicației. Furnizorii nu păstrează nimic din acestea.',
  'set.deleteAllConfirm':
    'Ștergeți cheile, conversațiile, listele de modele și setările de pe acest dispozitiv? Acțiunea nu poate fi anulată.',
  'legal.note': 'Gratuit și open source, furnizat ca atare, fără garanție.',
  'legal.terms': 'Condiții de utilizare',
  'legal.support': 'Susținerea proiectului',
  'set.deleteAllGo': 'Ștergeți tot',
  'set.deleteHeld':
    'Încă nu s-a șters totul: datele dvs. sunt încă folosite. Închideți celelalte file și ferestre ale aplicației, iar ștergerea se va încheia de la sine.',
  'bk.backUpFirst': 'Faceți întâi o copie',
  'bk.title': 'Copie de rezervă',
  'bk.lead':
    'Un singur fișier cu conversațiile, setările, modelele alese, abilitățile și serverele MCP – și, dacă doriți, fișierele și cheile dvs. Păstrați-l în afara acestui browser: în Fișiere, într-un cloud sau pe un computer.',
  'bk.ios':
    'Pe iPhone și iPad, fiecare copie a aplicației de pe ecranul principal are propriile chei, conversații și fișiere: o copie adăugată din nou pornește goală, iar eliminarea unei copii șterge ce conține. Ca să treceți la o copie nouă, faceți o copie de rezervă în cea veche și restaurați-o în cea nouă.',
  'bk.last': 'Ultima copie de rezervă: {date}',
  'bk.never': 'Ultima copie de rezervă: niciodată',
  'bk.backUp': 'Faceți o copie de rezervă',
  'bk.restore': 'Restaurați dintr-o copie de rezervă',
  'bk.start': 'Veniți de la altă copie a aplicației? Restaurați aici copia ei de rezervă.',
  'bk.includeFiles': 'Includeți fișierele',
  'bk.filesCount': 'Fișiere: {count}, {size}',
  'bk.passphraseTitle': 'Chei (opțional)',
  'bk.passphrase': 'Frază de acces',
  'bk.passphraseAgain': 'Fraza de acces din nou',
  'bk.passphraseHint':
    'Cel puțin {min} caractere. Câteva cuvinte fără legătură între ele se rețin ușor și se ghicesc greu.',
  'bk.strength.weak': 'Putere: slabă',
  'bk.strength.fair': 'Putere: medie',
  'bk.strength.strong': 'Putere: mare',
  'bk.noKeys':
    'Fără frază de acces, cheile nu sunt în această copie – după restaurare le veți introduce din nou.',
  'bk.withKeys':
    'Cheile dvs. și valorile anteturilor MCP intră în copie, criptate cu această frază de acces. Fără ea nimeni nu le poate citi, nici măcar această aplicație. Păstrați fraza de acces separat de fișier.',
  'bk.oauthNote':
    'Conectările la serverele MCP nu sunt niciodată într-o copie: după restaurare, conectați-vă din nou.',
  'bk.download': 'Descărcați copia de rezervă',
  'bk.saved': 'Salvată ca {name}. Păstrați-o în afara acestui browser.',
  'bk.err.short': 'Fraza de acces are mai puțin de {min} caractere.',
  'bk.err.mismatch': 'Cele două fraze de acces nu sunt la fel.',
  'bk.err.files':
    'Fișierele dvs. depășesc împreună {mb} MB: prea mult pentru o copie. Debifați „Includeți fișierele” sau ștergeți întâi câteva fișiere.',
  'bk.err.failed': 'Copia de rezervă nu a putut fi făcută. Nu s-a salvat nimic.',
  'bk.restoreLead':
    'Alegeți un fișier de copie de rezervă făcut de această aplicație. Nu se scrie nimic înainte să vedeți ce conține.',
  'bk.choose': 'Alegeți fișierul copiei',
  'bk.made': 'Făcută pe {date}.',
  'bk.part.chats': 'Conversații: {count}',
  'bk.part.settings': 'Setări (ale dvs. sunt înlocuite)',
  'bk.part.settingsOver': 'Setări (cele din copie le înlocuiesc pe ale dvs.)',
  'bk.part.models': 'Modele alese: {count}',
  'bk.part.skills': 'Abilități: {count}',
  'bk.part.mcp': 'Servere MCP: {count}',
  'bk.part.memory': 'Note: {count}',
  'bk.part.lessons': 'Lecții: {count}',
  'bk.part.bad': 'Această parte nu a trecut verificările și este lăsată deoparte.',
  'bk.replaceSkills': 'Înlocuiți abilitățile mele cu același nume: {names}',
  'bk.fl.lead': 'Făcută de aplicația Flutter. Ce nu are această aplicație rămâne pe dinafară:',
  'bk.fl.chatSource': 'Conversații cu un agent pe un server, revin ca conversații simple: {count}',
  'bk.fl.skillBuiltin': 'Abilități cu numele unei abilități integrate aici: {count}',
  'bk.fl.sse': 'Servere MCP pe vechiul protocol HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'Modelul de chat de pe acel dispozitiv: descărcați unul aici.',
  'bk.fl.backend': 'Serverul agentului: aici nu este un furnizor.',
  'bk.fl.look': 'Aspectul: această aplicație îl păstrează pe al ei.',
  'bk.fl.server': 'Adresa serverului dvs. revine doar împreună cu cheile.',
  'bk.fl.gateway': 'Adresa gateway-ului revine doar împreună cu cheile.',
  'bk.fl.settings':
    'Comutatoarele proprii ale aplicației Flutter, fereastra de context și rundele pe pas, vocea acelui dispozitiv și modelele tastate de mână.',
  'bk.fl.keysLeft': 'Chei fără furnizor aici, omise: {count}',
  'bk.unread': 'Omise, pentru că o restaurare nu le poate prelua: {count}',
  'bk.leftOut': 'Nu sunt în fișier, pentru că o restaurare nu le-ar prelua ({count}): {names}',
  'bk.merge':
    'Conversațiile și fișierele se adaugă lângă ale dvs. și nimic de-al dvs. nu este suprascris. O conversație care există în ambele rămâne în versiunea mai nouă.',
  'bk.keysInside': 'Cheile sunt în această copie, protejate de o frază de acces.',
  'bk.keysOutside': 'Cheile nu sunt în această copie – le veți introduce din nou.',
  'bk.keysPassphrase': 'Fraza de acces a copiei',
  'bk.restoreNow': 'Restaurați',
  'bk.restoreNoKeys': 'Restaurați fără chei',
  'bk.err.notBackup': 'Acest fișier nu este o copie de rezervă a acestei aplicații.',
  'bk.err.damaged':
    'Această copie este deteriorată sau a fost modificată și nu poate fi citită. Nu s-a restaurat nimic.',
  'bk.err.tooLarge':
    'Acest fișier este mai mare decât poate fi o copie de rezervă a acestei aplicații.',
  'bk.err.newer':
    'Această copie a fost făcută de o versiune mai nouă a aplicației. Reîncărcați aplicația ca să o actualizați, apoi încercați din nou.',
  'bk.err.needPassphrase': 'Introduceți fraza de acces a copiei sau restaurați fără chei.',
  'bk.err.passphrase':
    'Această frază de acces nu deschide cheile acestei copii. Nu s-a restaurat nimic.',
  'bk.err.write':
    'această parte nu a putut fi scrisă (este plină memoria?) și nu s-a păstrat nimic din ea.',
  'bk.done': 'Restaurat. Reporniți aplicația ca să vedeți tot.',
  'bk.res.chats':
    'Conversații: adăugate {added}, actualizate {updated}, lăsate așa cum erau {kept}.',
  'bk.res.files':
    'Fișiere: adăugate {added} (dintre ele {renamed} lângă un fișier cu același nume), existau deja {same}.',
  'bk.res.skills': 'Abilități: adăugate {added}, înlocuite {replaced}, ale dvs. păstrate {kept}.',
  'bk.res.mcp': 'Servere MCP: adăugate {added}, existau deja {kept}.',
  'bk.res.mcpAllow':
    'Serverele MCP restaurate aduc înapoi „Permite întotdeauna” pentru unele dintre instrumentele lor ({count}). Verificați-le în Setări, Servere MCP.',
  'bk.res.memory': 'Note: {added} adăugate, {kept} erau deja aici.',
  'bk.res.memoryFull': 'Notele sunt pline: {count} au rămas pe dinafară.',
  'bk.res.lessons': 'Lecții: {added} adăugate, {kept} erau deja aici.',
  'bk.res.lessonsFull': 'Lecțiile sunt pline: {count} au rămas pe dinafară.',
  'bk.res.models': 'Modele alese: restaurate.',
  'bk.res.settings': 'Setări: restaurate.',
  'bk.res.keys': 'Chei: restaurate {added}, păstrate {kept} (acest dispozitiv le are pe ale lui).',
  'bk.res.noKeys': 'Nu s-a restaurat nicio cheie: introduceți-le din nou în Setări, Furnizori.',
  'bk.res.signIn': 'Servere MCP cu conectare: conectați-vă din nou în Setări, Servere MCP.',
  'bk.res.noHeaders':
    'Serverele MCP ale căror valori de antet nu erau în copie nu se pot conecta: eliminați-le și adăugați-le din nou cu valorile lor.',
  'bk.restart': 'Reporniți aplicația',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplicație și date',
  'own.title': 'O voce a ta',
  'own.lead':
    'Răspunsurile pot fi citite cu o voce a ta: serverul tău ({server}) o face dintr-un clip scurt cu tine sau folosește o voce pe care o are deja. Clipul merge doar la acel server, la {url}, și nicăieri altundeva.',
  'own.needServer':
    'Conectează mai întâi „{server}” (Setări → Furnizori) ca să adaugi o voce a ta.',
  'own.how': 'Cum',
  'own.howVllm': 'Fă-o dintr-un clip (vLLM-Omni)',
  'own.howChatterbox': 'Fă-o dintr-un clip (Chatterbox TTS API)',
  'own.howNamed': 'O voce pe care serverul meu o are deja',
  'own.name': 'Numele vocii',
  'own.nameHint': 'Litere, cifre, spații, puncte, cratime sau liniuțe de subliniere; până la 40.',
  'own.errTaken': 'Ai deja o voce cu acest nume.',
  'own.consent': 'Folosește doar propria voce sau a cuiva care ți-a permis să o copiezi.',
  'own.chatHint': 'Sau în chat: atașează un fișier audio și cere „fă-mi vocea din asta”.',
  'own.madeRecord': 'Vocea {name} făcută din înregistrarea ta pe {server}.',
  'own.record': 'Înregistrează',
  'own.stop': 'Oprește',
  'own.pick': 'Alege un fișier audio',
  'own.clipHint': 'Până la {seconds} secunde, într-un loc liniștit; cel mult 10 MB.',
  'own.clipReady': 'Clipul e gata ({size}). Se trimite doar când faci vocea.',
  'own.keep': 'Păstrează clipul pe acest dispozitiv',
  'own.keepHint':
    'Oprit: clipul dispare după ce vocea e gata. Pornit: păstrat doar în acest browser (niciodată într-o copie de rezervă) și șters odată cu vocea.',
  'own.create': 'Fă vocea',
  'own.add': 'Adaugă vocea',
  'own.created': 'Vocea {name} e gata. Alege-o mai sus, la Voce.',
  'own.createdNotKept': 'Vocea {name} e gata, dar browserul nu a putut păstra clipul.',
  'own.failed': 'Vocea nu a fost făcută. {reason}',
  'own.errName':
    'Dă-i vocii un nume: litere, cifre, spații, puncte, cratime sau liniuțe de subliniere, până la 40.',
  'own.errClip': 'Înregistrează un clip sau alege un fișier audio de cel mult 10 MB.',
  'own.micRefused': 'Microfonul nu a fost permis.',
  'own.cloned': '{name} (clonată)',
  'own.onServer': '{name} (pe serverul tău)',
  'own.kept': 'clip păstrat aici',
  'own.deleteAsk':
    'Ștergi {name}? Clipul e șters aici, iar serverului tău i se cere să șteargă vocea.',
  'own.deleted': '{name} a fost ștearsă, aici și pe serverul tău.',
  'own.deletedNamed': '{name} a fost scoasă din listă; vocea rămâne pe serverul tău.',
  'own.deleteUnreached':
    '{name} a fost ștearsă aici, dar serverul tău nu a răspuns: vocea poate fi încă acolo.',
  'dv.title': 'Vocea dvs. pe acest dispozitiv',
  'dv.lead':
    'Faceți o voce din câteva secunde din propriul clip și ascultați răspunsurile cu ea - făcută aici, pe cipul grafic, de Chatterbox. Clipul rămâne pe acest dispozitiv și nu este trimis nicăieri. Doar engleză.',
  'dv.leadMany':
    'Faceți o voce din câteva secunde din propriul clip și ascultați răspunsurile cu ea - făcută aici, pe cipul grafic, de Chatterbox. Clipul rămâne pe acest dispozitiv și nu este trimis nicăieri.',
  'dv.model': 'Modelul care face vocea',
  'dv.clipReady': 'Clip gata ({size}). Rămâne pe acest dispozitiv.',
  'dv.created': 'Vocea {name} e gata. Alegeți „{option}” la Citire cu voce tare, mai sus.',
  'dv.notKept': 'Vocea nu a fost făcută: acest browser nu a putut păstra clipul.',
  'dv.deleted': '{name} și clipul său au fost șterse de pe acest dispozitiv.',
  'dv.deleteAsk': 'Ștergeți {name} și clipul său de pe acest dispozitiv?',
  'common.cancel': 'Anulează',
  'common.close': 'Închideți',
  'common.delete': 'Ștergeți',
  'common.dismiss': 'Închideți',
  'common.working': 'Lucrez…',
  'tune.title': 'Setări fine',
  'tune.openFor': 'Setări fine pentru {model}',
  'tune.lead':
    'Avansat. Aplicația setează singură toate acestea: schimbați un câmp doar dacă acest model nu merge bine. Fiecare câmp spune ce dă Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Salvează',
  'tune.reset': 'Revino la Auto',
  'tune.resetAll': 'Readu totul la Auto',
  'tune.errNumber': 'Scrieți un număr întreg.',
  'tune.errRange': 'Folosiți un număr de la {min} la {max}.',
  'tune.window': 'Fereastra de context (tokeni)',
  'tune.windowNote':
    'Cât citește modelul deodată. Conversația se potrivește la ea și se compactează înainte să se umple.',
  'tune.srcProvider': 'Auto: ~{tokens} (de la furnizor).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (presupusă: serverul nu indică niciuna). Introduceți fereastra cu care îl rulează serverul.',
  'tune.srcDevice': '{tokens} (pe acest dispozitiv: o stabilește modelul, nu aici).',
  'tune.windowClamped':
    'Furnizorul indică ~{tokens}: o fereastră mai mare ar fi refuzată, deci se folosește ~{tokens}.',
  'tune.thinking': 'Gândire',
  'tune.thinkingNote':
    'Tokenii de gândire se plătesc ca ieșire: un nivel mai înalt ajută la sarcini grele, costă mai mult și durează mai mult.',
  'tune.thinkAutoOn': 'Auto: acest model gândește implicit de la sine.',
  'tune.thinkAutoOff': 'Auto: nu se cere nimic; decide furnizorul.',
  'tune.optOff': 'Oprită',
  'tune.optLow': 'Scăzută',
  'tune.optMedium': 'Medie',
  'tune.optHigh': 'Ridicată',
  'tune.optBudget': 'Un buget de tokeni',
  'tune.budget': 'Buget de gândire (tokeni)',
  'tune.budgetNote':
    'Anthropic și Gemini acceptă un buget exact; ceilalți furnizori gândesc la Ridicată.',
  'tune.budgetTooBig':
    'Acest buget nu încape (trebuie să fie sub {tokens}): se folosește „{high}”.',
  'tune.cap': 'Limita de ieșire a unui apel (tokeni)',
  'tune.capNote': 'Cel mult cât poate scrie un apel. Un răspuns sau un fișier lung cere mai mult.',
  'tune.capAuto':
    'Auto: circa {answer} pentru un răspuns și {step} pentru un pas (o parte din fereastră).',
  'tune.capAutoThinks':
    'Auto: fără limită cât timp modelul gândește – se aplică limita furnizorului.',
  'tune.capClamped': 'Peste fereastră (~{tokens}): se folosește ~{tokens}.',
  'tune.tools': 'Apeluri de instrumente',
  'tune.toolsNote':
    'Native: apelurile de funcții proprii ale modelului. Prin instrucțiuni: JSON în text, pe care orice model îl poate scrie.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Avansat',
  'adv.lead':
    'Cum lucrează agentul la un răspuns. Auto este ce face aplicația singură; schimbați doar când e nevoie.',
  'adv.compaction': 'Compactează conversațiile lungi',
  'adv.compactionNote':
    'Înainte ca fereastra să se umple, partea anterioară e rezumată. Oprit: o conversație lungă se oprește când nu mai încape.',
  'adv.threshold': 'Compactează la (% din fereastră)',
  'adv.thresholdAuto':
    'Auto: {value}%. Mai jos compactează mai devreme, ceea ce costă un rezumat mai des.',
  'adv.summariser': 'Cine scrie rezumatele',
  'adv.summariserAuto': 'Auto: modelul care scrie răspunsurile ({model}).',
  'adv.loopNote':
    'Limitele unui răspuns. O rulare care atinge una se oprește la pasul următor și tot răspunde.',
  'adv.maxPlanSteps': 'Pași într-un plan',
  'adv.maxIterations': 'Pași executați per răspuns',
  'adv.maxRevisions': 'Revizii ale planului per răspuns',
  'adv.maxToolCalls': 'Apeluri de instrumente per răspuns',
  'adv.helpersPerRun': 'Alte modele întrebate per răspuns',
  'adv.stepTimeout': 'Limita de timp a unui pas (secunde)',
  'adv.maxTotalTokens': 'Buget de tokeni per răspuns',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'fără limită',
  'device.title': 'Modele pe acest dispozitiv',
  'device.lead':
    'Modele care rulează în acest browser, pe acest dispozitiv. Fiecare se descarcă o singură dată - de pe Hugging Face, iar codul modelelor de chat și de pe GitHub - și apoi funcționează și offline.',
  'device.chatNote':
    'Rulează pe cipul grafic al dispozitivului (WebGPU). Mai mic și mai lent decât modelele din cloud, cu o memorie scurtă a conversației. Doar chat - fără imagini, căutare pe web sau voce prin el.',
  'device.checking': 'Verificăm ce poate rula acest dispozitiv…',
  'device.noWebgpu':
    'Modelele care au nevoie de cipul grafic - modelele de chat și Whisper large v3 turbo - nu pot rula în acest browser: nu are WebGPU. Chrome și Edge recente, precum și Safari 26, îl au. Nu s-a descărcat nimic. Vorbirea în text și căutarea după sens, mai jos, funcționează și fără el.',
  'device.noAdapter':
    'Modelele care au nevoie de cipul grafic - modelele de chat și Whisper large v3 turbo - nu pot rula aici: acest browser are WebGPU, dar niciun cip grafic pe care să-l poată folosi (poate e dezactivat sau cipul nu e acceptat). Nu s-a descărcat nimic. Vorbirea în text și căutarea după sens, mai jos, funcționează și fără el.',
  'device.memoryUnknown':
    'Acest browser nu spune câtă memorie are dispozitivul, așa că sunt oferite doar modelele care au nevoie de cel mult {limit} de memorie grafică.',
  'device.size': 'Descărcare {size} · are nevoie de {memory} memorie grafică',
  'device.bits': 'versiune pe {bits} biți',
  'device.window1k': 'memorie scurtă: 1.024 de tokenuri',
  'device.math32': 'versiunea pentru cipuri grafice fără numere pe 16 biți',
  'device.noF16':
    'Nu pe acest dispozitiv: cipul său grafic nu are numerele pe 16 biți de care are nevoie această versiune.',
  'device.tooBig': 'Prea mare pentru memoria acestui dispozitiv.',
  'device.window': 'context de ~{window} tokeni pe acest dispozitiv',
  'device.windowTooSmall':
    'Nu pentru chat: fereastra sa de ~{window} tokeni este prea mică pentru instrucțiunile și instrumentele asistentului (are nevoie de {need}).',
  'device.windowMemory':
    'Nu pentru chat pe acest dispozitiv: memoria sa grafică încape pentru acest model doar o fereastră de ~{window} tokeni, iar asistentul are nevoie de {need}.',
  'device.unknownRow':
    'Nu este oferit aici: browserul nu spune dacă dispozitivul are memorie suficientă pentru el.',
  'device.showAll': 'Arată toate modelele',
  'device.download': 'Descarcă',
  'device.resume': 'Continuă descărcarea',
  'device.downloaded': 'Pe dispozitiv',
  'device.partial': 'Descărcat parțial',
  'device.progress': 'Se descarcă și pornește: {percent}%',
  'device.stop': 'Oprește descărcarea',
  'device.stopped': 'Oprit. Ce s-a descărcat rămâne pe dispozitiv: continuarea aduce doar restul.',
  'device.failed': 'Modelul nu a putut porni pe acest dispozitiv.',
  'device.failedNetwork':
    'Descărcarea s-a întrerupt (conexiunea sau serverul). Ce s-a descărcat se păstrează: continuarea aduce doar restul.',
  'device.failedGpu':
    'Cipul grafic al acestui dispozitiv nu a putut rula modelul (prea puțină memorie sau nesuportat). Încearcă unul mai mic.',
  'device.ready': '{model} e gata: răspunde pe acest dispozitiv.',
  'device.kept': 'Acest browser păstrează modelul până îl ștergi.',
  'device.mayEvict':
    'Browserul nu a promis că îl păstrează: când dispozitivul rămâne fără spațiu, poate șterge modelul - atunci descarcă-l din nou aici.',
  'device.continue': 'Continuă',
  'device.delete': 'Șterge modelul',
  'device.deleteConfirm':
    'Ștergi {model} de pe acest dispozitiv? O nouă descărcare aduce totul din nou.',
  'device.consentTitle': 'Descarci {model}?',
  'device.consentText':
    'Aproximativ {size} vor fi descărcați de la {hosts} (fișierele modelului și biblioteca lui) și păstrați pe acest dispozitiv, în acest browser - pe o conexiune cu trafic limitat consumă date. Apoi acest model răspunde pe dispozitiv: ce îi scrii nu se trimite nicăieri. Aplicația trimite în continuare ce ai activat - modele ale altor furnizori, serverele tale MCP, căutarea pe web. Poți șterge modelul aici oricând.',
  'device.consentRuntime':
    'Aplicația păstrează pe acest dispozitiv și motorul său de chat ({size}), ca modelul să meargă în continuare offline după actualizarea aplicației. Se șterge odată cu ultimul model.',
  'device.consentLicence': 'Descărcându-l, accepți licența modelului:',
  'device.licenceLabel': 'Licența lui:',
  'device.nonCommercial': 'Nu pentru uz comercial: licența lui permite doar cercetare și evaluare.',
  'device.commercialLimited':
    'Uz comercial doar pentru organizații cu venituri anuale sub 10 milioane de dolari (conform licenței lui).',
  'device.licenceOnCard': 'citește-o pe fișa modelului',
  'device.consentOk': 'Descarcă {size}',
  'device.remove': 'Elimină, cu modelele',
  'device.removeConfirm':
    'Elimini „Chat pe acest dispozitiv” și ștergi toate modelele descărcate pe acest dispozitiv?',
  'mem.title': 'Memorie',
  'mem.lead':
    'Memoria proprie a asistentului, păstrată pe acest dispozitiv. Asistentul o scrie singur: note despre ce va ajuta într-o conversație ulterioară – proiectele tale, deciziile luate, ce preferi – și lecții despre cum se fac lucrurile aici. Notele merg cu fiecare cerere la modelul care răspunde; o lecție doar când asistentul o alege (până atunci, numele ei și când se aplică). Fiecare schimbare apare în conversație cu „Anulează”, iar aici poți corecta sau șterge orice.',
  'mem.on': 'Ține minte de la o conversație la alta',
  'mem.off':
    'Dezactivat: asistentul nu își citește notele și lecțiile și nu scrie altele noi. Ce e păstrat rămâne până îl ștergi.',
  'mem.notesTitle': 'Ce ține minte asistentul',
  'mem.notesLead':
    'Note pe care le-a luat în conversațiile tale: proiectele tale, decizii, preferințe. Merg la model cu fiecare cerere.',
  'mem.addOpen': 'Spune-i asistentului să țină minte ceva',
  'mem.addLabel': 'Ce să țină minte?',
  'mem.add': 'Adaugă',
  'mem.addHint':
    'O notă scurtă, de exemplu „Folosesc sistemul metric” sau „Proiectul grădinii e gata în mai”. Până la {max} caractere.',
  'mem.count': 'Note: {count} din {max}',
  'mem.none':
    'Încă nu sunt note. Asistentul scrie una când ceva va ajuta într-o conversație ulterioară.',
  'mem.byYou': 'Spus de tine · {date}',
  'mem.byAssistant': 'Notat de asistent · {date}',
  'mem.edit': 'Editează',
  'mem.editLabel': 'Nota',
  'mem.save': 'Salvează',
  'mem.lessonsTitle': 'Ce a învățat',
  'mem.lessonsLead':
    'Lecții pe care și le-a scris singur: cum se face aici un fel de sarcină, ce a mers. Modelul vede numele fiecărei lecții și când se aplică; asistentul citește o lecție când o alege.',
  'mem.lessonsCount': 'Lecții: {count} din {max}',
  'mem.lessonsNone': 'Încă nu sunt lecții. Asistentul scrie una când descoperă cum se face ceva.',
  'mem.lessonBy': 'Scrisă de asistent · {date}',
  'mem.lessonRevised': 'Rescrisă, versiunea {revision} · {date}',
  'mem.lessonFrom': 'Surse: {sources}',
  'mem.lessonSaved': 'Învățat',
  'mem.lessonUpdated': 'Lecție actualizată',
  'mem.lessonForgotten': 'Lecție uitată',
  'mem.forgetAll': 'Uită tot',
  'mem.forgetAllConfirm':
    'Uiți toate notele și toate lecțiile asistentului? Acțiunea nu poate fi anulată.',
  'mem.data':
    'Notele și lecțiile fac parte din copia de rezervă ca date, ca și conversațiile tale: nu sunt sub fraza de acces. „Ștergeți tot de pe acest dispozitiv” le șterge și pe ele.',
  'mem.err.empty': 'Scrie mai întâi nota.',
  'mem.err.long': 'O notă poate avea până la {max} caractere. Împarte-o în note mai scurte.',
  'mem.err.secret': 'Pare o parolă sau o cheie. Memoria nu păstrează niciodată așa ceva.',
  'mem.err.card': 'Pare un număr de card. Memoria nu păstrează niciodată așa ceva.',
  'mem.err.duplicate': 'Asta este deja ținut minte.',
  'mem.err.full': 'Notele sunt pline. Șterge una ca să faci loc.',
  'mem.err.missing': 'Această notă nu mai este în memorie.',
  'mem.err.failed': 'Nu s-a putut salva. Încearcă din nou.',
  'mem.err.forget': 'Nu s-a putut șterge. Încearcă din nou.',
  'mem.err.lessonsFull': 'Lecțiile sunt pline. Șterge una ca să faci loc.',
  'mem.err.lessonChanged': 'Această lecție s-a schimbat între timp: nu s-a anulat nimic.',
  'ks.title': 'Indexul memoriei: fișierele și conversațiile tale',
  'ks.lead':
    'Asistentul poate găsi lucruri în fișierele text din spațiul tău de lucru (notițe, Markdown, CSV, JSON, HTML), în textul PDF-urilor atașate și în conversațiile tale anterioare, fără să-i spui unde sunt. Indexul în care caută stă doar pe acest dispozitiv și nu costă nimic: la modelul care răspunde ajunge doar ce găsește căutarea, ca restul conversației. Fișierele de peste {max} MB sunt lăsate deoparte.',
  'ks.scans':
    'Un PDF scanat nu are text, deci nu este în această căutare: asistentul îi citește paginile ca imagini în chatul în care l-ați atașat.',
  'ks.on': 'Caută în fișierele și conversațiile mele',
  'ks.off':
    'Dezactivat: asistentul nu poate căuta în fișierele și conversațiile tale, iar indexul este șters de pe acest dispozitiv. Activează-l ca să fie construit din nou.',
  'ks.semTitle': 'Căutare după sens',
  'ks.semLead':
    'Găsește și ce vreți să spuneți, nu doar cuvintele tastate: „factura de la instalator” poate găsi o notă despre „plata pentru repararea țevii”. Are nevoie de un furnizor conectat care face embeddinguri sau de un model descărcat pe acest dispozitiv și este oprită până o porniți.',
  'ks.semOn': 'Căutare după sens',
  'ks.semNoProvider':
    'Niciunul dintre furnizorii conectați nu face embeddinguri aici (Google, OpenAI, OpenRouter și Qwen fac). Conectați unul dintre ei ca să o porniți; căutarea după cuvinte merge ca înainte.',
  'ks.semModel': 'Model de embeddinguri',
  'ks.semNoModel': '{provider} nu listează niciun model de embeddinguri pentru această cheie.',
  'ks.semNoAuto':
    'Aici niciun model de la {provider} nu este ales automat (ar fi ales doar unul plătit, făcut pentru multe limbi, cu loc pentru o parte lungă): alegeți unul ca să o porniți.',
  'ks.semUnread':
    'Modelele de embeddinguri de la {provider} nu au putut fi citite acum: nu se trimite nimic până nu sunt citite. Căutarea după cuvinte merge ca înainte.',
  'ks.semOffProvider':
    'Căutarea după sens s-a oprit singură: {provider}, care făcea vectorii, nu mai este conectat sau nu-i mai poate face. Nu s-a trimis nimic altui furnizor, iar vectorii au fost șterși. Porniți-o din nou ca să alegeți cine îi face.',
  'ks.semOffModel':
    'Căutarea după sens s-a oprit singură: {model} nu mai este în lista de modele a {provider}. Nu s-a trimis nimic altui model, iar vectorii au fost șterși. Porniți-o din nou ca să alegeți un model.',
  'ks.semOffUnsaved':
    'Căutarea după sens s-a oprit singură: nu era salvat niciun furnizor care să facă vectorii. Nu s-a trimis nimic altui furnizor, iar vectorii au fost șterși. Porniți-o din nou ca să alegeți cine îi face.',
  'ks.semOffDevice':
    'Căutarea după sens s-a oprit singură: modelul ei nu e pe acest dispozitiv - a fost șters, browserul l-a eliminat sau acesta e alt dispozitiv (o copie de siguranță nu îl conține). Nu s-a trimis nimic niciunui furnizor, iar vectorii au fost șterși. Descarcă modelul din nou ca s-o pornești.',
  'od.title': 'Pe acest dispozitiv',
  'pick.model': 'Model',
  'pick.choose': 'Alegeți un model…',
  'pick.checking': 'Se verifică…',
  'pick.downloaded': 'Descărcat',
  'pick.download': 'Descărcați · {size}',
  'pick.downloading': 'Se descarcă {percent}%',
  'pick.needsDownload': 'Trebuie descărcat · {size}',
  'pick.unavailable': 'Indisponibil pe acest dispozitiv: {reason}',
  'pick.why.noWebgpu': 'fără WebGPU',
  'pick.why.noF16': 'fără shader-f16',
  'pick.why.memory': 'prea puțină memorie',
  'pick.why.memoryUnknown': 'browserul nu își indică memoria',
  'pick.why.unsupported': 'acest browser nu îl poate rula',
  'pick.why.notChat': 'nu e potrivit pentru chat',
  'pick.redownload': 'Descărcați din nou · {size}',
  'pick.needsNote':
    '{model} nu mai este pe acest dispozitiv (șters sau curățat de browser). Nu se folosește altceva în locul lui: descărcați-l din nou sau alegeți altul.',
  'pick.manage': 'Gestionați descărcările',
  'pick.keep': 'Păstrați alegerea actuală',
  'pick.deviceLead':
    'Modelele de pe acest dispozitiv sunt gratuite, iar ce prelucrează rămâne aici. Un model încă nedescărcat își arată mai întâi dimensiunea, licența și sursa și este ales după ce se termină descărcarea.',
  'od.unsupported': 'Acest browser nu poate rula modele pe dispozitiv.',
  'od.tooBig':
    'Acest model este prea mare pentru acest dispozitiv: browserul ar închide fila în timp ce rulează. Alegeți unul mai mic sau un furnizor.',
  'od.downloading': 'Se descarcă: {loaded} din {total}',
  'od.stop': 'Oprește',
  'od.ready': 'Descărcat: {size} pe acest dispozitiv.',
  'od.delete': 'Șterge modelul descărcat',
  'od.stopped': 'Oprit. Fișierele sosite întregi rămân: o nouă descărcare continuă de acolo.',
  'od.failed': 'Descărcarea nu s-a terminat. Nu se păstrează nimic deteriorat - încercați din nou.',
  'od.consentAsk': 'Descărcați {model} pe acest dispozitiv?',
  'od.consentWhat':
    '{size} de la Hugging Face (huggingface.co), păstrați în acest browser pe acest dispozitiv. Rulează aici: înregistrările tale și textul fișierelor și conversațiilor tale nu sunt trimise nicăieri pentru el. Ce produce merge mai departe ca orice scrii: o transcriere în mesajul tău, pasajele găsite de o căutare către modelul conversației. Mediul său de execuție ({runtime}) vine de pe acest site.',
  'od.consentImages':
    '{size} de la Hugging Face (huggingface.co), păstrat în acest browser pe acest dispozitiv. Rulează aici, pe cipul grafic: descrierile imaginilor dvs. nu sunt trimise nicăieri și este gratuit. Face o imagine pătrată de 384 × 384 pixeli în câteva minute. Mediul său de rulare ({runtime}) vine de pe acest site. Imaginea făcută merge mai departe ca orice imagine: la modelul chatului, dacă acesta citește imagini.',
  'od.consentImagesCpu':
    '{size} de la Hugging Face (huggingface.co), păstrat în acest browser pe acest dispozitiv. Rulează aici, pe procesor: descrierile imaginilor dvs. nu sunt trimise nicăieri și este gratuit. Face o imagine pătrată de 512 × 512 pixeli în câteva minute. Mediul său de rulare ({runtime}) vine de pe acest site. Imaginea făcută merge mai departe ca orice imagine: la modelul chatului, dacă acesta citește imagini.',
  'od.consentImages512':
    '{size} de la Hugging Face (huggingface.co), păstrat în acest browser pe acest dispozitiv. Rulează aici, pe cipul grafic: descrierile imaginilor dvs. nu sunt trimise nicăieri și este gratuit. Face o imagine pătrată de 512 × 512 pixeli în câteva minute. Mediul său de rulare ({runtime}) vine de pe acest site. Imaginea făcută merge mai departe ca orice imagine: la modelul chatului, dacă acesta citește imagini.',
  'od.consentImages1024':
    '{size} de la Hugging Face (huggingface.co), păstrat în acest browser pe acest dispozitiv. Rulează aici, pe cipul grafic: descrierile imaginilor dvs. nu sunt trimise nicăieri și este gratuit. Face o imagine pătrată de 1024 × 1024 pixeli în câteva minute. Mediul său de rulare ({runtime}) vine de pe acest site. Imaginea făcută merge mai departe ca orice imagine: la modelul chatului, dacă acesta citește imagini.',
  'od.consentSpeech':
    '{size} de la Hugging Face (huggingface.co), păstrat în acest browser pe acest dispozitiv. Rulează aici, pe cipul grafic: clipul dvs. și textul pe care îl citește nu sunt trimise nicăieri și este gratuit. Vorbește doar engleză. Mediul său de rulare ({runtime}) vine de pe acest site.',
  'od.consentSpeechMany':
    '{size} de la Hugging Face (huggingface.co), păstrat în acest browser pe acest dispozitiv. Rulează aici, pe cipul grafic: clipul dvs. și textul pe care îl citește nu sunt trimise nicăieri și este gratuit. Mediul său de rulare ({runtime}) vine de pe acest site.',
  'od.consentReader':
    '{size} de la Hugging Face (huggingface.co), păstrați în acest browser pe acest dispozitiv. Rulează aici: textul pe care îl citește nu e trimis nicăieri și e gratuit. Mediul său de execuție ({runtime}) vine de pe acest site.',
  'od.license': 'Licență: {license}.',
  'od.imageLicence':
    '{license}: orice utilizare legală, inclusiv comercială, dar nu și utilizările interzise de Anexa A - printre ele utilizarea militară, rănirea minorilor, hărțuirea, dezinformarea și discriminarea.',
  'od.imageLicenceRail':
    '{license}: orice utilizare legală, inclusiv comercială, dar nu și utilizările interzise de Anexa A - printre ele rănirea minorilor, hărțuirea, dezinformarea și discriminarea.',
  'od.imageLicenceGemma':
    '{license}; codificatorul său de text, Gemma 2, conform Termenilor de utilizare Gemma: orice utilizare legală, inclusiv comercială, dar nu utilizările interzise de Politica sa de utilizare interzisă - printre ele vătămarea minorilor, hărțuirea, dezinformarea, uzurparea identității și conținutul sexual explicit.',
  'od.ttsLicence':
    '{license}: orice utilizare legală, și comercială, dar nu utilizările interzise de anexa A - printre ele vătămarea minorilor, dezinformarea, hărțuirea, uzurparea identității cuiva fără consimțământ și prezentarea vorbirii sale drept negenerată de o mașină.',
  'od.heavy':
    'Un model mare pentru acest dispozitiv: pe un iPhone sau pe un dispozitiv cu puțină memorie, browserul poate închide fila în timp ce rulează. Încercați-l mai întâi pe ceva scurt.',
  'od.download': 'Descarcă ({size})',
  'od.start': 'Descarcă modelul ({size})…',
  'od.semNote':
    'Textul fișierelor și conversațiilor indexate e transformat în vectori de {model} pe acest dispozitiv: nu se trimite nimic pentru asta și e gratuit. Ce găsește o căutare merge în continuare la modelul conversației, ca la orice furnizor. Prima dată durează puțin.',
  'od.semSwitchAsk':
    'Treci la {model} pe acest dispozitiv? Tot indexul tău este transformat din nou în vectori de acesta – nu se trimite nimic, dar durează – iar vectorii făcuți până acum sunt șterși.',
  'od.semSwitch': 'Schimbă și refă',
  'od.first': 'Descărcați mai întâi modelul ca să porniți asta.',
  'od.sttModel': 'Model pe acest dispozitiv',
  'od.sttNote':
    'Vocea ta e transformată în text de Whisper pe acest dispozitiv: înregistrarea nu e trimisă și e gratuit; textul merge apoi la modelul conversației ca orice tastezi. Whisper primește limba aplicației ({language}) și nu recunoaște alta: ca să dictezi în altă limbă, schimbă limba aplicației ({where}) sau alege un furnizor. Whisper base e mai rapid; Whisper small greșește mai rar (în rusă cam la jumătate), dar e de trei ori mai mare la descărcare și la lucru.',
  'od.sttMissing': 'modelul nu este pe acest dispozitiv (descărcați-l din Setări → Voce)',
  'od.sttFailed':
    'modelul de pe acest dispozitiv nu a putut rula (poate browserului îi lipsește memoria)',
  'od.sttTimeout': 'modelul de pe acest dispozitiv a durat prea mult și a fost oprit',
  'od.sttAbsent':
    'Recunoașterea vorbirii e setată pe acest dispozitiv, dar {model} nu e aici - a fost șters, browserul l-a eliminat sau acesta e alt dispozitiv. Descarcă-l mai jos sau alege un furnizor: până atunci nu există recunoaștere a vorbirii.',
  'od.offline': 'Funcționează fără rețea: modelul și mediul său de execuție sunt păstrate aici.',
  'od.gpuOnly':
    '{model} rulează doar pe cipul grafic (WebGPU), iar acest browser nu are niciunul pe care să-l poată folosi: nu este oferit aici - pe procesor ar fi mult prea lent. Alegeți alt model.',
  'od.gpuFirst':
    'Rulează pe cipul grafic (WebGPU), cu un mediu de execuție propriu ({size}) de pe acest site: descărcat cu primul model care are nevoie de el și păstrat împreună cu acesta.',
  'od.sttGpu':
    'Whisper large v3 turbo greșește cel mai puțin dintre cele trei; rulează pe cipul grafic (WebGPU) și este cea mai mare descărcare ({size}).',
  'od.englishOnly': 'Doar engleză',
  'od.languages': 'Limbi: {list}',
  'od.languagesMany': 'Circa 100 de limbi',
  'od.attribution': 'Atribuire: {text}',
  'od.f16Only':
    '{model} are nevoie de calcul pe 16 biți pe cipul grafic (shader-f16), pe care acesta nu îl are: nu este oferit aici. Alegeți alt model.',
  'od.gpuMemoryUnsure':
    '{model} are nevoie de aproximativ {memory} de memorie grafică, lucru pe care acest browser nu îl poate verifica înainte de descărcare: pe un cip grafic mai slab s-ar putea să nu pornească.',
  'od.sttNoteEnglish':
    'Vocea ta e transformată în text de {model} pe acest dispozitiv: înregistrarea nu e trimisă și e gratuit; textul merge apoi la modelul conversației ca orice tastezi. {model} înțelege doar engleza: pentru altă limbă, alege alt model sau un furnizor.',
  'od.sttNoteGiven':
    'Vocea ta e transformată în text de {model} pe acest dispozitiv: înregistrarea nu e trimisă și e gratuit; textul merge apoi la modelul conversației ca orice tastezi. {model} primește limba aplicației ({language}) și nu recunoaște alta: ca să dictezi în altă limbă, schimbă limba aplicației ({where}) sau alege un furnizor.',
  'od.sttNoteAuto':
    'Vocea ta e transformată în text de {model} pe acest dispozitiv: înregistrarea nu e trimisă și e gratuit; textul merge apoi la modelul conversației ca orice tastezi. {model} recunoaște singur limba, dintre cele enumerate pe rândul lui.',
  'od.sttMore': 'Alte modele de vorbire în text',
  'od.ttsMore': 'Modele de voce pe acest dispozitiv',
  'od.mayEvict':
    'Browserul îl poate elimina când dispozitivul rămâne fără spațiu - iar Safari, pentru un site neadăugat pe ecranul principal, după 7 zile fără vizită. Poate fi descărcat din nou.',
  'od.noSpace':
    'Nu e destul spațiu: browserul lasă acestui site {free}, iar modelul are nevoie de {size}. Eliberează spațiu sau alege un furnizor.',
  'od.deleteAskSearch':
    'Ștergi {model} ({size}) de pe acest dispozitiv? Căutarea după sens se oprește și vectorii ei se șterg. Îl poți descărca din nou și o poți porni.',
  'od.deleteAskVoice':
    'Ștergi {model} ({size}) de pe acest dispozitiv? Recunoașterea vorbirii pe acest dispozitiv se oprește până îl descarci din nou - niciun furnizor nu preia.',
  'od.deleteAskImages':
    'Ștergeți {model} ({size}) de pe acest dispozitiv? Imaginile pe acest dispozitiv se opresc până îl descărcați din nou - niciun furnizor nu preia.',
  'od.deleteAskSpeech':
    'Ștergeți {model} ({size}) de pe acest dispozitiv? Vocile dvs. de pe acest dispozitiv nu mai citesc până îl descărcați din nou; citește vocea dispozitivului.',
  'od.deleteAskReader':
    'Ștergi {model} ({size}) de pe acest dispozitiv? Nu mai citește cu voce tare până nu îl descarci din nou; în locul lui citește vocea dispozitivului.',
  'od.cloneFailed': 'vocea dvs. pe acest dispozitiv nu a putut citi (poate lipsește memoria)',
  'od.errMissing':
    'Mesajul vocal nu a putut fi transcris: modelul nu e pe acest dispozitiv (descarcă-l din Setări → Voce).',
  'od.errTimeout':
    'Mesajul vocal nu a putut fi transcris: modelul de pe acest dispozitiv a durat prea mult și a fost oprit.',
  'od.errFailed':
    'Mesajul vocal nu a putut fi transcris: modelul de pe acest dispozitiv nu a putut rula (poate browserului îi lipsește memorie).',
  'ks.semSends':
    'Pornită, textul fișierelor și conversațiilor indexate este trimis la {provider} ({model}) cu cheia dvs., câteva părți o dată, și transformat în vectori - liste de numere care redau sensul. Fiecare căutare își trimite și întrebarea. Vectorii rămân pe acest dispozitiv; o copie de rezervă nu îi conține (se refac din text). Oprirea îi șterge.',
  'ks.semSwitchAsk':
    'Treceți la {provider} ({model})? Textul întregului index este trimis din nou acolo cu cheia dvs., iar vectorii făcuți până acum sunt șterși.',
  'ks.semSwitch': 'Schimbați și trimiteți din nou',
  'ks.semCost':
    'De trimis pentru ce conține acum indexul: circa {tokens} tokeni, circa {cost} la prețul de listă al furnizorului.',
  'ks.semCostUnknown': 'De trimis pentru ce conține acum indexul: circa {tokens} tokeni.',
  'ks.semProgress': 'Părți din index cu vectori: {embedded} din {chunks}.',
  'ks.semStarting': 'Începe când o conversație e deschisă.',
  'ks.semBuilding': 'Se fac vectorii, câteva părți o dată…',
  'ks.semWaiting': 'S-a atins limita pe minut a furnizorului: o nouă încercare peste un minut.',
  'ks.semDone': 'Gata: tot indexul se caută și după sens.',
  'ks.semPaused': 'Oprită: nu se trimite nimic până nu reluați (sau redeschideți aplicația).',
  'ks.semFull': 'S-a atins plafonul de {max} vectori: restul indexului se caută doar după cuvinte.',
  'ks.semFailed': 'Oprită: {reason} Căutarea după cuvinte merge ca înainte.',
  'ks.semFail.refused': 'furnizorul a refuzat cheia.',
  'ks.semFail.quota': 'cota furnizorului a fost atinsă.',
  'ks.semFail.noBalance': 'contul nu mai are sold.',
  'ks.semFail.notOffered': 'acest model nu este disponibil pentru această cheie.',
  'ks.semFail.network': 'furnizorul nu a răspuns.',
  'ks.semFail.unusable':
    'modelul a trimis vectori care nu pot fi păstrați (de altă mărime decât cea cerută sau decât a celor păstrați): alegeți alt model de embeddinguri.',
  'ks.semFail.failed': 'răspunsul furnizorului nu a putut fi folosit.',
  'ks.semFail.deviceMissing': 'modelul nu mai e pe acest dispozitiv.',
  'ks.semFail.deviceFailed':
    'modelul de pe acest dispozitiv nu a putut rula (poate browserului îi lipsește memorie).',
  'ks.semQueryFailed': 'Ultima căutare nu a putut folosi sensul și a căutat doar după cuvinte.',
  'ks.semSent': 'Trimiși de pe această pagină până acum: {tokens} tokeni.',
  'ks.semSentAbout': 'Trimiși de pe această pagină până acum: circa {tokens} tokeni.',
  'ks.semStop': 'Oprește',
  'ks.semResume': 'Reia',
  'ks.semRetry': 'Încearcă din nou',
  'sk.title': 'Abilități',
  'sk.lead':
    'O abilitate este un set de instrucțiuni pentru un tip de sarcină. Asistentul vede descrierea fiecărei abilități și citește restul numai când o sarcină are nevoie.',
  'sk.dataNote':
    'Totul într-o abilitate este text. Aplicația nu rulează nimic din ea: asistentul îi poate citi fișierele și rulează cod numai în propriul mediu izolat, după ce vă întreabă. O abilitate pe care o adăugați este răspunderea dumneavoastră.',
  'sk.builtin': 'Încorporate',
  'sk.yours': 'Abilitățile dumneavoastră',
  'sk.none': 'Nu ați adăugat încă nicio abilitate.',
  'sk.add': 'Adaugă o abilitate',
  'sk.addHint':
    'Un fișier Markdown (.md) sau o arhivă .zip ori .skill cu unul sau mai multe dosare de abilități (fiecare cu un SKILL.md).',
  'sk.use': 'Folosește abilitatea {name}',
  'sk.view': 'Vezi',
  'sk.delete': 'Șterge',
  'sk.deleteConfirm': 'Ștergeți abilitatea {name} de pe acest dispozitiv?',
  'sk.files': 'Fișiere: {count}',
  'sk.skipped': 'Lăsate deoparte (nu sunt text): {count}',
  'sk.reviewTitle': 'Adaugă la abilitățile dumneavoastră',
  'sk.name': 'Nume',
  'sk.description': 'Când se folosește',
  'sk.save': 'Adaugă',
  'sk.replace': 'Înlocuiește abilitatea pe care o aveți deja cu acest nume',
  'sk.err.type': 'Alegeți un fișier .md, .zip sau .skill.',
  'sk.err.archive': 'Acest fișier nu este o arhivă ZIP sau este deteriorat.',
  'sk.err.big':
    'Arhiva este prea mare: prea multe fișiere, prea mulți octeți sau se dezarhivează în mult mai mult decât dimensiunea ei.',
  'sk.err.entry':
    'Arhiva conține o intrare care nu poate fi folosită: o cale în afara arhivei, o legătură sau același nume de două ori.',
  'sk.err.encrypted': 'Arhiva este protejată cu parolă. Eliminați parola și încercați din nou.',
  'sk.err.method':
    'Arhiva folosește o compresie pe care aplicația nu o poate citi. Salvați-o ca ZIP standard.',
  'sk.err.noSkill': 'Nu s-a găsit niciun SKILL.md în arhivă.',
  'sk.err.frontmatter':
    'SKILL.md trebuie să fie text care începe cu un nume și o descriere între linii ---.',
  'sk.err.name':
    'Un nume este format din litere latine mici, cifre și cratime simple, cel mult 64 de caractere.',
  'sk.err.description': 'Este necesară o descriere, de cel mult 1024 de caractere.',
  'sk.err.size': 'Abilitatea este prea mare.',
  'sk.err.builtin': 'O abilitate încorporată are acest nume. Alegeți altul.',
  'sk.err.limit': 'Aplicația nu păstrează mai multe abilități. Ștergeți mai întâi una.',
  'mcp.title': 'Servere MCP',
  'mcp.lead':
    'Conectați propriile servere de instrumente (Model Context Protocol, prin HTTP). Asistentul le poate apela apoi instrumentele, iar ce trimite ajunge la acel server. Un server pe care îl adăugați este răspunderea dumneavoastră.',
  'mcp.empty': 'Încă nu există servere.',
  'mcp.add': 'Adaugă un server',
  'mcp.url': 'Adresă',
  'mcp.name': 'Nume (opțional)',
  'mcp.auth': 'Autorizare',
  'mcp.authNone': 'Niciuna',
  'mcp.authHeaders': 'Antete',
  'mcp.authOauth': 'Autentificare (OAuth)',
  'mcp.headerName': 'Numele antetului',
  'mcp.headerValue': 'Valoare',
  'mcp.headerAdd': 'Adaugă un antet',
  'mcp.headersNote':
    'Valorile sunt criptate și păstrate pe acest dispozitiv, la fel ca cheile dumneavoastră. Sunt trimise numai acestui server.',
  'mcp.oauthNote':
    'Veți fi trimis la pagina de autentificare a serverului și adus înapoi aici. Autentificarea este păstrată criptat pe acest dispozitiv.',
  'mcp.connecting': 'Se conectează…',
  'mcp.needsAuth': 'Este necesară autentificarea',
  'mcp.notConnected': 'Neconectat',
  'mcp.use': 'Folosește serverul {name}',
  'mcp.reconnect': 'Conectează din nou',
  'mcp.refresh': 'Reîmprospătează instrumentele',
  'mcp.refreshHint':
    'Citește din nou instrumentele, abilitățile și aplicațiile serverului pe aceeași conexiune: fără o nouă autentificare, iar un chat care răspunde își păstrează instrumentele până termină. Dacă serverul nu le poate lista din nou, este conectat de la zero: instrumentele lui dispar pentru o clipă, iar un apel făcut atunci poate eșua.',
  'mcp.remove': 'Elimină',
  'mcp.removeConfirm':
    'Eliminați {name} de pe acest dispozitiv, împreună cu antetele și autentificarea lui?',
  'mcp.signIn': 'Autentificare',
  'mcp.signOut': 'Deconectare',
  'mcp.tools': 'Instrumente: {count}',
  'mcp.readOnly': 'doar citire',
  'mcp.toolsNote':
    'Fiecare instrument urmează modul de permisiuni al chatului (acum: {mode}), dacă nu îi dați o permisiune proprie. Apelurile aplicației sale urmează același mod. „Întreabă întotdeauna” întreabă de fiecare dată, chiar și în Auto, inclusiv pentru aplicații. Blocat: nu este oferit asistentului, iar apelurile aplicației sale sunt refuzate. O modificare se aplică de la următorul mesaj.',
  'mcp.tool.appOnly': 'doar pentru aplicație',
  'mcp.tool.destructive': 'poate șterge date',
  'mcp.tool.hasApp': 'are o interfață',
  'mcp.tool.appOff': 'Interfața sa nu este afișată: aplicațiile sunt oprite pentru acest server.',
  'mcp.perm.for': 'Permisiune pentru {name}',
  'mcp.perm.mode': 'După mod',
  'mcp.perm.allow': 'Permite întotdeauna',
  'mcp.perm.ask': 'Întreabă întotdeauna',
  'mcp.perm.deny': 'Blochează',
  'mcp.perm.warn':
    'Acest instrument poate șterge sau modifica date pe server. Cu „Permite întotdeauna” rulează fără să întrebe, în orice mod.',
  'mcp.perm.warnConfirm': 'Permite oricum',
  'mcp.perm.badName':
    'Pentru numele acestui instrument nu se poate păstra o permisiune (prea lung sau cu caractere care nu pot fi salvate), așa că urmează modul.',
  'mcp.perm.full':
    'Acest server are deja {max} permisiuni proprii. Readuceți întâi una la „După mod”.',
  'mcp.perm.notListed':
    'Serverul nu mai listează acum acest instrument. Reîmprospătați-i instrumentele și încercați din nou.',
  'mcp.perm.shared':
    'Un alt instrument al acestui server are același nume pentru asistent: pentru amândouă se aplică cea mai strictă dintre cele două permisiuni.',
  'mcp.perm.kept':
    'Instrumente pe care serverul nu le listează acum și care își păstrează o permisiune: {count}. „Întreabă întotdeauna” și „Blochează” ale lor se aplică iar dacă le listează; un „Permite întotdeauna” dispare odată cu instrumentul său.',
  'mcp.perm.forget': 'Uită-le',
  'mcp.perm.custom': 'Personalizat',
  'mcp.perm.forGroup': 'Permisiune pentru fiecare instrument din „{group}”',
  'mcp.perm.forAll': 'Permisiune pentru fiecare instrument al serverului {name}',
  'mcp.perm.warnMany':
    'Instrumente de aici care pot șterge sau modifica date pe server: {count}. Cu „Permite întotdeauna” rulează fără să întrebe, în orice mod.',
  'mcp.perm.batchFull':
    'Un server păstrează cel mult {max} permisiuni proprii, iar așa ar fi {count}. Nu s-a schimbat nimic: alegeți pentru un grup mai mic sau readuceți întâi câteva instrumente la „După mod”.',
  'mcp.perm.batchNotListed':
    'Serverul nu mai listează acum unele dintre aceste instrumente. Nu s-a schimbat nimic: reîmprospătați-i instrumentele și încercați din nou.',
  'mcp.perm.batchBadName':
    'Pentru numele unora dintre aceste instrumente nu se poate păstra o permisiune. Nu s-a schimbat nimic.',
  'mcp.groupsNote':
    'Fiecare instrument este într-un singur grup, primul care i se potrivește: „Doar pentru aplicație”, „Modifică sau șterg date” (cu interfață sau fără), „Interactive”, „Doar citire”. Astfel, „Permite întotdeauna” pe „Interactive” sau „Doar citire” nu acoperă niciodată un instrument care scrie. Permisiunea unui grup se pune pe fiecare instrument al lui; un instrument schimbat separat face grupul „Personalizat”, iar unul adăugat mai târziu de server pornește cu „După mod”.',
  'mcp.group.all': 'Toate instrumentele',
  'mcp.group.app': 'Doar pentru aplicație',
  'mcp.group.write': 'Modifică sau șterg date',
  'mcp.group.interactive': 'Interactive',
  'mcp.group.read': 'Doar citire',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Instrumentele din acest grup',
  'mcp.group.shown': 'Se potrivesc: {shown} din {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Găsiți un instrument după nume',
  'mcp.filterNote':
    'Filtrul doar scurtează lista: permisiunea unui grup, și „Toate instrumentele”, se pun în continuare pe fiecare instrument al grupului sau al serverului, afișat sau nu.',
  'mcp.now.assistant': 'Acum, pentru asistent: {what}',
  'mcp.now.app': 'Acum, pentru aplicația sa: {what}',
  'mcp.effect.runs': 'rulează fără să întrebe',
  'mcp.effect.asks': 'vă întreabă întâi',
  'mcp.effect.blocked': 'blocat',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Întreabă',
  'mcp.mode.askAll': 'Întreabă mereu',
  'mcp.mode.readOnly': 'Doar citire',
  'mcp.skills': 'Abilitățile acestui server',
  'mcp.skillsFor': 'Abilitățile serverului {name}',
  'mcp.skillsNote':
    'Experimental. Abilitățile serverului sunt oferite asistentului și sunteți întrebat în chat înainte ca textul uneia să ajungă la el. Activarea reconectează, cu protocolul mai nou (2026-07-28) dacă serverul îl are.',
  'mcp.apps': 'Aplicațiile acestui server',
  'mcp.appsFor': 'Aplicațiile serverului {name}',
  'mcp.appsNote':
    'Interfața proprie a unui instrument, afișată în chat într-un cadru izolat pe alt site (agent-demo-apps.dudko.workers.dev): nu poate citi acest chat, cheile sau fișierele dvs. Instrumentele sale urmează permisiunea aleasă de dvs. pentru instrumente: în Auto rulează fără să întrebe, în Întreabă o schimbare așteaptă răspunsul dvs., iar în Doar citire este refuzată. O permisiune pe care o dați unui instrument din lista de mai jos are prioritate față de mod. Dezactivat implicit.',
  'mcp.questionsNote':
    'În timpul unui apel de instrument, un server vă poate cere să completați un formular. Răspunsul merge doar la acel server: niciodată la asistent, și nu este păstrat.',
  'mcp.err.url':
    'Introduceți o adresă web ca https://example.com/mcp, fără nume de utilizator sau parolă în ea.',
  'mcp.err.insecure':
    'Se pot folosi numai adrese https:// (http:// funcționează doar pentru localhost).',
  'mcp.err.duplicate': 'Acest server este deja în listă.',
  'mcp.err.header':
    'Fiecare antet are nevoie de un nume și de o valoare pe o singură linie. Unele nume sunt stabilite de browser și nu pot fi folosite.',
  'mcp.err.limit': 'Aplicația nu păstrează mai multe servere. Eliminați mai întâi unul.',
  'mcp.err.noAnswer':
    'Niciun răspuns de la server. Este inaccesibil sau nu permite cereri de la {origin} (setările lui CORS trebuie să permită această adresă).',
  'mcp.err.corsHeaders':
    'Unele cereri au rămas fără răspuns. Serverul, sau serverul lui de autentificare, trebuie să permită {origin} și antetele cererilor în setările CORS.',
  'mcp.err.elsewhere':
    'Serverul a îndreptat aplicația către altă adresă ({host}). Aceasta nu este urmată.',
  'mcp.err.unauthorized':
    'Serverul a refuzat cererea ({status}). Verificați antetele sau alegeți autentificarea.',
  'mcp.err.status': 'Serverul a răspuns cu o eroare ({status}).',
  'mcp.err.timeout': 'Serverul nu a răspuns la timp.',
  'mcp.err.failed': 'Conectarea nu a reușit: acesta nu răspunde ca un server MCP.',
  'mcp.err.notSaved':
    'Browserul nu a salvat asta: spațiul lui de stocare pentru acest site este plin sau indisponibil. Nu s-a schimbat nimic.',
  'mcp.err.oauth': 'Autentificarea nu a fost finalizată. Încercați din nou.',
  'pwa.install': 'Instalați aplicația',
  'pwa.installShort': 'Instalați',
  'pwa.iosHint': 'Pentru instalare, atingeți Partajați, apoi „Adaugă pe ecranul principal”.',
  'pwa.installed': 'Aplicația este instalată pe acest dispozitiv.',
  'pwa.updateReady': 'O versiune nouă a aplicației este gata.',
  'pwa.reload': 'Reîncărcați',
  'tabs.wiped':
    'Tot de pe acest dispozitiv a fost șters într-o altă filă a aplicației, așa că această filă a pornit din nou.',
  'tabs.restored':
    'O copie de rezervă a fost restaurată într-o altă filă a aplicației, așa că această filă a pornit din nou cu ea.',
  'outdated.data':
    'Datele dumneavoastră sunt în continuare aici, pe acest dispozitiv. Le-a preluat o versiune mai nouă a aplicației, iar această pagină mai veche nu le poate citi. Reîncărcați pentru a primi versiunea mai nouă.',
  'outdated.still':
    'Aceasta este tot versiunea veche. Închideți celelalte file și ferestre ale aplicației, asigurați-vă că sunteți online, apoi reîncărcați.',
  'app.crashed': 'Ceva nu a mers bine pe acest ecran.',
  'app.resetChat': 'Resetați această conversație',
  'pwa.offline':
    'Sunteți offline. Aplicația se deschide și fără rețea, dar răspunsurile au nevoie de o conexiune cu furnizorul.',
  'dec.title': 'Decizii',
  'dec.lead':
    'Un model mic și rapid răspunde la întrebările închise ale agentului - are nevoie un mesaj de un plan, este gata lucrul - și le lasă modelului din chat când nu este sigur.',
  'dec.off': 'Oprit',
  'dec.sends':
    'Fiecare întrebare - mesajul tău, planul, rezultatele de până acum - merge la {provider} cu cheia ta.',
  'dec.sendsServer':
    'Fiecare întrebare merge la serverul tău {provider}, care trebuie să returneze probabilitățile tokenurilor (logprobs); unul care nu o face nu este folosit.',
  'dec.sendsDevice':
    'Se răspunde pe acest dispozitiv: nu se trimite nimic. Un clasificator mic - răspunde doar când este sigur.',
  'od.consentDecisions':
    '{size} de la Hugging Face (huggingface.co), păstrați în acest browser pe acest dispozitiv. Rulează aici: ce citește nu este trimis nicăieri pentru asta. Răspunde la întrebările închise ale agentului doar când este sigur și lasă restul modelului din chat. Mediul său de execuție ({runtime}) vine de pe acest site.',
  'od.deleteAskDecisions':
    'Ștergi {model} ({size}) de pe acest dispozitiv? Deciziile pe acest dispozitiv se opresc până îl descarci din nou.',
  'self.chatModel': 'Modelul conversației',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Abilitate: {name}',
  'self.connectMcp': 'Conectarea unui server MCP',
  'self.connectMcpText':
    'Adaugă un server după adresă. Cheia sau autentificarea le introduceți dumneavoastră, în aplicație.',
  'self.connectMcpNote':
    'Conectați doar un server în care aveți încredere: răspunsurile lui ajung la model.',
  'self.serverOff': 'Dezactivarea unui server MCP',
  'self.serverOffText': 'Serverul rămâne în listă; asistentul nu îi mai primește instrumentele.',
  'self.server': 'Server',
  'self.connectProvider': 'Deschiderea formularului de conectare a unui furnizor',
  'self.connectProviderText':
    'Cheia o introduceți dumneavoastră acolo; asistentul nu o vede niciodată.',
  'self.provider': 'Furnizor',
  'self.openSettings': 'Deschiderea unei pagini din Setări',
  'self.openSettingsText': 'Arată pagina; singură nu schimbă nimic.',
  'self.page': 'Pagină',
  'self.toolsWhere':
    'Vedeți fiecare modificare înainte să fie făcută. Se configurează în fila „Servere MCP”, la „Setările aplicației”.',
}

export default ro
