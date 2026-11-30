import type { Catalog } from '../en.ts'

/**
 * Runa Simi (Southern Quechua, standard spelling). Technical words are the Spanish loans Andean
 * software uses. Not reviewed by a native speaker yet (LOCALE_META.reviewed: false).
 */
const qu: Catalog = {
  'onb.title': 'Yanapaqniyki, kay navegadorpi',
  'onb.lead':
    'Huk modelo quqta kikiyki API llavewan tinkiy. Llaveqa pakasqa kay aparatollapi waqaychasqa kachkan, chay quqmanllataq apachikun.',
  'onb.pick': 'Huk quqta akllay',
  'onb.more': 'Astawan quqkunata qhipaman tinkiyta atinki, kamachinakunapi.',
  'prov.google': 'Gemini modelokuna. Mana qullqiyuq plan kan.',
  'prov.anthropic': 'Claude modelokuna.',
  'prov.openai': 'GPT modelokuna.',
  'prov.openrouter': 'Huk llavella achka empresakunaq modelonkunapaq.',
  'prov.deepseek': 'DeepSeek modelokuna.',
  'prov.qwen': 'Alibaba Cloudpa Qwen modelonkuna.',
  'prov.kimi': 'Moonshot AIpa Kimi modelonkuna.',
  'prov.local':
    'Kikiykipa servidorniyki: Ollama, LM Studio, llama.cpp, vLLM. Sapanmanta mana llaveyuq; kay computadorapi kaptinqa, imapas mana computadoramanta lluqsinchu.',
  'prov.localName': 'Kaypi servidor',
  'prov.webllmName': 'Kay aparatopi rimanakuy',
  'prov.webllm':
    'Navegadoriykipi rimanakuy modelo, huk kutilla Hugging Face, GitHub-manta uraykachisqa: mana llaveyuq, qillqasqaykitaq aparatopi qhepakun. Rimanakuylla - mana siq’ikuna, web maskay, kunkapas paywanqa.',
  'key.title': '{provider} tinkiy',
  'key.apiKey': 'API llave',
  'key.getKey': 'Maypi llaveta tarinki',
  'key.show': 'Rikuchiy',
  'key.hide': 'Pakay',
  'key.connect': 'Tinkiy',
  'key.checking': 'Qhawarichkan…',
  'key.back': 'Kutiy',
  'key.note':
    'Llaveta qhawarinanpaq, aplicacionqa quqmanta modelonkunaq listanta mañakun. Chaymanta llaveqa pakasqa kay navegadorpi waqaychakun.',
  'key.required': 'Kay campota hunt’ay.',
  'key.region': 'Suyu',
  'key.regionHint': 'Huk llave ruwasqa suyullanpi llamk’an.',
  'key.baseUrl': 'Servidorpa tiyanan',
  'key.baseUrlHint': 'OpenAI-wan tupaq tiyanan. Ch’uya http localhost utaq 127.0.0.1-pi kaqlla.',
  'key.apiKeyOptional': 'API llave (munaspaqa)',
  'key.apiKeyOptionalHint': 'Servidor mañakuptinlla. Kay tiyananmanlla kachakun.',
  'key.window': 'Contexto ventana (token)',
  'key.windowHint':
    'Servidor qallarichisqa ventanata churay (urapi yanapay imaynatam willan). Ch’usaq: servidor willasqan, mana chayqa 4096.',
  'key.tools': 'Llamk’anakunata waqyay',
  'key.toolsHint': 'Mana yachaspaqa, ñawpaqta saqiy: mayqin modelowanpas llamk’an.',
  'key.images': 'Siq’ikuna',
  'region.international': 'Hawa suyukuna',
  'region.singapore': 'Hawa suyukuna (Singapur)',
  'region.china': 'China',
  'region.beijing': 'China (Pekín)',
  'opt.toolsPrompted': 'Kamachikuykunawan (mayqin modelopas)',
  'opt.toolsNative': 'Kikin función waqyay',
  'opt.imagesNo': 'Modelokunaqa qillqallata ñawinchan',
  'opt.imagesYes': 'Modelokunaqa siq’ikunatapas ñawinchan',
  'local.note':
    'Tiyananta qhawanapaq, aplicaciónqa servidormanta modelokunap listanta mañan. Chaymanta tiyananpas llavepas pakasqa kay navegadorpi waqaychakun.',
  'local.test': 'Tinkiyta pruebay',
  'local.testing': 'Pruebachkan…',
  'local.testOk': 'Servidorqa {url}-pi kutichin. Modelokuna: {count} - {models}',
  'local.help.title': 'Imaynatam servidorniykita kay p’anqapaq qallarichinki',
  'local.help.intro':
    'Aplicaciónqa kay p’anqamanta servidorta waqyan: imapas mana hukninnintachu purin. Servidorta qallarichiy, kay p’anqata ({origin}) chaskichun, chaymanta tiyananta hanaqpi qillqay.',
  'local.help.address': 'Tiyanan:',
  'local.help.allow': 'Kay p’anqata chaskichun:',
  'local.help.ollamaMac':
    'macOS aplicación: kayta purichiy, chaymanta Ollamata wakmanta qallarichiy:',
  'local.help.ollamaLinux':
    'Linux servicio: systemctl edit ollama.service purichiy, kay siq’ita [Service] uranpi yapay, chaymanta systemctl daemon-reload, Ollamatataq wakmanta qallarichiy:',
  'local.help.lmstudioApp':
    'Aplicaciónpi: Developer → Server Settings → Enable CORS. Utaq servidorta kayhina qallarichiy:',
  'local.help.llamaNote':
    'Llapan p’anqakunata chaskin, --tools, --agent utaq MCP-wan mana purispaqa; musuq versiónkunaqa 9931 puertopi uyarin.',
  'local.help.window':
    'Servidor cheqaqta llamk’achisqan contexto ventanata churay (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge, Firefox ima tapukunkuman kay sitio red-niykipi aparatokunaman chayanmanchu: saqiy.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) mana saqinchu huk sitio computadoraykipi servidorman chayananta: Chrome, Edge utaq Firefox llamk’achiy.',
  'local.help.lan':
    'Red-niykipi huk computadorapi servidorta (http://192.168…) navegadorkunapas aplicaciónpa seguridad kamachikuyninpas mana chaskinchu: https tiyananta quy.',
  'local.help.more': 'Aswan aplicaciónpa yanapakuyninpi',
  'err.unauthorized': 'Quqqa llaveta mana chaskinchu (401). Llapanta copiasqaykita qhawariy.',
  'err.forbidden': 'Llaveqa kayman mana yaykuyta atinchu (403). Permisonkunata qhawariy.',
  'err.rateLimited': 'Quqqa kunanqa mana munanchu (429): ancha achka mañakuy, utaq cuota tukukun.',
  'err.noBalance':
    'Quq mana munanchu: cuentapa saldon tukukun ({status}). Quqpi qullqita churay, hinaspa wakmanta kallpachakuy.',
  'err.contentFilter':
    'Quqpa filtron kay mañakuyta mana chaskinchu ({status}). Huk hinata qillqay, hinaspa wakmanta kallpachakuy.',
  'err.notFound': 'Quqqa kay direccionta mana riqsinchu (404).',
  'err.server': 'Quqqa pantaywan kutichin ({status}). Huk ratumanta wakmanta ruray.',
  'err.network':
    'Quqman mana chayayta atikunchu. Tinkiyta qhawariy; navegadorpa extensionnin mañakuyta hark’anmanpas.',
  'err.offline': 'Internetwan mana tinkisqachu kanki. Tinkiy, wakmantataq ruray.',
  'err.noModels':
    'Llaveqa llamk’an, ichaqa quqpa mana kanchu herramientakunata waqyayta atiq chat modelon.',
  'err.badResponse': 'Quqqa aplicacionpa mana suyasqanman hina kutichin.',
  'err.invalidCredential':
    'Wakin willakuykunaqa mana proveedorpa munasqan hinachu. Qhawariy hinaspa yapamanta ruway.',
  'err.localUnreachable':
    '{url}-pi mana imapas kutichirqanchu. Qhaway servidor kay tiyananpi puertopi purichkanchus. Safari-pi huk sitio mana computadoraykiman chayanchu: Chrome, Edge utaq Firefox llamk’achiy.',
  'err.localCors':
    '{url}-pi servidorqa kutichirqan, ichaqa kay p’anqata mana chaskirqanchu (CORS). {origin}-ta chaskichun - {fix} - hinaspa watiqmanta qallarichiy.',
  'err.localBlocked':
    'Navegadorqa mana saqinchu kay sitio {url}-man chayananta. Sitiopa configuraciónninpi (tiyanan barra kinrayninpi) red-niykiman utaq kay aparatoman yaykuyta saqiy, hinaspa watiqmanta ruway.',
  'err.localUrlInvalid':
    'Kayqa mana servidorpa tiyanannchu. Kayhinata qillqay: http://localhost:11434/v1.',
  'err.localUrlScheme': 'http:// https:// tiyanankunallata llamk’achiyta atikun.',
  'err.localUrlInsecure':
    'Ch’uya http localhost utaq 127.0.0.1-pi kaqlla llamk’an (kay computadora): hukkunapiqa navegadorkuna https p’anqamanta mana chaskinchu, aplicaciónpa seguridad kamachikuyninpas. Huk computadorapi servidorpaqqa https llamk’achiy.',
  'err.localUrlUserinfo':
    'Tiyananpi ama usuario sutita nitaq contraseñata churaychu: llaveta kikin camponpi qillqay.',
  'err.localUrlQuery': 'Tiyananta ? # mana kaqta qillqay.',
  'err.localUrlOutside':
    'Aplicaciónqa mana servidorpa tiyananmanta ({base}) hawaman mañakuyta kacharqanchu: chay tiyanallam llaveta chaskin.',
  'err.localWindow': 'Contexto ventanaqa tokenkunap yupaynin, 2048-manta hanaqman.',
  'err.localNoModels':
    'Servidorqa kutichin, ichaqa mana chat modelonnchu kan. Ñawpaqta hukta uraykachiy utaq churay (ollama pull llama3.2 hina).',
  'err.localRun':
    'Kaypi servidorniyki mana kutichirqanchu. Qhaway purichkanraqchus kay p’anqatapas chaskinchus (Kamachinakuna → Quqkuna → Kaypi servidor).',
  'err.run':
    'Kutichiyqa manam tukusqachu. Yapamanta ruway; sapa kuti kaqlla kaptinqa, proveedorta modelonkunatapas qhawariy configuracionpi.',
  'tiers.title': 'Modelokuna',
  'tiers.providerTitle': '{provider} modelokuna',
  'tiers.lead': 'Qampaq akllasqa, {provider} haywasqanmanta. Mayqintapas tikrayta atinki.',
  'tiers.leadAll':
    'Qampaq akllasqa, quqniykikuna haywasqankumanta. Sapa llamk’aypaqqa mayqin quqpa mayqin modelonpas kanman.',
  'tiers.providerLead':
    '{provider} sapa llamk’aypaq qusqan modelo. Huk modelonta akllay chay llamk’aypaq llamk’achinaykipaq.',
  'tiers.allRoles': 'Llamk’aykuna tukuy quqkunapi',
  'tiers.smart': 'Yachayniyuq',
  'tiers.smartHint': 'Llamk’ayta yuyaykun, kutichiytapas qillqan.',
  'tiers.medium': 'Tupachisqa',
  'tiers.mediumHint': 'Llamk’aypa aswan achkan ruran.',
  'tiers.cheap': 'Utqaylla',
  'tiers.single':
    'Chatqa {model} nisqata tukuy imapaq llamk’achin. Kay kimsaqa wakmanta llamk’anku chatpi “Kikillanmanta” nisqata akllaptiyki.',
  'tiers.cheapHint': 'Pisi ruraykuna, aswan pisi chaniyuq.',
  'tiers.acrossHint':
    'Sapa llamk’ayqa tukuy quqniykikunamanta akllasqa: aswan kallpayuqta "Yachayniyuq"paq, aswan allin chaniyuqta "Tupachisqa"paq, aswan pisi chaniyuqta "Utqaylla"paq. Sapa mañakuyqa kikin quqninmanmi rin, kikin llavenwan.',
  'tiers.fallback':
    'Akllasqayki {model} ({provider}) kunanqa mana kanchu, chayrayku kay llamk’aypaq "Kikillanmanta" llamk’an.',
  'tiers.inUse': 'Llamk’achkan',
  'tiers.inUseHere': 'Llamk’achkan',
  'tiers.inUseElsewhere': 'Llamk’achkan: {model} · {provider}',
  'tiers.auto': 'Kikinmanta',
  'tiers.chooseHere': 'Huk modelota akllay…',
  'tiers.window': '{tokens} token contexto',
  'tiers.count': { one: '{count} allin modelo', other: '{count} allin modelokuna' },
  'tiers.reused':
    'Kay quqpa kimsamanta pisi allin modelonkuna kan, chayrayku huk modelo achka llamk’ayta ruran.',
  'tiers.updated': '{date} p’unchawpa listan',
  'tiers.refresh': 'Listata musuqyachiy',
  'tiers.continue': 'Rimayta qallariy',
  'unavail.message': '{model} ({tier}) mana kay llavewan llamk’anchu.',
  'unavail.noBalance': '{model} ({tier}): {provider} cuentapa saldon tukukun.',
  'unavail.refused': '{model} ({tier}): {provider} mana llaveta chaskirqanchu.',
  'unavail.action': 'Huk modelota akllay',
  'reason.newest': 'aswan musuq {family}',
  'reason.newestPreview': 'aswan musuq {family}, pruebapaq',
  'reason.cheapest': 'herramientakunata llamk’achiqkunamanta aswan pisi chaniyuq',
  'reason.priciest': 'aswan chaniyuq, chayrayku yaqapas aswan atiq',
  'reason.middle': 'chanin huk iskaykuna chawpipi',
  'reason.nearest': 'puchuqkunamanta aswan sispa',
  'reason.reused': '«{tier}» hinalla',
  'reason.only': 'sapan allin modelo',
  'reason.override': 'qampa akllasqayki',
  'reason.across': '{reason}, quqniykikunamanta aswan allin kay llamk’aypaq',
  'chat.emptyTitle': '¿Imaynatataq yanapasqayki?',
  'chat.emptyLead':
    'Ima simipipas tapuy. Chiqan kutichiykunapaq, yapaykuna, p’unchawkuna utaq huk listata allichay hina, huk huch’uy programata purichiyta atini.',
  'chat.try1': '¿Hayk’a p’unchawtaq watapa tukukunankama puchun?',
  'chat.try2':
    'Kay listata allichay, kutipakuqkunatataq qichuy: pera, manzana, higo, manzana, kiwi, pera',
  'chat.try3': 'Huk invitacionta sumaqllata mana nispa qillqayta yanapaway',
  'chat.settings': 'Kamachinakuna',
  'chat.provider': 'Quq',
  'chat.auto': 'Kikillanmanta',
  'chat.autoAcross': 'Kikillanmanta tukuy quqkunapi',
  'chat.autoAcrossShort': 'Kikillanmanta · tukuy',
  'chat.allModels': 'Llapan modelokuna…',
  'files.add': 'Archivokunata yapay',
  'files.downloadAll': 'Llapanta uraykachiy (.zip)',
  'files.clear': 'Llapa archivokunata pichay',
  'files.clearConfirm':
    'Kay aparatomanta llapa archivokunata pichankichu? Manam kutichiyta atikunchu.',
  'files.note':
    'Archivokunaqa kay navegadorpi qhipakun. Yanapaqqa ñawinchayta, musuqkunata qillqaytapas atin.',
  'files.tooLarge': '{name} nisqaqa {mb} MB-manta aswan hatunmi, chayrayku mana yapasqachu.',
  'files.tooManyPixels':
    '{name} nisqaqa {mp} megapíxel-manta aswan achkam, chayrayku mana yapasqachu.',
  'files.originalNotKept':
    '{name} nisqaqa {mb} MB-manta aswan hatunmi, chayrayku kay antapi qillqallan waqaychasqa - ñawpaq kaqninqa mana waqaychasqachu.',
  'files.quota':
    'Kay navegadorpiqa manañam {name} nisqapaq kanchu maypi churanapaq. Wakin archivokunata pichay, wakmantataq ruray.',
  'files.failed': '{name} nisqata manam waqaychayta atikurqanchu.',
  'files.zipTooLarge':
    'Archivokunaqa huñusqa {mb} MB-manta aswan hatunmi: kay navegadorpi huk archivollapaq nishu achkam. Sapa sapallata uraykachiy.',
  'files.zipFailed': 'Manam archivota ruwayta atikurqanchu.',
  'pdf.scanSeen': 'Escaneo · yanapaq rikusqan p’anqakuna: {shown} {total}-manta',
  'pdf.scanNoImages':
    'Escaneo · kay chat modeloqa manam siq’ikunata ñawinchanchu, chayrayku yanapaqqa manam rikunchu',
  'pdf.mixedSeen': 'Escaneasqa p’anqakuna yanapaq siq’i hina rikusqan: {shown} {pages}-manta',
  'pdf.mixedNoImages': 'Escaneasqa p’anqakuna kay chat modelo mana ñawinchayta atisqan: {pages}',
  'pdf.scanReading': 'Escaneo {name} ñawinchakuchkan: p’anqa {page} {total}-manta',
  'pdf.scanStop': 'Sayachiy',
  'pdf.scanUnreadable':
    'Kay PDFqa escaneom, manataq ni huk p’anqallanpas siq’i hina ñawinchakurqanchu.',
  'pdf.scanProtected':
    'Kay PDFqa contraseñawan amachasqam otaq hark’asqam, chayrayku escaneasqa p’anqankunaqa manam kaypi ñawinchakuyta atikunchu. Amachaynaq waqaychasqa huk copiataqa (ahinataq, PDF hina imprimisqata) ñawinchakuyta atikunmi.',
  'pdf.scanStopped': 'Sayachisqa: {name}-manta manam imapas yapasqachu.',
  'pdf.failed':
    'Kay PDF-ta manam ñawinchayta atikurqanchu. Icha waqllisqa, contraseñawan harkasqa utaq llumpay hatun.',
  'att.noImages':
    'Rimanakuy modeloqa manam rikch’aykunata ñawinchayta atinchu. Kamachinakunapi huk modelota akllay, utaq rikch’ayta simikunawan willay.',
  'att.noFiles':
    'Rimanakuy modeloqa manam kay laya archivota ñawinchayta atinchu. Qillqanta k’askachiy.',
  'img.title': 'Rikch’aykuna',
  'img.lead':
    'Yanapaqqa tinkisqa quqpa rikch’ay modelonwan rikch’aykunata ruwayta atin. Sapa rikch’aymi llaveykiwan pagakun.',
  'img.off': 'Wañuchisqa',
  'img.model': 'Rikch’ay modelo',
  'img.auto': 'Kikinmanta: {model}',
  'img.none':
    'Tinkisqa quqkunamanta manam mayqinpas kaypi rikch’aykunata ruwayta atinchu. Google AI, OpenAI, OpenRouter atinku.',
  'img.noModel': 'Kay {provider} llaveqa manam ima rikch’ay modeloyuqchu.',
  'img.pictures': 'Huk rikch’ayta mañakuptiy',
  'img.picturesAsk': 'Tapuway',
  'img.picturesGenerate': 'Sapa kuti ruway',
  'img.picturesDraw': 'Sapa kuti siqiy',
  'img.picturesNote':
    '«Tapuway»: sapa chatpi huk kutilla, yanapaqqa tapun rikch’ayta ruwananta (kay llavepa rikch’ay cuotantam utilizan) utaq SVG hina siqinanta.',
  'img.references':
    'Qampa rikch’ayniykipaq utaq rikuchisqayki imapaqpas (huk foto churasqayki, huk rikch’ay archivoykikunamanta), yanapaqqa chay rikch’ayta {provider}-man apachin willakuywan kuska, ruwasqa rikch’ay chayman rikch’akunanpaq.',
  'img.noReferences':
    'Kay rikch’ay modeloqa simikunawanllam llamk’an: churasqayki fotota manam utilizayta atinchu, chaymi qampa rikch’ayniykiqa manam qamman rikch’akunqachu.',
  'img.refused': 'Rikch’ayqa manam ruwasqachu. {reason}',
  'search.title': 'Llika maskay',
  'search.lead':
    'Yanapaqqa llikapi maskayta atin huk tapuy kunan pacha willakuykunata munaptin. Tarisqakunaqa ruwasqan ukhupi rikhurin, kutichiytaq paykunamanta willan; huk tarisqaqa musuq qhawanapi kichakun. Aplicacionqa manam ima p’anqatapas apamunchu.',
  'search.on': 'Llikapi maskay',
  'search.model': 'Maskaq modelo',
  'search.noModel': 'Kay {provider} llaveqa manam maskayta atiq modelotachu qun.',
  'search.sends':
    'Huk maskayqa {provider}-man yanapaqpa qillqasqan tapuyllata apachin - manam hayk’appas rimanakuyniykita nitaq archivoykikunata - {provider} llaveykiwan.',
  'search.costGoogle':
    'Sapa maskayqa Gemini-man Google Search-wan huk pisi waqyaymi. Google-pa mana qullqiyuq nivelninqa sapa p’unchaw 20 hina maskayta sapa modelopaq llavepaqwan saqin; wakin modelokuna, musuq cuentakunapas, mana qullqiyuq maskayniyuqchu.',
  'search.costAnthropic':
    'Anthropic 1 000 maskaymanta 10 USD-ta cobran. Cuentapa kamachiqnin llika maskayta wañuchiyta atin.',
  'search.costOpenai':
    'OpenAI 1 000 maskaymanta 10 USD-ta cobran yuyaymanaq modelowan, 25 USD mana chaywan.',
  'search.costOpenrouter':
    'OpenRouter sapa maskayta creditoykikunamanta cobran (Exa maskaywan 0,007 USD hina), mana qullqiyuq modelowanpas.',
  'search.costKimi': 'Moonshot AI sapa maskaymanta 0,005 USD-ta cobran.',
  'search.costQwen':
    'Model Studio sapa maskayta cobran: Singapurpi 1 000 maskaymanta 10 USD, Pekinpi 1 000 maskaymanta 0,57 USD hina.',
  'search.tokens':
    'Maskaq modelopa tokenninkunaqa yapakunmi; kutichiypa gastonpi yupakun, sapa maskaypa cobrayninkunataq manam.',
  'search.failed':
    'Llika maskayqa manam ruwakurqanchu ({model}). {reason} Kutichiyqa mana paywan puririrqan.',
  'search.quota':
    'Kay modelopa maskay cuotanqa kay llavewan kunanpaq tukukunña ({status}), utaq llavepa planninpi manam kanchu.',
  'search.notOffered':
    'Kay modeloqa manam kay llavepaq kanchu ({status}): maskaypaq huk modelota akllay.',
  'search.disabled':
    'Llika maskayqa kay cuentapaq wañuchisqa kachkan; kamachiqnin kawsachiyta atin.',
  'search.action': 'Maskaypa kamachinakuna',
  'voice.title': 'Kunka',
  'voice.lead': 'Qillqanaykipa rantinpi rimay, kutichiykunatataq uyariy.',
  'voice.stt': 'Rimaymanta qillqaman',
  'voice.sttNone':
    'Mana mayqin proveedorniykipas kaypi rimayta qillqaman tikranchu (Google, OpenAI, OpenRouter ima tikran).',
  'voice.sttModel': 'Rimay qillqaman modelo',
  'voice.sttSends':
    'Huñusqa rimayqa {provider}-man llavekiwan rin, micrófonota llamk’achiptiyki chayllam. Kay dispositivopi mana waqaychakunchu, kunka willakuy hina mana kachaptiykiqa.',
  'voice.sttCostOpenai':
    'OpenAI sapa minuto audiomanta cobran: yaqa $0.003 (gpt-4o-mini-transcribe) $0.006 kama (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google audiota modelopa yaykuq tokenninkunahina cobran (yaqa 25 sapa segundo); mana qullqiyuq llaveqa sapa p’unchaw limiteyuq.',
  'voice.sttCostOpenrouter':
    'Kay dispositivopi grabacionqa WAV archivoman tikrakun; OpenRouterqa akllasqayki modelopa proveedorninman apachin, paymanmi mañakun rimasqallata qillqanampaq. Chay modelopa audio yaykuyninhina cobrakun, OpenRouter paypaq nisqan chaninkunawan.',
  'voice.dictation': 'Rimaspa qillqay: willakuy ukupi micrófono',
  'voice.engine': 'Pi riqsin',
  'voice.engineProvider': '{provider}, llavekiwan',
  'voice.engineBrowser': 'Navegadorpa kikin rimay servicion',
  'voice.engineBrowserNote':
    'Navegadorpa servicionwanqa kunkaykiqa ruraqninmanmi rin — Chrome-pi Google, Safari-pi Apple —, mana tinkichisqayki proveedormanchu.',
  'voice.messages': 'Kunka willakuykuna',
  'voice.messagesNote':
    '{provider} kunka willakuyta qillqaman tikran yanapaq ñawinchananpaq ñawpaqta; huñusqa rimayqa archivoykikunawan waqaychakun.',
  'voice.readTitle': 'Kunkawan ñawinchay',
  'voice.read': 'Sapa kutichiypi Uyariy botón',
  'voice.readBy': 'Pi ñawinchan',
  'voice.readDevice': 'Kay dispositivopa kunkankuna (mana qullqiyuq)',
  'voice.readDeviceNote':
    'Navegadorpa kunkankunamanta astawanqa kay dispositivopim kachkan, mana internetwanpas llamk’an; internetpi kunkaqa (marcasqa) qillqata navegador ruraqman kachan.',
  'voice.online': 'internetpi',
  'voice.readProvider': '{provider}-pa kunkan',
  'voice.readSends':
    'Kutichiypa qillqanqa {provider}-man llavekiwan rin, Uyariyta ñit’iptiyki sapa kuti.',
  'voice.ttsModel': 'Qillqa rimayman modelo',
  'voice.ttsCostOpenai':
    'OpenAI ñawinchasqa qillqamanta cobran: yaqa $0.015 sapa minuto (gpt-4o-mini-tts), $15 sapa hunu sanampa (tts-1).',
  'voice.ttsCostGoogle':
    'Google rimayta modelopa lluqsiq tokenninkunahina cobran; mana qullqiyuq llaveqa sapa p’unchaw limiteyuq.',
  'voice.voice': 'Kunka',
  'voice.voiceDefault': 'navegadorpa ñawpaq kunkan',
  'voice.noDeviceVoice':
    'Kay navegadorqa mana kay simipaq kunkayuqchu: kutichiykunaqa ñawpaq kunkanwan ñawinchakun.',
  'voice.cannotRead':
    'Kay navegadorqa mana kunkawan ñawinchayta atinchu. Huk proveedorpa kunkanta akllay, utaq huk navegadorta.',
  'voice.failed': 'Rimay qillqaman mana llamk’anchu: {reason}',
  'voice.readFailed': 'Kunkawan ñawinchay mana llamk’anchu: {reason}',
  'voice.notTranscript':
    'Modeloqa manam rimasqapa qillqasqanwan kutichirqanchu: Kamachinakuna → Kunka nisqapi huk rimaymanta qillqaman modelota akllay.',
  'voice.unreadable': 'Kay navegadorqa manam grabacionta ñawinchayta atirqanchu.',
  'voice.tooLong': 'Grabacionqa 5 minutomanta aswan unaymi.',
  'set.title': 'Kamachinakuna',
  'set.back': 'Chatman kutiy',
  'set.closeConfirm': '¿Mana waqaychaspa wichqankichu? Formulariopi qillqasqayki chinkanqa.',
  'set.language': 'Simi',
  'set.languageAuto': 'Kikinmanta: {language}',
  'set.providers': 'Quqkuna',
  'set.operator': 'Chatpi kutichin',
  'set.useForChat': 'Chatpi llamk’achiy',
  'set.connected': 'Tinkisqa',
  'set.connect': 'Tinkiy',
  'set.recheck': 'Llaveta qhawariy',
  'set.keyOk': 'Llaveqa llamk’an.',
  'set.remove': 'Llaveta qichuy',
  'set.removeConfirm': '¿{provider} llaveta kay aparatomanta qichunki?',
  'set.models': 'Modelokuna',
  'set.data': 'Willakuyniykikuna',
  'set.dataText':
    'Llavekuna, chatkuna, kamachinakunapas kay navegadorpi qhipakunku. Willakuyniykikunaqa chatpi kutichiq modelokunayuq quqkunamanllam rinku, sapakama kikin llavenwan.',
  'set.dataFiles':
    'Yapasqayki archivokunapas, yanapaqpa qillqasqan archivokunapas kay navegadorpi waqaychakun, llapa wakinwan kuskataq pichakun.',
  'set.deleteAll': 'Kay aparatopi tukuyta pichay',
  'set.deleteAllText':
    'Kay navegadormanta llaveykikunata, rimanakuykunata, modelo listakunata, configuracionta, aplicacionpa mana internetniyuq copiantapas qichun. Proveedorkunaqa manam imatapas waqaychankuchu.',
  'set.deleteAllConfirm':
    'Kay aparatomanta llaveykikunata, rimanakuykunata, modelo listakunata, configuraciontapas pichankichu? Manam kutichiyta atikunchu.',
  'legal.note': 'Mana qullqiyuq, kichasqa código nisqayuq, kasqanman hina qusqa, mana garantíayuq.',
  'legal.terms': "Llamk'achinapaq kamachikuykuna",
  'legal.support': "Llamk'ayta yanapay",
  'set.deleteAllGo': 'Tukuyta pichay',
  'bk.backUpFirst': 'Ñawpaqta waqaychana copiata ruway',
  'bk.title': 'Waqaychana copia',
  'bk.lead':
    'Huk archivolla chatniykikunawan, kamachinakunaykiwan, akllasqayki modelokunawan, yachayniykikunawan, MCP servidorniykikunawanpas – munaspaykiqa, archivoykikunawan claveykikunawanpas. Kay navegadormanta hawapi waqaychay: Archivospi, huk nubepi utaq huk computadorapi.',
  'bk.ios':
    'iPhonepi iPadpipas, pantalla de iniciopi sapanka aplicación copiaqa kikin clavenkunata, chatninkunata, archivonkunatapas waqaychan: yapamanta yapasqa copiaqa ch’usaqlla qallarin, huk copiata hurqospataq ukhunpi kaqkunata pichan. Musuq copiaman pasanaykipaq, mawk’a copiapi waqaychana copiata ruway, musuqpitaq kutichiy.',
  'bk.last': 'Qhipa waqaychana copia: {date}',
  'bk.never': 'Qhipa waqaychana copia: manaraq',
  'bk.backUp': 'Waqaychana copiata ruway',
  'bk.restore': 'Waqaychana copiamanta kutichiy',
  'bk.start': '¿Aplicacionpa huk copianmantachu hamuchkanki? Kaypi waqaychana copianta kutichiy.',
  'bk.includeFiles': 'Archivokunatapas churay',
  'bk.filesCount': 'Archivokuna: {count}, {size}',
  'bk.passphraseTitle': 'Clavekuna (munaspaqa)',
  'bk.passphrase': 'Pakasqa rimay',
  'bk.passphraseAgain': 'Pakasqa rimayta yapamanta',
  'bk.passphraseHint':
    'Aswan pisiqa {min} sanampa. Mana tupaq iskay kimsa simikunaqa mana sasachu yuyarinapaq, sasataq yachanapaq.',
  'bk.strength.weak': 'Kallpan: pisi',
  'bk.strength.fair': 'Kallpan: chawpi',
  'bk.strength.strong': 'Kallpan: sinchi',
  'bk.noKeys':
    'Pakasqa rimay mana kaptinqa, clavekunaqa mana kay copiapichu kanku – kutichisqa qhipataq yapamanta qillqanki.',
  'bk.withKeys':
    'Claveykikuna MCP cabecerakunaq valorninkunapas copiaman yaykunku, kay pakasqa rimaywan pakasqa. Mana chaywanqa pipas mana ñawinchayta atinchu, kay aplicacionpas manam. Pakasqa rimayta archivomanta t’aqasqa waqaychay.',
  'bk.oauthNote':
    'MCP servidorkunaman yaykusqaykiqa mana hayk’appas copiapichu: kutichisqa qhipa, yapamanta yaykuy.',
  'bk.download': 'Waqaychana copiata uraykachiy',
  'bk.saved': '{name} nisqa hina waqaychasqa. Kay navegadormanta hawapi waqaychay.',
  'bk.err.short': 'Pakasqa rimayqa {min} sanampamanta aswan pisi.',
  'bk.err.mismatch': 'Iskaynin pakasqa rimaykunaqa manam kaqllachu.',
  'bk.err.files':
    'Archivoykikunaqa tukuypi {mb} MB nisqamanta aswan hatun: huk copiapaq ancha achka. “Archivokunatapas churay” nisqata hurquy, utaq ñawpaqta wakin archivokunata pichay.',
  'bk.err.failed': 'Waqaychana copiata mana ruwayta atikurqanchu. Manam imapas waqaychakurqanchu.',
  'bk.restoreLead':
    'Kay aplicación ruwasqan waqaychana copia archivota akllay. Ukhunpi ima kasqanta manaraq rikuspaqa manam imapas qillqakunchu.',
  'bk.choose': 'Copia archivota akllay',
  'bk.made': 'Ruwasqa {date}.',
  'bk.part.chats': 'Chatkuna: {count}',
  'bk.part.settings': 'Kamachinakuna (qampaqkuna rantikunqa)',
  'bk.part.models': 'Akllasqa modelokuna: {count}',
  'bk.part.skills': 'Yachaykuna: {count}',
  'bk.part.mcp': 'MCP servidorkuna: {count}',
  'bk.part.memory': 'Willakuykuna: {count}',
  'bk.part.lessons': 'Yachachikuykuna: {count}',
  'bk.part.bad': 'Kay partenqa mana qhawarisqakunata atiparqanchu, hawapi qhepan.',
  'bk.replaceSkills': 'Kaq sutiyuq yachayniykunata rantiy: {names}',
  'bk.merge':
    'Chatkunapas archivokunapas qampaqkuna ladonpi yapakunku, qampaqmanta manam imapas hawanpi qillqakunchu. Iskayninpi kaq chatqa aswan musuq versionninpi qhepan.',
  'bk.keysInside': 'Clavekunaqa kay copiapi kanku, pakasqa rimaywan amachasqa.',
  'bk.keysOutside': 'Clavekunaqa manam kay copiapichu – yapamanta qillqanki.',
  'bk.keysPassphrase': 'Copiaq pakasqa rimaynin',
  'bk.restoreNow': 'Kutichiy',
  'bk.restoreNoKeys': 'Mana clavekunayuq kutichiy',
  'bk.err.notBackup': 'Kay archivoqa manam kay aplicacionpa waqaychana copianchu.',
  'bk.err.damaged':
    'Kay copiaqa waqllisqa utaq tikrasqa, chayrayku mana ñawinchakuyta atinchu. Manam imapas kutichikurqanchu.',
  'bk.err.tooLarge':
    'Kay archivoqa kay aplicacionpa waqaychana copian kayta atisqanmanta aswan hatun.',
  'bk.err.newer':
    'Kay copiataqa aplicacionpa aswan musuq versionnin ruwarqan. Aplicacionta yapamanta kargay musuqyachinapaq, chaymanta yapamanta pruebay.',
  'bk.err.needPassphrase': 'Copiaq pakasqa rimayninta qillqay, utaq mana clavekunayuq kutichiy.',
  'bk.err.passphrase':
    'Kay pakasqa rimayqa manam kay copiaq clavenkunata kicharinchu. Manam imapas kutichikurqanchu.',
  'bk.err.write':
    'kay parteta mana qillqayta atikurqanchu (¿hunt’asqachu waqaychana?), manataq imapas chaymanta waqaychakurqanchu.',
  'bk.done': 'Kutichisqa. Tukuyta rikunaykipaq aplicacionta yapamanta qallarichiy.',
  'bk.res.chats': 'Chatkuna: yapasqa {added}, musuqyachisqa {updated}, kasqanpi saqisqa {kept}.',
  'bk.res.files':
    'Archivokuna: yapasqa {added} ({renamed} kaq sutiyuq archivoq ladonpi), ña karqanña {same}.',
  'bk.res.skills':
    'Yachaykuna: yapasqa {added}, rantisqa {replaced}, qampaqkuna waqaychasqa {kept}.',
  'bk.res.mcp': 'MCP servidorkuna: yapasqa {added}, ña karqanña {kept}.',
  'bk.res.mcpAllow':
    'Kutichisqa MCP servidorkunaqa wakin llamk’anankunapaq “Sapa kuti saqillay”-ta kutichimun ({count}). Qhawariy Kamachinakuna, MCP servidorkuna nisqapi.',
  'bk.res.memory': 'Willakuykuna: {added} yapasqa, {kept} ñam kaypi karqan.',
  'bk.res.memoryFull': 'Willakuykunaqa hunt’asqam: {count} qhepakurqan.',
  'bk.res.lessons': 'Yachachikuykuna: {added} yapasqa, {kept} ñam kaypi karqan.',
  'bk.res.lessonsFull': 'Yachachikuykunaqa hunt’asqam: {count} qhepakurqan.',
  'bk.res.models': 'Akllasqa modelokuna: kutichisqa.',
  'bk.res.settings': 'Kamachinakuna: kutichisqa.',
  'bk.res.keys':
    'Clavekuna: kutichisqa {added}, waqaychasqa {kept} (kay aparatoqa kikin clavenkunayuq).',
  'bk.res.noKeys':
    'Manam ni huk clavepas kutichikurqanchu: Kamachinakuna, Quqkuna nisqapi yapamanta qillqay.',
  'bk.res.signIn':
    'Yaykunata mañaq MCP servidorkuna: Kamachinakuna, MCP servidorkuna nisqapi yapamanta yaykuy.',
  'bk.res.noHeaders':
    'Cabecera valorninkuna mana copiapi karqan MCP servidorkunaqa manam tinkuyta atinkuchu: hurquy, valorninkunawantaq yapamanta yapay.',
  'bk.restart': 'Aplicacionta yapamanta qallarichiy',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplicación hinallataq datokuna',
  'common.cancel': 'Saqiy',
  'device.title': 'Kay aparatopi modelokuna',
  'device.lead':
    'Kay navegadorpi, aparatoq siq’i chip-ninpi (WebGPU) llamk’aq modelowan rimanakuy: huk kutilla Hugging Face, GitHub-manta uraykachiy, mana llikayuqpas llamk’anmi. Phuyu modelokunamanta aswan huch’uy, aswan llasa, rimanakuymanta pisi yuyayniyuq. Rimanakuylla - mana siq’ikuna, web maskay, kunkapas paywanqa.',
  'device.checking': 'Kay aparato ima ruranata atisqanta qhawachkanchik…',
  'device.noWebgpu':
    'Kay navegadorqa manam kay aparatopi modelota llamk’achiyta atinchu: mana WebGPU-yuqchu. Chrome, Edge musuqkunapi, Safari 26-pipas kan. Manam imapas uraykachisqachu.',
  'device.noAdapter':
    'Kay navegadorqa WebGPU-yuqmi, ichaqa manam chip gráfico nisqayuqchu modelopaq (wañuchisqa kanman, icha chip mana yanapasqachu). Manam imapas uraykachisqachu.',
  'device.memoryUnknown':
    'Kay navegadorqa manam willanchu aparatoq hayk’a yuyaynin kasqanta, chayrayku {limit} siq’i yuyaykamalla munaq modelokunalla haywasqa.',
  'device.size': 'Uraykachiy {size} · {memory} gráfico yuyayta munan',
  'device.bits': '{bits} bit versión',
  'device.window1k': 'pisi yuyay: 1024 token',
  'device.math32': '16 bit yupaykunayoq mana kaq chip gráficokunapaq versión',
  'device.noF16':
    'Manam kay aparatopichu: chip gráficonqa mana 16 bit yupaykunayuqchu, chaykunatam kay versión munan.',
  'device.tooBig': 'Kay aparatoq yuyayninpaq ancha hatunmi.',
  'device.unknownRow':
    'Mana kaypi haywasqachu: navegadorqa manam willanchu aparatoq paypaq yuyaynin kasqanta.',
  'device.showAll': 'Llapan modelokunata qawachiy',
  'device.download': 'Uraykachiy',
  'device.resume': 'Uraykachiyta qatipay',
  'device.downloaded': 'Aparatopi',
  'device.partial': 'Huk partenlla uraykachisqa',
  'device.progress': 'Uraykachichkan, qallarichkan: {percent}%',
  'device.stop': 'Uraykachiyta sayachiy',
  'device.stopped': 'Sayachisqa. Uraykachisqaqa aparatopi qhepan: qatipayqa puchuqllatam apamun.',
  'device.failed': 'Manam atikurqanchu modelota kay aparatopi qallarichiyta.',
  'device.failedNetwork':
    'Uraykachiy p’itikurqan (tinkuy icha servidor). Uraykachisqaqa waqaychasqam: qatipayqa puchuqllatam apamun.',
  'device.failedGpu':
    'Kay aparatoq chip gráficonqa manam modelota llamk’achiyta atirqanchu (pisi yuyay, icha mana yanapasqa). Aswan huch’uyta churay.',
  'device.ready': '{model} listo kachkan: kay aparatopim kutichin.',
  'device.kept': 'Kay navegadorqa modelota waqaychan qullunaykikama.',
  'device.mayEvict':
    'Navegadorqa manam waqaychanantachu prometirqan: aparatopi mana kitiy kaptinqa modelota qulluyta atin - chaypacha kaypi kaqmanta uraykachiy.',
  'device.continue': 'Qatipay',
  'device.delete': 'Modelota qulluy',
  'device.deleteConfirm':
    '¿{model} kay aparatomanta qulluytachu munanki? Wakmanta uraykachiyqa llapantam kutichimun.',
  'device.consentTitle': '¿{model} uraykachiytachu munanki?',
  'device.consentText':
    'Yaqa {size} {hosts}-manta uraykachisqa kanqa (modeloq archivonkuna, bibliotecanpas), kay aparatopi, kay navegadorpi waqaychasqa - tupusqa tinkuypiqa datokunatam mikhun. Chaymanta kay modeloqa aparatopim kutichin: paypaq qillqasqaykiqa manam maymanpas kachasqachu. Aplicacionqa kachallanmi hap’ichisqaykita - huk quqkunaq modelonkunata, MCP servidoresniykita, web maskayta. Modelotaqa kaypi qulluyta atinki maykamapas.',
  'device.consentRuntime':
    'Aplicacionqa kay llamk’anapim chat motornintapas waqaychan ({size}), chaynapi modelo mana redwan llamk’ananpaq aplicación musuqyachisqa kaptinpas. Qhipa modelowan kuska pichasqa kanqa.',
  'device.consentLicence': 'Uraykachispaqa modeloq licencianta chaskinki:',
  'device.licenceLabel': 'Licencian:',
  'device.nonCommercial': 'Mana qhatuypaqchu: licencianqa maskaypaq, qhawarinapaqlla.',
  'device.commercialLimited':
    'Qhatuypaqqa 10 hunu dólarmanta pisi watapi tarpuyniyuq tantanakuykunallapaq (licencianman hina).',
  'device.licenceOnCard': 'modeloq kartanpi ñawinchay',
  'device.consentOk': '{size} uraykachiy',
  'device.remove': 'Modelonkunawan qulluy',
  'device.removeConfirm':
    '¿“Kay aparatopi rimanakuy” qulluytachu, kay aparatoman uraykachisqa llapan modelokunatapas qulluytachu munanki?',
  'mem.title': 'Yuyay',
  'mem.lead':
    'Yanapaqpa kikin yuyaynin, kay aparatopi waqaychasqa. Yanapaqmi kikin qillqan: qhepa chatpi yanapanqa chaykunamanta willakuykunata – llamk’ayniykikunata, akllasqa decisionkunata, imatachus aswan munanki chayta – hinallataq kaypi imayna ruranamanta yachachikuykunata. Willakuykunaqa sapa mañakuywan kutichiq modelo-man rinku; huk yachachikuyqa yanapaq akllaptinllam (chaykama sutinllan, hayk’aq yanapasqanpas). Sapa tikrayqa chatpi "Kutichiy" nisqawan rikhurin, kaypitaq imatapas allichayta utaq pichayta atinki.',
  'mem.on': 'Huk chatmanta huk chatkama yuyay',
  'mem.off':
    'Wañuchisqa: yanapaqqa manam willakuyninkunata yachachikuyninkunatapas ñawinchanchu, manataq musuqkunata qillqanchu. Waqaychasqaqa pichanaykikama qhepakun.',
  'mem.notesTitle': 'Yanapaq ima yuyasqan',
  'mem.notesLead':
    'Chatniykikunapi qillqasqan willakuykuna: llamk’ayniykikuna, decisionkuna, munasqaykikuna. Sapa mañakuywan modelo-man rinku.',
  'mem.addOpen': 'Yanapaqman imatapas yuyananpaq niy',
  'mem.addLabel': '¿Imatataq yuyanan?',
  'mem.add': 'Yapay',
  'mem.addHint':
    'Huk pisi willakuy, kayhina: "Metro sistemata llamk’achini" utaq "Huerta llamk’ayqa mayo killapaq". {max} qillqakama.',
  'mem.count': 'Willakuykuna: {count} {max}manta',
  'mem.none':
    'Manaraqmi willakuykuna kanchu. Yanapaqqa hukta qillqan qhepa chatpi imapas yanapanqa chayqa.',
  'mem.byYou': 'Qammi nirqanki · {date}',
  'mem.byAssistant': 'Yanapaqmi qillqarqan · {date}',
  'mem.edit': 'Allichay',
  'mem.editLabel': 'Willakuy',
  'mem.save': 'Waqaychay',
  'mem.lessonsTitle': 'Ima yachasqan',
  'mem.lessonsLead':
    'Kikinpaq qillqasqan yachachikuykuna: kaypi huk llamk’ayta imayna ruranamanta, ima allin lluqsisqanmanta. Modeloqa sapa yachachikuypa sutinta, hayk’aq yanapasqantapas rikun; yanapaqqa yachachikuyta akllaspa ñawinchan.',
  'mem.lessonsCount': 'Yachachikuykuna: {count} {max}manta',
  'mem.lessonsNone':
    'Manaraqmi yachachikuykuna kanchu. Yanapaqqa hukta qillqan imatapas imayna ruranata tarispa.',
  'mem.lessonBy': 'Yanapaqmi qillqarqan · {date}',
  'mem.lessonRevised': 'Musuqmanta qillqasqa, {revision} kaq · {date}',
  'mem.lessonFrom': 'Maymanta: {sources}',
  'mem.forgetAll': 'Tukuyta qunqay',
  'mem.forgetAllConfirm':
    '¿Yanapaqpa tukuy willakuyninkunata yachachikuyninkunatapas qunqanqachu? Manam kutichiyta atikunchu.',
  'mem.data':
    'Willakuykunapas yachachikuykunapas waqaychana copiapi kachkanku dato hina, chatniykikuna hina: manam pakasqa rimaypa uranpichu. "Kay aparatopi tukuyta pichay" paykunatapas pichan.',
  'mem.err.empty': 'Ñawpaqta willakuyta qillqay.',
  'mem.err.long': 'Huk willakuyqa {max} qillqakama kanman. Aswan pisikunaman rakiy.',
  'mem.err.secret': 'Kayqa contraseña utaq llave hinam. Yuyayqa manam hayk’appas waqaychanchu.',
  'mem.err.card': 'Kayqa tarjeta yupay hinam. Yuyayqa manam hayk’appas waqaychanchu.',
  'mem.err.duplicate': 'Kayqa ñam yuyasqa.',
  'mem.err.full': 'Willakuykunaqa hunt’asqam. Hukta pichay maypas kananpaq.',
  'mem.err.missing': 'Kay willakuyqa manañam yuyaypichu.',
  'mem.err.failed': 'Manam waqaychakunchu. Hukmanta ruray.',
  'mem.err.lessonsFull': 'Yachachikuykunaqa hunt’asqam. Hukta pichay maypas kananpaq.',
  'mem.err.lessonChanged':
    'Kay yachachikuyqa chaymantapacha tikrakurqan: manam imapas kutichisqachu.',
  'ks.title': 'Yuyaypa indicen: willañiykikuna chatniykikunapas',
  'ks.lead':
    'Yanapaqqa llamk’ana suyuykipi qillqa willañiykunapi (willakuykuna, Markdown, CSV, JSON, HTML), PDF k’askachisqaykikunap qillqanpi ñawpa rimanakuyniykikunapipas imakunatapas tarinman, maypi kasqanta mana niptiykipas. Maskanan indiceqa kay aparatollapim kan, manataq imapas qullqichu: kutichiq modelomanqa maskaypa tarisqanllam rin, rimanakuypa puchukayninhina. {max} MB aswan hatun willañiykunaqa hawapi qhepan.',
  'ks.scans':
    'Escaneasqa PDFqa mana qillqayuqchu, chayrayku manam kay maskaypichu: yanapaqqa p’anqankunata siq’i hina ñawinchan chat yapasqaykipi.',
  'ks.on': 'Willañiyniykunapi rimanakuyniykunapipas maskay',
  'ks.off':
    'Wañusqa: yanapaqqa manam willañiykikunapi rimanakuyniykikunapipas maskayta atinchu, indicetaq kay aparatomanta pichasqa. Hap’ichiy watiqmanta ruwanapaq.',
  'ks.semTitle': 'Ima niyasqanman hina maskay',
  'ks.semLead':
    'Ima niyasqaykitapas tarin, qillqasqayki simikunallatachu: “gasfiterumanta factura” tarinman “tubo allichaymanta pago” nisqa willakuyta. Embeddings ruraq tinkisqa proveedor necesitakun, utaq kay antawaman uraykachisqa modelo, hinallataq wañusqa kachkan prendenaykikama.',
  'ks.semOn': 'Ima niyasqanman hina maskay',
  'ks.semNoProvider':
    'Manam mayqin tinkisqa proveedorpas kaypi embeddingsta ruranchu (Google, OpenAI, OpenRouter, Qwen ruranku). Hukninta tinkiy kayta prendenaykipaq; simikunawan maskayqa kasqanpi hina llamk’an.',
  'ks.semModel': 'Embeddings modelo',
  'ks.semNoModel': '{provider} manam kay llaverpaq embeddings modelota rikuchinchu.',
  'ks.semNoAuto':
    'Kaypiqa manam ni mayqin {provider} modelopas kikinmanta akllakunchu (paganapaq, achka simikunapaq rurasqa, hatun partepaq kitiyuq modelollam akllakunman): hukta akllay kayta prendenaykipaq.',
  'ks.semUnread':
    '{provider}pa embeddings modelonkunataqa kunanqa manam ñawinchayta atikurqanchu: manam imapas kachakunchu ñawinchakunankama. Simikunawan maskayqa kasqanpi hina llamk’an.',
  'ks.semOffProvider':
    'Ima niyasqanman hina maskayqa kikillanmanta wañukurqan: {provider}, vectorkunata ruraq, manañam tinkisqachu utaq manañam rurayta atinchu. Manam imapas huk proveedorman kachakurqanchu, vectorkunataq chinkachisqa karqan. Wakmanta prendey, pichus ruranqa chayta akllanaykipaq.',
  'ks.semOffModel':
    'Ima niyasqanman hina maskayqa kikillanmanta wañukurqan: {model} manañam {provider} nisqapa modelonkunapa listanpichu. Manam imapas huk modeloman kachakurqanchu, vectorkunataq chinkachisqa karqan. Wakmanta prendey huk modelota akllanaykipaq.',
  'ks.semOffUnsaved':
    'Ima niyasqanman hina maskayqa kikillanmanta wañukurqan: manam mayqan proveedorpas vectorkunata ruranampaq waqaychasqachu karqan. Manam imapas huk proveedorman kachakurqanchu, vectorkunataq chinkachisqa karqan. Wakmanta prendey, pichus ruranqa chayta akllanaykipaq.',
  'ks.semOffDevice':
    'Ima niyasqanman hina maskayqa kikillanmanta wañukurqan: modelonqa manam kay antawapichu - qullusqa, maskana pichasqa, utaq kayqa huk antawam (huk waqaychasqa kopiaqa manam apanchu). Manam imapas mayqan qukuqmanpas kachakurqanchu, vectorkunataq chinkachisqa karqan. Modelota wakmanta uraykachiy wakmanta prendenaykipaq.',
  'od.title': 'Kay antawapi',
  'od.unsupported': 'Kay maskanaqa manam atinchu modelokunata antawapi llamk’achiyta.',
  'od.tooBig':
    'Kay modeloqa ancha hatunmi kay antawapaq: maskanaqa llamk’ashaqtin wichq’anmanmi. Aswan huch’uyta akllay, utaq huk qukuqta.',
  'od.downloading': 'Uraykachichkan: {loaded} {total}manta',
  'od.stop': 'Sayachiy',
  'od.ready': 'Uraykachisqañam: {size} kay antawapi.',
  'od.delete': 'Uraykachisqa modelota qulluy',
  'od.stopped':
    'Sayachisqa. Hunt’asqa chayamuq willañiqikunaqa waqaychasqam: wakmanta uraykachiyqa chaymanta purin.',
  'od.failed':
    'Uraykachiyqa manam tukurqanchu. Manam ima p’akisqapas waqaychakunchu - wakmanta ruray.',
  'od.consentAsk': '¿{model} kay antawaman uraykachinkichu?',
  'od.consentWhat':
    '{size} Hugging Face (huggingface.co) nisqamanta, kay maskanapi kay antawapi waqaychasqa. Kaypim llamk’an: grabacionniykikuna, willañiqikunaykipa rimanakuyniykikunapa qillqanpas manam maymanpas paypaq kachakunchu. Ruwasqanqa qillqasqaykihinam purin: transcripcionqa willakuyniykiman, maskay tarisqan rakikunataq rimanakuypa modelonman. Llamk’achiqnin ({runtime}) kay k’itimanta hamun.',
  'od.license': 'Saqillay: {license}.',
  'od.heavy':
    'Kay antawapaq hatun modelo: iPhone-pi, utaq pisi yuyayniyuq antawapi, maskanaqa llamk’ashaqtin wichq’anmanmi. Ñawpaqta huk pisi kaqwan pruebay.',
  'od.download': 'Uraykachiy ({size})',
  'od.start': 'Modelota uraykachiy ({size})…',
  'od.semNote':
    'Ñiqichasqa willañiqikunapa rimanakuykunapa qillqanqa vector-man tukun {model} nisqawan kay antawapi: manam imapas chaypaq kachakunchu, mana qullqiyuqmi. Maskay tarisqanqa rimanakuypa modelonmanmi rillanpuni, ima qukuqwanpas hina. Ñawpaq kutipiqa unayllan.',
  'od.first': 'Kayta hap’ichinapaq ñawpaqta modelota uraykachiy.',
  'od.sttModel': 'Kay antawapi modelo',
  'od.sttNote':
    'Kunkaykiqa qillqaman tukun Whisper nisqawan kay antawapi: grabacionqa manam kachakunchu, mana qullqiyuqmi; chaymantataq qillqaqa rimanakuypa modelonman rin qillqasqaykihina. Whisperqa aplicacionpa siminta ({language}) chaskin, manataq huk simita riqsinchu: huk simipi rimanaykipaq, aplicacionpa siminta tikray ({where}) utaq huk qukuqta akllay. Whisper base aswan utqaymi; Whisper small aswan pisita pantan (runasimi rusopi kuskan hina), ichaqa kinsa kuti aswan hatunmi uraykachiypi llamk’aypipas.',
  'od.messagesNote':
    'Kunka willakuyqa llamk’anaykipa willañiqinhinam waqaychakun, kay antawapitaq qillqakun yanapaq kutichiyninta yuyaymanachkaptin: grabacionqa kaypim qhepan, qillqantaq rimanakuypa modelonman rin.',
  'od.sttMissing': 'modeloqa manam kay antawapichu (Kamachinakuna → Kunka nisqapi uraykachiy)',
  'od.sttFailed':
    'kay antawapi modeloqa manam llamk’ayta atirqanchu (maskanaqa yuyayninta pisichkanmanmi)',
  'od.sttTimeout': 'kay antawapi modeloqa ancha unaytam llamk’arqan, sayachisqataq karqan',
  'od.sttAbsent':
    'Rimay riqsiyqa kay antawapaq churasqam, ichaqa {model} manam kaypichu - qullusqa, maskana pichasqa, utaq kayqa huk antawam. Uraypi uraykachiy, utaq huk qukuqta akllay: chaykamaqa manam rimay riqsiy kanchu.',
  'od.offline': 'Mana llikawan llamk’an: modelopas llamk’achiqninpas kaypim waqaychasqa.',
  'od.mayEvict':
    'Maskanaqa qulluyta atin antawapi k’iti pisiptin - Safaritaq, mana Qallariy pantallaman yapasqa k’itipaq, 7 p’unchaw mana watukusqa kaptin. Wakmanta uraykachiyta atikun.',
  'od.noSpace':
    'Manam aypanchu k’iti: maskanaqa kay k’itipaq {free} saqin, modelotaq {size} munan. K’itita kacharichiy, utaq huk qukuqta akllay.',
  'od.deleteAskSearch':
    '¿{model} ({size}) kay antawamanta qulluykuchu? Ima niyasqanman hina maskayqa wañun, vectorninkunataq qullukun. Wakmanta uraykachispa prendeyta atinki.',
  'od.deleteAskVoice':
    '¿{model} ({size}) kay antawamanta qulluykuchu? Kay antawapi rimay riqsiyqa sayan wakmanta uraykachinaykikama - manam mayqan qukuqpas rantinchu.',
  'od.errMissing':
    'Kunka willakuyqa manam qillqakuyta atirqanchu: modeloqa manam kay antawapichu (Kamachinakuna → Kunka nisqapi uraykachiy).',
  'od.errTimeout':
    'Kunka willakuyqa manam qillqakuyta atirqanchu: kay antawapi modeloqa ancha unaytam llamk’arqan, sayachisqataq karqan.',
  'od.errFailed':
    'Kunka willakuyqa manam qillqakuyta atirqanchu: kay antawapi modeloqa manam llamk’ayta atirqanchu (maskanaqa yuyayninta pisichkanmanmi).',
  'ks.semSends':
    'Prendesqa kaptinqa, indexasqa archivoykikunapa chatniykikunapa qillqan {provider} ({model}) nisqaman llaveykiwan kachakun, as asllamanta, hinaspa vectorman tukun - ima niyasqanta rikuchiq yupay listakuna. Sapa maskaypas tapukuyninta kachan. Vectorkunaqa kay dispositivopi qhepakun; copia de seguridadqa manam apanchu (qillqamanta wakmanta rurakun). Wañuchiyqa chinkachin.',
  'ks.semSwitchAsk':
    '{provider} ({model}) nisqamanchu tikrayta munanki? Lliw indiceykipa qillqanmi wakmanta chayman kachakun llaveykiwan, kunankama rurasqa vectorkunataq chinkachisqa kanqa.',
  'ks.semSwitch': 'Tikray hinaspa wakmanta kachay',
  'ks.semCost':
    'Índice kunan kaqninta kachanapaq: yaqa {tokens} token, yaqa {cost} proveedorpa chaninman hina.',
  'ks.semCostUnknown': 'Índice kunan kaqninta kachanapaq: yaqa {tokens} token.',
  'ks.semProgress': 'Vectoryuq índice partekuna: {embedded} {chunks}manta.',
  'ks.semStarting': 'Huk chat kichasqa kaptin qallarin.',
  'ks.semBuilding': 'Vectorkuna rurakuchkan, as asllamanta…',
  'ks.semWaiting': 'Proveedorpa sapa minuto limiten hunt’akun: huk minutomanta wakmanta.',
  'ks.semDone': 'Listo: llapan índice ima niyasqanman hinapas maskakun.',
  'ks.semPaused':
    'Sayachisqa: manam imapas kachakunchu kutichinaykikama (otaq app wakmanta kichanaykikama).',
  'ks.semFull': '{max} vector limite hunt’akun: índice puchuqninqa simikunawanlla maskakun.',
  'ks.semFailed': 'Sayachisqa: {reason} Simikunawan maskayqa ñawpaq hina llamk’an.',
  'ks.semFail.refused': 'proveedorqa llaveta mana chaskirqanchu.',
  'ks.semFail.quota': 'proveedorpa cuotan tukukurqan.',
  'ks.semFail.noBalance': 'cuentapi manaña saldo kanchu.',
  'ks.semFail.notOffered': 'kay modeloqa manam kay llaverpaq kanchu.',
  'ks.semFail.network': 'proveedorqa manam kutichirqanchu.',
  'ks.semFail.unusable':
    'modeloqa mana waqaychay atina vectorkunata kacharirqan (mañakusqamanta utaq waqaychasqakunamanta hukniray hatun kayniyuq): huk embeddings modelota akllay.',
  'ks.semFail.failed': 'proveedorpa kutichiyninta mana llamk’achiyta atikurqanchu.',
  'ks.semFail.deviceMissing': 'modeloqa manañam kay antawapichu.',
  'ks.semFail.deviceFailed':
    'kay antawapi modeloqa manam llamk’ayta atirqanchu (maskanaqa yuyayninta pisichkanmanmi).',
  'ks.semQueryFailed':
    'Qhepa maskayqa manam ima niyasqanta llamk’achiyta atirqanchu, simikunawanlla maskarqan.',
  'ks.semSent': 'Kay p’anqamanta kunankama kachasqa: {tokens} token.',
  'ks.semSentAbout': 'Kay p’anqamanta kunankama kachasqa: yaqa {tokens} token.',
  'ks.semStop': 'Sayachiy',
  'ks.semResume': 'Kutichiy',
  'ks.semRetry': 'Wakmanta ruray',
  'sk.title': 'Yachaykuna',
  'sk.lead':
    'Huk yachayqa huk rikch’aq llamk’anapaq kamachikuykunam. Yanapaqqa sapa yachaypa willakuyninta rikun, puchuqtataq llamk’ana munaptillan ñawinchan.',
  'sk.dataNote':
    'Huk yachaypi tukuy imapas qillqallam. Aplicacionqa manam imatapas chaymanta purichinchu: yanapaqqa archivonkunata ñawinchayta atin, codigotataq kikinpa sandbox nisqallanpi purichin, qamta tapusqan qhipata. Yapasqayki yachayqa qampa makiykipim.',
  'sk.builtin': 'Churasqaña',
  'sk.yours': 'Yachayniykikuna',
  'sk.none': 'Manaraqmi ima yachaytapas yapankichu.',
  'sk.add': 'Huk yachayta yapay',
  'sk.addHint':
    'Huk Markdown archivo (.md), utaq .zip utaq .skill archivo, huk utaq aswan yachay carpetayuq (sapanka SKILL.md nisqayuq).',
  'sk.use': '{name} yachayta llamk’achiy',
  'sk.view': 'Qhaway',
  'sk.delete': 'Chinkachiy',
  'sk.deleteConfirm': '¿{name} yachayta kay aparatomanta chinkachinki?',
  'sk.files': 'Archivokuna: {count}',
  'sk.skipped': 'Hawapi saqisqa (mana qillqachu): {count}',
  'sk.reviewTitle': 'Yachayniykikunaman yapay',
  'sk.name': 'Suti',
  'sk.description': 'Hayk’aq llamk’achina',
  'sk.save': 'Yapay',
  'sk.replace': 'Kay sutiyuq yachayta, ñam kapuqniykita, t’ikray',
  'sk.err.type': 'Huk .md, .zip utaq .skill archivota akllay.',
  'sk.err.archive': 'Kay archivoqa manam ZIP archivochu, utaq waqllisqam.',
  'sk.err.big':
    'Archivoqa ancha hatunmi: ancha achka archivokuna, ancha achka bytekuna, utaq sayayninmanta aswan achkamanmi kichakun.',
  'sk.err.entry':
    'Archivopi huk yaykuy kan mana llamk’achiy atina: archivomanta hawa ñan, huk t’inki utaq kikin suti iskay kuti.',
  'sk.err.encrypted': 'Archivoqa contraseñawan hark’asqam. Contraseñata qichuspa wakmanta ruray.',
  'sk.err.method':
    'Archivoqa kay aplicacionpa mana ñawinchay atisqan compresionta llamk’achin. ZIP estándar hina waqaychay.',
  'sk.err.noSkill': 'Archivopi manam SKILL.md tarikunchu.',
  'sk.err.frontmatter':
    'SKILL.md nisqaqa qillqam kanan, --- siq’ikuna chawpipi sutiwan willakuywan qallariq.',
  'sk.err.name':
    'Sutiqa latín huch’uy qillqakuna, yupaykuna, sapalla guionkuna ima, 64 qillqakama.',
  'sk.err.description': 'Huk willakuy necesitakun, 1024 qillqakama.',
  'sk.err.size': 'Yachayqa ancha hatunmi.',
  'sk.err.builtin': 'Churasqaña yachaymi kay sutiyuq. Wakta akllay.',
  'sk.err.limit': 'Aplicacionqa manam aswan yachaykunata waqaychanchu. Ñawpaqta hukta chinkachiy.',
  'mcp.title': 'MCP servidorkuna',
  'mcp.lead':
    'Kikiykipa herramienta servidorniykikunata tinkiy (Model Context Protocol, HTTP nisqanta). Yanapaqqa chaypacha herramientankunata waqyayta atin, apachisqantaq chay servidorman rin. Yapasqayki servidorqa qampa makiykipim.',
  'mcp.empty': 'Manaraqmi servidorkuna kanchu.',
  'mcp.add': 'Huk servidorta yapay',
  'mcp.url': 'Dirección',
  'mcp.name': 'Suti (munaspaqa)',
  'mcp.auth': 'Autorización',
  'mcp.authNone': 'Mana imapas',
  'mcp.authHeaders': 'Cabecerakuna',
  'mcp.authOauth': 'Yaykuy (OAuth)',
  'mcp.headerName': 'Cabecerapa sutin',
  'mcp.headerValue': 'Valor',
  'mcp.headerAdd': 'Huk cabecerata yapay',
  'mcp.headersNote':
    'Valorkunaqa cifrasqam, kay aparatopitaq waqaychakun, llaveykikuna hina. Kay servidorllamanmi apachikun.',
  'mcp.oauthNote':
    'Servidorpa yaykuna p’anqanman risaq, kaymantaq kutimunki. Yaykuyqa cifrasqam kay aparatopi waqaychakun.',
  'mcp.connecting': 'Tinkichkan…',
  'mcp.needsAuth': 'Yaykunaykim tiyan',
  'mcp.notConnected': 'Mana tinkisqachu',
  'mcp.use': '{name} servidorta llamk’achiy',
  'mcp.reconnect': 'Wakmanta tinkiy',
  'mcp.refresh': 'Llamk’anakunata musuqchay',
  'mcp.refreshHint':
    'Servidorpa llamk’anankunata, yachayninkunata, appninkunatapas kikin tinkiyllawanmi wakmanta ñawirin: mana musuq yaykuywan, kutichichkaq chattaq tukunankama llamk’anankunata waqaychan. Servidor mana wakmanta sutinchayta atiptinqa, qallariymantam tinkichikun: llamk’anankunaqa huk ratulla chinkan, chay pacha waqyaytaq mana atikunmanchu.',
  'mcp.remove': 'Qichuy',
  'mcp.removeConfirm': '¿{name} nisqata kay aparatomanta qichunki, cabecerankunantin yaykuynintin?',
  'mcp.signIn': 'Yaykuy',
  'mcp.signOut': 'Lluqsiy',
  'mcp.tools': 'Herramientakuna: {count}',
  'mcp.readOnly': 'ñawinchanallapaq',
  'mcp.toolsNote':
    'Sapa llamk’anaqa chatpa saqillay kamachiynintam qatin (kunan: {mode}), mana kikin saqillayta qoptiykiqa. Appninpa waqyakuyninkunaqa kikin kamachiytam qatinku. “Sapa kuti tapuy”-qa sapa kutim tapun, Auto-pipas, appkunapaqpas. Hark’asqa: yanapaqman mana haywakunchu, aplicacionninpa waqyasqankunapas mana chaskisqachu. Huk t’ikrayqa qatiq willakuymanta llamk’an.',
  'mcp.tool.appOnly': 'aplicacionpaqlla',
  'mcp.tool.destructive': 'willakuykunata pichanman',
  'mcp.tool.hasApp': 'rikuchikuyniyuq',
  'mcp.tool.appOff':
    'Rikuchikuynin mana rikuchisqachu: kay servidorpa aplicacionninkuna wañuchisqa.',
  'mcp.perm.for': '{name}paq saqillay',
  'mcp.perm.mode': 'Kamachiy hina',
  'mcp.perm.allow': 'Sapa kuti saqillay',
  'mcp.perm.ask': 'Sapa kuti tapuy',
  'mcp.perm.deny': 'Hark’ay',
  'mcp.perm.warn':
    'Kay llamk’anaqa servidorpi willakuykunata pichanman utaq t’ikranmanmi. “Sapa kuti saqillay” nisqawanqa mana tapuspa llamk’an, tukuy kamachiypi.',
  'mcp.perm.warnConfirm': 'Chaywanpas saqillay',
  'mcp.perm.badName':
    'Kay llamk’anap sutinpaqqa manam saqillay waqaychakuyta atinchu (nisyu suni, utaq mana waqaychana qillqakunayuq), chaymi kamachiyta qatin.',
  'mcp.perm.full':
    'Kay servidorqa {max} kikin saqillaykunayuqñam. Ñawpaqta hukta “Kamachiy hina”-man kutichiy.',
  'mcp.perm.notListed':
    'Kunanqa servidor manam kay llamk’anata sutinchanchu. Llamk’anankunata musuqchay, hinaspa wakmanta ruray.',
  'mcp.perm.shared':
    'Kay servidorpa huk llamk’ananmi yanapaqpaq kikin sutiyuq: iskayninpaqmi aswan sinchi saqillay llamk’an.',
  'mcp.perm.kept':
    'Servidorpa kunan mana sutinchasqan llamk’anakuna, saqillayninta waqaychaqkuna: {count}. “Sapa kuti tapuy” “Hark’ay” nisqankuna wakmanta llamk’an sutinchaptinqa; “Sapa kuti saqillay”-qa llamk’ananwan chinkan.',
  'mcp.perm.forget': 'Qunqay',
  'mcp.perm.custom': 'Kikinchasqa',
  'mcp.perm.forGroup': '“{group}”-pi sapa herramientapaq saqillay',
  'mcp.perm.forAll': '{name} servidorpa sapa herramientanpaq saqillay',
  'mcp.perm.warnMany':
    'Kaypi herramientakuna servidorpi willakuykunata pichanman utaq t’ikranmanmi: {count}. “Sapa kuti saqillay” nisqawanqa mana tapuspa llamk’anku, tukuy kamachiypi.',
  'mcp.perm.batchFull':
    'Huk servidorqa {max} kikin saqillaykunallatam waqaychan, kayqa {count} kanman. Manam imapas t’ikrakurqanchu: aswan huch’uy huñupaq akllay, utaq ñawpaqta wakin herramientakunata “Kamachiy hina”-man kutichiy.',
  'mcp.perm.batchNotListed':
    'Servidorqa kunanqa manam wakin kay herramientakunata rikuchinchu. Manam imapas t’ikrakurqanchu: herramientankunata musuqchay, hinaspa wakmanta ruray.',
  'mcp.perm.batchBadName':
    'Wakin kay herramientakunap sutinpaqqa manam saqillayta waqaychayta atikunchu. Manam imapas t’ikrakurqanchu.',
  'mcp.groupsNote':
    'Sapa herramientaqa huk huñullapim, ñawpaq tupaqpi: “Aplicacionpaqlla”, “Willakuykunata t’ikran utaq pichan” (rikuchikuyniyuq utaq mana), “Rimanakuq”, “Ñawinchanallapaq”. Chaymi “Sapa kuti saqillay” “Rimanakuq” utaq “Ñawinchanallapaq” huñupi manam hayk’appas qillqaq herramientata hap’inchu. Huñup saqillayninqa sapa herramientanpi churakun; sapallan t’ikrasqa herramienta huñuta “Kikinchasqa” ruran, servidorpa qhipaman yapasqanmi “Kamachiy hina” qallarin.',
  'mcp.group.all': 'Tukuy herramientakuna',
  'mcp.group.app': 'Aplicacionpaqlla',
  'mcp.group.write': 'Willakuykunata t’ikran utaq pichan',
  'mcp.group.interactive': 'Rimanakuq',
  'mcp.group.read': 'Ñawinchanallapaq',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Kay huñupi herramientakuna',
  'mcp.group.shown': 'Tupaq: {shown} {count}manta',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Sutinwan herramientata maskay',
  'mcp.filterNote':
    'Filtroqa listallatam huch’uyachin: huñup saqillaynin, “Tukuy herramientakuna” nisqapas, huñup utaq servidorpa sapa herramientanpim churakullanku, rikukuptinpas mana rikukuptinpas.',
  'mcp.now.assistant': 'Kunan, yanapaqpaq: {what}',
  'mcp.now.app': 'Kunan, aplicacionninpaq: {what}',
  'mcp.effect.runs': 'mana tapuspa llamk’an',
  'mcp.effect.asks': 'ñawpaqta tapusunki',
  'mcp.effect.blocked': 'hark’asqa',
  'mcp.skills': 'Kay servidorpa yachayninkuna',
  'mcp.skillsFor': 'Servidor {name} yachayninkuna',
  'mcp.skillsNote':
    'Pruebapi. Servidorpa yachayninkunataqa yanapaqman qunku, hukpa qillqan payman manaraq chayachkaptin chatpi tapusqayki. Hap’ichispaqa yapamanta tinkukun, aswan musuq protocolowan (2026-07-28) servidor kapuqtinqa.',
  'mcp.apps': 'Kay servidorpa aplicacionninkuna',
  'mcp.appsFor': 'Servidor {name} aplicacionninkuna',
  'mcp.appsNote':
    'Huk herramientapa kikin interfaznin, chatpi sapaqchasqa marcupi huk sitiopi rikuchisqa (agent-demo-apps.dudko.workers.dev): manam kay chatta, llaveykikunata nitaq willañiqiykikunata ñawinchayta atinchu. Herramientankunaqa herramientakunapaq akllasqayki permisota qatin: Auto nisqapi mana tapuspa purinku; Tapuy nisqapi huk tikrayqa kutichiyniykita suyan; Ñawinchayllapaq nisqapi mana chaskisqachu. Uraypi listapi huk llamk’anaman saqillayta qoptiykiqa, kamachiymanta ñawpaqmi. Mana hap’ichisqa kanmanta.',
  'mcp.questionsNote':
    'Herramienta waqyakuy chaykama huk servidor formulariota hunt’achinaykita mañasunkiman. Kutichiyniykiqa chay servidorllaman rin: manam hayk’aqpas yanapaqman, manataqmi waqaychakunchu.',
  'mcp.err.url':
    'Huk web direccionta qillqay, https://example.com/mcp hina, mana usuario sutiyuq nitaq contraseñayuq.',
  'mcp.err.insecure': 'https:// direccionkunallam llamk’achikun (http:// localhostllapaqmi purin).',
  'mcp.err.duplicate': 'Kay servidorqa ñam listapi kachkan.',
  'mcp.err.header':
    'Sapa cabeceram huk sutita huk valortawan huk siq’illapi necesitan. Wakin sutikunataqa navegadormi churan, manataq llamk’achiy atikunchu.',
  'mcp.err.limit': 'Aplicacionqa manam aswan servidorkunata waqaychanchu. Ñawpaqta hukta qichuy.',
  'mcp.err.noAnswer':
    'Servidorqa manam kutichinchu. Mana chayay atinachu, utaq {origin} nisqamanta mañakuykunata mana saqinchu (CORS kamachinankunam kay direccionta saqinan).',
  'mcp.err.corsHeaders':
    'Wakin mañakuykuna mana kutichiyniyuq qhipakun. Servidorqa, utaq yaykuna servidorninqa, {origin} nisqata mañakuykunapa cabecerankunatawan CORS kamachinankunapi saqinan.',
  'mcp.err.elsewhere':
    'Servidorqa aplicacionta huk direccionman kacharqan ({host}). Chayqa manam qatikunchu.',
  'mcp.err.unauthorized':
    'Servidorqa mañakuyta mana chaskirqanchu ({status}). Cabecerakunata qhawariy, utaq yaykuyta akllay.',
  'mcp.err.status': 'Servidorqa pantaywan kutichin ({status}).',
  'mcp.err.timeout': 'Servidorqa manam tiempollanpi kutichirqanchu.',
  'mcp.err.failed': 'Mana tinkiyta atikurqanchu: kayqa manam MCP servidor hinachu kutichin.',
  'mcp.err.notSaved':
    'Navegadorqa manam kayta waqaychanchu: kay sitiopaq waqaychananqa hunt’asqam utaq manam kanchu. Manam imapas t’ikrakurqanchu.',
  'mcp.err.oauth': 'Yaykuyqa manam tukukurqanchu. Wakmanta ruray.',
  'pwa.install': 'Aplicacionta churay',
  'pwa.installShort': 'Churay',
  'pwa.iosHint': 'Churanaykipaq: Compartirta ñit’iy, chaymanta «Pantalla de inicioman yapay».',
  'pwa.installed': 'Aplicacionqa kay aparatopi churasqa kachkan.',
  'pwa.updateReady': 'Aplicacionpa musuq versionnin listoña.',
  'pwa.reload': 'Yapamanta kargay',
  'tabs.wiped':
    'Aplicacionpa huk pestañanpim kay aparatopi tukuy pichasqa karqan, chaymi kay pestañaqa musuqmanta qallarirqan.',
  'tabs.restored':
    'Aplicacionpa huk pestañanpim waqaychana copia kutichisqa karqan, chaymi kay pestañaqa chaywan musuqmanta qallarirqan.',
  'app.crashed': 'Kay pantallapi imapas mana allinchu rirqa.',
  'app.resetChat': 'Kay rimanakuyta musuqmanta qallariy',
  'pwa.offline':
    'Mana internetniyuqchu kanki. Aplicacionqa mana redniyuqpas kicharikun, ichaqa kutichiykunapaq quqwan tinkiy necesitakun.',
  'awr.status.idle': 'Samarichkan',
  'awr.status.initializing': 'Allichakuchkan…',
  'awr.status.ready': 'Listo',
  'awr.status.running': 'Llamk’achkani…',
  'awr.status.error': 'Mana qallariyta atikunchu',
  'awr.history': 'Chatkuna',
  'awr.newChat': 'Musuq chat',
  'awr.totalUsage': 'Kay rimanakuypi tokenkuna llamk’achisqa, sapa laya',
  'awr.showHistory': 'Chatkunata rikuchiy',
  'awr.close': 'Wichq’ay',
  'awr.steps': { one: '{count} purichiy', other: '{count} purichiykuna' },
  'awr.toolCalls': { one: '{count} herramienta waqyay', other: '{count} herramienta waqyaykuna' },
  'awr.answerThoughts': 'Kutichiymanta yuyaykuy',
  'awr.answerStopped': 'Sayachisqa.',
  'awr.stepThoughts': 'Yuyaykuy',
  'awr.usageTitle': 'Kay kutichiypaq tokenkuna llamk’achisqa, sapa laya',
  'awr.planned': 'Plan',
  'awr.replanned': 'Plan tikrasqa: {reason}',
  'awr.placeholder': 'Yanapaqman qillqay…  ( / kamachikunapaq )',
  'awr.placeholderBusy': 'Yanapaqman imatapas niy llamk’achkaptin…',
  'awr.message': 'Willakuy',
  'awr.commands': 'Kamachikuna',
  'awr.commandsTitle': 'Kamachikuna ( / )',
  'awr.send': 'Apachiy',
  'awr.steer': 'Yanapaqman apachiy',
  'awr.stop': 'Sayachiy',
  'awr.dismiss': 'Wichq’ay',
  'awr.elicitTitle': 'MCP servidormanta tapukuy',
  'awr.elicitLead': 'MCP servidor “{server}” kutichiyniykita mañakun',
  'awr.elicitDuring': 'chaykama',
  'awr.elicitFrom': '“{server}” servidormanta',
  'awr.elicitRequired': 'necesitakun',
  'awr.elicitChoose': 'Akllay…',
  'awr.elicitSubmit': 'Kachay',
  'awr.elicitDecline': 'Mana nispa',
  'awr.elicitErr.required': '{field} necesitakun.',
  'awr.elicitErr.tooShort': '{field} {limit} sanampayuq aswan pisimanta kanan.',
  'awr.elicitErr.tooLong': '{field} {limit} sanampallayuq aswan askhamanta kanan.',
  'awr.elicitErr.email': '{field} correo electronico kanan.',
  'awr.elicitErr.uri': '{field} hunt’asqa direccion kanan, https://example.com hina.',
  'awr.elicitErr.date': '{field} p’unchaw kanan.',
  'awr.elicitErr.dateTime': '{field} p’unchaw hinallataq pacha kanan.',
  'awr.elicitErr.notNumber': '{field} yupay kanan.',
  'awr.elicitErr.notInteger': '{field} hunt’asqa yupay kanan.',
  'awr.elicitErr.belowMinimum': '{field} {limit} utaq aswan askha kanan.',
  'awr.elicitErr.aboveMaximum': '{field} {limit} utaq aswan pisi kanan.',
  'awr.elicitErr.notAnOption': '{field} akllanakunamanta huk kanan.',
  'awr.elicitErr.tooFew': '{field}: aswan pisimanta {limit} akllay.',
  'awr.elicitErr.tooMany': '{field}: aswan askhamanta {limit} akllay.',
  'awr.elicitFix': 'Allichanapaq camponakuna: {count}',
  'awr.elicitExpiresIn': '{time} pachapi kikillanmanta chinkachisqa kanqa',
  'awr.elicitExpires': 'Mana pipas kutichiptin kikillanmanta chinkachisqa kanqa',
  'awr.elicitAutomatic':
    'MCP servidor “{server}” tapukuyninqa kikillanmanta kutichisqa karqan, herramientanpa waqyakuyninpas manam tukukurqanchu: {reason}.',
  'awr.elicitReason.timeout': 'manam pipas tiempopi kutichirqanchu',
  'awr.elicitReason.stopped': 'purichiyqa sayachisqa karqan',
  'awr.elicitReason.caps': 'ña ancha askha tapukuykuna karqan',
  'awr.elicitReason.cannotShow': 'tapukuyqa manam kaypi rikuchiyta atikunchu',
  'awr.elicitReason.subagent': 'yanapaqqa manam tapusunkimanchu',
  'awr.elicitReason.invalidAnswer':
    'kutichiyqa manam formularioman tupurqanchu, manataqmi kachasqachu karqan',
  'awr.skillLead': 'Servidor “{server}” “{skill}” yachayta qun',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · aswan willañiqikuna: {count}',
  'awr.skillByUri': 'Manam servidorpa listanpichu: yanapaqqa direccionninwan mañakurqan.',
  'awr.skillNested': '“{enclosing}” yachaypa ukhunpim: chayta saqiyqa manam kaytachu saqirqan.',
  'awr.skillPreview': 'Yanapaq ima ñawinchananta rikuchiy',
  'awr.skillFiles':
    'Willañiqinkunaqa qillqa hinallam ñawinchakun, manataqmi hayk’aqpas purichikunchu: {paths}',
  'awr.skillFilesMore':
    'Willañiqinkunaqa qillqa hinallam ñawinchakun, manataqmi hayk’aqpas purichikunchu: {paths}, {count} aswantaq',
  'awr.skillNote':
    'Kay kamachikuykunataqa servidor “{server}” qillqarqan, manam qamchu. Yanapaqman chayan saqiptiyki chayllam, servidor tikraptinqa yapamanta tapusqayki. Manam yanapaqpa kamachiyninkunata nitaq saqiyninkunata tikrayta atinkuchu.',
  'awr.skillAlways': 'Kay servidorpaq sapa kuti',
  'awr.skillDeclined': 'runaqa yachayta mana nirqan',
  'awr.appFrom': '“{server}” servidorpa aplicacionnin',
  'awr.appSandboxed': 'sapaqchasqa',
  'awr.appSandboxedOrigin': 'sapaqchasqa kikin qallariyninpi',
  'awr.appSandboxOrigin':
    'Kikin qallariyninpi purin, {origin}: waqaychaynin paypam, manam hayk’aqpas kay p’anqapachu.',
  'awr.appSandboxFallback':
    'Manam kikin qallariyninpichu ({reason}), chaymi kay aplicacionpi mana puriyta atinchu.',
  'awr.appReason.config': 'sapaqchasqa direccionta mana llamk’achiyta atikunchu',
  'awr.appReason.origins': 'ancha askha qallariykunata willan',
  'awr.appReason.noAnswer': 'sapaqchasqa p’anqaqa manam kutichirqanchu',
  'awr.appSandboxBroken':
    'Aplicacionqa marcunta yapamanta cargarqan, chaymi sayachisqa. Yapamanta cargay qallarinanpaq.',
  'awr.appWaiting': 'suyasunki',
  'awr.appWaitingFocus': 'Aplicación suyasqanman riy',
  'awr.appPromptsLabel': '“{server}” servidorpa aplicacionnin ima suyasqan',
  'awr.appTag': 'aplicacion',
  'awr.appsCount': 'Aplicacionkuna: {count}',
  'awr.appLoading': 'Aplicacion cargakuchkan…',
  'awr.appFailed': 'Aplicacionqa manam rikuchiyta atikurqanchu: {reason}',
  'awr.appUnavailable':
    '“{server}” servidorqa manam tinkisqachu, chaymi aplicacionninta mana rikuchiyta atikunchu.',
  'awr.appHidden': 'pakasqa',
  'awr.appShow': 'Rikuchiy',
  'awr.appMenu': 'Aplicacionpa menun',
  'awr.appReload': 'Aplicacionta yapamanta cargay',
  'awr.appOpenPanel': 'Panelpi kichay',
  'awr.appTaller': 'Chatmanta aswan hatun - kay aplicacionqa marcun ukhupi kuyun.',
  'awr.appHide': 'Aplicacionta pakay',
  'awr.appServedBy':
    '{server} {uri} hina qun. Manam kay chatta, llaveykikunata nitaq willañiqiykikunata ñawinchayta atinchu.',
  'awr.appInPanel': 'panelpi kichasqa',
  'awr.appBringBack': 'Kutichimuy',
  'awr.appClosePanel': 'Panelta wichq’ay',
  'awr.appPanelNote':
    '“{server}” servidormanta. Manam kay chatta, llaveykikunata nitaq willañiqiykikunata ñawinchayta atinchu.',
  'awr.appFrameName': '{server} servidorpa aplicacionnin',
  'awr.appRan': 'Aplicacionqa {names} purichirqan',
  'awr.appRefused': 'mana nisqa',
  'awr.approvalLeadApp': '“{server}” aplicacionmi purichiyta munan',
  'awr.approvalFromAppRead':
    'Aplicacionmi mañakun, manam yanapaqchu. Kay herramientaqa “{server}” servidorpi willakuykunata ñawinchallan.',
  'awr.approvalFromAppWrite':
    'Aplicacionmi mañakun, manam yanapaqchu. Kay herramientaqa “{server}” servidorpi willakuykunata tikran.',
  'awr.appLinkLead': '“{server}” aplicacionmi huk t’inkita kichayta munan. Kichanqachu?',
  'awr.appLinkNote':
    'Musuq pestañapi kichakun, kay chatmanta hawapi. Manaraq puririchkaspa sitiopa sutinta qhaway.',
  'awr.appLinkOpen': 'Kichay',
  'awr.appMessageLead':
    '“{server}” aplicacionmi willakuyniyki cajaman huk willakuyta churayta munan',
  'awr.appMessageNote':
    'Manam imapas kachakunchu qam kikiyki kachanaykikama, ñawpaqtataq tikrayta atinki. Aplicacionpa qillqanmi, manam qampachu.',
  'awr.appMessageAccept': 'Willakuy cajaman churay',
  'awr.appMessageDiscard': 'Wikch’uy',
  'awr.model': 'Modelo',
  'awr.toolConsent': 'Herramientakunapaq permiso',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Ama hayk’appas tapuy: llapan herramientakuna purin, asistentepa hinallataq huk apppa; huk herramientapaq churasqa kamachiyqa kallanpuni',
  'awr.mode.askWrites': 'Tapuy',
  'awr.mode.askWritesHint':
    'Ñawinchaq herramientakuna chaylla; tapuy codigota purichiqkunamanta utaq willakuykunata tikraqkunamanta ñawpaqta',
  'awr.mode.askAll': 'Sapa kuti tapuy',
  'awr.mode.askAllHint': 'Sapa herramienta waqyaymanta ñawpaqta tapuy',
  'awr.mode.readOnly': 'Ñawinchayllapaq',
  'awr.mode.readOnlyHint': 'Ñawinchaq herramientakunalla; wakinta mana tapuspa mana niy',
  'awr.timerRunning': 'Kay kutichiyqa kunankama',
  'awr.timerLast': 'Qhipa kutichiyqa unarqan',
  'awr.compacted': 'Rimanakuyqa pisiyachisqa yaykunanpaq · {before} → {after} token',
  'awr.group.commands': 'Kamachikuna',
  'awr.group.consent': 'Permisokuna',
  'awr.cmd.compact': 'Rimanakuyta pisiyachiy, kitita kacharinapaq',
  'awr.cmd.new': 'Kay rimanakuyta pichay',
  'awr.cmd.stop': 'Kunan kutichiyta sayachiy',
  'awr.cmd.autopilot': 'Llapan herramientakunata mana tapuspa purichiy',
  'awr.cmd.ask': 'Codigota purichiq utaq willakuykunata tikraq herramientakunamanta ñawpaqta tapuy',
  'awr.cmd.askAll': 'Sapa herramienta waqyaymanta ñawpaqta tapuy',
  'awr.cmd.readOnly': 'Ñawinchayllapaq; tikraykunata mana niy',
  'awr.historyEmpty': 'Manaraq waqaychasqa chatkuna kanchu.',
  'awr.deleteChat': 'Chatta pichay',
  'awr.messagesCount': { one: '{count} willakuy', other: '{count} willakuykuna' },
  'awr.approvalLead': 'Yanapaqqa purichiyta munan',
  'awr.approve': 'Huk kutilla saqiy',
  'awr.alwaysAllow': 'Sapa kuti saqiy',
  'awr.deny': 'Mana niy',
  'awr.declinedReason': 'llamk’achiqqa mana nirqan',
  'awr.readOnlyTool': 'ñawinchayllapaq',
  'awr.consentWaiting': 'kutichiyniykita suyachkan',
  'awr.consentAllowed': 'saqisqa',
  'awr.consentDenied': 'mana nisqa',
  'awr.consentDeniedReason': 'mana nisqa: {reason}',
  'awr.questionLead': 'Yanapaqqa tapusunki',
  'awr.questionSeveral': 'Hukta utaq achkata akllay, chaymanta Apachiy.',
  'awr.questionOther': 'Huk…',
  'awr.questionOtherLabel': 'Kutichiyniyki',
  'awr.questionSkip': 'Saqiy',
  'awr.questionExpiresIn': 'Mana kutichiptikiqa, yanapaqmi {time} qhipata kikillan akllanqa',
  'awr.questionRemote': 'Huk pestañapim kutichikun, yanapaq llamk’asqanpi.',
  'awr.questionAutomatic': 'Yanapaqqa mana kutichiyniykiwanmi purichirqan: {reason}.',
  'awr.questionReasonTimeout': 'mana pipas pachanpi kutichirqanchu',
  'awr.questionReasonFailed': 'mana tapuyta atikurqanchu',
  'awr.queuedWaiting': 'yanapaqpa qatiq purichiyninta suyachkan',
  'awr.queuedForSessionTab': 'huk pestaña tukunankama suyachkan',
  'awr.queuedForSessionRun': 'huk kutichiy tukunankama suyachkan',
  'awr.queuedForOtherTab': 'huk pestaña chaskinankama suyachkan',
  'awr.noteRound': 'nirqanki, herramienta waqyaykuna chawpipi',
  'awr.noteStep': 'nirqanki, kay purichiymanta qhipaman',
  'awr.noteFinal': 'nirqanki, kutichiymanta ñawpaqta',
  'awr.undelivered': {
    one: 'Mana chayasqa ({count} willakuy)',
    other: 'Mana chayasqa ({count} willakuykuna)',
  },
  'awr.sendUndelivered': 'Kunan apachiy',
  'awr.discardUndelivered': 'Wikch’uy',
  'awr.remoteRunning':
    'Yanapaqqa huk pestañapim kay chatpi llamk’achkan: kaypi qatipay, qillqay utaq sayachiy.',
  'awr.remoteWaitingConsent': 'Huk pestañapim kutichiyniykita suyachkan.',
  'awr.remoteGone': 'Yanapaq kay chatpi llamk’asqan pestañaqa manaraq tukuchkaptinmi wichqakurqan.',
  'awr.sessionBusyTab': 'Huk pestaña kay chatta tukunankama suyachkan…',
  'awr.sessionBusyRun': 'Kay chatpa huk kutichiynin tukunankama suyachkan…',
  'awr.fromAnotherTab': 'huk pestañamanta',
  'awr.failed': 'pantasqa',
  'awr.toolCostTitle':
    'Argumentokunaq, modelo ñawinchasqan resultadopa tokenninkuna yaqa yupasqa, waqyay hayk’a unarqan chaypas',
  'awr.tier.light': 'llamp’u',
  'awr.tier.standard': 'sapa p’unchaw',
  'awr.tier.strong': 'kallpasapa',
  'awr.tierReason.planned': 'Planificadorqa kay modelota kay purichiypaq akllarqan',
  'awr.tierReason.default':
    'Planificadorqa kay purichiyta mana chaninchanchu, chayrayku tupachisqa modelopi purin',
  'awr.tierReason.fallback':
    'Planificadorpa mañakusqan modeloqa mana churasqachu, chayrayku aswan sispa modelo ruran',
  'awr.escalation.blocked': 'huk hark’ayta willakurqan',
  'awr.escalation.emptyResult': 'mana ima resultadotapas qurqanchu',
  'awr.escalation.toolArguments':
    'herramienta waqyayninkunaq argumentonkuna mana ñawinchakurqanchu',
  'awr.escalation.outputCut': 'kutichiynin kuchusqa karqan',
  'awr.escalation.error': 'modelo waqyay pantarqan',
  'awr.escalated': 'Aswan kallpasapa modeloman qusqa: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Ñawpaq kallpachakuy ima qillqarqan',
  'awr.escalations': { one: '{count} quy', other: '{count} quykuna' },
  'awr.attemptTag': '{n} kaq kallpachakuy',
  'awr.replayed': 'mana wakmanta purichisqachu',
  'awr.replayedTitle':
    'Kay waqyayqa ñawpaq kallpachakuypi allinñam karqan, chayrayku mana iskay kutita purichikurqanchu: modeloqa ñawpaq resultadota chaskirqan',
  'awr.replanFailed': 'Planta mana qhawariyta atikurqanchu, chayrayku yanapaqqa chaywan qatirqan',
  'awr.files': 'Archivokuna',
  'awr.showFiles': 'Archivokunata rikuchiy',
  'awr.attachments': 'Tinkisqakuna',
  'awr.dropHint': 'Archivokunata kayman kachaykuy tinkinaykipaq',
  'awr.attach': 'Archivokunata tinkiy',
  'awr.attachTitle':
    'Archivokunata utaq rikch’aykunata tinkiy (k’askachiyta utaq kayman kachaykuytapas atinki)',
  'awr.attachmentsOnly': '(tinkisqakuna)',
  'awr.binaryText':
    '{name} nisqaqa manam qillqa archivochu, chayrayku manam qillqa hina tinkiyta atikunchu.',
  'awr.downscaledFrom': '{size}-manta huchuyachisqa',
  'awr.convertedFrom': '{name}-manta tikrasqa',
  'awr.tooManyImages': '{names}: mana yapasqachu - huk willakuypiqa {max} siq’ikunallam kanman.',
  'awr.messageTooLarge':
    '{names}: mana yapasqachu - willakuyqa {mb} MB-manta aswan hatunmi kanman.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'K’askachisqa qillqa · {count} sananpa',
    other: 'K’askachisqa qillqa · {count} sananpa',
  },
  'awr.dictatedText': {
    one: 'Rimasqa qillqa · {count} sananpa',
    other: 'Rimasqa qillqa · {count} sananpa',
  },
  'awr.inputLimit': {
    one: 'Huk willakuypiqa {count} sananpallam kanman',
    other: 'Huk willakuypiqa {count} sananpallam kanman',
  },
  'awr.inputLimitReached': {
    one: 'Willakuyqa hunt’asqañam: {count} sananpa. Aswan suni k’askachisqa qillqaqa archivo hina tinkisqa.',
    other:
      'Willakuyqa hunt’asqañam: {count} sananpa. Aswan suni k’askachisqa qillqaqa archivo hina tinkisqa.',
  },
  'awr.longTextRefused': {
    one: 'Qillqaqa huk willakuypa chaskisqanmanta aswan sunim ({count} sananpa) - mana churasqachu.',
    other:
      'Qillqaqa huk willakuypa chaskisqanmanta aswan sunim ({count} sananpa) - mana churasqachu.',
  },
  'awr.inputLimitFull': {
    one: 'Willakuyqa hunt’asqañam: {count} sananpa.',
    other: 'Willakuyqa hunt’asqañam: {count} sananpa.',
  },
  'awr.pastedAsFile': {
    one: 'K’askachisqa qillqaqa archivo hina tinkisqa: {count} sananpa',
    other: 'K’askachisqa qillqaqa archivo hina tinkisqa: {count} sananpa',
  },
  'awr.dictatedAsFile': {
    one: 'Rimasqa qillqaqa archivo hina tinkisqa: {count} sananpa',
    other: 'Rimasqa qillqaqa archivo hina tinkisqa: {count} sananpa',
  },
  'awr.attachmentSaveFailed':
    '{names}: mana kay dispositivopi waqaychakuyta atikurqanchu, chayrayku willakuyqa mana apachisqachu. Tiyayta kacharichiy utaq archivota hurquy, chaymanta yapamanta apachiy.',
  'awr.filesEmpty':
    'Manaraqmi archivokuna kanchu. Tinkisqayki, yanapaqpa qillqasqanpas kaypi rikhurinqa.',
  'awr.download': 'Uraykachiy',
  'awr.delete': 'Pichay',
  'awr.memorySaved': 'Yuyasqa',
  'awr.memoryUpdated': 'Yuyay musuqchasqa',
  'awr.memoryForgotten': 'Qunqasqa',
  'awr.memoryUndo': 'Kutichiy',
  'awr.memoryUndone': 'Kutichisqa',
  'awr.lessonSaved': 'Yachasqa',
  'awr.lessonUpdated': 'Yachachikuy musuqchasqa',
  'awr.lessonForgotten': 'Yachachikuy qunqasqa',
  'awr.preview': 'Ñawpaq qhaway',
  'awr.remove': '{name} nisqata qichuy',
  'awr.noAttachmentsWhileBusy':
    'Yanapaq llamk’achkaptinqa manam archivokunata yapayta atikunchu. Qatiq willakuynikiwan kachay.',
  'awr.mediaImage': 'Yanapaqpa ruwasqan rikch’ay: {path}',
  'awr.mediaReferences': 'Qhawarina: {names}',
  'awr.mediaReferencesUnused':
    'Manam utilizasqachu: kay rikch’ay modeloqa manam qhawarina rikch’aykunata chaskinchu: {names}',
  'awr.imageOpen': 'Rikchata kichay: {name}',
  'awr.imagePrevious': 'Ñawpaq rikcha',
  'awr.imageNext': 'Qatiq rikcha',
  'awr.imageZoom': "Hunt'asqa sayay",
  'awr.imageCount': '{index} / {total}',
  'awr.filesWritten': 'Kay kutichiypi qillqasqa archivokuna: {count}',
  'awr.filesNamed': 'Kay kutichiypi archivokuna: {count}',
  'awr.filesCount': 'Archivokuna: {count}',
  'awr.showInFiles': 'Archivokunapi rikuchiy',
  'awr.kind.image': 'Rikch’ay',
  'awr.kind.text': 'Qillqa',
  'awr.kind.file': 'Archivo',
  'awr.fileOpen': '{name} nisqata kichay',
  'awr.fileLinkOpen': '{text} - {name} willañiqita kichay',
  'awr.fileDownload': '{name} nisqata uraykachiy',
  'awr.fileGone': 'manañam archivokunapichu',
  'awr.fileNoPreview': 'Kay laya archivoqa manam ñawpaq qhawayniyuqchu. Kichanaykipaq uraykachiy.',
  'awr.fileCut': 'Ñawpaq {chars} sananpakunallam rikukun. Puchuqninpaq archivota uraykachiy.',
  'awr.fileShowRest': 'Puchuqninta rikuchiy',
  'awr.fileShowLess': 'Pisillata rikuchiy',
  'awr.fileRendered': 'Allichasqa',
  'awr.fileSource': 'Paqarisqan qillqa',
  'awr.closePreview': 'Ñawpaq qhawayta wichq’ay',
  'awr.fileLines': 'Siq’ikuna: {count}',
  'awr.htmlSourceNote': 'qillqa hina rikuchisqa, manam imapas purichkanchu',
  'awr.htmlFrameTitle': 'Yanapaqpa qillqasqan HTML',
  'awr.htmlSandboxed': 'sapanchasqa',
  'awr.htmlNoNetwork': 'mana llikayuq',
  'awr.htmlScriptsOff': 'scriptkuna wañuchisqa',
  'awr.htmlLinkedFiles': 'tinkisqa archivokunaqa manam cargakunchu: {names}',
  'awr.htmlTooLarge':
    'Kay p’anqaqa ñawpaq qhawanapaq nishu hatunmi. Paqarisqan qillqanmi rikuchikun.',
  'awr.htmlTaller': 'Ñawpaq qhawayta aswan sayayniyuqta ruway',
  'awr.htmlShorter': 'Ñawpaq qhawayta aswan pisi sayayniyuqta ruway',
  'awr.usageMedia': 'Ruwasqa rikch’aykuna: {count}',
  'awr.dictate': 'Rimaspa qillqay',
  'awr.dictateTitle':
    'Rimaspa qillqay: rimay, chaymanta kachanaykipaq ñawpaqta simikunata allichay',
  'awr.stopDictation': 'Rimaspa qillqayta sayachiy',
  'awr.micListening': 'Uyarichkani — tukunaykipaq ñit’iy',
  'awr.listening': 'Uyarichkani… tukunaykipaq micrófonota yapamanta ñit’iy',
  'awr.transcribing': 'Qillqaman tikrachkan…',
  'awr.micDenied':
    'Micrófonoqa kay webpaq hark’asqam. Navegadorpa web configuracionninpi saqiy (direcciónpa ladonpi ícono), chaymanta yapamanta ruray.',
  'awr.micMissing': 'Kay dispositivopi mana micrófono tarikunchu.',
  'awr.micBusy': 'Micrófonotaqa huk aplicación llamk’achichkan.',
  'awr.micUnsupported': 'Kay navegadorqa kay p’anqapi mana uyarinata huñuyta atinchu.',
  'awr.dictationFailed': 'Rimaspa qillqay mana llamk’anchu.',
  'awr.recordVoiceMessage': 'Kunka willakuyta huñuy',
  'awr.voiceMessage': 'Kunka willakuy',
  'awr.recording': 'Huñuchkan {elapsed}',
  'awr.recordingDone': 'Huñusqata yapay',
  'awr.recordingCancel': 'Huñusqata wikch’uy',
  'awr.recordingLimit': 'Huñusqaqa aswan suni kayninman chayaspa sayarqan; yapasqañam.',
  'awr.audioAttachment': 'Kunka willakuy {name}',
  'awr.transcriptOf': '{name}-pa qillqasqan',
  'awr.transcriptNote':
    'Huñusqaykipi ima nisqa, rimay qillqaman modelo uyarisqanman hina. Pantasqayuq kanman.',
  'awr.readAloud': 'Uyariy',
  'awr.readAloudPause': 'Samachiy',
  'awr.readAloudResume': 'Qatipay',
  'awr.readAloudStop': 'Ñawinchayta sayachiy',
  'awr.readAloudLoading': 'Audiota wakichichkan…',
  'awr.readAloudCode': 'Kaypi huk código kachkan; mana ñawinchakunchu.',
  'awr.readAloudFailed': 'Mana kunkawan ñawinchakuyta atikurqanchu.',
}

export default qu
