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
  'prov.cloudflareGateway':
    'Vaš Cloudflare AI Gateway: modeli mnogih pružatelja preko jedne adrese, uz slike i govor iz Workers AI-ja.',
  'prov.local':
    'Vaši vlastiti poslužitelji kompatibilni s OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, pristupnik: jedan ili više, za razgovor, slike ili govor. Obično bez ključa; na ovom računalu ništa ne napušta računalo.',
  'prov.localName': 'Vaš poslužitelj (kompatibilan s OpenAI)',
  'srv.add': 'Dodaj poslužitelj',
  'srv.edit': 'Uredi',
  'srv.editTitle': 'Uredi {server}',
  'srv.rowBlurb': 'Vaš vlastiti poslužitelj kompatibilan s OpenAI.',
  'srv.removeConfirm':
    'Ukloniti {server}? Njegova adresa, ključ, dodatna zaglavlja, popis modela i vlastiti glasovi brišu se s ovog uređaja, a glasovi stvoreni na njemu brišu se na poslužitelju gdje to njegov API može.',
  'srv.name': 'Naziv',
  'srv.nameHint': 'Kako aplikacija zove ovaj poslužitelj, na primjer „Ollama” ili „Slike”.',
  'srv.nameTaken': 'Drugi vaš poslužitelj već ima ovaj naziv.',
  'srv.addressHelp':
    'https:// radi s bilo kojim hostom. Obični http:// radi samo s localhost i 127.0.0.1: ova se stranica učitava preko https-a, a preglednik blokira njezine zahtjeve na bilo koju drugu http adresu (miješani sadržaj).',
  'srv.keepSecret':
    'Ostavite prazno da zadržite spremljenu vrijednost. Ostaje samo dok je adresa ista.',
  'srv.headerName': 'Naziv zaglavlja',
  'srv.headerValue': 'Vrijednost',
  'srv.headerAdd': 'Dodaj zaglavlje',
  'srv.headerRemove': 'Ukloni ovo zaglavlje',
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
  'key.baseUrlHintApp': 'Njegova adresa kompatibilna s OpenAI.',
  'key.plainHttp': 'Obični http: ključ i razgovor putuju ovom mrežom nešifrirani.',
  'key.apiKeyOptional': 'API ključ (neobavezno)',
  'key.apiKeyOptionalHint': 'Samo ako ga poslužitelj traži. Šalje se samo na ovu adresu.',
  'key.window': 'Kontekstni prozor (tokeni)',
  'key.windowHint':
    'Upišite prozor s kojim je poslužitelj pokrenut (pomoć ispod kaže kako). Prazno: što poslužitelj navodi, inače 4.096.',
  'key.tools': 'Pozivi alata',
  'key.toolsHint': 'Ako niste sigurni, ostavite prvo: radi s bilo kojim modelom.',
  'key.images': 'Slike',
  'key.imageModel': 'Model slika (neobavezno)',
  'key.imageModelHint':
    'Model na vašem poslužitelju koji izrađuje slike (POST /v1/images/generations). Prazno: na popisu se traži model čiji naziv to kaže.',
  'key.imageEdits': 'Referentne slike',
  'key.speechModel': 'Govorni model (neobavezno)',
  'key.speechModelHint':
    'Model kojim vaš poslužitelj čita naglas (POST /v1/audio/speech), na primjer tts-1-hd. Prazno: na popisu se traži model čiji naziv to kaže.',
  'key.headers': 'Dodatna zaglavlja (neobavezno)',
  'key.headersHint':
    'Šalju se samo na adresu ovog poslužitelja - na primjer CF-Access-Client-Id i CF-Access-Client-Secret za pristupnik iza Cloudflare Accessa. Takav pristupnik mora u postavkama CORS-a dopustiti i podrijetlo ove stranice.',
  'cfg.address': 'Adresa pristupnika',
  'cfg.addressHint':
    'Adresa vašeg pristupnika na vašoj domeni, na primjer https://ai.example.com - s /compat ili bez njega.',
  'cfg.token': 'Token pristupnika (neobavezno)',
  'cfg.tokenHint':
    'Samo za pristupnik s provjerom autentičnosti: AI Gateway → vaš pristupnik → Settings → Authenticated Gateway → Create token. Šalje se kao cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (neobavezno)',
  'cfg.accessIdHint':
    'Samo za pristupnik iza usluge Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (neobavezno)',
  'cfg.accessSecretHint':
    'Prikazuje se samo jednom, pri izradi servisnog tokena. Ispunite oba polja za Access ili nijedno.',
  'cfg.imageModel': 'Model za slike (neobavezno)',
  'cfg.imageModelHint':
    'ID modela iz Workers AI-ja, na primjer @cf/black-forest-labs/flux-1-schnell. Popis pristupnika ne navodi modele za slike, pa se nekoliko poznatih ipak nudi.',
  'cfg.help':
    'Koristite pristupnik na vlastitoj domeni (AI Gateway → vaš pristupnik → Domains) koji dopušta {origin}. Preglednik ne može pozivati gateway.ai.cloudflare.com: on ne dopušta drugoj web-lokaciji da čita njegove odgovore.',
  'cfg.docs': 'Dokumentacija za Cloudflare AI Gateway',
  'region.international': 'Međunarodna',
  'region.singapore': 'Međunarodna (Singapur)',
  'region.china': 'Kina',
  'region.beijing': 'Kina (Peking)',
  'opt.toolsPrompted': 'Putem uputa (bilo koji model)',
  'opt.toolsNative': 'Izvorno pozivanje funkcija',
  'opt.imagesNo': 'Modeli čitaju samo tekst',
  'opt.imagesYes': 'Modeli čitaju i slike',
  'opt.editsNo': 'Samo iz opisa',
  'opt.editsYes': 'I iz vaših slika (/v1/images/edits)',
  'local.note':
    'Da provjeri adresu, aplikacija od poslužitelja traži popis modela. Zatim se adresa i ključ šifrirani spremaju u ovaj preglednik.',
  'local.test': 'Testiraj vezu',
  'local.testing': 'Testiranje…',
  'local.testOk': 'Poslužitelj na {url} odgovara. Modeli: {count} - {models}',
  'local.testImages': 'Izrađuje slike: {models}',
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
  'err.unauthorized':
    'Pružatelj nije prihvatio ključ ({status}). Provjerite je li kopiran u cijelosti.',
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
  'err.localImageElsewhere':
    'Vaš je poslužitelj odgovorio slikom na drugoj adresi. Aplikacija uzima slike samo sa samog poslužitelja.',
  'err.localWindow': 'Kontekstni prozor je broj tokena, od 2.048 naviše.',
  'err.localNoModels':
    'Poslužitelj odgovara, ali ne navodi nijedan upotrebljiv model - ni za razgovor, ni za slike, ni za govor. Najprije učitajte neki (na primjer ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access treba i Client ID i Client Secret. Ispunite oboje ili oboje ostavite prazno.',
  'err.cfHost':
    'Preglednik ne može pozivati gateway.ai.cloudflare.com: on ne dopušta da {origin} čita njegove odgovore (CORS). Koristite pristupnik na vlastitoj domeni (AI Gateway → vaš pristupnik → Domains).',
  'err.cfCors':
    'Pristupnik na {url} odgovorio je, ali je odbio ovu stranicu (CORS). Mora dopuštati {origin}. Ako je iza usluge Cloudflare Access, provjerite i Client ID i Client Secret.',
  'err.cfUnreachable':
    'Ništa nije odgovorilo na {url}. Provjerite adresu pristupnika i svoju vezu.',
  'err.cfRefused':
    'Pristupnik je odbio pristup ({status}). Provjerite token pristupnika te Client ID i Client Secret usluge Cloudflare Access.',
  'err.cfUrlInvalid': 'Ovo nije adresa pristupnika. Unesite, na primjer, https://ai.example.com.',
  'err.cfModel':
    'Model za slike je ID iz Workers AI-ja, na primjer @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Ovo se zaglavlje ne može poslati: {name}. Koristite jednostavan naziv (slova, znamenke, crtice) koji preglednik dopušta, s vrijednošću u jednom retku.',
  'err.serverSaid': '{server}: poslužitelj je odgovorio pogreškom ({status}): „{message}”',
  'err.localRun':
    'Vaš poslužitelj nije odgovorio. Provjerite radi li još i prihvaća li ovu stranicu (Postavke → Pružatelji).',
  'err.run':
    'Odgovor nije bilo moguće dovršiti. Pokušajte ponovno; ako se ponavlja, provjerite pružatelja i njegove modele u postavkama.',
  'err.runContext':
    'Ovaj je razgovor predug za {model} (njegov prozor ima ~{window} tokena), čak i sa sažetim ranijim dijelom. Započnite novi razgovor ili odaberite model s većim prozorom.',
  'err.runContextNoSize':
    'Ovaj je razgovor predug za prozor modela {model}, čak i sa sažetim ranijim dijelom. Započnite novi razgovor ili odaberite model s većim prozorom.',
  'err.runOverhead':
    'Same upute i alati agenta trebaju oko {tokens} tokena, više nego što stane u prozor modela {model}. Odaberite model s većim prozorom ili isključite neke MCP poslužitelje i vještine.',
  'err.runNoPlan':
    '{model} nije slijedio format agenta: nije napisao plan koji bi agent mogao pročitati. Pokušajte ponovno ili odaberite jači model.',
  'err.runCutOff':
    '{model} je prekinut na {tokens} tokena prije nego što je dovršio plan. Odaberite jači model ili model s većim prozorom.',
  'err.runCutAssumed':
    '{model} je prekinut na {tokens} tokena prije nego što je dovršio plan: njegov udio prozora od {window} tokena, koji je aplikacija pretpostavila jer ga {server} ne navodi. Ako ga poslužitelj pokreće s većim prozorom, upišite ga u fine postavke ovog modela.',
  'err.runNoAnswer': '{model} nije napisao odgovor. Pokušajte ponovno ili odaberite jači model.',
  'err.toolsRefused':
    '{server} je odbio pozive alata za {model}. U Postavke → Pružatelji postavite pozive alata na „Putem uputa” ili odaberite drugi model.',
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
  'tiers.thinkingHint': 'Odabir u samom razgovoru ima prednost.',
  'tiers.thinkingDevice': 'Na ovom uređaju: određuje ga model, ne ovdje.',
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
  'use.title': 'Modeli u upotrebi',
  'use.lead':
    'Koriste se samo modeli uključeni ovdje: „Automatski” bira među njima i samo se oni prikazuju u aplikaciji. Uključena skupina preuzima i modele koje joj poslužitelj doda.',
  'use.choose': 'Odaberi modele',
  'use.needed': {
    one: '{server} nudi {count} model. Odaberite koje aplikacija smije koristiti. Dotad se koriste samo modeli koje ste sami odabrali.',
    few: '{server} nudi {count} modela. Odaberite koje aplikacija smije koristiti. Dotad se koriste samo modeli koje ste sami odabrali.',
    other:
      '{server} nudi {count} modela. Odaberite koje aplikacija smije koristiti. Dotad se koriste samo modeli koje ste sami odabrali.',
  },
  'use.noChat':
    'Nijedan od modela u upotrebi na {server} ne može razgovarati. Odaberite koje modele aplikacija smije koristiti.',
  'use.allUsed': {
    one: '{count} model je u upotrebi',
    few: 'Sva {count} modela su u upotrebi',
    other: 'Svih {count} modela je u upotrebi',
  },
  'use.some': 'U upotrebi: {used} od {total}',
  'use.all': 'Svi',
  'use.none': 'Nijedan',
  'use.group': 'Koristi sve modele skupine {group}',
  'use.model': 'Koristi {model}',
  'use.other': 'Bez skupine',
  'use.count': '{used} od {total}',
  'use.named': 'Postavljeno u postavkama poslužitelja',
  'use.pinned': 'Uvijek u upotrebi: za slike i govor',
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
  'chat.voiceMessage': 'Glasovna poruka',
  'chat.notHere':
    'Ovaj razgovor nije na ovom uređaju. Razgovori se čuvaju u pregledniku u kojem su nastali: poveznica na razgovor otvara ga samo ondje.',
  'chats.stops': 'Odgovori se još pišu. Ovo ih zaustavlja.',
  'chat.emptyLead':
    'Pitajte na bilo kojem jeziku. Za točne odgovore — zbrojeve, datume, sređivanje popisa — mogu pokrenuti mali program.',
  'chat.try1': 'Koliko je dana ostalo do kraja godine?',
  'chat.try2':
    'Poredaj ovaj popis i ukloni ponavljanja: kruška, jabuka, smokva, jabuka, kivi, kruška',
  'chat.try3': 'Pomozi mi napisati pristojno odbijanje poziva',
  'chat.orchestrate': 'Pokreni zadatak kao graf agenata',
  'chat.orchestrateHint': 'Opišite zadatak za graf agenata.',
  'chat.orchestrateExample':
    'Usporedi tri programska jezika za backend:\n1. Prikupi podatke o najpopularnijim jezicima\n2. Odaberi prva 3 i paralelno odaberi kriterije za ocjenu jezika\n3. Paralelno ocijeni odabrane jezike\n4. Neka kritičari pregledaju ocjene\n5. Složi rezultat u lijepu HTML tablicu',
  'chat.settings': 'Postavke',
  'chat.provider': 'Pružatelj',
  'chat.auto': 'Automatski',
  'chat.autoAcross': 'Automatski kod svih pružatelja',
  'chat.autoAcrossShort': 'Automatski · svi',
  'chat.thinkingFallback': 'Zadano ({level} nije dostupno za ove modele)',
  'chat.fitDone':
    'Prebačeno na {model} (prozor ~{window} tokena): raniji razgovor sažeo je {by} da stane.',
  'chat.fitTooLong':
    'Prebačeno na {model} (prozor ~{window} tokena): čak i sažet modelom {by}, ovaj je razgovor za njega predug. Započnite novi razgovor ili odaberite model s većim prozorom.',
  'chat.fitNone':
    'Ovaj je razgovor predug za {model} (prozor ~{window} tokena) i nijedan povezani model ga nije mogao sažeti. Započnite novi razgovor ili odaberite model s većim prozorom.',
  'chat.runWindow': 'prozor ~{tokens}',
  'chat.runWindowCompacted': 'prozor ~{tokens} · sažeto',
  'chat.fitOverhead':
    'Prozor modela {model} (~{window} tokena) premalen je već i za same upute i alate asistenta (oko {tokens} tokena). Odaberite model s većim prozorom.',
  'chat.fitOverheadDevice':
    'Prozor modela {model} (~{window} tokena) premalen je za upute i alate asistenta na ovom uređaju (oko {tokens} tokena). Odaberite model s većim prozorom.',
  'chat.noFileWritten': 'U ovom odgovoru nije zapisana nijedna datoteka.',
  'chat.tooSmall': 'premalen za ovaj razgovor',
  'chat.noToolCalls': 'alati putem uputa',
  'models.showAll': 'Prikaži sve modele',
  'models.hideUnfit': 'Sakrij modele koji ne mogu pokretati agenta',
  'models.hiddenNote':
    'Skriveni modeli koji ne mogu pokretati agenta: {count}. Uključite da ih vidite s razlogom; i dalje možete odabrati neki.',
  'models.whyNotChat': 'nije model za razgovor',
  'models.whyNoTools': 'bez poziva alata',
  'models.whyTooSmall': 'premalen za agenta',
  'picker.title': 'Odaberite model',
  'picker.open': 'Pretraži sve modele…',
  'picker.search': 'Pretraži modele',
  'picker.pinned': 'Prikvačeni',
  'picker.recent': 'Nedavni',
  'picker.pin': 'Prikvači {model}',
  'picker.unpin': 'Otkvači {model}',
  'picker.none': 'Nijedan model ne odgovara „{query}”.',
  'picker.tools': 'alati',
  'picker.vision': 'slike',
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
  'img.leadOff':
    'Asistent može izrađivati slike pomoću modela za slike povezanog pružatelja (svaku sliku plaćate svojim ključem), vašeg vlastitog poslužitelja ili na ovom uređaju.',
  'img.leadServer':
    'Asistent izrađuje slike pomoću modela za slike vašeg poslužitelja {server}. Radi ondje: nijedan pružatelj to ne naplaćuje vašim ključem.',
  'img.leadGateway':
    'Asistent izrađuje slike modelom za slike iz Workers AI-ja preko vašeg Cloudflare AI Gatewaya. Cloudflare ih naplaćuje na vašem računu.',
  'img.leadDevice':
    'Asistent izrađuje slike pomoću {model} na ovom uređaju. Radi ovdje: besplatno i bez mreže nakon što se model preuzme.',
  'img.off': 'Isključeno',
  'img.model': 'Model za slike',
  'img.auto': 'Automatski: {model}',
  'img.none':
    'Nijedan od povezanih pružatelja ovdje ne može izrađivati slike. Mogu Google AI, OpenAI, OpenRouter i Cloudflare AI Gateway.',
  'img.noModel': 'Ovaj ključ za {provider} nema nijedan model za slike.',
  'img.pictures': 'Kad zatražim sliku',
  'img.picturesAsk': 'Pitaj me',
  'img.picturesGenerate': 'Uvijek generiraj',
  'img.picturesDraw': 'Uvijek nacrtaj',
  'img.picturesNote':
    '„Pitaj me”: jednom po razgovoru asistent pita treba li generirati sliku (troši kvotu slika ovog ključa) ili je nacrtati kao SVG.',
  'img.picturesNoteServer':
    '„Pitaj me”: jednom po razgovoru asistent pita treba li generirati sliku (izrađuje je vaš poslužitelj) ili je nacrtati kao SVG.',
  'img.picturesNoteGateway':
    'Pitaj me: jednom po razgovoru asistent pita treba li generirati sliku (izrađuje je vaš pristupnik, naplaćuje Cloudflare) ili je nacrtati kao SVG.',
  'img.picturesNoteDevice':
    '„Pitaj me”: jednom po razgovoru asistent pita treba li generirati sliku (izrađuje se na ovom uređaju, besplatno) ili je nacrtati kao SVG.',
  'img.deviceNote':
    'Slike izrađuje {model} na ovom uređaju: opis se nikamo ne šalje i besplatno je. Slika ima 384 × 384 piksela i traje nekoliko minuta; razgovor pokazuje koliko je gotovo, uz Zaustavi.',
  'img.deviceNoteCpu':
    'Slike izrađuje {model} na ovom uređaju: opis se nikamo ne šalje i besplatno je. Slika ima 512 × 512 piksela i traje nekoliko minuta; razgovor pokazuje koliko je gotovo, uz Zaustavi.',
  'img.deviceNote512':
    'Slike izrađuje {model} na ovom uređaju: opis se nikamo ne šalje i besplatno je. Slika ima 512 × 512 piksela i traje nekoliko minuta; razgovor pokazuje koliko je gotovo, uz Zaustavi.',
  'img.deviceNote1024':
    'Slike izrađuje {model} na ovom uređaju: opis se nikamo ne šalje i besplatno je. Slika ima 1024 × 1024 piksela i traje nekoliko minuta; razgovor pokazuje koliko je gotovo, uz Zaustavi.',
  'img.deviceOffer':
    'Slike se mogu izrađivati i na ovom uređaju, bez pružatelja i bez slanja: preuzmite {model} ({size}) u nastavku, zatim gore odaberite „{option}”. Radi na grafičkom čipu i treba nekoliko minuta po slici.',
  'img.deviceModel': 'Model na ovom uređaju',
  'img.deviceOfferCpu':
    'Slike se mogu izrađivati i na ovom uređaju, bez pružatelja i bez slanja: preuzmite {model} ({size}) u nastavku, zatim gore odaberite „{option}”. Radi na procesoru i treba nekoliko minuta po slici.',
  'img.deviceAbsent':
    'Slike se trebaju izrađivati na ovom uređaju, ali {model} nije ovdje - izbrisan, preglednik ga je očistio ili je ovo drugi uređaj. Preuzmite ga u nastavku ili odaberite pružatelja: do tada se slike ne izrađuju.',
  'img.deviceMaking': 'Slika se izrađuje na ovom uređaju: {percent} %',
  'img.deviceLoading': 'Učitava se {model} na ovom uređaju…',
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
    'Nijedan vaš pružatelj ovdje ne pretvara govor u tekst (Google, OpenAI, OpenRouter i Cloudflare AI Gateway to rade).',
  'voice.sttModel': 'Model govora u tekst',
  'voice.sttSound':
    'Zvuk ide na {provider} s vašim ključem, samo kad koristite mikrofon ili priložite snimku. Ono što mikrofon čuje ne čuva se na ovom uređaju.',
  'voice.sttCostOpenai': 'OpenAI naplaćuje po minuti zvuka: oko $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google naplaćuje zvuk kao ulazne tokene modela (oko 25 u sekundi); besplatni ključ ima dnevno ograničenje.',
  'voice.sttCostOpenrouter':
    'Na ovom se uređaju snimka pretvara u WAV datoteku; OpenRouter je prosljeđuje pružatelju odabranog modela, od kojeg se traži da zapiše samo ono što je rečeno. Naplaćuje se kao audio ulaz tog modela, po cijenama koje OpenRouter za njega navodi.',
  'voice.dictation': 'Diktiranje: mikrofon u polju poruke',
  'voice.engine': 'Prepoznaje',
  'voice.engineProvider': '{provider}, s vašim ključem',
  'voice.engineGateway': 'Vaš Cloudflare AI Gateway',
  'voice.engineBrowser': 'Vlastita govorna usluga preglednika',
  'voice.engineBrowserNote':
    'S uslugom preglednika vaš glas ide proizvođaču preglednika – Googleu u Chromeu, Appleu u Safariju – a ne pružatelju kojeg ste povezali.',
  'voice.readTitle': 'Čitanje naglas',
  'voice.read': 'Gumb Poslušaj uz svaki odgovor',
  'voice.readBy': 'Čita',
  'voice.readDevice': 'Glasovi ovog uređaja (besplatno)',
  'voice.readDeviceNote':
    'Većina glasova preglednika nalazi se na ovom uređaju i radi bez mreže; mrežni glas (označen) šalje tekst proizvođaču preglednika.',
  'voice.online': 'mrežni',
  'voice.readProvider': 'Glas pružatelja {provider}',
  'voice.readClone': 'Vaš glas na ovom uređaju',
  'voice.readModel': 'Glasovni model na ovom uređaju',
  'voice.cloneNote':
    '{voice} čita engleski na ovom uređaju: ništa se ne šalje. Ostale jezike čita glas uređaja u nastavku. Prvi dio potraje.',
  'voice.modelNote':
    '{model} čita na ovom uređaju odabranim glasom: ništa se ne šalje i besplatno je. Jezik koji nema čita glas uređaja ispod. Prvi dio potraje.',
  'voice.cloneOther':
    'Vaš glas na ovom uređaju govori samo engleski: ovo je pročitao glas uređaja.',
  'voice.modelOther': '{model} ne govori ovaj jezik: pročitao ga je glas uređaja.',
  'voice.readSends':
    'Tekst odgovora ide na {provider} s vašim ključem svaki put kad pritisnete Poslušaj.',
  'voice.readSendsServer':
    'Tekst odgovora ide na vaš poslužitelj {provider} svaki put kad pritisnete Poslušaj.',
  'voice.readSendsGateway':
    'Tekst odgovora prolazi kroz vaš Cloudflare AI Gateway svaki put kad pritisnete Poslušaj.',
  'voice.sttSoundGateway':
    'Zvuk prolazi kroz vaš Cloudflare AI Gateway, samo kad koristite mikrofon ili priložite snimku. Ono što mikrofon čuje ne čuva se na ovom uređaju.',
  'voice.sttCostCloudflare':
    'Workers AI naplaćuje po minuti zvuka: oko $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI naplaćuje po pročitanom tekstu: $0.015 (aura-1) ili $0.030 (aura-2) za tisuću znakova.',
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
  'voice.ttsCostLocal': 'Besplatno: čita vaš vlastiti poslužitelj.',
  'voice.readFallback':
    'Vaš poslužitelj nije odgovorio, pa se ovaj odgovor čita glasom ovog uređaja.',
  'voice.readReplaced':
    '{provider} trenutačno nema dostupan glas, pa se ovaj odgovor čita drugim glasom.',
  'voice.readFailed': 'Čitanje naglas nije uspjelo: {reason}',
  'voice.notTranscript':
    'Model nije odgovorio prijepisom onoga što je rečeno: odaberite drugi model govora u tekst u Postavke → Glas.',
  'voice.unreadable': 'Ovaj preglednik nije mogao pročitati snimku.',
  'voice.tooLong': 'Snimka je dulja od 5 minuta.',
  'voice.pendingStt':
    'Pretvaranje govora u tekst postavljeno je na {model}, kojeg još nema na ovom uređaju: diktiranje i način „Naizmjence” isključeni su dok se ne preuzme.',
  'voice.pendingRead':
    'Čitanje naglas postavljeno je na {model}, kojeg još nema na ovom uređaju: dok se ne preuzme, čitaju glasovi uređaja.',
  'voice.pendingSetup':
    '{model}, odabran u Postavke → Glas, ne može raditi na ovom uređaju: ondje odaberite drugi model.',
  'voice.pendingAction': 'Postavke glasa',
  'talk.title': 'Razgovor',
  'talk.lead':
    'Razgovarajte bez ruku: asistent sluša, odgovara naglas i opet sluša. Izgovoreno ostaje u razgovoru kao tekst. Zvuk se ne pohranjuje.',
  'talk.on': 'Glasovni razgovor',
  'talk.way': 'Kako razgovarati',
  'talk.wayLive': 'Google AI prijenos uživo',
  'talk.wayChain': 'Prepoznavanje i čitanje naglas',
  'talk.price': 'Oko {price} po minuti',
  'talk.priceUnder': 'Manje od {price} po minuti',
  'talk.soundLive': 'Zvuk se prenosi u Google AI s vašim ključem i Google odgovara naglas.',
  'talk.soundSent': 'Zvuk se šalje u {provider} s vašim ključem da bi se zapisao kao tekst.',
  'talk.soundServer': 'Zvuk se šalje na vaš poslužitelj, {provider}, da bi se zapisao kao tekst.',
  'talk.soundGateway': 'Zvuk prolazi kroz vaš Cloudflare AI Gateway da bi se zapisao kao tekst.',
  'talk.soundHere': 'Govor se prepoznaje na ovom uređaju i njegov se zvuk nikamo ne šalje.',
  'talk.readBy': '{provider} čita odgovore naglas i dobiva njihov tekst.',
  'talk.readBrowser': 'Glasovi vašeg preglednika čitaju odgovore.',
  'talk.readHere': 'Glasovni model na ovom uređaju čita odgovore.',
  'talk.none':
    'Da biste ovdje razgovarali, povežite Google AI ili pružatelja koji prepoznaje govor ili preuzmite govorni model.',
  'talk.name': 'Ime asistenta',
  'talk.nameHint': 'Njime ga oslovljavate. Prazno: bez imena.',
  'talk.silence': 'Završi nakon tišine od',
  'talk.max': 'Najdulji razgovor',
  'talk.minutes': '{count} min',
  'talk.strict': 'Uz izgovoreno „da” treba i broj',
  'talk.strictHint':
    'U razgovoru recite „da” i broj koji čujete; u načinu Naizmjence radnju dopušta samo gumb.',
  'talk.needsPress': 'Ovo dopušta samo gumb: izgovoreno „da” nije dovoljno.',
  'talk.bargeIn': 'Prekidanje čitanja glasom',
  'talk.bargeInOff': 'Isključeno',
  'talk.bargeInOffHint':
    'Mikrofon je isključen dok se čita odgovor. Gumb za zaustavljanje završava čitanje.',
  'talk.bargeInAuto': 'Pametno',
  'talk.bargeInAutoHint':
    'Nastavite govoriti sekundu-dvije da zaustavite čitanje pa govorite kad aplikacija počne slušati: ono što kažete preko čitanja ne šalje se. Jedna kratka riječ možda neće biti dovoljna, a glas tek malo glasniji od zvučnika možda ga uopće neće zaustaviti. S nekim glasovima, primjerice glasovima ovog uređaja, ne može razlikovati vaš glas od čitanja: tada mikrofon ostaje isključen. Kad se zvuk čitanja vraća sa znatnim kašnjenjem, kao kod mnogih Bluetooth zvučnika, glas ga ne zaustavlja: upotrijebite gumb za zaustavljanje.',
  'talk.bargeInAlways': 'Uvijek',
  'talk.bargeInAlwaysHint': 'Sa slušalicama. Na zvučniku asistent čuje sam sebe.',
  'talk.tasks': 'Više stvari odjednom',
  'talk.tasksHint':
    'Do 3 zadatka rade u pozadini dok razgovarate. Svaki pita prije nego što nešto promijeni, a možete pitati kako ide ili ga zaustaviti. Isključeno: jedna po jedna stvar.',
  'talk.tasksHintOne':
    'Zadaci rade u pozadini dok razgovarate, jedan po jedan: ostali čekaju svoj red. Svaki pita prije nego što nešto promijeni, a možete pitati kako ide ili ga zaustaviti.',
  'talk.taskTokens': 'Proračun tokena za zadatke',
  'talk.taskTokensHint':
    'Za sve zadatke jednog razgovora zajedno. Kad se potroši, pitat ćemo vas treba li nastaviti.',
  'talk.tokens': '{tokens} tokena',
  'talk.tokensNone': 'Bez ograničenja',
  'talk.autopilot': 'Autopilot u razgovorima',
  'talk.autopilotHint':
    'Radnje se izvršavaju bez pitanja, i one nepovratne. Upozorenje se prikazuje jednom.',
  'talk.consentTitle': 'Slati zvuk u {provider}?',
  'talk.consentKept': 'Zvuk se ne pohranjuje. Izgovoreno postaje obične poruke razgovora.',
  'talk.consentAllow': 'Dopusti i pokreni',
  'talk.autoTitle': 'Izvršava se na autopilotu',
  'talk.autoSoon': 'Izvršit će se nakon najave ako ne progovorite. Za otkazivanje recite „{stop}”.',
  'talk.autoIn': 'Izvršit će se za {seconds} s ako ne progovorite. Za otkazivanje recite „{stop}”.',
  'talk.stop': 'Stop',
  'talk.errorKey':
    'Ključ za {provider} nedostaje ili je odbijen. Provjerite ga u odjeljku „Pružatelji”.',
  'talk.errorOffline': 'Izvan mreže ste. Za razgovor treba veza.',
  'talk.errorStart': 'Razgovor nije mogao započeti.',
  'talk.modes':
    'Svaki glasovni način uključuje se vlastitim gumbom ispod polja za poruku. Ovdje se vidi na čemu koji radi.',
  'talk.change': 'Promijeni',
  'set.title': 'Postavke',
  'set.back': 'Natrag na razgovor',
  'set.closeConfirm': 'Zatvoriti bez spremanja? Ono što ste upisali u obrazac bit će izgubljeno.',
  'set.language': 'Jezik',
  'set.languageAuto': 'Automatski: {language}',
  'set.appearance': 'Izgled',
  'set.appearanceStandard': 'Standardni',
  'set.appearanceGlass': 'Staklo',
  'set.appearancePaper': 'Papir',
  'set.appearanceContrast': 'Visoki kontrast',
  'set.appearanceNote':
    'Staklo samo postaje puno kada vaš uređaj traži manje prozirnosti ili više kontrasta.',
  'set.providers': 'Pružatelji',
  'set.operator': 'Odgovara u razgovoru',
  'set.useForChat': 'Koristi u razgovoru',
  'set.connected': 'Povezano',
  'set.connect': 'Poveži',
  'set.recheck': 'Provjeri ključ',
  'set.replaceKey': 'Zamijeni ključ',
  'set.keyOk': 'Ključ radi.',
  'set.remove': 'Ukloni ključ',
  'set.removeConfirm': 'Ukloniti ključ za {provider} s ovog uređaja?',
  'set.models': 'Modeli',
  'set.subagents': 'Pomoćni agenti',
  'set.subagentsLead':
    'Asistent može pokretati pomoćnike za dijelove zadatka. Rade na istim modelima, troše proračun ovog razgovora i pitaju prije promjena, kao i sam asistent.',
  'set.tools': 'Alati',
  'set.toolsLead': 'Što asistent može sam. Ono što isključite ne dobiva.',
  'set.runJs': 'Pokretanje JavaScripta',
  'set.runJsLead': 'Točni izračuni, datumi i obrada podataka. Bez pristupa mreži.',
  'set.runSql': 'SQL tablice',
  'set.runSqlLead':
    'Baza podataka u memoriji za zbrojeve, grupiranje i rangiranje. Traje jedan zadatak.',
  'set.workspace': 'Datoteke',
  'set.workspaceLead':
    'Asistent čita vaše datoteke i sprema nove. Ostaju na ovom uređaju. Isključivanje ništa ne briše.',
  'set.webFetch': 'Čitanje web-mjesta',
  'set.webFetchLead': 'Asistent otvara stranice i čita ih.',
  'set.hosts': 'Adresa web-mjesta',
  'set.hostsNote':
    '{wildcard} obuhvaća poddomene. Iz preglednika se mogu čitati samo mjesta koja to dopuštaju.',
  'set.hostsNoteAccess':
    '{wildcard} obuhvaća poddomene. Mogu se čitati samo mjesta koja to dopuštaju ili na kojima ste dopustili proširenje.',
  'set.hostsSecret': 'Ovo izgleda kao lozinka ili ključ.',
  'set.onlyAllowed': 'Samo dopuštena',
  'set.anySite': 'Bilo koja',
  'set.anySiteWarn':
    'Asistent tada može čitati bilo koje javno mjesto, a stranica može sadržavati tekst napisan da ga navodi.',
  'set.hostBad': 'Unesite adresu web-mjesta, na primjer en.wikipedia.org.',
  'set.hostDuplicate': '{host} već je na popisu.',
  'set.hostsFull': 'Popis je pun. Uklonite neko mjesto da biste dodali drugo.',
  'set.hostLast': 'Posljednje mjesto ostaje na popisu. Da se ne čita nijedno, isključite čitanje.',
  'set.hostsAsk': 'Ako zatreba web-mjesto koje nije na popisu, asistent će pitati u razgovoru.',
  'set.siteFromChat': 'dodano iz razgovora',
  'set.keyAdd': 'Dodaj ključ',
  'set.keyAddSite': 'Dodaj web-mjesto s ključem',
  'set.keySites': 'Web-mjesta s ključevima',
  'set.keyHeaders': 'Ključ dodan: {names}',
  'set.keyMissing': 'Ključ nedostaje',
  'set.keyWrites': 'Smije mijenjati podatke',
  'set.keyListed': 'Web-mjesto samo će se pojaviti na popisu dopuštenih.',
  'set.keyHow': 'Kako se šalje',
  'set.keyBearer': 'Bearer token',
  'set.keyCustom': 'Vlastito zaglavlje',
  'set.keyToken': 'Token',
  'set.keySaved': 'Spremljen',
  'set.keyReplace': 'Za zamjenu upišite novi.',
  'set.keyPrivate': 'Asistent ne vidi ključ. Šalje se samo na {host}.',
  'set.keyPrivateSite': 'Asistent ne vidi ključ. Šalje se samo na ovo web-mjesto.',
  'set.keyCors': 'Ovdje rade samo usluge koje primaju zahtjeve iz preglednika.',
  'set.keyCorsAccess':
    'Za uslugu koja ne prima zahtjeve iz preglednika otvorite njezino web-mjesto na kartici i ondje dopustite proširenje.',
  'set.keyMoreHeader': 'Dodaj još jedno zaglavlje',
  'set.keyRemoveHeader': 'Ukloni zaglavlje',
  'set.keyWrite': 'Dopusti mijenjanje podataka',
  'set.keyWriteNote':
    'Inače asistent smije samo čitati. Promjene se potvrđuju prema uobičajenim pravilima razgovora.',
  'set.keyDeleteSite': 'Izbriši web-mjesto',
  'set.keyDelete': 'Izbriši ključ',
  'set.keyDeleteAsk': 'Izbrisati {host}? Briše se i ključ.',
  'set.keyDeleteLast':
    '{host} je jedino dopušteno web-mjesto pa ostaje na popisu. Briše se samo ključ.',
  'set.keyBadHost': 'Upišite jednu točnu adresu, npr. api.example.com, bez *.',
  'set.keyHasOne': '{host} već ima ključ.',
  'set.keyTooMany': 'Ključeve može imati najviše {max} web-mjesta.',
  'set.keyNoToken': 'Upišite token.',
  'set.keyNoName': 'Upišite naziv zaglavlja.',
  'set.keyBadName': '{name} nije naziv zaglavlja.',
  'set.keyRefusedName': 'Preglednik ne dopušta postaviti {name}.',
  'set.keyTwice': '{name} je navedeno dvaput.',
  'set.keyNoValue': 'Upišite vrijednost zaglavlja.',
  'set.keyBadValue': 'Vrijednost je jedan redak latiničnih slova, znamenki i znakova.',
  'set.keyManyHeaders': 'Najviše {max} zaglavlja za jedno web-mjesto.',
  'set.keyNotSaved': 'Ključ nije bilo moguće spremiti.',
  'chat.siteBlocked':
    '{host} nije odgovorio pregledniku. Ovdje rade samo usluge koje primaju zahtjeve iz preglednika; moguće je i da web-mjesto ne radi.',
  'chat.siteBlockedAccess':
    '{host} nije odgovorio. Ako ne prima zahtjeve iz preglednika, otvorite ga na kartici i ondje dopustite proširenje; moguće je i da web-mjesto ne radi.',
  'chat.siteBlockedWrite':
    'Promjena je ipak možda izvršena: provjerite na web-mjestu prije novog pokušaja.',
  'set.siteListFull':
    'Popis web-mjesta je pun, pa {host} nije spremljen. Asistent ga zasad može čitati, a kasnije će ponovno pitati.',
  'set.siteNotSaved':
    '{host} nije bilo moguće dodati na popis web-mjesta. Asistent ga zasad može čitati, a kasnije će ponovno pitati.',
  'set.ask': 'Pitanja za vas',
  'set.askLead': 'Asistent vas može pitati kad mu nešto nedostaje.',
  'set.approvals': 'Odobrenja',
  'set.approvalsLead': 'Kada pitati prije radnje. Isto se prebacuje u razgovoru.',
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
  'set.deleteHeld':
    'Još nije sve izbrisano: vaši se podaci i dalje koriste. Zatvorite ostale kartice i prozore aplikacije i brisanje će se dovršiti samo.',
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
  'bk.part.settingsOver': 'Postavke (one iz kopije zamjenjuju vaše)',
  'bk.part.models': 'Odabrani modeli: {count}',
  'bk.part.skills': 'Vještine: {count}',
  'bk.part.mcp': 'MCP poslužitelji: {count}',
  'bk.part.memory': 'Bilješke: {count}',
  'bk.part.lessons': 'Lekcije: {count}',
  'bk.part.bad': 'Ovaj dio nije prošao provjere i izostavlja se.',
  'bk.replaceSkills': 'Zamijeni moje vještine istog naziva: {names}',
  'bk.fl.lead': 'Izradila ju je aplikacija na Flutteru. Što ova aplikacija nema, ostaje izvan:',
  'bk.fl.chatSource':
    'Razgovori s agentom na poslužitelju, vraćaju se kao obični razgovori: {count}',
  'bk.fl.skillBuiltin': 'Vještine s imenom ugrađene vještine ovdje: {count}',
  'bk.fl.sse': 'MCP poslužitelji preko starijeg protokola HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'Model za razgovor na onom uređaju: preuzmite model ovdje.',
  'bk.fl.backend': 'Poslužitelj agenta: ovdje nije pružatelj.',
  'bk.fl.look': 'Izgled: ova aplikacija zadržava svoj.',
  'bk.fl.server': 'Adresa vašeg poslužitelja vraća se samo zajedno s ključevima.',
  'bk.fl.gateway': 'Adresa pristupnika vraća se samo zajedno s ključevima.',
  'bk.fl.settings':
    'Vlastiti prekidači aplikacije na Flutteru, njezin kontekstni prozor i krugovi po koraku, glas onog uređaja i ručno upisani modeli.',
  'bk.fl.keysLeft': 'Ključevi bez pružatelja ovdje, izostavljeni: {count}',
  'bk.unread': 'Izostavljeno jer vraćanje to ne može preuzeti: {count}',
  'bk.leftOut': 'Nije u datoteci jer vraćanje to ne bi preuzelo ({count}): {names}',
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
  'own.title': 'Vlastiti glas',
  'own.lead':
    'Odgovori se mogu čitati vašim vlastitim glasom: vaš poslužitelj ({server}) izrađuje ga iz kratke snimke vas ili koristi glas koji već ima. Snimka ide samo na taj poslužitelj, na {url}, i nikamo drugamo.',
  'own.needServer':
    'Najprije povežite „{server}” (Postavke → Pružatelji) da biste dodali vlastiti glas.',
  'own.how': 'Kako',
  'own.howVllm': 'Izradi iz snimke (vLLM-Omni)',
  'own.howChatterbox': 'Izradi iz snimke (Chatterbox TTS API)',
  'own.howNamed': 'Glas koji moj poslužitelj već ima',
  'own.name': 'Naziv glasa',
  'own.nameHint': 'Slova, znamenke, razmaci, točke, crtice ili podvlake; do 40.',
  'own.errTaken': 'Već imate glas s tim nazivom.',
  'own.consent':
    'Koristite samo vlastiti glas ili glas osobe koja vam je dopustila da ga kopirate.',
  'own.chatHint':
    'Ili u razgovoru: priložite zvučnu datoteku i zatražite „napravi moj glas od ovoga”.',
  'own.madeRecord': 'Glas {name} izrađen iz vaše snimke na {server}.',
  'own.record': 'Snimi',
  'own.stop': 'Zaustavi',
  'own.pick': 'Odaberi zvučnu datoteku',
  'own.clipHint': 'Do {seconds} sekundi, na tihom mjestu; najviše 10 MB.',
  'own.clipReady': 'Snimka je spremna ({size}). Šalje se tek kad izradite glas.',
  'own.keep': 'Zadrži snimku na ovom uređaju',
  'own.keepHint':
    'Isključeno: snimka nestaje kad je glas izrađen. Uključeno: čuva se samo u ovom pregledniku (nikad u sigurnosnoj kopiji) i briše se s glasom.',
  'own.create': 'Izradi glas',
  'own.add': 'Dodaj glas',
  'own.created': 'Glas {name} je spreman. Odaberite ga gore, pod Glas.',
  'own.createdNotKept': 'Glas {name} je spreman, ali ovaj preglednik nije mogao zadržati snimku.',
  'own.failed': 'Glas nije izrađen. {reason}',
  'own.errName': 'Dajte glasu naziv: slova, znamenke, razmaci, točke, crtice ili podvlake, do 40.',
  'own.errClip': 'Snimite isječak ili odaberite zvučnu datoteku do 10 MB.',
  'own.micRefused': 'Mikrofon nije dopušten.',
  'own.cloned': '{name} (kloniran)',
  'own.onServer': '{name} (na vašem poslužitelju)',
  'own.kept': 'snimka zadržana ovdje',
  'own.deleteAsk':
    'Izbrisati {name}? Snimka se briše ovdje, a vaš se poslužitelj moli da izbriše glas.',
  'own.deleted': '{name} je izbrisan, ovdje i na vašem poslužitelju.',
  'own.deletedNamed': '{name} je uklonjen s popisa; glas ostaje na vašem poslužitelju.',
  'own.deleteUnreached':
    '{name} je izbrisan ovdje, ali vaš poslužitelj nije odgovorio: glas je možda još ondje.',
  'dv.title': 'Vaš glas na ovom uređaju',
  'dv.lead':
    'Izradite glas od nekoliko sekundi vlastitog isječka i slušajte odgovore njime - izrađuje se ovdje, na grafičkom čipu, uz Chatterbox. Isječak ostaje na ovom uređaju i nikamo se ne šalje. Samo engleski.',
  'dv.leadMany':
    'Izradite glas od nekoliko sekundi vlastitog isječka i slušajte odgovore njime - izrađuje se ovdje, na grafičkom čipu, uz Chatterbox. Isječak ostaje na ovom uređaju i nikamo se ne šalje.',
  'dv.model': 'Model koji stvara glas',
  'dv.clipReady': 'Isječak je spreman ({size}). Ostaje na ovom uređaju.',
  'dv.created': 'Glas {name} je spreman. Gore pod Čitanje naglas odaberite „{option}”.',
  'dv.notKept': 'Glas nije izrađen: ovaj preglednik nije mogao spremiti isječak.',
  'dv.deleted': '{name} i njegov isječak izbrisani su s ovog uređaja.',
  'dv.deleteAsk': 'Izbrisati {name} i njegov isječak s ovog uređaja?',
  'common.cancel': 'Odustani',
  'common.close': 'Zatvori',
  'common.delete': 'Izbriši',
  'common.dismiss': 'Odbaci',
  'common.working': 'Radim…',
  'tune.title': 'Fine postavke',
  'tune.openFor': 'Fine postavke za {model}',
  'tune.lead':
    'Napredno. Aplikacija sve ovo postavlja sama: mijenjajte polje samo ako ovaj model ne radi dobro. Svako polje kaže što daje Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Spremi',
  'tune.reset': 'Vrati na Auto',
  'tune.resetAll': 'Vrati sve na Auto',
  'tune.errNumber': 'Upišite cijeli broj.',
  'tune.errRange': 'Upotrijebite broj od {min} do {max}.',
  'tune.window': 'Kontekstni prozor (tokeni)',
  'tune.windowNote':
    'Koliko model čita odjednom. Razgovor se prilagođava prozoru i sažima prije nego što se napuni.',
  'tune.srcProvider': 'Auto: ~{tokens} (od pružatelja).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (pretpostavka: poslužitelj ga ne navodi). Upišite prozor s kojim ga poslužitelj pokreće.',
  'tune.srcDevice': '{tokens} (na ovom uređaju: određuje ga model, ne ovdje).',
  'tune.windowClamped':
    'Pružatelj navodi ~{tokens}: veći prozor bio bi odbijen, pa se koristi ~{tokens}.',
  'tune.thinking': 'Razmišljanje',
  'tune.thinkingNote':
    'Tokeni razmišljanja plaćaju se kao izlaz: viša razina pomaže kod teških zadataka, stoji više i traje dulje.',
  'tune.thinkAutoOn': 'Auto: ovaj model zadano razmišlja sam.',
  'tune.thinkAutoOff': 'Auto: ništa se ne traži; odlučuje pružatelj.',
  'tune.optOff': 'Isključeno',
  'tune.optLow': 'Niska',
  'tune.optMedium': 'Srednja',
  'tune.optHigh': 'Visoka',
  'tune.optBudget': 'Proračun tokena',
  'tune.budget': 'Proračun za razmišljanje (tokeni)',
  'tune.budgetNote':
    'Anthropic i Gemini primaju točan proračun; ostali pružatelji razmišljaju na Visoka.',
  'tune.budgetTooBig': 'Ovaj proračun ne stane (mora biti manji od {tokens}): koristi se „{high}“.',
  'tune.cap': 'Granica izlaza jednog poziva (tokeni)',
  'tune.capNote': 'Najviše što jedan poziv smije napisati. Dug odgovor ili datoteka traži više.',
  'tune.capAuto': 'Auto: oko {answer} za odgovor i {step} za korak (udio prozora).',
  'tune.capAutoThinks': 'Auto: bez granice dok model razmišlja – vrijedi ograničenje pružatelja.',
  'tune.capClamped': 'Iznad prozora (~{tokens}): koristi se ~{tokens}.',
  'tune.tools': 'Pozivi alata',
  'tune.toolsNote':
    'Izvorno: vlastiti pozivi funkcija modela. Kroz upute: JSON u tekstu, koji svaki model zna napisati.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Napredno',
  'adv.lead':
    'Kako agent radi na odgovoru. Auto je ono što aplikacija radi sama; mijenjajte samo kad treba.',
  'adv.compaction': 'Sažimaj duge razgovore',
  'adv.compactionNote':
    'Prije nego što se prozor napuni, raniji dio se sažima. Isključeno: dugi razgovor staje kad više ne stane.',
  'adv.threshold': 'Sažimaj na (% prozora)',
  'adv.thresholdAuto': 'Auto: {value} %. Niže sažima ranije, pa sažetak češće košta.',
  'adv.summariser': 'Tko piše sažetke',
  'adv.summariserAuto': 'Auto: model koji piše odgovore ({model}).',
  'adv.loopNote':
    'Granice jednog odgovora. Izvođenje koje dosegne jednu staje na sljedećem koraku i ipak odgovara.',
  'adv.maxPlanSteps': 'Koraka u planu',
  'adv.maxIterations': 'Izvedenih koraka po odgovoru',
  'adv.maxRevisions': 'Izmjena plana po odgovoru',
  'adv.maxToolCalls': 'Poziva alata po odgovoru',
  'adv.helpersPerRun': 'Drugih modela po odgovoru',
  'adv.stepTimeout': 'Vremensko ograničenje koraka (sekunde)',
  'adv.maxTotalTokens': 'Proračun tokena po odgovoru',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'bez granice',
  'device.title': 'Modeli na ovom uređaju',
  'device.lead':
    'Modeli koji rade u ovom pregledniku, na ovom uređaju. Svaki se preuzima jednom - s Hugging Facea, kod modela za razgovor i s GitHuba - i zatim radi i bez veze.',
  'device.chatNote':
    'Radi na grafičkom čipu uređaja (WebGPU). Manji i sporiji od modela u oblaku, s kratkim pamćenjem razgovora. Samo razgovor - bez slika, pretraživanja weba ili glasa preko njega.',
  'device.checking': 'Provjeravamo što ovaj uređaj može pokrenuti…',
  'device.noWebgpu':
    'Modeli kojima treba grafički čip - modeli za chat i Whisper large v3 turbo - ne mogu raditi u ovom pregledniku: nema WebGPU. Imaju ga noviji Chrome i Edge te Safari 26. Ništa nije preuzeto. Govor u tekst i pretraživanje po značenju u nastavku rade i bez njega.',
  'device.noAdapter':
    'Modeli kojima treba grafički čip - modeli za chat i Whisper large v3 turbo - ne mogu raditi ovdje: ovaj preglednik ima WebGPU, ali nema grafički čip koji smije koristiti (možda je isključen ili čip nije podržan). Ništa nije preuzeto. Govor u tekst i pretraživanje po značenju u nastavku rade i bez njega.',
  'device.memoryUnknown':
    'Ovaj preglednik ne kaže koliko memorije uređaj ima, pa se nude samo modeli kojima treba najviše {limit} grafičke memorije.',
  'device.size': 'Preuzimanje {size} · treba {memory} grafičke memorije',
  'device.bits': '{bits}-bitna verzija',
  'device.window1k': 'kratko pamćenje: 1024 tokena',
  'device.math32': 'verzija za grafičke čipove bez 16-bitnih brojeva',
  'device.noF16':
    'Ne na ovom uređaju: njegovom grafičkom čipu nedostaju 16-bitni brojevi koje ova verzija treba.',
  'device.tooBig': 'Prevelik za memoriju ovog uređaja.',
  'device.window': 'kontekst ~{window} tokena na ovom uređaju',
  'device.windowTooSmall':
    'Nije za chat: njegov prozor od ~{window} tokena premalen je za upute i alate asistenta (treba mu {need}).',
  'device.windowMemory':
    'Nije za chat na ovom uređaju: njegova grafička memorija za ovaj model prima prozor od samo ~{window} tokena, a asistentu treba {need}.',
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
  'mem.lessonSaved': 'Naučeno',
  'mem.lessonUpdated': 'Lekcija ažurirana',
  'mem.lessonForgotten': 'Lekcija zaboravljena',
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
  'mem.err.forget': 'Brisanje nije uspjelo. Pokušajte ponovno.',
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
  'pick.model': 'Model',
  'pick.choose': 'Odaberite model…',
  'pick.checking': 'Provjerava se…',
  'pick.downloaded': 'Preuzeto',
  'pick.download': 'Preuzmi · {size}',
  'pick.downloading': 'Preuzimanje {percent} %',
  'pick.needsDownload': 'Treba preuzeti · {size}',
  'pick.unavailable': 'Nije dostupno na ovom uređaju: {reason}',
  'pick.why.noWebgpu': 'nema WebGPU-a',
  'pick.why.noF16': 'nema shader-f16',
  'pick.why.memory': 'premalo memorije',
  'pick.why.memoryUnknown': 'preglednik ne navodi svoju memoriju',
  'pick.why.unsupported': 'ovaj preglednik ga ne može pokrenuti',
  'pick.why.notChat': 'nije prikladan za chat',
  'pick.redownload': 'Preuzmi ponovno · {size}',
  'pick.needsNote':
    '{model} više nije na ovom uređaju (izbrisan ili ga je preglednik očistio). Ništa drugo se ne koristi umjesto njega: preuzmite ga ponovno ili odaberite drugi.',
  'pick.manage': 'Upravljanje preuzimanjima',
  'pick.keep': 'Zadrži trenutačni odabir',
  'pick.deviceLead':
    'Modeli na ovom uređaju besplatni su, a ono na čemu rade ostaje ovdje. Model koji još nije preuzet najprije pokazuje veličinu, licenciju i izvor, a odabire se kad preuzimanje završi.',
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
  'od.consentImages':
    '{size} s Hugging Facea (huggingface.co), sprema se u ovom pregledniku na ovom uređaju. Radi ovdje, na grafičkom čipu: opisi vaših slika nikamo se ne šalju i besplatno je. Za nekoliko minuta izradi kvadratnu sliku od 384 × 384 piksela. Njegovo izvršno okruženje ({runtime}) dolazi s ove stranice. Izrađena slika ide dalje kao svaka slika: modelu razgovora, ako čita slike.',
  'od.consentImagesCpu':
    '{size} s Hugging Facea (huggingface.co), sprema se u ovom pregledniku na ovom uređaju. Radi ovdje, na procesoru: opisi vaših slika nikamo se ne šalju i besplatno je. Za nekoliko minuta izradi kvadratnu sliku od 512 × 512 piksela. Njegovo izvršno okruženje ({runtime}) dolazi s ove stranice. Izrađena slika ide dalje kao svaka slika: modelu razgovora, ako čita slike.',
  'od.consentImages512':
    '{size} s Hugging Facea (huggingface.co), sprema se u ovom pregledniku na ovom uređaju. Radi ovdje, na grafičkom čipu: opisi vaših slika nikamo se ne šalju i besplatno je. Za nekoliko minuta izradi kvadratnu sliku od 512 × 512 piksela. Njegovo izvršno okruženje ({runtime}) dolazi s ove stranice. Izrađena slika ide dalje kao svaka slika: modelu razgovora, ako čita slike.',
  'od.consentImages1024':
    '{size} s Hugging Facea (huggingface.co), sprema se u ovom pregledniku na ovom uređaju. Radi ovdje, na grafičkom čipu: opisi vaših slika nikamo se ne šalju i besplatno je. Za nekoliko minuta izradi kvadratnu sliku od 1024 × 1024 piksela. Njegovo izvršno okruženje ({runtime}) dolazi s ove stranice. Izrađena slika ide dalje kao svaka slika: modelu razgovora, ako čita slike.',
  'od.consentSpeech':
    '{size} s Hugging Facea (huggingface.co), sprema se u ovom pregledniku na ovom uređaju. Radi ovdje, na grafičkom čipu: vaš isječak i tekst koji čita nikamo se ne šalju i besplatno je. Govori samo engleski. Njegovo izvršno okruženje ({runtime}) dolazi s ove stranice.',
  'od.consentSpeechMany':
    '{size} s Hugging Facea (huggingface.co), sprema se u ovom pregledniku na ovom uređaju. Radi ovdje, na grafičkom čipu: vaš isječak i tekst koji čita nikamo se ne šalju i besplatno je. Njegovo izvršno okruženje ({runtime}) dolazi s ove stranice.',
  'od.consentReader':
    '{size} s Hugging Facea (huggingface.co), sprema se u ovom pregledniku na ovom uređaju. Radi ovdje: tekst koji čita ne šalje se nikamo i besplatno je. Njegovo okruženje za izvođenje ({runtime}) dolazi s ove stranice.',
  'od.license': 'Licenca: {license}.',
  'od.imageLicence':
    '{license}: svaka zakonita uporaba, i komercijalna, ali ne one koje zabranjuje njegov Prilog A - među njima vojna uporaba, nanošenje štete maloljetnicima, uznemiravanje, dezinformacije i diskriminacija.',
  'od.imageLicenceRail':
    '{license}: svaka zakonita uporaba, i komercijalna, ali ne one koje zabranjuje njegov Prilog A - među njima nanošenje štete maloljetnicima, uznemiravanje, dezinformacije i diskriminacija.',
  'od.imageLicenceGemma':
    '{license}; njegov tekstni koder, Gemma 2, prema Uvjetima korištenja Gemme: svaka zakonita upotreba, i komercijalna, ali ne upotrebe koje zabranjuju njezina Pravila o zabranjenoj upotrebi - među ostalim nanošenje štete maloljetnicima, uznemiravanje, dezinformacije, lažno predstavljanje i seksualno eksplicitan sadržaj.',
  'od.ttsLicence':
    '{license}: svaka zakonita upotreba, i komercijalna, ali ne upotrebe koje zabranjuje njegov Prilog A - među njima nanošenje štete maloljetnicima, dezinformacije, uznemiravanje, lažno predstavljanje bez pristanka i predstavljanje njegovog govora kao da ga nije stvorio stroj.',
  'od.heavy':
    'Velik model za ovaj uređaj: na iPhoneu ili uređaju s malo memorije preglednik može zatvoriti karticu dok radi. Isprobajte ga najprije na nečem kratkom.',
  'od.download': 'Preuzmi ({size})',
  'od.start': 'Preuzmi model ({size})…',
  'od.semNote':
    'Tekst indeksiranih datoteka i razgovora u vektore pretvara {model} na ovom uređaju: za to se ništa ne šalje i besplatno je. Ono što pretraga nađe i dalje ide modelu razgovora, kao i kod svakog pružatelja. Prvi put potraje.',
  'od.semSwitchAsk':
    'Prebaciti na {model} na ovom uređaju? Cijeli vaš indeks ponovno se pretvara u vektore njime - ništa se ne šalje, ali potraje - a dosad napravljeni vektori brišu se.',
  'od.semSwitch': 'Prebaci i napravi ponovno',
  'od.first': 'Najprije preuzmite model da biste ovo uključili.',
  'od.sttModel': 'Model na ovom uređaju',
  'od.sttNote':
    'Vaš glas u tekst pretvara Whisper na ovom uređaju: snimka se ne šalje i besplatno je; tekst zatim ide modelu razgovora kao sve što utipkate. Whisper dobiva jezik aplikacije ({language}) i ne prepoznaje drugi: za diktiranje na drugom jeziku promijenite jezik aplikacije ({where}) ili odaberite pružatelja. Whisper base je brži; Whisper small griješi rjeđe (na ruskom otprilike upola), ali je tri puta veći za preuzimanje i za rad.',
  'od.sttMissing': 'model nije na ovom uređaju (preuzmite ga u Postavke → Glas)',
  'od.sttFailed':
    'model na ovom uređaju nije se mogao pokrenuti (pregledniku možda nedostaje memorije)',
  'od.sttTimeout': 'model na ovom uređaju radio je predugo i zaustavljen je',
  'od.sttAbsent':
    'Prepoznavanje govora postavljeno je na ovaj uređaj, ali {model} nije ovdje - obrisan je, preglednik ga je očistio ili je ovo drugi uređaj. Preuzmite ga ispod ili odaberite pružatelja: do tada nema prepoznavanja govora.',
  'od.offline': 'Radi izvanmrežno: model i njegovo okruženje za izvođenje spremljeni su ovdje.',
  'od.gpuOnly':
    '{model} radi samo na grafičkom čipu (WebGPU), a ovaj preglednik nema nijedan koji smije koristiti: ovdje se ne nudi - na procesoru bi bio previše spor. Odaberite drugi model.',
  'od.gpuFirst':
    'Radi na grafičkom čipu (WebGPU), s vlastitim okruženjem za izvođenje ({size}) s ove stranice: preuzima se s prvim modelom kojem treba i čuva se s njim.',
  'od.sttGpu':
    'Whisper large v3 turbo griješi najmanje od sva tri; radi na grafičkom čipu (WebGPU) i najveće je preuzimanje ({size}).',
  'od.englishOnly': 'Samo engleski',
  'od.languages': 'Jezici: {list}',
  'od.languagesMany': 'Oko 100 jezika',
  'od.attribution': 'Navođenje autora: {text}',
  'od.f16Only':
    '{model} treba 16-bitno računanje na grafičkom čipu (shader-f16), koje ovaj nema: ovdje se ne nudi. Odaberite drugi model.',
  'od.gpuMemoryUnsure':
    '{model} treba oko {memory} grafičke memorije, što ovaj preglednik ne može provjeriti prije preuzimanja: na slabijem grafičkom čipu možda se neće pokrenuti.',
  'od.sttNoteEnglish':
    'Vaš glas u tekst pretvara {model} na ovom uređaju: snimka se ne šalje i besplatno je; tekst zatim ide modelu razgovora kao sve što utipkate. {model} razumije samo engleski: za drugi jezik odaberite drugi model ili pružatelja.',
  'od.sttNoteGiven':
    'Vaš glas u tekst pretvara {model} na ovom uređaju: snimka se ne šalje i besplatno je; tekst zatim ide modelu razgovora kao sve što utipkate. {model} dobiva jezik aplikacije ({language}) i ne prepoznaje drugi: za diktiranje na drugom jeziku promijenite jezik aplikacije ({where}) ili odaberite pružatelja.',
  'od.sttNoteAuto':
    'Vaš glas u tekst pretvara {model} na ovom uređaju: snimka se ne šalje i besplatno je; tekst zatim ide modelu razgovora kao sve što utipkate. {model} sam prepoznaje jezik, među onima koje navodi njegov redak.',
  'od.sttMore': 'Drugi modeli govora u tekst',
  'od.ttsMore': 'Glasovni modeli na ovom uređaju',
  'od.mayEvict':
    'Preglednik ga može ukloniti kad uređaju ponestane prostora - a Safari, za stranicu koja nije dodana na početni zaslon, nakon 7 dana bez posjeta. Može se ponovno preuzeti.',
  'od.noSpace':
    'Nema dovoljno prostora: preglednik ovoj stranici ostavlja {free}, a modelu treba {size}. Oslobodite prostor ili odaberite pružatelja.',
  'od.deleteAskSearch':
    'Obrisati {model} ({size}) s ovog uređaja? Pretraga po značenju se isključuje i njezini se vektori brišu. Možete ga ponovno preuzeti i uključiti je.',
  'od.deleteAskVoice':
    'Obrisati {model} ({size}) s ovog uređaja? Prepoznavanje govora na ovom uređaju prestaje dok ga ponovno ne preuzmete - nijedan pružatelj ne preuzima.',
  'od.deleteAskImages':
    'Izbrisati {model} ({size}) s ovog uređaja? Slike na ovom uređaju prestaju dok ga ponovno ne preuzmete - nijedan pružatelj ne preuzima.',
  'od.deleteAskSpeech':
    'Izbrisati {model} ({size}) s ovog uređaja? Vaši glasovi na ovom uređaju prestaju čitati dok ga ponovno ne preuzmete; umjesto njih čita glas uređaja.',
  'od.deleteAskReader':
    'Izbrisati {model} ({size}) s ovog uređaja? Prestaje čitati naglas dok ga ponovno ne preuzmete; umjesto njega čita glas uređaja.',
  'od.cloneFailed':
    'vaš glas na ovom uređaju to nije mogao pročitati (uređaju možda nedostaje memorije)',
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
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Pitaj',
  'mcp.mode.askAll': 'Pitaj uvijek',
  'mcp.mode.readOnly': 'Samo čitanje',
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
  'outdated.data':
    'Vaši su podaci i dalje ovdje, na ovom uređaju. Preuzela ih je novija verzija aplikacije i ova ih starija stranica ne može pročitati. Ponovno učitajte da biste dobili noviju verziju.',
  'outdated.still':
    'Ovo je i dalje starija verzija. Zatvorite ostale kartice i prozore aplikacije, provjerite jeste li na mreži i ponovno učitajte.',
  'app.crashed': 'Nešto je pošlo po zlu na ovom zaslonu.',
  'app.resetChat': 'Poništi ovaj razgovor',
  'pwa.offline':
    'Niste na mreži. Aplikacija se otvara i bez nje, ali za odgovore treba veza s pružateljem.',
  'dec.title': 'Odluke',
  'dec.lead':
    'Mali, brzi model odgovara na zatvorena pitanja agenta - treba li poruci plan, je li posao gotov - i prepušta ih modelu chata kada nije siguran.',
  'dec.off': 'Isključeno',
  'dec.sends':
    'Svako pitanje - vaša poruka, plan, dosadašnji rezultati - ide prema {provider} s vašim ključem.',
  'dec.sendsServer':
    'Svako pitanje ide na vaš poslužitelj {provider}, koji mora vraćati vjerojatnosti tokena (logprobs); poslužitelj bez njih se ne koristi.',
  'dec.sendsDevice':
    'Odgovara se na ovom uređaju: ništa se ne šalje. Mali klasifikator - odgovara samo kada je siguran.',
  'od.consentDecisions':
    '{size} s Hugging Facea (huggingface.co), spremljeno u ovom pregledniku na ovom uređaju. Radi ovdje: ono što čita nikamo se ne šalje zbog toga. Na zatvorena pitanja agenta odgovara samo kada je siguran, a ostalo prepušta modelu chata. Njegovo okruženje za izvođenje ({runtime}) dolazi s ove stranice.',
  'od.deleteAskDecisions':
    'Izbrisati {model} ({size}) s ovog uređaja? Odluke na ovom uređaju prestaju dok ga ponovno ne preuzmete.',
  'self.chatModel': 'Model razgovora',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Vještina: {name}',
  'self.connectMcp': 'Poveži MCP poslužitelj',
  'self.connectMcpText':
    'Dodaje poslužitelj po adresi. Ključ ili prijavu unosite sami, u aplikaciji.',
  'self.connectMcpNote':
    'Povežite samo poslužitelj kojem vjerujete: njegovi odgovori stižu do modela.',
  'self.serverOff': 'Isključi MCP poslužitelj',
  'self.serverOffText': 'Poslužitelj ostaje na popisu; asistent više ne dobiva njegove alate.',
  'self.server': 'Poslužitelj',
  'self.connectProvider': 'Otvori obrazac za povezivanje pružatelja',
  'self.connectProviderText': 'Ključ ondje unosite sami; asistent ga ne vidi.',
  'self.provider': 'Pružatelj',
  'self.openSettings': 'Otvori stranicu postavki',
  'self.openSettingsText': 'Prikazuje stranicu; sama ništa ne mijenja.',
  'self.page': 'Stranica',
  'self.toolsWhere':
    'Svaku promjenu vidite prije nego što se izvrši. Postavlja se na kartici „MCP poslužitelji”, u „Postavke aplikacije”.',
}

export default hr
