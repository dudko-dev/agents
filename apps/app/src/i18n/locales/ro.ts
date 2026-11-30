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
  'prov.local':
    'Propriul tău server: Ollama, LM Studio, llama.cpp, vLLM. De obicei fără cheie; dacă rulează pe acest computer, nimic nu iese din computer.',
  'prov.localName': 'Server local',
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
  'key.apiKeyOptional': 'Cheie API (opțională)',
  'key.apiKeyOptionalHint': 'Doar dacă serverul cere una. Este trimisă numai la această adresă.',
  'key.window': 'Fereastră de context (tokeni)',
  'key.windowHint':
    'Setează fereastra cu care a fost pornit serverul (ajutorul de mai jos spune cum). Gol: ce indică serverul, altfel 4.096.',
  'key.tools': 'Apeluri de instrumente',
  'key.toolsHint': 'Dacă nu ești sigur, păstrează prima: merge cu orice model.',
  'key.images': 'Imagini',
  'region.international': 'Internațional',
  'region.singapore': 'Internațional (Singapore)',
  'region.china': 'China',
  'region.beijing': 'China (Beijing)',
  'opt.toolsPrompted': 'Prin instrucțiuni (orice model)',
  'opt.toolsNative': 'Apelare nativă de funcții',
  'opt.imagesNo': 'Modelele citesc doar text',
  'opt.imagesYes': 'Modelele citesc și imagini',
  'local.note':
    'Pentru a verifica adresa, aplicația cere serverului lista de modele. Apoi adresa și cheia sunt păstrate criptat în acest browser.',
  'local.test': 'Testează conexiunea',
  'local.testing': 'Se testează…',
  'local.testOk': 'Serverul de la {url} răspunde. Modele: {count} - {models}',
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
    'Furnizorul nu a acceptat cheia (401). Verificați dacă a fost copiată întreagă.',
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
  'err.localWindow': 'Fereastra de context este un număr de tokeni, de la 2.048 în sus.',
  'err.localNoModels':
    'Serverul răspunde, dar nu are niciun model de chat. Descarcă sau încarcă unul mai întâi (de exemplu ollama pull llama3.2).',
  'err.localRun':
    'Serverul tău local nu a răspuns. Verifică dacă încă rulează și acceptă această pagină (Setări → Furnizori → Server local).',
  'err.run':
    'Răspunsul nu a putut fi terminat. Încercați din nou; dacă se repetă, verificați furnizorul și modelele lui în setări.',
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
  'chat.emptyLead':
    'Întrebați în orice limbă. Pentru răspunsuri exacte — sume, date, ordonarea unei liste — pot rula un mic program.',
  'chat.try1': 'Câte zile au mai rămas până la sfârșitul anului?',
  'chat.try2': 'Sortează lista și elimină dublurile: pară, măr, smochină, măr, kiwi, pară',
  'chat.try3': 'Ajută-mă să scriu un refuz politicos la o invitație',
  'chat.settings': 'Setări',
  'chat.provider': 'Furnizor',
  'chat.auto': 'Automat',
  'chat.autoAcross': 'Automat, de la toți furnizorii',
  'chat.autoAcrossShort': 'Automat · toți',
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
  'img.off': 'Dezactivat',
  'img.model': 'Model de imagini',
  'img.auto': 'Automat: {model}',
  'img.none':
    'Niciunul dintre furnizorii conectați nu poate crea imagini aici. Google AI, OpenAI și OpenRouter pot.',
  'img.noModel': 'Această cheie {provider} nu are niciun model de imagini.',
  'img.pictures': 'Când cer o imagine',
  'img.picturesAsk': 'Să mă întrebe',
  'img.picturesGenerate': 'Să genereze mereu',
  'img.picturesDraw': 'Să deseneze mereu',
  'img.picturesNote':
    '„Să mă întrebe”: o dată pe conversație, asistentul întreabă dacă să genereze o imagine (folosește cota de imagini a acestei chei) sau să o deseneze ca SVG.',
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
    'Niciunul dintre furnizorii dvs. nu transformă aici vorbirea în text (Google, OpenAI și OpenRouter o fac).',
  'voice.sttModel': 'Model vorbire în text',
  'voice.sttSends':
    'O înregistrare merge la {provider} cu cheia dvs., doar când folosiți microfonul. Nu rămâne pe acest dispozitiv decât dacă o trimiteți ca mesaj vocal.',
  'voice.sttCostOpenai':
    'OpenAI taxează pe minut de audio: circa $0.003 (gpt-4o-mini-transcribe) până la $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google taxează audioul ca tokeni de intrare ai modelului (circa 25 pe secundă); o cheie gratuită are o limită zilnică.',
  'voice.sttCostOpenrouter':
    'Pe acest dispozitiv înregistrarea devine un fișier WAV; OpenRouter o transmite furnizorului modelului ales, căruia i se cere să scrie doar ce s-a spus. Se facturează ca intrare audio a acelui model, la prețurile pe care OpenRouter le indică pentru el.',
  'voice.dictation': 'Dictare: microfonul din caseta de mesaj',
  'voice.engine': 'Recunoscut de',
  'voice.engineProvider': '{provider}, cu cheia dvs.',
  'voice.engineBrowser': 'Serviciul de voce al browserului',
  'voice.engineBrowserNote':
    'Cu serviciul browserului, vocea dvs. merge la producătorul browserului – Google în Chrome, Apple în Safari –, nu la un furnizor pe care l-ați conectat.',
  'voice.messages': 'Mesaje vocale',
  'voice.messagesNote':
    '{provider} transformă mesajul vocal în text înainte ca asistentul să-l citească; înregistrarea rămâne cu fișierele dvs.',
  'voice.readTitle': 'Citire cu voce tare',
  'voice.read': 'Un buton Ascultă la fiecare răspuns',
  'voice.readBy': 'Citit de',
  'voice.readDevice': 'Vocile acestui dispozitiv (gratuit)',
  'voice.readDeviceNote':
    'Majoritatea vocilor browserului sunt pe acest dispozitiv și merg offline; o voce online (marcată) trimite textul producătorului browserului.',
  'voice.online': 'online',
  'voice.readProvider': 'O voce {provider}',
  'voice.readSends':
    'Textul răspunsului merge la {provider} cu cheia dvs. de fiecare dată când apăsați Ascultă.',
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
  'voice.readFailed': 'Citirea cu voce tare nu a mers: {reason}',
  'voice.notTranscript':
    'Modelul nu a răspuns cu o transcriere a ce s-a spus: alegeți alt model de vorbire în text în Setări → Voce.',
  'voice.unreadable': 'Acest browser nu a putut citi înregistrarea.',
  'voice.tooLong': 'Înregistrarea depășește 5 minute.',
  'set.title': 'Setări',
  'set.back': 'Înapoi la conversație',
  'set.closeConfirm': 'Închideți fără a salva? Ce ați scris în formular se va pierde.',
  'set.language': 'Limbă',
  'set.languageAuto': 'Automat: {language}',
  'set.providers': 'Furnizori',
  'set.operator': 'Răspunde în conversație',
  'set.useForChat': 'Folosiți în conversație',
  'set.connected': 'Conectat',
  'set.connect': 'Conectați',
  'set.recheck': 'Verificați cheia',
  'set.keyOk': 'Cheia funcționează.',
  'set.remove': 'Eliminați cheia',
  'set.removeConfirm': 'Eliminați cheia pentru {provider} de pe acest dispozitiv?',
  'set.models': 'Modele',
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
  'bk.part.models': 'Modele alese: {count}',
  'bk.part.skills': 'Abilități: {count}',
  'bk.part.mcp': 'Servere MCP: {count}',
  'bk.part.memory': 'Note: {count}',
  'bk.part.lessons': 'Lecții: {count}',
  'bk.part.bad': 'Această parte nu a trecut verificările și este lăsată deoparte.',
  'bk.replaceSkills': 'Înlocuiți abilitățile mele cu același nume: {names}',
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
  'common.cancel': 'Anulează',
  'device.title': 'Modele pe acest dispozitiv',
  'device.lead':
    'Vorbește cu un model care rulează în acest browser, pe cipul grafic al dispozitivului (WebGPU): descarcă-l o dată de pe Hugging Face și GitHub și funcționează și offline. Mai mic și mai lent decât modelele din cloud, cu o memorie scurtă a conversației. Doar chat - fără imagini, căutare pe web sau voce prin el.',
  'device.checking': 'Verificăm ce poate rula acest dispozitiv…',
  'device.noWebgpu':
    'Acest browser nu poate rula un model pe acest dispozitiv: nu are WebGPU. Îl au versiunile recente de Chrome și Edge, precum și Safari 26. Nu s-a descărcat nimic.',
  'device.noAdapter':
    'Acest browser are WebGPU, dar niciun cip grafic pe care să-l poată folosi pentru un model (poate fi dezactivat sau cipul nu e suportat). Nu s-a descărcat nimic.',
  'device.memoryUnknown':
    'Acest browser nu spune câtă memorie are dispozitivul, așa că sunt oferite doar modelele care au nevoie de cel mult {limit} de memorie grafică.',
  'device.size': 'Descărcare {size} · are nevoie de {memory} memorie grafică',
  'device.bits': 'versiune pe {bits} biți',
  'device.window1k': 'memorie scurtă: 1.024 de tokenuri',
  'device.math32': 'versiunea pentru cipuri grafice fără numere pe 16 biți',
  'device.noF16':
    'Nu pe acest dispozitiv: cipul său grafic nu are numerele pe 16 biți de care are nevoie această versiune.',
  'device.tooBig': 'Prea mare pentru memoria acestui dispozitiv.',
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
  'od.license': 'Licență: {license}.',
  'od.heavy':
    'Un model mare pentru acest dispozitiv: pe un iPhone sau pe un dispozitiv cu puțină memorie, browserul poate închide fila în timp ce rulează. Încercați-l mai întâi pe ceva scurt.',
  'od.download': 'Descarcă ({size})',
  'od.start': 'Descarcă modelul ({size})…',
  'od.semNote':
    'Textul fișierelor și conversațiilor indexate e transformat în vectori de {model} pe acest dispozitiv: nu se trimite nimic pentru asta și e gratuit. Ce găsește o căutare merge în continuare la modelul conversației, ca la orice furnizor. Prima dată durează puțin.',
  'od.first': 'Descărcați mai întâi modelul ca să porniți asta.',
  'od.sttModel': 'Model pe acest dispozitiv',
  'od.sttNote':
    'Vocea ta e transformată în text de Whisper pe acest dispozitiv: înregistrarea nu e trimisă și e gratuit; textul merge apoi la modelul conversației ca orice tastezi. Whisper primește limba aplicației ({language}) și nu recunoaște alta: ca să dictezi în altă limbă, schimbă limba aplicației ({where}) sau alege un furnizor. Whisper base e mai rapid; Whisper small greșește mai rar (în rusă cam la jumătate), dar e de trei ori mai mare la descărcare și la lucru.',
  'od.messagesNote':
    'Un mesaj vocal e păstrat ca fișier al spațiului tău de lucru și transcris pe acest dispozitiv înainte ca asistentul să-și planifice răspunsul: înregistrarea rămâne aici, textul ei merge la modelul conversației.',
  'od.sttMissing': 'modelul nu este pe acest dispozitiv (descărcați-l din Setări → Voce)',
  'od.sttFailed':
    'modelul de pe acest dispozitiv nu a putut rula (poate browserului îi lipsește memoria)',
  'od.sttTimeout': 'modelul de pe acest dispozitiv a durat prea mult și a fost oprit',
  'od.sttAbsent':
    'Recunoașterea vorbirii e setată pe acest dispozitiv, dar {model} nu e aici - a fost șters, browserul l-a eliminat sau acesta e alt dispozitiv. Descarcă-l mai jos sau alege un furnizor: până atunci nu există recunoaștere a vorbirii.',
  'od.offline': 'Funcționează fără rețea: modelul și mediul său de execuție sunt păstrate aici.',
  'od.mayEvict':
    'Browserul îl poate elimina când dispozitivul rămâne fără spațiu - iar Safari, pentru un site neadăugat pe ecranul principal, după 7 zile fără vizită. Poate fi descărcat din nou.',
  'od.noSpace':
    'Nu e destul spațiu: browserul lasă acestui site {free}, iar modelul are nevoie de {size}. Eliberează spațiu sau alege un furnizor.',
  'od.deleteAskSearch':
    'Ștergi {model} ({size}) de pe acest dispozitiv? Căutarea după sens se oprește și vectorii ei se șterg. Îl poți descărca din nou și o poți porni.',
  'od.deleteAskVoice':
    'Ștergi {model} ({size}) de pe acest dispozitiv? Recunoașterea vorbirii pe acest dispozitiv se oprește până îl descarci din nou - niciun furnizor nu preia.',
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
  'app.crashed': 'Ceva nu a mers bine pe acest ecran.',
  'app.resetChat': 'Resetați această conversație',
  'pwa.offline':
    'Sunteți offline. Aplicația se deschide și fără rețea, dar răspunsurile au nevoie de o conexiune cu furnizorul.',
  'awr.status.idle': 'Inactiv',
  'awr.status.initializing': 'Se pregătește…',
  'awr.status.ready': 'Gata',
  'awr.status.running': 'Lucrez…',
  'awr.status.error': 'Pornirea a eșuat',
  'awr.history': 'Conversații',
  'awr.newChat': 'Conversație nouă',
  'awr.totalUsage': 'Tokenuri folosite în această conversație, pe tipuri',
  'awr.showHistory': 'Afișați conversațiile',
  'awr.close': 'Închideți',
  'awr.steps': { one: '{count} pas', few: '{count} pași', other: '{count} de pași' },
  'awr.toolCalls': {
    one: '{count} apel de instrument',
    few: '{count} apeluri de instrumente',
    other: '{count} de apeluri de instrumente',
  },
  'awr.answerThoughts': 'Gânduri despre răspuns',
  'awr.answerStopped': 'Oprit.',
  'awr.stepThoughts': 'Gânduri',
  'awr.usageTitle': 'Tokenuri folosite pentru acest răspuns, pe tipuri',
  'awr.planned': 'Plan',
  'awr.replanned': 'Plan modificat: {reason}',
  'awr.placeholder': 'Scrieți asistentului…  ( / pentru comenzi )',
  'awr.placeholderBusy': 'Spuneți-i ceva asistentului cât lucrează…',
  'awr.message': 'Mesaj',
  'awr.commands': 'Comenzi',
  'awr.commandsTitle': 'Comenzi ( / )',
  'awr.send': 'Trimiteți',
  'awr.steer': 'Trimiteți asistentului',
  'awr.stop': 'Opriți',
  'awr.dismiss': 'Închideți',
  'awr.elicitTitle': 'O întrebare de la un server MCP',
  'awr.elicitLead': 'Serverul MCP „{server}” vă cere un răspuns',
  'awr.elicitDuring': 'în timpul',
  'awr.elicitFrom': 'De la serverul „{server}”',
  'awr.elicitRequired': 'obligatoriu',
  'awr.elicitChoose': 'Alegeți…',
  'awr.elicitSubmit': 'Trimite',
  'awr.elicitDecline': 'Refuză',
  'awr.elicitErr.required': '{field} este obligatoriu.',
  'awr.elicitErr.tooShort': '{field} trebuie să aibă cel puțin {limit} caractere.',
  'awr.elicitErr.tooLong': '{field} poate avea cel mult {limit} caractere.',
  'awr.elicitErr.email': '{field} trebuie să fie o adresă de e-mail.',
  'awr.elicitErr.uri': '{field} trebuie să fie o adresă completă, de exemplu https://example.com.',
  'awr.elicitErr.date': '{field} trebuie să fie o dată.',
  'awr.elicitErr.dateTime': '{field} trebuie să fie o dată și o oră.',
  'awr.elicitErr.notNumber': '{field} trebuie să fie un număr.',
  'awr.elicitErr.notInteger': '{field} trebuie să fie un număr întreg.',
  'awr.elicitErr.belowMinimum': '{field} trebuie să fie {limit} sau mai mult.',
  'awr.elicitErr.aboveMaximum': '{field} trebuie să fie {limit} sau mai puțin.',
  'awr.elicitErr.notAnOption': '{field} trebuie să fie una dintre opțiuni.',
  'awr.elicitErr.tooFew': '{field}: alegeți cel puțin {limit}.',
  'awr.elicitErr.tooMany': '{field}: alegeți cel mult {limit}.',
  'awr.elicitFix': 'Câmpuri de corectat: {count}',
  'awr.elicitExpiresIn': 'Se anulează automat în {time}',
  'awr.elicitExpires': 'Se anulează automat dacă nu răspunde nimeni',
  'awr.elicitAutomatic':
    'O întrebare a serverului MCP „{server}” a primit un răspuns automat, iar apelul instrumentului său nu s-a încheiat: {reason}.',
  'awr.elicitReason.timeout': 'nimeni nu a răspuns la timp',
  'awr.elicitReason.stopped': 'rularea a fost oprită',
  'awr.elicitReason.caps': 'fuseseră deja puse prea multe întrebări',
  'awr.elicitReason.cannotShow': 'întrebarea nu poate fi afișată aici',
  'awr.elicitReason.subagent': 'un ajutor nu are voie să vă întrebe',
  'awr.elicitReason.invalidAnswer': 'răspunsul nu se potrivea cu formularul și nu a fost trimis',
  'awr.skillLead': 'Serverul „{server}” oferă abilitatea „{skill}”',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · alte fișiere: {count}',
  'awr.skillByUri': 'Nu este în lista serverului: asistentul a cerut-o după adresă.',
  'awr.skillNested':
    'Se află în abilitatea „{enclosing}”: permisiunea pentru aceea nu a permis-o pe aceasta.',
  'awr.skillPreview': 'Arată ce ar citi asistentul',
  'awr.skillFiles': 'Fișierele ei sunt citite ca text și nu sunt rulate niciodată: {paths}',
  'awr.skillFilesMore':
    'Fișierele ei sunt citite ca text și nu sunt rulate niciodată: {paths} și încă {count}',
  'awr.skillNote':
    'Instrucțiuni scrise de serverul „{server}”, nu de dvs. Ajung la asistent doar dacă permiteți, iar veți fi întrebat din nou dacă serverul le schimbă. Nu pot schimba regulile sau permisiunile asistentului.',
  'awr.skillAlways': 'Mereu pentru acest server',
  'awr.skillDeclined': 'persoana a refuzat abilitatea',
  'awr.appFrom': 'Aplicație de la serverul „{server}”',
  'awr.appSandboxed': 'izolată',
  'awr.appSandboxedOrigin': 'izolată pe propria origine',
  'awr.appSandboxOrigin':
    'Rulează pe propria origine, {origin}: stocarea ei este a ei, niciodată a acestei pagini.',
  'awr.appSandboxFallback':
    'Nu este pe o origine proprie ({reason}), deci nu poate rula în această aplicație.',
  'awr.appReason.config': 'adresa mediului izolat nu poate fi folosită',
  'awr.appReason.origins': 'declară prea multe origini',
  'awr.appReason.noAnswer': 'pagina mediului izolat nu a răspuns',
  'awr.appSandboxBroken':
    'Aplicația și-a reîncărcat cadrul, așa că a fost oprită. Reîncărcați-o ca să înceapă din nou.',
  'awr.appWaiting': 'vă așteaptă',
  'awr.appWaitingFocus': 'Mergi la ce așteaptă aplicația',
  'awr.appPromptsLabel': 'Ce așteaptă aplicația de la serverul „{server}”',
  'awr.appTag': 'aplicație',
  'awr.appsCount': 'Aplicații: {count}',
  'awr.appLoading': 'Se încarcă aplicația…',
  'awr.appFailed': 'Aplicația nu a putut fi afișată: {reason}',
  'awr.appUnavailable':
    'Serverul „{server}” nu este conectat, deci aplicația lui nu poate fi afișată.',
  'awr.appHidden': 'ascunsă',
  'awr.appShow': 'Arată',
  'awr.appMenu': 'Meniul aplicației',
  'awr.appReload': 'Reîncarcă aplicația',
  'awr.appOpenPanel': 'Deschide în panou',
  'awr.appTaller': 'Mai înaltă decât chatul - această aplicație derulează în cadrul ei.',
  'awr.appHide': 'Ascunde aplicația',
  'awr.appServedBy':
    'Servită de {server} ca {uri}. Nu poate citi acest chat, cheile sau fișierele dvs.',
  'awr.appInPanel': 'deschisă în panou',
  'awr.appBringBack': 'Adu înapoi',
  'awr.appClosePanel': 'Închide panoul',
  'awr.appPanelNote':
    'Conținut de la serverul „{server}”. Nu poate citi acest chat, cheile sau fișierele dvs.',
  'awr.appFrameName': 'Aplicație de la serverul {server}',
  'awr.appRan': 'Aplicația a rulat {names}',
  'awr.appRefused': 'refuzat',
  'awr.approvalLeadApp': 'Aplicația „{server}” vrea să ruleze',
  'awr.approvalFromAppRead':
    'Cerut de aplicație, nu de asistent. Acest instrument doar citește date pe serverul „{server}”.',
  'awr.approvalFromAppWrite':
    'Cerut de aplicație, nu de asistent. Acest instrument modifică date pe serverul „{server}”.',
  'awr.appLinkLead': 'Aplicația „{server}” vrea să deschidă un link. Îl deschideți?',
  'awr.appLinkNote':
    'Se deschide într-o filă nouă, în afara acestui chat. Verificați numele site-ului înainte să continuați.',
  'awr.appLinkOpen': 'Deschide',
  'awr.appMessageLead': 'Aplicația „{server}” vrea să pună un mesaj în caseta dvs. de mesaj',
  'awr.appMessageNote':
    'Nu se trimite nimic până nu trimiteți dvs., și îl puteți modifica întâi. Este textul aplicației, nu al dvs.',
  'awr.appMessageAccept': 'Pune în caseta de mesaj',
  'awr.appMessageDiscard': 'Renunță',
  'awr.model': 'Model',
  'awr.toolConsent': 'Permisiune pentru instrumente',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Nu întreba niciodată: rulează orice instrument, al asistentului și al unei aplicații; o regulă setată pentru un instrument se aplică în continuare',
  'awr.mode.askWrites': 'Întreabă',
  'awr.mode.askWritesHint':
    'Instrumentele care doar citesc rulează direct; întreabă înainte de tot ce rulează cod sau schimbă date',
  'awr.mode.askAll': 'Întreabă mereu',
  'awr.mode.askAllHint': 'Întreabă înainte de fiecare apel de instrument',
  'awr.mode.readOnly': 'Doar citire',
  'awr.mode.readOnlyHint': 'Doar instrumentele care citesc; restul sunt refuzate fără întrebare',
  'awr.timerRunning': 'Acest răspuns durează de',
  'awr.timerLast': 'Ultimul răspuns a durat',
  'awr.compacted': 'Conversația a fost rezumată ca să încapă · {before} → {after} tokenuri',
  'awr.group.commands': 'Comenzi',
  'awr.group.consent': 'Permisiuni',
  'awr.cmd.compact': 'Rezumați conversația pentru a face loc',
  'awr.cmd.new': 'Goliți această conversație',
  'awr.cmd.stop': 'Opriți răspunsul curent',
  'awr.cmd.autopilot': 'Rulează orice instrument fără să întrebe',
  'awr.cmd.ask': 'Întreabă înainte de instrumentele care rulează cod sau schimbă date',
  'awr.cmd.askAll': 'Întreabă înainte de fiecare apel de instrument',
  'awr.cmd.readOnly': 'Doar citire; schimbările sunt refuzate',
  'awr.historyEmpty': 'Nicio conversație salvată încă.',
  'awr.deleteChat': 'Ștergeți conversația',
  'awr.messagesCount': { one: '{count} mesaj', few: '{count} mesaje', other: '{count} de mesaje' },
  'awr.approvalLead': 'Asistentul vrea să ruleze',
  'awr.approve': 'Permiteți o dată',
  'awr.alwaysAllow': 'Permiteți mereu',
  'awr.deny': 'Refuzați',
  'awr.declinedReason': 'utilizatorul a refuzat',
  'awr.readOnlyTool': 'doar citire',
  'awr.consentWaiting': 'așteaptă răspunsul dumneavoastră',
  'awr.consentAllowed': 'permis',
  'awr.consentDenied': 'refuzat',
  'awr.consentDeniedReason': 'refuzat: {reason}',
  'awr.questionLead': 'Asistentul vă întreabă',
  'awr.questionSeveral': 'Alegeți una sau mai multe, apoi Trimiteți.',
  'awr.questionOther': 'Altceva…',
  'awr.questionOtherLabel': 'Răspunsul dumneavoastră',
  'awr.questionSkip': 'Săriți peste',
  'awr.questionExpiresIn': 'Dacă nu răspundeți, asistentul decide singur în {time}',
  'awr.questionRemote': 'Se răspunde în cealaltă filă, unde lucrează asistentul.',
  'awr.questionAutomatic': 'Asistentul a continuat fără răspunsul dumneavoastră: {reason}.',
  'awr.questionReasonTimeout': 'nimeni nu a răspuns la timp',
  'awr.questionReasonFailed': 'întrebarea nu v-a putut fi pusă',
  'awr.queuedWaiting': 'așteaptă următorul pas al asistentului',
  'awr.queuedForSessionTab': 'așteaptă ca cealaltă filă să termine',
  'awr.queuedForSessionRun': 'așteaptă să se termine celălalt răspuns',
  'awr.queuedForOtherTab': 'așteaptă ca cealaltă filă să îl preia',
  'awr.noteRound': 'ați spus între apelurile de instrumente',
  'awr.noteStep': 'ați spus după acest pas',
  'awr.noteFinal': 'ați spus înainte de răspuns',
  'awr.undelivered': {
    one: 'Nelivrat ({count} mesaj)',
    few: 'Nelivrat ({count} mesaje)',
    other: 'Nelivrat ({count} de mesaje)',
  },
  'awr.sendUndelivered': 'Trimiteți acum',
  'awr.discardUndelivered': 'Renunțați',
  'awr.remoteRunning':
    'Asistentul lucrează la această conversație în altă filă: urmăriți-l aici, scrieți-i sau opriți-l.',
  'awr.remoteWaitingConsent': 'Așteaptă răspunsul dumneavoastră în cealaltă filă.',
  'awr.remoteGone':
    'Fila în care asistentul lucra la această conversație s-a închis înainte ca el să termine.',
  'awr.sessionBusyTab': 'Se așteaptă ca cealaltă filă să termine această conversație…',
  'awr.sessionBusyRun': 'Se așteaptă să se termine celălalt răspuns din această conversație…',
  'awr.fromAnotherTab': 'din altă filă',
  'awr.failed': 'eșuat',
  'awr.toolCostTitle':
    'Tokenuri estimate ale argumentelor și ale rezultatului citit de model, plus durata apelului',
  'awr.tier.light': 'ușor',
  'awr.tier.standard': 'standard',
  'awr.tier.strong': 'puternic',
  'awr.tierReason.planned': 'Planificatorul a ales acest model pentru pas',
  'awr.tierReason.default':
    'Planificatorul nu a evaluat acest pas, așa că rulează pe modelul echilibrat',
  'awr.tierReason.fallback':
    'Modelul cerut de planificator nu este setat, așa că pasul este făcut de cel mai apropiat',
  'awr.escalation.blocked': 'a semnalat un obstacol',
  'awr.escalation.emptyResult': 'nu a dat niciun rezultat',
  'awr.escalation.toolArguments': 'argumentele apelurilor sale nu puteau fi citite',
  'awr.escalation.outputCut': 'răspunsul i-a fost tăiat',
  'awr.escalation.error': 'apelul modelului a eșuat',
  'awr.escalated': 'Predat unui model mai puternic: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Ce a scris încercarea anterioară',
  'awr.escalations': {
    one: '{count} predare',
    few: '{count} predări',
    other: '{count} de predări',
  },
  'awr.attemptTag': 'încercarea {n}',
  'awr.replayed': 'nu a rulat din nou',
  'awr.replayedTitle':
    'Acest apel reușise deja într-o încercare anterioară, așa că nu a rulat de două ori: modelul a primit rezultatul anterior',
  'awr.replanFailed': 'Planul nu a putut fi revizuit, așa că asistentul a continuat cu el',
  'awr.files': 'Fișiere',
  'awr.showFiles': 'Afișați fișierele',
  'awr.attachments': 'Atașamente',
  'awr.dropHint': 'Trageți fișierele aici pentru a le atașa',
  'awr.attach': 'Atașați fișiere',
  'awr.attachTitle': 'Atașați fișiere sau imagini (le puteți și lipi sau trage aici)',
  'awr.attachmentsOnly': '(atașamente)',
  'awr.binaryText': '{name} nu este un fișier text, așa că nu poate fi atașat ca text.',
  'awr.downscaledFrom': 'micșorată de la {size}',
  'awr.convertedFrom': 'convertit din {name}',
  'awr.tooManyImages': '{names}: nu a fost adăugat - într-un mesaj încap cel mult {max} imagini.',
  'awr.messageTooLarge': '{names}: nu a fost adăugat - mesajul ar depăși {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Text lipit · {count} caracter',
    few: 'Text lipit · {count} caractere',
    other: 'Text lipit · {count} de caractere',
  },
  'awr.dictatedText': {
    one: 'Text dictat · {count} caracter',
    few: 'Text dictat · {count} caractere',
    other: 'Text dictat · {count} de caractere',
  },
  'awr.inputLimit': {
    one: 'Un mesaj are cel mult {count} caracter',
    few: 'Un mesaj are cel mult {count} caractere',
    other: 'Un mesaj are cel mult {count} de caractere',
  },
  'awr.inputLimitReached': {
    one: 'Mesajul este plin: {count} caracter. Un text lipit mai lung se atașează ca fișier.',
    few: 'Mesajul este plin: {count} caractere. Un text lipit mai lung se atașează ca fișier.',
    other: 'Mesajul este plin: {count} de caractere. Un text lipit mai lung se atașează ca fișier.',
  },
  'awr.longTextRefused': {
    one: 'Textul este mai lung decât încape într-un mesaj ({count} caracter) - nu a fost inserat.',
    few: 'Textul este mai lung decât încape într-un mesaj ({count} caractere) - nu a fost inserat.',
    other:
      'Textul este mai lung decât încape într-un mesaj ({count} de caractere) - nu a fost inserat.',
  },
  'awr.inputLimitFull': {
    one: 'Mesajul este plin: {count} caracter.',
    few: 'Mesajul este plin: {count} caractere.',
    other: 'Mesajul este plin: {count} de caractere.',
  },
  'awr.pastedAsFile': {
    one: 'Textul lipit a fost atașat ca fișier: {count} caracter',
    few: 'Textul lipit a fost atașat ca fișier: {count} caractere',
    other: 'Textul lipit a fost atașat ca fișier: {count} de caractere',
  },
  'awr.dictatedAsFile': {
    one: 'Textul dictat a fost atașat ca fișier: {count} caracter',
    few: 'Textul dictat a fost atașat ca fișier: {count} caractere',
    other: 'Textul dictat a fost atașat ca fișier: {count} de caractere',
  },
  'awr.attachmentSaveFailed':
    '{names}: nu a putut fi salvat pe acest dispozitiv, așa că mesajul nu a fost trimis. Eliberați spațiu sau eliminați fișierul, apoi trimiteți din nou.',
  'awr.filesEmpty':
    'Încă nu există fișiere. Aici apar cele pe care le atașați și cele scrise de asistent.',
  'awr.download': 'Descărcați',
  'awr.delete': 'Ștergeți',
  'awr.memorySaved': 'Ținut minte',
  'awr.memoryUpdated': 'Memorie actualizată',
  'awr.memoryForgotten': 'Uitat',
  'awr.memoryUndo': 'Anulează',
  'awr.memoryUndone': 'Anulat',
  'awr.lessonSaved': 'Învățat',
  'awr.lessonUpdated': 'Lecție actualizată',
  'awr.lessonForgotten': 'Lecție uitată',
  'awr.preview': 'Previzualizare',
  'awr.remove': 'Eliminați {name}',
  'awr.noAttachmentsWhileBusy':
    'Nu se pot adăuga fișiere cât timp asistentul lucrează. Trimiteți-le cu următorul mesaj.',
  'awr.mediaImage': 'Imagine creată de asistent: {path}',
  'awr.mediaReferences': 'Referință: {names}',
  'awr.mediaReferencesUnused':
    'Nefolosită – acest model de imagini nu primește imagini de referință: {names}',
  'awr.imageOpen': 'Deschide imaginea {name}',
  'awr.imagePrevious': 'Imaginea anterioară',
  'awr.imageNext': 'Imaginea următoare',
  'awr.imageZoom': 'Mărime completă',
  'awr.imageCount': '{index} din {total}',
  'awr.filesWritten': 'Fișiere scrise în acest răspuns: {count}',
  'awr.filesNamed': 'Fișiere în acest răspuns: {count}',
  'awr.filesCount': 'Fișiere: {count}',
  'awr.showInFiles': 'Afișați în Fișiere',
  'awr.kind.image': 'Imagine',
  'awr.kind.text': 'Text',
  'awr.kind.file': 'Fișier',
  'awr.fileOpen': 'Deschideți {name}',
  'awr.fileLinkOpen': '{text} - deschideți fișierul {name}',
  'awr.fileDownload': 'Descărcați {name}',
  'awr.fileGone': 'nu mai este printre fișiere',
  'awr.fileNoPreview':
    'Acest tip de fișier nu are previzualizare. Descărcați-l pentru a-l deschide.',
  'awr.fileCut': 'Sunt afișate doar primele {chars} caractere. Descărcați fișierul pentru rest.',
  'awr.fileShowRest': 'Afișați restul',
  'awr.fileShowLess': 'Afișați mai puțin',
  'awr.fileRendered': 'Formatat',
  'awr.fileSource': 'Sursă',
  'awr.closePreview': 'Închideți previzualizarea',
  'awr.fileLines': 'Rânduri: {count}',
  'awr.htmlSourceNote': 'afișat ca text, nimic nu rulează',
  'awr.htmlFrameTitle': 'HTML scris de asistent',
  'awr.htmlSandboxed': 'izolat',
  'awr.htmlNoNetwork': 'fără rețea',
  'awr.htmlScriptsOff': 'scripturi dezactivate',
  'awr.htmlLinkedFiles': 'fișierele legate nu sunt încărcate: {names}',
  'awr.htmlTooLarge':
    'Această pagină este prea mare pentru previzualizare. Este afișat codul sursă.',
  'awr.htmlTaller': 'Mărește înălțimea previzualizării',
  'awr.htmlShorter': 'Micșorează înălțimea previzualizării',
  'awr.usageMedia': 'Imagini create: {count}',
  'awr.dictate': 'Dictează',
  'awr.dictateTitle': 'Dictare: vorbiți, apoi editați cuvintele înainte de trimitere',
  'awr.stopDictation': 'Oprește dictarea',
  'awr.micListening': 'Ascult — atingeți ca să terminați',
  'awr.listening': 'Ascult… atingeți din nou microfonul ca să terminați',
  'awr.transcribing': 'Se transcrie…',
  'awr.micDenied':
    'Microfonul este blocat pentru acest site. Permiteți-l în setările site-ului din browser (pictograma de lângă adresă), apoi încercați din nou.',
  'awr.micMissing': 'Nu s-a găsit niciun microfon pe acest dispozitiv.',
  'awr.micBusy': 'Microfonul este folosit de altă aplicație.',
  'awr.micUnsupported': 'Acest browser nu poate înregistra audio pe această pagină.',
  'awr.dictationFailed': 'Dictarea nu a mers.',
  'awr.recordVoiceMessage': 'Înregistrează un mesaj vocal',
  'awr.voiceMessage': 'Mesaj vocal',
  'awr.recording': 'Se înregistrează {elapsed}',
  'awr.recordingDone': 'Atașează înregistrarea',
  'awr.recordingCancel': 'Renunță la înregistrare',
  'awr.recordingLimit': 'Înregistrarea a atins durata maximă și s-a oprit; este atașată.',
  'awr.audioAttachment': 'Mesaj vocal {name}',
  'awr.transcriptOf': 'Transcrierea {name}',
  'awr.transcriptNote':
    'Ce s-a spus în înregistrarea dvs., așa cum a auzit modelul de vorbire în text. Pot exista greșeli.',
  'awr.readAloud': 'Ascultă',
  'awr.readAloudPause': 'Pauză',
  'awr.readAloudResume': 'Reia',
  'awr.readAloudStop': 'Oprește citirea',
  'awr.readAloudLoading': 'Se pregătește audio…',
  'awr.readAloudCode': 'Aici este un bloc de cod; nu se citește.',
  'awr.readAloudFailed': 'Nu a putut fi citit cu voce tare.',
}

export default ro
