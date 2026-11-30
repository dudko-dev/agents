import type { Catalog } from '../en.ts'

/** Suomi. Sinuttelu ja passiivi, kuten suomalaisissa sovelluksissa. */
const fi: Catalog = {
  'onb.title': 'Avustajasi, suoraan selaimessa',
  'onb.lead':
    'Yhdistä mallien tarjoaja omalla API-avaimellasi. Avain salataan ja säilytetään tällä laitteella, ja se lähetetään vain tälle tarjoajalle.',
  'onb.pick': 'Valitse tarjoaja',
  'onb.more': 'Voit yhdistää lisää tarjoajia myöhemmin asetuksissa.',
  'prov.google': 'Gemini-mallit. Saatavilla on ilmainen taso.',
  'prov.anthropic': 'Claude-mallit.',
  'prov.openai': 'GPT-mallit.',
  'prov.openrouter': 'Yksi avain monen yrityksen malleihin.',
  'prov.deepseek': 'DeepSeek-mallit.',
  'prov.qwen': 'Alibaba Cloudin Qwen-mallit.',
  'prov.kimi': 'Moonshot AI:n Kimi-mallit.',
  'prov.local':
    'Oma palvelimesi: Ollama, LM Studio, llama.cpp, vLLM. Yleensä ei avainta; jos se on tällä tietokoneella, mikään ei lähde tietokoneelta.',
  'prov.localName': 'Paikallinen palvelin',
  'prov.webllmName': 'Keskustelu tällä laitteella',
  'prov.webllm':
    'Keskustelumalli selaimessasi, ladattu kerran Hugging Facesta ja GitHubista: ei avainta, ja mitä sille kirjoitat, pysyy laitteella. Vain keskustelu - ei kuvia, verkkohakua tai puhetta sen kautta.',
  'key.title': 'Yhdistä {provider}',
  'key.apiKey': 'API-avain',
  'key.getKey': 'Mistä saat avaimen',
  'key.show': 'Näytä',
  'key.hide': 'Piilota',
  'key.connect': 'Yhdistä',
  'key.checking': 'Tarkistetaan…',
  'key.back': 'Takaisin',
  'key.note':
    'Avaimen tarkistamiseksi sovellus pyytää tarjoajalta sen mallien luettelon. Sen jälkeen avain tallennetaan salattuna tähän selaimeen.',
  'key.required': 'Täytä tämä kenttä.',
  'key.region': 'Alue',
  'key.regionHint': 'Avain toimii vain sillä alueella, jolla se on luotu.',
  'key.baseUrl': 'Palvelimen osoite',
  'key.baseUrlHint':
    'Sen OpenAI-yhteensopiva osoite. Pelkkä http vain osoitteissa localhost tai 127.0.0.1.',
  'key.apiKeyOptional': 'API-avain (valinnainen)',
  'key.apiKeyOptionalHint': 'Vain jos palvelin vaatii sen. Se lähetetään vain tähän osoitteeseen.',
  'key.window': 'Konteksti-ikkuna (tokeneina)',
  'key.windowHint':
    'Anna ikkuna, jolla palvelin käynnistettiin (alla oleva ohje kertoo miten). Tyhjä: palvelimen ilmoittama, muuten 4 096.',
  'key.tools': 'Työkalukutsut',
  'key.toolsHint': 'Jos et ole varma, pidä ensimmäinen: se toimii minkä tahansa mallin kanssa.',
  'key.images': 'Kuvat',
  'region.international': 'Kansainvälinen',
  'region.singapore': 'Kansainvälinen (Singapore)',
  'region.china': 'Kiina',
  'region.beijing': 'Kiina (Peking)',
  'opt.toolsPrompted': 'Ohjeiden kautta (mikä tahansa malli)',
  'opt.toolsNative': 'Natiivi funktiokutsu',
  'opt.imagesNo': 'Mallit lukevat vain tekstiä',
  'opt.imagesYes': 'Mallit lukevat myös kuvia',
  'local.note':
    'Osoitteen tarkistamiseksi sovellus pyytää palvelimelta sen malliluettelon. Sitten osoite ja avain tallennetaan salattuina tähän selaimeen.',
  'local.test': 'Testaa yhteys',
  'local.testing': 'Testataan…',
  'local.testOk': 'Palvelin osoitteessa {url} vastaa. Malleja: {count} - {models}',
  'local.help.title': 'Näin käynnistät palvelimesi tätä sivua varten',
  'local.help.intro':
    'Sovellus kutsuu palvelinta suoraan tältä sivulta: mikään ei kulje kenenkään muun kautta. Käynnistä palvelin, salli sille tämä sivu ({origin}) ja kirjoita sen osoite yllä.',
  'local.help.address': 'Osoite:',
  'local.help.allow': 'Salli sille tämä sivu:',
  'local.help.ollamaMac': 'macOS-sovellus: suorita tämä ja käynnistä sitten Ollama uudelleen:',
  'local.help.ollamaLinux':
    'Linux-palvelu: suorita systemctl edit ollama.service, lisää tämä rivi kohtaan [Service], sitten systemctl daemon-reload ja käynnistä Ollama uudelleen:',
  'local.help.lmstudioApp':
    'Sovelluksessa: Developer → Server Settings → Enable CORS. Tai käynnistä palvelin näin:',
  'local.help.llamaNote':
    'Se hyväksyy kaikki sivut, ellei sitä ajeta valinnoilla --tools, --agent tai MCP; uudemmat versiot kuuntelevat porttia 9931.',
  'local.help.window':
    'Aseta konteksti-ikkuna, jota palvelin todella käyttää (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge ja Firefox voivat kysyä, saako tämä sivusto käyttää verkkosi laitteita: salli se.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) ei anna verkkosivuston käyttää tietokoneesi palvelinta: käytä Chromea, Edgeä tai Firefoxia.',
  'local.help.lan':
    'Selaimet ja sovelluksen tietoturvakäytäntö hylkäävät palvelimen verkon toisella koneella (http://192.168…): anna sille https-osoite.',
  'local.help.more': 'Lisää sovelluksen oppaassa',
  'err.unauthorized': 'Tarjoaja ei hyväksynyt avainta (401). Tarkista, että kopioit sen kokonaan.',
  'err.forbidden': 'Avaimella ei ole pääsyä tähän (403). Tarkista sen oikeudet.',
  'err.rateLimited':
    'Tarjoaja kieltäytyy toistaiseksi (429): liikaa pyyntöjä tai kiintiö on käytetty.',
  'err.noBalance':
    'Tarjoaja kieltäytyi: tilin saldo on käytetty loppuun ({status}). Lisää saldoa tarjoajalla ja yritä uudelleen.',
  'err.contentFilter':
    'Tarjoajan sisältösuodatin hylkäsi tämän pyynnön ({status}). Muotoile se toisin ja yritä uudelleen.',
  'err.notFound': 'Tarjoaja ei tunne tätä osoitetta (404).',
  'err.server': 'Tarjoaja vastasi virheellä ({status}). Yritä hetken päästä uudelleen.',
  'err.network':
    'Tarjoajaan ei saatu yhteyttä. Tarkista yhteys; myös selainlaajennus voi estää pyynnön.',
  'err.offline': 'Ei verkkoyhteyttä. Yhdistä ja yritä uudelleen.',
  'err.noModels':
    'Avain toimii, mutta tarjoajalla ei ole keskustelumallia, joka osaa kutsua työkaluja.',
  'err.badResponse': 'Tarjoaja vastasi eri tavalla kuin sovellus odotti.',
  'err.invalidCredential':
    'Osa tiedoista ei ole palveluntarjoajan käyttämässä muodossa. Tarkista ne ja yritä uudelleen.',
  'err.localUnreachable':
    'Osoitteessa {url} mikään ei vastannut. Tarkista, että palvelin on käynnissä tässä osoitteessa ja portissa. Safarissa verkkosivusto ei pääse tietokoneellesi: käytä Chromea, Edgeä tai Firefoxia.',
  'err.localCors':
    'Palvelin osoitteessa {url} vastasi mutta hylkäsi tämän sivun (CORS). Salli sille {origin} - {fix} - ja käynnistä se uudelleen.',
  'err.localBlocked':
    'Selain ei anna tämän sivuston käyttää osoitetta {url}. Salli verkon tai tämän laitteen käyttö sivuston asetuksissa (osoiterivin vieressä) ja yritä uudelleen.',
  'err.localUrlInvalid':
    'Tämä ei ole palvelimen osoite. Kirjoita esimerkiksi http://localhost:11434/v1.',
  'err.localUrlScheme': 'Vain http://- ja https://-osoitteita voi käyttää.',
  'err.localUrlInsecure':
    'Pelkkä http toimii vain osoitteissa localhost tai 127.0.0.1 (tämä tietokone): muualla selaimet hylkäävät sen https-sivulta, kuten myös sovelluksen tietoturvakäytäntö. Käytä toisen koneen palvelimelle https:ää.',
  'err.localUrlUserinfo':
    'Älä laita käyttäjänimeä tai salasanaa osoitteeseen: kirjoita avain sen omaan kenttään.',
  'err.localUrlQuery': 'Kirjoita osoite ilman merkkejä ? tai #.',
  'err.localUrlOutside':
    'Sovellus ei lähettänyt pyyntöä palvelimen osoitteen ({base}) ulkopuolelle: vain se osoite saa avaimen.',
  'err.localWindow': 'Konteksti-ikkuna on tokenien määrä, vähintään 2 048.',
  'err.localNoModels':
    'Palvelin vastaa, mutta siinä ei ole keskustelumallia. Lataa ensin jokin (esimerkiksi ollama pull llama3.2).',
  'err.localRun':
    'Paikallinen palvelimesi ei vastannut. Tarkista, että se on yhä käynnissä ja sallii tämän sivun (Asetukset → Tarjoajat → Paikallinen palvelin).',
  'err.run':
    'Vastausta ei voitu viedä loppuun. Yritä uudelleen; jos sama toistuu, tarkista palveluntarjoaja ja sen mallit asetuksista.',
  'tiers.title': 'Mallit',
  'tiers.providerTitle': '{provider}: mallit',
  'tiers.lead': 'Valittu sinulle siitä, mitä {provider} tarjoaa. Voit vaihtaa minkä tahansa.',
  'tiers.leadAll':
    'Valittu sinulle siitä, mitä tarjoajasi tarjoavat. Jokaiseen rooliin voi valita minkä tahansa niiden mallin.',
  'tiers.providerLead':
    'Malli, jonka {provider} antaa kullekin roolille. Valitse jokin sen malleista käyttääksesi sitä tässä roolissa.',
  'tiers.allRoles': 'Roolit kaikilta tarjoajilta',
  'tiers.smart': 'Älykäs',
  'tiers.smartHint': 'Suunnittelee työn ja kirjoittaa vastauksen.',
  'tiers.medium': 'Tasapainoinen',
  'tiers.mediumHint': 'Tekee suurimman osan työstä.',
  'tiers.cheap': 'Nopea',
  'tiers.single':
    'Keskustelu käyttää kaikkeen mallia {model}. Nämä kolme ovat taas käytössä, kun valitset keskustelussa ”Automaattinen”.',
  'tiers.cheapHint': 'Yksinkertaiset vaiheet edullisimmin.',
  'tiers.acrossHint':
    'Jokainen rooli valitaan kaikista tarjoajistasi: vahvin malli rooliin ”Älykäs”, edullisin laatuunsa nähden rooliin ”Tasapainoinen”, halvin rooliin ”Nopea”. Jokainen kutsu menee omalle tarjoajalleen sen omalla avaimella.',
  'tiers.fallback':
    'Valintasi {model} ({provider}) ei ole nyt käytettävissä, joten tähän rooliin käytetään automaattista valintaa.',
  'tiers.inUse': 'Käytössä',
  'tiers.inUseHere': 'Käytössä',
  'tiers.inUseElsewhere': 'Käytössä: {model} · {provider}',
  'tiers.auto': 'Automaattinen',
  'tiers.chooseHere': 'Valitse malli…',
  'tiers.window': 'konteksti {tokens} tokenia',
  'tiers.count': { one: '{count} sopiva malli', other: '{count} sopivaa mallia' },
  'tiers.reused':
    'Tällä tarjoajalla on alle kolme sopivaa mallia, joten yksi malli hoitaa useamman roolin.',
  'tiers.updated': 'Luettelo {date}',
  'tiers.refresh': 'Päivitä luettelo',
  'tiers.continue': 'Aloita keskustelu',
  'unavail.message': '{model} ({tier}) ei ole käytettävissä tällä avaimella.',
  'unavail.noBalance': '{model} ({tier}): {provider}-tilin saldo on käytetty loppuun.',
  'unavail.refused': '{model} ({tier}): {provider} ei hyväksynyt avainta.',
  'unavail.action': 'Valitse toinen malli',
  'reason.newest': 'uusin {family}',
  'reason.newestPreview': 'uusin {family}, esiversio',
  'reason.cheapest': 'halvin työkaluja käyttävistä',
  'reason.priciest': 'kallein, joten luultavasti kyvykkäin',
  'reason.middle': 'hinnaltaan kahden muun välissä',
  'reason.nearest': 'lähin jäljellä olevista',
  'reason.reused': 'sama kuin ”{tier}”',
  'reason.only': 'ainoa sopiva malli',
  'reason.override': 'oma valintasi',
  'reason.across': '{reason}, tarjoajiesi paras tähän rooliin',
  'chat.emptyTitle': 'Miten voin auttaa?',
  'chat.emptyLead':
    'Kysy millä kielellä tahansa. Tarkkoja vastauksia varten, kuten summia, päivämääriä tai luettelon siistimistä, voin ajaa pienen ohjelman.',
  'chat.try1': 'Montako päivää on vuoden loppuun?',
  'chat.try2':
    'Järjestä tämä luettelo ja poista toistot: päärynä, omena, viikuna, omena, kiivi, päärynä',
  'chat.try3': 'Auta minua kirjoittamaan kohtelias kieltäytyminen kutsusta',
  'chat.settings': 'Asetukset',
  'chat.provider': 'Tarjoaja',
  'chat.auto': 'Automaattinen',
  'chat.autoAcross': 'Automaattinen kaikista tarjoajista',
  'chat.autoAcrossShort': 'Automaattinen · kaikki',
  'chat.allModels': 'Kaikki mallit…',
  'files.add': 'Lisää tiedostoja',
  'files.downloadAll': 'Lataa kaikki (.zip)',
  'files.clear': 'Poista kaikki tiedostot',
  'files.clearConfirm': 'Poistetaanko kaikki tiedostot tältä laitteelta? Tätä ei voi perua.',
  'files.note': 'Tiedostot pysyvät tässä selaimessa. Avustaja voi lukea niitä ja kirjoittaa uusia.',
  'files.tooLarge': '{name} on suurempi kuin {mb} Mt, joten sitä ei lisätty.',
  'files.tooManyPixels': 'Kuvassa {name} on yli {mp} megapikseliä, joten sitä ei lisätty.',
  'files.originalNotKept':
    '{name} on suurempi kuin {mb} Mt, joten tälle laitteelle tallennettiin vain sen teksti - alkuperäistä ei tallennettu.',
  'files.quota':
    'Tässä selaimessa ei ole enää tilaa tiedostolle {name}. Poista joitakin tiedostoja ja yritä uudelleen.',
  'files.failed': 'Tiedostoa {name} ei voitu tallentaa.',
  'files.zipTooLarge':
    'Tiedostot ovat yhteensä yli {mb} Mt: se on liikaa yhdelle arkistolle tässä selaimessa. Lataa ne yksi kerrallaan.',
  'files.zipFailed': 'Arkistoa ei voitu luoda.',
  'pdf.scanSeen': 'Skannaus · sivuja, jotka avustaja näkee: {shown}/{total}',
  'pdf.scanNoImages': 'Skannaus · tämä keskustelumalli ei lue kuvia, joten avustaja ei näe sitä',
  'pdf.mixedSeen': 'Skannatut sivut, jotka avustaja näkee kuvina: {shown}/{pages}',
  'pdf.mixedNoImages': 'Skannatut sivut, joita tämä keskustelumalli ei voi lukea: {pages}',
  'pdf.scanReading': 'Luetaan skannausta {name}: sivu {page}/{total}',
  'pdf.scanStop': 'Pysäytä',
  'pdf.scanUnreadable': 'Tämä PDF on skannaus, eikä yhtäkään sen sivua voitu lukea kuvana.',
  'pdf.scanProtected':
    'Tämä PDF on suojattu salasanalla tai rajoitettu, joten sen skannattuja sivuja ei voi lukea täällä. Ilman suojausta tallennetun kopion (esimerkiksi PDF-tiedostoksi tulostetun) voi lukea.',
  'pdf.scanStopped': 'Pysäytetty: tiedostosta {name} ei liitetty mitään.',
  'pdf.failed':
    'Tätä PDF-tiedostoa ei voitu lukea. Se voi olla vioittunut, salasanalla suojattu tai liian suuri.',
  'att.noImages':
    'Keskustelumalli ei osaa lukea kuvia. Valitse toinen malli Asetuksista tai kuvaile kuva sanoin.',
  'att.noFiles':
    'Keskustelumalli ei osaa lukea tämäntyyppistä tiedostoa. Liitä sen sijaan tiedoston teksti.',
  'img.title': 'Kuvat',
  'img.lead':
    'Avustaja voi luoda kuvia yhdistetyn palveluntarjoajan kuvamallilla. Jokainen kuva maksetaan avaimellasi.',
  'img.off': 'Pois',
  'img.model': 'Kuvamalli',
  'img.auto': 'Automaattinen: {model}',
  'img.none':
    'Mikään yhdistetyistä palveluntarjoajista ei voi luoda kuvia täällä. Google AI, OpenAI ja OpenRouter voivat.',
  'img.noModel': 'Tällä palvelun {provider} avaimella ei ole yhtään kuvamallia.',
  'img.pictures': 'Kun pyydän kuvaa',
  'img.picturesAsk': 'Kysy minulta',
  'img.picturesGenerate': 'Luo aina',
  'img.picturesDraw': 'Piirrä aina',
  'img.picturesNote':
    '”Kysy minulta”: kerran keskustelua kohden avustaja kysyy, luodaanko kuva (se kuluttaa tämän avaimen kuvakiintiötä) vai piirretäänkö se SVG:nä.',
  'img.references':
    'Kun pyydät kuvaa itsestäsi tai jostain, mitä näytät (liitetty valokuva, kuva tiedostoistasi), avustaja lähettää sen kuvan kuvauksen kanssa palveluun {provider}, jotta tulos muistuttaa sitä.',
  'img.noReferences':
    'Tämä kuvamalli toimii vain sanojen varassa: se ei voi käyttää liitettyä valokuvaa, joten kuva sinusta ei näytä sinulta.',
  'img.refused': 'Kuvaa ei luotu. {reason}',
  'search.title': 'Verkkohaku',
  'search.lead':
    'Avustaja voi etsiä tietoa verkosta, kun kysymys vaatii ajankohtaisia tietoja. Tulokset näkyvät sen vaiheen alla, ja vastaus viittaa niihin; tulos avautuu uudelle välilehdelle. Sovellus itse ei hae yhtään sivua.',
  'search.on': 'Hae verkosta',
  'search.model': 'Hakeva malli',
  'search.noModel': 'Tällä {provider}-avaimella ei ole mallia, joka osaa hakea.',
  'search.sends':
    'Haku lähettää palveluun {provider} vain avustajan kirjoittaman hakulauseen - ei koskaan keskusteluasi tai tiedostojasi - {provider}-avaimellasi.',
  'search.costGoogle':
    'Jokainen haku on lyhyt Gemini-kutsu Google Searchin kanssa. Googlen ilmaistaso sallii noin 20 hakua päivässä mallia ja avainta kohden; joillakin malleilla ja uudemmilla tileillä ei ole ilmaisia hakuja.',
  'search.costAnthropic':
    'Anthropic veloittaa 10 USD 1 000 haulta. Tilin ylläpitäjä voi poistaa verkkohaun käytöstä.',
  'search.costOpenai': 'OpenAI veloittaa 10 USD 1 000 haulta päättelevällä mallilla, 25 USD ilman.',
  'search.costOpenrouter':
    'OpenRouter veloittaa jokaisen haun krediiteistäsi (noin 0,007 USD Exa-haulla), myös ilmaisella mallilla.',
  'search.costKimi': 'Moonshot AI veloittaa 0,005 USD haulta.',
  'search.costQwen':
    'Model Studio veloittaa jokaisesta hausta: 10 USD 1 000 haulta Singaporessa, noin 0,57 USD 1 000 haulta Pekingissä.',
  'search.tokens':
    'Hakumallin tokenit tulevat lisäksi; ne lasketaan vastauksen kulutukseen, hakukohtaiset maksut eivät.',
  'search.failed': 'Verkkohaku ei toteutunut ({model}). {reason} Vastaus jatkui ilman sitä.',
  'search.quota':
    'Tämän mallin hakukiintiö tällä avaimella on toistaiseksi käytetty ({status}), tai avaimen sopimukseen ei kuulu sitä.',
  'search.notOffered':
    'Tämä malli ei ole tämän avaimen käytettävissä ({status}): valitse hakuun toinen malli.',
  'search.disabled':
    'Verkkohaku on poistettu käytöstä tältä tililtä; sen ylläpitäjä voi ottaa sen käyttöön.',
  'search.action': 'Verkkohaun asetukset',
  'voice.title': 'Ääni',
  'voice.lead': 'Puhu kirjoittamisen sijaan ja kuuntele vastaukset.',
  'voice.stt': 'Puhe tekstiksi',
  'voice.sttNone':
    'Mikään palveluntarjoajistasi ei muuta täällä puhetta tekstiksi (Google, OpenAI ja OpenRouter muuttavat).',
  'voice.sttModel': 'Puhe tekstiksi -malli',
  'voice.sttSends':
    'Äänitys menee palveluun {provider} avaimellasi vain, kun käytät mikrofonia. Sitä ei säilytetä laitteella, ellet lähetä sitä ääniviestinä.',
  'voice.sttCostOpenai':
    'OpenAI laskuttaa äänen minuuttien mukaan: noin $0.003 (gpt-4o-mini-transcribe) – $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google laskuttaa äänen mallin syötetokeneina (noin 25 sekunnissa); ilmaisella avaimella on päiväraja.',
  'voice.sttCostOpenrouter':
    'Tällä laitteella tallenne muunnetaan WAV-tiedostoksi; OpenRouter välittää sen valitun mallin omalle palveluntarjoajalle, jota pyydetään kirjoittamaan vain se, mitä sanottiin. Se laskutetaan mallin äänisyötteenä OpenRouterin sille ilmoittamin hinnoin.',
  'voice.dictation': 'Sanelu: mikrofoni viestikentässä',
  'voice.engine': 'Tunnistaja',
  'voice.engineProvider': '{provider}, omalla avaimellasi',
  'voice.engineBrowser': 'Selaimen oma puhepalvelu',
  'voice.engineBrowserNote':
    'Selaimen palvelua käytettäessä äänesi menee selaimen valmistajalle – Googlelle Chromessa, Applelle Safarissa – eikä yhdistämällesi palveluntarjoajalle.',
  'voice.messages': 'Ääniviestit',
  'voice.messagesNote':
    '{provider} muuttaa ääniviestin tekstiksi ennen kuin avustaja lukee sen; äänitys säilytetään tiedostojesi kanssa.',
  'voice.readTitle': 'Ääneen lukeminen',
  'voice.read': 'Kuuntele-painike jokaisessa vastauksessa',
  'voice.readBy': 'Lukija',
  'voice.readDevice': 'Tämän laitteen äänet (maksuton)',
  'voice.readDeviceNote':
    'Useimmat selaimen äänet ovat tällä laitteella ja toimivat ilman verkkoa; verkkoääni (merkitty) lähettää tekstin selaimen valmistajalle.',
  'voice.online': 'verkossa',
  'voice.readProvider': 'Palvelun {provider} ääni',
  'voice.readSends':
    'Vastauksen teksti menee palveluun {provider} avaimellasi aina, kun painat Kuuntele.',
  'voice.ttsModel': 'Teksti puheeksi -malli',
  'voice.ttsCostOpenai':
    'OpenAI laskuttaa luetusta tekstistä: noin $0.015 minuutilta (gpt-4o-mini-tts), $15 miljoonalta merkiltä (tts-1).',
  'voice.ttsCostGoogle':
    'Google laskuttaa puheen mallin tulostetokeneina; ilmaisella avaimella on päiväraja.',
  'voice.voice': 'Ääni',
  'voice.voiceDefault': 'selaimen oletus',
  'voice.noDeviceVoice':
    'Tällä selaimella ei ole ääntä tälle kielelle: vastaukset luetaan sen oletusäänellä.',
  'voice.cannotRead':
    'Tämä selain ei osaa lukea ääneen. Valitse palveluntarjoajan ääni tai toinen selain.',
  'voice.failed': 'Puhe tekstiksi ei toiminut: {reason}',
  'voice.readFailed': 'Ääneen lukeminen ei toiminut: {reason}',
  'voice.notTranscript':
    'Malli ei vastannut litteroinnilla siitä, mitä sanottiin: valitse toinen puhe tekstiksi -malli kohdassa Asetukset → Ääni.',
  'voice.unreadable': 'Tämä selain ei pystynyt lukemaan tallennetta.',
  'voice.tooLong': 'Tallenne on yli 5 minuutin pituinen.',
  'set.title': 'Asetukset',
  'set.back': 'Takaisin keskusteluun',
  'set.closeConfirm': 'Suljetaanko tallentamatta? Lomakkeeseen kirjoittamasi häviää.',
  'set.language': 'Kieli',
  'set.languageAuto': 'Automaattinen: {language}',
  'set.providers': 'Tarjoajat',
  'set.operator': 'Vastaa keskustelussa',
  'set.useForChat': 'Käytä keskustelussa',
  'set.connected': 'Yhdistetty',
  'set.connect': 'Yhdistä',
  'set.recheck': 'Tarkista avain',
  'set.keyOk': 'Avain toimii.',
  'set.remove': 'Poista avain',
  'set.removeConfirm': 'Poistetaanko tarjoajan {provider} avain tältä laitteelta?',
  'set.models': 'Mallit',
  'set.data': 'Tietosi',
  'set.dataText':
    'Avaimet, keskustelut ja asetukset pysyvät tässä selaimessa. Viestisi menevät vain niille tarjoajille, joiden mallit vastaavat keskustelussa, kullekin sen omalla avaimella.',
  'set.dataFiles':
    'Myös lisäämäsi ja avustajan kirjoittamat tiedostot säilytetään tässä selaimessa, ja ne poistetaan kaiken muun mukana.',
  'set.deleteAll': 'Poista kaikki tältä laitteelta',
  'set.deleteAllText':
    'Poistaa tästä selaimesta avaimesi, keskustelusi, malliluettelosi ja asetuksesi sekä sovelluksen offline-kopion. Palveluntarjoajat eivät säilytä mitään tästä.',
  'set.deleteAllConfirm':
    'Poistetaanko avaimesi, keskustelusi, malliluettelosi ja asetuksesi tältä laitteelta? Tätä ei voi perua.',
  'legal.note': 'Maksuton ja avointa lähdekoodia, tarjotaan sellaisenaan, ilman takuuta.',
  'legal.terms': 'Käyttöehdot',
  'legal.support': 'Tue projektia',
  'set.deleteAllGo': 'Poista kaikki',
  'bk.backUpFirst': 'Varmuuskopioi ensin',
  'bk.title': 'Varmuuskopio',
  'bk.lead':
    'Yksi tiedosto, jossa ovat keskustelusi, asetuksesi, valitut mallit, taidot ja MCP-palvelimet – ja halutessasi myös tiedostosi ja avaimesi. Säilytä se tämän selaimen ulkopuolella: Tiedostot-appissa, pilvessä tai tietokoneella.',
  'bk.ios':
    'iPhonessa ja iPadissa jokaisella Koti-valikkoon lisätyllä sovelluksen kopiolla on omat avaimet, keskustelut ja tiedostot: uudelleen lisätty kopio alkaa tyhjänä, ja kopion poistaminen poistaa sen sisällön. Kun siirryt uuteen kopioon, varmuuskopioi vanhassa ja palauta uudessa.',
  'bk.last': 'Viimeisin varmuuskopio: {date}',
  'bk.never': 'Viimeisin varmuuskopio: ei vielä',
  'bk.backUp': 'Varmuuskopioi',
  'bk.restore': 'Palauta varmuuskopiosta',
  'bk.start': 'Tuletko sovelluksen toisesta kopiosta? Palauta sen varmuuskopio tässä.',
  'bk.includeFiles': 'Mukaan myös tiedostot',
  'bk.filesCount': 'Tiedostot: {count}, {size}',
  'bk.passphraseTitle': 'Avaimet (valinnainen)',
  'bk.passphrase': 'Salalause',
  'bk.passphraseAgain': 'Salalause uudelleen',
  'bk.passphraseHint':
    'Vähintään {min} merkkiä. Muutama toisiinsa liittymätön sana on helppo muistaa ja vaikea arvata.',
  'bk.strength.weak': 'Vahvuus: heikko',
  'bk.strength.fair': 'Vahvuus: kohtalainen',
  'bk.strength.strong': 'Vahvuus: vahva',
  'bk.noKeys':
    'Ilman salalausetta avaimet eivät ole tässä varmuuskopiossa – syötät ne uudelleen palautuksen jälkeen.',
  'bk.withKeys':
    'Avaimesi ja MCP-otsakkeiden arvot tulevat varmuuskopioon tällä salalauseella salattuina. Ilman sitä kukaan ei voi lukea niitä, ei edes tämä sovellus. Säilytä salalause erillään tiedostosta.',
  'bk.oauthNote':
    'MCP-palvelimille kirjautumiset eivät koskaan ole varmuuskopiossa: kirjaudu uudelleen palautuksen jälkeen.',
  'bk.download': 'Lataa varmuuskopio',
  'bk.saved': 'Tallennettu nimellä {name}. Säilytä se tämän selaimen ulkopuolella.',
  'bk.err.short': 'Salalause on lyhyempi kuin {min} merkkiä.',
  'bk.err.mismatch': 'Salalauseet eivät ole samat.',
  'bk.err.files':
    'Tiedostosi ovat yhteensä yli {mb} Mt: liikaa yhteen varmuuskopioon. Poista valinta ”Mukaan myös tiedostot” tai poista ensin joitakin tiedostoja.',
  'bk.err.failed': 'Varmuuskopiota ei voitu tehdä. Mitään ei tallennettu.',
  'bk.restoreLead':
    'Valitse tämän sovelluksen tekemä varmuuskopio. Mitään ei kirjoiteta, ennen kuin olet nähnyt, mitä siinä on.',
  'bk.choose': 'Valitse varmuuskopiotiedosto',
  'bk.made': 'Tehty {date}.',
  'bk.part.chats': 'Keskustelut: {count}',
  'bk.part.settings': 'Asetukset (omasi korvataan)',
  'bk.part.models': 'Valitut mallit: {count}',
  'bk.part.skills': 'Taidot: {count}',
  'bk.part.mcp': 'MCP-palvelimet: {count}',
  'bk.part.memory': 'Muistiinpanoja: {count}',
  'bk.part.lessons': 'Oppeja: {count}',
  'bk.part.bad': 'Tämä osa ei läpäissyt tarkistuksia, ja se jätetään pois.',
  'bk.replaceSkills': 'Korvaa samannimiset taitoni: {names}',
  'bk.merge':
    'Keskustelut ja tiedostot lisätään omiesi rinnalle, eikä mitään omaasi kirjoiteta yli. Molemmissa oleva keskustelu jää uudempaan versioonsa.',
  'bk.keysInside': 'Avaimet ovat tässä varmuuskopiossa salalauseen suojaamina.',
  'bk.keysOutside': 'Avaimet eivät ole tässä varmuuskopiossa – syötät ne uudelleen.',
  'bk.keysPassphrase': 'Varmuuskopion salalause',
  'bk.restoreNow': 'Palauta',
  'bk.restoreNoKeys': 'Palauta ilman avaimia',
  'bk.err.notBackup': 'Tämä tiedosto ei ole tämän sovelluksen varmuuskopio.',
  'bk.err.damaged':
    'Tämä varmuuskopio on vaurioitunut tai sitä on muutettu, eikä sitä voi lukea. Mitään ei palautettu.',
  'bk.err.tooLarge': 'Tämä tiedosto on suurempi kuin tämän sovelluksen varmuuskopio voi olla.',
  'bk.err.newer':
    'Tämän varmuuskopion teki sovelluksen uudempi versio. Lataa sovellus uudelleen päivittääksesi sen ja yritä sitten uudelleen.',
  'bk.err.needPassphrase': 'Kirjoita varmuuskopion salalause tai palauta ilman avaimia.',
  'bk.err.passphrase': 'Tämä salalause ei avaa tämän varmuuskopion avaimia. Mitään ei palautettu.',
  'bk.err.write':
    'tätä osaa ei voitu kirjoittaa (onko tallennustila täynnä?), eikä siitä säilytetty mitään.',
  'bk.done': 'Palautettu. Käynnistä sovellus uudelleen nähdäksesi kaiken.',
  'bk.res.chats': 'Keskustelut: lisätty {added}, päivitetty {updated}, ennallaan {kept}.',
  'bk.res.files':
    'Tiedostot: lisätty {added} (niistä {renamed} samannimisen tiedoston rinnalle), jo olemassa {same}.',
  'bk.res.skills': 'Taidot: lisätty {added}, korvattu {replaced}, omiasi säilytetty {kept}.',
  'bk.res.mcp': 'MCP-palvelimet: lisätty {added}, jo olemassa {kept}.',
  'bk.res.mcpAllow':
    'Palautetut MCP-palvelimet tuovat takaisin ”Salli aina” -luvan osalle työkaluistaan ({count}). Tarkista ne kohdassa Asetukset, MCP-palvelimet.',
  'bk.res.memory': 'Muistiinpanoja: {added} lisätty, {kept} oli jo täällä.',
  'bk.res.memoryFull': 'Muistiinpanoja on enimmäismäärä: {count} jätettiin pois.',
  'bk.res.lessons': 'Oppeja: {added} lisätty, {kept} oli jo täällä.',
  'bk.res.lessonsFull': 'Oppeja on enimmäismäärä: {count} jätettiin pois.',
  'bk.res.models': 'Valitut mallit: palautettu.',
  'bk.res.settings': 'Asetukset: palautettu.',
  'bk.res.keys': 'Avaimet: palautettu {added}, säilytetty {kept} (tällä laitteella on omansa).',
  'bk.res.noKeys': 'Avaimia ei palautettu: syötä ne uudelleen kohdassa Asetukset, Tarjoajat.',
  'bk.res.signIn':
    'Kirjautumista vaativat MCP-palvelimet: kirjaudu uudelleen kohdassa Asetukset, MCP-palvelimet.',
  'bk.res.noHeaders':
    'MCP-palvelimet, joiden otsakearvot eivät olleet varmuuskopiossa, eivät saa yhteyttä: poista ne ja lisää ne uudelleen arvoineen.',
  'bk.restart': 'Käynnistä sovellus uudelleen',
  // ── skills and MCP servers ──
  'set.tabApp': 'Sovellus ja tiedot',
  'common.cancel': 'Peruuta',
  'device.title': 'Mallit tällä laitteella',
  'device.lead':
    'Keskustele mallin kanssa, joka toimii tässä selaimessa laitteen grafiikkapiirillä (WebGPU): lataa se kerran Hugging Facesta ja GitHubista, niin se toimii myös ilman verkkoa. Pienempi ja hitaampi kuin pilvimallit, ja sen muisti keskustelusta on lyhyt. Vain keskustelu - ei kuvia, verkkohakua tai puhetta sen kautta.',
  'device.checking': 'Tarkistetaan, mitä tämä laite pystyy ajamaan…',
  'device.noWebgpu':
    'Tämä selain ei voi ajaa mallia tällä laitteella: siinä ei ole WebGPU:ta. Uusissa Chromessa ja Edgessä sekä Safari 26:ssa se on. Mitään ei ladattu.',
  'device.noAdapter':
    'Tässä selaimessa on WebGPU, mutta ei grafiikkapiiriä, jota se voisi käyttää mallille (se voi olla pois päältä, tai piiriä ei tueta). Mitään ei ladattu.',
  'device.memoryUnknown':
    'Tämä selain ei kerro, paljonko laitteessa on muistia, joten tarjolla on vain malleja, jotka tarvitsevat enintään {limit} grafiikkamuistia.',
  'device.size': 'Lataus {size} · tarvitsee {memory} grafiikkamuistia',
  'device.bits': '{bits}-bittinen versio',
  'device.window1k': 'lyhyt muisti: 1 024 tokenia',
  'device.math32': 'versio grafiikkapiireille ilman 16-bittisiä lukuja',
  'device.noF16':
    'Ei tällä laitteella: sen grafiikkapiiristä puuttuvat 16-bittiset luvut, joita tämä versio tarvitsee.',
  'device.tooBig': 'Liian suuri tämän laitteen muistille.',
  'device.unknownRow':
    'Ei tarjolla täällä: selain ei kerro, onko laitteessa sille riittävästi muistia.',
  'device.showAll': 'Näytä kaikki mallit',
  'device.download': 'Lataa',
  'device.resume': 'Jatka latausta',
  'device.downloaded': 'Laitteella',
  'device.partial': 'Osittain ladattu',
  'device.progress': 'Ladataan ja käynnistetään: {percent} %',
  'device.stop': 'Pysäytä lataus',
  'device.stopped': 'Pysäytetty. Ladattu osa jää laitteelle: jatkaminen hakee vain loput.',
  'device.failed': 'Mallia ei voitu käynnistää tällä laitteella.',
  'device.failedNetwork':
    'Lataus katkesi (yhteys tai palvelin). Ladattu osa säilyy: jatkaminen hakee vain loput.',
  'device.failedGpu':
    'Tämän laitteen grafiikkapiiri ei pystynyt ajamaan mallia (liian vähän muistia tai ei tuettu). Kokeile pienempää.',
  'device.ready': '{model} on valmis: se vastaa tällä laitteella.',
  'device.kept': 'Tämä selain säilyttää mallin, kunnes poistat sen.',
  'device.mayEvict':
    'Selain ei luvannut säilyttää sitä: kun laitteen tila käy vähiin, se voi poistaa mallin - lataa se silloin täältä uudelleen.',
  'device.continue': 'Jatka',
  'device.delete': 'Poista malli',
  'device.deleteConfirm':
    'Poistetaanko {model} tältä laitteelta? Uusi lataus hakee kaiken uudelleen.',
  'device.consentTitle': 'Ladataanko {model}?',
  'device.consentText':
    'Noin {size} ladataan palvelimilta {hosts} (mallin tiedostot ja sen kirjasto) ja säilytetään tällä laitteella, tässä selaimessa - mitatulla yhteydellä se kuluttaa dataa. Sen jälkeen tämä malli vastaa laitteella: mitä sille kirjoitat, ei lähetetä minnekään. Sovellus lähettää yhä sen, minkä olet ottanut käyttöön - muiden palveluntarjoajien mallit, MCP-palvelimesi, verkkohaun. Voit poistaa mallin täällä milloin tahansa.',
  'device.consentRuntime':
    'Sovellus säilyttää tällä laitteella myös keskustelumoottorinsa ({size}), jotta malli toimii ilman verkkoa myös sovelluksen päivityksen jälkeen. Se poistetaan viimeisen mallin mukana.',
  'device.consentLicence': 'Lataamalla hyväksyt mallin lisenssin:',
  'device.licenceLabel': 'Sen lisenssi:',
  'device.nonCommercial':
    'Ei kaupalliseen käyttöön: sen lisenssi sallii vain tutkimuksen ja arvioinnin.',
  'device.commercialLimited':
    'Kaupallinen käyttö vain organisaatioille, joiden vuotuinen liikevaihto on alle 10 miljoonaa dollaria (lisenssin mukaan).',
  'device.licenceOnCard': 'lue se mallin kortista',
  'device.consentOk': 'Lataa {size}',
  'device.remove': 'Poista malleineen',
  'device.removeConfirm':
    'Poistetaanko ”Keskustelu tällä laitteella” ja kaikki tälle laitteelle ladatut mallit?',
  'mem.title': 'Muisti',
  'mem.lead':
    'Avustajan oma muisti, tallennettuna tälle laitteelle. Avustaja kirjoittaa sen itse: muistiinpanoja siitä, mikä auttaa myöhemmässä keskustelussa – projektisi, tehdyt päätökset, mitä suosit – ja oppeja siitä, miten asiat tehdään täällä. Muistiinpanot lähtevät jokaisen pyynnön mukana vastaavalle mallille; oppi vain, kun avustaja valitsee sen (siihen asti sen nimi ja milloin se pätee). Jokainen muutos näkyy keskustelussa ”Kumoa”-painikkeen kanssa, ja täällä voit korjata tai poistaa mitä tahansa.',
  'mem.on': 'Muista keskustelusta toiseen',
  'mem.off':
    'Pois: avustaja ei lue muistiinpanojaan ja oppejaan eikä kirjoita uusia. Tallennettu säilyy, kunnes poistat sen.',
  'mem.notesTitle': 'Mitä avustaja muistaa',
  'mem.notesLead':
    'Muistiinpanoja, jotka se teki keskusteluissasi: projektisi, päätökset, mieltymykset. Ne lähtevät mallille jokaisen pyynnön mukana.',
  'mem.addOpen': 'Pyydä avustajaa muistamaan jotain',
  'mem.addLabel': 'Mitä sen pitää muistaa?',
  'mem.add': 'Lisää',
  'mem.addHint':
    'Yksi lyhyt muistiinpano, esimerkiksi ”Käytän metrijärjestelmää” tai ”Puutarhaprojektin pitää valmistua toukokuussa”. Enintään {max} merkkiä.',
  'mem.count': 'Muistiinpanoja: {count}/{max}',
  'mem.none':
    'Ei vielä muistiinpanoja. Avustaja kirjoittaa sellaisen, kun jokin auttaa myöhemmässä keskustelussa.',
  'mem.byYou': 'Sinun kertomasi · {date}',
  'mem.byAssistant': 'Avustajan kirjaama · {date}',
  'mem.edit': 'Muokkaa',
  'mem.editLabel': 'Muistiinpano',
  'mem.save': 'Tallenna',
  'mem.lessonsTitle': 'Mitä se on oppinut',
  'mem.lessonsLead':
    'Oppeja, jotka se kirjoitti itselleen: miten tietynlainen tehtävä tehdään täällä, mikä toimi. Malli näkee kunkin opin nimen ja milloin se pätee; avustaja lukee opin, kun valitsee sen.',
  'mem.lessonsCount': 'Oppeja: {count}/{max}',
  'mem.lessonsNone':
    'Ei vielä oppeja. Avustaja kirjoittaa sellaisen, kun se selvittää, miten jokin tehdään.',
  'mem.lessonBy': 'Avustajan kirjoittama · {date}',
  'mem.lessonRevised': 'Kirjoitettu uudelleen, versio {revision} · {date}',
  'mem.lessonFrom': 'Lähteet: {sources}',
  'mem.forgetAll': 'Unohda kaikki',
  'mem.forgetAllConfirm':
    'Unohdetaanko kaikki avustajan muistiinpanot ja opit? Tätä ei voi kumota.',
  'mem.data':
    'Muistiinpanot ja opit kuuluvat varmuuskopioon tietona kuten keskustelusi: ne eivät ole salalauseen takana. ”Poista kaikki tältä laitteelta” poistaa myös ne.',
  'mem.err.empty': 'Kirjoita muistiinpano ensin.',
  'mem.err.long': 'Muistiinpanossa voi olla enintään {max} merkkiä. Jaa se lyhyempiin.',
  'mem.err.secret': 'Tämä näyttää salasanalta tai avaimelta. Muisti ei koskaan tallenna sellaista.',
  'mem.err.card': 'Tämä näyttää kortin numerolta. Muisti ei koskaan tallenna sellaista.',
  'mem.err.duplicate': 'Tämä on jo muistissa.',
  'mem.err.full': 'Muistiinpanoja on enimmäismäärä. Poista yksi tehdäksesi tilaa.',
  'mem.err.missing': 'Tätä muistiinpanoa ei ole enää muistissa.',
  'mem.err.failed': 'Tallennus ei onnistunut. Yritä uudelleen.',
  'mem.err.lessonsFull': 'Oppeja on enimmäismäärä. Poista yksi tehdäksesi tilaa.',
  'mem.err.lessonChanged': 'Tämä oppi on muuttunut sen jälkeen: mitään ei kumottu.',
  'ks.title': 'Muistin hakemisto: tiedostosi ja keskustelusi',
  'ks.lead':
    'Avustaja löytää asioita työtilasi tekstitiedostoista (muistiinpanot, Markdown, CSV, JSON, HTML), liittämiesi PDF-tiedostojen tekstistä ja aiemmista keskusteluistasi, vaikka et kertoisi, missä ne ovat. Hakemisto, josta se hakee, on vain tällä laitteella eikä maksa mitään: vastaavalle mallille menee vain se, mitä haku löytää, kuten muukin keskustelu. Yli {max} Mt:n tiedostot jätetään pois.',
  'ks.scans':
    'Skannatussa PDF:ssä ei ole tekstiä, joten se ei ole tässä haussa: avustaja lukee sen sivut kuvina keskustelussa, johon liitit sen.',
  'ks.on': 'Hae tiedostoistani ja keskusteluistani',
  'ks.off':
    'Pois päältä: avustaja ei voi hakea tiedostoistasi ja keskusteluistasi, ja hakemisto on poistettu tältä laitteelta. Kytke päälle, niin se rakennetaan uudelleen.',
  'ks.semTitle': 'Haku merkityksen mukaan',
  'ks.semLead':
    'Löytää myös sen, mitä tarkoitat, ei vain kirjoittamiasi sanoja: ”putkimiehen lasku” voi löytää muistiinpanon ”maksu putken korjauksesta”. Se tarvitsee yhdistetyn palveluntarjoajan, joka tekee upotuksia (embeddings), tai tälle laitteelle ladatun mallin, ja se on pois päältä, kunnes kytket sen päälle.',
  'ks.semOn': 'Haku merkityksen mukaan',
  'ks.semNoProvider':
    'Mikään yhdistetyistä palveluntarjoajista ei tee täällä upotuksia (Google, OpenAI, OpenRouter ja Qwen tekevät). Yhdistä jokin niistä, niin voit kytkeä tämän päälle; sanahaku toimii ennallaan.',
  'ks.semModel': 'Upotusmalli',
  'ks.semNoModel': '{provider} ei listaa tälle avaimelle upotusmallia.',
  'ks.semNoAuto':
    'Mitään palveluntarjoajan {provider} mallia ei valita tässä automaattisesti (valituksi tulisi vain maksullinen, monelle kielelle tehty malli, johon pitkä osa mahtuu): valitse yksi, niin voit kytkeä tämän päälle.',
  'ks.semUnread':
    'Palveluntarjoajan {provider} upotusmalleja ei juuri nyt voitu lukea: mitään ei lähetetä ennen kuin ne on luettu. Sanahaku toimii ennallaan.',
  'ks.semOffProvider':
    'Haku merkityksen mukaan kytkeytyi itse pois: {provider}, joka teki vektorit, ei ole enää yhdistettynä tai ei voi enää tehdä niitä. Mitään ei lähetetty toiselle palveluntarjoajalle, ja vektorit poistettiin. Kytke haku uudelleen päälle valitaksesi, kuka ne tekee.',
  'ks.semOffModel':
    'Haku merkityksen mukaan kytkeytyi itse pois: {model} ei ole enää palveluntarjoajan {provider} mallien luettelossa. Mitään ei lähetetty toiselle mallille, ja vektorit poistettiin. Kytke haku uudelleen päälle valitaksesi mallin.',
  'ks.semOffUnsaved':
    'Haku merkityksen mukaan kytkeytyi itse pois: vektoreita tekevää palveluntarjoajaa ei ollut tallennettu. Mitään ei lähetetty toiselle palveluntarjoajalle, ja vektorit poistettiin. Kytke haku uudelleen päälle valitaksesi, kuka ne tekee.',
  'ks.semOffDevice':
    'Merkityshaku kytkeytyi itse pois: sen malli ei ole tällä laitteella - poistettu, selaimen tyhjentämä, tai tämä on toinen laite (varmuuskopio ei sisällä sitä). Tarjoajalle ei lähetetty mitään, ja vektorit poistettiin. Lataa malli uudelleen kytkeäksesi sen päälle.',
  'od.title': 'Tällä laitteella',
  'od.unsupported': 'Tämä selain ei pysty ajamaan malleja laitteella.',
  'od.tooBig':
    'Tämä malli on liian suuri tälle laitteelle: selain sulkisi välilehden mallin ollessa käynnissä. Valitse pienempi tai palveluntarjoaja.',
  'od.downloading': 'Ladataan: {loaded} / {total}',
  'od.stop': 'Pysäytä',
  'od.ready': 'Ladattu: {size} tällä laitteella.',
  'od.delete': 'Poista ladattu malli',
  'od.stopped': 'Pysäytetty. Kokonaan saapuneet tiedostot säilyvät: uusi lataus jatkaa siitä.',
  'od.failed': 'Lataus ei valmistunut. Mitään rikkinäistä ei säilytetä - yritä uudelleen.',
  'od.consentAsk': 'Ladataanko {model} tälle laitteelle?',
  'od.consentWhat':
    '{size} Hugging Facesta (huggingface.co), tallennetaan tähän selaimeen tällä laitteella. Se toimii täällä: tallenteitasi ja tiedostojesi ja keskustelujesi tekstiä ei lähetetä sitä varten minnekään. Se, mitä se tuottaa, kulkee eteenpäin kuten kaikki mitä kirjoitat: litterointi viestiisi, haun löytämät kohdat keskustelun mallille. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta.',
  'od.license': 'Lisenssi: {license}.',
  'od.heavy':
    'Suuri malli tälle laitteelle: iPhonessa tai vähämuistisessa laitteessa selain voi sulkea välilehden mallin ollessa käynnissä. Kokeile ensin jollain lyhyellä.',
  'od.download': 'Lataa ({size})',
  'od.start': 'Lataa malli ({size})…',
  'od.semNote':
    '{model} muuttaa indeksoitujen tiedostojen ja keskustelujen tekstin vektoreiksi tällä laitteella: sitä varten ei lähetetä mitään, ja se on ilmaista. Haun löytämä menee silti keskustelun mallille, kuten minkä tahansa tarjoajan kanssa. Ensimmäisellä kerralla se kestää hetken.',
  'od.first': 'Lataa ensin malli, jotta voit ottaa tämän käyttöön.',
  'od.sttModel': 'Malli tällä laitteella',
  'od.sttNote':
    'Whisper muuttaa äänesi tekstiksi tällä laitteella: tallennetta ei lähetetä, ja se on ilmaista; teksti menee sitten keskustelun mallille kuten kaikki mitä kirjoitat. Whisper saa sovelluksen kielen ({language}) eikä tunnista muuta: sanellaksesi toisella kielellä vaihda sovelluksen kieli ({where}) tai valitse tarjoaja. Whisper base on nopeampi; Whisper small tekee vähemmän virheitä (venäjäksi noin puolet), mutta on kolme kertaa suurempi ladata ja ajaa.',
  'od.messagesNote':
    'Ääniviesti tallennetaan työtilasi tiedostoksi ja litteroidaan tällä laitteella ennen kuin avustaja suunnittelee vastauksensa: tallenne jää tänne, sen teksti menee keskustelun mallille.',
  'od.sttMissing': 'malli ei ole tällä laitteella (lataa se kohdassa Asetukset → Ääni)',
  'od.sttFailed': 'tämän laitteen mallia ei voitu ajaa (selaimelta voi puuttua muistia)',
  'od.sttTimeout': 'tämän laitteen malli kesti liian kauan ja pysäytettiin',
  'od.sttAbsent':
    'Puheentunnistus on asetettu tälle laitteelle, mutta {model} ei ole täällä - poistettu, selaimen tyhjentämä, tai tämä on toinen laite. Lataa se alta tai valitse tarjoaja: siihen asti puheentunnistusta ei ole.',
  'od.offline': 'Se toimii ilman verkkoa: malli ja sen suoritusympäristö säilytetään täällä.',
  'od.mayEvict':
    'Selain voi poistaa sen, kun laitteelta loppuu tila - ja Safari, jos sivustoa ei ole lisätty Koti-valikkoon, 7 päivän jälkeen ilman käyntiä. Sen voi ladata uudelleen.',
  'od.noSpace':
    'Tila ei riitä: selain jättää tälle sivustolle {free}, ja malli tarvitsee {size}. Vapauta tilaa tai valitse tarjoaja.',
  'od.deleteAskSearch':
    'Poistetaanko {model} ({size}) tältä laitteelta? Merkityshaku kytkeytyy pois ja sen vektorit poistetaan. Voit ladata sen uudelleen ja kytkeä haun päälle.',
  'od.deleteAskVoice':
    'Poistetaanko {model} ({size}) tältä laitteelta? Puheentunnistus tällä laitteella lakkaa, kunnes lataat sen uudelleen - mikään tarjoaja ei tule tilalle.',
  'od.errMissing':
    'Ääniviestiä ei voitu litteroida: malli ei ole tällä laitteella (lataa se kohdassa Asetukset → Ääni).',
  'od.errTimeout':
    'Ääniviestiä ei voitu litteroida: tämän laitteen malli kesti liian kauan ja pysäytettiin.',
  'od.errFailed':
    'Ääniviestiä ei voitu litteroida: tämän laitteen malli ei pystynyt toimimaan (selaimelta ehkä puuttuu muistia).',
  'ks.semSends':
    'Kun se on päällä, indeksoitujen tiedostojesi ja keskustelujesi teksti lähetetään avaimellasi palveluun {provider} ({model}) muutama osa kerrallaan ja muutetaan vektoreiksi - merkitystä kuvaaviksi lukujonoiksi. Jokainen haku lähettää myös hakunsa. Vektorit pysyvät tällä laitteella; varmuuskopio ei sisällä niitä (ne tehdään uudelleen tekstistä). Pois kytkeminen poistaa ne.',
  'ks.semSwitchAsk':
    'Vaihdetaanko palveluun {provider} ({model})? Koko hakemistosi teksti lähetetään sinne uudelleen avaimellasi, ja tähän asti tehdyt vektorit poistetaan.',
  'ks.semSwitch': 'Vaihda ja lähetä uudelleen',
  'ks.semCost':
    'Lähetettävää indeksin nykyisestä sisällöstä: noin {tokens} tokenia, noin {cost} palveluntarjoajan listahinnalla.',
  'ks.semCostUnknown': 'Lähetettävää indeksin nykyisestä sisällöstä: noin {tokens} tokenia.',
  'ks.semProgress': 'Indeksin osat, joilla on vektori: {embedded}/{chunks}.',
  'ks.semStarting': 'Alkaa, kun keskustelu on auki.',
  'ks.semBuilding': 'Tehdään vektoreita, muutama osa kerrallaan…',
  'ks.semWaiting':
    'Palveluntarjoajan minuuttiraja tuli täyteen: yritetään uudelleen minuutin päästä.',
  'ks.semDone': 'Valmis: koko indeksistä haetaan myös merkityksen mukaan.',
  'ks.semPaused':
    'Pysäytetty: mitään ei lähetetä, ennen kuin jatkat (tai avaat sovelluksen uudelleen).',
  'ks.semFull': '{max} vektorin raja tuli täyteen: muusta indeksistä haetaan vain sanoilla.',
  'ks.semFailed': 'Pysäytetty: {reason} Sanahaku toimii kuten ennenkin.',
  'ks.semFail.refused': 'palveluntarjoaja hylkäsi avaimen.',
  'ks.semFail.quota': 'palveluntarjoajan kiintiö tuli täyteen.',
  'ks.semFail.noBalance': 'tilillä ei ole saldoa jäljellä.',
  'ks.semFail.notOffered': 'tämä malli ei ole tämän avaimen käytettävissä.',
  'ks.semFail.network': 'palveluntarjoaja ei vastannut.',
  'ks.semFail.unusable':
    'malli lähetti vektoreita, joita ei voi tallentaa (eri kokoisia kuin pyydettiin tai kuin tallennetut): valitse toinen upotusmalli.',
  'ks.semFail.failed': 'palveluntarjoajan vastausta ei voitu käyttää.',
  'ks.semFail.deviceMissing': 'malli ei ole enää tällä laitteella.',
  'ks.semFail.deviceFailed':
    'tämän laitteen malli ei pystynyt toimimaan (selaimelta ehkä puuttuu muistia).',
  'ks.semQueryFailed': 'Viimeisin haku ei voinut käyttää merkitystä, joten se haki vain sanoilla.',
  'ks.semSent': 'Tältä sivulta lähetetty tähän mennessä: {tokens} tokenia.',
  'ks.semSentAbout': 'Tältä sivulta lähetetty tähän mennessä: noin {tokens} tokenia.',
  'ks.semStop': 'Pysäytä',
  'ks.semResume': 'Jatka',
  'ks.semRetry': 'Yritä uudelleen',
  'sk.title': 'Taidot',
  'sk.lead':
    'Taito on joukko ohjeita tietynlaiseen tehtävään. Avustaja näkee jokaisen taidon kuvauksen ja lukee loput vain, kun tehtävä sitä tarvitsee.',
  'sk.dataNote':
    'Kaikki taidossa on tekstiä. Sovellus ei suorita siitä mitään: avustaja voi lukea sen tiedostot ja suorittaa koodia vain omassa hiekkalaatikossaan, kysyttyään sinulta. Lisäämäsi taito on omalla vastuullasi.',
  'sk.builtin': 'Sisäänrakennetut',
  'sk.yours': 'Omat taitosi',
  'sk.none': 'Et ole vielä lisännyt taitoja.',
  'sk.add': 'Lisää taito',
  'sk.addHint':
    'Markdown-tiedosto (.md) tai .zip- tai .skill-arkisto, jossa on yksi tai useampi taitokansio (jokaisessa SKILL.md).',
  'sk.use': 'Käytä taitoa {name}',
  'sk.view': 'Näytä',
  'sk.delete': 'Poista',
  'sk.deleteConfirm': 'Poistetaanko taito {name} tältä laitteelta?',
  'sk.files': 'Tiedostoja: {count}',
  'sk.skipped': 'Jätetty pois (ei tekstiä): {count}',
  'sk.reviewTitle': 'Lisää taitoihisi',
  'sk.name': 'Nimi',
  'sk.description': 'Milloin sitä käytetään',
  'sk.save': 'Lisää',
  'sk.replace': 'Korvaa samanniminen taito, joka sinulla jo on',
  'sk.err.type': 'Valitse .md-, .zip- tai .skill-tiedosto.',
  'sk.err.archive': 'Tämä tiedosto ei ole ZIP-arkisto, tai se on vioittunut.',
  'sk.err.big':
    'Arkisto on liian suuri: liikaa tiedostoja, liikaa tavuja, tai se purkautuu moninkertaiseksi kokoonsa nähden.',
  'sk.err.entry':
    'Arkistossa on kohde, jota ei voi käyttää: polku arkiston ulkopuolelle, linkki tai sama nimi kahdesti.',
  'sk.err.encrypted': 'Arkisto on suojattu salasanalla. Poista salasana ja yritä uudelleen.',
  'sk.err.method':
    'Arkisto käyttää pakkausta, jota sovellus ei osaa lukea. Tallenna se tavallisena ZIP-tiedostona.',
  'sk.err.noSkill': 'Arkistosta ei löytynyt SKILL.md-tiedostoa.',
  'sk.err.frontmatter':
    'SKILL.md:n on oltava tekstiä, joka alkaa nimellä ja kuvauksella ----rivien välissä.',
  'sk.err.name':
    'Nimessä on pieniä latinalaisia kirjaimia, numeroita ja yksittäisiä yhdysmerkkejä, enintään 64 merkkiä.',
  'sk.err.description': 'Kuvaus tarvitaan, enintään 1024 merkkiä.',
  'sk.err.size': 'Taito on liian suuri.',
  'sk.err.builtin': 'Sisäänrakennetulla taidolla on tämä nimi. Valitse toinen.',
  'sk.err.limit': 'Sovellus ei säilytä enempää taitoja. Poista ensin yksi.',
  'mcp.title': 'MCP-palvelimet',
  'mcp.lead':
    'Yhdistä omat työkalupalvelimesi (Model Context Protocol, HTTP:n yli). Avustaja voi sitten kutsua niiden työkaluja, ja se, mitä se lähettää, menee sille palvelimelle. Lisäämäsi palvelin on omalla vastuullasi.',
  'mcp.empty': 'Ei vielä palvelimia.',
  'mcp.add': 'Lisää palvelin',
  'mcp.url': 'Osoite',
  'mcp.name': 'Nimi (valinnainen)',
  'mcp.auth': 'Valtuutus',
  'mcp.authNone': 'Ei mitään',
  'mcp.authHeaders': 'Otsakkeet',
  'mcp.authOauth': 'Kirjaudu (OAuth)',
  'mcp.headerName': 'Otsakkeen nimi',
  'mcp.headerValue': 'Arvo',
  'mcp.headerAdd': 'Lisää otsake',
  'mcp.headersNote':
    'Arvot salataan ja säilytetään tällä laitteella, kuten avaimesi. Ne lähetetään vain tälle palvelimelle.',
  'mcp.oauthNote':
    'Sinut ohjataan palvelimen kirjautumissivulle ja tuodaan takaisin tänne. Kirjautuminen säilytetään salattuna tällä laitteella.',
  'mcp.connecting': 'Yhdistetään…',
  'mcp.needsAuth': 'Kirjautuminen tarvitaan',
  'mcp.notConnected': 'Ei yhdistetty',
  'mcp.use': 'Käytä palvelinta {name}',
  'mcp.reconnect': 'Yhdistä uudelleen',
  'mcp.refresh': 'Päivitä työkalut',
  'mcp.refreshHint':
    'Lukee palvelimen työkalut, taidot ja sovellukset uudelleen saman yhteyden kautta: ei uutta kirjautumista, ja vastaamassa oleva keskustelu pitää työkalunsa, kunnes se valmistuu. Jos palvelin ei voi luetella niitä uudelleen, se yhdistetään alusta: sen työkalut ovat hetken poissa, ja silloin tehty kutsu voi epäonnistua.',
  'mcp.remove': 'Poista',
  'mcp.removeConfirm': 'Poistetaanko {name} tältä laitteelta otsakkeineen ja kirjautumisineen?',
  'mcp.signIn': 'Kirjaudu sisään',
  'mcp.signOut': 'Kirjaudu ulos',
  'mcp.tools': 'Työkaluja: {count}',
  'mcp.readOnly': 'vain luku',
  'mcp.toolsNote':
    'Jokainen työkalu noudattaa keskustelun lupatilaa (nyt: {mode}), ellei sille anneta omaa lupaa. Sen sovelluksen kutsut noudattavat samaa tilaa. ”Kysy aina” kysyy joka kerta, myös Auto-tilassa, myös sovelluksilta. Estetty: avustajalle ei tarjota sitä, ja sen sovelluksen kutsut hylätään. Muutos on voimassa seuraavasta viestistä alkaen.',
  'mcp.tool.appOnly': 'vain sovellukselle',
  'mcp.tool.destructive': 'voi poistaa tietoja',
  'mcp.tool.hasApp': 'on käyttöliittymä',
  'mcp.tool.appOff':
    'Sen käyttöliittymää ei näytetä: sovellukset ovat pois päältä tällä palvelimella.',
  'mcp.perm.for': 'Lupa: {name}',
  'mcp.perm.mode': 'Tilan mukaan',
  'mcp.perm.allow': 'Salli aina',
  'mcp.perm.ask': 'Kysy aina',
  'mcp.perm.deny': 'Estä',
  'mcp.perm.warn':
    'Tämä työkalu voi poistaa tai muuttaa tietoja palvelimella. Asetuksella ”Salli aina” se suoritetaan kysymättä kaikissa tiloissa.',
  'mcp.perm.warnConfirm': 'Salli silti',
  'mcp.perm.badName':
    'Tämän työkalun nimelle ei voi tallentaa lupaa (liian pitkä tai siinä on merkkejä, joita ei voi tallentaa), joten se noudattaa tilaa.',
  'mcp.perm.full':
    'Tällä palvelimella on jo {max} omaa lupaa. Palauta ensin yksi asetukseen ”Tilan mukaan”.',
  'mcp.perm.notListed':
    'Palvelin ei nyt luettele tätä työkalua. Päivitä sen työkalut ja yritä uudelleen.',
  'mcp.perm.shared':
    'Toisella tämän palvelimen työkalulla on avustajalle sama nimi: molempiin pätee niiden kahdesta luvasta tiukempi.',
  'mcp.perm.kept':
    'Työkalut, joita palvelin ei nyt luettele mutta joilla on lupa tallessa: {count}. Niiden ”Kysy aina” ja ”Estä” pätevät taas, jos se luettelee ne; ”Salli aina” poistuu työkalunsa mukana.',
  'mcp.perm.forget': 'Unohda ne',
  'mcp.perm.custom': 'Mukautettu',
  'mcp.perm.forGroup': 'Lupa jokaiselle ryhmän ”{group}” työkalulle',
  'mcp.perm.forAll': 'Lupa jokaiselle palvelimen {name} työkalulle',
  'mcp.perm.warnMany':
    'Täällä olevia työkaluja, jotka voivat poistaa tai muuttaa tietoja palvelimella: {count}. Asetuksella ”Salli aina” ne suoritetaan kysymättä kaikissa tiloissa.',
  'mcp.perm.batchFull':
    'Palvelin säilyttää enintään {max} omaa lupaa, ja tämä tekisi niitä {count}. Mitään ei muutettu: valitse pienemmälle ryhmälle tai palauta ensin osa työkaluista asetukseen ”Tilan mukaan”.',
  'mcp.perm.batchNotListed':
    'Palvelin ei nyt luettele joitakin näistä työkaluista. Mitään ei muutettu: päivitä sen työkalut ja yritä uudelleen.',
  'mcp.perm.batchBadName':
    'Joidenkin näiden työkalujen nimille ei voi tallentaa lupaa. Mitään ei muutettu.',
  'mcp.groupsNote':
    'Jokainen työkalu on vain yhdessä ryhmässä, ensimmäisessä sopivassa: ”Vain sovellukselle”, ”Muuttavat tai poistavat tietoja” (käyttöliittymällä tai ilman), ”Vuorovaikutteiset”, ”Vain luku”. Siksi ”Salli aina” ryhmälle ”Vuorovaikutteiset” tai ”Vain luku” ei koskaan kata työkalua, joka kirjoittaa. Ryhmän lupa asetetaan jokaiselle sen työkalulle; erikseen muutettu työkalu tekee ryhmästä ”Mukautettu”, ja palvelimen myöhemmin lisäämä työkalu alkaa asetuksella ”Tilan mukaan”.',
  'mcp.group.all': 'Kaikki työkalut',
  'mcp.group.app': 'Vain sovellukselle',
  'mcp.group.write': 'Muuttavat tai poistavat tietoja',
  'mcp.group.interactive': 'Vuorovaikutteiset',
  'mcp.group.read': 'Vain luku',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Tämän ryhmän työkalut',
  'mcp.group.shown': 'Osumat: {shown}/{count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Etsi työkalu nimellä',
  'mcp.filterNote':
    'Suodatin vain lyhentää luetteloa: ryhmän lupa ja ”Kaikki työkalut” asetetaan edelleen jokaiselle ryhmän tai palvelimen työkalulle, näkyi se tai ei.',
  'mcp.now.assistant': 'Nyt avustajalle: {what}',
  'mcp.now.app': 'Nyt sen sovellukselle: {what}',
  'mcp.effect.runs': 'suoritetaan kysymättä',
  'mcp.effect.asks': 'kysyy ensin sinulta',
  'mcp.effect.blocked': 'estetty',
  'mcp.skills': 'Tämän palvelimen taidot',
  'mcp.skillsFor': 'Palvelimen {name} taidot',
  'mcp.skillsNote':
    'Kokeellinen. Palvelimen taitoja tarjotaan avustajalle, ja sinulta kysytään keskustelussa ennen kuin jonkin taidon teksti päätyy sille. Kun kytket tämän päälle, yhteys muodostetaan uudelleen, uudemmalla protokollalla (2026-07-28), jos palvelimella on se.',
  'mcp.apps': 'Tämän palvelimen sovellukset',
  'mcp.appsFor': 'Palvelimen {name} sovellukset',
  'mcp.appsNote':
    'Työkalun oma käyttöliittymä, näytetään keskustelussa eristetyssä kehyksessä toisella sivustolla (agent-demo-apps.dudko.workers.dev): se ei voi lukea tätä keskustelua, avaimiasi eikä tiedostojasi. Sen työkalut noudattavat työkaluille valitsemaasi lupaa: Auto-tilassa ne ajetaan kysymättä, Kysy-tilassa muutos odottaa vastaustasi ja Vain luku -tilassa se torjutaan. Lupa, jonka annat yksittäiselle työkalulle alla olevassa luettelossa, menee tilan edelle. Oletuksena pois.',
  'mcp.questionsNote':
    'Työkalukutsun aikana palvelin voi pyytää sinua täyttämään lomakkeen. Vastauksesi menee vain sille palvelimelle: ei koskaan avustajalle, eikä sitä säilytetä.',
  'mcp.err.url':
    'Anna verkko-osoite, kuten https://example.com/mcp, ilman käyttäjätunnusta tai salasanaa.',
  'mcp.err.insecure': 'Vain https://-osoitteita voi käyttää (http:// toimii vain localhostille).',
  'mcp.err.duplicate': 'Tämä palvelin on jo luettelossa.',
  'mcp.err.header':
    'Jokainen otsake tarvitsee nimen ja arvon yhdellä rivillä. Jotkin nimet asettaa selain, eikä niitä voi käyttää.',
  'mcp.err.limit': 'Sovellus ei säilytä enempää palvelimia. Poista ensin yksi.',
  'mcp.err.noAnswer':
    'Palvelin ei vastaa. Sitä ei tavoiteta, tai se ei salli pyyntöjä osoitteesta {origin} (sen CORS-asetusten on sallittava tämä osoite).',
  'mcp.err.corsHeaders':
    'Osa pyynnöistä jäi ilman vastausta. Palvelimen tai sen kirjautumispalvelimen on sallittava {origin} ja pyyntöjen otsakkeet CORS-asetuksissaan.',
  'mcp.err.elsewhere':
    'Palvelin ohjasi sovelluksen toiseen osoitteeseen ({host}). Sitä ei seurata.',
  'mcp.err.unauthorized':
    'Palvelin hylkäsi pyynnön ({status}). Tarkista otsakkeet tai valitse kirjautuminen.',
  'mcp.err.status': 'Palvelin vastasi virheellä ({status}).',
  'mcp.err.timeout': 'Palvelin ei vastannut ajoissa.',
  'mcp.err.failed': 'Yhdistäminen ei onnistunut: tämä ei vastaa kuten MCP-palvelin.',
  'mcp.err.notSaved':
    'Selain ei tallentanut tätä: sen tallennustila tälle sivustolle on täynnä tai ei käytettävissä. Mitään ei muutettu.',
  'mcp.err.oauth': 'Kirjautumista ei saatu valmiiksi. Yritä uudelleen.',
  'pwa.install': 'Asenna sovellus',
  'pwa.installShort': 'Asenna',
  'pwa.iosHint': 'Asentaminen: napauta Jaa ja sitten ”Lisää Koti-valikkoon”.',
  'pwa.installed': 'Sovellus on asennettu tälle laitteelle.',
  'pwa.updateReady': 'Sovelluksen uusi versio on valmis.',
  'pwa.reload': 'Lataa uudelleen',
  'tabs.wiped':
    'Kaikki tältä laitteelta poistettiin sovelluksen toisessa välilehdessä, joten tämä välilehti aloitti alusta.',
  'tabs.restored':
    'Sovelluksen toisessa välilehdessä palautettiin varmuuskopio, joten tämä välilehti aloitti alusta sen kanssa.',
  'app.crashed': 'Tällä näkymällä tapahtui virhe.',
  'app.resetChat': 'Nollaa tämä keskustelu',
  'pwa.offline':
    'Ei verkkoyhteyttä. Sovellus aukeaa ilman verkkoakin, mutta vastaukset tarvitsevat yhteyden tarjoajaan.',
  'awr.status.idle': 'Toimeton',
  'awr.status.initializing': 'Valmistellaan…',
  'awr.status.ready': 'Valmis',
  'awr.status.running': 'Työskentelen…',
  'awr.status.error': 'Käynnistys epäonnistui',
  'awr.history': 'Keskustelut',
  'awr.newChat': 'Uusi keskustelu',
  'awr.totalUsage': 'Tässä keskustelussa käytetyt tokenit lajeittain',
  'awr.showHistory': 'Näytä keskustelut',
  'awr.close': 'Sulje',
  'awr.steps': { one: '{count} vaihe', other: '{count} vaihetta' },
  'awr.toolCalls': { one: '{count} työkalukutsu', other: '{count} työkalukutsua' },
  'awr.answerThoughts': 'Pohdintaa vastauksesta',
  'awr.answerStopped': 'Pysäytetty.',
  'awr.stepThoughts': 'Pohdintaa',
  'awr.usageTitle': 'Tähän vastaukseen käytetyt tokenit lajeittain',
  'awr.planned': 'Suunnitelma',
  'awr.replanned': 'Suunnitelmaa muutettu: {reason}',
  'awr.placeholder': 'Viesti avustajalle…  ( / komennoille )',
  'awr.placeholderBusy': 'Sano avustajalle jotain sen työskennellessä…',
  'awr.message': 'Viesti',
  'awr.commands': 'Komennot',
  'awr.commandsTitle': 'Komennot ( / )',
  'awr.send': 'Lähetä',
  'awr.steer': 'Lähetä avustajalle',
  'awr.stop': 'Pysäytä',
  'awr.dismiss': 'Sulje',
  'awr.elicitTitle': 'Kysymys MCP-palvelimelta',
  'awr.elicitLead': 'MCP-palvelin ”{server}” pyytää vastaustasi',
  'awr.elicitDuring': 'kesken',
  'awr.elicitFrom': 'Palvelimelta ”{server}”',
  'awr.elicitRequired': 'pakollinen',
  'awr.elicitChoose': 'Valitse…',
  'awr.elicitSubmit': 'Lähetä',
  'awr.elicitDecline': 'Kieltäydy',
  'awr.elicitErr.required': '{field} on pakollinen.',
  'awr.elicitErr.tooShort': 'Kentässä {field} on oltava vähintään {limit} merkkiä.',
  'awr.elicitErr.tooLong': 'Kentässä {field} saa olla enintään {limit} merkkiä.',
  'awr.elicitErr.email': 'Kentän {field} on oltava sähköpostiosoite.',
  'awr.elicitErr.uri':
    'Kentän {field} on oltava täydellinen osoite, esimerkiksi https://example.com.',
  'awr.elicitErr.date': 'Kentän {field} on oltava päivämäärä.',
  'awr.elicitErr.dateTime': 'Kentän {field} on oltava päivämäärä ja kellonaika.',
  'awr.elicitErr.notNumber': 'Kentän {field} on oltava luku.',
  'awr.elicitErr.notInteger': 'Kentän {field} on oltava kokonaisluku.',
  'awr.elicitErr.belowMinimum': 'Kentän {field} on oltava {limit} tai enemmän.',
  'awr.elicitErr.aboveMaximum': 'Kentän {field} on oltava {limit} tai vähemmän.',
  'awr.elicitErr.notAnOption': 'Kentän {field} on oltava jokin vaihtoehdoista.',
  'awr.elicitErr.tooFew': '{field}: valitse vähintään {limit}.',
  'awr.elicitErr.tooMany': '{field}: valitse enintään {limit}.',
  'awr.elicitFix': 'Korjattavia kenttiä: {count}',
  'awr.elicitExpiresIn': 'Peruuntuu automaattisesti ajassa {time}',
  'awr.elicitExpires': 'Peruuntuu automaattisesti, jos kukaan ei vastaa',
  'awr.elicitAutomatic':
    'MCP-palvelimen ”{server}” kysymykseen vastattiin automaattisesti, eikä sen työkalukutsu valmistunut: {reason}.',
  'awr.elicitReason.timeout': 'kukaan ei vastannut ajoissa',
  'awr.elicitReason.stopped': 'ajo pysäytettiin',
  'awr.elicitReason.caps': 'kysymyksiä oli jo esitetty liikaa',
  'awr.elicitReason.cannotShow': 'kysymystä ei voi näyttää täällä',
  'awr.elicitReason.subagent': 'apuri ei saa kysyä sinulta',
  'awr.elicitReason.invalidAnswer': 'vastaus ei sopinut lomakkeeseen eikä sitä lähetetty',
  'awr.skillLead': 'Palvelin ”{server}” tarjoaa taitoa ”{skill}”',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · lisää tiedostoja: {count}',
  'awr.skillByUri': 'Ei palvelimen luettelossa: avustaja pyysi sitä osoitteella.',
  'awr.skillNested': 'Se on taidon ”{enclosing}” sisällä: sen salliminen ei sallinut tätä.',
  'awr.skillPreview': 'Näytä, mitä avustaja lukisi',
  'awr.skillFiles': 'Sen tiedostot luetaan tekstinä eikä niitä koskaan ajeta: {paths}',
  'awr.skillFilesMore':
    'Sen tiedostot luetaan tekstinä eikä niitä koskaan ajeta: {paths} ja {count} muuta',
  'awr.skillNote':
    'Ohjeet on kirjoittanut palvelin ”{server}”, et sinä. Ne päätyvät avustajalle vain, jos sallit sen, ja sinulta kysytään uudelleen, jos palvelin muuttaa niitä. Ne eivät voi muuttaa avustajan sääntöjä tai lupia.',
  'awr.skillAlways': 'Aina tälle palvelimelle',
  'awr.skillDeclined': 'henkilö hylkäsi taidon',
  'awr.appFrom': 'Sovellus palvelimelta ”{server}”',
  'awr.appSandboxed': 'hiekkalaatikossa',
  'awr.appSandboxedOrigin': 'hiekkalaatikossa omalla alkuperällään',
  'awr.appSandboxOrigin':
    'Toimii omalla alkuperällään, {origin}: sen tallennustila on sen oma, ei koskaan tämän sivun.',
  'awr.appSandboxFallback':
    'Ei omalla alkuperällään ({reason}), joten se ei voi toimia tässä sovelluksessa.',
  'awr.appReason.config': 'hiekkalaatikon osoitetta ei voi käyttää',
  'awr.appReason.origins': 'se ilmoittaa liian monta alkuperää',
  'awr.appReason.noAnswer': 'hiekkalaatikon sivu ei vastannut',
  'awr.appSandboxBroken':
    'Sovellus latasi kehyksensä uudelleen, joten se pysäytettiin. Lataa se uudelleen aloittaaksesi alusta.',
  'awr.appWaiting': 'odottaa sinua',
  'awr.appWaitingFocus': 'Siirry siihen, mitä sovellus odottaa',
  'awr.appPromptsLabel': 'Mitä palvelimen ”{server}” sovellus odottaa',
  'awr.appTag': 'sovellus',
  'awr.appsCount': 'Sovelluksia: {count}',
  'awr.appLoading': 'Ladataan sovellusta…',
  'awr.appFailed': 'Sovellusta ei voitu näyttää: {reason}',
  'awr.appUnavailable':
    'Palvelin ”{server}” ei ole yhteydessä, joten sen sovellusta ei voi näyttää.',
  'awr.appHidden': 'piilotettu',
  'awr.appShow': 'Näytä',
  'awr.appMenu': 'Sovellusvalikko',
  'awr.appReload': 'Lataa sovellus uudelleen',
  'awr.appOpenPanel': 'Avaa paneelissa',
  'awr.appTaller': 'Keskustelua korkeampi - tätä sovellusta vieritetään sen kehyksen sisällä.',
  'awr.appHide': 'Piilota sovellus',
  'awr.appServedBy':
    'Tarjoaa {server} nimellä {uri}. Se ei voi lukea tätä keskustelua, avaimiasi eikä tiedostojasi.',
  'awr.appInPanel': 'avattu paneelissa',
  'awr.appBringBack': 'Tuo takaisin',
  'awr.appClosePanel': 'Sulje paneeli',
  'awr.appPanelNote':
    'Sisältöä palvelimelta ”{server}”. Se ei voi lukea tätä keskustelua, avaimiasi eikä tiedostojasi.',
  'awr.appFrameName': 'Sovellus palvelimelta {server}',
  'awr.appRan': 'Sovellus ajoi {names}',
  'awr.appRefused': 'hylätty',
  'awr.approvalLeadApp': 'Sovellus ”{server}” haluaa ajaa',
  'awr.approvalFromAppRead':
    'Pyytäjä on sovellus, ei avustaja. Tämä työkalu vain lukee tietoja palvelimella ”{server}”.',
  'awr.approvalFromAppWrite':
    'Pyytäjä on sovellus, ei avustaja. Tämä työkalu muuttaa tietoja palvelimella ”{server}”.',
  'awr.appLinkLead': 'Sovellus ”{server}” haluaa avata linkin. Avataanko?',
  'awr.appLinkNote':
    'Avautuu uudessa välilehdessä, tämän keskustelun ulkopuolella. Tarkista sivuston nimi ennen kuin jatkat.',
  'awr.appLinkOpen': 'Avaa',
  'awr.appMessageLead': 'Sovellus ”{server}” haluaa laittaa viestin viestikenttääsi',
  'awr.appMessageNote':
    'Mitään ei lähetetä ennen kuin lähetät itse, ja voit muuttaa sitä ensin. Se on sovelluksen teksti, ei sinun.',
  'awr.appMessageAccept': 'Laita viestikenttään',
  'awr.appMessageDiscard': 'Hylkää',
  'awr.model': 'Malli',
  'awr.toolConsent': 'Työkalujen lupa',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Älä koskaan kysy: kaikki työkalut ajetaan, avustajan ja sovelluksen; työkalulle asetettu sääntö on yhä voimassa',
  'awr.mode.askWrites': 'Kysy',
  'awr.mode.askWritesHint':
    'Vain lukevat työkalut heti; kysy ennen kaikkea, mikä ajaa koodia tai muuttaa tietoja',
  'awr.mode.askAll': 'Kysy aina',
  'awr.mode.askAllHint': 'Kysy ennen jokaista työkalukutsua',
  'awr.mode.readOnly': 'Vain luku',
  'awr.mode.readOnlyHint': 'Vain lukevat työkalut; muut hylätään kysymättä',
  'awr.timerRunning': 'Tämä vastaus on kestänyt',
  'awr.timerLast': 'Edellinen vastaus kesti',
  'awr.compacted': 'Keskustelu tiivistettiin mahtumaan · {before} → {after} tokenia',
  'awr.group.commands': 'Komennot',
  'awr.group.consent': 'Luvat',
  'awr.cmd.compact': 'Tiivistä keskustelu tilan vapauttamiseksi',
  'awr.cmd.new': 'Tyhjennä tämä keskustelu',
  'awr.cmd.stop': 'Pysäytä nykyinen vastaus',
  'awr.cmd.autopilot': 'Aja kaikki työkalut kysymättä',
  'awr.cmd.ask': 'Kysy ennen työkaluja, jotka ajavat koodia tai muuttavat tietoja',
  'awr.cmd.askAll': 'Kysy ennen jokaista työkalukutsua',
  'awr.cmd.readOnly': 'Vain luku; muutokset hylätään',
  'awr.historyEmpty': 'Ei vielä tallennettuja keskusteluja.',
  'awr.deleteChat': 'Poista keskustelu',
  'awr.messagesCount': { one: '{count} viesti', other: '{count} viestiä' },
  'awr.approvalLead': 'Avustaja haluaa ajaa',
  'awr.approve': 'Salli kerran',
  'awr.alwaysAllow': 'Salli aina',
  'awr.deny': 'Hylkää',
  'awr.declinedReason': 'käyttäjä kieltäytyi',
  'awr.readOnlyTool': 'vain luku',
  'awr.consentWaiting': 'odottaa vastaustasi',
  'awr.consentAllowed': 'sallittu',
  'awr.consentDenied': 'hylätty',
  'awr.consentDeniedReason': 'hylätty: {reason}',
  'awr.questionLead': 'Avustaja kysyy sinulta',
  'awr.questionSeveral': 'Valitse yksi tai useampi ja sitten Lähetä.',
  'awr.questionOther': 'Muu…',
  'awr.questionOtherLabel': 'Vastauksesi',
  'awr.questionSkip': 'Ohita',
  'awr.questionExpiresIn': 'Jos et vastaa, avustaja päättää itse {time} kuluttua',
  'awr.questionRemote': 'Vastataan toisessa välilehdessä, jossa avustaja työskentelee.',
  'awr.questionAutomatic': 'Avustaja jatkoi ilman vastaustasi: {reason}.',
  'awr.questionReasonTimeout': 'kukaan ei vastannut ajoissa',
  'awr.questionReasonFailed': 'kysymystä ei voitu esittää',
  'awr.queuedWaiting': 'odottaa avustajan seuraavaa vaihetta',
  'awr.queuedForSessionTab': 'odottaa, että toinen välilehti on valmis',
  'awr.queuedForSessionRun': 'odottaa, että toinen vastaus valmistuu',
  'awr.queuedForOtherTab': 'odottaa, että toinen välilehti ottaa sen vastaan',
  'awr.noteRound': 'sanoit työkalukutsujen välissä',
  'awr.noteStep': 'sanoit tämän vaiheen jälkeen',
  'awr.noteFinal': 'sanoit ennen vastausta',
  'awr.undelivered': {
    one: 'Toimittamatta ({count} viesti)',
    other: 'Toimittamatta ({count} viestiä)',
  },
  'awr.sendUndelivered': 'Lähetä nyt',
  'awr.discardUndelivered': 'Hylkää',
  'awr.remoteRunning':
    'Avustaja työskentelee tämän keskustelun parissa toisessa välilehdessä: seuraa sitä täällä, kirjoita sille tai pysäytä se.',
  'awr.remoteWaitingConsent': 'Se odottaa vastaustasi toisessa välilehdessä.',
  'awr.remoteGone':
    'Välilehti, jossa avustaja työskenteli tämän keskustelun parissa, suljettiin ennen kuin se valmistui.',
  'awr.sessionBusyTab': 'Odotetaan, että toinen välilehti saa tämän keskustelun valmiiksi…',
  'awr.sessionBusyRun': 'Odotetaan, että tämän keskustelun toinen vastaus valmistuu…',
  'awr.fromAnotherTab': 'toisesta välilehdestä',
  'awr.failed': 'epäonnistui',
  'awr.toolCostTitle': 'Arvio argumenttien ja mallin lukeman tuloksen tokeneista sekä kutsun kesto',
  'awr.tier.light': 'kevyt',
  'awr.tier.standard': 'tavallinen',
  'awr.tier.strong': 'vahva',
  'awr.tierReason.planned': 'Suunnittelija valitsi tämän mallin vaiheeseen',
  'awr.tierReason.default':
    'Suunnittelija ei arvioinut tätä vaihetta, joten se ajetaan tasapainoisella mallilla',
  'awr.tierReason.fallback':
    'Suunnittelijan pyytämää mallia ei ole asetettu, joten lähin hoitaa vaiheen',
  'awr.escalation.blocked': 'se ilmoitti esteestä',
  'awr.escalation.emptyResult': 'se ei tuottanut tulosta',
  'awr.escalation.toolArguments': 'sen työkalukutsujen argumentit eivät jäsentyneet',
  'awr.escalation.outputCut': 'sen vastaus katkesi',
  'awr.escalation.error': 'mallin kutsu epäonnistui',
  'awr.escalated': 'Siirretty vahvemmalle mallille: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Mitä edellinen yritys kirjoitti',
  'awr.escalations': { one: '{count} siirto', other: '{count} siirtoa' },
  'awr.attemptTag': 'yritys {n}',
  'awr.replayed': 'ei ajettu uudelleen',
  'awr.replayedTitle':
    'Tämä kutsu oli jo onnistunut aiemmassa yrityksessä, joten sitä ei ajettu kahdesti: malli sai aiemman tuloksen',
  'awr.replanFailed': 'Suunnitelmaa ei voitu tarkistaa, joten avustaja jatkoi sen mukaan',
  'awr.files': 'Tiedostot',
  'awr.showFiles': 'Näytä tiedostot',
  'awr.attachments': 'Liitteet',
  'awr.dropHint': 'Pudota tiedostot tähän liittääksesi ne',
  'awr.attach': 'Liitä tiedostoja',
  'awr.attachTitle':
    'Liitä tiedostoja tai kuvia (voit myös liittää ne leikepöydältä tai pudottaa ne)',
  'awr.attachmentsOnly': '(liitteet)',
  'awr.binaryText': '{name} ei ole tekstitiedosto, joten sitä ei voi liittää tekstinä.',
  'awr.downscaledFrom': 'pienennetty, alun perin {size}',
  'awr.convertedFrom': 'muunnettu tiedostosta {name}',
  'awr.tooManyImages': '{names}: ei lisätty - yhteen viestiin mahtuu enintään {max} kuvaa.',
  'awr.messageTooLarge': '{names}: ei lisätty - viesti olisi yli {mb} Mt.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Liitetty teksti · {count} merkki',
    other: 'Liitetty teksti · {count} merkkiä',
  },
  'awr.dictatedText': {
    one: 'Saneltu teksti · {count} merkki',
    other: 'Saneltu teksti · {count} merkkiä',
  },
  'awr.inputLimit': {
    one: 'Viestiin mahtuu enintään {count} merkki',
    other: 'Viestiin mahtuu enintään {count} merkkiä',
  },
  'awr.inputLimitReached': {
    one: 'Viesti on täynnä: {count} merkki. Pidempi liitetty teksti lisätään tiedostona.',
    other: 'Viesti on täynnä: {count} merkkiä. Pidempi liitetty teksti lisätään tiedostona.',
  },
  'awr.longTextRefused': {
    one: 'Teksti on pidempi kuin viestiin mahtuu ({count} merkki) - sitä ei lisätty.',
    other: 'Teksti on pidempi kuin viestiin mahtuu ({count} merkkiä) - sitä ei lisätty.',
  },
  'awr.inputLimitFull': {
    one: 'Viesti on täynnä: {count} merkki.',
    other: 'Viesti on täynnä: {count} merkkiä.',
  },
  'awr.pastedAsFile': {
    one: 'Liitetty teksti lisättiin tiedostona: {count} merkki',
    other: 'Liitetty teksti lisättiin tiedostona: {count} merkkiä',
  },
  'awr.dictatedAsFile': {
    one: 'Saneltu teksti lisättiin tiedostona: {count} merkki',
    other: 'Saneltu teksti lisättiin tiedostona: {count} merkkiä',
  },
  'awr.attachmentSaveFailed':
    '{names}: tallentaminen tälle laitteelle epäonnistui, joten viestiä ei lähetetty. Vapauta tilaa tai poista tiedosto ja lähetä uudelleen.',
  'awr.filesEmpty': 'Ei vielä tiedostoja. Tässä näkyy se, mitä liität ja mitä avustaja kirjoittaa.',
  'awr.download': 'Lataa',
  'awr.delete': 'Poista',
  'awr.memorySaved': 'Muistissa',
  'awr.memoryUpdated': 'Muisti päivitetty',
  'awr.memoryForgotten': 'Unohdettu',
  'awr.memoryUndo': 'Kumoa',
  'awr.memoryUndone': 'Kumottu',
  'awr.lessonSaved': 'Opittu',
  'awr.lessonUpdated': 'Oppi päivitetty',
  'awr.lessonForgotten': 'Oppi unohdettu',
  'awr.preview': 'Esikatselu',
  'awr.remove': 'Poista {name}',
  'awr.noAttachmentsWhileBusy':
    'Tiedostoja ei voi lisätä avustajan työskennellessä. Lähetä ne seuraavan viestisi mukana.',
  'awr.mediaImage': 'Avustajan luoma kuva: {path}',
  'awr.mediaReferences': 'Mallikuva: {names}',
  'awr.mediaReferencesUnused': 'Ei käytetty – tämä kuvamalli ei ota mallikuvia: {names}',
  'awr.imageOpen': 'Avaa kuva {name}',
  'awr.imagePrevious': 'Edellinen kuva',
  'awr.imageNext': 'Seuraava kuva',
  'awr.imageZoom': 'Täysi koko',
  'awr.imageCount': '{index} / {total}',
  'awr.filesWritten': 'Tässä vastauksessa kirjoitetut tiedostot: {count}',
  'awr.filesNamed': 'Tämän vastauksen tiedostot: {count}',
  'awr.filesCount': 'Tiedostot: {count}',
  'awr.showInFiles': 'Näytä tiedostoissa',
  'awr.kind.image': 'Kuva',
  'awr.kind.text': 'Teksti',
  'awr.kind.file': 'Tiedosto',
  'awr.fileOpen': 'Avaa {name}',
  'awr.fileLinkOpen': '{text} - avaa tiedosto {name}',
  'awr.fileDownload': 'Lataa {name}',
  'awr.fileGone': 'ei ole enää tiedostoissa',
  'awr.fileNoPreview': 'Tämäntyyppisellä tiedostolla ei ole esikatselua. Lataa se avataksesi sen.',
  'awr.fileCut': 'Vain ensimmäiset {chars} merkkiä näytetään. Lataa tiedosto nähdäksesi loput.',
  'awr.fileShowRest': 'Näytä loput',
  'awr.fileShowLess': 'Näytä vähemmän',
  'awr.fileRendered': 'Muotoiltu',
  'awr.fileSource': 'Lähdekoodi',
  'awr.closePreview': 'Sulje esikatselu',
  'awr.fileLines': 'Rivit: {count}',
  'awr.htmlSourceNote': 'näytetään tekstinä, mitään ei suoriteta',
  'awr.htmlFrameTitle': 'Avustajan kirjoittama HTML',
  'awr.htmlSandboxed': 'eristetty',
  'awr.htmlNoNetwork': 'ei verkkoa',
  'awr.htmlScriptsOff': 'skriptit pois päältä',
  'awr.htmlLinkedFiles': 'linkitettyjä tiedostoja ei ladata: {names}',
  'awr.htmlTooLarge': 'Tämä sivu on liian suuri esikatseltavaksi. Se näytetään lähdekoodina.',
  'awr.htmlTaller': 'Suurenna esikatselun korkeutta',
  'awr.htmlShorter': 'Pienennä esikatselun korkeutta',
  'awr.usageMedia': 'Luodut kuvat: {count}',
  'awr.dictate': 'Sanele',
  'awr.dictateTitle': 'Sanelu: puhu ja muokkaa sanoja ennen lähettämistä',
  'awr.stopDictation': 'Lopeta sanelu',
  'awr.micListening': 'Kuunnellaan — lopeta napauttamalla',
  'awr.listening': 'Kuunnellaan… lopeta napauttamalla mikrofonia uudelleen',
  'awr.transcribing': 'Litteroidaan…',
  'awr.micDenied':
    'Mikrofoni on estetty tällä sivustolla. Salli se selaimen sivustoasetuksista (osoitteen vieressä oleva kuvake) ja yritä uudelleen.',
  'awr.micMissing': 'Laitteesta ei löytynyt mikrofonia.',
  'awr.micBusy': 'Mikrofoni on toisen sovelluksen käytössä.',
  'awr.micUnsupported': 'Tämä selain ei voi äänittää tällä sivulla.',
  'awr.dictationFailed': 'Sanelu ei toiminut.',
  'awr.recordVoiceMessage': 'Äänitä ääniviesti',
  'awr.voiceMessage': 'Ääniviesti',
  'awr.recording': 'Äänitetään {elapsed}',
  'awr.recordingDone': 'Liitä äänitys',
  'awr.recordingCancel': 'Hylkää äänitys',
  'awr.recordingLimit': 'Äänitys saavutti enimmäispituutensa ja pysähtyi; se on liitetty.',
  'awr.audioAttachment': 'Ääniviesti {name}',
  'awr.transcriptOf': 'Litterointi: {name}',
  'awr.transcriptNote':
    'Mitä äänityksessäsi sanottiin, kuten puhe tekstiksi -malli sen kuuli. Siinä voi olla virheitä.',
  'awr.readAloud': 'Kuuntele',
  'awr.readAloudPause': 'Tauko',
  'awr.readAloudResume': 'Jatka',
  'awr.readAloudStop': 'Lopeta lukeminen',
  'awr.readAloudLoading': 'Valmistellaan ääntä…',
  'awr.readAloudCode': 'Tässä on koodilohko; sitä ei lueta.',
  'awr.readAloudFailed': 'Sitä ei voitu lukea ääneen.',
}

export default fi
