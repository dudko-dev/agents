import type { Catalog } from '../en.ts'

/** Español (España). Tuteo, como en las aplicaciones de uso diario. */
const es: Catalog = {
  'onb.title': 'Tu asistente, en este navegador',
  'onb.lead':
    'Conecta un proveedor de modelos con tu propia clave de API. La clave se cifra y se guarda en este dispositivo, y solo se envía a ese proveedor.',
  'onb.pick': 'Elige un proveedor',
  'onb.more': 'Podrás conectar más proveedores después, en los ajustes.',
  'prov.google': 'Modelos Gemini. Hay un plan gratuito.',
  'prov.anthropic': 'Modelos Claude.',
  'prov.openai': 'Modelos GPT.',
  'prov.openrouter': 'Una sola clave para modelos de muchas empresas.',
  'prov.deepseek': 'Modelos DeepSeek.',
  'prov.qwen': 'Modelos Qwen de Alibaba Cloud.',
  'prov.kimi': 'Modelos Kimi de Moonshot AI.',
  'prov.cloudflareGateway':
    'Tu Cloudflare AI Gateway: los modelos de muchos proveedores en una sola dirección, con imágenes y voz de Workers AI.',
  'prov.local':
    'Tus propios servidores compatibles con OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, una pasarela: uno o varios, para chat, imágenes o voz. Normalmente sin clave; en este ordenador, nada sale de él.',
  'prov.localName': 'Tu servidor (compatible con OpenAI)',
  'srv.add': 'Añadir un servidor',
  'srv.edit': 'Editar',
  'srv.editTitle': 'Editar {server}',
  'srv.rowBlurb': 'Tu propio servidor compatible con OpenAI.',
  'srv.removeConfirm':
    '¿Quitar {server}? Su dirección, clave, cabeceras adicionales, lista de modelos y sus propias voces se borran de este dispositivo, y las voces creadas en él se borran en el servidor cuando su API lo permite.',
  'srv.name': 'Nombre',
  'srv.nameHint': 'Cómo llama la app a este servidor, por ejemplo «Ollama» o «Imágenes».',
  'srv.nameTaken': 'Otro de tus servidores tiene este nombre.',
  'srv.addressHelp':
    'https:// funciona con cualquier host. El http:// simple solo funciona con localhost y 127.0.0.1: esta página se sirve por https y el navegador bloquea sus solicitudes a cualquier otra dirección http (contenido mixto).',
  'srv.keepSecret':
    'Déjalo vacío para conservar el valor guardado. Solo se conserva mientras la dirección sea la misma.',
  'srv.headerName': 'Nombre de la cabecera',
  'srv.headerValue': 'Valor',
  'srv.headerAdd': 'Añadir una cabecera',
  'srv.headerRemove': 'Quitar esta cabecera',
  'prov.webllmName': 'Chat en este dispositivo',
  'prov.webllm':
    'Un modelo de chat en tu navegador, descargado una vez de Hugging Face y GitHub: sin clave, y lo que le escribes se queda en el dispositivo. Solo chat: sin imágenes, búsqueda web ni voz a través de él.',
  'key.title': 'Conectar {provider}',
  'key.apiKey': 'Clave de API',
  'key.getKey': 'Dónde conseguir una clave',
  'key.show': 'Mostrar',
  'key.hide': 'Ocultar',
  'key.connect': 'Conectar',
  'key.checking': 'Comprobando…',
  'key.back': 'Atrás',
  'key.note':
    'Para comprobar la clave, la aplicación pide al proveedor su lista de modelos. Después, la clave se guarda cifrada en este navegador.',
  'key.required': 'Rellena este campo.',
  'key.region': 'Región',
  'key.regionHint': 'Una clave solo funciona en la región donde se creó.',
  'key.baseUrl': 'Dirección del servidor',
  'key.baseUrlHint':
    'Su dirección compatible con OpenAI. http sin cifrar solo en localhost o 127.0.0.1.',
  'key.baseUrlHintApp': 'Su dirección compatible con OpenAI.',
  'key.plainHttp': 'http sin cifrar: la clave y el chat viajan por esta red sin cifrado.',
  'key.apiKeyOptional': 'Clave de API (opcional)',
  'key.apiKeyOptionalHint': 'Solo si el servidor la pide. Se envía solo a esta dirección.',
  'key.window': 'Ventana de contexto (tokens)',
  'key.windowHint':
    'Indica la ventana con la que se inició el servidor (la ayuda de abajo explica cómo). Vacío: lo que indique el servidor; si no, 4096.',
  'key.tools': 'Llamadas a herramientas',
  'key.toolsHint': 'Si dudas, deja la primera: funciona con cualquier modelo.',
  'key.images': 'Imágenes',
  'key.imageModel': 'Modelo de imágenes (opcional)',
  'key.imageModelHint':
    'El modelo de tu servidor que crea imágenes (POST /v1/images/generations). Vacío: se busca en su lista uno cuyo nombre lo indique.',
  'key.imageEdits': 'Imágenes de referencia',
  'key.speechModel': 'Modelo de voz (opcional)',
  'key.speechModelHint':
    'El modelo con el que tu servidor lee en voz alta (POST /v1/audio/speech), por ejemplo tts-1-hd. Vacío: se busca en su lista uno cuyo nombre lo indique.',
  'key.headers': 'Cabeceras adicionales (opcional)',
  'key.headersHint':
    'Se envían solo a la dirección de este servidor - por ejemplo CF-Access-Client-Id y CF-Access-Client-Secret para una pasarela tras Cloudflare Access. Esa pasarela también debe permitir el origen de este sitio en su configuración CORS.',
  'cfg.address': 'Dirección de la pasarela',
  'cfg.addressHint':
    'La dirección de tu pasarela en tu propio dominio, por ejemplo https://ai.example.com - con o sin /compat.',
  'cfg.token': 'Token de la pasarela (opcional)',
  'cfg.tokenHint':
    'Solo para una pasarela con autenticación: AI Gateway → tu pasarela → Settings → Authenticated Gateway → Create token. Se envía como cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (opcional)',
  'cfg.accessIdHint':
    'Solo para una pasarela detrás de Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (opcional)',
  'cfg.accessSecretHint':
    'Se muestra una sola vez, al crear el token de servicio. Rellena los dos campos de Access o ninguno.',
  'cfg.imageModel': 'Modelo de imágenes (opcional)',
  'cfg.imageModelHint':
    'El identificador de un modelo de Workers AI, por ejemplo @cf/black-forest-labs/flux-1-schnell. La lista de la pasarela no nombra ninguno de imágenes, así que se ofrecen algunos conocidos de todos modos.',
  'cfg.help':
    'Usa una pasarela en tu propio dominio (AI Gateway → tu pasarela → Domains) que permita {origin}. Un navegador no puede llamar a gateway.ai.cloudflare.com: no deja que otro sitio lea sus respuestas.',
  'cfg.docs': 'Documentación de Cloudflare AI Gateway',
  'region.international': 'Internacional',
  'region.singapore': 'Internacional (Singapur)',
  'region.china': 'China',
  'region.beijing': 'China (Pekín)',
  'opt.toolsPrompted': 'Mediante instrucciones (cualquier modelo)',
  'opt.toolsNative': 'Llamada a funciones nativa',
  'opt.imagesNo': 'Los modelos solo leen texto',
  'opt.imagesYes': 'Los modelos también leen imágenes',
  'opt.editsNo': 'Solo a partir de una descripción',
  'opt.editsYes': 'También a partir de tus imágenes (/v1/images/edits)',
  'local.note':
    'Para comprobar la dirección, la aplicación pide al servidor su lista de modelos. Después, la dirección y la clave se guardan cifradas en este navegador.',
  'local.test': 'Probar la conexión',
  'local.testing': 'Probando…',
  'local.testOk': 'El servidor en {url} responde. Modelos: {count} - {models}',
  'local.testImages': 'Crea imágenes: {models}',
  'local.help.title': 'Cómo iniciar tu servidor para esta página',
  'local.help.intro':
    'La aplicación llama al servidor directamente desde esta página: nada pasa por terceros. Inicia el servidor, haz que acepte esta página ({origin}) y escribe su dirección arriba.',
  'local.help.address': 'Dirección:',
  'local.help.allow': 'Haz que acepte esta página:',
  'local.help.ollamaMac': 'App de macOS: ejecuta esto y luego reinicia Ollama:',
  'local.help.ollamaLinux':
    'Servicio de Linux: ejecuta systemctl edit ollama.service, añade esta línea bajo [Service], luego systemctl daemon-reload y reinicia Ollama:',
  'local.help.lmstudioApp':
    'En la aplicación: Developer → Server Settings → Enable CORS. O inicia el servidor con:',
  'local.help.llamaNote':
    'Acepta cualquier página salvo que se ejecute con --tools, --agent o MCP; las versiones nuevas escuchan en el puerto 9931.',
  'local.help.window':
    'Pon la ventana de contexto que el servidor usa de verdad (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge y Firefox pueden preguntar si este sitio puede acceder a dispositivos de tu red: permítelo.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) no deja que un sitio web acceda a un servidor de tu ordenador: usa Chrome, Edge o Firefox.',
  'local.help.lan':
    'Un servidor en otro equipo de tu red (http://192.168…) lo rechazan los navegadores y la política de seguridad de la aplicación: dale una dirección https.',
  'local.help.more': 'Más en la guía de la aplicación',
  'err.unauthorized':
    'El proveedor no ha aceptado la clave ({status}). Comprueba que la has copiado entera.',
  'err.forbidden': 'La clave no tiene acceso a esto (403). Revisa sus permisos.',
  'err.rateLimited':
    'El proveedor lo rechaza por ahora (429): demasiadas peticiones o cuota agotada.',
  'err.noBalance':
    'El proveedor se ha negado: el saldo de la cuenta se ha agotado ({status}). Recárgalo en el proveedor y vuelve a intentarlo.',
  'err.contentFilter':
    'El filtro de contenido del proveedor ha rechazado esta petición ({status}). Formúlala de otra manera y vuelve a intentarlo.',
  'err.notFound': 'El proveedor no conoce esta dirección (404).',
  'err.server':
    'El proveedor ha respondido con un error ({status}). Inténtalo de nuevo en un rato.',
  'err.network':
    'No se ha podido contactar con el proveedor. Revisa la conexión; una extensión del navegador también puede bloquear la petición.',
  'err.offline': 'No tienes conexión. Conéctate e inténtalo de nuevo.',
  'err.noModels':
    'La clave funciona, pero el proveedor no tiene ningún modelo de chat que pueda usar herramientas.',
  'err.badResponse': 'El proveedor ha respondido de una forma que la aplicación no esperaba.',
  'err.invalidCredential':
    'Algunos datos no tienen la forma que usa el proveedor. Revísalos y vuelve a intentarlo.',
  'err.localUnreachable':
    'Nada respondió en {url}. Comprueba que el servidor esté en marcha en esa dirección y puerto. En Safari un sitio web no puede acceder a tu ordenador: usa Chrome, Edge o Firefox.',
  'err.localCors':
    'El servidor de {url} respondió pero rechazó esta página (CORS). Haz que acepte {origin} - {fix} - y reinícialo.',
  'err.localBlocked':
    'El navegador no deja que este sitio acceda a {url}. Permite el acceso a tu red o a este dispositivo en la configuración del sitio (junto a la barra de direcciones) y vuelve a intentarlo.',
  'err.localUrlInvalid':
    'Esto no es una dirección de servidor. Escribe una como http://localhost:11434/v1.',
  'err.localUrlScheme': 'Solo se pueden usar direcciones http:// y https://.',
  'err.localUrlInsecure':
    'El http sin cifrar solo funciona en localhost o 127.0.0.1 (este equipo): en otro sitio los navegadores lo rechazan desde una página https, y también la política de seguridad de la aplicación. Para un servidor en otro equipo usa https.',
  'err.localUrlUserinfo':
    'No pongas usuario ni contraseña en la dirección: escribe la clave en su propio campo.',
  'err.localUrlQuery': 'Escribe la dirección sin ? ni #.',
  'err.localUrlOutside':
    'La aplicación no envió ninguna solicitud fuera de la dirección del servidor ({base}): solo esa dirección recibe la clave.',
  'err.localImageElsewhere':
    'Tu servidor respondió con una imagen en otra dirección. La app solo toma imágenes del propio servidor.',
  'err.localWindow': 'La ventana de contexto es un número de tokens, desde 2048.',
  'err.localNoModels':
    'El servidor responde, pero no lista ningún modelo utilizable: ni de chat, ni de imágenes, ni de voz. Carga uno primero (por ejemplo ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access necesita el Client ID y el Client Secret. Rellena los dos o deja los dos vacíos.',
  'err.cfHost':
    'Un navegador no puede llamar a gateway.ai.cloudflare.com: no deja que {origin} lea sus respuestas (CORS). Usa una pasarela en tu propio dominio (AI Gateway → tu pasarela → Domains).',
  'err.cfCors':
    'La pasarela de {url} respondió pero rechazó esta página (CORS). Debe permitir {origin}. Si está detrás de Cloudflare Access, revisa también el Client ID y el Client Secret.',
  'err.cfUnreachable': 'Nada respondió en {url}. Revisa la dirección de la pasarela y tu conexión.',
  'err.cfRefused':
    'La pasarela denegó el acceso ({status}). Revisa el token de la pasarela y el Client ID y el Client Secret de Cloudflare Access.',
  'err.cfUrlInvalid':
    'Esto no es la dirección de una pasarela. Escribe una como https://ai.example.com.',
  'err.cfModel':
    'El modelo de imágenes es un identificador de Workers AI, como @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Esta cabecera no se puede enviar: {name}. Usa un nombre sencillo (letras, cifras, guiones) que el navegador permita, con un valor en una sola línea.',
  'err.serverSaid': '{server} respondió con un error ({status}): «{message}»',
  'err.localRun':
    'Tu servidor no respondió. Comprueba que sigue en marcha y acepta esta página (Ajustes → Proveedores).',
  'err.run':
    'No se pudo terminar la respuesta. Vuelve a intentarlo; si sigue pasando, revisa el proveedor y sus modelos en los ajustes.',
  'err.runContext':
    'Esta conversación es demasiado larga para {model} (su ventana es de ~{window} tokens), incluso con la parte anterior resumida. Empieza un chat nuevo o elige un modelo con una ventana mayor.',
  'err.runContextNoSize':
    'Esta conversación es demasiado larga para la ventana de {model}, incluso con la parte anterior resumida. Empieza un chat nuevo o elige un modelo con una ventana mayor.',
  'err.runOverhead':
    'Solo las instrucciones y las herramientas del agente necesitan unos {tokens} tokens, más de lo que cabe en la ventana de {model}. Elige un modelo con una ventana mayor o desactiva algunos servidores MCP y habilidades.',
  'err.runNoPlan':
    '{model} no siguió el formato del agente: no escribió ningún plan que el agente pudiera leer. Vuelve a intentarlo o elige un modelo más potente.',
  'err.runCutOff':
    '{model} se cortó a los {tokens} tokens antes de terminar su plan. Elige un modelo más potente o uno con una ventana mayor.',
  'err.runCutAssumed':
    '{model} se cortó en {tokens} tokens antes de terminar su plan: su parte de una ventana de {window} tokens que la app supuso porque {server} no indica ninguna. Si el servidor lo ejecuta con una ventana mayor, indícala en los ajustes finos de este modelo.',
  'err.runNoAnswer':
    '{model} no escribió ninguna respuesta. Vuelve a intentarlo o elige un modelo más potente.',
  'err.toolsRefused':
    '{server} rechazó las llamadas a herramientas para {model}. En Ajustes → Proveedores, pon las llamadas a herramientas en «Mediante instrucciones» o elige otro modelo.',
  'tiers.title': 'Modelos',
  'tiers.providerTitle': 'Modelos de {provider}',
  'tiers.lead': 'Elegidos para ti entre lo que ofrece {provider}. Puedes cambiar cualquiera.',
  'tiers.leadAll':
    'Elegidos para ti entre lo que ofrecen tus proveedores. Cada papel puede cumplirlo cualquier modelo de cualquiera de ellos.',
  'tiers.providerLead':
    'El modelo que {provider} da a cada papel. Elige uno de sus modelos para usarlo en ese papel.',
  'tiers.allRoles': 'Papeles de todos los proveedores',
  'tiers.smart': 'Inteligente',
  'tiers.smartHint': 'Planifica el trabajo y escribe la respuesta.',
  'tiers.medium': 'Equilibrado',
  'tiers.mediumHint': 'Hace la mayor parte del trabajo.',
  'tiers.cheap': 'Rápido',
  'tiers.single':
    'El chat usa {model} para todo. Estos tres vuelven a aplicarse cuando elijas «Automático» en el chat.',
  'tiers.cheapHint': 'Pasos sencillos, al menor coste.',
  'tiers.thinkingHint': 'Lo elegido en el chat tiene prioridad.',
  'tiers.thinkingDevice': 'En este dispositivo: lo fija el modelo, no aquí.',
  'tiers.acrossHint':
    'Cada papel se elige entre todos tus proveedores: el más potente para «Inteligente», el de mejor relación calidad-precio para «Equilibrado», el más barato para «Rápido». Cada llamada va a su propio proveedor, con su propia clave.',
  'tiers.fallback':
    'Tu elección, {model} ({provider}), no está disponible ahora, así que en este papel se usa «Automático».',
  'tiers.inUse': 'En uso',
  'tiers.inUseHere': 'En uso',
  'tiers.inUseElsewhere': 'En uso: {model} · {provider}',
  'tiers.auto': 'Automático',
  'tiers.chooseHere': 'Elige un modelo…',
  'tiers.window': '{tokens} tokens de contexto',
  'tiers.count': {
    one: '{count} modelo adecuado',
    many: '{count} de modelos adecuados',
    other: '{count} modelos adecuados',
  },
  'tiers.reused':
    'Este proveedor tiene menos de tres modelos adecuados, así que un modelo cumple más de un papel.',
  'tiers.updated': 'Lista del {date}',
  'tiers.refresh': 'Actualizar la lista',
  'tiers.continue': 'Empezar a chatear',
  'use.title': 'Modelos en uso',
  'use.lead':
    'Solo se usan los modelos activados aquí: «Automático» elige entre ellos y solo ellos aparecen en la app. Un grupo activado incorpora también los modelos que el servidor le añada.',
  'use.choose': 'Elegir modelos',
  'use.needed': {
    one: '{server} ofrece {count} modelo. Elige cuáles puede usar la app. Hasta entonces solo se usan los modelos que elegiste tú.',
    many: '{server} ofrece {count} de modelos. Elige cuáles puede usar la app. Hasta entonces solo se usan los modelos que elegiste tú.',
    other:
      '{server} ofrece {count} modelos. Elige cuáles puede usar la app. Hasta entonces solo se usan los modelos que elegiste tú.',
  },
  'use.noChat':
    'Ninguno de los modelos en uso de {server} puede conversar. Elige qué modelos puede usar la app.',
  'use.allUsed': {
    one: 'Se usa {count} modelo',
    many: 'Se usan los {count} de modelos',
    other: 'Se usan los {count} modelos',
  },
  'use.some': 'En uso: {used} de {total}',
  'use.all': 'Todos',
  'use.none': 'Ninguno',
  'use.group': 'Usar todos los modelos de {group}',
  'use.model': 'Usar {model}',
  'use.other': 'Sin grupo',
  'use.count': '{used} de {total}',
  'use.named': 'Indicado en los ajustes del servidor',
  'use.pinned': 'Siempre en uso: para imágenes y voz',
  'unavail.message': '{model} ({tier}) no está disponible con esta clave.',
  'unavail.noBalance': '{model} ({tier}): el saldo de la cuenta de {provider} se ha agotado.',
  'unavail.refused': '{model} ({tier}): {provider} no aceptó la clave.',
  'unavail.action': 'Elegir otro modelo',
  'reason.newest': '{family} más reciente',
  'reason.newestPreview': '{family} más reciente, en versión preliminar',
  'reason.cheapest': 'el más barato entre los que usan herramientas',
  'reason.priciest': 'el más caro, así que probablemente el más capaz',
  'reason.middle': 'de precio intermedio entre los otros dos',
  'reason.nearest': 'el más cercano de los que quedan',
  'reason.reused': 'el mismo que «{tier}»',
  'reason.only': 'el único modelo adecuado',
  'reason.override': 'tu elección',
  'reason.across': '{reason}, el mejor de tus proveedores para este papel',
  'chat.emptyTitle': '¿En qué te ayudo?',
  'chat.voiceMessage': 'Mensaje de voz',
  'chat.notHere':
    'Este chat no está en este dispositivo. Los chats se guardan en el navegador donde se crearon: un enlace a un chat solo lo abre allí.',
  'chats.stops': 'Todavía se están escribiendo respuestas. Esto las detiene.',
  'chat.emptyLead':
    'Pregunta en cualquier idioma. Para respuestas exactas, como sumas, fechas u ordenar una lista, puedo ejecutar un pequeño programa.',
  'chat.try1': '¿Cuántos días faltan para que acabe el año?',
  'chat.try2': 'Ordena esta lista y quita los repetidos: pera, manzana, higo, manzana, kiwi, pera',
  'chat.try3': 'Ayúdame a escribir una respuesta amable para rechazar una invitación',
  'chat.orchestrate': 'Ejecutar una tarea como un grafo de agentes',
  'chat.orchestrateHint': 'Describe la tarea para el grafo de agentes.',
  'chat.orchestrateExample':
    'Compara tres lenguajes de programación para el backend:\n1. Reúne información sobre los lenguajes más populares\n2. Elige los 3 primeros y, en paralelo, elige los criterios para evaluar un lenguaje\n3. Evalúa en paralelo los lenguajes elegidos\n4. Pon a unos críticos a revisar las evaluaciones\n5. Reúne el resultado en una tabla HTML bonita',
  'chat.settings': 'Ajustes',
  'chat.provider': 'Proveedor',
  'chat.auto': 'Automático',
  'chat.autoAcross': 'Automático entre proveedores',
  'chat.autoAcrossShort': 'Automático · todos',
  'chat.thinkingFallback': 'Predeterminado ({level} no disponible para estos modelos)',
  'chat.fitDone':
    'Cambiado a {model} (ventana de ~{window} tokens): {by} resumió la conversación anterior para que quepa.',
  'chat.fitTooLong':
    'Cambiado a {model} (ventana de ~{window} tokens): incluso resumida por {by}, esta conversación es demasiado larga para él. Empieza un chat nuevo o elige un modelo con una ventana mayor.',
  'chat.fitNone':
    'Esta conversación es demasiado larga para {model} (ventana de ~{window} tokens) y ningún modelo conectado pudo resumirla. Empieza un chat nuevo o elige un modelo con una ventana mayor.',
  'chat.runWindow': 'ventana ~{tokens}',
  'chat.runWindowCompacted': 'ventana ~{tokens} · compactada',
  'chat.fitOverhead':
    'La ventana de {model} (~{window} tokens) es demasiado pequeña incluso solo para las instrucciones y herramientas del asistente (unos {tokens} tokens). Elige un modelo con una ventana más grande.',
  'chat.fitOverheadDevice':
    'La ventana de {model} (~{window} tokens) es demasiado pequeña para las instrucciones y herramientas del asistente en este dispositivo (unos {tokens} tokens). Elige un modelo con una ventana más grande.',
  'chat.noFileWritten': 'En esta respuesta no se escribió ningún archivo.',
  'chat.tooSmall': 'demasiado pequeño para este chat',
  'chat.noToolCalls': 'herramientas mediante instrucciones',
  'models.showAll': 'Mostrar todos los modelos',
  'models.hideUnfit': 'Ocultar los modelos que no pueden ejecutar el agente',
  'models.hiddenNote':
    'Modelos ocultos que no pueden ejecutar el agente: {count}. Actívalo para verlos con el motivo; aún puedes elegir uno.',
  'models.whyNotChat': 'no es un modelo de chat',
  'models.whyNoTools': 'sin llamadas a herramientas',
  'models.whyTooSmall': 'demasiado pequeño para el agente',
  'picker.title': 'Elige un modelo',
  'picker.open': 'Buscar en todos los modelos…',
  'picker.search': 'Buscar modelos',
  'picker.pinned': 'Fijados',
  'picker.recent': 'Recientes',
  'picker.pin': 'Fijar {model}',
  'picker.unpin': 'Dejar de fijar {model}',
  'picker.none': 'Ningún modelo coincide con «{query}».',
  'picker.tools': 'herramientas',
  'picker.vision': 'imágenes',
  'chat.allModels': 'Todos los modelos…',
  'files.add': 'Añadir archivos',
  'files.downloadAll': 'Descargar todo (.zip)',
  'files.clear': 'Borrar todos los archivos',
  'files.clearConfirm': '¿Borrar todos los archivos de este dispositivo? No se puede deshacer.',
  'files.note':
    'Los archivos se quedan en este navegador. El asistente puede leerlos y escribir otros nuevos.',
  'files.tooLarge': '{name} ocupa más de {mb} MB, así que no se ha añadido.',
  'files.tooManyPixels': '{name} tiene más de {mp} megapíxeles, así que no se ha añadido.',
  'files.originalNotKept':
    '{name} ocupa más de {mb} MB, así que en este dispositivo solo se ha guardado su texto: el original no se ha guardado.',
  'files.quota':
    'En este navegador ya no queda sitio para {name}. Borra algunos archivos y vuelve a intentarlo.',
  'files.failed': 'No se ha podido guardar {name}.',
  'files.zipTooLarge':
    'Los archivos ocupan más de {mb} MB en total: demasiado para un solo archivo comprimido en este navegador. Descárgalos uno por uno.',
  'files.zipFailed': 'No se pudo crear el archivo comprimido.',
  'pdf.scanSeen': 'Escaneo · páginas que ve el asistente: {shown} de {total}',
  'pdf.scanNoImages':
    'Escaneo · este modelo de chat no lee imágenes, así que el asistente no lo ve',
  'pdf.mixedSeen': 'Páginas escaneadas que el asistente ve como imágenes: {shown} de {pages}',
  'pdf.mixedNoImages': 'Páginas escaneadas que este modelo de chat no puede leer: {pages}',
  'pdf.scanReading': 'Leyendo el escaneo {name}: página {page} de {total}',
  'pdf.scanStop': 'Detener',
  'pdf.scanUnreadable':
    'Este PDF es un escaneo y no se pudo leer ninguna de sus páginas como imagen.',
  'pdf.scanProtected':
    'Este PDF está protegido con contraseña o tiene restricciones, así que sus páginas escaneadas no se pueden leer aquí. Una copia guardada sin protección (por ejemplo, impresa como PDF) sí se puede leer.',
  'pdf.scanStopped': 'Detenido: no se adjuntó nada de {name}.',
  'pdf.failed':
    'No se ha podido leer este PDF. Puede estar dañado, protegido con contraseña o ser demasiado grande.',
  'att.noImages':
    'El modelo del chat no puede leer imágenes. Elige otro modelo en Ajustes o describe la imagen con palabras.',
  'att.noFiles':
    'El modelo del chat no puede leer este tipo de archivo. Pega su texto en su lugar.',
  'img.title': 'Imágenes',
  'img.lead':
    'El asistente puede crear imágenes con un modelo de imágenes de un proveedor conectado. Cada imagen se paga con tu clave.',
  'img.leadOff':
    'El asistente puede crear imágenes con un modelo de imágenes de un proveedor conectado (cada imagen se paga con tu clave), de tu propio servidor o en este dispositivo.',
  'img.leadServer':
    'El asistente crea imágenes con un modelo de imágenes de tu servidor, {server}. Se ejecuta allí: ningún proveedor cobra nada a una clave tuya.',
  'img.leadGateway':
    'El asistente crea imágenes con un modelo de imágenes de Workers AI a través de tu Cloudflare AI Gateway. Cloudflare las cobra en tu cuenta.',
  'img.leadDevice':
    'El asistente crea imágenes con {model} en este dispositivo. Se ejecuta aquí: gratis y sin conexión una vez descargado el modelo.',
  'img.off': 'Desactivado',
  'img.model': 'Modelo de imágenes',
  'img.auto': 'Automático: {model}',
  'img.none':
    'Ninguno de los proveedores conectados puede crear imágenes aquí. Google AI, OpenAI, OpenRouter y Cloudflare AI Gateway sí pueden.',
  'img.noModel': 'Esta clave de {provider} no tiene ningún modelo de imágenes.',
  'img.pictures': 'Cuando pido una imagen',
  'img.picturesAsk': 'Preguntarme',
  'img.picturesGenerate': 'Generar siempre',
  'img.picturesDraw': 'Dibujar siempre',
  'img.picturesNote':
    '«Preguntarme»: una vez por chat, el asistente pregunta si generar una imagen (usa la cuota de imágenes de esta clave) o dibujarla en SVG.',
  'img.picturesNoteServer':
    '«Preguntarme»: una vez por chat, el asistente pregunta si generar una imagen (la hace tu servidor) o dibujarla en SVG.',
  'img.picturesNoteGateway':
    'Preguntarme: una vez por chat, el asistente pregunta si debe generar una imagen (la hace tu pasarela y la cobra Cloudflare) o dibujarla como SVG.',
  'img.picturesNoteDevice':
    '«Preguntarme»: una vez por chat, el asistente pregunta si generar una imagen (se hace en este dispositivo, gratis) o dibujarla en SVG.',
  'img.deviceNote':
    'Las imágenes las crea {model} en este dispositivo: la descripción no se envía a ningún sitio y es gratis. Una imagen mide 384 × 384 píxeles y tarda unos minutos; el chat muestra cuánto falta, con Detener.',
  'img.deviceNoteCpu':
    'Las imágenes las crea {model} en este dispositivo: la descripción no se envía a ningún sitio y es gratis. Una imagen mide 512 × 512 píxeles y tarda unos minutos; el chat muestra cuánto falta, con Detener.',
  'img.deviceNote512':
    'Las imágenes las crea {model} en este dispositivo: la descripción no se envía a ningún sitio y es gratis. Una imagen mide 512 × 512 píxeles y tarda unos minutos; el chat muestra cuánto falta, con Detener.',
  'img.deviceNote1024':
    'Las imágenes las crea {model} en este dispositivo: la descripción no se envía a ningún sitio y es gratis. Una imagen mide 1024 × 1024 píxeles y tarda unos minutos; el chat muestra cuánto falta, con Detener.',
  'img.deviceOffer':
    'Las imágenes también pueden crearse en este dispositivo, sin proveedor y sin enviar nada: descargue {model} ({size}) abajo y luego elija «{option}» arriba. Funciona con el chip gráfico y tarda unos minutos por imagen.',
  'img.deviceModel': 'Modelo en este dispositivo',
  'img.deviceOfferCpu':
    'Las imágenes también pueden crearse en este dispositivo, sin proveedor y sin enviar nada: descargue {model} ({size}) abajo y luego elija «{option}» arriba. Funciona con el procesador y tarda unos minutos por imagen.',
  'img.deviceAbsent':
    'Las imágenes deben crearse en este dispositivo, pero {model} no está aquí: se eliminó, lo borró el navegador o es otro dispositivo. Descárguelo abajo o elija un proveedor: hasta entonces no se crean imágenes.',
  'img.deviceMaking': 'Creando la imagen en este dispositivo: {percent} %',
  'img.deviceLoading': 'Cargando {model} en este dispositivo…',
  'img.references':
    'Para una imagen tuya o de algo que muestres (una foto adjunta, una imagen de tus archivos), el asistente envía esa imagen a {provider} junto con la descripción, para que el resultado se le parezca.',
  'img.noReferences':
    'Este modelo de imágenes solo trabaja con palabras: no puede usar una foto adjunta, así que una imagen tuya no se parecerá a ti.',
  'img.refused': 'La imagen no se ha creado. {reason}',
  'search.title': 'Búsqueda web',
  'search.lead':
    'El asistente puede buscar en la web cuando una pregunta necesita datos actuales. Los resultados aparecen bajo su paso y la respuesta los cita; un resultado se abre en una pestaña nueva. La aplicación en sí no descarga ninguna página.',
  'search.on': 'Buscar en la web',
  'search.model': 'Modelo que busca',
  'search.noModel': 'Esta clave de {provider} no tiene ningún modelo que pueda buscar.',
  'search.sends':
    'Una búsqueda envía a {provider} solo la consulta que escribe el asistente - nunca tu conversación ni tus archivos - con tu clave de {provider}.',
  'search.costGoogle':
    'Cada búsqueda es una llamada corta a Gemini con Google Search. El nivel gratuito de Google permite unas 20 búsquedas al día por modelo y clave; algunos modelos, y las cuentas más nuevas, no tienen búsquedas gratuitas.',
  'search.costAnthropic':
    'Anthropic cobra 10 USD por cada 1.000 búsquedas. Un administrador de la cuenta puede desactivar la búsqueda web.',
  'search.costOpenai':
    'OpenAI cobra 10 USD por cada 1.000 búsquedas con un modelo de razonamiento, 25 USD sin él.',
  'search.costOpenrouter':
    'OpenRouter cobra cada búsqueda de tus créditos (unos 0,007 USD con la búsqueda de Exa), también con un modelo gratuito.',
  'search.costKimi': 'Moonshot AI cobra 0,005 USD por búsqueda.',
  'search.costQwen':
    'Model Studio cobra cada búsqueda: 10 USD por cada 1.000 en Singapur, unos 0,57 USD por cada 1.000 en Pekín.',
  'search.tokens':
    'Los tokens del modelo de búsqueda se suman; cuentan en el consumo de la respuesta, las tarifas por búsqueda no.',
  'search.failed': 'La búsqueda web no se hizo ({model}). {reason} La respuesta siguió sin ella.',
  'search.quota':
    'La cuota de búsqueda de este modelo con esta clave se ha agotado por ahora ({status}), o el plan de la clave no la incluye.',
  'search.notOffered':
    'Este modelo no está disponible para esta clave ({status}): elige otro modelo para la búsqueda.',
  'search.disabled':
    'La búsqueda web está desactivada para esta cuenta; su administrador puede activarla.',
  'search.action': 'Ajustes de búsqueda web',
  'voice.title': 'Voz',
  'voice.lead': 'Hable en lugar de escribir y escuche las respuestas.',
  'voice.stt': 'De voz a texto',
  'voice.sttNone':
    'Ninguno de sus proveedores convierte aquí la voz en texto (Google, OpenAI, OpenRouter y Cloudflare AI Gateway sí).',
  'voice.sttModel': 'Modelo de voz a texto',
  'voice.sttSound':
    'El sonido va a {provider} con su clave, solo cuando usa el micrófono o adjunta una grabación. Lo que oye el micrófono no se guarda en este dispositivo.',
  'voice.sttCostOpenai': 'OpenAI cobra por minuto de audio: unos $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google cobra el audio como tokens de entrada del modelo (unos 25 por segundo); una clave gratuita tiene un límite diario.',
  'voice.sttCostOpenrouter':
    'En este dispositivo la grabación se convierte en un archivo WAV; OpenRouter la pasa al proveedor del modelo elegido, al que se le pide que escriba solo lo que se dijo. Se factura como entrada de audio de ese modelo, a los precios que OpenRouter indica para él.',
  'voice.dictation': 'Dictado: el micrófono del cuadro de mensaje',
  'voice.engine': 'Lo reconoce',
  'voice.engineProvider': '{provider}, con su clave',
  'voice.engineGateway': 'Tu Cloudflare AI Gateway',
  'voice.engineBrowser': 'El servicio de voz del propio navegador',
  'voice.engineBrowserNote':
    'Con el servicio del navegador su voz va al fabricante del navegador —Google en Chrome, Apple en Safari—, no a un proveedor que haya conectado.',
  'voice.readTitle': 'Lectura en voz alta',
  'voice.read': 'Un botón Escuchar en cada respuesta',
  'voice.readBy': 'Lo lee',
  'voice.readDevice': 'Las voces de este dispositivo (gratis)',
  'voice.readDeviceNote':
    'La mayoría de las voces del navegador están en este dispositivo y funcionan sin conexión; una en línea (marcada) envía el texto al fabricante del navegador.',
  'voice.online': 'en línea',
  'voice.readProvider': 'Una voz de {provider}',
  'voice.readClone': 'Su voz en este dispositivo',
  'voice.readModel': 'Un modelo de voz en este dispositivo',
  'voice.cloneNote':
    '{voice} lee en inglés en este dispositivo: no se envía nada. Los demás idiomas los lee la voz del dispositivo, abajo. La primera parte tarda un poco.',
  'voice.modelNote':
    '{model} lee en este dispositivo con la voz elegida: no se envía nada y es gratis. Un idioma que no tiene lo lee la voz del dispositivo de abajo. El primer fragmento tarda un poco.',
  'voice.cloneOther':
    'Su voz en este dispositivo solo habla inglés: esto lo leyó la voz del dispositivo.',
  'voice.modelOther': '{model} no habla este idioma: lo leyó la voz del dispositivo.',
  'voice.readSends':
    'El texto de la respuesta va a {provider} con su clave cada vez que pulsa Escuchar.',
  'voice.readSendsServer':
    'El texto de la respuesta va a su servidor, {provider}, cada vez que pulsa Escuchar.',
  'voice.readSendsGateway':
    'El texto de la respuesta pasa por tu Cloudflare AI Gateway cada vez que pulsas Escuchar.',
  'voice.sttSoundGateway':
    'El sonido pasa por tu Cloudflare AI Gateway, solo cuando usas el micrófono o adjuntas una grabación. Lo que oye el micrófono no se guarda en este dispositivo.',
  'voice.sttCostCloudflare':
    'Workers AI cobra por minuto de audio: unos $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI cobra por el texto leído: $0.015 (aura-1) o $0.030 (aura-2) por cada mil caracteres.',
  'voice.ttsModel': 'Modelo de texto a voz',
  'voice.ttsCostOpenai':
    'OpenAI cobra por el texto leído: unos $0.015 por minuto (gpt-4o-mini-tts), $15 por millón de caracteres (tts-1).',
  'voice.ttsCostGoogle':
    'Google cobra la voz como tokens de salida del modelo; una clave gratuita tiene un límite diario.',
  'voice.voice': 'Voz',
  'voice.voiceDefault': 'la predeterminada del navegador',
  'voice.noDeviceVoice':
    'Este navegador no tiene voz para este idioma: las respuestas se leen con su voz predeterminada.',
  'voice.cannotRead':
    'Este navegador no puede leer en voz alta. Elija la voz de un proveedor u otro navegador.',
  'voice.failed': 'La voz a texto no funcionó: {reason}',
  'voice.ttsCostLocal': 'Gratis: lo lee tu propio servidor.',
  'voice.readFallback':
    'Tu servidor no respondió, así que esta respuesta se lee con la voz de este dispositivo.',
  'voice.readReplaced':
    '{provider} no tiene ahora ninguna voz disponible, así que esta respuesta se lee con otra voz.',
  'voice.readFailed': 'La lectura en voz alta no funcionó: {reason}',
  'voice.notTranscript':
    'El modelo no respondió con una transcripción de lo que se dijo: elige otro modelo de voz a texto en Ajustes → Voz.',
  'voice.unreadable': 'Este navegador no pudo leer la grabación.',
  'voice.tooLong': 'La grabación dura más de 5 minutos.',
  'voice.pendingStt':
    'La conversión de voz a texto usa {model}, que aún no está en este dispositivo: el dictado y el modo «Por turnos» están desactivados hasta que lo descargues.',
  'voice.pendingRead':
    'La lectura en voz alta usa {model}, que aún no está en este dispositivo: hasta que lo descargues, leen las voces del dispositivo.',
  'voice.pendingSetup':
    '{model}, elegido en Ajustes → Voz, no puede funcionar en este dispositivo: elige otro modelo allí.',
  'voice.pendingAction': 'Ajustes de voz',
  'talk.title': 'Conversación',
  'talk.lead':
    'Hable sin manos: el asistente escucha, responde en voz alta y vuelve a escuchar. Lo dicho queda en el chat como texto. El sonido no se guarda.',
  'talk.on': 'Conversación por voz',
  'talk.way': 'Cómo hablar',
  'talk.wayLive': 'Transmisión de Google AI',
  'talk.wayChain': 'Reconocimiento y lectura en voz alta',
  'talk.price': 'Unos {price} por minuto',
  'talk.priceUnder': 'Menos de {price} por minuto',
  'talk.soundLive':
    'El sonido se transmite a Google AI con su clave, y Google responde en voz alta.',
  'talk.soundSent': 'El sonido se envía a {provider} con su clave para escribirlo como texto.',
  'talk.soundServer': 'El sonido se envía a su servidor, {provider}, para escribirlo como texto.',
  'talk.soundGateway': 'El sonido pasa por su Cloudflare AI Gateway para escribirlo como texto.',
  'talk.soundHere':
    'El habla se reconoce en este dispositivo y su sonido no se envía a ninguna parte.',
  'talk.readBy': '{provider} lee las respuestas en voz alta y recibe su texto.',
  'talk.readBrowser': 'Las voces de su navegador leen las respuestas.',
  'talk.readHere': 'Un modelo de voz de este dispositivo lee las respuestas.',
  'talk.none':
    'Para hablar aquí, conecte Google AI o un proveedor que reconozca el habla, o descargue un modelo de voz.',
  'talk.name': 'Nombre del asistente',
  'talk.nameHint': 'Puede llamarlo por él. Vacío: sin nombre.',
  'talk.silence': 'Terminar tras un silencio de',
  'talk.max': 'Conversación más larga',
  'talk.minutes': '{count} min',
  'talk.strict': 'Un «sí» hablado necesita además un número',
  'talk.strictHint':
    'En una conversación, diga «sí» y el número que oiga; por turnos, solo un botón la permite.',
  'talk.needsPress': 'Esto solo lo permite un botón: un «sí» hablado no basta.',
  'talk.bargeIn': 'Interrumpir la lectura con la voz',
  'talk.bargeInOff': 'Desactivado',
  'talk.bargeInOffHint':
    'El micrófono está cerrado mientras se lee una respuesta. El botón de parar termina la lectura.',
  'talk.bargeInAuto': 'Inteligente',
  'talk.bargeInAutoHint':
    'Siga hablando uno o dos segundos para detener la lectura y hable cuando la app vuelva a escuchar: lo que diga por encima de la lectura no se envía. Una sola palabra corta puede no bastar, y una voz apenas más fuerte que el altavoz puede no detenerla en absoluto. Con algunas voces, como las del dispositivo, no puede distinguir su voz de la lectura: entonces el micrófono sigue cerrado. Cuando el sonido de la lectura vuelve con mucho retraso, como con muchos altavoces Bluetooth, la voz no la detiene: use el botón de detener.',
  'talk.bargeInAlways': 'Siempre',
  'talk.bargeInAlwaysHint': 'Con auriculares. Por el altavoz, el asistente se oye a sí mismo.',
  'talk.tasks': 'Varias cosas a la vez',
  'talk.tasksHint':
    'Hasta 3 tareas trabajan en segundo plano mientras habla. Cada una pregunta antes de cambiar algo, y puede preguntar cómo va o detenerla. Desactivado: una cosa cada vez.',
  'talk.tasksHintOne':
    'Las tareas trabajan en segundo plano mientras habla, de una en una: las demás esperan su turno. Cada una pregunta antes de cambiar algo, y puede preguntar cómo va o detenerla.',
  'talk.taskTokens': 'Presupuesto de tokens de las tareas',
  'talk.taskTokensHint':
    'Para todas las tareas de una conversación juntas. Cuando se agota, se le pregunta si hay que continuar.',
  'talk.tokens': '{tokens} tokens',
  'talk.tokensNone': 'Sin límite',
  'talk.autopilot': 'Piloto automático en conversaciones',
  'talk.autopilotHint':
    'Las acciones se ejecutan sin preguntas, también las irreversibles. Se muestra un aviso una vez.',
  'talk.consentTitle': '¿Enviar el sonido a {provider}?',
  'talk.consentKept': 'El sonido no se guarda. Lo dicho pasa a ser mensajes corrientes del chat.',
  'talk.consentAllow': 'Permitir y empezar',
  'talk.autoTitle': 'En piloto automático',
  'talk.autoSoon': 'Se ejecuta tras el anuncio si usted no habla. Diga «{stop}» para cancelar.',
  'talk.autoIn': 'Se ejecuta en {seconds} s si usted no habla. Diga «{stop}» para cancelar.',
  'talk.stop': 'Detener',
  'talk.errorKey': 'Falta la clave de {provider} o fue rechazada. Revísela en «Proveedores».',
  'talk.errorOffline': 'No hay conexión. Una conversación necesita red.',
  'talk.errorStart': 'No se pudo iniciar la conversación.',
  'talk.modes':
    'Cada modo de voz se activa con su propio botón bajo el campo del mensaje. Aquí se ve con qué funciona cada uno.',
  'talk.change': 'Cambiar',
  'set.title': 'Ajustes',
  'set.back': 'Volver al chat',
  'set.closeConfirm': '¿Cerrar sin guardar? Lo que has escrito en el formulario se perderá.',
  'set.language': 'Idioma',
  'set.languageAuto': 'Automático: {language}',
  'set.appearance': 'Apariencia',
  'set.appearanceStandard': 'Estándar',
  'set.appearanceGlass': 'Cristal',
  'set.appearancePaper': 'Papel',
  'set.appearanceContrast': 'Alto contraste',
  'set.appearanceNote':
    'El cristal se vuelve opaco por sí solo cuando tu dispositivo pide menos transparencia o más contraste.',
  'set.providers': 'Proveedores',
  'set.operator': 'Responde en el chat',
  'set.useForChat': 'Usar en el chat',
  'set.connected': 'Conectado',
  'set.connect': 'Conectar',
  'set.recheck': 'Comprobar la clave',
  'set.replaceKey': 'Cambiar la clave',
  'set.keyOk': 'La clave funciona.',
  'set.remove': 'Quitar la clave',
  'set.removeConfirm': '¿Quitar la clave de {provider} de este dispositivo?',
  'set.models': 'Modelos',
  'set.subagents': 'Agentes auxiliares',
  'set.subagentsLead':
    'El asistente puede iniciar ayudantes para partes de una tarea. Funcionan con los mismos modelos, gastan el presupuesto de este chat y piden permiso antes de hacer cambios, igual que el asistente.',
  'set.tools': 'Herramientas',
  'set.toolsLead': 'Lo que el asistente puede hacer por sí mismo. Lo que desactives no lo tendrá.',
  'set.runJs': 'Ejecutar JavaScript',
  'set.runJsLead': 'Cálculos exactos, fechas y análisis de datos. Sin acceso a la red.',
  'set.runSql': 'Tablas SQL',
  'set.runSqlLead':
    'Una base de datos en memoria para totales, agrupaciones y clasificaciones. Dura una tarea.',
  'set.workspace': 'Archivos',
  'set.workspaceLead':
    'El asistente lee tus archivos y guarda nuevos. Se conservan en este dispositivo. Desactivarlo no borra nada.',
  'set.webFetch': 'Lectura de sitios',
  'set.webFetchLead': 'El asistente abre páginas y las lee.',
  'set.hosts': 'Dirección del sitio',
  'set.hostsNote':
    '{wildcard} incluye los subdominios. Desde un navegador solo se pueden leer los sitios que lo permiten.',
  'set.hostsNoteAccess':
    '{wildcard} incluye los subdominios. Solo se pueden leer los sitios que lo permiten o en los que has permitido la extensión.',
  'set.hostsSecret': 'Esto parece una contraseña o una clave.',
  'set.onlyAllowed': 'Solo los permitidos',
  'set.anySite': 'Cualquiera',
  'set.anySiteWarn':
    'Entonces el asistente puede leer cualquier sitio público, y una página puede contener texto escrito para dirigirlo.',
  'set.hostBad': 'Escribe la dirección de un sitio, por ejemplo en.wikipedia.org.',
  'set.hostDuplicate': '{host} ya está en la lista.',
  'set.hostsFull': 'La lista está llena. Quita un sitio para añadir otro.',
  'set.hostLast':
    'El último sitio se queda en la lista. Para no leer ningún sitio, desactiva la lectura.',
  'set.hostsAsk':
    'Si hace falta un sitio que no está en la lista, el asistente preguntará en el chat.',
  'set.siteFromChat': 'añadido desde el chat',
  'set.keyAdd': 'Añadir una clave',
  'set.keyAddSite': 'Añadir un sitio con clave',
  'set.keySites': 'Sitios con clave',
  'set.keyHeaders': 'Clave añadida: {names}',
  'set.keyMissing': 'Falta la clave',
  'set.keyWrites': 'Puede cambiar datos',
  'set.keyListed': 'El sitio aparece solo en la lista de permitidos.',
  'set.keyHow': 'Cómo enviarla',
  'set.keyBearer': 'Token Bearer',
  'set.keyCustom': 'Cabecera propia',
  'set.keyToken': 'Token',
  'set.keySaved': 'Guardado',
  'set.keyReplace': 'Para sustituirlo, escribe uno nuevo.',
  'set.keyPrivate': 'El asistente no ve la clave. Solo se envía a {host}.',
  'set.keyPrivateSite': 'El asistente no ve la clave. Solo se envía a este sitio.',
  'set.keyCors': 'Aquí solo funcionan los servicios que aceptan peticiones desde un navegador.',
  'set.keyCorsAccess':
    'Para un servicio que no acepta peticiones desde un navegador, abre su sitio en una pestaña y permite allí la extensión.',
  'set.keyMoreHeader': 'Añadir otra cabecera',
  'set.keyRemoveHeader': 'Quitar la cabecera',
  'set.keyWrite': 'Permitir cambiar datos',
  'set.keyWriteNote':
    'Si no, el asistente solo puede leer. Los cambios se confirman con las reglas habituales del chat.',
  'set.keyDeleteSite': 'Eliminar sitio',
  'set.keyDelete': 'Eliminar clave',
  'set.keyDeleteAsk': '¿Eliminar {host}? Su clave también se elimina.',
  'set.keyDeleteLast':
    '{host} es el único sitio permitido, así que se queda en la lista. Solo se elimina su clave.',
  'set.keyBadHost': 'Escribe una sola dirección exacta, como api.example.com, sin *.',
  'set.keyHasOne': '{host} ya tiene una clave.',
  'set.keyTooMany': 'No más de {max} sitios pueden tener clave.',
  'set.keyNoToken': 'Escribe el token.',
  'set.keyNoName': 'Escribe el nombre de la cabecera.',
  'set.keyBadName': '{name} no es un nombre de cabecera.',
  'set.keyRefusedName': 'El navegador no permite definir {name}.',
  'set.keyTwice': '{name} aparece dos veces.',
  'set.keyNoValue': 'Escribe el valor de la cabecera.',
  'set.keyBadValue': 'Un valor es una línea de letras latinas, cifras y signos.',
  'set.keyManyHeaders': 'No más de {max} cabeceras por sitio.',
  'set.keyNotSaved': 'No se pudo guardar la clave.',
  'chat.siteBlocked':
    '{host} no respondió al navegador. Aquí solo funcionan los servicios que aceptan peticiones desde un navegador; también puede que el sitio no funcione.',
  'chat.siteBlockedAccess':
    '{host} no respondió. Si no acepta peticiones desde un navegador, ábrelo en una pestaña y permite allí la extensión; también puede que el sitio no funcione.',
  'chat.siteBlockedWrite':
    'Puede que el cambio se haya hecho de todos modos: compruébalo en el sitio antes de volver a intentarlo.',
  'set.siteListFull':
    'La lista de sitios está llena, así que {host} no se ha guardado. Por ahora el asistente puede leerlo, y más adelante volverá a preguntar.',
  'set.siteNotSaved':
    'No se ha podido añadir {host} a la lista de sitios. Por ahora el asistente puede leerlo, y más adelante volverá a preguntar.',
  'set.ask': 'Preguntas para ti',
  'set.askLead': 'El asistente puede pedirte una aclaración cuando le falta algo.',
  'set.approvals': 'Aprobaciones',
  'set.approvalsLead': 'Cuándo preguntar antes de una acción. Lo mismo se cambia en el chat.',
  'set.data': 'Tus datos',
  'set.dataText':
    'Las claves, los chats y los ajustes se quedan en este navegador. Tus mensajes solo van a los proveedores cuyos modelos responden en el chat, cada uno con su propia clave.',
  'set.dataFiles':
    'Los archivos que añades y los que escribe el asistente también se guardan en este navegador y se borran con todo lo demás.',
  'set.deleteAll': 'Borrar todo en este dispositivo',
  'set.deleteAllText':
    'Quita de este navegador tus claves, chats, listas de modelos y ajustes, y la copia sin conexión de la aplicación. Los proveedores no guardan nada de ello.',
  'set.deleteAllConfirm':
    '¿Borrar tus claves, chats, listas de modelos y ajustes de este dispositivo? No se puede deshacer.',
  'legal.note': 'Gratuito y de código abierto, se ofrece tal cual, sin garantía.',
  'legal.terms': 'Condiciones de uso',
  'legal.support': 'Apoyar el proyecto',
  'set.deleteAllGo': 'Borrar todo',
  'set.deleteHeld':
    'Todavía no se ha borrado todo: tus datos siguen en uso. Cierra las demás pestañas y ventanas de la aplicación y el borrado terminará solo.',
  'bk.backUpFirst': 'Hacer antes una copia',
  'bk.title': 'Copia de seguridad',
  'bk.lead':
    'Un solo archivo con tus chats, ajustes, modelos elegidos, habilidades y servidores MCP – y, si quieres, tus archivos y tus claves. Guárdalo fuera de este navegador: en Archivos, en una nube o en un ordenador.',
  'bk.ios':
    'En iPhone y iPad, cada copia de la app en la pantalla de inicio guarda sus propias claves, chats y archivos: una copia añadida de nuevo empieza vacía, y quitar una copia borra lo que contiene. Para pasar a una copia nueva, haz una copia de seguridad en la antigua y restáurala en la nueva.',
  'bk.last': 'Última copia de seguridad: {date}',
  'bk.never': 'Última copia de seguridad: nunca',
  'bk.backUp': 'Hacer una copia de seguridad',
  'bk.restore': 'Restaurar una copia de seguridad',
  'bk.start': '¿Vienes de otra copia de la app? Restaura aquí su copia de seguridad.',
  'bk.includeFiles': 'Incluir los archivos',
  'bk.filesCount': 'Archivos: {count}, {size}',
  'bk.passphraseTitle': 'Claves (opcional)',
  'bk.passphrase': 'Frase de contraseña',
  'bk.passphraseAgain': 'Frase de contraseña otra vez',
  'bk.passphraseHint':
    'Al menos {min} caracteres. Unas cuantas palabras sin relación entre sí son fáciles de recordar y difíciles de adivinar.',
  'bk.strength.weak': 'Solidez: baja',
  'bk.strength.fair': 'Solidez: media',
  'bk.strength.strong': 'Solidez: alta',
  'bk.noKeys':
    'Sin frase de contraseña, las claves no van en esta copia – tendrás que escribirlas de nuevo tras restaurar.',
  'bk.withKeys':
    'Tus claves y los valores de las cabeceras MCP van en la copia, cifrados con esta frase de contraseña. Sin ella nadie puede leerlos, ni siquiera esta app. Guarda la frase aparte del archivo.',
  'bk.oauthNote':
    'Los inicios de sesión en servidores MCP nunca van en una copia: tras restaurar, vuelve a iniciar sesión.',
  'bk.download': 'Descargar la copia de seguridad',
  'bk.saved': 'Guardada como {name}. Guárdala fuera de este navegador.',
  'bk.err.short': 'La frase de contraseña tiene menos de {min} caracteres.',
  'bk.err.mismatch': 'Las dos frases de contraseña no coinciden.',
  'bk.err.files':
    'Tus archivos ocupan más de {mb} MB en total: demasiado para una copia. Desmarca «Incluir los archivos» o borra antes algunos archivos.',
  'bk.err.failed': 'No se pudo hacer la copia de seguridad. No se ha guardado nada.',
  'bk.restoreLead':
    'Elige un archivo de copia de seguridad de esta app. No se escribe nada antes de que veas lo que contiene.',
  'bk.choose': 'Elegir el archivo de la copia',
  'bk.made': 'Hecha el {date}.',
  'bk.part.chats': 'Chats: {count}',
  'bk.part.settings': 'Ajustes (los tuyos se reemplazan)',
  'bk.part.settingsOver': 'Ajustes (los de la copia reemplazan los tuyos)',
  'bk.part.models': 'Modelos elegidos: {count}',
  'bk.part.skills': 'Habilidades: {count}',
  'bk.part.mcp': 'Servidores MCP: {count}',
  'bk.part.memory': 'Notas: {count}',
  'bk.part.lessons': 'Lecciones: {count}',
  'bk.part.bad': 'Esta parte no ha superado las comprobaciones y se deja fuera.',
  'bk.replaceSkills': 'Reemplazar mis habilidades con el mismo nombre: {names}',
  'bk.fl.lead': 'Hecha por la app de Flutter. Lo que esta app no tiene se queda fuera:',
  'bk.fl.chatSource': 'Chats con un agente en un servidor, vuelven como chats normales: {count}',
  'bk.fl.skillBuiltin': 'Habilidades con el nombre de una habilidad integrada aquí: {count}',
  'bk.fl.sse': 'Servidores MCP con el antiguo protocolo HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'El modelo de chat de aquel dispositivo: descarga uno aquí.',
  'bk.fl.backend': 'El servidor del agente: aquí no es un proveedor.',
  'bk.fl.look': 'Su aspecto: esta app conserva el suyo.',
  'bk.fl.server': 'La dirección de tu servidor solo vuelve con las claves.',
  'bk.fl.gateway': 'La dirección de la pasarela solo vuelve con las claves.',
  'bk.fl.settings':
    'Los interruptores propios de la app de Flutter, su ventana de contexto y sus rondas por paso, la voz de aquel dispositivo y los modelos escritos a mano.',
  'bk.fl.keysLeft': 'Claves sin proveedor aquí, omitidas: {count}',
  'bk.unread': 'Omitidos, porque una restauración no puede admitirlos: {count}',
  'bk.leftOut':
    'No están en el archivo, porque una restauración no los admitiría ({count}): {names}',
  'bk.merge':
    'Los chats y los archivos se añaden junto a los tuyos y no se sobrescribe nada tuyo. Un chat que esté en los dos lados se queda en su versión más reciente.',
  'bk.keysInside': 'Las claves están en esta copia, protegidas con una frase de contraseña.',
  'bk.keysOutside': 'Las claves no están en esta copia – tendrás que escribirlas de nuevo.',
  'bk.keysPassphrase': 'Frase de contraseña de la copia',
  'bk.restoreNow': 'Restaurar',
  'bk.restoreNoKeys': 'Restaurar sin las claves',
  'bk.err.notBackup': 'Este archivo no es una copia de seguridad de esta app.',
  'bk.err.damaged':
    'Esta copia está dañada o ha sido modificada, así que no se puede leer. No se ha restaurado nada.',
  'bk.err.tooLarge':
    'Este archivo es más grande de lo que puede ser una copia de seguridad de esta app.',
  'bk.err.newer':
    'Esta copia la hizo una versión más nueva de la app. Recarga la app para actualizarla y vuelve a intentarlo.',
  'bk.err.needPassphrase': 'Escribe la frase de contraseña de la copia, o restaura sin las claves.',
  'bk.err.passphrase':
    'Esta frase de contraseña no abre las claves de esta copia. No se ha restaurado nada.',
  'bk.err.write':
    'esta parte no se ha podido escribir (¿está lleno el almacenamiento?) y no se ha guardado nada de ella.',
  'bk.done': 'Restaurado. Reinicia la app para verlo todo.',
  'bk.res.chats': 'Chats: añadidos {added}, actualizados {updated}, sin cambios {kept}.',
  'bk.res.files':
    'Archivos: añadidos {added} ({renamed} de ellos junto a un archivo del mismo nombre), ya estaban {same}.',
  'bk.res.skills':
    'Habilidades: añadidas {added}, reemplazadas {replaced}, tuyas conservadas {kept}.',
  'bk.res.mcp': 'Servidores MCP: añadidos {added}, ya estaban {kept}.',
  'bk.res.mcpAllow':
    'Los servidores MCP restaurados traen de vuelta «Permitir siempre» para algunas de sus herramientas ({count}). Revísalas en Ajustes, Servidores MCP.',
  'bk.res.memory': 'Notas: añadidas {added}, ya estaban {kept}.',
  'bk.res.memoryFull': 'Las notas están llenas: se dejaron fuera {count}.',
  'bk.res.lessons': 'Lecciones: añadidas {added}, ya estaban {kept}.',
  'bk.res.lessonsFull': 'Las lecciones están llenas: se dejaron fuera {count}.',
  'bk.res.models': 'Modelos elegidos: restaurados.',
  'bk.res.settings': 'Ajustes: restaurados.',
  'bk.res.keys':
    'Claves: restauradas {added}, conservadas {kept} (este dispositivo tiene las suyas).',
  'bk.res.noKeys':
    'No se ha restaurado ninguna clave: escríbelas de nuevo en Ajustes, Proveedores.',
  'bk.res.signIn':
    'Servidores MCP con inicio de sesión: vuelve a iniciar sesión en Ajustes, Servidores MCP.',
  'bk.res.noHeaders':
    'Los servidores MCP cuyos valores de cabecera no estaban en la copia no pueden conectarse: quítalos y vuelve a añadirlos con sus valores.',
  'bk.restart': 'Reiniciar la app',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplicación y datos',
  'own.title': 'Una voz propia',
  'own.lead':
    'Las respuestas pueden leerse con una voz propia: tu servidor ({server}) la crea a partir de un clip corto tuyo, o usa una voz que ya tiene. El clip va solo a ese servidor, en {url}, y a ningún otro sitio.',
  'own.needServer':
    'Conecta primero «{server}» (Ajustes → Proveedores) para añadir una voz propia.',
  'own.how': 'Cómo',
  'own.howVllm': 'Crearla a partir de un clip (vLLM-Omni)',
  'own.howChatterbox': 'Crearla a partir de un clip (Chatterbox TTS API)',
  'own.howNamed': 'Una voz que mi servidor ya tiene',
  'own.name': 'Nombre de la voz',
  'own.nameHint': 'Letras, cifras, espacios, puntos, guiones o guiones bajos; hasta 40.',
  'own.errTaken': 'Ya tienes una voz con este nombre.',
  'own.consent': 'Usa solo tu propia voz, o una cuya dueña o dueño te haya permitido copiarla.',
  'own.chatHint': 'O en el chat: adjunta un archivo de audio y pide «haz mi voz con esto».',
  'own.madeRecord': 'Voz {name} creada a partir de tu grabación en {server}.',
  'own.record': 'Grabar',
  'own.stop': 'Detener',
  'own.pick': 'Elegir un archivo de audio',
  'own.clipHint': 'Hasta {seconds} segundos, en un lugar tranquilo; 10 MB como máximo.',
  'own.clipReady': 'Clip listo ({size}). Solo se envía cuando creas la voz.',
  'own.keep': 'Guardar el clip en este dispositivo',
  'own.keepHint':
    'Desactivado: el clip desaparece una vez creada la voz. Activado: se guarda solo en este navegador (nunca en una copia de seguridad) y se borra con la voz.',
  'own.create': 'Crear la voz',
  'own.add': 'Añadir la voz',
  'own.created': 'La voz {name} está lista. Elígela arriba, en Voz.',
  'own.createdNotKept': 'La voz {name} está lista, pero este navegador no pudo guardar el clip.',
  'own.failed': 'No se creó la voz. {reason}',
  'own.errName':
    'Ponle un nombre a la voz: letras, cifras, espacios, puntos, guiones o guiones bajos, hasta 40.',
  'own.errClip': 'Graba un clip o elige un archivo de audio de hasta 10 MB.',
  'own.micRefused': 'No se permitió el micrófono.',
  'own.cloned': '{name} (clonada)',
  'own.onServer': '{name} (en tu servidor)',
  'own.kept': 'clip guardado aquí',
  'own.deleteAsk':
    '¿Borrar {name}? Su clip se borra aquí y se pide a tu servidor que borre la voz.',
  'own.deleted': '{name} se ha borrado, aquí y en tu servidor.',
  'own.deletedNamed': '{name} se ha quitado de esta lista; la voz sigue en tu servidor.',
  'own.deleteUnreached':
    '{name} se ha borrado aquí, pero tu servidor no respondió: puede que la voz siga en él.',
  'dv.title': 'Su voz en este dispositivo',
  'dv.lead':
    'Cree una voz con unos segundos de un clip suyo y escuche las respuestas con ella: se hace aquí, con el chip gráfico, con Chatterbox. El clip se guarda en este dispositivo y nunca se envía. Solo inglés.',
  'dv.leadMany':
    'Cree una voz con unos segundos de un clip suyo y escuche las respuestas con ella: se hace aquí, con el chip gráfico, con Chatterbox. El clip se guarda en este dispositivo y nunca se envía.',
  'dv.model': 'Modelo que crea la voz',
  'dv.clipReady': 'Clip listo ({size}). Se queda en este dispositivo.',
  'dv.created': 'La voz {name} está lista. Elija «{option}» en Leer en voz alta, arriba.',
  'dv.notKept': 'La voz no se creó: este navegador no pudo guardar el clip.',
  'dv.deleted': '{name} y su clip se eliminaron de este dispositivo.',
  'dv.deleteAsk': '¿Eliminar {name} y su clip de este dispositivo?',
  'common.cancel': 'Cancelar',
  'common.close': 'Cerrar',
  'common.delete': 'Borrar',
  'common.dismiss': 'Cerrar',
  'common.working': 'Trabajando…',
  'tune.title': 'Ajustes finos',
  'tune.openFor': 'Ajustes finos de {model}',
  'tune.lead':
    'Avanzado. La app ajusta todo esto por sí sola: cambia un campo solo si este modelo no funciona bien. Cada campo indica lo que da Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Guardar',
  'tune.reset': 'Volver a Auto',
  'tune.resetAll': 'Volver todo a Auto',
  'tune.errNumber': 'Escribe un número entero.',
  'tune.errRange': 'Usa un número de {min} a {max}.',
  'tune.window': 'Ventana de contexto (tokens)',
  'tune.windowNote':
    'Cuánto lee el modelo de una vez. La conversación se ajusta a ella y se compacta antes de que se llene.',
  'tune.srcProvider': 'Auto: ~{tokens} (según el proveedor).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (supuesta: el servidor no indica ninguna). Indica la ventana con la que el servidor lo ejecuta.',
  'tune.srcDevice': '{tokens} (en este dispositivo: la fija el modelo, no aquí).',
  'tune.windowClamped':
    'El proveedor indica ~{tokens}: una ventana mayor se rechazaría, así que se usa ~{tokens}.',
  'tune.thinking': 'Razonamiento',
  'tune.thinkingNote':
    'Los tokens de razonamiento se pagan como salida: un nivel más alto ayuda en tareas difíciles, cuesta más y tarda más.',
  'tune.thinkAutoOn': 'Auto: este modelo razona por defecto.',
  'tune.thinkAutoOff': 'Auto: no se pide nada; decide el proveedor.',
  'tune.optOff': 'Desactivado',
  'tune.optLow': 'Bajo',
  'tune.optMedium': 'Medio',
  'tune.optHigh': 'Alto',
  'tune.optBudget': 'Un presupuesto de tokens',
  'tune.budget': 'Presupuesto de razonamiento (tokens)',
  'tune.budgetNote':
    'Anthropic y Gemini aceptan un presupuesto exacto; los demás proveedores razonan en Alto.',
  'tune.budgetTooBig': 'Este presupuesto no cabe (debe ser inferior a {tokens}): se usa «{high}».',
  'tune.cap': 'Límite de salida de una llamada (tokens)',
  'tune.capNote':
    'Lo máximo que puede escribir una llamada. Una respuesta o un archivo largo necesita más.',
  'tune.capAuto':
    'Auto: unos {answer} para una respuesta y {step} para un paso (una parte de la ventana).',
  'tune.capAutoThinks':
    'Auto: sin límite mientras el modelo razona; se aplica el límite del proveedor.',
  'tune.capClamped': 'Por encima de la ventana (~{tokens}): se usa ~{tokens}.',
  'tune.tools': 'Llamadas a herramientas',
  'tune.toolsNote':
    'Nativas: las llamadas a funciones propias del modelo. Por instrucciones: JSON en su texto, que cualquier modelo puede escribir.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Avanzado',
  'adv.lead':
    'Cómo trabaja el agente una respuesta. Auto es lo que la app hace por sí sola; cámbialo solo si lo necesitas.',
  'adv.compaction': 'Compactar conversaciones largas',
  'adv.compactionNote':
    'Antes de que la ventana se llene, se resume la parte anterior. Desactivado: un chat largo se detiene cuando ya no cabe.',
  'adv.threshold': 'Compactar al (% de la ventana)',
  'adv.thresholdAuto':
    'Auto: {value} %. Más bajo compacta antes, lo que cuesta un resumen más a menudo.',
  'adv.summariser': 'Quién escribe los resúmenes',
  'adv.summariserAuto': 'Auto: el modelo que escribe las respuestas ({model}).',
  'adv.loopNote':
    'Límites de una respuesta. Una ejecución que alcanza uno se detiene en el siguiente paso y aun así responde.',
  'adv.maxPlanSteps': 'Pasos de un plan',
  'adv.maxIterations': 'Pasos ejecutados por respuesta',
  'adv.maxRevisions': 'Revisiones del plan por respuesta',
  'adv.maxToolCalls': 'Llamadas a herramientas por respuesta',
  'adv.helpersPerRun': 'Otros modelos consultados por respuesta',
  'adv.stepTimeout': 'Tiempo máximo de un paso (segundos)',
  'adv.maxTotalTokens': 'Presupuesto de tokens por respuesta',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'sin límite',
  'device.title': 'Modelos en este dispositivo',
  'device.lead':
    'Modelos que funcionan en este navegador, en este dispositivo. Cada uno se descarga una vez - de Hugging Face, y el código de los modelos de chat también de GitHub - y después funciona incluso sin conexión.',
  'device.chatNote':
    'Funciona en el chip gráfico del dispositivo (WebGPU). Más pequeño y lento que los modelos en la nube, con poca memoria de la conversación. Solo chat: sin imágenes, búsqueda web ni voz a través de él.',
  'device.checking': 'Comprobando qué puede ejecutar este dispositivo…',
  'device.noWebgpu':
    'Los modelos que necesitan el chip gráfico - los modelos de chat y Whisper large v3 turbo - no pueden funcionar en este navegador: no tiene WebGPU. Lo tienen Chrome y Edge recientes, y Safari 26. No se ha descargado nada. La voz a texto y la búsqueda por significado, abajo, funcionan sin él.',
  'device.noAdapter':
    'Los modelos que necesitan el chip gráfico - los modelos de chat y Whisper large v3 turbo - no pueden funcionar aquí: este navegador tiene WebGPU, pero ningún chip gráfico que pueda usar (quizá esté desactivado o el chip no sea compatible). No se ha descargado nada. La voz a texto y la búsqueda por significado, abajo, funcionan sin él.',
  'device.memoryUnknown':
    'Este navegador no dice cuánta memoria tiene el dispositivo, así que solo se ofrecen los modelos que necesitan como mucho {limit} de memoria gráfica.',
  'device.size': 'Descarga de {size} · necesita {memory} de memoria gráfica',
  'device.bits': 'versión de {bits} bits',
  'device.window1k': 'memoria corta: 1024 tokens',
  'device.math32': 'la versión para chips gráficos sin números de 16 bits',
  'device.noF16':
    'No en este dispositivo: su chip gráfico no tiene los números de 16 bits que necesita esta versión.',
  'device.tooBig': 'Demasiado grande para la memoria de este dispositivo.',
  'device.window': 'contexto de ~{window} tokens en este dispositivo',
  'device.windowTooSmall':
    'No para el chat: su ventana de ~{window} tokens es demasiado pequeña para las instrucciones y herramientas del asistente (necesita {need}).',
  'device.windowMemory':
    'No para el chat en este dispositivo: su memoria gráfica solo admite una ventana de ~{window} tokens para este modelo, y el asistente necesita {need}.',
  'device.unknownRow':
    'No se ofrece aquí: el navegador no dice si el dispositivo tiene memoria suficiente para él.',
  'device.showAll': 'Mostrar todos los modelos',
  'device.download': 'Descargar',
  'device.resume': 'Continuar la descarga',
  'device.downloaded': 'En el dispositivo',
  'device.partial': 'Descargado en parte',
  'device.progress': 'Descargando e iniciando: {percent} %',
  'device.stop': 'Detener la descarga',
  'device.stopped':
    'Detenido. Lo descargado se queda en el dispositivo: continuar solo descarga el resto.',
  'device.failed': 'No se pudo iniciar el modelo en este dispositivo.',
  'device.failedNetwork':
    'La descarga se cortó (la conexión o el servidor). Lo descargado se conserva: continuar solo descarga el resto.',
  'device.failedGpu':
    'El chip gráfico de este dispositivo no pudo ejecutar el modelo (poca memoria o no compatible). Prueba uno más pequeño.',
  'device.ready': '{model} está listo: responde en este dispositivo.',
  'device.kept': 'Este navegador guarda el modelo hasta que lo elimines.',
  'device.mayEvict':
    'El navegador no prometió guardarlo: si al dispositivo le falta espacio, puede eliminar el modelo; entonces vuelve a descargarlo aquí.',
  'device.continue': 'Continuar',
  'device.delete': 'Eliminar el modelo',
  'device.deleteConfirm':
    '¿Eliminar {model} de este dispositivo? Volver a descargarlo lo descarga todo de nuevo.',
  'device.consentTitle': '¿Descargar {model}?',
  'device.consentText':
    'Se descargarán unos {size} de {hosts} (los archivos del modelo y su biblioteca) y se guardarán en este dispositivo, en este navegador; con datos limitados, consume datos. Después, este modelo responde en el dispositivo: lo que le escribes no se envía a ningún sitio. La app sigue enviando lo que hayas activado: modelos de otros proveedores, tus servidores MCP, la búsqueda web. Puedes eliminar el modelo aquí cuando quieras.',
  'device.consentRuntime':
    'La aplicación también guarda su motor de chat en este dispositivo ({size}), para que el modelo siga funcionando sin conexión después de que la aplicación se actualice. Se borra con el último modelo.',
  'device.consentLicence': 'Al descargarlo aceptas la licencia del modelo:',
  'device.licenceLabel': 'Su licencia:',
  'device.nonCommercial':
    'No apto para uso comercial: su licencia solo permite investigación y evaluación.',
  'device.commercialLimited':
    'Uso comercial solo para organizaciones con menos de 10 millones de dólares de ingresos anuales (según su licencia).',
  'device.licenceOnCard': 'léela en la ficha del modelo',
  'device.consentOk': 'Descargar {size}',
  'device.remove': 'Quitar, con sus modelos',
  'device.removeConfirm':
    '¿Quitar «Chat en este dispositivo» y eliminar todos los modelos descargados en este dispositivo?',
  'mem.title': 'Memoria',
  'mem.lead':
    'La memoria propia del asistente, guardada en este dispositivo. El asistente la escribe él mismo: notas sobre lo que servirá en un chat posterior –tus proyectos, las decisiones tomadas, lo que prefieres– y lecciones sobre cómo se hacen las cosas aquí. Las notas van con cada solicitud al modelo que responde; una lección, solo cuando el asistente la elige (hasta entonces, su nombre y cuándo se aplica). Cada cambio se ve en el chat con «Deshacer», y aquí puedes corregir o eliminar cualquier cosa.',
  'mem.on': 'Recordar de un chat a otro',
  'mem.off':
    'Desactivado: el asistente no lee sus notas ni sus lecciones y no escribe otras nuevas. Lo guardado se queda hasta que lo elimines.',
  'mem.notesTitle': 'Lo que recuerda el asistente',
  'mem.notesLead':
    'Notas que tomó en tus chats: tus proyectos, decisiones, preferencias. Van al modelo con cada solicitud.',
  'mem.addOpen': 'Pedirle al asistente que recuerde algo',
  'mem.addLabel': '¿Qué debe recordar?',
  'mem.add': 'Añadir',
  'mem.addHint':
    'Una nota breve, por ejemplo «Uso el sistema métrico» o «El proyecto del jardín es para mayo». Hasta {max} caracteres.',
  'mem.count': 'Notas: {count} de {max}',
  'mem.none':
    'Aún no hay notas. El asistente escribe una cuando algo servirá en un chat posterior.',
  'mem.byYou': 'Lo dijiste tú · {date}',
  'mem.byAssistant': 'Anotado por el asistente · {date}',
  'mem.edit': 'Editar',
  'mem.editLabel': 'La nota',
  'mem.save': 'Guardar',
  'mem.lessonsTitle': 'Lo que ha aprendido',
  'mem.lessonsLead':
    'Lecciones que escribió para sí mismo: cómo se hace aquí un tipo de tarea, qué funcionó. El modelo ve el nombre de cada lección y cuándo se aplica; el asistente lee una lección cuando la elige.',
  'mem.lessonsCount': 'Lecciones: {count} de {max}',
  'mem.lessonsNone':
    'Aún no hay lecciones. El asistente escribe una cuando averigua cómo hacer algo.',
  'mem.lessonBy': 'Escrita por el asistente · {date}',
  'mem.lessonRevised': 'Reescrita, versión {revision} · {date}',
  'mem.lessonFrom': 'Fuentes: {sources}',
  'mem.lessonSaved': 'Aprendido',
  'mem.lessonUpdated': 'Lección actualizada',
  'mem.lessonForgotten': 'Lección olvidada',
  'mem.forgetAll': 'Olvidarlo todo',
  'mem.forgetAllConfirm':
    '¿Olvidar todas las notas y todas las lecciones del asistente? No se puede deshacer.',
  'mem.data':
    'Las notas y las lecciones van en la copia de seguridad como datos, igual que tus chats: no están bajo la frase de contraseña. «Borrar todo en este dispositivo» también las borra.',
  'mem.err.empty': 'Escribe primero la nota.',
  'mem.err.long': 'Una nota puede tener hasta {max} caracteres. Divídela en otras más cortas.',
  'mem.err.secret': 'Esto parece una contraseña o una clave. La memoria nunca guarda una.',
  'mem.err.card': 'Esto parece un número de tarjeta. La memoria nunca guarda uno.',
  'mem.err.duplicate': 'Esto ya se recuerda.',
  'mem.err.full': 'Las notas están llenas. Elimina una para hacer sitio.',
  'mem.err.missing': 'Esta nota ya no está en la memoria.',
  'mem.err.failed': 'No se pudo guardar. Inténtalo de nuevo.',
  'mem.err.forget': 'No se pudo eliminar. Inténtalo de nuevo.',
  'mem.err.lessonsFull': 'Las lecciones están llenas. Elimina una para hacer sitio.',
  'mem.err.lessonChanged': 'Esta lección ha cambiado desde entonces: no se deshizo nada.',
  'ks.title': 'El índice de la memoria: tus archivos y chats',
  'ks.lead':
    'El asistente puede encontrar cosas en los archivos de texto de tu espacio de trabajo (notas, Markdown, CSV, JSON, HTML), en el texto de los PDF adjuntos y en tus chats anteriores, sin que le digas dónde están. El índice en el que busca está solo en este dispositivo y no cuesta nada: al modelo que responde solo llega lo que encuentra la búsqueda, como el resto del chat. Los archivos de más de {max} MB se dejan fuera.',
  'ks.scans':
    'Un PDF escaneado no tiene texto, así que no está en esta búsqueda: el asistente lee sus páginas como imágenes en el chat donde lo adjuntaste.',
  'ks.on': 'Buscar en mis archivos y chats',
  'ks.off':
    'Desactivado: el asistente no puede buscar en tus archivos y chats, y el índice se borra de este dispositivo. Actívalo para crearlo de nuevo.',
  'ks.semTitle': 'Búsqueda por significado',
  'ks.semLead':
    'También encuentra lo que quieres decir, no solo las palabras que escribes: «la factura del fontanero» puede encontrar una nota sobre «el pago de la reparación de la tubería». Necesita un proveedor conectado que haga embeddings, o un modelo descargado en este dispositivo, y está desactivada hasta que la actives.',
  'ks.semOn': 'Búsqueda por significado',
  'ks.semNoProvider':
    'Ninguno de tus proveedores conectados hace embeddings aquí (Google, OpenAI, OpenRouter y Qwen sí). Conecta uno de ellos para activarla; la búsqueda por palabras funciona igual.',
  'ks.semModel': 'Modelo de embeddings',
  'ks.semNoModel': '{provider} no muestra ningún modelo de embeddings para esta clave.',
  'ks.semNoAuto':
    'Aquí no se elige automáticamente ningún modelo de {provider} (solo se elegiría uno de pago, hecho para muchos idiomas, con espacio para una parte larga): elige uno para activarla.',
  'ks.semUnread':
    'Ahora mismo no se pudieron leer los modelos de embeddings de {provider}: no se envía nada hasta que se lean. La búsqueda por palabras funciona igual.',
  'ks.semOffProvider':
    'La búsqueda por significado se desactivó sola: {provider}, que hacía los vectores, ya no está conectado o ya no puede hacerlos. No se envió nada a otro proveedor y los vectores se borraron. Vuelve a activarla para elegir quién los hace.',
  'ks.semOffModel':
    'La búsqueda por significado se desactivó sola: {model} ya no está en la lista de modelos de {provider}. No se envió nada a otro modelo y los vectores se borraron. Vuelve a activarla para elegir un modelo.',
  'ks.semOffUnsaved':
    'La búsqueda por significado se desactivó sola: no había ningún proveedor guardado para hacer los vectores. No se envió nada a otro proveedor y los vectores se borraron. Vuelve a activarla para elegir quién los hace.',
  'ks.semOffDevice':
    'La búsqueda por significado se desactivó sola: su modelo no está en este dispositivo - se borró, lo eliminó el navegador o este es otro dispositivo (una copia de seguridad no lo lleva). No se envió nada a ningún proveedor y los vectores se borraron. Vuelve a descargar el modelo para activarla.',
  'od.title': 'En este dispositivo',
  'pick.model': 'Modelo',
  'pick.choose': 'Elige un modelo…',
  'pick.checking': 'Comprobando…',
  'pick.downloaded': 'Descargado',
  'pick.download': 'Descargar · {size}',
  'pick.downloading': 'Descargando {percent} %',
  'pick.needsDownload': 'Hay que descargarlo · {size}',
  'pick.unavailable': 'No disponible en este dispositivo: {reason}',
  'pick.why.noWebgpu': 'sin WebGPU',
  'pick.why.noF16': 'sin shader-f16',
  'pick.why.memory': 'muy poca memoria',
  'pick.why.memoryUnknown': 'el navegador no indica su memoria',
  'pick.why.unsupported': 'este navegador no puede ejecutarlo',
  'pick.why.notChat': 'no apto para el chat',
  'pick.redownload': 'Volver a descargar · {size}',
  'pick.needsNote':
    '{model} ya no está en este dispositivo (eliminado o borrado por el navegador). No se usa ningún otro en su lugar: vuelve a descargarlo o elige otro.',
  'pick.manage': 'Gestionar descargas',
  'pick.keep': 'Mantener la elección actual',
  'pick.deviceLead':
    'Los modelos de este dispositivo son gratuitos y aquello con lo que trabajan se queda aquí. Un modelo que aún no se ha descargado muestra primero su tamaño, licencia y origen, y se elige cuando termina la descarga.',
  'od.unsupported': 'Este navegador no puede ejecutar modelos en el dispositivo.',
  'od.tooBig':
    'Este modelo es demasiado grande para este dispositivo: el navegador cerraría la pestaña mientras funciona. Elige uno más pequeño o un proveedor.',
  'od.downloading': 'Descargando: {loaded} de {total}',
  'od.stop': 'Detener',
  'od.ready': 'Descargado: {size} en este dispositivo.',
  'od.delete': 'Eliminar el modelo descargado',
  'od.stopped':
    'Detenido. Se conservan los archivos que llegaron completos: al descargar de nuevo sigue desde ahí.',
  'od.failed': 'La descarga no terminó. No se guarda nada dañado: inténtalo de nuevo.',
  'od.consentAsk': '¿Descargar {model} en este dispositivo?',
  'od.consentWhat':
    '{size} de Hugging Face (huggingface.co), guardados en este navegador de este dispositivo. Funciona aquí: tus grabaciones y el texto de tus archivos y chats no se envían a ninguna parte para ello. Lo que produce sigue su camino como todo lo que escribes: una transcripción a tu mensaje, los fragmentos que encuentra una búsqueda al modelo del chat. El entorno de ejecución ({runtime}) viene de este sitio.',
  'od.consentImages':
    '{size} de Hugging Face (huggingface.co), guardado en este navegador en este dispositivo. Funciona aquí, con el chip gráfico: las descripciones de sus imágenes no se envían a ningún sitio, y es gratis. Crea una imagen cuadrada de 384 × 384 píxeles en unos minutos. Su entorno de ejecución ({runtime}) viene de este sitio. La imagen que crea sigue como cualquier imagen: al modelo del chat, si lee imágenes.',
  'od.consentImagesCpu':
    '{size} de Hugging Face (huggingface.co), guardado en este navegador en este dispositivo. Funciona aquí, con el procesador: las descripciones de sus imágenes no se envían a ningún sitio, y es gratis. Crea una imagen cuadrada de 512 × 512 píxeles en unos minutos. Su entorno de ejecución ({runtime}) viene de este sitio. La imagen que crea sigue como cualquier imagen: al modelo del chat, si lee imágenes.',
  'od.consentImages512':
    '{size} de Hugging Face (huggingface.co), guardado en este navegador en este dispositivo. Funciona aquí, con el chip gráfico: las descripciones de sus imágenes no se envían a ningún sitio, y es gratis. Crea una imagen cuadrada de 512 × 512 píxeles en unos minutos. Su entorno de ejecución ({runtime}) viene de este sitio. La imagen que crea sigue como cualquier imagen: al modelo del chat, si lee imágenes.',
  'od.consentImages1024':
    '{size} de Hugging Face (huggingface.co), guardado en este navegador en este dispositivo. Funciona aquí, con el chip gráfico: las descripciones de sus imágenes no se envían a ningún sitio, y es gratis. Crea una imagen cuadrada de 1024 × 1024 píxeles en unos minutos. Su entorno de ejecución ({runtime}) viene de este sitio. La imagen que crea sigue como cualquier imagen: al modelo del chat, si lee imágenes.',
  'od.consentSpeech':
    '{size} de Hugging Face (huggingface.co), guardado en este navegador en este dispositivo. Funciona aquí, con el chip gráfico: su clip y el texto que lee no se envían a ningún sitio, y es gratis. Solo habla inglés. Su entorno de ejecución ({runtime}) viene de este sitio.',
  'od.consentSpeechMany':
    '{size} de Hugging Face (huggingface.co), guardado en este navegador en este dispositivo. Funciona aquí, con el chip gráfico: su clip y el texto que lee no se envían a ningún sitio, y es gratis. Su entorno de ejecución ({runtime}) viene de este sitio.',
  'od.consentReader':
    '{size} de Hugging Face (huggingface.co), guardados en este navegador de este dispositivo. Funciona aquí: el texto que lee no se envía a ninguna parte y es gratis. El entorno de ejecución ({runtime}) viene de este sitio.',
  'od.license': 'Licencia: {license}.',
  'od.imageLicence':
    '{license}: cualquier uso lícito, también comercial, pero no los usos que prohíbe su anexo A, entre ellos el uso militar, dañar a menores, el acoso, la desinformación y la discriminación.',
  'od.imageLicenceRail':
    '{license}: cualquier uso lícito, también comercial, pero no los usos que prohíbe su anexo A, entre ellos dañar a menores, el acoso, la desinformación y la discriminación.',
  'od.imageLicenceGemma':
    '{license}; su codificador de texto, Gemma 2, bajo las Condiciones de uso de Gemma: cualquier uso lícito, también comercial, pero no los usos que prohíbe su Política de uso prohibido - entre ellos dañar a menores, el acoso, la desinformación, la suplantación de identidad y el contenido sexual explícito.',
  'od.ttsLicence':
    '{license}: cualquier uso lícito, también comercial, pero no los que prohíbe su anexo A - entre ellos dañar a menores, la desinformación, el acoso, hacerse pasar por alguien sin su consentimiento y presentar su voz como no generada por una máquina.',
  'od.heavy':
    'Un modelo grande para este dispositivo: en un iPhone, o un dispositivo con poca memoria, el navegador puede cerrar la pestaña mientras funciona. Pruébalo primero con algo corto.',
  'od.download': 'Descargar ({size})',
  'od.start': 'Descargar el modelo ({size})…',
  'od.semNote':
    '{model} convierte en vectores el texto de los archivos y chats indexados en este dispositivo: para ello no se envía nada y es gratis. Lo que encuentra una búsqueda sigue yendo al modelo del chat, como con cualquier proveedor. La primera vez tarda un rato.',
  'od.semSwitchAsk':
    '¿Cambiar a {model} en este dispositivo? Todo tu índice se vuelve a convertir en vectores con él (no se envía nada, pero tarda un rato) y se eliminan los vectores hechos hasta ahora.',
  'od.semSwitch': 'Cambiar y volver a hacer',
  'od.first': 'Descarga primero el modelo para activarlo.',
  'od.sttModel': 'Modelo en este dispositivo',
  'od.sttNote':
    'Whisper convierte tu voz en texto en este dispositivo: la grabación no se envía y es gratis; después el texto va al modelo del chat como todo lo que escribes. Whisper recibe el idioma de la aplicación ({language}) y no detecta otro: para dictar en otro idioma, cambia el idioma de la aplicación ({where}) o elige un proveedor. Whisper base es más rápido; Whisper small se equivoca menos (en ruso, más o menos la mitad), pero es tres veces más grande en descarga y en trabajo.',
  'od.sttMissing': 'el modelo no está en este dispositivo (descárgalo en Ajustes → Voz)',
  'od.sttFailed':
    'el modelo de este dispositivo no pudo ejecutarse (quizá al navegador le falta memoria)',
  'od.sttTimeout': 'el modelo de este dispositivo tardó demasiado y se detuvo',
  'od.sttAbsent':
    'El reconocimiento de voz está puesto en este dispositivo, pero {model} no está aquí - se borró, lo eliminó el navegador o este es otro dispositivo. Descárgalo abajo o elige un proveedor: hasta entonces no hay reconocimiento de voz.',
  'od.offline': 'Funciona sin conexión: el modelo y su entorno de ejecución se guardan aquí.',
  'od.gpuOnly':
    '{model} solo funciona en el chip gráfico (WebGPU), y este navegador no tiene ninguno que pueda usar: aquí no se ofrece - en el procesador sería demasiado lento. Elige otro modelo.',
  'od.gpuFirst':
    'Funciona en el chip gráfico (WebGPU), con un entorno de ejecución propio ({size}) de este sitio: se descarga con el primer modelo que lo necesita y se guarda con él.',
  'od.sttGpu':
    'Whisper large v3 turbo es el que menos se equivoca de los tres; funciona en el chip gráfico (WebGPU) y es la descarga más grande ({size}).',
  'od.englishOnly': 'Solo inglés',
  'od.languages': 'Idiomas: {list}',
  'od.languagesMany': 'Unos 100 idiomas',
  'od.attribution': 'Atribución: {text}',
  'od.f16Only':
    '{model} necesita cálculo de 16 bits en el chip gráfico (shader-f16), que este no tiene: aquí no se ofrece. Elija otro modelo.',
  'od.gpuMemoryUnsure':
    '{model} necesita unos {memory} de memoria gráfica, algo que este navegador no puede comprobar antes de la descarga: en un chip gráfico más débil puede que no arranque.',
  'od.sttNoteEnglish':
    '{model} convierte tu voz en texto en este dispositivo: la grabación no se envía y es gratis; después el texto va al modelo del chat como todo lo que escribes. {model} solo entiende inglés: para otro idioma, elige otro modelo o un proveedor.',
  'od.sttNoteGiven':
    '{model} convierte tu voz en texto en este dispositivo: la grabación no se envía y es gratis; después el texto va al modelo del chat como todo lo que escribes. {model} recibe el idioma de la aplicación ({language}) y no detecta otro: para dictar en otro idioma, cambia el idioma de la aplicación ({where}) o elige un proveedor.',
  'od.sttNoteAuto':
    '{model} convierte tu voz en texto en este dispositivo: la grabación no se envía y es gratis; después el texto va al modelo del chat como todo lo que escribes. {model} detecta el idioma por sí mismo, entre los que indica su fila.',
  'od.sttMore': 'Otros modelos de voz a texto',
  'od.ttsMore': 'Modelos de voz en este dispositivo',
  'od.mayEvict':
    'El navegador puede quitarlo cuando el dispositivo se quede sin espacio - y Safari, para un sitio que no está en la pantalla de inicio, tras 7 días sin visitas. Se puede volver a descargar.',
  'od.noSpace':
    'No hay espacio suficiente: el navegador deja a este sitio {free} y el modelo necesita {size}. Libera espacio o elige un proveedor.',
  'od.deleteAskSearch':
    '¿Borrar {model} ({size}) de este dispositivo? La búsqueda por significado se desactiva y sus vectores se borran. Puedes volver a descargarlo y activarla.',
  'od.deleteAskVoice':
    '¿Borrar {model} ({size}) de este dispositivo? El reconocimiento de voz en este dispositivo se detiene hasta que lo vuelvas a descargar - ningún proveedor lo sustituye.',
  'od.deleteAskImages':
    '¿Eliminar {model} ({size}) de este dispositivo? Las imágenes en este dispositivo se detienen hasta que lo vuelva a descargar; ningún proveedor ocupa su lugar.',
  'od.deleteAskSpeech':
    '¿Eliminar {model} ({size}) de este dispositivo? Sus voces en este dispositivo dejan de leer hasta que lo vuelva a descargar; lee la voz del dispositivo.',
  'od.deleteAskReader':
    '¿Eliminar {model} ({size}) de este dispositivo? Deja de leer en voz alta hasta que lo vuelvas a descargar; en su lugar lee la voz del dispositivo.',
  'od.cloneFailed': 'su voz en este dispositivo no pudo leerlo (quizá falte memoria)',
  'od.errMissing':
    'No se pudo transcribir el mensaje de voz: el modelo no está en este dispositivo (descárgalo en Ajustes → Voz).',
  'od.errTimeout':
    'No se pudo transcribir el mensaje de voz: el modelo de este dispositivo tardó demasiado y se detuvo.',
  'od.errFailed':
    'No se pudo transcribir el mensaje de voz: el modelo de este dispositivo no pudo ejecutarse (quizá al navegador le falta memoria).',
  'ks.semSends':
    'Activada, el texto de tus archivos y chats indexados se envía a {provider} ({model}) con tu clave, unas pocas partes cada vez, y se convierte en vectores: listas de números que representan el significado. Cada búsqueda envía también su consulta. Los vectores se quedan en este dispositivo; una copia de seguridad no los incluye (se vuelven a hacer a partir del texto). Desactivarla los borra.',
  'ks.semSwitchAsk':
    '¿Cambiar a {provider} ({model})? El texto de todo tu índice se vuelve a enviar allí con tu clave, y los vectores hechos hasta ahora se borran.',
  'ks.semSwitch': 'Cambiar y volver a enviar',
  'ks.semCost':
    'Para enviar lo que tiene ahora el índice: unos {tokens} tokens, unos {cost} al precio de lista del proveedor.',
  'ks.semCostUnknown': 'Para enviar lo que tiene ahora el índice: unos {tokens} tokens.',
  'ks.semProgress': 'Partes del índice con vectores: {embedded} de {chunks}.',
  'ks.semStarting': 'Empieza cuando hay un chat abierto.',
  'ks.semBuilding': 'Haciendo vectores, unas pocas partes cada vez…',
  'ks.semWaiting':
    'Se alcanzó el límite por minuto del proveedor: se volverá a intentar en un minuto.',
  'ks.semDone': 'Listo: todo el índice se busca también por significado.',
  'ks.semPaused': 'Detenida: no se envía nada hasta que la reanudes (o vuelvas a abrir la app).',
  'ks.semFull':
    'Se alcanzó el tope de {max} vectores: el resto del índice se busca solo por palabras.',
  'ks.semFailed': 'Detenida: {reason} La búsqueda por palabras funciona como antes.',
  'ks.semFail.refused': 'el proveedor rechazó la clave.',
  'ks.semFail.quota': 'se agotó la cuota del proveedor.',
  'ks.semFail.noBalance': 'la cuenta no tiene saldo.',
  'ks.semFail.notOffered': 'este modelo no está disponible para esta clave.',
  'ks.semFail.network': 'el proveedor no respondió.',
  'ks.semFail.unusable':
    'el modelo envió vectores que no se pueden guardar (de otro tamaño que el pedido o que el de los ya guardados): elige otro modelo de embeddings.',
  'ks.semFail.failed': 'no se pudo usar la respuesta del proveedor.',
  'ks.semFail.deviceMissing': 'el modelo ya no está en este dispositivo.',
  'ks.semFail.deviceFailed':
    'el modelo de este dispositivo no pudo ejecutarse (quizá al navegador le falta memoria).',
  'ks.semQueryFailed': 'La última búsqueda no pudo usar el significado y buscó solo por palabras.',
  'ks.semSent': 'Enviado desde esta página hasta ahora: {tokens} tokens.',
  'ks.semSentAbout': 'Enviado desde esta página hasta ahora: unos {tokens} tokens.',
  'ks.semStop': 'Detener',
  'ks.semResume': 'Reanudar',
  'ks.semRetry': 'Reintentar',
  'sk.title': 'Habilidades',
  'sk.lead':
    'Una habilidad es un conjunto de instrucciones para un tipo de tarea. El asistente ve la descripción de cada habilidad y lee el resto solo cuando una tarea lo necesita.',
  'sk.dataNote':
    'Todo en una habilidad es texto. La aplicación no ejecuta nada de ella: el asistente puede leer sus archivos y solo ejecuta código en su propio entorno aislado, después de preguntarte. Una habilidad que añades es responsabilidad tuya.',
  'sk.builtin': 'Integradas',
  'sk.yours': 'Tus habilidades',
  'sk.none': 'Aún no has añadido ninguna habilidad.',
  'sk.add': 'Añadir una habilidad',
  'sk.addHint':
    'Un archivo Markdown (.md), o un archivo .zip o .skill con una o varias carpetas de habilidades (cada una con un SKILL.md).',
  'sk.use': 'Usar la habilidad {name}',
  'sk.view': 'Ver',
  'sk.delete': 'Eliminar',
  'sk.deleteConfirm': '¿Eliminar la habilidad {name} de este dispositivo?',
  'sk.files': 'Archivos: {count}',
  'sk.skipped': 'Omitidos (no son texto): {count}',
  'sk.reviewTitle': 'Añadir a tus habilidades',
  'sk.name': 'Nombre',
  'sk.description': 'Cuándo usarla',
  'sk.save': 'Añadir',
  'sk.replace': 'Reemplazar la habilidad que ya tienes con este nombre',
  'sk.err.type': 'Elige un archivo .md, .zip o .skill.',
  'sk.err.archive': 'Este archivo no es un archivo ZIP, o está dañado.',
  'sk.err.big':
    'El archivo comprimido es demasiado grande: demasiados archivos, demasiados bytes, o se descomprime en mucho más que su tamaño.',
  'sk.err.entry':
    'El archivo comprimido tiene una entrada que no se puede usar: una ruta fuera del archivo, un enlace o el mismo nombre dos veces.',
  'sk.err.encrypted':
    'El archivo comprimido está protegido con contraseña. Quítala e inténtalo de nuevo.',
  'sk.err.method':
    'El archivo usa una compresión que esta aplicación no sabe leer. Guárdalo como ZIP estándar.',
  'sk.err.noSkill': 'No se encontró ningún SKILL.md en el archivo comprimido.',
  'sk.err.frontmatter':
    'SKILL.md debe ser texto que empiece con un nombre y una descripción entre líneas ---.',
  'sk.err.name':
    'Un nombre son letras latinas minúsculas, dígitos y guiones sueltos, hasta 64 caracteres.',
  'sk.err.description': 'Hace falta una descripción, de hasta 1024 caracteres.',
  'sk.err.size': 'La habilidad es demasiado grande.',
  'sk.err.builtin': 'Una habilidad integrada tiene este nombre. Elige otro.',
  'sk.err.limit': 'La aplicación no guarda más habilidades. Elimina una primero.',
  'mcp.title': 'Servidores MCP',
  'mcp.lead':
    'Conecta tus propios servidores de herramientas (Model Context Protocol, por HTTP). El asistente podrá llamar a sus herramientas, y lo que envía va a ese servidor. Un servidor que añades es responsabilidad tuya.',
  'mcp.empty': 'Aún no hay servidores.',
  'mcp.add': 'Añadir un servidor',
  'mcp.url': 'Dirección',
  'mcp.name': 'Nombre (opcional)',
  'mcp.auth': 'Autorización',
  'mcp.authNone': 'Ninguna',
  'mcp.authHeaders': 'Cabeceras',
  'mcp.authOauth': 'Iniciar sesión (OAuth)',
  'mcp.headerName': 'Nombre de la cabecera',
  'mcp.headerValue': 'Valor',
  'mcp.headerAdd': 'Añadir una cabecera',
  'mcp.headersNote':
    'Los valores se cifran y se guardan en este dispositivo, como tus claves. Solo se envían a este servidor.',
  'mcp.oauthNote':
    'Irás a la página de inicio de sesión del servidor y volverás aquí. La sesión se guarda cifrada en este dispositivo.',
  'mcp.connecting': 'Conectando…',
  'mcp.needsAuth': 'Hace falta iniciar sesión',
  'mcp.notConnected': 'Sin conexión',
  'mcp.use': 'Usar el servidor {name}',
  'mcp.reconnect': 'Conectar de nuevo',
  'mcp.refresh': 'Actualizar herramientas',
  'mcp.refreshHint':
    'Vuelve a leer las herramientas, habilidades y apps del servidor por la misma conexión: sin volver a iniciar sesión, y un chat que está respondiendo conserva sus herramientas hasta que termina. Si el servidor no puede volver a listarlas, se conecta de nuevo: sus herramientas desaparecen un momento y una llamada hecha entonces puede fallar.',
  'mcp.remove': 'Quitar',
  'mcp.removeConfirm': '¿Quitar {name} de este dispositivo, con sus cabeceras y su sesión?',
  'mcp.signIn': 'Iniciar sesión',
  'mcp.signOut': 'Cerrar sesión',
  'mcp.tools': 'Herramientas: {count}',
  'mcp.readOnly': 'solo lectura',
  'mcp.toolsNote':
    'Cada herramienta sigue el modo de permisos del chat (ahora: {mode}) salvo que le des un permiso propio. Las llamadas de su app siguen el mismo modo. «Preguntar siempre» pregunta cada vez, incluso en Auto, también para las apps. Bloqueada: no se le ofrece al asistente y se rechazan las llamadas de su app. Un cambio se aplica desde el siguiente mensaje.',
  'mcp.tool.appOnly': 'solo para la app',
  'mcp.tool.destructive': 'puede borrar datos',
  'mcp.tool.hasApp': 'tiene una interfaz',
  'mcp.tool.appOff': 'Su interfaz no se muestra: las apps están desactivadas para este servidor.',
  'mcp.perm.for': 'Permiso para {name}',
  'mcp.perm.mode': 'Según el modo',
  'mcp.perm.allow': 'Permitir siempre',
  'mcp.perm.ask': 'Preguntar siempre',
  'mcp.perm.deny': 'Bloquear',
  'mcp.perm.warn':
    'Esta herramienta puede borrar o cambiar datos en el servidor. Con «Permitir siempre» se ejecuta sin preguntar, en cualquier modo.',
  'mcp.perm.warnConfirm': 'Permitir de todos modos',
  'mcp.perm.badName':
    'No se puede guardar un permiso para el nombre de esta herramienta (es demasiado largo o tiene caracteres que no se pueden guardar), así que sigue el modo.',
  'mcp.perm.full':
    'Este servidor ya tiene {max} permisos propios. Primero vuelve uno a «Según el modo».',
  'mcp.perm.notListed':
    'El servidor no lista esta herramienta ahora. Actualiza sus herramientas y vuelve a intentarlo.',
  'mcp.perm.shared':
    'Otra herramienta de este servidor tiene el mismo nombre para el asistente: a las dos se aplica el más estricto de sus dos permisos.',
  'mcp.perm.kept':
    'Herramientas que el servidor no lista ahora y que conservan un permiso: {count}. Su «Preguntar siempre» y «Bloquear» vuelven a valer si las lista; un «Permitir siempre» se va con su herramienta.',
  'mcp.perm.forget': 'Olvidarlos',
  'mcp.perm.custom': 'Personalizado',
  'mcp.perm.forGroup': 'Permiso para cada herramienta de «{group}»',
  'mcp.perm.forAll': 'Permiso para cada herramienta del servidor {name}',
  'mcp.perm.warnMany':
    'Herramientas de aquí que pueden borrar o cambiar datos en el servidor: {count}. Con «Permitir siempre» se ejecutan sin preguntar, en cualquier modo.',
  'mcp.perm.batchFull':
    'Un servidor guarda como máximo {max} permisos propios, y esto daría {count}. No se ha cambiado nada: elige para un grupo más pequeño o vuelve primero algunas herramientas a «Según el modo».',
  'mcp.perm.batchNotListed':
    'El servidor no lista ahora algunas de estas herramientas. No se ha cambiado nada: actualiza sus herramientas y vuelve a intentarlo.',
  'mcp.perm.batchBadName':
    'No se puede guardar un permiso para los nombres de algunas de estas herramientas. No se ha cambiado nada.',
  'mcp.groupsNote':
    'Cada herramienta está en un solo grupo, el primero que le corresponde: «Solo para la app», «Cambian o borran datos» (con interfaz o sin ella), «Interactivas», «Solo lectura». Por eso «Permitir siempre» en «Interactivas» o «Solo lectura» nunca cubre una herramienta que escribe. El permiso de un grupo se pone en cada una de sus herramientas; una herramienta cambiada por separado deja el grupo en «Personalizado», y una que el servidor añada después empieza «Según el modo».',
  'mcp.group.all': 'Todas las herramientas',
  'mcp.group.app': 'Solo para la app',
  'mcp.group.write': 'Cambian o borran datos',
  'mcp.group.interactive': 'Interactivas',
  'mcp.group.read': 'Solo lectura',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Herramientas de este grupo',
  'mcp.group.shown': 'Coinciden: {shown} de {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Buscar una herramienta por nombre',
  'mcp.filterNote':
    'El filtro solo acorta la lista: el permiso de un grupo, y «Todas las herramientas», se siguen poniendo en cada herramienta del grupo o del servidor, se muestre o no.',
  'mcp.now.assistant': 'Ahora, para el asistente: {what}',
  'mcp.now.app': 'Ahora, para su app: {what}',
  'mcp.effect.runs': 'se ejecuta sin preguntar',
  'mcp.effect.asks': 'te pregunta antes',
  'mcp.effect.blocked': 'bloqueada',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Preguntar',
  'mcp.mode.askAll': 'Preguntar siempre',
  'mcp.mode.readOnly': 'Solo lectura',
  'mcp.skills': 'Habilidades de este servidor',
  'mcp.skillsFor': 'Habilidades del servidor {name}',
  'mcp.skillsNote':
    'Experimental. Las habilidades del servidor se ofrecen al asistente, y se te pregunta en el chat antes de que el texto de una le llegue. Al activarlo se vuelve a conectar, con el protocolo más reciente (2026-07-28) si el servidor lo tiene.',
  'mcp.apps': 'Apps de este servidor',
  'mcp.appsFor': 'Apps del servidor {name}',
  'mcp.appsNote':
    'La interfaz propia de una herramienta, mostrada en el chat en un marco aislado en otro sitio (agent-demo-apps.dudko.workers.dev): no puede leer este chat, tus claves ni tus archivos. Sus herramientas siguen el permiso que elegiste para las herramientas: en Auto se ejecutan sin preguntar, en Preguntar un cambio espera tu respuesta y en Solo lectura se rechaza. Un permiso que le des a una herramienta en la lista de abajo va antes que el modo. Desactivado por defecto.',
  'mcp.questionsNote':
    'Durante una llamada a una herramienta, un servidor puede pedirte que rellenes un formulario. Tu respuesta va solo a ese servidor: nunca al asistente, y no se guarda.',
  'mcp.err.url':
    'Escribe una dirección web como https://example.com/mcp, sin nombre de usuario ni contraseña en ella.',
  'mcp.err.insecure':
    'Solo se pueden usar direcciones https:// (http:// funciona solo para localhost).',
  'mcp.err.duplicate': 'Este servidor ya está en la lista.',
  'mcp.err.header':
    'Cada cabecera necesita un nombre y un valor en una sola línea. Algunos nombres los pone el navegador y no se pueden usar.',
  'mcp.err.limit': 'La aplicación no guarda más servidores. Quita uno primero.',
  'mcp.err.noAnswer':
    'El servidor no responde. No se puede alcanzar, o no permite solicitudes desde {origin} (su configuración CORS debe permitir esta dirección).',
  'mcp.err.corsHeaders':
    'Algunas solicitudes quedaron sin respuesta. El servidor, o su servidor de inicio de sesión, debe permitir {origin} y las cabeceras de las solicitudes en su configuración CORS.',
  'mcp.err.elsewhere': 'El servidor dirigió la aplicación a otra dirección ({host}). No se sigue.',
  'mcp.err.unauthorized':
    'El servidor rechazó la solicitud ({status}). Revisa las cabeceras, o elige iniciar sesión.',
  'mcp.err.status': 'El servidor respondió con un error ({status}).',
  'mcp.err.timeout': 'El servidor no respondió a tiempo.',
  'mcp.err.failed': 'No se pudo conectar: esto no responde como un servidor MCP.',
  'mcp.err.notSaved':
    'El navegador no lo ha guardado: su almacenamiento para este sitio está lleno o no está disponible. No se ha cambiado nada.',
  'mcp.err.oauth': 'El inicio de sesión no se completó. Inténtalo de nuevo.',
  'pwa.install': 'Instalar la aplicación',
  'pwa.installShort': 'Instalar',
  'pwa.iosHint': 'Para instalarla, toca Compartir y luego «Añadir a pantalla de inicio».',
  'pwa.installed': 'La aplicación está instalada en este dispositivo.',
  'pwa.updateReady': 'Hay una nueva versión de la aplicación lista.',
  'pwa.reload': 'Recargar',
  'tabs.wiped':
    'Se borró todo lo de este dispositivo en otra pestaña de la aplicación, así que esta ha vuelto a empezar.',
  'tabs.restored':
    'Se restauró una copia de seguridad en otra pestaña de la aplicación, así que esta ha vuelto a empezar con ella.',
  'outdated.data':
    'Tus datos siguen aquí, en este dispositivo. Una versión más reciente de la aplicación se ha hecho cargo de ellos y esta página antigua no puede leerlos. Recarga para obtener la versión nueva.',
  'outdated.still':
    'Sigue siendo la versión antigua. Cierra las demás pestañas y ventanas de la aplicación, comprueba que tienes conexión y recarga.',
  'app.crashed': 'Algo salió mal en esta pantalla.',
  'app.resetChat': 'Restablecer este chat',
  'pwa.offline':
    'No tienes conexión. La aplicación se abre sin red, pero las respuestas necesitan conexión con el proveedor.',
  'dec.title': 'Decisiones',
  'dec.lead':
    'Un modelo pequeño y rápido responde las preguntas cerradas del agente - si un mensaje necesita un plan, si el trabajo está hecho - y las deja al modelo del chat cuando no está seguro.',
  'dec.off': 'Desactivado',
  'dec.sends':
    'Cada pregunta - tu mensaje, el plan, los resultados hasta ahora - va a {provider} con tu clave.',
  'dec.sendsServer':
    'Cada pregunta va a tu servidor {provider}, que debe devolver las probabilidades de los tokens (logprobs); uno que no lo hace no se usa.',
  'dec.sendsDevice':
    'Se responde en este dispositivo: no se envía nada. Un clasificador pequeño - responde solo cuando está seguro.',
  'od.consentDecisions':
    '{size} de Hugging Face (huggingface.co), guardados en este navegador de este dispositivo. Funciona aquí: lo que lee no se envía a ninguna parte para ello. Responde las preguntas cerradas del agente solo cuando está seguro, y deja el resto al modelo del chat. Su entorno de ejecución ({runtime}) viene de este sitio.',
  'od.deleteAskDecisions':
    '¿Eliminar {model} ({size}) de este dispositivo? Las decisiones en este dispositivo se detienen hasta que lo vuelvas a descargar.',
  'self.chatModel': 'Modelo del chat',
  'self.roleModel': 'Modelo: {role}',
  'self.skill': 'Habilidad: {name}',
  'self.connectMcp': 'Conectar un servidor MCP',
  'self.connectMcpText':
    'Añade un servidor por su dirección. La clave o el inicio de sesión los escribes tú, en la app.',
  'self.connectMcpNote': 'Conecta solo un servidor de confianza: lo que responde llega al modelo.',
  'self.serverOff': 'Desactivar un servidor MCP',
  'self.serverOffText':
    'El servidor sigue en la lista; el asistente deja de recibir sus herramientas.',
  'self.server': 'Servidor',
  'self.connectProvider': 'Abrir el formulario para conectar un proveedor',
  'self.connectProviderText': 'La clave la escribes tú ahí; el asistente nunca la ve.',
  'self.provider': 'Proveedor',
  'self.openSettings': 'Abrir una página de Ajustes',
  'self.openSettingsText': 'Muestra la página; por sí sola no cambia nada.',
  'self.page': 'Página',
  'self.toolsWhere':
    'Ves cada cambio antes de que se haga. Se configura en la pestaña «Servidores MCP», en «Ajustes de la aplicación».',
}

export default es
