import type { Catalog } from '../en.ts'

/** Magyar. Magázás (Ön). */
const hu: Catalog = {
  'onb.title': 'Az asszisztense, itt a böngészőben',
  'onb.lead':
    'Csatlakoztasson egy modellszolgáltatót a saját API-kulcsával. A kulcs titkosítva, ezen az eszközön marad, és csak ahhoz a szolgáltatóhoz kerül.',
  'onb.pick': 'Válasszon szolgáltatót',
  'onb.more': 'További szolgáltatókat később a beállításokban csatlakoztathat.',
  'prov.google': 'Gemini modellek. Van ingyenes csomag.',
  'prov.anthropic': 'Claude modellek.',
  'prov.openai': 'GPT modellek.',
  'prov.openrouter': 'Egy kulcs sok cég modelljeihez.',
  'prov.deepseek': 'DeepSeek-modellek.',
  'prov.qwen': 'Az Alibaba Cloud Qwen-modelljei.',
  'prov.kimi': 'A Moonshot AI Kimi-modelljei.',
  'prov.local':
    'A saját szervere: Ollama, LM Studio, llama.cpp, vLLM. Általában kulcs nélkül; ha ezen a számítógépen fut, semmi sem hagyja el a számítógépet.',
  'prov.localName': 'Helyi szerver',
  'prov.webllmName': 'Csevegés ezen az eszközön',
  'prov.webllm':
    'Csevegőmodell a böngészőjében, egyszer letöltve a Hugging Face-ről és a GitHubról: nincs kulcs, és amit neki ír, az eszközön marad. Csak csevegés - képek, webes keresés és hang nélkül.',
  'key.title': 'Csatlakozás: {provider}',
  'key.apiKey': 'API-kulcs',
  'key.getKey': 'Hol kaphat kulcsot',
  'key.show': 'Megjelenítés',
  'key.hide': 'Elrejtés',
  'key.connect': 'Csatlakozás',
  'key.checking': 'Ellenőrzés…',
  'key.back': 'Vissza',
  'key.note':
    'A kulcs ellenőrzéséhez az alkalmazás lekéri a szolgáltató modelllistáját. Ezután a kulcsot titkosítva tárolja ebben a böngészőben.',
  'key.required': 'Töltse ki ezt a mezőt.',
  'key.region': 'Régió',
  'key.regionHint': 'A kulcs csak abban a régióban működik, ahol létrehozták.',
  'key.baseUrl': 'Szerver címe',
  'key.baseUrlHint': 'OpenAI-kompatibilis címe. Sima http csak localhost vagy 127.0.0.1 esetén.',
  'key.apiKeyOptional': 'API-kulcs (nem kötelező)',
  'key.apiKeyOptionalHint': 'Csak ha a szerver kér egyet. Csak erre a címre kerül elküldésre.',
  'key.window': 'Kontextusablak (token)',
  'key.windowHint':
    'Adja meg azt az ablakot, amellyel a szervert elindította (az alábbi súgó megmondja, hogyan). Üresen: amit a szerver megad, különben 4096.',
  'key.tools': 'Eszközhívások',
  'key.toolsHint': 'Ha bizonytalan, hagyja az elsőt: bármely modellel működik.',
  'key.images': 'Képek',
  'region.international': 'Nemzetközi',
  'region.singapore': 'Nemzetközi (Szingapúr)',
  'region.china': 'Kína',
  'region.beijing': 'Kína (Peking)',
  'opt.toolsPrompted': 'Utasításokon át (bármely modell)',
  'opt.toolsNative': 'Natív függvényhívás',
  'opt.imagesNo': 'A modellek csak szöveget olvasnak',
  'opt.imagesYes': 'A modellek képeket is olvasnak',
  'local.note':
    'A cím ellenőrzéséhez az alkalmazás lekéri a szervertől a modellek listáját. Ezután a cím és a kulcs titkosítva kerül tárolásra ebben a böngészőben.',
  'local.test': 'Kapcsolat tesztelése',
  'local.testing': 'Tesztelés…',
  'local.testOk': 'A(z) {url} címen lévő szerver válaszol. Modellek: {count} - {models}',
  'local.help.title': 'Így indítsa el a szerverét ehhez az oldalhoz',
  'local.help.intro':
    'Az alkalmazás közvetlenül ebből az oldalból hívja a szervert: semmi sem megy át másokon. Indítsa el a szervert, engedélyezze neki ezt az oldalt ({origin}), majd adja meg fent a címét.',
  'local.help.address': 'Cím:',
  'local.help.allow': 'Engedélyezze neki ezt az oldalt:',
  'local.help.ollamaMac': 'macOS-alkalmazás: futtassa ezt, majd indítsa újra az Ollamát:',
  'local.help.ollamaLinux':
    'Linux-szolgáltatás: futtassa a systemctl edit ollama.service parancsot, adja hozzá ezt a sort a [Service] alá, majd systemctl daemon-reload, és indítsa újra az Ollamát:',
  'local.help.lmstudioApp':
    'Az alkalmazásban: Developer → Server Settings → Enable CORS. Vagy indítsa a szervert így:',
  'local.help.llamaNote':
    'Minden oldalt elfogad, kivéve ha --tools, --agent vagy MCP mellett fut; az újabb változatok a 9931-es porton figyelnek.',
  'local.help.window':
    'Adja meg azt a kontextusablakot, amelyet a szerver valóban használ (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'A Chrome, az Edge és a Firefox megkérdezheti, elérheti-e ez a webhely a hálózata eszközeit: engedélyezze.',
  'local.help.safari':
    'A Safari (Mac, iPhone, iPad) nem engedi, hogy egy webhely elérje a számítógépén futó szervert: használja a Chrome-ot, az Edge-et vagy a Firefoxot.',
  'local.help.lan':
    'A hálózat egy másik gépén futó szervert (http://192.168…) a böngészők és az alkalmazás biztonsági szabályzata is elutasítja: adjon neki https-címet.',
  'local.help.more': 'Bővebben az alkalmazás útmutatójában',
  'err.unauthorized':
    'A szolgáltató nem fogadta el a kulcsot (401). Ellenőrizze, hogy teljes egészében másolta-e.',
  'err.forbidden': 'A kulcsnak nincs ehhez hozzáférése (403). Ellenőrizze a jogosultságait.',
  'err.rateLimited':
    'A szolgáltató egyelőre elutasítja (429): túl sok kérés, vagy elfogyott a kvóta.',
  'err.noBalance':
    'A szolgáltató elutasította: a fiók egyenlege elfogyott ({status}). Töltse fel a szolgáltatónál, majd próbálja újra.',
  'err.contentFilter':
    'A szolgáltató tartalomszűrője elutasította ezt a kérést ({status}). Fogalmazza meg másképp, és próbálja újra.',
  'err.notFound': 'A szolgáltató nem ismeri ezt a címet (404).',
  'err.server': 'A szolgáltató hibával válaszolt ({status}). Próbálja újra kicsit később.',
  'err.network':
    'A szolgáltató nem érhető el. Ellenőrizze a kapcsolatot; a kérést egy böngészőbővítmény is blokkolhatja.',
  'err.offline': 'Nincs internetkapcsolat. Csatlakozzon, majd próbálja újra.',
  'err.noModels':
    'A kulcs működik, de a szolgáltatónak nincs eszközöket hívni tudó csevegőmodellje.',
  'err.badResponse': 'A szolgáltató nem úgy válaszolt, ahogy az alkalmazás várta.',
  'err.invalidCredential':
    'Néhány adat nem a szolgáltató által várt formában van. Ellenőrizze őket, és próbálja újra.',
  'err.localUnreachable':
    'A(z) {url} címen semmi sem válaszolt. Ellenőrizze, hogy a szerver ezen a címen és porton fut-e. Safariban egy webhely nem éri el a számítógépét: használja a Chrome-ot, az Edge-et vagy a Firefoxot.',
  'err.localCors':
    'A(z) {url} szerver válaszolt, de elutasította ezt az oldalt (CORS). Engedélyezze neki: {origin} - {fix} -, majd indítsa újra.',
  'err.localBlocked':
    'A böngésző nem engedi, hogy ez a webhely elérje ezt: {url}. Engedélyezze a hálózat vagy az eszköz elérését a webhely beállításaiban (a címsor mellett), majd próbálja újra.',
  'err.localUrlInvalid': 'Ez nem szervercím. Adjon meg például ilyet: http://localhost:11434/v1.',
  'err.localUrlScheme': 'Csak http:// és https:// címek használhatók.',
  'err.localUrlInsecure':
    'A sima http csak localhost vagy 127.0.0.1 esetén működik (ez a számítógép): máshol a böngészők elutasítják egy https-oldalról, és az alkalmazás biztonsági szabályzata is. Másik gépen futó szerverhez használjon https-t.',
  'err.localUrlUserinfo':
    'Ne írjon felhasználónevet vagy jelszót a címbe: a kulcsot a saját mezőjébe adja meg.',
  'err.localUrlQuery': 'A címet ? és # nélkül adja meg.',
  'err.localUrlOutside':
    'Az alkalmazás nem küldött kérést a szerver címén ({base}) kívülre: csak ez a cím kapja meg a kulcsot.',
  'err.localWindow': 'A kontextusablak tokenek száma, legalább 2048.',
  'err.localNoModels':
    'A szerver válaszol, de nincs csevegőmodellje. Előbb töltsön le vagy be egyet (például ollama pull llama3.2).',
  'err.localRun':
    'A helyi szervere nem válaszolt. Ellenőrizze, hogy még fut-e és elfogadja-e ezt az oldalt (Beállítások → Szolgáltatók → Helyi szerver).',
  'err.run':
    'A választ nem sikerült befejezni. Próbálja újra; ha ismétlődik, ellenőrizze a szolgáltatót és modelljeit a beállításokban.',
  'tiers.title': 'Modellek',
  'tiers.providerTitle': 'A(z) {provider} modelljei',
  'tiers.lead': 'Az Ön számára választva a(z) {provider} kínálatából. Bármelyik lecserélhető.',
  'tiers.leadAll':
    'Az Ön számára választva a szolgáltatói kínálatából. Minden szerephez bármelyikük bármely modellje választható.',
  'tiers.providerLead':
    'A modell, amelyet a(z) {provider} az egyes szerepekhez ad. Válassza ki valamelyik modelljét, hogy azt használja ehhez a szerephez.',
  'tiers.allRoles': 'Szerepek az összes szolgáltatóból',
  'tiers.smart': 'Okos',
  'tiers.smartHint': 'Megtervezi a munkát, és megírja a választ.',
  'tiers.medium': 'Kiegyensúlyozott',
  'tiers.mediumHint': 'Elvégzi a munka nagy részét.',
  'tiers.cheap': 'Gyors',
  'tiers.single':
    'A csevegés mindenre a(z) {model} modellt használja. Ez a három újra érvényes, ha a csevegésben az „Automatikus” lehetőséget választja.',
  'tiers.cheapHint': 'Egyszerű lépések a legalacsonyabb áron.',
  'tiers.acrossHint':
    'Minden szerepet az összes szolgáltatója közül választunk: a legerősebb modellt az „Okos”, a legjobb ár-érték arányút a „Kiegyensúlyozott”, a legolcsóbbat a „Gyors” szerephez. Minden hívás a saját szolgáltatójához megy, annak saját kulcsával.',
  'tiers.fallback':
    'Az Ön által választott {model} ({provider}) most nem érhető el, ezért ehhez a szerephez az „Automatikus” beállítás érvényes.',
  'tiers.inUse': 'Használatban',
  'tiers.inUseHere': 'Használatban',
  'tiers.inUseElsewhere': 'Használatban: {model} · {provider}',
  'tiers.auto': 'Automatikus',
  'tiers.chooseHere': 'Válasszon modellt…',
  'tiers.window': '{tokens} token kontextus',
  'tiers.count': { one: '{count} megfelelő modell', other: '{count} megfelelő modell' },
  'tiers.reused':
    'Ennek a szolgáltatónak háromnál kevesebb megfelelő modellje van, így egy modell több szerepet is betölt.',
  'tiers.updated': 'Lista: {date}',
  'tiers.refresh': 'Lista frissítése',
  'tiers.continue': 'Beszélgetés indítása',
  'unavail.message': 'A(z) {model} ({tier}) modell ezzel a kulccsal nem érhető el.',
  'unavail.noBalance': '{model} ({tier}): a(z) {provider}-fiók egyenlege elfogyott.',
  'unavail.refused': '{model} ({tier}): a(z) {provider} nem fogadta el a kulcsot.',
  'unavail.action': 'Másik modell választása',
  'reason.newest': 'a legújabb {family}',
  'reason.newestPreview': 'a legújabb {family}, előzetes verzió',
  'reason.cheapest': 'a legolcsóbb az eszközöket hívók közül',
  'reason.priciest': 'a legdrágább, így valószínűleg a legképesebb',
  'reason.middle': 'ára a másik kettő között van',
  'reason.nearest': 'a legközelebbi a maradékból',
  'reason.reused': 'ugyanaz, mint „{tier}”',
  'reason.only': 'az egyetlen megfelelő modell',
  'reason.override': 'az Ön választása',
  'reason.across': '{reason}, a szolgáltatói közül a legjobb erre a szerepre',
  'chat.emptyTitle': 'Miben segíthetek?',
  'chat.emptyLead':
    'Kérdezzen bármilyen nyelven. Pontos válaszokhoz — összegek, dátumok, egy lista rendbetétele — egy kis programot is futtathatok.',
  'chat.try1': 'Hány nap van hátra az év végéig?',
  'chat.try2':
    'Rendezd ezt a listát, és szedd ki az ismétlődéseket: körte, alma, füge, alma, kivi, körte',
  'chat.try3': 'Segíts udvariasan visszautasítani egy meghívást',
  'chat.settings': 'Beállítások',
  'chat.provider': 'Szolgáltató',
  'chat.auto': 'Automatikus',
  'chat.autoAcross': 'Automatikus, minden szolgáltatóból',
  'chat.autoAcrossShort': 'Automatikus · mind',
  'chat.allModels': 'Minden modell…',
  'files.add': 'Fájlok hozzáadása',
  'files.downloadAll': 'Összes letöltése (.zip)',
  'files.clear': 'Minden fájl törlése',
  'files.clearConfirm': 'Törli az összes fájlt erről az eszközről? Ez nem vonható vissza.',
  'files.note':
    'A fájlok ebben a böngészőben maradnak. Az asszisztens olvashatja őket, és újakat írhat.',
  'files.tooLarge': 'A(z) {name} nagyobb, mint {mb} MB, ezért nem lett hozzáadva.',
  'files.tooManyPixels': 'A(z) {name} több mint {mp} megapixeles, ezért nem lett hozzáadva.',
  'files.originalNotKept':
    'A(z) {name} nagyobb, mint {mb} MB, ezért ezen az eszközön csak a szövege maradt meg - az eredeti nem lett mentve.',
  'files.quota':
    'Ebben a böngészőben nincs több hely a(z) {name} számára. Töröljön néhány fájlt, és próbálja újra.',
  'files.failed': 'A(z) {name} mentése nem sikerült.',
  'files.zipTooLarge':
    'A fájlok együtt nagyobbak, mint {mb} MB: ez túl sok egyetlen archívumhoz ebben a böngészőben. Töltse le őket egyenként.',
  'files.zipFailed': 'Az archívumot nem sikerült létrehozni.',
  'pdf.scanSeen': 'Szkennelt · az asszisztens által látott oldalak: {shown} / {total}',
  'pdf.scanNoImages':
    'Szkennelt · ez a csevegőmodell nem olvas képeket, ezért az asszisztens nem látja',
  'pdf.mixedSeen': 'Szkennelt oldalak, amelyeket az asszisztens képként lát: {shown} / {pages}',
  'pdf.mixedNoImages': 'Szkennelt oldalak, amelyeket ez a csevegőmodell nem tud elolvasni: {pages}',
  'pdf.scanReading': 'A(z) {name} szkennelt fájl olvasása: {page}. oldal / {total}',
  'pdf.scanStop': 'Leállítás',
  'pdf.scanUnreadable': 'Ez a PDF szkennelt, és egyik oldalát sem sikerült képként beolvasni.',
  'pdf.scanProtected':
    'Ez a PDF jelszóval védett vagy korlátozott, ezért a beszkennelt oldalai itt nem olvashatók. Egy védelem nélkül mentett másolat (például PDF-be nyomtatva) olvasható.',
  'pdf.scanStopped': 'Leállítva: a(z) {name} fájlból semmi sem lett csatolva.',
  'pdf.failed':
    'Ezt a PDF-et nem sikerült elolvasni. Lehet, hogy sérült, jelszóval védett vagy túl nagy.',
  'att.noImages':
    'A csevegőmodell nem tud képeket olvasni. Válasszon másik modellt a Beállításokban, vagy írja le a képet szavakkal.',
  'att.noFiles':
    'A csevegőmodell nem tudja olvasni ezt a fájltípust. Illessze be inkább a szövegét.',
  'img.title': 'Képek',
  'img.lead':
    'Az asszisztens egy csatlakoztatott szolgáltató képmodelljével tud képeket készíteni. Minden képet az Ön kulcsával fizet ki.',
  'img.off': 'Kikapcsolva',
  'img.model': 'Képmodell',
  'img.auto': 'Automatikus: {model}',
  'img.none':
    'A csatlakoztatott szolgáltatók egyike sem tud itt képeket készíteni. A Google AI, az OpenAI és az OpenRouter tud.',
  'img.noModel': 'Ennek a(z) {provider}-kulcsnak nincs képmodellje.',
  'img.pictures': 'Ha képet kérek',
  'img.picturesAsk': 'Kérdezzen meg',
  'img.picturesGenerate': 'Mindig generáljon',
  'img.picturesDraw': 'Mindig rajzoljon',
  'img.picturesNote':
    '„Kérdezzen meg”: csevegésenként egyszer az asszisztens megkérdezi, hogy generáljon-e képet (ez ennek a kulcsnak a képkvótáját használja), vagy rajzolja meg SVG-ként.',
  'img.references':
    'Az Önről vagy valamiről, amit megmutat, készülő képhez (csatolt fotó, kép az Ön fájljai közül) az asszisztens ezt a képet a leírással együtt elküldi a(z) {provider} szolgáltatásnak, hogy az eredmény hasonlítson rá.',
  'img.noReferences':
    'Ez a képmodell csak szavakból dolgozik: csatolt fotót nem tud használni, ezért az Önről készült kép nem fog Önre hasonlítani.',
  'img.refused': 'A kép nem készült el. {reason}',
  'search.title': 'Webes keresés',
  'search.lead':
    'Az asszisztens utánanézhet a weben, ha egy kérdéshez friss tények kellenek. Az eredmények a lépése alatt jelennek meg, és a válasz hivatkozik rájuk; egy eredmény új lapon nyílik meg. Maga az alkalmazás egyetlen oldalt sem tölt le.',
  'search.on': 'Keresés a weben',
  'search.model': 'Kereső modell',
  'search.noModel': 'Ehhez a(z) {provider}-kulcshoz nincs keresni tudó modell.',
  'search.sends':
    'Egy keresés csak az asszisztens által írt keresőkifejezést küldi el a(z) {provider} részére - soha nem a beszélgetését vagy a fájljait -, az Ön {provider}-kulcsával.',
  'search.costGoogle':
    'Minden keresés egy rövid Gemini-hívás a Google Search-csel. A Google ingyenes szintje modellenként és kulcsonként napi körülbelül 20 keresést enged; egyes modelleknél és az újabb fiókoknál nincs ingyenes keresés.',
  'search.costAnthropic':
    'Az Anthropic 1000 keresésért 10 USD-t számláz. A fiók rendszergazdája kikapcsolhatja a webes keresést.',
  'search.costOpenai':
    'Az OpenAI 1000 keresésért 10 USD-t számláz érvelő modellel, 25 USD-t anélkül.',
  'search.costOpenrouter':
    'Az OpenRouter minden keresést a kreditjeiből von le (az Exa-kereséssel kb. 0,007 USD), ingyenes modellel is.',
  'search.costKimi': 'A Moonshot AI keresésenként 0,005 USD-t számláz.',
  'search.costQwen':
    'A Model Studio minden keresést kiszámláz: Szingapúrban 1000 keresésért 10 USD-t, Pekingben körülbelül 0,57 USD-t.',
  'search.tokens':
    'A kereső modell tokenjei ezen felül jönnek; ezek beleszámítanak a válasz fogyasztásába, a keresési díjak nem.',
  'search.failed':
    'A webes keresés nem futott le ({model}). {reason} A válasz nélküle folytatódott.',
  'search.quota':
    'Ennek a modellnek a keresési kvótája ezzel a kulccsal egyelőre elfogyott ({status}), vagy a kulcs csomagjában nincs ilyen.',
  'search.notOffered':
    'Ez a modell nem érhető el ehhez a kulcshoz ({status}): válasszon másik modellt a kereséshez.',
  'search.disabled':
    'A webes keresés ki van kapcsolva ennél a fióknál; a rendszergazdája bekapcsolhatja.',
  'search.action': 'A webes keresés beállításai',
  'voice.title': 'Hang',
  'voice.lead': 'Beszéljen gépelés helyett, és hallgassa meg a válaszokat.',
  'voice.stt': 'Beszédből szöveg',
  'voice.sttNone':
    'Egyik szolgáltatója sem alakítja itt a beszédet szöveggé (a Google, az OpenAI és az OpenRouter igen).',
  'voice.sttModel': 'Beszédfelismerő modell',
  'voice.sttSends':
    'A felvétel az Ön kulcsával a(z) {provider} felé megy, csak amikor a mikrofont használja. Az eszközön nem marad meg, hacsak nem hangüzenetként küldi el.',
  'voice.sttCostOpenai':
    'Az OpenAI a hang perce szerint számláz: kb. $0.003 (gpt-4o-mini-transcribe) – $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'A Google a hangot a modell bemeneti tokenjeiként számlázza (kb. 25 másodpercenként); az ingyenes kulcsnak napi korlátja van.',
  'voice.sttCostOpenrouter':
    'Ezen az eszközön a felvétel WAV-fájllá alakul; az OpenRouter továbbadja a választott modell saját szolgáltatójának, amelytől azt kéri, hogy csak az elhangzottakat írja le. A modell hangbemeneteként számlázzák, az OpenRouter által hozzá megadott áron.',
  'voice.dictation': 'Diktálás: a mikrofon az üzenetmezőben',
  'voice.engine': 'Felismeri',
  'voice.engineProvider': '{provider}, az Ön kulcsával',
  'voice.engineBrowser': 'A böngésző saját beszédszolgáltatása',
  'voice.engineBrowserNote':
    'A böngésző szolgáltatásával a hangja a böngésző gyártójához kerül – Chrome-ban a Google-hoz, Safariban az Apple-höz –, nem egy Ön által csatlakoztatott szolgáltatóhoz.',
  'voice.messages': 'Hangüzenetek',
  'voice.messagesNote':
    'A(z) {provider} szöveggé alakítja a hangüzenetet, mielőtt az asszisztens elolvassa; a felvétel a fájljai között marad.',
  'voice.readTitle': 'Felolvasás',
  'voice.read': 'Meghallgatás gomb minden válasznál',
  'voice.readBy': 'Felolvassa',
  'voice.readDevice': 'Az eszköz hangjai (ingyenes)',
  'voice.readDeviceNote':
    'A böngésző hangjainak többsége ezen az eszközön van, és offline is működik; egy online hang (jelölve) elküldi a szöveget a böngésző gyártójának.',
  'voice.online': 'online',
  'voice.readProvider': 'A(z) {provider} egyik hangja',
  'voice.readSends':
    'A válasz szövege az Ön kulcsával a(z) {provider} felé megy minden alkalommal, amikor a Meghallgatásra nyom.',
  'voice.ttsModel': 'Felolvasó modell',
  'voice.ttsCostOpenai':
    'Az OpenAI a felolvasott szöveg után számláz: kb. $0.015 percenként (gpt-4o-mini-tts), $15 millió karakterenként (tts-1).',
  'voice.ttsCostGoogle':
    'A Google a beszédet a modell kimeneti tokenjeiként számlázza; az ingyenes kulcsnak napi korlátja van.',
  'voice.voice': 'Hang',
  'voice.voiceDefault': 'a böngésző alapértelmezettje',
  'voice.noDeviceVoice':
    'Ennek a böngészőnek nincs hangja ehhez a nyelvhez: a válaszokat az alapértelmezett hangjával olvassa fel.',
  'voice.cannotRead':
    'Ez a böngésző nem tud felolvasni. Válasszon egy szolgáltatói hangot vagy másik böngészőt.',
  'voice.failed': 'A beszédfelismerés nem sikerült: {reason}',
  'voice.readFailed': 'A felolvasás nem sikerült: {reason}',
  'voice.notTranscript':
    'A modell nem az elhangzottak átiratával válaszolt: válasszon másik beszéd-szöveg modellt a Beállítások → Hang menüben.',
  'voice.unreadable': 'Ez a böngésző nem tudta beolvasni a felvételt.',
  'voice.tooLong': 'A felvétel hosszabb 5 percnél.',
  'set.title': 'Beállítások',
  'set.back': 'Vissza a csevegéshez',
  'set.closeConfirm': 'Bezárja mentés nélkül? Az űrlapba beírt adatok elvesznek.',
  'set.language': 'Nyelv',
  'set.languageAuto': 'Automatikus: {language}',
  'set.providers': 'Szolgáltatók',
  'set.operator': 'Ez válaszol a csevegésben',
  'set.useForChat': 'Használat a csevegésben',
  'set.connected': 'Csatlakoztatva',
  'set.connect': 'Csatlakozás',
  'set.recheck': 'Kulcs ellenőrzése',
  'set.keyOk': 'A kulcs működik.',
  'set.remove': 'Kulcs eltávolítása',
  'set.removeConfirm': 'Eltávolítja a(z) {provider} kulcsát erről az eszközről?',
  'set.models': 'Modellek',
  'set.data': 'Az Ön adatai',
  'set.dataText':
    'A kulcsok, a csevegések és a beállítások ebben a böngészőben maradnak. Az üzenetek csak azokhoz a szolgáltatókhoz jutnak el, amelyek modelljei a csevegésben válaszolnak, mindegyikhez a saját kulcsával.',
  'set.dataFiles':
    'Az Ön által hozzáadott és az asszisztens által írt fájlok is ebben a böngészőben tárolódnak, és minden mással együtt törlődnek.',
  'set.deleteAll': 'Minden törlése erről az eszközről',
  'set.deleteAllText':
    'Eltávolítja ebből a böngészőből a kulcsait, csevegéseit, modelllistáit és beállításait, valamint az alkalmazás offline példányát. A szolgáltatók ebből semmit sem őriznek.',
  'set.deleteAllConfirm':
    'Törli a kulcsait, csevegéseit, modelllistáit és beállításait erről az eszközről? Ez nem vonható vissza.',
  'legal.note': 'Ingyenes és nyílt forráskódú, úgy, ahogy van, garancia nélkül.',
  'legal.terms': 'Felhasználási feltételek',
  'legal.support': 'A projekt támogatása',
  'set.deleteAllGo': 'Minden törlése',
  'bk.backUpFirst': 'Előbb mentés',
  'bk.title': 'Biztonsági mentés',
  'bk.lead':
    'Egyetlen fájl a csevegéseivel, beállításaival, választott modelljeivel, készségeivel és MCP-kiszolgálóival – és ha kéri, a fájljaival és kulcsaival. Tartsa ezen a böngészőn kívül: a Fájlok appban, egy felhőtárhelyen vagy egy számítógépen.',
  'bk.ios':
    'iPhone-on és iPaden az alkalmazás minden főképernyős példányának saját kulcsai, csevegései és fájljai vannak: az újra hozzáadott példány üresen indul, egy példány eltávolítása pedig törli, amit tartalmaz. Új példányra váltáshoz készítsen mentést a régiben, és állítsa vissza az újban.',
  'bk.last': 'Utolsó mentés: {date}',
  'bk.never': 'Utolsó mentés: még nem volt',
  'bk.backUp': 'Mentés',
  'bk.restore': 'Visszaállítás mentésből',
  'bk.start': 'Az alkalmazás egy másik példányáról érkezik? Állítsa vissza itt annak mentését.',
  'bk.includeFiles': 'Fájlokkal együtt',
  'bk.filesCount': 'Fájlok: {count}, {size}',
  'bk.passphraseTitle': 'Kulcsok (nem kötelező)',
  'bk.passphrase': 'Jelmondat',
  'bk.passphraseAgain': 'Jelmondat még egyszer',
  'bk.passphraseHint':
    'Legalább {min} karakter. Néhány egymáshoz nem kapcsolódó szót könnyű megjegyezni és nehéz kitalálni.',
  'bk.strength.weak': 'Erősség: gyenge',
  'bk.strength.fair': 'Erősség: közepes',
  'bk.strength.strong': 'Erősség: erős',
  'bk.noKeys':
    'Jelmondat nélkül a kulcsok nincsenek ebben a mentésben – visszaállítás után újra meg kell adnia őket.',
  'bk.withKeys':
    'A kulcsai és az MCP-fejlécek értékei bekerülnek a mentésbe, ezzel a jelmondattal titkosítva. Nélküle senki sem tudja elolvasni őket, ez az alkalmazás sem. A jelmondatot a fájltól külön tárolja.',
  'bk.oauthNote':
    'Az MCP-kiszolgálókra való bejelentkezések soha nincsenek a mentésben: visszaállítás után jelentkezzen be újra.',
  'bk.download': 'Mentés letöltése',
  'bk.saved': 'Mentve ezen a néven: {name}. Tartsa ezen a böngészőn kívül.',
  'bk.err.short': 'A jelmondat rövidebb {min} karakternél.',
  'bk.err.mismatch': 'A két jelmondat nem egyezik.',
  'bk.err.files':
    'A fájljai együtt több mint {mb} MB-osak: ez túl sok egy mentéshez. Vegye ki a pipát a „Fájlokkal együtt” elől, vagy előbb töröljön néhány fájlt.',
  'bk.err.failed': 'A mentés nem készült el. Semmi sem lett elmentve.',
  'bk.restoreLead':
    'Válasszon egy ezzel az alkalmazással készült mentésfájlt. Semmi sem íródik be, amíg nem látta, mi van benne.',
  'bk.choose': 'Mentésfájl kiválasztása',
  'bk.made': 'Készült: {date}.',
  'bk.part.chats': 'Csevegések: {count}',
  'bk.part.settings': 'Beállítások (az önéi lecserélődnek)',
  'bk.part.models': 'Választott modellek: {count}',
  'bk.part.skills': 'Készségek: {count}',
  'bk.part.mcp': 'MCP-kiszolgálók: {count}',
  'bk.part.memory': 'Jegyzetek: {count}',
  'bk.part.lessons': 'Leckék: {count}',
  'bk.part.bad': 'Ez a rész nem ment át az ellenőrzésen, ezért kimarad.',
  'bk.replaceSkills': 'Az azonos nevű készségeim cseréje: {names}',
  'bk.merge':
    'A csevegések és a fájlok az önéi mellé kerülnek, és semmi sem íródik felül. Az a csevegés, amely mindkét helyen megvan, az újabb változatában marad.',
  'bk.keysInside': 'A kulcsok ebben a mentésben vannak, jelmondattal védve.',
  'bk.keysOutside': 'A kulcsok nincsenek ebben a mentésben – újra meg kell adnia őket.',
  'bk.keysPassphrase': 'A mentés jelmondata',
  'bk.restoreNow': 'Visszaállítás',
  'bk.restoreNoKeys': 'Visszaállítás kulcsok nélkül',
  'bk.err.notBackup': 'Ez a fájl nem ennek az alkalmazásnak a mentése.',
  'bk.err.damaged':
    'Ez a mentés sérült vagy módosították, ezért nem olvasható. Semmi sem lett visszaállítva.',
  'bk.err.tooLarge': 'Ez a fájl nagyobb, mint amekkora ennek az alkalmazásnak egy mentése lehet.',
  'bk.err.newer':
    'Ezt a mentést az alkalmazás egy újabb verziója készítette. Töltse újra az alkalmazást a frissítéshez, majd próbálja újra.',
  'bk.err.needPassphrase': 'Adja meg a mentés jelmondatát, vagy állítsa vissza kulcsok nélkül.',
  'bk.err.passphrase':
    'Ez a jelmondat nem nyitja meg ennek a mentésnek a kulcsait. Semmi sem lett visszaállítva.',
  'bk.err.write':
    'ezt a részt nem sikerült beírni (megtelt a tárhely?), és semmi sem maradt meg belőle.',
  'bk.done': 'Visszaállítva. Indítsa újra az alkalmazást, hogy mindent lásson.',
  'bk.res.chats':
    'Csevegések: hozzáadva {added}, frissítve {updated}, változatlanul hagyva {kept}.',
  'bk.res.files':
    'Fájlok: hozzáadva {added} (ebből {renamed} egy azonos nevű fájl mellé), már megvolt {same}.',
  'bk.res.skills': 'Készségek: hozzáadva {added}, lecserélve {replaced}, az önéi megtartva {kept}.',
  'bk.res.mcp': 'MCP-kiszolgálók: hozzáadva {added}, már megvolt {kept}.',
  'bk.res.mcpAllow':
    'A visszaállított MCP-kiszolgálók egyes eszközeiknél visszahozzák a „Mindig engedélyez” beállítást ({count}). Ellenőrizze őket itt: Beállítások, MCP-kiszolgálók.',
  'bk.res.memory': 'Jegyzetek: {added} hozzáadva, {kept} már itt volt.',
  'bk.res.memoryFull': 'A jegyzetek megteltek: {count} kimaradt.',
  'bk.res.lessons': 'Leckék: {added} hozzáadva, {kept} már itt volt.',
  'bk.res.lessonsFull': 'A leckék megteltek: {count} kimaradt.',
  'bk.res.models': 'Választott modellek: visszaállítva.',
  'bk.res.settings': 'Beállítások: visszaállítva.',
  'bk.res.keys':
    'Kulcsok: visszaállítva {added}, megtartva {kept} (ennek az eszköznek sajátja van).',
  'bk.res.noKeys':
    'Egy kulcs sem lett visszaállítva: adja meg őket újra a Beállítások, Szolgáltatók részben.',
  'bk.res.signIn':
    'Bejelentkezést kérő MCP-kiszolgálók: jelentkezzen be újra a Beállítások, MCP-kiszolgálók részben.',
  'bk.res.noHeaders':
    'Azok az MCP-kiszolgálók, amelyek fejlécértékei nem voltak a mentésben, nem tudnak csatlakozni: távolítsa el őket, és adja hozzá újra az értékekkel.',
  'bk.restart': 'Alkalmazás újraindítása',
  // ── skills and MCP servers ──
  'set.tabApp': 'Alkalmazás és adatok',
  'common.cancel': 'Mégse',
  'device.title': 'Modellek ezen az eszközön',
  'device.lead':
    'Csevegjen egy modellel, amely ebben a böngészőben fut az eszköz grafikus chipjén (WebGPU): töltse le egyszer a Hugging Face-ről és a GitHubról, és kapcsolat nélkül is működik. Kisebb és lassabb a felhős modelleknél, rövid emlékezettel a csevegésről. Csak csevegés - képek, webes keresés és hang nélkül.',
  'device.checking': 'Ellenőrizzük, mit tud futtatni ez az eszköz…',
  'device.noWebgpu':
    'Ez a böngésző nem tud modellt futtatni ezen az eszközön: nincs benne WebGPU. Az újabb Chrome és Edge, valamint a Safari 26 tartalmazza. Semmi sem töltődött le.',
  'device.noAdapter':
    'Ebben a böngészőben van WebGPU, de nincs olyan grafikus chip, amelyet modellhez használhatna (talán ki van kapcsolva, vagy a chip nem támogatott). Semmi sem töltődött le.',
  'device.memoryUnknown':
    'Ez a böngésző nem árulja el, mennyi memóriája van az eszköznek, ezért csak a legfeljebb {limit} grafikus memóriát igénylő modellek érhetők el.',
  'device.size': 'Letöltés: {size} · {memory} grafikus memória kell hozzá',
  'device.bits': '{bits} bites változat',
  'device.window1k': 'rövid memória: 1024 token',
  'device.math32': 'a 16 bites számokat nem ismerő grafikus chipek változata',
  'device.noF16':
    'Ezen az eszközön nem: a grafikus chipje nem ismeri a 16 bites számokat, amelyek ehhez a változathoz kellenek.',
  'device.tooBig': 'Túl nagy ennek az eszköznek a memóriájához.',
  'device.unknownRow':
    'Itt nem érhető el: a böngésző nem árulja el, van-e hozzá elég memóriája az eszköznek.',
  'device.showAll': 'Az összes modell',
  'device.download': 'Letöltés',
  'device.resume': 'Letöltés folytatása',
  'device.downloaded': 'Az eszközön',
  'device.partial': 'Részben letöltve',
  'device.progress': 'Letöltés és indítás: {percent}%',
  'device.stop': 'Letöltés leállítása',
  'device.stopped':
    'Leállítva. A letöltött rész az eszközön marad: a folytatás csak a maradékot tölti le.',
  'device.failed': 'A modellt nem sikerült elindítani ezen az eszközön.',
  'device.failedNetwork':
    'A letöltés megszakadt (a kapcsolat vagy a szerver). A letöltött rész megmarad: a folytatás csak a maradékot tölti le.',
  'device.failedGpu':
    'Az eszköz grafikus chipje nem tudta futtatni a modellt (kevés a memória, vagy nem támogatott). Próbáljon kisebbet.',
  'device.ready': 'A(z) {model} kész: ezen az eszközön válaszol.',
  'device.kept': 'Ez a böngésző megtartja a modellt, amíg nem törli.',
  'device.mayEvict':
    'A böngésző nem ígérte meg, hogy megtartja: ha az eszközön elfogy a hely, törölheti a modellt - akkor töltse le itt újra.',
  'device.continue': 'Tovább',
  'device.delete': 'Modell törlése',
  'device.deleteConfirm':
    'Törli a(z) {model} modellt erről az eszközről? Az újbóli letöltés mindent újra letölt.',
  'device.consentTitle': 'Letölti: {model}?',
  'device.consentText':
    'Körülbelül {size} töltődik le innen: {hosts} (a modell fájljai és könyvtára), és ezen az eszközön, ebben a böngészőben marad - forgalomkorlátos kapcsolaton ez adatot fogyaszt. Ezután ez a modell az eszközön válaszol: amit neki ír, sehová sem jut el. Az alkalmazás továbbra is elküldi, amit bekapcsolt - más szolgáltatók modelljeit, az MCP-szervereit, a webes keresést. A modellt itt bármikor törölheti.',
  'device.consentRuntime':
    'Az alkalmazás a csevegőmotorját is ezen az eszközön tartja ({size}), hogy a modell az alkalmazás frissítése után is működjön hálózat nélkül. Az utolsó modellel együtt törlődik.',
  'device.consentLicence': 'A letöltéssel elfogadja a modell licencét:',
  'device.licenceLabel': 'A licence:',
  'device.nonCommercial':
    'Kereskedelmi célra nem használható: a licence csak kutatást és értékelést enged.',
  'device.commercialLimited':
    'Kereskedelmi célra csak 10 millió dollár éves árbevétel alatti szervezetek használhatják (a licence szerint).',
  'device.licenceOnCard': 'olvassa el a modell adatlapján',
  'device.consentOk': '{size} letöltése',
  'device.remove': 'Eltávolítás a modellekkel együtt',
  'device.removeConfirm':
    'Eltávolítja a „Csevegés ezen az eszközön” lehetőséget, és törli az összes ide letöltött modellt?',
  'mem.title': 'Memória',
  'mem.lead':
    'Az asszisztens saját memóriája, ezen az eszközön tárolva. Az asszisztens maga írja: jegyzeteket arról, ami egy későbbi csevegésben segít – a projektjeid, a meghozott döntések, amit szívesebben választasz –, és leckéket arról, hogyan mennek itt a dolgok. A jegyzetek minden kéréssel a válaszoló modellhez kerülnek; egy lecke csak akkor, ha az asszisztens kiválasztja (addig csak a neve és hogy mikor érvényes). Minden változás megjelenik a csevegésben „Visszavonás” gombbal, és itt bármit kijavíthatsz vagy törölhetsz.',
  'mem.on': 'Emlékezzen csevegésről csevegésre',
  'mem.off':
    'Ki: az asszisztens nem olvassa a jegyzeteit és leckéit, és nem ír újakat. Ami meg van őrizve, megmarad, amíg nem törlöd.',
  'mem.notesTitle': 'Mire emlékszik az asszisztens',
  'mem.notesLead':
    'Jegyzetek, amelyeket a csevegéseidben készített: a projektjeid, döntések, preferenciák. Minden kéréssel a modellhez kerülnek.',
  'mem.addOpen': 'Kérd meg az asszisztenst, hogy jegyezzen meg valamit',
  'mem.addLabel': 'Mit jegyezzen meg?',
  'mem.add': 'Hozzáadás',
  'mem.addHint':
    'Egy rövid jegyzet, például „Metrikus mértékegységeket használok” vagy „A kertprojektnek májusra kész kell lennie”. Legfeljebb {max} karakter.',
  'mem.count': 'Jegyzetek: {count} / {max}',
  'mem.none':
    'Még nincs jegyzet. Az asszisztens akkor ír egyet, ha valami egy későbbi csevegésben segít.',
  'mem.byYou': 'Te mondtad · {date}',
  'mem.byAssistant': 'Az asszisztens jegyezte fel · {date}',
  'mem.edit': 'Szerkesztés',
  'mem.editLabel': 'A jegyzet',
  'mem.save': 'Mentés',
  'mem.lessonsTitle': 'Mit tanult',
  'mem.lessonsLead':
    'Leckék, amelyeket magának írt le: hogyan kell itt egy bizonyos fajta feladatot elvégezni, mi vált be. A modell minden lecke nevét látja és azt, hogy mikor érvényes; az asszisztens akkor olvas el egy leckét, amikor kiválasztja.',
  'mem.lessonsCount': 'Leckék: {count} / {max}',
  'mem.lessonsNone':
    'Még nincs lecke. Az asszisztens akkor ír le egyet, ha rájön, hogyan kell valamit csinálni.',
  'mem.lessonBy': 'Az asszisztens írta le · {date}',
  'mem.lessonRevised': 'Átírva, {revision}. változat · {date}',
  'mem.lessonFrom': 'Források: {sources}',
  'mem.forgetAll': 'Minden elfelejtése',
  'mem.forgetAllConfirm':
    'Az asszisztens elfelejtse az összes jegyzetét és leckéjét? Ez nem vonható vissza.',
  'mem.data':
    'A jegyzetek és a leckék adatként részei a biztonsági mentésnek, mint a csevegéseid: nincsenek jelmondat alatt. A „Minden törlése erről az eszközről” azokat is törli.',
  'mem.err.empty': 'Előbb írd be a jegyzetet.',
  'mem.err.long': 'Egy jegyzet legfeljebb {max} karakter lehet. Bontsd rövidebbekre.',
  'mem.err.secret': 'Ez jelszónak vagy kulcsnak tűnik. A memória ilyet soha nem őriz meg.',
  'mem.err.card': 'Ez kártyaszámnak tűnik. A memória ilyet soha nem őriz meg.',
  'mem.err.duplicate': 'Erre már emlékszik.',
  'mem.err.full': 'A jegyzetek megteltek. Törölj egyet, hogy legyen hely.',
  'mem.err.missing': 'Ez a jegyzet már nincs a memóriában.',
  'mem.err.failed': 'Nem sikerült menteni. Próbáld újra.',
  'mem.err.lessonsFull': 'A leckék megteltek. Törölj egyet, hogy legyen hely.',
  'mem.err.lessonChanged': 'Ez a lecke azóta megváltozott: semmi sem lett visszavonva.',
  'ks.title': 'A memória indexe: a fájljaid és a csevegéseid',
  'ks.lead':
    'Az asszisztens megtalálja, amit keresel, a munkaterületed szöveges fájljaiban (jegyzetek, Markdown, CSV, JSON, HTML), a csatolt PDF-ek szövegében és a korábbi csevegéseidben, akkor is, ha nem mondod meg, hol van. Az index, amelyben keres, csak ezen az eszközön van, és semmibe sem kerül: a válaszoló modellhez csak az jut el, amit a keresés talál, mint a beszélgetés többi része. A {max} MB-nál nagyobb fájlok kimaradnak.',
  'ks.scans':
    'A szkennelt PDF-ben nincs szöveg, ezért nem szerepel ebben a keresésben: az asszisztens képként olvassa az oldalait abban a csevegésben, amelyhez csatolta.',
  'ks.on': 'Keress a fájljaimban és a csevegéseimben',
  'ks.off':
    'Ki: az asszisztens nem kereshet a fájljaidban és a csevegéseidben, az index pedig törlődik erről az eszközről. Kapcsold be, és újra elkészül.',
  'ks.semTitle': 'Keresés jelentés szerint',
  'ks.semLead':
    'Azt is megtalálja, amire gondol, nem csak a beírt szavakat: „a vízszerelő számlája” megtalálhat egy jegyzetet a „csőjavítás kifizetéséről”. Olyan csatlakoztatott szolgáltató kell hozzá, amely embeddingeket készít, vagy egy erre az eszközre letöltött modell, és ki van kapcsolva, amíg be nem kapcsolja.',
  'ks.semOn': 'Keresés jelentés szerint',
  'ks.semNoProvider':
    'Egyik csatlakoztatott szolgáltató sem készít itt embeddingeket (a Google, az OpenAI, az OpenRouter és a Qwen igen). Csatlakoztasson egyet közülük a bekapcsoláshoz; a szavas keresés ugyanúgy működik.',
  'ks.semModel': 'Embedding-modell',
  'ks.semNoModel': 'A(z) {provider} ehhez a kulcshoz nem kínál embedding-modellt.',
  'ks.semNoAuto':
    'Itt a(z) {provider} egyik modellje sem választódik ki automatikusan (csak egy fizetős, sok nyelvre készült, egy hosszú részt is befogadó modell lenne az): válasszon egyet a bekapcsoláshoz.',
  'ks.semUnread':
    'A(z) {provider} embedding-modelljeit most nem sikerült beolvasni: semmi sem megy el, amíg be nem olvasódnak. A szavas keresés ugyanúgy működik.',
  'ks.semOffProvider':
    'A jelentés szerinti keresés magától kikapcsolt: a(z) {provider}, amely a vektorokat készítette, már nincs csatlakoztatva, vagy már nem tudja elkészíteni őket. Semmi sem ment más szolgáltatóhoz, a vektorok pedig törlődtek. Kapcsolja be újra, hogy kiválassza, ki készítse őket.',
  'ks.semOffModel':
    'A jelentés szerinti keresés magától kikapcsolt: a(z) {model} már nincs a(z) {provider} modelljeinek listáján. Semmi sem ment más modellhez, a vektorok pedig törlődtek. Kapcsolja be újra, hogy modellt válasszon.',
  'ks.semOffUnsaved':
    'A jelentés szerinti keresés magától kikapcsolt: nem volt elmentve szolgáltató, amely a vektorokat készíti. Semmi sem ment más szolgáltatóhoz, a vektorok pedig törlődtek. Kapcsolja be újra, hogy kiválassza, ki készítse őket.',
  'ks.semOffDevice':
    'A jelentés szerinti keresés magától kikapcsolt: a modellje nincs ezen az eszközön - törölték, a böngésző eltávolította, vagy ez egy másik eszköz (a biztonsági mentés nem viszi magával). Semmi nem ment el szolgáltatóhoz, és a vektorok törlődtek. Töltsd le újra a modellt a bekapcsoláshoz.',
  'od.title': 'Ezen az eszközön',
  'od.unsupported': 'Ez a böngésző nem tud modelleket futtatni az eszközön.',
  'od.tooBig':
    'Ez a modell túl nagy ehhez az eszközhöz: a böngésző futás közben bezárná a lapot. Válasszon kisebbet vagy egy szolgáltatót.',
  'od.downloading': 'Letöltés: {loaded} / {total}',
  'od.stop': 'Leállítás',
  'od.ready': 'Letöltve: {size} ezen az eszközön.',
  'od.delete': 'A letöltött modell törlése',
  'od.stopped':
    'Leállítva. A teljesen megérkezett fájlok megmaradnak: az újabb letöltés onnan folytatja.',
  'od.failed': 'A letöltés nem fejeződött be. Semmi sérült nem marad meg - próbálja újra.',
  'od.consentAsk': 'Letölti a(z) {model} modellt erre az eszközre?',
  'od.consentWhat':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut: a felvételeid és a fájljaid és csevegéseid szövege nem megy el sehová miatta. Amit készít, úgy halad tovább, mint bármi, amit írsz: az átirat az üzenetedbe, a keresés által talált részletek a csevegés modelljéhez. A futtatókörnyezete ({runtime}) erről a webhelyről jön.',
  'od.license': 'Licenc: {license}.',
  'od.heavy':
    'Nagy modell ehhez az eszközhöz: iPhone-on vagy kevés memóriájú eszközön a böngésző futás közben bezárhatja a lapot. Először valami röviddel próbálja ki.',
  'od.download': 'Letöltés ({size})',
  'od.start': 'A modell letöltése ({size})…',
  'od.semNote':
    'Az indexelt fájlok és csevegések szövegét a {model} alakítja vektorokká ezen az eszközön: ehhez semmi nem megy el, és ingyenes. Amit a keresés talál, továbbra is a csevegés modelljéhez kerül, mint bármely szolgáltatónál. Először eltart egy ideig.',
  'od.first': 'A bekapcsoláshoz előbb töltse le a modellt.',
  'od.sttModel': 'Modell ezen az eszközön',
  'od.sttNote':
    'A hangodat a Whisper alakítja szöveggé ezen az eszközön: a felvétel nem megy el, és ingyenes; a szöveg ezután a csevegés modelljéhez kerül, mint bármi, amit begépelsz. A Whisper az alkalmazás nyelvét kapja meg ({language}), és mást nem ismer fel: ha más nyelven diktálnál, válts nyelvet az alkalmazásban ({where}), vagy válassz szolgáltatót. A Whisper base gyorsabb; a Whisper small kevesebbet hibázik (oroszul nagyjából feleannyit), de háromszor nagyobb letöltésben és munkában.',
  'od.messagesNote':
    'A hangüzenet a munkaterületed fájljaként tárolódik, és ezen az eszközön íródik át, mielőtt az asszisztens megtervezi a válaszát: a felvétel itt marad, a szövege a csevegés modelljéhez kerül.',
  'od.sttMissing': 'a modell nincs ezen az eszközön (töltse le a Beállítások → Hang részben)',
  'od.sttFailed':
    'az eszközön lévő modell nem tudott futni (lehet, hogy a böngészőnek kevés a memóriája)',
  'od.sttTimeout': 'az eszközön futó modell túl sokáig dolgozott, és le lett állítva',
  'od.sttAbsent':
    'A beszédfelismerés erre az eszközre van állítva, de a(z) {model} nincs itt - törölték, a böngésző eltávolította, vagy ez egy másik eszköz. Töltsd le lent, vagy válassz szolgáltatót: addig nincs beszédfelismerés.',
  'od.offline': 'Hálózat nélkül is működik: a modell és a futtatókörnyezete itt van tárolva.',
  'od.mayEvict':
    'A böngésző eltávolíthatja, ha az eszközön kevés a hely - a Safari pedig a Főképernyőhöz nem adott webhelynél 7 nap látogatás nélkül. Újra letölthető.',
  'od.noSpace':
    'Nincs elég hely: a böngésző {free} helyet hagy ennek a webhelynek, a modellnek pedig {size} kell. Szabadíts fel helyet, vagy válassz szolgáltatót.',
  'od.deleteAskSearch':
    'Törlöd a(z) {model} modellt ({size}) erről az eszközről? A jelentés szerinti keresés kikapcsol, és a vektorai törlődnek. Újra letöltheted és bekapcsolhatod.',
  'od.deleteAskVoice':
    'Törlöd a(z) {model} modellt ({size}) erről az eszközről? A beszédfelismerés ezen az eszközön leáll, amíg újra le nem töltöd - egy szolgáltató sem veszi át.',
  'od.errMissing':
    'A hangüzenetet nem sikerült átírni: a modell nincs ezen az eszközön (töltsd le a Beállítások → Hang részben).',
  'od.errTimeout':
    'A hangüzenetet nem sikerült átírni: az eszközön futó modell túl sokáig dolgozott, és le lett állítva.',
  'od.errFailed':
    'A hangüzenetet nem sikerült átírni: az eszközön lévő modell nem tudott futni (lehet, hogy a böngészőnek kevés a memóriája).',
  'ks.semSends':
    'Bekapcsolva az indexelt fájlok és csevegések szövege az Ön kulcsával a(z) {provider} szolgáltatóhoz ({model}) kerül, egyszerre néhány rész, és vektorokká alakul - a jelentést kifejező számsorokká. Minden keresés a kérdését is elküldi. A vektorok ezen az eszközön maradnak; a biztonsági mentés nem tartalmazza őket (a szövegből újra elkészülnek). A kikapcsolás törli őket.',
  'ks.semSwitchAsk':
    'Átvált erre: {provider} ({model})? A teljes index szövegét újra elküldjük oda az Ön kulcsával, az eddig készült vektorokat pedig töröljük.',
  'ks.semSwitch': 'Váltás és újraküldés',
  'ks.semCost':
    'Az index jelenlegi tartalmának elküldése: kb. {tokens} token, kb. {cost} a szolgáltató listaárán.',
  'ks.semCostUnknown': 'Az index jelenlegi tartalmának elküldése: kb. {tokens} token.',
  'ks.semProgress': 'Az index vektorral rendelkező részei: {embedded} / {chunks}.',
  'ks.semStarting': 'Akkor indul, amikor nyitva van egy csevegés.',
  'ks.semBuilding': 'Vektorok készülnek, egyszerre néhány rész…',
  'ks.semWaiting': 'Elérte a szolgáltató percenkénti korlátját: egy perc múlva újrapróbálja.',
  'ks.semDone': 'Kész: a teljes indexben jelentés szerint is keres.',
  'ks.semPaused':
    'Leállítva: semmi sem megy el, amíg nem folytatja (vagy újra meg nem nyitja az alkalmazást).',
  'ks.semFull': 'Elérte a(z) {max} vektoros korlátot: az index többi részében csak szavakra keres.',
  'ks.semFailed': 'Leállítva: {reason} A szavas keresés ugyanúgy működik.',
  'ks.semFail.refused': 'a szolgáltató elutasította a kulcsot.',
  'ks.semFail.quota': 'elfogyott a szolgáltató kvótája.',
  'ks.semFail.noBalance': 'a fiókon nincs több egyenleg.',
  'ks.semFail.notOffered': 'ez a modell nem érhető el ehhez a kulcshoz.',
  'ks.semFail.network': 'a szolgáltató nem válaszolt.',
  'ks.semFail.unusable':
    'a modell olyan vektorokat küldött, amelyeket nem lehet megtartani (más méretűek, mint a kért vagy a már tárolt méret): válasszon másik embedding-modellt.',
  'ks.semFail.failed': 'a szolgáltató válaszát nem lehetett használni.',
  'ks.semFail.deviceMissing': 'a modell már nincs ezen az eszközön.',
  'ks.semFail.deviceFailed':
    'az eszközön lévő modell nem tudott futni (lehet, hogy a böngészőnek kevés a memóriája).',
  'ks.semQueryFailed':
    'Az utolsó keresés nem tudta használni a jelentést, ezért csak szavakra keresett.',
  'ks.semSent': 'Erről az oldalról eddig elküldve: {tokens} token.',
  'ks.semSentAbout': 'Erről az oldalról eddig elküldve: kb. {tokens} token.',
  'ks.semStop': 'Leállítás',
  'ks.semResume': 'Folytatás',
  'ks.semRetry': 'Újra',
  'sk.title': 'Készségek',
  'sk.lead':
    'A készség utasítások készlete egy feladattípushoz. Az asszisztens minden készség leírását látja, a többit csak akkor olvassa el, ha egy feladathoz szükség van rá.',
  'sk.dataNote':
    'Egy készségben minden szöveg. Az alkalmazás semmit sem futtat belőle: az asszisztens elolvashatja a fájljait, kódot pedig csak a saját homokozójában futtat, miután megkérdezte Önt. Az Ön által hozzáadott készségért Ön felel.',
  'sk.builtin': 'Beépített',
  'sk.yours': 'Az Ön készségei',
  'sk.none': 'Még nem adott hozzá készséget.',
  'sk.add': 'Készség hozzáadása',
  'sk.addHint':
    'Egy Markdown-fájl (.md), vagy egy .zip, illetve .skill archívum egy vagy több készségmappával (mindegyikben SKILL.md).',
  'sk.use': 'A(z) {name} készség használata',
  'sk.view': 'Megtekintés',
  'sk.delete': 'Törlés',
  'sk.deleteConfirm': 'Törli a(z) {name} készséget erről az eszközről?',
  'sk.files': 'Fájlok: {count}',
  'sk.skipped': 'Kihagyva (nem szöveg): {count}',
  'sk.reviewTitle': 'Hozzáadás a készségeihez',
  'sk.name': 'Név',
  'sk.description': 'Mikor használandó',
  'sk.save': 'Hozzáadás',
  'sk.replace': 'A már meglévő, ilyen nevű készség cseréje',
  'sk.err.type': 'Válasszon egy .md, .zip vagy .skill fájlt.',
  'sk.err.archive': 'Ez a fájl nem ZIP-archívum, vagy sérült.',
  'sk.err.big':
    'Az archívum túl nagy: túl sok fájl, túl sok bájt, vagy a méreténél sokkal nagyobbra csomagolódik ki.',
  'sk.err.entry':
    'Az archívumban olyan bejegyzés van, amely nem használható: az archívumon kívülre mutató útvonal, hivatkozás vagy kétszer ugyanaz a név.',
  'sk.err.encrypted': 'Az archívumot jelszó védi. Távolítsa el a jelszót, és próbálja újra.',
  'sk.err.method':
    'Az archívum olyan tömörítést használ, amelyet az alkalmazás nem tud olvasni. Mentse szabványos ZIP-ként.',
  'sk.err.noSkill': 'Az archívumban nem található SKILL.md.',
  'sk.err.frontmatter':
    'A SKILL.md-nek szövegnek kell lennie, amely --- sorok között névvel és leírással kezdődik.',
  'sk.err.name':
    'A név latin kisbetűkből, számjegyekből és egyes kötőjelekből áll, legfeljebb 64 karakter.',
  'sk.err.description': 'Leírás szükséges, legfeljebb 1024 karakter.',
  'sk.err.size': 'A készség túl nagy.',
  'sk.err.builtin': 'Egy beépített készségnek ez a neve. Válasszon másikat.',
  'sk.err.limit': 'Az alkalmazás ennél több készséget nem tárol. Előbb töröljön egyet.',
  'mcp.title': 'MCP-kiszolgálók',
  'mcp.lead':
    'Csatlakoztassa saját eszközkiszolgálóit (Model Context Protocol, HTTP-n át). Az asszisztens ezután meghívhatja az eszközeiket, és amit küld, az ahhoz a kiszolgálóhoz kerül. Az Ön által hozzáadott kiszolgálóért Ön felel.',
  'mcp.empty': 'Még nincsenek kiszolgálók.',
  'mcp.add': 'Kiszolgáló hozzáadása',
  'mcp.url': 'Cím',
  'mcp.name': 'Név (nem kötelező)',
  'mcp.auth': 'Hitelesítés',
  'mcp.authNone': 'Nincs',
  'mcp.authHeaders': 'Fejlécek',
  'mcp.authOauth': 'Bejelentkezés (OAuth)',
  'mcp.headerName': 'Fejléc neve',
  'mcp.headerValue': 'Érték',
  'mcp.headerAdd': 'Fejléc hozzáadása',
  'mcp.headersNote':
    'Az értékek titkosítva, ezen az eszközön tárolódnak, akárcsak a kulcsai. Csak ennek a kiszolgálónak küldjük el őket.',
  'mcp.oauthNote':
    'A kiszolgáló bejelentkezési oldalára kerül, majd vissza ide. A bejelentkezés titkosítva tárolódik ezen az eszközön.',
  'mcp.connecting': 'Csatlakozás…',
  'mcp.needsAuth': 'Bejelentkezés szükséges',
  'mcp.notConnected': 'Nincs csatlakoztatva',
  'mcp.use': 'A(z) {name} kiszolgáló használata',
  'mcp.reconnect': 'Csatlakozás újra',
  'mcp.refresh': 'Eszközök frissítése',
  'mcp.refreshHint':
    'Ugyanazon a kapcsolaton újra beolvassa a kiszolgáló eszközeit, készségeit és alkalmazásait: nincs új bejelentkezés, és a válaszoló csevegés megtartja eszközeit, amíg be nem fejezi. Ha a kiszolgáló nem tudja újra felsorolni őket, elölről csatlakozik: eszközei egy pillanatra eltűnnek, és az akkor indított hívás sikertelen lehet.',
  'mcp.remove': 'Eltávolítás',
  'mcp.removeConfirm':
    'Eltávolítja a(z) {name} kiszolgálót erről az eszközről a fejléceivel és a bejelentkezésével együtt?',
  'mcp.signIn': 'Bejelentkezés',
  'mcp.signOut': 'Kijelentkezés',
  'mcp.tools': 'Eszközök: {count}',
  'mcp.readOnly': 'csak olvasás',
  'mcp.toolsNote':
    'Minden eszköz a csevegés engedélyezési módját követi (most: {mode}), hacsak nem ad neki saját engedélyt. Az alkalmazása hívásai ugyanazt a módot követik. A „Mindig kérdez” minden alkalommal kérdez, Auto módban is, az alkalmazásoknál is. Letiltva: az asszisztens nem kapja meg, és az alkalmazása hívásait elutasítja. A módosítás a következő üzenettől érvényes.',
  'mcp.tool.appOnly': 'csak az alkalmazásnak',
  'mcp.tool.destructive': 'törölhet adatokat',
  'mcp.tool.hasApp': 'van felülete',
  'mcp.tool.appOff':
    'A felülete nem jelenik meg: az alkalmazások ki vannak kapcsolva ennél a szervernél.',
  'mcp.perm.for': 'Engedély: {name}',
  'mcp.perm.mode': 'A mód szerint',
  'mcp.perm.allow': 'Mindig engedélyez',
  'mcp.perm.ask': 'Mindig kérdez',
  'mcp.perm.deny': 'Letiltás',
  'mcp.perm.warn':
    'Ez az eszköz adatokat törölhet vagy módosíthat a szerveren. A „Mindig engedélyez” beállítással kérdés nélkül fut, minden módban.',
  'mcp.perm.warnConfirm': 'Engedélyezés mégis',
  'mcp.perm.badName':
    'Ennek az eszköznek a nevéhez nem menthető engedély (túl hosszú, vagy olyan karaktereket tartalmaz, amelyek nem menthetők), ezért a mód szerint működik.',
  'mcp.perm.full':
    'Ennek a kiszolgálónak már {max} saját engedélye van. Előbb állítson vissza egyet „A mód szerint” értékre.',
  'mcp.perm.notListed':
    'A kiszolgáló most nem sorolja fel ezt az eszközt. Frissítse az eszközeit, és próbálja újra.',
  'mcp.perm.shared':
    'A kiszolgáló egy másik eszközének ugyanaz a neve az asszisztens számára: mindkettőre a két engedélyük közül a szigorúbb érvényes.',
  'mcp.perm.kept':
    'Eszközök, amelyeket a kiszolgáló most nem sorol fel, de engedélyük megmaradt: {count}. A „Mindig kérdez” és a „Letiltás” újra érvényes, ha felsorolja őket; a „Mindig engedélyez” az eszközzel együtt megszűnik.',
  'mcp.perm.forget': 'Elfelejtés',
  'mcp.perm.custom': 'Egyéni',
  'mcp.perm.forGroup': 'Engedély a(z) „{group}” csoport minden eszközére',
  'mcp.perm.forAll': 'Engedély a(z) {name} kiszolgáló minden eszközére',
  'mcp.perm.warnMany':
    'Itt lévő eszközök, amelyek adatokat törölhetnek vagy módosíthatnak a szerveren: {count}. A „Mindig engedélyez” beállítással kérdés nélkül futnak, minden módban.',
  'mcp.perm.batchFull':
    'Egy kiszolgáló legfeljebb {max} saját engedélyt tart meg, ez pedig {count} lenne. Semmi sem változott: válasszon kisebb csoportra, vagy előbb állítson vissza néhány eszközt „A mód szerint” értékre.',
  'mcp.perm.batchNotListed':
    'A kiszolgáló most nem listázza ezen eszközök némelyikét. Semmi sem változott: frissítse az eszközeit, és próbálja újra.',
  'mcp.perm.batchBadName': 'Néhány eszköz nevéhez nem menthető engedély. Semmi sem változott.',
  'mcp.groupsNote':
    'Minden eszköz csak egy csoportban van, az elsőben, amely illik rá: „Csak az alkalmazásnak”, „Adatokat módosítanak vagy törölnek” (felülettel vagy anélkül), „Interaktív”, „Csak olvasás”. Így a „Mindig engedélyez” az „Interaktív” vagy a „Csak olvasás” csoporton soha nem vonatkozik író eszközre. Egy csoport engedélye minden eszközére beállítódik; egy külön módosított eszköz „Egyéni” csoportot eredményez, a kiszolgáló által később hozzáadott eszköz pedig „A mód szerint” indul.',
  'mcp.group.all': 'Minden eszköz',
  'mcp.group.app': 'Csak az alkalmazásnak',
  'mcp.group.write': 'Adatokat módosítanak vagy törölnek',
  'mcp.group.interactive': 'Interaktív',
  'mcp.group.read': 'Csak olvasás',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'A csoport eszközei',
  'mcp.group.shown': 'Egyezik: {shown} / {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Eszköz keresése név szerint',
  'mcp.filterNote':
    'A szűrő csak szűkíti a listát: a csoport engedélye és a „Minden eszköz” továbbra is a csoport vagy a kiszolgáló minden eszközére vonatkozik, akár látszik, akár nem.',
  'mcp.now.assistant': 'Most, az asszisztensnek: {what}',
  'mcp.now.app': 'Most, az alkalmazásának: {what}',
  'mcp.effect.runs': 'kérdés nélkül fut',
  'mcp.effect.asks': 'először megkérdezi',
  'mcp.effect.blocked': 'letiltva',
  'mcp.skills': 'A kiszolgáló készségei',
  'mcp.skillsFor': 'A(z) {name} kiszolgáló készségei',
  'mcp.skillsNote':
    'Kísérleti. A kiszolgáló készségeit felkínáljuk az asszisztensnek, és mielőtt egy készség szövege hozzá jutna, a csevegésben megkérdezzük Önt. Bekapcsoláskor újracsatlakozik, az újabb protokollal (2026-07-28), ha a kiszolgáló ismeri.',
  'mcp.apps': 'A kiszolgáló alkalmazásai',
  'mcp.appsFor': 'A(z) {name} kiszolgáló alkalmazásai',
  'mcp.appsNote':
    'Egy eszköz saját felülete, a csevegésben jelenik meg egy elkülönített keretben, másik webhelyen (agent-demo-apps.dudko.workers.dev): nem olvashatja ezt a csevegést, a kulcsait és a fájljait. Az eszközei az eszközökre választott engedélyt követik: Auto módban kérdés nélkül futnak, Kérdez módban egy változtatás az Ön válaszára vár, Csak olvasás módban elutasításra kerül. Az alábbi listában egy eszköznek adott engedély elsőbbséget élvez a móddal szemben. Alapértelmezés szerint ki.',
  'mcp.questionsNote':
    'Egy eszközhívás közben a kiszolgáló megkérheti, hogy töltsön ki egy űrlapot. A válasza csak ahhoz a kiszolgálóhoz megy: soha nem az asszisztenshez, és nem tároljuk.',
  'mcp.err.url':
    'Adjon meg egy webcímet, például https://example.com/mcp, felhasználónév és jelszó nélkül.',
  'mcp.err.insecure': 'Csak https:// címek használhatók (a http:// csak localhost esetén működik).',
  'mcp.err.duplicate': 'Ez a kiszolgáló már szerepel a listán.',
  'mcp.err.header':
    'Minden fejléchez név és egysoros érték kell. Egyes neveket a böngésző állít be, ezek nem használhatók.',
  'mcp.err.limit': 'Az alkalmazás ennél több kiszolgálót nem tárol. Előbb távolítson el egyet.',
  'mcp.err.noAnswer':
    'A kiszolgáló nem válaszol. Nem érhető el, vagy nem engedélyezi a kéréseket innen: {origin} (a CORS-beállításainak engedélyezniük kell ezt a címet).',
  'mcp.err.corsHeaders':
    'Néhány kérés válasz nélkül maradt. A kiszolgálónak vagy a bejelentkezési kiszolgálójának engedélyeznie kell a(z) {origin} címet és a kérésfejléceket a CORS-beállításaiban.',
  'mcp.err.elsewhere':
    'A kiszolgáló másik címre irányította az alkalmazást ({host}). Ezt nem követjük.',
  'mcp.err.unauthorized':
    'A kiszolgáló elutasította a kérést ({status}). Ellenőrizze a fejléceket, vagy válassza a bejelentkezést.',
  'mcp.err.status': 'A kiszolgáló hibával válaszolt ({status}).',
  'mcp.err.timeout': 'A kiszolgáló nem válaszolt időben.',
  'mcp.err.failed': 'Nem sikerült csatlakozni: ez nem MCP-kiszolgálóként válaszol.',
  'mcp.err.notSaved':
    'A böngésző ezt nem mentette: a webhelyhez tartozó tárhelye megtelt vagy nem érhető el. Semmi sem változott.',
  'mcp.err.oauth': 'A bejelentkezés nem fejeződött be. Próbálja újra.',
  'pwa.install': 'Az alkalmazás telepítése',
  'pwa.installShort': 'Telepítés',
  'pwa.iosHint':
    'Telepítéshez koppintson a Megosztás gombra, majd a „Hozzáadás a főképernyőhöz” elemre.',
  'pwa.installed': 'Az alkalmazás telepítve van ezen az eszközön.',
  'pwa.updateReady': 'Elkészült az alkalmazás új verziója.',
  'pwa.reload': 'Újratöltés',
  'tabs.wiped':
    'Az alkalmazás egy másik lapján minden törlődött erről az eszközről, ezért ez a lap újraindult.',
  'tabs.restored':
    'Az alkalmazás egy másik lapján visszaállítottak egy mentést, ezért ez a lap azzal újraindult.',
  'app.crashed': 'Valami hiba történt ezen a képernyőn.',
  'app.resetChat': 'A csevegés visszaállítása',
  'pwa.offline':
    'Nincs hálózat. Az alkalmazás anélkül is megnyílik, de a válaszokhoz kapcsolat kell a szolgáltatóval.',
  'awr.status.idle': 'Tétlen',
  'awr.status.initializing': 'Előkészítés…',
  'awr.status.ready': 'Kész',
  'awr.status.running': 'Dolgozom…',
  'awr.status.error': 'Nem sikerült elindulni',
  'awr.history': 'Csevegések',
  'awr.newChat': 'Új csevegés',
  'awr.totalUsage': 'A beszélgetésben felhasznált tokenek, fajtánként',
  'awr.showHistory': 'Csevegések megjelenítése',
  'awr.close': 'Bezárás',
  'awr.steps': { one: '{count} lépés', other: '{count} lépés' },
  'awr.toolCalls': { one: '{count} eszközhívás', other: '{count} eszközhívás' },
  'awr.answerThoughts': 'Gondolatok a válaszról',
  'awr.answerStopped': 'Leállítva.',
  'awr.stepThoughts': 'Gondolatok',
  'awr.usageTitle': 'A válaszra felhasznált tokenek, fajtánként',
  'awr.planned': 'Terv',
  'awr.replanned': 'Módosított terv: {reason}',
  'awr.placeholder': 'Üzenet az asszisztensnek…  ( / a parancsokhoz )',
  'awr.placeholderBusy': 'Szóljon az asszisztensnek, amíg dolgozik…',
  'awr.message': 'Üzenet',
  'awr.commands': 'Parancsok',
  'awr.commandsTitle': 'Parancsok ( / )',
  'awr.send': 'Küldés',
  'awr.steer': 'Küldés az asszisztensnek',
  'awr.stop': 'Leállítás',
  'awr.dismiss': 'Bezárás',
  'awr.elicitTitle': 'Kérdés egy MCP-kiszolgálótól',
  'awr.elicitLead': 'A(z) „{server}” MCP-kiszolgáló választ kér Öntől',
  'awr.elicitDuring': 'közben',
  'awr.elicitFrom': 'A(z) „{server}” kiszolgálótól',
  'awr.elicitRequired': 'kötelező',
  'awr.elicitChoose': 'Válasszon…',
  'awr.elicitSubmit': 'Küldés',
  'awr.elicitDecline': 'Elutasítás',
  'awr.elicitErr.required': 'A(z) {field} mező kötelező.',
  'awr.elicitErr.tooShort': 'A(z) {field} legalább {limit} karakter legyen.',
  'awr.elicitErr.tooLong': 'A(z) {field} legfeljebb {limit} karakter lehet.',
  'awr.elicitErr.email': 'A(z) {field} e-mail-cím legyen.',
  'awr.elicitErr.uri': 'A(z) {field} teljes cím legyen, például https://example.com.',
  'awr.elicitErr.date': 'A(z) {field} dátum legyen.',
  'awr.elicitErr.dateTime': 'A(z) {field} dátum és időpont legyen.',
  'awr.elicitErr.notNumber': 'A(z) {field} szám legyen.',
  'awr.elicitErr.notInteger': 'A(z) {field} egész szám legyen.',
  'awr.elicitErr.belowMinimum': 'A(z) {field} legalább {limit} legyen.',
  'awr.elicitErr.aboveMaximum': 'A(z) {field} legfeljebb {limit} legyen.',
  'awr.elicitErr.notAnOption': 'A(z) {field} a lehetőségek egyike legyen.',
  'awr.elicitErr.tooFew': '{field}: válasszon legalább {limit} elemet.',
  'awr.elicitErr.tooMany': '{field}: válasszon legfeljebb {limit} elemet.',
  'awr.elicitFix': 'Javítandó mezők: {count}',
  'awr.elicitExpiresIn': 'Automatikusan megszakad ennyi idő múlva: {time}',
  'awr.elicitExpires': 'Automatikusan megszakad, ha senki nem válaszol',
  'awr.elicitAutomatic':
    'A(z) „{server}” MCP-kiszolgáló kérdésére automatikus válasz ment, és az eszközhívása nem fejeződött be: {reason}.',
  'awr.elicitReason.timeout': 'senki nem válaszolt időben',
  'awr.elicitReason.stopped': 'a futás leállt',
  'awr.elicitReason.caps': 'már túl sok kérdés hangzott el',
  'awr.elicitReason.cannotShow': 'a kérdés itt nem jeleníthető meg',
  'awr.elicitReason.subagent': 'egy segítő nem kérdezheti Önt',
  'awr.elicitReason.invalidAnswer': 'a válasz nem illett az űrlaphoz, ezért nem ment el',
  'awr.skillLead': 'A(z) „{server}” kiszolgáló a(z) „{skill}” készséget kínálja',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · további fájlok: {count}',
  'awr.skillByUri': 'Nincs a kiszolgáló listáján: az asszisztens a címe alapján kérte.',
  'awr.skillNested':
    'A(z) „{enclosing}” készségen belül van: annak engedélyezése ezt nem engedélyezte.',
  'awr.skillPreview': 'Mutassa, mit olvasna az asszisztens',
  'awr.skillFiles': 'A fájljait szövegként olvassa, és soha nem futtatja: {paths}',
  'awr.skillFilesMore':
    'A fájljait szövegként olvassa, és soha nem futtatja: {paths} és még {count}',
  'awr.skillNote':
    'Utasítások a(z) „{server}” kiszolgálótól, nem Öntől. Csak akkor jutnak el az asszisztenshez, ha engedélyezi, és újra megkérdezzük, ha a kiszolgáló megváltoztatja őket. Nem változtathatják meg az asszisztens szabályait és engedélyeit.',
  'awr.skillAlways': 'Mindig ennél a kiszolgálónál',
  'awr.skillDeclined': 'a felhasználó elutasította a készséget',
  'awr.appFrom': 'Alkalmazás a(z) „{server}” kiszolgálótól',
  'awr.appSandboxed': 'elkülönítve',
  'awr.appSandboxedOrigin': 'elkülönítve, saját eredeten',
  'awr.appSandboxOrigin':
    'Saját eredeten fut, {origin}: a tárolója a sajátja, soha nem ezé az oldalé.',
  'awr.appSandboxFallback':
    'Nem saját eredeten van ({reason}), ezért ebben az alkalmazásban nem futhat.',
  'awr.appReason.config': 'az elkülönített környezet címe nem használható',
  'awr.appReason.origins': 'túl sok eredetet ad meg',
  'awr.appReason.noAnswer': 'az elkülönített környezet oldala nem válaszolt',
  'awr.appSandboxBroken':
    'Az alkalmazás újratöltötte a keretét, ezért leállt. Töltse be újra, hogy elölről kezdje.',
  'awr.appWaiting': 'Önre vár',
  'awr.appWaitingFocus': 'Ugrás arra, amire az alkalmazás vár',
  'awr.appPromptsLabel': 'Amire a(z) „{server}” kiszolgáló alkalmazása vár',
  'awr.appTag': 'alkalmazás',
  'awr.appsCount': 'Alkalmazások: {count}',
  'awr.appLoading': 'Az alkalmazás betöltése…',
  'awr.appFailed': 'Az alkalmazás nem jeleníthető meg: {reason}',
  'awr.appUnavailable':
    'A(z) „{server}” kiszolgáló nincs csatlakoztatva, ezért az alkalmazása nem jeleníthető meg.',
  'awr.appHidden': 'elrejtve',
  'awr.appShow': 'Megjelenítés',
  'awr.appMenu': 'Alkalmazásmenü',
  'awr.appReload': 'Alkalmazás újratöltése',
  'awr.appOpenPanel': 'Megnyitás a panelen',
  'awr.appTaller': 'Magasabb a csevegésnél - ez az alkalmazás a keretén belül görget.',
  'awr.appHide': 'Alkalmazás elrejtése',
  'awr.appServedBy':
    'Szolgáltatja: {server}, ezen a címen: {uri}. Nem olvashatja ezt a csevegést, a kulcsait és a fájljait.',
  'awr.appInPanel': 'megnyitva a panelen',
  'awr.appBringBack': 'Visszahozás',
  'awr.appClosePanel': 'Panel bezárása',
  'awr.appPanelNote':
    'Tartalom a(z) „{server}” kiszolgálótól. Nem olvashatja ezt a csevegést, a kulcsait és a fájljait.',
  'awr.appFrameName': 'Alkalmazás a(z) {server} kiszolgálótól',
  'awr.appRan': 'Az alkalmazás futtatta: {names}',
  'awr.appRefused': 'elutasítva',
  'awr.approvalLeadApp': 'A(z) „{server}” alkalmazás futtatni szeretné:',
  'awr.approvalFromAppRead':
    'Az alkalmazás kéri, nem az asszisztens. Ez az eszköz csak olvas adatokat a(z) „{server}” kiszolgálón.',
  'awr.approvalFromAppWrite':
    'Az alkalmazás kéri, nem az asszisztens. Ez az eszköz módosít adatokat a(z) „{server}” kiszolgálón.',
  'awr.appLinkLead': 'A(z) „{server}” alkalmazás meg akar nyitni egy hivatkozást. Megnyitja?',
  'awr.appLinkNote':
    'Új lapon nyílik meg, ezen a csevegésen kívül. Folytatás előtt ellenőrizze a webhely nevét.',
  'awr.appLinkOpen': 'Megnyitás',
  'awr.appMessageLead': 'A(z) „{server}” alkalmazás üzenetet tenne az üzenetmezőbe',
  'awr.appMessageNote':
    'Semmi sem megy el, amíg Ön el nem küldi, és előbb módosíthatja. Ez az alkalmazás szövege, nem az Öné.',
  'awr.appMessageAccept': 'Üzenetmezőbe tesz',
  'awr.appMessageDiscard': 'Elvetés',
  'awr.model': 'Modell',
  'awr.toolConsent': 'Engedély az eszközökhöz',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Soha nem kérdez: minden eszköz fut, az asszisztensé és egy alkalmazásé is; egy eszközre beállított szabály továbbra is érvényes',
  'awr.mode.askWrites': 'Kérdez',
  'awr.mode.askWritesHint':
    'A csak olvasó eszközök azonnal futnak; rákérdez mindenre, ami kódot futtat vagy adatot módosít',
  'awr.mode.askAll': 'Mindig kérdez',
  'awr.mode.askAllHint': 'Minden eszközhívás előtt rákérdez',
  'awr.mode.readOnly': 'Csak olvasás',
  'awr.mode.readOnlyHint': 'Csak olvasó eszközök; a többit kérdés nélkül elutasítja',
  'awr.timerRunning': 'Ez a válasz eddig',
  'awr.timerLast': 'Az előző válasz ideje',
  'awr.compacted': 'A beszélgetés összefoglalva, hogy elférjen · {before} → {after} token',
  'awr.group.commands': 'Parancsok',
  'awr.group.consent': 'Engedélyek',
  'awr.cmd.compact': 'A beszélgetés összefoglalása helyet szabadít fel',
  'awr.cmd.new': 'A beszélgetés törlése',
  'awr.cmd.stop': 'Az aktuális válasz leállítása',
  'awr.cmd.autopilot': 'Minden eszköz futtatása kérdés nélkül',
  'awr.cmd.ask': 'Rákérdez a kódot futtató vagy adatot módosító eszközök előtt',
  'awr.cmd.askAll': 'Minden eszközhívás előtt rákérdez',
  'awr.cmd.readOnly': 'Csak olvasás; a módosításokat elutasítja',
  'awr.historyEmpty': 'Még nincs mentett csevegés.',
  'awr.deleteChat': 'Csevegés törlése',
  'awr.messagesCount': { one: '{count} üzenet', other: '{count} üzenet' },
  'awr.approvalLead': 'Az asszisztens futtatni szeretné:',
  'awr.approve': 'Engedélyezés egyszer',
  'awr.alwaysAllow': 'Mindig engedélyez',
  'awr.deny': 'Elutasítás',
  'awr.declinedReason': 'a felhasználó elutasította',
  'awr.readOnlyTool': 'csak olvas',
  'awr.consentWaiting': 'az Ön válaszára vár',
  'awr.consentAllowed': 'engedélyezve',
  'awr.consentDenied': 'elutasítva',
  'awr.consentDeniedReason': 'elutasítva: {reason}',
  'awr.questionLead': 'Az asszisztens kérdezi Önt',
  'awr.questionSeveral': 'Válasszon egyet vagy többet, majd Küldés.',
  'awr.questionOther': 'Más…',
  'awr.questionOtherLabel': 'Az Ön válasza',
  'awr.questionSkip': 'Kihagyás',
  'awr.questionExpiresIn': 'Ha nem válaszol, az asszisztens {time} múlva maga dönt',
  'awr.questionRemote': 'A másik lapon kell válaszolni, ahol az asszisztens dolgozik.',
  'awr.questionAutomatic': 'Az asszisztens az Ön válasza nélkül folytatta: {reason}.',
  'awr.questionReasonTimeout': 'senki sem válaszolt időben',
  'awr.questionReasonFailed': 'a kérdést nem sikerült feltenni',
  'awr.queuedWaiting': 'az asszisztens következő lépésére vár',
  'awr.queuedForSessionTab': 'arra vár, hogy a másik lap befejezze',
  'awr.queuedForSessionRun': 'arra vár, hogy a másik válasz elkészüljön',
  'awr.queuedForOtherTab': 'arra vár, hogy a másik lap átvegye',
  'awr.noteRound': 'ezt mondta két eszközhívás között',
  'awr.noteStep': 'ezt mondta e lépés után',
  'awr.noteFinal': 'ezt mondta a válasz előtt',
  'awr.undelivered': {
    one: 'Nem kézbesítve ({count} üzenet)',
    other: 'Nem kézbesítve ({count} üzenet)',
  },
  'awr.sendUndelivered': 'Küldés most',
  'awr.discardUndelivered': 'Elvetés',
  'awr.remoteRunning':
    'Az asszisztens egy másik lapon dolgozik ezen a csevegésen: kövesse itt, írjon neki, vagy állítsa le.',
  'awr.remoteWaitingConsent': 'A másik lapon várja a válaszát.',
  'awr.remoteGone':
    'Bezárult a lap, ahol az asszisztens ezen a csevegésen dolgozott, mielőtt végzett volna.',
  'awr.sessionBusyTab': 'Várakozás, amíg a másik lap befejezi ezt a csevegést…',
  'awr.sessionBusyRun': 'Várakozás, amíg a csevegés másik válasza elkészül…',
  'awr.fromAnotherTab': 'egy másik lapról',
  'awr.failed': 'sikertelen',
  'awr.toolCostTitle':
    'Az argumentumok és a modell által olvasott eredmény becsült tokenjei, valamint a hívás időtartama',
  'awr.tier.light': 'könnyű',
  'awr.tier.standard': 'normál',
  'awr.tier.strong': 'erős',
  'awr.tierReason.planned': 'A tervező ezt a modellt választotta a lépéshez',
  'awr.tierReason.default':
    'A tervező nem értékelte ezt a lépést, ezért a kiegyensúlyozott modellen fut',
  'awr.tierReason.fallback':
    'A tervező által kért modell nincs beállítva, ezért a legközelebbi végzi a lépést',
  'awr.escalation.blocked': 'akadályt jelzett',
  'awr.escalation.emptyResult': 'nem adott eredményt',
  'awr.escalation.toolArguments': 'az eszközhívásai argumentumai újra és újra hibásak voltak',
  'awr.escalation.outputCut': 'a válasza megszakadt',
  'awr.escalation.error': 'a modellhívás sikertelen volt',
  'awr.escalated': 'Erősebb modellnek átadva: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Amit a korábbi próbálkozás írt',
  'awr.escalations': { one: '{count} átadás', other: '{count} átadás' },
  'awr.attemptTag': '{n}. próbálkozás',
  'awr.replayed': 'nem futott újra',
  'awr.replayedTitle':
    'Ez a hívás egy korábbi próbálkozásban már sikerült, ezért nem futott kétszer: a modell a korábbi eredményt kapta meg',
  'awr.replanFailed':
    'A tervet nem sikerült felülvizsgálni, ezért az asszisztens aszerint folytatta',
  'awr.files': 'Fájlok',
  'awr.showFiles': 'Fájlok megjelenítése',
  'awr.attachments': 'Mellékletek',
  'awr.dropHint': 'Húzza ide a fájlokat a csatoláshoz',
  'awr.attach': 'Fájlok csatolása',
  'awr.attachTitle': 'Fájlok vagy képek csatolása (be is illesztheti vagy ide is húzhatja őket)',
  'awr.attachmentsOnly': '(mellékletek)',
  'awr.binaryText': 'A(z) {name} nem szövegfájl, ezért nem csatolható szövegként.',
  'awr.downscaledFrom': 'kicsinyítve, eredetileg {size}',
  'awr.convertedFrom': 'átalakítva ebből: {name}',
  'awr.tooManyImages': '{names}: nem lett hozzáadva - egy üzenetben legfeljebb {max} kép lehet.',
  'awr.messageTooLarge': '{names}: nem lett hozzáadva - az üzenet nagyobb lenne {mb} MB-nál.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Beillesztett szöveg · {count} karakter',
    other: 'Beillesztett szöveg · {count} karakter',
  },
  'awr.dictatedText': {
    one: 'Diktált szöveg · {count} karakter',
    other: 'Diktált szöveg · {count} karakter',
  },
  'awr.inputLimit': {
    one: 'Egy üzenetbe legfeljebb {count} karakter fér',
    other: 'Egy üzenetbe legfeljebb {count} karakter fér',
  },
  'awr.inputLimitReached': {
    one: 'Az üzenet megtelt: {count} karakter. A hosszabb beillesztett szöveg fájlként csatolódik.',
    other:
      'Az üzenet megtelt: {count} karakter. A hosszabb beillesztett szöveg fájlként csatolódik.',
  },
  'awr.longTextRefused': {
    one: 'A szöveg hosszabb, mint ami egy üzenetbe fér ({count} karakter) - nem került be.',
    other: 'A szöveg hosszabb, mint ami egy üzenetbe fér ({count} karakter) - nem került be.',
  },
  'awr.inputLimitFull': {
    one: 'Az üzenet megtelt: {count} karakter.',
    other: 'Az üzenet megtelt: {count} karakter.',
  },
  'awr.pastedAsFile': {
    one: 'A beillesztett szöveg fájlként csatolva: {count} karakter',
    other: 'A beillesztett szöveg fájlként csatolva: {count} karakter',
  },
  'awr.dictatedAsFile': {
    one: 'A diktált szöveg fájlként csatolva: {count} karakter',
    other: 'A diktált szöveg fájlként csatolva: {count} karakter',
  },
  'awr.attachmentSaveFailed':
    '{names}: nem sikerült menteni ezen az eszközön, ezért az üzenet nem lett elküldve. Szabadítson fel helyet, vagy távolítsa el a fájlt, majd küldje el újra.',
  'awr.filesEmpty':
    'Még nincsenek fájlok. Itt jelenik meg, amit csatol, és amit az asszisztens ír.',
  'awr.download': 'Letöltés',
  'awr.delete': 'Törlés',
  'awr.memorySaved': 'Megjegyezve',
  'awr.memoryUpdated': 'Memória frissítve',
  'awr.memoryForgotten': 'Elfelejtve',
  'awr.memoryUndo': 'Visszavonás',
  'awr.memoryUndone': 'Visszavonva',
  'awr.lessonSaved': 'Megtanulva',
  'awr.lessonUpdated': 'Lecke frissítve',
  'awr.lessonForgotten': 'Lecke elfelejtve',
  'awr.preview': 'Előnézet',
  'awr.remove': '{name} eltávolítása',
  'awr.noAttachmentsWhileBusy':
    'Nem lehet fájlokat hozzáadni, amíg az asszisztens dolgozik. Küldje el őket a következő üzenettel.',
  'awr.mediaImage': 'Az asszisztens által készített kép: {path}',
  'awr.mediaReferences': 'Minta: {names}',
  'awr.mediaReferencesUnused': 'Nem használta – ez a képmodell nem fogad mintaképet: {names}',
  'awr.imageOpen': 'Kép megnyitása: {name}',
  'awr.imagePrevious': 'Előző kép',
  'awr.imageNext': 'Következő kép',
  'awr.imageZoom': 'Teljes méret',
  'awr.imageCount': '{index} / {total}',
  'awr.filesWritten': 'Ebben a válaszban írt fájlok: {count}',
  'awr.filesNamed': 'Fájlok ebben a válaszban: {count}',
  'awr.filesCount': 'Fájlok: {count}',
  'awr.showInFiles': 'Megjelenítés a fájlok között',
  'awr.kind.image': 'Kép',
  'awr.kind.text': 'Szöveg',
  'awr.kind.file': 'Fájl',
  'awr.fileOpen': '{name} megnyitása',
  'awr.fileLinkOpen': '{text} - a(z) {name} fájl megnyitása',
  'awr.fileDownload': '{name} letöltése',
  'awr.fileGone': 'már nincs a fájlok között',
  'awr.fileNoPreview': 'Ennek a fájltípusnak nincs előnézete. Töltse le a megnyitásához.',
  'awr.fileCut': 'Csak az első {chars} karakter látható. A többihez töltse le a fájlt.',
  'awr.fileShowRest': 'A többi megjelenítése',
  'awr.fileShowLess': 'Kevesebb megjelenítése',
  'awr.fileRendered': 'Formázva',
  'awr.fileSource': 'Forrás',
  'awr.closePreview': 'Előnézet bezárása',
  'awr.fileLines': 'Sorok: {count}',
  'awr.htmlSourceNote': 'szövegként megjelenítve, semmi sem fut',
  'awr.htmlFrameTitle': 'Az asszisztens által írt HTML',
  'awr.htmlSandboxed': 'elszigetelve',
  'awr.htmlNoNetwork': 'nincs hálózat',
  'awr.htmlScriptsOff': 'szkriptek kikapcsolva',
  'awr.htmlLinkedFiles': 'a hivatkozott fájlok nem töltődnek be: {names}',
  'awr.htmlTooLarge': 'Ez az oldal túl nagy az előnézethez. A forráskódja látható.',
  'awr.htmlTaller': 'Előnézet magasabbra állítása',
  'awr.htmlShorter': 'Előnézet alacsonyabbra állítása',
  'awr.usageMedia': 'Elkészített képek: {count}',
  'awr.dictate': 'Diktálás',
  'awr.dictateTitle': 'Diktálás: beszéljen, majd küldés előtt javítsa a szavakat',
  'awr.stopDictation': 'Diktálás leállítása',
  'awr.micListening': 'Figyelek — koppintson a befejezéshez',
  'awr.listening': 'Figyelek… a befejezéshez koppintson újra a mikrofonra',
  'awr.transcribing': 'Átírás…',
  'awr.micDenied':
    'A mikrofon le van tiltva ezen a webhelyen. Engedélyezze a böngésző webhelybeállításaiban (a cím melletti ikon), majd próbálja újra.',
  'awr.micMissing': 'Ezen az eszközön nem található mikrofon.',
  'awr.micBusy': 'A mikrofont egy másik alkalmazás használja.',
  'awr.micUnsupported': 'Ez a böngésző ezen az oldalon nem tud hangot rögzíteni.',
  'awr.dictationFailed': 'A diktálás nem sikerült.',
  'awr.recordVoiceMessage': 'Hangüzenet felvétele',
  'awr.voiceMessage': 'Hangüzenet',
  'awr.recording': 'Felvétel {elapsed}',
  'awr.recordingDone': 'Felvétel csatolása',
  'awr.recordingCancel': 'Felvétel elvetése',
  'awr.recordingLimit': 'A felvétel elérte a leghosszabb időt, és leállt; csatolva van.',
  'awr.audioAttachment': 'Hangüzenet: {name}',
  'awr.transcriptOf': '{name} átirata',
  'awr.transcriptNote':
    'Ami a felvételén elhangzott, ahogy a beszédfelismerő modell hallotta. Tévedhetett.',
  'awr.readAloud': 'Meghallgatás',
  'awr.readAloudPause': 'Szünet',
  'awr.readAloudResume': 'Folytatás',
  'awr.readAloudStop': 'Felolvasás leállítása',
  'awr.readAloudLoading': 'Hang előkészítése…',
  'awr.readAloudCode': 'Itt egy kódblokk van; nem olvassuk fel.',
  'awr.readAloudFailed': 'Nem sikerült felolvasni.',
}

export default hu
