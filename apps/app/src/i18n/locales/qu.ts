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
  'prov.cloudflareGateway':
    'Qampa Cloudflare AI Gateway: achka quqkunapa modelonkuna huk direccionllapi, rikch’aykunatawan rimaytawan Workers AI nisqamanta.',
  'prov.local':
    'Kikiykipa OpenAI-wan tupaq servidorkunayki - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, huk punku: huk otaq achkakuna, rimanakuypaq, siq’ikunapaq otaq rimaypaq. Sapa kuti mana llaveyuq; kay computadorapi, mana imapas lluqsinchu.',
  'prov.localName': 'Servidorniyki (OpenAI-wan tupaq)',
  'srv.add': 'Servidorta yapay',
  'srv.edit': 'Allichay',
  'srv.editTitle': '{server} allichay',
  'srv.rowBlurb': 'Kikiykipa OpenAI-wan tupaq servidorniyki.',
  'srv.removeConfirm':
    '¿{server} qichuyta munankichu? Direccionnin, llavin, yapasqa umankuna, modelonkunap listan, kikinpa kunkankunapas kay aparatomanta pichasqa kanqa, chaypi ruwasqa kunkakunataq servidorpi pichasqa kanqa API-n atiptinqa.',
  'srv.name': 'Suti',
  'srv.nameHint': 'Imaynatam app kay servidorta sutichan, ahinata “Ollama” otaq “Siq’ikuna”.',
  'srv.nameTaken': 'Huk servidorniykiña kay sutiyuq.',
  'srv.addressHelp':
    'https:// mayqin hostwanpas llamk’an. Ch’uya http:// localhost hinallataq 127.0.0.1-wan llamk’an: kay p’anqa https-wan kichakun, navegadortaq huk http direccionman mañakuyninkunata hark’an (chaqrusqa contenido).',
  'srv.keepSecret':
    'Ch’usaqta saqiy waqaychasqa chaninta hap’inaykipaq. Direccion kaqllam kaptinlla hap’ikun.',
  'srv.headerName': 'Umap sutin',
  'srv.headerValue': 'Chanin',
  'srv.headerAdd': 'Umata yapay',
  'srv.headerRemove': 'Kay umata qichuy',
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
  'key.baseUrlHintApp': 'OpenAI-wan tupaq tiyanan.',
  'key.plainHttp': 'Ch’uya http: llavewan rimanakuywan kay red ninta mana pakasqa rinku.',
  'key.apiKeyOptional': 'API llave (munaspaqa)',
  'key.apiKeyOptionalHint': 'Servidor mañakuptinlla. Kay tiyananmanlla kachakun.',
  'key.window': 'Contexto ventana (token)',
  'key.windowHint':
    'Servidor qallarichisqa ventanata churay (urapi yanapay imaynatam willan). Ch’usaq: servidor willasqan, mana chayqa 4096.',
  'key.tools': 'Llamk’anakunata waqyay',
  'key.toolsHint': 'Mana yachaspaqa, ñawpaqta saqiy: mayqin modelowanpas llamk’an.',
  'key.images': 'Siq’ikuna',
  'key.imageModel': 'Siq’i modelo (munaspaqa)',
  'key.imageModelHint':
    'Servidorniykipi siq’ikunata ruraq modelo (POST /v1/images/generations). Ch’usaq: listanpi chayta sutinpi niq maskakun.',
  'key.imageEdits': 'Qhawanapaq siq’ikuna',
  'key.speechModel': 'Rimay modelo (munaspaqa)',
  'key.speechModelHint':
    'Servidorniyki kunkawan ñawinchanan modelo (POST /v1/audio/speech), ahinataq tts-1-hd. Ch’usaq: listanpi chayta sutinpi niq maskakun.',
  'key.headers': 'Yapasqa umakuna (munaspa)',
  'key.headersHint':
    'Kay servidorpa direccionninmanlla apachisqa - ahinata CF-Access-Client-Id, CF-Access-Client-Secret ima Cloudflare Access qhipanpi kaq punkupaq. Chay hina punkuqa CORS churanakuyninpi kay sitiop qallariynintapas saqinan.',
  'cfg.address': 'Gateway direccionnin',
  'cfg.addressHint':
    'Gatewayniykipa direccionnin kikin dominioykipi, kayhina https://ai.example.com - /compat nisqayuq utaq mana.',
  'cfg.token': 'Gateway token (mana obligasqachu)',
  'cfg.tokenHint':
    'Autenticación mañakuq gatewaypaqlla: AI Gateway → gatewayniyki → Settings → Authenticated Gateway → Create token. cf-aig-authorization hina kachasqa.',
  'cfg.accessId': 'Cloudflare Access: Client ID (mana obligasqachu)',
  'cfg.accessIdHint':
    'Cloudflare Access qhipapi kaq gatewaypaqlla: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (mana obligasqachu)',
  'cfg.accessSecretHint':
    'Huk kutillan rikuchisqa, token ruwasqa kaptin. Access iskaynin k’itikunata hunt’ay, utaq manam mayqintapas.',
  'cfg.imageModel': 'Rikch’ay modelo (mana obligasqachu)',
  'cfg.imageModelHint':
    'Workers AI modelopa IDnin, kayhina @cf/black-forest-labs/flux-1-schnell. Gateway listaqa manam rikch’ay modelota sutichanchu, chaymi wakin riqsisqakuna chaynapas qusqa.',
  'cfg.help':
    'Kikin dominioykipi gatewayta llamk’achiy (AI Gateway → gatewayniyki → Domains), {origin} nisqata saqiq. Navegadorqa manam gateway.ai.cloudflare.com nisqata waqyayta atinchu: manam huk sitiota kutichiyninkunata ñawinchachinchu.',
  'cfg.docs': 'Cloudflare AI Gateway qillqakuna',
  'region.international': 'Hawa suyukuna',
  'region.singapore': 'Hawa suyukuna (Singapur)',
  'region.china': 'China',
  'region.beijing': 'China (Pekín)',
  'opt.toolsPrompted': 'Kamachikuykunawan (mayqin modelopas)',
  'opt.toolsNative': 'Kikin función waqyay',
  'opt.imagesNo': 'Modelokunaqa qillqallata ñawinchan',
  'opt.imagesYes': 'Modelokunaqa siq’ikunatapas ñawinchan',
  'opt.editsNo': 'Willakuymanta sapalla',
  'opt.editsYes': 'Siq’ikunaykimantapas (/v1/images/edits)',
  'local.note':
    'Tiyananta qhawanapaq, aplicaciónqa servidormanta modelokunap listanta mañan. Chaymanta tiyananpas llavepas pakasqa kay navegadorpi waqaychakun.',
  'local.test': 'Tinkiyta pruebay',
  'local.testing': 'Pruebachkan…',
  'local.testOk': 'Servidorqa {url}-pi kutichin. Modelokuna: {count} - {models}',
  'local.testImages': 'Siq’ikunata ruran: {models}',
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
  'err.unauthorized': 'Quqqa llaveta mana chaskinchu ({status}). Llapanta copiasqaykita qhawariy.',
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
  'err.localImageElsewhere':
    'Servidorniyki huk tiyanapi siq’iwan kutichirqan. App-qa siq’ikunata servidor kikinmanta sapalla hap’in.',
  'err.localWindow': 'Contexto ventanaqa tokenkunap yupaynin, 2048-manta hanaqman.',
  'err.localNoModels':
    'Servidorqa kutichin, ichaqa mana ima llamk’achinapaq modelotapas rikuchinchu - nitaq rimanakuypaq, nitaq siq’ikunapaq, nitaq rimaypaq. Ñawpaqta hukta churay (ahinata ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access nisqaqa Client ID chaymanta Client Secret iskaynintam necesitan. Iskayninta hunt’ay utaq iskayninta ch’usaqta saqiy.',
  'err.cfHost':
    'Navegadorqa manam gateway.ai.cloudflare.com nisqata waqyayta atinchu: manam {origin} nisqata kutichiyninkunata ñawinchachinchu (CORS). Kikin dominioykipi gatewayta llamk’achiy (AI Gateway → gatewayniyki → Domains).',
  'err.cfCors':
    '{url} nisqapi gatewayqa kutichirqan, ichaqa kay p’anqata mana chaskirqanchu (CORS). {origin} nisqata saqinan tiyan. Cloudflare Access qhipapi kaptinqa, Client ID, Client Secret ima qhawariy.',
  'err.cfUnreachable':
    '{url} nisqapi manam imapas kutichirqanchu. Gateway direccionninta conexionniykitapas qhawariy.',
  'err.cfRefused':
    'Gatewayqa yaykuyta mana saqirqanchu ({status}). Gateway tokenta, Cloudflare Access Client ID, Client Secret ima qhawariy.',
  'err.cfUrlInvalid':
    'Kayqa manam gatewaypa direccionninchu. Kayhina hukta qillqay: https://ai.example.com.',
  'err.cfModel': 'Rikch’ay modeloqa Workers AI IDmi, kayhina @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Kay umaqa mana apachiy atikunchu: {name}. Navegador saqisqan ch’uya sutita (qillqakuna, yupaykuna, siq’ikuna) huk siq’illapi chaninwan churay.',
  'err.serverSaid': '{server} pantaywan kutichirqan ({status}): «{message}»',
  'err.localRun':
    'Servidorniyki mana kutichirqanchu. Qhaway llamk’achkanraqchu, kay p’anqatapas chaskichkanchu (Churanakuykuna → Quqkuna).',
  'err.run':
    'Kutichiyqa manam tukusqachu. Yapamanta ruway; sapa kuti kaqlla kaptinqa, proveedorta modelonkunatapas qhawariy configuracionpi.',
  'err.runContext':
    'Kay rimanakuyqa nisyu sunilla {model}-paq (ventananqa ~{window} token), ñawpaq partenta pisiyachispapas. Musuq chatta qallariy, utaq aswan hatun ventanayuq modelota akllay.',
  'err.runContextNoSize':
    'Kay rimanakuyqa nisyu sunilla {model} ventananpaq, ñawpaq partenta pisiyachispapas. Musuq chatta qallariy, utaq aswan hatun ventanayuq modelota akllay.',
  'err.runOverhead':
    'Agentepa kamachikuyninkunalla llamk’anankunallapas yaqa {tokens} tokenta munan, {model} ventananman yaykusqanmanta aswan. Aswan hatun ventanayuq modelota akllay, utaq wakin MCP servidorkunata yachaykunatapas wañuchiy.',
  'err.runNoPlan':
    '{model}qa manam agentepa formatonta qatirqanchu: manam agente ñawinchananpaq planta qillqarqanchu. Huktawan ruray, utaq aswan kallpasapa modelota akllay.',
  'err.runCutOff':
    '{model}qa {tokens} tokenpi kuchusqa karqan planninta tukunanmanta ñawpaq. Aswan kallpasapa modelota akllay, utaq aswan hatun ventanayuqta.',
  'err.runCutAssumed':
    '{model} {tokens} tokenpi kuchusqa karqan manaraq planninta tukuchkaspa: {window} token t’uqupa rakin, app yuyasqan {server} mana nisqanrayku. Servidor aswan hatun t’uquwan llamk’achiptin, kay modelopa allin churanakunanpi churay.',
  'err.runNoAnswer':
    '{model}qa manam kutichiyta qillqarqanchu. Huktawan ruray, utaq aswan kallpasapa modelota akllay.',
  'err.toolsRefused':
    '{server}qa {model}-paq llamk’ana waqyakuykunata mana chaskirqanchu. Churanakuykuna → Quqkuna-pi, llamk’ana waqyakuykunata “Kamachikuykunawan”-man churay, utaq huk modelota akllay.',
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
  'tiers.thinkingHint': 'Chatpi akllasqaqa ñawpaqmi.',
  'tiers.thinkingDevice': 'Kay antapi: modelo churan, mana kaypichu.',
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
  'use.title': 'Llamk’achkaq modelokuna',
  'use.lead':
    'Kaypi k’ancharichisqa modelokunallam llamk’an: “Kikinmanta” paykunamanta akllan, paykunallataq aplicacionpi rikhurin. K’ancharichisqa qutuqa servidorpa yapasqan modelokunatapas chaskin.',
  'use.choose': 'Modelokunata akllay',
  'use.needed': {
    one: '{server} {count} modeloyuq. Mayqinta aplicacion llamk’achinanta akllay. Chaykamaqa qampa akllasqayki modelokunallam llamk’an.',
    other:
      '{server} {count} modeloyuq. Mayqinta aplicacion llamk’achinanta akllay. Chaykamaqa qampa akllasqayki modelokunallam llamk’an.',
  },
  'use.noChat':
    '{server} nisqapi llamk’achkaq modelokunamanta mana mayqinpas rimayta atinchu. Mayqin modelokunata aplicacion llamk’achinanta akllay.',
  'use.allUsed': {
    one: '{count} modelo llamk’achkan',
    other: 'Llapan {count} modelo llamk’achkan',
  },
  'use.some': 'Llamk’achkan: {total} nisqamanta {used}',
  'use.all': 'Llapan',
  'use.none': 'Mana mayqinpas',
  'use.group': '{group} qutupa llapan modelonta llamk’achiy',
  'use.model': '{model} modelota llamk’achiy',
  'use.other': 'Mana qutuyuq',
  'use.count': '{total} nisqamanta {used}',
  'use.named': 'Servidorpa churanankunapi churasqa',
  'use.pinned': 'Sapa kuti llamk’achisqa: rikch’aypaq rimaypaqpas',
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
  'chat.voiceMessage': 'Kunka willakuy',
  'chat.notHere':
    'Kay rimanakuyqa manam kay antachapichu kachkan. Rimanakuykunaqa paqarisqan maskanapim waqaychasqa kachkan: huk tinkiqa chaypi chullallam kicharin.',
  'chats.stops': 'Kutichiykunaqa qillqakuchkanraqmi. Kayqa sayachinqa.',
  'chat.emptyLead':
    'Ima simipipas tapuy. Chiqan kutichiykunapaq, yapaykuna, p’unchawkuna utaq huk listata allichay hina, huk huch’uy programata purichiyta atini.',
  'chat.try1': '¿Hayk’a p’unchawtaq watapa tukukunankama puchun?',
  'chat.try2':
    'Kay listata allichay, kutipakuqkunatataq qichuy: pera, manzana, higo, manzana, kiwi, pera',
  'chat.try3': 'Huk invitacionta sumaqllata mana nispa qillqayta yanapaway',
  'chat.orchestrate': 'Huk llamk’ayta agentekunap grafonwan ruway',
  'chat.orchestrateHint': 'Agentekunap grafonpaq llamk’ayta willay.',
  'chat.orchestrateExample':
    'Kimsa programación simikunata backendpaq tupachiy:\n1. Aswan riqsisqa simikunamanta willakuykunata huñuy\n2. Kimsa aswan allinkunata akllay, kuskataq huk simita chaninchanapaq kamachikunata akllay\n3. Akllasqa simikunata kuska chaninchay\n4. Chaninchaykunata críticokunawan qhawachiy\n5. Lluqsisqanta sumaq HTML tablapi huñuy',
  'chat.settings': 'Kamachinakuna',
  'chat.provider': 'Quq',
  'chat.auto': 'Kikillanmanta',
  'chat.autoAcross': 'Kikillanmanta tukuy quqkunapi',
  'chat.autoAcrossShort': 'Kikillanmanta · tukuy',
  'chat.thinkingFallback': 'Ñawpaqmanta ({level} mana kay modelokunapaq kanchu)',
  'chat.fitDone':
    '{model}-man tikrasqa (ventana ~{window} token): ñawpaq rimanakuytaqa {by} pisiyachirqan yaykunanpaq.',
  'chat.fitTooLong':
    '{model}-man tikrasqa (ventana ~{window} token): {by} pisiyachiptinpas, kay rimanakuyqa nisyu sunillam paypaq. Musuq chatta qallariy, utaq aswan hatun ventanayuq modelota akllay.',
  'chat.fitNone':
    'Kay rimanakuyqa nisyu sunillam {model}-paq (ventana ~{window} token), manataq ni mayqin tinkisqa modelopas pisiyachiyta atirqanchu. Musuq chatta qallariy, utaq aswan hatun ventanayuq modelota akllay.',
  'chat.runWindow': 't’uqu ~{tokens}',
  'chat.runWindowCompacted': 't’uqu ~{tokens} · huñusqa',
  'chat.fitOverhead':
    '{model} ventanan (~{window} token) asistentepa kamachiyninkunallapaq, llamk’anankunallapaqpas nisyu huch’uy (yaqa {tokens} token). Aswan hatun ventanayuq modelota akllay.',
  'chat.fitOverheadDevice':
    '{model} ventanan (~{window} token) kay aparatopi asistentepa kamachiyninkunapaq, llamk’anankunapaqpas nisyu huch’uy (yaqa {tokens} token). Aswan hatun ventanayuq modelota akllay.',
  'chat.noFileWritten': 'Kay kutichiypi mana ima willañiqipas qillqasqachu karqan.',
  'chat.tooSmall': 'nisyu huch’uy kay chatpaq',
  'chat.noToolCalls': 'llamk’anakuna kamachikuykunawan',
  'models.showAll': 'Llapan modelokunata rikuchiy',
  'models.hideUnfit': 'Pakay agenteta mana purichiyta atiq modelokunata',
  'models.hiddenNote':
    'Pakasqa modelokuna agenteta mana purichiyta atiqkuna: {count}. Kichay imaraykuchus rikunaykipaq; hukta akllayta atinkiraqmi.',
  'models.whyNotChat': 'manam chat modelochu',
  'models.whyNoTools': 'mana llamk’ana waqyakuyniyuq',
  'models.whyTooSmall': 'nisyu huch’uy agentepaq',
  'picker.title': 'Huk modelota akllay',
  'picker.open': 'Llapan modelokunapi maskay…',
  'picker.search': 'Modelokunata maskay',
  'picker.pinned': 'Takyasqa',
  'picker.recent': 'Qayna',
  'picker.pin': '{model} takyachiy',
  'picker.unpin': '{model} paskay',
  'picker.none': 'Manam ni mayqin modelopas “{query}”-wan tupanchu.',
  'picker.tools': 'llamk’anakuna',
  'picker.vision': 'siq’ikuna',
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
  'img.leadOff':
    'Yanapaqqa rikch’aykunata ruwayta atin tinkisqa quqpa rikch’ay modelonwan (sapa rikch’aymi llaveykiwan pagakun), servidorniykiwan utaq kay aparatopi.',
  'img.leadServer':
    'Yanapaqqa rikch’aykunata ruwan servidorniykipa {server} rikch’ay modelonwan. Chaypi llamk’an: mana mayqin quqpas llaveykiman cobranchu.',
  'img.leadGateway':
    'Yanapaqqa rikch’aykunata Workers AI rikch’ay modelonwan Cloudflare AI Gatewayniykinta ruwan. Cloudflareqa cuentaykimanmi cobran.',
  'img.leadDevice':
    'Yanapaqqa rikch’aykunata ruwan {model}-wan kay aparatopi. Kaypi llamk’an: mana qullqiyuq, modelo uraykachisqa kaptinqa mana internetwanpas.',
  'img.off': 'Wañuchisqa',
  'img.model': 'Rikch’ay modelo',
  'img.auto': 'Kikinmanta: {model}',
  'img.none':
    'Tinkisqa quqkunamanta manam mayqinpas kaypi rikch’aykunata ruwayta atinchu. Google AI, OpenAI, OpenRouter, Cloudflare AI Gateway atinku.',
  'img.noModel': 'Kay {provider} llaveqa manam ima rikch’ay modeloyuqchu.',
  'img.pictures': 'Huk rikch’ayta mañakuptiy',
  'img.picturesAsk': 'Tapuway',
  'img.picturesGenerate': 'Sapa kuti ruway',
  'img.picturesDraw': 'Sapa kuti siqiy',
  'img.picturesNote':
    '«Tapuway»: sapa chatpi huk kutilla, yanapaqqa tapun rikch’ayta ruwananta (kay llavepa rikch’ay cuotantam utilizan) utaq SVG hina siqinanta.',
  'img.picturesNoteServer':
    '«Tapuway»: sapa chatpi huk kutilla, yanapaqqa tapun rikch’ayta ruwananta (servidorniykim ruwan) utaq SVG hina siqinanta.',
  'img.picturesNoteGateway':
    'Tapuway: sapa rimaypi huk kutita yanapaqqa tapun rikch’ayta ruwanmanchu (gatewayniyki ruwan, Cloudflare cobran) icha SVG hina siq’inmanchu.',
  'img.picturesNoteDevice':
    '«Tapuway»: sapa chatpi huk kutilla, yanapaqqa tapun rikch’ayta ruwananta (kay aparatopi ruwakun, mana qullqiyuq) utaq SVG hina siqinanta.',
  'img.deviceNote':
    'Rikch’aykunataqa {model} kay antaypi ruwan: willakuyqa mana maymanpas kachakunchu, mana qullqiyuqchu. Huk rikch’ayqa 384 × 384 píxelniyuq, wakin minutokunatam unan; chatmi rikuchin hayk’akama chayasqanta, «Sayachiy» nisqawan.',
  'img.deviceNoteCpu':
    'Rikch’aykunataqa {model} kay antaypi ruwan: willakuyqa mana maymanpas kachakunchu, mana qullqiyuqchu. Huk rikch’ayqa 512 × 512 píxelniyuq, wakin minutokunatam unan; chatmi rikuchin hayk’akama chayasqanta, «Sayachiy» nisqawan.',
  'img.deviceNote512':
    'Rikch’aykunataqa {model} kay antaypi ruwan: willakuyqa mana maymanpas kachakunchu, mana qullqiyuqchu. Huk rikch’ayqa 512 × 512 píxelniyuq, wakin minutokunatam unan; chatmi rikuchin hayk’akama chayasqanta, «Sayachiy» nisqawan.',
  'img.deviceNote1024':
    'Rikch’aykunataqa {model} kay antaypi ruwan: willakuyqa mana maymanpas kachakunchu, mana qullqiyuqchu. Huk rikch’ayqa 1024 × 1024 píxelniyuq, wakin minutokunatam unan; chatmi rikuchin hayk’akama chayasqanta, «Sayachiy» nisqawan.',
  'img.deviceOffer':
    'Rikch’aykunataqa kay antaypipas ruwakunmanmi, mana proveedorwan, mana imatapas kachaspa: uraypi {model} ({size}) uraykachiy, chaymanta hawapi «{option}» akllay. Gráfico chippi llamk’an, sapa rikch’aypaq wakin minutokunata unan.',
  'img.deviceModel': 'Kay antaypi modelo',
  'img.deviceOfferCpu':
    'Rikch’aykunataqa kay antaypipas ruwakunmanmi, mana proveedorwan, mana imatapas kachaspa: uraypi {model} ({size}) uraykachiy, chaymanta hawapi «{option}» akllay. Procesadorpi llamk’an, sapa rikch’aypaq wakin minutokunata unan.',
  'img.deviceAbsent':
    'Rikch’aykuna kay antaypi ruwakunanmi, ichaqa {model} mana kaypichu - qullusqa, navegador pichasqa, utaq huk antaymi. Uraypi uraykachiy utaq huk proveedorta akllay: chaykama mana rikch’aykuna ruwakunchu.',
  'img.deviceMaking': 'Kay antaypi rikch’ayta ruwachkan: {percent}%',
  'img.deviceLoading': '{model} kay antaypi apakuchkan…',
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
    'Mana mayqin proveedorniykipas kaypi rimayta qillqaman tikranchu (Google, OpenAI, OpenRouter, Cloudflare AI Gateway ima tikran).',
  'voice.sttModel': 'Rimay qillqaman modelo',
  'voice.sttSound':
    'Kunkaqa {provider}-man llavekiwan rin, micrófonota llamk’achiptiyki utaq grabacionta k’askachiptiyki chayllam. Micrófono uyarisqanqa kay dispositivopi mana waqaychakunchu.',
  'voice.sttCostOpenai': 'OpenAI sapa minuto audiomanta cobran: yaqa $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google audiota modelopa yaykuq tokenninkunahina cobran (yaqa 25 sapa segundo); mana qullqiyuq llaveqa sapa p’unchaw limiteyuq.',
  'voice.sttCostOpenrouter':
    'Kay dispositivopi grabacionqa WAV archivoman tikrakun; OpenRouterqa akllasqayki modelopa proveedorninman apachin, paymanmi mañakun rimasqallata qillqanampaq. Chay modelopa audio yaykuyninhina cobrakun, OpenRouter paypaq nisqan chaninkunawan.',
  'voice.dictation': 'Rimaspa qillqay: willakuy ukupi micrófono',
  'voice.engine': 'Pi riqsin',
  'voice.engineProvider': '{provider}, llavekiwan',
  'voice.engineGateway': 'Cloudflare AI Gatewayniyki',
  'voice.engineBrowser': 'Navegadorpa kikin rimay servicion',
  'voice.engineBrowserNote':
    'Navegadorpa servicionwanqa kunkaykiqa ruraqninmanmi rin — Chrome-pi Google, Safari-pi Apple —, mana tinkichisqayki proveedormanchu.',
  'voice.readTitle': 'Kunkawan ñawinchay',
  'voice.read': 'Sapa kutichiypi Uyariy botón',
  'voice.readBy': 'Pi ñawinchan',
  'voice.readDevice': 'Kay dispositivopa kunkankuna (mana qullqiyuq)',
  'voice.readDeviceNote':
    'Navegadorpa kunkankunamanta astawanqa kay dispositivopim kachkan, mana internetwanpas llamk’an; internetpi kunkaqa (marcasqa) qillqata navegador ruraqman kachan.',
  'voice.online': 'internetpi',
  'voice.readProvider': '{provider}-pa kunkan',
  'voice.readClone': 'Kunkaykiqa kay antaypi',
  'voice.readModel': 'Huk kunka modelo kay antawapi',
  'voice.cloneNote':
    '{voice} kay antaypi inglés simipi ñawinchan: mana imapas kachakunchu. Huk simikunataqa uraypi antaypa kunkan ñawinchan. Ñawpaq rakiqa unanmi.',
  'voice.modelNote':
    '{model} kay antawapi akllasqa kunkawan ñawin: manam imapas kachakunchu, mana qullqiyuqmi. Mana kapuq simitaqa antawapa kunkan uraypi ñawin. Ñawpaq rakiqa unayllatam.',
  'voice.cloneOther':
    'Kunkaykiqa kay antaypi inglés simipi rimallanmi: kaytaqa antaypa kunkanmi ñawinchan.',
  'voice.modelOther': '{model} manam kay simipi rimanchu: antawapa kunkanmi ñawirqa.',
  'voice.readSends':
    'Kutichiypa qillqanqa {provider}-man llavekiwan rin, Uyariyta ñit’iptiyki sapa kuti.',
  'voice.readSendsServer':
    'Kutichiypa qillqanqa servidorniykiman {provider} rin, Uyariyta ñit’iptiyki sapa kuti.',
  'voice.readSendsGateway':
    'Kutichiypa qillqanqa Cloudflare AI Gatewayniykinta rin, Uyariyta ñit’iptiyki sapa kuti.',
  'voice.sttSoundGateway':
    'Kunkaqa Cloudflare AI Gatewayniykinta rin, micrófonota llamk’achiptiyki utaq grabacionta k’askachiptiyki chayllam. Micrófono uyarisqanqa kay dispositivopi mana waqaychakunchu.',
  'voice.sttCostCloudflare':
    'Workers AI nisqaqa audiopa sapa minutonmanta cobran: yaqa $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI nisqaqa ñawinchasqa qillqamanta cobran: $0.015 (aura-1) utaq $0.030 (aura-2) sapa waranqa sananchamanta.',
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
  'voice.ttsCostLocal': 'Mana qullqiyuq: servidorniyki kikin ñawinchan.',
  'voice.readFallback':
    'Servidorniyki mana kutichirqanchu, chayrayku kay kutichiyqa kay aparatoq kunkanwan ñawinchakun.',
  'voice.readReplaced':
    '{provider} kunan mana kunkayuqchu, chayrayku kay kutichiyqa huk kunkawan ñawinchakun.',
  'voice.readFailed': 'Kunkawan ñawinchay mana llamk’anchu: {reason}',
  'voice.notTranscript':
    'Modeloqa manam rimasqapa qillqasqanwan kutichirqanchu: Kamachinakuna → Kunka nisqapi huk rimaymanta qillqaman modelota akllay.',
  'voice.unreadable': 'Kay navegadorqa manam grabacionta ñawinchayta atirqanchu.',
  'voice.tooLong': 'Grabacionqa 5 minutomanta aswan unaymi.',
  'voice.pendingStt':
    'Rimaymanta qillqaman {model} nisqawan churasqa, kay antachapitaq manaraq kanchu: dictado, «Kuti kutimanta» nisqapas wisq’asqa kanku uraykachinaykikama.',
  'voice.pendingRead':
    'Kunkawan ñawinchayqa {model} nisqawan churasqa, kay antachapitaq manaraq kanchu: uraykachinaykikama antachaq kunkankuna ñawinchanqa.',
  'voice.pendingSetup':
    "{model}, Allichanakuna → Kunka nisqapi akllasqa, manam kay antachapi llamk'ayta atinchu: chaypi huk modelota akllay.",
  'voice.pendingAction': 'Kunka allichanakuna',
  'talk.title': 'Rimanakuy',
  'talk.lead':
    'Makiyki mana llamk’achispa rimay: yanapaqqa uyarin, hatunta kutichin, hukmanta uyarin. Rimasqaqa chatpi qillqa hina qhiparin. Rimay kunkaqa mana waqaychakunchu.',
  'talk.on': 'Kunkawan rimanakuy',
  'talk.way': 'Imayna rimanaykipaq',
  'talk.wayLive': 'Google AI kachaq',
  'talk.wayChain': 'Rimayta riqsiy hinaspa hatunta ñawinchay',
  'talk.price': 'Sapa minutopaq yaqa {price}',
  'talk.priceUnder': 'Sapa minutopaq {price}manta pisi',
  'talk.soundLive': 'Kunkaqa llaveykiwan Google AI-man rin, Google-taq hatunta kutichin.',
  'talk.soundSent': 'Kunkaqa llaveykiwan {provider}-man apachikun qillqaman tikrachinapaq.',
  'talk.soundServer': 'Kunkaqa servidorniykiman, {provider}, apachikun qillqaman tikrachinapaq.',
  'talk.soundGateway': 'Kunkaqa Cloudflare AI Gatewayniykinta pasan qillqaman tikrachinapaq.',
  'talk.soundHere': 'Rimayqa kay dispositivopi riqsisqa, kunkanqa manam maymanpas apachisqachu.',
  'talk.readBy': '{provider} kutichiykunata hatunta ñawinchan, qillqantapas chaskin.',
  'talk.readBrowser': 'Navegadorniykipa kunkankuna kutichiykunata ñawinchanku.',
  'talk.readHere': 'Kay dispositivopi kunka modelo kutichiykunata ñawinchan.',
  'talk.none':
    'Kaypi rimanaykipaq, Google AI-ta utaq rimayta riqsiq quqta tinkichiy, utaq rimay modelota urayachiy.',
  'talk.name': 'Yanapaqpa sutin',
  'talk.nameHint': 'Chay sutiwan waqyayta atinki. Ch’usaq: mana sutiyuq.',
  'talk.silence': 'Upallay qhipata tukuchiy',
  'talk.max': 'Aswan hatun rimanakuy',
  'talk.minutes': '{count} min',
  'talk.strict': 'Rimasqa “arí” nisqaqa yupaytapas munan',
  'talk.strictHint':
    'Rimanakuypi “arí” nispa uyarisqayki yupayta niy; Kuti kutimanta nisqapi butunllam saqillan.',
  'talk.needsPress': 'Kaytaqa butunllam saqillan: rimasqa “arí” nisqaqa manan aypanchu.',
  'talk.bargeIn': 'Ñawinchayta kunkawan sayachiy',
  'talk.bargeInOff': 'Wañuchisqa',
  'talk.bargeInOffHint':
    'Kutichiy ñawinchakuchkaptin micrófono wisq’asqa. “Sayachiy” ñit’ina ñawinchayta tukuchin.',
  'talk.bargeInAuto': 'Yachaysapa',
  'talk.bargeInAutoHint':
    'Ñawinchayta sayachinaykipaq huk iskay segundo rimayraq, app uyarichkaptintaq rimay: ñawinchay hawanpi nisqayki manan apachikunchu. Huk pisi simillaqa manachá aypanmanchu, parlantemanta aslla sinchi kunkataq manachá sayachinmanpaschu. Wakin kunkakunawan, kay aparatoq kunkanhina, mana atinchu kunkaykita ñawinchaymanta riqsiyta: chaypacha micrófono wisq’asqa qhipan. Ñawinchaypa qapariynin ancha qhipaman kutimuptin, achka Bluetooth parlantekunapi hina, kunkaykiqa mana sayachinchu: sayachina botonta llamk’achiy.',
  'talk.bargeInAlways': 'Sapa kuti',
  'talk.bargeInAlwaysHint': 'Audífonowan. Parlantepiqa yanapaq kikinta uyarin.',
  'talk.tasks': 'Achka ruwaykuna kuska',
  'talk.tasksHint':
    '3 ruwaykama qhipapi llamkʼan rimanaykikama. Sapa huk tapun manaraq imatapas tikrachkaptin; imaynataq purichkan tapuyta otaq sayachiyta atinki. Wañusqa: hukmanta huk.',
  'talk.tasksHintOne':
    'Ruwaykunaqa qhipapi llamkʼanku rimanaykikama, hukmanta huk: wakinqa turnonta suyanku. Sapa huk tapun manaraq imatapas tikrachkaptin; imaynataq purichkan tapuyta otaq sayachiyta atinki.',
  'talk.taskTokens': 'Ruwaykunapa token qullqin',
  'talk.taskTokensHint':
    'Huk rimanakuypa tukuy ruwayninkunapaq kuska. Tukukuptinqa tapusunki qatinachu manachu.',
  'talk.tokens': '{tokens} token',
  'talk.tokensNone': 'Mana saywayuq',
  'talk.autopilot': 'Rimanakuypi piloto automático',
  'talk.autopilotHint':
    'Ruwaykunaqa mana tapuspa purin, mana kutichiy atiqkunapas. Huk kutilla yuyampay rikurin.',
  'talk.consentTitle': '{provider}-man kunkata apachisunchu?',
  'talk.consentKept': 'Kunkaqa mana waqaychakunchu. Nisqaqa chatpa sapa kuti willakuynin tukun.',
  'talk.consentAllow': 'Saqilly hinaspa qallariy',
  'talk.autoTitle': 'Piloto automático nisqapi purichkan',
  'talk.autoSoon': 'Willasqa qhipata ruwakunqa mana rimaptiyki. Sayachinapaq “{stop}” niy.',
  'talk.autoIn': '{seconds} s qhipata ruwakunqa mana rimaptiyki. Sayachinapaq “{stop}” niy.',
  'talk.stop': 'Sayay',
  'talk.errorKey':
    '{provider} llaveqa mana kanchu utaq mana chaskisqachu. “Quqkuna” nisqapi qhaway.',
  'talk.errorOffline': 'Manam internetniyki kanchu. Rimanakuyqa tinkiyta munan.',
  'talk.errorStart': 'Rimanakuyqa manam qallariyta atirqanchu.',
  'talk.modes':
    'Sapa kunka modoqa willakuy cajap uranpi kaq kikin botonwan kicharikun. Kaypin rikukun imawan llamk’asqanta.',
  'talk.change': 'Tikray',
  'set.title': 'Kamachinakuna',
  'set.back': 'Chatman kutiy',
  'set.closeConfirm': '¿Mana waqaychaspa wichqankichu? Formulariopi qillqasqayki chinkanqa.',
  'set.language': 'Simi',
  'set.languageAuto': 'Kikinmanta: {language}',
  'set.appearance': 'Rikchay',
  'set.appearanceStandard': 'Sapsi',
  'set.appearanceGlass': 'Qispi',
  'set.appearancePaper': 'Raphi',
  'set.appearanceContrast': 'Hatun chiqanchay',
  'set.appearanceNote':
    "Qispiqa kikinmanta hunt'asqa kapun, aparatoyki pisi qispiyta utaq aswan chiqanchayta mañakuptin.",
  'set.providers': 'Quqkuna',
  'set.operator': 'Chatpi kutichin',
  'set.useForChat': 'Chatpi llamk’achiy',
  'set.connected': 'Tinkisqa',
  'set.connect': 'Tinkiy',
  'set.recheck': 'Llaveta qhawariy',
  'set.replaceKey': 'Llaveta tikray',
  'set.keyOk': 'Llaveqa llamk’an.',
  'set.remove': 'Llaveta qichuy',
  'set.removeConfirm': '¿{provider} llaveta kay aparatomanta qichunki?',
  'set.models': 'Modelokuna',
  'set.subagents': 'Yanapaq agentekuna',
  'set.subagentsLead':
    'Yanapaqqa huk llamkaypa partenkunapaq yanapaqkunata qallarichinman. Kikin modelokunapi llamkanku, kay rimanakuypa qullqinta tukunku, hinallataq manaraq imatapas tikrachispa tapunku, yanapaq hina.',
  'set.tools': 'Llamk’anakuna',
  'set.toolsLead': 'Yanapaqpa kikinmanta ruwasqankuna. Wañuchisqaykitaqa manam chaskinqachu.',
  'set.runJs': 'JavaScript purichiy',
  'set.runJsLead': 'Chiqan yupaykuna, punchawkuna, willakuy t’aqwiy. Internetman mana yaykuspa.',
  'set.runSql': 'SQL tablakuna',
  'set.runSqlLead':
    'Yuyarinapi willay wasi yupaykunapaq, huñuypaq, churapaypaq. Huk llamkay chayllam kawsan.',
  'set.workspace': 'Archivokuna',
  'set.workspaceLead':
    'Yanapaqqa archivoykikunata ñawinchan, musuqkunatataq waqaychan. Kay ekipollapim kanku. Wañuchiyqa manam imatapas pichanchu.',
  'set.webFetch': 'Internet p’anqakuna ñawinchay',
  'set.webFetchLead': 'Yanapaqqa p’anqakunata kichaspa ñawinchan.',
  'set.hosts': 'Sitio tiyasqan',
  'set.hostsNote':
    '{wildcard} subdominiokunatapas hap’in. Navegadormantaqa chayta saqiq sitiokunallatam ñawinchay atikun.',
  'set.hostsNoteAccess':
    '{wildcard} subdominiokunatapas hap’in. Chayta saqiq sitiokunallatam, utaq extensionta saqisqaykitam ñawinchay atikun.',
  'set.hostsSecret': 'Kayqa contraseña utaq llave hinam.',
  'set.onlyAllowed': 'Saqisqallakuna',
  'set.anySite': 'Mayqinpas',
  'set.anySiteWarn':
    'Chaypiqa yanapaqqa mayqin publico sitiotapas ñawinchayta atin, p’anqapitaq payta pusanapaq qillqasqa kanman.',
  'set.hostBad': 'Sitio tiyasqanta qillqay, kayhina en.wikipedia.org.',
  'set.hostDuplicate': '{host} listapiñam kachkan.',
  'set.hostsFull': 'Listaqa hunt’asqam. Huk sitiota hurquy hukta yapanaykipaq.',
  'set.hostLast':
    'Qhipa sitioqa listapim qhipan. Mana sitiokunata ñawinchananpaq, ñawinchayta wañuchiy.',
  'set.hostsAsk': 'Listapi mana kaq sitio necesitakuqtinqa, yanapaqqa rimanakuypi tapunqa.',
  'set.siteFromChat': 'rimanakuymanta yapasqa',
  'set.keyAdd': 'Huk clave yapay',
  'set.keyAddSite': 'Clavewan sitiota yapay',
  'set.keySites': 'Clavewan sitiokuna',
  'set.keyHeaders': 'Clave yapasqa: {names}',
  'set.keyMissing': 'Clave faltan',
  'set.keyWrites': 'Willakuykunata tikrayta atin',
  'set.keyListed': 'Sitioqa kikillanmanta rikhurinqa saqillasqa listapi.',
  'set.keyHow': 'Imaynata apachiy',
  'set.keyBearer': 'Bearer token',
  'set.keyCustom': 'Kikiyki cabecera',
  'set.keyToken': 'Token',
  'set.keySaved': 'Waqaychasqa',
  'set.keyReplace': 'Huchantinpaq, musuqta qillqay.',
  'set.keyPrivate': 'Yanapaqqa manan clave rikunchu. {host} nisqallamanmi apachisqa.',
  'set.keyPrivateSite': 'Yanapaqqa manan clave rikunchu. Kay sitiollamanmi apachisqa.',
  'set.keyCors': 'Kaypiqa navegadormanta mañakuykunata chaskiq serviciokunallan llamk’an.',
  'set.keyCorsAccess':
    'Navegadormanta mañakuykunata mana chaskiq servicio kaptinqa, sitionta huk pestañapi kichay, chaypitaq extensionta saqiy.',
  'set.keyMoreHeader': 'Huk cabecerata yapay',
  'set.keyRemoveHeader': 'Cabecerata qichuy',
  'set.keyWrite': 'Willakuy tikrayta saqillay',
  'set.keyWriteNote':
    'Mana chayqa yanapaqqa ñawinchallanman. Tikraykunaqa rimanakuypa sapa kuti kamachinwanmi takyachisqa.',
  'set.keyDeleteSite': 'Sitiota pichay',
  'set.keyDelete': 'Clavetan pichay',
  'set.keyDeleteAsk': '{host} pichanapaqchu? Clavenpas pichakunqa.',
  'set.keyDeleteLast':
    '{host} huklla saqillasqa sitiomi, chayrayku listapi qhipan. Clavellan pichakun.',
  'set.keyBadHost': 'Huk chiqaq tiyayllata qillqay, ahinataq api.example.com, mana *-niyuq.',
  'set.keyHasOne': '{host} ñam clavetayuq.',
  'set.keyTooMany': '{max} sitiollam clavetayuq kanman.',
  'set.keyNoToken': 'Tokenta qillqay.',
  'set.keyNoName': 'Cabecerapa sutinta qillqay.',
  'set.keyBadName': '{name} manan cabecerapa sutinchu.',
  'set.keyRefusedName': 'Navegadorqa manan {name} churayta saqinchu.',
  'set.keyTwice': '{name} iskay kuti qillqasqa.',
  'set.keyNoValue': 'Cabecerapa valornintan qillqay.',
  'set.keyBadValue': 'Valorqa huk línea latín qillqakuna, yupaykuna, unanchakunam.',
  'set.keyManyHeaders': 'Huk sitiopaq {max} cabecerakama.',
  'set.keyNotSaved': 'Manan clave waqaychayta atisqachu.',
  'chat.siteBlocked':
    '{host} manan navegadorman kutichirqanchu. Kaypiqa navegadormanta mañakuykunata chaskiq serviciokunallan llamk’an; sitio mana llamk’anmanpas.',
  'chat.siteBlockedAccess':
    '{host} manan kutichirqanchu. Navegadormanta mañakuykunata mana chaskiqtin, huk pestañapi kichay, chaypitaq extensionta saqiy; sitio mana llamk’anmanpas.',
  'chat.siteBlockedWrite':
    'Tikrayqa ichapas ruwasqaña: manaraq huktawan ruwachkaspa sitiopi qhaway.',
  'set.siteListFull':
    'Sitiokunap listanqa hunt’asqam, chayrayku {host} mana waqaychasqachu. Kunanpaqqa yanapaqqa ñawinchayta atin, qhipamanñataq hukmanta tapunqa.',
  'set.siteNotSaved':
    '{host} sitiokunap listanman mana yapayta atikurqanchu. Kunanpaqqa yanapaqqa ñawinchayta atin, qhipamanñataq hukmanta tapunqa.',
  'set.ask': 'Qampaq tapukuykuna',
  'set.askLead': 'Yanapaqqa imapas pisiptin tapusunkiman.',
  'set.approvals': 'Ari niykuna',
  'set.approvalsLead': 'Hayk’aq ruwanapaq manaraq tapunqa. Chayllataq rimanakuypipas tikrakun.',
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
  'set.deleteHeld':
    'Manaraqmi tukuyta pichanraqchu: datosniykikuna llamk’achkanraqmi. Aplicacionpa huk pestañankunata, ventanankunatapas wisqay, pichayqa kikinmanta tukukunqa.',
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
  'bk.part.settingsOver': 'Kamachinakuna (copiapi kaqkuna qampaqta rantinqa)',
  'bk.part.models': 'Akllasqa modelokuna: {count}',
  'bk.part.skills': 'Yachaykuna: {count}',
  'bk.part.mcp': 'MCP servidorkuna: {count}',
  'bk.part.memory': 'Willakuykuna: {count}',
  'bk.part.lessons': 'Yachachikuykuna: {count}',
  'bk.part.bad': 'Kay partenqa mana qhawarisqakunata atiparqanchu, hawapi qhepan.',
  'bk.replaceSkills': 'Kaq sutiyuq yachayniykunata rantiy: {names}',
  'bk.fl.lead': 'Flutter aplicacionmi ruwarqa. Kay aplicacionpa mana kapuqninqa hawapi qhepan:',
  'bk.fl.chatSource':
    'Servidorpi agentewan rimanakuykuna, sapalla rimanakuy hina kutimunku: {count}',
  'bk.fl.skillBuiltin': 'Kaypi ukhupi kaq yachaypa sutinwan yachaykuna: {count}',
  'bk.fl.sse': "MCP servidorkuna mawk'a HTTP+SSE protocolowan: {count}",
  'bk.fl.deviceChat': 'Chay aparatopi rimanakuy modelo: kaypi huqta uraykachiy.',
  'bk.fl.backend': 'Agentepa servidornin: kaypiqa mana quqchu.',
  'bk.fl.look': 'Rikchaynin: kay aplicacionqa kikinpa rikchayninta waqaychan.',
  'bk.fl.server': 'Servidorniykipa direccionninqa llavekunallawan kutimun.',
  'bk.fl.gateway': 'Gateway direccionninqa llavekunallawan kutimun.',
  'bk.fl.settings':
    'Flutter aplicacionpa kikin interruptorninkuna, contexto ventanan hinaspa sapa paso muyuykuna, chay aparatopa kunkan, makiwan qillqasqa modelokuna.',
  'bk.fl.keysLeft': 'Kaypi mana quqniyuq llavekuna, hawapi qhepan: {count}',
  'bk.unread': 'Hawapi qhepan, kutichiy mana chaskiyta atisqanrayku: {count}',
  'bk.leftOut':
    'Willayniqpi mana kanchu, kutichiy mana chaskinmanchu karqan chayrayku ({count}): {names}',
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
  'own.title': 'Kikiykiq kunkayki',
  'own.lead':
    'Kutichiykunaqa kikiykiq kunkaykiwan ñawinchakunman: servidorniyki ({server}) huk pisi grabacionniykimanta ruran, utaq kapuqña kunkata llamk’achin. Grabacionqa chay servidorman sapalla rin, {url}-man, manataq maymanpas.',
  'own.needServer':
    'Ñawpaqta “{server}” tinkiy (Kamachinakuna → Quqkuna) kikiykiq kunkaykita yapanaykipaq.',
  'own.how': 'Imaynata',
  'own.howVllm': 'Grabacionmanta ruway (vLLM-Omni)',
  'own.howChatterbox': 'Grabacionmanta ruway (Chatterbox TTS API)',
  'own.howNamed': 'Servidorniypi kapuqña kunka',
  'own.name': 'Kunkaq sutin',
  'own.nameHint':
    'Qillqakuna, yupaykuna, ch’usaqkuna, tiqsikuna, siqikuna utaq uraysiqikuna; 40 kama.',
  'own.errTaken': 'Kay sutiyuq kunkayki kapunña.',
  'own.consent': 'Kikiykiq kunkaykillata llamk’achiy, utaq copianaykipaq saqisuqniykiq kunkanta.',
  'own.chatHint':
    'Utaq chatpi: audio willañiqita yapay, hinaspa mañakuy “kaymanta kunkayta ruway”.',
  'own.madeRecord': '{name} kunka grabacionniykimanta {server}-pi ruwasqa.',
  'own.record': 'Grabay',
  'own.stop': 'Sayachiy',
  'own.pick': 'Audio willañiqita akllay',
  'own.clipHint': '{seconds} segundo kama, ch’in kaqpi; 10 MB kama.',
  'own.clipReady': 'Grabacion listoña ({size}). Kunkata ruwaptiykilla kachakun.',
  'own.keep': 'Grabacionta kay aparatopi waqaychay',
  'own.keepHint':
    'Wañuchisqa: kunka ruwasqa kaptin grabacion chinkan. Hap’ichisqa: kay navegadorllapi waqaychakun (manapuni copia de seguridadpi) kunkawan kuska qullusqa.',
  'own.create': 'Kunkata ruway',
  'own.add': 'Kunkata yapay',
  'own.created': '{name} kunka listoña. Hawapi Kunka nisqapi akllay.',
  'own.createdNotKept':
    '{name} kunka listoña, ichaqa kay navegador mana grabacionta waqaychayta atirqanchu.',
  'own.failed': 'Kunka mana ruwakurqanchu. {reason}',
  'own.errName':
    'Kunkaman suti quy: qillqakuna, yupaykuna, ch’usaqkuna, tiqsikuna, siqikuna utaq uraysiqikuna, 40 kama.',
  'own.errClip': 'Huk pedazota grabay utaq 10 MB kama audio willañiqita akllay.',
  'own.micRefused': 'Micrófono mana saqisqachu karqan.',
  'own.cloned': '{name} (copiasqa)',
  'own.onServer': '{name} (servidorniykipi)',
  'own.kept': 'grabacion kaypi waqaychasqa',
  'own.deleteAsk':
    '¿{name} qulluy? Grabacion kaypi qullukun, servidorniykitaq kunkata qullunanpaq mañakun.',
  'own.deleted': '{name} qullusqa, kaypi servidorniykipipas.',
  'own.deletedNamed': '{name} kay listamanta urquchisqa; kunka servidorniykipi qhepakun.',
  'own.deleteUnreached':
    '{name} kaypi qullusqa, ichaqa servidorniyki mana kutichirqanchu: kunka chaypi kachkanmanraq.',
  'dv.title': 'Kunkaykiqa kay antaypi',
  'dv.lead':
    'Wakin segundo takiykimanta huk kunkata ruway, kutichiykunatataq chaywan uyariy - kaypi ruwakun, gráfico chippi, Chatterboxwan. Takiqa kay antaypi qhepan, manataq maymanpas kachakunchu. Inglés simillapi.',
  'dv.leadMany':
    'Wakin segundo takiykimanta huk kunkata ruway, kutichiykunatataq chaywan uyariy - kaypi ruwakun, gráfico chippi, Chatterboxwan. Takiqa kay antaypi qhepan, manataq maymanpas kachakunchu.',
  'dv.model': 'Kunkata ruwaq modelo',
  'dv.clipReady': 'Takiqa listum ({size}). Kay antaypim qhepan.',
  'dv.created': 'Kunka {name} listum. Hawapi «Kunkawan ñawinchay»-pi «{option}» akllay.',
  'dv.notKept': 'Kunkaqa mana ruwakunchu: kay navegadorqa mana takita waqaychayta atirqanchu.',
  'dv.deleted': '{name}-qa, takinpas, kay antaymanta qullusqañam.',
  'dv.deleteAsk': '¿{name}-ta, takinpas, kay antaymanta qulluchinkichu?',
  'common.cancel': 'Saqiy',
  'common.close': 'Wichq’ay',
  'common.delete': 'Pichay',
  'common.dismiss': 'Wichq’ay',
  'common.working': 'Llamk’achkani…',
  'tune.title': 'Allin churanakuna',
  'tune.openFor': '{model} allin churanakuna',
  'tune.lead':
    'Aswan yachaq. App kaykunata kikinmanta churan: huk chaskita tikray kay modelo mana allinta llamk’aptinlla. Sapa chaski willan imatachus Auto qun.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Waqaychay',
  'tune.reset': 'Auto-man kutichiy',
  'tune.resetAll': 'Llapanta Auto-man kutichiy',
  'tune.errNumber': 'Huk hunt’asqa yupayta qillqay.',
  'tune.errRange': '{min} manta {max} kama yupayta llamk’achiy.',
  'tune.window': 'Contexto t’uqu (token)',
  'tune.windowNote':
    'Hayk’atataq modelo huk kutillapi ñawinchan. Rimanakuy chayman tupachisqa, mana hunt’akuptin huñusqa.',
  'tune.srcProvider': 'Auto: ~{tokens} (qukuqmanta).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (yuyasqa: servidor mana nisqachu). Servidorpa llamk’achisqan t’uquta churay.',
  'tune.srcDevice': '{tokens} (kay antapi: modelo churan, mana kaypichu).',
  'tune.windowClamped':
    'Qukuq ~{tokens} nin: aswan hatun t’uqu mana chaskisqachu kanman, chayrayku ~{tokens} llamk’achisqa.',
  'tune.thinking': 'Yuyaymanay',
  'tune.thinkingNote':
    'Yuyaymanay tokenkuna lluqsiy hina paganku: aswan hatun nivel sasa llamk’aykunapi yanapan, aswan chaniyuq, aswan unay.',
  'tune.thinkAutoOn': 'Auto: kay modelo kikinmanta yuyaymanan.',
  'tune.thinkAutoOff': 'Auto: manam imatapas mañakunchu; qukuq akllan.',
  'tune.optOff': 'Wañuchisqa',
  'tune.optLow': 'Uchuy',
  'tune.optMedium': 'Chawpi',
  'tune.optHigh': 'Hatun',
  'tune.optBudget': 'Huk token qullqi',
  'tune.budget': 'Yuyaymanay qullqi (token)',
  'tune.budgetNote':
    'Anthropic, Gemini ima chiqan qullqita chaskinku; huk qukuqkuna Hatunpi yuyaymananku.',
  'tune.budgetTooBig':
    'Kay presupuestoqa manam yaykunchu ({tokens} uraypi kanan): «{high}» nisqawan llamk’akun.',
  'tune.cap': 'Huk waqyaypa lluqsiy saywan (token)',
  'tune.capNote':
    'Aswan achkata huk waqyay qillqayta atin. Unay kutichiy utaq willañiqi aswan achkata munan.',
  'tune.capAuto': 'Auto: yaqa {answer} huk kutichiypaq, {step} huk puriypaq (t’uqupa rakin).',
  'tune.capAutoThinks': 'Auto: mana saywayuq modelo yuyaymanachkaptin – qukuqpa saywan kan.',
  'tune.capClamped': 'T’uqu hawanpi (~{tokens}): ~{tokens} llamk’achisqa.',
  'tune.tools': 'Llamk’ana waqyaykuna',
  'tune.toolsNote':
    'Nativo: modelopa kikin función waqyaykunan. Kamachiykunawan: JSON qillqapi, mayqin modelopas qillqayta atin.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Aswan yachaq',
  'adv.lead':
    'Imaynatam agente huk kutichiypi llamk’an. Auto app kikinmanta ruwasqanmi; kayta tikray necesitaptiykilla.',
  'adv.compaction': 'Unay rimanakuykunata huñuy',
  'adv.compactionNote':
    'Manaraq t’uqu hunt’akuptin, ñawpaq rakin pisichasqa. Wañuchisqa: unay chat sayan mana yaykuptinña.',
  'adv.threshold': 'Huñuy (% t’uqumanta)',
  'adv.thresholdAuto':
    'Auto: {value}%. Aswan uray ñawpaqta huñun, chayqa aswan sapa pisichayta chaniyuq.',
  'adv.summariser': 'Pitaq pisichaykunata qillqan',
  'adv.summariserAuto': 'Auto: kutichiykunata qillqaq modelo ({model}).',
  'adv.loopNote':
    'Huk kutichiypa saywankuna. Hukman chayaq purichiy qatiq puriypi sayan, ichaqa kutichillanmi.',
  'adv.maxPlanSteps': 'Puriykuna huk planpi',
  'adv.maxIterations': 'Ruwasqa puriykuna sapa kutichiypi',
  'adv.maxRevisions': 'Plan tikraykuna sapa kutichiypi',
  'adv.maxToolCalls': 'Llamk’ana waqyaykuna sapa kutichiypi',
  'adv.helpersPerRun': 'Huk modelokuna sapa kutichiypi',
  'adv.stepTimeout': 'Huk puriypa pacha saywan (segundo)',
  'adv.maxTotalTokens': 'Token qullqi sapa kutichiypi',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'mana saywayuq',
  'device.title': 'Kay aparatopi modelokuna',
  'device.lead':
    'Kay navegadorpi, kay aparatopi llamk’aq modelokuna. Sapankaqta huk kutilla uraykachina - Hugging Face-manta, rimanakuy modelokunaq código-nta GitHub-mantapas - chaymantaqa mana llikayuqpas llamk’anmi.',
  'device.chatNote':
    'Aparatoq siq’i chip-ninpi llamk’an (WebGPU). Phuyu modelokunamanta aswan huch’uy, aswan llasa, rimanakuymanta pisi yuyayniyuq. Rimanakuylla - mana siq’ikuna, web maskay, kunkapas paywanqa.',
  'device.checking': 'Kay aparato ima ruranata atisqanta qhawachkanchik…',
  'device.noWebgpu':
    'Chip gráfico nisqata munaq modelokuna - chat modelokuna, Whisper large v3 turbo ima - manam kay navegadorpi llamk’ayta atinkuchu: manam WebGPU nisqayuqchu. Musuq Chrome, Edge, Safari 26 ima chayta kapuchkan. Manam imapas uraykachisqachu. Rimayta qillqaman tukuchiy, ima niyta munasqanman hina maskay ima, uraypi kaqkuna, mana chaywan llamk’anku.',
  'device.noAdapter':
    'Chip gráfico nisqata munaq modelokuna - chat modelokuna, Whisper large v3 turbo ima - manam kaypi llamk’ayta atinkuchu: kay navegadorqa WebGPU nisqayuqmi, ichaqa manam chip gráfico nisqayuqchu llamk’achinanpaq (icha wañuchisqa, icha chay chipqa mana yanapasqachu). Manam imapas uraykachisqachu. Rimayta qillqaman tukuchiy, ima niyta munasqanman hina maskay ima, uraypi kaqkuna, mana chaywan llamk’anku.',
  'device.memoryUnknown':
    'Kay navegadorqa manam willanchu aparatoq hayk’a yuyaynin kasqanta, chayrayku {limit} siq’i yuyaykamalla munaq modelokunalla haywasqa.',
  'device.size': 'Uraykachiy {size} · {memory} gráfico yuyayta munan',
  'device.bits': '{bits} bit versión',
  'device.window1k': 'pisi yuyay: 1024 token',
  'device.math32': '16 bit yupaykunayoq mana kaq chip gráficokunapaq versión',
  'device.noF16':
    'Manam kay aparatopichu: chip gráficonqa mana 16 bit yupaykunayuqchu, chaykunatam kay versión munan.',
  'device.tooBig': 'Kay aparatoq yuyayninpaq ancha hatunmi.',
  'device.window': '~{window} token contexto kay aparatopi',
  'device.windowTooSmall':
    'Mana chatpaq: ~{window} token ventananqa asistentepa kamachiyninkunapaq, llamk’anankunapaqpas nisyu huch’uy (munan {need}).',
  'device.windowMemory':
    'Mana chatpaq kay aparatopi: gráfico yuyarinanqa kay modelopaq ~{window} token ventanallata hap’in, asistenteqa {need} munan.',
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
  'mem.lessonSaved': 'Yachasqa',
  'mem.lessonUpdated': 'Yachachikuy musuqchasqa',
  'mem.lessonForgotten': 'Yachachikuy qunqasqa',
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
  'mem.err.forget': 'Manam pichakunchu. Hukmanta ruray.',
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
  'pick.model': 'Modelo',
  'pick.choose': 'Huk modelota akllay…',
  'pick.checking': 'Qhawachkan…',
  'pick.downloaded': 'Uraykachisqa',
  'pick.download': 'Uraykachiy · {size}',
  'pick.downloading': 'Uraykachichkan {percent}%',
  'pick.needsDownload': 'Uraykachinan · {size}',
  'pick.unavailable': 'Kay antawapi mana kanchu: {reason}',
  'pick.why.noWebgpu': 'mana WebGPU kanchu',
  'pick.why.noF16': 'mana shader-f16 kanchu',
  'pick.why.memory': 'pisi yuyarina',
  'pick.why.memoryUnknown': 'navegadorqa mana yuyarinanta willanchu',
  'pick.why.unsupported': 'kay navegadorqa mana purichiyta atinchu',
  'pick.why.notChat': 'mana rimanakuypaq allinchu',
  'pick.redownload': 'Huktawan uraykachiy · {size}',
  'pick.needsNote':
    "{model} manañam kay antawapichu (qullusqa, utaq navegador pichasqa). Mana huk rantinpi llamk'achikunchu: huktawan uraykachiy, utaq hukta akllay.",
  'pick.manage': 'Uraykachisqakunata kamachiy',
  'pick.keep': 'Kunan akllasqata waqaychay',
  'pick.deviceLead':
    "Kay antawapi modelokunaqa mana qullqiyuqchu, llamk'asqankunapas kaypi qhepakun. Manaraq uraykachisqa modeloqa ñawpaqta hatun kayninta, licenciata, maymanta hamusqantapas rikuchin, uraykachiy tukukuptinmi akllakun.",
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
  'od.consentImages':
    '{size} Hugging Facemanta (huggingface.co), kay navegadorpi kay antaypi waqaychasqa. Kaypi llamk’an, gráfico chippi: rikch’aykunaykip willakuyninkunaqa mana maymanpas kachakunchu, mana qullqiyuqchu. Wakin minutokunapi tawa k’uchuyuq 384 × 384 píxel rikch’ayta ruwan. Llamk’ananpaq kaqninqa ({runtime}) kay web kitimanta hamun. Ruwasqan rikch’ayqa ima rikch’aypas hinam purin: chatpa modelonman, rikch’aykunata ñawinchaptinqa.',
  'od.consentImagesCpu':
    '{size} Hugging Facemanta (huggingface.co), kay navegadorpi kay antaypi waqaychasqa. Kaypi llamk’an, procesadorpi: rikch’aykunaykip willakuyninkunaqa mana maymanpas kachakunchu, mana qullqiyuqchu. Wakin minutokunapi tawa k’uchuyuq 512 × 512 píxel rikch’ayta ruwan. Llamk’ananpaq kaqninqa ({runtime}) kay web kitimanta hamun. Ruwasqan rikch’ayqa ima rikch’aypas hinam purin: chatpa modelonman, rikch’aykunata ñawinchaptinqa.',
  'od.consentImages512':
    '{size} Hugging Facemanta (huggingface.co), kay navegadorpi kay antaypi waqaychasqa. Kaypi llamk’an, gráfico chippi: rikch’aykunaykip willakuyninkunaqa mana maymanpas kachakunchu, mana qullqiyuqchu. Wakin minutokunapi tawa k’uchuyuq 512 × 512 píxel rikch’ayta ruwan. Llamk’ananpaq kaqninqa ({runtime}) kay web kitimanta hamun. Ruwasqan rikch’ayqa ima rikch’aypas hinam purin: chatpa modelonman, rikch’aykunata ñawinchaptinqa.',
  'od.consentImages1024':
    '{size} Hugging Facemanta (huggingface.co), kay navegadorpi kay antaypi waqaychasqa. Kaypi llamk’an, gráfico chippi: rikch’aykunaykip willakuyninkunaqa mana maymanpas kachakunchu, mana qullqiyuqchu. Wakin minutokunapi tawa k’uchuyuq 1024 × 1024 píxel rikch’ayta ruwan. Llamk’ananpaq kaqninqa ({runtime}) kay web kitimanta hamun. Ruwasqan rikch’ayqa ima rikch’aypas hinam purin: chatpa modelonman, rikch’aykunata ñawinchaptinqa.',
  'od.consentSpeech':
    '{size} Hugging Facemanta (huggingface.co), kay navegadorpi kay antaypi waqaychasqa. Kaypi llamk’an, gráfico chippi: takiykipas ñawinchasqan qillqapas mana maymanpas kachakunchu, mana qullqiyuqchu. Inglés simillapim riman. Llamk’ananpaq kaqninqa ({runtime}) kay web kitimanta hamun.',
  'od.consentSpeechMany':
    '{size} Hugging Facemanta (huggingface.co), kay navegadorpi kay antaypi waqaychasqa. Kaypi llamk’an, gráfico chippi: takiykipas ñawinchasqan qillqapas mana maymanpas kachakunchu, mana qullqiyuqchu. Llamk’ananpaq kaqninqa ({runtime}) kay web kitimanta hamun.',
  'od.consentReader':
    '{size} Hugging Face (huggingface.co) nisqamanta, kay maskanapi kay antawapi waqaychasqa. Kaypim llamk’an: ñawisqan qillqaqa manam maymanpas kachakunchu, mana qullqiyuqmi. Llamk’achiqnin ({runtime}) kay k’itimanta hamun.',
  'od.license': 'Saqillay: {license}.',
  'od.imageLicence':
    '{license}: kamachikuyman hina ima llamk’aypas, qhatuypaqpas, ichaqa mana Attachment A hark’asqankunachu - chaykunapi awqanakuypaq, wawakunata k’irichiy, ñak’arichiy, llulla willakuy, t’aqanakuypas.',
  'od.imageLicenceRail':
    '{license}: kamachikuyman hina ima llamk’aypas, qhatuypaqpas, ichaqa mana Attachment A hark’asqankunachu - chaykunapi wawakunata k’irichiy, ñak’arichiy, llulla willakuy, t’aqanakuypas.',
  'od.imageLicenceGemma':
    "{license}; qillqa tikrachiqnin, Gemma 2, Gemma Terms of Use nisqanman hina: ima allin kamachiyuq llamk'achiypas, qhatuypaqpas, ichaqa mana Prohibited Use Policy nisqan hark'asqankunachu - chaykunamanta wawakunata k'irichiy, ñak'arichiy, llulla willakuy, huk runa kani niy, qhawachina sexual imakunapas.",
  'od.ttsLicence':
    '{license}: imaymana chaninchasqa llamk’achiy, qhatuypaqpas, ichaqa manam A yapasqan hark’asqakunachu - chaykunapi wawakunata k’irichiy, llulla willakuy, ñak’arichiy, huk runa hina rikhuriy mana munasqanwan, rimayninta mana makinapa ruwasqan hina qhawachiy.',
  'od.heavy':
    'Kay antawapaq hatun modelo: iPhone-pi, utaq pisi yuyayniyuq antawapi, maskanaqa llamk’ashaqtin wichq’anmanmi. Ñawpaqta huk pisi kaqwan pruebay.',
  'od.download': 'Uraykachiy ({size})',
  'od.start': 'Modelota uraykachiy ({size})…',
  'od.semNote':
    'Ñiqichasqa willañiqikunapa rimanakuykunapa qillqanqa vector-man tukun {model} nisqawan kay antawapi: manam imapas chaypaq kachakunchu, mana qullqiyuqmi. Maskay tarisqanqa rimanakuypa modelonmanmi rillanpuni, ima qukuqwanpas hina. Ñawpaq kutipiqa unayllan.',
  'od.semSwitchAsk':
    'Kay aparatupi {model} nisqaman tikraykuchu? Tukuy índiceyki wakmanta vectorkunaman tukun paywan - manam imapas kachakunchu, ichaqa unaykun - kunankama ruwasqa vectorkunataq qullusqa kanqa.',
  'od.semSwitch': 'Tikray hinaspa wakmanta ruway',
  'od.first': 'Kayta hap’ichinapaq ñawpaqta modelota uraykachiy.',
  'od.sttModel': 'Kay antawapi modelo',
  'od.sttNote':
    'Kunkaykiqa qillqaman tukun Whisper nisqawan kay antawapi: grabacionqa manam kachakunchu, mana qullqiyuqmi; chaymantataq qillqaqa rimanakuypa modelonman rin qillqasqaykihina. Whisperqa aplicacionpa siminta ({language}) chaskin, manataq huk simita riqsinchu: huk simipi rimanaykipaq, aplicacionpa siminta tikray ({where}) utaq huk qukuqta akllay. Whisper base aswan utqaymi; Whisper small aswan pisita pantan (runasimi rusopi kuskan hina), ichaqa kinsa kuti aswan hatunmi uraykachiypi llamk’aypipas.',
  'od.sttMissing': 'modeloqa manam kay antawapichu (Kamachinakuna → Kunka nisqapi uraykachiy)',
  'od.sttFailed':
    'kay antawapi modeloqa manam llamk’ayta atirqanchu (maskanaqa yuyayninta pisichkanmanmi)',
  'od.sttTimeout': 'kay antawapi modeloqa ancha unaytam llamk’arqan, sayachisqataq karqan',
  'od.sttAbsent':
    'Rimay riqsiyqa kay antawapaq churasqam, ichaqa {model} manam kaypichu - qullusqa, maskana pichasqa, utaq kayqa huk antawam. Uraypi uraykachiy, utaq huk qukuqta akllay: chaykamaqa manam rimay riqsiy kanchu.',
  'od.offline': 'Mana llikawan llamk’an: modelopas llamk’achiqninpas kaypim waqaychasqa.',
  'od.gpuOnly':
    '{model} chip gráfico (WebGPU) nisqallapim llamk’an, kay navegadorqa manam mayqintapas llamk’achiyta atinchu: manam kaypi qusqachu - procesadorpiqa nisqa pisi pisillam kanman. Huk modelota akllay.',
  'od.gpuFirst':
    'Chip gráfico (WebGPU) nisqapim llamk’an, kikin llamk’ana pachanwan ({size}) kay sitiomanta: chayta munaq ñawpaq modelowan uraykachisqa, chaywan kuska waqaychasqa.',
  'od.sttGpu':
    'Whisper large v3 turbo kimsamanta aswan pisitam pantan; chip gráfico (WebGPU) nisqapim llamk’an, aswan hatun uraykachiymi ({size}).',
  'od.englishOnly': 'Inglés simillalla',
  'od.languages': 'Simikuna: {list}',
  'od.languagesMany': 'Yaqa 100 simikuna',
  'od.attribution': 'Ruraqninta riqsichiy: {text}',
  'od.f16Only':
    '{model} 16 bit yupaykunata chip gráfico nisqapi (shader-f16) munan, kaypataq mana kanchu: manam kaypi qusqachu. Huk modelota akllay.',
  'od.gpuMemoryUnsure':
    '{model} yaqa {memory} memoria gráfica nisqata munan, kay navegadortaq manam chayta uraykachiy ñawpaqta qhawayta atinchu: aswan pisi kallpayuq chip gráfico nisqapiqa manachá qallarinmanchu.',
  'od.sttNoteEnglish':
    'Kunkaykiqa qillqaman tukun {model} nisqawan kay antawapi: grabacionqa manam kachakunchu, mana qullqiyuqmi; chaymantataq qillqaqa rimanakuypa modelonman rin qillqasqaykihina. {model} inglés simillatam entiendin: huk simipaq, huk modelota utaq huk qukuqta akllay.',
  'od.sttNoteGiven':
    'Kunkaykiqa qillqaman tukun {model} nisqawan kay antawapi: grabacionqa manam kachakunchu, mana qullqiyuqmi; chaymantataq qillqaqa rimanakuypa modelonman rin qillqasqaykihina. {model}qa aplicacionpa siminta ({language}) chaskin, manataq huk simita riqsinchu: huk simipi rimanaykipaq, aplicacionpa siminta tikray ({where}) utaq huk qukuqta akllay.',
  'od.sttNoteAuto':
    'Kunkaykiqa qillqaman tukun {model} nisqawan kay antawapi: grabacionqa manam kachakunchu, mana qullqiyuqmi; chaymantataq qillqaqa rimanakuypa modelonman rin qillqasqaykihina. {model} kikinmanta simita tarin, siqanpi sutichasqakuna ukhupi.',
  'od.sttMore': 'Huk rimay qillqaman tikraq modelokuna',
  'od.ttsMore': 'Kunka modelokuna kay antawapi',
  'od.mayEvict':
    'Maskanaqa qulluyta atin antawapi k’iti pisiptin - Safaritaq, mana Qallariy pantallaman yapasqa k’itipaq, 7 p’unchaw mana watukusqa kaptin. Wakmanta uraykachiyta atikun.',
  'od.noSpace':
    'Manam aypanchu k’iti: maskanaqa kay k’itipaq {free} saqin, modelotaq {size} munan. K’itita kacharichiy, utaq huk qukuqta akllay.',
  'od.deleteAskSearch':
    '¿{model} ({size}) kay antawamanta qulluykuchu? Ima niyasqanman hina maskayqa wañun, vectorninkunataq qullukun. Wakmanta uraykachispa prendeyta atinki.',
  'od.deleteAskVoice':
    '¿{model} ({size}) kay antawamanta qulluykuchu? Kay antawapi rimay riqsiyqa sayan wakmanta uraykachinaykikama - manam mayqan qukuqpas rantinchu.',
  'od.deleteAskImages':
    '¿{model} ({size}) kay antaymanta qulluchinkichu? Kay antaypi rikch’aykuna sayanqa yapamanta uraykachinaykikama - mana ima proveedorpas rantinqachu.',
  'od.deleteAskSpeech':
    '¿{model} ({size}) kay antaymanta qulluchinkichu? Kunkaykikuna kay antaypi mana ñawinchanqachu yapamanta uraykachinaykikama; antaypa kunkanmi rantinpi ñawinchanqa.',
  'od.deleteAskReader':
    '¿{model} ({size}) kay antawamanta qulluchinkichu? Manam kunkawan ñawinqachu yapamanta uraykachinaykikama; antawapa kunkanmi ñawinqa.',
  'od.cloneFailed': 'kunkaykiqa kay antaypi mana ñawinchayta atirqanchu (yaqa memoria pisin)',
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
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Tapuy',
  'mcp.mode.askAll': 'Sapa kuti tapuy',
  'mcp.mode.readOnly': 'Ñawinchayllapaq',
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
  'outdated.data':
    'Willayniykikunaqa kaypiraqmi kachkan, kay aparatopi. Aplicacionpa aswan musuq versionninmi chaskikun, kay ñawpaq p’anqataq mana ñawinchayta atinchu. Aswan musuq versionta chaskinaykipaq musuqmanta kargay.',
  'outdated.still':
    'Kayqa mawk’a versionraqmi. Aplicacionpa huk pestañankunata, ventanankunatapas wisqay, internetniyuq kasqaykita qhaway, chaymanta musuqmanta kargay.',
  'app.crashed': 'Kay pantallapi imapas mana allinchu rirqa.',
  'app.resetChat': 'Kay rimanakuyta musuqmanta qallariy',
  'pwa.offline':
    'Mana internetniyuqchu kanki. Aplicacionqa mana redniyuqpas kicharikun, ichaqa kutichiykunapaq quqwan tinkiy necesitakun.',
  'dec.title': 'Akllaykuna',
  'dec.lead':
    'Huk huch’uy, utqay modelo agentepa wichqasqa tapukuyninkunata kutichin - huk willakuy planta munanchu, llamk’ay tukusqañachu - manataq allinta yachaspaqa chat modelo-man saqin.',
  'dec.off': 'Wañuchisqa',
  'dec.sends':
    'Sapa tapukuy - willakuyniyki, plan, kunankama tarisqakuna - {provider}-man rin llaveykiwan.',
  'dec.sendsServer':
    'Sapa tapukuy servidorniyki {provider}-man rin, token probabilidadkunata (logprobs) kutichinan; mana kutichiqqa manam llamk’achikunchu.',
  'dec.sendsDevice':
    'Kay aparatopi kutichisqa: manam imapas apachikunchu. Huk huch’uy clasificador - allinta yachaspalla kutichin.',
  'od.consentDecisions':
    '{size} Hugging Face-manta (huggingface.co), kay navegadorpi kay aparatopi waqaychasqa. Kaypi llamk’an: ñawinchasqanqa manam maymanpas apachikunchu. Agentepa wichqasqa tapukuyninkunata allinta yachaspalla kutichin, puchuqtataq chat modelo-man saqin. Purichinan ({runtime}) kay sitio-manta hamun.',
  'od.deleteAskDecisions':
    '{model} ({size}) kay aparatomanta qulluchinkichu? Kay aparatopi akllaykuna sayanqa yapamanta uraqachinaykikama.',
  'self.chatModel': 'Rimanakuy modelo',
  'self.roleModel': 'Modelo: {role}',
  'self.skill': 'Atiy: {name}',
  'self.connectMcp': 'Huk MCP servidorta tinkiy',
  'self.connectMcpText':
    'Servidorta direccionninwan yapan. Llaveta utaq yaykuyta qam kikiyki qillqanki, aplicacionpi.',
  'self.connectMcpNote': 'Confiasqayki servidorllata tinkiy: kutichisqanqa modeloman rin.',
  'self.serverOff': 'Huk MCP servidorta wañuchiy',
  'self.serverOffText':
    'Servidorqa listapi qipan; yanapaqqa manañam herramientankunata chaskinchu.',
  'self.server': 'Servidor',
  'self.connectProvider': 'Quqta tinkinapaq formulariota kichay',
  'self.connectProviderText':
    'Chaypi llaveta qam kikiyki qillqanki; yanapaqqa manam hayk’aqpas rikunchu.',
  'self.provider': 'Quq',
  'self.openSettings': 'Huk kamachina p’anqata kichay',
  'self.openSettingsText': 'P’anqata rikuchin; kikillanmantaqa manam imatapas tikranchu.',
  'self.page': 'P’anqa',
  'self.toolsWhere':
    'Sapa tikrayta ruwakuchkaptinraq rikunki. “MCP servidorkuna” pestañapi, “Aplicacionpa kamachinankuna” ukhupi churakun.',
}

export default qu
