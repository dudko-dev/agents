import type { Catalog } from '../en.ts'

/** Hrvatski. Persiranje (vi). */
const hr: Catalog = {
  'onb.title': 'Vaš asistent, ovdje u pregledniku',
  'onb.lead':
    'Povežite pružatelja modela vlastitim API ključem. Ključ je šifriran i spremljen na ovom uređaju, a šalje se samo tom pružatelju.',
  'onb.pick': 'Odaberite pružatelja',
  'onb.more': 'Ostale pružatelje možete povezati kasnije u postavkama.',
  'prov.google': 'Modeli Gemini. Postoji besplatna razina.',
  'prov.anthropic': 'Modeli Claude.',
  'prov.openai': 'Modeli GPT.',
  'prov.openrouter': 'Jedan ključ za modele mnogih tvrtki.',
  'prov.deepseek': 'Modeli DeepSeek.',
  'prov.qwen': 'Modeli Qwen tvrtke Alibaba Cloud.',
  'prov.kimi': 'Modeli Kimi tvrtke Moonshot AI.',
  'prov.local':
    'Vaš vlastiti poslužitelj: Ollama, LM Studio, llama.cpp, vLLM. Obično bez ključa; ako radi na ovom računalu, ništa ne napušta računalo.',
  'prov.localName': 'Lokalni poslužitelj',
  'prov.webllmName': 'Razgovor na ovom uređaju',
  'prov.webllm':
    'Model za razgovor u vašem pregledniku, jednom preuzet s Hugging Facea i GitHuba: bez ključa, a ono što mu napišete ostaje na uređaju. Samo razgovor - bez slika, pretraživanja weba ili glasa preko njega.',
  'key.title': 'Povezivanje: {provider}',
  'key.apiKey': 'API ključ',
  'key.getKey': 'Gdje nabaviti ključ',
  'key.show': 'Prikaži',
  'key.hide': 'Sakrij',
  'key.connect': 'Poveži',
  'key.checking': 'Provjeravam…',
  'key.back': 'Natrag',
  'key.note':
    'Kako bi provjerila ključ, aplikacija od pružatelja traži popis modela. Zatim se ključ šifriran sprema u ovom pregledniku.',
  'key.required': 'Ispunite ovo polje.',
  'key.region': 'Regija',
  'key.regionHint': 'Ključ radi samo u regiji u kojoj je izrađen.',
  'key.baseUrl': 'Adresa poslužitelja',
  'key.baseUrlHint':
    'Njegova adresa kompatibilna s OpenAI. Obični http samo na localhost ili 127.0.0.1.',
  'key.apiKeyOptional': 'API ključ (neobavezno)',
  'key.apiKeyOptionalHint': 'Samo ako ga poslužitelj traži. Šalje se samo na ovu adresu.',
  'key.window': 'Kontekstni prozor (tokeni)',
  'key.windowHint':
    'Upišite prozor s kojim je poslužitelj pokrenut (pomoć ispod kaže kako). Prazno: što poslužitelj navodi, inače 4.096.',
  'key.tools': 'Pozivi alata',
  'key.toolsHint': 'Ako niste sigurni, ostavite prvo: radi s bilo kojim modelom.',
  'key.images': 'Slike',
  'region.international': 'Međunarodna',
  'region.singapore': 'Međunarodna (Singapur)',
  'region.china': 'Kina',
  'region.beijing': 'Kina (Peking)',
  'opt.toolsPrompted': 'Putem uputa (bilo koji model)',
  'opt.toolsNative': 'Izvorno pozivanje funkcija',
  'opt.imagesNo': 'Modeli čitaju samo tekst',
  'opt.imagesYes': 'Modeli čitaju i slike',
  'local.note':
    'Da provjeri adresu, aplikacija od poslužitelja traži popis modela. Zatim se adresa i ključ šifrirani spremaju u ovaj preglednik.',
  'local.test': 'Testiraj vezu',
  'local.testing': 'Testiranje…',
  'local.testOk': 'Poslužitelj na {url} odgovara. Modeli: {count} - {models}',
  'local.help.title': 'Kako pokrenuti poslužitelj za ovu stranicu',
  'local.help.intro':
    'Aplikacija poziva poslužitelj izravno s ove stranice: ništa ne ide preko drugih. Pokrenite poslužitelj, dopustite mu ovu stranicu ({origin}), zatim gore upišite njegovu adresu.',
  'local.help.address': 'Adresa:',
  'local.help.allow': 'Dopustite mu ovu stranicu:',
  'local.help.ollamaMac': 'Aplikacija za macOS: pokrenite ovo, zatim ponovno pokrenite Ollama:',
  'local.help.ollamaLinux':
    'Usluga na Linuxu: pokrenite systemctl edit ollama.service, dodajte ovaj redak pod [Service], zatim systemctl daemon-reload i ponovno pokrenite Ollama:',
  'local.help.lmstudioApp':
    'U aplikaciji: Developer → Server Settings → Enable CORS. Ili pokrenite poslužitelj ovako:',
  'local.help.llamaNote':
    'Prihvaća svaku stranicu osim ako radi s --tools, --agent ili MCP; novije verzije slušaju na portu 9931.',
  'local.help.window':
    'Postavite kontekstni prozor koji poslužitelj stvarno koristi (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge i Firefox mogu pitati smije li ova stranica pristupiti uređajima u vašoj mreži: dopustite.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) ne dopušta web-stranici pristup poslužitelju na vašem računalu: koristite Chrome, Edge ili Firefox.',
  'local.help.lan':
    'Poslužitelj na drugom računalu u vašoj mreži (http://192.168…) odbijaju preglednici i sigurnosna pravila aplikacije: dajte mu https adresu.',
  'local.help.more': 'Više u vodiču aplikacije',
  'err.unauthorized': 'Pružatelj nije prihvatio ključ (401). Provjerite je li kopiran u cijelosti.',
  'err.forbidden': 'Ključ nema pristup ovome (403). Provjerite njegova dopuštenja.',
  'err.rateLimited': 'Pružatelj zasad odbija (429): previše zahtjeva ili je kvota potrošena.',
  'err.noBalance':
    'Pružatelj je odbio: stanje računa je potrošeno ({status}). Nadoplatite ga kod pružatelja i pokušajte ponovno.',
  'err.contentFilter':
    'Filtar sadržaja pružatelja odbio je ovaj zahtjev ({status}). Preoblikujte ga i pokušajte ponovno.',
  'err.notFound': 'Pružatelj ne poznaje ovu adresu (404).',
  'err.server': 'Pružatelj je odgovorio pogreškom ({status}). Pokušajte ponovno malo kasnije.',
  'err.network':
    'Pružatelj nije dostupan. Provjerite vezu; zahtjev može blokirati i proširenje preglednika.',
  'err.offline': 'Niste povezani s internetom. Povežite se i pokušajte ponovno.',
  'err.noModels': 'Ključ radi, ali pružatelj nema model za razgovor koji može pozivati alate.',
  'err.badResponse': 'Pružatelj je odgovorio drugačije nego što je aplikacija očekivala.',
  'err.invalidCredential':
    'Neki podaci nisu u obliku koji pružatelj koristi. Provjerite ih i pokušajte ponovno.',
  'err.localUnreachable':
    'Na {url} ništa nije odgovorilo. Provjerite radi li poslužitelj na toj adresi i portu. U Safariju web-stranica ne može doći do vašeg računala: koristite Chrome, Edge ili Firefox.',
  'err.localCors':
    'Poslužitelj na {url} odgovorio je, ali je odbio ovu stranicu (CORS). Dopustite mu {origin} - {fix} - i ponovno ga pokrenite.',
  'err.localBlocked':
    'Preglednik ne dopušta ovoj stranici pristup {url}. Dopustite pristup mreži ili ovom uređaju u postavkama stranice (uz adresnu traku), pa pokušajte ponovno.',
  'err.localUrlInvalid': 'Ovo nije adresa poslužitelja. Upišite npr. http://localhost:11434/v1.',
  'err.localUrlScheme': 'Mogu se koristiti samo adrese http:// i https://.',
  'err.localUrlInsecure':
    'Obični http radi samo na localhost ili 127.0.0.1 (ovo računalo): drugdje ga preglednici odbijaju sa stranice https, kao i sigurnosna pravila aplikacije. Za poslužitelj na drugom računalu koristite https.',
  'err.localUrlUserinfo':
    'Ne stavljajte korisničko ime ni lozinku u adresu: ključ upišite u njegovo polje.',
  'err.localUrlQuery': 'Upišite adresu bez ? ili #.',
  'err.localUrlOutside':
    'Aplikacija nije poslala zahtjev izvan adrese poslužitelja ({base}): ključ dobiva samo ta adresa.',
  'err.localWindow': 'Kontekstni prozor je broj tokena, od 2.048 naviše.',
  'err.localNoModels':
    'Poslužitelj odgovara, ali nema nijedan model za razgovor. Najprije preuzmite ili učitajte jedan (npr. ollama pull llama3.2).',
  'err.localRun':
    'Vaš lokalni poslužitelj nije odgovorio. Provjerite radi li još i prihvaća li ovu stranicu (Postavke → Pružatelji → Lokalni poslužitelj).',
  'err.run':
    'Odgovor nije bilo moguće dovršiti. Pokušajte ponovno; ako se ponavlja, provjerite pružatelja i njegove modele u postavkama.',
  'tiers.title': 'Modeli',
  'tiers.providerTitle': 'Modeli pružatelja {provider}',
  'tiers.lead': 'Odabrani za vas iz ponude pružatelja {provider}. Svaki možete promijeniti.',
  'tiers.leadAll':
    'Odabrani za vas iz ponude vaših pružatelja. Za svaku ulogu možete odabrati bilo koji model bilo kojeg od njih.',
  'tiers.providerLead':
    'Model koji {provider} daje svakoj ulozi. Odaberite jedan od njegovih modela da biste ga koristili za tu ulogu.',
  'tiers.allRoles': 'Uloge kod svih pružatelja',
  'tiers.smart': 'Pametni',
  'tiers.smartHint': 'Planira posao i piše odgovor.',
  'tiers.medium': 'Uravnoteženi',
  'tiers.mediumHint': 'Obavlja većinu posla.',
  'tiers.cheap': 'Brzi',
  'tiers.single':
    'Razgovor koristi {model} za sve. Ova tri ponovno vrijede kada u razgovoru odaberete „Automatski“.',
  'tiers.cheapHint': 'Jednostavni koraci po najnižoj cijeni.',
  'tiers.acrossHint':
    'Svaka se uloga bira među svim vašim pružateljima: najjači model za „Pametni”, najisplativiji za „Uravnoteženi”, najjeftiniji za „Brzi”. Svaki poziv ide svojem pružatelju, s njegovim vlastitim ključem.',
  'tiers.fallback':
    'Model koji ste odabrali, {model} ({provider}), sada nije dostupan, pa se za ovu ulogu koristi „Automatski”.',
  'tiers.inUse': 'U upotrebi',
  'tiers.inUseHere': 'U upotrebi',
  'tiers.inUseElsewhere': 'U upotrebi: {model} · {provider}',
  'tiers.auto': 'Automatski',
  'tiers.chooseHere': 'Odaberite model…',
  'tiers.window': 'kontekst: {tokens} tokena',
  'tiers.count': {
    one: '{count} prikladan model',
    few: '{count} prikladna modela',
    other: '{count} prikladnih modela',
  },
  'tiers.reused':
    'Ovaj pružatelj ima manje od tri prikladna modela, pa jedan model obavlja više uloga.',
  'tiers.updated': 'Popis od {date}',
  'tiers.refresh': 'Osvježi popis',
  'tiers.continue': 'Započni razgovor',
  'unavail.message': 'Model {model} ({tier}) nije dostupan s ovim ključem.',
  'unavail.noBalance': '{model} ({tier}): stanje računa kod pružatelja {provider} je potrošeno.',
  'unavail.refused': '{model} ({tier}): {provider} nije prihvatio ključ.',
  'unavail.action': 'Odaberite drugi model',
  'reason.newest': 'najnoviji {family}',
  'reason.newestPreview': 'najnoviji {family}, probna inačica',
  'reason.cheapest': 'najjeftiniji od onih koji pozivaju alate',
  'reason.priciest': 'najskuplji, pa vjerojatno i najsposobniji',
  'reason.middle': 'cijenom između ostala dva',
  'reason.nearest': 'najbliži od preostalih',
  'reason.reused': 'isti kao „{tier}”',
  'reason.only': 'jedini prikladan model',
  'reason.override': 'vaš odabir',
  'reason.across': '{reason}, najbolji među vašim pružateljima za ovu ulogu',
  'chat.emptyTitle': 'Kako mogu pomoći?',
  'chat.emptyLead':
    'Pitajte na bilo kojem jeziku. Za točne odgovore — zbrojeve, datume, sređivanje popisa — mogu pokrenuti mali program.',
  'chat.try1': 'Koliko je dana ostalo do kraja godine?',
  'chat.try2':
    'Poredaj ovaj popis i ukloni ponavljanja: kruška, jabuka, smokva, jabuka, kivi, kruška',
  'chat.try3': 'Pomozi mi napisati pristojno odbijanje poziva',
  'chat.settings': 'Postavke',
  'chat.provider': 'Pružatelj',
  'chat.auto': 'Automatski',
  'chat.autoAcross': 'Automatski kod svih pružatelja',
  'chat.autoAcrossShort': 'Automatski · svi',
  'chat.allModels': 'Svi modeli…',
  'files.add': 'Dodaj datoteke',
  'files.downloadAll': 'Preuzmi sve (.zip)',
  'files.clear': 'Izbriši sve datoteke',
  'files.clearConfirm': 'Izbrisati sve datoteke s ovog uređaja? To se ne može poništiti.',
  'files.note': 'Datoteke ostaju u ovom pregledniku. Asistent ih može čitati i stvarati nove.',
  'files.tooLarge': 'Datoteka {name} veća je od {mb} MB pa nije dodana.',
  'files.tooManyPixels': 'Slika {name} ima više od {mp} megapiksela pa nije dodana.',
  'files.originalNotKept':
    'Datoteka {name} veća je od {mb} MB pa je na ovom uređaju spremljen samo njezin tekst - izvornik nije spremljen.',
  'files.quota':
    'U ovom pregledniku više nema mjesta za {name}. Izbrišite neke datoteke i pokušajte ponovno.',
  'files.failed': 'Datoteku {name} nije bilo moguće spremiti.',
  'files.zipTooLarge':
    'Datoteke zajedno imaju više od {mb} MB: to je previše za jednu arhivu u ovom pregledniku. Preuzmite ih jednu po jednu.',
  'files.zipFailed': 'Arhivu nije bilo moguće izraditi.',
  'pdf.scanSeen': 'Sken · stranice koje asistent vidi: {shown} od {total}',
  'pdf.scanNoImages': 'Sken · ovaj model chata ne čita slike, pa ga asistent ne vidi',
  'pdf.mixedSeen': 'Skenirane stranice koje asistent vidi kao slike: {shown} od {pages}',
  'pdf.mixedNoImages': 'Skenirane stranice koje ovaj model chata ne može pročitati: {pages}',
  'pdf.scanReading': 'Čita se sken {name}: stranica {page} od {total}',
  'pdf.scanStop': 'Zaustavi',
  'pdf.scanUnreadable':
    'Ovaj PDF je sken i nijedna njegova stranica nije se mogla pročitati kao slika.',
  'pdf.scanProtected':
    'Ovaj je PDF zaštićen lozinkom ili ograničenjima, pa se njegove skenirane stranice ovdje ne mogu pročitati. Kopija spremljena bez zaštite (na primjer, ispisana u PDF) može se pročitati.',
  'pdf.scanStopped': 'Zaustavljeno: ništa iz {name} nije priloženo.',
  'pdf.failed':
    'Ovaj PDF nije bilo moguće pročitati. Možda je oštećen, zaštićen lozinkom ili prevelik.',
  'att.noImages':
    'Model razgovora ne može čitati slike. Odaberite drugi model u Postavkama ili opišite sliku riječima.',
  'att.noFiles':
    'Model razgovora ne može čitati ovu vrstu datoteke. Umjesto toga zalijepite njezin tekst.',
  'img.title': 'Slike',
  'img.lead':
    'Asistent može izrađivati slike pomoću modela za slike povezanog pružatelja. Svaku sliku plaćate svojim ključem.',
  'img.off': 'Isključeno',
  'img.model': 'Model za slike',
  'img.auto': 'Automatski: {model}',
  'img.none':
    'Nijedan od povezanih pružatelja ovdje ne može izrađivati slike. Mogu Google AI, OpenAI i OpenRouter.',
  'img.noModel': 'Ovaj ključ za {provider} nema nijedan model za slike.',
  'img.pictures': 'Kad zatražim sliku',
  'img.picturesAsk': 'Pitaj me',
  'img.picturesGenerate': 'Uvijek generiraj',
  'img.picturesDraw': 'Uvijek nacrtaj',
  'img.picturesNote':
    '„Pitaj me”: jednom po razgovoru asistent pita treba li generirati sliku (troši kvotu slika ovog ključa) ili je nacrtati kao SVG.',
  'img.references':
    'Za sliku vas ili nečega što pokažete (priložena fotografija, slika iz vaših datoteka) asistent šalje tu sliku usluzi {provider} zajedno s opisom, kako bi joj rezultat bio sličan.',
  'img.noReferences':
    'Ovaj model slika radi samo s riječima: ne može koristiti priloženu fotografiju, pa slika vas neće nalikovati vama.',
  'img.refused': 'Slika nije izrađena. {reason}',
  'search.title': 'Pretraživanje weba',
  'search.lead':
    'Asistent može potražiti stvari na webu kad pitanje traži aktualne činjenice. Rezultati se prikazuju ispod njegova koraka, a odgovor ih navodi; rezultat se otvara u novoj kartici. Sama aplikacija ne dohvaća nijednu stranicu.',
  'search.on': 'Pretraži web',
  'search.model': 'Model koji pretražuje',
  'search.noModel': 'Ovaj ključ za {provider} nema nijedan model koji može pretraživati.',
  'search.sends':
    'Pretraživanje šalje pružatelju {provider} samo upit koji asistent napiše - nikad vaš razgovor ni vaše datoteke - s vašim ključem za {provider}.',
  'search.costGoogle':
    'Svako pretraživanje kratak je poziv Geminiju s Google Searchom. Googleova besplatna razina dopušta oko 20 pretraživanja dnevno po modelu i ključu; neki modeli i noviji računi nemaju besplatnih pretraživanja.',
  'search.costAnthropic':
    'Anthropic naplaćuje 10 USD za 1.000 pretraživanja. Administrator računa može isključiti pretraživanje weba.',
  'search.costOpenai':
    'OpenAI naplaćuje 10 USD za 1.000 pretraživanja s modelom koji rasuđuje, 25 USD bez njega.',
  'search.costOpenrouter':
    'OpenRouter svako pretraživanje naplaćuje s vaših kredita (oko 0,007 USD s pretraživanjem Exa), i s besplatnim modelom.',
  'search.costKimi': 'Moonshot AI naplaćuje 0,005 USD po pretraživanju.',
  'search.costQwen':
    'Model Studio naplaćuje svako pretraživanje: 10 USD za 1.000 u Singapuru, oko 0,57 USD za 1.000 u Pekingu.',
  'search.tokens':
    'Tokeni modela za pretraživanje dolaze povrh toga; broje se u potrošnju odgovora, naknade po pretraživanju ne.',
  'search.failed':
    'Pretraživanje weba nije provedeno ({model}). {reason} Odgovor je nastavljen bez njega.',
  'search.quota':
    'Kvota pretraživanja ovog modela s ovim ključem zasad je potrošena ({status}) ili je plan ključa nema.',
  'search.notOffered':
    'Ovaj model nije dostupan ovom ključu ({status}): odaberite drugi model za pretraživanje.',
  'search.disabled':
    'Pretraživanje weba isključeno je za ovaj račun; njegov administrator može ga uključiti.',
  'search.action': 'Postavke pretraživanja weba',
  'voice.title': 'Glas',
  'voice.lead': 'Govorite umjesto tipkanja i slušajte odgovore.',
  'voice.stt': 'Govor u tekst',
  'voice.sttNone':
    'Nijedan vaš pružatelj ovdje ne pretvara govor u tekst (Google, OpenAI i OpenRouter to rade).',
  'voice.sttModel': 'Model govora u tekst',
  'voice.sttSends':
    'Snimka ide na {provider} s vašim ključem, samo kad koristite mikrofon. Ne čuva se na ovom uređaju osim ako je ne pošaljete kao glasovnu poruku.',
  'voice.sttCostOpenai':
    'OpenAI naplaćuje po minuti zvuka: oko $0.003 (gpt-4o-mini-transcribe) do $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google naplaćuje zvuk kao ulazne tokene modela (oko 25 u sekundi); besplatni ključ ima dnevno ograničenje.',
  'voice.sttCostOpenrouter':
    'Na ovom se uređaju snimka pretvara u WAV datoteku; OpenRouter je prosljeđuje pružatelju odabranog modela, od kojeg se traži da zapiše samo ono što je rečeno. Naplaćuje se kao audio ulaz tog modela, po cijenama koje OpenRouter za njega navodi.',
  'voice.dictation': 'Diktiranje: mikrofon u polju poruke',
  'voice.engine': 'Prepoznaje',
  'voice.engineProvider': '{provider}, s vašim ključem',
  'voice.engineBrowser': 'Vlastita govorna usluga preglednika',
  'voice.engineBrowserNote':
    'S uslugom preglednika vaš glas ide proizvođaču preglednika – Googleu u Chromeu, Appleu u Safariju – a ne pružatelju kojeg ste povezali.',
  'voice.messages': 'Glasovne poruke',
  'voice.messagesNote':
    '{provider} pretvara glasovnu poruku u tekst prije nego što je asistent pročita; snimka se čuva s vašim datotekama.',
  'voice.readTitle': 'Čitanje naglas',
  'voice.read': 'Gumb Poslušaj uz svaki odgovor',
  'voice.readBy': 'Čita',
  'voice.readDevice': 'Glasovi ovog uređaja (besplatno)',
  'voice.readDeviceNote':
    'Većina glasova preglednika nalazi se na ovom uređaju i radi bez mreže; mrežni glas (označen) šalje tekst proizvođaču preglednika.',
  'voice.online': 'mrežni',
  'voice.readProvider': 'Glas pružatelja {provider}',
  'voice.readSends':
    'Tekst odgovora ide na {provider} s vašim ključem svaki put kad pritisnete Poslušaj.',
  'voice.ttsModel': 'Model teksta u govor',
  'voice.ttsCostOpenai':
    'OpenAI naplaćuje pročitani tekst: oko $0.015 po minuti (gpt-4o-mini-tts), $15 za milijun znakova (tts-1).',
  'voice.ttsCostGoogle':
    'Google naplaćuje govor kao izlazne tokene modela; besplatni ključ ima dnevno ograničenje.',
  'voice.voice': 'Glas',
  'voice.voiceDefault': 'zadani glas preglednika',
  'voice.noDeviceVoice':
    'Ovaj preglednik nema glas za ovaj jezik: odgovori se čitaju zadanim glasom.',
  'voice.cannotRead':
    'Ovaj preglednik ne može čitati naglas. Odaberite glas pružatelja ili drugi preglednik.',
  'voice.failed': 'Govor u tekst nije uspio: {reason}',
  'voice.readFailed': 'Čitanje naglas nije uspjelo: {reason}',
  'voice.notTranscript':
    'Model nije odgovorio prijepisom onoga što je rečeno: odaberite drugi model govora u tekst u Postavke → Glas.',
  'voice.unreadable': 'Ovaj preglednik nije mogao pročitati snimku.',
  'voice.tooLong': 'Snimka je dulja od 5 minuta.',
  'set.title': 'Postavke',
  'set.back': 'Natrag na razgovor',
  'set.closeConfirm': 'Zatvoriti bez spremanja? Ono što ste upisali u obrazac bit će izgubljeno.',
  'set.language': 'Jezik',
  'set.languageAuto': 'Automatski: {language}',
  'set.providers': 'Pružatelji',
  'set.operator': 'Odgovara u razgovoru',
  'set.useForChat': 'Koristi u razgovoru',
  'set.connected': 'Povezano',
  'set.connect': 'Poveži',
  'set.recheck': 'Provjeri ključ',
  'set.keyOk': 'Ključ radi.',
  'set.remove': 'Ukloni ključ',
  'set.removeConfirm': 'Ukloniti ključ za {provider} s ovog uređaja?',
  'set.models': 'Modeli',
  'set.data': 'Vaši podaci',
  'set.dataText':
    'Ključevi, razgovori i postavke ostaju u ovom pregledniku. Poruke idu samo pružateljima čiji modeli odgovaraju u razgovoru, svakome s njegovim vlastitim ključem.',
  'set.dataFiles':
    'Datoteke koje dodate i koje zapiše asistent također se čuvaju u ovom pregledniku i brišu se zajedno sa svim ostalim.',
  'set.deleteAll': 'Izbriši sve na ovom uređaju',
  'set.deleteAllText':
    'Uklanja iz ovog preglednika vaše ključeve, razgovore, popise modela i postavke te izvanmrežnu kopiju aplikacije. Pružatelji ništa od toga ne čuvaju.',
  'set.deleteAllConfirm':
    'Izbrisati vaše ključeve, razgovore, popise modela i postavke s ovog uređaja? To se ne može poništiti.',
  'legal.note': 'Besplatno i otvorenog koda, pruža se takvo kakvo jest, bez jamstva.',
  'legal.terms': 'Uvjeti korištenja',
  'legal.support': 'Podrška projektu',
  'set.deleteAllGo': 'Izbriši sve',
  'bk.backUpFirst': 'Najprije sigurnosna kopija',
  'bk.title': 'Sigurnosna kopija',
  'bk.lead':
    'Jedna datoteka s vašim razgovorima, postavkama, odabranim modelima, vještinama i MCP poslužiteljima – i, ako želite, s datotekama i ključevima. Čuvajte je izvan ovog preglednika: u Datotekama, u oblaku ili na računalu.',
  'bk.ios':
    'Na iPhoneu i iPadu svaka kopija aplikacije na početnom zaslonu ima vlastite ključeve, razgovore i datoteke: ponovno dodana kopija počinje prazna, a uklanjanje kopije briše sve što sadrži. Za prijelaz na novu kopiju napravite sigurnosnu kopiju u staroj i vratite je u novoj.',
  'bk.last': 'Zadnja sigurnosna kopija: {date}',
  'bk.never': 'Zadnja sigurnosna kopija: još nije bilo',
  'bk.backUp': 'Napravi sigurnosnu kopiju',
  'bk.restore': 'Vrati iz sigurnosne kopije',
  'bk.start': 'Prelazite s druge kopije aplikacije? Ovdje vratite njezinu sigurnosnu kopiju.',
  'bk.includeFiles': 'Uključi datoteke',
  'bk.filesCount': 'Datoteke: {count}, {size}',
  'bk.passphraseTitle': 'Ključevi (neobavezno)',
  'bk.passphrase': 'Lozinka-fraza',
  'bk.passphraseAgain': 'Lozinka-fraza ponovno',
  'bk.passphraseHint':
    'Najmanje {min} znakova. Nekoliko nepovezanih riječi lako je zapamtiti, a teško pogoditi.',
  'bk.strength.weak': 'Jačina: slaba',
  'bk.strength.fair': 'Jačina: srednja',
  'bk.strength.strong': 'Jačina: jaka',
  'bk.noKeys':
    'Bez lozinke-fraze ključevi nisu u ovoj sigurnosnoj kopiji – nakon vraćanja unijet ćete ih ponovno.',
  'bk.withKeys':
    'Vaši ključevi i vrijednosti MCP zaglavlja idu u sigurnosnu kopiju, šifrirani ovom lozinkom-frazom. Bez nje ih nitko ne može pročitati, pa ni ova aplikacija. Lozinku-frazu čuvajte odvojeno od datoteke.',
  'bk.oauthNote':
    'Prijave na MCP poslužitelje nikad nisu u sigurnosnoj kopiji: nakon vraćanja prijavite se ponovno.',
  'bk.download': 'Preuzmi sigurnosnu kopiju',
  'bk.saved': 'Spremljeno kao {name}. Čuvajte je izvan ovog preglednika.',
  'bk.err.short': 'Lozinka-fraza kraća je od {min} znakova.',
  'bk.err.mismatch': 'Dvije lozinke-fraze nisu iste.',
  'bk.err.files':
    'Vaše datoteke zajedno imaju više od {mb} MB: previše za jednu sigurnosnu kopiju. Isključite „Uključi datoteke” ili najprije izbrišite neke datoteke.',
  'bk.err.failed': 'Sigurnosnu kopiju nije bilo moguće napraviti. Ništa nije spremljeno.',
  'bk.restoreLead':
    'Odaberite datoteku sigurnosne kopije ove aplikacije. Ništa se ne zapisuje prije nego što vidite što je u njoj.',
  'bk.choose': 'Odaberi datoteku sigurnosne kopije',
  'bk.made': 'Napravljeno {date}.',
  'bk.part.chats': 'Razgovori: {count}',
  'bk.part.settings': 'Postavke (vaše se zamjenjuju)',
  'bk.part.models': 'Odabrani modeli: {count}',
  'bk.part.skills': 'Vještine: {count}',
  'bk.part.mcp': 'MCP poslužitelji: {count}',
  'bk.part.memory': 'Bilješke: {count}',
  'bk.part.lessons': 'Lekcije: {count}',
  'bk.part.bad': 'Ovaj dio nije prošao provjere i izostavlja se.',
  'bk.replaceSkills': 'Zamijeni moje vještine istog naziva: {names}',
  'bk.merge':
    'Razgovori i datoteke dodaju se uz vaše i ništa vaše se ne prepisuje. Razgovor koji postoji na oba mjesta ostaje u novijoj verziji.',
  'bk.keysInside': 'Ključevi su u ovoj sigurnosnoj kopiji, zaštićeni lozinkom-frazom.',
  'bk.keysOutside': 'Ključevi nisu u ovoj sigurnosnoj kopiji – unijet ćete ih ponovno.',
  'bk.keysPassphrase': 'Lozinka-fraza sigurnosne kopije',
  'bk.restoreNow': 'Vrati',
  'bk.restoreNoKeys': 'Vrati bez ključeva',
  'bk.err.notBackup': 'Ova datoteka nije sigurnosna kopija ove aplikacije.',
  'bk.err.damaged':
    'Ova sigurnosna kopija oštećena je ili izmijenjena i ne može se pročitati. Ništa nije vraćeno.',
  'bk.err.tooLarge': 'Ova je datoteka veća nego što sigurnosna kopija ove aplikacije može biti.',
  'bk.err.newer':
    'Ovu sigurnosnu kopiju napravila je novija verzija aplikacije. Ponovno učitajte aplikaciju da se ažurira pa pokušajte ponovno.',
  'bk.err.needPassphrase': 'Upišite lozinku-frazu sigurnosne kopije ili vratite bez ključeva.',
  'bk.err.passphrase':
    'Ova lozinka-fraza ne otvara ključeve ove sigurnosne kopije. Ništa nije vraćeno.',
  'bk.err.write':
    'ovaj dio nije bilo moguće zapisati (je li pohrana puna?) i ništa od njega nije zadržano.',
  'bk.done': 'Vraćeno. Ponovno pokrenite aplikaciju da vidite sve.',
  'bk.res.chats':
    'Razgovori: dodano – {added}, ažurirano – {updated}, ostavljeno kako je bilo – {kept}.',
  'bk.res.files':
    'Datoteke: dodano – {added} (od toga uz datoteku istog naziva – {renamed}), već su bile tu – {same}.',
  'bk.res.skills': 'Vještine: dodano – {added}, zamijenjeno – {replaced}, vaših zadržano – {kept}.',
  'bk.res.mcp': 'MCP poslužitelji: dodano – {added}, već su bili tu – {kept}.',
  'bk.res.mcpAllow':
    'Vraćeni MCP poslužitelji vraćaju „Uvijek dopusti” za neke svoje alate ({count}). Provjerite ih u Postavkama, MCP poslužitelji.',
  'bk.res.memory': 'Bilješke: dodano {added}, {kept} je već bilo ovdje.',
  'bk.res.memoryFull': 'Bilješke su pune: izostavljeno {count}.',
  'bk.res.lessons': 'Lekcije: dodano {added}, {kept} je već bilo ovdje.',
  'bk.res.lessonsFull': 'Lekcije su pune: izostavljeno {count}.',
  'bk.res.models': 'Odabrani modeli: vraćeni.',
  'bk.res.settings': 'Postavke: vraćene.',
  'bk.res.keys': 'Ključevi: vraćeno – {added}, zadržano – {kept} (ovaj uređaj ima vlastite).',
  'bk.res.noKeys': 'Nijedan ključ nije vraćen: unesite ih ponovno u Postavke, Pružatelji.',
  'bk.res.signIn':
    'MCP poslužitelji s prijavom: prijavite se ponovno u Postavke, MCP poslužitelji.',
  'bk.res.noHeaders':
    'MCP poslužitelji čije vrijednosti zaglavlja nisu bile u sigurnosnoj kopiji ne mogu se povezati: uklonite ih i ponovno dodajte s vrijednostima.',
  'bk.restart': 'Ponovno pokreni aplikaciju',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplikacija i podaci',
  'common.cancel': 'Odustani',
  'device.title': 'Modeli na ovom uređaju',
  'device.lead':
    'Razgovarajte s modelom koji radi u ovom pregledniku, na grafičkom čipu uređaja (WebGPU): preuzmite ga jednom s Hugging Facea i GitHuba i radi i bez veze. Manji i sporiji od modela u oblaku, s kratkim pamćenjem razgovora. Samo razgovor - bez slika, pretraživanja weba ili glasa preko njega.',
  'device.checking': 'Provjeravamo što ovaj uređaj može pokrenuti…',
  'device.noWebgpu':
    'Ovaj preglednik ne može pokrenuti model na ovom uređaju: nema WebGPU. Imaju ga novije verzije Chromea i Edgea te Safari 26. Ništa nije preuzeto.',
  'device.noAdapter':
    'Ovaj preglednik ima WebGPU, ali nema grafički čip koji smije koristiti za model (možda je isključen ili čip nije podržan). Ništa nije preuzeto.',
  'device.memoryUnknown':
    'Ovaj preglednik ne kaže koliko memorije uređaj ima, pa se nude samo modeli kojima treba najviše {limit} grafičke memorije.',
  'device.size': 'Preuzimanje {size} · treba {memory} grafičke memorije',
  'device.bits': '{bits}-bitna verzija',
  'device.window1k': 'kratko pamćenje: 1024 tokena',
  'device.math32': 'verzija za grafičke čipove bez 16-bitnih brojeva',
  'device.noF16':
    'Ne na ovom uređaju: njegovom grafičkom čipu nedostaju 16-bitni brojevi koje ova verzija treba.',
  'device.tooBig': 'Prevelik za memoriju ovog uređaja.',
  'device.unknownRow':
    'Ovdje se ne nudi: preglednik ne kaže ima li uređaj dovoljno memorije za njega.',
  'device.showAll': 'Prikaži sve modele',
  'device.download': 'Preuzmi',
  'device.resume': 'Nastavi preuzimanje',
  'device.downloaded': 'Na uređaju',
  'device.partial': 'Djelomično preuzeto',
  'device.progress': 'Preuzimanje i pokretanje: {percent} %',
  'device.stop': 'Zaustavi preuzimanje',
  'device.stopped': 'Zaustavljeno. Preuzeto ostaje na uređaju: nastavak preuzima samo ostatak.',
  'device.failed': 'Model se nije mogao pokrenuti na ovom uređaju.',
  'device.failedNetwork':
    'Preuzimanje je prekinuto (veza ili poslužitelj). Preuzeto je sačuvano: nastavak preuzima samo ostatak.',
  'device.failedGpu':
    'Grafički čip ovog uređaja nije mogao pokrenuti model (premalo memorije ili nije podržan). Pokušajte manji.',
  'device.ready': '{model} je spreman: odgovara na ovom uređaju.',
  'device.kept': 'Ovaj preglednik čuva model dok ga ne izbrišete.',
  'device.mayEvict':
    'Preglednik nije obećao da će ga čuvati: kad uređaju ponestane mjesta, može izbrisati model - tada ga ovdje ponovno preuzmite.',
  'device.continue': 'Nastavi',
  'device.delete': 'Izbriši model',
  'device.deleteConfirm':
    'Izbrisati {model} s ovog uređaja? Ponovno preuzimanje preuzima sve iznova.',
  'device.consentTitle': 'Preuzeti {model}?',
  'device.consentText':
    'Oko {size} preuzet će se s {hosts} (datoteke modela i njegova biblioteka) i čuvati na ovom uređaju, u ovom pregledniku - na ograničenoj vezi to troši podatke. Nakon toga ovaj model odgovara na uređaju: ono što mu napišete ne šalje se nikamo. Aplikacija i dalje šalje ono što ste uključili - modele drugih pružatelja, vaše MCP poslužitelje, pretraživanje weba. Model ovdje možete izbrisati bilo kada.',
  'device.consentRuntime':
    'Aplikacija na ovom uređaju čuva i svoj pogon za razgovor ({size}), kako bi model radio izvan mreže i nakon ažuriranja aplikacije. Briše se zajedno s posljednjim modelom.',
  'device.consentLicence': 'Preuzimanjem prihvaćate licencu modela:',
  'device.licenceLabel': 'Njegova licenca:',
  'device.nonCommercial':
    'Nije za komercijalnu upotrebu: njegova licenca dopušta samo istraživanje i procjenu.',
  'device.commercialLimited':
    'Komercijalna upotreba samo za organizacije s godišnjim prihodom ispod 10 milijuna dolara (prema njegovoj licenci).',
  'device.licenceOnCard': 'pročitajte je na kartici modela',
  'device.consentOk': 'Preuzmi {size}',
  'device.remove': 'Ukloni, s modelima',
  'device.removeConfirm':
    'Ukloniti „Razgovor na ovom uređaju” i izbrisati sve modele preuzete na ovaj uređaj?',
  'mem.title': 'Memorija',
  'mem.lead':
    'Vlastita memorija asistenta, čuva se na ovom uređaju. Asistent je vodi sam: bilješke o onome što će pomoći u nekom kasnijem razgovoru – vaši projekti, donesene odluke, što više volite – i lekcije o tome kako se ovdje nešto radi. Bilješke idu modelu koji odgovara uz svaki zahtjev; lekcija samo kada je asistent odabere (dotad samo njezin naziv i kada vrijedi). Svaka promjena vidi se u razgovoru uz „Poništi”, a ovdje možete sve ispraviti ili izbrisati.',
  'mem.on': 'Pamti između razgovora',
  'mem.off':
    'Isključeno: asistent ne čita svoje bilješke i lekcije i ne piše nove. Spremljeno ostaje dok ga ne izbrišete.',
  'mem.notesTitle': 'Što asistent pamti',
  'mem.notesLead':
    'Bilješke koje je vodio u vašim razgovorima: vaši projekti, odluke, sklonosti. Idu modelu uz svaki zahtjev.',
  'mem.addOpen': 'Recite asistentu da nešto zapamti',
  'mem.addLabel': 'Što treba zapamtiti?',
  'mem.add': 'Dodaj',
  'mem.addHint':
    'Jedna kratka bilješka, na primjer „Koristim metričke jedinice” ili „Projekt vrta je do svibnja”. Do {max} znakova.',
  'mem.count': 'Bilješke: {count} od {max}',
  'mem.none':
    'Još nema bilježaka. Asistent zapiše bilješku kada nešto može pomoći u kasnijem razgovoru.',
  'mem.byYou': 'Rekli ste vi · {date}',
  'mem.byAssistant': 'Zapisao asistent · {date}',
  'mem.edit': 'Uredi',
  'mem.editLabel': 'Bilješka',
  'mem.save': 'Spremi',
  'mem.lessonsTitle': 'Što je naučio',
  'mem.lessonsLead':
    'Lekcije koje je zapisao za sebe: kako se ovdje radi neka vrsta zadatka, što je upalilo. Model vidi naziv svake lekcije i kada vrijedi; asistent čita lekciju kada je odabere.',
  'mem.lessonsCount': 'Lekcije: {count} od {max}',
  'mem.lessonsNone': 'Još nema lekcija. Asistent zapiše lekciju kada otkrije kako se nešto radi.',
  'mem.lessonBy': 'Zapisao asistent · {date}',
  'mem.lessonRevised': 'Prepisano, verzija {revision} · {date}',
  'mem.lessonFrom': 'Izvori: {sources}',
  'mem.forgetAll': 'Zaboravi sve',
  'mem.forgetAllConfirm':
    'Zaboraviti sve bilješke i sve lekcije asistenta? Ovo se ne može poništiti.',
  'mem.data':
    'Bilješke i lekcije dio su sigurnosne kopije kao podaci, poput vaših razgovora: nisu pod lozinkom-frazom. „Izbriši sve na ovom uređaju” briše i njih.',
  'mem.err.empty': 'Najprije napišite bilješku.',
  'mem.err.long': 'Bilješka može imati do {max} znakova. Podijelite je na kraće.',
  'mem.err.secret': 'Ovo izgleda kao lozinka ili ključ. Memorija ih nikad ne čuva.',
  'mem.err.card': 'Ovo izgleda kao broj kartice. Memorija ga nikad ne čuva.',
  'mem.err.duplicate': 'Ovo se već pamti.',
  'mem.err.full': 'Bilješke su pune. Izbrišite jednu da oslobodite mjesto.',
  'mem.err.missing': 'Ove bilješke više nema u memoriji.',
  'mem.err.failed': 'Spremanje nije uspjelo. Pokušajte ponovno.',
  'mem.err.lessonsFull': 'Lekcije su pune. Izbrišite jednu da oslobodite mjesto.',
  'mem.err.lessonChanged': 'Ova se lekcija od tada promijenila: ništa nije poništeno.',
  'ks.title': 'Indeks memorije: vaše datoteke i razgovori',
  'ks.lead':
    'Asistent može pronaći ono što tražite u tekstnim datotekama vašeg radnog prostora (bilješke, Markdown, CSV, JSON, HTML), u tekstu priloženih PDF-ova i u vašim prijašnjim razgovorima, i kad ne kažete gdje je. Indeks koji pretražuje nalazi se samo na ovom uređaju i ništa ne stoji: modelu koji odgovara ide samo ono što je pretraga pronašla, kao i ostatak razgovora. Datoteke veće od {max} MB se izostavljaju.',
  'ks.scans':
    'Skenirani PDF nema teksta, pa nije u ovom pretraživanju: asistent čita njegove stranice kao slike u chatu u koji ste ga priložili.',
  'ks.on': 'Pretražuj moje datoteke i razgovore',
  'ks.off':
    'Isključeno: asistent ne može pretraživati vaše datoteke i razgovore, a indeks je izbrisan s ovog uređaja. Uključite da se ponovno izgradi.',
  'ks.semTitle': 'Pretraživanje po značenju',
  'ks.semLead':
    'Pronalazi i ono što mislite, ne samo upisane riječi: „račun od vodoinstalatera“ može pronaći bilješku o „plaćanju popravka cijevi“. Treba povezani pružatelj koji izrađuje embeddinge ili model preuzet na ovaj uređaj, a isključeno je dok ga ne uključite.',
  'ks.semOn': 'Pretraživanje po značenju',
  'ks.semNoProvider':
    'Nijedan od povezanih pružatelja ovdje ne izrađuje embeddinge (Google, OpenAI, OpenRouter i Qwen izrađuju). Povežite jednog od njih da biste ovo uključili; pretraživanje po riječima radi kao i dosad.',
  'ks.semModel': 'Model za embeddinge',
  'ks.semNoModel': '{provider} za ovaj ključ ne navodi nijedan model za embeddinge.',
  'ks.semNoAuto':
    'Ovdje se nijedan model pružatelja {provider} ne bira automatski (odabrao bi se samo plaćeni model napravljen za mnogo jezika, s mjestom za dugi dio): odaberite jedan da biste ovo uključili.',
  'ks.semUnread':
    'Modeli za embeddinge pružatelja {provider} trenutačno se nisu mogli pročitati: ništa se ne šalje dok se ne pročitaju. Pretraživanje po riječima radi kao i dosad.',
  'ks.semOffProvider':
    'Pretraživanje po značenju samo se isključilo: {provider}, koji je izrađivao vektore, više nije povezan ili ih više ne može izrađivati. Ništa nije poslano drugom pružatelju, a vektori su izbrisani. Ponovno ga uključite da biste odabrali tko ih izrađuje.',
  'ks.semOffModel':
    'Pretraživanje po značenju samo se isključilo: {model} više nije na popisu modela pružatelja {provider}. Ništa nije poslano drugom modelu, a vektori su izbrisani. Ponovno ga uključite da biste odabrali model.',
  'ks.semOffUnsaved':
    'Pretraživanje po značenju samo se isključilo: nije bio spremljen nijedan pružatelj koji izrađuje vektore. Ništa nije poslano drugom pružatelju, a vektori su izbrisani. Ponovno ga uključite da biste odabrali tko ih izrađuje.',
  'ks.semOffDevice':
    'Pretraga po značenju sama se isključila: njezin model nije na ovom uređaju - obrisan je, preglednik ga je očistio ili je ovo drugi uređaj (sigurnosna kopija ga ne prenosi). Ništa nije poslano pružatelju, a vektori su obrisani. Ponovno preuzmite model da biste je uključili.',
  'od.title': 'Na ovom uređaju',
  'od.unsupported': 'Ovaj preglednik ne može pokretati modele na uređaju.',
  'od.tooBig':
    'Ovaj je model prevelik za ovaj uređaj: preglednik bi zatvorio karticu dok radi. Odaberite manji ili pružatelja usluge.',
  'od.downloading': 'Preuzimanje: {loaded} od {total}',
  'od.stop': 'Zaustavi',
  'od.ready': 'Preuzeto: {size} na ovom uređaju.',
  'od.delete': 'Izbriši preuzeti model',
  'od.stopped':
    'Zaustavljeno. Datoteke koje su stigle cijele su zadržane: novo preuzimanje nastavlja odande.',
  'od.failed': 'Preuzimanje nije završilo. Ništa oštećeno nije zadržano - pokušajte ponovno.',
  'od.consentAsk': 'Preuzeti {model} na ovaj uređaj?',
  'od.consentWhat':
    '{size} s Hugging Facea (huggingface.co), sprema se u ovom pregledniku na ovom uređaju. Radi ovdje: vaše snimke i tekst vaših datoteka i razgovora ne šalju se nikamo zbog njega. Ono što napravi ide dalje kao sve što pišete: transkript u vašu poruku, odlomci koje pretraga nađe modelu razgovora. Njegovo okruženje za izvođenje ({runtime}) dolazi s ove stranice.',
  'od.license': 'Licenca: {license}.',
  'od.heavy':
    'Velik model za ovaj uređaj: na iPhoneu ili uređaju s malo memorije preglednik može zatvoriti karticu dok radi. Isprobajte ga najprije na nečem kratkom.',
  'od.download': 'Preuzmi ({size})',
  'od.start': 'Preuzmi model ({size})…',
  'od.semNote':
    'Tekst indeksiranih datoteka i razgovora u vektore pretvara {model} na ovom uređaju: za to se ništa ne šalje i besplatno je. Ono što pretraga nađe i dalje ide modelu razgovora, kao i kod svakog pružatelja. Prvi put potraje.',
  'od.first': 'Najprije preuzmite model da biste ovo uključili.',
  'od.sttModel': 'Model na ovom uređaju',
  'od.sttNote':
    'Vaš glas u tekst pretvara Whisper na ovom uređaju: snimka se ne šalje i besplatno je; tekst zatim ide modelu razgovora kao sve što utipkate. Whisper dobiva jezik aplikacije ({language}) i ne prepoznaje drugi: za diktiranje na drugom jeziku promijenite jezik aplikacije ({where}) ili odaberite pružatelja. Whisper base je brži; Whisper small griješi rjeđe (na ruskom otprilike upola), ali je tri puta veći za preuzimanje i za rad.',
  'od.messagesNote':
    'Glasovna poruka sprema se kao datoteka vašeg radnog prostora i transkribira na ovom uređaju prije nego što asistent isplanira odgovor: snimka ostaje ovdje, njezin tekst ide modelu razgovora.',
  'od.sttMissing': 'model nije na ovom uređaju (preuzmite ga u Postavke → Glas)',
  'od.sttFailed':
    'model na ovom uređaju nije se mogao pokrenuti (pregledniku možda nedostaje memorije)',
  'od.sttTimeout': 'model na ovom uređaju radio je predugo i zaustavljen je',
  'od.sttAbsent':
    'Prepoznavanje govora postavljeno je na ovaj uređaj, ali {model} nije ovdje - obrisan je, preglednik ga je očistio ili je ovo drugi uređaj. Preuzmite ga ispod ili odaberite pružatelja: do tada nema prepoznavanja govora.',
  'od.offline': 'Radi izvanmrežno: model i njegovo okruženje za izvođenje spremljeni su ovdje.',
  'od.mayEvict':
    'Preglednik ga može ukloniti kad uređaju ponestane prostora - a Safari, za stranicu koja nije dodana na početni zaslon, nakon 7 dana bez posjeta. Može se ponovno preuzeti.',
  'od.noSpace':
    'Nema dovoljno prostora: preglednik ovoj stranici ostavlja {free}, a modelu treba {size}. Oslobodite prostor ili odaberite pružatelja.',
  'od.deleteAskSearch':
    'Obrisati {model} ({size}) s ovog uređaja? Pretraga po značenju se isključuje i njezini se vektori brišu. Možete ga ponovno preuzeti i uključiti je.',
  'od.deleteAskVoice':
    'Obrisati {model} ({size}) s ovog uređaja? Prepoznavanje govora na ovom uređaju prestaje dok ga ponovno ne preuzmete - nijedan pružatelj ne preuzima.',
  'od.errMissing':
    'Glasovna poruka nije se mogla transkribirati: model nije na ovom uređaju (preuzmite ga u Postavke → Glas).',
  'od.errTimeout':
    'Glasovna poruka nije se mogla transkribirati: model na ovom uređaju radio je predugo i zaustavljen je.',
  'od.errFailed':
    'Glasovna poruka nije se mogla transkribirati: model na ovom uređaju nije mogao raditi (pregledniku možda nedostaje memorije).',
  'ks.semSends':
    'Kad je uključeno, tekst vaših indeksiranih datoteka i razgovora šalje se pružatelju {provider} ({model}) s vašim ključem, nekoliko dijelova odjednom, i pretvara u vektore - nizove brojeva koji predstavljaju značenje. Svako pretraživanje šalje i svoj upit. Vektori ostaju na ovom uređaju; sigurnosna kopija ih ne sadrži (ponovno se izrađuju iz teksta). Isključivanje ih briše.',
  'ks.semSwitchAsk':
    'Prebaciti na {provider} ({model})? Tekst cijelog vašeg indeksa ponovno se šalje onamo s vašim ključem, a dosad izrađeni vektori brišu se.',
  'ks.semSwitch': 'Prebaci i pošalji ponovno',
  'ks.semCost':
    'Za slanje onoga što indeks sada sadrži: oko {tokens} tokena, oko {cost} po cjeniku pružatelja.',
  'ks.semCostUnknown': 'Za slanje onoga što indeks sada sadrži: oko {tokens} tokena.',
  'ks.semProgress': 'Dijelovi indeksa s vektorima: {embedded} od {chunks}.',
  'ks.semStarting': 'Počinje kad je otvoren razgovor.',
  'ks.semBuilding': 'Izrađuju se vektori, nekoliko dijelova odjednom…',
  'ks.semWaiting': 'Dosegnuto je ograničenje pružatelja po minuti: novi pokušaj za minutu.',
  'ks.semDone': 'Spremno: cijeli se indeks pretražuje i po značenju.',
  'ks.semPaused':
    'Zaustavljeno: ništa se ne šalje dok ne nastavite (ili ponovno ne otvorite aplikaciju).',
  'ks.semFull':
    'Dosegnuta je granica od {max} vektora: ostatak indeksa pretražuje se samo po riječima.',
  'ks.semFailed': 'Zaustavljeno: {reason} Pretraživanje po riječima radi kao i prije.',
  'ks.semFail.refused': 'pružatelj je odbio ključ.',
  'ks.semFail.quota': 'iskorištena je kvota pružatelja.',
  'ks.semFail.noBalance': 'na računu nema više sredstava.',
  'ks.semFail.notOffered': 'ovaj model nije dostupan za ovaj ključ.',
  'ks.semFail.network': 'pružatelj nije odgovorio.',
  'ks.semFail.unusable':
    'model je poslao vektore koji se ne mogu spremiti (druge veličine od tražene ili od spremljenih): odaberite drugi model za embeddinge.',
  'ks.semFail.failed': 'odgovor pružatelja nije se mogao upotrijebiti.',
  'ks.semFail.deviceMissing': 'model više nije na ovom uređaju.',
  'ks.semFail.deviceFailed':
    'model na ovom uređaju nije mogao raditi (pregledniku možda nedostaje memorije).',
  'ks.semQueryFailed':
    'Posljednje pretraživanje nije moglo upotrijebiti značenje pa je tražilo samo po riječima.',
  'ks.semSent': 'Dosad poslano s ove stranice: {tokens} tokena.',
  'ks.semSentAbout': 'Dosad poslano s ove stranice: oko {tokens} tokena.',
  'ks.semStop': 'Zaustavi',
  'ks.semResume': 'Nastavi',
  'ks.semRetry': 'Pokušaj ponovno',
  'sk.title': 'Vještine',
  'sk.lead':
    'Vještina je skup uputa za određenu vrstu zadatka. Asistent vidi opis svake vještine, a ostalo čita samo kad je zadatku potrebno.',
  'sk.dataNote':
    'Sve u vještini je tekst. Aplikacija ništa iz nje ne pokreće: asistent može čitati njezine datoteke, a kôd izvršava samo u vlastitom izoliranom okruženju, nakon što vas pita. Za vještinu koju dodate odgovarate vi.',
  'sk.builtin': 'Ugrađene',
  'sk.yours': 'Vaše vještine',
  'sk.none': 'Još niste dodali nijednu vještinu.',
  'sk.add': 'Dodaj vještinu',
  'sk.addHint':
    'Markdown datoteka (.md), ili arhiva .zip ili .skill s jednom ili više mapa vještina (svaka sa SKILL.md).',
  'sk.use': 'Koristi vještinu {name}',
  'sk.view': 'Prikaži',
  'sk.delete': 'Izbriši',
  'sk.deleteConfirm': 'Izbrisati vještinu {name} s ovog uređaja?',
  'sk.files': 'Datoteke: {count}',
  'sk.skipped': 'Izostavljeno (nije tekst): {count}',
  'sk.reviewTitle': 'Dodaj u svoje vještine',
  'sk.name': 'Naziv',
  'sk.description': 'Kada se koristi',
  'sk.save': 'Dodaj',
  'sk.replace': 'Zamijeni vještinu s ovim nazivom koju već imate',
  'sk.err.type': 'Odaberite datoteku .md, .zip ili .skill.',
  'sk.err.archive': 'Ova datoteka nije ZIP arhiva ili je oštećena.',
  'sk.err.big':
    'Arhiva je prevelika: previše datoteka, previše bajtova, ili se raspakira u mnogo više od svoje veličine.',
  'sk.err.entry':
    'Arhiva sadrži stavku koja se ne može koristiti: putanju izvan arhive, poveznicu ili isti naziv dvaput.',
  'sk.err.encrypted': 'Arhiva je zaštićena lozinkom. Uklonite lozinku i pokušajte ponovno.',
  'sk.err.method':
    'Arhiva koristi kompresiju koju ova aplikacija ne zna čitati. Spremite je kao standardni ZIP.',
  'sk.err.noSkill': 'U arhivi nije pronađen SKILL.md.',
  'sk.err.frontmatter': 'SKILL.md mora biti tekst koji počinje nazivom i opisom između redaka ---.',
  'sk.err.name': 'Naziv čine mala latinična slova, znamenke i pojedinačne crtice, do 64 znaka.',
  'sk.err.description': 'Potreban je opis, do 1024 znaka.',
  'sk.err.size': 'Vještina je prevelika.',
  'sk.err.builtin': 'Ugrađena vještina ima ovaj naziv. Odaberite drugi.',
  'sk.err.limit': 'Aplikacija ne čuva više vještina. Prvo izbrišite jednu.',
  'mcp.title': 'MCP poslužitelji',
  'mcp.lead':
    'Povežite vlastite poslužitelje alata (Model Context Protocol, putem HTTP-a). Asistent tada može pozivati njihove alate, a ono što šalje ide tom poslužitelju. Za poslužitelj koji dodate odgovarate vi.',
  'mcp.empty': 'Još nema poslužitelja.',
  'mcp.add': 'Dodaj poslužitelj',
  'mcp.url': 'Adresa',
  'mcp.name': 'Naziv (neobavezno)',
  'mcp.auth': 'Autorizacija',
  'mcp.authNone': 'Bez',
  'mcp.authHeaders': 'Zaglavlja',
  'mcp.authOauth': 'Prijava (OAuth)',
  'mcp.headerName': 'Naziv zaglavlja',
  'mcp.headerValue': 'Vrijednost',
  'mcp.headerAdd': 'Dodaj zaglavlje',
  'mcp.headersNote':
    'Vrijednosti se šifriraju i čuvaju na ovom uređaju, kao i vaši ključevi. Šalju se samo ovom poslužitelju.',
  'mcp.oauthNote':
    'Bit ćete upućeni na stranicu za prijavu poslužitelja i vraćeni ovamo. Prijava se čuva šifrirana na ovom uređaju.',
  'mcp.connecting': 'Povezivanje…',
  'mcp.needsAuth': 'Potrebna je prijava',
  'mcp.notConnected': 'Nije povezano',
  'mcp.use': 'Koristi poslužitelj {name}',
  'mcp.reconnect': 'Poveži ponovno',
  'mcp.refresh': 'Osvježi alate',
  'mcp.refreshHint':
    'Ponovno čita alate, vještine i aplikacije poslužitelja preko iste veze: bez nove prijave, a razgovor koji odgovara zadržava svoje alate dok ne završi. Ako ih poslužitelj ne može ponovno navesti, povezuje se ispočetka: njegovi alati na trenutak nestanu, a poziv u tom trenutku može ne uspjeti.',
  'mcp.remove': 'Ukloni',
  'mcp.removeConfirm': 'Ukloniti {name} s ovog uređaja, zajedno sa zaglavljima i prijavom?',
  'mcp.signIn': 'Prijavi se',
  'mcp.signOut': 'Odjavi se',
  'mcp.tools': 'Alati: {count}',
  'mcp.readOnly': 'samo čitanje',
  'mcp.toolsNote':
    'Svaki alat slijedi način dopuštenja razgovora (sada: {mode}) osim ako mu ne date vlastito dopuštenje. Pozivi njegove aplikacije slijede isti način. „Uvijek pitaj” pita svaki put, čak i u načinu Auto, i za aplikacije. Blokiran: asistentu se ne nudi, a pozivi njegove aplikacije se odbijaju. Promjena vrijedi od sljedeće poruke.',
  'mcp.tool.appOnly': 'samo za aplikaciju',
  'mcp.tool.destructive': 'može brisati podatke',
  'mcp.tool.hasApp': 'ima sučelje',
  'mcp.tool.appOff':
    'Njegovo sučelje se ne prikazuje: aplikacije su isključene za ovaj poslužitelj.',
  'mcp.perm.for': 'Dopuštenje za {name}',
  'mcp.perm.mode': 'Prema načinu',
  'mcp.perm.allow': 'Uvijek dopusti',
  'mcp.perm.ask': 'Uvijek pitaj',
  'mcp.perm.deny': 'Blokiraj',
  'mcp.perm.warn':
    'Ovaj alat može brisati ili mijenjati podatke na poslužitelju. Uz „Uvijek dopusti” radi bez pitanja, u svakom načinu.',
  'mcp.perm.warnConfirm': 'Ipak dopusti',
  'mcp.perm.badName':
    'Za naziv ovog alata dopuštenje se ne može spremiti (predug je ili ima znakove koji se ne mogu spremiti), pa slijedi način.',
  'mcp.perm.full':
    'Ovaj poslužitelj već ima {max} vlastitih dopuštenja. Najprije jedno vratite na „Prema načinu”.',
  'mcp.perm.notListed':
    'Poslužitelj sada ne navodi ovaj alat. Osvježite njegove alate i pokušajte ponovno.',
  'mcp.perm.shared':
    'Drugi alat ovog poslužitelja ima isti naziv za asistenta: za oba vrijedi strože od njihova dva dopuštenja.',
  'mcp.perm.kept':
    'Alati koje poslužitelj sada ne navodi, a koji čuvaju dopuštenje: {count}. Njihovi „Uvijek pitaj” i „Blokiraj” ponovno vrijede ako ih navede; „Uvijek dopusti” nestaje sa svojim alatom.',
  'mcp.perm.forget': 'Zaboravi ih',
  'mcp.perm.custom': 'Prilagođeno',
  'mcp.perm.forGroup': 'Dopuštenje za svaki alat u „{group}”',
  'mcp.perm.forAll': 'Dopuštenje za svaki alat poslužitelja {name}',
  'mcp.perm.warnMany':
    'Alati ovdje koji mogu brisati ili mijenjati podatke na poslužitelju: {count}. Uz „Uvijek dopusti” rade bez pitanja, u svakom načinu.',
  'mcp.perm.batchFull':
    'Poslužitelj čuva najviše {max} vlastitih dopuštenja, a ovako bi ih bilo {count}. Ništa nije promijenjeno: odaberite za manju skupinu ili najprije vratite neke alate na „Prema načinu”.',
  'mcp.perm.batchNotListed':
    'Poslužitelj sada ne navodi neke od ovih alata. Ništa nije promijenjeno: osvježite njegove alate i pokušajte ponovno.',
  'mcp.perm.batchBadName':
    'Za nazive nekih od ovih alata ne može se spremiti dopuštenje. Ništa nije promijenjeno.',
  'mcp.groupsNote':
    'Svaki je alat u samo jednoj skupini, prvoj koja mu odgovara: „Samo za aplikaciju”, „Mijenjaju ili brišu podatke” (sa sučeljem ili bez), „Interaktivni”, „Samo čitanje”. Zato „Uvijek dopusti” za „Interaktivni” ili „Samo čitanje” nikad ne obuhvaća alat koji piše. Dopuštenje skupine postavlja se svakom njezinom alatu; alat promijenjen zasebno čini skupinu „Prilagođeno”, a onaj koji poslužitelj doda kasnije počinje s „Prema načinu”.',
  'mcp.group.all': 'Svi alati',
  'mcp.group.app': 'Samo za aplikaciju',
  'mcp.group.write': 'Mijenjaju ili brišu podatke',
  'mcp.group.interactive': 'Interaktivni',
  'mcp.group.read': 'Samo čitanje',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Alati u ovoj skupini',
  'mcp.group.shown': 'Odgovara: {shown} od {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Pronađi alat po nazivu',
  'mcp.filterNote':
    'Filtar samo sužava popis: dopuštenje skupine i „Svi alati” i dalje se postavljaju svakom alatu skupine ili poslužitelja, prikazan ili ne.',
  'mcp.now.assistant': 'Sada, za asistenta: {what}',
  'mcp.now.app': 'Sada, za njegovu aplikaciju: {what}',
  'mcp.effect.runs': 'radi bez pitanja',
  'mcp.effect.asks': 'prvo vas pita',
  'mcp.effect.blocked': 'blokiran',
  'mcp.skills': 'Vještine ovog poslužitelja',
  'mcp.skillsFor': 'Vještine poslužitelja {name}',
  'mcp.skillsNote':
    'Eksperimentalno. Vještine poslužitelja nude se asistentu, a prije nego što tekst neke stigne do njega, pitat ćemo vas u razgovoru. Uključivanje ponovno povezuje, novijim protokolom (2026-07-28) ako ga poslužitelj ima.',
  'mcp.apps': 'Aplikacije ovog poslužitelja',
  'mcp.appsFor': 'Aplikacije poslužitelja {name}',
  'mcp.appsNote':
    'Vlastito sučelje alata, prikazano u razgovoru u izoliranom okviru na drugoj stranici (agent-demo-apps.dudko.workers.dev): ne može čitati ovaj razgovor, vaše ključeve ni datoteke. Njegovi alati slijede dopuštenje koje ste odabrali za alate: u načinu Auto pokreću se bez pitanja, u načinu Pitaj promjena čeka vaš odgovor, a u načinu Samo čitanje se odbija. Dopuštenje koje date pojedinom alatu na popisu ispod ima prednost pred načinom. Zadano isključeno.',
  'mcp.questionsNote':
    'Tijekom poziva alata poslužitelj vas može zamoliti da ispunite obrazac. Vaš odgovor ide samo tom poslužitelju: nikad asistentu, i ne čuva se.',
  'mcp.err.url':
    'Unesite web-adresu poput https://example.com/mcp, bez korisničkog imena i lozinke u njoj.',
  'mcp.err.insecure': 'Mogu se koristiti samo adrese https:// (http:// radi samo za localhost).',
  'mcp.err.duplicate': 'Ovaj je poslužitelj već na popisu.',
  'mcp.err.header':
    'Svakom zaglavlju trebaju naziv i vrijednost u jednom retku. Neke nazive postavlja preglednik i ne mogu se koristiti.',
  'mcp.err.limit': 'Aplikacija ne čuva više poslužitelja. Prvo uklonite jedan.',
  'mcp.err.noAnswer':
    'Poslužitelj ne odgovara. Nedostupan je ili ne dopušta zahtjeve s {origin} (njegove CORS postavke moraju dopustiti ovu adresu).',
  'mcp.err.corsHeaders':
    'Neki su zahtjevi ostali bez odgovora. Poslužitelj, ili njegov poslužitelj za prijavu, mora dopustiti {origin} i zaglavlja zahtjeva u CORS postavkama.',
  'mcp.err.elsewhere':
    'Poslužitelj je uputio aplikaciju na drugu adresu ({host}). To se ne slijedi.',
  'mcp.err.unauthorized':
    'Poslužitelj je odbio zahtjev ({status}). Provjerite zaglavlja ili odaberite prijavu.',
  'mcp.err.status': 'Poslužitelj je odgovorio pogreškom ({status}).',
  'mcp.err.timeout': 'Poslužitelj nije odgovorio na vrijeme.',
  'mcp.err.failed': 'Povezivanje nije uspjelo: ovo ne odgovara kao MCP poslužitelj.',
  'mcp.err.notSaved':
    'Preglednik ovo nije spremio: njegova pohrana za ovu stranicu puna je ili nedostupna. Ništa nije promijenjeno.',
  'mcp.err.oauth': 'Prijava nije dovršena. Pokušajte ponovno.',
  'pwa.install': 'Instaliraj aplikaciju',
  'pwa.installShort': 'Instaliraj',
  'pwa.iosHint': 'Za instalaciju dodirnite Podijeli, zatim „Dodaj na početni zaslon”.',
  'pwa.installed': 'Aplikacija je instalirana na ovom uređaju.',
  'pwa.updateReady': 'Nova verzija aplikacije je spremna.',
  'pwa.reload': 'Ponovno učitaj',
  'tabs.wiped':
    'Sve na ovom uređaju izbrisano je u drugoj kartici aplikacije, pa je ova kartica počela ispočetka.',
  'tabs.restored':
    'U drugoj kartici aplikacije vraćena je sigurnosna kopija, pa je ova kartica počela ispočetka s njom.',
  'app.crashed': 'Nešto je pošlo po zlu na ovom zaslonu.',
  'app.resetChat': 'Poništi ovaj razgovor',
  'pwa.offline':
    'Niste na mreži. Aplikacija se otvara i bez nje, ali za odgovore treba veza s pružateljem.',
  'awr.status.idle': 'Neaktivno',
  'awr.status.initializing': 'Pripremam…',
  'awr.status.ready': 'Spremno',
  'awr.status.running': 'Radim…',
  'awr.status.error': 'Pokretanje nije uspjelo',
  'awr.history': 'Razgovori',
  'awr.newChat': 'Novi razgovor',
  'awr.totalUsage': 'Tokeni potrošeni u ovom razgovoru, po vrsti',
  'awr.showHistory': 'Prikaži razgovore',
  'awr.close': 'Zatvori',
  'awr.steps': { one: '{count} korak', few: '{count} koraka', other: '{count} koraka' },
  'awr.toolCalls': {
    one: '{count} poziv alata',
    few: '{count} poziva alata',
    other: '{count} poziva alata',
  },
  'awr.answerThoughts': 'Razmišljanje o odgovoru',
  'awr.answerStopped': 'Zaustavljeno.',
  'awr.stepThoughts': 'Razmišljanje',
  'awr.usageTitle': 'Tokeni potrošeni na ovaj odgovor, po vrsti',
  'awr.planned': 'Plan',
  'awr.replanned': 'Plan je promijenjen: {reason}',
  'awr.placeholder': 'Poruka asistentu…  ( / za naredbe )',
  'awr.placeholderBusy': 'Recite nešto asistentu dok radi…',
  'awr.message': 'Poruka',
  'awr.commands': 'Naredbe',
  'awr.commandsTitle': 'Naredbe ( / )',
  'awr.send': 'Pošalji',
  'awr.steer': 'Pošalji asistentu',
  'awr.stop': 'Zaustavi',
  'awr.dismiss': 'Odbaci',
  'awr.elicitTitle': 'Pitanje MCP poslužitelja',
  'awr.elicitLead': 'MCP poslužitelj „{server}” traži vaš odgovor',
  'awr.elicitDuring': 'tijekom',
  'awr.elicitFrom': 'Od poslužitelja „{server}”',
  'awr.elicitRequired': 'obavezno',
  'awr.elicitChoose': 'Odaberite…',
  'awr.elicitSubmit': 'Pošalji',
  'awr.elicitDecline': 'Odbij',
  'awr.elicitErr.required': 'Polje „{field}” je obavezno.',
  'awr.elicitErr.tooShort': '„{field}” mora imati najmanje {limit} znakova.',
  'awr.elicitErr.tooLong': '„{field}” može imati najviše {limit} znakova.',
  'awr.elicitErr.email': '„{field}” mora biti adresa e-pošte.',
  'awr.elicitErr.uri': '„{field}” mora biti puna adresa, npr. https://example.com.',
  'awr.elicitErr.date': '„{field}” mora biti datum.',
  'awr.elicitErr.dateTime': '„{field}” mora biti datum i vrijeme.',
  'awr.elicitErr.notNumber': '„{field}” mora biti broj.',
  'awr.elicitErr.notInteger': '„{field}” mora biti cijeli broj.',
  'awr.elicitErr.belowMinimum': '„{field}” mora biti {limit} ili više.',
  'awr.elicitErr.aboveMaximum': '„{field}” mora biti {limit} ili manje.',
  'awr.elicitErr.notAnOption': '„{field}” mora biti jedna od ponuđenih mogućnosti.',
  'awr.elicitErr.tooFew': '{field}: odaberite najmanje {limit}.',
  'awr.elicitErr.tooMany': '{field}: odaberite najviše {limit}.',
  'awr.elicitFix': 'Polja za ispravak: {count}',
  'awr.elicitExpiresIn': 'Automatski se otkazuje za {time}',
  'awr.elicitExpires': 'Automatski se otkazuje ako ostane bez odgovora',
  'awr.elicitAutomatic':
    'Pitanje MCP poslužitelja „{server}” dobilo je automatski odgovor i poziv njegova alata nije dovršen: {reason}.',
  'awr.elicitReason.timeout': 'nitko nije odgovorio na vrijeme',
  'awr.elicitReason.stopped': 'pokretanje je zaustavljeno',
  'awr.elicitReason.caps': 'već je postavljeno previše pitanja',
  'awr.elicitReason.cannotShow': 'pitanje se ne može prikazati ovdje',
  'awr.elicitReason.subagent': 'pomoćnik vas ne smije pitati',
  'awr.elicitReason.invalidAnswer': 'odgovor nije odgovarao obrascu i nije poslan',
  'awr.skillLead': 'Poslužitelj „{server}” nudi vještinu „{skill}”',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · još datoteka: {count}',
  'awr.skillByUri': 'Nije na popisu poslužitelja: asistent ju je zatražio po adresi.',
  'awr.skillNested':
    'Nalazi se unutar vještine „{enclosing}”: dopuštenje za tu vještinu ne dopušta ovu.',
  'awr.skillPreview': 'Prikaži što bi asistent pročitao',
  'awr.skillFiles': 'Njezine datoteke čitaju se kao tekst i nikad se ne pokreću: {paths}',
  'awr.skillFilesMore':
    'Njezine datoteke čitaju se kao tekst i nikad se ne pokreću: {paths} i još {count}',
  'awr.skillNote':
    'Upute je napisao poslužitelj „{server}”, a ne vi. Asistentu stižu samo ako dopustite, a pitat ćemo vas ponovno ako ih poslužitelj promijeni. Ne mogu promijeniti pravila ni dopuštenja asistenta.',
  'awr.skillAlways': 'Uvijek za ovaj poslužitelj',
  'awr.skillDeclined': 'osoba je odbila vještinu',
  'awr.appFrom': 'Aplikacija poslužitelja „{server}”',
  'awr.appSandboxed': 'u izoliranom okruženju',
  'awr.appSandboxedOrigin': 'u izoliranom okruženju na vlastitom podrijetlu',
  'awr.appSandboxOrigin':
    'Radi na vlastitom podrijetlu, {origin}: njezina pohrana je njezina, nikad ove stranice.',
  'awr.appSandboxFallback':
    'Nije na vlastitom podrijetlu ({reason}), pa ne može raditi u ovoj aplikaciji.',
  'awr.appReason.config': 'adresa izoliranog okruženja ne može se koristiti',
  'awr.appReason.origins': 'objavljuje previše podrijetla',
  'awr.appReason.noAnswer': 'stranica izoliranog okruženja nije odgovorila',
  'awr.appSandboxBroken':
    'Aplikacija je ponovno učitala svoj okvir, pa je zaustavljena. Ponovno je učitajte da krene ispočetka.',
  'awr.appWaiting': 'čeka vas',
  'awr.appWaitingFocus': 'Idi na ono što aplikacija čeka',
  'awr.appPromptsLabel': 'Što čeka aplikacija poslužitelja „{server}”',
  'awr.appTag': 'aplikacija',
  'awr.appsCount': 'Aplikacije: {count}',
  'awr.appLoading': 'Učitavanje aplikacije…',
  'awr.appFailed': 'Aplikaciju nije moguće prikazati: {reason}',
  'awr.appUnavailable':
    'Poslužitelj „{server}” nije povezan, pa se njegova aplikacija ne može prikazati.',
  'awr.appHidden': 'skriveno',
  'awr.appShow': 'Prikaži',
  'awr.appMenu': 'Izbornik aplikacije',
  'awr.appReload': 'Ponovno učitaj aplikaciju',
  'awr.appOpenPanel': 'Otvori na ploči',
  'awr.appTaller': 'Viša od razgovora - ova se aplikacija pomiče unutar svog okvira.',
  'awr.appHide': 'Sakrij aplikaciju',
  'awr.appServedBy':
    'Pruža je {server} kao {uri}. Ne može čitati ovaj razgovor, vaše ključeve ni datoteke.',
  'awr.appInPanel': 'otvoreno na ploči',
  'awr.appBringBack': 'Vrati',
  'awr.appClosePanel': 'Zatvori ploču',
  'awr.appPanelNote':
    'Sadržaj poslužitelja „{server}”. Ne može čitati ovaj razgovor, vaše ključeve ni datoteke.',
  'awr.appFrameName': 'Aplikacija poslužitelja {server}',
  'awr.appRan': 'Aplikacija je pokrenula {names}',
  'awr.appRefused': 'odbijeno',
  'awr.approvalLeadApp': 'Aplikacija „{server}” želi pokrenuti',
  'awr.approvalFromAppRead':
    'Traži aplikacija, ne asistent. Ovaj alat samo čita podatke na poslužitelju „{server}”.',
  'awr.approvalFromAppWrite':
    'Traži aplikacija, ne asistent. Ovaj alat mijenja podatke na poslužitelju „{server}”.',
  'awr.appLinkLead': 'Aplikacija „{server}” želi otvoriti poveznicu. Otvoriti?',
  'awr.appLinkNote':
    'Otvara se u novoj kartici, izvan ovog razgovora. Provjerite ime stranice prije nastavka.',
  'awr.appLinkOpen': 'Otvori',
  'awr.appMessageLead': 'Aplikacija „{server}” želi staviti poruku u vaše polje za poruku',
  'awr.appMessageNote':
    'Ništa se ne šalje dok to sami ne pošaljete, a prvo je možete promijeniti. To je tekst aplikacije, ne vaš.',
  'awr.appMessageAccept': 'Stavi u polje za poruku',
  'awr.appMessageDiscard': 'Odbaci',
  'awr.model': 'Model',
  'awr.toolConsent': 'Dopuštenje za alate',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Nikad ne pitaj: pokreće se svaki alat, asistentov i aplikacijin; pravilo postavljeno za alat i dalje vrijedi',
  'awr.mode.askWrites': 'Pitaj',
  'awr.mode.askWritesHint':
    'Alati koji samo čitaju odmah; pitaj prije svega što pokreće kôd ili mijenja podatke',
  'awr.mode.askAll': 'Pitaj uvijek',
  'awr.mode.askAllHint': 'Pitaj prije svakog poziva alata',
  'awr.mode.readOnly': 'Samo čitanje',
  'awr.mode.readOnlyHint': 'Samo alati koji čitaju; ostalo odbij bez pitanja',
  'awr.timerRunning': 'Ovaj odgovor zasad traje',
  'awr.timerLast': 'Prošli odgovor trajao je',
  'awr.compacted': 'Razgovor je sažet kako bi stao · {before} → {after} tokena',
  'awr.group.commands': 'Naredbe',
  'awr.group.consent': 'Dopuštenja',
  'awr.cmd.compact': 'Sažmi razgovor i oslobodi mjesto',
  'awr.cmd.new': 'Očisti ovaj razgovor',
  'awr.cmd.stop': 'Zaustavi trenutačni odgovor',
  'awr.cmd.autopilot': 'Pokreni svaki alat bez pitanja',
  'awr.cmd.ask': 'Pitaj prije alata koji pokreću kôd ili mijenjaju podatke',
  'awr.cmd.askAll': 'Pitaj prije svakog poziva alata',
  'awr.cmd.readOnly': 'Samo čitaj; odbij promjene',
  'awr.historyEmpty': 'Još nema spremljenih razgovora.',
  'awr.deleteChat': 'Izbriši razgovor',
  'awr.messagesCount': { one: '{count} poruka', few: '{count} poruke', other: '{count} poruka' },
  'awr.approvalLead': 'Asistent želi pokrenuti',
  'awr.approve': 'Dopusti jednom',
  'awr.alwaysAllow': 'Uvijek dopusti',
  'awr.deny': 'Odbij',
  'awr.declinedReason': 'korisnik je odbio',
  'awr.readOnlyTool': 'samo čitanje',
  'awr.consentWaiting': 'čeka vaš odgovor',
  'awr.consentAllowed': 'dopušteno',
  'awr.consentDenied': 'odbijeno',
  'awr.consentDeniedReason': 'odbijeno: {reason}',
  'awr.questionLead': 'Asistent vas pita',
  'awr.questionSeveral': 'Odaberite jednu ili više, zatim Pošalji.',
  'awr.questionOther': 'Drugo…',
  'awr.questionOtherLabel': 'Vaš odgovor',
  'awr.questionSkip': 'Preskoči',
  'awr.questionExpiresIn': 'Ako ne odgovorite, asistent će sam odlučiti za {time}',
  'awr.questionRemote': 'Odgovara se u drugoj kartici, gdje asistent radi.',
  'awr.questionAutomatic': 'Asistent je nastavio bez vašeg odgovora: {reason}.',
  'awr.questionReasonTimeout': 'nitko nije odgovorio na vrijeme',
  'awr.questionReasonFailed': 'pitanje vam nije moglo biti postavljeno',
  'awr.queuedWaiting': 'čeka sljedeći korak asistenta',
  'awr.queuedForSessionTab': 'čeka da druga kartica završi',
  'awr.queuedForSessionRun': 'čeka da završi drugi odgovor',
  'awr.queuedForOtherTab': 'čeka da je druga kartica preuzme',
  'awr.noteRound': 'rekli ste između poziva alata',
  'awr.noteStep': 'rekli ste nakon ovog koraka',
  'awr.noteFinal': 'rekli ste prije odgovora',
  'awr.undelivered': {
    one: 'Nije isporučeno ({count} poruka)',
    few: 'Nije isporučeno ({count} poruke)',
    other: 'Nije isporučeno ({count} poruka)',
  },
  'awr.sendUndelivered': 'Pošalji sada',
  'awr.discardUndelivered': 'Odbaci',
  'awr.remoteRunning':
    'Asistent radi na ovom razgovoru u drugoj kartici: pratite ga ovdje, pišite mu ili ga zaustavite.',
  'awr.remoteWaitingConsent': 'Čeka vaš odgovor u drugoj kartici.',
  'awr.remoteGone':
    'Kartica u kojoj je asistent radio na ovom razgovoru zatvorila se prije nego što je završio.',
  'awr.sessionBusyTab': 'Čeka se da druga kartica završi ovaj razgovor…',
  'awr.sessionBusyRun': 'Čeka se da završi drugi odgovor u ovom razgovoru…',
  'awr.fromAnotherTab': 'iz druge kartice',
  'awr.failed': 'nije uspjelo',
  'awr.toolCostTitle':
    'Procijenjeni tokeni argumenata i rezultata koji je model pročitao te trajanje poziva',
  'awr.tier.light': 'lagani',
  'awr.tier.standard': 'standardni',
  'awr.tier.strong': 'snažni',
  'awr.tierReason.planned': 'Planer je za ovaj korak odabrao ovaj model',
  'awr.tierReason.default': 'Planer nije ocijenio ovaj korak, pa radi na uravnoteženom modelu',
  'awr.tierReason.fallback':
    'Model koji je planer tražio nije postavljen, pa korak izvodi najbliži',
  'awr.escalation.blocked': 'prijavio je prepreku',
  'awr.escalation.emptyResult': 'nije dao rezultat',
  'awr.escalation.toolArguments': 'argumenti njegovih poziva alata stalno su bili neispravni',
  'awr.escalation.outputCut': 'odgovor mu je prekinut',
  'awr.escalation.error': 'poziv modela nije uspio',
  'awr.escalated': 'Predano snažnijem modelu: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Što je napisao prethodni pokušaj',
  'awr.escalations': { one: '{count} predaja', few: '{count} predaje', other: '{count} predaja' },
  'awr.attemptTag': 'pokušaj {n}',
  'awr.replayed': 'nije ponovno pokrenuto',
  'awr.replayedTitle':
    'Ovaj je poziv već uspio u prethodnom pokušaju, pa nije pokrenut dvaput: model je dobio raniji rezultat',
  'awr.replanFailed': 'Plan se nije mogao revidirati, pa je asistent nastavio po njemu',
  'awr.files': 'Datoteke',
  'awr.showFiles': 'Prikaži datoteke',
  'awr.attachments': 'Privici',
  'awr.dropHint': 'Ispustite datoteke ovdje da ih priložite',
  'awr.attach': 'Priloži datoteke',
  'awr.attachTitle': 'Priloži datoteke ili slike (možete ih i zalijepiti ili ispustiti)',
  'awr.attachmentsOnly': '(privici)',
  'awr.binaryText': '{name} nije tekstna datoteka pa se ne može priložiti kao tekst.',
  'awr.downscaledFrom': 'smanjeno s {size}',
  'awr.convertedFrom': 'pretvoreno iz {name}',
  'awr.tooManyImages': '{names}: nije dodano - u jednu poruku stane najviše {max} slika.',
  'awr.messageTooLarge': '{names}: nije dodano - poruka bi bila veća od {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Zalijepljeni tekst · {count} znak',
    few: 'Zalijepljeni tekst · {count} znaka',
    other: 'Zalijepljeni tekst · {count} znakova',
  },
  'awr.dictatedText': {
    one: 'Izdiktirani tekst · {count} znak',
    few: 'Izdiktirani tekst · {count} znaka',
    other: 'Izdiktirani tekst · {count} znakova',
  },
  'awr.inputLimit': {
    one: 'Poruka prima do {count} znaka',
    few: 'Poruka prima do {count} znaka',
    other: 'Poruka prima do {count} znakova',
  },
  'awr.inputLimitReached': {
    one: 'Poruka je puna: {count} znak. Duži zalijepljeni tekst prilaže se kao datoteka.',
    few: 'Poruka je puna: {count} znaka. Duži zalijepljeni tekst prilaže se kao datoteka.',
    other: 'Poruka je puna: {count} znakova. Duži zalijepljeni tekst prilaže se kao datoteka.',
  },
  'awr.longTextRefused': {
    one: 'Tekst je duži nego što poruka prima ({count} znak) - nije umetnut.',
    few: 'Tekst je duži nego što poruka prima ({count} znaka) - nije umetnut.',
    other: 'Tekst je duži nego što poruka prima ({count} znakova) - nije umetnut.',
  },
  'awr.inputLimitFull': {
    one: 'Poruka je puna: {count} znak.',
    few: 'Poruka je puna: {count} znaka.',
    other: 'Poruka je puna: {count} znakova.',
  },
  'awr.pastedAsFile': {
    one: 'Zalijepljeni tekst priložen je kao datoteka: {count} znak',
    few: 'Zalijepljeni tekst priložen je kao datoteka: {count} znaka',
    other: 'Zalijepljeni tekst priložen je kao datoteka: {count} znakova',
  },
  'awr.dictatedAsFile': {
    one: 'Izdiktirani tekst priložen je kao datoteka: {count} znak',
    few: 'Izdiktirani tekst priložen je kao datoteka: {count} znaka',
    other: 'Izdiktirani tekst priložen je kao datoteka: {count} znakova',
  },
  'awr.attachmentSaveFailed':
    '{names}: nije se moglo spremiti na ovaj uređaj, pa poruka nije poslana. Oslobodite prostor ili uklonite datoteku pa pošaljite ponovno.',
  'awr.filesEmpty':
    'Još nema datoteka. Ovdje će se pojaviti ono što priložite i ono što zapiše asistent.',
  'awr.download': 'Preuzmi',
  'awr.delete': 'Izbriši',
  'awr.memorySaved': 'Zapamćeno',
  'awr.memoryUpdated': 'Memorija ažurirana',
  'awr.memoryForgotten': 'Zaboravljeno',
  'awr.memoryUndo': 'Poništi',
  'awr.memoryUndone': 'Poništeno',
  'awr.lessonSaved': 'Naučeno',
  'awr.lessonUpdated': 'Lekcija ažurirana',
  'awr.lessonForgotten': 'Lekcija zaboravljena',
  'awr.preview': 'Pregled',
  'awr.remove': 'Ukloni {name}',
  'awr.noAttachmentsWhileBusy':
    'Datoteke se ne mogu dodavati dok asistent radi. Pošaljite ih sa sljedećom porukom.',
  'awr.mediaImage': 'Slika koju je izradio asistent: {path}',
  'awr.mediaReferences': 'Predložak: {names}',
  'awr.mediaReferencesUnused':
    'Nije korišteno – ovaj model slika ne prima slike predloške: {names}',
  'awr.imageOpen': 'Otvori sliku {name}',
  'awr.imagePrevious': 'Prethodna slika',
  'awr.imageNext': 'Sljedeća slika',
  'awr.imageZoom': 'Puna veličina',
  'awr.imageCount': '{index} od {total}',
  'awr.filesWritten': 'Datoteke zapisane u ovom odgovoru: {count}',
  'awr.filesNamed': 'Datoteke u ovom odgovoru: {count}',
  'awr.filesCount': 'Datoteke: {count}',
  'awr.showInFiles': 'Prikaži u datotekama',
  'awr.kind.image': 'Slika',
  'awr.kind.text': 'Tekst',
  'awr.kind.file': 'Datoteka',
  'awr.fileOpen': 'Otvori {name}',
  'awr.fileLinkOpen': '{text} - otvori datoteku {name}',
  'awr.fileDownload': 'Preuzmi {name}',
  'awr.fileGone': 'više nije među datotekama',
  'awr.fileNoPreview': 'Ova vrsta datoteke nema pregled. Preuzmite je da biste je otvorili.',
  'awr.fileCut': 'Prikazano je samo prvih {chars} znakova. Preuzmite datoteku za ostatak.',
  'awr.fileShowRest': 'Prikaži ostatak',
  'awr.fileShowLess': 'Prikaži manje',
  'awr.fileRendered': 'Oblikovano',
  'awr.fileSource': 'Izvor',
  'awr.closePreview': 'Zatvori pregled',
  'awr.fileLines': 'Redci: {count}',
  'awr.htmlSourceNote': 'prikazano kao tekst, ništa se ne izvršava',
  'awr.htmlFrameTitle': 'HTML koji je napisao asistent',
  'awr.htmlSandboxed': 'izolirano',
  'awr.htmlNoNetwork': 'bez mreže',
  'awr.htmlScriptsOff': 'skripte isključene',
  'awr.htmlLinkedFiles': 'povezane datoteke se ne učitavaju: {names}',
  'awr.htmlTooLarge': 'Ova je stranica prevelika za pregled. Prikazan je njezin izvorni kôd.',
  'awr.htmlTaller': 'Povećaj visinu pregleda',
  'awr.htmlShorter': 'Smanji visinu pregleda',
  'awr.usageMedia': 'Izrađene slike: {count}',
  'awr.dictate': 'Diktiraj',
  'awr.dictateTitle': 'Diktiranje: govorite, zatim uredite riječi prije slanja',
  'awr.stopDictation': 'Zaustavi diktiranje',
  'awr.micListening': 'Slušam — dodirnite za kraj',
  'awr.listening': 'Slušam… ponovno dodirnite mikrofon za kraj',
  'awr.transcribing': 'Prepisujem…',
  'awr.micDenied':
    'Mikrofon je blokiran za ovu stranicu. Dopustite ga u postavkama stranice u pregledniku (ikona pokraj adrese) pa pokušajte ponovno.',
  'awr.micMissing': 'Na ovom uređaju nije pronađen mikrofon.',
  'awr.micBusy': 'Mikrofon koristi druga aplikacija.',
  'awr.micUnsupported': 'Ovaj preglednik ne može snimati zvuk na ovoj stranici.',
  'awr.dictationFailed': 'Diktiranje nije uspjelo.',
  'awr.recordVoiceMessage': 'Snimi glasovnu poruku',
  'awr.voiceMessage': 'Glasovna poruka',
  'awr.recording': 'Snimanje {elapsed}',
  'awr.recordingDone': 'Priloži snimku',
  'awr.recordingCancel': 'Odbaci snimku',
  'awr.recordingLimit': 'Snimka je dosegla najdulje trajanje i zaustavljena je; priložena je.',
  'awr.audioAttachment': 'Glasovna poruka {name}',
  'awr.transcriptOf': 'Transkript datoteke {name}',
  'awr.transcriptNote':
    'Ono što je rečeno u vašoj snimci, kako ga je čuo model govora u tekst. Moguće su pogreške.',
  'awr.readAloud': 'Poslušaj',
  'awr.readAloudPause': 'Pauza',
  'awr.readAloudResume': 'Nastavi',
  'awr.readAloudStop': 'Prestani čitati',
  'awr.readAloudLoading': 'Pripremam zvuk…',
  'awr.readAloudCode': 'Ovdje je blok koda; ne čita se.',
  'awr.readAloudFailed': 'Nije se moglo pročitati naglas.',
}

export default hr
