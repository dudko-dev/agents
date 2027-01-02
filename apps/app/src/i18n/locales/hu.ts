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
  'prov.cloudflareGateway':
    'Az Ön Cloudflare AI Gatewaye: sok szolgáltató modelljei egyetlen címen, valamint képek és beszéd a Workers AI-ból.',
  'prov.local':
    'Saját OpenAI-kompatibilis szervereid - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, egy átjáró: egy vagy több, csevegéshez, képekhez vagy beszédhez. Általában kulcs nélkül; ezen a számítógépen semmi sem hagyja el a gépet.',
  'prov.localName': 'Saját szerver (OpenAI-kompatibilis)',
  'srv.add': 'Szerver hozzáadása',
  'srv.edit': 'Szerkesztés',
  'srv.editTitle': '{server} szerkesztése',
  'srv.rowBlurb': 'Saját OpenAI-kompatibilis szerver.',
  'srv.removeConfirm':
    'Eltávolítod: {server}? A címe, kulcsa, további fejlécei, modellistája és saját hangjai törlődnek erről az eszközről, a rajta készült hangok pedig a szerveren is törlődnek, ahol az API-ja képes rá.',
  'srv.name': 'Név',
  'srv.nameHint': 'Ahogy az app ezt a szervert hívja, például „Ollama” vagy „Képek”.',
  'srv.nameTaken': 'Egy másik szerverednek már ez a neve.',
  'srv.addressHelp':
    'A https:// bármely gazdagéppel működik. A sima http:// csak a localhost és a 127.0.0.1 címmel: ez az oldal https-en fut, és a böngésző letiltja a kéréseit minden más http-címre (vegyes tartalom).',
  'srv.keepSecret':
    'Hagyd üresen a mentett érték megtartásához. Csak addig marad, amíg a cím ugyanaz.',
  'srv.headerName': 'Fejléc neve',
  'srv.headerValue': 'Érték',
  'srv.headerAdd': 'Fejléc hozzáadása',
  'srv.headerRemove': 'Fejléc eltávolítása',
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
  'key.baseUrlHintApp': 'OpenAI-kompatibilis címe.',
  'key.plainHttp': 'Sima http: a kulcs és a csevegés titkosítatlanul halad ezen a hálózaton.',
  'key.apiKeyOptional': 'API-kulcs (nem kötelező)',
  'key.apiKeyOptionalHint': 'Csak ha a szerver kér egyet. Csak erre a címre kerül elküldésre.',
  'key.window': 'Kontextusablak (token)',
  'key.windowHint':
    'Adja meg azt az ablakot, amellyel a szervert elindította (az alábbi súgó megmondja, hogyan). Üresen: amit a szerver megad, különben 4096.',
  'key.tools': 'Eszközhívások',
  'key.toolsHint': 'Ha bizonytalan, hagyja az elsőt: bármely modellel működik.',
  'key.images': 'Képek',
  'key.imageModel': 'Képmodell (nem kötelező)',
  'key.imageModelHint':
    'A szervered képeket készítő modellje (POST /v1/images/generations). Üresen: a listából olyat keres, amelynek a neve ezt mondja.',
  'key.imageEdits': 'Mintaképek',
  'key.speechModel': 'Beszédmodell (nem kötelező)',
  'key.speechModelHint':
    'A modell, amellyel a szervered felolvas (POST /v1/audio/speech), például tts-1-hd. Üresen: a listából olyat keres, amelynek a neve ezt mondja.',
  'key.headers': 'További fejlécek (nem kötelező)',
  'key.headersHint':
    'Csak ennek a szervernek a címére mennek - például CF-Access-Client-Id és CF-Access-Client-Secret egy Cloudflare Access mögötti átjáróhoz. Az ilyen átjárónak a CORS-beállításaiban is engedélyeznie kell ennek az oldalnak az eredetét.',
  'cfg.address': 'Az átjáró címe',
  'cfg.addressHint':
    'Az átjáró címe a saját tartományán, például https://ai.example.com - /compat végződéssel vagy anélkül.',
  'cfg.token': 'Átjárótoken (nem kötelező)',
  'cfg.tokenHint':
    'Csak hitelesítést kérő átjáróhoz: AI Gateway → az átjárója → Settings → Authenticated Gateway → Create token. cf-aig-authorization fejlécben megy.',
  'cfg.accessId': 'Cloudflare Access: Client ID (nem kötelező)',
  'cfg.accessIdHint':
    'Csak a Cloudflare Access mögötti átjáróhoz: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (nem kötelező)',
  'cfg.accessSecretHint':
    'Csak egyszer látható, a szolgáltatástoken létrehozásakor. Töltse ki mindkét Access mezőt, vagy egyiket sem.',
  'cfg.imageModel': 'Képmodell (nem kötelező)',
  'cfg.imageModelHint':
    'Egy Workers AI modell azonosítója, például @cf/black-forest-labs/flux-1-schnell. Az átjáró listája nem tartalmaz képmodellt, ezért néhány ismert modell így is választható.',
  'cfg.help':
    'Saját tartományon lévő átjárót használjon (AI Gateway → az átjárója → Domains), amely engedélyezi ezt: {origin}. Böngésző nem hívhatja a gateway.ai.cloudflare.com címet: nem engedi, hogy más webhely olvassa a válaszait.',
  'cfg.docs': 'Cloudflare AI Gateway dokumentáció',
  'region.international': 'Nemzetközi',
  'region.singapore': 'Nemzetközi (Szingapúr)',
  'region.china': 'Kína',
  'region.beijing': 'Kína (Peking)',
  'opt.toolsPrompted': 'Utasításokon át (bármely modell)',
  'opt.toolsNative': 'Natív függvényhívás',
  'opt.imagesNo': 'A modellek csak szöveget olvasnak',
  'opt.imagesYes': 'A modellek képeket is olvasnak',
  'opt.editsNo': 'Csak leírásból',
  'opt.editsYes': 'A te képeidből is (/v1/images/edits)',
  'local.note':
    'A cím ellenőrzéséhez az alkalmazás lekéri a szervertől a modellek listáját. Ezután a cím és a kulcs titkosítva kerül tárolásra ebben a böngészőben.',
  'local.test': 'Kapcsolat tesztelése',
  'local.testing': 'Tesztelés…',
  'local.testOk': 'A(z) {url} címen lévő szerver válaszol. Modellek: {count} - {models}',
  'local.testImages': 'Képeket készít: {models}',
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
    'A szolgáltató nem fogadta el a kulcsot ({status}). Ellenőrizze, hogy teljes egészében másolta-e.',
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
  'err.localImageElsewhere':
    'A szervered egy másik címen lévő képpel válaszolt. Az app csak magától a szervertől vesz át képeket.',
  'err.localWindow': 'A kontextusablak tokenek száma, legalább 2048.',
  'err.localNoModels':
    'A szerver válaszol, de nem sorol fel használható modellt - sem csevegéshez, sem képekhez, sem beszédhez. Előbb tölts be egyet (például ollama pull llama3.2).',
  'err.cfAccessPair':
    'A Cloudflare Accesshez a Client ID és a Client Secret is kell. Töltse ki mindkettőt, vagy hagyja üresen mindkettőt.',
  'err.cfHost':
    'Böngésző nem hívhatja a gateway.ai.cloudflare.com címet: nem engedi, hogy ez olvassa a válaszait: {origin} (CORS). Saját tartományon lévő átjárót használjon (AI Gateway → az átjárója → Domains).',
  'err.cfCors':
    'Az átjáró ({url}) válaszolt, de elutasította ezt az oldalt (CORS). Engedélyeznie kell ezt: {origin}. Ha Cloudflare Access mögött van, a Client ID-t és a Client Secretet is ellenőrizze.',
  'err.cfUnreachable':
    'Semmi nem válaszolt itt: {url}. Ellenőrizze az átjáró címét és a kapcsolatot.',
  'err.cfRefused':
    'Az átjáró megtagadta a hozzáférést ({status}). Ellenőrizze az átjárótokent, valamint a Cloudflare Access Client ID-ját és Client Secretjét.',
  'err.cfUrlInvalid': 'Ez nem átjárócím. Írjon be például ilyet: https://ai.example.com.',
  'err.cfModel':
    'A képmodell egy Workers AI azonosító, például @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Ez a fejléc nem küldhető el: {name}. Használj egyszerű nevet (betűk, számjegyek, kötőjelek), amit a böngésző enged, egysoros értékkel.',
  'err.serverSaid': '{server} hibával válaszolt ({status}): „{message}”',
  'err.localRun':
    'A szervered nem válaszolt. Ellenőrizd, hogy még fut-e, és elfogadja-e ezt az oldalt (Beállítások → Szolgáltatók).',
  'err.run':
    'A választ nem sikerült befejezni. Próbálja újra; ha ismétlődik, ellenőrizze a szolgáltatót és modelljeit a beállításokban.',
  'err.runContext':
    'Ez a beszélgetés túl hosszú a(z) {model} számára (az ablaka ~{window} token), még a korábbi rész összefoglalásával is. Kezdjen új csevegést, vagy válasszon nagyobb ablakú modellt.',
  'err.runContextNoSize':
    'Ez a beszélgetés túl hosszú a(z) {model} ablakához, még a korábbi rész összefoglalásával is. Kezdjen új csevegést, vagy válasszon nagyobb ablakú modellt.',
  'err.runOverhead':
    'Már maguk az ügynök utasításai és eszközei is kb. {tokens} tokent igényelnek, többet, mint amennyi a(z) {model} ablakába fér. Válasszon nagyobb ablakú modellt, vagy kapcsoljon ki néhány MCP-kiszolgálót és képességet.',
  'err.runNoPlan':
    'A(z) {model} nem követte az ügynök formátumát: nem írt olyan tervet, amelyet az ügynök el tudna olvasni. Próbálja újra, vagy válasszon erősebb modellt.',
  'err.runCutOff':
    'A(z) {model} {tokens} tokennél megszakadt, mielőtt befejezte volna a tervét. Válasszon erősebb vagy nagyobb ablakú modellt.',
  'err.runCutAssumed':
    '{model} {tokens} tokennél megszakadt, mielőtt befejezte volna a tervét: ez a része egy {window} tokenes ablaknak, amelyet az alkalmazás feltételezett, mert {server} nem ad meg ablakot. Ha a szerver nagyobb ablakkal futtatja, adja meg a modell finomhangolásában.',
  'err.runNoAnswer': 'A(z) {model} nem írt választ. Próbálja újra, vagy válasszon erősebb modellt.',
  'err.toolsRefused':
    'A(z) {server} elutasította a(z) {model} eszközhívásait. A(z) Beállítások → Szolgáltatók alatt állítsa az eszközhívásokat erre: „Utasításokon át”, vagy válasszon másik modellt.',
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
  'tiers.thinkingHint': 'A csevegésben választott szint az elsődleges.',
  'tiers.thinkingDevice': 'Ezen az eszközön: a modell határozza meg, nem itt.',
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
  'use.title': 'Használt modellek',
  'use.lead':
    'Csak az itt bekapcsolt modellek használatosak: az „Automatikus” ezek közül választ, és csak ezek jelennek meg az alkalmazásban. A bekapcsolt csoport a kiszolgáló által később hozzáadott modelleket is átveszi.',
  'use.choose': 'Modellek kiválasztása',
  'use.needed': {
    one: 'A(z) {server} {count} modellt kínál. Válaszd ki, melyeket használhatja az alkalmazás. Addig csak az általad kiválasztott modellek használatosak.',
    other:
      'A(z) {server} {count} modellt kínál. Válaszd ki, melyeket használhatja az alkalmazás. Addig csak az általad kiválasztott modellek használatosak.',
  },
  'use.noChat':
    'A(z) {server} használt modelljei közül egyik sem tud csevegni. Válaszd ki, mely modelleket használhatja az alkalmazás.',
  'use.allUsed': {
    one: '{count} modell van használatban',
    other: 'Mind a(z) {count} modell használatban van',
  },
  'use.some': 'Használatban: {used} / {total}',
  'use.all': 'Mind',
  'use.none': 'Egyik sem',
  'use.group': 'A(z) {group} összes modelljének használata',
  'use.model': '{model} használata',
  'use.other': 'Csoport nélkül',
  'use.count': '{used} / {total}',
  'use.named': 'A kiszolgáló beállításaiban megadva',
  'use.pinned': 'Mindig használatban: képekhez és beszédhez',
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
  'chat.voiceMessage': 'Hangüzenet',
  'chat.notHere':
    'Ez a beszélgetés nincs ezen az eszközön. A beszélgetések abban a böngészőben maradnak, ahol létrejöttek: egy beszélgetésre mutató hivatkozás csak ott nyitja meg.',
  'chats.stops': 'A válaszok még készülnek. Ez leállítja őket.',
  'chat.emptyLead':
    'Kérdezzen bármilyen nyelven. Pontos válaszokhoz — összegek, dátumok, egy lista rendbetétele — egy kis programot is futtathatok.',
  'chat.try1': 'Hány nap van hátra az év végéig?',
  'chat.try2':
    'Rendezd ezt a listát, és szedd ki az ismétlődéseket: körte, alma, füge, alma, kivi, körte',
  'chat.try3': 'Segíts udvariasan visszautasítani egy meghívást',
  'chat.orchestrate': 'Feladat futtatása ügynökgráfként',
  'chat.orchestrateHint': 'Írja le a feladatot az ügynökgráf számára.',
  'chat.orchestrateExample':
    'Hasonlíts össze három programozási nyelvet backendhez:\n1. Gyűjts információt a legnépszerűbb nyelvekről\n2. Válaszd ki az első 3-at, és párhuzamosan válaszd ki a nyelv értékelésének szempontjait\n3. Értékeld párhuzamosan a kiválasztott nyelveket\n4. Nézesd át kritikusokkal az értékeléseket\n5. Állítsd össze az eredményt egy szép HTML-táblázatba',
  'chat.settings': 'Beállítások',
  'chat.provider': 'Szolgáltató',
  'chat.auto': 'Automatikus',
  'chat.autoAcross': 'Automatikus, minden szolgáltatóból',
  'chat.autoAcrossShort': 'Automatikus · mind',
  'chat.thinkingFallback': 'Alapértelmezett ({level} nem érhető el ezekhez a modellekhez)',
  'chat.fitDone':
    'Átváltva erre: {model} (ablak ~{window} token): a korábbi beszélgetést a(z) {by} foglalta össze, hogy elférjen.',
  'chat.fitTooLong':
    'Átváltva erre: {model} (ablak ~{window} token): még a(z) {by} összefoglalásával is túl hosszú számára ez a beszélgetés. Kezdjen új csevegést, vagy válasszon nagyobb ablakú modellt.',
  'chat.fitNone':
    'Ez a beszélgetés túl hosszú a(z) {model} számára (ablak ~{window} token), és egyik csatlakoztatott modell sem tudta összefoglalni. Kezdjen új csevegést, vagy válasszon nagyobb ablakú modellt.',
  'chat.runWindow': 'ablak ~{tokens}',
  'chat.runWindowCompacted': 'ablak ~{tokens} · tömörítve',
  'chat.fitOverhead':
    'A(z) {model} ablaka (~{window} token) már önmagában az asszisztens utasításaihoz és eszközeihez is túl kicsi (kb. {tokens} token). Válasszon nagyobb ablakú modellt.',
  'chat.fitOverheadDevice':
    'A(z) {model} ablaka (~{window} token) túl kicsi az asszisztens utasításaihoz és eszközeihez ezen az eszközön (kb. {tokens} token). Válasszon nagyobb ablakú modellt.',
  'chat.noFileWritten': 'Ebben a válaszban egyetlen fájl sem lett megírva.',
  'chat.tooSmall': 'túl kicsi ehhez a csevegéshez',
  'chat.noToolCalls': 'eszközök utasításokon át',
  'models.showAll': 'Az összes modell megjelenítése',
  'models.hideUnfit': 'Az ügynököt futtatni nem tudó modellek elrejtése',
  'models.hiddenNote':
    'Elrejtett modellek, amelyek nem tudják futtatni az ügynököt: {count}. Kapcsolja be, hogy indoklással lássa őket; így is választhat egyet.',
  'models.whyNotChat': 'nem csevegőmodell',
  'models.whyNoTools': 'nincs eszközhívás',
  'models.whyTooSmall': 'túl kicsi az ügynökhöz',
  'picker.title': 'Válasszon modellt',
  'picker.open': 'Keresés az összes modell között…',
  'picker.search': 'Modellek keresése',
  'picker.pinned': 'Kitűzött',
  'picker.recent': 'Legutóbbi',
  'picker.pin': '{model} kitűzése',
  'picker.unpin': '{model} levétele',
  'picker.none': 'Egy modell sem illik erre: „{query}”.',
  'picker.tools': 'eszközök',
  'picker.vision': 'képek',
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
  'img.leadOff':
    'Az asszisztens képeket készíthet egy csatlakoztatott szolgáltató képmodelljével (minden képet az Ön kulcsával fizet ki), a saját szerverén vagy ezen az eszközön.',
  'img.leadServer':
    'Az asszisztens a szervere ({server}) képmodelljével készít képeket. Ott fut: egyetlen szolgáltató sem számláz érte az Ön kulcsára.',
  'img.leadGateway':
    'Az asszisztens egy Workers AI képmodellel készít képeket az Ön Cloudflare AI Gatewayén keresztül. A Cloudflare az Ön fiókjára számlázza.',
  'img.leadDevice':
    'Az asszisztens a(z) {model} modellel készít képeket ezen az eszközön. Itt fut: ingyen, és a modell letöltése után offline is.',
  'img.off': 'Kikapcsolva',
  'img.model': 'Képmodell',
  'img.auto': 'Automatikus: {model}',
  'img.none':
    'A csatlakoztatott szolgáltatók egyike sem tud itt képeket készíteni. A Google AI, az OpenAI, az OpenRouter és a Cloudflare AI Gateway tud.',
  'img.noModel': 'Ennek a(z) {provider}-kulcsnak nincs képmodellje.',
  'img.pictures': 'Ha képet kérek',
  'img.picturesAsk': 'Kérdezzen meg',
  'img.picturesGenerate': 'Mindig generáljon',
  'img.picturesDraw': 'Mindig rajzoljon',
  'img.picturesNote':
    '„Kérdezzen meg”: csevegésenként egyszer az asszisztens megkérdezi, hogy generáljon-e képet (ez ennek a kulcsnak a képkvótáját használja), vagy rajzolja meg SVG-ként.',
  'img.picturesNoteServer':
    '„Kérdezzen meg”: csevegésenként egyszer az asszisztens megkérdezi, hogy generáljon-e képet (a szervere készíti el), vagy rajzolja meg SVG-ként.',
  'img.picturesNoteGateway':
    'Kérdezzen meg: beszélgetésenként egyszer az asszisztens megkérdezi, hogy generáljon-e képet (az átjárója készíti, a Cloudflare számlázza), vagy rajzolja meg SVG-ben.',
  'img.picturesNoteDevice':
    '„Kérdezzen meg”: csevegésenként egyszer az asszisztens megkérdezi, hogy generáljon-e képet (ezen az eszközön készül, ingyen), vagy rajzolja meg SVG-ként.',
  'img.deviceNote':
    'A képeket a(z) {model} készíti ezen az eszközön: a leírás sehová nem megy el, és ingyenes. Egy kép 384 × 384 képpontos, és néhány percig tart; a csevegés mutatja, hol tart, Leállítás gombbal.',
  'img.deviceNoteCpu':
    'A képeket a(z) {model} készíti ezen az eszközön: a leírás sehová nem megy el, és ingyenes. Egy kép 512 × 512 képpontos, és néhány percig tart; a csevegés mutatja, hol tart, Leállítás gombbal.',
  'img.deviceNote512':
    'A képeket a(z) {model} készíti ezen az eszközön: a leírás sehová nem megy el, és ingyenes. Egy kép 512 × 512 képpontos, és néhány percig tart; a csevegés mutatja, hol tart, Leállítás gombbal.',
  'img.deviceNote1024':
    'A képeket a(z) {model} készíti ezen az eszközön: a leírás sehová nem megy el, és ingyenes. Egy kép 1024 × 1024 képpontos, és néhány percig tart; a csevegés mutatja, hol tart, Leállítás gombbal.',
  'img.deviceOffer':
    'Képek ezen az eszközön is készülhetnek, szolgáltató nélkül és anélkül, hogy bármi elmenne: töltse le lent a(z) {model} modellt ({size}), majd fent válassza az „{option}” lehetőséget. A grafikus chipen fut, és képenként néhány percig tart.',
  'img.deviceModel': 'Modell ezen az eszközön',
  'img.deviceOfferCpu':
    'Képek ezen az eszközön is készülhetnek, szolgáltató nélkül és anélkül, hogy bármi elmenne: töltse le lent a(z) {model} modellt ({size}), majd fent válassza az „{option}” lehetőséget. A processzoron fut, és képenként néhány percig tart.',
  'img.deviceAbsent':
    'A képek ezen az eszközön készülnének, de a(z) {model} nincs itt - törölték, a böngésző kiürítette, vagy ez egy másik eszköz. Töltse le lent, vagy válasszon szolgáltatót: addig nem készül kép.',
  'img.deviceMaking': 'A kép ezen az eszközön készül: {percent}%',
  'img.deviceLoading': '{model} betöltése ezen az eszközön…',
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
    'Egyik szolgáltatója sem alakítja itt a beszédet szöveggé (a Google, az OpenAI, az OpenRouter és a Cloudflare AI Gateway igen).',
  'voice.sttModel': 'Beszédfelismerő modell',
  'voice.sttSound':
    'A hang az Ön kulcsával a(z) {provider} felé megy, csak amikor a mikrofont használja, vagy felvételt csatol. Amit a mikrofon hall, nem marad meg ezen az eszközön.',
  'voice.sttCostOpenai': 'Az OpenAI a hang perce szerint számláz: kb. $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'A Google a hangot a modell bemeneti tokenjeiként számlázza (kb. 25 másodpercenként); az ingyenes kulcsnak napi korlátja van.',
  'voice.sttCostOpenrouter':
    'Ezen az eszközön a felvétel WAV-fájllá alakul; az OpenRouter továbbadja a választott modell saját szolgáltatójának, amelytől azt kéri, hogy csak az elhangzottakat írja le. A modell hangbemeneteként számlázzák, az OpenRouter által hozzá megadott áron.',
  'voice.dictation': 'Diktálás: a mikrofon az üzenetmezőben',
  'voice.engine': 'Felismeri',
  'voice.engineProvider': '{provider}, az Ön kulcsával',
  'voice.engineGateway': 'Az Ön Cloudflare AI Gatewaye',
  'voice.engineBrowser': 'A böngésző saját beszédszolgáltatása',
  'voice.engineBrowserNote':
    'A böngésző szolgáltatásával a hangja a böngésző gyártójához kerül – Chrome-ban a Google-hoz, Safariban az Apple-höz –, nem egy Ön által csatlakoztatott szolgáltatóhoz.',
  'voice.readTitle': 'Felolvasás',
  'voice.read': 'Meghallgatás gomb minden válasznál',
  'voice.readBy': 'Felolvassa',
  'voice.readDevice': 'Az eszköz hangjai (ingyenes)',
  'voice.readDeviceNote':
    'A böngésző hangjainak többsége ezen az eszközön van, és offline is működik; egy online hang (jelölve) elküldi a szöveget a böngésző gyártójának.',
  'voice.online': 'online',
  'voice.readProvider': 'A(z) {provider} egyik hangja',
  'voice.readClone': 'Saját hangja ezen az eszközön',
  'voice.readModel': 'Hangmodell ezen az eszközön',
  'voice.cloneNote':
    'A(z) {voice} angolul olvas ezen az eszközön: semmi nem megy el. Más nyelveket az eszköz lenti hangja olvas. Az első rész eltart egy ideig.',
  'voice.modelNote':
    'A(z) {model} ezen az eszközön olvas a választott hangon: semmi sem megy el, és ingyenes. Az általa nem ismert nyelvet az eszköz lenti hangja olvassa. Az első rész eltart egy ideig.',
  'voice.cloneOther':
    'Saját hangja ezen az eszközön csak angolul beszél: ezt az eszköz hangja olvasta fel.',
  'voice.modelOther': 'A(z) {model} nem beszéli ezt a nyelvet: az eszköz hangja olvasta fel.',
  'voice.readSends':
    'A válasz szövege az Ön kulcsával a(z) {provider} felé megy minden alkalommal, amikor a Meghallgatásra nyom.',
  'voice.readSendsServer':
    'A válasz szövege a szerverére ({provider}) megy minden alkalommal, amikor a Meghallgatásra nyom.',
  'voice.readSendsGateway':
    'A válasz szövege az Ön Cloudflare AI Gatewayén megy át minden alkalommal, amikor a Meghallgatásra nyom.',
  'voice.sttSoundGateway':
    'A hang az Ön Cloudflare AI Gatewayén megy át, csak amikor a mikrofont használja, vagy felvételt csatol. Amit a mikrofon hall, nem marad meg ezen az eszközön.',
  'voice.sttCostCloudflare':
    'A Workers AI a hanganyag percei után számláz: körülbelül $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'A Workers AI a felolvasott szöveg után számláz: $0.015 (aura-1) vagy $0.030 (aura-2) ezer karakterenként.',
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
  'voice.ttsCostLocal': 'Ingyenes: a saját szervered olvas fel.',
  'voice.readFallback':
    'A szervered nem válaszolt, ezért ezt a választ az eszköz hangja olvassa fel.',
  'voice.readReplaced':
    'A(z) {provider} most nem kínál hangot, ezért ezt a választ egy másik hang olvassa fel.',
  'voice.readFailed': 'A felolvasás nem sikerült: {reason}',
  'voice.notTranscript':
    'A modell nem az elhangzottak átiratával válaszolt: válasszon másik beszéd-szöveg modellt a Beállítások → Hang menüben.',
  'voice.unreadable': 'Ez a böngésző nem tudta beolvasni a felvételt.',
  'voice.tooLong': 'A felvétel hosszabb 5 percnél.',
  'voice.pendingStt':
    'A beszédfelismerés {model} modellre van állítva, amely még nincs ezen az eszközön: a diktálás és a „Felváltva” mód ki van kapcsolva, amíg le nem tölti.',
  'voice.pendingRead':
    'A felolvasás {model} modellre van állítva, amely még nincs ezen az eszközön: amíg le nem tölti, az eszköz hangjai olvasnak fel.',
  'voice.pendingSetup':
    'A Beállítások → Hang alatt választott {model} nem futhat ezen az eszközön: válasszon ott másik modellt.',
  'voice.pendingAction': 'Hangbeállítások',
  'talk.title': 'Beszélgetés',
  'talk.lead':
    'Beszéljen szabad kézzel: az asszisztens figyel, hangosan válaszol, majd újra figyel. Az elhangzottak szövegként a csevegésben maradnak. A hangot nem tároljuk.',
  'talk.on': 'Hangbeszélgetés',
  'talk.way': 'A beszéd módja',
  'talk.wayLive': 'Google AI élő közvetítés',
  'talk.wayChain': 'Felismerés és felolvasás',
  'talk.price': 'Percenként körülbelül {price}',
  'talk.priceUnder': 'Percenként kevesebb mint {price}',
  'talk.soundLive': 'A hang az Ön kulcsával a Google AI-hoz kerül, és a Google hangosan válaszol.',
  'talk.soundSent':
    'A hang az Ön kulcsával a(z) {provider} szolgáltatáshoz kerül, hogy szöveggé írja.',
  'talk.soundServer':
    'A hang az Ön kiszolgálójára, a(z) {provider} gépre kerül, hogy szöveggé írja.',
  'talk.soundGateway': 'A hang az Ön Cloudflare AI Gatewayén át jut el a leírásig.',
  'talk.soundHere': 'A beszédet ez az eszköz ismeri fel, a hangját nem küldi sehová.',
  'talk.readBy': 'A válaszokat a(z) {provider} olvassa fel, és megkapja a szövegüket.',
  'talk.readBrowser': 'A válaszokat a böngésző hangjai olvassák fel.',
  'talk.readHere': 'A válaszokat az eszközön lévő hangmodell olvassa fel.',
  'talk.none':
    'Az itteni beszédhez csatlakoztassa a Google AI-t vagy egy beszédfelismerő szolgáltatót, vagy töltsön le beszédmodellt.',
  'talk.name': 'Az asszisztens neve',
  'talk.nameHint': 'Ezen szólíthatja meg. Üres: nincs név.',
  'talk.silence': 'Befejezés ennyi csend után',
  'talk.max': 'Leghosszabb beszélgetés',
  'talk.minutes': '{count} perc',
  'talk.strict': 'A kimondott igenhez szám is kell',
  'talk.strictHint':
    'Beszélgetésben mondja: „igen”, és a hallott számot; Felváltva módban csak gomb engedélyezheti.',
  'talk.needsPress': 'Ezt csak gomb engedélyezheti: a kimondott „igen” nem elég.',
  'talk.bargeIn': 'A felolvasás megszakítása hanggal',
  'talk.bargeInOff': 'Ki',
  'talk.bargeInOffHint':
    'Válasz felolvasása közben a mikrofon ki van kapcsolva. A felolvasást a leállítás gomb fejezi be.',
  'talk.bargeInAuto': 'Okos',
  'talk.bargeInAutoHint':
    'Beszéljen egy-két másodpercig a felolvasás leállításához, és akkor beszéljen, amikor az alkalmazás már figyel: amit a felolvasás közben mond, nem küldi el. Egyetlen rövid szó talán nem elég, és a hangszórónál alig hangosabb hang talán egyáltalán nem állítja le. Egyes hangoknál, például az eszköz saját hangjainál, nem tudja megkülönböztetni az Ön hangját a felolvasástól: ilyenkor a mikrofon zárva marad. Ha a felolvasás hangja nagy késéssel jut vissza, mint sok Bluetooth-hangszórónál, a hangja nem állítja le: használja a leállítás gombot.',
  'talk.bargeInAlways': 'Mindig',
  'talk.bargeInAlwaysHint': 'Fülhallgatóval. Hangszórón az asszisztens magát is hallja.',
  'talk.tasks': 'Több dolog egyszerre',
  'talk.tasksHint':
    'Beszélgetés közben legfeljebb 3 feladat dolgozik a háttérben. Mindegyik kérdez, mielőtt módosít valamit; megkérdezheti, hogy áll, vagy leállíthatja. Kikapcsolva: egyszerre egy dolog.',
  'talk.tasksHintOne':
    'Beszélgetés közben a feladatok a háttérben dolgoznak, egyszerre egy: a többi a sorára vár. Mindegyik kérdez, mielőtt módosít valamit; megkérdezheti, hogy áll, vagy leállíthatja.',
  'talk.taskTokens': 'A feladatok tokenkerete',
  'talk.taskTokensHint':
    'Egy beszélgetés összes feladatára együtt. Ha elfogyott, megkérdezzük, folytassuk-e.',
  'talk.tokens': '{tokens} token',
  'talk.tokensNone': 'Nincs korlát',
  'talk.autopilot': 'Robotpilóta a beszélgetésekben',
  'talk.autopilotHint':
    'A műveletek kérdés nélkül futnak, a visszavonhatatlanok is. Egyszer figyelmeztetés jelenik meg.',
  'talk.consentTitle': 'Elküldhető a hang ide: {provider}?',
  'talk.consentKept':
    'A hangot nem tároljuk. Az elhangzottak a csevegés közönséges üzenetei lesznek.',
  'talk.consentAllow': 'Engedélyezés és indítás',
  'talk.autoTitle': 'Robotpilótán fut',
  'talk.autoSoon':
    'A bejelentés után lefut, ha Ön nem szólal meg. A visszavonáshoz mondja: „{stop}”.',
  'talk.autoIn':
    '{seconds} mp múlva lefut, ha Ön nem szólal meg. A visszavonáshoz mondja: „{stop}”.',
  'talk.stop': 'Leállítás',
  'talk.errorKey':
    'A(z) {provider} kulcsa hiányzik vagy elutasították. Ellenőrizze a „Szolgáltatók” között.',
  'talk.errorOffline': 'Nincs kapcsolat. A beszélgetéshez hálózat kell.',
  'talk.errorStart': 'A beszélgetést nem sikerült elindítani.',
  'talk.modes':
    'Mindkét hangmódot a saját gombja kapcsolja be az üzenetmező alatt. Itt látható, melyik min fut.',
  'talk.change': 'Módosítás',
  'set.title': 'Beállítások',
  'set.back': 'Vissza a csevegéshez',
  'set.closeConfirm': 'Bezárja mentés nélkül? Az űrlapba beírt adatok elvesznek.',
  'set.language': 'Nyelv',
  'set.languageAuto': 'Automatikus: {language}',
  'set.appearance': 'Megjelenés',
  'set.appearanceStandard': 'Alapértelmezett',
  'set.appearanceGlass': 'Üveg',
  'set.appearancePaper': 'Papír',
  'set.appearanceContrast': 'Nagy kontraszt',
  'set.appearanceNote':
    'Az üveg magától tömörré válik, ha az eszközöd kevesebb átlátszóságot vagy nagyobb kontrasztot kér.',
  'set.providers': 'Szolgáltatók',
  'set.operator': 'Ez válaszol a csevegésben',
  'set.useForChat': 'Használat a csevegésben',
  'set.connected': 'Csatlakoztatva',
  'set.connect': 'Csatlakozás',
  'set.recheck': 'Kulcs ellenőrzése',
  'set.replaceKey': 'Kulcs cseréje',
  'set.keyOk': 'A kulcs működik.',
  'set.remove': 'Kulcs eltávolítása',
  'set.removeConfirm': 'Eltávolítja a(z) {provider} kulcsát erről az eszközről?',
  'set.models': 'Modellek',
  'set.subagents': 'Segédügynökök',
  'set.subagentsLead':
    'Az asszisztens segítőket indíthat egy feladat részeire. Ugyanazokon a modelleken futnak, ennek a csevegésnek a keretéből költenek, és változtatás előtt rákérdeznek, ahogy az asszisztens is.',
  'set.tools': 'Eszközök',
  'set.toolsLead': 'Amit az asszisztens maga is meg tud tenni. Amit kikapcsol, azt nem kapja meg.',
  'set.runJs': 'JavaScript futtatása',
  'set.runJsLead': 'Pontos számítások, dátumok és adatfeldolgozás. Hálózati hozzáférés nélkül.',
  'set.runSql': 'SQL-táblák',
  'set.runSqlLead':
    'Memóriában tárolt adatbázis összegzéshez, csoportosításhoz és rangsoroláshoz. Egy feladatig él.',
  'set.workspace': 'Fájlok',
  'set.workspaceLead':
    'Az asszisztens olvassa a fájljait, és újakat ment. Ezen az eszközön maradnak. A kikapcsolás semmit sem töröl.',
  'set.webFetch': 'Webhelyek olvasása',
  'set.webFetchLead': 'Az asszisztens oldalakat nyit meg és elolvassa őket.',
  'set.hosts': 'Webhely címe',
  'set.hostsNote':
    'A {wildcard} az altartományokat is lefedi. Böngészőből csak az ezt engedő webhelyek olvashatók.',
  'set.hostsNoteAccess':
    'A {wildcard} az altartományokat is lefedi. Csak azok a webhelyek olvashatók, amelyek ezt engedik, vagy ahol engedélyezte a bővítményt.',
  'set.hostsSecret': 'Ez jelszónak vagy kulcsnak tűnik.',
  'set.onlyAllowed': 'Csak az engedélyezettek',
  'set.anySite': 'Bármelyik',
  'set.anySiteWarn':
    'Az asszisztens ekkor bármely nyilvános webhelyet elolvashat, egy oldalon pedig lehet az irányítására írt szöveg.',
  'set.hostBad': 'Írjon be egy webcímet, például en.wikipedia.org.',
  'set.hostDuplicate': 'A(z) {host} már szerepel a listán.',
  'set.hostsFull': 'A lista megtelt. Távolítson el egy webhelyet, hogy másikat adhasson hozzá.',
  'set.hostLast':
    'Az utolsó webhely a listán marad. Ha egyet se olvasson, kapcsolja ki az olvasást.',
  'set.hostsAsk':
    'Ha a listán nem szereplő webhelyre van szükség, az asszisztens rákérdez a csevegésben.',
  'set.siteFromChat': 'a csevegésből hozzáadva',
  'set.keyAdd': 'Kulcs hozzáadása',
  'set.keyAddSite': 'Kulccsal rendelkező webhely hozzáadása',
  'set.keySites': 'Kulccsal rendelkező webhelyek',
  'set.keyHeaders': 'Kulcs hozzáadva: {names}',
  'set.keyMissing': 'Hiányzik a kulcs',
  'set.keyWrites': 'Módosíthat adatokat',
  'set.keyListed': 'A webhely magától megjelenik az engedélyezettek listáján.',
  'set.keyHow': 'Hogyan küldje',
  'set.keyBearer': 'Bearer token',
  'set.keyCustom': 'Saját fejléc',
  'set.keyToken': 'Token',
  'set.keySaved': 'Elmentve',
  'set.keyReplace': 'A cseréhez írjon be újat.',
  'set.keyPrivate': 'Az asszisztens nem látja a kulcsot. Csak ide megy: {host}.',
  'set.keyPrivateSite': 'Az asszisztens nem látja a kulcsot. Csak erre a webhelyre megy.',
  'set.keyCors':
    'Itt csak azok a szolgáltatások működnek, amelyek fogadnak böngészőből érkező kéréseket.',
  'set.keyCorsAccess':
    'Ha egy szolgáltatás nem fogad böngészőből érkező kéréseket, nyissa meg a webhelyét egy lapon, és ott engedélyezze a bővítményt.',
  'set.keyMoreHeader': 'Újabb fejléc hozzáadása',
  'set.keyRemoveHeader': 'Fejléc eltávolítása',
  'set.keyWrite': 'Adatok módosításának engedélyezése',
  'set.keyWriteNote':
    'Egyébként az asszisztens csak olvashat. A módosításokat a csevegés szokásos szabályai szerint kell jóváhagyni.',
  'set.keyDeleteSite': 'Webhely törlése',
  'set.keyDelete': 'Kulcs törlése',
  'set.keyDeleteAsk': 'Törli ezt: {host}? A kulcsa is törlődik.',
  'set.keyDeleteLast':
    'A(z) {host} az egyetlen engedélyezett webhely, ezért a listán marad. Csak a kulcsa törlődik.',
  'set.keyBadHost': 'Egyetlen pontos címet írjon be, például api.example.com, * nélkül.',
  'set.keyHasOne': 'Ennek már van kulcsa: {host}.',
  'set.keyTooMany': 'Legfeljebb {max} webhelynek lehet kulcsa.',
  'set.keyNoToken': 'Írja be a tokent.',
  'set.keyNoName': 'Írja be a fejléc nevét.',
  'set.keyBadName': 'A(z) {name} nem fejlécnév.',
  'set.keyRefusedName': 'A böngésző nem engedi beállítani ezt: {name}.',
  'set.keyTwice': 'A(z) {name} kétszer szerepel.',
  'set.keyNoValue': 'Írja be a fejléc értékét.',
  'set.keyBadValue': 'Az érték egyetlen sor latin betűkből, számjegyekből és jelekből.',
  'set.keyManyHeaders': 'Egy webhelyhez legfeljebb {max} fejléc tartozhat.',
  'set.keyNotSaved': 'A kulcsot nem sikerült elmenteni.',
  'chat.siteBlocked':
    'A(z) {host} nem válaszolt a böngészőnek. Itt csak azok a szolgáltatások működnek, amelyek fogadnak böngészőből érkező kéréseket; az is lehet, hogy a webhely nem elérhető.',
  'chat.siteBlockedAccess':
    'A(z) {host} nem válaszolt. Ha nem fogad böngészőből érkező kéréseket, nyissa meg egy lapon, és ott engedélyezze a bővítményt; az is lehet, hogy a webhely nem elérhető.',
  'chat.siteBlockedWrite':
    'A módosítás ettől még megtörténhetett: mielőtt újrapróbálná, ellenőrizze a webhelyen.',
  'set.siteListFull':
    'A webhelyek listája megtelt, ezért a(z) {host} nem lett elmentve. Az asszisztens egyelőre olvashatja, később pedig újra rákérdez.',
  'set.siteNotSaved':
    'A(z) {host} nem volt hozzáadható a webhelyek listájához. Az asszisztens egyelőre olvashatja, később pedig újra rákérdez.',
  'set.ask': 'Kérdések Önhöz',
  'set.askLead': 'Az asszisztens rákérdezhet, ha valami hiányzik neki.',
  'set.approvals': 'Jóváhagyások',
  'set.approvalsLead': 'Mikor kérdezzen egy művelet előtt. Ugyanez a csevegésben is átkapcsolható.',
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
  'set.deleteHeld':
    'Még nem törlődött minden: az adatai még használatban vannak. Zárja be az alkalmazás többi lapját és ablakát, és a törlés magától befejeződik.',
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
  'bk.part.settingsOver': 'Beállítások (a mentésben lévők felváltják az önéit)',
  'bk.part.models': 'Választott modellek: {count}',
  'bk.part.skills': 'Készségek: {count}',
  'bk.part.mcp': 'MCP-kiszolgálók: {count}',
  'bk.part.memory': 'Jegyzetek: {count}',
  'bk.part.lessons': 'Leckék: {count}',
  'bk.part.bad': 'Ez a rész nem ment át az ellenőrzésen, ezért kimarad.',
  'bk.replaceSkills': 'Az azonos nevű készségeim cseréje: {names}',
  'bk.fl.lead': 'A Flutter-alkalmazás készítette. Ami ebben az alkalmazásban nincs, kimarad:',
  'bk.fl.chatSource':
    'Csevegések egy szerveren futó ügynökkel, egyszerű csevegésként térnek vissza: {count}',
  'bk.fl.skillBuiltin': 'Itt beépített készség nevét viselő készségek: {count}',
  'bk.fl.sse': 'MCP-szerverek a régebbi HTTP+SSE protokollon: {count}',
  'bk.fl.deviceChat': 'Annak az eszköznek a csevegőmodellje: töltsön le egyet itt.',
  'bk.fl.backend': 'Az ügynökszerver: itt nem szolgáltató.',
  'bk.fl.look': 'A megjelenés: ez az alkalmazás megtartja a sajátját.',
  'bk.fl.server': 'A szervere címe csak a kulcsokkal együtt tér vissza.',
  'bk.fl.gateway': 'Az átjáró címe csak a kulcsokkal együtt tér vissza.',
  'bk.fl.settings':
    'A Flutter-alkalmazás saját kapcsolói, a kontextusablaka és a lépésenkénti körei, annak az eszköznek a hangja és a kézzel beírt modellek.',
  'bk.fl.keysLeft': 'Itt szolgáltató nélküli kulcsok, kihagyva: {count}',
  'bk.unread': 'Kimaradt, mert a visszaállítás nem tudja átvenni: {count}',
  'bk.leftOut': 'Nincs benne a fájlban, mert a visszaállítás nem venné át ({count}): {names}',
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
  'own.title': 'Saját hang',
  'own.lead':
    'A válaszokat a saját hangoddal is fel lehet olvasni: a szervered ({server}) egy rövid felvételből készíti el, vagy egy már meglévő hangját használja. A felvétel csak ehhez a szerverhez megy, a(z) {url} címre, és sehova máshova.',
  'own.needServer':
    'Előbb kapcsold össze: „{server}” (Beállítások → Szolgáltatók), hogy saját hangot adhass hozzá.',
  'own.how': 'Hogyan',
  'own.howVllm': 'Felvételből (vLLM-Omni)',
  'own.howChatterbox': 'Felvételből (Chatterbox TTS API)',
  'own.howNamed': 'Egy hang, ami már megvan a szerveremen',
  'own.name': 'A hang neve',
  'own.nameHint': 'Betűk, számjegyek, szóközök, pontok, kötőjelek vagy aláhúzások; legfeljebb 40.',
  'own.errTaken': 'Már van ilyen nevű hangod.',
  'own.consent': 'Csak a saját hangodat használd, vagy olyanét, aki engedte, hogy lemásold.',
  'own.chatHint':
    'Vagy a csevegésben: csatolj egy hangfájlt, és kérd: „készítsd el ebből a hangomat”.',
  'own.madeRecord': 'A(z) {name} hang elkészült a felvételedből ezen: {server}.',
  'own.record': 'Felvétel',
  'own.stop': 'Leállítás',
  'own.pick': 'Hangfájl kiválasztása',
  'own.clipHint': 'Legfeljebb {seconds} másodperc, csendes helyen; legfeljebb 10 MB.',
  'own.clipReady': 'A felvétel kész ({size}). Csak a hang elkészítésekor kerül elküldésre.',
  'own.keep': 'A felvétel megtartása ezen az eszközön',
  'own.keepHint':
    'Ki: a felvétel eltűnik, amint a hang elkészült. Be: csak ebben a böngészőben marad meg (mentésben soha), és a hanggal együtt törlődik.',
  'own.create': 'Hang elkészítése',
  'own.add': 'Hang hozzáadása',
  'own.created': 'A(z) {name} hang kész. Válaszd ki fent, a Hang mezőben.',
  'own.createdNotKept': 'A(z) {name} hang kész, de a böngésző nem tudta megtartani a felvételt.',
  'own.failed': 'A hang nem készült el. {reason}',
  'own.errName':
    'Adj nevet a hangnak: betűk, számjegyek, szóközök, pontok, kötőjelek vagy aláhúzások, legfeljebb 40.',
  'own.errClip': 'Vegyél fel egy részletet, vagy válassz egy legfeljebb 10 MB-os hangfájlt.',
  'own.micRefused': 'A mikrofon nem lett engedélyezve.',
  'own.cloned': '{name} (klónozott)',
  'own.onServer': '{name} (a szervereden)',
  'own.kept': 'felvétel itt megtartva',
  'own.deleteAsk':
    'Törlöd: {name}? A felvétel itt törlődik, és a szervered kérést kap a hang törlésére.',
  'own.deleted': '{name} törölve, itt és a szervereden is.',
  'own.deletedNamed': '{name} lekerült erről a listáról; a hang a szervereden marad.',
  'own.deleteUnreached': '{name} itt törölve, de a szervered nem válaszolt: a hang még ott lehet.',
  'dv.title': 'Saját hangja ezen az eszközön',
  'dv.lead':
    'Készítsen hangot néhány másodpercnyi saját felvételéből, és hallgassa a válaszokat vele - itt készül, a grafikus chipen, a Chatterbox által. A felvétel ezen az eszközön marad, és sehová nem megy el. Csak angolul.',
  'dv.leadMany':
    'Készítsen hangot néhány másodpercnyi saját felvételéből, és hallgassa a válaszokat vele - itt készül, a grafikus chipen, a Chatterbox által. A felvétel ezen az eszközön marad, és sehová nem megy el.',
  'dv.model': 'A hangot készítő modell',
  'dv.clipReady': 'A felvétel kész ({size}). Ezen az eszközön marad.',
  'dv.created': 'A(z) {name} hang kész. Fent a Felolvasásnál válassza: „{option}”.',
  'dv.notKept': 'A hang nem készült el: ez a böngésző nem tudta megőrizni a felvételt.',
  'dv.deleted': 'A(z) {name} hang és a felvétele törölve erről az eszközről.',
  'dv.deleteAsk': 'Törli a(z) {name} hangot és a felvételét erről az eszközről?',
  'common.cancel': 'Mégse',
  'common.close': 'Bezárás',
  'common.delete': 'Törlés',
  'common.dismiss': 'Bezárás',
  'common.working': 'Dolgozom…',
  'tune.title': 'Finomhangolás',
  'tune.openFor': 'Finomhangolás: {model}',
  'tune.lead':
    'Haladó. Az alkalmazás mindezt magától beállítja: csak akkor módosítson egy mezőt, ha ez a modell nem működik jól. Minden mező megmondja, mit ad az Automatikus.',
  'tune.optAuto': 'Automatikus',
  'tune.save': 'Mentés',
  'tune.reset': 'Vissza Automatikusra',
  'tune.resetAll': 'Minden vissza Automatikusra',
  'tune.errNumber': 'Írjon be egy egész számot.',
  'tune.errRange': 'Használjon {min} és {max} közötti számot.',
  'tune.window': 'Kontextusablak (token)',
  'tune.windowNote':
    'Mennyit olvas a modell egyszerre. A beszélgetés ehhez igazodik, és tömörül, mielőtt megtelne.',
  'tune.srcProvider': 'Automatikus: ~{tokens} (a szolgáltatótól).',
  'tune.srcAssumed':
    'Automatikus: ~{tokens} (feltételezett: a szerver nem ad meg). Adja meg az ablakot, amellyel a szerver futtatja.',
  'tune.srcDevice': '{tokens} (ezen az eszközön: a modell határozza meg, nem itt).',
  'tune.windowClamped':
    'A szolgáltató ~{tokens} értéket ad meg: nagyobb ablakot elutasítana, ezért ~{tokens} lesz használva.',
  'tune.thinking': 'Gondolkodás',
  'tune.thinkingNote':
    'A gondolkodási tokeneket kimenetként kell fizetni: a magasabb szint nehéz feladatoknál segít, többe kerül és tovább tart.',
  'tune.thinkAutoOn': 'Automatikus: ez a modell alapból magától gondolkodik.',
  'tune.thinkAutoOff': 'Automatikus: semmit nem kérünk; a szolgáltató dönt.',
  'tune.optOff': 'Ki',
  'tune.optLow': 'Alacsony',
  'tune.optMedium': 'Közepes',
  'tune.optHigh': 'Magas',
  'tune.optBudget': 'Tokenkeret',
  'tune.budget': 'Gondolkodási keret (token)',
  'tune.budgetNote':
    'Az Anthropic és a Gemini pontos keretet fogad; a többi szolgáltató Magas szinten gondolkodik.',
  'tune.budgetTooBig':
    'Ez a keret nem fér el ({tokens} alatt kell lennie): „{high}” lesz használva.',
  'tune.cap': 'Egy hívás kimeneti korlátja (token)',
  'tune.capNote': 'A legtöbb, amit egy hívás írhat. Egy hosszú válasz vagy fájl többet igényel.',
  'tune.capAuto':
    'Automatikus: kb. {answer} egy válaszra és {step} egy lépésre (az ablak egy része).',
  'tune.capAutoThinks':
    'Automatikus: nincs korlát, amíg a modell gondolkodik – a szolgáltató korlátja érvényes.',
  'tune.capClamped': 'Az ablak felett (~{tokens}): ~{tokens} lesz használva.',
  'tune.tools': 'Eszközhívások',
  'tune.toolsNote':
    'Natív: a modell saját függvényhívásai. Utasításokon át: JSON a szövegben, amit bármely modell meg tud írni.',
  'tune.toolsAuto': 'Automatikus: {way}.',
  'adv.title': 'Haladó',
  'adv.lead':
    'Hogyan dolgozik az ügynök egy válaszon. Az Automatikus az, amit az alkalmazás magától tesz; csak szükség esetén módosítsa.',
  'adv.compaction': 'Hosszú beszélgetések tömörítése',
  'adv.compactionNote':
    'Mielőtt az ablak megtelik, a korábbi rész összefoglalódik. Ki: egy hosszú csevegés megáll, ha már nem fér el.',
  'adv.threshold': 'Tömörítés ennél (az ablak %-a)',
  'adv.thresholdAuto':
    'Automatikus: {value}%. Alacsonyabb érték korábban tömörít, ami gyakrabban kerül egy összefoglalóba.',
  'adv.summariser': 'Ki írja az összefoglalókat',
  'adv.summariserAuto': 'Automatikus: a válaszokat író modell ({model}).',
  'adv.loopNote':
    'Egy válasz korlátai. Az a futás, amely eléri valamelyiket, a következő lépésnél megáll, és mégis válaszol.',
  'adv.maxPlanSteps': 'Lépések egy tervben',
  'adv.maxIterations': 'Végrehajtott lépések válaszonként',
  'adv.maxRevisions': 'Tervmódosítások válaszonként',
  'adv.maxToolCalls': 'Eszközhívások válaszonként',
  'adv.helpersPerRun': 'Más modellek válaszonként',
  'adv.stepTimeout': 'Egy lépés időkorlátja (másodperc)',
  'adv.maxTotalTokens': 'Tokenkeret válaszonként',
  'adv.auto': 'Automatikus: {value}',
  'adv.noLimit': 'nincs korlát',
  'device.title': 'Modellek ezen az eszközön',
  'device.lead':
    'Modellek, amelyek ebben a böngészőben, ezen az eszközön futnak. Mindegyiket egyszer kell letölteni - a Hugging Face-ről, a csevegőmodellek kódját a GitHubról is -, utána kapcsolat nélkül is működik.',
  'device.chatNote':
    'Az eszköz grafikus chipjén fut (WebGPU). Kisebb és lassabb a felhős modelleknél, rövid emlékezettel a csevegésről. Csak csevegés - képek, webes keresés és hang nélkül.',
  'device.checking': 'Ellenőrizzük, mit tud futtatni ez az eszköz…',
  'device.noWebgpu':
    'A grafikus chipet igénylő modellek - a csevegőmodellek és a Whisper large v3 turbo - nem futhatnak ebben a böngészőben: nincs benne WebGPU. Az új Chrome-ban és Edge-ben, valamint a Safari 26-ban megvan. Semmi sem töltődött le. A beszéd szöveggé alakítása és az alábbi jelentés szerinti keresés nélküle is működik.',
  'device.noAdapter':
    'A grafikus chipet igénylő modellek - a csevegőmodellek és a Whisper large v3 turbo - itt nem futhatnak: ebben a böngészőben van WebGPU, de nincs olyan grafikus chip, amelyet használhatna (lehet, hogy ki van kapcsolva, vagy a chip nem támogatott). Semmi sem töltődött le. A beszéd szöveggé alakítása és az alábbi jelentés szerinti keresés nélküle is működik.',
  'device.memoryUnknown':
    'Ez a böngésző nem árulja el, mennyi memóriája van az eszköznek, ezért csak a legfeljebb {limit} grafikus memóriát igénylő modellek érhetők el.',
  'device.size': 'Letöltés: {size} · {memory} grafikus memória kell hozzá',
  'device.bits': '{bits} bites változat',
  'device.window1k': 'rövid memória: 1024 token',
  'device.math32': 'a 16 bites számokat nem ismerő grafikus chipek változata',
  'device.noF16':
    'Ezen az eszközön nem: a grafikus chipje nem ismeri a 16 bites számokat, amelyek ehhez a változathoz kellenek.',
  'device.tooBig': 'Túl nagy ennek az eszköznek a memóriájához.',
  'device.window': '~{window} tokenes kontextus ezen az eszközön',
  'device.windowTooSmall':
    'Csevegéshez nem: a ~{window} tokenes ablaka túl kicsi az asszisztens utasításaihoz és eszközeihez (neki {need} kell).',
  'device.windowMemory':
    'Csevegéshez nem ezen az eszközön: a grafikus memóriája ennek a modellnek csak ~{window} tokenes ablakot enged, az asszisztensnek pedig {need} kell.',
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
  'mem.lessonSaved': 'Megtanulva',
  'mem.lessonUpdated': 'Lecke frissítve',
  'mem.lessonForgotten': 'Lecke elfelejtve',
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
  'mem.err.forget': 'Nem sikerült törölni. Próbáld újra.',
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
  'pick.model': 'Modell',
  'pick.choose': 'Válasszon modellt…',
  'pick.checking': 'Ellenőrzés…',
  'pick.downloaded': 'Letöltve',
  'pick.download': 'Letöltés · {size}',
  'pick.downloading': 'Letöltés: {percent}%',
  'pick.needsDownload': 'Le kell tölteni · {size}',
  'pick.unavailable': 'Ezen az eszközön nem érhető el: {reason}',
  'pick.why.noWebgpu': 'nincs WebGPU',
  'pick.why.noF16': 'nincs shader-f16',
  'pick.why.memory': 'túl kevés memória',
  'pick.why.memoryUnknown': 'a böngésző nem adja meg a memóriáját',
  'pick.why.unsupported': 'ez a böngésző nem tudja futtatni',
  'pick.why.notChat': 'nem alkalmas csevegésre',
  'pick.redownload': 'Letöltés újra · {size}',
  'pick.needsNote':
    'A(z) {model} már nincs ezen az eszközön (törölve, vagy a böngésző kiürítette). Helyette semmi más nem fut: töltse le újra, vagy válasszon másikat.',
  'pick.manage': 'Letöltések kezelése',
  'pick.keep': 'Jelenlegi választás megtartása',
  'pick.deviceLead':
    'Az eszközön futó modellek ingyenesek, és amin dolgoznak, itt marad. A még le nem töltött modell előbb megmutatja a méretét, licencét és forrását, és a letöltés végén lesz kiválasztva.',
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
  'od.consentImages':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut, a grafikus chipen: a képek leírásai sehová nem mennek el, és ingyenes. Néhány perc alatt egy 384 × 384 képpontos, négyzet alakú képet készít. A futtatókörnyezete ({runtime}) erről a webhelyről jön. Az elkészült kép úgy megy tovább, mint bármely kép: a csevegés modelljéhez, ha az képeket olvas.',
  'od.consentImagesCpu':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut, a processzoron: a képek leírásai sehová nem mennek el, és ingyenes. Néhány perc alatt egy 512 × 512 képpontos, négyzet alakú képet készít. A futtatókörnyezete ({runtime}) erről a webhelyről jön. Az elkészült kép úgy megy tovább, mint bármely kép: a csevegés modelljéhez, ha az képeket olvas.',
  'od.consentImages512':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut, a grafikus chipen: a képek leírásai sehová nem mennek el, és ingyenes. Néhány perc alatt egy 512 × 512 képpontos, négyzet alakú képet készít. A futtatókörnyezete ({runtime}) erről a webhelyről jön. Az elkészült kép úgy megy tovább, mint bármely kép: a csevegés modelljéhez, ha az képeket olvas.',
  'od.consentImages1024':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut, a grafikus chipen: a képek leírásai sehová nem mennek el, és ingyenes. Néhány perc alatt egy 1024 × 1024 képpontos, négyzet alakú képet készít. A futtatókörnyezete ({runtime}) erről a webhelyről jön. Az elkészült kép úgy megy tovább, mint bármely kép: a csevegés modelljéhez, ha az képeket olvas.',
  'od.consentSpeech':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut, a grafikus chipen: a felvétele és a felolvasott szöveg sehová nem megy el, és ingyenes. Csak angolul beszél. A futtatókörnyezete ({runtime}) erről a webhelyről jön.',
  'od.consentSpeechMany':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut, a grafikus chipen: a felvétele és a felolvasott szöveg sehová nem megy el, és ingyenes. A futtatókörnyezete ({runtime}) erről a webhelyről jön.',
  'od.consentReader':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut: a felolvasott szöveg nem megy sehová, és ingyenes. A futtatókörnyezete ({runtime}) erről a webhelyről jön.',
  'od.license': 'Licenc: {license}.',
  'od.imageLicence':
    '{license}: bármilyen jogszerű felhasználás, kereskedelmi is, de nem az A melléklete által tiltott felhasználások - köztük katonai felhasználás, kiskorúak bántalmazása, zaklatás, dezinformáció és megkülönböztetés.',
  'od.imageLicenceRail':
    '{license}: bármilyen jogszerű felhasználás, kereskedelmi is, de nem az A melléklete által tiltott felhasználások - köztük kiskorúak bántalmazása, zaklatás, dezinformáció és megkülönböztetés.',
  'od.imageLicenceGemma':
    '{license}; szövegkódolója, a Gemma 2, a Gemma felhasználási feltételei szerint: bármilyen jogszerű felhasználás, kereskedelmi is, de nem a tiltott felhasználási szabályzata által tiltottak - köztük kiskorúak károsítása, zaklatás, dezinformáció, megszemélyesítés és szexuálisan explicit tartalom.',
  'od.ttsLicence':
    '{license}: bármilyen jogszerű felhasználás, kereskedelmi is, de nem az A melléklete által tiltottak - köztük kiskorúak bántalmazása, dezinformáció, zaklatás, más személy megszemélyesítése a beleegyezése nélkül, és a beszédének nem gépi eredetűként való feltüntetése.',
  'od.heavy':
    'Nagy modell ehhez az eszközhöz: iPhone-on vagy kevés memóriájú eszközön a böngésző futás közben bezárhatja a lapot. Először valami röviddel próbálja ki.',
  'od.download': 'Letöltés ({size})',
  'od.start': 'A modell letöltése ({size})…',
  'od.semNote':
    'Az indexelt fájlok és csevegések szövegét a {model} alakítja vektorokká ezen az eszközön: ehhez semmi nem megy el, és ingyenes. Amit a keresés talál, továbbra is a csevegés modelljéhez kerül, mint bármely szolgáltatónál. Először eltart egy ideig.',
  'od.semSwitchAsk':
    'Átvált erre az eszközön futó modellre: {model}? A teljes indexed újra vektorokká alakul vele – semmi sem kerül elküldésre, de eltart egy ideig –, és az eddig készült vektorok törlődnek.',
  'od.semSwitch': 'Váltás és újrakészítés',
  'od.first': 'A bekapcsoláshoz előbb töltse le a modellt.',
  'od.sttModel': 'Modell ezen az eszközön',
  'od.sttNote':
    'A hangodat a Whisper alakítja szöveggé ezen az eszközön: a felvétel nem megy el, és ingyenes; a szöveg ezután a csevegés modelljéhez kerül, mint bármi, amit begépelsz. A Whisper az alkalmazás nyelvét kapja meg ({language}), és mást nem ismer fel: ha más nyelven diktálnál, válts nyelvet az alkalmazásban ({where}), vagy válassz szolgáltatót. A Whisper base gyorsabb; a Whisper small kevesebbet hibázik (oroszul nagyjából feleannyit), de háromszor nagyobb letöltésben és munkában.',
  'od.sttMissing': 'a modell nincs ezen az eszközön (töltse le a Beállítások → Hang részben)',
  'od.sttFailed':
    'az eszközön lévő modell nem tudott futni (lehet, hogy a böngészőnek kevés a memóriája)',
  'od.sttTimeout': 'az eszközön futó modell túl sokáig dolgozott, és le lett állítva',
  'od.sttAbsent':
    'A beszédfelismerés erre az eszközre van állítva, de a(z) {model} nincs itt - törölték, a böngésző eltávolította, vagy ez egy másik eszköz. Töltsd le lent, vagy válassz szolgáltatót: addig nincs beszédfelismerés.',
  'od.offline': 'Hálózat nélkül is működik: a modell és a futtatókörnyezete itt van tárolva.',
  'od.gpuOnly':
    'A(z) {model} csak a grafikus chipen fut (WebGPU), és ennek a böngészőnek nincs olyan, amelyet használhatna: itt nem kínáljuk - a processzoron túl lassú lenne. Válasszon másik modellt.',
  'od.gpuFirst':
    'A grafikus chipen fut (WebGPU), saját futtatókörnyezettel ({size}) erről az oldalról: az első, ezt igénylő modellel töltődik le, és vele együtt marad meg.',
  'od.sttGpu':
    'A Whisper large v3 turbo hibázik a legkevesebbet a három közül; a grafikus chipen fut (WebGPU), és ez a legnagyobb letöltés ({size}).',
  'od.englishOnly': 'Csak angol',
  'od.languages': 'Nyelvek: {list}',
  'od.languagesMany': 'Mintegy 100 nyelv',
  'od.attribution': 'Szerzőség feltüntetése: {text}',
  'od.f16Only':
    'A(z) {model} 16 bites számítást igényel a grafikus chipen (shader-f16), ami ennek nincs: itt nem érhető el. Válasszon másik modellt.',
  'od.gpuMemoryUnsure':
    'A(z) {model} körülbelül {memory} grafikus memóriát igényel, amit ez a böngésző a letöltés előtt nem tud ellenőrizni: gyengébb grafikus chipen lehet, hogy nem indul el.',
  'od.sttNoteEnglish':
    'A hangodat a {model} alakítja szöveggé ezen az eszközön: a felvétel nem megy el, és ingyenes; a szöveg ezután a csevegés modelljéhez kerül, mint bármi, amit begépelsz. A(z) {model} csak angolul ért: más nyelvhez válassz másik modellt vagy szolgáltatót.',
  'od.sttNoteGiven':
    'A hangodat a {model} alakítja szöveggé ezen az eszközön: a felvétel nem megy el, és ingyenes; a szöveg ezután a csevegés modelljéhez kerül, mint bármi, amit begépelsz. A {model} az alkalmazás nyelvét kapja meg ({language}), és mást nem ismer fel: ha más nyelven diktálnál, válts nyelvet az alkalmazásban ({where}), vagy válassz szolgáltatót.',
  'od.sttNoteAuto':
    'A hangodat a {model} alakítja szöveggé ezen az eszközön: a felvétel nem megy el, és ingyenes; a szöveg ezután a csevegés modelljéhez kerül, mint bármi, amit begépelsz. A(z) {model} maga ismeri fel a nyelvet a sorában felsoroltak közül.',
  'od.sttMore': 'További beszédfelismerő modellek',
  'od.ttsMore': 'Hangmodellek ezen az eszközön',
  'od.mayEvict':
    'A böngésző eltávolíthatja, ha az eszközön kevés a hely - a Safari pedig a Főképernyőhöz nem adott webhelynél 7 nap látogatás nélkül. Újra letölthető.',
  'od.noSpace':
    'Nincs elég hely: a böngésző {free} helyet hagy ennek a webhelynek, a modellnek pedig {size} kell. Szabadíts fel helyet, vagy válassz szolgáltatót.',
  'od.deleteAskSearch':
    'Törlöd a(z) {model} modellt ({size}) erről az eszközről? A jelentés szerinti keresés kikapcsol, és a vektorai törlődnek. Újra letöltheted és bekapcsolhatod.',
  'od.deleteAskVoice':
    'Törlöd a(z) {model} modellt ({size}) erről az eszközről? A beszédfelismerés ezen az eszközön leáll, amíg újra le nem töltöd - egy szolgáltató sem veszi át.',
  'od.deleteAskImages':
    'Törli a(z) {model} modellt ({size}) erről az eszközről? Az eszközön készülő képek leállnak, amíg újra le nem tölti - egyetlen szolgáltató sem veszi át.',
  'od.deleteAskSpeech':
    'Törli a(z) {model} modellt ({size}) erről az eszközről? Az eszközön lévő hangjai nem olvasnak fel, amíg újra le nem tölti; helyettük az eszköz hangja olvas.',
  'od.deleteAskReader':
    'Törlöd a(z) {model} modellt ({size}) erről az eszközről? Nem olvas fel, amíg újra le nem töltöd; helyette az eszköz hangja olvas.',
  'od.cloneFailed':
    'saját hangja ezen az eszközön nem tudta felolvasni (lehet, hogy kevés a memória)',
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
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Kérdez',
  'mcp.mode.askAll': 'Mindig kérdez',
  'mcp.mode.readOnly': 'Csak olvasás',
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
  'outdated.data':
    'Az adatai továbbra is itt vannak, ezen az eszközön. Az alkalmazás egy újabb verziója vette át őket, és ez a régebbi oldal nem tudja olvasni őket. Töltse újra, hogy az újabb verziót kapja.',
  'outdated.still':
    'Ez még mindig a régebbi verzió. Zárja be az alkalmazás többi lapját és ablakát, győződjön meg róla, hogy van hálózat, majd töltse újra.',
  'app.crashed': 'Valami hiba történt ezen a képernyőn.',
  'app.resetChat': 'A csevegés visszaállítása',
  'pwa.offline':
    'Nincs hálózat. Az alkalmazás anélkül is megnyílik, de a válaszokhoz kapcsolat kell a szolgáltatóval.',
  'dec.title': 'Döntések',
  'dec.lead':
    'Egy kis, gyors modell válaszol az ügynök zárt kérdéseire - kell-e terv egy üzenethez, kész-e a munka -, és a csevegés modelljére hagyja őket, ha nem biztos.',
  'dec.off': 'Ki',
  'dec.sends':
    'Minden kérdés - az üzenete, a terv, az eddigi eredmények - az Ön kulcsával megy a(z) {provider} felé.',
  'dec.sendsServer':
    'Minden kérdés az Ön {provider} szerverére megy, amelynek tokenvalószínűségeket (logprobs) kell visszaadnia; az ezt nem adó szervert nem használja.',
  'dec.sendsDevice':
    'Ezen az eszközön válaszol: semmi sem kerül elküldésre. Egy kis osztályozó - csak akkor válaszol, ha biztos.',
  'od.consentDecisions':
    '{size} a Hugging Face-ről (huggingface.co), ebben a böngészőben tárolva ezen az eszközön. Itt fut: amit olvas, azt emiatt sehova sem küldi el. Az ügynök zárt kérdéseire csak akkor válaszol, ha biztos, a többit a csevegés modelljére hagyja. Futtatókörnyezete ({runtime}) erről az oldalról érkezik.',
  'od.deleteAskDecisions':
    'Törli a(z) {model} ({size}) modellt erről az eszközről? Az ezen az eszközön hozott döntések leállnak, amíg újra le nem tölti.',
  'self.chatModel': 'Csevegés modellje',
  'self.roleModel': 'Modell: {role}',
  'self.skill': 'Készség: {name}',
  'self.connectMcp': 'MCP-kiszolgáló csatlakoztatása',
  'self.connectMcpText':
    'A címe alapján vesz fel egy kiszolgálót. A kulcsot vagy a bejelentkezést Ön adja meg, az alkalmazásban.',
  'self.connectMcpNote':
    'Csak megbízható kiszolgálót csatlakoztasson: amit válaszol, a modellhez kerül.',
  'self.serverOff': 'MCP-kiszolgáló kikapcsolása',
  'self.serverOffText':
    'A kiszolgáló a listán marad; az asszisztens többé nem kapja meg az eszközeit.',
  'self.server': 'Kiszolgáló',
  'self.connectProvider': 'A szolgáltató csatlakoztatási űrlapjának megnyitása',
  'self.connectProviderText': 'A kulcsot ott Ön írja be; az asszisztens sosem látja.',
  'self.provider': 'Szolgáltató',
  'self.openSettings': 'Egy beállítási oldal megnyitása',
  'self.openSettingsText': 'Megmutatja az oldalt; magától semmit sem módosít.',
  'self.page': 'Oldal',
  'self.toolsWhere':
    'Minden módosítást lát, mielőtt megtörténik. Az „MCP-kiszolgálók” lapon, az „Alkalmazásbeállítások” alatt állítható.',
}

export default hu
