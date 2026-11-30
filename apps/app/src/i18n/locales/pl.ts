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
  'prov.local':
    'Twój własny serwer: Ollama, LM Studio, llama.cpp, vLLM. Zwykle bez klucza; jeśli działa na tym komputerze, nic nie opuszcza komputera.',
  'prov.localName': 'Serwer lokalny',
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
  'key.apiKeyOptional': 'Klucz API (opcjonalnie)',
  'key.apiKeyOptionalHint': 'Tylko jeśli serwer go wymaga. Jest wysyłany wyłącznie na ten adres.',
  'key.window': 'Okno kontekstu (tokeny)',
  'key.windowHint':
    'Podaj okno, z którym uruchomiono serwer (pomoc poniżej mówi jak). Puste: to, co podaje serwer, inaczej 4096.',
  'key.tools': 'Wywołania narzędzi',
  'key.toolsHint': 'W razie wątpliwości zostaw pierwszą: działa z każdym modelem.',
  'key.images': 'Obrazy',
  'region.international': 'Międzynarodowy',
  'region.singapore': 'Międzynarodowy (Singapur)',
  'region.china': 'Chiny',
  'region.beijing': 'Chiny (Pekin)',
  'opt.toolsPrompted': 'Przez instrukcje (dowolny model)',
  'opt.toolsNative': 'Natywne wywoływanie funkcji',
  'opt.imagesNo': 'Modele czytają tylko tekst',
  'opt.imagesYes': 'Modele czytają też obrazy',
  'local.note':
    'Aby sprawdzić adres, aplikacja prosi serwer o listę modeli. Następnie adres i klucz są zapisywane w tej przeglądarce w postaci zaszyfrowanej.',
  'local.test': 'Sprawdź połączenie',
  'local.testing': 'Sprawdzanie…',
  'local.testOk': 'Serwer pod {url} odpowiada. Modele: {count} - {models}',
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
    'Dostawca nie przyjął klucza (401). Sprawdź, czy został skopiowany w całości.',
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
  'err.localWindow': 'Okno kontekstu to liczba tokenów, od 2048 w górę.',
  'err.localNoModels':
    'Serwer odpowiada, ale nie ma żadnego modelu czatu. Najpierw pobierz lub wczytaj jakiś (na przykład ollama pull llama3.2).',
  'err.localRun':
    'Twój serwer lokalny nie odpowiedział. Sprawdź, czy nadal działa i przyjmuje tę stronę (Ustawienia → Dostawcy → Serwer lokalny).',
  'err.run':
    'Nie udało się dokończyć odpowiedzi. Spróbuj ponownie; jeśli to się powtarza, sprawdź dostawcę i jego modele w ustawieniach.',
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
  'chat.emptyLead':
    'Pytaj w dowolnym języku. Do dokładnych odpowiedzi — sum, dat, porządkowania listy — mogę uruchomić mały program.',
  'chat.try1': 'Ile dni zostało do końca roku?',
  'chat.try2': 'Posortuj tę listę i usuń duplikaty: gruszka, jabłko, figa, jabłko, kiwi, gruszka',
  'chat.try3': 'Pomóż mi napisać uprzejmą odmowę zaproszenia',
  'chat.settings': 'Ustawienia',
  'chat.provider': 'Dostawca',
  'chat.auto': 'Auto',
  'chat.autoAcross': 'Auto u wszystkich dostawców',
  'chat.autoAcrossShort': 'Auto · wszyscy',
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
  'img.off': 'Wyłączone',
  'img.model': 'Model obrazów',
  'img.auto': 'Automatycznie: {model}',
  'img.none':
    'Żaden z połączonych dostawców nie potrafi tu tworzyć obrazów. Potrafią to Google AI, OpenAI i OpenRouter.',
  'img.noModel': 'Ten klucz {provider} nie ma żadnego modelu obrazów.',
  'img.pictures': 'Gdy proszę o obraz',
  'img.picturesAsk': 'Zapytaj mnie',
  'img.picturesGenerate': 'Zawsze generuj',
  'img.picturesDraw': 'Zawsze rysuj',
  'img.picturesNote':
    '„Zapytaj mnie”: raz na czat asystent pyta, czy wygenerować obraz (zużywa to limit obrazów tego klucza), czy narysować go jako SVG.',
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
    'Żaden z Twoich dostawców nie zamienia tu mowy na tekst (Google, OpenAI i OpenRouter tak).',
  'voice.sttModel': 'Model mowy na tekst',
  'voice.sttSends':
    'Nagranie trafia do {provider} z Twoim kluczem, tylko gdy używasz mikrofonu. Nie zostaje na tym urządzeniu, chyba że wyślesz je jako wiadomość głosową.',
  'voice.sttCostOpenai':
    'OpenAI pobiera opłatę za minutę dźwięku: ok. $0.003 (gpt-4o-mini-transcribe) do $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google rozlicza dźwięk jako tokeny wejściowe modelu (ok. 25 na sekundę); darmowy klucz ma dzienny limit.',
  'voice.sttCostOpenrouter':
    'Na tym urządzeniu nagranie zamienia się w plik WAV; OpenRouter przekazuje je dostawcy wybranego modelu, którego prosi się o zapisanie tylko tego, co zostało powiedziane. Rozliczane jest jako wejście audio tego modelu, po cenach, które OpenRouter dla niego podaje.',
  'voice.dictation': 'Dyktowanie: mikrofon w polu wiadomości',
  'voice.engine': 'Rozpoznaje',
  'voice.engineProvider': '{provider}, z Twoim kluczem',
  'voice.engineBrowser': 'Własna usługa mowy przeglądarki',
  'voice.engineBrowserNote':
    'Z usługą przeglądarki Twój głos trafia do jej producenta – Google w Chrome, Apple w Safari – a nie do dostawcy, którego połączyłeś.',
  'voice.messages': 'Wiadomości głosowe',
  'voice.messagesNote':
    '{provider} zamienia wiadomość głosową na tekst, zanim asystent ją przeczyta; nagranie zostaje z Twoimi plikami.',
  'voice.readTitle': 'Czytanie na głos',
  'voice.read': 'Przycisk Posłuchaj przy każdej odpowiedzi',
  'voice.readBy': 'Czyta',
  'voice.readDevice': 'Głosy tego urządzenia (za darmo)',
  'voice.readDeviceNote':
    'Większość głosów przeglądarki jest na tym urządzeniu i działa offline; głos online (oznaczony) wysyła tekst do producenta przeglądarki.',
  'voice.online': 'online',
  'voice.readProvider': 'Głos {provider}',
  'voice.readSends':
    'Tekst odpowiedzi trafia do {provider} z Twoim kluczem za każdym razem, gdy naciśniesz Posłuchaj.',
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
  'voice.readFailed': 'Czytanie na głos nie zadziałało: {reason}',
  'voice.notTranscript':
    'Model nie odpowiedział transkrypcją tego, co zostało powiedziane: wybierz inny model mowy na tekst w Ustawienia → Głos.',
  'voice.unreadable': 'Ta przeglądarka nie mogła odczytać nagrania.',
  'voice.tooLong': 'Nagranie jest dłuższe niż 5 minut.',
  'set.title': 'Ustawienia',
  'set.back': 'Wróć do czatu',
  'set.closeConfirm': 'Zamknąć bez zapisywania? To, co wpisano w formularzu, zostanie utracone.',
  'set.language': 'Język',
  'set.languageAuto': 'Automatycznie: {language}',
  'set.providers': 'Dostawcy',
  'set.operator': 'Odpowiada w czacie',
  'set.useForChat': 'Użyj w czacie',
  'set.connected': 'Połączono',
  'set.connect': 'Połącz',
  'set.recheck': 'Sprawdź klucz',
  'set.keyOk': 'Klucz działa.',
  'set.remove': 'Usuń klucz',
  'set.removeConfirm': 'Usunąć klucz {provider} z tego urządzenia?',
  'set.models': 'Modele',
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
  'bk.part.models': 'Wybrane modele: {count}',
  'bk.part.skills': 'Umiejętności: {count}',
  'bk.part.mcp': 'Serwery MCP: {count}',
  'bk.part.memory': 'Notatki: {count}',
  'bk.part.lessons': 'Lekcje: {count}',
  'bk.part.bad': 'Ta część nie przeszła kontroli i zostaje pominięta.',
  'bk.replaceSkills': 'Zastąp moje umiejętności o tej samej nazwie: {names}',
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
  'common.cancel': 'Anuluj',
  'device.title': 'Modele na tym urządzeniu',
  'device.lead':
    'Czatuj z modelem, który działa w tej przeglądarce, na układzie graficznym urządzenia (WebGPU): pobierz go raz z Hugging Face i GitHuba, a działa także offline. Mniejszy i wolniejszy od modeli w chmurze, z krótką pamięcią rozmowy. Tylko czat - bez obrazów, wyszukiwania w sieci i głosu przez niego.',
  'device.checking': 'Sprawdzamy, co to urządzenie może uruchomić…',
  'device.noWebgpu':
    'Ta przeglądarka nie może uruchomić modelu na tym urządzeniu: nie ma WebGPU. Mają je nowe wersje Chrome i Edge oraz Safari 26. Nic nie zostało pobrane.',
  'device.noAdapter':
    'Ta przeglądarka ma WebGPU, ale żadnego układu graficznego, którego może użyć dla modelu (może być wyłączony albo układ nie jest obsługiwany). Nic nie zostało pobrane.',
  'device.memoryUnknown':
    'Ta przeglądarka nie podaje, ile pamięci ma urządzenie, więc proponowane są tylko modele, które potrzebują najwyżej {limit} pamięci graficznej.',
  'device.size': 'Pobieranie {size} · wymaga {memory} pamięci graficznej',
  'device.bits': 'wersja {bits}-bitowa',
  'device.window1k': 'krótka pamięć: 1024 tokeny',
  'device.math32': 'wersja dla układów graficznych bez 16-bitowych liczb',
  'device.noF16':
    'Nie na tym urządzeniu: jego układ graficzny nie ma 16-bitowych liczb, których wymaga ta wersja.',
  'device.tooBig': 'Za duży dla pamięci tego urządzenia.',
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
  'od.license': 'Licencja: {license}.',
  'od.heavy':
    'Duży model dla tego urządzenia: na iPhonie lub urządzeniu z małą pamięcią przeglądarka może zamknąć kartę podczas jego działania. Najpierw wypróbuj go na czymś krótkim.',
  'od.download': 'Pobierz ({size})',
  'od.start': 'Pobierz model ({size})…',
  'od.semNote':
    'Tekst zindeksowanych plików i czatów zamienia na wektory {model} na tym urządzeniu: nic nie jest do tego wysyłane i jest to bezpłatne. To, co znajdzie wyszukiwanie, nadal trafia do modelu czatu, jak przy każdym dostawcy. Za pierwszym razem to chwilę trwa.',
  'od.first': 'Najpierw pobierz model, aby to włączyć.',
  'od.sttModel': 'Model na tym urządzeniu',
  'od.sttNote':
    'Twój głos zamienia na tekst Whisper na tym urządzeniu: nagranie nie jest wysyłane i jest to bezpłatne; tekst trafia potem do modelu czatu jak wszystko, co wpisujesz. Whisper dostaje język aplikacji ({language}) i nie rozpoznaje innego: aby dyktować w innym języku, zmień język aplikacji ({where}) albo wybierz dostawcę. Whisper base jest szybszy; Whisper small myli się rzadziej (po rosyjsku mniej więcej o połowę), ale jest trzy razy większy przy pobieraniu i w pracy.',
  'od.messagesNote':
    'Wiadomość głosowa jest przechowywana jako plik twojego obszaru roboczego i transkrybowana na tym urządzeniu, zanim asystent zaplanuje odpowiedź: nagranie zostaje tutaj, jego tekst trafia do modelu czatu.',
  'od.sttMissing': 'modelu nie ma na tym urządzeniu (pobierz go w Ustawienia → Głos)',
  'od.sttFailed': 'model na tym urządzeniu nie mógł zadziałać (przeglądarce może brakować pamięci)',
  'od.sttTimeout': 'model na tym urządzeniu działał zbyt długo i został zatrzymany',
  'od.sttAbsent':
    'Rozpoznawanie mowy jest ustawione na tym urządzeniu, ale {model} tu nie ma - usunięto go, przeglądarka go wyczyściła albo to inne urządzenie. Pobierz go poniżej albo wybierz dostawcę: do tego czasu nie ma rozpoznawania mowy.',
  'od.offline': 'Działa bez sieci: model i jego środowisko uruchomieniowe są przechowywane tutaj.',
  'od.mayEvict':
    'Przeglądarka może go usunąć, gdy na urządzeniu zabraknie miejsca - a Safari, dla witryny niedodanej do ekranu początkowego, po 7 dniach bez odwiedzin. Można go pobrać ponownie.',
  'od.noSpace':
    'Za mało miejsca: przeglądarka zostawia tej witrynie {free}, a model potrzebuje {size}. Zwolnij miejsce albo wybierz dostawcę.',
  'od.deleteAskSearch':
    'Usunąć {model} ({size}) z tego urządzenia? Wyszukiwanie według znaczenia się wyłączy, a jego wektory zostaną usunięte. Możesz pobrać go ponownie i włączyć je.',
  'od.deleteAskVoice':
    'Usunąć {model} ({size}) z tego urządzenia? Rozpoznawanie mowy na tym urządzeniu ustanie, dopóki nie pobierzesz go ponownie - żaden dostawca go nie zastąpi.',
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
  'app.crashed': 'Coś poszło nie tak na tym ekranie.',
  'app.resetChat': 'Zresetuj ten czat',
  'pwa.offline':
    'Brak sieci. Aplikacja otwiera się bez niej, ale do odpowiedzi potrzebne jest połączenie z dostawcą.',
  'awr.status.idle': 'Bezczynny',
  'awr.status.initializing': 'Przygotowanie…',
  'awr.status.ready': 'Gotowy',
  'awr.status.running': 'Pracuję…',
  'awr.status.error': 'Nie udało się uruchomić',
  'awr.history': 'Czaty',
  'awr.newChat': 'Nowy czat',
  'awr.totalUsage': 'Tokeny zużyte w tej rozmowie, według rodzaju',
  'awr.showHistory': 'Pokaż czaty',
  'awr.close': 'Zamknij',
  'awr.steps': {
    one: '{count} krok',
    few: '{count} kroki',
    many: '{count} kroków',
    other: '{count} kroku',
  },
  'awr.toolCalls': {
    one: '{count} wywołanie narzędzia',
    few: '{count} wywołania narzędzi',
    many: '{count} wywołań narzędzi',
    other: '{count} wywołania narzędzi',
  },
  'awr.answerThoughts': 'Rozważania nad odpowiedzią',
  'awr.answerStopped': 'Zatrzymano.',
  'awr.stepThoughts': 'Rozważania',
  'awr.usageTitle': 'Tokeny zużyte na tę odpowiedź, według rodzaju',
  'awr.planned': 'Plan',
  'awr.replanned': 'Plan zmieniony: {reason}',
  'awr.placeholder': 'Napisz do asystenta…  ( / — polecenia )',
  'awr.placeholderBusy': 'Powiedz coś asystentowi, gdy pracuje…',
  'awr.message': 'Wiadomość',
  'awr.commands': 'Polecenia',
  'awr.commandsTitle': 'Polecenia ( / )',
  'awr.send': 'Wyślij',
  'awr.steer': 'Wyślij do asystenta',
  'awr.stop': 'Zatrzymaj',
  'awr.dismiss': 'Zamknij',
  'awr.elicitTitle': 'Pytanie od serwera MCP',
  'awr.elicitLead': 'Serwer MCP „{server}” prosi o Twoją odpowiedź',
  'awr.elicitDuring': 'podczas',
  'awr.elicitFrom': 'Od serwera „{server}”',
  'awr.elicitRequired': 'wymagane',
  'awr.elicitChoose': 'Wybierz…',
  'awr.elicitSubmit': 'Wyślij',
  'awr.elicitDecline': 'Odmów',
  'awr.elicitErr.required': 'Pole „{field}” jest wymagane.',
  'awr.elicitErr.tooShort': '„{field}” musi mieć co najmniej {limit} znaków.',
  'awr.elicitErr.tooLong': '„{field}” może mieć najwyżej {limit} znaków.',
  'awr.elicitErr.email': '„{field}” musi być adresem e-mail.',
  'awr.elicitErr.uri': '„{field}” musi być pełnym adresem, np. https://example.com.',
  'awr.elicitErr.date': '„{field}” musi być datą.',
  'awr.elicitErr.dateTime': '„{field}” musi być datą i godziną.',
  'awr.elicitErr.notNumber': '„{field}” musi być liczbą.',
  'awr.elicitErr.notInteger': '„{field}” musi być liczbą całkowitą.',
  'awr.elicitErr.belowMinimum': '„{field}” musi wynosić {limit} lub więcej.',
  'awr.elicitErr.aboveMaximum': '„{field}” musi wynosić {limit} lub mniej.',
  'awr.elicitErr.notAnOption': '„{field}” musi być jedną z opcji.',
  'awr.elicitErr.tooFew': '{field}: wybierz co najmniej {limit}.',
  'awr.elicitErr.tooMany': '{field}: wybierz najwyżej {limit}.',
  'awr.elicitFix': 'Pola do poprawy: {count}',
  'awr.elicitExpiresIn': 'Anulowane automatycznie za {time}',
  'awr.elicitExpires': 'Anulowane automatycznie, jeśli pozostanie bez odpowiedzi',
  'awr.elicitAutomatic':
    'Pytanie od serwera MCP „{server}” dostało automatyczną odpowiedź, a wywołanie jego narzędzia się nie zakończyło: {reason}.',
  'awr.elicitReason.timeout': 'nikt nie odpowiedział na czas',
  'awr.elicitReason.stopped': 'uruchomienie zostało zatrzymane',
  'awr.elicitReason.caps': 'zadano już zbyt wiele pytań',
  'awr.elicitReason.cannotShow': 'pytania nie da się tu pokazać',
  'awr.elicitReason.subagent': 'pomocnik nie może Cię pytać',
  'awr.elicitReason.invalidAnswer': 'odpowiedź nie pasowała do formularza i nie została wysłana',
  'awr.skillLead': 'Serwer „{server}” oferuje umiejętność „{skill}”',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · więcej plików: {count}',
  'awr.skillByUri': 'Nie ma jej na liście serwera: asystent poprosił o nią po adresie.',
  'awr.skillNested': 'Leży wewnątrz umiejętności „{enclosing}”: zgoda na tamtą nie objęła tej.',
  'awr.skillPreview': 'Pokaż, co przeczytałby asystent',
  'awr.skillFiles': 'Jej pliki są czytane jako tekst i nigdy nie są uruchamiane: {paths}',
  'awr.skillFilesMore':
    'Jej pliki są czytane jako tekst i nigdy nie są uruchamiane: {paths} i jeszcze {count}',
  'awr.skillNote':
    'Instrukcje napisał serwer „{server}”, nie Ty. Trafią do asystenta tylko za Twoją zgodą, a zapytamy ponownie, jeśli serwer je zmieni. Nie mogą zmienić zasad ani zgód asystenta.',
  'awr.skillAlways': 'Zawsze dla tego serwera',
  'awr.skillDeclined': 'osoba odrzuciła umiejętność',
  'awr.appFrom': 'Aplikacja z serwera „{server}”',
  'awr.appSandboxed': 'w piaskownicy',
  'awr.appSandboxedOrigin': 'w piaskownicy na własnym pochodzeniu',
  'awr.appSandboxOrigin':
    'Działa na własnym pochodzeniu, {origin}: jej pamięć jest jej własna, nigdy tej strony.',
  'awr.appSandboxFallback':
    'Nie jest na własnym pochodzeniu ({reason}), więc nie może działać w tej aplikacji.',
  'awr.appReason.config': 'adresu piaskownicy nie można użyć',
  'awr.appReason.origins': 'deklaruje zbyt wiele pochodzeń',
  'awr.appReason.noAnswer': 'strona piaskownicy nie odpowiedziała',
  'awr.appSandboxBroken':
    'Aplikacja przeładowała swoją ramkę, więc została zatrzymana. Przeładuj ją, aby zacząć od nowa.',
  'awr.appWaiting': 'czeka na Ciebie',
  'awr.appWaitingFocus': 'Przejdź do tego, na co czeka aplikacja',
  'awr.appPromptsLabel': 'Na co czeka aplikacja z serwera „{server}”',
  'awr.appTag': 'aplikacja',
  'awr.appsCount': 'Aplikacje: {count}',
  'awr.appLoading': 'Ładowanie aplikacji…',
  'awr.appFailed': 'Nie udało się pokazać aplikacji: {reason}',
  'awr.appUnavailable':
    'Serwer „{server}” nie jest połączony, więc jego aplikacji nie można pokazać.',
  'awr.appHidden': 'ukryta',
  'awr.appShow': 'Pokaż',
  'awr.appMenu': 'Menu aplikacji',
  'awr.appReload': 'Przeładuj aplikację',
  'awr.appOpenPanel': 'Otwórz w panelu',
  'awr.appTaller': 'Wyższa niż czat - ta aplikacja przewija się wewnątrz swojej ramki.',
  'awr.appHide': 'Ukryj aplikację',
  'awr.appServedBy':
    'Udostępnia ją {server} jako {uri}. Nie może czytać tego czatu, Twoich kluczy ani plików.',
  'awr.appInPanel': 'otwarta w panelu',
  'awr.appBringBack': 'Przywróć',
  'awr.appClosePanel': 'Zamknij panel',
  'awr.appPanelNote':
    'Treść z serwera „{server}”. Nie może czytać tego czatu, Twoich kluczy ani plików.',
  'awr.appFrameName': 'Aplikacja z serwera {server}',
  'awr.appRan': 'Aplikacja uruchomiła {names}',
  'awr.appRefused': 'odrzucono',
  'awr.approvalLeadApp': 'Aplikacja „{server}” chce uruchomić',
  'awr.approvalFromAppRead':
    'Prosi aplikacja, nie asystent. To narzędzie tylko czyta dane na serwerze „{server}”.',
  'awr.approvalFromAppWrite':
    'Prosi aplikacja, nie asystent. To narzędzie zmienia dane na serwerze „{server}”.',
  'awr.appLinkLead': 'Aplikacja „{server}” chce otworzyć link. Otworzyć?',
  'awr.appLinkNote':
    'Otworzy się w nowej karcie, poza tym czatem. Sprawdź nazwę witryny, zanim przejdziesz dalej.',
  'awr.appLinkOpen': 'Otwórz',
  'awr.appMessageLead': 'Aplikacja „{server}” chce wstawić wiadomość do Twojego pola wiadomości',
  'awr.appMessageNote':
    'Nic nie zostanie wysłane, dopóki sam tego nie wyślesz, i możesz ją najpierw zmienić. To tekst aplikacji, nie Twój.',
  'awr.appMessageAccept': 'Wstaw do pola wiadomości',
  'awr.appMessageDiscard': 'Odrzuć',
  'awr.model': 'Model',
  'awr.toolConsent': 'Zgoda na narzędzia',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Nigdy nie pytaj: uruchamia się każde narzędzie, asystenta i aplikacji; reguła ustawiona dla narzędzia nadal obowiązuje',
  'awr.mode.askWrites': 'Pytaj',
  'awr.mode.askWritesHint':
    'Narzędzia tylko do odczytu od razu; pytaj przed wszystkim, co uruchamia kod lub zmienia dane',
  'awr.mode.askAll': 'Pytaj zawsze',
  'awr.mode.askAllHint': 'Pytaj przed każdym wywołaniem narzędzia',
  'awr.mode.readOnly': 'Tylko odczyt',
  'awr.mode.readOnlyHint': 'Tylko narzędzia do odczytu; resztę odrzucaj bez pytania',
  'awr.timerRunning': 'Ta odpowiedź trwa już',
  'awr.timerLast': 'Ostatnia odpowiedź trwała',
  'awr.compacted': 'Rozmowa została streszczona, aby się zmieścić · {before} → {after} tokenów',
  'awr.group.commands': 'Polecenia',
  'awr.group.consent': 'Uprawnienia',
  'awr.cmd.compact': 'Streść rozmowę, aby zwolnić miejsce',
  'awr.cmd.new': 'Wyczyść tę rozmowę',
  'awr.cmd.stop': 'Zatrzymaj bieżącą odpowiedź',
  'awr.cmd.autopilot': 'Uruchamiaj każde narzędzie bez pytania',
  'awr.cmd.ask': 'Pytaj przed narzędziami, które uruchamiają kod lub zmieniają dane',
  'awr.cmd.askAll': 'Pytaj przed każdym wywołaniem narzędzia',
  'awr.cmd.readOnly': 'Tylko odczyt; odrzucaj zmiany',
  'awr.historyEmpty': 'Nie ma jeszcze zapisanych czatów.',
  'awr.deleteChat': 'Usuń czat',
  'awr.messagesCount': {
    one: '{count} wiadomość',
    few: '{count} wiadomości',
    many: '{count} wiadomości',
    other: '{count} wiadomości',
  },
  'awr.approvalLead': 'Asystent chce uruchomić',
  'awr.approve': 'Zezwól raz',
  'awr.alwaysAllow': 'Zawsze zezwalaj',
  'awr.deny': 'Odmów',
  'awr.declinedReason': 'użytkownik odmówił',
  'awr.readOnlyTool': 'tylko odczyt',
  'awr.consentWaiting': 'czeka na Twoją odpowiedź',
  'awr.consentAllowed': 'zezwolono',
  'awr.consentDenied': 'odmówiono',
  'awr.consentDeniedReason': 'odmówiono: {reason}',
  'awr.questionLead': 'Asystent pyta',
  'awr.questionSeveral': 'Wybierz jedną lub kilka, a potem Wyślij.',
  'awr.questionOther': 'Inne…',
  'awr.questionOtherLabel': 'Twoja odpowiedź',
  'awr.questionSkip': 'Pomiń',
  'awr.questionExpiresIn': 'Jeśli nie odpowiesz, asystent zdecyduje sam za {time}',
  'awr.questionRemote': 'Odpowiada się w drugiej karcie, w której pracuje asystent.',
  'awr.questionAutomatic': 'Asystent kontynuował bez Twojej odpowiedzi: {reason}.',
  'awr.questionReasonTimeout': 'nikt nie odpowiedział na czas',
  'awr.questionReasonFailed': 'nie udało się zadać pytania',
  'awr.queuedWaiting': 'czeka na następny krok asystenta',
  'awr.queuedForSessionTab': 'czeka, aż druga karta skończy',
  'awr.queuedForSessionRun': 'czeka, aż skończy się druga odpowiedź',
  'awr.queuedForOtherTab': 'czeka, aż druga karta ją odbierze',
  'awr.noteRound': 'napisano między wywołaniami narzędzi',
  'awr.noteStep': 'napisano po tym kroku',
  'awr.noteFinal': 'napisano przed odpowiedzią',
  'awr.undelivered': {
    one: 'Niedostarczone ({count} wiadomość)',
    few: 'Niedostarczone ({count} wiadomości)',
    many: 'Niedostarczone ({count} wiadomości)',
    other: 'Niedostarczone ({count} wiadomości)',
  },
  'awr.sendUndelivered': 'Wyślij teraz',
  'awr.discardUndelivered': 'Odrzuć',
  'awr.remoteRunning':
    'Asystent pracuje nad tym czatem w innej karcie: śledź go tutaj, napisz do niego albo go zatrzymaj.',
  'awr.remoteWaitingConsent': 'Czeka na Twoją odpowiedź w drugiej karcie.',
  'awr.remoteGone':
    'Karta, w której asystent pracował nad tym czatem, została zamknięta, zanim skończył.',
  'awr.sessionBusyTab': 'Czekam, aż druga karta skończy ten czat…',
  'awr.sessionBusyRun': 'Czekam, aż skończy się druga odpowiedź w tym czacie…',
  'awr.fromAnotherTab': 'z innej karty',
  'awr.failed': 'błąd',
  'awr.toolCostTitle':
    'Szacunkowa liczba tokenów w argumentach i w wyniku przeczytanym przez model oraz czas wywołania',
  'awr.tier.light': 'lekki',
  'awr.tier.standard': 'standardowy',
  'awr.tier.strong': 'mocny',
  'awr.tierReason.planned': 'Planista wybrał ten model do tego kroku',
  'awr.tierReason.default': 'Planista nie ocenił tego kroku, więc działa na modelu zrównoważonym',
  'awr.tierReason.fallback':
    'Model wskazany przez planistę nie jest ustawiony, więc krok wykonuje najbliższy',
  'awr.escalation.blocked': 'zgłosił przeszkodę',
  'awr.escalation.emptyResult': 'nie dał wyniku',
  'awr.escalation.toolArguments': 'argumenty jego wywołań narzędzi wciąż były błędne',
  'awr.escalation.outputCut': 'jego odpowiedź została ucięta',
  'awr.escalation.error': 'wywołanie modelu się nie powiodło',
  'awr.escalated': 'Przekazano mocniejszemu modelowi: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Co napisała wcześniejsza próba',
  'awr.escalations': {
    one: '{count} przekazanie',
    few: '{count} przekazania',
    many: '{count} przekazań',
    other: '{count} przekazania',
  },
  'awr.attemptTag': 'próba {n}',
  'awr.replayed': 'nie uruchomiono ponownie',
  'awr.replayedTitle':
    'To wywołanie powiodło się już we wcześniejszej próbie, więc nie uruchomiono go drugi raz: model dostał wcześniejszy wynik',
  'awr.replanFailed': 'Nie udało się zmienić planu, asystent kontynuował według niego',
  'awr.files': 'Pliki',
  'awr.showFiles': 'Pokaż pliki',
  'awr.attachments': 'Załączniki',
  'awr.dropHint': 'Upuść tu pliki, aby je załączyć',
  'awr.attach': 'Załącz pliki',
  'awr.attachTitle': 'Załącz pliki lub obrazy (możesz je też wkleić albo upuścić)',
  'awr.attachmentsOnly': '(załączniki)',
  'awr.binaryText': '{name} nie jest plikiem tekstowym, więc nie można go załączyć jako tekstu.',
  'awr.downscaledFrom': 'zmniejszono z {size}',
  'awr.convertedFrom': 'przekonwertowano z {name}',
  'awr.tooManyImages':
    '{names}: nie dodano - w jednej wiadomości mieści się najwyżej {max} obrazów.',
  'awr.messageTooLarge': '{names}: nie dodano - wiadomość przekroczyłaby {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Wklejony tekst · {count} znak',
    few: 'Wklejony tekst · {count} znaki',
    many: 'Wklejony tekst · {count} znaków',
    other: 'Wklejony tekst · {count} znaku',
  },
  'awr.dictatedText': {
    one: 'Podyktowany tekst · {count} znak',
    few: 'Podyktowany tekst · {count} znaki',
    many: 'Podyktowany tekst · {count} znaków',
    other: 'Podyktowany tekst · {count} znaku',
  },
  'awr.inputLimit': {
    one: 'Wiadomość mieści do {count} znaku',
    few: 'Wiadomość mieści do {count} znaków',
    many: 'Wiadomość mieści do {count} znaków',
    other: 'Wiadomość mieści do {count} znaku',
  },
  'awr.inputLimitReached': {
    one: 'Wiadomość jest pełna: {count} znak. Dłuższy wklejony tekst zostanie dołączony jako plik.',
    few: 'Wiadomość jest pełna: {count} znaki. Dłuższy wklejony tekst zostanie dołączony jako plik.',
    many: 'Wiadomość jest pełna: {count} znaków. Dłuższy wklejony tekst zostanie dołączony jako plik.',
    other:
      'Wiadomość jest pełna: {count} znaku. Dłuższy wklejony tekst zostanie dołączony jako plik.',
  },
  'awr.longTextRefused': {
    one: 'Tekst jest dłuższy, niż mieści wiadomość ({count} znak) - nie został wstawiony.',
    few: 'Tekst jest dłuższy, niż mieści wiadomość ({count} znaki) - nie został wstawiony.',
    many: 'Tekst jest dłuższy, niż mieści wiadomość ({count} znaków) - nie został wstawiony.',
    other: 'Tekst jest dłuższy, niż mieści wiadomość ({count} znaku) - nie został wstawiony.',
  },
  'awr.inputLimitFull': {
    one: 'Wiadomość jest pełna: {count} znak.',
    few: 'Wiadomość jest pełna: {count} znaki.',
    many: 'Wiadomość jest pełna: {count} znaków.',
    other: 'Wiadomość jest pełna: {count} znaku.',
  },
  'awr.pastedAsFile': {
    one: 'Wklejony tekst dołączono jako plik: {count} znak',
    few: 'Wklejony tekst dołączono jako plik: {count} znaki',
    many: 'Wklejony tekst dołączono jako plik: {count} znaków',
    other: 'Wklejony tekst dołączono jako plik: {count} znaku',
  },
  'awr.dictatedAsFile': {
    one: 'Podyktowany tekst dołączono jako plik: {count} znak',
    few: 'Podyktowany tekst dołączono jako plik: {count} znaki',
    many: 'Podyktowany tekst dołączono jako plik: {count} znaków',
    other: 'Podyktowany tekst dołączono jako plik: {count} znaku',
  },
  'awr.attachmentSaveFailed':
    '{names}: nie udało się zapisać na tym urządzeniu, więc wiadomość nie została wysłana. Zwolnij miejsce lub usuń plik i wyślij ponownie.',
  'awr.filesEmpty':
    'Nie ma jeszcze plików. Pojawi się tu to, co załączysz, i to, co zapisze asystent.',
  'awr.download': 'Pobierz',
  'awr.delete': 'Usuń',
  'awr.memorySaved': 'Zapamiętano',
  'awr.memoryUpdated': 'Pamięć zaktualizowana',
  'awr.memoryForgotten': 'Zapomniano',
  'awr.memoryUndo': 'Cofnij',
  'awr.memoryUndone': 'Cofnięto',
  'awr.lessonSaved': 'Nowa lekcja',
  'awr.lessonUpdated': 'Lekcja zaktualizowana',
  'awr.lessonForgotten': 'Lekcja zapomniana',
  'awr.preview': 'Podgląd',
  'awr.remove': 'Usuń {name}',
  'awr.noAttachmentsWhileBusy':
    'Nie można dodawać plików, gdy asystent pracuje. Wyślij je z następną wiadomością.',
  'awr.mediaImage': 'Obraz utworzony przez asystenta: {path}',
  'awr.mediaReferences': 'Wzór: {names}',
  'awr.mediaReferencesUnused':
    'Nie użyto – ten model obrazów nie przyjmuje obrazów wzorcowych: {names}',
  'awr.imageOpen': 'Otwórz obraz {name}',
  'awr.imagePrevious': 'Poprzedni obraz',
  'awr.imageNext': 'Następny obraz',
  'awr.imageZoom': 'Pełny rozmiar',
  'awr.imageCount': '{index} z {total}',
  'awr.filesWritten': 'Pliki zapisane w tej odpowiedzi: {count}',
  'awr.filesNamed': 'Pliki w tej odpowiedzi: {count}',
  'awr.filesCount': 'Pliki: {count}',
  'awr.showInFiles': 'Pokaż w plikach',
  'awr.kind.image': 'Obraz',
  'awr.kind.text': 'Tekst',
  'awr.kind.file': 'Plik',
  'awr.fileOpen': 'Otwórz {name}',
  'awr.fileLinkOpen': '{text} - otwórz plik {name}',
  'awr.fileDownload': 'Pobierz {name}',
  'awr.fileGone': 'nie ma go już w plikach',
  'awr.fileNoPreview': 'Tego rodzaju plik nie ma podglądu. Pobierz go, aby go otworzyć.',
  'awr.fileCut': 'Widać tylko pierwsze {chars} znaków. Pobierz plik, aby zobaczyć resztę.',
  'awr.fileShowRest': 'Pokaż resztę',
  'awr.fileShowLess': 'Pokaż mniej',
  'awr.fileRendered': 'Sformatowany',
  'awr.fileSource': 'Źródło',
  'awr.closePreview': 'Zamknij podgląd',
  'awr.fileLines': 'Wiersze: {count}',
  'awr.htmlSourceNote': 'pokazany jako tekst, nic się nie uruchamia',
  'awr.htmlFrameTitle': 'HTML napisany przez asystenta',
  'awr.htmlSandboxed': 'izolowane',
  'awr.htmlNoNetwork': 'bez sieci',
  'awr.htmlScriptsOff': 'skrypty wyłączone',
  'awr.htmlLinkedFiles': 'powiązane pliki nie są wczytywane: {names}',
  'awr.htmlTooLarge': 'Ta strona jest za duża na podgląd. Pokazano jej kod źródłowy.',
  'awr.htmlTaller': 'Zwiększ wysokość podglądu',
  'awr.htmlShorter': 'Zmniejsz wysokość podglądu',
  'awr.usageMedia': 'Utworzone obrazy: {count}',
  'awr.dictate': 'Dyktuj',
  'awr.dictateTitle': 'Dyktowanie: mów, potem popraw słowa przed wysłaniem',
  'awr.stopDictation': 'Zatrzymaj dyktowanie',
  'awr.micListening': 'Słucham — dotknij, aby zakończyć',
  'awr.listening': 'Słucham… dotknij mikrofonu ponownie, aby zakończyć',
  'awr.transcribing': 'Przepisuję…',
  'awr.micDenied':
    'Mikrofon jest zablokowany dla tej strony. Zezwól na niego w ustawieniach strony w przeglądarce (ikona obok adresu) i spróbuj ponownie.',
  'awr.micMissing': 'Na tym urządzeniu nie znaleziono mikrofonu.',
  'awr.micBusy': 'Mikrofonu używa inna aplikacja.',
  'awr.micUnsupported': 'Ta przeglądarka nie może nagrywać dźwięku na tej stronie.',
  'awr.dictationFailed': 'Dyktowanie nie zadziałało.',
  'awr.recordVoiceMessage': 'Nagraj wiadomość głosową',
  'awr.voiceMessage': 'Wiadomość głosowa',
  'awr.recording': 'Nagrywanie {elapsed}',
  'awr.recordingDone': 'Załącz nagranie',
  'awr.recordingCancel': 'Odrzuć nagranie',
  'awr.recordingLimit':
    'Nagranie osiągnęło maksymalną długość i zostało zatrzymane; jest załączone.',
  'awr.audioAttachment': 'Wiadomość głosowa {name}',
  'awr.transcriptOf': 'Transkrypcja {name}',
  'awr.transcriptNote':
    'To, co powiedziano w nagraniu, tak jak usłyszał to model mowy na tekst. Mogą być błędy.',
  'awr.readAloud': 'Posłuchaj',
  'awr.readAloudPause': 'Wstrzymaj',
  'awr.readAloudResume': 'Wznów',
  'awr.readAloudStop': 'Przestań czytać',
  'awr.readAloudLoading': 'Przygotowuję dźwięk…',
  'awr.readAloudCode': 'Tu jest blok kodu; nie jest czytany.',
  'awr.readAloudFailed': 'Nie udało się przeczytać na głos.',
}

export default pl
