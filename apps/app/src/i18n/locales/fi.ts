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
  'prov.cloudflareGateway':
    'Oma Cloudflare AI Gateway: monen toimittajan mallit yhden osoitteen takana sekä kuvat ja puhe Workers AI:sta.',
  'prov.local':
    'Omat OpenAI-yhteensopivat palvelimesi - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, yhdyskäytävä: yksi tai useampi, keskusteluun, kuviin tai puheeseen. Yleensä ilman avainta; tällä tietokoneella mikään ei poistu koneelta.',
  'prov.localName': 'Oma palvelimesi (OpenAI-yhteensopiva)',
  'srv.add': 'Lisää palvelin',
  'srv.edit': 'Muokkaa',
  'srv.editTitle': 'Muokkaa: {server}',
  'srv.rowBlurb': 'Oma OpenAI-yhteensopiva palvelimesi.',
  'srv.removeConfirm':
    'Poistetaanko {server}? Sen osoite, avain, lisäotsakkeet, malliluettelo ja omat äänet poistetaan tältä laitteelta, ja sillä tehdyt äänet poistetaan palvelimelta, jos sen API pystyy siihen.',
  'srv.name': 'Nimi',
  'srv.nameHint': 'Millä nimellä sovellus kutsuu palvelinta, esimerkiksi ”Ollama” tai ”Kuvat”.',
  'srv.nameTaken': 'Toisella palvelimellasi on jo tämä nimi.',
  'srv.addressHelp':
    'https:// toimii minkä tahansa isännän kanssa. Pelkkä http:// toimii vain osoitteilla localhost ja 127.0.0.1: tämä sivu ladataan https:n kautta, ja selain estää sen pyynnöt kaikkiin muihin http-osoitteisiin (sekasisältö).',
  'srv.keepSecret':
    'Jätä tyhjäksi säilyttääksesi tallennetun arvon. Se säilyy vain, niin kauan kuin osoite on sama.',
  'srv.headerName': 'Otsakkeen nimi',
  'srv.headerValue': 'Arvo',
  'srv.headerAdd': 'Lisää otsake',
  'srv.headerRemove': 'Poista tämä otsake',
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
  'key.baseUrlHintApp': 'Sen OpenAI-yhteensopiva osoite.',
  'key.plainHttp': 'Pelkkä http: avain ja keskustelu kulkevat tässä verkossa salaamattomina.',
  'key.apiKeyOptional': 'API-avain (valinnainen)',
  'key.apiKeyOptionalHint': 'Vain jos palvelin vaatii sen. Se lähetetään vain tähän osoitteeseen.',
  'key.window': 'Konteksti-ikkuna (tokeneina)',
  'key.windowHint':
    'Anna ikkuna, jolla palvelin käynnistettiin (alla oleva ohje kertoo miten). Tyhjä: palvelimen ilmoittama, muuten 4 096.',
  'key.tools': 'Työkalukutsut',
  'key.toolsHint': 'Jos et ole varma, pidä ensimmäinen: se toimii minkä tahansa mallin kanssa.',
  'key.images': 'Kuvat',
  'key.imageModel': 'Kuvamalli (valinnainen)',
  'key.imageModelHint':
    'Palvelimesi malli, joka tekee kuvia (POST /v1/images/generations). Tyhjä: listasta etsitään malli, jonka nimi kertoo sen.',
  'key.imageEdits': 'Mallikuvat',
  'key.speechModel': 'Puhemalli (valinnainen)',
  'key.speechModelHint':
    'Malli, jolla palvelimesi lukee ääneen (POST /v1/audio/speech), esimerkiksi tts-1-hd. Tyhjä: listasta etsitään malli, jonka nimi kertoo sen.',
  'key.headers': 'Lisäotsakkeet (valinnainen)',
  'key.headersHint':
    'Lähetetään vain tämän palvelimen osoitteeseen - esimerkiksi CF-Access-Client-Id ja CF-Access-Client-Secret Cloudflare Accessin takana olevalle yhdyskäytävälle. Sellaisen yhdyskäytävän on myös sallittava tämän sivuston alkuperä CORS-asetuksissaan.',
  'cfg.address': 'Yhdyskäytävän osoite',
  'cfg.addressHint':
    'Yhdyskäytäväsi osoite omassa verkkotunnuksessasi, esimerkiksi https://ai.example.com - /compat-päätteellä tai ilman.',
  'cfg.token': 'Yhdyskäytävän tunnus (valinnainen)',
  'cfg.tokenHint':
    'Vain todennusta vaativalle yhdyskäytävälle: AI Gateway → yhdyskäytäväsi → Settings → Authenticated Gateway → Create token. Lähetetään otsakkeessa cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (valinnainen)',
  'cfg.accessIdHint':
    'Vain Cloudflare Accessin takana olevalle yhdyskäytävälle: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (valinnainen)',
  'cfg.accessSecretHint':
    'Näytetään vain kerran, kun palvelutunnus luodaan. Täytä molemmat Access-kentät tai ei kumpaakaan.',
  'cfg.imageModel': 'Kuvamalli (valinnainen)',
  'cfg.imageModelHint':
    'Workers AI -mallin tunniste, esimerkiksi @cf/black-forest-labs/flux-1-schnell. Yhdyskäytävän luettelo ei sisällä kuvamalleja, joten muutama tunnettu tarjotaan silti.',
  'cfg.help':
    'Käytä omassa verkkotunnuksessasi olevaa yhdyskäytävää (AI Gateway → yhdyskäytäväsi → Domains), joka sallii osoitteen {origin}. Selain ei voi kutsua osoitetta gateway.ai.cloudflare.com: se ei anna toisen sivuston lukea vastauksiaan.',
  'cfg.docs': 'Cloudflare AI Gatewayn ohjeet',
  'region.international': 'Kansainvälinen',
  'region.singapore': 'Kansainvälinen (Singapore)',
  'region.china': 'Kiina',
  'region.beijing': 'Kiina (Peking)',
  'opt.toolsPrompted': 'Ohjeiden kautta (mikä tahansa malli)',
  'opt.toolsNative': 'Natiivi funktiokutsu',
  'opt.imagesNo': 'Mallit lukevat vain tekstiä',
  'opt.imagesYes': 'Mallit lukevat myös kuvia',
  'opt.editsNo': 'Vain kuvauksesta',
  'opt.editsYes': 'Myös kuvistasi (/v1/images/edits)',
  'local.note':
    'Osoitteen tarkistamiseksi sovellus pyytää palvelimelta sen malliluettelon. Sitten osoite ja avain tallennetaan salattuina tähän selaimeen.',
  'local.test': 'Testaa yhteys',
  'local.testing': 'Testataan…',
  'local.testOk': 'Palvelin osoitteessa {url} vastaa. Malleja: {count} - {models}',
  'local.testImages': 'Tekee kuvia: {models}',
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
  'err.unauthorized':
    'Tarjoaja ei hyväksynyt avainta ({status}). Tarkista, että kopioit sen kokonaan.',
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
  'err.localImageElsewhere':
    'Palvelimesi vastasi kuvalla toisessa osoitteessa. Sovellus hakee kuvia vain itse palvelimelta.',
  'err.localWindow': 'Konteksti-ikkuna on tokenien määrä, vähintään 2 048.',
  'err.localNoModels':
    'Palvelin vastaa, mutta ei luettele yhtään käyttökelpoista mallia - ei keskustelu-, kuva- eikä puhemallia. Lataa ensin jokin (esimerkiksi ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access tarvitsee sekä Client ID:n että Client Secretin. Täytä molemmat tai jätä molemmat tyhjiksi.',
  'err.cfHost':
    'Selain ei voi kutsua osoitetta gateway.ai.cloudflare.com: se ei anna osoitteen {origin} lukea vastauksiaan (CORS). Käytä omassa verkkotunnuksessasi olevaa yhdyskäytävää (AI Gateway → yhdyskäytäväsi → Domains).',
  'err.cfCors':
    'Yhdyskäytävä osoitteessa {url} vastasi, mutta hylkäsi tämän sivun (CORS). Sen täytyy sallia {origin}. Jos se on Cloudflare Accessin takana, tarkista myös Client ID ja Client Secret.',
  'err.cfUnreachable': 'Osoitteesta {url} ei vastattu. Tarkista yhdyskäytävän osoite ja yhteytesi.',
  'err.cfRefused':
    'Yhdyskäytävä epäsi pääsyn ({status}). Tarkista yhdyskäytävän tunnus sekä Cloudflare Accessin Client ID ja Client Secret.',
  'err.cfUrlInvalid': 'Tämä ei ole yhdyskäytävän osoite. Anna esimerkiksi https://ai.example.com.',
  'err.cfModel': 'Kuvamalli on Workers AI -tunniste, kuten @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Tätä otsaketta ei voi lähettää: {name}. Käytä yksinkertaista nimeä (kirjaimia, numeroita, väliviivoja), jonka selain sallii, ja yksirivistä arvoa.',
  'err.serverSaid': '{server} vastasi virheellä ({status}): ”{message}”',
  'err.localRun':
    'Palvelimesi ei vastannut. Tarkista, että se on yhä käynnissä ja hyväksyy tämän sivun (Asetukset → Palveluntarjoajat).',
  'err.run':
    'Vastausta ei voitu viedä loppuun. Yritä uudelleen; jos sama toistuu, tarkista palveluntarjoaja ja sen mallit asetuksista.',
  'err.runContext':
    'Tämä keskustelu on liian pitkä mallille {model} (sen ikkuna on ~{window} tokenia), vaikka aiempi osa tiivistettäisiin. Aloita uusi keskustelu tai valitse malli, jolla on suurempi ikkuna.',
  'err.runContextNoSize':
    'Tämä keskustelu on liian pitkä mallin {model} ikkunalle, vaikka aiempi osa tiivistettäisiin. Aloita uusi keskustelu tai valitse malli, jolla on suurempi ikkuna.',
  'err.runOverhead':
    'Pelkät agentin ohjeet ja työkalut vievät noin {tokens} tokenia, enemmän kuin mallin {model} ikkunaan mahtuu. Valitse malli, jolla on suurempi ikkuna, tai poista käytöstä joitakin MCP-palvelimia ja taitoja.',
  'err.runNoPlan':
    '{model} ei noudattanut agentin muotoa: se ei kirjoittanut suunnitelmaa, jonka agentti voisi lukea. Yritä uudelleen tai valitse vahvempi malli.',
  'err.runCutOff':
    '{model} katkesi {tokens} tokenin kohdalla ennen kuin suunnitelma valmistui. Valitse vahvempi malli tai malli, jolla on suurempi ikkuna.',
  'err.runCutAssumed':
    '{model} katkesi {tokens} tokenin kohdalla ennen kuin suunnitelma valmistui: sen osuus {window} tokenin ikkunasta, jonka sovellus oletti, koska {server} ei ilmoita ikkunaa. Jos palvelin ajaa sitä suuremmalla ikkunalla, anna se tämän mallin hienosäädöissä.',
  'err.runNoAnswer':
    '{model} ei kirjoittanut vastausta. Yritä uudelleen tai valitse vahvempi malli.',
  'err.toolsRefused':
    '{server} hylkäsi mallin {model} työkalukutsut. Valitse kohdassa Asetukset → Palveluntarjoajat työkalukutsuiksi ”Ohjeiden kautta” tai valitse toinen malli.',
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
  'tiers.thinkingHint': 'Keskustelussa tehty valinta on etusijalla.',
  'tiers.thinkingDevice': 'Tällä laitteella: mallin asettama, ei täällä.',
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
  'use.title': 'Käytössä olevat mallit',
  'use.lead':
    'Vain täällä päälle kytkettyjä malleja käytetään: ”Automaattinen” valitsee niistä, ja vain ne näkyvät sovelluksessa. Päälle kytketty ryhmä saa mukaan myös mallit, jotka palvelin lisää siihen.',
  'use.choose': 'Valitse mallit',
  'use.needed': {
    one: '{server} tarjoaa {count} mallin. Valitse, mitä niistä sovellus saa käyttää. Siihen asti käytetään vain itse valitsemiasi malleja.',
    other:
      '{server} tarjoaa {count} mallia. Valitse, mitä niistä sovellus saa käyttää. Siihen asti käytetään vain itse valitsemiasi malleja.',
  },
  'use.noChat':
    'Yksikään palvelimen {server} käytössä olevista malleista ei osaa keskustella. Valitse, mitä malleja sovellus saa käyttää.',
  'use.allUsed': {
    one: '{count} malli on käytössä',
    other: 'Kaikki {count} mallia ovat käytössä',
  },
  'use.some': 'Käytössä: {used}/{total}',
  'use.all': 'Kaikki',
  'use.none': 'Ei mitään',
  'use.group': 'Käytä kaikkia ryhmän {group} malleja',
  'use.model': 'Käytä mallia {model}',
  'use.other': 'Ei ryhmää',
  'use.count': '{used}/{total}',
  'use.named': 'Määritetty palvelimen asetuksissa',
  'use.pinned': 'Aina käytössä: kuviin ja puheeseen',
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
  'chat.voiceMessage': 'Ääniviesti',
  'chat.notHere':
    'Tätä keskustelua ei ole tällä laitteella. Keskustelut säilyvät selaimessa, jossa ne aloitettiin: linkki keskusteluun avaa sen vain siellä.',
  'chats.stops': 'Vastauksia kirjoitetaan vielä. Tämä pysäyttää ne.',
  'chat.emptyLead':
    'Kysy millä kielellä tahansa. Tarkkoja vastauksia varten, kuten summia, päivämääriä tai luettelon siistimistä, voin ajaa pienen ohjelman.',
  'chat.try1': 'Montako päivää on vuoden loppuun?',
  'chat.try2':
    'Järjestä tämä luettelo ja poista toistot: päärynä, omena, viikuna, omena, kiivi, päärynä',
  'chat.try3': 'Auta minua kirjoittamaan kohtelias kieltäytyminen kutsusta',
  'chat.orchestrate': 'Suorita tehtävä agenttien graafina',
  'chat.orchestrateHint': 'Kuvaile tehtävä agenttien graafille.',
  'chat.orchestrateExample':
    'Vertaa kolmea ohjelmointikieltä backendiin:\n1. Kerää tietoa suosituimmista kielistä\n2. Valitse kolme parasta ja valitse samalla kriteerit, joilla kieli arvioidaan\n3. Arvioi valitut kielet rinnakkain\n4. Anna kriitikoiden käydä arviot läpi\n5. Kokoa tulos siistiksi HTML-taulukoksi',
  'chat.settings': 'Asetukset',
  'chat.provider': 'Tarjoaja',
  'chat.auto': 'Automaattinen',
  'chat.autoAcross': 'Automaattinen kaikista tarjoajista',
  'chat.autoAcrossShort': 'Automaattinen · kaikki',
  'chat.thinkingFallback': 'Oletus ({level} ei käytettävissä näille malleille)',
  'chat.fitDone':
    'Vaihdettu malliin {model} (ikkuna ~{window} tokenia): {by} tiivisti aiemman keskustelun, jotta se mahtuu.',
  'chat.fitTooLong':
    'Vaihdettu malliin {model} (ikkuna ~{window} tokenia): vaikka {by} tiivisti sen, keskustelu on sille liian pitkä. Aloita uusi keskustelu tai valitse malli, jolla on suurempi ikkuna.',
  'chat.fitNone':
    'Tämä keskustelu on liian pitkä mallille {model} (ikkuna ~{window} tokenia), eikä mikään yhdistetty malli pystynyt tiivistämään sitä. Aloita uusi keskustelu tai valitse malli, jolla on suurempi ikkuna.',
  'chat.runWindow': 'ikkuna ~{tokens}',
  'chat.runWindowCompacted': 'ikkuna ~{tokens} · tiivistetty',
  'chat.fitOverhead':
    'Mallin {model} ikkuna (~{window} tokenia) on liian pieni jo pelkästään avustajan ohjeille ja työkaluille (noin {tokens} tokenia). Valitse malli, jonka ikkuna on suurempi.',
  'chat.fitOverheadDevice':
    'Mallin {model} ikkuna (~{window} tokenia) on liian pieni avustajan ohjeille ja työkaluille tällä laitteella (noin {tokens} tokenia). Valitse malli, jonka ikkuna on suurempi.',
  'chat.noFileWritten': 'Tässä vastauksessa ei kirjoitettu yhtään tiedostoa.',
  'chat.tooSmall': 'liian pieni tähän keskusteluun',
  'chat.noToolCalls': 'työkalut ohjeiden kautta',
  'models.showAll': 'Näytä kaikki mallit',
  'models.hideUnfit': 'Piilota mallit, jotka eivät pysty ajamaan agenttia',
  'models.hiddenNote':
    'Piilotettuja malleja, jotka eivät pysty ajamaan agenttia: {count}. Ota käyttöön nähdäksesi ne syineen; voit silti valita jonkin.',
  'models.whyNotChat': 'ei keskustelumalli',
  'models.whyNoTools': 'ei työkalukutsuja',
  'models.whyTooSmall': 'liian pieni agentille',
  'picker.title': 'Valitse malli',
  'picker.open': 'Hae kaikista malleista…',
  'picker.search': 'Hae malleja',
  'picker.pinned': 'Kiinnitetyt',
  'picker.recent': 'Viimeisimmät',
  'picker.pin': 'Kiinnitä {model}',
  'picker.unpin': 'Irrota {model}',
  'picker.none': 'Mikään malli ei vastaa hakua ”{query}”.',
  'picker.tools': 'työkalut',
  'picker.vision': 'kuvat',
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
  'img.leadOff':
    'Avustaja voi luoda kuvia yhdistetyn palveluntarjoajan kuvamallilla (jokainen kuva maksetaan avaimellasi), omalla palvelimellasi tai tällä laitteella.',
  'img.leadServer':
    'Avustaja luo kuvia palvelimesi {server} kuvamallilla. Se toimii siellä: mikään palveluntarjoaja ei laskuta siitä avaintasi.',
  'img.leadGateway':
    'Avustaja luo kuvia Workers AI -kuvamallilla Cloudflare AI Gatewaysi kautta. Cloudflare laskuttaa ne tililtäsi.',
  'img.leadDevice':
    'Avustaja luo kuvia mallilla {model} tällä laitteella. Se toimii täällä: ilmaiseksi ja ilman verkkoa, kun malli on ladattu.',
  'img.off': 'Pois',
  'img.model': 'Kuvamalli',
  'img.auto': 'Automaattinen: {model}',
  'img.none':
    'Mikään yhdistetyistä palveluntarjoajista ei voi luoda kuvia täällä. Google AI, OpenAI, OpenRouter ja Cloudflare AI Gateway voivat.',
  'img.noModel': 'Tällä palvelun {provider} avaimella ei ole yhtään kuvamallia.',
  'img.pictures': 'Kun pyydän kuvaa',
  'img.picturesAsk': 'Kysy minulta',
  'img.picturesGenerate': 'Luo aina',
  'img.picturesDraw': 'Piirrä aina',
  'img.picturesNote':
    '”Kysy minulta”: kerran keskustelua kohden avustaja kysyy, luodaanko kuva (se kuluttaa tämän avaimen kuvakiintiötä) vai piirretäänkö se SVG:nä.',
  'img.picturesNoteServer':
    '”Kysy minulta”: kerran keskustelua kohden avustaja kysyy, luodaanko kuva (palvelimesi tekee sen) vai piirretäänkö se SVG:nä.',
  'img.picturesNoteGateway':
    'Kysy minulta: kerran keskustelua kohti avustaja kysyy, luodaanko kuva (yhdyskäytäväsi tekee sen, Cloudflare laskuttaa) vai piirretäänkö se SVG:nä.',
  'img.picturesNoteDevice':
    '”Kysy minulta”: kerran keskustelua kohden avustaja kysyy, luodaanko kuva (tehdään tällä laitteella, ilmaiseksi) vai piirretäänkö se SVG:nä.',
  'img.deviceNote':
    'Kuvat tekee {model} tällä laitteella: kuvausta ei lähetetä minnekään, ja se on maksutonta. Kuva on 384 × 384 pikseliä ja vie muutaman minuutin; keskustelu näyttää edistymisen ja Pysäytä-painikkeen.',
  'img.deviceNoteCpu':
    'Kuvat tekee {model} tällä laitteella: kuvausta ei lähetetä minnekään, ja se on maksutonta. Kuva on 512 × 512 pikseliä ja vie muutaman minuutin; keskustelu näyttää edistymisen ja Pysäytä-painikkeen.',
  'img.deviceNote512':
    'Kuvat tekee {model} tällä laitteella: kuvausta ei lähetetä minnekään, ja se on maksutonta. Kuva on 512 × 512 pikseliä ja vie muutaman minuutin; keskustelu näyttää edistymisen ja Pysäytä-painikkeen.',
  'img.deviceNote1024':
    'Kuvat tekee {model} tällä laitteella: kuvausta ei lähetetä minnekään, ja se on maksutonta. Kuva on 1024 × 1024 pikseliä ja vie muutaman minuutin; keskustelu näyttää edistymisen ja Pysäytä-painikkeen.',
  'img.deviceOffer':
    'Kuvia voi tehdä myös tällä laitteella, ilman palveluntarjoajaa ja lähettämättä mitään: lataa {model} ({size}) alta ja valitse sitten yltä ”{option}”. Se toimii grafiikkasirulla ja vie muutaman minuutin kuvaa kohden.',
  'img.deviceModel': 'Malli tällä laitteella',
  'img.deviceOfferCpu':
    'Kuvia voi tehdä myös tällä laitteella, ilman palveluntarjoajaa ja lähettämättä mitään: lataa {model} ({size}) alta ja valitse sitten yltä ”{option}”. Se toimii suorittimella ja vie muutaman minuutin kuvaa kohden.',
  'img.deviceAbsent':
    'Kuvat on asetettu tehtäviksi tällä laitteella, mutta {model} ei ole täällä - poistettu, selaimen tyhjentämä tai tämä on eri laite. Lataa se alta tai valitse palveluntarjoaja: siihen asti kuvia ei tehdä.',
  'img.deviceMaking': 'Kuvaa tehdään tällä laitteella: {percent} %',
  'img.deviceLoading': 'Ladataan {model} tällä laitteella…',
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
    'Mikään palveluntarjoajistasi ei muuta täällä puhetta tekstiksi (Google, OpenAI, OpenRouter ja Cloudflare AI Gateway muuttavat).',
  'voice.sttModel': 'Puhe tekstiksi -malli',
  'voice.sttSound':
    'Ääni menee palveluun {provider} avaimellasi vain, kun käytät mikrofonia tai liität äänitteen. Mikrofonin kuulemaa ei säilytetä tällä laitteella.',
  'voice.sttCostOpenai': 'OpenAI laskuttaa äänen minuuttien mukaan: noin $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google laskuttaa äänen mallin syötetokeneina (noin 25 sekunnissa); ilmaisella avaimella on päiväraja.',
  'voice.sttCostOpenrouter':
    'Tällä laitteella tallenne muunnetaan WAV-tiedostoksi; OpenRouter välittää sen valitun mallin omalle palveluntarjoajalle, jota pyydetään kirjoittamaan vain se, mitä sanottiin. Se laskutetaan mallin äänisyötteenä OpenRouterin sille ilmoittamin hinnoin.',
  'voice.dictation': 'Sanelu: mikrofoni viestikentässä',
  'voice.engine': 'Tunnistaja',
  'voice.engineProvider': '{provider}, omalla avaimellasi',
  'voice.engineGateway': 'Cloudflare AI Gatewaysi',
  'voice.engineBrowser': 'Selaimen oma puhepalvelu',
  'voice.engineBrowserNote':
    'Selaimen palvelua käytettäessä äänesi menee selaimen valmistajalle – Googlelle Chromessa, Applelle Safarissa – eikä yhdistämällesi palveluntarjoajalle.',
  'voice.readTitle': 'Ääneen lukeminen',
  'voice.read': 'Kuuntele-painike jokaisessa vastauksessa',
  'voice.readBy': 'Lukija',
  'voice.readDevice': 'Tämän laitteen äänet (maksuton)',
  'voice.readDeviceNote':
    'Useimmat selaimen äänet ovat tällä laitteella ja toimivat ilman verkkoa; verkkoääni (merkitty) lähettää tekstin selaimen valmistajalle.',
  'voice.online': 'verkossa',
  'voice.readProvider': 'Palvelun {provider} ääni',
  'voice.readClone': 'Oma äänesi tällä laitteella',
  'voice.readModel': 'Puhemalli tällä laitteella',
  'voice.cloneNote':
    '{voice} lukee englantia tällä laitteella: mitään ei lähetetä. Muut kielet lukee laitteen ääni alla. Ensimmäinen pala vie hetken.',
  'voice.modelNote':
    '{model} lukee tällä laitteella valitulla äänellä: mitään ei lähetetä, ja se on ilmaista. Kielen, jota sillä ei ole, lukee alla oleva laitteen ääni. Ensimmäinen osa kestää hetken.',
  'voice.cloneOther': 'Oma äänesi tällä laitteella puhuu vain englantia: tämän luki laitteen ääni.',
  'voice.modelOther': '{model} ei puhu tätä kieltä: sen luki laitteen ääni.',
  'voice.readSends':
    'Vastauksen teksti menee palveluun {provider} avaimellasi aina, kun painat Kuuntele.',
  'voice.readSendsServer':
    'Vastauksen teksti menee palvelimellesi {provider} aina, kun painat Kuuntele.',
  'voice.readSendsGateway':
    'Vastauksen teksti kulkee Cloudflare AI Gatewaysi kautta aina, kun painat Kuuntele.',
  'voice.sttSoundGateway':
    'Ääni kulkee Cloudflare AI Gatewaysi kautta vain, kun käytät mikrofonia tai liität äänitteen. Mikrofonin kuulemaa ei säilytetä tällä laitteella.',
  'voice.sttCostCloudflare':
    'Workers AI laskuttaa äänen keston mukaan: noin $0.0005 minuutilta (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI laskuttaa luetun tekstin mukaan: $0.015 (aura-1) tai $0.030 (aura-2) tuhatta merkkiä kohti.',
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
  'voice.ttsCostLocal': 'Ilmainen: oma palvelimesi lukee.',
  'voice.readFallback':
    'Palvelimesi ei vastannut, joten tämä vastaus luetaan tämän laitteen äänellä.',
  'voice.readReplaced':
    'Palvelulla {provider} ei ole nyt ääntä käytettävissä, joten tämä vastaus luetaan toisella äänellä.',
  'voice.readFailed': 'Ääneen lukeminen ei toiminut: {reason}',
  'voice.notTranscript':
    'Malli ei vastannut litteroinnilla siitä, mitä sanottiin: valitse toinen puhe tekstiksi -malli kohdassa Asetukset → Ääni.',
  'voice.unreadable': 'Tämä selain ei pystynyt lukemaan tallennetta.',
  'voice.tooLong': 'Tallenne on yli 5 minuutin pituinen.',
  'voice.pendingStt':
    'Puheentunnistukseksi on valittu {model}, jota ei vielä ole tällä laitteella: sanelu ja ”Vuorotellen”-tila ovat pois päältä, kunnes se on ladattu.',
  'voice.pendingRead':
    'Ääneen lukemiseksi on valittu {model}, jota ei vielä ole tällä laitteella: kunnes se on ladattu, laitteen äänet lukevat.',
  'voice.pendingSetup':
    '{model}, valittu kohdassa Asetukset → Ääni, ei voi toimia tällä laitteella: valitse siellä toinen malli.',
  'voice.pendingAction': 'Ääniasetukset',
  'talk.title': 'Keskustelu',
  'talk.lead':
    'Puhu kädet vapaina: avustaja kuuntelee, vastaa ääneen ja kuuntelee taas. Sanottu jää keskusteluun tekstinä. Ääntä ei säilytetä.',
  'talk.on': 'Äänikeskustelu',
  'talk.way': 'Puhumisen tapa',
  'talk.wayLive': 'Google AI -suoratoisto',
  'talk.wayChain': 'Tunnistus ja ääneen luku',
  'talk.price': 'Noin {price} minuutilta',
  'talk.priceUnder': 'Alle {price} minuutilta',
  'talk.soundLive': 'Ääni lähetetään avaimellasi suorana Google AI:lle, ja Google vastaa ääneen.',
  'talk.soundSent': 'Ääni lähetetään avaimellasi palveluun {provider} tekstiksi kirjoitettavaksi.',
  'talk.soundServer': 'Ääni lähetetään palvelimellesi {provider} tekstiksi kirjoitettavaksi.',
  'talk.soundGateway': 'Ääni kulkee Cloudflare AI Gatewaysi kautta tekstiksi kirjoitettavaksi.',
  'talk.soundHere': 'Puhe tunnistetaan tällä laitteella, eikä sen ääntä lähetetä mihinkään.',
  'talk.readBy': '{provider} lukee vastaukset ääneen ja saa niiden tekstin.',
  'talk.readBrowser': 'Selaimesi äänet lukevat vastaukset.',
  'talk.readHere': 'Tällä laitteella oleva äänimalli lukee vastaukset.',
  'talk.none':
    'Puhuaksesi täällä yhdistä Google AI tai puheentunnistusta tarjoava palvelu, tai lataa puhemalli.',
  'talk.name': 'Avustajan nimi',
  'talk.nameHint': 'Voit puhutella sitä nimellä. Tyhjä: ei nimeä.',
  'talk.silence': 'Lopeta hiljaisuuden jälkeen',
  'talk.max': 'Pisin keskustelu',
  'talk.minutes': '{count} min',
  'talk.strict': 'Puhuttu kyllä vaatii myös luvun',
  'talk.strictHint':
    'Keskustelussa sanot ”kyllä” ja kuulemasi luvun; Vuorotellen-tilassa vain painike sallii toiminnon.',
  'talk.needsPress': 'Tämän sallii vain painike: puhuttu ”kyllä” ei riitä.',
  'talk.bargeIn': 'Keskeytä luenta äänellä',
  'talk.bargeInOff': 'Pois',
  'talk.bargeInOffHint':
    'Mikrofoni on kiinni, kun vastausta luetaan. Pysäytyspainike lopettaa luvun.',
  'talk.bargeInAuto': 'Älykäs',
  'talk.bargeInAutoHint':
    'Keskeytä luku puhumalla sekunti tai pari ja puhu, kun sovellus kuuntelee: luvun päälle sanottua ei lähetetä. Yksi lyhyt sana ei välttämättä riitä, eikä vain vähän kaiutinta kovempi ääni välttämättä keskeytä lukua lainkaan. Joidenkin äänien, kuten laitteen omien, kanssa se ei pysty erottamaan ääntäsi lukemisesta: silloin mikrofoni pysyy kiinni. Jos luvun ääni palaa selvästi viiveellä, kuten monilla Bluetooth-kaiuttimilla, puhe ei keskeytä sitä: käytä pysäytyspainiketta.',
  'talk.bargeInAlways': 'Aina',
  'talk.bargeInAlwaysHint': 'Kuulokkeilla. Kaiuttimesta avustaja kuulee itsensä.',
  'talk.tasks': 'Useita asioita yhtä aikaa',
  'talk.tasksHint':
    'Enintään 3 tehtävää toimii taustalla, kun puhut. Jokainen kysyy ennen kuin muuttaa jotain, ja voit kysyä, miten se etenee, tai pysäyttää sen. Pois: yksi asia kerrallaan.',
  'talk.tasksHintOne':
    'Tehtävät toimivat taustalla, kun puhut, yksi kerrallaan: muut odottavat vuoroaan. Jokainen kysyy ennen kuin muuttaa jotain, ja voit kysyä, miten se etenee, tai pysäyttää sen.',
  'talk.taskTokens': 'Tehtävien tokenibudjetti',
  'talk.taskTokensHint':
    'Yhden keskustelun kaikille tehtäville yhteensä. Kun se on käytetty, sinulta kysytään, jatketaanko.',
  'talk.tokens': '{tokens} tokenia',
  'talk.tokensNone': 'Ei rajaa',
  'talk.autopilot': 'Autopilotti keskusteluissa',
  'talk.autopilotHint':
    'Toiminnot tehdään kysymättä, myös peruuttamattomat. Varoitus näytetään kerran.',
  'talk.consentTitle': 'Lähetetäänkö ääni palveluun {provider}?',
  'talk.consentKept': 'Ääntä ei säilytetä. Sanotusta tulee keskustelun tavallisia viestejä.',
  'talk.consentAllow': 'Salli ja aloita',
  'talk.autoTitle': 'Autopilotilla',
  'talk.autoSoon': 'Se suoritetaan ilmoituksen jälkeen, ellet puhu. Peruuta sanomalla ”{stop}”.',
  'talk.autoIn':
    'Se suoritetaan {seconds} sekunnin kuluttua, ellet puhu. Peruuta sanomalla ”{stop}”.',
  'talk.stop': 'Pysäytä',
  'talk.errorKey':
    'Palvelun {provider} avain puuttuu tai hylättiin. Tarkista se kohdassa ”Palveluntarjoajat”.',
  'talk.errorOffline': 'Olet offline-tilassa. Keskustelu vaatii yhteyden.',
  'talk.errorStart': 'Keskustelua ei voitu aloittaa.',
  'talk.modes':
    'Kumpikin äänitila kytketään omalla painikkeellaan viestikentän alta. Tässä näkyy, millä kumpikin toimii.',
  'talk.change': 'Vaihda',
  'set.title': 'Asetukset',
  'set.back': 'Takaisin keskusteluun',
  'set.closeConfirm': 'Suljetaanko tallentamatta? Lomakkeeseen kirjoittamasi häviää.',
  'set.language': 'Kieli',
  'set.languageAuto': 'Automaattinen: {language}',
  'set.appearance': 'Ulkoasu',
  'set.appearanceStandard': 'Vakio',
  'set.appearanceGlass': 'Lasi',
  'set.appearancePaper': 'Paperi',
  'set.appearanceContrast': 'Suuri kontrasti',
  'set.appearanceNote':
    'Lasi muuttuu itsestään umpinaiseksi, kun laitteesi pyytää vähemmän läpinäkyvyyttä tai enemmän kontrastia.',
  'set.providers': 'Tarjoajat',
  'set.operator': 'Vastaa keskustelussa',
  'set.useForChat': 'Käytä keskustelussa',
  'set.connected': 'Yhdistetty',
  'set.connect': 'Yhdistä',
  'set.recheck': 'Tarkista avain',
  'set.replaceKey': 'Vaihda avain',
  'set.keyOk': 'Avain toimii.',
  'set.remove': 'Poista avain',
  'set.removeConfirm': 'Poistetaanko tarjoajan {provider} avain tältä laitteelta?',
  'set.models': 'Mallit',
  'set.subagents': 'Apuagentit',
  'set.subagentsLead':
    'Avustaja voi käynnistää apulaisia tehtävän osiin. Ne toimivat samoilla malleilla, käyttävät tämän keskustelun budjettia ja kysyvät ennen muutoksia, kuten avustaja itse.',
  'set.tools': 'Työkalut',
  'set.toolsLead': 'Mitä avustaja osaa itse. Pois kytkemääsi se ei saa käyttöönsä.',
  'set.runJs': 'JavaScriptin suoritus',
  'set.runJsLead': 'Tarkat laskut, päivämäärät ja tietojen jäsennys. Ei verkkoyhteyttä.',
  'set.runSql': 'SQL-taulukot',
  'set.runSqlLead':
    'Muistissa oleva tietokanta summiin, ryhmittelyyn ja paremmuusjärjestyksiin. Kestää yhden tehtävän.',
  'set.workspace': 'Tiedostot',
  'set.workspaceLead':
    'Avustaja lukee tiedostojasi ja tallentaa uusia. Ne säilyvät tällä laitteella. Pois kytkeminen ei poista mitään.',
  'set.webFetch': 'Sivustojen lukeminen',
  'set.webFetchLead': 'Avustaja avaa sivuja ja lukee ne.',
  'set.hosts': 'Sivuston osoite',
  'set.hostsNote':
    '{wildcard} kattaa aliverkkotunnukset. Selaimessa voi lukea vain sivustoja, jotka sallivat sen.',
  'set.hostsNoteAccess':
    '{wildcard} kattaa aliverkkotunnukset. Lukea voi vain sivustoja, jotka sallivat sen tai joilla olet sallinut laajennuksen.',
  'set.hostsSecret': 'Tämä näyttää salasanalta tai avaimelta.',
  'set.onlyAllowed': 'Vain sallitut',
  'set.anySite': 'Kaikki',
  'set.anySiteWarn':
    'Silloin avustaja voi lukea mitä tahansa julkista sivustoa, ja sivulla voi olla sitä ohjaamaan kirjoitettua tekstiä.',
  'set.hostBad': 'Kirjoita sivuston osoite, esimerkiksi en.wikipedia.org.',
  'set.hostDuplicate': '{host} on jo luettelossa.',
  'set.hostsFull': 'Luettelo on täynnä. Poista sivusto, niin voit lisätä toisen.',
  'set.hostLast':
    'Viimeinen sivusto pysyy luettelossa. Jos mitään sivustoa ei saa lukea, kytke lukeminen pois.',
  'set.hostsAsk': 'Jos tarvitaan sivusto, jota ei ole luettelossa, avustaja kysyy keskustelussa.',
  'set.siteFromChat': 'lisätty keskustelusta',
  'set.keyAdd': 'Lisää avain',
  'set.keyAddSite': 'Lisää sivusto, jolla on avain',
  'set.keySites': 'Sivustot, joilla on avain',
  'set.keyHeaders': 'Avain lisätty: {names}',
  'set.keyMissing': 'Avain puuttuu',
  'set.keyWrites': 'Saa muuttaa tietoja',
  'set.keyListed': 'Sivusto näkyy sallittujen luettelossa itsestään.',
  'set.keyHow': 'Miten avain lähetetään',
  'set.keyBearer': 'Bearer-tunniste',
  'set.keyCustom': 'Oma otsake',
  'set.keyToken': 'Tunniste',
  'set.keySaved': 'Tallennettu',
  'set.keyReplace': 'Korvaa se kirjoittamalla uusi.',
  'set.keyPrivate': 'Avustaja ei näe avainta. Se lähetetään vain osoitteeseen {host}.',
  'set.keyPrivateSite': 'Avustaja ei näe avainta. Se lähetetään vain tälle sivustolle.',
  'set.keyCors': 'Tässä toimivat vain palvelut, jotka hyväksyvät pyyntöjä selaimesta.',
  'set.keyCorsAccess':
    'Jos palvelu ei hyväksy pyyntöjä selaimesta, avaa sen sivusto välilehteen ja salli laajennus siellä.',
  'set.keyMoreHeader': 'Lisää toinen otsake',
  'set.keyRemoveHeader': 'Poista otsake',
  'set.keyWrite': 'Salli tietojen muuttaminen',
  'set.keyWriteNote':
    'Muuten avustaja voi vain lukea. Muutokset vahvistetaan keskustelun tavallisten sääntöjen mukaan.',
  'set.keyDeleteSite': 'Poista sivusto',
  'set.keyDelete': 'Poista avain',
  'set.keyDeleteAsk': 'Poistetaanko {host}? Myös sen avain poistetaan.',
  'set.keyDeleteLast':
    '{host} on ainoa sallittu sivusto, joten se pysyy luettelossa. Vain avain poistetaan.',
  'set.keyBadHost': 'Kirjoita yksi tarkka osoite, esimerkiksi api.example.com, ilman merkkiä *.',
  'set.keyHasOne': 'Sivustolla {host} on jo avain.',
  'set.keyTooMany': 'Avain voi olla enintään {max} sivustolla.',
  'set.keyNoToken': 'Kirjoita tunniste.',
  'set.keyNoName': 'Kirjoita otsakkeen nimi.',
  'set.keyBadName': '{name} ei ole otsakkeen nimi.',
  'set.keyRefusedName': 'Selain ei anna asettaa otsaketta {name}.',
  'set.keyTwice': '{name} on mainittu kahdesti.',
  'set.keyNoValue': 'Kirjoita otsakkeen arvo.',
  'set.keyBadValue': 'Arvo on yksi rivi latinalaisia kirjaimia, numeroita ja merkkejä.',
  'set.keyManyHeaders': 'Enintään {max} otsaketta sivustoa kohti.',
  'set.keyNotSaved': 'Avainta ei voitu tallentaa.',
  'chat.siteBlocked':
    '{host} ei vastannut selaimelle. Tässä toimivat vain palvelut, jotka hyväksyvät pyyntöjä selaimesta; sivusto voi myös olla poissa käytöstä.',
  'chat.siteBlockedAccess':
    '{host} ei vastannut. Jos se ei hyväksy pyyntöjä selaimesta, avaa se välilehteen ja salli laajennus siellä; sivusto voi myös olla poissa käytöstä.',
  'chat.siteBlockedWrite':
    'Muutos on silti voinut toteutua: tarkista sivustolta ennen kuin yrität uudelleen.',
  'set.siteListFull':
    'Sivustoluettelo on täynnä, joten sivustoa {host} ei tallennettu. Avustaja voi toistaiseksi lukea sitä ja kysyy myöhemmin uudelleen.',
  'set.siteNotSaved':
    'Sivustoa {host} ei voitu lisätä sivustoluetteloon. Avustaja voi toistaiseksi lukea sitä ja kysyy myöhemmin uudelleen.',
  'set.ask': 'Kysymykset sinulle',
  'set.askLead': 'Avustaja voi varmistaa sinulta, kun siltä puuttuu jotain.',
  'set.approvals': 'Hyväksynnät',
  'set.approvalsLead': 'Milloin kysytään ennen toimintoa. Sama vaihdetaan keskustelussa.',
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
  'set.deleteHeld':
    'Kaikkea ei ole vielä poistettu: tietosi ovat yhä käytössä. Sulje sovelluksen muut välilehdet ja ikkunat, niin poisto valmistuu itsestään.',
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
  'bk.part.settingsOver': 'Asetukset (varmuuskopiossa olevat korvaavat omasi)',
  'bk.part.models': 'Valitut mallit: {count}',
  'bk.part.skills': 'Taidot: {count}',
  'bk.part.mcp': 'MCP-palvelimet: {count}',
  'bk.part.memory': 'Muistiinpanoja: {count}',
  'bk.part.lessons': 'Oppeja: {count}',
  'bk.part.bad': 'Tämä osa ei läpäissyt tarkistuksia, ja se jätetään pois.',
  'bk.replaceSkills': 'Korvaa samannimiset taitoni: {names}',
  'bk.fl.lead': 'Flutter-sovelluksen tekemä. Mitä tässä sovelluksessa ei ole, jää pois:',
  'bk.fl.chatSource':
    'Keskustelut palvelimella olevan agentin kanssa, palaavat tavallisina keskusteluina: {count}',
  'bk.fl.skillBuiltin': 'Taidot, joilla on täällä sisäänrakennetun taidon nimi: {count}',
  'bk.fl.sse': 'MCP-palvelimet vanhemman HTTP+SSE-protokollan kautta: {count}',
  'bk.fl.deviceChat': 'Sen laitteen keskustelumalli: lataa malli täällä.',
  'bk.fl.backend': 'Agenttipalvelin: se ei ole palveluntarjoaja täällä.',
  'bk.fl.look': 'Ulkoasu: tämä sovellus pitää omansa.',
  'bk.fl.server': 'Palvelimesi osoite palaa vain avainten mukana.',
  'bk.fl.gateway': 'Yhdyskäytävän osoite palaa vain avainten mukana.',
  'bk.fl.settings':
    'Flutter-sovelluksen omat kytkimet, sen konteksti-ikkuna ja kierrokset vaihetta kohti, sen laitteen ääni ja käsin kirjoitetut mallit.',
  'bk.fl.keysLeft': 'Avaimet, joille ei ole palveluntarjoajaa täällä, jätetty pois: {count}',
  'bk.unread': 'Jätetty pois, koska palautus ei voi ottaa niitä vastaan: {count}',
  'bk.leftOut': 'Eivät ole tiedostossa, koska palautus ei ottaisi niitä vastaan ({count}): {names}',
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
  'own.title': 'Oma ääni',
  'own.lead':
    'Vastaukset voidaan lukea omalla äänelläsi: palvelimesi ({server}) tekee sen lyhyestä äänitteestäsi tai käyttää ääntä, joka sillä jo on. Äänite menee vain sille palvelimelle osoitteeseen {url}, ei minnekään muualle.',
  'own.needServer':
    'Yhdistä ensin ”{server}” (Asetukset → Tarjoajat), jotta voit lisätä oman äänen.',
  'own.how': 'Miten',
  'own.howVllm': 'Tee äänitteestä (vLLM-Omni)',
  'own.howChatterbox': 'Tee äänitteestä (Chatterbox TTS API)',
  'own.howNamed': 'Ääni, joka palvelimellani jo on',
  'own.name': 'Äänen nimi',
  'own.nameHint':
    'Kirjaimia, numeroita, välilyöntejä, pisteitä, väliviivoja tai alaviivoja; enintään 40.',
  'own.errTaken': 'Sinulla on jo tämänniminen ääni.',
  'own.consent': 'Käytä vain omaa ääntäsi tai ääntä, jonka omistaja on antanut luvan kopioida.',
  'own.chatHint': 'Tai chatissa: liitä äänitiedosto ja pyydä ”tee tästä minun ääneni”.',
  'own.madeRecord': 'Ääni {name} tehty äänitteestäsi palvelimella {server}.',
  'own.record': 'Äänitä',
  'own.stop': 'Lopeta',
  'own.pick': 'Valitse äänitiedosto',
  'own.clipHint': 'Enintään {seconds} sekuntia, hiljaisessa paikassa; enintään 10 Mt.',
  'own.clipReady': 'Äänite valmis ({size}). Se lähetetään vasta, kun teet äänen.',
  'own.keep': 'Säilytä äänite tällä laitteella',
  'own.keepHint':
    'Pois: äänite katoaa, kun ääni on tehty. Päällä: säilytetään vain tässä selaimessa (ei koskaan varmuuskopiossa) ja poistetaan äänen mukana.',
  'own.create': 'Tee ääni',
  'own.add': 'Lisää ääni',
  'own.created': 'Ääni {name} on valmis. Valitse se yltä kohdasta Ääni.',
  'own.createdNotKept': 'Ääni {name} on valmis, mutta selain ei voinut säilyttää äänitettä.',
  'own.failed': 'Ääntä ei tehty. {reason}',
  'own.errName':
    'Anna äänelle nimi: kirjaimia, numeroita, välilyöntejä, pisteitä, väliviivoja tai alaviivoja, enintään 40.',
  'own.errClip': 'Äänitä pätkä tai valitse enintään 10 Mt:n äänitiedosto.',
  'own.micRefused': 'Mikrofonia ei sallittu.',
  'own.cloned': '{name} (kloonattu)',
  'own.onServer': '{name} (palvelimellasi)',
  'own.kept': 'äänite säilytetty täällä',
  'own.deleteAsk':
    'Poistetaanko {name}? Äänite poistetaan täältä, ja palvelintasi pyydetään poistamaan ääni.',
  'own.deleted': '{name} on poistettu täältä ja palvelimeltasi.',
  'own.deletedNamed': '{name} on poistettu listasta; ääni jää palvelimellesi.',
  'own.deleteUnreached':
    '{name} on poistettu täältä, mutta palvelimesi ei vastannut: ääni voi olla siellä yhä.',
  'dv.title': 'Oma äänesi tällä laitteella',
  'dv.lead':
    'Tee ääni muutaman sekunnin omasta leikkeestäsi ja kuuntele vastaukset sillä - tehdään täällä, grafiikkasirulla, Chatterboxilla. Leike pysyy tällä laitteella eikä sitä lähetetä minnekään. Vain englanti.',
  'dv.leadMany':
    'Tee ääni muutaman sekunnin omasta leikkeestäsi ja kuuntele vastaukset sillä - tehdään täällä, grafiikkasirulla, Chatterboxilla. Leike pysyy tällä laitteella eikä sitä lähetetä minnekään.',
  'dv.model': 'Malli, joka tekee äänen',
  'dv.clipReady': 'Leike valmis ({size}). Se pysyy tällä laitteella.',
  'dv.created': 'Ääni {name} on valmis. Valitse ”{option}” kohdasta Lue ääneen yllä.',
  'dv.notKept': 'Ääntä ei tehty: tämä selain ei voinut tallentaa leikettä.',
  'dv.deleted': '{name} ja sen leike on poistettu tältä laitteelta.',
  'dv.deleteAsk': 'Poistetaanko {name} ja sen leike tältä laitteelta?',
  'common.cancel': 'Peruuta',
  'common.close': 'Sulje',
  'common.delete': 'Poista',
  'common.dismiss': 'Sulje',
  'common.working': 'Työskentelen…',
  'tune.title': 'Hienosäädöt',
  'tune.openFor': 'Hienosäädöt: {model}',
  'tune.lead':
    'Lisäasetukset. Sovellus säätää tämän kaiken itse: muuta kenttää vain, jos tämä malli ei toimi hyvin. Jokainen kenttä kertoo, mitä Auto antaa.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Tallenna',
  'tune.reset': 'Palauta Autoon',
  'tune.resetAll': 'Palauta kaikki Autoon',
  'tune.errNumber': 'Kirjoita kokonaisluku.',
  'tune.errRange': 'Käytä lukua {min}–{max}.',
  'tune.window': 'Konteksti-ikkuna (tokenia)',
  'tune.windowNote':
    'Kuinka paljon malli lukee kerralla. Keskustelu sovitetaan siihen ja tiivistetään ennen kuin se täyttyy.',
  'tune.srcProvider': 'Auto: ~{tokens} (palveluntarjoajalta).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (oletettu: palvelin ei ilmoita). Anna ikkuna, jolla palvelin sitä ajaa.',
  'tune.srcDevice': '{tokens} (tällä laitteella: mallin asettama, ei täällä).',
  'tune.windowClamped':
    'Palveluntarjoaja ilmoittaa ~{tokens}: suurempi ikkuna hylättäisiin, joten käytetään ~{tokens}.',
  'tune.thinking': 'Ajattelu',
  'tune.thinkingNote':
    'Ajattelutokenit maksetaan tulosteena: korkeampi taso auttaa vaikeissa tehtävissä, maksaa enemmän ja vie enemmän aikaa.',
  'tune.thinkAutoOn': 'Auto: tämä malli ajattelee oletuksena itse.',
  'tune.thinkAutoOff': 'Auto: mitään ei pyydetä; palveluntarjoaja päättää.',
  'tune.optOff': 'Pois',
  'tune.optLow': 'Matala',
  'tune.optMedium': 'Keskitaso',
  'tune.optHigh': 'Korkea',
  'tune.optBudget': 'Tokenibudjetti',
  'tune.budget': 'Ajattelubudjetti (tokenia)',
  'tune.budgetNote':
    'Anthropic ja Gemini ottavat tarkan budjetin; muut palveluntarjoajat ajattelevat tasolla Korkea.',
  'tune.budgetTooBig':
    'Tämä budjetti ei mahdu (sen on oltava alle {tokens}): käytetään tasoa {high}.',
  'tune.cap': 'Yhden kutsun tulosteraja (tokenia)',
  'tune.capNote':
    'Enintään se, mitä yksi kutsu saa kirjoittaa. Pitkä vastaus tai tiedosto tarvitsee enemmän.',
  'tune.capAuto': 'Auto: noin {answer} vastaukselle ja {step} vaiheelle (osuus ikkunasta).',
  'tune.capAutoThinks': 'Auto: ei rajaa mallin ajatellessa – palveluntarjoajan raja pätee.',
  'tune.capClamped': 'Ikkunan yli (~{tokens}): käytetään ~{tokens}.',
  'tune.tools': 'Työkalukutsut',
  'tune.toolsNote':
    'Natiivit: mallin omat funktiokutsut. Ohjeiden kautta: JSONia tekstissä, jota mikä tahansa malli osaa kirjoittaa.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Lisäasetukset',
  'adv.lead':
    'Miten agentti työstää vastauksen. Auto on se, mitä sovellus tekee itse; muuta vain tarvittaessa.',
  'adv.compaction': 'Tiivistä pitkät keskustelut',
  'adv.compactionNote':
    'Ennen kuin ikkuna täyttyy, aiempi osa tiivistetään. Pois: pitkä keskustelu pysähtyy, kun se ei enää mahdu.',
  'adv.threshold': 'Tiivistä kohdassa (% ikkunasta)',
  'adv.thresholdAuto':
    'Auto: {value} %. Matalampi tiivistää aiemmin, mikä maksaa tiivistelmän useammin.',
  'adv.summariser': 'Kuka kirjoittaa tiivistelmät',
  'adv.summariserAuto': 'Auto: malli, joka kirjoittaa vastaukset ({model}).',
  'adv.loopNote':
    'Yhden vastauksen rajat. Ajo, joka saavuttaa rajan, pysähtyy seuraavassa vaiheessa ja vastaa silti.',
  'adv.maxPlanSteps': 'Vaiheita suunnitelmassa',
  'adv.maxIterations': 'Suoritettuja vaiheita vastausta kohden',
  'adv.maxRevisions': 'Suunnitelman tarkistuksia vastausta kohden',
  'adv.maxToolCalls': 'Työkalukutsuja vastausta kohden',
  'adv.helpersPerRun': 'Muita malleja vastausta kohden',
  'adv.stepTimeout': 'Vaiheen aikaraja (sekuntia)',
  'adv.maxTotalTokens': 'Tokenibudjetti vastausta kohden',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'ei rajaa',
  'device.title': 'Mallit tällä laitteella',
  'device.lead':
    'Malleja, jotka toimivat tässä selaimessa, tällä laitteella. Kukin ladataan kerran - Hugging Facesta, keskustelumallien koodi myös GitHubista - ja sen jälkeen se toimii myös ilman verkkoa.',
  'device.chatNote':
    'Toimii laitteen grafiikkapiirillä (WebGPU). Pienempi ja hitaampi kuin pilvimallit, ja sen muisti keskustelusta on lyhyt. Vain keskustelu - ei kuvia, verkkohakua tai puhetta sen kautta.',
  'device.checking': 'Tarkistetaan, mitä tämä laite pystyy ajamaan…',
  'device.noWebgpu':
    'Grafiikkapiiriä tarvitsevat mallit - keskustelumallit ja Whisper large v3 turbo - eivät voi toimia tässä selaimessa: siinä ei ole WebGPU:ta. Uusissa Chromessa ja Edgessä sekä Safari 26:ssa se on. Mitään ei ladattu. Puhe tekstiksi ja haku merkityksen mukaan alla toimivat ilman sitä.',
  'device.noAdapter':
    'Grafiikkapiiriä tarvitsevat mallit - keskustelumallit ja Whisper large v3 turbo - eivät voi toimia täällä: tässä selaimessa on WebGPU, mutta ei grafiikkapiiriä, jota se saa käyttää (se voi olla pois päältä, tai piiriä ei tueta). Mitään ei ladattu. Puhe tekstiksi ja haku merkityksen mukaan alla toimivat ilman sitä.',
  'device.memoryUnknown':
    'Tämä selain ei kerro, paljonko laitteessa on muistia, joten tarjolla on vain malleja, jotka tarvitsevat enintään {limit} grafiikkamuistia.',
  'device.size': 'Lataus {size} · tarvitsee {memory} grafiikkamuistia',
  'device.bits': '{bits}-bittinen versio',
  'device.window1k': 'lyhyt muisti: 1 024 tokenia',
  'device.math32': 'versio grafiikkapiireille ilman 16-bittisiä lukuja',
  'device.noF16':
    'Ei tällä laitteella: sen grafiikkapiiristä puuttuvat 16-bittiset luvut, joita tämä versio tarvitsee.',
  'device.tooBig': 'Liian suuri tämän laitteen muistille.',
  'device.window': 'konteksti ~{window} tokenia tällä laitteella',
  'device.windowTooSmall':
    'Ei keskusteluun: sen ~{window} tokenin ikkuna on liian pieni avustajan ohjeille ja työkaluille (se tarvitsee {need}).',
  'device.windowMemory':
    'Ei keskusteluun tällä laitteella: sen grafiikkamuistiin mahtuu tälle mallille vain ~{window} tokenin ikkuna, ja avustaja tarvitsee {need}.',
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
  'mem.lessonSaved': 'Opittu',
  'mem.lessonUpdated': 'Oppi päivitetty',
  'mem.lessonForgotten': 'Oppi unohdettu',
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
  'mem.err.forget': 'Poistaminen ei onnistunut. Yritä uudelleen.',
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
  'pick.model': 'Malli',
  'pick.choose': 'Valitse malli…',
  'pick.checking': 'Tarkistetaan…',
  'pick.downloaded': 'Ladattu',
  'pick.download': 'Lataa · {size}',
  'pick.downloading': 'Ladataan {percent} %',
  'pick.needsDownload': 'Pitää ladata · {size}',
  'pick.unavailable': 'Ei käytettävissä tällä laitteella: {reason}',
  'pick.why.noWebgpu': 'ei WebGPU:ta',
  'pick.why.noF16': 'ei shader-f16:ta',
  'pick.why.memory': 'liian vähän muistia',
  'pick.why.memoryUnknown': 'selain ei kerro muistiaan',
  'pick.why.unsupported': 'tämä selain ei voi ajaa sitä',
  'pick.why.notChat': 'ei sovellu keskusteluun',
  'pick.redownload': 'Lataa uudelleen · {size}',
  'pick.needsNote':
    '{model} ei ole enää tällä laitteella (poistettu tai selaimen tyhjentämä). Mitään muuta ei käytetä sen sijaan: lataa se uudelleen tai valitse toinen.',
  'pick.manage': 'Hallitse latauksia',
  'pick.keep': 'Pidä nykyinen valinta',
  'pick.deviceLead':
    'Tämän laitteen mallit ovat ilmaisia, ja se, mitä ne käsittelevät, pysyy täällä. Malli, jota ei ole vielä ladattu, näyttää ensin kokonsa, lisenssinsä ja lähteensä, ja se valitaan, kun lataus on valmis.',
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
  'od.consentImages':
    '{size} Hugging Facesta (huggingface.co), tallennetaan tähän selaimeen tällä laitteella. Se toimii täällä, grafiikkasirulla: kuviesi kuvauksia ei lähetetä minnekään, ja se on maksutonta. Se tekee neliön muotoisen 384 × 384 pikselin kuvan muutamassa minuutissa. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta. Sen tekemä kuva menee eteenpäin kuten mikä tahansa kuva: keskustelun mallille, jos se lukee kuvia.',
  'od.consentImagesCpu':
    '{size} Hugging Facesta (huggingface.co), tallennetaan tähän selaimeen tällä laitteella. Se toimii täällä, suorittimella: kuviesi kuvauksia ei lähetetä minnekään, ja se on maksutonta. Se tekee neliön muotoisen 512 × 512 pikselin kuvan muutamassa minuutissa. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta. Sen tekemä kuva menee eteenpäin kuten mikä tahansa kuva: keskustelun mallille, jos se lukee kuvia.',
  'od.consentImages512':
    '{size} Hugging Facesta (huggingface.co), tallennetaan tähän selaimeen tällä laitteella. Se toimii täällä, grafiikkasirulla: kuviesi kuvauksia ei lähetetä minnekään, ja se on maksutonta. Se tekee neliön muotoisen 512 × 512 pikselin kuvan muutamassa minuutissa. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta. Sen tekemä kuva menee eteenpäin kuten mikä tahansa kuva: keskustelun mallille, jos se lukee kuvia.',
  'od.consentImages1024':
    '{size} Hugging Facesta (huggingface.co), tallennetaan tähän selaimeen tällä laitteella. Se toimii täällä, grafiikkasirulla: kuviesi kuvauksia ei lähetetä minnekään, ja se on maksutonta. Se tekee neliön muotoisen 1024 × 1024 pikselin kuvan muutamassa minuutissa. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta. Sen tekemä kuva menee eteenpäin kuten mikä tahansa kuva: keskustelun mallille, jos se lukee kuvia.',
  'od.consentSpeech':
    '{size} Hugging Facesta (huggingface.co), tallennetaan tähän selaimeen tällä laitteella. Se toimii täällä, grafiikkasirulla: leikettäsi ja sen lukemaa tekstiä ei lähetetä minnekään, ja se on maksutonta. Se puhuu vain englantia. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta.',
  'od.consentSpeechMany':
    '{size} Hugging Facesta (huggingface.co), tallennetaan tähän selaimeen tällä laitteella. Se toimii täällä, grafiikkasirulla: leikettäsi ja sen lukemaa tekstiä ei lähetetä minnekään, ja se on maksutonta. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta.',
  'od.consentReader':
    '{size} Hugging Facesta (huggingface.co), tallennetaan tähän selaimeen tällä laitteella. Se toimii täällä: sen lukemaa tekstiä ei lähetetä minnekään, ja se on ilmaista. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta.',
  'od.license': 'Lisenssi: {license}.',
  'od.imageLicence':
    '{license}: mikä tahansa laillinen käyttö, myös kaupallinen, mutta ei sen liitteen A kieltämiä käyttötapoja - niiden joukossa sotilaallinen käyttö, alaikäisten vahingoittaminen, häirintä, disinformaatio ja syrjintä.',
  'od.imageLicenceRail':
    '{license}: mikä tahansa laillinen käyttö, myös kaupallinen, mutta ei sen liitteen A kieltämiä käyttötapoja - niiden joukossa alaikäisten vahingoittaminen, häirintä, disinformaatio ja syrjintä.',
  'od.imageLicenceGemma':
    '{license}; sen tekstikooderi Gemma 2 Gemman käyttöehtojen mukaan: mikä tahansa laillinen käyttö, myös kaupallinen, mutta ei käyttöjä, jotka sen kielletyn käytön käytäntö kieltää - muun muassa alaikäisten vahingoittaminen, häirintä, disinformaatio, toisena esiintyminen ja seksuaalisesti avoin sisältö.',
  'od.ttsLicence':
    '{license}: mikä tahansa laillinen käyttö, myös kaupallinen, mutta ei sen liitteen A kieltämiä käyttöjä - muun muassa alaikäisten vahingoittaminen, disinformaatio, häirintä, toisena esiintyminen ilman suostumusta ja sen puheen esittäminen muuna kuin koneen tuottamana.',
  'od.heavy':
    'Suuri malli tälle laitteelle: iPhonessa tai vähämuistisessa laitteessa selain voi sulkea välilehden mallin ollessa käynnissä. Kokeile ensin jollain lyhyellä.',
  'od.download': 'Lataa ({size})',
  'od.start': 'Lataa malli ({size})…',
  'od.semNote':
    '{model} muuttaa indeksoitujen tiedostojen ja keskustelujen tekstin vektoreiksi tällä laitteella: sitä varten ei lähetetä mitään, ja se on ilmaista. Haun löytämä menee silti keskustelun mallille, kuten minkä tahansa tarjoajan kanssa. Ensimmäisellä kerralla se kestää hetken.',
  'od.semSwitchAsk':
    'Vaihdetaanko tämän laitteen {model}-malliin? Koko hakemistosi muunnetaan sillä uudelleen vektoreiksi – mitään ei lähetetä, mutta se vie aikaa – ja tähän asti tehdyt vektorit poistetaan.',
  'od.semSwitch': 'Vaihda ja tee uudelleen',
  'od.first': 'Lataa ensin malli, jotta voit ottaa tämän käyttöön.',
  'od.sttModel': 'Malli tällä laitteella',
  'od.sttNote':
    'Whisper muuttaa äänesi tekstiksi tällä laitteella: tallennetta ei lähetetä, ja se on ilmaista; teksti menee sitten keskustelun mallille kuten kaikki mitä kirjoitat. Whisper saa sovelluksen kielen ({language}) eikä tunnista muuta: sanellaksesi toisella kielellä vaihda sovelluksen kieli ({where}) tai valitse tarjoaja. Whisper base on nopeampi; Whisper small tekee vähemmän virheitä (venäjäksi noin puolet), mutta on kolme kertaa suurempi ladata ja ajaa.',
  'od.sttMissing': 'malli ei ole tällä laitteella (lataa se kohdassa Asetukset → Ääni)',
  'od.sttFailed': 'tämän laitteen mallia ei voitu ajaa (selaimelta voi puuttua muistia)',
  'od.sttTimeout': 'tämän laitteen malli kesti liian kauan ja pysäytettiin',
  'od.sttAbsent':
    'Puheentunnistus on asetettu tälle laitteelle, mutta {model} ei ole täällä - poistettu, selaimen tyhjentämä, tai tämä on toinen laite. Lataa se alta tai valitse tarjoaja: siihen asti puheentunnistusta ei ole.',
  'od.offline': 'Se toimii ilman verkkoa: malli ja sen suoritusympäristö säilytetään täällä.',
  'od.gpuOnly':
    '{model} toimii vain grafiikkapiirillä (WebGPU), eikä tällä selaimella ole sellaista, jota se saa käyttää: sitä ei tarjota täällä - suorittimella se olisi aivan liian hidas. Valitse toinen malli.',
  'od.gpuFirst':
    'Se toimii grafiikkapiirillä (WebGPU) omalla suoritusympäristöllään ({size}) tältä sivustolta: se ladataan ensimmäisen sitä tarvitsevan mallin mukana ja säilytetään sen kanssa.',
  'od.sttGpu':
    'Whisper large v3 turbo tekee kolmesta vähiten virheitä; se toimii grafiikkapiirillä (WebGPU) ja on suurin lataus ({size}).',
  'od.englishOnly': 'Vain englanti',
  'od.languages': 'Kielet: {list}',
  'od.languagesMany': 'Noin 100 kieltä',
  'od.attribution': 'Nimeäminen: {text}',
  'od.f16Only':
    '{model} tarvitsee 16-bittistä laskentaa grafiikkapiirillä (shader-f16), jota tässä ei ole: sitä ei tarjota täällä. Valitse toinen malli.',
  'od.gpuMemoryUnsure':
    '{model} tarvitsee noin {memory} grafiikkamuistia, eikä tämä selain voi tarkistaa sitä ennen latausta: heikommalla grafiikkapiirillä se ei ehkä käynnisty.',
  'od.sttNoteEnglish':
    '{model} muuttaa äänesi tekstiksi tällä laitteella: tallennetta ei lähetetä, ja se on ilmaista; teksti menee sitten keskustelun mallille kuten kaikki mitä kirjoitat. {model} ymmärtää vain englantia: valitse toiselle kielelle toinen malli tai tarjoaja.',
  'od.sttNoteGiven':
    '{model} muuttaa äänesi tekstiksi tällä laitteella: tallennetta ei lähetetä, ja se on ilmaista; teksti menee sitten keskustelun mallille kuten kaikki mitä kirjoitat. {model} saa sovelluksen kielen ({language}) eikä tunnista muuta: sanellaksesi toisella kielellä vaihda sovelluksen kieli ({where}) tai valitse tarjoaja.',
  'od.sttNoteAuto':
    '{model} muuttaa äänesi tekstiksi tällä laitteella: tallennetta ei lähetetä, ja se on ilmaista; teksti menee sitten keskustelun mallille kuten kaikki mitä kirjoitat. {model} tunnistaa kielen itse niistä, jotka sen rivillä luetellaan.',
  'od.sttMore': 'Muut puheesta tekstiksi -mallit',
  'od.ttsMore': 'Puhemallit tällä laitteella',
  'od.mayEvict':
    'Selain voi poistaa sen, kun laitteelta loppuu tila - ja Safari, jos sivustoa ei ole lisätty Koti-valikkoon, 7 päivän jälkeen ilman käyntiä. Sen voi ladata uudelleen.',
  'od.noSpace':
    'Tila ei riitä: selain jättää tälle sivustolle {free}, ja malli tarvitsee {size}. Vapauta tilaa tai valitse tarjoaja.',
  'od.deleteAskSearch':
    'Poistetaanko {model} ({size}) tältä laitteelta? Merkityshaku kytkeytyy pois ja sen vektorit poistetaan. Voit ladata sen uudelleen ja kytkeä haun päälle.',
  'od.deleteAskVoice':
    'Poistetaanko {model} ({size}) tältä laitteelta? Puheentunnistus tällä laitteella lakkaa, kunnes lataat sen uudelleen - mikään tarjoaja ei tule tilalle.',
  'od.deleteAskImages':
    'Poistetaanko {model} ({size}) tältä laitteelta? Kuvat tällä laitteella loppuvat, kunnes lataat sen uudelleen - mikään palveluntarjoaja ei korvaa sitä.',
  'od.deleteAskSpeech':
    'Poistetaanko {model} ({size}) tältä laitteelta? Äänesi tällä laitteella lakkaavat lukemasta, kunnes lataat sen uudelleen; laitteen ääni lukee sen sijaan.',
  'od.deleteAskReader':
    'Poistetaanko {model} ({size}) tältä laitteelta? Se lakkaa lukemasta ääneen, kunnes lataat sen uudelleen; sen sijaan lukee laitteen ääni.',
  'od.cloneFailed':
    'oma äänesi tällä laitteella ei voinut lukea sitä (laitteelta voi puuttua muistia)',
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
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Kysy',
  'mcp.mode.askAll': 'Kysy aina',
  'mcp.mode.readOnly': 'Vain luku',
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
  'outdated.data':
    'Tietosi ovat yhä tallessa tällä laitteella. Sovelluksen uudempi versio on ottanut ne haltuunsa, eikä tämä vanhempi sivu osaa lukea niitä. Lataa uudelleen, niin saat uudemman version.',
  'outdated.still':
    'Tämä on yhä vanhempi versio. Sulje sovelluksen muut välilehdet ja ikkunat, varmista että olet verkossa, ja lataa uudelleen.',
  'app.crashed': 'Tällä näkymällä tapahtui virhe.',
  'app.resetChat': 'Nollaa tämä keskustelu',
  'pwa.offline':
    'Ei verkkoyhteyttä. Sovellus aukeaa ilman verkkoakin, mutta vastaukset tarvitsevat yhteyden tarjoajaan.',
  'dec.title': 'Päätökset',
  'dec.lead':
    'Pieni, nopea malli vastaa agentin suljettuihin kysymyksiin - tarvitseeko viesti suunnitelman, onko työ valmis - ja jättää ne keskustelun mallille, kun se ei ole varma.',
  'dec.off': 'Pois',
  'dec.sends':
    'Jokainen kysymys - viestisi, suunnitelma, tähänastiset tulokset - lähtee avaimellasi palveluun {provider}.',
  'dec.sendsServer':
    'Jokainen kysymys lähtee palvelimellesi {provider}, jonka on palautettava tokenien todennäköisyydet (logprobs); palvelinta, joka ei niitä palauta, ei käytetä.',
  'dec.sendsDevice':
    'Vastataan tällä laitteella: mitään ei lähetetä. Pieni luokittelija - vastaa vain, kun se on varma.',
  'od.consentDecisions':
    '{size} Hugging Facesta (huggingface.co), tallennettuna tähän selaimeen tällä laitteella. Se toimii täällä: mitä se lukee, ei lähetetä sen vuoksi minnekään. Se vastaa agentin suljettuihin kysymyksiin vain, kun se on varma, ja jättää loput keskustelun mallille. Sen suoritusympäristö ({runtime}) tulee tältä sivustolta.',
  'od.deleteAskDecisions':
    'Poistetaanko {model} ({size}) tältä laitteelta? Päätökset tällä laitteella loppuvat, kunnes lataat sen uudelleen.',
  'self.chatModel': 'Keskustelun malli',
  'self.roleModel': 'Malli: {role}',
  'self.skill': 'Taito: {name}',
  'self.connectMcp': 'Yhdistä MCP-palvelin',
  'self.connectMcpText':
    'Lisää palvelimen osoitteen perusteella. Avaimen tai kirjautumisen syötät itse sovelluksessa.',
  'self.connectMcpNote': 'Yhdistä vain palvelin, johon luotat: sen vastaukset menevät mallille.',
  'self.serverOff': 'Poista MCP-palvelin käytöstä',
  'self.serverOffText': 'Palvelin pysyy luettelossa; avustaja ei enää saa sen työkaluja.',
  'self.server': 'Palvelin',
  'self.connectProvider': 'Avaa lomake tarjoajan yhdistämiseksi',
  'self.connectProviderText': 'Kirjoitat avaimen siihen itse; avustaja ei näe sitä.',
  'self.provider': 'Tarjoaja',
  'self.openSettings': 'Avaa asetusten sivu',
  'self.openSettingsText': 'Näyttää sivun; ei itsessään muuta mitään.',
  'self.page': 'Sivu',
  'self.toolsWhere':
    'Näet jokaisen muutoksen ennen kuin se tehdään. Asetetaan välilehdellä ”MCP-palvelimet”, kohdassa ”Sovelluksen asetukset”.',
}

export default fi
