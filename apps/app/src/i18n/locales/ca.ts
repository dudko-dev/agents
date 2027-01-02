import type { Catalog } from '../en.ts'

/** Català. Tractament de tu, com a les aplicacions d’ús habitual. */
const ca: Catalog = {
  'onb.title': 'El teu assistent, al navegador',
  'onb.lead':
    'Connecta un proveïdor de models amb la teva clau d’API. La clau es xifra i es desa en aquest dispositiu, i només s’envia a aquest proveïdor.',
  'onb.pick': 'Tria un proveïdor',
  'onb.more': 'Podràs connectar més proveïdors més endavant, a la configuració.',
  'prov.google': 'Models Gemini. Hi ha un pla gratuït.',
  'prov.anthropic': 'Models Claude.',
  'prov.openai': 'Models GPT.',
  'prov.openrouter': 'Una sola clau per a models de moltes empreses.',
  'prov.deepseek': 'Models DeepSeek.',
  'prov.qwen': "Models Qwen d'Alibaba Cloud.",
  'prov.kimi': 'Models Kimi de Moonshot AI.',
  'prov.cloudflareGateway':
    'El vostre Cloudflare AI Gateway: els models de molts proveïdors en una sola adreça, amb imatges i veu de Workers AI.',
  'prov.local':
    'Els teus propis servidors compatibles amb OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, una passarel·la: un o diversos, per a xat, imatges o veu. Normalment sense clau; en aquest ordinador, res no en surt.',
  'prov.localName': 'El teu servidor (compatible amb OpenAI)',
  'srv.add': 'Afegeix un servidor',
  'srv.edit': 'Edita',
  'srv.editTitle': 'Edita {server}',
  'srv.rowBlurb': 'El teu propi servidor compatible amb OpenAI.',
  'srv.removeConfirm':
    'Vols treure {server}? L’adreça, la clau, les capçaleres addicionals, la llista de models i les seves veus s’esborren d’aquest dispositiu, i les veus creades en ell s’esborren al servidor quan la seva API ho permet.',
  'srv.name': 'Nom',
  'srv.nameHint': 'Com anomena l’app aquest servidor, per exemple «Ollama» o «Imatges».',
  'srv.nameTaken': 'Un altre dels teus servidors ja té aquest nom.',
  'srv.addressHelp':
    'https:// funciona amb qualsevol amfitrió. L’http:// simple només funciona amb localhost i 127.0.0.1: aquesta pàgina se serveix per https i el navegador bloqueja les seves sol·licituds a qualsevol altra adreça http (contingut mixt).',
  'srv.keepSecret':
    'Deixa-ho buit per conservar el valor desat. Només es conserva mentre l’adreça sigui la mateixa.',
  'srv.headerName': 'Nom de la capçalera',
  'srv.headerValue': 'Valor',
  'srv.headerAdd': 'Afegeix una capçalera',
  'srv.headerRemove': 'Treu aquesta capçalera',
  'prov.webllmName': 'Xat en aquest dispositiu',
  'prov.webllm':
    'Un model de xat al vostre navegador, baixat una vegada de Hugging Face i GitHub: sense clau, i el que li escriviu es queda al dispositiu. Només xat: sense imatges, cerca web ni veu a través seu.',
  'key.title': 'Connecta {provider}',
  'key.apiKey': 'Clau d’API',
  'key.getKey': 'On aconseguir una clau',
  'key.show': 'Mostra',
  'key.hide': 'Amaga',
  'key.connect': 'Connecta',
  'key.checking': 'S’està comprovant…',
  'key.back': 'Enrere',
  'key.note':
    'Per comprovar la clau, l’aplicació demana al proveïdor la llista de models. Després, la clau es desa xifrada en aquest navegador.',
  'key.required': 'Omple aquest camp.',
  'key.region': 'Regió',
  'key.regionHint': "Una clau només funciona a la regió on s'ha creat.",
  'key.baseUrl': 'Adreça del servidor',
  'key.baseUrlHint':
    'La seva adreça compatible amb OpenAI. http sense xifrar només a localhost o 127.0.0.1.',
  'key.baseUrlHintApp': 'La seva adreça compatible amb OpenAI.',
  'key.plainHttp': 'http sense xifrar: la clau i el xat viatgen per aquesta xarxa sense xifratge.',
  'key.apiKeyOptional': 'Clau d’API (opcional)',
  'key.apiKeyOptionalHint': 'Només si el servidor en demana una. S’envia només a aquesta adreça.',
  'key.window': 'Finestra de context (tokens)',
  'key.windowHint':
    'Indiqueu la finestra amb què s’ha iniciat el servidor (l’ajuda de sota explica com). Buit: el que indica el servidor; si no, 4.096.',
  'key.tools': 'Crides a eines',
  'key.toolsHint': 'Si no n’esteu segur, deixeu el primer: funciona amb qualsevol model.',
  'key.images': 'Imatges',
  'key.imageModel': 'Model d’imatges (opcional)',
  'key.imageModelHint':
    'El model del teu servidor que crea imatges (POST /v1/images/generations). Buit: se’n cerca un a la llista amb un nom que ho indiqui.',
  'key.imageEdits': 'Imatges de referència',
  'key.speechModel': 'Model de veu (opcional)',
  'key.speechModelHint':
    'El model amb què el teu servidor llegeix en veu alta (POST /v1/audio/speech), per exemple tts-1-hd. Buit: se’n cerca un a la llista amb un nom que ho indiqui.',
  'key.headers': 'Capçaleres addicionals (opcional)',
  'key.headersHint':
    'S’envien només a l’adreça d’aquest servidor - per exemple CF-Access-Client-Id i CF-Access-Client-Secret per a una passarel·la darrere de Cloudflare Access. Aquesta passarel·la també ha de permetre l’origen d’aquest lloc a la configuració CORS.',
  'cfg.address': 'Adreça de la passarel·la',
  'cfg.addressHint':
    'L’adreça de la vostra passarel·la al vostre domini, per exemple https://ai.example.com - amb /compat o sense.',
  'cfg.token': 'Testimoni de la passarel·la (opcional)',
  'cfg.tokenHint':
    'Només per a una passarel·la amb autenticació: AI Gateway → la vostra passarel·la → Settings → Authenticated Gateway → Create token. S’envia com a cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (opcional)',
  'cfg.accessIdHint':
    'Només per a una passarel·la darrere de Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (opcional)',
  'cfg.accessSecretHint':
    'Es mostra un sol cop, quan es crea el testimoni de servei. Ompliu els dos camps d’Access o cap.',
  'cfg.imageModel': 'Model d’imatges (opcional)',
  'cfg.imageModelHint':
    'L’identificador d’un model de Workers AI, per exemple @cf/black-forest-labs/flux-1-schnell. La llista de la passarel·la no en té cap, per això se n’ofereixen alguns de coneguts igualment.',
  'cfg.help':
    'Feu servir una passarel·la al vostre domini (AI Gateway → la vostra passarel·la → Domains) que permeti {origin}. Un navegador no pot cridar gateway.ai.cloudflare.com: no deixa que un altre lloc en llegeixi les respostes.',
  'cfg.docs': 'Documentació de Cloudflare AI Gateway',
  'region.international': 'Internacional',
  'region.singapore': 'Internacional (Singapur)',
  'region.china': 'Xina',
  'region.beijing': 'Xina (Pequín)',
  'opt.toolsPrompted': 'Mitjançant instruccions (qualsevol model)',
  'opt.toolsNative': 'Crida de funcions nativa',
  'opt.imagesNo': 'Els models només llegeixen text',
  'opt.imagesYes': 'Els models també llegeixen imatges',
  'opt.editsNo': 'Només a partir d’una descripció',
  'opt.editsYes': 'També a partir de les teves imatges (/v1/images/edits)',
  'local.note':
    'Per comprovar l’adreça, l’aplicació demana al servidor la llista de models. Després l’adreça i la clau es desen xifrades en aquest navegador.',
  'local.test': 'Prova la connexió',
  'local.testing': 'S’està provant…',
  'local.testOk': 'El servidor de {url} respon. Models: {count} - {models}',
  'local.testImages': 'Crea imatges: {models}',
  'local.help.title': 'Com iniciar el servidor per a aquesta pàgina',
  'local.help.intro':
    'L’aplicació crida el servidor directament des d’aquesta pàgina: res no passa per ningú més. Inicieu el servidor, feu que accepti aquesta pàgina ({origin}) i escriviu-ne l’adreça a dalt.',
  'local.help.address': 'Adreça:',
  'local.help.allow': 'Feu que accepti aquesta pàgina:',
  'local.help.ollamaMac': 'Aplicació de macOS: executeu això i reinicieu Ollama:',
  'local.help.ollamaLinux':
    'Servei de Linux: executeu systemctl edit ollama.service, afegiu aquesta línia a [Service], després systemctl daemon-reload i reinicieu Ollama:',
  'local.help.lmstudioApp':
    'A l’aplicació: Developer → Server Settings → Enable CORS. O inicieu el servidor amb:',
  'local.help.llamaNote':
    'Accepta qualsevol pàgina tret que s’executi amb --tools, --agent o MCP; les versions noves escolten al port 9931.',
  'local.help.window':
    'Poseu la finestra de context que el servidor fa servir de debò (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge i Firefox poden preguntar si aquest lloc pot accedir a dispositius de la vostra xarxa: permeteu-ho.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) no deixa que un lloc web accedeixi a un servidor del vostre ordinador: feu servir Chrome, Edge o Firefox.',
  'local.help.lan':
    'Un servidor en un altre ordinador de la xarxa (http://192.168…) el rebutgen els navegadors i la política de seguretat de l’aplicació: doneu-li una adreça https.',
  'local.help.more': 'Més a la guia de l’aplicació',
  'err.unauthorized':
    'El proveïdor no ha acceptat la clau ({status}). Comprova que l’has copiada sencera.',
  'err.forbidden': 'La clau no hi té accés (403). Revisa’n els permisos.',
  'err.rateLimited':
    'De moment el proveïdor ho rebutja (429): massa sol·licituds o quota esgotada.',
  'err.noBalance':
    "El proveïdor s'hi ha negat: el saldo del compte s'ha esgotat ({status}). Recarregueu-lo al proveïdor i torneu-ho a provar.",
  'err.contentFilter':
    "El filtre de contingut del proveïdor ha rebutjat aquesta petició ({status}). Formuleu-la d'una altra manera i torneu-ho a provar.",
  'err.notFound': 'El proveïdor no coneix aquesta adreça (404).',
  'err.server':
    'El proveïdor ha respost amb un error ({status}). Torna-ho a provar d’aquí a una estona.',
  'err.network':
    'No s’ha pogut contactar amb el proveïdor. Revisa la connexió; una extensió del navegador també pot bloquejar la sol·licitud.',
  'err.offline': 'No tens connexió. Connecta’t i torna-ho a provar.',
  'err.noModels':
    'La clau funciona, però el proveïdor no té cap model de xat que pugui cridar eines.',
  'err.badResponse': 'El proveïdor ha respost d’una manera que l’aplicació no esperava.',
  'err.invalidCredential':
    'Algunes dades no tenen la forma que fa servir el proveïdor. Revisa-les i torna-ho a provar.',
  'err.localUnreachable':
    'No ha respost res a {url}. Comproveu que el servidor s’executa en aquesta adreça i port. A Safari un lloc web no pot accedir a l’ordinador: feu servir Chrome, Edge o Firefox.',
  'err.localCors':
    'El servidor de {url} ha respost però ha rebutjat aquesta pàgina (CORS). Feu que accepti {origin} - {fix} - i reinicieu-lo.',
  'err.localBlocked':
    'El navegador no deixa que aquest lloc accedeixi a {url}. Permeteu l’accés a la xarxa o a aquest dispositiu a la configuració del lloc (al costat de la barra d’adreces) i torneu-ho a provar.',
  'err.localUrlInvalid':
    'Això no és una adreça de servidor. Escriviu-ne una com http://localhost:11434/v1.',
  'err.localUrlScheme': 'Només es poden fer servir adreces http:// i https://.',
  'err.localUrlInsecure':
    'L’http sense xifrar només funciona a localhost o 127.0.0.1 (aquest ordinador): en altres llocs els navegadors el rebutgen des d’una pàgina https, i també la política de seguretat de l’aplicació. Per a un servidor en un altre ordinador, feu servir https.',
  'err.localUrlUserinfo':
    'No poseu cap nom d’usuari ni contrasenya a l’adreça: escriviu la clau al seu camp.',
  'err.localUrlQuery': 'Escriviu l’adreça sense ? ni #.',
  'err.localUrlOutside':
    'L’aplicació no ha enviat cap sol·licitud fora de l’adreça del servidor ({base}): només aquesta adreça rep la clau.',
  'err.localImageElsewhere':
    'El teu servidor ha respost amb una imatge en una altra adreça. L’app només pren imatges del mateix servidor.',
  'err.localWindow': 'La finestra de context és un nombre de tokens, a partir de 2.048.',
  'err.localNoModels':
    'El servidor respon, però no llista cap model utilitzable: ni de xat, ni d’imatges, ni de veu. Carrega’n un primer (per exemple ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access necessita el Client ID i el Client Secret. Ompliu-los tots dos o deixeu-los tots dos buits.',
  'err.cfHost':
    'Un navegador no pot cridar gateway.ai.cloudflare.com: no deixa que {origin} en llegeixi les respostes (CORS). Feu servir una passarel·la al vostre domini (AI Gateway → la vostra passarel·la → Domains).',
  'err.cfCors':
    'La passarel·la de {url} ha respost però ha rebutjat aquesta pàgina (CORS). Ha de permetre {origin}. Si és darrere de Cloudflare Access, comproveu també el Client ID i el Client Secret.',
  'err.cfUnreachable':
    'No ha respost res a {url}. Comproveu l’adreça de la passarel·la i la connexió.',
  'err.cfRefused':
    'La passarel·la ha denegat l’accés ({status}). Comproveu el testimoni de la passarel·la i el Client ID i el Client Secret de Cloudflare Access.',
  'err.cfUrlInvalid':
    'Això no és l’adreça d’una passarel·la. Escriviu-ne una com https://ai.example.com.',
  'err.cfModel':
    'El model d’imatges és un identificador de Workers AI, com ara @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Aquesta capçalera no es pot enviar: {name}. Fes servir un nom senzill (lletres, xifres, guions) que el navegador permeti, amb un valor en una sola línia.',
  'err.serverSaid': '{server} ha respost amb un error ({status}): «{message}»',
  'err.localRun':
    'El teu servidor no ha respost. Comprova que encara funciona i accepta aquesta pàgina (Configuració → Proveïdors).',
  'err.run':
    'No s’ha pogut acabar la resposta. Torna-ho a provar; si continua passant, revisa el proveïdor i els seus models a la configuració.',
  'err.runContext':
    'Aquesta conversa és massa llarga per a {model} (la seva finestra és de ~{window} tokens), fins i tot amb la part anterior resumida. Comenceu un xat nou o trieu un model amb una finestra més gran.',
  'err.runContextNoSize':
    'Aquesta conversa és massa llarga per a la finestra de {model}, fins i tot amb la part anterior resumida. Comenceu un xat nou o trieu un model amb una finestra més gran.',
  'err.runOverhead':
    "Només les instruccions i les eines de l'agent necessiten uns {tokens} tokens, més del que cap a la finestra de {model}. Trieu un model amb una finestra més gran o desactiveu alguns servidors MCP i habilitats.",
  'err.runNoPlan':
    "{model} no ha seguit el format de l'agent: no ha escrit cap pla que l'agent pugui llegir. Torneu-ho a provar o trieu un model més potent.",
  'err.runCutOff':
    "{model} s'ha tallat als {tokens} tokens abans d'acabar el pla. Trieu un model més potent o un amb una finestra més gran.",
  'err.runCutAssumed':
    '{model} s’ha tallat a {tokens} tokens abans d’acabar el pla: la seva part d’una finestra de {window} tokens que l’app ha suposat perquè {server} no n’indica cap. Si el servidor l’executa amb una finestra més gran, indiqueu-la als ajustos fins d’aquest model.',
  'err.runNoAnswer':
    '{model} no ha escrit cap resposta. Torneu-ho a provar o trieu un model més potent.',
  'err.toolsRefused':
    '{server} ha rebutjat les crides a eines per a {model}. A Configuració → Proveïdors, poseu les crides a eines a «Mitjançant instruccions», o trieu un altre model.',
  'tiers.title': 'Models',
  'tiers.providerTitle': 'Models de {provider}',
  'tiers.lead': 'Triats per a tu entre el que ofereix {provider}. Pots canviar-ne qualsevol.',
  'tiers.leadAll':
    'Triats per a tu entre el que ofereixen els teus proveïdors. Cada paper pot ser qualsevol model de qualsevol d’ells.',
  'tiers.providerLead':
    'El model que {provider} dona a cada paper. Tria un dels seus models per fer-lo servir en aquest paper.',
  'tiers.allRoles': 'Papers de tots els proveïdors',
  'tiers.smart': 'Intel·ligent',
  'tiers.smartHint': 'Planifica la feina i escriu la resposta.',
  'tiers.medium': 'Equilibrat',
  'tiers.mediumHint': 'Fa la major part de la feina.',
  'tiers.cheap': 'Ràpid',
  'tiers.single':
    'El xat fa servir {model} per a tot. Aquests tres tornen a aplicar-se quan trieu «Auto» al xat.',
  'tiers.cheapHint': 'Passos senzills, al cost més baix.',
  'tiers.thinkingHint': 'El que triïs al xat té preferència.',
  'tiers.thinkingDevice': 'En aquest dispositiu: la fixa el model, no aquí.',
  'tiers.acrossHint':
    'Cada paper es tria entre tots els teus proveïdors: el més potent per a «Intel·ligent», el de millor relació qualitat-preu per a «Equilibrat», el més barat per a «Ràpid». Cada crida va al seu propi proveïdor, amb la seva pròpia clau.',
  'tiers.fallback':
    'La teva tria, {model} ({provider}), ara no està disponible, així que aquest paper fa servir «Auto».',
  'tiers.inUse': 'En ús',
  'tiers.inUseHere': 'En ús',
  'tiers.inUseElsewhere': 'En ús: {model} · {provider}',
  'tiers.auto': 'Automàtic',
  'tiers.chooseHere': 'Tria un model…',
  'tiers.window': '{tokens} tokens de context',
  'tiers.count': {
    one: '{count} model adequat',
    many: '{count} de models adequats',
    other: '{count} models adequats',
  },
  'tiers.reused':
    'Aquest proveïdor té menys de tres models adequats, així que un model fa més d’un paper.',
  'tiers.updated': 'Llista del {date}',
  'tiers.refresh': 'Actualitza la llista',
  'tiers.continue': 'Comença a xatejar',
  'use.title': 'Models en ús',
  'use.lead':
    'Només s’utilitzen els models activats aquí: «Automàtic» tria entre ells i només ells apareixen a l’aplicació. Un grup activat també incorpora els models que el servidor hi afegeixi.',
  'use.choose': 'Tria models',
  'use.needed': {
    one: '{server} ofereix {count} model. Tria quins pot utilitzar l’aplicació. Fins llavors només s’utilitzen els models que has triat tu.',
    many: '{server} ofereix {count} de models. Tria quins pot utilitzar l’aplicació. Fins llavors només s’utilitzen els models que has triat tu.',
    other:
      '{server} ofereix {count} models. Tria quins pot utilitzar l’aplicació. Fins llavors només s’utilitzen els models que has triat tu.',
  },
  'use.noChat':
    'Cap dels models activats de {server} no pot conversar. Tria quins models pot utilitzar l’aplicació.',
  'use.allUsed': {
    one: 'S’utilitza {count} model',
    many: 'S’utilitzen tots els {count} de models',
    other: 'S’utilitzen tots els {count} models',
  },
  'use.some': 'En ús: {used} de {total}',
  'use.all': 'Tots',
  'use.none': 'Cap',
  'use.group': 'Utilitza tots els models de {group}',
  'use.model': 'Utilitza {model}',
  'use.other': 'Sense grup',
  'use.count': '{used} de {total}',
  'use.named': 'Definit a la configuració del servidor',
  'use.pinned': 'Sempre en ús: per a imatges i veu',
  'unavail.message': '{model} ({tier}) no està disponible amb aquesta clau.',
  'unavail.noBalance': '{model} ({tier}): el saldo del compte de {provider} s’ha esgotat.',
  'unavail.refused': '{model} ({tier}): {provider} no ha acceptat la clau.',
  'unavail.action': 'Tria un altre model',
  'reason.newest': '{family} més recent',
  'reason.newestPreview': '{family} més recent, en versió preliminar',
  'reason.cheapest': 'el més barat dels que fan servir eines',
  'reason.priciest': 'el més car, per tant probablement el més capaç',
  'reason.middle': 'de preu entre els altres dos',
  'reason.nearest': 'el més proper dels que queden',
  'reason.reused': 'el mateix que «{tier}»',
  'reason.only': 'l’únic model adequat',
  'reason.override': 'la teva tria',
  'reason.across': '{reason}, el millor dels teus proveïdors per a aquest paper',
  'chat.emptyTitle': 'En què et puc ajudar?',
  'chat.voiceMessage': 'Missatge de veu',
  'chat.notHere':
    "Aquest xat no és en aquest dispositiu. Els xats es desen al navegador on es van crear: un enllaç a un xat només l'obre allà.",
  'chats.stops': 'Encara s’estan escrivint respostes. Això les atura.',
  'chat.emptyLead':
    'Pregunta en qualsevol llengua. Per a respostes exactes, com sumes, dates o endreçar una llista, puc executar un petit programa.',
  'chat.try1': 'Quants dies falten perquè s’acabi l’any?',
  'chat.try2': 'Ordena aquesta llista i treu-ne els repetits: pera, poma, figa, poma, kiwi, pera',
  'chat.try3': 'Ajuda’m a escriure una resposta amable per declinar una invitació',
  'chat.orchestrate': 'Executa una tasca com un graf d’agents',
  'chat.orchestrateHint': 'Descriu la tasca per al graf d’agents.',
  'chat.orchestrateExample':
    'Compara tres llenguatges de programació per al backend:\n1. Recull informació sobre els llenguatges més populars\n2. Tria els 3 primers i, en paral·lel, tria els criteris per avaluar un llenguatge\n3. Avalua en paral·lel els llenguatges triats\n4. Fes que uns crítics revisin les avaluacions\n5. Munta el resultat en una taula HTML ben feta',
  'chat.settings': 'Configuració',
  'chat.provider': 'Proveïdor',
  'chat.auto': 'Automàtic',
  'chat.autoAcross': 'Automàtic entre proveïdors',
  'chat.autoAcrossShort': 'Automàtic · tots',
  'chat.thinkingFallback': 'Per defecte ({level} no disponible per a aquests models)',
  'chat.fitDone':
    "S'ha canviat a {model} (finestra de ~{window} tokens): {by} ha resumit la conversa anterior perquè hi càpiga.",
  'chat.fitTooLong':
    "S'ha canviat a {model} (finestra de ~{window} tokens): fins i tot resumida per {by}, aquesta conversa hi és massa llarga. Comenceu un xat nou o trieu un model amb una finestra més gran.",
  'chat.fitNone':
    "Aquesta conversa és massa llarga per a {model} (finestra de ~{window} tokens) i cap model connectat no l'ha pogut resumir. Comenceu un xat nou o trieu un model amb una finestra més gran.",
  'chat.runWindow': 'finestra ~{tokens}',
  'chat.runWindowCompacted': 'finestra ~{tokens} · compactada',
  'chat.fitOverhead':
    'La finestra de {model} (~{window} tokens) és massa petita fins i tot per a les instruccions i les eines de l’assistent soles (uns {tokens} tokens). Tria un model amb una finestra més gran.',
  'chat.fitOverheadDevice':
    'La finestra de {model} (~{window} tokens) és massa petita per a les instruccions i les eines de l’assistent en aquest dispositiu (uns {tokens} tokens). Tria un model amb una finestra més gran.',
  'chat.noFileWritten': 'En aquesta resposta no s’ha escrit cap fitxer.',
  'chat.tooSmall': 'massa petit per a aquest xat',
  'chat.noToolCalls': 'eines mitjançant instruccions',
  'models.showAll': 'Mostra tots els models',
  'models.hideUnfit': "Amaga els models que no poden fer funcionar l'agent",
  'models.hiddenNote':
    "Models amagats que no poden fer funcionar l'agent: {count}. Activeu-ho per veure'ls amb el motiu; encara en podeu triar un.",
  'models.whyNotChat': 'no és un model de xat',
  'models.whyNoTools': 'sense crides a eines',
  'models.whyTooSmall': "massa petit per a l'agent",
  'picker.title': 'Trieu un model',
  'picker.open': 'Cerca entre tots els models…',
  'picker.search': 'Cerca models',
  'picker.pinned': 'Fixats',
  'picker.recent': 'Recents',
  'picker.pin': 'Fixa {model}',
  'picker.unpin': 'Deixa de fixar {model}',
  'picker.none': 'Cap model coincideix amb «{query}».',
  'picker.tools': 'eines',
  'picker.vision': 'imatges',
  'chat.allModels': 'Tots els models…',
  'files.add': 'Afegeix fitxers',
  'files.downloadAll': 'Baixa-ho tot (.zip)',
  'files.clear': 'Esborra tots els fitxers',
  'files.clearConfirm': 'Vols esborrar tots els fitxers d’aquest dispositiu? No es pot desfer.',
  'files.note':
    'Els fitxers es queden en aquest navegador. L’assistent els pot llegir i escriure’n de nous.',
  'files.tooLarge': '{name} fa més de {mb} MB, així que no s’ha afegit.',
  'files.tooManyPixels': '{name} té més de {mp} megapíxels, així que no s’ha afegit.',
  'files.originalNotKept':
    '{name} fa més de {mb} MB, així que en aquest dispositiu només se n’ha desat el text: l’original no s’ha desat.',
  'files.quota':
    'En aquest navegador ja no queda lloc per a {name}. Esborra alguns fitxers i torna-ho a provar.',
  'files.failed': 'No s’ha pogut desar {name}.',
  'files.zipTooLarge':
    'Els fitxers ocupen més de {mb} MB en total: és massa per a un sol arxiu en aquest navegador. Baixa’ls d’un en un.',
  'files.zipFailed': 'No s’ha pogut crear l’arxiu.',
  'pdf.scanSeen': "Escaneig · pàgines que veu l'assistent: {shown} de {total}",
  'pdf.scanNoImages':
    "Escaneig · aquest model de xat no llegeix imatges, així que l'assistent no el veu",
  'pdf.mixedSeen': "Pàgines escanejades que l'assistent veu com a imatges: {shown} de {pages}",
  'pdf.mixedNoImages': 'Pàgines escanejades que aquest model de xat no pot llegir: {pages}',
  'pdf.scanReading': "S'està llegint l'escaneig {name}: pàgina {page} de {total}",
  'pdf.scanStop': 'Atura',
  'pdf.scanUnreadable':
    "Aquest PDF és un escaneig i no s'ha pogut llegir cap de les seves pàgines com a imatge.",
  'pdf.scanProtected':
    'Aquest PDF està protegit amb contrasenya o té restriccions, així que les seves pàgines escanejades no es poden llegir aquí. Una còpia desada sense protecció (per exemple, impresa en PDF) sí que es pot llegir.',
  'pdf.scanStopped': "Aturat: no s'ha adjuntat res de {name}.",
  'pdf.failed':
    'No s’ha pogut llegir aquest PDF. Pot estar malmès, protegit amb contrasenya o ser massa gran.',
  'att.noImages':
    'El model del xat no pot llegir imatges. Tria un altre model a Configuració o descriu la imatge amb paraules.',
  'att.noFiles': 'El model del xat no pot llegir aquest tipus de fitxer. Enganxa’n el text.',
  'img.title': 'Imatges',
  'img.lead':
    'L’assistent pot crear imatges amb un model d’imatges d’un proveïdor connectat. Cada imatge es paga amb la teva clau.',
  'img.leadOff':
    'L’assistent pot crear imatges amb un model d’imatges d’un proveïdor connectat (cada imatge es paga amb la teva clau), del teu propi servidor o en aquest dispositiu.',
  'img.leadServer':
    'L’assistent crea imatges amb un model d’imatges del teu servidor, {server}. S’executa allà: cap proveïdor no factura res a cap clau teva.',
  'img.leadGateway':
    'L’assistent crea imatges amb un model d’imatges de Workers AI a través del vostre Cloudflare AI Gateway. Cloudflare les factura al vostre compte.',
  'img.leadDevice':
    'L’assistent crea imatges amb {model} en aquest dispositiu. S’executa aquí: gratis i sense connexió un cop baixat el model.',
  'img.off': 'Desactivat',
  'img.model': 'Model d’imatges',
  'img.auto': 'Automàtic: {model}',
  'img.none':
    'Cap dels proveïdors connectats pot crear imatges aquí. Google AI, OpenAI, OpenRouter i Cloudflare AI Gateway sí que poden.',
  'img.noModel': 'Aquesta clau de {provider} no té cap model d’imatges.',
  'img.pictures': 'Quan demano una imatge',
  'img.picturesAsk': 'Pregunta-m’ho',
  'img.picturesGenerate': 'Genera-la sempre',
  'img.picturesDraw': 'Dibuixa-la sempre',
  'img.picturesNote':
    '«Pregunta-m’ho»: una vegada per xat, l’assistent pregunta si cal generar una imatge (fa servir la quota d’imatges d’aquesta clau) o dibuixar-la en SVG.',
  'img.picturesNoteServer':
    '«Pregunta-m’ho»: una vegada per xat, l’assistent pregunta si cal generar una imatge (la fa el teu servidor) o dibuixar-la en SVG.',
  'img.picturesNoteGateway':
    'Pregunta’m: un cop per conversa, l’assistent pregunta si ha de generar una imatge (la fa la vostra passarel·la, la factura Cloudflare) o dibuixar-la com a SVG.',
  'img.picturesNoteDevice':
    '«Pregunta-m’ho»: una vegada per xat, l’assistent pregunta si cal generar una imatge (es fa en aquest dispositiu, gratis) o dibuixar-la en SVG.',
  'img.deviceNote':
    'Les imatges les fa {model} en aquest dispositiu: la descripció no s’envia enlloc i és gratuït. Una imatge fa 384 × 384 píxels i triga uns minuts; el xat mostra com va, amb Atura.',
  'img.deviceNoteCpu':
    'Les imatges les fa {model} en aquest dispositiu: la descripció no s’envia enlloc i és gratuït. Una imatge fa 512 × 512 píxels i triga uns minuts; el xat mostra com va, amb Atura.',
  'img.deviceNote512':
    'Les imatges les fa {model} en aquest dispositiu: la descripció no s’envia enlloc i és gratuït. Una imatge fa 512 × 512 píxels i triga uns minuts; el xat mostra com va, amb Atura.',
  'img.deviceNote1024':
    'Les imatges les fa {model} en aquest dispositiu: la descripció no s’envia enlloc i és gratuït. Una imatge fa 1024 × 1024 píxels i triga uns minuts; el xat mostra com va, amb Atura.',
  'img.deviceOffer':
    'Les imatges també es poden fer en aquest dispositiu, sense proveïdor i sense enviar res: baixeu {model} ({size}) a sota i després trieu «{option}» a dalt. Funciona amb el xip gràfic i triga uns minuts per imatge.',
  'img.deviceModel': 'Model en aquest dispositiu',
  'img.deviceOfferCpu':
    'Les imatges també es poden fer en aquest dispositiu, sense proveïdor i sense enviar res: baixeu {model} ({size}) a sota i després trieu «{option}» a dalt. Funciona amb el processador i triga uns minuts per imatge.',
  'img.deviceAbsent':
    'Les imatges s’han de fer en aquest dispositiu, però {model} no hi és: s’ha suprimit, el navegador l’ha esborrat o és un altre dispositiu. Baixeu-lo a sota o trieu un proveïdor: fins aleshores no es fa cap imatge.',
  'img.deviceMaking': 'S’està fent la imatge en aquest dispositiu: {percent} %',
  'img.deviceLoading': 'S’està carregant {model} en aquest dispositiu…',
  'img.references':
    'Per a una imatge teva o d’alguna cosa que mostres (una foto adjunta, una imatge dels teus fitxers), l’assistent envia aquesta imatge a {provider} juntament amb la descripció, perquè el resultat s’hi assembli.',
  'img.noReferences':
    'Aquest model d’imatges només treballa amb paraules: no pot fer servir una foto adjunta, de manera que una imatge teva no s’assemblarà a tu.',
  'img.refused': 'La imatge no s’ha creat. {reason}',
  'search.title': 'Cerca web',
  'search.lead':
    'L’assistent pot buscar al web quan una pregunta necessita dades actuals. Els resultats es mostren sota el seu pas i la resposta els cita; un resultat s’obre en una pestanya nova. L’aplicació mateixa no baixa cap pàgina.',
  'search.on': 'Cerca al web',
  'search.model': 'Model que cerca',
  'search.noModel': 'Aquesta clau de {provider} no té cap model que pugui cercar.',
  'search.sends':
    'Una cerca envia a {provider} només la consulta que escriu l’assistent - mai la teva conversa ni els teus fitxers - amb la teva clau de {provider}.',
  'search.costGoogle':
    'Cada cerca és una crida curta a Gemini amb Google Search. El nivell gratuït de Google permet unes 20 cerques al dia per model i clau; alguns models, i els comptes més nous, no en tenen de gratuïtes.',
  'search.costAnthropic':
    'Anthropic cobra 10 USD per cada 1.000 cerques. Un administrador del compte pot desactivar la cerca web.',
  'search.costOpenai':
    'OpenAI cobra 10 USD per cada 1.000 cerques amb un model de raonament, i 25 USD sense.',
  'search.costOpenrouter':
    'OpenRouter cobra cada cerca dels teus crèdits (uns 0,007 USD amb la cerca d’Exa), també amb un model gratuït.',
  'search.costKimi': 'Moonshot AI cobra 0,005 USD per cerca.',
  'search.costQwen':
    'Model Studio cobra cada cerca: 10 USD per cada 1.000 a Singapur, uns 0,57 USD per cada 1.000 a Pequín.',
  'search.tokens':
    'Els tokens del model de cerca s’hi afegeixen; es compten en el consum de la resposta, les tarifes per cerca no.',
  'search.failed': 'La cerca web no s’ha fet ({model}). {reason} La resposta ha continuat sense.',
  'search.quota':
    'La quota de cerca d’aquest model amb aquesta clau s’ha esgotat de moment ({status}), o el pla de la clau no en té.',
  'search.notOffered':
    'Aquest model no està disponible per a aquesta clau ({status}): tria un altre model per a la cerca.',
  'search.disabled':
    'La cerca web està desactivada per a aquest compte; el seu administrador la pot activar.',
  'search.action': 'Configuració de la cerca',
  'voice.title': 'Veu',
  'voice.lead': 'Parleu en lloc d’escriure i escolteu les respostes.',
  'voice.stt': 'De veu a text',
  'voice.sttNone':
    'Cap dels vostres proveïdors no converteix aquí la veu en text (Google, OpenAI, OpenRouter i Cloudflare AI Gateway sí).',
  'voice.sttModel': 'Model de veu a text',
  'voice.sttSound':
    'El so va a {provider} amb la vostra clau, només quan feu servir el micròfon o adjunteu una gravació. El que sent el micròfon no es desa en aquest dispositiu.',
  'voice.sttCostOpenai': 'OpenAI cobra per minut d’àudio: uns $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google factura l’àudio com a tokens d’entrada del model (uns 25 per segon); una clau gratuïta té un límit diari.',
  'voice.sttCostOpenrouter':
    'En aquest dispositiu la gravació es converteix en un fitxer WAV; OpenRouter el passa al proveïdor del model triat, a qui es demana que escrigui només el que s’ha dit. Es factura com a entrada d’àudio d’aquest model, als preus que OpenRouter hi indica.',
  'voice.dictation': 'Dictat: el micròfon del quadre de missatge',
  'voice.engine': 'Ho reconeix',
  'voice.engineProvider': '{provider}, amb la vostra clau',
  'voice.engineGateway': 'El vostre Cloudflare AI Gateway',
  'voice.engineBrowser': 'El servei de veu del mateix navegador',
  'voice.engineBrowserNote':
    'Amb el servei del navegador, la vostra veu va al fabricant del navegador —Google a Chrome, Apple a Safari—, no a un proveïdor que hàgiu connectat.',
  'voice.readTitle': 'Lectura en veu alta',
  'voice.read': 'Un botó Escolta a cada resposta',
  'voice.readBy': 'Ho llegeix',
  'voice.readDevice': 'Les veus d’aquest dispositiu (gratuït)',
  'voice.readDeviceNote':
    'La majoria de veus del navegador són en aquest dispositiu i funcionen sense connexió; una de en línia (marcada) envia el text al fabricant del navegador.',
  'voice.online': 'en línia',
  'voice.readProvider': 'Una veu de {provider}',
  'voice.readClone': 'La vostra veu en aquest dispositiu',
  'voice.readModel': 'Un model de veu en aquest dispositiu',
  'voice.cloneNote':
    '{voice} llegeix en anglès en aquest dispositiu: no s’envia res. Els altres idiomes els llegeix la veu del dispositiu, a sota. La primera part triga una estona.',
  'voice.modelNote':
    '{model} llegeix en aquest dispositiu amb la veu triada: no s’envia res i és gratuït. Un idioma que no té el llegeix la veu del dispositiu de sota. El primer fragment triga una mica.',
  'voice.cloneOther':
    'La vostra veu en aquest dispositiu només parla anglès: això ho ha llegit la veu del dispositiu.',
  'voice.modelOther': '{model} no parla aquest idioma: l’ha llegit la veu del dispositiu.',
  'voice.readSends':
    'El text de la resposta va a {provider} amb la vostra clau cada vegada que premeu Escolta.',
  'voice.readSendsServer':
    'El text de la resposta va al vostre servidor, {provider}, cada vegada que premeu Escolta.',
  'voice.readSendsGateway':
    'El text de la resposta passa pel vostre Cloudflare AI Gateway cada vegada que premeu Escolta.',
  'voice.sttSoundGateway':
    'El so passa pel vostre Cloudflare AI Gateway, només quan feu servir el micròfon o adjunteu una gravació. El que sent el micròfon no es desa en aquest dispositiu.',
  'voice.sttCostCloudflare':
    'Workers AI factura per minut d’àudio: uns $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI factura pel text llegit: $0.015 (aura-1) o $0.030 (aura-2) per cada mil caràcters.',
  'voice.ttsModel': 'Model de text a veu',
  'voice.ttsCostOpenai':
    'OpenAI cobra pel text llegit: uns $0.015 per minut (gpt-4o-mini-tts), $15 per milió de caràcters (tts-1).',
  'voice.ttsCostGoogle':
    'Google factura la veu com a tokens de sortida del model; una clau gratuïta té un límit diari.',
  'voice.voice': 'Veu',
  'voice.voiceDefault': 'la predeterminada del navegador',
  'voice.noDeviceVoice':
    'Aquest navegador no té cap veu per a aquesta llengua: les respostes es llegeixen amb la veu predeterminada.',
  'voice.cannotRead':
    'Aquest navegador no pot llegir en veu alta. Trieu la veu d’un proveïdor o un altre navegador.',
  'voice.failed': 'La veu a text no ha funcionat: {reason}',
  'voice.ttsCostLocal': 'Gratis: llegeix el teu propi servidor.',
  'voice.readFallback':
    'El teu servidor no ha respost, així que aquesta resposta es llegeix amb la veu d’aquest dispositiu.',
  'voice.readReplaced':
    '{provider} ara no té cap veu disponible, així que aquesta resposta es llegeix amb una altra veu.',
  'voice.readFailed': 'La lectura en veu alta no ha funcionat: {reason}',
  'voice.notTranscript':
    'El model no ha respost amb una transcripció del que s’ha dit: trieu un altre model de veu a text a Configuració → Veu.',
  'voice.unreadable': 'Aquest navegador no ha pogut llegir la gravació.',
  'voice.tooLong': 'La gravació dura més de 5 minuts.',
  'voice.pendingStt':
    'La conversió de veu a text és {model}, que encara no és en aquest dispositiu: el dictat i el mode «Per torns» estan desactivats fins que es baixi.',
  'voice.pendingRead':
    'La lectura en veu alta és {model}, que encara no és en aquest dispositiu: fins que es baixi, llegeixen les veus del dispositiu.',
  'voice.pendingSetup':
    '{model}, triat a Configuració → Veu, no pot funcionar en aquest dispositiu: trieu-hi un altre model.',
  'voice.pendingAction': 'Configuració de veu',
  'talk.title': 'Conversa',
  'talk.lead':
    'Parleu amb les mans lliures: l’assistent escolta, respon en veu alta i torna a escoltar. El que es diu queda al xat com a text. El so no es desa.',
  'talk.on': 'Conversa per veu',
  'talk.way': 'Com parlar',
  'talk.wayLive': 'Transmissió de Google AI',
  'talk.wayChain': 'Reconeixement i lectura en veu alta',
  'talk.price': 'Uns {price} per minut',
  'talk.priceUnder': 'Menys de {price} per minut',
  'talk.soundLive':
    'El so es transmet a Google AI amb la vostra clau, i Google respon en veu alta.',
  'talk.soundSent': 'El so s’envia a {provider} amb la vostra clau per escriure’l com a text.',
  'talk.soundServer': 'El so s’envia al vostre servidor, {provider}, per escriure’l com a text.',
  'talk.soundGateway': 'El so passa pel vostre Cloudflare AI Gateway per escriure’l com a text.',
  'talk.soundHere': 'La parla es reconeix en aquest dispositiu i el seu so no s’envia enlloc.',
  'talk.readBy': '{provider} llegeix les respostes en veu alta i en rep el text.',
  'talk.readBrowser': 'Les veus del navegador llegeixen les respostes.',
  'talk.readHere': 'Un model de veu d’aquest dispositiu llegeix les respostes.',
  'talk.none':
    'Per parlar aquí, connecteu Google AI o un proveïdor que reconegui la parla, o baixeu un model de veu.',
  'talk.name': 'Nom de l’assistent',
  'talk.nameHint': 'El podeu cridar pel nom. Buit: sense nom.',
  'talk.silence': 'Acaba després d’un silenci de',
  'talk.max': 'Conversa més llarga',
  'talk.minutes': '{count} min',
  'talk.strict': 'Un «sí» parlat també necessita un número',
  'talk.strictHint':
    'En una conversa dieu «sí» i el número que sentiu; per torns, només un botó ho permet.',
  'talk.needsPress': 'Això només es permet amb un botó: un «sí» parlat no ho fa.',
  'talk.bargeIn': 'Interrompre la lectura amb la veu',
  'talk.bargeInOff': 'Desactivada',
  'talk.bargeInOffHint':
    'El micròfon està tancat mentre es llegeix una resposta. El botó d’aturar acaba la lectura.',
  'talk.bargeInAuto': 'Intel·ligent',
  'talk.bargeInAutoHint':
    'Continueu parlant un o dos segons per aturar la lectura i parleu quan l’aplicació torni a escoltar: el que digueu per damunt de la lectura no s’envia. Una sola paraula curta pot no bastar, i una veu a penes més forta que l’altaveu pot no aturar-la gens. Amb algunes veus, com les del dispositiu, no pot distingir la vostra veu de la lectura: llavors el micròfon es manté tancat. Quan el so de la lectura torna amb molt de retard, com amb molts altaveus Bluetooth, la veu no l’atura: feu servir el botó d’aturar.',
  'talk.bargeInAlways': 'Sempre',
  'talk.bargeInAlwaysHint': 'Amb auriculars. Per l’altaveu, l’assistent se sent a si mateix.',
  'talk.tasks': 'Diverses coses alhora',
  'talk.tasksHint':
    'Fins a 3 tasques treballen en segon pla mentre parleu. Cadascuna pregunta abans de canviar res, i podeu demanar com va o aturar-la. Desactivat: una cosa cada vegada.',
  'talk.tasksHintOne':
    'Les tasques treballen en segon pla mentre parleu, d’una en una: les altres esperen el seu torn. Cadascuna pregunta abans de canviar res, i podeu demanar com va o aturar-la.',
  'talk.taskTokens': 'Pressupost de tokens de les tasques',
  'talk.taskTokensHint':
    'Per a totes les tasques d’una conversa juntes. Quan s’esgota, se us pregunta si cal continuar.',
  'talk.tokens': '{tokens} tokens',
  'talk.tokensNone': 'Sense límit',
  'talk.autopilot': 'Pilot automàtic a les converses',
  'talk.autopilotHint':
    'Les accions s’executen sense preguntes, també les irreversibles. Es mostra un avís una vegada.',
  'talk.consentTitle': 'Voleu enviar el so a {provider}?',
  'talk.consentKept': 'El so no es desa. El que s’ha dit passa a ser missatges corrents del xat.',
  'talk.consentAllow': 'Permet i comença',
  'talk.autoTitle': 'Amb pilot automàtic',
  'talk.autoSoon': 'S’executa després de l’anunci si no parleu. Digueu «{stop}» per cancel·lar.',
  'talk.autoIn': 'S’executa d’aquí a {seconds} s si no parleu. Digueu «{stop}» per cancel·lar.',
  'talk.stop': 'Atura',
  'talk.errorKey': 'Falta la clau de {provider} o s’ha rebutjat. Comproveu-la a «Proveïdors».',
  'talk.errorOffline': 'No teniu connexió. Una conversa necessita xarxa.',
  'talk.errorStart': 'No s’ha pogut iniciar la conversa.',
  'talk.modes':
    'Cada mode de veu s’activa amb el seu botó sota el camp del missatge. Aquí es veu amb què funciona cadascun.',
  'talk.change': 'Canvia',
  'set.title': 'Configuració',
  'set.back': 'Torna al xat',
  'set.closeConfirm': 'Vols tancar sense desar? El que has escrit al formulari es perdrà.',
  'set.language': 'Llengua',
  'set.languageAuto': 'Automàtica: {language}',
  'set.appearance': 'Aparença',
  'set.appearanceStandard': 'Estàndard',
  'set.appearanceGlass': 'Vidre',
  'set.appearancePaper': 'Paper',
  'set.appearanceContrast': 'Contrast alt',
  'set.appearanceNote':
    'El vidre es torna opac tot sol quan el dispositiu demana menys transparència o més contrast.',
  'set.providers': 'Proveïdors',
  'set.operator': 'Respon al xat',
  'set.useForChat': 'Fes-lo servir al xat',
  'set.connected': 'Connectat',
  'set.connect': 'Connecta',
  'set.recheck': 'Comprova la clau',
  'set.replaceKey': 'Substitueix la clau',
  'set.keyOk': 'La clau funciona.',
  'set.remove': 'Elimina la clau',
  'set.removeConfirm': 'Vols eliminar la clau de {provider} d’aquest dispositiu?',
  'set.models': 'Models',
  'set.subagents': 'Agents ajudants',
  'set.subagentsLead':
    "L'assistent pot engegar ajudants per a parts d'una tasca. Funcionen amb els mateixos models, gasten el pressupost d'aquest xat i demanen permís abans dels canvis, igual que l'assistent.",
  'set.tools': 'Eines',
  'set.toolsLead': 'El que l’assistent pot fer tot sol. Desactiveu alguna cosa i no la tindrà.',
  'set.runJs': 'Executar JavaScript',
  'set.runJsLead': 'Càlculs exactes, dates i anàlisi de dades. Sense accés a la xarxa.',
  'set.runSql': 'Taules SQL',
  'set.runSqlLead':
    'Una base de dades en memòria per a totals, agrupacions i classificacions. Dura una tasca.',
  'set.workspace': 'Fitxers',
  'set.workspaceLead':
    'L’assistent llegeix els vostres fitxers i en desa de nous. Es conserven en aquest dispositiu. Desactivar-ho no suprimeix res.',
  'set.webFetch': 'Lectura de llocs web',
  'set.webFetchLead': 'L’assistent obre pàgines i les llegeix.',
  'set.hosts': 'Adreça del lloc',
  'set.hostsNote':
    '{wildcard} inclou els subdominis. Des d’un navegador només es poden llegir els llocs que ho permeten.',
  'set.hostsNoteAccess':
    '{wildcard} inclou els subdominis. Només es poden llegir els llocs que ho permeten o on heu permès l’extensió.',
  'set.hostsSecret': 'Això sembla una contrasenya o una clau.',
  'set.onlyAllowed': 'Només els permesos',
  'set.anySite': 'Qualsevol',
  'set.anySiteWarn':
    'Llavors l’assistent pot llegir qualsevol lloc públic, i una pàgina pot contenir text escrit per dirigir-lo.',
  'set.hostBad': 'Escriviu l’adreça d’un lloc, per exemple en.wikipedia.org.',
  'set.hostDuplicate': '{host} ja és a la llista.',
  'set.hostsFull': 'La llista és plena. Traieu un lloc per afegir-ne un altre.',
  'set.hostLast':
    'L’últim lloc es queda a la llista. Per no llegir cap lloc, desactiveu la lectura.',
  'set.hostsAsk': 'Si cal un lloc que no és a la llista, l’assistent ho preguntarà al xat.',
  'set.siteFromChat': 'afegit des del xat',
  'set.keyAdd': 'Afegeix una clau',
  'set.keyAddSite': 'Afegeix un lloc amb clau',
  'set.keySites': 'Llocs amb clau',
  'set.keyHeaders': 'Clau afegida: {names}',
  'set.keyMissing': 'Falta la clau',
  'set.keyWrites': 'Pot canviar dades',
  'set.keyListed': 'El lloc apareix sol a la llista de permesos.',
  'set.keyHow': 'Com s’envia',
  'set.keyBearer': 'Testimoni Bearer',
  'set.keyCustom': 'Capçalera pròpia',
  'set.keyToken': 'Testimoni',
  'set.keySaved': 'Desat',
  'set.keyReplace': 'Per substituir-lo, escriviu-ne un de nou.',
  'set.keyPrivate': 'L’assistent no veu la clau. Només s’envia a {host}.',
  'set.keyPrivateSite': 'L’assistent no veu la clau. Només s’envia a aquest lloc.',
  'set.keyCors': 'Aquí només funcionen els serveis que accepten peticions des d’un navegador.',
  'set.keyCorsAccess':
    'Per a un servei que no accepta peticions des d’un navegador, obriu el seu lloc en una pestanya i permeteu-hi l’extensió.',
  'set.keyMoreHeader': 'Afegeix una altra capçalera',
  'set.keyRemoveHeader': 'Treu la capçalera',
  'set.keyWrite': 'Permet canviar dades',
  'set.keyWriteNote':
    'Si no, l’assistent només pot llegir. Els canvis es confirmen amb les regles habituals del xat.',
  'set.keyDeleteSite': 'Suprimeix el lloc',
  'set.keyDelete': 'Suprimeix la clau',
  'set.keyDeleteAsk': 'Voleu suprimir {host}? La clau també se suprimeix.',
  'set.keyDeleteLast':
    '{host} és l’únic lloc permès, així que es queda a la llista. Només se suprimeix la clau.',
  'set.keyBadHost': 'Escriviu una sola adreça exacta, com ara api.example.com, sense *.',
  'set.keyHasOne': '{host} ja té una clau.',
  'set.keyTooMany': 'No més de {max} llocs poden tenir clau.',
  'set.keyNoToken': 'Escriviu el testimoni.',
  'set.keyNoName': 'Escriviu el nom de la capçalera.',
  'set.keyBadName': '{name} no és un nom de capçalera.',
  'set.keyRefusedName': 'El navegador no permet definir {name}.',
  'set.keyTwice': '{name} hi surt dues vegades.',
  'set.keyNoValue': 'Escriviu el valor de la capçalera.',
  'set.keyBadValue': 'Un valor és una línia de lletres llatines, xifres i signes.',
  'set.keyManyHeaders': 'No més de {max} capçaleres per lloc.',
  'set.keyNotSaved': 'No s’ha pogut desar la clau.',
  'chat.siteBlocked':
    '{host} no ha respost al navegador. Aquí només funcionen els serveis que accepten peticions des d’un navegador; també pot ser que el lloc no funcioni.',
  'chat.siteBlockedAccess':
    '{host} no ha respost. Si no accepta peticions des d’un navegador, obriu-lo en una pestanya i permeteu-hi l’extensió; també pot ser que el lloc no funcioni.',
  'chat.siteBlockedWrite':
    'Potser el canvi s’ha fet igualment: comproveu-ho al lloc abans de tornar-ho a provar.',
  'set.siteListFull':
    'La llista de llocs és plena, així que {host} no s’ha desat. De moment l’assistent el pot llegir, i més endavant ho tornarà a preguntar.',
  'set.siteNotSaved':
    'No s’ha pogut afegir {host} a la llista de llocs. De moment l’assistent el pot llegir, i més endavant ho tornarà a preguntar.',
  'set.ask': 'Preguntes per a vós',
  'set.askLead': 'L’assistent us pot demanar aclariments quan li falta alguna cosa.',
  'set.approvals': 'Aprovacions',
  'set.approvalsLead': 'Quan preguntar abans d’una acció. El mateix es canvia al xat.',
  'set.data': 'Les teves dades',
  'set.dataText':
    'Les claus, els xats i la configuració es queden en aquest navegador. Els teus missatges només van als proveïdors els models dels quals responen al xat, cadascun amb la seva pròpia clau.',
  'set.dataFiles':
    'Els fitxers que afegeixes i els que escriu l’assistent també es guarden en aquest navegador i s’esborren amb tota la resta.',
  'set.deleteAll': 'Esborra-ho tot en aquest dispositiu',
  'set.deleteAllText':
    'Elimina d’aquest navegador les teves claus, xats, llistes de models i configuració, i la còpia fora de línia de l’aplicació. Els proveïdors no en guarden res.',
  'set.deleteAllConfirm':
    'Vols esborrar les teves claus, xats, llistes de models i configuració d’aquest dispositiu? No es pot desfer.',
  'legal.note': 'Gratuït i de codi obert, es proporciona tal com és, sense cap garantia.',
  'legal.terms': "Condicions d'ús",
  'legal.support': 'Donar suport al projecte',
  'set.deleteAllGo': 'Esborra-ho tot',
  'set.deleteHeld':
    'Encara no s’ha esborrat tot: les teves dades encara s’estan fent servir. Tanca les altres pestanyes i finestres de l’aplicació i l’esborrat s’acabarà sol.',
  'bk.backUpFirst': 'Fes primer una còpia',
  'bk.title': 'Còpia de seguretat',
  'bk.lead':
    'Un sol fitxer amb els teus xats, la configuració, els models triats, les habilitats i els servidors MCP – i, si vols, els teus fitxers i les claus. Desa’l fora d’aquest navegador: a Fitxers, en un núvol o en un ordinador.',
  'bk.ios':
    'A l’iPhone i a l’iPad, cada còpia de l’app a la pantalla d’inici té les seves pròpies claus, xats i fitxers: una còpia afegida de nou comença buida, i treure una còpia esborra el que conté. Per passar a una còpia nova, fes una còpia de seguretat a l’antiga i restaura-la a la nova.',
  'bk.last': 'Darrera còpia de seguretat: {date}',
  'bk.never': 'Darrera còpia de seguretat: mai',
  'bk.backUp': 'Fes una còpia de seguretat',
  'bk.restore': 'Restaura una còpia de seguretat',
  'bk.start': 'Véns d’una altra còpia de l’app? Restaura’n aquí la còpia de seguretat.',
  'bk.includeFiles': 'Inclou els fitxers',
  'bk.filesCount': 'Fitxers: {count}, {size}',
  'bk.passphraseTitle': 'Claus (opcional)',
  'bk.passphrase': 'Frase de pas',
  'bk.passphraseAgain': 'Frase de pas un altre cop',
  'bk.passphraseHint':
    'Com a mínim {min} caràcters. Unes quantes paraules sense relació entre elles són fàcils de recordar i difícils d’endevinar.',
  'bk.strength.weak': 'Robustesa: baixa',
  'bk.strength.fair': 'Robustesa: mitjana',
  'bk.strength.strong': 'Robustesa: alta',
  'bk.noKeys':
    'Sense frase de pas, les claus no són en aquesta còpia – les hauràs d’escriure de nou després de restaurar.',
  'bk.withKeys':
    'Les teves claus i els valors de les capçaleres MCP van a la còpia, xifrats amb aquesta frase de pas. Sense ella ningú no els pot llegir, ni tan sols aquesta app. Desa la frase de pas a part del fitxer.',
  'bk.oauthNote':
    'Els inicis de sessió als servidors MCP mai no van en una còpia: després de restaurar, torna a iniciar la sessió.',
  'bk.download': 'Baixa la còpia de seguretat',
  'bk.saved': 'Desada com a {name}. Desa-la fora d’aquest navegador.',
  'bk.err.short': 'La frase de pas té menys de {min} caràcters.',
  'bk.err.mismatch': 'Les dues frases de pas no coincideixen.',
  'bk.err.files':
    'Els teus fitxers ocupen més de {mb} MB en total: massa per a una còpia. Desmarca «Inclou els fitxers» o esborra abans alguns fitxers.',
  'bk.err.failed': 'No s’ha pogut fer la còpia de seguretat. No s’ha desat res.',
  'bk.restoreLead':
    'Tria un fitxer de còpia de seguretat d’aquesta app. No s’escriu res abans que hagis vist què conté.',
  'bk.choose': 'Tria el fitxer de la còpia',
  'bk.made': 'Feta el {date}.',
  'bk.part.chats': 'Xats: {count}',
  'bk.part.settings': 'Configuració (la teva se substitueix)',
  'bk.part.settingsOver': 'Configuració (la que hi ha a la còpia substitueix la teva)',
  'bk.part.models': 'Models triats: {count}',
  'bk.part.skills': 'Habilitats: {count}',
  'bk.part.mcp': 'Servidors MCP: {count}',
  'bk.part.memory': 'Notes: {count}',
  'bk.part.lessons': 'Lliçons: {count}',
  'bk.part.bad': 'Aquesta part no ha superat les comprovacions i queda fora.',
  'bk.replaceSkills': 'Substitueix les meves habilitats amb el mateix nom: {names}',
  'bk.fl.lead': "Feta per l'app de Flutter. El que aquesta app no té es queda fora:",
  'bk.fl.chatSource': 'Xats amb un agent en un servidor, tornen com a xats normals: {count}',
  'bk.fl.skillBuiltin': "Habilitats amb el nom d'una habilitat integrada aquí: {count}",
  'bk.fl.sse': "Servidors MCP amb l'antic protocol HTTP+SSE: {count}",
  'bk.fl.deviceChat': "El model de xat d'aquell dispositiu: baixeu-ne un aquí.",
  'bk.fl.backend': "El servidor de l'agent: aquí no és un proveïdor.",
  'bk.fl.look': 'El seu aspecte: aquesta app conserva el seu.',
  'bk.fl.server': "L'adreça del vostre servidor només torna amb les claus.",
  'bk.fl.gateway': "L'adreça de la passarel·la només torna amb les claus.",
  'bk.fl.settings':
    "Els interruptors propis de l'app de Flutter, la seva finestra de context i les rondes per pas, la veu d'aquell dispositiu i els models escrits a mà.",
  'bk.fl.keysLeft': 'Claus sense proveïdor aquí, omeses: {count}',
  'bk.unread': 'Omesos perquè una restauració no els pot admetre: {count}',
  'bk.leftOut': 'No són al fitxer, perquè una restauració no els admetria ({count}): {names}',
  'bk.merge':
    'Els xats i els fitxers s’afegeixen al costat dels teus i no se sobreescriu res teu. Un xat que sigui als dos llocs queda en la versió més recent.',
  'bk.keysInside': 'Les claus són en aquesta còpia, protegides amb una frase de pas.',
  'bk.keysOutside': 'Les claus no són en aquesta còpia – les hauràs d’escriure de nou.',
  'bk.keysPassphrase': 'Frase de pas de la còpia',
  'bk.restoreNow': 'Restaura',
  'bk.restoreNoKeys': 'Restaura sense les claus',
  'bk.err.notBackup': 'Aquest fitxer no és una còpia de seguretat d’aquesta app.',
  'bk.err.damaged':
    'Aquesta còpia està malmesa o s’ha modificat, i no es pot llegir. No s’ha restaurat res.',
  'bk.err.tooLarge':
    'Aquest fitxer és més gran del que pot ser una còpia de seguretat d’aquesta app.',
  'bk.err.newer':
    'Aquesta còpia la va fer una versió més nova de l’app. Torna a carregar l’app per actualitzar-la i torna-ho a provar.',
  'bk.err.needPassphrase': 'Escriu la frase de pas de la còpia, o restaura sense les claus.',
  'bk.err.passphrase':
    'Aquesta frase de pas no obre les claus d’aquesta còpia. No s’ha restaurat res.',
  'bk.err.write':
    'aquesta part no s’ha pogut escriure (l’emmagatzematge és ple?) i no se n’ha conservat res.',
  'bk.done': 'Restaurat. Reinicia l’app per veure-ho tot.',
  'bk.res.chats': 'Xats: afegits {added}, actualitzats {updated}, sense canvis {kept}.',
  'bk.res.files':
    'Fitxers: afegits {added} ({renamed} d’ells al costat d’un fitxer amb el mateix nom), ja hi eren {same}.',
  'bk.res.skills':
    'Habilitats: afegides {added}, substituïdes {replaced}, teves conservades {kept}.',
  'bk.res.mcp': 'Servidors MCP: afegits {added}, ja hi eren {kept}.',
  'bk.res.mcpAllow':
    'Els servidors MCP restaurats recuperen «Permet sempre» per a algunes de les seves eines ({count}). Revisa-les a Configuració, Servidors MCP.',
  'bk.res.memory': 'Notes: {added} afegides, {kept} ja hi eren.',
  'bk.res.memoryFull': 'Les notes són plenes: {count} s’han deixat fora.',
  'bk.res.lessons': 'Lliçons: {added} afegides, {kept} ja hi eren.',
  'bk.res.lessonsFull': 'Les lliçons són plenes: {count} s’han deixat fora.',
  'bk.res.models': 'Models triats: restaurats.',
  'bk.res.settings': 'Configuració: restaurada.',
  'bk.res.keys': 'Claus: restaurades {added}, conservades {kept} (aquest dispositiu té les seves).',
  'bk.res.noKeys': 'No s’ha restaurat cap clau: escriu-les de nou a Configuració, Proveïdors.',
  'bk.res.signIn':
    'Servidors MCP amb inici de sessió: torna a iniciar la sessió a Configuració, Servidors MCP.',
  'bk.res.noHeaders':
    'Els servidors MCP els valors de capçalera dels quals no eren a la còpia no es poden connectar: treu-los i torna’ls a afegir amb els valors.',
  'bk.restart': 'Reinicia l’app',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplicació i dades',
  'own.title': 'Una veu pròpia',
  'own.lead':
    'Les respostes es poden llegir amb una veu pròpia: el teu servidor ({server}) la crea a partir d’un clip curt teu, o fa servir una veu que ja té. El clip només va a aquest servidor, a {url}, i enlloc més.',
  'own.needServer':
    'Connecta primer «{server}» (Configuració → Proveïdors) per afegir una veu pròpia.',
  'own.how': 'Com',
  'own.howVllm': 'Crear-la a partir d’un clip (vLLM-Omni)',
  'own.howChatterbox': 'Crear-la a partir d’un clip (Chatterbox TTS API)',
  'own.howNamed': 'Una veu que el meu servidor ja té',
  'own.name': 'Nom de la veu',
  'own.nameHint': 'Lletres, xifres, espais, punts, guions o guions baixos; fins a 40.',
  'own.errTaken': 'Ja tens una veu amb aquest nom.',
  'own.consent': 'Fes servir només la teva veu, o la d’algú que t’hagi permès copiar-la.',
  'own.chatHint': 'O al xat: adjunta un fitxer d’àudio i demana «fes la meva veu a partir d’això».',
  'own.madeRecord': 'Veu {name} creada a partir del teu enregistrament a {server}.',
  'own.record': 'Enregistra',
  'own.stop': 'Atura',
  'own.pick': 'Tria un fitxer d’àudio',
  'own.clipHint': 'Fins a {seconds} segons, en un lloc tranquil; 10 MB com a màxim.',
  'own.clipReady': 'Clip a punt ({size}). Només s’envia quan crees la veu.',
  'own.keep': 'Desa el clip en aquest dispositiu',
  'own.keepHint':
    'Desactivat: el clip desapareix un cop creada la veu. Activat: es desa només en aquest navegador (mai en una còpia de seguretat) i s’esborra amb la veu.',
  'own.create': 'Crea la veu',
  'own.add': 'Afegeix la veu',
  'own.created': 'La veu {name} és a punt. Tria-la a dalt, a Veu.',
  'own.createdNotKept': 'La veu {name} és a punt, però aquest navegador no ha pogut desar el clip.',
  'own.failed': 'No s’ha creat la veu. {reason}',
  'own.errName':
    'Posa un nom a la veu: lletres, xifres, espais, punts, guions o guions baixos, fins a 40.',
  'own.errClip': 'Enregistra un clip o tria un fitxer d’àudio de fins a 10 MB.',
  'own.micRefused': 'No s’ha permès el micròfon.',
  'own.cloned': '{name} (clonada)',
  'own.onServer': '{name} (al teu servidor)',
  'own.kept': 'clip desat aquí',
  'own.deleteAsk':
    'Vols esborrar {name}? El clip s’esborra aquí i es demana al teu servidor que esborri la veu.',
  'own.deleted': '{name} s’ha esborrat, aquí i al teu servidor.',
  'own.deletedNamed': '{name} s’ha tret d’aquesta llista; la veu continua al teu servidor.',
  'own.deleteUnreached':
    '{name} s’ha esborrat aquí, però el teu servidor no ha respost: potser la veu encara hi és.',
  'dv.title': 'La vostra veu en aquest dispositiu',
  'dv.lead':
    'Feu una veu amb uns segons d’un clip vostre i escolteu-hi les respostes: es fa aquí, amb el xip gràfic, amb Chatterbox. El clip es desa en aquest dispositiu per fer la veu i no s’envia mai enlloc. Només anglès.',
  'dv.leadMany':
    'Feu una veu amb uns segons d’un clip vostre i escolteu-hi les respostes: es fa aquí, amb el xip gràfic, amb Chatterbox. El clip es desa en aquest dispositiu per fer la veu i no s’envia mai enlloc.',
  'dv.model': 'Model que fa la veu',
  'dv.clipReady': 'Clip a punt ({size}). Es queda en aquest dispositiu.',
  'dv.created': 'La veu {name} és a punt. Trieu «{option}» a Lectura en veu alta, a dalt.',
  'dv.notKept': 'La veu no s’ha fet: aquest navegador no ha pogut desar el clip.',
  'dv.deleted': '{name} i el seu clip s’han suprimit d’aquest dispositiu.',
  'dv.deleteAsk': 'Voleu suprimir {name} i el seu clip d’aquest dispositiu?',
  'common.cancel': 'Cancel·la',
  'common.close': 'Tanca',
  'common.delete': 'Esborra',
  'common.dismiss': 'Tanca',
  'common.working': 'Treballant…',
  'tune.title': 'Ajustos fins',
  'tune.openFor': 'Ajustos fins de {model}',
  'tune.lead':
    'Avançat. L’app ajusta tot això tota sola: canvieu un camp només si aquest model no funciona bé. Cada camp diu què dona Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Desa',
  'tune.reset': 'Torna a Auto',
  'tune.resetAll': 'Torna-ho tot a Auto',
  'tune.errNumber': 'Escriviu un nombre enter.',
  'tune.errRange': 'Feu servir un nombre de {min} a {max}.',
  'tune.window': 'Finestra de context (tokens)',
  'tune.windowNote':
    'Quant llegeix el model d’una vegada. La conversa s’hi ajusta i es compacta abans que s’ompli.',
  'tune.srcProvider': 'Auto: ~{tokens} (del proveïdor).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (suposada: el servidor no n’indica cap). Indiqueu la finestra amb què l’executa el servidor.',
  'tune.srcDevice': '{tokens} (en aquest dispositiu: la fixa el model, no aquí).',
  'tune.windowClamped':
    'El proveïdor indica ~{tokens}: una finestra més gran es rebutjaria, així que s’usa ~{tokens}.',
  'tune.thinking': 'Raonament',
  'tune.thinkingNote':
    'Els tokens de raonament es paguen com a sortida: un nivell més alt ajuda en tasques difícils, costa més i triga més.',
  'tune.thinkAutoOn': 'Auto: aquest model raona per defecte.',
  'tune.thinkAutoOff': 'Auto: no es demana res; decideix el proveïdor.',
  'tune.optOff': 'Desactivat',
  'tune.optLow': 'Baix',
  'tune.optMedium': 'Mitjà',
  'tune.optHigh': 'Alt',
  'tune.optBudget': 'Un pressupost de tokens',
  'tune.budget': 'Pressupost de raonament (tokens)',
  'tune.budgetNote':
    'Anthropic i Gemini accepten un pressupost exacte; els altres proveïdors raonen en Alt.',
  'tune.budgetTooBig':
    'Aquest pressupost no hi cap (ha de ser inferior a {tokens}): s’utilitza «{high}».',
  'tune.cap': 'Límit de sortida d’una crida (tokens)',
  'tune.capNote':
    'El màxim que pot escriure una crida. Una resposta o un fitxer llarg en necessita més.',
  'tune.capAuto':
    'Auto: uns {answer} per a una resposta i {step} per a un pas (una part de la finestra).',
  'tune.capAutoThinks': 'Auto: sense límit mentre el model raona; s’aplica el límit del proveïdor.',
  'tune.capClamped': 'Per sobre de la finestra (~{tokens}): s’usa ~{tokens}.',
  'tune.tools': 'Crides a eines',
  'tune.toolsNote':
    'Natives: les crides a funcions pròpies del model. Per instruccions: JSON al text, que qualsevol model sap escriure.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Avançat',
  'adv.lead':
    'Com treballa l’agent una resposta. Auto és el que fa l’app tota sola; canvieu-ho només si cal.',
  'adv.compaction': 'Compacta les converses llargues',
  'adv.compactionNote':
    'Abans que la finestra s’ompli, la part anterior es resumeix. Desactivat: un xat llarg s’atura quan ja no hi cap.',
  'adv.threshold': 'Compacta al (% de la finestra)',
  'adv.thresholdAuto':
    'Auto: {value} %. Més baix compacta abans, cosa que costa un resum més sovint.',
  'adv.summariser': 'Qui escriu els resums',
  'adv.summariserAuto': 'Auto: el model que escriu les respostes ({model}).',
  'adv.loopNote':
    'Límits d’una resposta. Una execució que n’arriba a un s’atura al pas següent i igualment respon.',
  'adv.maxPlanSteps': 'Passos d’un pla',
  'adv.maxIterations': 'Passos executats per resposta',
  'adv.maxRevisions': 'Revisions del pla per resposta',
  'adv.maxToolCalls': 'Crides a eines per resposta',
  'adv.helpersPerRun': 'Altres models consultats per resposta',
  'adv.stepTimeout': 'Temps màxim d’un pas (segons)',
  'adv.maxTotalTokens': 'Pressupost de tokens per resposta',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'sense límit',
  'device.title': 'Models en aquest dispositiu',
  'device.lead':
    'Models que funcionen en aquest navegador, en aquest dispositiu. Cadascun es baixa una sola vegada - de Hugging Face, i el codi dels models de xat també de GitHub - i després funciona fins i tot sense connexió.',
  'device.chatNote':
    'Funciona al xip gràfic del dispositiu (WebGPU). Més petit i lent que els models del núvol, amb poca memòria de la conversa. Només xat: sense imatges, cerca web ni veu a través seu.',
  'device.checking': 'Comprovant què pot executar aquest dispositiu…',
  'device.noWebgpu':
    'Els models que necessiten el xip gràfic - els models de xat i Whisper large v3 turbo - no poden funcionar en aquest navegador: no té WebGPU. Els Chrome i Edge recents, i Safari 26, el tenen. No s’ha baixat res. La veu a text i la cerca per significat, a sota, funcionen sense.',
  'device.noAdapter':
    'Els models que necessiten el xip gràfic - els models de xat i Whisper large v3 turbo - no poden funcionar aquí: aquest navegador té WebGPU, però cap xip gràfic que pugui fer servir (potser està desactivat o el xip no és compatible). No s’ha baixat res. La veu a text i la cerca per significat, a sota, funcionen sense.',
  'device.memoryUnknown':
    'Aquest navegador no diu quanta memòria té el dispositiu, així que només s’ofereixen els models que necessiten com a màxim {limit} de memòria gràfica.',
  'device.size': 'Baixada de {size} · necessita {memory} de memòria gràfica',
  'device.bits': 'versió de {bits} bits',
  'device.window1k': 'memòria curta: 1.024 tokens',
  'device.math32': 'la versió per a xips gràfics sense nombres de 16 bits',
  'device.noF16':
    'No en aquest dispositiu: el seu xip gràfic no té els nombres de 16 bits que necessita aquesta versió.',
  'device.tooBig': 'Massa gran per a la memòria d’aquest dispositiu.',
  'device.window': 'context de ~{window} tokens en aquest dispositiu',
  'device.windowTooSmall':
    'No per al xat: la seva finestra de ~{window} tokens és massa petita per a les instruccions i les eines de l’assistent (en necessita {need}).',
  'device.windowMemory':
    'No per al xat en aquest dispositiu: la seva memòria gràfica només hi cap una finestra de ~{window} tokens per a aquest model, i l’assistent en necessita {need}.',
  'device.unknownRow':
    'No s’ofereix aquí: el navegador no diu si el dispositiu té prou memòria per a aquest model.',
  'device.showAll': 'Mostra tots els models',
  'device.download': 'Baixa',
  'device.resume': 'Continua la baixada',
  'device.downloaded': 'Al dispositiu',
  'device.partial': 'Baixat en part',
  'device.progress': 'Baixant i iniciant: {percent}%',
  'device.stop': 'Atura la baixada',
  'device.stopped':
    'Aturat. El que s’ha baixat queda al dispositiu: continuar només baixa la resta.',
  'device.failed': 'No s’ha pogut iniciar el model en aquest dispositiu.',
  'device.failedNetwork':
    'La baixada s’ha interromput (la connexió o el servidor). El que s’ha baixat es conserva: continuar només baixa la resta.',
  'device.failedGpu':
    'El xip gràfic d’aquest dispositiu no ha pogut executar el model (poca memòria o no compatible). Proveu-ne un de més petit.',
  'device.ready': '{model} és a punt: respon en aquest dispositiu.',
  'device.kept': 'Aquest navegador guarda el model fins que l’esborreu.',
  'device.mayEvict':
    'El navegador no ha promès guardar-lo: si al dispositiu li falta espai, pot esborrar el model; llavors torneu-lo a baixar aquí.',
  'device.continue': 'Continua',
  'device.delete': 'Esborra el model',
  'device.deleteConfirm':
    'Voleu esborrar {model} d’aquest dispositiu? Baixar-lo de nou el torna a baixar sencer.',
  'device.consentTitle': 'Voleu baixar {model}?',
  'device.consentText':
    'Es baixaran uns {size} de {hosts} (els fitxers del model i la seva biblioteca) i es desaran en aquest dispositiu, en aquest navegador; amb una connexió limitada, consumeix dades. Un cop aquí, aquest model respon al dispositiu: el que li escriviu no s’envia enlloc. L’aplicació encara envia el que heu activat: models d’altres proveïdors, els vostres servidors MCP, la cerca web. Podeu esborrar el model aquí quan vulgueu.',
  'device.consentRuntime':
    'L’aplicació també desa el seu motor de xat en aquest dispositiu ({size}), perquè el model continuï funcionant sense connexió després d’actualitzar l’aplicació. S’esborra amb l’últim model.',
  'device.consentLicence': 'En baixar-lo, accepteu la llicència del model:',
  'device.licenceLabel': 'La seva llicència:',
  'device.nonCommercial':
    'No per a ús comercial: la seva llicència només permet recerca i avaluació.',
  'device.commercialLimited':
    'Ús comercial només per a organitzacions amb menys de 10 milions de dòlars d’ingressos anuals (segons la seva llicència).',
  'device.licenceOnCard': 'llegiu-la a la fitxa del model',
  'device.consentOk': 'Baixa {size}',
  'device.remove': 'Elimina, amb els models',
  'device.removeConfirm':
    'Voleu eliminar «Xat en aquest dispositiu» i esborrar tots els models baixats en aquest dispositiu?',
  'mem.title': 'Memòria',
  'mem.lead':
    'La memòria pròpia de l’assistent, desada en aquest dispositiu. L’assistent l’escriu ell mateix: notes sobre el que servirà en un xat posterior –els teus projectes, les decisions preses, el que prefereixes– i lliçons sobre com es fan les coses aquí. Les notes van amb cada sol·licitud al model que respon; una lliçó, només quan l’assistent la tria (fins aleshores, el seu nom i quan s’aplica). Cada canvi es veu al xat amb «Desfés», i aquí pots corregir o suprimir qualsevol cosa.',
  'mem.on': 'Recordar d’un xat a l’altre',
  'mem.off':
    'Desactivat: l’assistent no llegeix les seves notes ni les seves lliçons i no n’escriu de noves. El que s’ha desat s’hi queda fins que ho suprimeixis.',
  'mem.notesTitle': 'El que recorda l’assistent',
  'mem.notesLead':
    'Notes que ha pres als teus xats: els teus projectes, decisions, preferències. Van al model amb cada sol·licitud.',
  'mem.addOpen': 'Demanar a l’assistent que recordi alguna cosa',
  'mem.addLabel': 'Què ha de recordar?',
  'mem.add': 'Afegeix',
  'mem.addHint':
    'Una nota breu, per exemple «Faig servir el sistema mètric» o «El projecte del jardí és per al maig». Fins a {max} caràcters.',
  'mem.count': 'Notes: {count} de {max}',
  'mem.none':
    'Encara no hi ha notes. L’assistent n’escriu una quan alguna cosa servirà en un xat posterior.',
  'mem.byYou': 'Ho has dit tu · {date}',
  'mem.byAssistant': 'Anotat per l’assistent · {date}',
  'mem.edit': 'Edita',
  'mem.editLabel': 'La nota',
  'mem.save': 'Desa',
  'mem.lessonsTitle': 'El que ha après',
  'mem.lessonsLead':
    'Lliçons que ha escrit per a ell mateix: com es fa aquí un tipus de tasca, què ha funcionat. El model veu el nom de cada lliçó i quan s’aplica; l’assistent llegeix una lliçó quan la tria.',
  'mem.lessonsCount': 'Lliçons: {count} de {max}',
  'mem.lessonsNone':
    'Encara no hi ha lliçons. L’assistent n’escriu una quan descobreix com fer alguna cosa.',
  'mem.lessonBy': 'Escrita per l’assistent · {date}',
  'mem.lessonRevised': 'Reescrita, versió {revision} · {date}',
  'mem.lessonFrom': 'Fonts: {sources}',
  'mem.lessonSaved': 'Après',
  'mem.lessonUpdated': 'Lliçó actualitzada',
  'mem.lessonForgotten': 'Lliçó oblidada',
  'mem.forgetAll': 'Oblida-ho tot',
  'mem.forgetAllConfirm':
    'Vols oblidar totes les notes i totes les lliçons de l’assistent? No es pot desfer.',
  'mem.data':
    'Les notes i les lliçons formen part de la còpia de seguretat com a dades, igual que els xats: no estan sota la frase de pas. «Esborra-ho tot en aquest dispositiu» també les esborra.',
  'mem.err.empty': 'Primer escriu la nota.',
  'mem.err.long': 'Una nota pot tenir fins a {max} caràcters. Divideix-la en notes més curtes.',
  'mem.err.secret': 'Això sembla una contrasenya o una clau. La memòria no en guarda mai.',
  'mem.err.card': 'Això sembla un número de targeta. La memòria no en guarda mai.',
  'mem.err.duplicate': 'Això ja es recorda.',
  'mem.err.full': 'Les notes són plenes. Suprimeix-ne una per fer lloc.',
  'mem.err.missing': 'Aquesta nota ja no és a la memòria.',
  'mem.err.failed': 'No s’ha pogut desar. Torna-ho a provar.',
  'mem.err.forget': 'No s’ha pogut suprimir. Torna-ho a provar.',
  'mem.err.lessonsFull': 'Les lliçons són plenes. Suprimeix-ne una per fer lloc.',
  'mem.err.lessonChanged': 'Aquesta lliçó ha canviat des d’aleshores: no s’ha desfet res.',
  'ks.title': 'L’índex de la memòria: els teus fitxers i xats',
  'ks.lead':
    'L’assistent pot trobar coses als fitxers de text del teu espai de treball (notes, Markdown, CSV, JSON, HTML), al text dels PDF adjunts i als teus xats anteriors, sense que li diguis on són. L’índex on cerca és només en aquest dispositiu i no costa res: al model que respon només hi arriba el que troba la cerca, com la resta del xat. Els fitxers de més de {max} MB es deixen fora.',
  'ks.scans':
    "Un PDF escanejat no té text, així que no és en aquesta cerca: l'assistent en llegeix les pàgines com a imatges al xat on l'heu adjuntat.",
  'ks.on': 'Cerca als meus fitxers i xats',
  'ks.off':
    'Desactivat: l’assistent no pot cercar als teus fitxers i xats, i l’índex s’esborra d’aquest dispositiu. Activa-ho per tornar-lo a crear.',
  'ks.semTitle': 'Cerca per significat',
  'ks.semLead':
    'També troba el que vols dir, no només les paraules que escrius: «la factura del lampista» pot trobar una nota sobre «el pagament de la reparació de la canonada». Cal un proveïdor connectat que faci embeddings, o un model baixat en aquest dispositiu, i està desactivada fins que l’activis.',
  'ks.semOn': 'Cerca per significat',
  'ks.semNoProvider':
    'Cap dels proveïdors connectats no fa embeddings aquí (Google, OpenAI, OpenRouter i Qwen sí). Connecta’n un per activar-ho; la cerca per paraules funciona igual.',
  'ks.semModel': 'Model d’embeddings',
  'ks.semNoModel': '{provider} no mostra cap model d’embeddings per a aquesta clau.',
  'ks.semNoAuto':
    'Aquí cap model de {provider} no s’escull automàticament (només se n’escolliria un de pagament, fet per a moltes llengües, amb espai per a una part llarga): tria’n un per activar-ho.',
  'ks.semUnread':
    'Ara mateix no s’han pogut llegir els models d’embeddings de {provider}: no s’envia res fins que es llegeixin. La cerca per paraules funciona igual.',
  'ks.semOffProvider':
    'La cerca per significat s’ha desactivat sola: {provider}, que feia els vectors, ja no està connectat o ja no els pot fer. No s’ha enviat res a cap altre proveïdor, i els vectors s’han esborrat. Torna-la a activar per triar qui els fa.',
  'ks.semOffModel':
    'La cerca per significat s’ha desactivat sola: {model} ja no és a la llista de models de {provider}. No s’ha enviat res a cap altre model, i els vectors s’han esborrat. Torna-la a activar per triar un model.',
  'ks.semOffUnsaved':
    'La cerca per significat s’ha desactivat sola: no hi havia cap proveïdor desat per fer els vectors. No s’ha enviat res a cap altre proveïdor, i els vectors s’han esborrat. Torna-la a activar per triar qui els fa.',
  'ks.semOffDevice':
    'La cerca per significat s’ha desactivat sola: el seu model no és en aquest dispositiu - s’ha esborrat, l’ha eliminat el navegador o aquest és un altre dispositiu (una còpia de seguretat no el porta). No s’ha enviat res a cap proveïdor i els vectors s’han esborrat. Torneu a baixar el model per tornar-la a activar.',
  'od.title': 'En aquest dispositiu',
  'pick.model': 'Model',
  'pick.choose': 'Trieu un model…',
  'pick.checking': 'Comprovant…',
  'pick.downloaded': 'Baixat',
  'pick.download': 'Baixa · {size}',
  'pick.downloading': 'Baixant {percent}%',
  'pick.needsDownload': 'Cal baixar-lo · {size}',
  'pick.unavailable': 'No disponible en aquest dispositiu: {reason}',
  'pick.why.noWebgpu': 'sense WebGPU',
  'pick.why.noF16': 'sense shader-f16',
  'pick.why.memory': 'massa poca memòria',
  'pick.why.memoryUnknown': 'el navegador no diu quanta memòria té',
  'pick.why.unsupported': 'aquest navegador no el pot executar',
  'pick.why.notChat': 'no és adequat per al xat',
  'pick.redownload': 'Torna a baixar · {size}',
  'pick.needsNote':
    '{model} ja no és en aquest dispositiu (suprimit o esborrat pel navegador). No se’n fa servir cap altre en lloc seu: torneu-lo a baixar o trieu-ne un altre.',
  'pick.manage': 'Gestiona les baixades',
  'pick.keep': 'Mantén l’elecció actual',
  'pick.deviceLead':
    'Els models d’aquest dispositiu són gratuïts, i allò amb què treballen es queda aquí. Un model que encara no s’ha baixat mostra primer la mida, la llicència i l’origen, i es tria quan acaba la baixada.',
  'od.unsupported': 'Aquest navegador no pot executar models al dispositiu.',
  'od.tooBig':
    'Aquest model és massa gran per a aquest dispositiu: el navegador tancaria la pestanya mentre funciona. Trieu-ne un de més petit o un proveïdor.',
  'od.downloading': 'S’està baixant: {loaded} de {total}',
  'od.stop': 'Atura',
  'od.ready': 'Baixat: {size} en aquest dispositiu.',
  'od.delete': 'Suprimeix el model baixat',
  'od.stopped':
    'Aturat. Es conserven els fitxers que han arribat sencers: si torneu a baixar, continua des d’allà.',
  'od.failed': 'La baixada no s’ha acabat. No es conserva res malmès: torneu-ho a provar.',
  'od.consentAsk': 'Voleu baixar {model} a aquest dispositiu?',
  'od.consentWhat':
    '{size} de Hugging Face (huggingface.co), desats en aquest navegador d’aquest dispositiu. Funciona aquí: les vostres gravacions i el text dels vostres fitxers i xats no s’envien enlloc per a això. El que produeix continua com tot el que escriviu: una transcripció al vostre missatge, els fragments que troba una cerca al model del xat. L’entorn d’execució ({runtime}) ve d’aquest lloc.',
  'od.consentImages':
    '{size} de Hugging Face (huggingface.co), desat en aquest navegador en aquest dispositiu. Funciona aquí, amb el xip gràfic: les descripcions de les vostres imatges no s’envien enlloc, i és gratuït. Fa una imatge quadrada de 384 × 384 píxels en uns minuts. El seu entorn d’execució ({runtime}) ve d’aquest lloc. La imatge que fa segueix com qualsevol imatge: al model del xat, si llegeix imatges.',
  'od.consentImagesCpu':
    '{size} de Hugging Face (huggingface.co), desat en aquest navegador en aquest dispositiu. Funciona aquí, amb el processador: les descripcions de les vostres imatges no s’envien enlloc, i és gratuït. Fa una imatge quadrada de 512 × 512 píxels en uns minuts. El seu entorn d’execució ({runtime}) ve d’aquest lloc. La imatge que fa segueix com qualsevol imatge: al model del xat, si llegeix imatges.',
  'od.consentImages512':
    '{size} de Hugging Face (huggingface.co), desat en aquest navegador en aquest dispositiu. Funciona aquí, amb el xip gràfic: les descripcions de les vostres imatges no s’envien enlloc, i és gratuït. Fa una imatge quadrada de 512 × 512 píxels en uns minuts. El seu entorn d’execució ({runtime}) ve d’aquest lloc. La imatge que fa segueix com qualsevol imatge: al model del xat, si llegeix imatges.',
  'od.consentImages1024':
    '{size} de Hugging Face (huggingface.co), desat en aquest navegador en aquest dispositiu. Funciona aquí, amb el xip gràfic: les descripcions de les vostres imatges no s’envien enlloc, i és gratuït. Fa una imatge quadrada de 1024 × 1024 píxels en uns minuts. El seu entorn d’execució ({runtime}) ve d’aquest lloc. La imatge que fa segueix com qualsevol imatge: al model del xat, si llegeix imatges.',
  'od.consentSpeech':
    '{size} de Hugging Face (huggingface.co), desat en aquest navegador en aquest dispositiu. Funciona aquí, amb el xip gràfic: el vostre clip i el text que llegeix no s’envien enlloc, i és gratuït. Només parla anglès. El seu entorn d’execució ({runtime}) ve d’aquest lloc.',
  'od.consentSpeechMany':
    '{size} de Hugging Face (huggingface.co), desat en aquest navegador en aquest dispositiu. Funciona aquí, amb el xip gràfic: el vostre clip i el text que llegeix no s’envien enlloc, i és gratuït. El seu entorn d’execució ({runtime}) ve d’aquest lloc.',
  'od.consentReader':
    '{size} de Hugging Face (huggingface.co), desats en aquest navegador d’aquest dispositiu. Funciona aquí: el text que llegeix no s’envia enlloc i és gratuït. L’entorn d’execució ({runtime}) ve d’aquest lloc.',
  'od.license': 'Llicència: {license}.',
  'od.imageLicence':
    '{license}: qualsevol ús lícit, també comercial, però no els usos que prohibeix el seu annex A, entre ells l’ús militar, fer mal a menors, l’assetjament, la desinformació i la discriminació.',
  'od.imageLicenceRail':
    '{license}: qualsevol ús lícit, també comercial, però no els usos que prohibeix el seu annex A, entre ells fer mal a menors, l’assetjament, la desinformació i la discriminació.',
  'od.imageLicenceGemma':
    "{license}; el seu codificador de text, Gemma 2, sota les Condicions d'ús de Gemma: qualsevol ús lícit, també comercial, però no els usos que prohibeix la seva Política d'ús prohibit - entre altres fer mal a menors, l'assetjament, la desinformació, la suplantació d'identitat i el contingut sexual explícit.",
  'od.ttsLicence':
    '{license}: qualsevol ús lícit, també comercial, però no els que prohibeix el seu annex A - entre d’altres, perjudicar menors, la desinformació, l’assetjament, fer-se passar per algú sense el seu consentiment i fer passar la seva veu per no generada per una màquina.',
  'od.heavy':
    'Un model gran per a aquest dispositiu: en un iPhone, o un dispositiu amb poca memòria, el navegador pot tancar la pestanya mentre funciona. Proveu-lo primer amb alguna cosa curta.',
  'od.download': 'Baixa ({size})',
  'od.start': 'Baixa el model ({size})…',
  'od.semNote':
    '{model} converteix en vectors el text dels fitxers i xats indexats en aquest dispositiu: no s’envia res per fer-ho i és gratuït. El que troba una cerca continua anant al model del xat, com amb qualsevol proveïdor. La primera vegada triga una estona.',
  'od.semSwitchAsk':
    "Voleu canviar a {model} en aquest dispositiu? Tot el vostre índex es torna a convertir en vectors amb aquest model (no s'envia res, però triga una estona) i els vectors fets fins ara s'esborren.",
  'od.semSwitch': 'Canvia i torna a fer',
  'od.first': 'Per activar-ho, primer baixeu el model.',
  'od.sttModel': 'Model en aquest dispositiu',
  'od.sttNote':
    'Whisper converteix la vostra veu en text en aquest dispositiu: la gravació no s’envia i és gratuït; després el text va al model del xat com tot el que escriviu. Whisper rep l’idioma de l’aplicació ({language}) i no en detecta cap altre: per dictar en un altre idioma, canvieu l’idioma de l’aplicació ({where}) o trieu un proveïdor. Whisper base és més ràpid; Whisper small s’equivoca menys (en rus, més o menys la meitat), però és tres vegades més gran en baixada i en feina.',
  'od.sttMissing': 'el model no és en aquest dispositiu (baixeu-lo a Configuració → Veu)',
  'od.sttFailed':
    'el model d’aquest dispositiu no s’ha pogut executar (potser al navegador li falta memòria)',
  'od.sttTimeout': 'el model d’aquest dispositiu ha trigat massa i s’ha aturat',
  'od.sttAbsent':
    'El reconeixement de veu està configurat en aquest dispositiu, però {model} no hi és - s’ha esborrat, l’ha eliminat el navegador o aquest és un altre dispositiu. Baixeu-lo a sota o trieu un proveïdor: fins aleshores no hi ha reconeixement de veu.',
  'od.offline': 'Funciona sense connexió: el model i el seu entorn d’execució es desen aquí.',
  'od.gpuOnly':
    '{model} només funciona amb el xip gràfic (WebGPU), i aquest navegador no en té cap que pugui fer servir: aquí no s’ofereix - amb el processador seria massa lent. Trieu un altre model.',
  'od.gpuFirst':
    'Funciona amb el xip gràfic (WebGPU), amb un entorn d’execució propi ({size}) d’aquest lloc: es baixa amb el primer model que el necessita i es desa amb ell.',
  'od.sttGpu':
    'Whisper large v3 turbo és el que s’equivoca menys dels tres; funciona amb el xip gràfic (WebGPU) i és la baixada més gran ({size}).',
  'od.englishOnly': 'Només anglès',
  'od.languages': 'Llengües: {list}',
  'od.languagesMany': 'Unes 100 llengües',
  'od.attribution': 'Atribució: {text}',
  'od.f16Only':
    '{model} necessita càlcul de 16 bits al xip gràfic (shader-f16), que aquest no té: aquí no s’ofereix. Trieu un altre model.',
  'od.gpuMemoryUnsure':
    '{model} necessita uns {memory} de memòria gràfica, cosa que aquest navegador no pot comprovar abans de la baixada: en un xip gràfic més feble potser no s’engegarà.',
  'od.sttNoteEnglish':
    '{model} converteix la vostra veu en text en aquest dispositiu: la gravació no s’envia i és gratuït; després el text va al model del xat com tot el que escriviu. {model} només entén l’anglès: per a un altre idioma, trieu un altre model o un proveïdor.',
  'od.sttNoteGiven':
    '{model} converteix la vostra veu en text en aquest dispositiu: la gravació no s’envia i és gratuït; després el text va al model del xat com tot el que escriviu. {model} rep l’idioma de l’aplicació ({language}) i no en detecta cap altre: per dictar en un altre idioma, canvieu l’idioma de l’aplicació ({where}) o trieu un proveïdor.',
  'od.sttNoteAuto':
    '{model} converteix la vostra veu en text en aquest dispositiu: la gravació no s’envia i és gratuït; després el text va al model del xat com tot el que escriviu. {model} detecta l’idioma tot sol, entre els que indica la seva fila.',
  'od.sttMore': 'Altres models de veu a text',
  'od.ttsMore': 'Models de veu en aquest dispositiu',
  'od.mayEvict':
    'El navegador el pot eliminar quan el dispositiu es quedi sense espai - i Safari, per a un lloc que no és a la pantalla d’inici, després de 7 dies sense visites. Es pot tornar a baixar.',
  'od.noSpace':
    'No hi ha prou espai: el navegador deixa {free} a aquest lloc i el model necessita {size}. Allibereu espai o trieu un proveïdor.',
  'od.deleteAskSearch':
    'Voleu esborrar {model} ({size}) d’aquest dispositiu? La cerca per significat es desactiva i els seus vectors s’esborren. El podeu tornar a baixar i tornar-la a activar.',
  'od.deleteAskVoice':
    'Voleu esborrar {model} ({size}) d’aquest dispositiu? El reconeixement de veu en aquest dispositiu s’atura fins que el torneu a baixar - cap proveïdor no el substitueix.',
  'od.deleteAskImages':
    'Voleu suprimir {model} ({size}) d’aquest dispositiu? Les imatges en aquest dispositiu s’aturen fins que el torneu a baixar; cap proveïdor no en pren el relleu.',
  'od.deleteAskSpeech':
    'Voleu suprimir {model} ({size}) d’aquest dispositiu? Les vostres veus en aquest dispositiu deixen de llegir fins que el torneu a baixar; en llegeix la veu del dispositiu.',
  'od.deleteAskReader':
    'Voleu suprimir {model} ({size}) d’aquest dispositiu? Deixa de llegir en veu alta fins que el torneu a baixar; en el seu lloc llegeix la veu del dispositiu.',
  'od.cloneFailed':
    'la vostra veu en aquest dispositiu no ho ha pogut llegir (potser falta memòria)',
  'od.errMissing':
    'No s’ha pogut transcriure el missatge de veu: el model no és en aquest dispositiu (baixeu-lo a Configuració → Veu).',
  'od.errTimeout':
    'No s’ha pogut transcriure el missatge de veu: el model d’aquest dispositiu ha trigat massa i s’ha aturat.',
  'od.errFailed':
    'No s’ha pogut transcriure el missatge de veu: el model d’aquest dispositiu no ha pogut funcionar (potser al navegador li falta memòria).',
  'ks.semSends':
    'Activada, el text dels fitxers i xats indexats s’envia a {provider} ({model}) amb la teva clau, unes quantes parts cada vegada, i es converteix en vectors: llistes de nombres que representen el significat. Cada cerca també envia la consulta. Els vectors es queden en aquest dispositiu; una còpia de seguretat no els inclou (es tornen a fer a partir del text). Desactivar-la els esborra.',
  'ks.semSwitchAsk':
    'Vols canviar a {provider} ({model})? El text de tot el teu índex s’hi torna a enviar amb la teva clau, i els vectors fets fins ara s’esborren.',
  'ks.semSwitch': 'Canvia i torna a enviar',
  'ks.semCost':
    'Per enviar el que conté ara l’índex: uns {tokens} tokens, uns {cost} al preu de tarifa del proveïdor.',
  'ks.semCostUnknown': 'Per enviar el que conté ara l’índex: uns {tokens} tokens.',
  'ks.semProgress': 'Parts de l’índex amb vectors: {embedded} de {chunks}.',
  'ks.semStarting': 'Comença quan hi ha un xat obert.',
  'ks.semBuilding': 'S’estan fent vectors, unes quantes parts cada vegada…',
  'ks.semWaiting':
    'S’ha arribat al límit per minut del proveïdor: es tornarà a provar d’aquí a un minut.',
  'ks.semDone': 'A punt: tot l’índex es cerca també per significat.',
  'ks.semPaused': 'Aturada: no s’envia res fins que continuïs (o tornis a obrir l’app).',
  'ks.semFull':
    'S’ha arribat al límit de {max} vectors: la resta de l’índex es cerca només per paraules.',
  'ks.semFailed': 'Aturada: {reason} La cerca per paraules funciona com abans.',
  'ks.semFail.refused': 'el proveïdor ha rebutjat la clau.',
  'ks.semFail.quota': 's’ha esgotat la quota del proveïdor.',
  'ks.semFail.noBalance': 'al compte no hi queda saldo.',
  'ks.semFail.notOffered': 'aquest model no està disponible per a aquesta clau.',
  'ks.semFail.network': 'el proveïdor no ha respost.',
  'ks.semFail.unusable':
    'el model ha enviat vectors que no es poden desar (d’una mida diferent de la demanada o de la dels ja desats): tria un altre model d’embeddings.',
  'ks.semFail.failed': 'no s’ha pogut fer servir la resposta del proveïdor.',
  'ks.semFail.deviceMissing': 'el model ja no és en aquest dispositiu.',
  'ks.semFail.deviceFailed':
    'el model d’aquest dispositiu no ha pogut funcionar (potser al navegador li falta memòria).',
  'ks.semQueryFailed':
    'L’última cerca no ha pogut fer servir el significat i ha cercat només per paraules.',
  'ks.semSent': 'Enviat des d’aquesta pàgina fins ara: {tokens} tokens.',
  'ks.semSentAbout': 'Enviat des d’aquesta pàgina fins ara: uns {tokens} tokens.',
  'ks.semStop': 'Atura',
  'ks.semResume': 'Continua',
  'ks.semRetry': 'Torna-ho a provar',
  'sk.title': 'Habilitats',
  'sk.lead':
    'Una habilitat és un conjunt d’instruccions per a un tipus de tasca. L’assistent veu la descripció de cada habilitat i només llegeix la resta quan una tasca ho necessita.',
  'sk.dataNote':
    'Tot en una habilitat és text. L’aplicació no n’executa res: l’assistent pot llegir-ne els fitxers i només executa codi al seu propi entorn aïllat, després de preguntar-vos-ho. Una habilitat que afegiu és responsabilitat vostra.',
  'sk.builtin': 'Integrades',
  'sk.yours': 'Les vostres habilitats',
  'sk.none': 'Encara no heu afegit cap habilitat.',
  'sk.add': 'Afegeix una habilitat',
  'sk.addHint':
    'Un fitxer Markdown (.md), o un arxiu .zip o .skill amb una o més carpetes d’habilitats (cadascuna amb un SKILL.md).',
  'sk.use': 'Utilitza l’habilitat {name}',
  'sk.view': 'Mostra',
  'sk.delete': 'Suprimeix',
  'sk.deleteConfirm': 'Voleu suprimir l’habilitat {name} d’aquest dispositiu?',
  'sk.files': 'Fitxers: {count}',
  'sk.skipped': 'Omesos (no són text): {count}',
  'sk.reviewTitle': 'Afegeix a les vostres habilitats',
  'sk.name': 'Nom',
  'sk.description': 'Quan s’utilitza',
  'sk.save': 'Afegeix',
  'sk.replace': 'Substitueix l’habilitat que ja teniu amb aquest nom',
  'sk.err.type': 'Trieu un fitxer .md, .zip o .skill.',
  'sk.err.archive': 'Aquest fitxer no és un arxiu ZIP, o està malmès.',
  'sk.err.big':
    'L’arxiu és massa gran: massa fitxers, massa bytes, o es descomprimeix en molt més que la seva mida.',
  'sk.err.entry':
    'L’arxiu té una entrada que no es pot utilitzar: un camí fora de l’arxiu, un enllaç o el mateix nom dues vegades.',
  'sk.err.encrypted': 'L’arxiu està protegit amb contrasenya. Traieu-la i torneu-ho a provar.',
  'sk.err.method':
    'L’arxiu fa servir una compressió que aquesta aplicació no sap llegir. Deseu-lo com a ZIP estàndard.',
  'sk.err.noSkill': 'No s’ha trobat cap SKILL.md a l’arxiu.',
  'sk.err.frontmatter':
    'SKILL.md ha de ser text que comenci amb un nom i una descripció entre línies ---.',
  'sk.err.name':
    'Un nom són lletres llatines minúscules, dígits i guionets solts, fins a 64 caràcters.',
  'sk.err.description': 'Cal una descripció, de fins a 1024 caràcters.',
  'sk.err.size': 'L’habilitat és massa gran.',
  'sk.err.builtin': 'Una habilitat integrada té aquest nom. Trieu-ne un altre.',
  'sk.err.limit': 'L’aplicació no desa més habilitats. Suprimiu-ne una primer.',
  'mcp.title': 'Servidors MCP',
  'mcp.lead':
    'Connecteu els vostres servidors d’eines (Model Context Protocol, per HTTP). L’assistent podrà cridar les seves eines, i el que envia va a aquell servidor. Un servidor que afegiu és responsabilitat vostra.',
  'mcp.empty': 'Encara no hi ha servidors.',
  'mcp.add': 'Afegeix un servidor',
  'mcp.url': 'Adreça',
  'mcp.name': 'Nom (opcional)',
  'mcp.auth': 'Autorització',
  'mcp.authNone': 'Cap',
  'mcp.authHeaders': 'Capçaleres',
  'mcp.authOauth': 'Inicia la sessió (OAuth)',
  'mcp.headerName': 'Nom de la capçalera',
  'mcp.headerValue': 'Valor',
  'mcp.headerAdd': 'Afegeix una capçalera',
  'mcp.headersNote':
    'Els valors es xifren i es desen en aquest dispositiu, com les vostres claus. Només s’envien a aquest servidor.',
  'mcp.oauthNote':
    'Anireu a la pàgina d’inici de sessió del servidor i tornareu aquí. La sessió es desa xifrada en aquest dispositiu.',
  'mcp.connecting': 'S’està connectant…',
  'mcp.needsAuth': 'Cal iniciar la sessió',
  'mcp.notConnected': 'Sense connexió',
  'mcp.use': 'Utilitza el servidor {name}',
  'mcp.reconnect': 'Torna a connectar',
  'mcp.refresh': 'Actualitza les eines',
  'mcp.refreshHint':
    'Torna a llegir les eines, les habilitats i les apps del servidor per la mateixa connexió: sense tornar a iniciar sessió, i un xat que respon conserva les eines que té fins que acaba. Si el servidor no les pot tornar a llistar, es connecta de nou: les seves eines desapareixen un moment i una crida feta llavors pot fallar.',
  'mcp.remove': 'Treu',
  'mcp.removeConfirm':
    'Voleu treure {name} d’aquest dispositiu, amb les seves capçaleres i la seva sessió?',
  'mcp.signIn': 'Inicia la sessió',
  'mcp.signOut': 'Tanca la sessió',
  'mcp.tools': 'Eines: {count}',
  'mcp.readOnly': 'només lectura',
  'mcp.toolsNote':
    'Cada eina segueix el mode de permisos del xat (ara: {mode}) tret que li donis un permís propi. Les crides de la seva app segueixen el mateix mode. «Pregunta sempre» pregunta cada vegada, fins i tot en Auto, també per a les apps. Bloquejada: no s’ofereix a l’assistent i es rebutgen les crides de la seva aplicació. El canvi s’aplica des del missatge següent.',
  'mcp.tool.appOnly': 'només per a l’aplicació',
  'mcp.tool.destructive': 'pot esborrar dades',
  'mcp.tool.hasApp': 'té una interfície',
  'mcp.tool.appOff':
    'La seva interfície no es mostra: les aplicacions d’aquest servidor estan desactivades.',
  'mcp.perm.for': 'Permís per a {name}',
  'mcp.perm.mode': 'Segons el mode',
  'mcp.perm.allow': 'Permet sempre',
  'mcp.perm.ask': 'Pregunta sempre',
  'mcp.perm.deny': 'Bloqueja',
  'mcp.perm.warn':
    'Aquesta eina pot esborrar o canviar dades del servidor. Amb «Permet sempre» s’executa sense preguntar, en qualsevol mode.',
  'mcp.perm.warnConfirm': 'Permet-ho igualment',
  'mcp.perm.badName':
    'No es pot desar cap permís per al nom d’aquesta eina (és massa llarg o té caràcters que no es poden desar), així que segueix el mode.',
  'mcp.perm.full':
    'Aquest servidor ja té {max} permisos propis. Primer torna’n un a «Segons el mode».',
  'mcp.perm.notListed':
    'El servidor ara no llista aquesta eina. Actualitza’n les eines i torna-ho a provar.',
  'mcp.perm.shared':
    'Una altra eina d’aquest servidor té el mateix nom per a l’assistent: a totes dues s’aplica el més estricte dels seus dos permisos.',
  'mcp.perm.kept':
    'Eines que el servidor ara no llista i que conserven un permís: {count}. El seu «Pregunta sempre» i «Bloqueja» tornen a valer si les torna a llistar; un «Permet sempre» se’n va amb la seva eina.',
  'mcp.perm.forget': 'Oblida’ls',
  'mcp.perm.custom': 'Personalitzat',
  'mcp.perm.forGroup': 'Permís per a cada eina de «{group}»',
  'mcp.perm.forAll': 'Permís per a cada eina del servidor {name}',
  'mcp.perm.warnMany':
    'Eines d’aquí que poden esborrar o canviar dades del servidor: {count}. Amb «Permet sempre» s’executen sense preguntar, en qualsevol mode.',
  'mcp.perm.batchFull':
    'Un servidor desa com a màxim {max} permisos propis, i això en faria {count}. No s’ha canviat res: tria per a un grup més petit, o primer torna algunes eines a «Segons el mode».',
  'mcp.perm.batchNotListed':
    'El servidor ara no llista algunes d’aquestes eines. No s’ha canviat res: actualitza’n les eines i torna-ho a provar.',
  'mcp.perm.batchBadName':
    'No es pot desar cap permís per als noms d’algunes d’aquestes eines. No s’ha canviat res.',
  'mcp.groupsNote':
    'Cada eina és només en un grup, el primer que li escau: «Només per a l’aplicació», «Canvien o esborren dades» (amb interfície o sense), «Interactives», «Només lectura». Per això «Permet sempre» a «Interactives» o «Només lectura» mai no cobreix una eina que escriu. El permís d’un grup es posa a cadascuna de les seves eines; una eina canviada per separat fa que el grup sigui «Personalitzat», i una que el servidor afegeixi després comença «Segons el mode».',
  'mcp.group.all': 'Totes les eines',
  'mcp.group.app': 'Només per a l’aplicació',
  'mcp.group.write': 'Canvien o esborren dades',
  'mcp.group.interactive': 'Interactives',
  'mcp.group.read': 'Només lectura',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Les eines d’aquest grup',
  'mcp.group.shown': 'Coincideixen: {shown} de {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Cerca una eina pel nom',
  'mcp.filterNote':
    'El filtre només redueix la llista: el permís d’un grup, i «Totes les eines», es continuen posant a cada eina del grup o del servidor, es mostri o no.',
  'mcp.now.assistant': 'Ara, per a l’assistent: {what}',
  'mcp.now.app': 'Ara, per a la seva aplicació: {what}',
  'mcp.effect.runs': 's’executa sense preguntar',
  'mcp.effect.asks': 'primer et pregunta',
  'mcp.effect.blocked': 'bloquejada',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Pregunta',
  'mcp.mode.askAll': 'Pregunta sempre',
  'mcp.mode.readOnly': 'Només lectura',
  'mcp.skills': 'Habilitats d’aquest servidor',
  'mcp.skillsFor': 'Habilitats del servidor {name}',
  'mcp.skillsNote':
    'Experimental. Les habilitats del servidor s’ofereixen a l’assistent, i se us pregunta al xat abans que el text d’una li arribi. Activar-ho torna a connectar, amb el protocol més nou (2026-07-28) si el servidor el té.',
  'mcp.apps': 'Apps d’aquest servidor',
  'mcp.appsFor': 'Apps del servidor {name}',
  'mcp.appsNote':
    'La interfície pròpia d’una eina, mostrada al xat en un marc aïllat en un altre lloc (agent-demo-apps.dudko.workers.dev): no pot llegir aquest xat, les vostres claus ni els vostres fitxers. Les seves eines segueixen el permís que heu triat per a les eines: amb «Auto» s’executen sense preguntar, amb «Pregunta» un canvi espera la vostra resposta i amb «Només lectura» es rebutja. Un permís que donis a una eina a la llista de sota té prioritat sobre el mode. Desactivat per defecte.',
  'mcp.questionsNote':
    'Durant una crida a una eina, un servidor us pot demanar que ompliu un formulari. La vostra resposta va només a aquest servidor: mai a l’assistent, i no es desa.',
  'mcp.err.url':
    'Escriviu una adreça web com https://example.com/mcp, sense nom d’usuari ni contrasenya.',
  'mcp.err.insecure':
    'Només es poden utilitzar adreces https:// (http:// funciona només per a localhost).',
  'mcp.err.duplicate': 'Aquest servidor ja és a la llista.',
  'mcp.err.header':
    'Cada capçalera necessita un nom i un valor en una sola línia. Alguns noms els posa el navegador i no es poden utilitzar.',
  'mcp.err.limit': 'L’aplicació no desa més servidors. Traieu-ne un primer.',
  'mcp.err.noAnswer':
    'El servidor no respon. No s’hi pot arribar, o no permet sol·licituds des de {origin} (la seva configuració CORS ha de permetre aquesta adreça).',
  'mcp.err.corsHeaders':
    'Algunes sol·licituds han quedat sense resposta. El servidor, o el seu servidor d’inici de sessió, ha de permetre {origin} i les capçaleres de les sol·licituds a la configuració CORS.',
  'mcp.err.elsewhere':
    'El servidor ha dirigit l’aplicació a una altra adreça ({host}). No se segueix.',
  'mcp.err.unauthorized':
    'El servidor ha rebutjat la sol·licitud ({status}). Reviseu les capçaleres, o trieu iniciar la sessió.',
  'mcp.err.status': 'El servidor ha respost amb un error ({status}).',
  'mcp.err.timeout': 'El servidor no ha respost a temps.',
  'mcp.err.failed': 'No s’ha pogut connectar: això no respon com un servidor MCP.',
  'mcp.err.notSaved':
    'El navegador no ho ha desat: el seu emmagatzematge per a aquest lloc és ple o no està disponible. No s’ha canviat res.',
  'mcp.err.oauth': 'L’inici de sessió no s’ha completat. Torneu-ho a provar.',
  'pwa.install': 'Instal·la l’aplicació',
  'pwa.installShort': 'Instal·la',
  'pwa.iosHint': 'Per instal·lar-la, toca Comparteix i després «Afegeix a la pantalla d’inici».',
  'pwa.installed': 'L’aplicació està instal·lada en aquest dispositiu.',
  'pwa.updateReady': 'Hi ha una versió nova de l’aplicació a punt.',
  'pwa.reload': 'Torna a carregar',
  'tabs.wiped':
    'S’ha esborrat tot el que hi havia en aquest dispositiu des d’una altra pestanya de l’aplicació; per això aquesta ha tornat a començar.',
  'tabs.restored':
    'S’ha restaurat una còpia de seguretat des d’una altra pestanya de l’aplicació; per això aquesta ha tornat a començar amb ella.',
  'outdated.data':
    'Les teves dades continuen aquí, en aquest dispositiu. Una versió més nova de l’aplicació se n’ha fet càrrec i aquesta pàgina antiga no les pot llegir. Torna a carregar per obtenir la versió nova.',
  'outdated.still':
    'Encara és la versió antiga. Tanca les altres pestanyes i finestres de l’aplicació, comprova que tens connexió i torna a carregar.',
  'app.crashed': 'Alguna cosa ha anat malament en aquesta pantalla.',
  'app.resetChat': 'Restableix aquest xat',
  'pwa.offline':
    'No tens connexió. L’aplicació s’obre sense xarxa, però les respostes necessiten connexió amb el proveïdor.',
  'dec.title': 'Decisions',
  'dec.lead':
    'Un model petit i ràpid respon les preguntes tancades de l’agent - si un missatge necessita un pla, si la feina està feta - i les deixa al model del xat quan no n’està segur.',
  'dec.off': 'Desactivat',
  'dec.sends':
    'Cada pregunta - el teu missatge, el pla, els resultats fins ara - va a {provider} amb la teva clau.',
  'dec.sendsServer':
    'Cada pregunta va al teu servidor {provider}, que ha de retornar les probabilitats dels tokens (logprobs); un que no ho fa no s’utilitza.',
  'dec.sendsDevice':
    'Es respon en aquest dispositiu: no s’envia res. Un classificador petit - respon només quan n’està segur.',
  'od.consentDecisions':
    '{size} de Hugging Face (huggingface.co), desats en aquest navegador d’aquest dispositiu. Funciona aquí: el que llegeix no s’envia enlloc per a això. Respon les preguntes tancades de l’agent només quan n’està segur, i deixa la resta al model del xat. El seu entorn d’execució ({runtime}) ve d’aquest lloc.',
  'od.deleteAskDecisions':
    'Vols suprimir {model} ({size}) d’aquest dispositiu? Les decisions en aquest dispositiu s’aturen fins que el tornis a baixar.',
  'self.chatModel': 'Model del xat',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Habilitat: {name}',
  'self.connectMcp': 'Connectar un servidor MCP',
  'self.connectMcpText':
    'Afegeix un servidor per la seva adreça. La clau o l’inici de sessió els escrius tu, a l’aplicació.',
  'self.connectMcpNote': 'Connecta només un servidor de confiança: el que respon arriba al model.',
  'self.serverOff': 'Desactivar un servidor MCP',
  'self.serverOffText': 'El servidor continua a la llista; l’assistent ja no en rep les eines.',
  'self.server': 'Servidor',
  'self.connectProvider': 'Obrir el formulari per connectar un proveïdor',
  'self.connectProviderText': 'La clau l’escrius tu allà; l’assistent no la veu mai.',
  'self.provider': 'Proveïdor',
  'self.openSettings': 'Obrir una pàgina de Configuració',
  'self.openSettingsText': 'Mostra la pàgina; per si sola no canvia res.',
  'self.page': 'Pàgina',
  'self.toolsWhere':
    'Veus cada canvi abans que es faci. Es configura a la pestanya «Servidors MCP», a «Configuració de l’aplicació».',
}

export default ca
