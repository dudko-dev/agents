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
  'prov.local':
    'Tu propio servidor: Ollama, LM Studio, llama.cpp, vLLM. Normalmente sin clave; si está en este ordenador, nada sale del ordenador.',
  'prov.localName': 'Servidor local',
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
  'key.apiKeyOptional': 'Clave de API (opcional)',
  'key.apiKeyOptionalHint': 'Solo si el servidor la pide. Se envía solo a esta dirección.',
  'key.window': 'Ventana de contexto (tokens)',
  'key.windowHint':
    'Indica la ventana con la que se inició el servidor (la ayuda de abajo explica cómo). Vacío: lo que indique el servidor; si no, 4096.',
  'key.tools': 'Llamadas a herramientas',
  'key.toolsHint': 'Si dudas, deja la primera: funciona con cualquier modelo.',
  'key.images': 'Imágenes',
  'region.international': 'Internacional',
  'region.singapore': 'Internacional (Singapur)',
  'region.china': 'China',
  'region.beijing': 'China (Pekín)',
  'opt.toolsPrompted': 'Mediante instrucciones (cualquier modelo)',
  'opt.toolsNative': 'Llamada a funciones nativa',
  'opt.imagesNo': 'Los modelos solo leen texto',
  'opt.imagesYes': 'Los modelos también leen imágenes',
  'local.note':
    'Para comprobar la dirección, la aplicación pide al servidor su lista de modelos. Después, la dirección y la clave se guardan cifradas en este navegador.',
  'local.test': 'Probar la conexión',
  'local.testing': 'Probando…',
  'local.testOk': 'El servidor en {url} responde. Modelos: {count} - {models}',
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
    'El proveedor no ha aceptado la clave (401). Comprueba que la has copiado entera.',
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
  'err.localWindow': 'La ventana de contexto es un número de tokens, desde 2048.',
  'err.localNoModels':
    'El servidor responde, pero no tiene ningún modelo de chat. Descarga o carga uno primero (por ejemplo, ollama pull llama3.2).',
  'err.localRun':
    'Tu servidor local no respondió. Comprueba que siga en marcha y acepte esta página (Ajustes → Proveedores → Servidor local).',
  'err.run':
    'No se pudo terminar la respuesta. Vuelve a intentarlo; si sigue pasando, revisa el proveedor y sus modelos en los ajustes.',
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
  'chat.emptyLead':
    'Pregunta en cualquier idioma. Para respuestas exactas, como sumas, fechas u ordenar una lista, puedo ejecutar un pequeño programa.',
  'chat.try1': '¿Cuántos días faltan para que acabe el año?',
  'chat.try2': 'Ordena esta lista y quita los repetidos: pera, manzana, higo, manzana, kiwi, pera',
  'chat.try3': 'Ayúdame a escribir una respuesta amable para rechazar una invitación',
  'chat.settings': 'Ajustes',
  'chat.provider': 'Proveedor',
  'chat.auto': 'Automático',
  'chat.autoAcross': 'Automático entre proveedores',
  'chat.autoAcrossShort': 'Automático · todos',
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
  'img.off': 'Desactivado',
  'img.model': 'Modelo de imágenes',
  'img.auto': 'Automático: {model}',
  'img.none':
    'Ninguno de los proveedores conectados puede crear imágenes aquí. Google AI, OpenAI y OpenRouter sí pueden.',
  'img.noModel': 'Esta clave de {provider} no tiene ningún modelo de imágenes.',
  'img.pictures': 'Cuando pido una imagen',
  'img.picturesAsk': 'Preguntarme',
  'img.picturesGenerate': 'Generar siempre',
  'img.picturesDraw': 'Dibujar siempre',
  'img.picturesNote':
    '«Preguntarme»: una vez por chat, el asistente pregunta si generar una imagen (usa la cuota de imágenes de esta clave) o dibujarla en SVG.',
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
    'Ninguno de sus proveedores convierte aquí la voz en texto (Google, OpenAI y OpenRouter sí).',
  'voice.sttModel': 'Modelo de voz a texto',
  'voice.sttSends':
    'Una grabación va a {provider} con su clave, solo cuando usa el micrófono. No se guarda en este dispositivo salvo que la envíe como mensaje de voz.',
  'voice.sttCostOpenai':
    'OpenAI cobra por minuto de audio: unos $0.003 (gpt-4o-mini-transcribe) a $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google cobra el audio como tokens de entrada del modelo (unos 25 por segundo); una clave gratuita tiene un límite diario.',
  'voice.sttCostOpenrouter':
    'En este dispositivo la grabación se convierte en un archivo WAV; OpenRouter la pasa al proveedor del modelo elegido, al que se le pide que escriba solo lo que se dijo. Se factura como entrada de audio de ese modelo, a los precios que OpenRouter indica para él.',
  'voice.dictation': 'Dictado: el micrófono del cuadro de mensaje',
  'voice.engine': 'Lo reconoce',
  'voice.engineProvider': '{provider}, con su clave',
  'voice.engineBrowser': 'El servicio de voz del propio navegador',
  'voice.engineBrowserNote':
    'Con el servicio del navegador su voz va al fabricante del navegador —Google en Chrome, Apple en Safari—, no a un proveedor que haya conectado.',
  'voice.messages': 'Mensajes de voz',
  'voice.messagesNote':
    '{provider} convierte un mensaje de voz en texto antes de que el asistente lo lea; la grabación se guarda con sus archivos.',
  'voice.readTitle': 'Lectura en voz alta',
  'voice.read': 'Un botón Escuchar en cada respuesta',
  'voice.readBy': 'Lo lee',
  'voice.readDevice': 'Las voces de este dispositivo (gratis)',
  'voice.readDeviceNote':
    'La mayoría de las voces del navegador están en este dispositivo y funcionan sin conexión; una en línea (marcada) envía el texto al fabricante del navegador.',
  'voice.online': 'en línea',
  'voice.readProvider': 'Una voz de {provider}',
  'voice.readSends':
    'El texto de la respuesta va a {provider} con su clave cada vez que pulsa Escuchar.',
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
  'voice.readFailed': 'La lectura en voz alta no funcionó: {reason}',
  'voice.notTranscript':
    'El modelo no respondió con una transcripción de lo que se dijo: elige otro modelo de voz a texto en Ajustes → Voz.',
  'voice.unreadable': 'Este navegador no pudo leer la grabación.',
  'voice.tooLong': 'La grabación dura más de 5 minutos.',
  'set.title': 'Ajustes',
  'set.back': 'Volver al chat',
  'set.closeConfirm': '¿Cerrar sin guardar? Lo que has escrito en el formulario se perderá.',
  'set.language': 'Idioma',
  'set.languageAuto': 'Automático: {language}',
  'set.providers': 'Proveedores',
  'set.operator': 'Responde en el chat',
  'set.useForChat': 'Usar en el chat',
  'set.connected': 'Conectado',
  'set.connect': 'Conectar',
  'set.recheck': 'Comprobar la clave',
  'set.keyOk': 'La clave funciona.',
  'set.remove': 'Quitar la clave',
  'set.removeConfirm': '¿Quitar la clave de {provider} de este dispositivo?',
  'set.models': 'Modelos',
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
  'bk.part.models': 'Modelos elegidos: {count}',
  'bk.part.skills': 'Habilidades: {count}',
  'bk.part.mcp': 'Servidores MCP: {count}',
  'bk.part.memory': 'Notas: {count}',
  'bk.part.lessons': 'Lecciones: {count}',
  'bk.part.bad': 'Esta parte no ha superado las comprobaciones y se deja fuera.',
  'bk.replaceSkills': 'Reemplazar mis habilidades con el mismo nombre: {names}',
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
  'common.cancel': 'Cancelar',
  'device.title': 'Modelos en este dispositivo',
  'device.lead':
    'Chatea con un modelo que funciona en este navegador, en el chip gráfico del dispositivo (WebGPU): descárgalo una vez de Hugging Face y GitHub y funciona incluso sin conexión. Más pequeño y lento que los modelos en la nube, con poca memoria de la conversación. Solo chat: sin imágenes, búsqueda web ni voz a través de él.',
  'device.checking': 'Comprobando qué puede ejecutar este dispositivo…',
  'device.noWebgpu':
    'Este navegador no puede ejecutar un modelo en este dispositivo: no tiene WebGPU. Lo tienen las versiones recientes de Chrome y Edge, y Safari 26. No se descargó nada.',
  'device.noAdapter':
    'Este navegador tiene WebGPU, pero ningún chip gráfico que pueda usar para un modelo (puede estar desactivado o el chip no es compatible). No se descargó nada.',
  'device.memoryUnknown':
    'Este navegador no dice cuánta memoria tiene el dispositivo, así que solo se ofrecen los modelos que necesitan como mucho {limit} de memoria gráfica.',
  'device.size': 'Descarga de {size} · necesita {memory} de memoria gráfica',
  'device.bits': 'versión de {bits} bits',
  'device.window1k': 'memoria corta: 1024 tokens',
  'device.math32': 'la versión para chips gráficos sin números de 16 bits',
  'device.noF16':
    'No en este dispositivo: su chip gráfico no tiene los números de 16 bits que necesita esta versión.',
  'device.tooBig': 'Demasiado grande para la memoria de este dispositivo.',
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
  'od.license': 'Licencia: {license}.',
  'od.heavy':
    'Un modelo grande para este dispositivo: en un iPhone, o un dispositivo con poca memoria, el navegador puede cerrar la pestaña mientras funciona. Pruébalo primero con algo corto.',
  'od.download': 'Descargar ({size})',
  'od.start': 'Descargar el modelo ({size})…',
  'od.semNote':
    '{model} convierte en vectores el texto de los archivos y chats indexados en este dispositivo: para ello no se envía nada y es gratis. Lo que encuentra una búsqueda sigue yendo al modelo del chat, como con cualquier proveedor. La primera vez tarda un rato.',
  'od.first': 'Descarga primero el modelo para activarlo.',
  'od.sttModel': 'Modelo en este dispositivo',
  'od.sttNote':
    'Whisper convierte tu voz en texto en este dispositivo: la grabación no se envía y es gratis; después el texto va al modelo del chat como todo lo que escribes. Whisper recibe el idioma de la aplicación ({language}) y no detecta otro: para dictar en otro idioma, cambia el idioma de la aplicación ({where}) o elige un proveedor. Whisper base es más rápido; Whisper small se equivoca menos (en ruso, más o menos la mitad), pero es tres veces más grande en descarga y en trabajo.',
  'od.messagesNote':
    'Un mensaje de voz se guarda como archivo de tu espacio de trabajo y se transcribe en este dispositivo antes de que el asistente planifique su respuesta: la grabación se queda aquí, su texto va al modelo del chat.',
  'od.sttMissing': 'el modelo no está en este dispositivo (descárgalo en Ajustes → Voz)',
  'od.sttFailed':
    'el modelo de este dispositivo no pudo ejecutarse (quizá al navegador le falta memoria)',
  'od.sttTimeout': 'el modelo de este dispositivo tardó demasiado y se detuvo',
  'od.sttAbsent':
    'El reconocimiento de voz está puesto en este dispositivo, pero {model} no está aquí - se borró, lo eliminó el navegador o este es otro dispositivo. Descárgalo abajo o elige un proveedor: hasta entonces no hay reconocimiento de voz.',
  'od.offline': 'Funciona sin conexión: el modelo y su entorno de ejecución se guardan aquí.',
  'od.mayEvict':
    'El navegador puede quitarlo cuando el dispositivo se quede sin espacio - y Safari, para un sitio que no está en la pantalla de inicio, tras 7 días sin visitas. Se puede volver a descargar.',
  'od.noSpace':
    'No hay espacio suficiente: el navegador deja a este sitio {free} y el modelo necesita {size}. Libera espacio o elige un proveedor.',
  'od.deleteAskSearch':
    '¿Borrar {model} ({size}) de este dispositivo? La búsqueda por significado se desactiva y sus vectores se borran. Puedes volver a descargarlo y activarla.',
  'od.deleteAskVoice':
    '¿Borrar {model} ({size}) de este dispositivo? El reconocimiento de voz en este dispositivo se detiene hasta que lo vuelvas a descargar - ningún proveedor lo sustituye.',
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
  'app.crashed': 'Algo salió mal en esta pantalla.',
  'app.resetChat': 'Restablecer este chat',
  'pwa.offline':
    'No tienes conexión. La aplicación se abre sin red, pero las respuestas necesitan conexión con el proveedor.',
  'awr.status.idle': 'Inactivo',
  'awr.status.initializing': 'Preparando…',
  'awr.status.ready': 'Listo',
  'awr.status.running': 'Trabajando…',
  'awr.status.error': 'No se ha podido iniciar',
  'awr.history': 'Chats',
  'awr.newChat': 'Nuevo chat',
  'awr.totalUsage': 'Tokens usados en esta conversación, por tipo',
  'awr.showHistory': 'Mostrar chats',
  'awr.close': 'Cerrar',
  'awr.steps': { one: '{count} paso', many: '{count} de pasos', other: '{count} pasos' },
  'awr.toolCalls': {
    one: '{count} llamada a herramientas',
    many: '{count} de llamadas a herramientas',
    other: '{count} llamadas a herramientas',
  },
  'awr.answerThoughts': 'Razonamiento sobre la respuesta',
  'awr.answerStopped': 'Detenido.',
  'awr.stepThoughts': 'Razonamiento',
  'awr.usageTitle': 'Tokens usados en esta respuesta, por tipo',
  'awr.planned': 'Plan',
  'awr.replanned': 'Plan modificado: {reason}',
  'awr.placeholder': 'Escribe al asistente…  ( / para comandos )',
  'awr.placeholderBusy': 'Dile algo al asistente mientras trabaja…',
  'awr.message': 'Mensaje',
  'awr.commands': 'Comandos',
  'awr.commandsTitle': 'Comandos ( / )',
  'awr.send': 'Enviar',
  'awr.steer': 'Enviar al asistente',
  'awr.stop': 'Detener',
  'awr.dismiss': 'Cerrar',
  'awr.elicitTitle': 'Una pregunta de un servidor MCP',
  'awr.elicitLead': 'El servidor MCP «{server}» te pide una respuesta',
  'awr.elicitDuring': 'durante',
  'awr.elicitFrom': 'Del servidor «{server}»',
  'awr.elicitRequired': 'obligatorio',
  'awr.elicitChoose': 'Elige…',
  'awr.elicitSubmit': 'Enviar',
  'awr.elicitDecline': 'Rechazar',
  'awr.elicitErr.required': '{field} es obligatorio.',
  'awr.elicitErr.tooShort': '{field} debe tener al menos {limit} caracteres.',
  'awr.elicitErr.tooLong': '{field} debe tener como máximo {limit} caracteres.',
  'awr.elicitErr.email': '{field} debe ser una dirección de correo.',
  'awr.elicitErr.uri': '{field} debe ser una dirección completa, como https://example.com.',
  'awr.elicitErr.date': '{field} debe ser una fecha.',
  'awr.elicitErr.dateTime': '{field} debe ser una fecha y una hora.',
  'awr.elicitErr.notNumber': '{field} debe ser un número.',
  'awr.elicitErr.notInteger': '{field} debe ser un número entero.',
  'awr.elicitErr.belowMinimum': '{field} debe ser {limit} o más.',
  'awr.elicitErr.aboveMaximum': '{field} debe ser {limit} o menos.',
  'awr.elicitErr.notAnOption': '{field} debe ser una de las opciones.',
  'awr.elicitErr.tooFew': '{field}: elige al menos {limit}.',
  'awr.elicitErr.tooMany': '{field}: elige como máximo {limit}.',
  'awr.elicitFix': 'Campos por corregir: {count}',
  'awr.elicitExpiresIn': 'Se cancela automáticamente en {time}',
  'awr.elicitExpires': 'Se cancela automáticamente si nadie responde',
  'awr.elicitAutomatic':
    'Una pregunta del servidor MCP «{server}» se respondió automáticamente y la llamada a su herramienta no terminó: {reason}.',
  'awr.elicitReason.timeout': 'nadie respondió a tiempo',
  'awr.elicitReason.stopped': 'la ejecución se detuvo',
  'awr.elicitReason.caps': 'ya se habían hecho demasiadas preguntas',
  'awr.elicitReason.cannotShow': 'la pregunta no se puede mostrar aquí',
  'awr.elicitReason.subagent': 'un ayudante no puede preguntarte',
  'awr.elicitReason.invalidAnswer': 'la respuesta no se ajustaba al formulario y no se envió',
  'awr.skillLead': 'El servidor «{server}» ofrece la habilidad «{skill}»',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · más archivos: {count}',
  'awr.skillByUri': 'No está en la lista del servidor: el asistente la pidió por su dirección.',
  'awr.skillNested':
    'Está dentro de la habilidad «{enclosing}»: permitir aquella no permitió esta.',
  'awr.skillPreview': 'Mostrar lo que leería el asistente',
  'awr.skillFiles': 'Sus archivos se leen como texto y nunca se ejecutan: {paths}',
  'awr.skillFilesMore':
    'Sus archivos se leen como texto y nunca se ejecutan: {paths} y {count} más',
  'awr.skillNote':
    'Instrucciones escritas por el servidor «{server}», no por ti. Solo llegan al asistente si lo permites, y se te vuelve a preguntar si el servidor las cambia. No pueden cambiar las reglas ni los permisos del asistente.',
  'awr.skillAlways': 'Siempre para este servidor',
  'awr.skillDeclined': 'la persona rechazó la habilidad',
  'awr.appFrom': 'App del servidor «{server}»',
  'awr.appSandboxed': 'aislada',
  'awr.appSandboxedOrigin': 'aislada en su propio origen',
  'awr.appSandboxOrigin':
    'Se ejecuta en su propio origen, {origin}: su almacenamiento es suyo, nunca de esta página.',
  'awr.appSandboxFallback':
    'No está en un origen propio ({reason}), así que no puede ejecutarse en esta app.',
  'awr.appReason.config': 'la dirección del entorno aislado no se puede usar',
  'awr.appReason.origins': 'declara demasiados orígenes',
  'awr.appReason.noAnswer': 'la página del entorno aislado no respondió',
  'awr.appSandboxBroken':
    'La app recargó su marco, así que se detuvo. Recárgala para empezar de nuevo.',
  'awr.appWaiting': 'te espera',
  'awr.appWaitingFocus': 'Ir a lo que espera la app',
  'awr.appPromptsLabel': 'Lo que espera la app del servidor «{server}»',
  'awr.appTag': 'app',
  'awr.appsCount': 'Apps: {count}',
  'awr.appLoading': 'Cargando la app…',
  'awr.appFailed': 'No se pudo mostrar la app: {reason}',
  'awr.appUnavailable':
    'El servidor «{server}» no está conectado, así que su app no se puede mostrar.',
  'awr.appHidden': 'oculta',
  'awr.appShow': 'Mostrar',
  'awr.appMenu': 'Menú de la app',
  'awr.appReload': 'Recargar la app',
  'awr.appOpenPanel': 'Abrir en el panel',
  'awr.appTaller': 'Más alta que el chat: esta app se desplaza dentro de su marco.',
  'awr.appHide': 'Ocultar la app',
  'awr.appServedBy':
    'La sirve {server} como {uri}. No puede leer este chat, tus claves ni tus archivos.',
  'awr.appInPanel': 'abierta en el panel',
  'awr.appBringBack': 'Traer de vuelta',
  'awr.appClosePanel': 'Cerrar el panel',
  'awr.appPanelNote':
    'Contenido del servidor «{server}». No puede leer este chat, tus claves ni tus archivos.',
  'awr.appFrameName': 'App del servidor {server}',
  'awr.appRan': 'La app ejecutó {names}',
  'awr.appRefused': 'rechazado',
  'awr.approvalLeadApp': 'La app «{server}» quiere ejecutar',
  'awr.approvalFromAppRead':
    'Lo pide la app, no el asistente. Esta herramienta solo lee datos en el servidor «{server}».',
  'awr.approvalFromAppWrite':
    'Lo pide la app, no el asistente. Esta herramienta cambia datos en el servidor «{server}».',
  'awr.appLinkLead': 'La app «{server}» quiere abrir un enlace. ¿Abrirlo?',
  'awr.appLinkNote':
    'Se abre en una pestaña nueva, fuera de este chat. Revisa el nombre del sitio antes de seguir.',
  'awr.appLinkOpen': 'Abrir',
  'awr.appMessageLead': 'La app «{server}» quiere poner un mensaje en tu cuadro de mensaje',
  'awr.appMessageNote':
    'No se envía nada hasta que lo envíes tú, y puedes cambiarlo antes. Es el texto de la app, no el tuyo.',
  'awr.appMessageAccept': 'Poner en el cuadro de mensaje',
  'awr.appMessageDiscard': 'Descartar',
  'awr.model': 'Modelo',
  'awr.toolConsent': 'Permiso para herramientas',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'No preguntar nunca: se ejecuta cualquier herramienta, del asistente y de una app; una regla puesta a una herramienta sigue valiendo',
  'awr.mode.askWrites': 'Preguntar',
  'awr.mode.askWritesHint':
    'Las herramientas de solo lectura, al momento; preguntar antes de todo lo que ejecute código o cambie datos',
  'awr.mode.askAll': 'Preguntar siempre',
  'awr.mode.askAllHint': 'Preguntar antes de cada llamada a una herramienta',
  'awr.mode.readOnly': 'Solo lectura',
  'awr.mode.readOnlyHint': 'Solo herramientas que leen; rechazar el resto sin preguntar',
  'awr.timerRunning': 'Esta respuesta lleva',
  'awr.timerLast': 'La última respuesta tardó',
  'awr.compacted': 'La conversación se ha resumido para que quepa · {before} → {after} tokens',
  'awr.group.commands': 'Comandos',
  'awr.group.consent': 'Permisos',
  'awr.cmd.compact': 'Resumir la conversación para liberar espacio',
  'awr.cmd.new': 'Vaciar esta conversación',
  'awr.cmd.stop': 'Detener la respuesta actual',
  'awr.cmd.autopilot': 'Ejecutar cualquier herramienta sin preguntar',
  'awr.cmd.ask': 'Preguntar antes de herramientas que ejecuten código o cambien datos',
  'awr.cmd.askAll': 'Preguntar antes de cada llamada a una herramienta',
  'awr.cmd.readOnly': 'Solo leer; rechazar cambios',
  'awr.historyEmpty': 'Aún no hay chats guardados.',
  'awr.deleteChat': 'Eliminar el chat',
  'awr.messagesCount': {
    one: '{count} mensaje',
    many: '{count} de mensajes',
    other: '{count} mensajes',
  },
  'awr.approvalLead': 'El asistente quiere ejecutar',
  'awr.approve': 'Permitir una vez',
  'awr.alwaysAllow': 'Permitir siempre',
  'awr.deny': 'Denegar',
  'awr.declinedReason': 'el usuario lo ha rechazado',
  'awr.readOnlyTool': 'solo lectura',
  'awr.consentWaiting': 'esperando tu respuesta',
  'awr.consentAllowed': 'permitido',
  'awr.consentDenied': 'denegado',
  'awr.consentDeniedReason': 'denegado: {reason}',
  'awr.questionLead': 'El asistente te pregunta',
  'awr.questionSeveral': 'Elige una o varias y pulsa Enviar.',
  'awr.questionOther': 'Otra…',
  'awr.questionOtherLabel': 'Tu respuesta',
  'awr.questionSkip': 'Omitir',
  'awr.questionExpiresIn': 'Si no respondes, el asistente decidirá por su cuenta en {time}',
  'awr.questionRemote': 'Se responde en la otra pestaña, donde trabaja el asistente.',
  'awr.questionAutomatic': 'El asistente siguió sin tu respuesta: {reason}.',
  'awr.questionReasonTimeout': 'nadie respondió a tiempo',
  'awr.questionReasonFailed': 'no se pudo hacer la pregunta',
  'awr.queuedWaiting': 'esperando el siguiente paso del asistente',
  'awr.queuedForSessionTab': 'esperando a que termine la otra pestaña',
  'awr.queuedForSessionRun': 'esperando a que termine la otra respuesta',
  'awr.queuedForOtherTab': 'esperando a que la otra pestaña lo reciba',
  'awr.noteRound': 'dijiste, entre llamadas a herramientas',
  'awr.noteStep': 'dijiste, después de este paso',
  'awr.noteFinal': 'dijiste, antes de la respuesta',
  'awr.undelivered': {
    one: 'Sin entregar ({count} mensaje)',
    many: 'Sin entregar ({count} de mensajes)',
    other: 'Sin entregar ({count} mensajes)',
  },
  'awr.sendUndelivered': 'Enviar ahora',
  'awr.discardUndelivered': 'Descartar',
  'awr.remoteRunning':
    'El asistente trabaja en este chat en otra pestaña: síguelo aquí, escríbele o detenlo.',
  'awr.remoteWaitingConsent': 'Espera tu respuesta en la otra pestaña.',
  'awr.remoteGone':
    'La pestaña en la que el asistente trabajaba en este chat se cerró antes de que terminara.',
  'awr.sessionBusyTab': 'Esperando a que la otra pestaña termine este chat…',
  'awr.sessionBusyRun': 'Esperando a que termine la otra respuesta de este chat…',
  'awr.fromAnotherTab': 'desde otra pestaña',
  'awr.failed': 'error',
  'awr.toolCostTitle':
    'Tokens estimados de los argumentos y del resultado que leyó el modelo, y la duración de la llamada',
  'awr.tier.light': 'ligero',
  'awr.tier.standard': 'estándar',
  'awr.tier.strong': 'potente',
  'awr.tierReason.planned': 'El planificador eligió este modelo para el paso',
  'awr.tierReason.default':
    'El planificador no valoró este paso, así que se ejecuta con el modelo equilibrado',
  'awr.tierReason.fallback':
    'El modelo que pidió el planificador no está configurado, así que el paso lo hace el más cercano',
  'awr.escalation.blocked': 'informó de un obstáculo',
  'awr.escalation.emptyResult': 'no dio ningún resultado',
  'awr.escalation.toolArguments': 'los argumentos de sus llamadas no se podían leer',
  'awr.escalation.outputCut': 'su respuesta se cortó',
  'awr.escalation.error': 'la llamada al modelo falló',
  'awr.escalated': 'Pasado a un modelo más potente: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Lo que escribió el intento anterior',
  'awr.escalations': {
    one: '{count} relevo',
    many: '{count} de relevos',
    other: '{count} relevos',
  },
  'awr.attemptTag': 'intento {n}',
  'awr.replayed': 'no se volvió a ejecutar',
  'awr.replayedTitle':
    'Esta llamada ya había funcionado en un intento anterior, así que no se ejecutó dos veces: el modelo recibió el resultado anterior',
  'awr.replanFailed': 'No se pudo revisar el plan, así que el asistente siguió con él',
  'awr.files': 'Archivos',
  'awr.showFiles': 'Mostrar archivos',
  'awr.attachments': 'Adjuntos',
  'awr.dropHint': 'Suelta aquí los archivos para adjuntarlos',
  'awr.attach': 'Adjuntar archivos',
  'awr.attachTitle': 'Adjuntar archivos o imágenes (también puedes pegarlos o soltarlos)',
  'awr.attachmentsOnly': '(adjuntos)',
  'awr.binaryText': '{name} no es un archivo de texto, así que no se puede adjuntar como texto.',
  'awr.downscaledFrom': 'reducida de {size}',
  'awr.convertedFrom': 'convertido de {name}',
  'awr.tooManyImages':
    '{names}: no se ha añadido - en un mensaje caben como máximo {max} imágenes.',
  'awr.messageTooLarge': '{names}: no se ha añadido - el mensaje superaría los {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Texto pegado · {count} carácter',
    many: 'Texto pegado · {count} caracteres',
    other: 'Texto pegado · {count} caracteres',
  },
  'awr.dictatedText': {
    one: 'Texto dictado · {count} carácter',
    many: 'Texto dictado · {count} caracteres',
    other: 'Texto dictado · {count} caracteres',
  },
  'awr.inputLimit': {
    one: 'Un mensaje admite hasta {count} carácter',
    many: 'Un mensaje admite hasta {count} caracteres',
    other: 'Un mensaje admite hasta {count} caracteres',
  },
  'awr.inputLimitReached': {
    one: 'El mensaje está lleno: {count} carácter. Un texto pegado más largo se adjunta como archivo.',
    many: 'El mensaje está lleno: {count} caracteres. Un texto pegado más largo se adjunta como archivo.',
    other:
      'El mensaje está lleno: {count} caracteres. Un texto pegado más largo se adjunta como archivo.',
  },
  'awr.longTextRefused': {
    one: 'El texto es más largo de lo que admite un mensaje ({count} carácter): no se insertó.',
    many: 'El texto es más largo de lo que admite un mensaje ({count} caracteres): no se insertó.',
    other: 'El texto es más largo de lo que admite un mensaje ({count} caracteres): no se insertó.',
  },
  'awr.inputLimitFull': {
    one: 'El mensaje está lleno: {count} carácter.',
    many: 'El mensaje está lleno: {count} caracteres.',
    other: 'El mensaje está lleno: {count} caracteres.',
  },
  'awr.pastedAsFile': {
    one: 'Texto pegado adjuntado como archivo: {count} carácter',
    many: 'Texto pegado adjuntado como archivo: {count} caracteres',
    other: 'Texto pegado adjuntado como archivo: {count} caracteres',
  },
  'awr.dictatedAsFile': {
    one: 'Texto dictado adjuntado como archivo: {count} carácter',
    many: 'Texto dictado adjuntado como archivo: {count} caracteres',
    other: 'Texto dictado adjuntado como archivo: {count} caracteres',
  },
  'awr.attachmentSaveFailed':
    '{names}: no se pudo guardar en este dispositivo, así que el mensaje no se envió. Libere espacio o quite el archivo y vuelva a enviarlo.',
  'awr.filesEmpty':
    'Aún no hay archivos. Aquí aparece lo que adjuntas y lo que escribe el asistente.',
  'awr.download': 'Descargar',
  'awr.delete': 'Borrar',
  'awr.memorySaved': 'Recordado',
  'awr.memoryUpdated': 'Memoria actualizada',
  'awr.memoryForgotten': 'Olvidado',
  'awr.memoryUndo': 'Deshacer',
  'awr.memoryUndone': 'Deshecho',
  'awr.lessonSaved': 'Aprendido',
  'awr.lessonUpdated': 'Lección actualizada',
  'awr.lessonForgotten': 'Lección olvidada',
  'awr.preview': 'Vista previa',
  'awr.remove': 'Quitar {name}',
  'awr.noAttachmentsWhileBusy':
    'No se pueden añadir archivos mientras el asistente trabaja. Envíalos con tu próximo mensaje.',
  'awr.mediaImage': 'Imagen creada por el asistente: {path}',
  'awr.mediaReferences': 'Referencia: {names}',
  'awr.mediaReferencesUnused':
    'No se ha usado: este modelo de imágenes no acepta imágenes de referencia: {names}',
  'awr.imageOpen': 'Abrir la imagen {name}',
  'awr.imagePrevious': 'Imagen anterior',
  'awr.imageNext': 'Imagen siguiente',
  'awr.imageZoom': 'Tamaño completo',
  'awr.imageCount': '{index} de {total}',
  'awr.filesWritten': 'Archivos escritos en esta respuesta: {count}',
  'awr.filesNamed': 'Archivos en esta respuesta: {count}',
  'awr.filesCount': 'Archivos: {count}',
  'awr.showInFiles': 'Mostrar en Archivos',
  'awr.kind.image': 'Imagen',
  'awr.kind.text': 'Texto',
  'awr.kind.file': 'Archivo',
  'awr.fileOpen': 'Abrir {name}',
  'awr.fileLinkOpen': '{text} - abrir el archivo {name}',
  'awr.fileDownload': 'Descargar {name}',
  'awr.fileGone': 'ya no está entre los archivos',
  'awr.fileNoPreview': 'Este tipo de archivo no tiene vista previa. Descárgalo para abrirlo.',
  'awr.fileCut':
    'Solo se muestran los primeros {chars} caracteres. Descarga el archivo para ver el resto.',
  'awr.fileShowRest': 'Mostrar el resto',
  'awr.fileShowLess': 'Mostrar menos',
  'awr.fileRendered': 'Con formato',
  'awr.fileSource': 'Fuente',
  'awr.closePreview': 'Cerrar la vista previa',
  'awr.fileLines': 'Líneas: {count}',
  'awr.htmlSourceNote': 'se muestra como texto, no se ejecuta nada',
  'awr.htmlFrameTitle': 'HTML escrito por el asistente',
  'awr.htmlSandboxed': 'aislado',
  'awr.htmlNoNetwork': 'sin red',
  'awr.htmlScriptsOff': 'scripts desactivados',
  'awr.htmlLinkedFiles': 'los archivos enlazados no se cargan: {names}',
  'awr.htmlTooLarge':
    'Esta página es demasiado grande para la vista previa. Se muestra su código fuente.',
  'awr.htmlTaller': 'Hacer la vista previa más alta',
  'awr.htmlShorter': 'Hacer la vista previa más baja',
  'awr.usageMedia': 'Imágenes creadas: {count}',
  'awr.dictate': 'Dictar',
  'awr.dictateTitle': 'Dictado: hable y luego edite las palabras antes de enviar',
  'awr.stopDictation': 'Detener el dictado',
  'awr.micListening': 'Escuchando — toque para terminar',
  'awr.listening': 'Escuchando… toque el micrófono otra vez para terminar',
  'awr.transcribing': 'Transcribiendo…',
  'awr.micDenied':
    'El micrófono está bloqueado para este sitio. Permítalo en la configuración del sitio del navegador (el icono junto a la dirección) y vuelva a intentarlo.',
  'awr.micMissing': 'No se encontró ningún micrófono en este dispositivo.',
  'awr.micBusy': 'Otra aplicación está usando el micrófono.',
  'awr.micUnsupported': 'Este navegador no puede grabar audio en esta página.',
  'awr.dictationFailed': 'El dictado no funcionó.',
  'awr.recordVoiceMessage': 'Grabar un mensaje de voz',
  'awr.voiceMessage': 'Mensaje de voz',
  'awr.recording': 'Grabando {elapsed}',
  'awr.recordingDone': 'Adjuntar la grabación',
  'awr.recordingCancel': 'Descartar la grabación',
  'awr.recordingLimit': 'La grabación llegó a su duración máxima y se detuvo; está adjunta.',
  'awr.audioAttachment': 'Mensaje de voz {name}',
  'awr.transcriptOf': 'Transcripción de {name}',
  'awr.transcriptNote':
    'Lo que se dice en su grabación, tal como lo oyó el modelo de voz a texto. Puede haber errores.',
  'awr.readAloud': 'Escuchar',
  'awr.readAloudPause': 'Pausar',
  'awr.readAloudResume': 'Continuar',
  'awr.readAloudStop': 'Dejar de leer',
  'awr.readAloudLoading': 'Preparando el audio…',
  'awr.readAloudCode': 'Aquí hay un bloque de código; no se lee.',
  'awr.readAloudFailed': 'No se pudo leer en voz alta.',
}

export default es
