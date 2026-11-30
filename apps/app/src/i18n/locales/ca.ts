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
  'prov.local':
    'El vostre propi servidor: Ollama, LM Studio, llama.cpp, vLLM. Normalment sense clau; si és en aquest ordinador, res no surt de l’ordinador.',
  'prov.localName': 'Servidor local',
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
  'key.apiKeyOptional': 'Clau d’API (opcional)',
  'key.apiKeyOptionalHint': 'Només si el servidor en demana una. S’envia només a aquesta adreça.',
  'key.window': 'Finestra de context (tokens)',
  'key.windowHint':
    'Indiqueu la finestra amb què s’ha iniciat el servidor (l’ajuda de sota explica com). Buit: el que indica el servidor; si no, 4.096.',
  'key.tools': 'Crides a eines',
  'key.toolsHint': 'Si no n’esteu segur, deixeu el primer: funciona amb qualsevol model.',
  'key.images': 'Imatges',
  'region.international': 'Internacional',
  'region.singapore': 'Internacional (Singapur)',
  'region.china': 'Xina',
  'region.beijing': 'Xina (Pequín)',
  'opt.toolsPrompted': 'Mitjançant instruccions (qualsevol model)',
  'opt.toolsNative': 'Crida de funcions nativa',
  'opt.imagesNo': 'Els models només llegeixen text',
  'opt.imagesYes': 'Els models també llegeixen imatges',
  'local.note':
    'Per comprovar l’adreça, l’aplicació demana al servidor la llista de models. Després l’adreça i la clau es desen xifrades en aquest navegador.',
  'local.test': 'Prova la connexió',
  'local.testing': 'S’està provant…',
  'local.testOk': 'El servidor de {url} respon. Models: {count} - {models}',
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
    'El proveïdor no ha acceptat la clau (401). Comprova que l’has copiada sencera.',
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
  'err.localWindow': 'La finestra de context és un nombre de tokens, a partir de 2.048.',
  'err.localNoModels':
    'El servidor respon, però no té cap model de xat. Primer baixeu-ne o carregueu-ne un (per exemple, ollama pull llama3.2).',
  'err.localRun':
    'El servidor local no ha respost. Comproveu que encara s’executa i accepta aquesta pàgina (Configuració → Proveïdors → Servidor local).',
  'err.run':
    'No s’ha pogut acabar la resposta. Torna-ho a provar; si continua passant, revisa el proveïdor i els seus models a la configuració.',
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
  'chat.emptyLead':
    'Pregunta en qualsevol llengua. Per a respostes exactes, com sumes, dates o endreçar una llista, puc executar un petit programa.',
  'chat.try1': 'Quants dies falten perquè s’acabi l’any?',
  'chat.try2': 'Ordena aquesta llista i treu-ne els repetits: pera, poma, figa, poma, kiwi, pera',
  'chat.try3': 'Ajuda’m a escriure una resposta amable per declinar una invitació',
  'chat.settings': 'Configuració',
  'chat.provider': 'Proveïdor',
  'chat.auto': 'Automàtic',
  'chat.autoAcross': 'Automàtic entre proveïdors',
  'chat.autoAcrossShort': 'Automàtic · tots',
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
  'img.off': 'Desactivat',
  'img.model': 'Model d’imatges',
  'img.auto': 'Automàtic: {model}',
  'img.none':
    'Cap dels proveïdors connectats pot crear imatges aquí. Google AI, OpenAI i OpenRouter sí que poden.',
  'img.noModel': 'Aquesta clau de {provider} no té cap model d’imatges.',
  'img.pictures': 'Quan demano una imatge',
  'img.picturesAsk': 'Pregunta-m’ho',
  'img.picturesGenerate': 'Genera-la sempre',
  'img.picturesDraw': 'Dibuixa-la sempre',
  'img.picturesNote':
    '«Pregunta-m’ho»: una vegada per xat, l’assistent pregunta si cal generar una imatge (fa servir la quota d’imatges d’aquesta clau) o dibuixar-la en SVG.',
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
    'Cap dels vostres proveïdors no converteix aquí la veu en text (Google, OpenAI i OpenRouter sí).',
  'voice.sttModel': 'Model de veu a text',
  'voice.sttSends':
    'Una gravació va a {provider} amb la vostra clau, només quan feu servir el micròfon. No es desa en aquest dispositiu tret que l’envieu com a missatge de veu.',
  'voice.sttCostOpenai':
    'OpenAI cobra per minut d’àudio: uns $0.003 (gpt-4o-mini-transcribe) a $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google factura l’àudio com a tokens d’entrada del model (uns 25 per segon); una clau gratuïta té un límit diari.',
  'voice.sttCostOpenrouter':
    'En aquest dispositiu la gravació es converteix en un fitxer WAV; OpenRouter el passa al proveïdor del model triat, a qui es demana que escrigui només el que s’ha dit. Es factura com a entrada d’àudio d’aquest model, als preus que OpenRouter hi indica.',
  'voice.dictation': 'Dictat: el micròfon del quadre de missatge',
  'voice.engine': 'Ho reconeix',
  'voice.engineProvider': '{provider}, amb la vostra clau',
  'voice.engineBrowser': 'El servei de veu del mateix navegador',
  'voice.engineBrowserNote':
    'Amb el servei del navegador, la vostra veu va al fabricant del navegador —Google a Chrome, Apple a Safari—, no a un proveïdor que hàgiu connectat.',
  'voice.messages': 'Missatges de veu',
  'voice.messagesNote':
    '{provider} converteix un missatge de veu en text abans que l’assistent el llegeixi; la gravació es desa amb els vostres fitxers.',
  'voice.readTitle': 'Lectura en veu alta',
  'voice.read': 'Un botó Escolta a cada resposta',
  'voice.readBy': 'Ho llegeix',
  'voice.readDevice': 'Les veus d’aquest dispositiu (gratuït)',
  'voice.readDeviceNote':
    'La majoria de veus del navegador són en aquest dispositiu i funcionen sense connexió; una de en línia (marcada) envia el text al fabricant del navegador.',
  'voice.online': 'en línia',
  'voice.readProvider': 'Una veu de {provider}',
  'voice.readSends':
    'El text de la resposta va a {provider} amb la vostra clau cada vegada que premeu Escolta.',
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
  'voice.readFailed': 'La lectura en veu alta no ha funcionat: {reason}',
  'voice.notTranscript':
    'El model no ha respost amb una transcripció del que s’ha dit: trieu un altre model de veu a text a Configuració → Veu.',
  'voice.unreadable': 'Aquest navegador no ha pogut llegir la gravació.',
  'voice.tooLong': 'La gravació dura més de 5 minuts.',
  'set.title': 'Configuració',
  'set.back': 'Torna al xat',
  'set.closeConfirm': 'Vols tancar sense desar? El que has escrit al formulari es perdrà.',
  'set.language': 'Llengua',
  'set.languageAuto': 'Automàtica: {language}',
  'set.providers': 'Proveïdors',
  'set.operator': 'Respon al xat',
  'set.useForChat': 'Fes-lo servir al xat',
  'set.connected': 'Connectat',
  'set.connect': 'Connecta',
  'set.recheck': 'Comprova la clau',
  'set.keyOk': 'La clau funciona.',
  'set.remove': 'Elimina la clau',
  'set.removeConfirm': 'Vols eliminar la clau de {provider} d’aquest dispositiu?',
  'set.models': 'Models',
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
  'bk.part.models': 'Models triats: {count}',
  'bk.part.skills': 'Habilitats: {count}',
  'bk.part.mcp': 'Servidors MCP: {count}',
  'bk.part.memory': 'Notes: {count}',
  'bk.part.lessons': 'Lliçons: {count}',
  'bk.part.bad': 'Aquesta part no ha superat les comprovacions i queda fora.',
  'bk.replaceSkills': 'Substitueix les meves habilitats amb el mateix nom: {names}',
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
  'common.cancel': 'Cancel·la',
  'device.title': 'Models en aquest dispositiu',
  'device.lead':
    'Xategeu amb un model que funciona en aquest navegador, al xip gràfic del dispositiu (WebGPU): baixeu-lo una vegada de Hugging Face i GitHub i funciona fins i tot sense connexió. Més petit i lent que els models del núvol, amb poca memòria de la conversa. Només xat: sense imatges, cerca web ni veu a través seu.',
  'device.checking': 'Comprovant què pot executar aquest dispositiu…',
  'device.noWebgpu':
    'Aquest navegador no pot executar un model en aquest dispositiu: no té WebGPU. Les versions recents de Chrome i Edge, i Safari 26, en tenen. No s’ha baixat res.',
  'device.noAdapter':
    'Aquest navegador té WebGPU, però cap xip gràfic que pugui fer servir per a un model (potser està desactivat o el xip no és compatible). No s’ha baixat res.',
  'device.memoryUnknown':
    'Aquest navegador no diu quanta memòria té el dispositiu, així que només s’ofereixen els models que necessiten com a màxim {limit} de memòria gràfica.',
  'device.size': 'Baixada de {size} · necessita {memory} de memòria gràfica',
  'device.bits': 'versió de {bits} bits',
  'device.window1k': 'memòria curta: 1.024 tokens',
  'device.math32': 'la versió per a xips gràfics sense nombres de 16 bits',
  'device.noF16':
    'No en aquest dispositiu: el seu xip gràfic no té els nombres de 16 bits que necessita aquesta versió.',
  'device.tooBig': 'Massa gran per a la memòria d’aquest dispositiu.',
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
  'od.license': 'Llicència: {license}.',
  'od.heavy':
    'Un model gran per a aquest dispositiu: en un iPhone, o un dispositiu amb poca memòria, el navegador pot tancar la pestanya mentre funciona. Proveu-lo primer amb alguna cosa curta.',
  'od.download': 'Baixa ({size})',
  'od.start': 'Baixa el model ({size})…',
  'od.semNote':
    '{model} converteix en vectors el text dels fitxers i xats indexats en aquest dispositiu: no s’envia res per fer-ho i és gratuït. El que troba una cerca continua anant al model del xat, com amb qualsevol proveïdor. La primera vegada triga una estona.',
  'od.first': 'Per activar-ho, primer baixeu el model.',
  'od.sttModel': 'Model en aquest dispositiu',
  'od.sttNote':
    'Whisper converteix la vostra veu en text en aquest dispositiu: la gravació no s’envia i és gratuït; després el text va al model del xat com tot el que escriviu. Whisper rep l’idioma de l’aplicació ({language}) i no en detecta cap altre: per dictar en un altre idioma, canvieu l’idioma de l’aplicació ({where}) o trieu un proveïdor. Whisper base és més ràpid; Whisper small s’equivoca menys (en rus, més o menys la meitat), però és tres vegades més gran en baixada i en feina.',
  'od.messagesNote':
    'Un missatge de veu es desa com a fitxer del vostre espai de treball i es transcriu en aquest dispositiu abans que l’assistent planifiqui la resposta: la gravació es queda aquí, el seu text va al model del xat.',
  'od.sttMissing': 'el model no és en aquest dispositiu (baixeu-lo a Configuració → Veu)',
  'od.sttFailed':
    'el model d’aquest dispositiu no s’ha pogut executar (potser al navegador li falta memòria)',
  'od.sttTimeout': 'el model d’aquest dispositiu ha trigat massa i s’ha aturat',
  'od.sttAbsent':
    'El reconeixement de veu està configurat en aquest dispositiu, però {model} no hi és - s’ha esborrat, l’ha eliminat el navegador o aquest és un altre dispositiu. Baixeu-lo a sota o trieu un proveïdor: fins aleshores no hi ha reconeixement de veu.',
  'od.offline': 'Funciona sense connexió: el model i el seu entorn d’execució es desen aquí.',
  'od.mayEvict':
    'El navegador el pot eliminar quan el dispositiu es quedi sense espai - i Safari, per a un lloc que no és a la pantalla d’inici, després de 7 dies sense visites. Es pot tornar a baixar.',
  'od.noSpace':
    'No hi ha prou espai: el navegador deixa {free} a aquest lloc i el model necessita {size}. Allibereu espai o trieu un proveïdor.',
  'od.deleteAskSearch':
    'Voleu esborrar {model} ({size}) d’aquest dispositiu? La cerca per significat es desactiva i els seus vectors s’esborren. El podeu tornar a baixar i tornar-la a activar.',
  'od.deleteAskVoice':
    'Voleu esborrar {model} ({size}) d’aquest dispositiu? El reconeixement de veu en aquest dispositiu s’atura fins que el torneu a baixar - cap proveïdor no el substitueix.',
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
  'app.crashed': 'Alguna cosa ha anat malament en aquesta pantalla.',
  'app.resetChat': 'Restableix aquest xat',
  'pwa.offline':
    'No tens connexió. L’aplicació s’obre sense xarxa, però les respostes necessiten connexió amb el proveïdor.',
  'awr.status.idle': 'Inactiu',
  'awr.status.initializing': 'S’està preparant…',
  'awr.status.ready': 'Llest',
  'awr.status.running': 'Treballant…',
  'awr.status.error': 'No s’ha pogut iniciar',
  'awr.history': 'Xats',
  'awr.newChat': 'Xat nou',
  'awr.totalUsage': 'Tokens fets servir en aquesta conversa, per tipus',
  'awr.showHistory': 'Mostra els xats',
  'awr.close': 'Tanca',
  'awr.steps': { one: '{count} pas', many: '{count} de passos', other: '{count} passos' },
  'awr.toolCalls': {
    one: '{count} crida a eines',
    many: '{count} de crides a eines',
    other: '{count} crides a eines',
  },
  'awr.answerThoughts': 'Raonament sobre la resposta',
  'awr.answerStopped': 'Aturat.',
  'awr.stepThoughts': 'Raonament',
  'awr.usageTitle': 'Tokens fets servir en aquesta resposta, per tipus',
  'awr.planned': 'Pla',
  'awr.replanned': 'Pla modificat: {reason}',
  'awr.placeholder': 'Escriu a l’assistent…  ( / per a ordres )',
  'awr.placeholderBusy': 'Digues alguna cosa a l’assistent mentre treballa…',
  'awr.message': 'Missatge',
  'awr.commands': 'Ordres',
  'awr.commandsTitle': 'Ordres ( / )',
  'awr.send': 'Envia',
  'awr.steer': 'Envia a l’assistent',
  'awr.stop': 'Atura',
  'awr.dismiss': 'Tanca',
  'awr.elicitTitle': 'Una pregunta d’un servidor MCP',
  'awr.elicitLead': 'El servidor MCP «{server}» us demana una resposta',
  'awr.elicitDuring': 'durant',
  'awr.elicitFrom': 'Del servidor «{server}»',
  'awr.elicitRequired': 'obligatori',
  'awr.elicitChoose': 'Trieu…',
  'awr.elicitSubmit': 'Envia',
  'awr.elicitDecline': 'Rebutja',
  'awr.elicitErr.required': '{field} és obligatori.',
  'awr.elicitErr.tooShort': '{field} ha de tenir almenys {limit} caràcters.',
  'awr.elicitErr.tooLong': '{field} pot tenir com a màxim {limit} caràcters.',
  'awr.elicitErr.email': '{field} ha de ser una adreça electrònica.',
  'awr.elicitErr.uri': '{field} ha de ser una adreça completa, com ara https://example.com.',
  'awr.elicitErr.date': '{field} ha de ser una data.',
  'awr.elicitErr.dateTime': '{field} ha de ser una data i una hora.',
  'awr.elicitErr.notNumber': '{field} ha de ser un nombre.',
  'awr.elicitErr.notInteger': '{field} ha de ser un nombre enter.',
  'awr.elicitErr.belowMinimum': '{field} ha de ser {limit} o més.',
  'awr.elicitErr.aboveMaximum': '{field} ha de ser {limit} o menys.',
  'awr.elicitErr.notAnOption': '{field} ha de ser una de les opcions.',
  'awr.elicitErr.tooFew': '{field}: trieu-ne almenys {limit}.',
  'awr.elicitErr.tooMany': '{field}: trieu-ne com a màxim {limit}.',
  'awr.elicitFix': 'Camps per corregir: {count}',
  'awr.elicitExpiresIn': 'Es cancel·la automàticament d’aquí a {time}',
  'awr.elicitExpires': 'Es cancel·la automàticament si ningú no respon',
  'awr.elicitAutomatic':
    'Una pregunta del servidor MCP «{server}» s’ha respost automàticament i la crida a la seva eina no ha acabat: {reason}.',
  'awr.elicitReason.timeout': 'ningú no ha respost a temps',
  'awr.elicitReason.stopped': 'l’execució s’ha aturat',
  'awr.elicitReason.caps': 'ja s’havien fet massa preguntes',
  'awr.elicitReason.cannotShow': 'la pregunta no es pot mostrar aquí',
  'awr.elicitReason.subagent': 'un ajudant no us pot fer preguntes',
  'awr.elicitReason.invalidAnswer': 'la resposta no s’ajustava al formulari i no s’ha enviat',
  'awr.skillLead': 'El servidor «{server}» ofereix l’habilitat «{skill}»',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · més fitxers: {count}',
  'awr.skillByUri': 'No és a la llista del servidor: l’assistent l’ha demanada per l’adreça.',
  'awr.skillNested': 'És dins l’habilitat «{enclosing}»: permetre aquella no ha permès aquesta.',
  'awr.skillPreview': 'Mostra el que llegiria l’assistent',
  'awr.skillFiles': 'Els seus fitxers es llegeixen com a text i no s’executen mai: {paths}',
  'awr.skillFilesMore':
    'Els seus fitxers es llegeixen com a text i no s’executen mai: {paths} i {count} més',
  'awr.skillNote':
    'Instruccions escrites pel servidor «{server}», no per vós. Només arriben a l’assistent si ho permeteu, i se us tornarà a preguntar si el servidor les canvia. No poden canviar les regles ni els permisos de l’assistent.',
  'awr.skillAlways': 'Sempre per a aquest servidor',
  'awr.skillDeclined': 'la persona ha rebutjat l’habilitat',
  'awr.appFrom': 'App del servidor «{server}»',
  'awr.appSandboxed': 'aïllada',
  'awr.appSandboxedOrigin': 'aïllada en el seu propi origen',
  'awr.appSandboxOrigin':
    'S’executa en el seu propi origen, {origin}: el seu emmagatzematge és seu, mai d’aquesta pàgina.',
  'awr.appSandboxFallback':
    'No és en un origen propi ({reason}), així que no es pot executar en aquesta app.',
  'awr.appReason.config': 'l’adreça de l’entorn aïllat no es pot fer servir',
  'awr.appReason.origins': 'declara massa orígens',
  'awr.appReason.noAnswer': 'la pàgina de l’entorn aïllat no ha respost',
  'awr.appSandboxBroken':
    'L’app ha recarregat el seu marc, per això s’ha aturat. Recarregueu-la per començar de nou.',
  'awr.appWaiting': 'us espera',
  'awr.appWaitingFocus': 'Ves al que l’app espera',
  'awr.appPromptsLabel': 'El que espera l’app del servidor «{server}»',
  'awr.appTag': 'app',
  'awr.appsCount': 'Apps: {count}',
  'awr.appLoading': 'S’està carregant l’app…',
  'awr.appFailed': 'No s’ha pogut mostrar l’app: {reason}',
  'awr.appUnavailable':
    'El servidor «{server}» no està connectat, així que la seva app no es pot mostrar.',
  'awr.appHidden': 'amagada',
  'awr.appShow': 'Mostra',
  'awr.appMenu': 'Menú de l’app',
  'awr.appReload': 'Recarrega l’app',
  'awr.appOpenPanel': 'Obre al tauler',
  'awr.appTaller': 'Més alta que el xat: aquesta app es desplaça dins del seu marc.',
  'awr.appHide': 'Amaga l’app',
  'awr.appServedBy':
    'La serveix {server} com a {uri}. No pot llegir aquest xat, les vostres claus ni els vostres fitxers.',
  'awr.appInPanel': 'oberta al tauler',
  'awr.appBringBack': 'Torna-la',
  'awr.appClosePanel': 'Tanca el tauler',
  'awr.appPanelNote':
    'Contingut del servidor «{server}». No pot llegir aquest xat, les vostres claus ni els vostres fitxers.',
  'awr.appFrameName': 'App del servidor {server}',
  'awr.appRan': 'L’app ha executat {names}',
  'awr.appRefused': 'rebutjat',
  'awr.approvalLeadApp': 'L’app «{server}» vol executar',
  'awr.approvalFromAppRead':
    'Ho demana l’app, no l’assistent. Aquesta eina només llegeix dades al servidor «{server}».',
  'awr.approvalFromAppWrite':
    'Ho demana l’app, no l’assistent. Aquesta eina canvia dades al servidor «{server}».',
  'awr.appLinkLead': 'L’app «{server}» vol obrir un enllaç. L’obriu?',
  'awr.appLinkNote':
    'S’obre en una pestanya nova, fora d’aquest xat. Comproveu el nom del lloc abans de continuar.',
  'awr.appLinkOpen': 'Obre',
  'awr.appMessageLead': 'L’app «{server}» vol posar un missatge al vostre quadre de missatge',
  'awr.appMessageNote':
    'No s’envia res fins que no ho envieu vosaltres, i abans el podeu canviar. És el text de l’app, no el vostre.',
  'awr.appMessageAccept': 'Posa al quadre de missatge',
  'awr.appMessageDiscard': 'Descarta',
  'awr.model': 'Model',
  'awr.toolConsent': 'Permís per a les eines',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'No preguntar mai: s’executa qualsevol eina, de l’assistent i d’una aplicació; una regla posada a una eina continua valent',
  'awr.mode.askWrites': 'Pregunta',
  'awr.mode.askWritesHint':
    'Les eines de només lectura, de seguida; pregunta abans de tot el que executi codi o canviï dades',
  'awr.mode.askAll': 'Pregunta sempre',
  'awr.mode.askAllHint': 'Pregunta abans de cada crida a una eina',
  'awr.mode.readOnly': 'Només lectura',
  'awr.mode.readOnlyHint': 'Només eines que llegeixen; la resta es rebutja sense preguntar',
  'awr.timerRunning': 'Aquesta resposta ja dura',
  'awr.timerLast': 'L’última resposta va trigar',
  'awr.compacted': 'S’ha resumit la conversa perquè hi càpiga · {before} → {after} tokens',
  'awr.group.commands': 'Ordres',
  'awr.group.consent': 'Permisos',
  'awr.cmd.compact': 'Resumeix la conversa per alliberar espai',
  'awr.cmd.new': 'Buida aquesta conversa',
  'awr.cmd.stop': 'Atura la resposta actual',
  'awr.cmd.autopilot': 'Executa qualsevol eina sense preguntar',
  'awr.cmd.ask': 'Pregunta abans de les eines que executen codi o canvien dades',
  'awr.cmd.askAll': 'Pregunta abans de cada crida a una eina',
  'awr.cmd.readOnly': 'Només lectura; rebutja els canvis',
  'awr.historyEmpty': 'Encara no hi ha cap xat desat.',
  'awr.deleteChat': 'Suprimeix el xat',
  'awr.messagesCount': {
    one: '{count} missatge',
    many: '{count} de missatges',
    other: '{count} missatges',
  },
  'awr.approvalLead': 'L’assistent vol executar',
  'awr.approve': 'Permet-ho una vegada',
  'awr.alwaysAllow': 'Permet-ho sempre',
  'awr.deny': 'Denega',
  'awr.declinedReason': 'l’usuari ho ha rebutjat',
  'awr.readOnlyTool': 'només lectura',
  'awr.consentWaiting': 'espera la teva resposta',
  'awr.consentAllowed': 'permès',
  'awr.consentDenied': 'denegat',
  'awr.consentDeniedReason': 'denegat: {reason}',
  'awr.questionLead': 'L’assistent et pregunta',
  'awr.questionSeveral': 'Tria’n un o més i prem «Envia».',
  'awr.questionOther': 'Una altra…',
  'awr.questionOtherLabel': 'La teva resposta',
  'awr.questionSkip': 'Omet',
  'awr.questionExpiresIn': 'Si no respons, l’assistent decidirà pel seu compte d’aquí a {time}',
  'awr.questionRemote': 'Es respon a l’altra pestanya, on treballa l’assistent.',
  'awr.questionAutomatic': 'L’assistent ha continuat sense la teva resposta: {reason}.',
  'awr.questionReasonTimeout': 'ningú no ha respost a temps',
  'awr.questionReasonFailed': 'no s’ha pogut fer la pregunta',
  'awr.queuedWaiting': 'espera el pas següent de l’assistent',
  'awr.queuedForSessionTab': 'espera que l’altra pestanya acabi',
  'awr.queuedForSessionRun': 'espera que acabi l’altra resposta',
  'awr.queuedForOtherTab': 'espera que l’altra pestanya el reculli',
  'awr.noteRound': 'vas dir, entre crides a eines',
  'awr.noteStep': 'vas dir, després d’aquest pas',
  'awr.noteFinal': 'vas dir, abans de la resposta',
  'awr.undelivered': {
    one: 'No lliurat ({count} missatge)',
    many: 'No lliurats ({count} de missatges)',
    other: 'No lliurats ({count} missatges)',
  },
  'awr.sendUndelivered': 'Envia ara',
  'awr.discardUndelivered': 'Descarta',
  'awr.remoteRunning':
    'L’assistent treballa en aquest xat en una altra pestanya: segueix-lo aquí, escriu-li o atura’l.',
  'awr.remoteWaitingConsent': 'Espera la teva resposta a l’altra pestanya.',
  'awr.remoteGone':
    'La pestanya on l’assistent treballava en aquest xat s’ha tancat abans que acabés.',
  'awr.sessionBusyTab': 'S’espera que l’altra pestanya acabi aquest xat…',
  'awr.sessionBusyRun': 'S’espera que acabi l’altra resposta d’aquest xat…',
  'awr.fromAnotherTab': 'des d’una altra pestanya',
  'awr.failed': 'error',
  'awr.toolCostTitle':
    'Tokens estimats dels arguments i del resultat que va llegir el model, i la durada de la crida',
  'awr.tier.light': 'lleuger',
  'awr.tier.standard': 'estàndard',
  'awr.tier.strong': 'potent',
  'awr.tierReason.planned': 'El planificador ha triat aquest model per al pas',
  'awr.tierReason.default':
    'El planificador no ha valorat aquest pas, així que s’executa amb el model equilibrat',
  'awr.tierReason.fallback':
    'El model que ha demanat el planificador no està configurat, així que el pas el fa el més proper',
  'awr.escalation.blocked': 'ha informat d’un obstacle',
  'awr.escalation.emptyResult': 'no ha donat cap resultat',
  'awr.escalation.toolArguments': 'els arguments de les seves crides no es podien llegir',
  'awr.escalation.outputCut': 'la seva resposta s’ha tallat',
  'awr.escalation.error': 'la crida al model ha fallat',
  'awr.escalated': 'Passat a un model més potent: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'El que va escriure l’intent anterior',
  'awr.escalations': {
    one: '{count} relleu',
    many: '{count} de relleus',
    other: '{count} relleus',
  },
  'awr.attemptTag': 'intent {n}',
  'awr.replayed': 'no s’ha tornat a executar',
  'awr.replayedTitle':
    'Aquesta crida ja havia funcionat en un intent anterior, així que no s’ha executat dues vegades: el model ha rebut el resultat anterior',
  'awr.replanFailed': 'No s’ha pogut revisar el pla, així que l’assistent ha continuat amb aquest',
  'awr.files': 'Fitxers',
  'awr.showFiles': 'Mostra els fitxers',
  'awr.attachments': 'Adjunts',
  'awr.dropHint': 'Deixa anar aquí els fitxers per adjuntar-los',
  'awr.attach': 'Adjunta fitxers',
  'awr.attachTitle': 'Adjunta fitxers o imatges (també els pots enganxar o deixar anar)',
  'awr.attachmentsOnly': '(adjunts)',
  'awr.binaryText': '{name} no és un fitxer de text, així que no es pot adjuntar com a text.',
  'awr.downscaledFrom': 'reduïda des de {size}',
  'awr.convertedFrom': 'convertit de {name}',
  'awr.tooManyImages':
    '{names}: no s’ha afegit - en un missatge hi caben com a màxim {max} imatges.',
  'awr.messageTooLarge': '{names}: no s’ha afegit - el missatge passaria de {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Text enganxat · {count} caràcter',
    many: 'Text enganxat · {count} caràcters',
    other: 'Text enganxat · {count} caràcters',
  },
  'awr.dictatedText': {
    one: 'Text dictat · {count} caràcter',
    many: 'Text dictat · {count} caràcters',
    other: 'Text dictat · {count} caràcters',
  },
  'awr.inputLimit': {
    one: 'Un missatge admet fins a {count} caràcter',
    many: 'Un missatge admet fins a {count} caràcters',
    other: 'Un missatge admet fins a {count} caràcters',
  },
  'awr.inputLimitReached': {
    one: 'El missatge és ple: {count} caràcter. Un text enganxat més llarg s’adjunta com a fitxer.',
    many: 'El missatge és ple: {count} caràcters. Un text enganxat més llarg s’adjunta com a fitxer.',
    other:
      'El missatge és ple: {count} caràcters. Un text enganxat més llarg s’adjunta com a fitxer.',
  },
  'awr.longTextRefused': {
    one: 'El text és més llarg del que admet un missatge ({count} caràcter): no s’ha inserit.',
    many: 'El text és més llarg del que admet un missatge ({count} caràcters): no s’ha inserit.',
    other: 'El text és més llarg del que admet un missatge ({count} caràcters): no s’ha inserit.',
  },
  'awr.inputLimitFull': {
    one: 'El missatge és ple: {count} caràcter.',
    many: 'El missatge és ple: {count} caràcters.',
    other: 'El missatge és ple: {count} caràcters.',
  },
  'awr.pastedAsFile': {
    one: 'Text enganxat adjuntat com a fitxer: {count} caràcter',
    many: 'Text enganxat adjuntat com a fitxer: {count} caràcters',
    other: 'Text enganxat adjuntat com a fitxer: {count} caràcters',
  },
  'awr.dictatedAsFile': {
    one: 'Text dictat adjuntat com a fitxer: {count} caràcter',
    many: 'Text dictat adjuntat com a fitxer: {count} caràcters',
    other: 'Text dictat adjuntat com a fitxer: {count} caràcters',
  },
  'awr.attachmentSaveFailed':
    '{names}: no s’ha pogut desar en aquest dispositiu, així que el missatge no s’ha enviat. Allibereu espai o traieu el fitxer i torneu-lo a enviar.',
  'awr.filesEmpty':
    'Encara no hi ha fitxers. Aquí apareix el que adjuntes i el que escriu l’assistent.',
  'awr.download': 'Baixa',
  'awr.delete': 'Esborra',
  'awr.memorySaved': 'Recordat',
  'awr.memoryUpdated': 'Memòria actualitzada',
  'awr.memoryForgotten': 'Oblidat',
  'awr.memoryUndo': 'Desfés',
  'awr.memoryUndone': 'Desfet',
  'awr.lessonSaved': 'Après',
  'awr.lessonUpdated': 'Lliçó actualitzada',
  'awr.lessonForgotten': 'Lliçó oblidada',
  'awr.preview': 'Previsualització',
  'awr.remove': 'Treu {name}',
  'awr.noAttachmentsWhileBusy':
    'No es poden afegir fitxers mentre l’assistent treballa. Envia’ls amb el teu proper missatge.',
  'awr.mediaImage': 'Imatge creada per l’assistent: {path}',
  'awr.mediaReferences': 'Referència: {names}',
  'awr.mediaReferencesUnused':
    'No s’ha fet servir: aquest model d’imatges no accepta imatges de referència: {names}',
  'awr.imageOpen': 'Obre la imatge {name}',
  'awr.imagePrevious': 'Imatge anterior',
  'awr.imageNext': 'Imatge següent',
  'awr.imageZoom': 'Mida completa',
  'awr.imageCount': '{index} de {total}',
  'awr.filesWritten': 'Fitxers escrits en aquesta resposta: {count}',
  'awr.filesNamed': 'Fitxers en aquesta resposta: {count}',
  'awr.filesCount': 'Fitxers: {count}',
  'awr.showInFiles': 'Mostra a Fitxers',
  'awr.kind.image': 'Imatge',
  'awr.kind.text': 'Text',
  'awr.kind.file': 'Fitxer',
  'awr.fileOpen': 'Obre {name}',
  'awr.fileLinkOpen': '{text} - obre el fitxer {name}',
  'awr.fileDownload': 'Baixa {name}',
  'awr.fileGone': 'ja no és als fitxers',
  'awr.fileNoPreview': 'Aquest tipus de fitxer no té previsualització. Baixa’l per obrir-lo.',
  'awr.fileCut':
    'Només es mostren els primers {chars} caràcters. Baixa el fitxer per veure la resta.',
  'awr.fileShowRest': 'Mostra la resta',
  'awr.fileShowLess': 'Mostra’n menys',
  'awr.fileRendered': 'Amb format',
  'awr.fileSource': 'Codi font',
  'awr.closePreview': 'Tanca la previsualització',
  'awr.fileLines': 'Línies: {count}',
  'awr.htmlSourceNote': 'es mostra com a text, no s’executa res',
  'awr.htmlFrameTitle': 'HTML escrit per l’assistent',
  'awr.htmlSandboxed': 'aïllat',
  'awr.htmlNoNetwork': 'sense xarxa',
  'awr.htmlScriptsOff': 'scripts desactivats',
  'awr.htmlLinkedFiles': 'els fitxers enllaçats no es carreguen: {names}',
  'awr.htmlTooLarge':
    'Aquesta pàgina és massa gran per a la previsualització. Se’n mostra el codi font.',
  'awr.htmlTaller': 'Fes la previsualització més alta',
  'awr.htmlShorter': 'Fes la previsualització més baixa',
  'awr.usageMedia': 'Imatges creades: {count}',
  'awr.dictate': 'Dicta',
  'awr.dictateTitle': 'Dictat: parleu i després editeu les paraules abans d’enviar',
  'awr.stopDictation': 'Atura el dictat',
  'awr.micListening': 'Escoltant — toqueu per acabar',
  'awr.listening': 'Escoltant… toqueu el micròfon de nou per acabar',
  'awr.transcribing': 'Transcrivint…',
  'awr.micDenied':
    'El micròfon està bloquejat per a aquest lloc. Permeteu-lo a la configuració del lloc del navegador (la icona al costat de l’adreça) i torneu-ho a provar.',
  'awr.micMissing': 'No s’ha trobat cap micròfon en aquest dispositiu.',
  'awr.micBusy': 'Una altra aplicació està fent servir el micròfon.',
  'awr.micUnsupported': 'Aquest navegador no pot gravar àudio en aquesta pàgina.',
  'awr.dictationFailed': 'El dictat no ha funcionat.',
  'awr.recordVoiceMessage': 'Grava un missatge de veu',
  'awr.voiceMessage': 'Missatge de veu',
  'awr.recording': 'Gravant {elapsed}',
  'awr.recordingDone': 'Adjunta la gravació',
  'awr.recordingCancel': 'Descarta la gravació',
  'awr.recordingLimit': 'La gravació ha arribat a la durada màxima i s’ha aturat; està adjunta.',
  'awr.audioAttachment': 'Missatge de veu {name}',
  'awr.transcriptOf': 'Transcripció de {name}',
  'awr.transcriptNote':
    'El que es diu a la vostra gravació, tal com ho ha sentit el model de veu a text. Pot haver-hi errors.',
  'awr.readAloud': 'Escolta',
  'awr.readAloudPause': 'Pausa',
  'awr.readAloudResume': 'Continua',
  'awr.readAloudStop': 'Atura la lectura',
  'awr.readAloudLoading': 'Preparant l’àudio…',
  'awr.readAloudCode': 'Aquí hi ha un bloc de codi; no es llegeix.',
  'awr.readAloudFailed': 'No s’ha pogut llegir en veu alta.',
}

export default ca
