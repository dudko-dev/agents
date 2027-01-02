import type { Catalog } from '../en.ts'

/**
 * Avañe’ẽ (Paraguayan Guaraní). Technical words are the Spanish loans Paraguayan software uses.
 * Not reviewed by a native speaker yet (LOCALE_META.reviewed: false).
 */
const gn: Catalog = {
  'onb.title': 'Nde pytyvõhára, ko navegador-pe',
  'onb.lead':
    'Embojoaju peteĩ modelo me’ẽhára nde API clave tee rehe. Clave oñembokañy ha opyta ko aparato-pe, ha oñemondo umi me’ẽhárape añoite.',
  'onb.pick': 'Eiporavo peteĩ me’ẽhára',
  'onb.more': 'Ikatu embojoaju hetave me’ẽhára upéi, ñemboheko-pe.',
  'prov.google': 'Modelo Gemini. Oĩ peteĩ plan reigua.',
  'prov.anthropic': 'Modelo Claude.',
  'prov.openai': 'Modelo GPT.',
  'prov.openrouter': 'Peteĩ clave añoite heta empresa modelorã.',
  'prov.deepseek': 'DeepSeek modelokuéra.',
  'prov.qwen': 'Qwen modelokuéra, Alibaba Cloud mba’éva.',
  'prov.kimi': 'Kimi modelokuéra, Moonshot AI mba’éva.',
  'prov.cloudflareGateway':
    'Nde Cloudflare AI Gateway: heta me’ẽhára modelo peteĩ dirección rupive, ha ta’ãnga ha ñe’ẽ Workers AI-gui.',
  'prov.local':
    'Nde servidor tee OpenAI ndive oñondivepáva - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, peteĩ okẽ: peteĩ térã hetave, ñomongeta, ta’ãnga térã ñe’ẽ rehe. Py’ỹinte ndaijaveguái; ko computadora-pe, mba’eve nosẽi.',
  'prov.localName': 'Nde servidor (OpenAI ndive oñondivepáva)',
  'srv.add': 'Embojuaju servidor',
  'srv.edit': 'Mbosako’i',
  'srv.editTitle': 'Mbosako’i {server}',
  'srv.rowBlurb': 'Nde servidor tee OpenAI ndive oñondivepáva.',
  'srv.removeConfirm':
    '¿Embogue {server}? Hendaite, iklave, umi encabezado ambue, modelo lista ha ijehe ñe’ẽnguéra oñembogue ko mba’e’okápe guive, ha umi ñe’ẽ ojejapova’ekue ipype oñembogue servidor-pe pe API ikatúrõ.',
  'srv.name': 'Téra',
  'srv.nameHint':
    'Mba’éicha ombohéra aplicación ko servidor-pe, techapyrã “Ollama” térã “Ta’ãngakuéra”.',
  'srv.nameTaken': 'Ambue nde servidor oguereko ko téra.',
  'srv.addressHelp':
    'https:// omba’apo oimeraẽ host ndive. http:// mbykymi omba’apo localhost ha 127.0.0.1 ndive año: ko kuatiarogue ojehupi https rupive, ha navegador ojoko umi mba’ejerure ambue http hendaitépe (tembiaporã ojehe’áva).',
  'srv.keepSecret':
    'Ehejamínte nandi eñongatu hag̃ua pe valor oñeñongatúva. Opyta hendaite ndojeheróiramo añoite.',
  'srv.headerName': 'Encabezado réra',
  'srv.headerValue': 'Valor',
  'srv.headerAdd': 'Embojuaju encabezado',
  'srv.headerRemove': 'Embogue ko encabezado',
  'prov.webllmName': 'Ñemongeta ko mba’e’okápe',
  'prov.webllm':
    'Peteĩ modelo ñemongetarã nde kundahárape, oñemboguejýva peteĩ jey Hugging Face ha GitHub-gui: ndaipóri clave, ha ne remoñe’ẽva chupe opyta mba’e’okápe. Ñemongeta añoite - ndaipóri ta’ãnga, jeheka web-pe térã ñe’ẽ hese.',
  'key.title': 'Embojoaju {provider}',
  'key.apiKey': 'API clave',
  'key.getKey': 'Moõpa ikatu rejuhu peteĩ clave',
  'key.show': 'Ehechauka',
  'key.hide': 'Emokañy',
  'key.connect': 'Embojoaju',
  'key.checking': 'Ojehechajey…',
  'key.back': 'Jevy',
  'key.note':
    'Ohechajey hag̃ua clave, aplicación ojerure me’ẽhárape imodelokuéra lista. Upéi, clave oñeñongatu ñemihápe ko navegador-pe.',
  'key.required': 'Emyenyhẽ ko campo.',
  'key.region': 'Tenda',
  'key.regionHint': 'Peteĩ clave omba’apo pe tenda ojejapo haguépe añoite.',
  'key.baseUrl': 'Servidor rape',
  'key.baseUrlHint': 'Hape OpenAI ndive oñe’ẽva. http año localhost térã 127.0.0.1-pe añoite.',
  'key.baseUrlHintApp': 'Hape OpenAI ndive oñe’ẽva.',
  'key.plainHttp': 'http año: clave ha ñemongeta oho ko red rupive oñeñomi’ỹre.',
  'key.apiKeyOptional': 'API clave (ndaha’éi tekotevẽ)',
  'key.apiKeyOptionalHint': 'Servidor ojerurúramente añoite. Oñemondo ko hápe añoite.',
  'key.window': 'Contexto ovetã (token)',
  'key.windowHint':
    'Emoĩ ventana servidor oñepyrũ haguéicha (pytyvõ iguýpe he’i mba’éichapa). Nandi: servidor he’íva, ndaipóriramo 4096.',
  'key.tools': 'Tembiporu henói',
  'key.toolsHint': 'Ndereikuaáiramo, ejeja peteĩha: oiko opaite modelo ndive.',
  'key.images': 'Ta’ãnga',
  'key.imageModel': 'Ta’ãnga modelo (ndaha’éi tekotevẽ)',
  'key.imageModelHint':
    'Pe modelo nde servidor-pegua ojapóva ta’ãnga (POST /v1/images/generations). Nandi: ojeheka ilístape peteĩ héra he’íva upéva.',
  'key.imageEdits': 'Ta’ãnga techapyrã',
  'key.speechModel': 'Ñe’ẽ modelo (ndaha’éi tekotevẽ)',
  'key.speechModelHint':
    'Pe modelo nde servidor omoñe’ẽ hatãva (POST /v1/audio/speech), techapyrã tts-1-hd. Nandi: ojeheka ilístape peteĩ héra he’íva upéva.',
  'key.headers': 'Encabezado ambue (ndaha’éi tekotevẽ)',
  'key.headersHint':
    'Oñemondo ko servidor hendaitépe añoite - techapyrã CF-Access-Client-Id ha CF-Access-Client-Secret peteĩ okẽ Cloudflare Access rapykuépe g̃uarã. Upéicha okẽ omoneĩ avei ko tenda ypy CORS ñemboheko-pe.',
  'cfg.address': 'Gateway dirección',
  'cfg.addressHint':
    'Nde gateway dirección nde dominio tee-pe, techapyrã https://ai.example.com - /compat reheve térã ỹre.',
  'cfg.token': 'Gateway token (natekotevẽi)',
  'cfg.tokenHint':
    'Gateway oporandúva autenticación-pe g̃uarãnte: AI Gateway → nde gateway → Settings → Authenticated Gateway → Create token. Oñemondo cf-aig-authorization ramo.',
  'cfg.accessId': 'Cloudflare Access: Client ID (natekotevẽi)',
  'cfg.accessIdHint':
    'Gateway Cloudflare Access kupépe oĩvape g̃uarãnte: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (natekotevẽi)',
  'cfg.accessSecretHint':
    'Ojehechauka peteĩ jeýnte, ojejapo jave token. Emyenyhẽ mokõive Access kora térã ani peteĩve.',
  'cfg.imageModel': 'Ta’ãnga modelo (natekotevẽi)',
  'cfg.imageModelHint':
    'Peteĩ Workers AI modelo ID, techapyrã @cf/black-forest-labs/flux-1-schnell. Gateway lista nomombe’úi ta’ãnga modelo, upévare oñekuave’ẽ avei mbovymi ojekuaáva.',
  'cfg.help':
    'Eipuru peteĩ gateway nde dominio tee-pe (AI Gateway → nde gateway → Domains) oheja’ã {origin}-pe. Navegador ndaikatúi oñe’ẽ gateway.ai.cloudflare.com ndive: ndohejái ambue tenda omoñe’ẽ umi mbohovái.',
  'cfg.docs': 'Cloudflare AI Gateway kuatiaite',
  'region.international': 'Tetãnguéra pa’ũ',
  'region.singapore': 'Tetãnguéra pa’ũ (Singapur)',
  'region.china': 'China',
  'region.beijing': 'China (Pekín)',
  'opt.toolsPrompted': 'Mbo’epy rupive (opaite modelo)',
  'opt.toolsNative': 'Función henói ijupegua',
  'opt.imagesNo': 'Umi modelo omoñe’ẽ moñe’ẽrã añoite',
  'opt.imagesYes': 'Umi modelo omoñe’ẽ avei ta’ãnga',
  'opt.editsNo': 'Peteĩ ñemombe’úgui año',
  'opt.editsYes': 'Ne ta’ãngakuéragui avei (/v1/images/edits)',
  'local.note':
    'Ohecha hag̃ua hape, aplicación ojerure servidor-pe imodelo lista. Upéi hape ha clave oñeñongatu ñemiháme ko navegador-pe.',
  'local.test': 'Ehecha joaju',
  'local.testing': 'Ojehecha…',
  'local.testOk': 'Servidor {url}-pe ombohovái. Modelokuéra: {count} - {models}',
  'local.testImages': 'Ojapo ta’ãnga: {models}',
  'local.help.title': 'Mba’éichapa emoñepyrũ nde servidor ko kuatiarogue rehe',
  'local.help.intro':
    'Aplicación ohenói servidor-pe ko kuatiarogue guive voi: mba’eve ndohasái ambue rupi. Emoñepyrũ servidor, eheja omoneĩ ko kuatiarogue ({origin}), upéi ehai ihape yvate gotyo.',
  'local.help.address': 'Hape:',
  'local.help.allow': 'Eheja omoneĩ ko kuatiarogue:',
  'local.help.ollamaMac': 'Aplicación macOS-pe: emboguata kóva, upéi emoñepyrũ jey Ollama:',
  'local.help.ollamaLinux':
    'Servicio Linux-pe: emboguata systemctl edit ollama.service, emoĩ ko línea [Service] guýpe, upéi systemctl daemon-reload ha emoñepyrũ jey Ollama:',
  'local.help.lmstudioApp':
    'Aplicación-pe: Developer → Server Settings → Enable CORS. Térã emoñepyrũ servidor kóicha:',
  'local.help.llamaNote':
    'Omoneĩ opaite kuatiarogue ndojepurúiramo --tools, --agent térã MCP ndive; umi pyahúva ohendu puerto 9931-pe.',
  'local.help.window':
    'Emoĩ contexto ovetã servidor oipurúva añetete (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge ha Firefox ikatu oporandu ko tenda ikatúpa og̃uahẽ nde red mba’e’okuérape: emoneĩ.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) ndohejái peteĩ tenda og̃uahẽ servidor nde computadora-pe: eipuru Chrome, Edge térã Firefox.',
  'local.help.lan':
    'Servidor ambue computadora nde red-pegua (http://192.168…) navegadorkuéra ha aplicación seguridad política omboyke: eme’ẽ chupe hape https.',
  'local.help.more': 'Hetave aplicación kuatiápe',
  'err.unauthorized': 'Me’ẽhára nomoneĩri clave ({status}). Ehecha rekopiapa entéro.',
  'err.forbidden': 'Clave ndaikatúi oike ko’ápe (403). Ehecha ipermiso.',
  'err.rateLimited': 'Me’ẽhára ndohejái ko’ag̃aite (429): hetaiterei jerure, térã cuota opa.',
  'err.noBalance':
    'Me’ẽhára ndoipotái: pe cuenta saldo opáma ({status}). Emoĩve pirapire me’ẽhárape ha eha’ã jey.',
  'err.contentFilter':
    'Me’ẽhára filtro ndoipotái ko mba’ejerure ({status}). Ehai ambue hendáicha ha eha’ã jey.',
  'err.notFound': 'Me’ẽhára ndoikuaái ko dirección (404).',
  'err.server': 'Me’ẽhára ombohovái peteĩ jejavýpe ({status}). Eñeha’ã jey sapy’ami rire.',
  'err.network':
    'Ndaikatúi ojehupyty me’ẽhárape. Ehecha conexión; peteĩ navegador extensión ikatu avei ojoko jerure.',
  'err.offline': 'Ndereguerekói internet. Embojoaju ha eñeha’ã jey.',
  'err.noModels':
    'Clave omba’apo, ha katu me’ẽhára ndoguerekói chat modelo ikatúva ohenói herramienta.',
  'err.badResponse': 'Me’ẽhára ombohovái ambue háicha aplicación oha’arõ’ỹháicha.',
  'err.invalidCredential': 'Oĩ marandu ndaha’éiva proveedor oiporúva. Ehesa’ỹijo ha eñeha’ã jey.',
  'err.localUnreachable':
    'Mba’eve ndombohováiri {url}-pe. Ehecha servidor oikópa ko hape ha puerto-pe. Safari-pe peteĩ tenda ndog̃uahẽi nde computadora-pe: eipuru Chrome, Edge térã Firefox.',
  'err.localCors':
    'Servidor {url}-pe ombohovái ha katu omboyke ko kuatiarogue (CORS). Eheja omoneĩ {origin} - {fix} - ha emoñepyrũjey.',
  'err.localBlocked':
    'Navegador ndohejái ko tenda og̃uahẽ {url}-pe. Emoneĩ og̃uahẽ hag̃ua nde red térã ko mba’e’ópe tenda ñemboheko-pe (barra de direcciones ykére), ha eha’ãjey.',
  'err.localUrlInvalid':
    'Kóva ndaha’éi servidor rape. Ehai, techapyrãrõ, http://localhost:11434/v1.',
  'err.localUrlScheme': 'Ikatu ojepuru hape http:// ha https:// añoite.',
  'err.localUrlInsecure':
    'http año oiko localhost térã 127.0.0.1-pe añoite (ko computadora): ambue hápe navegadorkuéra omboyke kuatiarogue https guive, ha avei aplicación seguridad política. Servidor ambue computadora-pe g̃uarã eipuru https.',
  'err.localUrlUserinfo': 'Ani emoĩ usuario réra térã contraseña hápe: ehai clave ijehegui oĩvape.',
  'err.localUrlQuery': 'Ehai hape ? ha # ỹre.',
  'err.localUrlOutside':
    'Aplicación nomondói mba’ejerure servidor kundaharape ({base}) okápe: upe kundaharape añoite ohupyty clave.',
  'err.localImageElsewhere':
    'Nde servidor ombohovái peteĩ ta’ãnga ambue kundaharápe. Aplicación ogueru ta’ãnga servidor voi-gui año.',
  'err.localWindow': 'Contexto ovetã ha’e token papapy, 2048 guive.',
  'err.localNoModels':
    'Servidor ombohovái, ha katu ndohechaukái mba’eveichagua modelo ojeporukuaáva - ni ñomongetarã, ni ta’ãngarã, ni ñe’ẽrã. Emoinge peteĩ raẽ (techapyrã ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access oikotevẽ Client ID ha Client Secret. Emyenyhẽ mokõivéva térã eheja nandi mokõivéva.',
  'err.cfHost':
    'Navegador ndaikatúi oñe’ẽ gateway.ai.cloudflare.com ndive: ndohejái {origin} omoñe’ẽ umi mbohovái (CORS). Eipuru peteĩ gateway nde dominio tee-pe (AI Gateway → nde gateway → Domains).',
  'err.cfCors':
    'Gateway {url}-pe ombohovái, síntiko ndoipotái ko kuatiarogue (CORS). Oheja’arã {origin}-pe. Oĩramo Cloudflare Access kupépe, ehechajey avei Client ID ha Client Secret.',
  'err.cfUnreachable': 'Mba’eve nombohovái {url}-pe. Ehechajey gateway dirección ha nde conexión.',
  'err.cfRefused':
    'Gateway nomoneĩi jeike ({status}). Ehechajey gateway token, ha Cloudflare Access Client ID ha Client Secret.',
  'err.cfUrlInvalid':
    'Kóva ndaha’éi peteĩ gateway dirección. Emoinge peteĩ https://ai.example.com-icha.',
  'err.cfModel':
    'Ta’ãnga modelo ha’e peteĩ Workers AI ID, @cf/black-forest-labs/flux-1-schnell-icha.',
  'err.localHeader':
    'Ko encabezado ndaikatúi oñemondo: {name}. Eipuru téra mbykymi (taipykuéra, papapy, guion) navegador omoneĩva, peteĩ línea-pe valor ndive.',
  'err.serverSaid': '{server} ombohovái peteĩ jejavýpe ({status}): «{message}»',
  'err.localRun':
    'Nde servidor ndombohováiri. Ehecha omba’apopa gueteri ha omoneĩpa ko kuatiarogue (Ñemboheko → Me’ẽhára).',
  'err.run':
    'Mbohovái ndaikatúi oñembopaha. Eñeha’ã jey; ojejapo jeýramo, ehesa’ỹijo proveedor ha imodelokuéra ñemboheko-pe.',
  'err.runContext':
    'Ko ñemongeta ipukueterei {model}-pe guarã (iovetã ~{window} token), jepe oñembohapemi yma guare. Eñepyrũ chat pyahu térã eiporavo modelo ovetã tuichavéva.',
  'err.runContextNoSize':
    'Ko ñemongeta ipukueterei {model} ovetãme guarã, jepe oñembohapemi yma guare. Eñepyrũ chat pyahu térã eiporavo modelo ovetã tuichavéva.',
  'err.runOverhead':
    'Agente mbo’epy ha tembiporu añoite oikotevẽ {tokens} token rupi, hetave {model} ovetãme oikéva ári. Eiporavo modelo ovetã tuichavéva, térã emboguete MCP servidor ha katupyry.',
  'err.runNoPlan':
    '{model} ndohapykuéri agente formato: ndohai peteĩ plan agente ikatúva omoñe’ẽ. Eha’ã jey, térã eiporavo modelo imbaretevéva.',
  'err.runCutOff':
    '{model} oñekytĩ {tokens} token-pe omohu’ã mboyve iplan. Eiporavo modelo imbaretevéva, térã ovetã tuichavéva.',
  'err.runCutAssumed':
    '{model} oñekytĩ {tokens} token-pe omohu’ã mboyve iplan: ipehẽngue peteĩ ovetã {window} token-gui app opensáva {server} ndohechaukáiramo. Servidor oiporúramo ovetã tuichavéva, emoĩ ko modelo ñemboheko porãme.',
  'err.runNoAnswer': '{model} ndohai mbohovái. Eha’ã jey, térã eiporavo modelo imbaretevéva.',
  'err.toolsRefused':
    '{server} ombotove tembiporu ñehenói {model}-pe guarã. Ñemboheko → Me’ẽhára-pe, emoĩ tembiporu ñehenói “Mbo’epy rupive”-pe, térã eiporavo ambue modelo.',
  'tiers.title': 'Modelokuéra',
  'tiers.providerTitle': '{provider} modelokuéra',
  'tiers.lead': 'Ojeporavo ndéve {provider} ome’ẽva apytégui. Ikatu emoambue oimeraẽva.',
  'tiers.leadAll':
    'Ojeporavo ndéve ne me’ẽhára ome’ẽva apytégui. Peteĩteĩ tembiaporã ikatu oimeraẽ modelo oimeraẽ me’ẽhára mba’e.',
  'tiers.providerLead':
    'Modelo {provider} ome’ẽva peteĩteĩ tembiaporãme. Eiporavo peteĩ imodelokuéragui ojeporu hag̃ua ko tembiaporãme.',
  'tiers.allRoles': 'Tembiaporã opaite me’ẽhára ndive',
  'tiers.smart': 'Arandu',
  'tiers.smartHint': 'Ohesa’ỹijo tembiapo ha ohai mbohovái.',
  'tiers.medium': 'Ojoja',
  'tiers.mediumHint': 'Ojapo tembiapo hetavéva.',
  'tiers.cheap': 'Pya’e',
  'tiers.single':
    'Chat oipuru {model} opa mba’erã. Ko’ã mbohapy oiko jey reiporavo vove “Ijeheguiete” chat-pe.',
  'tiers.cheapHint': 'Tembiapo hasy’ỹva, hepy’ive’ỹme.',
  'tiers.thinkingHint': 'Chat-pe ojeporavóva oiko raẽ.',
  'tiers.thinkingDevice': 'Ko mba’e’okápe: modelo omoĩ, ndaha’éi ko’ápe.',
  'tiers.acrossHint':
    'Peteĩteĩ tembiaporã ojeporavo opaite ne me’ẽhára apytégui: imbaretevéva "Arandu"-pe guarã, iporãvéva hepýpe "Ojoja"-pe guarã, ihepy’ive’ỹva "Pya’e"-pe guarã. Peteĩteĩ jehenói oho ijehegua me’ẽhárape, ijehegua clave ndive.',
  'tiers.fallback':
    'Ne poravopyre, {model} ({provider}), ndaipóri ko’ág̃a, upévare ko tembiaporãme ojeporu "Ijeheguiete".',
  'tiers.inUse': 'Ojeporúva',
  'tiers.inUseHere': 'Ojeporúva',
  'tiers.inUseElsewhere': 'Ojeporúva: {model} · {provider}',
  'tiers.auto': 'Ijehegui',
  'tiers.chooseHere': 'Eiporavo peteĩ modelo…',
  'tiers.window': '{tokens} token contexto',
  'tiers.count': { one: '{count} modelo oiporãva', other: '{count} modelo oiporãva' },
  'tiers.reused':
    'Ko me’ẽhára oguereko mbohapýgui sa’ive modelo oiporãva, upévare peteĩ modelo ojapo hetave tembiapo.',
  'tiers.updated': 'Lista {date} guive',
  'tiers.refresh': 'Embopyahu lista',
  'tiers.continue': 'Eñepyrũ eñomongeta',
  'use.title': 'Modelo ojeporúva',
  'use.lead':
    'Ojeporu umi modelo emyandýva ko’ápe añoite: “Ijehegui” oiporavo umíva apytégui, ha umíva añoite ojehechauka aplicación-pe. Aty emyandýva oguerahávei umi modelo servidor ombojoapýva ipype.',
  'use.choose': 'Eiporavo modelo',
  'use.needed': {
    one: '{server} oikuave’ẽ {count} modelo. Eiporavo mávapa aplicación oipuru kuaa. Upe peve ojeporu nde voi reiporavóva añoite.',
    other:
      '{server} oikuave’ẽ {count} modelo. Eiporavo mávapa aplicación oipuru kuaa. Upe peve ojeporu nde voi reiporavóva añoite.',
  },
  'use.noChat':
    '{server}-pe ojeporúva apytépe ndaipóri peteĩva oñemongetakuaáva. Eiporavo mba’e modelo-pa aplicación oipuru kuaa.',
  'use.allUsed': {
    one: 'Ojeporu {count} modelo',
    other: 'Ojeporu opavave {count} modelo',
  },
  'use.some': 'Ojeporu: {used} / {total}',
  'use.all': 'Opavave',
  'use.none': 'Ni peteĩ',
  'use.group': 'Eipuru opavave modelo {group} pegua',
  'use.model': 'Eipuru {model}',
  'use.other': 'Aty’ỹre',
  'use.count': '{used} / {total}',
  'use.named': 'Oñemohenda servidor ñembohekópe',
  'use.pinned': 'Ojeipuru meme: ta’ãnga ha ñe’ẽme g̃uarã',
  'unavail.message': '{model} ({tier}) ndaipóri ko clave ndive.',
  'unavail.noBalance': '{model} ({tier}): {provider} cuenta saldo opáma.',
  'unavail.refused': '{model} ({tier}): {provider} nomoneĩri clave.',
  'unavail.action': 'Eiporavo ambue modelo',
  'reason.newest': '{family} ipyahuvéva',
  'reason.newestPreview': '{family} ipyahuvéva, ñeha’ãrã',
  'reason.cheapest': 'hepy’ive’ỹva umi oiporúva herramienta apytépe',
  'reason.priciest': 'hepyvéva, upévare ikatu ikatupyryvéva',
  'reason.middle': 'hepy oĩ ambue mokõi mbytépe',
  'reason.nearest': 'hi’aguĩvéva umi opytáva apytégui',
  'reason.reused': 'peteĩchagua «{tier}» ndive',
  'reason.only': 'modelo oiporãva peteĩñoha',
  'reason.override': 'ne poravopyre',
  'reason.across': '{reason}, iporãvéva ne me’ẽhára apytépe ko tembiaporãme g̃uarã',
  'chat.emptyTitle': '¿Mba’éicha ikatu roipytyvõ?',
  'chat.voiceMessage': "Ñe'ẽ marandu",
  'chat.notHere':
    "Ko ñomongeta ndaipóri ko mba'e'ápe. Ñomongeta oñeñongatu kundahárape oñemoheñói haguépe: peteĩ juajuha ombojuruja chupe upépe añoite.",
  'chats.stops': 'Ñembohovái ojehai gueteri. Péva ombopyta.',
  'chat.emptyLead':
    'Eporandu oimeraẽ ñe’ẽme. Mbohovái hekopete hag̃ua, ñembojuaju, ára térã peteĩ lista ñemohenda, ikatu amomba’apo peteĩ programa michĩ.',
  'chat.try1': '¿Mboy ára opyta ary opa peve?',
  'chat.try2': 'Emohenda ko lista ha enohẽ ojejapojeýva: pera, manzana, higo, manzana, kiwi, pera',
  'chat.try3': 'Chepytyvõ ahai hag̃ua peteĩ “nahániri” porã peteĩ invitación-pe',
  'chat.orchestrate': 'Ejapo peteĩ tembiapo agente graf-pe',
  'chat.orchestrateHint': 'Emombe’u tembiapo agente graf-pe guarã.',
  'chat.orchestrateExample':
    'Embojoja mbohapy ñe’ẽ programación backend-pe guarã:\n1. Embyaty marandu ñe’ẽ ojeporuvéva rehegua\n2. Eiporavo 3 iporavéva, ha avei eiporavo mba’éicha ojehecháta peteĩ ñe’ẽ\n3. Ehecha oñondive ñe’ẽ reiporavóva\n4. Ehejámi crítico-kuéra ohecha jey umi jehecha\n5. Embyaty tembiaporesa peteĩ tabla HTML porãme',
  'chat.settings': 'Ñemboheko',
  'chat.provider': 'Me’ẽhára',
  'chat.auto': 'Ijeheguiete',
  'chat.autoAcross': 'Ijeheguiete opaite me’ẽhára ndive',
  'chat.autoAcrossShort': 'Ijeheguiete · opaite',
  'chat.thinkingFallback': 'Ojepuruva’ekue ({level} ndaipóri ko’ã modelo-pe g̃uarã)',
  'chat.fitDone':
    'Oñemoambue {model}-pe (ovetã ~{window} token): {by} ombohapemi ñemongeta yma guare oike hag̃ua.',
  'chat.fitTooLong':
    'Oñemoambue {model}-pe (ovetã ~{window} token): jepe {by} ombohapemi, ko ñemongeta ipukueterei chupe. Eñepyrũ chat pyahu térã eiporavo modelo ovetã tuichavéva.',
  'chat.fitNone':
    'Ko ñemongeta ipukueterei {model}-pe guarã (ovetã ~{window} token), ha ni peteĩ modelo oñembojoajúva ndaikatúi ombohapemi. Eñepyrũ chat pyahu térã eiporavo modelo ovetã tuichavéva.',
  'chat.runWindow': 'ovetã ~{tokens}',
  'chat.runWindowCompacted': 'ovetã ~{tokens} · oñembyky',
  'chat.fitOverhead':
    '{model} ovetã (~{window} token) michĩeterei pytyvõhára rembiapoukapy ha tembipuru añónte g̃uarã (amo {tokens} token). Eiporavo peteĩ modelo ovetã tuichavéva.',
  'chat.fitOverheadDevice':
    '{model} ovetã (~{window} token) michĩeterei pytyvõhára rembiapoukapy ha tembipuru g̃uarã ko mba’e’okápe (amo {tokens} token). Eiporavo peteĩ modelo ovetã tuichavéva.',
  'chat.noFileWritten': 'Ko mbohováipe ndojehaíri mba’eveichagua marandurenda.',
  'chat.tooSmall': 'michĩeterei ko chat-pe guarã',
  'chat.noToolCalls': 'tembiporu mbo’epy rupive',
  'models.showAll': 'Ehechauka opaite modelo',
  'models.hideUnfit': 'Emokañy umi modelo ndaikatúiva omomba’apo agente',
  'models.hiddenNote':
    'Modelo okañýva ndaikatúiva omomba’apo agente: {count}. Emyandy ehecha hag̃ua mba’érepa; ikatu gueteri eiporavo peteĩ.',
  'models.whyNotChat': 'ndaha’éi modelo chat-pe guarã',
  'models.whyNoTools': 'ndaipóri tembiporu ñehenói',
  'models.whyTooSmall': 'michĩeterei agente-pe guarã',
  'picker.title': 'Eiporavo peteĩ modelo',
  'picker.open': 'Eheka opaite modelo apytépe…',
  'picker.search': 'Eheka modelo',
  'picker.pinned': 'Ojokuáva',
  'picker.recent': 'Ramoguare',
  'picker.pin': 'Ejokua {model}',
  'picker.unpin': 'Eipe’a {model}',
  'picker.none': 'Ndaipóri modelo ojojoguáva “{query}” ndive.',
  'picker.tools': 'tembiporu',
  'picker.vision': 'ta’ãnga',
  'chat.allModels': 'Opaite modelo…',
  'files.add': 'Embojoapy archivokuéra',
  'files.downloadAll': 'Emboguejy opavave (.zip)',
  'files.clear': 'Embogue opaite archivo',
  'files.clearConfirm': 'Embogue piko opaite archivo ko aparatogui? Ndaikatúi oñembojevy.',
  'files.note': 'Archivokuéra opyta ko kundahárape. Pytyvõhára ikatu omoñe’ẽ ha ohai ipyahúva.',
  'files.tooLarge': '{name} tuichave {mb} MB-gui, upévare noñembojoapýi.',
  'files.tooManyPixels': '{name} oguereko hetave {mp} megapíxel-gui, upévare noñembojoapýi.',
  'files.originalNotKept':
    '{name} tuichave {mb} MB-gui, upévare ko mba’e’okápe oñeñongatu iñe’ẽ añoite - ijypykue noñeñongatúi.',
  'files.quota':
    'Ko kundahára ndoguerekovéima tenda {name}-pe g̃uarã. Embogue mbovymi archivo ha eñeha’ã jey.',
  'files.failed': 'Ndaikatúi oñeñongatu {name}.',
  'files.zipTooLarge':
    'Archivokuéra oñondive ohasa {mb} MB: hetaiterei peteĩ archivo ñembyatypyrãme ko kundahárape. Emboguejy peteĩteĩ.',
  'files.zipFailed': 'Ndaikatúi ojejapo archivo ñembyatypyre.',
  'pdf.scanSeen': 'Ta’ãnga · kuatiarogue pytyvõhára ohecháva: {shown} {total}-gui',
  'pdf.scanNoImages': 'Ta’ãnga · ko modelo ndolee ta’ãngakuéra, upéicha pytyvõhára ndohechái',
  'pdf.mixedSeen': 'Kuatiarogue ta’ãngapyre pytyvõhára ohecháva ta’ãngaramo: {shown} {pages}-gui',
  'pdf.mixedNoImages': 'Kuatiarogue ta’ãngapyre ko modelo ndaikatúiva olee: {pages}',
  'pdf.scanReading': 'Oñemoñe’ẽ ta’ãnga {name}: kuatiarogue {page} {total}-gui',
  'pdf.scanStop': 'Pyta',
  'pdf.scanUnreadable':
    'Ko PDF ha’e ta’ãnga, ha ni peteĩ kuatiarogue ndaikatúi oñemoñe’ẽ ta’ãngaramo.',
  'pdf.scanProtected':
    'Ko PDF oguereko ñe’ẽñemi térã jejoko, upévare ndaikatúi oñemoñe’ẽ ko’ápe ikuatiarogue ta’ãngaguáva. Peteĩ kópia oñeñongatúva jejoko’ỹre (techapyrãramo, oñembokuatiáva PDF-ramo) ikatu oñemoñe’ẽ.',
  'pdf.scanStopped': 'Ojepyta: {name}-gui ndojeikeréi mba’eve.',
  'pdf.failed': 'Ndaikatúi oñemoñe’ẽ ko PDF. Ikatu oñembyai, oñemo’ã ñe’ẽñemíme térã tuichaiterei.',
  'att.noImages':
    'Ñemongeta modelo ndaikatúi omoñe’ẽ ta’ãnga. Eiporavo ambue modelo Ñembohekópe, térã emombe’u ta’ãnga ñe’ẽme.',
  'att.noFiles': 'Ñemongeta modelo ndaikatúi omoñe’ẽ ko’ãichagua archivo. Emboja uvei imoñe’ẽrã.',
  'img.title': 'Ta’ãngakuéra',
  'img.lead':
    'Pytyvõhára ikatu ojapo ta’ãnga peteĩ me’ẽhára oñembojoajúva ta’ãnga modelo rupive. Peteĩteĩva ta’ãnga ojehepyme’ẽ nde clave rupive.',
  'img.leadOff':
    'Pytyvõhára ikatu ojapo ta’ãnga peteĩ me’ẽhára oñembojoajúva ta’ãnga modelo rupive (peteĩteĩva ta’ãnga ojehepyme’ẽ nde clave rupive), nde servidor voi rupive térã ko mba’e’okápe.',
  'img.leadServer':
    'Pytyvõhára ojapo ta’ãnga nde servidor {server} ta’ãnga modelo rupive. Omba’apo upépe: ni peteĩ me’ẽhára ndohepyme’ẽukái nde clave rehe.',
  'img.leadGateway':
    'Pytyvõhára ojapo ta’ãnga peteĩ Workers AI ta’ãnga modelo rupive nde Cloudflare AI Gateway-rupi. Cloudflare ombohepyme’ẽ nde cuenta-pe.',
  'img.leadDevice':
    'Pytyvõhára ojapo ta’ãnga {model} rupive ko mba’e’okápe. Omba’apo ko’ápe: hepyme’ẽ’ỹ, ha internet’ỹre modelo oñemboguejy rire.',
  'img.off': 'Ogue',
  'img.model': 'Ta’ãnga modelo',
  'img.auto': 'Ijeheguiete: {model}',
  'img.none':
    'Me’ẽhára oñembojoajúva apytépe avave ndaikatúi ojapo ta’ãnga ko’ápe. Google AI, OpenAI, OpenRouter ha Cloudflare AI Gateway ikatu.',
  'img.noModel': 'Ko {provider} clave ndoguerekói ni peteĩ ta’ãnga modelo.',
  'img.pictures': 'Ajerurõ peteĩ ta’ãnga',
  'img.picturesAsk': 'Eporandu chéve',
  'img.picturesGenerate': 'Ejapo tapiaite',
  'img.picturesDraw': 'Eta’ãngaha’i tapiaite',
  'img.picturesNote':
    '«Eporandu chéve»: peteĩ jey peteĩteĩ chat-pe, pytyvõhára oporandu ojapótapa ta’ãnga (oipuru ko clave ta’ãnga cuota) térã ohaíta SVG ramo.',
  'img.picturesNoteServer':
    '«Eporandu chéve»: peteĩ jey peteĩteĩ chat-pe, pytyvõhára oporandu ojapótapa ta’ãnga (nde servidor ojapo) térã ohaíta SVG ramo.',
  'img.picturesNoteGateway':
    'Eporandu chéve: peteĩ jey peteĩ ñemongetápe, pytyvõhára oporandu ojapótapa ta’ãnga (nde gateway ojapo, Cloudflare ombohepyme’ẽ) térã ohaíta SVG ramo.',
  'img.picturesNoteDevice':
    '«Eporandu chéve»: peteĩ jey peteĩteĩ chat-pe, pytyvõhára oporandu ojapótapa ta’ãnga (ojejapo ko mba’e’okápe, hepyme’ẽ’ỹ) térã ohaíta SVG ramo.',
  'img.deviceNote':
    'Ta’ãnga ojapo {model} ko mba’e’okápe: pe ñemombe’u noñemondói mamove, ha ndojehepymeẽi. Peteĩ ta’ãnga oguereko 384 × 384 píxel ha oipyhy mbovy aravo’i; chat ohechauka mboy ojejapóma, “Ejoko” reheve.',
  'img.deviceNoteCpu':
    'Ta’ãnga ojapo {model} ko mba’e’okápe: pe ñemombe’u noñemondói mamove, ha ndojehepymeẽi. Peteĩ ta’ãnga oguereko 512 × 512 píxel ha oipyhy mbovy aravo’i; chat ohechauka mboy ojejapóma, “Ejoko” reheve.',
  'img.deviceNote512':
    'Ta’ãnga ojapo {model} ko mba’e’okápe: pe ñemombe’u noñemondói mamove, ha ndojehepymeẽi. Peteĩ ta’ãnga oguereko 512 × 512 píxel ha oipyhy mbovy aravo’i; chat ohechauka mboy ojejapóma, “Ejoko” reheve.',
  'img.deviceNote1024':
    'Ta’ãnga ojapo {model} ko mba’e’okápe: pe ñemombe’u noñemondói mamove, ha ndojehepymeẽi. Peteĩ ta’ãnga oguereko 1024 × 1024 píxel ha oipyhy mbovy aravo’i; chat ohechauka mboy ojejapóma, “Ejoko” reheve.',
  'img.deviceOffer':
    'Ta’ãnga ikatu avei ojejapo ko mba’e’okápe, proveedor’ỹre ha ndojemondói mba’eve: emboguejy {model} ({size}) iguýpe, upéi eiporavo “{option}” yvate. Omba’apo chip gráfico-pe ha oipyhy mbovy aravo’i peteĩ ta’ãngápe.',
  'img.deviceModel': 'Modelo ko mba’e’okápe',
  'img.deviceOfferCpu':
    'Ta’ãnga ikatu avei ojejapo ko mba’e’okápe, proveedor’ỹre ha ndojemondói mba’eve: emboguejy {model} ({size}) iguýpe, upéi eiporavo “{option}” yvate. Omba’apo procesador-pe ha oipyhy mbovy aravo’i peteĩ ta’ãngápe.',
  'img.deviceAbsent':
    'Ta’ãnga ojejapova’erã ko mba’e’okápe, {model} katu ndaipóri ko’ápe - oñembogue, navegador omopotĩ térã ambue mba’e’oka. Emboguejy iguýpe térã eiporavo peteĩ proveedor: upe peve ndojejapói ta’ãnga.',
  'img.deviceMaking': 'Ta’ãnga ojejapo ko mba’e’okápe: {percent}%',
  'img.deviceLoading': 'Ojehupi {model} ko mba’e’okápe…',
  'img.references':
    'Peteĩ ta’ãnga nde rehegua térã peteĩ mba’e ehechaukáva rehegua (peteĩ foto rembojoajúva, peteĩ ta’ãnga nde archivo-gui), pytyvõhára omondo upe ta’ãnga {provider}-pe ñemombe’u ndive, ojogua hag̃ua chupe.',
  'img.noReferences':
    'Ko modelo ta’ãnga omba’apo ñe’ẽ añoitére: ndaikatúi oipuru peteĩ foto rembojoajúva, upévare peteĩ ta’ãnga nde rehegua ndojoguamo’ãi nderehe.',
  'img.refused': 'Ta’ãnga noñemoheñóiri. {reason}',
  'search.title': 'Ñeheka ñandutípe',
  'search.lead':
    'Pytyvõhára ikatu oheka ñandutípe peteĩ porandu oikotevẽ jave marandu ko’ãgaguáva. Umi ojejuhúva ojehechauka hembiapo guýpe ha mbohovái ohechauka mamógui ou; peteĩ ojejuhúva ojeipe’a peteĩ tendagua pyahúpe. Aplicación voi ndogueru mba’eve kuatiarogue.',
  'search.on': 'Eheka ñandutípe',
  'search.model': 'Modelo oheka va’erã',
  'search.noModel': 'Ko {provider} clave ndorekói modelo ikatúva oheka.',
  'search.sends':
    'Peteĩ ñeheka omondo {provider}-pe porandu pytyvõhára ohaíva añónte - araka’eve nde ñemongeta térã nde marandurenda - nde {provider} clave ndive.',
  'search.costGoogle':
    'Peteĩteĩ ñeheka ha’e peteĩ ñehenói mbykymi Gemini-pe Google Search ndive. Google tarifa rei omoneĩ 20 ñeheka rupi ára ha modelo ha clave rupi; oĩ modelo ha cuenta pyahu ndorekóiva ñeheka rei.',
  'search.costAnthropic':
    'Anthropic ohepyme’ẽuka 10 USD 1.000 ñeheka rehe. Cuenta sãmbyhyhára ikatu omboguete ñeheka ñandutípe.',
  'search.costOpenai':
    'OpenAI ohepyme’ẽuka 10 USD 1.000 ñeheka rehe peteĩ modelo oñepy’amongetáva ndive, 25 USD hese’ỹre.',
  'search.costOpenrouter':
    'OpenRouter ohepyme’ẽuka peteĩteĩ ñeheka nde crédito-gui (haimete 0,007 USD Exa ñeheka ndive), modelo rei ndive avei.',
  'search.costKimi': 'Moonshot AI ohepyme’ẽuka 0,005 USD peteĩ ñeheka rehe.',
  'search.costQwen':
    'Model Studio ohepyme’ẽuka peteĩteĩ ñeheka: 10 USD 1.000 rehe Singapur-pe, haimete 0,57 USD 1.000 rehe Beijing-pe.',
  'search.tokens':
    'Modelo ñeheka token oñembojoapy; ojepapa mbohovái jeporúpe, ñeheka repykuéra katu nahániri.',
  'search.failed': 'Ñeheka ñandutípe ndojejapói ({model}). {reason} Mbohovái oho tenonde hese’ỹre.',
  'search.quota':
    'Ko modelo ñeheka cuota ko clave ndive opáma ko’ágã ({status}), térã clave plan ndorekói.',
  'search.notOffered':
    'Ko modelo ndaipóri ko clave peguarã ({status}): eiporavo ambue modelo ñeheka peguarã.',
  'search.disabled': 'Ñeheka ñandutípe oñembogue ko cuenta peguarã; isãmbyhyhára ikatu omyandy.',
  'search.action': 'Ñeheka ñemboheko',
  'voice.title': "Ñe'ẽ",
  'voice.lead': "Eñe'ẽ ehai rangue, ha ehendu umi mbohovái.",
  'voice.stt': "Ñe'ẽ jehai",
  'voice.sttNone':
    "Ni peteĩ ne proveedor ndojapói ko'ápe ñe'ẽ jehai (Google, OpenAI, OpenRouter ha Cloudflare AI Gateway ojapo).",
  'voice.sttModel': "Ñe'ẽ jehai modelo",
  'voice.sttSound':
    "Ñe'ẽ oho {provider}-pe ne clave reheve, emoporu jave micrófono térã embojoaju jave peteĩ grabación añoite. Umi mba'e micrófono ohendúva ndopytái ko dispositivo-pe.",
  'voice.sttCostOpenai': "OpenAI ohepyme'ẽka audio minuto rehe: $0.0045 rupi (gpt-transcribe).",
  'voice.sttCostGoogle':
    "Google ohepyme'ẽka audio modelo token jeikeháicha (25 rupi peteĩ segundo-pe); clave gratuita oguereko límite ára ha ára.",
  'voice.sttCostOpenrouter':
    "Ko dispositivo-pe pe grabación oiko WAV archivo-ramo; OpenRouter ombohasa modelo reiporavóva proveedor-pe, ha ojejerure chupe ohai haĝua oje'éva añoite. Ojepaga upe modelo audio jeikeháicha, OpenRouter he'iháicha hepykue.",
  'voice.dictation': "Ñe'ẽ jehai: micrófono marandu ryru-pe",
  'voice.engine': 'Ohechakuaa',
  'voice.engineProvider': '{provider}, ne clave reheve',
  'voice.engineGateway': 'Nde Cloudflare AI Gateway',
  'voice.engineBrowser': "Kundaharaha ñe'ẽ servicio",
  'voice.engineBrowserNote':
    "Kundaharaha servicio ndive ne ñe'ẽ oho kundaharaha apohára-pe — Google Chrome-pe, Apple Safari-pe — ndaha'éi proveedor nde rembojoajúva-pe.",
  'voice.readTitle': "Moñe'ẽ hatã",
  'voice.read': 'Votõ Ehendu opa mbohovái-pe',
  'voice.readBy': "Omoñe'ẽ",
  'voice.readDevice': "Ko dispositivo ñe'ẽ (rei)",
  'voice.readDeviceNote':
    "Kundaharaha ñe'ẽ hetavéva oĩ ko dispositivo-pe ha omba'apo red'ỹre; peteĩ en línea (oñemarkáva) omondo jehai kundaharaha apohára-pe.",
  'voice.online': 'en línea',
  'voice.readProvider': "{provider} ñe'ẽ",
  'voice.readClone': 'Ne ñe’ẽ ko mba’e’okápe',
  'voice.readModel': "Peteĩ modelo ñe'ẽ rehegua ko mba'e'okápe",
  'voice.cloneNote':
    '{voice} omoñe’ẽ inglés-pe ko mba’e’okápe: ndojemondói mba’eve. Ambue ñe’ẽ omoñe’ẽ mba’e’oka ñe’ẽ iguýpe. Peteĩha pehẽ oipyhy aravo.',
  'voice.modelNote':
    "{model} omoñe'ẽ ko mba'e'okápe ñe'ẽ poravopyrépe: mba'eve ndojeguerahaukái, ha ndahepýi. Ñe'ẽ ndoguerekóiva omoñe'ẽ mba'e'oka ñe'ẽ iguýpe. Peteĩha pehẽ ohasa sapy'ami.",
  'voice.cloneOther': 'Ne ñe’ẽ ko mba’e’okápe oñe’ẽ inglés-pe añoite: kóva omoñe’ẽ mba’e’oka ñe’ẽ.',
  'voice.modelOther': "{model} ndoñe'ẽi ko ñe'ẽme: omoñe'ẽ mba'e'oka ñe'ẽ.",
  'voice.readSends': 'Mbohovái jehai oho {provider}-pe ne clave reheve opa jey rejopy jave Ehendu.',
  'voice.readSendsServer':
    'Mbohovái jehai oho nde servidor {provider}-pe opa jey rejopy jave Ehendu.',
  'voice.readSendsGateway':
    'Mbohovái jehai ohasa nde Cloudflare AI Gateway rupi opa jey rejopy jave Ehendu.',
  'voice.sttSoundGateway':
    "Ñe'ẽ ohasa nde Cloudflare AI Gateway rupi, reipuru jave micrófono térã embojoaju jave peteĩ grabación añoite. Umi mba'e micrófono ohendúva ndopytái ko mba'e'okápe.",
  'voice.sttCostCloudflare':
    'Workers AI ombohepyme’ẽ audio aravo’i rehe: amo $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI ombohepyme’ẽ moñe’ẽrã oñemoñe’ẽva rehe: $0.015 (aura-1) térã $0.030 (aura-2) su’ái mil rehe.',
  'voice.ttsModel': "Jehai ñe'ẽme modelo",
  'voice.ttsCostOpenai':
    "OpenAI ohepyme'ẽka jehai oñemoñe'ẽva rehe: $0.015 rupi minuto-pe (gpt-4o-mini-tts), $15 peteĩ millón letra rehe (tts-1).",
  'voice.ttsCostGoogle':
    "Google ohepyme'ẽka ñe'ẽ modelo token osẽháicha; clave gratuita oguereko límite ára ha ára.",
  'voice.voice': "Ñe'ẽ",
  'voice.voiceDefault': "kundaharaha ñe'ẽ ijypykuéva",
  'voice.noDeviceVoice':
    "Ko kundaharaha ndoguerekói ñe'ẽ ko ñe'ẽ rehegua: mbohovái oñemoñe'ẽ ñe'ẽ ijypykuéva reheve.",
  'voice.cannotRead':
    "Ko kundaharaha ndaikatúi omoñe'ẽ hatã. Eiporavo proveedor ñe'ẽ, térã ambue kundaharaha.",
  'voice.failed': "Ñe'ẽ jehai ndoikói: {reason}",
  'voice.ttsCostLocal': 'Hepyme’ẽ’ỹ: nde servidor voi omoñe’ẽ.',
  'voice.readFallback':
    'Nde servidor ndombohováiri, upévare ko mbohovái oñemoñe’ẽ ko mba’e’oka ñe’ẽme.',
  'voice.readReplaced':
    '{provider} ndorekói ñe’ẽ ko’ág̃a, upévare ko mbohovái oñemoñe’ẽ ambue ñe’ẽme.',
  'voice.readFailed': "Moñe'ẽ hatã ndoikói: {reason}",
  'voice.notTranscript':
    "Pe modelo ndombohováiri oje'éva jehaípe: eiporavo ambue modelo ñe'ẽ jehai Ñemboheko → Ñe'ẽ-pe.",
  'voice.unreadable': "Ko kundaharaha ndaikatúi omoñe'ẽ pe grabación.",
  'voice.tooLong': "Pe grabación ipukuve 5 aravo'ívagui.",
  'voice.pendingStt':
    "Ñe'ẽ jehai {model} rupi oñemboheko, ha ndaipóri gueteri ko mba'e'ápe: dictado ha modo «Peteĩteĩ» oñemboguejy peve ndojapói.",
  'voice.pendingRead':
    "Moñe'ẽ hatã {model} rupi oñemboheko, ha ndaipóri gueteri ko mba'e'ápe: oñemboguejy peve, mba'e'apo ñe'ẽ omoñe'ẽ.",
  'voice.pendingSetup':
    "{model}, ojeiporavova Ñemboheko → Ñe'ẽme, ndaikatúi omba'apo ko mba'e'ápe: eiporavo ambue modelo upépe.",
  'voice.pendingAction': "Ñe'ẽ ñemboheko",
  'talk.title': 'Ñemongeta',
  'talk.lead':
    'Eñe’ẽ nde po’ỹre: pytyvõhára ohendu, ombohovái hatã ha ohendu jey. Ojejéva opyta chat-pe moñe’ẽrã ramo. Ñe’ẽpu noñeñongatúi.',
  'talk.on': 'Ñemongeta ñe’ẽ rupive',
  'talk.way': 'Mba’éichapa eñe’ẽta',
  'talk.wayLive': 'Google AI transmisión',
  'talk.wayChain': 'Ñe’ẽ jehechakuaa ha moñe’ẽ hatã',
  'talk.price': 'Haimete {price} peteĩ aravo’ípe',
  'talk.priceUnder': 'Michĩve {price}-gui peteĩ aravo’ípe',
  'talk.soundLive': 'Ñe’ẽpu oho Google AI-pe nde clave reheve, ha Google ombohovái hatã.',
  'talk.soundSent': 'Ñe’ẽpu oñemondo {provider}-pe nde clave reheve ojehai hag̃ua.',
  'talk.soundServer': 'Ñe’ẽpu oñemondo nde servidor-pe, {provider}, ojehai hag̃ua.',
  'talk.soundGateway': 'Ñe’ẽpu ohasa nde Cloudflare AI Gateway rupi ojehai hag̃ua.',
  'talk.soundHere': 'Ñe’ẽ ojehechakuaa ko tembiporúpe, ha iñe’ẽpu noñemondói mamove.',
  'talk.readBy': '{provider} omoñe’ẽ hatã ñembohovái ha ohupyty ijehaipy.',
  'talk.readBrowser': 'Nde kundahára ñe’ẽnguéra omoñe’ẽ ñembohovái.',
  'talk.readHere': 'Peteĩ modelo de voz ko tembiporúpe omoñe’ẽ ñembohovái.',
  'talk.none':
    'Eñe’ẽ hag̃ua ápe, embojuaju Google AI térã peteĩ me’ẽhára ohechakuaáva ñe’ẽ, térã emboguejy peteĩ modelo de habla.',
  'talk.name': 'Pytyvõhára réra',
  'talk.nameHint': 'Ikatu ehenói upéva rupive. Nandi: téra’ỹre.',
  'talk.silence': 'Emohu’ã kirirĩ rire',
  'talk.max': 'Ñemongeta ipukuvéva',
  'talk.minutes': '{count} min',
  'talk.strict': 'Peteĩ “héẽ” ñe’ẽme oikotevẽ avei peteĩ papapy',
  'talk.strictHint':
    'Ñemongetápe ere “héẽ” ha papapy rehendúva; Peteĩteĩ-pe peteĩ votõ añónte omoneĩ.',
  'talk.needsPress': 'Kóva omoneĩ peteĩ votõ añónte: “héẽ” ere hag̃ua ndoikói.',
  'talk.bargeIn': 'Ombyty moñe’ẽ ñe’ẽ rupive',
  'talk.bargeInOff': 'Oñembogue',
  'talk.bargeInOffHint':
    'Micrófono oñemboty oñemoñe’ẽ aja peteĩ ñembohovái. Botõ “pyta” omohu’ã moñe’ẽ.',
  'talk.bargeInAuto': 'Arandu',
  'talk.bargeInAutoHint':
    'Eñe’ẽ meme peteĩ térã mokõi segundo emombyta hag̃ua moñe’ẽ ha eñe’ẽ aplicación ohendu jave: ere vaekue moñe’ẽ ári noñemondói. Peteĩ ñe’ẽ mbyky’i ikatu ndohupytýi, ha ñe’ẽ hatãve’imíva parlante-gui ikatu nomombytái voi. Oĩ ñe’ẽ, aparato mba’éva, ndikatúiva ndive oikuaa mba’épa nde ñe’ẽ: upérõ micrófono opyta oñembotýva. Moñe’ẽ ryapu ou jey tapykueterei jave, heta parlante Bluetooth-pe ojehuháicha, nde ñe’ẽ nomombytái: eiporu botón omombytáva.',
  'talk.bargeInAlways': 'Akóinte',
  'talk.bargeInAlwaysHint': 'Apysápe jeguareve. Parlante rupive pytyvõhára ohendu ijehe.',
  'talk.tasks': 'Heta mbaʼe oñondive',
  'talk.tasksHint':
    '3 peve tembiapo ombaʼapo tapykuépe reñeʼẽ aja. Peteĩteĩ oporandu omoambue mboyve mbaʼe, ha ikatu reporandu mbaʼéichapa oho térã rejoko. Mboguepyre: peteĩ mbaʼe peteĩ jey.',
  'talk.tasksHintOne':
    'Tembiapo ombaʼapo tapykuépe reñeʼẽ aja, peteĩ peteĩ: ambuekuéra ohaʼarõ hiʼára. Peteĩteĩ oporandu omoambue mboyve mbaʼe, ha ikatu reporandu mbaʼéichapa oho térã rejoko.',
  'talk.taskTokens': 'Token presupuesto tembiapo peg̃uarã',
  'talk.taskTokensHint':
    'Opaite tembiapo peteĩ ñemongeta pegua oñondive. Opávo, oñeporandúta ndéve oñemotenondépa.',
  'talk.tokens': '{tokens} token',
  'talk.tokensNone': 'Límite ỹre',
  'talk.autopilot': 'Piloto automático ñemongetápe',
  'talk.autopilotHint':
    'Tembiapo ojapo porandu’ỹre, avei ndaikatúiva ojevy. Peteĩ kyhyje’ỹrã ojehechauka peteĩ jey.',
  'talk.consentTitle': 'Oñemondóta ñe’ẽpu {provider}-pe?',
  'talk.consentKept': 'Ñe’ẽpu noñeñongatúi. Ojejéva oiko chat marandu katuíramo.',
  'talk.consentAllow': 'Emoneĩ ha eñepyrũ',
  'talk.autoTitle': 'Oiko piloto automático-pe',
  'talk.autoSoon': 'Ojapóta momarandu rire ndereñe’ẽiramo. Ere “{stop}” ejoko hag̃ua.',
  'talk.autoIn': 'Ojapóta {seconds} s-pe ndereñe’ẽiramo. Ere “{stop}” ejoko hag̃ua.',
  'talk.stop': 'Pyta',
  'talk.errorKey': '{provider} clave ndaipóri térã oñembotove. Ehecha “Me’ẽhára”-pe.',
  'talk.errorOffline': 'Nereimeihína línea-pe. Ñemongeta oikotevẽ ñanduti.',
  'talk.errorStart': 'Ndaikatúi oñepyrũ ñemongeta.',
  'talk.modes':
    "Peteĩteĩ modo ñe'ẽ rehegua ojepe'a ibotón teéva rupive marandu koty guýpe. Ko'ápe ojehecha mba'épa oiporu peteĩteĩ.",
  'talk.change': 'Emoambue',
  'set.title': 'Ñemboheko',
  'set.back': 'Eho jey chat-pe',
  'set.closeConfirm': '¿Emboty eñongatu’ỹre? Pe ehaíva formulario-pe okañýta.',
  'set.language': 'Ñe’ẽ',
  'set.languageAuto': 'Ijehegui: {language}',
  'set.appearance': 'Jehecha',
  'set.appearanceStandard': 'Ojepurúva',
  'set.appearanceGlass': 'Vidrio',
  'set.appearancePaper': 'Kuatia',
  'set.appearanceContrast': 'Joavy tuicháva',
  'set.appearanceNote':
    "Vidrio oiko hũ ijeheguiete ne dispositivo ojerurúramo sa'ive hesakã térã hetave joavy.",
  'set.providers': 'Me’ẽhárakuéra',
  'set.operator': 'Ombohovái chat-pe',
  'set.useForChat': 'Eipuru chat-pe',
  'set.connected': 'Ojoajúma',
  'set.connect': 'Embojoaju',
  'set.recheck': 'Ehechajey clave',
  'set.replaceKey': 'Emoambue clave',
  'set.keyOk': 'Clave omba’apo.',
  'set.remove': 'Enohẽ clave',
  'set.removeConfirm': '¿Renohẽtapa {provider} clave ko aparato-gui?',
  'set.models': 'Modelokuéra',
  'set.subagents': 'Agente pytyvõhára',
  'set.subagentsLead':
    "Pytyvõhára ikatu omoñepyrũ ambue pytyvõhára peteĩ tembiapo pehẽnguépe. Omba'apo umi modelo peteĩchaguápe, oipuru ko chat viru ha oporandu oñemoambue mboyve, pytyvõhára ojapoháicha.",
  'set.tools': 'Tembiporu',
  'set.toolsLead':
    'Mba’éichapa pytyvõhára ojapo ijeheguiete. Embogue peteĩ mba’e ha ndoguerekomo’ãi.',
  'set.runJs': 'JavaScript momba’apo',
  'set.runJsLead': 'Papapy hekopete, arange ha marandu ñehesa’ỹijo. Ndoikéi ñandutíme.',
  'set.runSql': 'Tabla SQL',
  'set.runSqlLead':
    'Marandurenda mandu’ápe oñembyaty, oñembojoaju ha oñemohenda hag̃ua. Opyta peteĩ tembiapo aja.',
  'set.workspace': 'Archivokuéra',
  'set.workspaceLead':
    'Pytyvõhára omoñe’ẽ ne marandurenda ha oñongatu ipyahúva. Opyta ko tembipurúpe. Embogue rire ndoipe’amo’ãi mba’eve.',
  'set.webFetch': 'Ñanduti renda moñe’ẽ',
  'set.webFetchLead': 'Pytyvõhára oipe’a kuatiarogue ha omoñe’ẽ.',
  'set.hosts': 'Tenda kundaharape',
  'set.hostsNote':
    '{wildcard} ojaho’i dominio-ra’y. Navegador guive ikatu oñemoñe’ẽ umi tenda ohejáva upéva año.',
  'set.hostsNoteAccess':
    '{wildcard} ojaho’i dominio-ra’y. Ikatu oñemoñe’ẽ umi tenda ohejáva upéva térã nde emoneĩhápe extensión año.',
  'set.hostsSecret': 'Kóva ojogua ñe’ẽñemi térã llave.',
  'set.onlyAllowed': 'Ñemoneĩmbyre año',
  'set.anySite': 'Oimeraẽva',
  'set.anySiteWarn':
    'Upéicharõ pytyvõhára omoñe’ẽkuaa oimeraẽ tenda público, ha peteĩ kuatiaroguépe ikatu oĩ moñe’ẽrã ojehaíva omotenonde hag̃ua chupe.',
  'set.hostBad': 'Ehai peteĩ tenda kundaharape, techapyrã en.wikipedia.org.',
  'set.hostDuplicate': '{host} oĩma tysýipe.',
  'set.hostsFull': 'Tysýi henyhẽma. Eipe’a peteĩ tenda embojoapy hag̃ua ambue.',
  'set.hostLast': 'Tenda paha opyta tysýipe. Ani hag̃ua oñemoñe’ẽ tenda, embogue moñe’ẽ.',
  'set.hostsAsk':
    'Oñeikotevẽramo peteĩ tenda ndaipóriva tysýipe, pytyvõhára oporandúta ñemongetápe.',
  'set.siteFromChat': 'oñemoĩva ñemongetágui',
  'set.keyAdd': 'Embojoapy peteĩ clave',
  'set.keyAddSite': 'Embojoapy peteĩ tenda clave reheve',
  'set.keySites': 'Tenda oguerekóva clave',
  'set.keyHeaders': 'Clave oñemoĩ: {names}',
  'set.keyMissing': 'Ndaipóri clave',
  'set.keyWrites': 'Ikatu omoambue marandu',
  'set.keyListed': 'Tenda osẽta ijeheguiete umi oñemoneĩva tysýipe.',
  'set.keyHow': 'Mba’éichapa oñemondo',
  'set.keyBearer': 'Token Bearer',
  'set.keyCustom': 'Cabecera nemba’éva',
  'set.keyToken': 'Token',
  'set.keySaved': 'Oñeñongatu',
  'set.keyReplace': 'Emyengovia hag̃ua, ehai peteĩ pyahu.',
  'set.keyPrivate': 'Pytyvõhára ndohechái clave. Oñemondo {host}-pe añoite.',
  'set.keyPrivateSite': 'Pytyvõhára ndohechái clave. Oñemondo ko tendápe añoite.',
  'set.keyCors': 'Ko’ápe omba’apo umi servicio omoneĩva mba’ejerure navegador-gui añoite.',
  'set.keyCorsAccess':
    'Peteĩ servicio nomoneĩriva mba’ejerure navegador-guigua g̃uarã, eipe’a itenda peteĩ pestaña-pe ha emoneĩ upépe extensión.',
  'set.keyMoreHeader': 'Embojoapy ambue cabecera',
  'set.keyRemoveHeader': 'Eipe’a cabecera',
  'set.keyWrite': 'Emoneĩ oñemoambue hag̃ua marandu',
  'set.keyWriteNote':
    'Ndaupéichairõ pytyvõhára ikatu omoñe’ẽ añoite. Moambue oñemoañete ñemongeta rembiapoukapy jepiguáre.',
  'set.keyDeleteSite': 'Embogue tenda',
  'set.keyDelete': 'Embogue clave',
  'set.keyDeleteAsk': 'Emboguépa {host}? Oñemboguéta avei iclave.',
  'set.keyDeleteLast':
    '{host} ha’e tenda oñemoneĩva peteĩnte, upévare opyta tysýipe. Oñembogue clave añoite.',
  'set.keyBadHost': 'Ehai peteĩ kundaharapetépe, techapyrã api.example.com, * ỹre.',
  'set.keyHasOne': '{host} oguerekóma peteĩ clave.',
  'set.keyTooMany': '{max} tendánte ikatu oguereko clave.',
  'set.keyNoToken': 'Ehai token.',
  'set.keyNoName': 'Ehai cabecera réra.',
  'set.keyBadName': '{name} ndaha’éi cabecera réra.',
  'set.keyRefusedName': 'Navegador ndohejái oñemoĩ {name}.',
  'set.keyTwice': '{name} ojehai mokõi jey.',
  'set.keyNoValue': 'Ehai cabecera valor.',
  'set.keyBadValue': 'Peteĩ valor ha’e peteĩ línea tai latino, papapy ha ta’ãnga’i reheguáva.',
  'set.keyManyHeaders': '{max} cabecera peve peteĩ tendápe g̃uarã.',
  'set.keyNotSaved': 'Ndaikatúi oñeñongatu clave.',
  'chat.siteBlocked':
    '{host} ndombohováiri navegador-pe. Ko’ápe omba’apo umi servicio omoneĩva mba’ejerure navegador-gui añoite; ikatu avei tenda ndoikói.',
  'chat.siteBlockedAccess':
    '{host} ndombohováiri. Nomoneĩriramo mba’ejerure navegador-guigua, eipe’a peteĩ pestaña-pe ha emoneĩ upépe extensión; ikatu avei tenda ndoikói.',
  'chat.siteBlockedWrite': 'Ikatu moambue ojejapo jepe: ehecha tendápe eha’ã jey mboyve.',
  'set.siteListFull':
    'Tenda tysýi henyhẽma, upévare {host} noñeñongatúi. Ko’ág̃a pytyvõhára ikatu omoñe’ẽ, ha upe rire oporandu jey.',
  'set.siteNotSaved':
    'Ndaikatúi oñemoĩ {host} tenda tysýipe. Ko’ág̃a pytyvõhára ikatu omoñe’ẽ, ha upe rire oporandu jey.',
  'set.ask': 'Porandu ndéve g̃uarã',
  'set.askLead': 'Pytyvõhára ikatu oporandu ndéve ofaltárõ chupe peteĩ mba’e.',
  'set.approvals': 'Ñemoneĩ',
  'set.approvalsLead':
    'Araka’épa oporandúta ojapo mboyve peteĩ mba’e. Upéva voi ikatu emoambue ñemongetápe.',
  'set.data': 'Ne marandu',
  'set.dataText':
    'Umi clave, chat ha ñemboheko opyta ko navegador-pe. Ne marandu oho umi me’ẽhára imodelo ombohováivape chat-pe añoite, peteĩteĩ ijehegua clave ndive.',
  'set.dataFiles':
    'Archivo rembojoapýva ha pytyvõhára ohaíva oñeñongatu avei ko kundahárape, ha oñembogue opaite ambue mba’e ndive.',
  'set.deleteAll': 'Embogue opa mba’e ko aparatope',
  'set.deleteAllText':
    'Oipe’a ko navegador-gui nde clave, ne ñe’ẽnguéra, modelo lista ha ñemboheko, ha aplicación kópia internet’ỹva. Proveedor-kuéra ndoñongatúi mba’eve.',
  'set.deleteAllConfirm':
    'Embogue piko nde clave, ne ñe’ẽnguéra, modelo lista ha ñemboheko ko aparatogui? Ndaikatúi oñembojevy.',
  'legal.note': "Rei ha código ojepe'áva, oñeme'ẽ ojejapo haguéicha, garantía'ỹre.",
  'legal.terms': "Mba'éichapa ojeporu",
  'legal.support': 'Eipytyvõ tembiapópe',
  'set.deleteAllGo': 'Embogue opavave',
  'set.deleteHeld':
    'Ndoguepái gueteri opa mba’e: nde dato ojeporu gueteri. Emboty aplicación ambue tenda ha ovetã, ha pe ñembogue oñemohu’ãta ijeheguiete.',
  'bk.backUpFirst': 'Ejapo raẽ peteĩ copia',
  'bk.title': 'Copia de seguridad',
  'bk.lead':
    'Peteĩ archivo añoite ne chat-kuéra, ne ñemboheko, umi modelo eiporavóva, ne katupyrykuéra ha ne servidor MCP-kuéra reheve – ha, reipotáramo, ne archivo ha ne clave-kuéra. Eñongatu ko navegador okápe: Archivos-pe, peteĩ nube-pe térã peteĩ computadora-pe.',
  'bk.ios':
    'iPhone ha iPad-pe, peteĩteĩ aplicación copia pantalla de inicio-pe oguereko ijupe guáva clave, chat ha archivo: peteĩ copia emoĩjeýva oñepyrũ nandi, ha peteĩ copia reipe’áramo oñembogue opa oguerekóva. Rehasa hag̃ua peteĩ copia pyahúpe, ejapo peteĩ copia de seguridad itujávape ha emoĩjey ipyahúpe.',
  'bk.last': 'Copia paha: {date}',
  'bk.never': 'Copia paha: ndaipóri gueteri',
  'bk.backUp': 'Ejapo copia de seguridad',
  'bk.restore': 'Emoĩjey peteĩ copia de seguridad-gui',
  'bk.start': 'Reju aplicación ambue copia-gui? Emoĩjey ko’ápe icopia de seguridad.',
  'bk.includeFiles': 'Emoinge umi archivo',
  'bk.filesCount': 'Archivo-kuéra: {count}, {size}',
  'bk.passphraseTitle': 'Clave-kuéra (reipotáramo)',
  'bk.passphrase': 'Ñe’ẽ ñemi',
  'bk.passphraseAgain': 'Ñe’ẽ ñemi jey',
  'bk.passphraseHint':
    'Mbovymíva {min} letra. Mokõi mbohapy ñe’ẽ ojoajúva’ỹ ojemandu’a porã ha hasy oñeguesa hag̃ua.',
  'bk.strength.weak': 'Imbaretekue: ikangy',
  'bk.strength.fair': 'Imbaretekue: mbytépe',
  'bk.strength.strong': 'Imbaretekue: imbarete',
  'bk.noKeys': 'Ñe’ẽ ñemi’ỹre, umi clave ndaipóri ko copia-pe – emoingejeýta umíva emoĩjey rire.',
  'bk.withKeys':
    'Ne clave-kuéra ha umi MCP cabecera valor oike copia-pe, oñemo’ã ko ñe’ẽ ñemípe. Hese’ỹre avave ndaikatúi omoñe’ẽ, ni ko aplicación jepe. Eñongatu ñe’ẽ ñemi archivo-gui mombyry.',
  'bk.oauthNote':
    'Umi jeike servidor MCP-pe ndoikéi araka’eve peteĩ copia-pe: emoĩjey rire, eike jey.',
  'bk.download': 'Emboguejy copia de seguridad',
  'bk.saved': 'Oñeñongatu {name} ramo. Eñongatu ko navegador okápe.',
  'bk.err.short': 'Ñe’ẽ ñemi ipukumi {min} letra-gui.',
  'bk.err.mismatch': 'Mokõivéva ñe’ẽ ñemi ndojojái.',
  'bk.err.files':
    'Ne archivo-kuéra ohasa {mb} MB oñondive: hetaiterei peteĩ copia-pe g̃uarã. Embogue “Emoinge umi archivo” jehechauka, térã embogue raẽ unos archivo.',
  'bk.err.failed': 'Ndaikatúi oñejapo copia de seguridad. Mba’eve ndoñeñongatúi.',
  'bk.restoreLead':
    'Eiporavo peteĩ archivo copia de seguridad ko aplicación ojapova’ekue. Mba’eve ndojehaíri rehecha mboyve mba’épa oĩ ipype.',
  'bk.choose': 'Eiporavo archivo copia',
  'bk.made': 'Ojejapo {date}.',
  'bk.part.chats': 'Chat-kuéra: {count}',
  'bk.part.settings': 'Ñemboheko (nde mba’e oñemyengovéta)',
  'bk.part.settingsOver': 'Ñemboheko (umi oĩva copia-pe omyengovia nde mba’e)',
  'bk.part.models': 'Modelo poravopyre: {count}',
  'bk.part.skills': 'Katupyrykuéra: {count}',
  'bk.part.mcp': 'Servidor MCP-kuéra: {count}',
  'bk.part.memory': 'Jehaipyre: {count}',
  'bk.part.lessons': 'Mbo’epy: {count}',
  'bk.part.bad': 'Ko párte ndohasái umi jehechajey ha opyta okápe.',
  'bk.replaceSkills': 'Emyengovia che katupyry oguerekóva upe téra: {names}',
  'bk.fl.lead': 'Flutter aplicación ojapo. Ko aplicación ndorekóiva okápe opyta:',
  'bk.fl.chatSource':
    'Ñemongeta peteĩ agente ndive servidor-pe, ojevy ñemongeta jepiguáicha: {count}',
  'bk.fl.skillBuiltin': "Katupyry oguerekóva peteĩ katupyry oĩmavape réra ko'ápe: {count}",
  'bk.fl.sse': 'Servidor MCP protocolo HTTP+SSE ymaguarépe: {count}',
  'bk.fl.deviceChat': "Ñemongeta modelo upe mba'e'okápe: emboguejy peteĩ ko'ápe.",
  'bk.fl.backend': "Agente servidor: ko'ápe ndaha'éi me'ẽhára.",
  'bk.fl.look': "Hechapyrã: ko aplicación oñongatu imba'e.",
  'bk.fl.server': 'Nde servidor rape ojevy llave ndive añoite.',
  'bk.fl.gateway': 'Gateway rape ojevy llave ndive añoite.',
  'bk.fl.settings':
    "Flutter aplicación mba'e jepokuaa, iventana contexto ha ivuelta peteĩ paso-pe, upe aparato ñe'ẽ ha modelo ojehaíva pópe.",
  'bk.fl.keysLeft': "Llave ndorekóiva me'ẽhára ko'ápe, opyta okápe: {count}",
  'bk.unread': 'Opyta okápe, pórque ñemyatyrõ ndaikatúi oguerujey: {count}',
  'bk.leftOut': "Ndaipóri marandurendápe, pórque ñemyatyrõ nomoingejeýi va'erã ({count}): {names}",
  'bk.merge':
    'Chat ha archivo-kuéra oñembojoapy nde mba’e ykére, ha mba’eve nde mba’e ndojehaijeýi hi’ári. Peteĩ chat oĩva mokõivévape opyta ipyahuvévape.',
  'bk.keysInside': 'Umi clave oĩ ko copia-pe, oñemo’ã peteĩ ñe’ẽ ñemípe.',
  'bk.keysOutside': 'Umi clave ndaipóri ko copia-pe – emoingejeýta umíva.',
  'bk.keysPassphrase': 'Copia ñe’ẽ ñemi',
  'bk.restoreNow': 'Emoĩjey',
  'bk.restoreNoKeys': 'Emoĩjey clave’ỹre',
  'bk.err.notBackup': 'Ko archivo ndaha’éi ko aplicación copia de seguridad.',
  'bk.err.damaged':
    'Ko copia oñembyai térã oñemoambue, upévare ndaikatúi oñemoñe’ẽ. Mba’eve ndojemoĩjeýi.',
  'bk.err.tooLarge': 'Ko archivo tuichave ko aplicación copia de seguridad ikatúva-gui.',
  'bk.err.newer':
    'Ko copia ojapo aplicación versión ipyahuvéva. Emyanyhẽ jey aplicación oñembopyahu hag̃ua, ha eñeha’ã jey.',
  'bk.err.needPassphrase': 'Ehai copia ñe’ẽ ñemi, térã emoĩjey clave’ỹre.',
  'bk.err.passphrase': 'Ko ñe’ẽ ñemi nombojurujái ko copia clave-kuéra. Mba’eve ndojemoĩjeýi.',
  'bk.err.write':
    'ko párte ndaikatúi ojehai (henyhẽpa ñeñongatuha?), ha mba’eve hese ndoñeñongatúi.',
  'bk.done': 'Ojemoĩjey. Embopyrũ jey aplicación rehecha hag̃ua opavave.',
  'bk.res.chats': 'Chat-kuéra: oñembojoapy {added}, oñembopyahu {updated}, opyta upéicha {kept}.',
  'bk.res.files':
    'Archivo-kuéra: oñembojoapy {added} ({renamed} oĩ archivo peteĩ téra reheve ykére), oĩma {same}.',
  'bk.res.skills':
    'Katupyrykuéra: oñembojoapy {added}, oñemyengovia {replaced}, nde mba’e opyta {kept}.',
  'bk.res.mcp': 'Servidor MCP-kuéra: oñembojoapy {added}, oĩma {kept}.',
  'bk.res.mcpAllow':
    'Umi servidor MCP oñemoĩ jeýva ogueru jey “Emoneĩ tapiaite” hembipuru ndahetáivape g̃uarã ({count}). Ehecha jey Ñemboheko, Servidor MCP-kuéra-pe.',
  'bk.res.memory': 'Jehaipyre: {added} oñembojoapy, {kept} oĩma ko’ápe.',
  'bk.res.memoryFull': 'Jehaipyre henyhẽma: {count} opyta okápe.',
  'bk.res.lessons': 'Mbo’epy: {added} oñembojoapy, {kept} oĩma ko’ápe.',
  'bk.res.lessonsFull': 'Mbo’epy henyhẽma: {count} opyta okápe.',
  'bk.res.models': 'Modelo poravopyre: ojemoĩjey.',
  'bk.res.settings': 'Ñemboheko: ojemoĩjey.',
  'bk.res.keys': 'Clave-kuéra: ojemoĩjey {added}, opyta {kept} (ko aparato oguereko imba’e).',
  'bk.res.noKeys': 'Ni peteĩ clave ndojemoĩjeýi: emoingejey umíva Ñemboheko, Me’ẽhárakuéra-pe.',
  'bk.res.signIn': 'Servidor MCP oikotevẽva jeike: eike jey Ñemboheko, Servidor MCP-kuéra-pe.',
  'bk.res.noHeaders':
    'Umi servidor MCP icabecera valor ndaipóriva copia-pe ndaikatúi oñembojoaju: eipe’a ha embojoapy jey ivalor reheve.',
  'bk.restart': 'Embopyrũ jey aplicación',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplicación ha dato',
  'own.title': 'Ne ñe’ẽ tee',
  'own.lead':
    'Umi mbohovái ikatu oñemoñe’ẽ ne ñe’ẽ teépe: nde servidor ({server}) ojapo peteĩ ñe’ẽryru mbykýgui, térã oipuru peteĩ ñe’ẽ oguerekóma. Pe ñe’ẽryru oho upe servidórpe añoite, {url}-pe, ha mamovépe.',
  'own.needServer': 'Embojoaju raẽ “{server}” (Ñemboheko → Me’ẽhárakuéra) emoĩ hag̃ua ne ñe’ẽ tee.',
  'own.how': 'Mba’éicha',
  'own.howVllm': 'Ejapo peteĩ ñe’ẽryrúgui (vLLM-Omni)',
  'own.howChatterbox': 'Ejapo peteĩ ñe’ẽryrúgui (Chatterbox TTS API)',
  'own.howNamed': 'Peteĩ ñe’ẽ che servidor oguerekóma',
  'own.name': 'Ñe’ẽ réra',
  'own.nameHint': 'Tai, papapy, pa’ũ, kyta, tembe’i térã guýpe rysýi; 40 peve.',
  'own.errTaken': 'Reguerekóma peteĩ ñe’ẽ ko térape.',
  'own.consent':
    'Eipuru ne ñe’ẽ tee añoite, térã peteĩ ñe’ẽ ijára ome’ẽva ndéve tenda ekopia hag̃ua.',
  'own.chatHint':
    'Térã chat-pe: emoirũ peteĩ marandurenda ñe’ẽ ha ejerure “ejapo che ñe’ẽ kóvagui”.',
  'own.madeRecord': 'Ñe’ẽ {name} ojejapo ne ñe’ẽryrúgui {server}-pe.',
  'own.record': 'Egrava',
  'own.stop': 'Epyta',
  'own.pick': 'Eiporavo peteĩ marandurenda ñe’ẽ',
  'own.clipHint': '{seconds} aravo’i peve, peteĩ tenda kirirĩme; 10 MB peve.',
  'own.clipReady': 'Ñe’ẽryru oĩma ({size}). Oñemondo ejapóvo ñe’ẽ añoite.',
  'own.keep': 'Eñongatu ñe’ẽryru ko mba’e’okápe',
  'own.keepHint':
    'Mbogue: ñe’ẽryru okañy ñe’ẽ oĩmbávo. Myendy: oñeñongatu ko kundahára añoitépe (araka’eve ndaha’éi ñongatu kópiape) ha oñembogue ñe’ẽ ndive.',
  'own.create': 'Ejapo ñe’ẽ',
  'own.add': 'Emoĩ ñe’ẽ',
  'own.created': 'Ñe’ẽ {name} oĩma. Eiporavo yvatevépe, Ñe’ẽ guýpe.',
  'own.createdNotKept': 'Ñe’ẽ {name} oĩma, ha katu ko kundahára ndaikatúi oñongatu ñe’ẽryru.',
  'own.failed': 'Ñe’ẽ ndojejapói. {reason}',
  'own.errName':
    'Eme’ẽ ñe’ẽme peteĩ téra: tai, papapy, pa’ũ, kyta, tembe’i térã guýpe rysýi, 40 peve.',
  'own.errClip': 'Egrava peteĩ vore térã eiporavo marandurenda ñe’ẽ 10 MB peve.',
  'own.micRefused': 'Ñe’ẽmbotuichaha noñemoneĩri.',
  'own.cloned': '{name} (ojekopiáva)',
  'own.onServer': '{name} (nde servidórpe)',
  'own.kept': 'ñe’ẽryru oñeñongatu ko’ápe',
  'own.deleteAsk':
    'Embogue {name}? Ñe’ẽryru oñembogue ko’ápe ha ojejerure nde servidórpe ombogue hag̃ua ñe’ẽ.',
  'own.deleted': '{name} oñembogue, ko’ápe ha nde servidórpe.',
  'own.deletedNamed': '{name} oñenohẽ ko lístagui; ñe’ẽ opyta nde servidórpe.',
  'own.deleteUnreached':
    '{name} oñembogue ko’ápe, ha katu nde servidor ndombohováiri: ñe’ẽ ikatu oĩ gueteri upépe.',
  'dv.title': 'Ne ñe’ẽ ko mba’e’okápe',
  'dv.lead':
    'Ejapo peteĩ ñe’ẽ mbovy aravo’i ne jehaipyrégui ha ehendu umi mbohovái hese - ojejapo ko’ápe, chip gráfico-pe, Chatterbox rupive. Jehaipyre opyta ko mba’e’okápe ha noñemondói mamove. Inglés añoite.',
  'dv.leadMany':
    'Ejapo peteĩ ñe’ẽ mbovy aravo’i ne jehaipyrégui ha ehendu umi mbohovái hese - ojejapo ko’ápe, chip gráfico-pe, Chatterbox rupive. Jehaipyre opyta ko mba’e’okápe ha noñemondói mamove.',
  'dv.model': "Modelo ojapóva ñe'ẽ",
  'dv.clipReady': 'Jehaipyre oĩma ({size}). Opyta ko mba’e’okápe.',
  'dv.created': 'Ñe’ẽ {name} oĩma. Eiporavo “{option}” Moñe’ẽ hatãme yvate.',
  'dv.notKept': 'Ñe’ẽ ndojejapói: ko navegador ndaikatúi oñongatu jehaipyre.',
  'dv.deleted': '{name} ha ijehaipyre oñembogue ko mba’e’okágui.',
  'dv.deleteAsk': '¿Embogue {name} ha ijehaipyre ko mba’e’okágui?',
  'common.cancel': 'Eheja',
  'common.close': 'Emboty',
  'common.delete': 'Embogue',
  'common.dismiss': 'Emboty',
  'common.working': 'Amba’apo…',
  'tune.title': 'Ñemboheko porã',
  'tune.openFor': 'Ñemboheko porã {model}-pe',
  'tune.lead':
    'Hetavéva. App omoĩ opa ko’ã mba’e ijehegui: emoambue peteĩ kora ko modelo ndoikoporãirõ añoite. Peteĩteĩ kora he’i mba’épa ome’ẽ Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Ñongatu',
  'tune.reset': 'Ejevy Auto-pe',
  'tune.resetAll': 'Ejevy opavave Auto-pe',
  'tune.errNumber': 'Ehai peteĩ papapy oĩmbáva.',
  'tune.errRange': 'Eiporu papapy {min} guive {max} peve.',
  'tune.window': 'Contexto ovetã (token)',
  'tune.windowNote':
    'Mboýpa modelo olee peteĩ jey. Ñomongeta oñemoĩ hese ha oñembyky henyhẽ mboyve.',
  'tune.srcProvider': 'Auto: ~{tokens} (proveedor-gui).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (oñepensa: servidor ndohechaukái). Emoĩ ovetã servidor oiporúva hendive.',
  'tune.srcDevice': '{tokens} (ko mba’e’okápe: modelo omoĩ, ndaha’éi ko’ápe).',
  'tune.windowClamped':
    'Proveedor he’i ~{tokens}: ovetã tuichavéva oñembotovéta, upévare ojeporu ~{tokens}.',
  'tune.thinking': 'Jepy’amongeta',
  'tune.thinkingNote':
    'Token jepy’amongeta ojehepyme’ẽ ñembohovái ramo: nivel yvatevéva oipytyvõ tembiapo hasývape, hepyve ha are vé.',
  'tune.thinkAutoOn': 'Auto: ko modelo opensa ijehegui.',
  'tune.thinkAutoOff': 'Auto: ndojerurúi mba’eve; proveedor odesidi.',
  'tune.optOff': 'Mbogue',
  'tune.optLow': 'Michĩ',
  'tune.optMedium': 'Mbytegua',
  'tune.optHigh': 'Yvate',
  'tune.optBudget': 'Peteĩ token presupuesto',
  'tune.budget': 'Jepy’amongeta presupuesto (token)',
  'tune.budgetNote':
    'Anthropic ha Gemini ohupyty presupuesto hekopetéva; ambue proveedor opensa Yvate-pe.',
  'tune.budgetTooBig': 'Ko presupuesto ndoikéi (tekotevẽ michĩve {tokens}-gui): ojeporu «{high}».',
  'tune.cap': 'Peteĩ ñehenói ñesẽ límite (token)',
  'tune.capNote':
    'Hetavéva peteĩ ñehenói ikatúva ohai. Ñembohovái térã archivo ipukúva oikotevẽ hetave.',
  'tune.capAuto':
    'Auto: {answer} rupi peteĩ ñembohováipe ha {step} peteĩ jeguatápe (ovetã pehẽngue).',
  'tune.capAutoThinks': 'Auto: ndaipóri límite modelo opensa aja – proveedor límite oñemboaje.',
  'tune.capClamped': 'Ovetã ári (~{tokens}): ojeporu ~{tokens}.',
  'tune.tools': 'Tembiporu ñehenói',
  'tune.toolsNote':
    'Nativo: modelo función ñehenói ijeheguáva. Tembiapoukapy rupive: JSON texto-pe, opaite modelo ikatúva ohai.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Hetavéva',
  'adv.lead':
    'Mba’éichapa agente omba’apo peteĩ ñembohováire. Auto ha’e app ojapóva ijehegui; emoambue oikotevẽrõ añoite.',
  'adv.compaction': 'Ñomongeta ipukúva mbyky',
  'adv.compactionNote':
    'Ovetã henyhẽ mboyve, pehẽngue ymaguare oñembyky. Mbogue: chat ipukúva opyta ndoikevéima vove.',
  'adv.threshold': 'Mbyky (% ovetã)',
  'adv.thresholdAuto': 'Auto: {value}%. Michĩvéva ombyky voive, upéva hepy py’yivéve.',
  'adv.summariser': 'Máva ohai ñembyky',
  'adv.summariserAuto': 'Auto: modelo ohaíva ñembohovái ({model}).',
  'adv.loopNote':
    'Peteĩ ñembohovái límite. Ñemboguata og̃uahẽva peteĩme opyta jeguata upeigua ha ombohovái avei.',
  'adv.maxPlanSteps': 'Jeguata peteĩ plan-pe',
  'adv.maxIterations': 'Jeguata ojejapóva peteĩ ñembohováipe',
  'adv.maxRevisions': 'Plan ñemoambue peteĩ ñembohováipe',
  'adv.maxToolCalls': 'Tembiporu ñehenói peteĩ ñembohováipe',
  'adv.helpersPerRun': 'Ambue modelo peteĩ ñembohováipe',
  'adv.stepTimeout': 'Jeguata ára límite (segundo)',
  'adv.maxTotalTokens': 'Token presupuesto peteĩ ñembohováipe',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'ndaipóri límite',
  'device.title': 'Modelokuéra ko mba’e’okápe',
  'device.lead':
    'Modelo-kuéra omba’apóva ko kundahárape, ko mba’e’okápe. Peteĩteĩ oñemboguejy peteĩ jey - Hugging Face-gui, ha ñemongeta modelo-kuéra código GitHub-gui avei - ha upéi omba’apo joaju’ỹre avei.',
  'device.chatNote':
    'Omba’apo mba’e’oka chip gráfico-pe (WebGPU). Michĩve ha mbegueve umi modelo nube-pegua ndive, imandu’a mbykymi ñemongetáre. Ñemongeta añoite - ndaipóri ta’ãnga, jeheka web-pe térã ñe’ẽ hese.',
  'device.checking': 'Jahecha mba’épa ikatu omongu’e ko mba’e’oka…',
  'device.noWebgpu':
    'Umi modelo oikotevẽva chip gráfico - umi modelo chat rehegua ha Whisper large v3 turbo - ndaikatúi omba’apo ko navegador-pe: ndorekói WebGPU. Chrome ha Edge pyahu, ha Safari 26 oguereko. Ndojeguejyi mba’eve. Ñe’ẽ jehai ha jeheka he’iséva rupi, oĩva yvy gotyo, omba’apo hese’ỹ.',
  'device.noAdapter':
    'Umi modelo oikotevẽva chip gráfico - umi modelo chat rehegua ha Whisper large v3 turbo - ndaikatúi omba’apo ko’ápe: ko navegador oguereko WebGPU, ha katu ndorekói chip gráfico ikatúva oipuru (ikatu ojedesactiva térã pe chip ndojeguerohorýi). Ndojeguejyi mba’eve. Ñe’ẽ jehai ha jeheka he’iséva rupi, oĩva yvy gotyo, omba’apo hese’ỹ.',
  'device.memoryUnknown':
    'Ko kundahára nomombe’úi mboy mandu’arenda oguereko ko mba’e’oka, upévare oñeikuave’ẽ umi modelo oikotevẽva {limit} mandu’arenda gráfica peve añoite.',
  'device.size': 'Ñemboguejy {size} · oikotevẽ {memory} mandu’arenda gráfica',
  'device.bits': 'versión {bits} bit',
  'device.window1k': 'mandu’a mbykymi: 1024 token',
  'device.math32': 'versión umi chip gráfico ndorekóiva papapy 16 bit peguarã',
  'device.noF16':
    'Ndaha’éi ko mba’e’okápe: ichip gráfico ndorekói umi papapy 16 bit oikotevẽva ko versión.',
  'device.tooBig': 'Tuichaiterei ko mba’e’oka mandu’arendápe ĝuarã.',
  'device.window': 'contexto ~{window} token ko mba’e’okápe',
  'device.windowTooSmall':
    'Ndaha’éi chat-pe g̃uarã: ijovetã ~{window} token michĩeterei pytyvõhára rembiapoukapy ha tembipuru g̃uarã (oikotevẽ {need}).',
  'device.windowMemory':
    'Ndaha’éi chat-pe g̃uarã ko mba’e’okápe: imandu’a gráfico ombyaty ko modelo-pe g̃uarã ovetã ~{window} token añónte, ha pytyvõhára oikotevẽ {need}.',
  'device.unknownRow':
    'Noñeikuave’ẽi ko’ápe: kundahára nomombe’úi oguerekópa mba’e’oka mandu’arenda chupe guarã.',
  'device.showAll': 'Ehechauka opaite modelo',
  'device.download': 'Emboguejy',
  'device.resume': 'Emotenonde ñemboguejy',
  'device.downloaded': 'Mba’e’okápe',
  'device.partial': 'Oñemboguejy peteĩ pehẽngue',
  'device.progress': 'Oñemboguejy ha oñepyrũ: {percent}%',
  'device.stop': 'Ejoko ñemboguejy',
  'device.stopped':
    'Ojejoko. Oñemboguejýva opyta mba’e’okápe: emotenondévo oguejy pe hembýva añoite.',
  'device.failed': 'Ndaikatúi oñepyrũ modelo ko mba’e’okápe.',
  'device.failedNetwork':
    'Ñemboguejy oñekytĩ (joaju térã servidor). Oñemboguejýva oñeñongatu: emotenondévo oguejy pe hembýva añoite.',
  'device.failedGpu':
    'Ko mba’e’oka chip gráfico ndaikatúi omongu’e modelo (mandu’arenda michĩeterei, térã noñepytyvõi). Eiporu peteĩ michĩvéva.',
  'device.ready': '{model} oĩma: ombohovái ko mba’e’okápe.',
  'device.kept': 'Ko kundahára oñongatu modelo embogue peve.',
  'device.mayEvict':
    'Kundahára nome’ẽi ñe’ẽ oñongatutaha: mba’e’oka ndoguerekovéirõ tenda, ikatu ombogue modelo - upéicharõ emboguejy jey ko’ápe.',
  'device.continue': 'Ehopeve',
  'device.delete': 'Embogue modelo',
  'device.deleteConfirm': 'Embogue {model} ko mba’e’okágui? Emboguejy jeývo oguejy opavave jey.',
  'device.consentTitle': '¿Emboguejy {model}?',
  'device.consentText':
    'Oñemboguejýta {size} rupi {hosts}-gui (modelo ñongatuha ha ibiblioteca) ha opytáta ko mba’e’okápe, ko kundahárape - joaju ojepagávape ohepyme’ẽ dato. Upéi ko modelo ombohovái mba’e’okápe: ne remoñe’ẽva chupe noñemondói mamove. Aplicación omondo gueteri umi emyandýva - ambue me’ẽhára modelo, ne MCP servidor-kuéra, jeheka web-pe. Ikatu embogue modelo ko’ápe araka’e ehaguépe.',
  'device.consentRuntime':
    'Aplikasión oñongatu avei ko mba’e’okápe imotor chat-pegua ({size}), modelo omba’apo hag̃ua red’ỹre aplikasión oñembopyahu rire jepe. Oñemboguete pe modelo ipaha ndive.',
  'device.consentLicence': 'Emboguejývo, emoneĩ modelo licencia:',
  'device.licenceLabel': 'Ilicencia:',
  'device.nonCommercial': 'Ndaha’éi ñemu rehegua: ilicencia omoneĩ jeheka ha ñehesa’ỹijo añoite.',
  'device.commercialLimited':
    'Ñemu rehegua umi atyguasu ohupytýva sa’ive 10 millón dólar ary pukukue (ilicencia he’iháicha) añoite.',
  'device.licenceOnCard': 'emoñe’ẽ modelo kuatiápe',
  'device.consentOk': 'Emboguejy {size}',
  'device.remove': 'Enohẽ, imodelokuéra ndive',
  'device.removeConfirm':
    '¿Enohẽ “Ñemongeta ko mba’e’okápe” ha embogue opaite modelo oñemboguejýva ko mba’e’okápe?',
  'mem.title': 'Mandu’a',
  'mem.lead':
    'Pytyvõhára mandu’a ae, oñeñongatúva ko aparatope. Pytyvõhára ohai ijehegui: jehaipyre umi mba’e oipytyvõtavare ambue chat-pe – nde rembiapo, umi ñembohysýi ojejapóva, mba’épa reiporavove – ha mbo’epy mba’éichapa ojejapo umi mba’e ko’ápe. Jehaipyre oho opa jerure ndive modelo ombohováivape; peteĩ mbo’epy katu pytyvõhára oiporavo jave añoite (upe peve, héra ha araka’épa oipytyvõ). Opa ñemoambue ojehechauka chat-pe “Mbojevy” reheve, ha ko’ápe ikatu remyatyrõ térã rembogue oimeraẽ mba’e.',
  'mem.on': 'Nemandu’a peteĩ chat guive ambuépe',
  'mem.off':
    'Mboguepyre: pytyvõhára nomoñe’ẽi ijehaipyre ha imbo’epy, ha nohaíri pyahu. Oñeñongatúva opyta rembogue peve.',
  'mem.notesTitle': 'Mba’e pytyvõhára imandu’áva',
  'mem.notesLead':
    'Jehaipyre ojapóva nde chat-kuérape: nde rembiapo, ñembohysýi, mba’e reiporavóva. Oho modelo-pe opa jerure ndive.',
  'mem.addOpen': 'Ere pytyvõhárape imandu’a hag̃ua peteĩ mba’ére',
  'mem.addLabel': 'Mba’épa imandu’ava’erã?',
  'mem.add': 'Embojoapy',
  'mem.addHint':
    'Peteĩ jehaipyre mbykymi, techapyrã “Aipuru sistema métrico” térã “Kokue rembiapo opava’erã jasypo’ãme”. {max} letra peve.',
  'mem.count': 'Jehaipyre: {count} {max}-gui',
  'mem.none':
    'Ndaipóri gueteri jehaipyre. Pytyvõhára ohai peteĩ oĩ jave mba’e oipytyvõtava ambue chat-pe.',
  'mem.byYou': 'Nde ere · {date}',
  'mem.byAssistant': 'Pytyvõhára ohai · {date}',
  'mem.edit': 'Mbohekopyahu',
  'mem.editLabel': 'Jehaipyre',
  'mem.save': 'Ñongatu',
  'mem.lessonsTitle': 'Mba’épa oikuaa',
  'mem.lessonsLead':
    'Mbo’epy ohaíva ijehegui g̃uarã: mba’éichapa ojejapo ko’ápe peteĩ tembiapo, mba’épa oiko porã. Modelo ohecha opa mbo’epy réra ha araka’épa oipytyvõ; pytyvõhára omoñe’ẽ peteĩ mbo’epy oiporavo jave.',
  'mem.lessonsCount': 'Mbo’epy: {count} {max}-gui',
  'mem.lessonsNone':
    'Ndaipóri gueteri mbo’epy. Pytyvõhára ohai peteĩ ojuhúvo mba’éichapa ojejapo peteĩ mba’e.',
  'mem.lessonBy': 'Pytyvõhára ohai · {date}',
  'mem.lessonRevised': 'Ojehai jey, versión {revision} · {date}',
  'mem.lessonFrom': 'Moõguigua: {sources}',
  'mem.lessonSaved': 'Oikuaa',
  'mem.lessonUpdated': 'Mbo’epy oñembopyahu',
  'mem.lessonForgotten': 'Mbo’epy hesarái',
  'mem.forgetAll': 'Nderesarái opa mba’égui',
  'mem.forgetAllConfirm':
    '¿Nderesaráipa opa pytyvõhára jehaipyre ha opa imbo’epýgui? Ndaikatúi oñembojevy.',
  'mem.data':
    'Jehaipyre ha mbo’epy oĩ copia de seguridad-pe dato ramo, nde chat-kuéraicha: ndaipóri ñe’ẽ ñemi guýpe. “Embogue opa mba’e ko aparatope” ombogue avei chupekuéra.',
  'mem.err.empty': 'Ehai raẽ jehaipyre.',
  'mem.err.long': 'Peteĩ jehaipyre ikatu oguereko {max} letra peve. Emboja’o mbykyvévape.',
  'mem.err.secret': 'Kóva ojogua ñe’ẽñemi térã llave. Mandu’a noñongatúi araka’eve.',
  'mem.err.card': 'Kóva ojogua tarjeta papapy. Mandu’a noñongatúi araka’eve.',
  'mem.err.duplicate': 'Kóva oĩma imandu’ápe.',
  'mem.err.full': 'Jehaipyre henyhẽma. Embogue peteĩ reguereko hag̃ua tenda.',
  'mem.err.missing': 'Ko jehaipyre ndaipóri ko’ág̃a mandu’ápe.',
  'mem.err.failed': 'Ndaikatúi oñeñongatu. Eha’ã jey.',
  'mem.err.forget': 'Ndaikatúi oñembogue. Eha’ã jey.',
  'mem.err.lessonsFull': 'Mbo’epy henyhẽma. Embogue peteĩ reguereko hag̃ua tenda.',
  'mem.err.lessonChanged': 'Ko mbo’epy oñemoambue upe guive: mba’eve noñembojevýi.',
  'ks.title': 'Mandu’a índice: nde marandurenda ha nde chat',
  'ks.lead':
    'Pytyvõhára ikatu otopa mba’e nde rembiapo renda marandurenda moñe’ẽrãme (jehaipy, Markdown, CSV, JSON, HTML), PDF remoirũva moñe’ẽrãme ha nde ñomongeta ymaguarépe, ndéve nde’íri ramo jepe moõpa oĩ. Índice ohekahápe oĩ ko mba’e’okápe añoite ha ndovaléi mba’eve: modelo ombohováivape ohópa umi jeheka otopáva añoite, ñomongeta hembyre ojoguáicha. Marandurenda {max} MB ohasáva ndoikéi.',
  'ks.scans':
    'PDF ta’ãngapyre ndorekói jehai, upéicha ndaipóri ko jeheka’ápe: pytyvõhára omoñe’ẽ ikuatiarogue ta’ãngaramo chat-pe remoingehápe.',
  'ks.on': 'Eheka che marandurendápe ha che ñomongetáme',
  'ks.off':
    'Mbogue: pytyvõhára ndaikatúi oheka nde marandurenda ha nde ñomongetáme, ha índice oñemboguéma ko mba’e’okágui. Emyandy ojejapo jey hag̃ua.',
  'ks.semTitle': 'Jeheka he’iséicha',
  'ks.semLead':
    'Ojuhu avei pe reipotáva, ndaha’éi umi ñe’ẽ rehaipýva añónte: “factura plomero-gui” ikatu ojuhu peteĩ jehaipy “pago tubo mbopyahu rehegua”. Oikotevẽ peteĩ proveedor ojeikeva’ekue ojapóva embeddings, térã peteĩ modelo oñemboguejýva ko mba’e’okápe, ha oñembogue reñemoñepyrũ peve.',
  'ks.semOn': 'Jeheka he’iséicha',
  'ks.semNoProvider':
    'Ni peteĩ proveedor ojeikeva’ekue ndojapói embeddings ko’ápe (Google, OpenAI, OpenRouter ha Qwen ojapo). Embojoaju peteĩ ijapytepekuéra emoñepyrũ hag̃ua; jeheka ñe’ẽ rupive omba’apo ojapo haguéicha.',
  'ks.semModel': 'Modelo embeddings',
  'ks.semNoModel': '{provider} ndohechaukái modelo embeddings ko clave-pe g̃uarã.',
  'ks.semNoAuto':
    'Ko’ápe ndojeporavói ijeheguiete mavave modelo {provider} mba’éva (ojeporavóta peteĩnte ojehepyme’ẽva, ojejapóva heta ñe’ẽme g̃uarã, oguerekóva tenda peteĩ párte puku g̃uarã): eiporavo peteĩ emyendy hag̃ua.',
  'ks.semUnread':
    'Modelo embeddings {provider} mba’éva ndaikatúi oñemoñe’ẽ ko’ag̃aite: ndojeguerahauka mba’eve oñemoñe’ẽ peve. Jeheka ñe’ẽ rupive omba’apo ojapo haguéicha.',
  'ks.semOffProvider':
    'Jeheka he’iséicha oñembogue ijeheguiete: {provider}, ojapóva umi vector, noñembojoajúi véima térã ndaikatúi véima ojapo. Mba’eve noñemondói ambue proveedor-pe, ha umi vector oñemboguepaite. Emyendy jey eiporavo hag̃ua máva ojapóta chupekuéra.',
  'ks.semOffModel':
    'Jeheka he’iséicha oñembogue ijeheguiete: {model} ndaipóri véima {provider} modelo lista-pe. Mba’eve noñemondói ambue modelo-pe, ha umi vector oñemboguepaite. Emyendy jey eiporavo hag̃ua peteĩ modelo.',
  'ks.semOffUnsaved':
    'Jeheka he’iséicha oñembogue ijeheguiete: ndaipóri proveedor oñeñongatúva ojapo hag̃ua umi vector. Mba’eve noñemondói ambue proveedor-pe, ha umi vector oñemboguepaite. Emyendy jey eiporavo hag̃ua máva ojapóta chupekuéra.',
  'ks.semOffDevice':
    'Jeheka he’iséicha rupi oñembogue ijeheguiete: imodelo ndaipóri ko mba’e’okápe - oñembogue, kundahára omopotĩ térã kóva ambue mba’e’oka (peteĩ ñongatu jey ndogueraháiva chupe). Mba’eve noñemondói me’ẽhárape, ha umi vector oñemboguepaite. Emboguejy jey pe modelo emyendy jey hag̃ua.',
  'od.title': 'Ko mba’e’okápe',
  'pick.model': 'Modelo',
  'pick.choose': 'Eiporavo peteĩ modelo…',
  'pick.checking': 'Ojehechajey…',
  'pick.downloaded': 'Oñemboguejýma',
  'pick.download': 'Emboguejy · {size}',
  'pick.downloading': 'Oñemboguejyhína {percent}%',
  'pick.needsDownload': "Oñemboguejyva'erã · {size}",
  'pick.unavailable': "Ndaipóri ko mba'e'okuépe: {reason}",
  'pick.why.noWebgpu': 'ndaipóri WebGPU',
  'pick.why.noF16': 'ndaipóri shader-f16',
  'pick.why.memory': "michĩeterei mandu'arenda",
  'pick.why.memoryUnknown': "kundahára ndohechaukái imandu'arenda",
  'pick.why.unsupported': 'ko kundahára ndaikatúi omoñepyrũ',
  'pick.why.notChat': 'ndoikói ñemongetarã',
  'pick.redownload': 'Emboguejy jey · {size}',
  'pick.needsNote':
    "{model} ndaiporivéima ko mba'e'okuépe (ojepe'a térã kundahára omopotĩ). Ndojeporúi ambue hendaguépe: emboguejy jey térã eiporavo ambue.",
  'pick.manage': 'Emboguejypyre ñangareko',
  'pick.keep': "Ejejoko eiporavokue ko'ag̃agua",
  'pick.deviceLead':
    "Umi modelo ko mba'e'okuépe ndovaléi mba'eve, ha umi mba'e omba'apóva hese opyta ko'ápe. Peteĩ modelo noñemboguejýiva gueteri ohechauka raẽ itamaño, ilicencia ha moõgui ou, ha ojeporavo oñemboguejy rire.",
  'od.unsupported': 'Ko kundahára ndaikatúi omomba’apo modelokuéra mba’e’okápe.',
  'od.tooBig':
    'Ko modelo tuichaiterei ko mba’e’okápe guarã: kundahára omboty’ta pe tendayke omba’apo aja. Eiporavo peteĩ michĩvéva térã peteĩ me’ẽhára.',
  'od.downloading': 'Oñemboguejy: {loaded} {total} rehegua',
  'od.stop': 'Pyta',
  'od.ready': 'Oñemboguejýma: {size} ko mba’e’okápe.',
  'od.delete': 'Embogue pe modelo oñemboguejýva',
  'od.stopped': 'Ojepyta. Umi marandurenda og̃uahẽ porãva oñeñongatu: emboguejy jeývo oho upégui.',
  'od.failed': 'Pe mboguejy ndopái. Ndojeñongatúi mba’eve ivaíva - eha’ã jey.',
  'od.consentAsk': '¿Emboguejy {model} ko mba’e’okápe?',
  'od.consentWhat':
    '{size} Hugging Face (huggingface.co) guive, oñeñongatu ko kundahárape ko mba’e’okápe. Omba’apo ko’ápe: ne ñe’ẽ ñongatupy ha ne marandurenda ha ñomongeta moñe’ẽrã ndojeguerahaukái mamove hese g̃uarã. Umi ojapóva oho tenonde ojehaiháicha: pe moñe’ẽrã ne marandúpe, umi jeheka ojuhúva oho ñomongeta modelo-pe. Iñemomba’apoha ({runtime}) ou ko tendágui.',
  'od.consentImages':
    '{size} Hugging Face-gui (huggingface.co), oñeñongatu ko navegador-pe ko mba’e’okápe. Omba’apo ko’ápe, chip gráfico-pe: ne ta’ãnga ñemombe’u noñemondói mamove, ha ndojehepymeẽi. Ojapo peteĩ ta’ãnga irundyjovái 384 × 384 píxel mbovy aravo’ípe. Ijapopyrã ({runtime}) ou ko tenda guive. Ta’ãnga ojapóva oho ambue ta’ãngaicha: chat modelo-pe, omoñe’ẽramo ta’ãnga.',
  'od.consentImagesCpu':
    '{size} Hugging Face-gui (huggingface.co), oñeñongatu ko navegador-pe ko mba’e’okápe. Omba’apo ko’ápe, procesador-pe: ne ta’ãnga ñemombe’u noñemondói mamove, ha ndojehepymeẽi. Ojapo peteĩ ta’ãnga irundyjovái 512 × 512 píxel mbovy aravo’ípe. Ijapopyrã ({runtime}) ou ko tenda guive. Ta’ãnga ojapóva oho ambue ta’ãngaicha: chat modelo-pe, omoñe’ẽramo ta’ãnga.',
  'od.consentImages512':
    '{size} Hugging Face-gui (huggingface.co), oñeñongatu ko navegador-pe ko mba’e’okápe. Omba’apo ko’ápe, chip gráfico-pe: ne ta’ãnga ñemombe’u noñemondói mamove, ha ndojehepymeẽi. Ojapo peteĩ ta’ãnga irundyjovái 512 × 512 píxel mbovy aravo’ípe. Ijapopyrã ({runtime}) ou ko tenda guive. Ta’ãnga ojapóva oho ambue ta’ãngaicha: chat modelo-pe, omoñe’ẽramo ta’ãnga.',
  'od.consentImages1024':
    '{size} Hugging Face-gui (huggingface.co), oñeñongatu ko navegador-pe ko mba’e’okápe. Omba’apo ko’ápe, chip gráfico-pe: ne ta’ãnga ñemombe’u noñemondói mamove, ha ndojehepymeẽi. Ojapo peteĩ ta’ãnga irundyjovái 1024 × 1024 píxel mbovy aravo’ípe. Ijapopyrã ({runtime}) ou ko tenda guive. Ta’ãnga ojapóva oho ambue ta’ãngaicha: chat modelo-pe, omoñe’ẽramo ta’ãnga.',
  'od.consentSpeech':
    '{size} Hugging Face-gui (huggingface.co), oñeñongatu ko navegador-pe ko mba’e’okápe. Omba’apo ko’ápe, chip gráfico-pe: ne jehaipyre ha moñe’ẽrã omoñe’ẽva noñemondói mamove, ha ndojehepymeẽi. Oñe’ẽ inglés-pe añoite. Ijapopyrã ({runtime}) ou ko tenda guive.',
  'od.consentSpeechMany':
    '{size} Hugging Face-gui (huggingface.co), oñeñongatu ko navegador-pe ko mba’e’okápe. Omba’apo ko’ápe, chip gráfico-pe: ne jehaipyre ha moñe’ẽrã omoñe’ẽva noñemondói mamove, ha ndojehepymeẽi. Ijapopyrã ({runtime}) ou ko tenda guive.',
  'od.consentReader':
    "{size} Hugging Face (huggingface.co) guive, oñeñongatu ko kundahárape ko mba’e’okápe. Omba'apo ko'ápe: moñe'ẽrã omoñe'ẽva ndojeguerahaukái mamove, ha ndahepýi. Iñemomba’apoha ({runtime}) ou ko tendágui.",
  'od.license': 'Ñemoneĩ: {license}.',
  'od.imageLicence':
    '{license}: oimeraẽ jeporu léipe oĩva, ñemuhápe avei, ndaha’éi katu umi jeporu Attachment A ojokóva - umíva apytépe tembiporu ñorairõrã, mitãnguérape mba’evai jejapo, jejopy, marandu japu ha jeheja rei.',
  'od.imageLicenceRail':
    '{license}: oimeraẽ jeporu léipe oĩva, ñemuhápe avei, ndaha’éi katu umi jeporu Attachment A ojokóva - umíva apytépe mitãnguérape mba’evai jejapo, jejopy, marandu japu ha jeheja rei.',
  'od.imageLicenceGemma':
    "{license}; ijehaipyhára moñe'ẽrã, Gemma 2, Gemma Terms of Use poravépe: ojeporu ikatúva leiháicha, ñemuha rehegua avei, ha katu ndaha'éi umi ojeporu'ỹva'erã Prohibited Use Policy he'iháicha - umíva apytépe mitãnguérape ñembyai, jejopy, marandu japu, ambue tapicha rérape jejapo ha tembiapo sexual hesakãporãva.",
  'od.ttsLicence':
    "{license}: ojeporu porã opaichagua, ñemúpe ğuarã avei, ndaha'éi katu umi ijehaipyre A omboykéva - ipype mitãnguérape ojapo vai, japu ñemyasãi, ñembohasa asy, ambuéramo ñembojegua hemiandu'ỹre ha iñe'ẽ ñemombe'u nda'ijapopyréiramo máquinape.",
  'od.heavy':
    'Peteĩ modelo tuicháva ko mba’e’okápe guarã: iPhone-pe, térã mba’e’oka imandu’a michĩvape, kundahára ikatu omboty tendayke omba’apo aja. Eha’ã raẽ peteĩ mba’e mbykývape.',
  'od.download': 'Emboguejy ({size})',
  'od.start': 'Emboguejy pe modelo ({size})…',
  'od.semNote':
    'Umi marandurenda ha ñomongeta oñemohendáva moñe’ẽrã oiko vector-ramo {model} rupive ko mba’e’okápe: ndojeguerahaukái mba’eve upévarã, ndahepýi. Jeheka ojuhúva oho gueteri ñomongeta modelo-pe, oimeraẽ me’ẽhára ndive ojehoháicha. Peteĩha jey ohasa sapy’ami.',
  'od.semSwitchAsk':
    "Emoambue {model} ko mba'e'okápe? Ne índice kompletoite oñembojere jey vectores-pe hese - ndojeguerahaukái mba'eve, ha katu ohasa aravo - ha umi vector ojejapo va'ekue oñemboguéta.",
  'od.semSwitch': 'Emoambue ha ejapo jey',
  'od.first': 'Emboguejy raẽ pe modelo emyandy hag̃ua.',
  'od.sttModel': 'Modelo ko mba’e’okápe',
  'od.sttNote':
    'Ne ñe’ẽ oiko moñe’ẽrãramo Whisper rupive ko mba’e’okápe: ñe’ẽ ñongatupy ndojeguerahaukái, ha ndahepýi; upéi moñe’ẽrã oho ñomongeta modelo-pe rehaiháicha. Whisper ohupyty aplicación ñe’ẽ ({language}) ha ndoikuaái ambue: remohenda hag̃ua ambue ñe’ẽme, emoambue aplicación ñe’ẽ ({where}) térã eiporavo peteĩ me’ẽhára. Whisper base pya’eve; Whisper small ojavy’ive (rusope mbytere rupi), ha katu tuichave mbohapy jey ñemboguejy ha tembiapópe.',
  'od.sttMissing': 'pe modelo ndaipóri ko mba’e’okápe (emboguejy Ñemboheko → Ñe’ẽ-pe)',
  'od.sttFailed':
    'pe modelo ko mba’e’okápe ndaikatúi omba’apo (ikatu kundahára oikotevẽ hetave mandu’a)',
  'od.sttTimeout': 'pe modelo ko mba’e’okápe oipuru are eterei ha ojepyta',
  'od.sttAbsent':
    'Ñe’ẽ ñehendu oñemoĩ ko mba’e’okápe, ha katu {model} ndaipóri ko’ápe - oñembogue, kundahára omopotĩ térã kóva ambue mba’e’oka. Emboguejy iguýpe, térã eiporavo peteĩ me’ẽhára: upe peve ndaipóri ñe’ẽ ñehendu.',
  'od.offline': 'Omba’apo ñanduti’ỹre: pe modelo ha iñemomba’apoha oñeñongatu ko’ápe.',
  'od.gpuOnly':
    '{model} omba’apo chip gráfico (WebGPU) rehe añoite, ha ko navegador ndorekói peteĩva ikatúva oipuru: ndojeikuave’ẽi ko’ápe - procesador-pe ipererĩtaiterei. Eiporavo ambue modelo.',
  'od.gpuFirst':
    'Omba’apo chip gráfico (WebGPU) rehe, imba’e apo’ápe teéva ({size}) ko sitio-gui: ojeguejy modelo peteĩha oikotevẽva ndive, ha oñeñongatu hendive.',
  'od.sttGpu':
    'Whisper large v3 turbo ojavy sa’ive mbohapyvégui; omba’apo chip gráfico (WebGPU) rehe ha ha’e pe ñeguejy tuichavéva ({size}).',
  'od.englishOnly': "Inglyesñe'ẽ añoite",
  'od.languages': "Ñe'ẽnguéra: {list}",
  'od.languagesMany': "100 ñe'ẽ rupi",
  'od.attribution': 'Mba’e jára: {text}',
  'od.f16Only':
    '{model} oikotevẽ papapy 16 bit rehegua chip gráfico-pe (shader-f16), ko’ãva ndoguerekói: ndojeikuaaukái ko’ápe. Eiporavo ambue modelo.',
  'od.gpuMemoryUnsure':
    '{model} oikotevẽ {memory} rupi memoria gráfica, ha ko navegador ndaikatúi ohecha upéva oñemboguejy mboyve: peteĩ chip gráfico ikangyvévape ikatu ndoñepyrũi.',
  'od.sttNoteEnglish':
    'Ne ñe’ẽ oiko moñe’ẽrãramo {model} rupive ko mba’e’okápe: ñe’ẽ ñongatupy ndojeguerahaukái, ha ndahepýi; upéi moñe’ẽrã oho ñomongeta modelo-pe rehaiháicha. {model} ontende inglyesñe’ẽ añoite: ambue ñe’ẽrã, eiporavo ambue modelo térã peteĩ me’ẽhára.',
  'od.sttNoteGiven':
    'Ne ñe’ẽ oiko moñe’ẽrãramo {model} rupive ko mba’e’okápe: ñe’ẽ ñongatupy ndojeguerahaukái, ha ndahepýi; upéi moñe’ẽrã oho ñomongeta modelo-pe rehaiháicha. {model} ohupyty aplicación ñe’ẽ ({language}) ha ndoikuaái ambue: remohenda hag̃ua ambue ñe’ẽme, emoambue aplicación ñe’ẽ ({where}) térã eiporavo peteĩ me’ẽhára.',
  'od.sttNoteAuto':
    'Ne ñe’ẽ oiko moñe’ẽrãramo {model} rupive ko mba’e’okápe: ñe’ẽ ñongatupy ndojeguerahaukái, ha ndahepýi; upéi moñe’ẽrã oho ñomongeta modelo-pe rehaiháicha. {model} ojuhu ñe’ẽ ijehegui, umi ilínea omombe’úva apytépe.',
  'od.sttMore': "Ambue ñe'ẽ jehai rehegua",
  'od.ttsMore': "Modelo ñe'ẽ rehegua ko mba'e'okápe",
  'od.mayEvict':
    'Kundahára ikatu oipe’a mba’e’oka ndorekovéirõ tenda - ha Safari, peteĩ tenda ndojemoĩriva pantalla de inicio-pe, 7 ára rire ojeike’ỹre. Ikatu oñemboguejy jey.',
  'od.noSpace':
    'Ndaipóri tenda tekotevẽva: kundahára oheja ko tendápe {free}, ha pe modelo oikotevẽ {size}. Emosãso tenda, térã eiporavo peteĩ me’ẽhára.',
  'od.deleteAskSearch':
    'Embogue {model} ({size}) ko mba’e’okágui? Jeheka he’iséicha rupi oñembogue ha umi ivector oñemboguepa. Ikatu remboguejy jey ha emyendy jey.',
  'od.deleteAskVoice':
    'Embogue {model} ({size}) ko mba’e’okágui? Ñe’ẽ ñehendu ko mba’e’okápe opyta remboguejy jey peve - ndaipóri me’ẽhára oikéva hendaguépe.',
  'od.deleteAskImages':
    '¿Embogue {model} ({size}) ko mba’e’okágui? Ta’ãnga ko mba’e’okápe opa remboguejy jey peve - ndaipóri proveedor ojapóva hendaguépe.',
  'od.deleteAskSpeech':
    '¿Embogue {model} ({size}) ko mba’e’okágui? Ne ñe’ẽnguéra ko mba’e’okápe nomoñe’ẽmo’ãi remboguejy jey peve; omoñe’ẽ hendaguépe mba’e’oka ñe’ẽ.',
  'od.deleteAskReader':
    "¿Embogue {model} ({size}) ko mba'e'okágui? Ndomoñe'ẽmbaveimahína remboguejy jey peve; mba'e'oka ñe'ẽ omoñe'ẽ hendaguépe.",
  'od.cloneFailed': 'ne ñe’ẽ ko mba’e’okápe ndaikatúi omoñe’ẽ (ikatu ndaipóri memoria)',
  'od.errMissing':
    'Ndaikatúi ojehai pe ñe’ẽ marandu: pe modelo ndaipóri ko mba’e’okápe (emboguejy Ñemboheko → Ñe’ẽ-pe).',
  'od.errTimeout':
    'Ndaikatúi ojehai pe ñe’ẽ marandu: pe modelo ko mba’e’okápe oipuru are eterei ha ojepyta.',
  'od.errFailed':
    'Ndaikatúi ojehai pe ñe’ẽ marandu: pe modelo ko mba’e’okápe ndaikatúi omba’apo (ikatu kundahára oikotevẽ hetave mandu’a).',
  'ks.semSends':
    'Oñemyendýramo, ne archivo ha chat oñeindexa-va’ekue moñe’ẽrã oñemondo {provider} ({model})-pe ne clave reheve, mbovy mbovy, ha oiko vector-ramo - papapy lista ohechaukáva he’iséva. Opa jeheka omondo avei iporandu. Umi vector opyta ko dispositivo-pe; peteĩ copia de seguridad ndogueraháiva (ojejapo jey moñe’ẽrãgui). Oñembogue ramo oñemboguepaite.',
  'ks.semSwitchAsk':
    'Emoambuépa {provider} ({model})-pe? Ne índice tuichakue moñe’ẽrã oñemondo jey upépe ne clave reheve, ha umi vector ojejapo va’ekue ko’ág̃a peve oñemboguepaite.',
  'ks.semSwitch': 'Emoambue ha emondo jey',
  'ks.semCost':
    'Oñemondo hag̃ua índice oguerekóva ko’ág̃a: {tokens} token rupi, {cost} rupi proveedor repy he’iháicha.',
  'ks.semCostUnknown': 'Oñemondo hag̃ua índice oguerekóva ko’ág̃a: {tokens} token rupi.',
  'ks.semProgress': 'Índice pehẽ oguerekóva vector: {embedded} {chunks}-gui.',
  'ks.semStarting': 'Oñepyrũ peteĩ chat ojeabrívo.',
  'ks.semBuilding': 'Ojejapo vector, mbovy mbovy…',
  'ks.semWaiting':
    'Proveedor límite peteĩ minuto-pe g̃uarã oñehupyty: oñeha’ã jeýta peteĩ minuto rire.',
  'ks.semDone': 'Oĩma: índice tuichakue ojehekáma avei he’iséicha.',
  'ks.semPaused': 'Ojejoko: ndojemondói mba’eve resegui peve (térã reabri jey peve app).',
  'ks.semFull': '{max} vector límite oñehupyty: índice hembýva ojeheka ñe’ẽ rupive añónte.',
  'ks.semFailed': 'Ojejoko: {reason} Jeheka ñe’ẽ rupive omba’apo yma guaréicha.',
  'ks.semFail.refused': 'proveedor omboyke clave.',
  'ks.semFail.quota': 'proveedor cuota opáma.',
  'ks.semFail.noBalance': 'cuenta-pe ndopytavéi saldo.',
  'ks.semFail.notOffered': 'ko modelo ndaipóri ko clave-pe g̃uarã.',
  'ks.semFail.network': 'proveedor ndombohováii.',
  'ks.semFail.unusable':
    'modelo omondo vector ndaikatúiva oñeñongatu (tamaño ambue ojejeruréva térã oñeñongatúvagui): eiporavo ambue modelo embeddings.',
  'ks.semFail.failed': 'proveedor mbohovái ndaikatúi ojeporu.',
  'ks.semFail.deviceMissing': 'pe modelo ndaipóri véima ko mba’e’okápe.',
  'ks.semFail.deviceFailed':
    'pe modelo ko mba’e’okápe ndaikatúi omba’apo (ikatu kundahára oikotevẽ hetave mandu’a).',
  'ks.semQueryFailed':
    'Jeheka ipahaguéva ndaikatúi oiporu he’iséva, upévare oheka ñe’ẽ rupive añónte.',
  'ks.semSent': 'Oñemondóma ko kuatiarogue guive: {tokens} token.',
  'ks.semSentAbout': 'Oñemondóma ko kuatiarogue guive: {tokens} rupi token.',
  'ks.semStop': 'Ejoko',
  'ks.semResume': 'Eñepyrũ jey',
  'ks.semRetry': 'Eha’ã jey',
  'sk.title': 'Katupyrykuéra',
  'sk.lead':
    'Peteĩ katupyry ha’e peteĩ instrucción aty peteĩ tembiapo ichaguápe g̃uarã. Pytyvõhára ohecha káda katupyry descripción ha omoñe’ẽ hembýva tembiapo oikotevẽ jave añoite.',
  'sk.dataNote':
    'Opa mba’e oĩva peteĩ katupyrýpe ha’e texto. Aplicación ndomomba’apói mba’eve chugui: pytyvõhára ikatu omoñe’ẽ iarchivokuéra, ha omomba’apo código ijehegui oĩva sandbox-pe añoite, oporandu rire ndéve. Katupyry rembojoapýva opyta nde pópe.',
  'sk.builtin': 'Oĩmava',
  'sk.yours': 'Nde katupyrykuéra',
  'sk.none': 'Ne’ĩra rembojoapy mba’eveichagua katupyry.',
  'sk.add': 'Embojoapy peteĩ katupyry',
  'sk.addHint':
    'Peteĩ archivo Markdown (.md), térã peteĩ archivo .zip térã .skill orekóva peteĩ térã hetave katupyry carpeta (káda uno peteĩ SKILL.md reheve).',
  'sk.use': 'Eipuru katupyry {name}',
  'sk.view': 'Ehecha',
  'sk.delete': 'Embogue',
  'sk.deleteConfirm': '¿Rembogueta katupyry {name} ko aparato-gui?',
  'sk.files': 'Archivokuéra: {count}',
  'sk.skipped': 'Ojeheja okápe (ndaha’éi texto): {count}',
  'sk.reviewTitle': 'Embojoapy nde katupyrykuérape',
  'sk.name': 'Téra',
  'sk.description': 'Araka’épa ojepuru',
  'sk.save': 'Embojoapy',
  'sk.replace': 'Emyengovia katupyry reguerekómava ko téra reheve',
  'sk.err.type': 'Eiporavo peteĩ archivo .md, .zip térã .skill.',
  'sk.err.archive': 'Ko archivo ndaha’éi archivo ZIP, térã oñembyai.',
  'sk.err.big':
    'Archivo tuichaiterei: hetaiterei archivo, hetaiterei byte, térã oñemyasãi hetave itamaño-gui.',
  'sk.err.entry':
    'Archivo oguereko peteĩ entrada ndaikatúiva ojepuru: peteĩ tape archivo okápe, peteĩ enlace térã peteĩ téra mokõi jey.',
  'sk.err.encrypted': 'Archivo oñemo’ã contraseña rupive. Enohẽ contraseña ha eñeha’ã jey.',
  'sk.err.method':
    'Archivo oipuru peteĩ compresión ko aplicación ndaikatúiva omoñe’ẽ. Eñongatu ZIP estándar-icha.',
  'sk.err.noSkill': 'Ndojejuhúi SKILL.md archivo-pe.',
  'sk.err.frontmatter':
    'SKILL.md ha’eva’erã texto oñepyrũva peteĩ téra ha peteĩ descripción reheve, línea --- mbytépe.',
  'sk.err.name':
    'Peteĩ téra ha’e letra latina michĩva, número ha guion peteĩteĩva, 64 carácter peve.',
  'sk.err.description': 'Oñeikotevẽ peteĩ descripción, 1024 carácter peve.',
  'sk.err.size': 'Katupyry tuichaiterei.',
  'sk.err.builtin': 'Peteĩ katupyry oĩmava oguereko ko téra. Eiporavo ambue.',
  'sk.err.limit': 'Aplicación noñongatuvéi katupyry. Embogue raẽ peteĩ.',
  'mcp.title': 'Servidor MCP-kuéra',
  'mcp.lead':
    'Embojoaju nde servidor herramienta rehegua (Model Context Protocol, HTTP rupive). Pytyvõhára ikatúta ohenói iherramientakuéra, ha umi omondóva oho upe servidor-pe. Servidor rembojoapýva opyta nde pópe.',
  'mcp.empty': 'Ne’ĩra oĩ servidor.',
  'mcp.add': 'Embojoapy peteĩ servidor',
  'mcp.url': 'Dirección',
  'mcp.name': 'Téra (reipotáramo)',
  'mcp.auth': 'Autorización',
  'mcp.authNone': 'Mba’eve',
  'mcp.authHeaders': 'Cabecera-kuéra',
  'mcp.authOauth': 'Eike (OAuth)',
  'mcp.headerName': 'Cabecera réra',
  'mcp.headerValue': 'Valor',
  'mcp.headerAdd': 'Embojoapy peteĩ cabecera',
  'mcp.headersNote':
    'Umi valor oñecifra ha oñeñongatu ko aparato-pe, nde clave-kuéraicha. Oñemondo ko servidor-pe añoite.',
  'mcp.oauthNote':
    'Rehóta servidor jeike páginape ha rejujeýta ápe. Jeike oñeñongatu cifrado ko aparato-pe.',
  'mcp.connecting': 'Ojoaju hína…',
  'mcp.needsAuth': 'Tekotevẽ reike',
  'mcp.notConnected': 'Ndojoajúi',
  'mcp.use': 'Eipuru servidor {name}',
  'mcp.reconnect': 'Embojoaju jey',
  'mcp.refresh': 'Embopyahu tembipuru',
  'mcp.refreshHint':
    'Omoñe’ẽ jey servidor rembipuru, katupyry ha app upe ñembojoaju voi rupive: ndaikotevẽi eike jey, ha chat ombohováiva oñongatu hembipuru opa peve. Servidor ndaikatúiramo ohechauka jey chupekuéra, oñembojoaju ñepyrũ guive: hembipurukuéra okañy sapy’ami, ha upérõ oñembohenóiva ikatu ndoikói.',
  'mcp.remove': 'Enohẽ',
  'mcp.removeConfirm': '¿Renohẽtapa {name} ko aparato-gui, icabecera ha ijeike reheve?',
  'mcp.signIn': 'Eike',
  'mcp.signOut': 'Esẽ',
  'mcp.tools': 'Herramienta-kuéra: {count}',
  'mcp.readOnly': 'oñemoñe’ẽ añoite',
  'mcp.toolsNote':
    'Opa tembipuru omoirũ chat ñemoneĩ reko (ko’ágã: {mode}), ndereme’ẽiramo chupe iñemoneĩ tee. Iapp ñehenói osegi upe reko voi. “Eporandu tapiaite” oporandu opa jey, Auto-pe jepe, app-kuérape avei. Jejokopyre: ndojeikuave’ẽi pytyvõhárape, ha oñemboyke iaplicación ñehenói. Pe ñemoambue oiko ñe’ẽmondo upéi guive.',
  'mcp.tool.appOnly': 'aplicación peguarã añoite',
  'mcp.tool.destructive': 'ikatu omboguete marandu',
  'mcp.tool.hasApp': 'oguereko ojehechakuaáva',
  'mcp.tool.appOff': 'Ijehechakuaáva ndojehechaukái: ko servidor aplicación oñemboguepyre.',
  'mcp.perm.for': 'Ñemoneĩ {name} peguarã',
  'mcp.perm.mode': 'Reko rupi',
  'mcp.perm.allow': 'Emoneĩ tapiaite',
  'mcp.perm.ask': 'Eporandu tapiaite',
  'mcp.perm.deny': 'Ejoko',
  'mcp.perm.warn':
    'Ko tembipuru ikatu omboguete térã omoambue marandu servidor-pe. “Emoneĩ tapiaite” ndive oiko oporandu’ỹre, opaite reko-pe.',
  'mcp.perm.warnConfirm': 'Emoneĩ jepeve',
  'mcp.perm.badName':
    'Ndaikatúi oñeñongatu permiso ko tembipuru réra-pe (ipukueterei térã oguereko letra ndaikatúiva oñeñongatu), upévare osegi reko.',
  'mcp.perm.full': 'Ko servidor oguereko {max} permiso ijeheguáva. Ejevy raẽ peteĩ “Reko rupi”-pe.',
  'mcp.perm.notListed':
    'Ko’ág̃a servidor nohechaukái ko tembipuru. Embopyahu hembipurukuéra ha eñeha’ã jey.',
  'mcp.perm.shared':
    'Ambue tembipuru ko servidor-pegua oguereko pytyvõhára-pe g̃uarã upe réra voi: mokõivépe oñemboguata pe permiso hekopytũvéva.',
  'mcp.perm.kept':
    'Tembipuru servidor nohechaukáiva ko’ág̃a ha oñongatúva permiso: {count}. Hese “Eporandu tapiaite” ha “Ejoko” oiko jey ohechaukáramo chupekuéra; “Emoneĩ tapiaite” oho hembipururendive.',
  'mcp.perm.forget': 'Ehesarái chuguikuéra',
  'mcp.perm.custom': 'Ijeheguáva',
  'mcp.perm.forGroup': 'Ñemoneĩ opaite herramienta “{group}”-pe guarã',
  'mcp.perm.forAll': 'Ñemoneĩ opaite herramienta servidor {name} peguarã',
  'mcp.perm.warnMany':
    'Herramienta ko’ápe ikatúva omboguete térã omoambue marandu servidor-pe: {count}. “Emoneĩ tapiaite” ndive oiko oporandu’ỹre, opaite reko-pe.',
  'mcp.perm.batchFull':
    'Peteĩ servidor oñongatu {max} permiso ijeheguáva peve, ha upéicha oĩta {count}. Mba’eve noñemoambuéi: eiporavo peteĩ aty michĩvévape, térã ejevy raẽ mbovymi herramienta “Reko rupi”-pe.',
  'mcp.perm.batchNotListed':
    'Servidor nohechaukái ko’ág̃a mbovymi ko’ã herramienta apytégui. Mba’eve noñemoambuéi: embopyahu umi herramienta ha eha’ã jey.',
  'mcp.perm.batchBadName':
    'Ndaikatúi oñeñongatu ñemoneĩ mbovymi ko’ã herramienta réra rehe. Mba’eve noñemoambuéi.',
  'mcp.groupsNote':
    'Peteĩteĩ herramienta oĩ peteĩ aty añóme, tenondegua ohupytýva: “Aplicación peguarã añoite”, “Omoambue térã omboguete marandu” (ojehechakuaáva ndive térã ỹre), “Oñomongetáva”, “Oñemoñe’ẽ añoite”. Upévare “Emoneĩ tapiaite” “Oñomongetáva” térã “Oñemoñe’ẽ añoite”-pe ndohupytymo’ãi herramienta ohaíva. Aty ñemoneĩ oñemoĩ peteĩteĩ herramienta-pe; peteĩ herramienta oñemoambuéva ijehegui ojapo aty “Ijeheguáva”, ha servidor omoĩva upe rire oñepyrũ “Reko rupi”.',
  'mcp.group.all': 'Opaite herramienta',
  'mcp.group.app': 'Aplicación peguarã añoite',
  'mcp.group.write': 'Omoambue térã omboguete marandu',
  'mcp.group.interactive': 'Oñomongetáva',
  'mcp.group.read': 'Oñemoñe’ẽ añoite',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Ko aty herramienta-kuéra',
  'mcp.group.shown': 'Ojojoguáva: {shown} {count}-gui',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Eheka herramienta héra rupi',
  'mcp.filterNote':
    'Filtro ombomichĩnte lista: aty ñemoneĩ ha “Opaite herramienta” oñemoĩ gueteri peteĩteĩ herramienta aty térã servidor-pe, ojehechaukáramo jepe térã nahániri.',
  'mcp.now.assistant': 'Ko’ágã, pytyvõhára peguarã: {what}',
  'mcp.now.app': 'Ko’ágã, iaplicación peguarã: {what}',
  'mcp.effect.runs': 'oiko oporandu’ỹre',
  'mcp.effect.asks': 'eporandu ndéve raẽ',
  'mcp.effect.blocked': 'jejokopyre',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Eporandu',
  'mcp.mode.askAll': 'Eporandu tapiaite',
  'mcp.mode.readOnly': 'Moñe’ẽ añoite',
  'mcp.skills': 'Ko servidor katupyry',
  'mcp.skillsFor': 'Servidor {name} katupyry',
  'mcp.skillsNote':
    'Ñeha’ã. Servidor katupyry oñeme’ẽ pytyvõhárape, ha ojeporandu ndéve chat-pe peteĩva moñe’ẽrã og̃uahẽ mboyve chupe. Emyandýramo oñembojoaju jey, protocolo ipyahuvéva (2026-07-28) reheve servidor oguerekóramo.',
  'mcp.apps': 'Ko servidor aplicación',
  'mcp.appsFor': 'Servidor {name} aplicación',
  'mcp.appsNote':
    'Peteĩ herramienta interfaz tee, ojehechaukáva chat-pe peteĩ jyvyra ñemi’ãme ambue tendápe (agent-demo-apps.dudko.workers.dev): ndaikatúi omoñe’ẽ ko chat, ne llave ni ne marandurenda. Iherramientakuna ohapykueho permiso eiporavova herramientakunarã: Auto-pe omba’apo ojeporandu’ỹre; Eporandu-pe peteĩ ñemoambue oha’arõ ne mbohovái; Moñe’ẽ añoite-pe ojemboyke. Ñemoneĩ reme’ẽva peteĩ tembipurúpe ko lista iguýpe oĩ reko renondépe. Ojedesactiva ijypýpe.',
  'mcp.questionsNote':
    'Peteĩ herramienta jeheñói aja servidor ikatu ojerure ndéve emyenyhẽ peteĩ formulario. Nembohovái oho upe servidor-pe añoite: ni araka’eve pytyvõhárape, ha noñeñongatúi.',
  'mcp.err.url':
    'Ehai peteĩ dirección web https://example.com/mcp-icha, usuario réra ha contraseña’ỹre ipype.',
  'mcp.err.insecure':
    'Ikatu ojepuru dirección https:// añoite (http:// oiko localhost-pe g̃uarã añoite).',
  'mcp.err.duplicate': 'Ko servidor oĩma lista-pe.',
  'mcp.err.header':
    'Káda cabecera oikotevẽ peteĩ téra ha peteĩ valor peteĩ líneape. Oĩ téra navegador omoĩva, ha ndaikatúi ojepuru.',
  'mcp.err.limit': 'Aplicación noñongatuvéi servidor. Enohẽ raẽ peteĩ.',
  'mcp.err.noAnswer':
    'Servidor nombohovái. Ndaikatúi ojehupyty, térã ndohejái jerure {origin}-gui (iconfiguración CORS ohejava’erã ko dirección).',
  'mcp.err.corsHeaders':
    'Oĩ jerure opytáva mbohovái’ỹre. Servidor, térã iservidor jeike rehegua, ohejava’erã {origin} ha jerure cabecera-kuéra iconfiguración CORS-pe.',
  'mcp.err.elsewhere': 'Servidor omondo aplicación ambue dirección-pe ({host}). Upéva noñemoirũi.',
  'mcp.err.unauthorized':
    'Servidor ombotove jerure ({status}). Ehecha cabecera-kuéra, térã eiporavo jeike.',
  'mcp.err.status': 'Servidor ombohovái peteĩ jejavýpe ({status}).',
  'mcp.err.timeout': 'Servidor nombohováii hi’araitépe.',
  'mcp.err.failed': 'Ndaikatúi ojoaju: kóva nombohovái servidor MCP-icha.',
  'mcp.err.notSaved':
    'Navegador nondoñongatúi kóva: iñongatuha ko sitio-pe guarã henyhẽ térã ndaipóri. Mba’eve noñemoambuéi.',
  'mcp.err.oauth': 'Jeike noñemohu’ãi. Eñeha’ã jey.',
  'pwa.install': 'Emoĩ aplicación',
  'pwa.installShort': 'Emoĩ',
  'pwa.iosHint': 'Emoĩ hag̃ua: epoko Compartir, upéi “Añadir a pantalla de inicio”.',
  'pwa.installed': 'Aplicación oĩma ko aparato-pe.',
  'pwa.updateReady': 'Aplicación pyahu oĩma.',
  'pwa.reload': 'Emyanyhẽ jey',
  'tabs.wiped':
    'Opa mba’e ko aparatope oñembogue aplicación ambue tendápe, upévare ko tenda oñepyrũ jey.',
  'tabs.restored':
    'Aplicación ambue tendápe oñemoĩjey peteĩ copia de seguridad, upévare ko tenda oñepyrũ jey hendive.',
  'outdated.data':
    'Ne marandu oĩ gueteri ko’ápe, ko aparatope. Aplicación ipyahuvéva ojagarrá umíva, ha ko togue ymavéva ndaikatúi omoñe’ẽ. Emyanyhẽjey erekóvo ipyahuvéva.',
  'outdated.still':
    'Kóva ha’e gueteri pe itujavéva. Emboty aplicación ambue tenda ha ovetã, ema’ẽ erekópa internet, ha upéi emyanyhẽjey.',
  'app.crashed': 'Oĩ mba’e ndoikoporãiva ko pantalla-pe.',
  'app.resetChat': 'Emoñepyrũ jey ko ñe’ẽnguéra',
  'pwa.offline':
    'Ndereguerekói internet. Aplicación ojepe’a red’ỹre, ha katu mbohovái oikotevẽ joaju me’ẽhára ndive.',
  'dec.title': 'Jeporavo',
  'dec.lead':
    'Peteĩ modelo michĩ ha pya’e ombohovái agente porandu mboty - peteĩ marandu oikotevẽpa plan, ojapopa tembiapo - ha ohejavaerã chat modelo-pe ndoikuaái porãvéramo.',
  'dec.off': 'Mbogue',
  'dec.sends':
    'Opa porandu - nde marandu, plan, umi resultado ko’ãgã peve - oho {provider}-pe nde clave reheve.',
  'dec.sendsServer':
    'Opa porandu oho nde servidor {provider}-pe, ome’ẽvaerã token probabilidad (logprobs); ndome’ẽiva ndojepuruí.',
  'dec.sendsDevice':
    'Ombohovái ko mba’e’okápe: ndojeguerahaukái mba’eve. Peteĩ clasificador michĩ - ombohovái oikuaa porãrõ añoite.',
  'od.consentDecisions':
    '{size} Hugging Face-gui (huggingface.co), oñeñongatu ko navegador-pe ko mba’e’okápe. Omba’apo ko’ápe: ha’e omoñe’ẽva ndojeguerahaukái mamove upévare. Ombohovái agente porandu mboty oikuaa porãrõ añoite, ha ohejavaerã ambue chat modelo-pe. Itembiporu ({runtime}) ou ko sitio-gui.',
  'od.deleteAskDecisions':
    'Ñamboguépa {model} ({size}) ko mba’e’okágui? Jeporavo ko mba’e’okápe opa remboguejy jey peve.',
  'self.chatModel': 'Ñomongeta modelo',
  'self.roleModel': 'Modelo: {role}',
  'self.skill': 'Katupyry: {name}',
  'self.connectMcp': 'Embojoaju peteĩ MCP servidor',
  'self.connectMcpText':
    'Ombojoapy peteĩ servidor idirección rupive. Clave térã jeike rehai nde voi, aplicación-pe.',
  'self.connectMcpNote': 'Embojoaju servidor rejeroviáva añoite: mba’e ombohováiva oho modelo-pe.',
  'self.serverOff': 'Embogue peteĩ MCP servidor',
  'self.serverOffText': 'Servidor opyta lista-pe; pytyvõhára ndohupytyvéima iherramientakuéra.',
  'self.server': 'Servidor',
  'self.connectProvider': 'Embojuruja formulario embojoaju hag̃ua me’ẽhára',
  'self.connectProviderText': 'Clave rehai upépe nde voi; pytyvõhára ndohecháiva araka’eve.',
  'self.provider': 'Me’ẽhára',
  'self.openSettings': 'Embojuruja peteĩ ñemboheko rogue',
  'self.openSettingsText': 'Ohechauka rogue; ijehegui ndomoambuéi mba’eve.',
  'self.page': 'Rogue',
  'self.toolsWhere':
    'Rehecha peteĩteĩ ñemoambue ojejapo mboyve. Oñemboheko “MCP servidor” pestaña-pe, “Tembipuru’i ñemboheko” guýpe.',
}

export default gn
