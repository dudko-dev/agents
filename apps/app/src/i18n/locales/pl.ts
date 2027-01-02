import type { Catalog } from '../en.ts'

/** Polski. Bezosobowo lub na „ty”, jak w aplikacjach Google i Apple. */
const pl: Catalog = {
  'onb.title': 'Twój asystent — w tej przeglądarce',
  'onb.lead':
    'Połącz dostawcę modeli własnym kluczem API. Klucz jest szyfrowany i przechowywany na tym urządzeniu, a wysyłany wyłącznie do tego dostawcy.',
  'onb.pick': 'Wybierz dostawcę',
  'onb.more': 'Kolejnych dostawców możesz połączyć później w ustawieniach.',
  'prov.google': 'Modele Gemini. Jest bezpłatny plan.',
  'prov.anthropic': 'Modele Claude.',
  'prov.openai': 'Modele GPT.',
  'prov.openrouter': 'Jeden klucz do modeli wielu firm.',
  'prov.deepseek': 'Modele DeepSeek.',
  'prov.qwen': 'Modele Qwen od Alibaba Cloud.',
  'prov.kimi': 'Modele Kimi od Moonshot AI.',
  'prov.cloudflareGateway':
    'Twój Cloudflare AI Gateway: modele wielu dostawców pod jednym adresem oraz obrazy i mowa z Workers AI.',
  'prov.local':
    'Twoje własne serwery zgodne z OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, brama: jeden lub kilka, do czatu, obrazów lub mowy. Zwykle bez klucza; na tym komputerze nic go nie opuszcza.',
  'prov.localName': 'Twój serwer (zgodny z OpenAI)',
  'srv.add': 'Dodaj serwer',
  'srv.edit': 'Edytuj',
  'srv.editTitle': 'Edytuj {server}',
  'srv.rowBlurb': 'Twój własny serwer zgodny z OpenAI.',
  'srv.removeConfirm':
    'Usunąć {server}? Jego adres, klucz, dodatkowe nagłówki, lista modeli i własne głosy zostaną usunięte z tego urządzenia, a głosy utworzone na nim zostaną usunięte na serwerze, jeśli jego API na to pozwala.',
  'srv.name': 'Nazwa',
  'srv.nameHint': 'Jak aplikacja nazywa ten serwer, na przykład „Ollama” albo „Obrazy”.',
  'srv.nameTaken': 'Inny z Twoich serwerów ma już tę nazwę.',
  'srv.addressHelp':
    'https:// działa z każdym hostem. Zwykłe http:// działa tylko z localhost i 127.0.0.1: ta strona jest wczytana przez https, a przeglądarka blokuje jej żądania do każdego innego adresu http (treść mieszana).',
  'srv.keepSecret':
    'Zostaw puste, aby zachować zapisaną wartość. Zostaje tylko, dopóki adres jest ten sam.',
  'srv.headerName': 'Nazwa nagłówka',
  'srv.headerValue': 'Wartość',
  'srv.headerAdd': 'Dodaj nagłówek',
  'srv.headerRemove': 'Usuń ten nagłówek',
  'prov.webllmName': 'Czat na tym urządzeniu',
  'prov.webllm':
    'Model czatu w twojej przeglądarce, pobrany raz z Hugging Face i GitHuba: bez klucza, a to, co do niego piszesz, zostaje na urządzeniu. Tylko czat - bez obrazów, wyszukiwania w sieci i głosu przez niego.',
  'key.title': 'Połącz: {provider}',
  'key.apiKey': 'Klucz API',
  'key.getKey': 'Skąd wziąć klucz',
  'key.show': 'Pokaż',
  'key.hide': 'Ukryj',
  'key.connect': 'Połącz',
  'key.checking': 'Sprawdzanie…',
  'key.back': 'Wstecz',
  'key.note':
    'Aby sprawdzić klucz, aplikacja pobiera od dostawcy listę modeli. Potem klucz zostaje zapisany w tej przeglądarce w postaci zaszyfrowanej.',
  'key.required': 'Wypełnij to pole.',
  'key.region': 'Region',
  'key.regionHint': 'Klucz działa tylko w regionie, w którym został utworzony.',
  'key.baseUrl': 'Adres serwera',
  'key.baseUrlHint': 'Jego adres zgodny z OpenAI. Zwykłe http tylko na localhost lub 127.0.0.1.',
  'key.baseUrlHintApp': 'Jego adres zgodny z OpenAI.',
  'key.plainHttp': 'Zwykłe http: klucz i czat są przesyłane przez tę sieć bez szyfrowania.',
  'key.apiKeyOptional': 'Klucz API (opcjonalnie)',
  'key.apiKeyOptionalHint': 'Tylko jeśli serwer go wymaga. Jest wysyłany wyłącznie na ten adres.',
  'key.window': 'Okno kontekstu (tokeny)',
  'key.windowHint':
    'Podaj okno, z którym uruchomiono serwer (pomoc poniżej mówi jak). Puste: to, co podaje serwer, inaczej 4096.',
  'key.tools': 'Wywołania narzędzi',
  'key.toolsHint': 'W razie wątpliwości zostaw pierwszą: działa z każdym modelem.',
  'key.images': 'Obrazy',
  'key.imageModel': 'Model obrazów (opcjonalnie)',
  'key.imageModelHint':
    'Model na Twoim serwerze, który tworzy obrazy (POST /v1/images/generations). Puste: na liście szukany jest model, którego nazwa to mówi.',
  'key.imageEdits': 'Obrazy referencyjne',
  'key.speechModel': 'Model mowy (opcjonalnie)',
  'key.speechModelHint':
    'Model, którym Twój serwer czyta na głos (POST /v1/audio/speech), na przykład tts-1-hd. Puste: na liście szukany jest model, którego nazwa to mówi.',
  'key.headers': 'Dodatkowe nagłówki (opcjonalnie)',
  'key.headersHint':
    'Wysyłane tylko na adres tego serwera - na przykład CF-Access-Client-Id i CF-Access-Client-Secret dla bramy za Cloudflare Access. Taka brama musi też zezwalać na pochodzenie tej witryny w ustawieniach CORS.',
  'cfg.address': 'Adres bramy',
  'cfg.addressHint':
    'Adres Twojej bramy w Twojej domenie, na przykład https://ai.example.com - z /compat lub bez.',
  'cfg.token': 'Token bramy (opcjonalnie)',
  'cfg.tokenHint':
    'Tylko dla bramy z uwierzytelnianiem: AI Gateway → Twoja brama → Settings → Authenticated Gateway → Create token. Wysyłany jako cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (opcjonalnie)',
  'cfg.accessIdHint':
    'Tylko dla bramy za Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (opcjonalnie)',
  'cfg.accessSecretHint':
    'Wyświetlany raz, przy tworzeniu tokena usługi. Wypełnij oba pola Access albo żadne.',
  'cfg.imageModel': 'Model obrazów (opcjonalnie)',
  'cfg.imageModelHint':
    'Identyfikator modelu Workers AI, na przykład @cf/black-forest-labs/flux-1-schnell. Lista bramy nie zawiera modeli obrazów, dlatego kilka znanych jest i tak dostępnych.',
  'cfg.help':
    'Użyj bramy we własnej domenie (AI Gateway → Twoja brama → Domains), która dopuszcza {origin}. Przeglądarka nie może wywoływać gateway.ai.cloudflare.com: nie pozwala on innej stronie czytać swoich odpowiedzi.',
  'cfg.docs': 'Dokumentacja Cloudflare AI Gateway',
  'region.international': 'Międzynarodowy',
  'region.singapore': 'Międzynarodowy (Singapur)',
  'region.china': 'Chiny',
  'region.beijing': 'Chiny (Pekin)',
  'opt.toolsPrompted': 'Przez instrukcje (dowolny model)',
  'opt.toolsNative': 'Natywne wywoływanie funkcji',
  'opt.imagesNo': 'Modele czytają tylko tekst',
  'opt.imagesYes': 'Modele czytają też obrazy',
  'opt.editsNo': 'Tylko z opisu',
  'opt.editsYes': 'Także z Twoich obrazów (/v1/images/edits)',
  'local.note':
    'Aby sprawdzić adres, aplikacja prosi serwer o listę modeli. Następnie adres i klucz są zapisywane w tej przeglądarce w postaci zaszyfrowanej.',
  'local.test': 'Sprawdź połączenie',
  'local.testing': 'Sprawdzanie…',
  'local.testOk': 'Serwer pod {url} odpowiada. Modele: {count} - {models}',
  'local.testImages': 'Tworzy obrazy: {models}',
  'local.help.title': 'Jak uruchomić serwer dla tej strony',
  'local.help.intro':
    'Aplikacja łączy się z serwerem prosto z tej strony: nic nie przechodzi przez nikogo innego. Uruchom serwer, pozwól mu przyjmować tę stronę ({origin}), a potem wpisz jego adres powyżej.',
  'local.help.address': 'Adres:',
  'local.help.allow': 'Pozwól mu przyjmować tę stronę:',
  'local.help.ollamaMac': 'Aplikacja na macOS: uruchom to, a potem uruchom ponownie Ollamę:',
  'local.help.ollamaLinux':
    'Usługa w Linuksie: uruchom systemctl edit ollama.service, dodaj ten wiersz pod [Service], potem systemctl daemon-reload i uruchom ponownie Ollamę:',
  'local.help.lmstudioApp':
    'W aplikacji: Developer → Server Settings → Enable CORS. Albo uruchom serwer tak:',
  'local.help.llamaNote':
    'Przyjmuje każdą stronę, chyba że działa z --tools, --agent lub MCP; nowsze wersje nasłuchują na porcie 9931.',
  'local.help.window':
    'Ustaw okno kontekstu, którego serwer naprawdę używa (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge i Firefox mogą zapytać, czy ta witryna może łączyć się z urządzeniami w Twojej sieci: zezwól.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) nie pozwala witrynie łączyć się z serwerem na Twoim komputerze: użyj Chrome, Edge lub Firefoksa.',
  'local.help.lan':
    'Serwer na innym komputerze w Twojej sieci (http://192.168…) odrzucają przeglądarki i polityka bezpieczeństwa aplikacji: nadaj mu adres https.',
  'local.help.more': 'Więcej w przewodniku aplikacji',
  'err.unauthorized':
    'Dostawca nie przyjął klucza ({status}). Sprawdź, czy został skopiowany w całości.',
  'err.forbidden': 'Klucz nie ma do tego dostępu (403). Sprawdź jego uprawnienia.',
  'err.rateLimited': 'Dostawca na razie odmawia (429): za dużo żądań albo wyczerpany limit.',
  'err.noBalance':
    'Dostawca odmówił: saldo konta zostało wyczerpane ({status}). Doładuj je u dostawcy i spróbuj ponownie.',
  'err.contentFilter':
    'Filtr treści dostawcy odrzucił to żądanie ({status}). Sformułuj je inaczej i spróbuj ponownie.',
  'err.notFound': 'Dostawca nie zna tego adresu (404).',
  'err.server': 'Dostawca odpowiedział błędem ({status}). Spróbuj ponownie za chwilę.',
  'err.network':
    'Nie udało się połączyć z dostawcą. Sprawdź połączenie; żądanie może też blokować rozszerzenie przeglądarki.',
  'err.offline': 'Brak połączenia z internetem. Połącz się i spróbuj ponownie.',
  'err.noModels':
    'Klucz działa, ale dostawca nie ma modelu czatu, który potrafi wywoływać narzędzia.',
  'err.badResponse': 'Dostawca odpowiedział inaczej, niż oczekiwała aplikacja.',
  'err.invalidCredential':
    'Niektóre dane nie mają formy, której oczekuje dostawca. Sprawdź je i spróbuj ponownie.',
  'err.localUnreachable':
    'Pod {url} nic nie odpowiedziało. Sprawdź, czy serwer działa pod tym adresem i portem. W Safari witryna nie może połączyć się z Twoim komputerem: użyj Chrome, Edge lub Firefoksa.',
  'err.localCors':
    'Serwer pod {url} odpowiedział, ale odrzucił tę stronę (CORS). Pozwól mu przyjmować {origin} - {fix} - i uruchom go ponownie.',
  'err.localBlocked':
    'Przeglądarka nie pozwala tej witrynie łączyć się z {url}. Zezwól na dostęp do sieci lub tego urządzenia w ustawieniach witryny (obok paska adresu) i spróbuj ponownie.',
  'err.localUrlInvalid': 'To nie jest adres serwera. Wpisz na przykład http://localhost:11434/v1.',
  'err.localUrlScheme': 'Można używać tylko adresów http:// i https://.',
  'err.localUrlInsecure':
    'Zwykłe http działa tylko na localhost lub 127.0.0.1 (ten komputer): gdzie indziej przeglądarki odrzucają je ze strony https, podobnie jak polityka bezpieczeństwa aplikacji. Dla serwera na innym komputerze użyj https.',
  'err.localUrlUserinfo':
    'Nie wpisuj w adresie nazwy użytkownika ani hasła: klucz wpisz w jego własne pole.',
  'err.localUrlQuery': 'Wpisz adres bez ? i #.',
  'err.localUrlOutside':
    'Aplikacja nie wysłała żądania poza adres serwera ({base}): tylko ten adres dostaje klucz.',
  'err.localImageElsewhere':
    'Twój serwer odpowiedział obrazem pod innym adresem. Aplikacja pobiera obrazy tylko z samego serwera.',
  'err.localWindow': 'Okno kontekstu to liczba tokenów, od 2048 w górę.',
  'err.localNoModels':
    'Serwer odpowiada, ale nie podaje żadnego przydatnego modelu - ani do czatu, ani do obrazów, ani do mowy. Najpierw wczytaj jakiś (na przykład ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access wymaga zarówno Client ID, jak i Client Secret. Wypełnij oba pola albo oba zostaw puste.',
  'err.cfHost':
    'Przeglądarka nie może wywoływać gateway.ai.cloudflare.com: nie pozwala on, by {origin} czytał jego odpowiedzi (CORS). Użyj bramy we własnej domenie (AI Gateway → Twoja brama → Domains).',
  'err.cfCors':
    'Brama pod adresem {url} odpowiedziała, ale odrzuciła tę stronę (CORS). Musi dopuszczać {origin}. Jeśli stoi za Cloudflare Access, sprawdź też Client ID i Client Secret.',
  'err.cfUnreachable': 'Nic nie odpowiedziało pod adresem {url}. Sprawdź adres bramy i połączenie.',
  'err.cfRefused':
    'Brama odmówiła dostępu ({status}). Sprawdź token bramy oraz Client ID i Client Secret z Cloudflare Access.',
  'err.cfUrlInvalid': 'To nie jest adres bramy. Wpisz na przykład https://ai.example.com.',
  'err.cfModel':
    'Model obrazów to identyfikator Workers AI, na przykład @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Tego nagłówka nie można wysłać: {name}. Użyj prostej nazwy (litery, cyfry, łączniki), na którą pozwala przeglądarka, z wartością w jednym wierszu.',
  'err.serverSaid': '{server}: serwer odpowiedział błędem ({status}): „{message}”',
  'err.localRun':
    'Twój serwer nie odpowiedział. Sprawdź, czy nadal działa i akceptuje tę stronę (Ustawienia → Dostawcy).',
  'err.run':
    'Nie udało się dokończyć odpowiedzi. Spróbuj ponownie; jeśli to się powtarza, sprawdź dostawcę i jego modele w ustawieniach.',
  'err.runContext':
    'Ta rozmowa jest za długa dla {model} (jego okno to ~{window} tokenów), nawet po streszczeniu wcześniejszej części. Zacznij nowy czat lub wybierz model z większym oknem.',
  'err.runContextNoSize':
    'Ta rozmowa jest za długa dla okna modelu {model}, nawet po streszczeniu wcześniejszej części. Zacznij nowy czat lub wybierz model z większym oknem.',
  'err.runOverhead':
    'Same instrukcje i narzędzia agenta potrzebują około {tokens} tokenów, więcej niż mieści okno modelu {model}. Wybierz model z większym oknem lub wyłącz część serwerów MCP i umiejętności.',
  'err.runNoPlan':
    '{model} nie zachował formatu agenta: nie napisał planu, który agent mógłby odczytać. Spróbuj ponownie lub wybierz mocniejszy model.',
  'err.runCutOff':
    '{model} został ucięty na {tokens} tokenach, zanim skończył plan. Wybierz mocniejszy model lub model z większym oknem.',
  'err.runCutAssumed':
    '{model} został ucięty na {tokens} tokenach, zanim skończył plan: to jego część okna {window} tokenów, które aplikacja założyła, bo {server} go nie podaje. Jeśli serwer uruchamia go z większym oknem, wpisz je w ustawieniach szczegółowych tego modelu.',
  'err.runNoAnswer':
    '{model} nie napisał odpowiedzi. Spróbuj ponownie lub wybierz mocniejszy model.',
  'err.toolsRefused':
    '{server} odrzucił wywołania narzędzi dla {model}. W Ustawienia → Dostawcy ustaw wywołania narzędzi na „Przez instrukcje” albo wybierz inny model.',
  'tiers.title': 'Modele',
  'tiers.providerTitle': 'Modele dostawcy {provider}',
  'tiers.lead': 'Dobrane dla Ciebie z oferty {provider}. Każdy możesz zmienić.',
  'tiers.leadAll':
    'Dobrane dla Ciebie z oferty Twoich dostawców. Do każdej roli możesz wybrać dowolny model dowolnego z nich.',
  'tiers.providerLead':
    'Model, który {provider} daje każdej roli. Wybierz jeden z jego modeli, aby używać go w tej roli.',
  'tiers.allRoles': 'Role u wszystkich dostawców',
  'tiers.smart': 'Inteligentny',
  'tiers.smartHint': 'Planuje pracę i pisze odpowiedź.',
  'tiers.medium': 'Zrównoważony',
  'tiers.mediumHint': 'Wykonuje większość pracy.',
  'tiers.cheap': 'Szybki',
  'tiers.single':
    'Czat używa do wszystkiego modelu {model}. Te trzy obowiązują ponownie, gdy wybierzesz w czacie „Auto”.',
  'tiers.cheapHint': 'Proste kroki po najniższej cenie.',
  'tiers.thinkingHint': 'Wybór w samym czacie ma pierwszeństwo.',
  'tiers.thinkingDevice': 'Na tym urządzeniu: ustala to model, nie tutaj.',
  'tiers.acrossHint':
    'Każda rola jest wybierana spośród wszystkich Twoich dostawców: najmocniejszy model dla „Inteligentnego”, najkorzystniejszy dla „Zrównoważonego”, najtańszy dla „Szybkiego”. Każde wywołanie trafia do własnego dostawcy, z jego własnym kluczem.',
  'tiers.fallback':
    'Wybrany przez Ciebie model {model} ({provider}) jest teraz niedostępny, więc w tej roli działa „Auto”.',
  'tiers.inUse': 'W użyciu',
  'tiers.inUseHere': 'W użyciu',
  'tiers.inUseElsewhere': 'W użyciu: {model} · {provider}',
  'tiers.auto': 'Automatycznie',
  'tiers.chooseHere': 'Wybierz model…',
  'tiers.window': 'kontekst: {tokens} tokenów',
  'tiers.count': {
    one: '{count} odpowiedni model',
    few: '{count} odpowiednie modele',
    many: '{count} odpowiednich modeli',
    other: '{count} odpowiedniego modelu',
  },
  'tiers.reused':
    'Ten dostawca ma mniej niż trzy odpowiednie modele, więc jeden model pełni więcej niż jedną rolę.',
  'tiers.updated': 'Lista z {date}',
  'tiers.refresh': 'Odśwież listę',
  'tiers.continue': 'Zacznij rozmowę',
  'use.title': 'Używane modele',
  'use.lead':
    'Używane są tylko modele włączone tutaj: „Automatycznie” wybiera spośród nich i tylko one są widoczne w aplikacji. Włączona grupa obejmuje też modele, które serwer do niej doda.',
  'use.choose': 'Wybierz modele',
  'use.needed': {
    one: '{server} udostępnia {count} model. Wybierz, których aplikacja może używać. Do tego czasu używane są tylko modele wybrane przez Ciebie.',
    few: '{server} udostępnia {count} modele. Wybierz, których aplikacja może używać. Do tego czasu używane są tylko modele wybrane przez Ciebie.',
    many: '{server} udostępnia {count} modeli. Wybierz, których aplikacja może używać. Do tego czasu używane są tylko modele wybrane przez Ciebie.',
    other:
      '{server} udostępnia {count} modelu. Wybierz, których aplikacja może używać. Do tego czasu używane są tylko modele wybrane przez Ciebie.',
  },
  'use.noChat':
    'Żaden z modeli używanych na {server} nie potrafi rozmawiać. Wybierz, których modeli aplikacja może używać.',
  'use.allUsed': {
    one: 'Używany jest {count} model',
    few: 'Używane są wszystkie {count} modele',
    many: 'Używanych jest wszystkie {count} modeli',
    other: 'Używane jest wszystkie {count} modelu',
  },
  'use.some': 'Używane: {used} z {total}',
  'use.all': 'Wszystkie',
  'use.none': 'Żaden',
  'use.group': 'Używaj wszystkich modeli z {group}',
  'use.model': 'Używaj {model}',
  'use.other': 'Bez grupy',
  'use.count': '{used} z {total}',
  'use.named': 'Ustawiony w ustawieniach serwera',
  'use.pinned': 'Zawsze w użyciu: do obrazów i mowy',
  'unavail.message': 'Model {model} ({tier}) nie jest dostępny z tym kluczem.',
  'unavail.noBalance': '{model} ({tier}): saldo konta {provider} zostało wyczerpane.',
  'unavail.refused': '{model} ({tier}): {provider} nie przyjął klucza.',
  'unavail.action': 'Wybierz inny model',
  'reason.newest': 'najnowszy {family}',
  'reason.newestPreview': 'najnowszy {family}, wersja zapoznawcza',
  'reason.cheapest': 'najtańszy spośród wywołujących narzędzia',
  'reason.priciest': 'najdroższy, więc zapewne najbardziej zdolny',
  'reason.middle': 'cenowo między dwoma pozostałymi',
  'reason.nearest': 'najbliższy z pozostałych',
  'reason.reused': 'ten sam co „{tier}”',
  'reason.only': 'jedyny odpowiedni model',
  'reason.override': 'Twój wybór',
  'reason.across': '{reason}, najlepszy spośród Twoich dostawców w tej roli',
  'chat.emptyTitle': 'W czym mogę pomóc?',
  'chat.voiceMessage': 'Wiadomość głosowa',
  'chat.notHere':
    'Tej rozmowy nie ma na tym urządzeniu. Rozmowy są przechowywane w przeglądarce, w której powstały: link do rozmowy otwiera ją tylko tam.',
  'chats.stops': 'Odpowiedzi wciąż powstają. To je zatrzyma.',
  'chat.emptyLead':
    'Pytaj w dowolnym języku. Do dokładnych odpowiedzi — sum, dat, porządkowania listy — mogę uruchomić mały program.',
  'chat.try1': 'Ile dni zostało do końca roku?',
  'chat.try2': 'Posortuj tę listę i usuń duplikaty: gruszka, jabłko, figa, jabłko, kiwi, gruszka',
  'chat.try3': 'Pomóż mi napisać uprzejmą odmowę zaproszenia',
  'chat.orchestrate': 'Wykonaj zadanie jako graf agentów',
  'chat.orchestrateHint': 'Opisz zadanie dla grafu agentów.',
  'chat.orchestrateExample':
    'Porównaj trzy języki programowania do backendu:\n1. Zbierz informacje o najpopularniejszych językach\n2. Wybierz pierwszą trójkę i równolegle wybierz kryteria oceny języka\n3. Oceń równolegle wybrane języki\n4. Niech krytycy przejrzą oceny\n5. Złóż wynik w ładną tabelę HTML',
  'chat.settings': 'Ustawienia',
  'chat.provider': 'Dostawca',
  'chat.auto': 'Auto',
  'chat.autoAcross': 'Auto u wszystkich dostawców',
  'chat.autoAcrossShort': 'Auto · wszyscy',
  'chat.thinkingFallback': 'Domyślnie ({level} niedostępne dla tych modeli)',
  'chat.fitDone':
    'Przełączono na {model} (okno ~{window} tokenów): wcześniejszą rozmowę streścił {by}, żeby się zmieściła.',
  'chat.fitTooLong':
    'Przełączono na {model} (okno ~{window} tokenów): nawet po streszczeniu przez {by} ta rozmowa jest dla niego za długa. Zacznij nowy czat lub wybierz model z większym oknem.',
  'chat.fitNone':
    'Ta rozmowa jest za długa dla {model} (okno ~{window} tokenów) i żaden podłączony model nie zdołał jej streścić. Zacznij nowy czat lub wybierz model z większym oknem.',
  'chat.runWindow': 'okno ~{tokens}',
  'chat.runWindowCompacted': 'okno ~{tokens} · skompaktowano',
  'chat.fitOverhead':
    'Okno modelu {model} (~{window} tokenów) jest za małe już na same instrukcje i narzędzia asystenta (około {tokens} tokenów). Wybierz model z większym oknem.',
  'chat.fitOverheadDevice':
    'Okno modelu {model} (~{window} tokenów) jest za małe na instrukcje i narzędzia asystenta na tym urządzeniu (około {tokens} tokenów). Wybierz model z większym oknem.',
  'chat.noFileWritten': 'W tej odpowiedzi nie zapisano żadnego pliku.',
  'chat.tooSmall': 'za mały na ten czat',
  'chat.noToolCalls': 'narzędzia przez instrukcje',
  'models.showAll': 'Pokaż wszystkie modele',
  'models.hideUnfit': 'Ukryj modele, które nie poradzą sobie z agentem',
  'models.hiddenNote':
    'Ukryte modele, które nie poradzą sobie z agentem: {count}. Włącz, aby zobaczyć je z powodem; nadal możesz któryś wybrać.',
  'models.whyNotChat': 'to nie model czatu',
  'models.whyNoTools': 'bez wywołań narzędzi',
  'models.whyTooSmall': 'za mały na agenta',
  'picker.title': 'Wybierz model',
  'picker.open': 'Szukaj we wszystkich modelach…',
  'picker.search': 'Szukaj modeli',
  'picker.pinned': 'Przypięte',
  'picker.recent': 'Ostatnie',
  'picker.pin': 'Przypnij {model}',
  'picker.unpin': 'Odepnij {model}',
  'picker.none': 'Żaden model nie pasuje do „{query}”.',
  'picker.tools': 'narzędzia',
  'picker.vision': 'obrazy',
  'chat.allModels': 'Wszystkie modele…',
  'files.add': 'Dodaj pliki',
  'files.downloadAll': 'Pobierz wszystko (.zip)',
  'files.clear': 'Usuń wszystkie pliki',
  'files.clearConfirm': 'Usunąć wszystkie pliki z tego urządzenia? Tego nie da się cofnąć.',
  'files.note': 'Pliki zostają w tej przeglądarce. Asystent może je czytać i tworzyć nowe.',
  'files.tooLarge': 'Plik {name} jest większy niż {mb} MB, więc nie został dodany.',
  'files.tooManyPixels': 'Obraz {name} ma więcej niż {mp} megapikseli, więc nie został dodany.',
  'files.originalNotKept':
    'Plik {name} jest większy niż {mb} MB, więc na tym urządzeniu zapisano tylko jego tekst - oryginał nie został zapisany.',
  'files.quota':
    'W tej przeglądarce nie ma już miejsca na {name}. Usuń część plików i spróbuj ponownie.',
  'files.failed': 'Nie udało się zapisać {name}.',
  'files.zipTooLarge':
    'Pliki zajmują razem ponad {mb} MB: to za dużo na jedno archiwum w tej przeglądarce. Pobierz je pojedynczo.',
  'files.zipFailed': 'Nie udało się utworzyć archiwum.',
  'pdf.scanSeen': 'Skan · strony widoczne dla asystenta: {shown} z {total}',
  'pdf.scanNoImages': 'Skan · ten model czatu nie czyta obrazów, więc asystent go nie widzi',
  'pdf.mixedSeen': 'Zeskanowane strony widoczne dla asystenta jako obrazy: {shown} z {pages}',
  'pdf.mixedNoImages': 'Zeskanowane strony, których ten model czatu nie odczyta: {pages}',
  'pdf.scanReading': 'Czytanie skanu {name}: strona {page} z {total}',
  'pdf.scanStop': 'Zatrzymaj',
  'pdf.scanUnreadable':
    'Ten PDF jest skanem i żadnej jego strony nie udało się odczytać jako obrazu.',
  'pdf.scanProtected':
    'Ten PDF jest chroniony hasłem lub ograniczeniami, więc jego zeskanowanych stron nie da się tu odczytać. Kopię zapisaną bez zabezpieczeń (na przykład wydrukowaną do PDF) da się odczytać.',
  'pdf.scanStopped': 'Zatrzymano: nic z {name} nie zostało dołączone.',
  'pdf.failed':
    'Nie udało się odczytać tego PDF-a. Może być uszkodzony, chroniony hasłem albo za duży.',
  'att.noImages':
    'Model czatu nie potrafi czytać obrazów. Wybierz inny model w Ustawieniach albo opisz obraz słowami.',
  'att.noFiles':
    'Model czatu nie potrafi czytać plików tego rodzaju. Wklej zamiast tego tekst pliku.',
  'img.title': 'Obrazy',
  'img.lead':
    'Asystent może tworzyć obrazy za pomocą modelu obrazów połączonego dostawcy. Za każdy obraz płacisz swoim kluczem.',
  'img.leadOff':
    'Asystent może tworzyć obrazy za pomocą modelu obrazów połączonego dostawcy (za każdy obraz płacisz swoim kluczem), Twojego własnego serwera lub na tym urządzeniu.',
  'img.leadServer':
    'Asystent tworzy obrazy za pomocą modelu obrazów Twojego serwera {server}. Działa tam: żaden dostawca nie obciąża za to Twojego klucza.',
  'img.leadGateway':
    'Asystent tworzy obrazy modelem obrazów z Workers AI przez Twój Cloudflare AI Gateway. Cloudflare nalicza za nie opłaty na Twoim koncie.',
  'img.leadDevice':
    'Asystent tworzy obrazy za pomocą {model} na tym urządzeniu. Działa tutaj: za darmo i offline po pobraniu modelu.',
  'img.off': 'Wyłączone',
  'img.model': 'Model obrazów',
  'img.auto': 'Automatycznie: {model}',
  'img.none':
    'Żaden z połączonych dostawców nie potrafi tu tworzyć obrazów. Potrafią to Google AI, OpenAI, OpenRouter i Cloudflare AI Gateway.',
  'img.noModel': 'Ten klucz {provider} nie ma żadnego modelu obrazów.',
  'img.pictures': 'Gdy proszę o obraz',
  'img.picturesAsk': 'Zapytaj mnie',
  'img.picturesGenerate': 'Zawsze generuj',
  'img.picturesDraw': 'Zawsze rysuj',
  'img.picturesNote':
    '„Zapytaj mnie”: raz na czat asystent pyta, czy wygenerować obraz (zużywa to limit obrazów tego klucza), czy narysować go jako SVG.',
  'img.picturesNoteServer':
    '„Zapytaj mnie”: raz na czat asystent pyta, czy wygenerować obraz (robi go Twój serwer), czy narysować go jako SVG.',
  'img.picturesNoteGateway':
    'Pytaj mnie: raz na czat asystent pyta, czy wygenerować obraz (tworzy go Twoja brama, opłatę nalicza Cloudflare), czy narysować go jako SVG.',
  'img.picturesNoteDevice':
    '„Zapytaj mnie”: raz na czat asystent pyta, czy wygenerować obraz (powstaje na tym urządzeniu, za darmo), czy narysować go jako SVG.',
  'img.deviceNote':
    'Obrazy tworzy {model} na tym urządzeniu: opis nie jest nigdzie wysyłany i to nic nie kosztuje. Obraz ma 384 × 384 piksele i powstaje kilka minut; czat pokazuje postęp, z przyciskiem Zatrzymaj.',
  'img.deviceNoteCpu':
    'Obrazy tworzy {model} na tym urządzeniu: opis nie jest nigdzie wysyłany i to nic nie kosztuje. Obraz ma 512 × 512 pikseli i powstaje kilka minut; czat pokazuje postęp, z przyciskiem Zatrzymaj.',
  'img.deviceNote512':
    'Obrazy tworzy {model} na tym urządzeniu: opis nie jest nigdzie wysyłany i to nic nie kosztuje. Obraz ma 512 × 512 pikseli i powstaje kilka minut; czat pokazuje postęp, z przyciskiem Zatrzymaj.',
  'img.deviceNote1024':
    'Obrazy tworzy {model} na tym urządzeniu: opis nie jest nigdzie wysyłany i to nic nie kosztuje. Obraz ma 1024 × 1024 pikseli i powstaje kilka minut; czat pokazuje postęp, z przyciskiem Zatrzymaj.',
  'img.deviceOffer':
    'Obrazy mogą też powstawać na tym urządzeniu, bez dostawcy i bez wysyłania czegokolwiek: pobierz {model} ({size}) poniżej, a potem wybierz wyżej „{option}”. Działa na układzie graficznym, a jeden obraz zajmuje kilka minut.',
  'img.deviceModel': 'Model na tym urządzeniu',
  'img.deviceOfferCpu':
    'Obrazy mogą też powstawać na tym urządzeniu, bez dostawcy i bez wysyłania czegokolwiek: pobierz {model} ({size}) poniżej, a potem wybierz wyżej „{option}”. Działa na procesorze, a jeden obraz zajmuje kilka minut.',
  'img.deviceAbsent':
    'Obrazy mają powstawać na tym urządzeniu, ale {model} go tu nie ma - usunięty, wyczyszczony przez przeglądarkę albo to inne urządzenie. Pobierz go poniżej lub wybierz dostawcę: do tego czasu obrazy nie powstają.',
  'img.deviceMaking': 'Obraz powstaje na tym urządzeniu: {percent}%',
  'img.deviceLoading': 'Wczytywanie {model} na tym urządzeniu…',
  'img.references':
    'Przy obrazie z tobą lub z czymś, co pokazujesz (załączone zdjęcie, obraz z twoich plików), asystent wysyła ten obraz do {provider} razem z opisem, aby wynik był do niego podobny.',
  'img.noReferences':
    'Ten model obrazów pracuje tylko na słowach: nie może użyć załączonego zdjęcia, więc obraz z tobą nie będzie do ciebie podobny.',
  'img.refused': 'Obraz nie powstał. {reason}',
  'search.title': 'Wyszukiwanie w sieci',
  'search.lead':
    'Asystent może poszukać informacji w sieci, gdy pytanie wymaga aktualnych faktów. Wyniki pojawiają się pod jego krokiem, a odpowiedź je cytuje; wynik otwiera się w nowej karcie. Sama aplikacja nie pobiera żadnej strony.',
  'search.on': 'Szukaj w sieci',
  'search.model': 'Model, który wyszukuje',
  'search.noModel': 'Ten klucz {provider} nie ma żadnego modelu, który potrafi wyszukiwać.',
  'search.sends':
    'Wyszukiwanie wysyła do {provider} tylko zapytanie napisane przez asystenta - nigdy Twojej rozmowy ani Twoich plików - z Twoim kluczem {provider}.',
  'search.costGoogle':
    'Każde wyszukiwanie to krótkie wywołanie Gemini z Google Search. Bezpłatny poziom Google pozwala na około 20 wyszukiwań dziennie na model i klucz; niektóre modele i nowsze konta nie mają darmowych wyszukiwań.',
  'search.costAnthropic':
    'Anthropic pobiera 10 USD za 1000 wyszukiwań. Administrator konta może wyłączyć wyszukiwanie w sieci.',
  'search.costOpenai':
    'OpenAI pobiera 10 USD za 1000 wyszukiwań z modelem rozumującym, 25 USD bez niego.',
  'search.costOpenrouter':
    'OpenRouter pobiera opłatę za każde wyszukiwanie z Twoich kredytów (około 0,007 USD z wyszukiwaniem Exa), także przy darmowym modelu.',
  'search.costKimi': 'Moonshot AI pobiera 0,005 USD za wyszukiwanie.',
  'search.costQwen':
    'Model Studio pobiera opłatę za każde wyszukiwanie: 10 USD za 1000 w Singapurze, około 0,57 USD za 1000 w Pekinie.',
  'search.tokens':
    'Tokeny modelu wyszukującego dochodzą do tego; liczą się do zużycia odpowiedzi, opłaty za wyszukiwanie nie.',
  'search.failed':
    'Wyszukiwanie w sieci nie zostało wykonane ({model}). {reason} Odpowiedź była kontynuowana bez niego.',
  'search.quota':
    'Limit wyszukiwań tego modelu dla tego klucza na razie się wyczerpał ({status}) albo plan klucza go nie obejmuje.',
  'search.notOffered':
    'Ten model nie jest dostępny dla tego klucza ({status}): wybierz inny model do wyszukiwania.',
  'search.disabled':
    'Wyszukiwanie w sieci jest wyłączone dla tego konta; jego administrator może je włączyć.',
  'search.action': 'Ustawienia wyszukiwania',
  'voice.title': 'Głos',
  'voice.lead': 'Mów zamiast pisać i słuchaj odpowiedzi.',
  'voice.stt': 'Mowa na tekst',
  'voice.sttNone':
    'Żaden z Twoich dostawców nie zamienia tu mowy na tekst (Google, OpenAI, OpenRouter i Cloudflare AI Gateway tak).',
  'voice.sttModel': 'Model mowy na tekst',
  'voice.sttSound':
    'Dźwięk trafia do {provider} z Twoim kluczem, tylko gdy używasz mikrofonu lub załączasz nagranie. To, co słyszy mikrofon, nie zostaje na tym urządzeniu.',
  'voice.sttCostOpenai': 'OpenAI pobiera opłatę za minutę dźwięku: ok. $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google rozlicza dźwięk jako tokeny wejściowe modelu (ok. 25 na sekundę); darmowy klucz ma dzienny limit.',
  'voice.sttCostOpenrouter':
    'Na tym urządzeniu nagranie zamienia się w plik WAV; OpenRouter przekazuje je dostawcy wybranego modelu, którego prosi się o zapisanie tylko tego, co zostało powiedziane. Rozliczane jest jako wejście audio tego modelu, po cenach, które OpenRouter dla niego podaje.',
  'voice.dictation': 'Dyktowanie: mikrofon w polu wiadomości',
  'voice.engine': 'Rozpoznaje',
  'voice.engineProvider': '{provider}, z Twoim kluczem',
  'voice.engineGateway': 'Twój Cloudflare AI Gateway',
  'voice.engineBrowser': 'Własna usługa mowy przeglądarki',
  'voice.engineBrowserNote':
    'Z usługą przeglądarki Twój głos trafia do jej producenta – Google w Chrome, Apple w Safari – a nie do dostawcy, którego połączyłeś.',
  'voice.readTitle': 'Czytanie na głos',
  'voice.read': 'Przycisk Posłuchaj przy każdej odpowiedzi',
  'voice.readBy': 'Czyta',
  'voice.readDevice': 'Głosy tego urządzenia (za darmo)',
  'voice.readDeviceNote':
    'Większość głosów przeglądarki jest na tym urządzeniu i działa offline; głos online (oznaczony) wysyła tekst do producenta przeglądarki.',
  'voice.online': 'online',
  'voice.readProvider': 'Głos {provider}',
  'voice.readClone': 'Twój głos na tym urządzeniu',
  'voice.readModel': 'Model głosu na tym urządzeniu',
  'voice.cloneNote':
    '{voice} czyta po angielsku na tym urządzeniu: nic nie jest wysyłane. Inne języki czyta głos urządzenia poniżej. Pierwszy fragment trwa chwilę.',
  'voice.modelNote':
    '{model} czyta na tym urządzeniu wybranym głosem: nic nie jest wysyłane i jest to bezpłatne. Język, którego nie ma, czyta głos urządzenia poniżej. Pierwszy fragment chwilę trwa.',
  'voice.cloneOther':
    'Twój głos na tym urządzeniu mówi tylko po angielsku: to przeczytał głos urządzenia.',
  'voice.modelOther': '{model} nie mówi w tym języku: przeczytał to głos urządzenia.',
  'voice.readSends':
    'Tekst odpowiedzi trafia do {provider} z Twoim kluczem za każdym razem, gdy naciśniesz Posłuchaj.',
  'voice.readSendsServer':
    'Tekst odpowiedzi trafia do Twojego serwera {provider} za każdym razem, gdy naciśniesz Posłuchaj.',
  'voice.readSendsGateway':
    'Tekst odpowiedzi przechodzi przez Twój Cloudflare AI Gateway za każdym razem, gdy naciśniesz Posłuchaj.',
  'voice.sttSoundGateway':
    'Dźwięk przechodzi przez Twój Cloudflare AI Gateway, tylko gdy używasz mikrofonu lub załączasz nagranie. To, co słyszy mikrofon, nie zostaje na tym urządzeniu.',
  'voice.sttCostCloudflare':
    'Workers AI rozlicza za minutę dźwięku: około $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI rozlicza za przeczytany tekst: $0.015 (aura-1) lub $0.030 (aura-2) za tysiąc znaków.',
  'voice.ttsModel': 'Model tekstu na mowę',
  'voice.ttsCostOpenai':
    'OpenAI pobiera opłatę za czytany tekst: ok. $0.015 za minutę (gpt-4o-mini-tts), $15 za milion znaków (tts-1).',
  'voice.ttsCostGoogle':
    'Google rozlicza mowę jako tokeny wyjściowe modelu; darmowy klucz ma dzienny limit.',
  'voice.voice': 'Głos',
  'voice.voiceDefault': 'domyślny głos przeglądarki',
  'voice.noDeviceVoice':
    'Ta przeglądarka nie ma głosu dla tego języka: odpowiedzi są czytane jej domyślnym głosem.',
  'voice.cannotRead':
    'Ta przeglądarka nie umie czytać na głos. Wybierz głos dostawcy albo inną przeglądarkę.',
  'voice.failed': 'Zamiana mowy na tekst nie zadziałała: {reason}',
  'voice.ttsCostLocal': 'Za darmo: czyta Twój własny serwer.',
  'voice.readFallback':
    'Twój serwer nie odpowiedział, więc ta odpowiedź jest czytana głosem tego urządzenia.',
  'voice.readReplaced':
    '{provider} nie ma teraz dostępnego głosu, więc ta odpowiedź jest czytana innym głosem.',
  'voice.readFailed': 'Czytanie na głos nie zadziałało: {reason}',
  'voice.notTranscript':
    'Model nie odpowiedział transkrypcją tego, co zostało powiedziane: wybierz inny model mowy na tekst w Ustawienia → Głos.',
  'voice.unreadable': 'Ta przeglądarka nie mogła odczytać nagrania.',
  'voice.tooLong': 'Nagranie jest dłuższe niż 5 minut.',
  'voice.pendingStt':
    'Zamiana mowy na tekst jest ustawiona na {model}, którego jeszcze nie ma na tym urządzeniu: dyktowanie i tryb „Na zmianę” są wyłączone, dopóki go nie pobierzesz.',
  'voice.pendingRead':
    'Czytanie na głos jest ustawione na {model}, którego jeszcze nie ma na tym urządzeniu: dopóki go nie pobierzesz, czytają głosy urządzenia.',
  'voice.pendingSetup':
    '{model}, wybrany w Ustawienia → Głos, nie może działać na tym urządzeniu: wybierz tam inny model.',
  'voice.pendingAction': 'Ustawienia głosu',
  'talk.title': 'Rozmowa',
  'talk.lead':
    'Rozmawiaj bez użycia rąk: asystent słucha, odpowiada na głos i znowu słucha. To, co zostało powiedziane, zostaje na czacie jako tekst. Dźwięk nie jest przechowywany.',
  'talk.on': 'Rozmowa głosowa',
  'talk.way': 'Jak rozmawiać',
  'talk.wayLive': 'Strumieniowanie Google AI',
  'talk.wayChain': 'Rozpoznawanie i czytanie na głos',
  'talk.price': 'Około {price} za minutę',
  'talk.priceUnder': 'Poniżej {price} za minutę',
  'talk.soundLive':
    'Dźwięk jest przesyłany strumieniem do Google AI z Twoim kluczem, a Google odpowiada na głos.',
  'talk.soundSent':
    'Dźwięk jest wysyłany do {provider} z Twoim kluczem, aby go zapisać jako tekst.',
  'talk.soundServer': 'Dźwięk jest wysyłany na Twój serwer, {provider}, aby go zapisać jako tekst.',
  'talk.soundGateway':
    'Dźwięk przechodzi przez Twój Cloudflare AI Gateway, aby go zapisać jako tekst.',
  'talk.soundHere':
    'Mowa jest rozpoznawana na tym urządzeniu, a jej dźwięk nigdzie nie jest wysyłany.',
  'talk.readBy': '{provider} czyta odpowiedzi na głos i otrzymuje ich tekst.',
  'talk.readBrowser': 'Odpowiedzi czytają głosy Twojej przeglądarki.',
  'talk.readHere': 'Odpowiedzi czyta model głosowy na tym urządzeniu.',
  'talk.none':
    'Aby tu rozmawiać, połącz Google AI lub dostawcę rozpoznającego mowę albo pobierz model mowy.',
  'talk.name': 'Imię asystenta',
  'talk.nameHint': 'Tak można się do niego zwracać. Puste: bez imienia.',
  'talk.silence': 'Zakończ po ciszy trwającej',
  'talk.max': 'Najdłuższa rozmowa',
  'talk.minutes': '{count} min',
  'talk.strict': 'Do „tak” na głos potrzebna liczba',
  'talk.strictHint':
    'W rozmowie powiedz „tak” i usłyszaną liczbę; w trybie Na zmianę zezwala tylko przycisk.',
  'talk.needsPress': 'Na to zezwala tylko przycisk: „tak” na głos nie wystarczy.',
  'talk.bargeIn': 'Przerywanie czytania głosem',
  'talk.bargeInOff': 'Wyłączone',
  'talk.bargeInOffHint':
    'Gdy odpowiedź jest czytana, mikrofon jest wyłączony. Przycisk stop kończy czytanie.',
  'talk.bargeInAuto': 'Inteligentne',
  'talk.bargeInAutoHint':
    'Mów przez sekundę lub dwie, aby przerwać czytanie, i mów, gdy aplikacja zacznie słuchać: to, co powiesz w trakcie czytania, nie jest wysyłane. Jedno krótkie słowo może nie wystarczyć, a głos ledwie głośniejszy od głośnika może go w ogóle nie przerwać. Przy niektórych głosach, na przykład głosach tego urządzenia, nie potrafi odróżnić twojego głosu od czytania: wtedy mikrofon pozostaje wyłączony. Gdy dźwięk czytania wraca z dużym opóźnieniem, jak w wielu głośnikach Bluetooth, głos go nie przerwie: użyj przycisku zatrzymania.',
  'talk.bargeInAlways': 'Zawsze',
  'talk.bargeInAlwaysHint': 'W słuchawkach. Przez głośnik asystent słyszy sam siebie.',
  'talk.tasks': 'Kilka rzeczy naraz',
  'talk.tasksHint':
    'Do 3 zadań działa w tle podczas rozmowy. Każde pyta, zanim coś zmieni; możesz zapytać, jak idzie, albo je zatrzymać. Wyłączone: jedna rzecz naraz.',
  'talk.tasksHintOne':
    'Zadania działają w tle podczas rozmowy, po jednym: pozostałe czekają na swoją kolej. Każde pyta, zanim coś zmieni; możesz zapytać, jak idzie, albo je zatrzymać.',
  'talk.taskTokens': 'Budżet tokenów zadań',
  'talk.taskTokensHint':
    'Na wszystkie zadania jednej rozmowy razem. Gdy się wyczerpie, pojawi się pytanie, czy kontynuować.',
  'talk.tokens': '{tokens} tokenów',
  'talk.tokensNone': 'Bez limitu',
  'talk.autopilot': 'Autopilot w rozmowach',
  'talk.autopilotHint':
    'Działania są wykonywane bez pytań, także nieodwracalne. Ostrzeżenie pojawia się raz.',
  'talk.consentTitle': 'Wysyłać dźwięk do {provider}?',
  'talk.consentKept':
    'Dźwięk nie jest przechowywany. To, co powiedziano, staje się zwykłymi wiadomościami czatu.',
  'talk.consentAllow': 'Zezwól i rozpocznij',
  'talk.autoTitle': 'Działa na autopilocie',
  'talk.autoSoon':
    'Wykona się po zapowiedzi, jeśli się nie odezwiesz. Aby anulować, powiedz „{stop}”.',
  'talk.autoIn':
    'Wykona się za {seconds} s, jeśli się nie odezwiesz. Aby anulować, powiedz „{stop}”.',
  'talk.stop': 'Stop',
  'talk.errorKey': 'Brak klucza {provider} albo został odrzucony. Sprawdź go w sekcji „Dostawcy”.',
  'talk.errorOffline': 'Jesteś offline. Rozmowa wymaga połączenia.',
  'talk.errorStart': 'Nie udało się rozpocząć rozmowy.',
  'talk.modes':
    'Każdy tryb głosowy włącza się własnym przyciskiem pod polem wiadomości. Tu widać, na czym działa każdy z nich.',
  'talk.change': 'Zmień',
  'set.title': 'Ustawienia',
  'set.back': 'Wróć do czatu',
  'set.closeConfirm': 'Zamknąć bez zapisywania? To, co wpisano w formularzu, zostanie utracone.',
  'set.language': 'Język',
  'set.languageAuto': 'Automatycznie: {language}',
  'set.appearance': 'Wygląd',
  'set.appearanceStandard': 'Standardowy',
  'set.appearanceGlass': 'Szkło',
  'set.appearancePaper': 'Papier',
  'set.appearanceContrast': 'Wysoki kontrast',
  'set.appearanceNote':
    'Szkło samo staje się pełne, gdy urządzenie prosi o mniej przezroczystości lub większy kontrast.',
  'set.providers': 'Dostawcy',
  'set.operator': 'Odpowiada w czacie',
  'set.useForChat': 'Użyj w czacie',
  'set.connected': 'Połączono',
  'set.connect': 'Połącz',
  'set.recheck': 'Sprawdź klucz',
  'set.replaceKey': 'Zmień klucz',
  'set.keyOk': 'Klucz działa.',
  'set.remove': 'Usuń klucz',
  'set.removeConfirm': 'Usunąć klucz {provider} z tego urządzenia?',
  'set.models': 'Modele',
  'set.subagents': 'Agenci pomocniczy',
  'set.subagentsLead':
    'Asystent może uruchamiać pomocników do części zadania. Działają na tych samych modelach, zużywają budżet tego czatu i pytają przed zmianami, tak jak sam asystent.',
  'set.tools': 'Narzędzia',
  'set.toolsLead': 'Co asystent potrafi sam. Tego, co wyłączysz, nie dostanie.',
  'set.runJs': 'Uruchamianie JavaScriptu',
  'set.runJsLead': 'Dokładne obliczenia, daty i analiza danych. Bez dostępu do sieci.',
  'set.runSql': 'Tabele SQL',
  'set.runSqlLead': 'Baza danych w pamięci do sum, grupowania i rankingów. Trwa jedno zadanie.',
  'set.workspace': 'Pliki',
  'set.workspaceLead':
    'Asystent czyta Twoje pliki i zapisuje nowe. Zostają na tym urządzeniu. Wyłączenie niczego nie usuwa.',
  'set.webFetch': 'Czytanie stron',
  'set.webFetchLead': 'Asystent otwiera strony i je czyta.',
  'set.hosts': 'Adres witryny',
  'set.hostsNote':
    '{wildcard} obejmuje subdomeny. Z przeglądarki można czytać tylko witryny, które na to pozwalają.',
  'set.hostsNoteAccess':
    '{wildcard} obejmuje subdomeny. Można czytać tylko witryny, które na to pozwalają albo na których rozszerzenie ma Twoje pozwolenie.',
  'set.hostsSecret': 'To wygląda na hasło lub klucz.',
  'set.onlyAllowed': 'Tylko dozwolone',
  'set.anySite': 'Dowolne',
  'set.anySiteWarn':
    'Asystent może wtedy czytać każdą publiczną witrynę, a na stronie może być tekst napisany, by nim sterować.',
  'set.hostBad': 'Wpisz adres witryny, na przykład en.wikipedia.org.',
  'set.hostDuplicate': '{host} jest już na liście.',
  'set.hostsFull': 'Lista jest pełna. Usuń witrynę, aby dodać inną.',
  'set.hostLast':
    'Ostatnia witryna zostaje na liście. Aby nie czytać żadnych witryn, wyłącz czytanie.',
  'set.hostsAsk': 'Gdy potrzebna będzie witryna spoza listy, asystent zapyta w czacie.',
  'set.siteFromChat': 'dodane z czatu',
  'set.keyAdd': 'Dodaj klucz',
  'set.keyAddSite': 'Dodaj witrynę z kluczem',
  'set.keySites': 'Witryny z kluczami',
  'set.keyHeaders': 'Dodano klucz: {names}',
  'set.keyMissing': 'Brak klucza',
  'set.keyWrites': 'Może zmieniać dane',
  'set.keyListed': 'Witryna sama pojawi się na liście dozwolonych.',
  'set.keyHow': 'Jak wysyłać',
  'set.keyBearer': 'Token Bearer',
  'set.keyCustom': 'Własny nagłówek',
  'set.keyToken': 'Token',
  'set.keySaved': 'Zapisany',
  'set.keyReplace': 'Aby go zastąpić, wpisz nowy.',
  'set.keyPrivate': 'Asystent nie widzi klucza. Jest wysyłany tylko do {host}.',
  'set.keyPrivateSite': 'Asystent nie widzi klucza. Jest wysyłany tylko do tej witryny.',
  'set.keyCors': 'Działają tu tylko usługi, które przyjmują żądania z przeglądarki.',
  'set.keyCorsAccess':
    'W przypadku usługi, która nie przyjmuje żądań z przeglądarki, otwórz jej witrynę w karcie i zezwól tam na rozszerzenie.',
  'set.keyMoreHeader': 'Dodaj kolejny nagłówek',
  'set.keyRemoveHeader': 'Usuń nagłówek',
  'set.keyWrite': 'Zezwól na zmienianie danych',
  'set.keyWriteNote':
    'W przeciwnym razie asystent może tylko czytać. Zmiany są potwierdzane według zwykłych zasad czatu.',
  'set.keyDeleteSite': 'Usuń witrynę',
  'set.keyDelete': 'Usuń klucz',
  'set.keyDeleteAsk': 'Usunąć {host}? Klucz też zostanie usunięty.',
  'set.keyDeleteLast':
    '{host} to jedyna dozwolona witryna, więc zostaje na liście. Usuwany jest tylko klucz.',
  'set.keyBadHost': 'Wpisz jeden dokładny adres witryny, np. api.example.com, bez *.',
  'set.keyHasOne': '{host} ma już klucz.',
  'set.keyTooMany': 'Klucze może mieć najwyżej {max} witryn.',
  'set.keyNoToken': 'Wpisz token.',
  'set.keyNoName': 'Wpisz nazwę nagłówka.',
  'set.keyBadName': '{name} nie jest nazwą nagłówka.',
  'set.keyRefusedName': 'Przeglądarka nie pozwala ustawić {name}.',
  'set.keyTwice': '{name} występuje dwa razy.',
  'set.keyNoValue': 'Wpisz wartość nagłówka.',
  'set.keyBadValue': 'Wartość to jedna linia liter łacińskich, cyfr i znaków.',
  'set.keyManyHeaders': 'Najwyżej {max} nagłówków dla jednej witryny.',
  'set.keyNotSaved': 'Nie udało się zapisać klucza.',
  'chat.siteBlocked':
    '{host} nie odpowiedział przeglądarce. Działają tu tylko usługi, które przyjmują żądania z przeglądarki; witryna może też nie działać.',
  'chat.siteBlockedAccess':
    '{host} nie odpowiedział. Jeśli nie przyjmuje żądań z przeglądarki, otwórz go w karcie i zezwól tam na rozszerzenie; witryna może też nie działać.',
  'chat.siteBlockedWrite':
    'Zmiana mimo to mogła zostać wprowadzona: sprawdź to w witrynie, zanim spróbujesz ponownie.',
  'set.siteListFull':
    'Lista witryn jest pełna, więc {host} nie został zapisany. Na razie asystent może go czytać, a później zapyta ponownie.',
  'set.siteNotSaved':
    'Nie udało się dodać {host} do listy witryn. Na razie asystent może go czytać, a później zapyta ponownie.',
  'set.ask': 'Pytania do Ciebie',
  'set.askLead': 'Asystent może dopytać, gdy czegoś mu brakuje.',
  'set.approvals': 'Zatwierdzanie',
  'set.approvalsLead': 'Kiedy pytać przed działaniem. To samo przełącza się w czacie.',
  'set.data': 'Twoje dane',
  'set.dataText':
    'Klucze, czaty i ustawienia zostają w tej przeglądarce. Wiadomości trafiają wyłącznie do dostawców, których modele odpowiadają w czacie, każdy z własnym kluczem.',
  'set.dataFiles':
    'Pliki, które dodajesz i które zapisuje asystent, też są przechowywane w tej przeglądarce i są usuwane razem z całą resztą.',
  'set.deleteAll': 'Usuń wszystko z tego urządzenia',
  'set.deleteAllText':
    'Usuwa z tej przeglądarki Twoje klucze, czaty, listy modeli i ustawienia oraz kopię offline aplikacji. Dostawcy niczego z tego nie przechowują.',
  'set.deleteAllConfirm':
    'Usunąć Twoje klucze, czaty, listy modeli i ustawienia z tego urządzenia? Tego nie można cofnąć.',
  'legal.note': 'Bezpłatny i otwartoźródłowy, udostępniany w obecnej postaci, bez gwarancji.',
  'legal.terms': 'Warunki korzystania',
  'legal.support': 'Wsparcie projektu',
  'set.deleteAllGo': 'Usuń wszystko',
  'set.deleteHeld':
    'Jeszcze nie wszystko usunięto: Twoje dane są nadal w użyciu. Zamknij pozostałe karty i okna aplikacji, a usuwanie dokończy się samo.',
  'bk.backUpFirst': 'Najpierw kopia zapasowa',
  'bk.title': 'Kopia zapasowa',
  'bk.lead':
    'Jeden plik z czatami, ustawieniami, wybranymi modelami, umiejętnościami i serwerami MCP – a jeśli chcesz, także z plikami i kluczami. Przechowuj go poza tą przeglądarką: w Plikach, w chmurze lub na komputerze.',
  'bk.ios':
    'Na iPhonie i iPadzie każda kopia aplikacji na ekranie początkowym ma własne klucze, czaty i pliki: kopia dodana ponownie zaczyna od zera, a usunięcie kopii kasuje to, co w niej było. Aby przejść na nową kopię, zrób kopię zapasową w starej i przywróć ją w nowej.',
  'bk.last': 'Ostatnia kopia zapasowa: {date}',
  'bk.never': 'Ostatnia kopia zapasowa: jeszcze nie było',
  'bk.backUp': 'Utwórz kopię zapasową',
  'bk.restore': 'Przywróć z kopii zapasowej',
  'bk.start': 'Przechodzisz z innej kopii aplikacji? Przywróć tutaj jej kopię zapasową.',
  'bk.includeFiles': 'Dołącz pliki',
  'bk.filesCount': 'Pliki: {count}, {size}',
  'bk.passphraseTitle': 'Klucze (opcjonalnie)',
  'bk.passphrase': 'Fraza hasła',
  'bk.passphraseAgain': 'Fraza hasła ponownie',
  'bk.passphraseHint':
    'Co najmniej {min} znaków. Kilka niezwiązanych ze sobą słów łatwo zapamiętać i trudno odgadnąć.',
  'bk.strength.weak': 'Siła: słaba',
  'bk.strength.fair': 'Siła: średnia',
  'bk.strength.strong': 'Siła: duża',
  'bk.noKeys': 'Bez frazy hasła kluczy nie ma w tej kopii – po przywróceniu wpiszesz je ponownie.',
  'bk.withKeys':
    'Twoje klucze i wartości nagłówków MCP trafią do kopii, zaszyfrowane tą frazą hasła. Bez niej nikt ich nie odczyta, nawet ta aplikacja. Przechowuj frazę hasła osobno od pliku.',
  'bk.oauthNote':
    'Logowania do serwerów MCP nigdy nie trafiają do kopii: po przywróceniu zaloguj się ponownie.',
  'bk.download': 'Pobierz kopię zapasową',
  'bk.saved': 'Zapisano jako {name}. Przechowuj ją poza tą przeglądarką.',
  'bk.err.short': 'Fraza hasła ma mniej niż {min} znaków.',
  'bk.err.mismatch': 'Obie frazy hasła nie są takie same.',
  'bk.err.files':
    'Twoje pliki mają razem ponad {mb} MB: to za dużo na jedną kopię. Odznacz „Dołącz pliki” albo najpierw usuń część plików.',
  'bk.err.failed': 'Nie udało się utworzyć kopii zapasowej. Nic nie zapisano.',
  'bk.restoreLead':
    'Wybierz plik kopii zapasowej tej aplikacji. Nic nie zostanie zapisane, zanim zobaczysz, co w nim jest.',
  'bk.choose': 'Wybierz plik kopii',
  'bk.made': 'Utworzono {date}.',
  'bk.part.chats': 'Czaty: {count}',
  'bk.part.settings': 'Ustawienia (twoje zostaną zastąpione)',
  'bk.part.settingsOver': 'Ustawienia (te z kopii zastąpią twoje)',
  'bk.part.models': 'Wybrane modele: {count}',
  'bk.part.skills': 'Umiejętności: {count}',
  'bk.part.mcp': 'Serwery MCP: {count}',
  'bk.part.memory': 'Notatki: {count}',
  'bk.part.lessons': 'Lekcje: {count}',
  'bk.part.bad': 'Ta część nie przeszła kontroli i zostaje pominięta.',
  'bk.replaceSkills': 'Zastąp moje umiejętności o tej samej nazwie: {names}',
  'bk.fl.lead': 'Utworzona przez aplikację we Flutterze. Czego ta aplikacja nie ma, zostaje poza:',
  'bk.fl.chatSource': 'Czaty z agentem na serwerze, wracają jako zwykłe czaty: {count}',
  'bk.fl.skillBuiltin': 'Umiejętności o nazwie wbudowanej umiejętności tutaj: {count}',
  'bk.fl.sse': 'Serwery MCP przez starszy protokół HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'Model czatu na tamtym urządzeniu: pobierz model tutaj.',
  'bk.fl.backend': 'Serwer agenta: tutaj nie jest dostawcą.',
  'bk.fl.look': 'Wygląd: ta aplikacja zachowuje własny.',
  'bk.fl.server': 'Adres Twojego serwera wraca tylko razem z kluczami.',
  'bk.fl.gateway': 'Adres bramy wraca tylko razem z kluczami.',
  'bk.fl.settings':
    'Własne przełączniki aplikacji we Flutterze, jej okno kontekstu i rundy na krok, głos tamtego urządzenia i modele wpisane ręcznie.',
  'bk.fl.keysLeft': 'Klucze bez dostawcy tutaj, pominięte: {count}',
  'bk.unread': 'Pominięte, bo przywracanie nie może ich przyjąć: {count}',
  'bk.leftOut': 'Nie ma w pliku, bo przywracanie by ich nie przyjęło ({count}): {names}',
  'bk.merge':
    'Czaty i pliki zostaną dodane obok twoich, nic twojego nie zostanie nadpisane. Czat, który jest w obu miejscach, zostaje w nowszej wersji.',
  'bk.keysInside': 'Klucze są w tej kopii, chronione frazą hasła.',
  'bk.keysOutside': 'Kluczy nie ma w tej kopii – wpiszesz je ponownie.',
  'bk.keysPassphrase': 'Fraza hasła kopii',
  'bk.restoreNow': 'Przywróć',
  'bk.restoreNoKeys': 'Przywróć bez kluczy',
  'bk.err.notBackup': 'Ten plik nie jest kopią zapasową tej aplikacji.',
  'bk.err.damaged':
    'Ta kopia jest uszkodzona lub została zmieniona i nie da się jej odczytać. Nic nie przywrócono.',
  'bk.err.tooLarge': 'Ten plik jest większy, niż może być kopia zapasowa tej aplikacji.',
  'bk.err.newer':
    'Tę kopię utworzyła nowsza wersja aplikacji. Odśwież aplikację, aby ją zaktualizować, i spróbuj ponownie.',
  'bk.err.needPassphrase': 'Wpisz frazę hasła kopii albo przywróć bez kluczy.',
  'bk.err.passphrase': 'Ta fraza hasła nie otwiera kluczy tej kopii. Nic nie przywrócono.',
  'bk.err.write':
    'tej części nie udało się zapisać (czy pamięć jest pełna?) i nic z niej nie zachowano.',
  'bk.done': 'Przywrócono. Uruchom aplikację ponownie, aby zobaczyć wszystko.',
  'bk.res.chats':
    'Czaty: dodane – {added}, zaktualizowane – {updated}, pozostawione bez zmian – {kept}.',
  'bk.res.files':
    'Pliki: dodane – {added} (w tym obok pliku o tej samej nazwie – {renamed}), już były – {same}.',
  'bk.res.skills':
    'Umiejętności: dodane – {added}, zastąpione – {replaced}, twoje zachowane – {kept}.',
  'bk.res.mcp': 'Serwery MCP: dodane – {added}, już były – {kept}.',
  'bk.res.mcpAllow':
    'Przywrócone serwery MCP przywracają „Zawsze zezwalaj” dla części swoich narzędzi ({count}). Sprawdź je w Ustawieniach, Serwery MCP.',
  'bk.res.memory': 'Notatki: dodano {added}, {kept} już tu było.',
  'bk.res.memoryFull': 'Notatki są pełne: pominięto {count}.',
  'bk.res.lessons': 'Lekcje: dodano {added}, {kept} już tu było.',
  'bk.res.lessonsFull': 'Lekcje są pełne: pominięto {count}.',
  'bk.res.models': 'Wybrane modele: przywrócone.',
  'bk.res.settings': 'Ustawienia: przywrócone.',
  'bk.res.keys': 'Klucze: przywrócone – {added}, zachowane – {kept} (to urządzenie ma własne).',
  'bk.res.noKeys': 'Nie przywrócono żadnych kluczy: wpisz je ponownie w Ustawienia, Dostawcy.',
  'bk.res.signIn': 'Serwery MCP z logowaniem: zaloguj się ponownie w Ustawienia, Serwery MCP.',
  'bk.res.noHeaders':
    'Serwery MCP, których wartości nagłówków nie było w kopii, nie mogą się połączyć: usuń je i dodaj ponownie z wartościami.',
  'bk.restart': 'Uruchom aplikację ponownie',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplikacja i dane',
  'own.title': 'Własny głos',
  'own.lead':
    'Odpowiedzi mogą być czytane Twoim własnym głosem: Twój serwer ({server}) tworzy go z krótkiego nagrania Ciebie albo używa głosu, który już ma. Nagranie trafia tylko do tego serwera, pod {url}, i nigdzie indziej.',
  'own.needServer': 'Najpierw połącz „{server}” (Ustawienia → Dostawcy), aby dodać własny głos.',
  'own.how': 'Jak',
  'own.howVllm': 'Utwórz z nagrania (vLLM-Omni)',
  'own.howChatterbox': 'Utwórz z nagrania (Chatterbox TTS API)',
  'own.howNamed': 'Głos, który mój serwer już ma',
  'own.name': 'Nazwa głosu',
  'own.nameHint': 'Litery, cyfry, spacje, kropki, myślniki lub podkreślenia; do 40.',
  'own.errTaken': 'Masz już głos o tej nazwie.',
  'own.consent': 'Używaj tylko własnego głosu albo głosu osoby, która pozwoliła ci go skopiować.',
  'own.chatHint': 'Albo w czacie: dołącz plik audio i poproś „zrób z tego mój głos”.',
  'own.madeRecord': 'Utworzono głos {name} z twojego nagrania na {server}.',
  'own.record': 'Nagraj',
  'own.stop': 'Zatrzymaj',
  'own.pick': 'Wybierz plik audio',
  'own.clipHint': 'Do {seconds} sekund, w cichym miejscu; najwyżej 10 MB.',
  'own.clipReady': 'Nagranie gotowe ({size}). Zostanie wysłane dopiero, gdy utworzysz głos.',
  'own.keep': 'Zachowaj nagranie na tym urządzeniu',
  'own.keepHint':
    'Wyłączone: nagranie znika, gdy głos jest gotowy. Włączone: zachowane tylko w tej przeglądarce (nigdy w kopii zapasowej) i usuwane razem z głosem.',
  'own.create': 'Utwórz głos',
  'own.add': 'Dodaj głos',
  'own.created': 'Głos {name} jest gotowy. Wybierz go wyżej, w polu Głos.',
  'own.createdNotKept': 'Głos {name} jest gotowy, ale ta przeglądarka nie mogła zachować nagrania.',
  'own.failed': 'Głos nie został utworzony. {reason}',
  'own.errName':
    'Nadaj głosowi nazwę: litery, cyfry, spacje, kropki, myślniki lub podkreślenia, do 40.',
  'own.errClip': 'Nagraj fragment albo wybierz plik audio do 10 MB.',
  'own.micRefused': 'Nie zezwolono na mikrofon.',
  'own.cloned': '{name} (sklonowany)',
  'own.onServer': '{name} (na Twoim serwerze)',
  'own.kept': 'nagranie zachowane tutaj',
  'own.deleteAsk':
    'Usunąć {name}? Nagranie zostanie usunięte tutaj, a Twój serwer zostanie poproszony o usunięcie głosu.',
  'own.deleted': '{name} usunięto tutaj i na Twoim serwerze.',
  'own.deletedNamed': '{name} usunięto z tej listy; głos zostaje na Twoim serwerze.',
  'own.deleteUnreached':
    '{name} usunięto tutaj, ale Twój serwer nie odpowiedział: głos może tam nadal być.',
  'dv.title': 'Twój głos na tym urządzeniu',
  'dv.lead':
    'Zrób głos z kilku sekund własnego nagrania i słuchaj nim odpowiedzi - powstaje tutaj, na układzie graficznym, dzięki Chatterbox. Nagranie zostaje na tym urządzeniu i nigdzie nie jest wysyłane. Tylko angielski.',
  'dv.leadMany':
    'Zrób głos z kilku sekund własnego nagrania i słuchaj nim odpowiedzi - powstaje tutaj, na układzie graficznym, dzięki Chatterbox. Nagranie zostaje na tym urządzeniu i nigdzie nie jest wysyłane.',
  'dv.model': 'Model, który tworzy głos',
  'dv.clipReady': 'Nagranie gotowe ({size}). Zostaje na tym urządzeniu.',
  'dv.created': 'Głos {name} jest gotowy. Wybierz „{option}” w Czytaniu na głos powyżej.',
  'dv.notKept': 'Głos nie powstał: ta przeglądarka nie mogła zachować nagrania.',
  'dv.deleted': '{name} i jego nagranie zostały usunięte z tego urządzenia.',
  'dv.deleteAsk': 'Usunąć {name} i jego nagranie z tego urządzenia?',
  'common.cancel': 'Anuluj',
  'common.close': 'Zamknij',
  'common.delete': 'Usuń',
  'common.dismiss': 'Zamknij',
  'common.working': 'Pracuję…',
  'tune.title': 'Ustawienia szczegółowe',
  'tune.openFor': 'Ustawienia szczegółowe: {model}',
  'tune.lead':
    'Zaawansowane. Aplikacja ustawia to wszystko sama: zmieniaj pole tylko wtedy, gdy ten model nie działa dobrze. Każde pole mówi, co daje Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Zapisz',
  'tune.reset': 'Przywróć Auto',
  'tune.resetAll': 'Przywróć wszystko na Auto',
  'tune.errNumber': 'Wpisz liczbę całkowitą.',
  'tune.errRange': 'Użyj liczby od {min} do {max}.',
  'tune.window': 'Okno kontekstu (tokeny)',
  'tune.windowNote':
    'Ile model czyta naraz. Rozmowa jest do niego dopasowywana i kompaktowana, zanim się zapełni.',
  'tune.srcProvider': 'Auto: ~{tokens} (od dostawcy).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (założone: serwer go nie podaje). Wpisz okno, z jakim serwer go uruchamia.',
  'tune.srcDevice': '{tokens} (na tym urządzeniu: ustala je model, nie tutaj).',
  'tune.windowClamped':
    'Dostawca podaje ~{tokens}: większe okno zostałoby odrzucone, więc używane jest ~{tokens}.',
  'tune.thinking': 'Myślenie',
  'tune.thinkingNote':
    'Tokeny myślenia są płatne jak odpowiedź: wyższy poziom pomaga przy trudnych zadaniach, kosztuje więcej i trwa dłużej.',
  'tune.thinkAutoOn': 'Auto: ten model myśli domyślnie sam.',
  'tune.thinkAutoOff': 'Auto: o nic nie prosimy; decyduje dostawca.',
  'tune.optOff': 'Wyłączone',
  'tune.optLow': 'Niski',
  'tune.optMedium': 'Średni',
  'tune.optHigh': 'Wysoki',
  'tune.optBudget': 'Budżet tokenów',
  'tune.budget': 'Budżet myślenia (tokeny)',
  'tune.budgetNote':
    'Anthropic i Gemini przyjmują dokładny budżet; inni dostawcy myślą na poziomie Wysoki.',
  'tune.budgetTooBig':
    'Ten budżet się nie mieści (musi być poniżej {tokens}): używane jest „{high}”.',
  'tune.cap': 'Limit odpowiedzi jednego wywołania (tokeny)',
  'tune.capNote':
    'Najwięcej, ile może napisać jedno wywołanie. Długa odpowiedź lub plik potrzebuje więcej.',
  'tune.capAuto': 'Auto: około {answer} na odpowiedź i {step} na krok (część okna).',
  'tune.capAutoThinks': 'Auto: bez limitu, gdy model myśli – obowiązuje limit dostawcy.',
  'tune.capClamped': 'Powyżej okna (~{tokens}): używane jest ~{tokens}.',
  'tune.tools': 'Wywołania narzędzi',
  'tune.toolsNote':
    'Natywne: własne wywołania funkcji modelu. Przez instrukcje: JSON w tekście, który potrafi napisać każdy model.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Zaawansowane',
  'adv.lead':
    'Jak agent pracuje nad odpowiedzią. Auto to to, co aplikacja robi sama; zmieniaj tylko w razie potrzeby.',
  'adv.compaction': 'Kompaktuj długie rozmowy',
  'adv.compactionNote':
    'Zanim okno się zapełni, wcześniejsza część jest streszczana. Wyłączone: długi czat zatrzyma się, gdy przestanie się mieścić.',
  'adv.threshold': 'Kompaktuj przy (% okna)',
  'adv.thresholdAuto':
    'Auto: {value}%. Niżej kompaktuje wcześniej, co częściej kosztuje streszczenie.',
  'adv.summariser': 'Kto pisze streszczenia',
  'adv.summariserAuto': 'Auto: model, który pisze odpowiedzi ({model}).',
  'adv.loopNote':
    'Limity jednej odpowiedzi. Przebieg, który osiągnie limit, zatrzymuje się przy następnym kroku i i tak odpowiada.',
  'adv.maxPlanSteps': 'Kroków w planie',
  'adv.maxIterations': 'Wykonanych kroków na odpowiedź',
  'adv.maxRevisions': 'Zmian planu na odpowiedź',
  'adv.maxToolCalls': 'Wywołań narzędzi na odpowiedź',
  'adv.helpersPerRun': 'Innych modeli na odpowiedź',
  'adv.stepTimeout': 'Limit czasu kroku (sekundy)',
  'adv.maxTotalTokens': 'Budżet tokenów na odpowiedź',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'bez limitu',
  'device.title': 'Modele na tym urządzeniu',
  'device.lead':
    'Modele, które działają w tej przeglądarce, na tym urządzeniu. Każdy pobiera się raz - z Hugging Face, kod modeli czatu także z GitHuba - a potem działa także offline.',
  'device.chatNote':
    'Działa na układzie graficznym urządzenia (WebGPU). Mniejszy i wolniejszy od modeli w chmurze, z krótką pamięcią rozmowy. Tylko czat - bez obrazów, wyszukiwania w sieci i głosu przez niego.',
  'device.checking': 'Sprawdzamy, co to urządzenie może uruchomić…',
  'device.noWebgpu':
    'Modele, które potrzebują układu graficznego - modele czatu i Whisper large v3 turbo - nie mogą działać w tej przeglądarce: nie ma ona WebGPU. Mają je nowe Chrome i Edge oraz Safari 26. Nic nie zostało pobrane. Mowa na tekst i wyszukiwanie według znaczenia poniżej działają bez niego.',
  'device.noAdapter':
    'Modele, które potrzebują układu graficznego - modele czatu i Whisper large v3 turbo - nie mogą tu działać: ta przeglądarka ma WebGPU, ale żadnego układu graficznego, którego może użyć (może jest wyłączony albo układ nie jest obsługiwany). Nic nie zostało pobrane. Mowa na tekst i wyszukiwanie według znaczenia poniżej działają bez niego.',
  'device.memoryUnknown':
    'Ta przeglądarka nie podaje, ile pamięci ma urządzenie, więc proponowane są tylko modele, które potrzebują najwyżej {limit} pamięci graficznej.',
  'device.size': 'Pobieranie {size} · wymaga {memory} pamięci graficznej',
  'device.bits': 'wersja {bits}-bitowa',
  'device.window1k': 'krótka pamięć: 1024 tokeny',
  'device.math32': 'wersja dla układów graficznych bez 16-bitowych liczb',
  'device.noF16':
    'Nie na tym urządzeniu: jego układ graficzny nie ma 16-bitowych liczb, których wymaga ta wersja.',
  'device.tooBig': 'Za duży dla pamięci tego urządzenia.',
  'device.window': 'kontekst ~{window} tokenów na tym urządzeniu',
  'device.windowTooSmall':
    'Nie do czatu: jego okno ~{window} tokenów jest za małe na instrukcje i narzędzia asystenta (potrzebuje {need}).',
  'device.windowMemory':
    'Nie do czatu na tym urządzeniu: jego pamięć graficzna mieści dla tego modelu okno tylko ~{window} tokenów, a asystent potrzebuje {need}.',
  'device.unknownRow':
    'Niedostępny tutaj: przeglądarka nie podaje, czy urządzenie ma na niego dość pamięci.',
  'device.showAll': 'Pokaż wszystkie modele',
  'device.download': 'Pobierz',
  'device.resume': 'Wznów pobieranie',
  'device.downloaded': 'Na urządzeniu',
  'device.partial': 'Pobrany częściowo',
  'device.progress': 'Pobieranie i uruchamianie: {percent}%',
  'device.stop': 'Zatrzymaj pobieranie',
  'device.stopped':
    'Zatrzymano. Pobrane dane zostają na urządzeniu: wznowienie pobierze tylko resztę.',
  'device.failed': 'Nie udało się uruchomić modelu na tym urządzeniu.',
  'device.failedNetwork':
    'Pobieranie zostało przerwane (połączenie albo serwer). Pobrane dane zostają: wznowienie pobierze tylko resztę.',
  'device.failedGpu':
    'Układ graficzny tego urządzenia nie uruchomił modelu (za mało pamięci lub brak obsługi). Spróbuj mniejszego.',
  'device.ready': '{model} jest gotowy: odpowiada na tym urządzeniu.',
  'device.kept': 'Ta przeglądarka zachowa model, dopóki go nie usuniesz.',
  'device.mayEvict':
    'Przeglądarka nie obiecała go zachować: gdy na urządzeniu zabraknie miejsca, może usunąć model - wtedy pobierz go tu ponownie.',
  'device.continue': 'Dalej',
  'device.delete': 'Usuń model',
  'device.deleteConfirm':
    'Usunąć {model} z tego urządzenia? Ponowne pobranie pobierze wszystko od nowa.',
  'device.consentTitle': 'Pobrać {model}?',
  'device.consentText':
    'Około {size} zostanie pobrane z {hosts} (pliki modelu i jego biblioteka) i zachowane na tym urządzeniu, w tej przeglądarce - przy limitowanym łączu zużywa to dane. Potem ten model odpowiada na urządzeniu: to, co do niego piszesz, nie jest nigdzie wysyłane. Aplikacja nadal wysyła to, co włączysz - modele innych dostawców, twoje serwery MCP, wyszukiwanie w sieci. Model możesz tu usunąć w każdej chwili.',
  'device.consentRuntime':
    'Aplikacja przechowuje na tym urządzeniu także swój silnik czatu ({size}), aby model działał offline również po aktualizacji aplikacji. Jest usuwany razem z ostatnim modelem.',
  'device.consentLicence': 'Pobierając go, akceptujesz licencję modelu:',
  'device.licenceLabel': 'Jego licencja:',
  'device.nonCommercial':
    'Nie do użytku komercyjnego: jego licencja pozwala tylko na badania i ocenę.',
  'device.commercialLimited':
    'Użytek komercyjny tylko dla organizacji z rocznym przychodem poniżej 10 milionów dolarów (według jego licencji).',
  'device.licenceOnCard': 'przeczytaj ją na karcie modelu',
  'device.consentOk': 'Pobierz {size}',
  'device.remove': 'Usuń razem z modelami',
  'device.removeConfirm':
    'Usunąć „Czat na tym urządzeniu” i wszystkie modele pobrane na to urządzenie?',
  'mem.title': 'Pamięć',
  'mem.lead':
    'Własna pamięć asystenta, przechowywana na tym urządzeniu. Asystent prowadzi ją sam: notatki o tym, co pomoże w którymś następnym czacie – Twoje projekty, podjęte decyzje, co wolisz – i lekcje o tym, jak się tu coś robi. Notatki trafiają z każdym zapytaniem do modelu, który odpowiada; lekcja tylko wtedy, gdy asystent ją wybierze (do tego czasu jej nazwa i kiedy się przydaje). Każdą zmianę widać w czacie z przyciskiem „Cofnij”, a tutaj możesz wszystko poprawić lub usunąć.',
  'mem.on': 'Pamiętaj między czatami',
  'mem.off':
    'Wyłączone: asystent nie czyta swoich notatek i lekcji i nie pisze nowych. To, co zapisane, zostaje, dopóki tego nie usuniesz.',
  'mem.notesTitle': 'Co pamięta asystent',
  'mem.notesLead':
    'Notatki, które robił w Twoich czatach: Twoje projekty, decyzje, preferencje. Trafiają do modelu z każdym zapytaniem.',
  'mem.addOpen': 'Powiedz asystentowi, co ma zapamiętać',
  'mem.addLabel': 'Co ma zapamiętać?',
  'mem.add': 'Dodaj',
  'mem.addHint':
    'Jedna krótka notatka, na przykład „Używam jednostek metrycznych” albo „Projekt ogrodu jest na maj”. Do {max} znaków.',
  'mem.count': 'Notatki: {count} z {max}',
  'mem.none':
    'Na razie brak notatek. Asystent zapisuje notatkę, gdy coś przyda się w kolejnym czacie.',
  'mem.byYou': 'Powiedziane przez Ciebie · {date}',
  'mem.byAssistant': 'Zanotowane przez asystenta · {date}',
  'mem.edit': 'Edytuj',
  'mem.editLabel': 'Notatka',
  'mem.save': 'Zapisz',
  'mem.lessonsTitle': 'Czego się nauczył',
  'mem.lessonsLead':
    'Lekcje, które zapisał dla siebie: jak się tu wykonuje dany rodzaj zadania, co zadziałało. Model widzi nazwę każdej lekcji i kiedy się przydaje; asystent czyta lekcję, gdy ją wybierze.',
  'mem.lessonsCount': 'Lekcje: {count} z {max}',
  'mem.lessonsNone':
    'Na razie brak lekcji. Asystent zapisuje lekcję, gdy dojdzie do tego, jak coś zrobić.',
  'mem.lessonBy': 'Zapisane przez asystenta · {date}',
  'mem.lessonRevised': 'Przepisana, wersja {revision} · {date}',
  'mem.lessonFrom': 'Źródła: {sources}',
  'mem.lessonSaved': 'Nowa lekcja',
  'mem.lessonUpdated': 'Lekcja zaktualizowana',
  'mem.lessonForgotten': 'Lekcja zapomniana',
  'mem.forgetAll': 'Zapomnij wszystko',
  'mem.forgetAllConfirm':
    'Zapomnieć wszystkie notatki i wszystkie lekcje asystenta? Tego nie da się cofnąć.',
  'mem.data':
    'Notatki i lekcje są częścią kopii zapasowej jako dane, jak Twoje czaty: nie są chronione frazą hasła. „Usuń wszystko z tego urządzenia” usuwa także je.',
  'mem.err.empty': 'Najpierw wpisz notatkę.',
  'mem.err.long': 'Notatka może mieć do {max} znaków. Podziel ją na krótsze.',
  'mem.err.secret': 'To wygląda na hasło lub klucz. Pamięć nigdy ich nie przechowuje.',
  'mem.err.card': 'To wygląda na numer karty. Pamięć nigdy go nie przechowuje.',
  'mem.err.duplicate': 'To jest już zapamiętane.',
  'mem.err.full': 'Notatki są pełne. Usuń jedną, aby zrobić miejsce.',
  'mem.err.missing': 'Tej notatki nie ma już w pamięci.',
  'mem.err.failed': 'Nie udało się zapisać. Spróbuj ponownie.',
  'mem.err.forget': 'Nie udało się usunąć. Spróbuj ponownie.',
  'mem.err.lessonsFull': 'Lekcje są pełne. Usuń jedną, aby zrobić miejsce.',
  'mem.err.lessonChanged': 'Ta lekcja zmieniła się od tego czasu: nic nie zostało cofnięte.',
  'ks.title': 'Indeks pamięci: Twoje pliki i czaty',
  'ks.lead':
    'Asystent znajdzie to, czego szukasz, w plikach tekstowych twojego obszaru roboczego (notatki, Markdown, CSV, JSON, HTML), w tekście załączonych PDF-ów i w twoich dawnych czatach, nawet gdy nie powiesz, gdzie to jest. Indeks, który przeszukuje, jest tylko na tym urządzeniu i nic nie kosztuje: do modelu, który odpowiada, trafia tylko to, co wyszukiwanie znalazło, jak reszta rozmowy. Pliki większe niż {max} MB są pomijane.',
  'ks.scans':
    'Zeskanowany PDF nie ma tekstu, więc nie ma go w tym wyszukiwaniu: asystent czyta jego strony jako obrazy w czacie, do którego go dołączono.',
  'ks.on': 'Przeszukuj moje pliki i czaty',
  'ks.off':
    'Wyłączone: asystent nie może przeszukiwać twoich plików i czatów, a indeks jest usunięty z tego urządzenia. Włącz, aby zbudować go od nowa.',
  'ks.semTitle': 'Wyszukiwanie według znaczenia',
  'ks.semLead':
    'Znajduje też to, co masz na myśli, nie tylko wpisane słowa: „faktura od hydraulika” może znaleźć notatkę o „zapłacie za naprawę rury”. Potrzebny jest podłączony dostawca, który tworzy embeddingi, albo model pobrany na to urządzenie; jest wyłączone, dopóki go nie włączysz.',
  'ks.semOn': 'Wyszukiwanie według znaczenia',
  'ks.semNoProvider':
    'Żaden z podłączonych dostawców nie tworzy tu embeddingów (Google, OpenAI, OpenRouter i Qwen tak). Podłącz jednego z nich, aby to włączyć; wyszukiwanie po słowach działa jak dotąd.',
  'ks.semModel': 'Model embeddingów',
  'ks.semNoModel': '{provider} nie podaje dla tego klucza żadnego modelu embeddingów.',
  'ks.semNoAuto':
    'Żaden model od {provider} nie jest tu wybierany automatycznie (wybrany byłby tylko płatny model stworzony dla wielu języków, z miejscem na długą część): wybierz jeden, aby to włączyć.',
  'ks.semUnread':
    'Nie udało się teraz odczytać modeli embeddingów od {provider}: nic nie jest wysyłane, dopóki nie zostaną odczytane. Wyszukiwanie po słowach działa jak dotąd.',
  'ks.semOffProvider':
    'Wyszukiwanie według znaczenia wyłączyło się samo: {provider}, który tworzył wektory, nie jest już podłączony albo nie może już ich tworzyć. Nic nie zostało wysłane do innego dostawcy, a wektory zostały usunięte. Włącz je ponownie, aby wybrać, kto je tworzy.',
  'ks.semOffModel':
    'Wyszukiwanie według znaczenia wyłączyło się samo: {model} nie ma już na liście modeli {provider}. Nic nie zostało wysłane do innego modelu, a wektory zostały usunięte. Włącz je ponownie, aby wybrać model.',
  'ks.semOffUnsaved':
    'Wyszukiwanie według znaczenia wyłączyło się samo: nie zapisano dostawcy, który miałby tworzyć wektory. Nic nie zostało wysłane do innego dostawcy, a wektory zostały usunięte. Włącz je ponownie, aby wybrać, kto je tworzy.',
  'ks.semOffDevice':
    'Wyszukiwanie według znaczenia wyłączyło się samo: jego modelu nie ma na tym urządzeniu - usunięto go, przeglądarka go wyczyściła albo to inne urządzenie (kopia zapasowa go nie przenosi). Nic nie zostało wysłane do dostawcy, a wektory usunięto. Pobierz model ponownie, aby je włączyć.',
  'od.title': 'Na tym urządzeniu',
  'pick.model': 'Model',
  'pick.choose': 'Wybierz model…',
  'pick.checking': 'Sprawdzanie…',
  'pick.downloaded': 'Pobrano',
  'pick.download': 'Pobierz · {size}',
  'pick.downloading': 'Pobieranie {percent}%',
  'pick.needsDownload': 'Wymaga pobrania · {size}',
  'pick.unavailable': 'Niedostępny na tym urządzeniu: {reason}',
  'pick.why.noWebgpu': 'brak WebGPU',
  'pick.why.noF16': 'brak shader-f16',
  'pick.why.memory': 'za mało pamięci',
  'pick.why.memoryUnknown': 'przeglądarka nie podaje swojej pamięci',
  'pick.why.unsupported': 'ta przeglądarka nie może go uruchomić',
  'pick.why.notChat': 'nie nadaje się do czatu',
  'pick.redownload': 'Pobierz ponownie · {size}',
  'pick.needsNote':
    '{model} nie ma już na tym urządzeniu (usunięty lub wyczyszczony przez przeglądarkę). Nic innego nie jest używane w zamian: pobierz go ponownie albo wybierz inny.',
  'pick.manage': 'Zarządzaj pobranymi',
  'pick.keep': 'Zachowaj obecny wybór',
  'pick.deviceLead':
    'Modele na tym urządzeniu są bezpłatne, a to, na czym pracują, zostaje tutaj. Model, który nie jest jeszcze pobrany, najpierw pokazuje rozmiar, licencję i źródło, a zostaje wybrany po zakończeniu pobierania.',
  'od.unsupported': 'Ta przeglądarka nie może uruchamiać modeli na urządzeniu.',
  'od.tooBig':
    'Ten model jest za duży dla tego urządzenia: przeglądarka zamknęłaby kartę podczas jego działania. Wybierz mniejszy albo dostawcę.',
  'od.downloading': 'Pobieranie: {loaded} z {total}',
  'od.stop': 'Zatrzymaj',
  'od.ready': 'Pobrano: {size} na tym urządzeniu.',
  'od.delete': 'Usuń pobrany model',
  'od.stopped':
    'Zatrzymano. Pliki, które dotarły w całości, zostają: ponowne pobieranie zacznie od tego miejsca.',
  'od.failed': 'Pobieranie się nie zakończyło. Nic uszkodzonego nie zostaje - spróbuj ponownie.',
  'od.consentAsk': 'Pobrać {model} na to urządzenie?',
  'od.consentWhat':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj: twoje nagrania i tekst twoich plików i czatów nie są nigdzie dla niego wysyłane. To, co tworzy, idzie dalej jak wszystko, co piszesz: transkrypcja do twojej wiadomości, fragmenty znalezione przez wyszukiwanie do modelu czatu. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny.',
  'od.consentImages':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj, na układzie graficznym: opisy twoich obrazów nie są nigdzie wysyłane i to nic nie kosztuje. W kilka minut tworzy kwadratowy obraz 384 × 384 piksele. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny. Utworzony obraz idzie dalej jak każdy obraz: do modelu czatu, jeśli czyta obrazy.',
  'od.consentImagesCpu':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj, na procesorze: opisy twoich obrazów nie są nigdzie wysyłane i to nic nie kosztuje. W kilka minut tworzy kwadratowy obraz 512 × 512 pikseli. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny. Utworzony obraz idzie dalej jak każdy obraz: do modelu czatu, jeśli czyta obrazy.',
  'od.consentImages512':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj, na układzie graficznym: opisy twoich obrazów nie są nigdzie wysyłane i to nic nie kosztuje. W kilka minut tworzy kwadratowy obraz 512 × 512 pikseli. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny. Utworzony obraz idzie dalej jak każdy obraz: do modelu czatu, jeśli czyta obrazy.',
  'od.consentImages1024':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj, na układzie graficznym: opisy twoich obrazów nie są nigdzie wysyłane i to nic nie kosztuje. W kilka minut tworzy kwadratowy obraz 1024 × 1024 pikseli. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny. Utworzony obraz idzie dalej jak każdy obraz: do modelu czatu, jeśli czyta obrazy.',
  'od.consentSpeech':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj, na układzie graficznym: twoje nagranie i czytany tekst nie są nigdzie wysyłane i to nic nie kosztuje. Mówi tylko po angielsku. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny.',
  'od.consentSpeechMany':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj, na układzie graficznym: twoje nagranie i czytany tekst nie są nigdzie wysyłane i to nic nie kosztuje. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny.',
  'od.consentReader':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj: czytany tekst nie jest nigdzie wysyłany i jest to bezpłatne. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny.',
  'od.license': 'Licencja: {license}.',
  'od.imageLicence':
    '{license}: każde zgodne z prawem użycie, także komercyjne, ale nie użycia zakazane w jego załączniku A - wśród nich użycie wojskowe, krzywdzenie nieletnich, nękanie, dezinformacja i dyskryminacja.',
  'od.imageLicenceRail':
    '{license}: każde zgodne z prawem użycie, także komercyjne, ale nie użycia zakazane w jego załączniku A - wśród nich krzywdzenie nieletnich, nękanie, dezinformacja i dyskryminacja.',
  'od.imageLicenceGemma':
    '{license}; jego koder tekstu, Gemma 2, na Warunkach korzystania z Gemma: każde zgodne z prawem użycie, także komercyjne, ale nie użycia zakazane przez jej Zasady zakazanego użytkowania - m.in. krzywdzenie nieletnich, nękanie, dezinformacja, podszywanie się pod innych i treści o charakterze jednoznacznie seksualnym.',
  'od.ttsLicence':
    '{license}: każde zgodne z prawem użycie, także komercyjne, ale nie te, których zakazuje jego załącznik A - m.in. krzywdzenie nieletnich, dezinformacja, nękanie, podszywanie się pod kogoś bez jego zgody i przedstawianie jego mowy jako niewygenerowanej maszynowo.',
  'od.heavy':
    'Duży model dla tego urządzenia: na iPhonie lub urządzeniu z małą pamięcią przeglądarka może zamknąć kartę podczas jego działania. Najpierw wypróbuj go na czymś krótkim.',
  'od.download': 'Pobierz ({size})',
  'od.start': 'Pobierz model ({size})…',
  'od.semNote':
    'Tekst zindeksowanych plików i czatów zamienia na wektory {model} na tym urządzeniu: nic nie jest do tego wysyłane i jest to bezpłatne. To, co znajdzie wyszukiwanie, nadal trafia do modelu czatu, jak przy każdym dostawcy. Za pierwszym razem to chwilę trwa.',
  'od.semSwitchAsk':
    'Przełączyć na {model} na tym urządzeniu? Cały Twój indeks zostanie nim ponownie zamieniony na wektory – nic nie jest wysyłane, ale to chwilę potrwa – a dotychczasowe wektory zostaną usunięte.',
  'od.semSwitch': 'Przełącz i utwórz ponownie',
  'od.first': 'Najpierw pobierz model, aby to włączyć.',
  'od.sttModel': 'Model na tym urządzeniu',
  'od.sttNote':
    'Twój głos zamienia na tekst Whisper na tym urządzeniu: nagranie nie jest wysyłane i jest to bezpłatne; tekst trafia potem do modelu czatu jak wszystko, co wpisujesz. Whisper dostaje język aplikacji ({language}) i nie rozpoznaje innego: aby dyktować w innym języku, zmień język aplikacji ({where}) albo wybierz dostawcę. Whisper base jest szybszy; Whisper small myli się rzadziej (po rosyjsku mniej więcej o połowę), ale jest trzy razy większy przy pobieraniu i w pracy.',
  'od.sttMissing': 'modelu nie ma na tym urządzeniu (pobierz go w Ustawienia → Głos)',
  'od.sttFailed': 'model na tym urządzeniu nie mógł zadziałać (przeglądarce może brakować pamięci)',
  'od.sttTimeout': 'model na tym urządzeniu działał zbyt długo i został zatrzymany',
  'od.sttAbsent':
    'Rozpoznawanie mowy jest ustawione na tym urządzeniu, ale {model} tu nie ma - usunięto go, przeglądarka go wyczyściła albo to inne urządzenie. Pobierz go poniżej albo wybierz dostawcę: do tego czasu nie ma rozpoznawania mowy.',
  'od.offline': 'Działa bez sieci: model i jego środowisko uruchomieniowe są przechowywane tutaj.',
  'od.gpuOnly':
    '{model} działa tylko na układzie graficznym (WebGPU), a ta przeglądarka nie ma żadnego, którego może użyć: nie jest tu oferowany - na procesorze byłby zdecydowanie za wolny. Wybierz inny model.',
  'od.gpuFirst':
    'Działa na układzie graficznym (WebGPU), z własnym środowiskiem wykonawczym ({size}) z tej witryny: pobieranym z pierwszym modelem, który go potrzebuje, i przechowywanym razem z nim.',
  'od.sttGpu':
    'Whisper large v3 turbo myli się najrzadziej z trzech; działa na układzie graficznym (WebGPU) i to największe pobranie ({size}).',
  'od.englishOnly': 'Tylko angielski',
  'od.languages': 'Języki: {list}',
  'od.languagesMany': 'Około 100 języków',
  'od.attribution': 'Uznanie autorstwa: {text}',
  'od.f16Only':
    '{model} wymaga obliczeń 16-bitowych na układzie graficznym (shader-f16), których ten nie ma: nie jest tu oferowany. Wybierz inny model.',
  'od.gpuMemoryUnsure':
    '{model} wymaga około {memory} pamięci graficznej, czego ta przeglądarka nie może sprawdzić przed pobraniem: na słabszym układzie graficznym może się nie uruchomić.',
  'od.sttNoteEnglish':
    'Twój głos zamienia na tekst {model} na tym urządzeniu: nagranie nie jest wysyłane i jest to bezpłatne; tekst trafia potem do modelu czatu jak wszystko, co wpisujesz. {model} rozumie tylko angielski: dla innego języka wybierz inny model albo dostawcę.',
  'od.sttNoteGiven':
    'Twój głos zamienia na tekst {model} na tym urządzeniu: nagranie nie jest wysyłane i jest to bezpłatne; tekst trafia potem do modelu czatu jak wszystko, co wpisujesz. {model} dostaje język aplikacji ({language}) i nie rozpoznaje innego: aby dyktować w innym języku, zmień język aplikacji ({where}) albo wybierz dostawcę.',
  'od.sttNoteAuto':
    'Twój głos zamienia na tekst {model} na tym urządzeniu: nagranie nie jest wysyłane i jest to bezpłatne; tekst trafia potem do modelu czatu jak wszystko, co wpisujesz. {model} sam rozpoznaje język spośród wymienionych w jego wierszu.',
  'od.sttMore': 'Inne modele zamiany mowy na tekst',
  'od.ttsMore': 'Modele głosu na tym urządzeniu',
  'od.mayEvict':
    'Przeglądarka może go usunąć, gdy na urządzeniu zabraknie miejsca - a Safari, dla witryny niedodanej do ekranu początkowego, po 7 dniach bez odwiedzin. Można go pobrać ponownie.',
  'od.noSpace':
    'Za mało miejsca: przeglądarka zostawia tej witrynie {free}, a model potrzebuje {size}. Zwolnij miejsce albo wybierz dostawcę.',
  'od.deleteAskSearch':
    'Usunąć {model} ({size}) z tego urządzenia? Wyszukiwanie według znaczenia się wyłączy, a jego wektory zostaną usunięte. Możesz pobrać go ponownie i włączyć je.',
  'od.deleteAskVoice':
    'Usunąć {model} ({size}) z tego urządzenia? Rozpoznawanie mowy na tym urządzeniu ustanie, dopóki nie pobierzesz go ponownie - żaden dostawca go nie zastąpi.',
  'od.deleteAskImages':
    'Usunąć {model} ({size}) z tego urządzenia? Obrazy na tym urządzeniu przestaną powstawać, dopóki nie pobierzesz go ponownie - żaden dostawca go nie zastąpi.',
  'od.deleteAskSpeech':
    'Usunąć {model} ({size}) z tego urządzenia? Twoje głosy na tym urządzeniu przestaną czytać, dopóki nie pobierzesz go ponownie; zamiast nich czyta głos urządzenia.',
  'od.deleteAskReader':
    'Usunąć {model} ({size}) z tego urządzenia? Przestanie czytać na głos, dopóki nie pobierzesz go ponownie; zamiast niego czyta głos urządzenia.',
  'od.cloneFailed': 'twój głos na tym urządzeniu nie mógł tego przeczytać (może brakować pamięci)',
  'od.errMissing':
    'Nie udało się przetranskrybować wiadomości głosowej: modelu nie ma na tym urządzeniu (pobierz go w Ustawienia → Głos).',
  'od.errTimeout':
    'Nie udało się przetranskrybować wiadomości głosowej: model na tym urządzeniu działał zbyt długo i został zatrzymany.',
  'od.errFailed':
    'Nie udało się przetranskrybować wiadomości głosowej: model na tym urządzeniu nie mógł działać (być może przeglądarce brakuje pamięci).',
  'ks.semSends':
    'Po włączeniu tekst zaindeksowanych plików i czatów jest wysyłany do {provider} ({model}) z Twoim kluczem, po kilka części, i zamieniany na wektory - ciągi liczb oddające znaczenie. Każde wyszukiwanie wysyła też swoje zapytanie. Wektory zostają na tym urządzeniu; kopia zapasowa ich nie zawiera (tworzy się je ponownie z tekstu). Wyłączenie je usuwa.',
  'ks.semSwitchAsk':
    'Przełączyć na {provider} ({model})? Tekst całego twojego indeksu zostanie tam wysłany ponownie z twoim kluczem, a dotąd utworzone wektory zostaną usunięte.',
  'ks.semSwitch': 'Przełącz i wyślij ponownie',
  'ks.semCost':
    'Do wysłania za to, co indeks zawiera teraz: około {tokens} tokenów, około {cost} według cennika dostawcy.',
  'ks.semCostUnknown': 'Do wysłania za to, co indeks zawiera teraz: około {tokens} tokenów.',
  'ks.semProgress': 'Części indeksu z wektorami: {embedded} z {chunks}.',
  'ks.semStarting': 'Zacznie się, gdy otwarty jest czat.',
  'ks.semBuilding': 'Tworzenie wektorów, po kilka części…',
  'ks.semWaiting': 'Osiągnięto limit dostawcy na minutę: kolejna próba za minutę.',
  'ks.semDone': 'Gotowe: cały indeks jest przeszukiwany także według znaczenia.',
  'ks.semPaused':
    'Zatrzymano: nic nie jest wysyłane, dopóki nie wznowisz (lub ponownie nie otworzysz aplikacji).',
  'ks.semFull':
    'Osiągnięto limit {max} wektorów: reszta indeksu jest przeszukiwana tylko po słowach.',
  'ks.semFailed': 'Zatrzymano: {reason} Wyszukiwanie po słowach działa jak wcześniej.',
  'ks.semFail.refused': 'dostawca odrzucił klucz.',
  'ks.semFail.quota': 'wyczerpano limit dostawcy.',
  'ks.semFail.noBalance': 'na koncie nie ma już środków.',
  'ks.semFail.notOffered': 'ten model nie jest dostępny dla tego klucza.',
  'ks.semFail.network': 'dostawca nie odpowiedział.',
  'ks.semFail.unusable':
    'model przysłał wektory, których nie da się zachować (innego rozmiaru niż żądany lub niż zachowane): wybierz inny model embeddingów.',
  'ks.semFail.failed': 'nie dało się użyć odpowiedzi dostawcy.',
  'ks.semFail.deviceMissing': 'modelu nie ma już na tym urządzeniu.',
  'ks.semFail.deviceFailed':
    'model na tym urządzeniu nie mógł działać (być może przeglądarce brakuje pamięci).',
  'ks.semQueryFailed':
    'Ostatnie wyszukiwanie nie mogło użyć znaczenia, więc szukało tylko po słowach.',
  'ks.semSent': 'Wysłano z tej strony do tej pory: {tokens} tokenów.',
  'ks.semSentAbout': 'Wysłano z tej strony do tej pory: około {tokens} tokenów.',
  'ks.semStop': 'Zatrzymaj',
  'ks.semResume': 'Wznów',
  'ks.semRetry': 'Spróbuj ponownie',
  'sk.title': 'Umiejętności',
  'sk.lead':
    'Umiejętność to zestaw instrukcji do pewnego rodzaju zadań. Asystent widzi opis każdej umiejętności, a resztę czyta tylko wtedy, gdy zadanie tego wymaga.',
  'sk.dataNote':
    'Wszystko w umiejętności jest tekstem. Aplikacja niczego z niej nie uruchamia: asystent może czytać jej pliki, a kod wykonuje tylko we własnej piaskownicy, po zapytaniu Cię o zgodę. Za dodaną przez siebie umiejętność odpowiadasz Ty.',
  'sk.builtin': 'Wbudowane',
  'sk.yours': 'Twoje umiejętności',
  'sk.none': 'Nie dodano jeszcze żadnej umiejętności.',
  'sk.add': 'Dodaj umiejętność',
  'sk.addHint':
    'Plik Markdown (.md) albo archiwum .zip lub .skill z jednym lub kilkoma folderami umiejętności (każdy z plikiem SKILL.md).',
  'sk.use': 'Używaj umiejętności {name}',
  'sk.view': 'Pokaż',
  'sk.delete': 'Usuń',
  'sk.deleteConfirm': 'Usunąć umiejętność {name} z tego urządzenia?',
  'sk.files': 'Pliki: {count}',
  'sk.skipped': 'Pominięte (nie tekst): {count}',
  'sk.reviewTitle': 'Dodaj do swoich umiejętności',
  'sk.name': 'Nazwa',
  'sk.description': 'Kiedy jej używać',
  'sk.save': 'Dodaj',
  'sk.replace': 'Zastąp umiejętność o tej nazwie, którą już masz',
  'sk.err.type': 'Wybierz plik .md, .zip lub .skill.',
  'sk.err.archive': 'Ten plik nie jest archiwum ZIP albo jest uszkodzony.',
  'sk.err.big':
    'Archiwum jest za duże: za dużo plików, za dużo bajtów albo rozpakowuje się do rozmiaru wielokrotnie większego niż jego własny.',
  'sk.err.entry':
    'Archiwum zawiera wpis, którego nie można użyć: ścieżkę poza archiwum, dowiązanie albo tę samą nazwę dwa razy.',
  'sk.err.encrypted': 'Archiwum jest chronione hasłem. Usuń hasło i spróbuj ponownie.',
  'sk.err.method':
    'Archiwum używa kompresji, której ta aplikacja nie odczyta. Zapisz je jako zwykły ZIP.',
  'sk.err.noSkill': 'W archiwum nie znaleziono pliku SKILL.md.',
  'sk.err.frontmatter':
    'SKILL.md musi być tekstem, który zaczyna się od nazwy i opisu między wierszami ---.',
  'sk.err.name': 'Nazwa to małe litery łacińskie, cyfry i pojedyncze łączniki, do 64 znaków.',
  'sk.err.description': 'Potrzebny jest opis, do 1024 znaków.',
  'sk.err.size': 'Umiejętność jest za duża.',
  'sk.err.builtin': 'Tę nazwę ma wbudowana umiejętność. Wybierz inną.',
  'sk.err.limit': 'Aplikacja nie przechowuje więcej umiejętności. Najpierw usuń jedną.',
  'mcp.title': 'Serwery MCP',
  'mcp.lead':
    'Podłącz własne serwery narzędzi (Model Context Protocol, przez HTTP). Asystent może wtedy wywoływać ich narzędzia, a to, co wysyła, trafia na ten serwer. Za dodany przez siebie serwer odpowiadasz Ty.',
  'mcp.empty': 'Nie ma jeszcze serwerów.',
  'mcp.add': 'Dodaj serwer',
  'mcp.url': 'Adres',
  'mcp.name': 'Nazwa (opcjonalnie)',
  'mcp.auth': 'Autoryzacja',
  'mcp.authNone': 'Brak',
  'mcp.authHeaders': 'Nagłówki',
  'mcp.authOauth': 'Logowanie (OAuth)',
  'mcp.headerName': 'Nazwa nagłówka',
  'mcp.headerValue': 'Wartość',
  'mcp.headerAdd': 'Dodaj nagłówek',
  'mcp.headersNote':
    'Wartości są szyfrowane i przechowywane na tym urządzeniu, tak jak Twoje klucze. Są wysyłane tylko do tego serwera.',
  'mcp.oauthNote':
    'Przejdziesz na stronę logowania serwera i wrócisz tutaj. Logowanie jest przechowywane na tym urządzeniu w postaci zaszyfrowanej.',
  'mcp.connecting': 'Łączenie…',
  'mcp.needsAuth': 'Wymagane logowanie',
  'mcp.notConnected': 'Nie połączono',
  'mcp.use': 'Używaj serwera {name}',
  'mcp.reconnect': 'Połącz ponownie',
  'mcp.refresh': 'Odśwież narzędzia',
  'mcp.refreshHint':
    'Ponownie odczytuje narzędzia, umiejętności i aplikacje serwera przez to samo połączenie: bez nowego logowania, a czat, który odpowiada, zachowuje swoje narzędzia do końca. Jeśli serwer nie może ich ponownie podać, łączy się od nowa: jego narzędzia na chwilę znikają, a wywołanie w tym czasie może się nie udać.',
  'mcp.remove': 'Usuń',
  'mcp.removeConfirm': 'Usunąć {name} z tego urządzenia razem z jego nagłówkami i logowaniem?',
  'mcp.signIn': 'Zaloguj się',
  'mcp.signOut': 'Wyloguj się',
  'mcp.tools': 'Narzędzia: {count}',
  'mcp.readOnly': 'tylko odczyt',
  'mcp.toolsNote':
    'Każde narzędzie działa według trybu uprawnień czatu (teraz: {mode}), chyba że dasz mu własne uprawnienie. Wywołania jego aplikacji działają według tego samego trybu. „Zawsze pytaj” pyta za każdym razem, nawet w trybie Auto, także w aplikacjach. Zablokowane: asystent go nie dostaje, a wywołania jego aplikacji są odrzucane. Zmiana obowiązuje od następnej wiadomości.',
  'mcp.tool.appOnly': 'tylko dla aplikacji',
  'mcp.tool.destructive': 'może usuwać dane',
  'mcp.tool.hasApp': 'ma interfejs',
  'mcp.tool.appOff': 'Jego interfejs nie jest pokazywany: aplikacje są wyłączone dla tego serwera.',
  'mcp.perm.for': 'Uprawnienie dla {name}',
  'mcp.perm.mode': 'Według trybu',
  'mcp.perm.allow': 'Zawsze zezwalaj',
  'mcp.perm.ask': 'Zawsze pytaj',
  'mcp.perm.deny': 'Zablokuj',
  'mcp.perm.warn':
    'To narzędzie może usuwać lub zmieniać dane na serwerze. Z „Zawsze zezwalaj” działa bez pytania, w każdym trybie.',
  'mcp.perm.warnConfirm': 'Zezwól mimo to',
  'mcp.perm.badName':
    'Dla nazwy tego narzędzia nie da się zapisać uprawnienia (jest za długa albo ma znaki, których nie można zapisać), więc działa według trybu.',
  'mcp.perm.full':
    'Ten serwer ma już {max} własnych uprawnień. Najpierw przywróć jedno do „Według trybu”.',
  'mcp.perm.notListed':
    'Serwer nie podaje teraz tego narzędzia. Odśwież jego narzędzia i spróbuj ponownie.',
  'mcp.perm.shared':
    'Inne narzędzie tego serwera ma dla asystenta tę samą nazwę: do obu stosuje się surowsze z ich dwóch uprawnień.',
  'mcp.perm.kept':
    'Narzędzia, których serwer teraz nie podaje, a które mają zapisane uprawnienie: {count}. Ich „Zawsze pytaj” i „Zablokuj” znów obowiązują, jeśli je poda; „Zawsze zezwalaj” znika razem z narzędziem.',
  'mcp.perm.forget': 'Zapomnij je',
  'mcp.perm.custom': 'Niestandardowe',
  'mcp.perm.forGroup': 'Uprawnienie dla każdego narzędzia w grupie „{group}”',
  'mcp.perm.forAll': 'Uprawnienie dla każdego narzędzia serwera {name}',
  'mcp.perm.warnMany':
    'Narzędzia tutaj, które mogą usuwać lub zmieniać dane na serwerze: {count}. Z „Zawsze zezwalaj” działają bez pytania, w każdym trybie.',
  'mcp.perm.batchFull':
    'Serwer przechowuje najwyżej {max} własnych uprawnień, a tak byłoby ich {count}. Nic nie zmieniono: wybierz dla mniejszej grupy albo najpierw przywróć część narzędzi do „Według trybu”.',
  'mcp.perm.batchNotListed':
    'Serwer nie podaje teraz niektórych z tych narzędzi. Nic nie zmieniono: odśwież jego narzędzia i spróbuj ponownie.',
  'mcp.perm.batchBadName':
    'Dla nazw niektórych z tych narzędzi nie można zapisać uprawnienia. Nic nie zmieniono.',
  'mcp.groupsNote':
    'Każde narzędzie jest tylko w jednej grupie, pierwszej pasującej: „Tylko dla aplikacji”, „Zmieniają lub usuwają dane” (z interfejsem lub bez), „Interaktywne”, „Tylko odczyt”. Dlatego „Zawsze zezwalaj” dla „Interaktywne” lub „Tylko odczyt” nigdy nie obejmuje narzędzia, które zapisuje. Uprawnienie grupy ustawia się każdemu jej narzędziu; narzędzie zmienione osobno sprawia, że grupa jest „Niestandardowe”, a to, które serwer doda później, zaczyna od „Według trybu”.',
  'mcp.group.all': 'Wszystkie narzędzia',
  'mcp.group.app': 'Tylko dla aplikacji',
  'mcp.group.write': 'Zmieniają lub usuwają dane',
  'mcp.group.interactive': 'Interaktywne',
  'mcp.group.read': 'Tylko odczyt',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Narzędzia w tej grupie',
  'mcp.group.shown': 'Pasujące: {shown} z {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Znajdź narzędzie po nazwie',
  'mcp.filterNote':
    'Filtr tylko zawęża listę: uprawnienie grupy i „Wszystkie narzędzia” nadal ustawiają się każdemu narzędziu grupy lub serwera, widocznemu czy nie.',
  'mcp.now.assistant': 'Teraz, dla asystenta: {what}',
  'mcp.now.app': 'Teraz, dla jego aplikacji: {what}',
  'mcp.effect.runs': 'działa bez pytania',
  'mcp.effect.asks': 'najpierw pyta ciebie',
  'mcp.effect.blocked': 'zablokowane',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Pytaj',
  'mcp.mode.askAll': 'Pytaj zawsze',
  'mcp.mode.readOnly': 'Tylko odczyt',
  'mcp.skills': 'Umiejętności z tego serwera',
  'mcp.skillsFor': 'Umiejętności serwera {name}',
  'mcp.skillsNote':
    'Eksperymentalne. Umiejętności serwera są oferowane asystentowi, a zanim tekst którejś do niego trafi, zapytamy Cię na czacie. Włączenie łączy ponownie, nowszym protokołem (2026-07-28), jeśli serwer go ma.',
  'mcp.apps': 'Aplikacje z tego serwera',
  'mcp.appsFor': 'Aplikacje serwera {name}',
  'mcp.appsNote':
    'Własny interfejs narzędzia, pokazany w czacie w odizolowanej ramce na innej witrynie (agent-demo-apps.dudko.workers.dev): nie może czytać tego czatu, Twoich kluczy ani plików. Jego narzędzia stosują się do uprawnienia wybranego dla narzędzi: w trybie Auto uruchamiają się bez pytania, w trybie Pytaj zmiana czeka na Twoją odpowiedź, a w trybie Tylko odczyt zostaje odrzucona. Uprawnienie, które dasz jednemu narzędziu na liście poniżej, ma pierwszeństwo przed trybem. Domyślnie wyłączone.',
  'mcp.questionsNote':
    'Podczas wywołania narzędzia serwer może poprosić Cię o wypełnienie formularza. Odpowiedź trafia tylko do tego serwera: nigdy do asystenta, i nie jest przechowywana.',
  'mcp.err.url':
    'Wpisz adres internetowy, np. https://example.com/mcp, bez nazwy użytkownika i hasła.',
  'mcp.err.insecure':
    'Można używać tylko adresów https:// (http:// działa wyłącznie dla localhost).',
  'mcp.err.duplicate': 'Ten serwer jest już na liście.',
  'mcp.err.header':
    'Każdy nagłówek potrzebuje nazwy i wartości w jednym wierszu. Niektóre nazwy ustawia przeglądarka i nie można ich użyć.',
  'mcp.err.limit': 'Aplikacja nie przechowuje więcej serwerów. Najpierw usuń jeden.',
  'mcp.err.noAnswer':
    'Brak odpowiedzi serwera. Jest nieosiągalny albo nie zezwala na żądania z {origin} (jego ustawienia CORS muszą zezwalać na ten adres).',
  'mcp.err.corsHeaders':
    'Część żądań pozostała bez odpowiedzi. Serwer albo jego serwer logowania musi zezwolić na {origin} i nagłówki żądań w ustawieniach CORS.',
  'mcp.err.elsewhere':
    'Serwer skierował aplikację pod inny adres ({host}). Aplikacja tam nie przechodzi.',
  'mcp.err.unauthorized':
    'Serwer odrzucił żądanie ({status}). Sprawdź nagłówki albo wybierz logowanie.',
  'mcp.err.status': 'Serwer odpowiedział błędem ({status}).',
  'mcp.err.timeout': 'Serwer nie odpowiedział na czas.',
  'mcp.err.failed': 'Nie udało się połączyć: to nie odpowiada jak serwer MCP.',
  'mcp.err.notSaved':
    'Przeglądarka tego nie zapisała: jej pamięć dla tej witryny jest pełna lub niedostępna. Nic nie zmieniono.',
  'mcp.err.oauth': 'Logowanie nie zostało ukończone. Spróbuj ponownie.',
  'pwa.install': 'Zainstaluj aplikację',
  'pwa.installShort': 'Zainstaluj',
  'pwa.iosHint': 'Aby zainstalować: stuknij „Udostępnij”, a potem „Do ekranu początkowego”.',
  'pwa.installed': 'Aplikacja jest zainstalowana na tym urządzeniu.',
  'pwa.updateReady': 'Nowa wersja aplikacji jest gotowa.',
  'pwa.reload': 'Odśwież',
  'tabs.wiped':
    'W innej karcie aplikacji usunięto wszystko z tego urządzenia, więc ta karta zaczęła od nowa.',
  'tabs.restored':
    'W innej karcie aplikacji przywrócono kopię zapasową, więc ta karta zaczęła od nowa z nią.',
  'outdated.data':
    'Twoje dane nadal są tutaj, na tym urządzeniu. Przejęła je nowsza wersja aplikacji, a ta starsza strona nie potrafi ich odczytać. Odśwież, aby otrzymać nowszą wersję.',
  'outdated.still':
    'To nadal starsza wersja. Zamknij pozostałe karty i okna aplikacji, upewnij się, że masz sieć, a potem odśwież.',
  'app.crashed': 'Coś poszło nie tak na tym ekranie.',
  'app.resetChat': 'Zresetuj ten czat',
  'pwa.offline':
    'Brak sieci. Aplikacja otwiera się bez niej, ale do odpowiedzi potrzebne jest połączenie z dostawcą.',
  'dec.title': 'Decyzje',
  'dec.lead':
    'Mały, szybki model odpowiada na zamknięte pytania agenta - czy wiadomość wymaga planu, czy praca jest skończona - i zostawia je modelowi czatu, gdy nie jest pewny.',
  'dec.off': 'Wyłączone',
  'dec.sends':
    'Każde pytanie - Twoja wiadomość, plan, dotychczasowe wyniki - trafia do {provider} z Twoim kluczem.',
  'dec.sendsServer':
    'Każde pytanie trafia na Twój serwer {provider}, który musi zwracać prawdopodobieństwa tokenów (logprobs); serwer bez nich nie jest używany.',
  'dec.sendsDevice':
    'Odpowiedź na tym urządzeniu: nic nie jest wysyłane. Mały klasyfikator - odpowiada tylko wtedy, gdy jest pewny.',
  'od.consentDecisions':
    '{size} z Hugging Face (huggingface.co), przechowywane w tej przeglądarce na tym urządzeniu. Działa tutaj: to, co czyta, nie jest nigdzie z tego powodu wysyłane. Odpowiada na zamknięte pytania agenta tylko wtedy, gdy jest pewny, a resztę zostawia modelowi czatu. Jego środowisko uruchomieniowe ({runtime}) pochodzi z tej witryny.',
  'od.deleteAskDecisions':
    'Usunąć {model} ({size}) z tego urządzenia? Decyzje na tym urządzeniu ustaną, dopóki nie pobierzesz go ponownie.',
  'self.chatModel': 'Model czatu',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Umiejętność: {name}',
  'self.connectMcp': 'Podłącz serwer MCP',
  'self.connectMcpText':
    'Dodaje serwer po adresie. Klucz lub logowanie wpisujesz samodzielnie, w aplikacji.',
  'self.connectMcpNote':
    'Podłączaj tylko serwer, któremu ufasz: jego odpowiedzi trafiają do modelu.',
  'self.serverOff': 'Wyłącz serwer MCP',
  'self.serverOffText': 'Serwer zostaje na liście; asystent nie dostaje już jego narzędzi.',
  'self.server': 'Serwer',
  'self.connectProvider': 'Otwórz formularz podłączenia dostawcy',
  'self.connectProviderText': 'Klucz wpisujesz tam samodzielnie; asystent go nie widzi.',
  'self.provider': 'Dostawca',
  'self.openSettings': 'Otwórz stronę ustawień',
  'self.openSettingsText': 'Pokazuje stronę; sama niczego nie zmienia.',
  'self.page': 'Strona',
  'self.toolsWhere':
    'Każdą zmianę widzisz, zanim zostanie wprowadzona. Ustawisz to na karcie „Serwery MCP”, w sekcji „Ustawienia aplikacji”.',
}

export default pl
