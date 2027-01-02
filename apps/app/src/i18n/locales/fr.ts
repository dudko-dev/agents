import type { Catalog } from '../en.ts'

/** Français (France). Vouvoiement. */
const fr: Catalog = {
  'onb.title': 'Votre assistant, dans votre navigateur',
  'onb.lead':
    'Connectez un fournisseur de modèles avec votre propre clé API. La clé est chiffrée et conservée sur cet appareil, et elle n’est envoyée qu’à ce fournisseur.',
  'onb.pick': 'Choisissez un fournisseur',
  'onb.more': 'Vous pourrez connecter d’autres fournisseurs plus tard dans les réglages.',
  'prov.google': 'Modèles Gemini. Une offre gratuite existe.',
  'prov.anthropic': 'Modèles Claude.',
  'prov.openai': 'Modèles GPT.',
  'prov.openrouter': 'Une seule clé pour les modèles de nombreuses entreprises.',
  'prov.deepseek': 'Modèles DeepSeek.',
  'prov.qwen': "Modèles Qwen d'Alibaba Cloud.",
  'prov.kimi': 'Modèles Kimi de Moonshot AI.',
  'prov.cloudflareGateway':
    'Votre Cloudflare AI Gateway : les modèles de nombreux fournisseurs à une seule adresse, avec les images et la voix de Workers AI.',
  'prov.local':
    'Vos propres serveurs compatibles OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, une passerelle : un ou plusieurs, pour le chat, les images ou la voix. En général sans clé ; sur cet ordinateur, rien n’en sort.',
  'prov.localName': 'Votre serveur (compatible OpenAI)',
  'srv.add': 'Ajouter un serveur',
  'srv.edit': 'Modifier',
  'srv.editTitle': 'Modifier {server}',
  'srv.rowBlurb': 'Votre propre serveur compatible OpenAI.',
  'srv.removeConfirm':
    'Retirer {server} ? Son adresse, sa clé, ses en-têtes supplémentaires, sa liste de modèles et ses propres voix sont supprimés de cet appareil, et les voix créées sur lui sont supprimées sur le serveur quand son API le permet.',
  'srv.name': 'Nom',
  'srv.nameHint': 'Le nom de ce serveur dans l’app, par exemple « Ollama » ou « Images ».',
  'srv.nameTaken': 'Un autre de vos serveurs porte ce nom.',
  'srv.addressHelp':
    'https:// fonctionne avec n’importe quel hôte. Le http:// simple ne fonctionne qu’avec localhost et 127.0.0.1 : cette page est servie en https, et le navigateur bloque ses requêtes vers toute autre adresse http (contenu mixte).',
  'srv.keepSecret':
    'Laissez vide pour garder la valeur enregistrée. Elle n’est gardée que si l’adresse reste la même.',
  'srv.headerName': 'Nom de l’en-tête',
  'srv.headerValue': 'Valeur',
  'srv.headerAdd': 'Ajouter un en-tête',
  'srv.headerRemove': 'Retirer cet en-tête',
  'prov.webllmName': 'Discussion sur cet appareil',
  'prov.webllm':
    'Un modèle de discussion dans votre navigateur, téléchargé une fois depuis Hugging Face et GitHub : pas de clé, et ce que vous lui écrivez reste sur l’appareil. Discussion seulement - ni images, ni recherche web, ni voix par lui.',
  'key.title': 'Connecter {provider}',
  'key.apiKey': 'Clé API',
  'key.getKey': 'Où obtenir une clé',
  'key.show': 'Afficher',
  'key.hide': 'Masquer',
  'key.connect': 'Connecter',
  'key.checking': 'Vérification…',
  'key.back': 'Retour',
  'key.note':
    'Pour vérifier la clé, l’application demande au fournisseur la liste de ses modèles. La clé est ensuite enregistrée, chiffrée, dans ce navigateur.',
  'key.required': 'Remplissez ce champ.',
  'key.region': 'Région',
  'key.regionHint': 'Une clé ne fonctionne que dans la région où elle a été créée.',
  'key.baseUrl': 'Adresse du serveur',
  'key.baseUrlHint':
    'Son adresse compatible OpenAI. http simple uniquement sur localhost ou 127.0.0.1.',
  'key.baseUrlHintApp': 'Son adresse compatible OpenAI.',
  'key.plainHttp': 'http simple : la clé et la discussion circulent en clair sur ce réseau.',
  'key.apiKeyOptional': 'Clé d’API (facultative)',
  'key.apiKeyOptionalHint':
    'Seulement si le serveur en demande une. Elle n’est envoyée qu’à cette adresse.',
  'key.window': 'Fenêtre de contexte (jetons)',
  'key.windowHint':
    'Indiquez la fenêtre avec laquelle le serveur a été lancé (l’aide ci-dessous dit comment). Vide : ce qu’indique le serveur, sinon 4 096.',
  'key.tools': 'Appels d’outils',
  'key.toolsHint': 'En cas de doute, gardez le premier : il fonctionne avec tout modèle.',
  'key.images': 'Images',
  'key.imageModel': 'Modèle d’images (facultatif)',
  'key.imageModelHint':
    'Le modèle de votre serveur qui crée des images (POST /v1/images/generations). Vide : un modèle dont le nom l’indique est trouvé dans sa liste.',
  'key.imageEdits': 'Images de référence',
  'key.speechModel': 'Modèle vocal (facultatif)',
  'key.speechModelHint':
    'Le modèle avec lequel votre serveur lit à voix haute (POST /v1/audio/speech), par exemple tts-1-hd. Vide : un modèle dont le nom l’indique est trouvé dans sa liste.',
  'key.headers': 'En-têtes supplémentaires (facultatif)',
  'key.headersHint':
    'Envoyés uniquement à l’adresse de ce serveur - par exemple CF-Access-Client-Id et CF-Access-Client-Secret pour une passerelle derrière Cloudflare Access. Une telle passerelle doit aussi autoriser l’origine de ce site dans ses réglages CORS.',
  'cfg.address': 'Adresse de la passerelle',
  'cfg.addressHint':
    'L’adresse de votre passerelle sur votre propre domaine, par exemple https://ai.example.com - avec ou sans /compat.',
  'cfg.token': 'Jeton de la passerelle (facultatif)',
  'cfg.tokenHint':
    'Seulement pour une passerelle avec authentification : AI Gateway → votre passerelle → Settings → Authenticated Gateway → Create token. Envoyé comme cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access : Client ID (facultatif)',
  'cfg.accessIdHint':
    'Seulement pour une passerelle derrière Cloudflare Access : Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access : Client Secret (facultatif)',
  'cfg.accessSecretHint':
    'Affiché une seule fois, à la création du jeton de service. Remplissez les deux champs Access, ou aucun.',
  'cfg.imageModel': 'Modèle d’images (facultatif)',
  'cfg.imageModelHint':
    'L’identifiant d’un modèle Workers AI, par exemple @cf/black-forest-labs/flux-1-schnell. La liste de la passerelle n’en nomme aucun, quelques modèles connus sont donc proposés quand même.',
  'cfg.help':
    'Utilisez une passerelle sur votre propre domaine (AI Gateway → votre passerelle → Domains) qui autorise {origin}. Un navigateur ne peut pas appeler gateway.ai.cloudflare.com : ce serveur ne laisse pas un autre site lire ses réponses.',
  'cfg.docs': 'Documentation de Cloudflare AI Gateway',
  'region.international': 'International',
  'region.singapore': 'International (Singapour)',
  'region.china': 'Chine',
  'region.beijing': 'Chine (Pékin)',
  'opt.toolsPrompted': 'Par des instructions (tout modèle)',
  'opt.toolsNative': 'Appel de fonctions natif',
  'opt.imagesNo': 'Les modèles ne lisent que du texte',
  'opt.imagesYes': 'Les modèles lisent aussi les images',
  'opt.editsNo': 'À partir d’une description seulement',
  'opt.editsYes': 'Aussi à partir de vos images (/v1/images/edits)',
  'local.note':
    'Pour vérifier l’adresse, l’application demande au serveur sa liste de modèles. L’adresse et la clé sont ensuite enregistrées chiffrées dans ce navigateur.',
  'local.test': 'Tester la connexion',
  'local.testing': 'Test en cours…',
  'local.testOk': 'Le serveur à {url} répond. Modèles : {count} - {models}',
  'local.testImages': 'Crée des images : {models}',
  'local.help.title': 'Comment démarrer votre serveur pour cette page',
  'local.help.intro':
    'L’application appelle le serveur directement depuis cette page : rien ne passe par un tiers. Démarrez le serveur, autorisez cette page ({origin}), puis saisissez son adresse ci-dessus.',
  'local.help.address': 'Adresse :',
  'local.help.allow': 'Autoriser cette page :',
  'local.help.ollamaMac': 'Application macOS : exécutez ceci, puis redémarrez Ollama :',
  'local.help.ollamaLinux':
    'Service Linux : exécutez systemctl edit ollama.service, ajoutez cette ligne sous [Service], puis systemctl daemon-reload et redémarrez Ollama :',
  'local.help.lmstudioApp':
    'Dans l’application : Developer → Server Settings → Enable CORS. Ou lancez le serveur avec :',
  'local.help.llamaNote':
    'Il accepte toute page sauf s’il tourne avec --tools, --agent ou MCP ; les versions récentes écoutent sur le port 9931.',
  'local.help.window':
    'Indiquez la fenêtre de contexte que le serveur utilise réellement (Ollama : OLLAMA_CONTEXT_LENGTH, llama-server : -c, vLLM : --max-model-len).',
  'local.help.permission':
    'Chrome, Edge et Firefox peuvent demander si ce site peut accéder aux appareils de votre réseau : autorisez-le.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) ne laisse pas un site web joindre un serveur de votre ordinateur : utilisez Chrome, Edge ou Firefox.',
  'local.help.lan':
    'Un serveur sur un autre ordinateur de votre réseau (http://192.168…) est refusé par les navigateurs et par la politique de sécurité de l’application : donnez-lui une adresse https.',
  'local.help.more': 'Plus dans le guide de l’application',
  'err.unauthorized':
    'Le fournisseur a refusé la clé ({status}). Vérifiez qu’elle a été copiée en entier.',
  'err.forbidden': 'La clé n’a pas accès à cette ressource (403). Vérifiez ses autorisations.',
  'err.rateLimited':
    'Le fournisseur refuse pour l’instant (429) : trop de requêtes, ou quota épuisé.',
  'err.noBalance':
    'Le fournisseur a refusé : le solde du compte est épuisé ({status}). Rechargez-le chez le fournisseur et réessayez.',
  'err.contentFilter':
    'Le filtre de contenu du fournisseur a refusé cette demande ({status}). Formulez-la autrement et réessayez.',
  'err.notFound': 'Le fournisseur ne connaît pas cette adresse (404).',
  'err.server': 'Le fournisseur a répondu par une erreur ({status}). Réessayez dans un moment.',
  'err.network':
    'Impossible de joindre le fournisseur. Vérifiez la connexion ; une extension du navigateur peut aussi bloquer la requête.',
  'err.offline': 'Vous êtes hors ligne. Connectez-vous et réessayez.',
  'err.noModels':
    'La clé fonctionne, mais le fournisseur n’a aucun modèle de discussion capable d’appeler des outils.',
  'err.badResponse': 'Le fournisseur a répondu d’une manière que l’application n’attendait pas.',
  'err.invalidCredential':
    'Certaines informations n’ont pas la forme attendue par le fournisseur. Vérifiez-les et réessayez.',
  'err.localUnreachable':
    'Rien n’a répondu à {url}. Vérifiez que le serveur tourne à cette adresse et sur ce port. Dans Safari, un site web ne peut pas joindre votre ordinateur : utilisez Chrome, Edge ou Firefox.',
  'err.localCors':
    'Le serveur à {url} a répondu mais a refusé cette page (CORS). Autorisez {origin} - {fix} - puis redémarrez-le.',
  'err.localBlocked':
    'Le navigateur ne laisse pas ce site joindre {url}. Autorisez l’accès à votre réseau ou à cet appareil dans les paramètres du site (à côté de la barre d’adresse), puis réessayez.',
  'err.localUrlInvalid':
    'Ce n’est pas une adresse de serveur. Saisissez par exemple http://localhost:11434/v1.',
  'err.localUrlScheme': 'Seules les adresses http:// et https:// sont acceptées.',
  'err.localUrlInsecure':
    'Le http simple ne fonctionne qu’avec localhost ou 127.0.0.1 (cet ordinateur) : ailleurs, les navigateurs le refusent depuis une page https, tout comme la politique de sécurité de l’application. Pour un serveur sur un autre ordinateur, utilisez https.',
  'err.localUrlUserinfo':
    'Ne mettez ni nom d’utilisateur ni mot de passe dans l’adresse : saisissez la clé dans son propre champ.',
  'err.localUrlQuery': 'Saisissez l’adresse sans ? ni #.',
  'err.localUrlOutside':
    'L’application n’a envoyé aucune requête hors de l’adresse du serveur ({base}) : seule cette adresse reçoit la clé.',
  'err.localImageElsewhere':
    'Votre serveur a répondu avec une image à une autre adresse. L’app ne prend les images que du serveur lui-même.',
  'err.localWindow': 'La fenêtre de contexte est un nombre de jetons, à partir de 2 048.',
  'err.localNoModels':
    'Le serveur répond, mais ne liste aucun modèle utilisable - ni chat, ni images, ni voix. Chargez-en un d’abord (par exemple ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access demande le Client ID et le Client Secret. Remplissez les deux, ou laissez les deux vides.',
  'err.cfHost':
    'Un navigateur ne peut pas appeler gateway.ai.cloudflare.com : ce serveur ne laisse pas {origin} lire ses réponses (CORS). Utilisez une passerelle sur votre propre domaine (AI Gateway → votre passerelle → Domains).',
  'err.cfCors':
    'La passerelle à {url} a répondu mais a refusé cette page (CORS). Elle doit autoriser {origin}. Derrière Cloudflare Access, vérifiez aussi le Client ID et le Client Secret.',
  'err.cfUnreachable':
    'Rien n’a répondu à {url}. Vérifiez l’adresse de la passerelle et votre connexion.',
  'err.cfRefused':
    'La passerelle a refusé l’accès ({status}). Vérifiez le jeton de la passerelle, ainsi que le Client ID et le Client Secret de Cloudflare Access.',
  'err.cfUrlInvalid':
    'Ce n’est pas l’adresse d’une passerelle. Saisissez-en une comme https://ai.example.com.',
  'err.cfModel':
    'Le modèle d’images est un identifiant Workers AI, comme @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Cet en-tête ne peut pas être envoyé : {name}. Utilisez un nom simple (lettres, chiffres, tirets) que le navigateur autorise, avec une valeur sur une ligne.',
  'err.serverSaid': '{server} a répondu par une erreur ({status}) : « {message} »',
  'err.localRun':
    'Votre serveur n’a pas répondu. Vérifiez qu’il tourne toujours et accepte cette page (Réglages → Fournisseurs).',
  'err.run':
    'La réponse n’a pas pu être terminée. Réessayez ; si cela se répète, vérifiez le fournisseur et ses modèles dans les paramètres.',
  'err.runContext':
    'Cette conversation est trop longue pour {model} (sa fenêtre est de ~{window} jetons), même avec la partie précédente résumée. Commencez une nouvelle discussion ou choisissez un modèle avec une fenêtre plus grande.',
  'err.runContextNoSize':
    'Cette conversation est trop longue pour la fenêtre de {model}, même avec la partie précédente résumée. Commencez une nouvelle discussion ou choisissez un modèle avec une fenêtre plus grande.',
  'err.runOverhead':
    "Les seules instructions et outils de l'agent demandent environ {tokens} jetons, plus que ne contient la fenêtre de {model}. Choisissez un modèle avec une fenêtre plus grande, ou désactivez des serveurs MCP et des compétences.",
  'err.runNoPlan':
    "{model} n'a pas suivi le format de l'agent : il n'a écrit aucun plan que l'agent puisse lire. Réessayez ou choisissez un modèle plus puissant.",
  'err.runCutOff':
    "{model} a été coupé à {tokens} jetons avant d'avoir fini son plan. Choisissez un modèle plus puissant, ou avec une fenêtre plus grande.",
  'err.runCutAssumed':
    '{model} a été coupé à {tokens} jetons avant d’avoir fini son plan : sa part d’une fenêtre de {window} jetons, supposée par l’app parce que {server} n’en indique aucune. Si le serveur l’exécute avec une fenêtre plus grande, indiquez-la dans les réglages fins de ce modèle.',
  'err.runNoAnswer':
    "{model} n'a écrit aucune réponse. Réessayez ou choisissez un modèle plus puissant.",
  'err.toolsRefused':
    "{server} a refusé les appels d'outils pour {model}. Dans Réglages → Fournisseurs, réglez ses appels d'outils sur « Par des instructions », ou choisissez un autre modèle.",
  'tiers.title': 'Modèles',
  'tiers.providerTitle': 'Modèles de {provider}',
  'tiers.lead': 'Choisis pour vous parmi l’offre de {provider}. Vous pouvez changer chacun d’eux.',
  'tiers.leadAll':
    'Choisis pour vous parmi l’offre de vos fournisseurs. Chaque rôle peut être tenu par n’importe quel modèle de l’un d’eux.',
  'tiers.providerLead':
    'Le modèle que {provider} donne à chaque rôle. Choisissez l’un de ses modèles pour l’utiliser dans ce rôle.',
  'tiers.allRoles': 'Rôles, tous fournisseurs confondus',
  'tiers.smart': 'Intelligent',
  'tiers.smartHint': 'Planifie le travail et rédige la réponse.',
  'tiers.medium': 'Équilibré',
  'tiers.mediumHint': 'Fait l’essentiel du travail.',
  'tiers.cheap': 'Rapide',
  'tiers.single':
    'Le chat utilise {model} pour tout. Ces trois modèles s’appliquent de nouveau quand vous choisissez « Auto » dans le chat.',
  'tiers.cheapHint': 'Les étapes simples, au plus bas coût.',
  'tiers.thinkingHint': 'Le choix fait dans le chat l’emporte.',
  'tiers.thinkingDevice': 'Sur cet appareil : fixée par le modèle, pas ici.',
  'tiers.acrossHint':
    'Chaque rôle est choisi parmi tous vos fournisseurs : le plus puissant pour « Intelligent », le meilleur rapport qualité-prix pour « Équilibré », le moins cher pour « Rapide ». Chaque appel va à son propre fournisseur, avec sa propre clé.',
  'tiers.fallback':
    'Votre choix, {model} ({provider}), n’est pas disponible pour le moment : ce rôle passe donc en « Auto ».',
  'tiers.inUse': 'Utilisés',
  'tiers.inUseHere': 'Utilisé',
  'tiers.inUseElsewhere': 'Utilisé : {model} · {provider}',
  'tiers.auto': 'Automatique',
  'tiers.chooseHere': 'Choisir un modèle…',
  'tiers.window': '{tokens} jetons de contexte',
  'tiers.count': {
    one: '{count} modèle adapté',
    many: '{count} de modèles adaptés',
    other: '{count} modèles adaptés',
  },
  'tiers.reused':
    'Ce fournisseur a moins de trois modèles adaptés : un même modèle tient donc plusieurs rôles.',
  'tiers.updated': 'Liste du {date}',
  'tiers.refresh': 'Actualiser la liste',
  'tiers.continue': 'Commencer la discussion',
  'use.title': 'Modèles utilisés',
  'use.lead':
    'Seuls les modèles activés ici sont utilisés : « Automatique » choisit parmi eux et eux seuls figurent dans l’application. Un groupe activé reprend aussi les modèles que le serveur y ajoute.',
  'use.choose': 'Choisir les modèles',
  'use.needed': {
    one: '{server} propose {count} modèle. Choisissez ceux que l’application peut utiliser. D’ici là, seuls les modèles que vous avez choisis vous-même sont utilisés.',
    many: '{server} propose {count} de modèles. Choisissez ceux que l’application peut utiliser. D’ici là, seuls les modèles que vous avez choisis vous-même sont utilisés.',
    other:
      '{server} propose {count} modèles. Choisissez ceux que l’application peut utiliser. D’ici là, seuls les modèles que vous avez choisis vous-même sont utilisés.',
  },
  'use.noChat':
    'Aucun des modèles utilisés sur {server} ne peut discuter. Choisissez les modèles que l’application peut utiliser.',
  'use.allUsed': {
    one: '{count} modèle est utilisé',
    many: 'Les {count} de modèles sont utilisés',
    other: 'Les {count} modèles sont utilisés',
  },
  'use.some': 'Utilisés : {used} sur {total}',
  'use.all': 'Tous',
  'use.none': 'Aucun',
  'use.group': 'Utiliser tous les modèles de {group}',
  'use.model': 'Utiliser {model}',
  'use.other': 'Sans groupe',
  'use.count': '{used} sur {total}',
  'use.named': 'Défini dans les réglages du serveur',
  'use.pinned': 'Toujours utilisé : pour les images et la voix',
  'unavail.message': '{model} ({tier}) n’est pas disponible avec cette clé.',
  'unavail.noBalance': '{model} ({tier}) : le solde du compte {provider} est épuisé.',
  'unavail.refused': '{model} ({tier}) : {provider} n’a pas accepté la clé.',
  'unavail.action': 'Choisir un autre modèle',
  'reason.newest': '{family} le plus récent',
  'reason.newestPreview': '{family} le plus récent, en préversion',
  'reason.cheapest': 'le moins cher parmi ceux qui appellent des outils',
  'reason.priciest': 'le plus cher, donc sans doute le plus capable',
  'reason.middle': 'prix entre les deux autres',
  'reason.nearest': 'le plus proche parmi ceux qui restent',
  'reason.reused': 'le même que « {tier} »',
  'reason.only': 'le seul modèle adapté',
  'reason.override': 'votre choix',
  'reason.across': '{reason}, le meilleur de vos fournisseurs pour ce rôle',
  'chat.emptyTitle': 'Comment puis-je vous aider ?',
  'chat.voiceMessage': 'Message vocal',
  'chat.notHere':
    "Cette conversation n'est pas sur cet appareil. Les conversations restent dans le navigateur où elles ont été créées : un lien vers l'une d'elles ne l'ouvre que là.",
  'chats.stops': 'Des réponses sont encore en cours de rédaction. Cela les arrête.',
  'chat.emptyLead':
    'Posez vos questions dans n’importe quelle langue. Pour des réponses exactes — sommes, dates, mise en ordre d’une liste — je peux exécuter un petit programme.',
  'chat.try1': 'Combien de jours reste-t-il avant la fin de l’année ?',
  'chat.try2':
    'Trie cette liste et supprime les doublons : poire, pomme, figue, pomme, kiwi, poire',
  'chat.try3': 'Aide-moi à écrire un refus poli à une invitation',
  'chat.orchestrate': 'Exécuter une tâche sous forme de graphe d’agents',
  'chat.orchestrateHint': 'Décrivez la tâche pour le graphe d’agents.',
  'chat.orchestrateExample':
    'Compare trois langages de programmation pour le backend :\n1. Rassemble des informations sur les langages les plus populaires\n2. Choisis les 3 premiers et, en parallèle, les critères pour évaluer un langage\n3. Évalue les langages choisis en parallèle\n4. Fais relire les évaluations par des critiques\n5. Rassemble le résultat dans un joli tableau HTML',
  'chat.settings': 'Réglages',
  'chat.provider': 'Fournisseur',
  'chat.auto': 'Auto',
  'chat.autoAcross': 'Auto, tous fournisseurs confondus',
  'chat.autoAcrossShort': 'Auto · tous',
  'chat.thinkingFallback': 'Par défaut ({level} non disponible pour ces modèles)',
  'chat.fitDone':
    'Passage à {model} (fenêtre de ~{window} jetons) : la conversation précédente a été résumée par {by} pour tenir.',
  'chat.fitTooLong':
    'Passage à {model} (fenêtre de ~{window} jetons) : même résumée par {by}, cette conversation est trop longue pour lui. Commencez une nouvelle discussion ou choisissez un modèle avec une fenêtre plus grande.',
  'chat.fitNone':
    "Cette conversation est trop longue pour {model} (fenêtre de ~{window} jetons), et aucun modèle connecté n'a pu la résumer. Commencez une nouvelle discussion ou choisissez un modèle avec une fenêtre plus grande.",
  'chat.runWindow': 'fenêtre ~{tokens}',
  'chat.runWindowCompacted': 'fenêtre ~{tokens} · compactée',
  'chat.fitOverhead':
    'La fenêtre de {model} (~{window} tokens) est trop petite rien que pour les instructions et les outils de l’assistant (environ {tokens} tokens). Choisissez un modèle avec une fenêtre plus grande.',
  'chat.fitOverheadDevice':
    'La fenêtre de {model} (~{window} tokens) est trop petite pour les instructions et les outils de l’assistant sur cet appareil (environ {tokens} tokens). Choisissez un modèle avec une fenêtre plus grande.',
  'chat.noFileWritten': 'Aucun fichier n’a été écrit dans cette réponse.',
  'chat.tooSmall': 'trop petit pour cette discussion',
  'chat.noToolCalls': 'outils par des instructions',
  'models.showAll': 'Afficher tous les modèles',
  'models.hideUnfit': "Masquer les modèles qui ne peuvent pas faire tourner l'agent",
  'models.hiddenNote':
    "Modèles masqués qui ne peuvent pas faire tourner l'agent : {count}. Activez pour les voir avec la raison ; vous pouvez toujours en choisir un.",
  'models.whyNotChat': 'pas un modèle de discussion',
  'models.whyNoTools': "pas d'appels d'outils",
  'models.whyTooSmall': "trop petit pour l'agent",
  'picker.title': 'Choisir un modèle',
  'picker.open': 'Rechercher parmi tous les modèles…',
  'picker.search': 'Rechercher des modèles',
  'picker.pinned': 'Épinglés',
  'picker.recent': 'Récents',
  'picker.pin': 'Épingler {model}',
  'picker.unpin': 'Désépingler {model}',
  'picker.none': 'Aucun modèle ne correspond à « {query} ».',
  'picker.tools': 'outils',
  'picker.vision': 'images',
  'chat.allModels': 'Tous les modèles…',
  'files.add': 'Ajouter des fichiers',
  'files.downloadAll': 'Tout télécharger (.zip)',
  'files.clear': 'Supprimer tous les fichiers',
  'files.clearConfirm':
    'Supprimer tous les fichiers de cet appareil ? Cette action est irréversible.',
  'files.note':
    'Les fichiers restent dans ce navigateur. L’assistant peut les lire et en écrire de nouveaux.',
  'files.tooLarge': '{name} dépasse {mb} Mo et n’a donc pas été ajouté.',
  'files.tooManyPixels': '{name} dépasse {mp} mégapixels et n’a donc pas été ajouté.',
  'files.originalNotKept':
    '{name} dépasse {mb} Mo : seul son texte a été gardé sur cet appareil, l’original n’a pas été enregistré.',
  'files.quota':
    'Ce navigateur n’a plus de place pour {name}. Supprimez quelques fichiers et réessayez.',
  'files.failed': 'Impossible d’enregistrer {name}.',
  'files.zipTooLarge':
    'Les fichiers dépassent {mb} Mo au total : c’est trop pour une seule archive dans ce navigateur. Téléchargez-les un par un.',
  'files.zipFailed': 'L’archive n’a pas pu être créée.',
  'pdf.scanSeen': "Scan · pages que l'assistant voit : {shown} sur {total}",
  'pdf.scanNoImages': "Scan · ce modèle de chat ne lit pas les images : l'assistant ne le voit pas",
  'pdf.mixedSeen': "Pages scannées que l'assistant voit en images : {shown} sur {pages}",
  'pdf.mixedNoImages': 'Pages scannées que ce modèle de chat ne peut pas lire : {pages}',
  'pdf.scanReading': 'Lecture du scan {name} : page {page} sur {total}',
  'pdf.scanStop': 'Arrêter',
  'pdf.scanUnreadable':
    "Ce PDF est un scan, et aucune de ses pages n'a pu être lue comme une image.",
  'pdf.scanProtected':
    "Ce PDF est protégé par un mot de passe ou soumis à des restrictions, ses pages numérisées ne peuvent donc pas être lues ici. Une copie enregistrée sans protection (par exemple imprimée en PDF) peut l'être.",
  'pdf.scanStopped': "Arrêté : rien de {name} n'a été joint.",
  'pdf.failed':
    'Impossible de lire ce PDF. Il est peut-être endommagé, protégé par un mot de passe ou trop volumineux.',
  'att.noImages':
    'Le modèle de discussion ne peut pas lire les images. Choisissez un autre modèle dans les Réglages ou décrivez l’image avec des mots.',
  'att.noFiles':
    'Le modèle de discussion ne peut pas lire ce type de fichier. Collez plutôt son texte.',
  'img.title': 'Images',
  'img.lead':
    'L’assistant peut créer des images avec un modèle d’images d’un fournisseur connecté. Chaque image est payée avec votre clé.',
  'img.leadOff':
    'L’assistant peut créer des images avec un modèle d’images d’un fournisseur connecté (chaque image est payée avec votre clé), de votre propre serveur ou sur cet appareil.',
  'img.leadServer':
    'L’assistant crée des images avec un modèle d’images de votre serveur, {server}. Il tourne là-bas : aucun fournisseur ne facture quoi que ce soit sur une de vos clés.',
  'img.leadGateway':
    'L’assistant crée des images avec un modèle d’images de Workers AI via votre Cloudflare AI Gateway. Cloudflare les facture sur votre compte.',
  'img.leadDevice':
    'L’assistant crée des images avec {model} sur cet appareil. Il tourne ici : gratuit, et hors ligne une fois le modèle téléchargé.',
  'img.off': 'Désactivé',
  'img.model': 'Modèle d’images',
  'img.auto': 'Automatique : {model}',
  'img.none':
    'Aucun des fournisseurs connectés ne peut créer d’images ici. Google AI, OpenAI, OpenRouter et Cloudflare AI Gateway le peuvent.',
  'img.noModel': 'Cette clé {provider} ne propose aucun modèle d’images.',
  'img.pictures': 'Quand je demande une image',
  'img.picturesAsk': 'Me demander',
  'img.picturesGenerate': 'Toujours générer',
  'img.picturesDraw': 'Toujours dessiner',
  'img.picturesNote':
    '« Me demander » : une fois par discussion, l’assistant demande s’il faut générer une image (cela utilise le quota d’images de cette clé) ou la dessiner en SVG.',
  'img.picturesNoteServer':
    '« Me demander » : une fois par discussion, l’assistant demande s’il faut générer une image (votre serveur la fait) ou la dessiner en SVG.',
  'img.picturesNoteGateway':
    'Me demander : une fois par discussion, l’assistant demande s’il doit générer une image (votre passerelle la crée, Cloudflare la facture) ou la dessiner en SVG.',
  'img.picturesNoteDevice':
    '« Me demander » : une fois par discussion, l’assistant demande s’il faut générer une image (faite sur cet appareil, gratuitement) ou la dessiner en SVG.',
  'img.deviceNote':
    'Les images sont faites par {model} sur cet appareil : la description n’est envoyée nulle part, et c’est gratuit. Une image fait 384 × 384 pixels et prend quelques minutes ; la discussion montre où elle en est, avec Arrêter.',
  'img.deviceNoteCpu':
    'Les images sont faites par {model} sur cet appareil : la description n’est envoyée nulle part, et c’est gratuit. Une image fait 512 × 512 pixels et prend quelques minutes ; la discussion montre où elle en est, avec Arrêter.',
  'img.deviceNote512':
    'Les images sont faites par {model} sur cet appareil : la description n’est envoyée nulle part, et c’est gratuit. Une image fait 512 × 512 pixels et prend quelques minutes ; la discussion montre où elle en est, avec Arrêter.',
  'img.deviceNote1024':
    'Les images sont faites par {model} sur cet appareil : la description n’est envoyée nulle part, et c’est gratuit. Une image fait 1024 × 1024 pixels et prend quelques minutes ; la discussion montre où elle en est, avec Arrêter.',
  'img.deviceOffer':
    'Les images peuvent aussi être faites sur cet appareil, sans fournisseur et sans rien envoyer : téléchargez {model} ({size}) ci-dessous, puis choisissez « {option} » ci-dessus. Il fonctionne sur la puce graphique et prend quelques minutes par image.',
  'img.deviceModel': 'Modèle sur cet appareil',
  'img.deviceOfferCpu':
    'Les images peuvent aussi être faites sur cet appareil, sans fournisseur et sans rien envoyer : téléchargez {model} ({size}) ci-dessous, puis choisissez « {option} » ci-dessus. Il fonctionne sur le processeur et prend quelques minutes par image.',
  'img.deviceAbsent':
    'Les images doivent être faites sur cet appareil, mais {model} n’y est pas : supprimé, effacé par le navigateur, ou c’est un autre appareil. Téléchargez-le ci-dessous ou choisissez un fournisseur : d’ici là, aucune image n’est faite.',
  'img.deviceMaking': 'Image en cours sur cet appareil : {percent} %',
  'img.deviceLoading': 'Chargement de {model} sur cet appareil…',
  'img.references':
    'Pour une image de vous ou de quelque chose que vous montrez (une photo jointe, une image de vos fichiers), l’assistant envoie cette image à {provider} avec la description, afin que le résultat lui ressemble.',
  'img.noReferences':
    'Ce modèle d’images ne travaille qu’avec des mots : il ne peut pas utiliser une photo jointe, donc une image de vous ne vous ressemblera pas.',
  'img.refused': 'L’image n’a pas été créée. {reason}',
  'search.title': 'Recherche web',
  'search.lead':
    'L’assistant peut chercher sur le web quand une question demande des faits à jour. Les résultats s’affichent sous son étape et la réponse les cite ; un résultat s’ouvre dans un nouvel onglet. L’application elle-même ne récupère aucune page.',
  'search.on': 'Chercher sur le web',
  'search.model': 'Modèle qui cherche',
  'search.noModel': 'Cette clé {provider} ne liste aucun modèle capable de chercher.',
  'search.sends':
    'Une recherche n’envoie à {provider} que la requête écrite par l’assistant - jamais votre conversation ni vos fichiers - avec votre clé {provider}.',
  'search.costGoogle':
    'Chaque recherche est un court appel à Gemini avec Google Search. L’offre gratuite de Google permet environ 20 recherches par jour, par modèle et par clé ; certains modèles, et les comptes plus récents, n’ont aucune recherche gratuite.',
  'search.costAnthropic':
    'Anthropic facture 10 USD les 1 000 recherches. Un administrateur du compte peut désactiver la recherche web.',
  'search.costOpenai':
    'OpenAI facture 10 USD les 1 000 recherches avec un modèle de raisonnement, 25 USD sans.',
  'search.costOpenrouter':
    'OpenRouter débite chaque recherche de vos crédits (environ 0,007 USD avec la recherche Exa), même avec un modèle gratuit.',
  'search.costKimi': 'Moonshot AI facture 0,005 USD par recherche.',
  'search.costQwen':
    'Model Studio facture chaque recherche : 10 USD les 1 000 à Singapour, environ 0,57 USD les 1 000 à Pékin.',
  'search.tokens':
    'Les jetons du modèle de recherche s’y ajoutent ; ils comptent dans la consommation de la réponse, les frais par recherche non.',
  'search.failed':
    'La recherche web n’a pas eu lieu ({model}). {reason} La réponse a continué sans elle.',
  'search.quota':
    'Le quota de recherche de ce modèle avec cette clé est épuisé pour l’instant ({status}), ou l’offre de la clé n’en comprend pas.',
  'search.notOffered':
    'Ce modèle n’est pas disponible pour cette clé ({status}) : choisissez un autre modèle pour la recherche.',
  'search.disabled':
    'La recherche web est désactivée pour ce compte ; son administrateur peut l’activer.',
  'search.action': 'Réglages de la recherche web',
  'voice.title': 'Voix',
  'voice.lead': 'Parlez au lieu de taper, et écoutez les réponses.',
  'voice.stt': 'Parole en texte',
  'voice.sttNone':
    'Aucun de vos fournisseurs ne transforme ici la parole en texte (Google, OpenAI, OpenRouter et Cloudflare AI Gateway le font).',
  'voice.sttModel': 'Modèle parole en texte',
  'voice.sttSound':
    'Le son part chez {provider} avec votre clé, seulement quand vous utilisez le micro ou joignez un enregistrement. Ce que le micro entend n’est pas gardé sur cet appareil.',
  'voice.sttCostOpenai': 'OpenAI facture à la minute d’audio : environ $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google facture l’audio en jetons d’entrée du modèle (environ 25 par seconde) ; une clé gratuite a une limite quotidienne.',
  'voice.sttCostOpenrouter':
    'Sur cet appareil, l’enregistrement est converti en fichier WAV ; OpenRouter le transmet au fournisseur du modèle choisi, à qui il est demandé d’écrire seulement ce qui a été dit. Il est facturé comme entrée audio de ce modèle, aux prix qu’OpenRouter indique pour lui.',
  'voice.dictation': 'Dictée : le micro de la zone de message',
  'voice.engine': 'Reconnu par',
  'voice.engineProvider': '{provider}, avec votre clé',
  'voice.engineGateway': 'Votre Cloudflare AI Gateway',
  'voice.engineBrowser': 'Le service vocal du navigateur lui-même',
  'voice.engineBrowserNote':
    'Avec le service du navigateur, votre voix part chez son éditeur – Google dans Chrome, Apple dans Safari – et non chez un fournisseur que vous avez connecté.',
  'voice.readTitle': 'Lecture à voix haute',
  'voice.read': 'Un bouton Écouter sur chaque réponse',
  'voice.readBy': 'Lu par',
  'voice.readDevice': 'Les voix de cet appareil (gratuit)',
  'voice.readDeviceNote':
    'La plupart des voix du navigateur sont sur cet appareil et marchent hors ligne ; une voix en ligne (signalée) envoie le texte à l’éditeur du navigateur.',
  'voice.online': 'en ligne',
  'voice.readProvider': 'Une voix de {provider}',
  'voice.readClone': 'Votre voix sur cet appareil',
  'voice.readModel': 'Un modèle de voix sur cet appareil',
  'voice.cloneNote':
    '{voice} lit l’anglais sur cet appareil : rien n’est envoyé. Les autres langues sont lues par la voix de l’appareil, ci-dessous. Le premier passage prend un moment.',
  'voice.modelNote':
    '{model} lit sur cet appareil avec la voix choisie : rien n’est envoyé, et c’est gratuit. Une langue qu’il n’a pas est lue par la voix de l’appareil ci-dessous. Le premier passage prend un moment.',
  'voice.cloneOther':
    'Votre voix sur cet appareil ne parle qu’anglais : ceci a été lu par la voix de l’appareil.',
  'voice.modelOther': '{model} ne parle pas cette langue : c’est la voix de l’appareil qui l’a lu.',
  'voice.readSends':
    'Le texte de la réponse part chez {provider} avec votre clé chaque fois que vous appuyez sur Écouter.',
  'voice.readSendsServer':
    'Le texte de la réponse part vers votre serveur, {provider}, chaque fois que vous appuyez sur Écouter.',
  'voice.readSendsGateway':
    'Le texte de la réponse passe par votre Cloudflare AI Gateway chaque fois que vous appuyez sur Écouter.',
  'voice.sttSoundGateway':
    'Le son passe par votre Cloudflare AI Gateway, seulement quand vous utilisez le micro ou joignez un enregistrement. Ce que le micro entend n’est pas conservé sur cet appareil.',
  'voice.sttCostCloudflare':
    'Workers AI facture à la minute d’audio : environ $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI facture au texte lu : $0.015 (aura-1) ou $0.030 (aura-2) pour mille caractères.',
  'voice.ttsModel': 'Modèle texte en parole',
  'voice.ttsCostOpenai':
    'OpenAI facture le texte lu : environ $0.015 la minute (gpt-4o-mini-tts), $15 par million de caractères (tts-1).',
  'voice.ttsCostGoogle':
    'Google facture la parole en jetons de sortie du modèle ; une clé gratuite a une limite quotidienne.',
  'voice.voice': 'Voix',
  'voice.voiceDefault': 'celle du navigateur par défaut',
  'voice.noDeviceVoice':
    'Ce navigateur n’a pas de voix pour cette langue : les réponses sont lues avec sa voix par défaut.',
  'voice.cannotRead':
    'Ce navigateur ne sait pas lire à voix haute. Choisissez la voix d’un fournisseur, ou un autre navigateur.',
  'voice.failed': 'La parole en texte n’a pas marché : {reason}',
  'voice.ttsCostLocal': 'Gratuit : votre propre serveur lit.',
  'voice.readFallback':
    'Votre serveur n’a pas répondu : cette réponse est lue avec la voix de cet appareil.',
  'voice.readReplaced':
    '{provider} n’a pas de voix disponible pour le moment : cette réponse est lue avec une autre voix.',
  'voice.readFailed': 'La lecture à voix haute n’a pas marché : {reason}',
  'voice.notTranscript':
    'Le modèle n’a pas répondu par une transcription de ce qui a été dit : choisissez un autre modèle de parole en texte dans Réglages → Voix.',
  'voice.unreadable': 'Ce navigateur n’a pas pu lire l’enregistrement.',
  'voice.tooLong': 'L’enregistrement dure plus de 5 minutes.',
  'voice.pendingStt':
    'La transcription de la voix utilise {model}, qui n’est pas encore sur cet appareil : la dictée et le mode « Chacun son tour » sont désactivés jusqu’à son téléchargement.',
  'voice.pendingRead':
    'La lecture à voix haute utilise {model}, qui n’est pas encore sur cet appareil : jusqu’à son téléchargement, les voix de l’appareil lisent.',
  'voice.pendingSetup':
    '{model}, choisi dans Réglages → Voix, ne peut pas fonctionner sur cet appareil : choisissez-y un autre modèle.',
  'voice.pendingAction': 'Réglages de la voix',
  'talk.title': 'Conversation',
  'talk.lead':
    'Parlez les mains libres : l’assistant écoute, répond à voix haute et écoute de nouveau. Ce qui est dit reste dans la discussion sous forme de texte. Le son n’est pas conservé.',
  'talk.on': 'Conversation vocale',
  'talk.way': 'Comment parler',
  'talk.wayLive': 'Diffusion Google AI',
  'talk.wayChain': 'Reconnaissance et lecture à voix haute',
  'talk.price': 'Environ {price} par minute',
  'talk.priceUnder': 'Moins de {price} par minute',
  'talk.soundLive':
    'Le son est diffusé vers Google AI avec votre clé, et Google répond à voix haute.',
  'talk.soundSent': 'Le son est envoyé à {provider} avec votre clé pour être transcrit.',
  'talk.soundServer': 'Le son est envoyé à votre serveur, {provider}, pour être transcrit.',
  'talk.soundGateway': 'Le son passe par votre Cloudflare AI Gateway pour être transcrit.',
  'talk.soundHere':
    'La parole est reconnue sur cet appareil, et son audio n’est envoyé nulle part.',
  'talk.readBy': '{provider} lit les réponses à voix haute et reçoit leur texte.',
  'talk.readBrowser': 'Les voix de votre navigateur lisent les réponses.',
  'talk.readHere': 'Un modèle vocal présent sur cet appareil lit les réponses.',
  'talk.none':
    'Pour parler ici, connectez Google AI ou un fournisseur qui reconnaît la parole, ou téléchargez un modèle vocal.',
  'talk.name': 'Nom de l’assistant',
  'talk.nameHint': 'Vous pouvez l’appeler ainsi. Vide : pas de nom.',
  'talk.silence': 'Terminer après un silence de',
  'talk.max': 'Durée maximale d’une conversation',
  'talk.minutes': '{count} min',
  'talk.strict': 'Un « oui » parlé demande aussi un nombre',
  'talk.strictHint':
    'Dans une conversation, dites « oui » et le nombre entendu ; en « Chacun son tour », seul un bouton autorise l’action.',
  'talk.needsPress': 'Seul un bouton autorise ceci : un « oui » parlé ne suffit pas.',
  'talk.bargeIn': 'Interrompre la lecture à la voix',
  'talk.bargeInOff': 'Désactivé',
  'talk.bargeInOffHint':
    'Le micro est fermé pendant la lecture d’une réponse. Le bouton d’arrêt met fin à la lecture.',
  'talk.bargeInAuto': 'Intelligent',
  'talk.bargeInAutoHint':
    'Continuez à parler une ou deux secondes pour arrêter la lecture, puis parlez dès que l’application écoute : ce que vous dites par-dessus la lecture n’est pas envoyé. Un seul mot bref peut ne pas suffire, et une voix à peine plus forte que le haut-parleur peut ne pas l’arrêter du tout. Avec certaines voix, comme celles de l’appareil, elle ne peut pas distinguer votre voix de la lecture : le micro reste alors fermé. Quand le son de la lecture revient avec beaucoup de retard, comme avec de nombreuses enceintes Bluetooth, la voix ne l’arrête pas : utilisez le bouton d’arrêt.',
  'talk.bargeInAlways': 'Toujours',
  'talk.bargeInAlwaysHint': 'Avec un casque. Sur haut-parleur, l’assistant s’entend lui-même.',
  'talk.tasks': 'Plusieurs choses à la fois',
  'talk.tasksHint':
    'Jusqu’à 3 tâches travaillent en arrière-plan pendant que vous parlez. Chacune demande avant de changer quoi que ce soit, et vous pouvez demander où elle en est ou l’arrêter. Désactivé : une chose à la fois.',
  'talk.tasksHintOne':
    'Les tâches travaillent en arrière-plan pendant que vous parlez, une à la fois : les autres attendent leur tour. Chacune demande avant de changer quoi que ce soit, et vous pouvez demander où elle en est ou l’arrêter.',
  'talk.taskTokens': 'Budget de jetons des tâches',
  'talk.taskTokensHint':
    'Pour toutes les tâches d’une conversation. Une fois épuisé, on vous demande s’il faut continuer.',
  'talk.tokens': '{tokens} jetons',
  'talk.tokensNone': 'Sans limite',
  'talk.autopilot': 'Pilote automatique en conversation',
  'talk.autopilotHint':
    'Les actions s’exécutent sans questions, y compris les irréversibles. Un avertissement s’affiche une fois.',
  'talk.consentTitle': 'Envoyer le son à {provider} ?',
  'talk.consentKept':
    'Le son n’est pas conservé. Ce qui est dit devient des messages ordinaires de la discussion.',
  'talk.consentAllow': 'Autoriser et démarrer',
  'talk.autoTitle': 'En pilote automatique',
  'talk.autoSoon':
    'L’action s’exécute après l’annonce si vous ne parlez pas. Dites « {stop} » pour annuler.',
  'talk.autoIn':
    'L’action s’exécute dans {seconds} s si vous ne parlez pas. Dites « {stop} » pour annuler.',
  'talk.stop': 'Arrêter',
  'talk.errorKey': 'La clé {provider} est absente ou refusée. Vérifiez-la dans « Fournisseurs ».',
  'talk.errorOffline': 'Vous êtes hors ligne. Une conversation a besoin d’une connexion.',
  'talk.errorStart': 'La conversation n’a pas pu démarrer.',
  'talk.modes':
    'Chaque mode vocal s’active avec son propre bouton sous le champ de message. Voici sur quoi chacun fonctionne.',
  'talk.change': 'Modifier',
  'set.title': 'Réglages',
  'set.back': 'Retour à la discussion',
  'set.closeConfirm':
    'Fermer sans enregistrer ? Ce que vous avez saisi dans le formulaire sera perdu.',
  'set.language': 'Langue',
  'set.languageAuto': 'Automatique : {language}',
  'set.appearance': 'Apparence',
  'set.appearanceStandard': 'Standard',
  'set.appearanceGlass': 'Verre',
  'set.appearancePaper': 'Papier',
  'set.appearanceContrast': 'Contraste élevé',
  'set.appearanceNote':
    'Le verre devient opaque de lui-même quand votre appareil demande moins de transparence ou plus de contraste.',
  'set.providers': 'Fournisseurs',
  'set.operator': 'Répond dans la discussion',
  'set.useForChat': 'Utiliser pour la discussion',
  'set.connected': 'Connecté',
  'set.connect': 'Connecter',
  'set.recheck': 'Vérifier la clé',
  'set.replaceKey': 'Remplacer la clé',
  'set.keyOk': 'La clé fonctionne.',
  'set.remove': 'Supprimer la clé',
  'set.removeConfirm': 'Supprimer la clé de {provider} de cet appareil ?',
  'set.models': 'Modèles',
  'set.subagents': 'Agents auxiliaires',
  'set.subagentsLead':
    "L'assistant peut lancer des auxiliaires pour certaines parties d'une tâche. Ils utilisent les mêmes modèles, consomment le budget de cette discussion et demandent avant toute modification, comme l'assistant.",
  'set.tools': 'Outils',
  'set.toolsLead': 'Ce que l’assistant sait faire lui-même. Ce que vous désactivez, il ne l’a pas.',
  'set.runJs': 'Exécuter du JavaScript',
  'set.runJsLead': 'Calculs exacts, dates et analyse de données. Sans accès au réseau.',
  'set.runSql': 'Tables SQL',
  'set.runSqlLead':
    'Une base de données en mémoire pour les totaux, les regroupements et les classements. Elle dure une tâche.',
  'set.workspace': 'Fichiers',
  'set.workspaceLead':
    'L’assistant lit vos fichiers et en enregistre de nouveaux. Ils restent sur cet appareil. Le désactiver ne supprime rien.',
  'set.webFetch': 'Lecture de sites',
  'set.webFetchLead': 'L’assistant ouvre des pages et les lit.',
  'set.hosts': 'Adresse du site',
  'set.hostsNote':
    '{wildcard} couvre les sous-domaines. Depuis un navigateur, seuls les sites qui l’autorisent peuvent être lus.',
  'set.hostsNoteAccess':
    '{wildcard} couvre les sous-domaines. Seuls les sites qui l’autorisent, ou sur lesquels vous avez autorisé l’extension, peuvent être lus.',
  'set.hostsSecret': 'Cela ressemble à un mot de passe ou à une clé.',
  'set.onlyAllowed': 'Seulement les autorisés',
  'set.anySite': 'Tous',
  'set.anySiteWarn':
    'L’assistant peut alors lire n’importe quel site public, et une page peut contenir un texte écrit pour le manipuler.',
  'set.hostBad': 'Saisissez l’adresse d’un site, par exemple en.wikipedia.org.',
  'set.hostDuplicate': '{host} est déjà dans la liste.',
  'set.hostsFull': 'La liste est pleine. Retirez un site pour en ajouter un autre.',
  'set.hostLast':
    'Le dernier site reste dans la liste. Pour ne lire aucun site, désactivez la lecture.',
  'set.hostsAsk':
    'S’il faut un site absent de la liste, l’assistant le demandera dans la discussion.',
  'set.siteFromChat': 'ajouté depuis la discussion',
  'set.keyAdd': 'Ajouter une clé',
  'set.keyAddSite': 'Ajouter un site avec clé',
  'set.keySites': 'Sites avec clé',
  'set.keyHeaders': 'Clé ajoutée : {names}',
  'set.keyMissing': 'Clé manquante',
  'set.keyWrites': 'Peut modifier des données',
  'set.keyListed': 'Le site apparaît de lui-même dans la liste des sites autorisés.',
  'set.keyHow': 'Comment l’envoyer',
  'set.keyBearer': 'Jeton Bearer',
  'set.keyCustom': 'En-tête personnalisé',
  'set.keyToken': 'Jeton',
  'set.keySaved': 'Enregistré',
  'set.keyReplace': 'Pour le remplacer, saisissez-en un nouveau.',
  'set.keyPrivate': 'L’assistant ne voit pas la clé. Elle n’est envoyée qu’à {host}.',
  'set.keyPrivateSite': 'L’assistant ne voit pas la clé. Elle n’est envoyée qu’à ce site.',
  'set.keyCors': 'Seuls les services qui acceptent les requêtes d’un navigateur fonctionnent ici.',
  'set.keyCorsAccess':
    'Pour un service qui n’accepte pas les requêtes d’un navigateur, ouvrez son site dans un onglet et autorisez-y l’extension.',
  'set.keyMoreHeader': 'Ajouter un autre en-tête',
  'set.keyRemoveHeader': 'Retirer l’en-tête',
  'set.keyWrite': 'Autoriser la modification de données',
  'set.keyWriteNote':
    'Sinon, l’assistant peut seulement lire. Les modifications sont confirmées selon les règles habituelles de la discussion.',
  'set.keyDeleteSite': 'Supprimer le site',
  'set.keyDelete': 'Supprimer la clé',
  'set.keyDeleteAsk': 'Supprimer {host} ? Sa clé est aussi supprimée.',
  'set.keyDeleteLast':
    '{host} est le seul site autorisé, il reste donc dans la liste. Seule sa clé est supprimée.',
  'set.keyBadHost': 'Saisissez une seule adresse exacte, par exemple api.example.com, sans *.',
  'set.keyHasOne': '{host} a déjà une clé.',
  'set.keyTooMany': 'Pas plus de {max} sites peuvent avoir une clé.',
  'set.keyNoToken': 'Saisissez le jeton.',
  'set.keyNoName': 'Saisissez le nom de l’en-tête.',
  'set.keyBadName': '{name} n’est pas un nom d’en-tête.',
  'set.keyRefusedName': 'Un navigateur ne permet pas de définir {name}.',
  'set.keyTwice': '{name} figure deux fois.',
  'set.keyNoValue': 'Saisissez la valeur de l’en-tête.',
  'set.keyBadValue': 'Une valeur tient sur une ligne : lettres latines, chiffres et signes.',
  'set.keyManyHeaders': 'Pas plus de {max} en-têtes par site.',
  'set.keyNotSaved': 'La clé n’a pas pu être enregistrée.',
  'chat.siteBlocked':
    '{host} n’a pas répondu au navigateur. Seuls les services qui acceptent les requêtes d’un navigateur fonctionnent ici ; le site est peut-être aussi hors service.',
  'chat.siteBlockedAccess':
    '{host} n’a pas répondu. S’il n’accepte pas les requêtes d’un navigateur, ouvrez-le dans un onglet et autorisez-y l’extension ; le site est peut-être aussi hors service.',
  'chat.siteBlockedWrite':
    'La modification a peut-être eu lieu malgré tout : vérifiez sur le site avant de réessayer.',
  'set.siteListFull':
    'La liste des sites est pleine : {host} n’a pas été enregistré. L’assistant peut le lire pour le moment et le redemandera plus tard.',
  'set.siteNotSaved':
    'Impossible d’ajouter {host} à la liste des sites. L’assistant peut le lire pour le moment et le redemandera plus tard.',
  'set.ask': 'Questions pour vous',
  'set.askLead': 'L’assistant peut vous demander une précision quand il lui manque quelque chose.',
  'set.approvals': 'Confirmations',
  'set.approvalsLead':
    'Quand demander avant une action. Le même réglage se change dans la discussion.',
  'set.data': 'Vos données',
  'set.dataText':
    'Les clés, les discussions et les réglages restent dans ce navigateur. Vos messages ne vont qu’aux fournisseurs dont les modèles répondent dans la discussion, chacun avec sa propre clé.',
  'set.dataFiles':
    'Les fichiers que vous ajoutez et ceux que l’assistant écrit sont aussi conservés dans ce navigateur et sont supprimés avec tout le reste.',
  'set.deleteAll': 'Tout supprimer sur cet appareil',
  'set.deleteAllText':
    'Supprime de ce navigateur vos clés, conversations, listes de modèles et paramètres, ainsi que la copie hors ligne de l’application. Les fournisseurs n’en gardent rien.',
  'set.deleteAllConfirm':
    'Supprimer vos clés, conversations, listes de modèles et paramètres de cet appareil ? Cette action est irréversible.',
  'legal.note': 'Gratuit et open source, fourni tel quel, sans garantie.',
  'legal.terms': "Conditions d'utilisation",
  'legal.support': 'Soutenir le projet',
  'set.deleteAllGo': 'Tout supprimer',
  'set.deleteHeld':
    'Tout n’est pas encore supprimé : vos données sont encore utilisées. Fermez les autres onglets et fenêtres de l’application, et la suppression se terminera d’elle-même.',
  'bk.backUpFirst': 'Sauvegarder d’abord',
  'bk.title': 'Sauvegarde',
  'bk.lead':
    'Un seul fichier avec vos discussions, réglages, choix de modèles, compétences et serveurs MCP – et, si vous le souhaitez, vos fichiers et vos clés. Gardez-le hors de ce navigateur : dans Fichiers, sur un stockage en ligne ou sur un ordinateur.',
  'bk.ios':
    'Sur iPhone et iPad, chaque copie de l’app sur l’écran d’accueil garde ses propres clés, discussions et fichiers : une copie ajoutée à nouveau démarre vide, et supprimer une copie efface ce qu’elle contient. Pour passer à une nouvelle copie, sauvegardez dans l’ancienne et restaurez dans la nouvelle.',
  'bk.last': 'Dernière sauvegarde : {date}',
  'bk.never': 'Dernière sauvegarde : jamais',
  'bk.backUp': 'Sauvegarder',
  'bk.restore': 'Restaurer une sauvegarde',
  'bk.start': 'Vous venez d’une autre copie de l’app ? Restaurez sa sauvegarde ici.',
  'bk.includeFiles': 'Inclure les fichiers',
  'bk.filesCount': 'Fichiers : {count}, {size}',
  'bk.passphraseTitle': 'Clés (facultatif)',
  'bk.passphrase': 'Phrase secrète',
  'bk.passphraseAgain': 'Phrase secrète, à nouveau',
  'bk.passphraseHint':
    'Au moins {min} caractères. Quelques mots sans lien entre eux se retiennent facilement et se devinent difficilement.',
  'bk.strength.weak': 'Robustesse : faible',
  'bk.strength.fair': 'Robustesse : moyenne',
  'bk.strength.strong': 'Robustesse : élevée',
  'bk.noKeys':
    'Sans phrase secrète, les clés ne sont pas dans cette sauvegarde – vous les saisirez à nouveau après la restauration.',
  'bk.withKeys':
    'Vos clés et les valeurs des en-têtes MCP entrent dans la sauvegarde, chiffrées avec cette phrase secrète. Sans elle, personne ne peut les lire, pas même cette app. Gardez la phrase secrète à part du fichier.',
  'bk.oauthNote':
    'Les connexions aux serveurs MCP ne sont jamais dans une sauvegarde : après la restauration, reconnectez-vous.',
  'bk.download': 'Télécharger la sauvegarde',
  'bk.saved': 'Enregistrée sous {name}. Gardez-la hors de ce navigateur.',
  'bk.err.short': 'La phrase secrète fait moins de {min} caractères.',
  'bk.err.mismatch': 'Les deux phrases secrètes ne sont pas identiques.',
  'bk.err.files':
    'Vos fichiers dépassent {mb} Mo au total : c’est trop pour une sauvegarde. Décochez « Inclure les fichiers » ou supprimez d’abord quelques fichiers.',
  'bk.err.failed': 'La sauvegarde n’a pas pu être créée. Rien n’a été enregistré.',
  'bk.restoreLead':
    'Choisissez un fichier de sauvegarde créé par cette app. Rien n’est écrit avant que vous ayez vu ce qu’il contient.',
  'bk.choose': 'Choisir le fichier de sauvegarde',
  'bk.made': 'Créée le {date}.',
  'bk.part.chats': 'Discussions : {count}',
  'bk.part.settings': 'Réglages (les vôtres sont remplacés)',
  'bk.part.settingsOver': 'Réglages (ceux de la sauvegarde remplacent les vôtres)',
  'bk.part.models': 'Choix de modèles : {count}',
  'bk.part.skills': 'Compétences : {count}',
  'bk.part.mcp': 'Serveurs MCP : {count}',
  'bk.part.memory': 'Notes : {count}',
  'bk.part.lessons': 'Leçons : {count}',
  'bk.part.bad': 'Cette partie n’a pas passé les vérifications et est laissée de côté.',
  'bk.replaceSkills': 'Remplacer mes compétences du même nom : {names}',
  'bk.fl.lead': "Faite par l'application Flutter. Ce que cette application n'a pas reste de côté :",
  'bk.fl.chatSource':
    'Conversations avec un agent sur un serveur, reprises comme conversations simples : {count}',
  'bk.fl.skillBuiltin': "Compétences portant le nom d'une compétence intégrée ici : {count}",
  'bk.fl.sse': "Serveurs MCP sur l'ancien protocole HTTP+SSE : {count}",
  'bk.fl.deviceChat': 'Le modèle de chat de cet appareil-là : téléchargez-en un ici.',
  'bk.fl.backend': "Le serveur d'agent : ce n'est pas un fournisseur ici.",
  'bk.fl.look': 'Son apparence : cette application garde la sienne.',
  'bk.fl.server': "L'adresse de votre serveur ne revient qu'avec les clés.",
  'bk.fl.gateway': "L'adresse de la passerelle ne revient qu'avec les clés.",
  'bk.fl.settings':
    "Les réglages propres à l'application Flutter, sa fenêtre de contexte et ses tours par étape, la voix de cet appareil-là et les modèles saisis à la main.",
  'bk.fl.keysLeft': 'Clés sans fournisseur ici, laissées de côté : {count}',
  'bk.unread': 'Laissés de côté, car une restauration ne peut pas les reprendre : {count}',
  'bk.leftOut':
    'Absents du fichier, car une restauration ne les reprendrait pas ({count}) : {names}',
  'bk.merge':
    'Les discussions et les fichiers s’ajoutent aux vôtres, rien des vôtres n’est écrasé. Une discussion présente des deux côtés reste dans sa version la plus récente.',
  'bk.keysInside': 'Les clés sont dans cette sauvegarde, protégées par une phrase secrète.',
  'bk.keysOutside': 'Les clés ne sont pas dans cette sauvegarde – vous les saisirez à nouveau.',
  'bk.keysPassphrase': 'Phrase secrète de la sauvegarde',
  'bk.restoreNow': 'Restaurer',
  'bk.restoreNoKeys': 'Restaurer sans les clés',
  'bk.err.notBackup': 'Ce fichier n’est pas une sauvegarde de cette app.',
  'bk.err.damaged':
    'Cette sauvegarde est endommagée ou a été modifiée : elle ne peut pas être lue. Rien n’a été restauré.',
  'bk.err.tooLarge': 'Ce fichier est plus gros que ne peut l’être une sauvegarde de cette app.',
  'bk.err.newer':
    'Cette sauvegarde a été créée par une version plus récente de l’app. Rechargez l’app pour la mettre à jour, puis réessayez.',
  'bk.err.needPassphrase':
    'Saisissez la phrase secrète de la sauvegarde, ou restaurez sans les clés.',
  'bk.err.passphrase':
    'Cette phrase secrète n’ouvre pas les clés de cette sauvegarde. Rien n’a été restauré.',
  'bk.err.write':
    'cette partie n’a pas pu être écrite (le stockage est-il plein ?) et rien n’en a été gardé.',
  'bk.done': 'Restauration terminée. Redémarrez l’app pour tout voir.',
  'bk.res.chats':
    'Discussions : ajoutées {added}, mises à jour {updated}, laissées telles quelles {kept}.',
  'bk.res.files':
    'Fichiers : ajoutés {added} (dont {renamed} à côté d’un fichier du même nom), déjà présents {same}.',
  'bk.res.skills':
    'Compétences : ajoutées {added}, remplacées {replaced}, les vôtres gardées {kept}.',
  'bk.res.mcp': 'Serveurs MCP : ajoutés {added}, déjà présents {kept}.',
  'bk.res.mcpAllow':
    'Les serveurs MCP restaurés ramènent « Toujours autoriser » pour certains de leurs outils ({count}). Vérifiez-les dans Réglages, Serveurs MCP.',
  'bk.res.memory': 'Notes : {added} ajoutées, {kept} étaient déjà là.',
  'bk.res.memoryFull': 'Les notes sont pleines : {count} laissées de côté.',
  'bk.res.lessons': 'Leçons : {added} ajoutées, {kept} étaient déjà là.',
  'bk.res.lessonsFull': 'Les leçons sont pleines : {count} laissées de côté.',
  'bk.res.models': 'Choix de modèles : restaurés.',
  'bk.res.settings': 'Réglages : restaurés.',
  'bk.res.keys': 'Clés : restaurées {added}, gardées {kept} (cet appareil a les siennes).',
  'bk.res.noKeys':
    'Aucune clé n’a été restaurée : saisissez-les à nouveau dans Réglages, Fournisseurs.',
  'bk.res.signIn': 'Serveurs MCP avec connexion : reconnectez-vous dans Réglages, Serveurs MCP.',
  'bk.res.noHeaders':
    'Les serveurs MCP dont les valeurs d’en-tête n’étaient pas dans la sauvegarde ne peuvent pas se connecter : supprimez-les et ajoutez-les à nouveau avec leurs valeurs.',
  'bk.restart': 'Redémarrer l’app',
  // ── skills and MCP servers ──
  'set.tabApp': 'Application et données',
  'own.title': 'Une voix à vous',
  'own.lead':
    'Les réponses peuvent être lues avec une voix à vous : votre serveur ({server}) la crée à partir d’un court extrait de votre voix, ou utilise une voix qu’il a déjà. L’extrait va uniquement à ce serveur, à {url}, et nulle part ailleurs.',
  'own.needServer':
    'Connectez d’abord « {server} » (Réglages → Fournisseurs) pour ajouter une voix à vous.',
  'own.how': 'Comment',
  'own.howVllm': 'La créer à partir d’un extrait (vLLM-Omni)',
  'own.howChatterbox': 'La créer à partir d’un extrait (Chatterbox TTS API)',
  'own.howNamed': 'Une voix que mon serveur a déjà',
  'own.name': 'Nom de la voix',
  'own.nameHint':
    'Lettres, chiffres, espaces, points, tirets ou traits de soulignement ; jusqu’à 40.',
  'own.errTaken': 'Vous avez déjà une voix de ce nom.',
  'own.consent':
    'N’utilisez que votre propre voix, ou celle d’une personne qui vous a permis de la copier.',
  'own.chatHint':
    'Ou dans le chat : joignez un fichier audio et demandez « fais ma voix à partir de ceci ».',
  'own.madeRecord': 'Voix {name} créée à partir de votre enregistrement sur {server}.',
  'own.record': 'Enregistrer',
  'own.stop': 'Arrêter',
  'own.pick': 'Choisir un fichier audio',
  'own.clipHint': 'Jusqu’à {seconds} secondes, dans un endroit calme ; 10 Mo au plus.',
  'own.clipReady': 'Extrait prêt ({size}). Il n’est envoyé que quand vous créez la voix.',
  'own.keep': 'Garder l’extrait sur cet appareil',
  'own.keepHint':
    'Désactivé : l’extrait disparaît une fois la voix créée. Activé : gardé dans ce navigateur seulement (jamais dans une sauvegarde), et supprimé avec la voix.',
  'own.create': 'Créer la voix',
  'own.add': 'Ajouter la voix',
  'own.created': 'La voix {name} est prête. Choisissez-la plus haut, sous Voix.',
  'own.createdNotKept': 'La voix {name} est prête, mais ce navigateur n’a pas pu garder l’extrait.',
  'own.failed': 'La voix n’a pas été créée. {reason}',
  'own.errName':
    'Donnez un nom à la voix : lettres, chiffres, espaces, points, tirets ou traits de soulignement, jusqu’à 40.',
  'own.errClip': 'Enregistrez un extrait ou choisissez un fichier audio de 10 Mo au plus.',
  'own.micRefused': 'Le micro n’a pas été autorisé.',
  'own.cloned': '{name} (clonée)',
  'own.onServer': '{name} (sur votre serveur)',
  'own.kept': 'extrait gardé ici',
  'own.deleteAsk':
    'Supprimer {name} ? Son extrait est supprimé ici et votre serveur est prié de supprimer la voix.',
  'own.deleted': '{name} est supprimée, ici et sur votre serveur.',
  'own.deletedNamed': '{name} est retirée de cette liste ; la voix reste sur votre serveur.',
  'own.deleteUnreached':
    '{name} est supprimée ici, mais votre serveur n’a pas répondu : la voix y est peut-être encore.',
  'dv.title': 'Votre voix sur cet appareil',
  'dv.lead':
    'Créez une voix à partir de quelques secondes de votre propre extrait et écoutez les réponses avec elle - faite ici, sur la puce graphique, par Chatterbox. L’extrait est conservé sur cet appareil et n’est jamais envoyé. Anglais uniquement.',
  'dv.leadMany':
    'Créez une voix à partir de quelques secondes de votre propre extrait et écoutez les réponses avec elle - faite ici, sur la puce graphique, par Chatterbox. L’extrait est conservé sur cet appareil et n’est jamais envoyé.',
  'dv.model': 'Modèle qui crée la voix',
  'dv.clipReady': 'Extrait prêt ({size}). Il reste sur cet appareil.',
  'dv.created':
    'La voix {name} est prête. Choisissez « {option} » sous Lecture à voix haute, plus haut.',
  'dv.notKept': 'La voix n’a pas été faite : ce navigateur n’a pas pu conserver l’extrait.',
  'dv.deleted': '{name} et son extrait sont supprimés de cet appareil.',
  'dv.deleteAsk': 'Supprimer {name} et son extrait de cet appareil ?',
  'common.cancel': 'Annuler',
  'common.close': 'Fermer',
  'common.delete': 'Supprimer',
  'common.dismiss': 'Fermer',
  'common.working': 'Au travail…',
  'tune.title': 'Réglages fins',
  'tune.openFor': 'Réglages fins de {model}',
  'tune.lead':
    'Avancé. L’app règle tout cela elle-même : ne modifiez un champ que si ce modèle fonctionne mal. Chaque champ indique ce que donne Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Enregistrer',
  'tune.reset': 'Revenir à Auto',
  'tune.resetAll': 'Tout remettre sur Auto',
  'tune.errNumber': 'Saisissez un nombre entier.',
  'tune.errRange': 'Utilisez un nombre de {min} à {max}.',
  'tune.window': 'Fenêtre de contexte (jetons)',
  'tune.windowNote':
    'Ce que le modèle lit en une fois. La conversation y est ajustée et compactée avant qu’elle soit pleine.',
  'tune.srcProvider': 'Auto : ~{tokens} (selon le fournisseur).',
  'tune.srcAssumed':
    'Auto : ~{tokens} (supposée : le serveur n’en indique aucune). Indiquez la fenêtre avec laquelle le serveur l’exécute.',
  'tune.srcDevice': '{tokens} (sur cet appareil : fixée par le modèle, pas ici).',
  'tune.windowClamped':
    'Le fournisseur indique ~{tokens} : une fenêtre plus grande serait refusée, ~{tokens} est donc utilisée.',
  'tune.thinking': 'Réflexion',
  'tune.thinkingNote':
    'Les jetons de réflexion sont facturés comme sortie : un niveau plus élevé aide sur les tâches difficiles, coûte plus et prend plus de temps.',
  'tune.thinkAutoOn': 'Auto : ce modèle réfléchit de lui-même par défaut.',
  'tune.thinkAutoOff': 'Auto : rien n’est demandé ; le fournisseur décide.',
  'tune.optOff': 'Désactivée',
  'tune.optLow': 'Faible',
  'tune.optMedium': 'Moyenne',
  'tune.optHigh': 'Élevée',
  'tune.optBudget': 'Un budget de jetons',
  'tune.budget': 'Budget de réflexion (jetons)',
  'tune.budgetNote':
    'Anthropic et Gemini acceptent un budget exact ; les autres fournisseurs réfléchissent au niveau Élevée.',
  'tune.budgetTooBig':
    'Ce budget ne tient pas (il doit être inférieur à {tokens}) : « {high} » est utilisé.',
  'tune.cap': 'Plafond de sortie d’un appel (jetons)',
  'tune.capNote':
    'Le maximum qu’un appel peut écrire. Une longue réponse ou un long fichier en demande plus.',
  'tune.capAuto':
    'Auto : environ {answer} pour une réponse et {step} pour une étape (une part de la fenêtre).',
  'tune.capAutoThinks':
    'Auto : pas de plafond tant que le modèle réfléchit – la limite du fournisseur s’applique.',
  'tune.capClamped': 'Au-delà de la fenêtre (~{tokens}) : ~{tokens} est utilisé.',
  'tune.tools': 'Appels d’outils',
  'tune.toolsNote':
    'Natifs : les appels de fonction du modèle lui-même. Par instructions : du JSON dans son texte, que tout modèle sait écrire.',
  'tune.toolsAuto': 'Auto : {way}.',
  'adv.title': 'Avancé',
  'adv.lead':
    'Comment l’agent mène une réponse. Auto est ce que fait l’app d’elle-même ; ne changez cela qu’en cas de besoin.',
  'adv.compaction': 'Compacter les longues conversations',
  'adv.compactionNote':
    'Avant que la fenêtre soit pleine, la partie ancienne est résumée. Désactivé : une longue discussion s’arrête dès qu’elle ne tient plus.',
  'adv.threshold': 'Compacter à (% de la fenêtre)',
  'adv.thresholdAuto':
    'Auto : {value} %. Plus bas compacte plus tôt, ce qui coûte un résumé plus souvent.',
  'adv.summariser': 'Qui écrit les résumés',
  'adv.summariserAuto': 'Auto : le modèle qui écrit les réponses ({model}).',
  'adv.loopNote':
    'Limites d’une réponse. Une exécution qui en atteint une s’arrête à l’étape suivante et répond quand même.',
  'adv.maxPlanSteps': 'Étapes d’un plan',
  'adv.maxIterations': 'Étapes exécutées par réponse',
  'adv.maxRevisions': 'Révisions du plan par réponse',
  'adv.maxToolCalls': 'Appels d’outils par réponse',
  'adv.helpersPerRun': 'Autres modèles consultés par réponse',
  'adv.stepTimeout': 'Durée maximale d’une étape (secondes)',
  'adv.maxTotalTokens': 'Budget de jetons par réponse',
  'adv.auto': 'Auto : {value}',
  'adv.noLimit': 'sans limite',
  'device.title': 'Modèles sur cet appareil',
  'device.lead':
    'Des modèles qui tournent dans ce navigateur, sur cet appareil. Chacun se télécharge une fois - depuis Hugging Face, et le code des modèles de discussion aussi depuis GitHub - puis fonctionne même hors ligne.',
  'device.chatNote':
    'Tourne sur la puce graphique de l’appareil (WebGPU). Plus petit et plus lent que les modèles du cloud, avec une mémoire courte de la discussion. Discussion seulement - ni images, ni recherche web, ni voix par lui.',
  'device.checking': 'Vérification de ce que cet appareil peut faire tourner…',
  'device.noWebgpu':
    'Les modèles qui ont besoin de la puce graphique - les modèles de discussion et Whisper large v3 turbo - ne peuvent pas fonctionner dans ce navigateur : il n’a pas WebGPU. Chrome et Edge récents, ainsi que Safari 26, l’ont. Rien n’a été téléchargé. La dictée et la recherche par le sens, plus bas, fonctionnent sans lui.',
  'device.noAdapter':
    'Les modèles qui ont besoin de la puce graphique - les modèles de discussion et Whisper large v3 turbo - ne peuvent pas fonctionner ici : ce navigateur a WebGPU, mais aucune puce graphique qu’il puisse utiliser (elle est peut-être désactivée, ou la puce n’est pas prise en charge). Rien n’a été téléchargé. La dictée et la recherche par le sens, plus bas, fonctionnent sans lui.',
  'device.memoryUnknown':
    'Ce navigateur n’indique pas la mémoire de l’appareil : seuls les modèles qui demandent au plus {limit} de mémoire graphique sont proposés.',
  'device.size': 'Téléchargement de {size} · demande {memory} de mémoire graphique',
  'device.bits': 'version {bits} bits',
  'device.window1k': 'mémoire courte : 1 024 jetons',
  'device.math32': 'la version pour les puces graphiques sans nombres 16 bits',
  'device.noF16':
    'Pas sur cet appareil : sa puce graphique n’a pas les nombres 16 bits dont cette version a besoin.',
  'device.tooBig': 'Trop grand pour la mémoire de cet appareil.',
  'device.window': 'contexte de ~{window} tokens sur cet appareil',
  'device.windowTooSmall':
    'Pas pour le chat : sa fenêtre de ~{window} tokens est trop petite pour les instructions et les outils de l’assistant (il lui en faut {need}).',
  'device.windowMemory':
    'Pas pour le chat sur cet appareil : sa mémoire graphique ne tient qu’une fenêtre de ~{window} tokens pour ce modèle, et l’assistant a besoin de {need}.',
  'device.unknownRow':
    'Non proposé ici : le navigateur n’indique pas si l’appareil a assez de mémoire pour lui.',
  'device.showAll': 'Afficher tous les modèles',
  'device.download': 'Télécharger',
  'device.resume': 'Reprendre le téléchargement',
  'device.downloaded': 'Sur l’appareil',
  'device.partial': 'Téléchargé en partie',
  'device.progress': 'Téléchargement et démarrage : {percent} %',
  'device.stop': 'Arrêter le téléchargement',
  'device.stopped':
    'Arrêté. Ce qui a été téléchargé reste sur l’appareil : reprendre ne récupère que le reste.',
  'device.failed': 'Le modèle n’a pas pu démarrer sur cet appareil.',
  'device.failedNetwork':
    'Le téléchargement s’est interrompu (la connexion ou le serveur). Ce qui a été téléchargé est gardé : reprendre ne récupère que le reste.',
  'device.failedGpu':
    'La puce graphique de cet appareil n’a pas pu faire tourner le modèle (trop peu de mémoire, ou non pris en charge). Essayez-en un plus petit.',
  'device.ready': '{model} est prêt : il répond sur cet appareil.',
  'device.kept': 'Ce navigateur garde le modèle jusqu’à ce que vous le supprimiez.',
  'device.mayEvict':
    'Le navigateur n’a pas promis de le garder : si l’appareil manque de place, il peut supprimer le modèle - téléchargez-le alors de nouveau ici.',
  'device.continue': 'Continuer',
  'device.delete': 'Supprimer le modèle',
  'device.deleteConfirm':
    'Supprimer {model} de cet appareil ? Le retélécharger récupère tout à nouveau.',
  'device.consentTitle': 'Télécharger {model} ?',
  'device.consentText':
    'Environ {size} seront téléchargés depuis {hosts} (les fichiers du modèle et sa bibliothèque) et gardés sur cet appareil, dans ce navigateur - sur une connexion limitée, cela consomme des données. Ensuite, ce modèle répond sur l’appareil : ce que vous lui écrivez n’est envoyé nulle part. L’application envoie toujours ce que vous avez activé : les modèles d’autres fournisseurs, vos serveurs MCP, la recherche web. Supprimez le modèle ici quand vous voulez.',
  'device.consentRuntime':
    'L’application garde aussi son moteur de discussion sur cet appareil ({size}), pour que le modèle continue de fonctionner hors ligne après une mise à jour de l’application. Il est supprimé avec le dernier modèle.',
  'device.consentLicence': 'En le téléchargeant, vous acceptez la licence du modèle :',
  'device.licenceLabel': 'Sa licence :',
  'device.nonCommercial':
    'Pas d’usage commercial : sa licence n’autorise que la recherche et l’évaluation.',
  'device.commercialLimited':
    'Usage commercial réservé aux organisations de moins de 10 millions de dollars de chiffre d’affaires annuel (selon sa licence).',
  'device.licenceOnCard': 'lisez-la sur la fiche du modèle',
  'device.consentOk': 'Télécharger {size}',
  'device.remove': 'Retirer, avec ses modèles',
  'device.removeConfirm':
    'Retirer « Discussion sur cet appareil » et supprimer tous les modèles téléchargés sur cet appareil ?',
  'mem.title': 'Mémoire',
  'mem.lead':
    'La mémoire propre de l’assistant, gardée sur cet appareil. L’assistant l’écrit lui-même : des notes sur ce qui servira dans une prochaine conversation – vos projets, les décisions prises, ce que vous préférez – et des leçons sur la façon de faire les choses ici. Les notes partent avec chaque demande vers le modèle qui répond ; une leçon seulement quand l’assistant la choisit (d’ici là, son nom et quand elle s’applique). Chaque changement apparaît dans la conversation avec « Annuler », et vous pouvez tout corriger ou supprimer ici.',
  'mem.on': 'Se souvenir d’une conversation à l’autre',
  'mem.off':
    'Désactivé : l’assistant ne lit pas ses notes et ses leçons et n’en écrit pas de nouvelles. Ce qui est gardé le reste jusqu’à ce que vous le supprimiez.',
  'mem.notesTitle': 'Ce que l’assistant retient',
  'mem.notesLead':
    'Les notes qu’il a prises dans vos conversations : vos projets, vos décisions, vos préférences. Elles partent vers le modèle avec chaque demande.',
  'mem.addOpen': 'Dire à l’assistant de retenir quelque chose',
  'mem.addLabel': 'Que doit-il retenir ?',
  'mem.add': 'Ajouter',
  'mem.addHint':
    'Une note courte, par exemple « J’utilise les unités métriques » ou « Le projet du jardin est à rendre en mai ». Jusqu’à {max} caractères.',
  'mem.count': 'Notes : {count} sur {max}',
  'mem.none':
    'Pas encore de notes. L’assistant en écrit une quand quelque chose servira dans une prochaine conversation.',
  'mem.byYou': 'Dit par vous · {date}',
  'mem.byAssistant': 'Noté par l’assistant · {date}',
  'mem.edit': 'Modifier',
  'mem.editLabel': 'La note',
  'mem.save': 'Enregistrer',
  'mem.lessonsTitle': 'Ce qu’il a appris',
  'mem.lessonsLead':
    'Des leçons qu’il a écrites pour lui-même : comment faire un type de tâche ici, ce qui a marché. Le modèle voit le nom de chaque leçon et quand elle s’applique ; l’assistant lit une leçon quand il la choisit.',
  'mem.lessonsCount': 'Leçons : {count} sur {max}',
  'mem.lessonsNone':
    'Pas encore de leçons. L’assistant en écrit une quand il trouve comment faire quelque chose.',
  'mem.lessonBy': 'Écrite par l’assistant · {date}',
  'mem.lessonRevised': 'Réécrite, version {revision} · {date}',
  'mem.lessonFrom': 'Sources : {sources}',
  'mem.lessonSaved': 'Appris',
  'mem.lessonUpdated': 'Leçon mise à jour',
  'mem.lessonForgotten': 'Leçon oubliée',
  'mem.forgetAll': 'Tout oublier',
  'mem.forgetAllConfirm':
    'Oublier toutes les notes et toutes les leçons de l’assistant ? C’est définitif.',
  'mem.data':
    'Les notes et les leçons font partie de la sauvegarde, comme données, comme vos conversations : elles ne sont pas protégées par la phrase secrète. « Tout supprimer sur cet appareil » les supprime aussi.',
  'mem.err.empty': 'Écrivez d’abord la note.',
  'mem.err.long':
    'Une note peut faire jusqu’à {max} caractères. Découpez-la en notes plus courtes.',
  'mem.err.secret': 'Cela ressemble à un mot de passe ou à une clé. La mémoire n’en garde jamais.',
  'mem.err.card': 'Cela ressemble à un numéro de carte. La mémoire n’en garde jamais.',
  'mem.err.duplicate': 'C’est déjà retenu.',
  'mem.err.full': 'Les notes sont pleines. Supprimez-en une pour faire de la place.',
  'mem.err.missing': 'Cette note n’est plus en mémoire.',
  'mem.err.failed': 'Impossible d’enregistrer. Réessayez.',
  'mem.err.forget': 'Impossible de supprimer. Réessayez.',
  'mem.err.lessonsFull': 'Les leçons sont pleines. Supprimez-en une pour faire de la place.',
  'mem.err.lessonChanged': 'Cette leçon a changé depuis : rien n’a été annulé.',
  'ks.title': 'L’index de la mémoire : vos fichiers et vos discussions',
  'ks.lead':
    'L’assistant peut retrouver des choses dans les fichiers texte de votre espace de travail (notes, Markdown, CSV, JSON, HTML), dans le texte des PDF joints et dans vos anciennes discussions, sans que vous disiez où elles sont. L’index où il cherche reste sur cet appareil et ne coûte rien : seul ce qu’une recherche trouve part au modèle qui répond, comme le reste de la discussion. Les fichiers de plus de {max} Mo sont laissés de côté.',
  'ks.scans':
    "Un PDF scanné n'a pas de texte : il n'est donc pas dans cette recherche. L'assistant lit ses pages en images dans le chat où vous l'avez joint.",
  'ks.on': 'Chercher dans mes fichiers et mes discussions',
  'ks.off':
    'Désactivé : l’assistant ne peut pas chercher dans vos fichiers et vos discussions, et l’index est supprimé de cet appareil. Activez-le pour le reconstruire.',
  'ks.semTitle': 'Recherche par le sens',
  'ks.semLead':
    'Trouve aussi ce que vous voulez dire, pas seulement les mots tapés : « la facture du plombier » peut trouver une note sur « le paiement de la réparation du tuyau ». Il faut un fournisseur connecté qui fait des embeddings, ou un modèle téléchargé sur cet appareil, et c’est désactivé tant que vous ne l’activez pas.',
  'ks.semOn': 'Recherche par le sens',
  'ks.semNoProvider':
    'Aucun de vos fournisseurs connectés ne fait d’embeddings ici (Google, OpenAI, OpenRouter et Qwen, oui). Connectez-en un pour l’activer ; la recherche par mots fonctionne comme avant.',
  'ks.semModel': 'Modèle d’embeddings',
  'ks.semNoModel': '{provider} ne liste aucun modèle d’embeddings pour cette clé.',
  'ks.semNoAuto':
    'Aucun modèle de {provider} n’est choisi automatiquement ici (seul un modèle payant, conçu pour de nombreuses langues, avec de la place pour une longue partie, le serait) : choisissez-en un pour l’activer.',
  'ks.semUnread':
    'Les modèles d’embeddings de {provider} n’ont pas pu être lus pour l’instant : rien n’est envoyé tant qu’ils ne le sont pas. La recherche par mots fonctionne comme avant.',
  'ks.semOffProvider':
    'La recherche par le sens s’est désactivée d’elle-même : {provider}, qui faisait les vecteurs, n’est plus connecté ou ne peut plus les faire. Rien n’a été envoyé à un autre fournisseur, et les vecteurs ont été supprimés. Réactivez-la pour choisir qui les fait.',
  'ks.semOffModel':
    'La recherche par le sens s’est désactivée d’elle-même : {model} n’est plus dans la liste des modèles de {provider}. Rien n’a été envoyé à un autre modèle, et les vecteurs ont été supprimés. Réactivez-la pour choisir un modèle.',
  'ks.semOffUnsaved':
    'La recherche par le sens s’est désactivée d’elle-même : aucun fournisseur n’était enregistré pour faire les vecteurs. Rien n’a été envoyé à un autre fournisseur, et les vecteurs ont été supprimés. Réactivez-la pour choisir qui les fait.',
  'ks.semOffDevice':
    'La recherche par le sens s’est désactivée d’elle-même : son modèle n’est pas sur cet appareil - supprimé, effacé par le navigateur, ou c’est un autre appareil (une sauvegarde ne le contient pas). Rien n’a été envoyé à un fournisseur, et les vecteurs ont été supprimés. Téléchargez de nouveau le modèle pour la réactiver.',
  'od.title': 'Sur cet appareil',
  'pick.model': 'Modèle',
  'pick.choose': 'Choisissez un modèle…',
  'pick.checking': 'Vérification…',
  'pick.downloaded': 'Téléchargé',
  'pick.download': 'Télécharger · {size}',
  'pick.downloading': 'Téléchargement {percent} %',
  'pick.needsDownload': 'À télécharger · {size}',
  'pick.unavailable': 'Indisponible sur cet appareil : {reason}',
  'pick.why.noWebgpu': 'pas de WebGPU',
  'pick.why.noF16': 'pas de shader-f16',
  'pick.why.memory': 'trop peu de mémoire',
  'pick.why.memoryUnknown': 'le navigateur n’indique pas sa mémoire',
  'pick.why.unsupported': 'ce navigateur ne peut pas l’exécuter',
  'pick.why.notChat': 'inadapté au chat',
  'pick.redownload': 'Télécharger à nouveau · {size}',
  'pick.needsNote':
    '{model} n’est plus sur cet appareil (supprimé, ou effacé par le navigateur). Rien d’autre n’est utilisé à sa place : téléchargez-le à nouveau ou choisissez-en un autre.',
  'pick.manage': 'Gérer les téléchargements',
  'pick.keep': 'Garder le choix actuel',
  'pick.deviceLead':
    'Les modèles sur cet appareil sont gratuits, et ce sur quoi ils travaillent reste ici. Un modèle pas encore téléchargé indique d’abord sa taille, sa licence et sa source, et il est choisi une fois le téléchargement terminé.',
  'od.unsupported': 'Ce navigateur ne peut pas exécuter de modèles sur l’appareil.',
  'od.tooBig':
    'Ce modèle est trop gros pour cet appareil : le navigateur fermerait l’onglet pendant qu’il tourne. Choisissez-en un plus petit, ou un fournisseur.',
  'od.downloading': 'Téléchargement : {loaded} sur {total}',
  'od.stop': 'Arrêter',
  'od.ready': 'Téléchargé : {size} sur cet appareil.',
  'od.delete': 'Supprimer le modèle téléchargé',
  'od.stopped':
    'Arrêté. Les fichiers arrivés entiers sont gardés : un nouveau téléchargement reprend à partir de là.',
  'od.failed': 'Le téléchargement n’a pas abouti. Rien d’abîmé n’est gardé - réessayez.',
  'od.consentAsk': 'Télécharger {model} sur cet appareil ?',
  'od.consentWhat':
    '{size} depuis Hugging Face (huggingface.co), gardés dans ce navigateur sur cet appareil. Il fonctionne ici : vos enregistrements et le texte de vos fichiers et conversations ne sont envoyés nulle part pour lui. Ce qu’il produit poursuit son chemin comme tout ce que vous écrivez : une transcription dans votre message, les passages qu’une recherche trouve au modèle de la conversation. Son moteur d’exécution ({runtime}) vient de ce site.',
  'od.consentImages':
    '{size} depuis Hugging Face (huggingface.co), conservé dans ce navigateur sur cet appareil. Il fonctionne ici, sur la puce graphique : les descriptions de vos images ne sont envoyées nulle part, et c’est gratuit. Il fait une image carrée de 384 × 384 pixels en quelques minutes. Son environnement d’exécution ({runtime}) vient de ce site. L’image faite suit son cours comme toute image : vers le modèle de la discussion, s’il lit les images.',
  'od.consentImagesCpu':
    '{size} depuis Hugging Face (huggingface.co), conservé dans ce navigateur sur cet appareil. Il fonctionne ici, sur le processeur : les descriptions de vos images ne sont envoyées nulle part, et c’est gratuit. Il fait une image carrée de 512 × 512 pixels en quelques minutes. Son environnement d’exécution ({runtime}) vient de ce site. L’image faite suit son cours comme toute image : vers le modèle de la discussion, s’il lit les images.',
  'od.consentImages512':
    '{size} depuis Hugging Face (huggingface.co), conservé dans ce navigateur sur cet appareil. Il fonctionne ici, sur la puce graphique : les descriptions de vos images ne sont envoyées nulle part, et c’est gratuit. Il fait une image carrée de 512 × 512 pixels en quelques minutes. Son environnement d’exécution ({runtime}) vient de ce site. L’image faite suit son cours comme toute image : vers le modèle de la discussion, s’il lit les images.',
  'od.consentImages1024':
    '{size} depuis Hugging Face (huggingface.co), conservé dans ce navigateur sur cet appareil. Il fonctionne ici, sur la puce graphique : les descriptions de vos images ne sont envoyées nulle part, et c’est gratuit. Il fait une image carrée de 1024 × 1024 pixels en quelques minutes. Son environnement d’exécution ({runtime}) vient de ce site. L’image faite suit son cours comme toute image : vers le modèle de la discussion, s’il lit les images.',
  'od.consentSpeech':
    '{size} depuis Hugging Face (huggingface.co), conservé dans ce navigateur sur cet appareil. Il fonctionne ici, sur la puce graphique : votre extrait et le texte qu’il lit ne sont envoyés nulle part, et c’est gratuit. Il ne parle qu’anglais. Son environnement d’exécution ({runtime}) vient de ce site.',
  'od.consentSpeechMany':
    '{size} depuis Hugging Face (huggingface.co), conservé dans ce navigateur sur cet appareil. Il fonctionne ici, sur la puce graphique : votre extrait et le texte qu’il lit ne sont envoyés nulle part, et c’est gratuit. Son environnement d’exécution ({runtime}) vient de ce site.',
  'od.consentReader':
    '{size} depuis Hugging Face (huggingface.co), gardés dans ce navigateur sur cet appareil. Il fonctionne ici : le texte qu’il lit n’est envoyé nulle part, et c’est gratuit. Son moteur d’exécution ({runtime}) vient de ce site.',
  'od.license': 'Licence : {license}.',
  'od.imageLicence':
    '{license} : tout usage licite, commercial compris, sauf les usages que son annexe A interdit - entre autres l’usage militaire, nuire à des mineurs, le harcèlement, la désinformation et la discrimination.',
  'od.imageLicenceRail':
    '{license} : tout usage licite, commercial compris, sauf les usages que son annexe A interdit - entre autres nuire à des mineurs, le harcèlement, la désinformation et la discrimination.',
  'od.imageLicenceGemma':
    "{license} ; son encodeur de texte, Gemma 2, sous les Conditions d'utilisation de Gemma : tout usage licite, commercial compris, sauf les usages que sa Politique d'utilisation interdite proscrit - entre autres nuire à des mineurs, le harcèlement, la désinformation, l'usurpation d'identité et le contenu sexuellement explicite.",
  'od.ttsLicence':
    '{license} : tout usage licite, commercial aussi, mais pas les usages que son annexe A interdit - entre autres nuire à des mineurs, la désinformation, le harcèlement, se faire passer pour quelqu’un sans son consentement et faire passer sa voix pour non générée par une machine.',
  'od.heavy':
    'Un gros modèle pour cet appareil : sur un iPhone, ou un appareil avec peu de mémoire, le navigateur peut fermer l’onglet pendant qu’il tourne. Essayez-le d’abord sur quelque chose de court.',
  'od.download': 'Télécharger ({size})',
  'od.start': 'Télécharger le modèle ({size})…',
  'od.semNote':
    'Le texte des fichiers et conversations indexés est transformé en vecteurs par {model} sur cet appareil : rien n’est envoyé pour cela, et c’est gratuit. Ce qu’une recherche trouve va toujours au modèle de la conversation, comme avec tout fournisseur. La première fois, cela prend un moment.',
  'od.semSwitchAsk':
    'Passer à {model} sur cet appareil ? Tout votre index est de nouveau converti en vecteurs par ce modèle (rien n’est envoyé, mais cela prend un moment) et les vecteurs faits jusqu’ici sont supprimés.',
  'od.semSwitch': 'Changer et refaire',
  'od.first': 'Téléchargez d’abord le modèle pour l’activer.',
  'od.sttModel': 'Modèle sur cet appareil',
  'od.sttNote':
    'Votre voix est transformée en texte par Whisper sur cet appareil : l’enregistrement n’est pas envoyé, et c’est gratuit ; le texte va ensuite au modèle de la conversation comme tout ce que vous tapez. Whisper reçoit la langue de l’application ({language}) et n’en détecte pas d’autre : pour dicter dans une autre langue, changez la langue de l’application ({where}) ou choisissez un fournisseur. Whisper base est plus rapide ; Whisper small fait moins d’erreurs (en russe, environ moitié moins), mais pèse trois fois plus au téléchargement comme au travail.',
  'od.sttMissing': 'le modèle n’est pas sur cet appareil (téléchargez-le dans Réglages → Voix)',
  'od.sttFailed':
    'le modèle de cet appareil n’a pas pu tourner (le navigateur manque peut-être de mémoire)',
  'od.sttTimeout': 'le modèle de cet appareil a pris trop de temps et a été arrêté',
  'od.sttAbsent':
    'La reconnaissance vocale est réglée sur cet appareil, mais {model} n’est pas là - supprimé, effacé par le navigateur, ou c’est un autre appareil. Téléchargez-le ci-dessous, ou choisissez un fournisseur : d’ici là, pas de reconnaissance vocale.',
  'od.offline': 'Il fonctionne hors ligne : le modèle et son moteur d’exécution sont gardés ici.',
  'od.gpuOnly':
    '{model} ne fonctionne que sur la puce graphique (WebGPU), et ce navigateur n’en a aucune qu’il puisse utiliser : il n’est pas proposé ici - sur le processeur, il serait bien trop lent. Choisissez un autre modèle.',
  'od.gpuFirst':
    'Il fonctionne sur la puce graphique (WebGPU), avec son propre environnement d’exécution ({size}) venu de ce site : téléchargé avec le premier modèle qui en a besoin, puis gardé avec lui.',
  'od.sttGpu':
    'Whisper large v3 turbo fait le moins d’erreurs des trois ; il fonctionne sur la puce graphique (WebGPU) et c’est le plus gros téléchargement ({size}).',
  'od.englishOnly': 'Anglais uniquement',
  'od.languages': 'Langues : {list}',
  'od.languagesMany': 'Une centaine de langues',
  'od.attribution': 'Attribution : {text}',
  'od.f16Only':
    '{model} a besoin de calcul 16 bits sur la puce graphique (shader-f16), que celle-ci n’a pas : il n’est pas proposé ici. Choisissez un autre modèle.',
  'od.gpuMemoryUnsure':
    '{model} a besoin d’environ {memory} de mémoire graphique, ce que ce navigateur ne peut pas vérifier avant le téléchargement : sur une puce graphique plus faible, il risque de ne pas démarrer.',
  'od.sttNoteEnglish':
    'Votre voix est transformée en texte par {model} sur cet appareil : l’enregistrement n’est pas envoyé, et c’est gratuit ; le texte va ensuite au modèle de la conversation comme tout ce que vous tapez. {model} ne comprend que l’anglais : pour une autre langue, choisissez un autre modèle ou un fournisseur.',
  'od.sttNoteGiven':
    'Votre voix est transformée en texte par {model} sur cet appareil : l’enregistrement n’est pas envoyé, et c’est gratuit ; le texte va ensuite au modèle de la conversation comme tout ce que vous tapez. {model} reçoit la langue de l’application ({language}) et n’en détecte pas d’autre : pour dicter dans une autre langue, changez la langue de l’application ({where}) ou choisissez un fournisseur.',
  'od.sttNoteAuto':
    'Votre voix est transformée en texte par {model} sur cet appareil : l’enregistrement n’est pas envoyé, et c’est gratuit ; le texte va ensuite au modèle de la conversation comme tout ce que vous tapez. {model} reconnaît la langue tout seul, parmi celles que sa ligne indique.',
  'od.sttMore': 'Autres modèles de reconnaissance vocale',
  'od.ttsMore': 'Modèles de voix sur cet appareil',
  'od.mayEvict':
    'Le navigateur peut le supprimer quand l’appareil manque de place - et Safari, pour un site non ajouté à l’écran d’accueil, après 7 jours sans visite. Il peut être téléchargé de nouveau.',
  'od.noSpace':
    'Pas assez de place : le navigateur laisse {free} à ce site, et le modèle demande {size}. Libérez de l’espace, ou choisissez un fournisseur.',
  'od.deleteAskSearch':
    'Supprimer {model} ({size}) de cet appareil ? La recherche par le sens se désactive et ses vecteurs sont supprimés. Vous pourrez le télécharger de nouveau et la réactiver.',
  'od.deleteAskVoice':
    'Supprimer {model} ({size}) de cet appareil ? La reconnaissance vocale sur cet appareil s’arrête jusqu’à ce que vous le téléchargiez de nouveau - aucun fournisseur ne prend le relais.',
  'od.deleteAskImages':
    'Supprimer {model} ({size}) de cet appareil ? Les images sur cet appareil s’arrêtent jusqu’à ce que vous le téléchargiez de nouveau ; aucun fournisseur ne prend le relais.',
  'od.deleteAskSpeech':
    'Supprimer {model} ({size}) de cet appareil ? Vos voix sur cet appareil ne lisent plus jusqu’à ce que vous le téléchargiez de nouveau ; la voix de l’appareil lit à la place.',
  'od.deleteAskReader':
    'Supprimer {model} ({size}) de cet appareil ? Il cesse de lire à voix haute jusqu’à ce que vous le téléchargiez à nouveau ; la voix de l’appareil lit à sa place.',
  'od.cloneFailed':
    'votre voix sur cet appareil n’a pas pu le lire (l’appareil manque peut-être de mémoire)',
  'od.errMissing':
    'Le message vocal n’a pas pu être transcrit : le modèle n’est pas sur cet appareil (téléchargez-le dans Réglages → Voix).',
  'od.errTimeout':
    'Le message vocal n’a pas pu être transcrit : le modèle de cet appareil a pris trop de temps et a été arrêté.',
  'od.errFailed':
    'Le message vocal n’a pas pu être transcrit : le modèle de cet appareil n’a pas pu tourner (le navigateur manque peut-être de mémoire).',
  'ks.semSends':
    'Activée, le texte de vos fichiers et discussions indexés est envoyé à {provider} ({model}) avec votre clé, quelques parties à la fois, et transformé en vecteurs - des listes de nombres qui représentent le sens. Chaque recherche envoie aussi sa requête. Les vecteurs restent sur cet appareil ; une sauvegarde ne les contient pas (ils sont refaits à partir du texte). La désactiver les supprime.',
  'ks.semSwitchAsk':
    'Passer à {provider} ({model}) ? Le texte de tout votre index y est envoyé de nouveau avec votre clé, et les vecteurs faits jusqu’ici sont supprimés.',
  'ks.semSwitch': 'Changer et renvoyer',
  'ks.semCost':
    'À envoyer pour ce que l’index contient maintenant : environ {tokens} tokens, environ {cost} au prix public du fournisseur.',
  'ks.semCostUnknown':
    'À envoyer pour ce que l’index contient maintenant : environ {tokens} tokens.',
  'ks.semProgress': 'Parties de l’index avec vecteurs : {embedded} sur {chunks}.',
  'ks.semStarting': 'Démarre quand une discussion est ouverte.',
  'ks.semBuilding': 'Création des vecteurs, quelques parties à la fois…',
  'ks.semWaiting':
    'La limite par minute du fournisseur est atteinte : nouvel essai dans une minute.',
  'ks.semDone': 'Prêt : tout l’index est aussi cherché par le sens.',
  'ks.semPaused':
    'Interrompu : rien n’est envoyé tant que vous ne reprenez pas (ou ne rouvrez pas l’app).',
  'ks.semFull':
    'La limite de {max} vecteurs est atteinte : le reste de l’index est cherché par mots seulement.',
  'ks.semFailed': 'Interrompu : {reason} La recherche par mots fonctionne comme avant.',
  'ks.semFail.refused': 'le fournisseur a refusé la clé.',
  'ks.semFail.quota': 'le quota du fournisseur est atteint.',
  'ks.semFail.noBalance': 'le compte n’a plus de solde.',
  'ks.semFail.notOffered': 'ce modèle n’est pas disponible pour cette clé.',
  'ks.semFail.network': 'le fournisseur n’a pas répondu.',
  'ks.semFail.unusable':
    'le modèle a envoyé des vecteurs impossibles à garder (d’une autre taille que celle demandée ou que celle des vecteurs gardés) : choisissez un autre modèle d’embeddings.',
  'ks.semFail.failed': 'la réponse du fournisseur n’a pas pu être utilisée.',
  'ks.semFail.deviceMissing': 'le modèle n’est plus sur cet appareil.',
  'ks.semFail.deviceFailed':
    'le modèle de cet appareil n’a pas pu tourner (le navigateur manque peut-être de mémoire).',
  'ks.semQueryFailed':
    'La dernière recherche n’a pas pu utiliser le sens et a cherché par mots seulement.',
  'ks.semSent': 'Envoyé depuis cette page jusqu’ici : {tokens} tokens.',
  'ks.semSentAbout': 'Envoyé depuis cette page jusqu’ici : environ {tokens} tokens.',
  'ks.semStop': 'Arrêter',
  'ks.semResume': 'Reprendre',
  'ks.semRetry': 'Réessayer',
  'sk.title': 'Compétences',
  'sk.lead':
    'Une compétence est un ensemble d’instructions pour un type de tâche. L’assistant voit la description de chaque compétence et ne lit le reste que lorsqu’une tâche en a besoin.',
  'sk.dataNote':
    'Tout dans une compétence est du texte. L’application n’en exécute rien : l’assistant peut lire ses fichiers et n’exécute du code que dans son propre bac à sable, après vous avoir demandé. Une compétence que vous ajoutez relève de votre responsabilité.',
  'sk.builtin': 'Intégrées',
  'sk.yours': 'Vos compétences',
  'sk.none': 'Vous n’avez encore ajouté aucune compétence.',
  'sk.add': 'Ajouter une compétence',
  'sk.addHint':
    'Un fichier Markdown (.md), ou une archive .zip ou .skill avec un ou plusieurs dossiers de compétences (chacun avec un SKILL.md).',
  'sk.use': 'Utiliser la compétence {name}',
  'sk.view': 'Voir',
  'sk.delete': 'Supprimer',
  'sk.deleteConfirm': 'Supprimer la compétence {name} de cet appareil ?',
  'sk.files': 'Fichiers : {count}',
  'sk.skipped': 'Laissés de côté (pas du texte) : {count}',
  'sk.reviewTitle': 'Ajouter à vos compétences',
  'sk.name': 'Nom',
  'sk.description': 'Quand l’utiliser',
  'sk.save': 'Ajouter',
  'sk.replace': 'Remplacer la compétence que vous avez déjà sous ce nom',
  'sk.err.type': 'Choisissez un fichier .md, .zip ou .skill.',
  'sk.err.archive': 'Ce fichier n’est pas une archive ZIP, ou il est endommagé.',
  'sk.err.big':
    'L’archive est trop volumineuse : trop de fichiers, trop d’octets, ou elle se décompresse en bien plus que sa taille.',
  'sk.err.entry':
    'L’archive contient une entrée inutilisable : un chemin hors de l’archive, un lien ou le même nom deux fois.',
  'sk.err.encrypted': 'L’archive est protégée par un mot de passe. Retirez-le et réessayez.',
  'sk.err.method':
    'L’archive utilise une compression que cette application ne sait pas lire. Enregistrez-la en ZIP standard.',
  'sk.err.noSkill': 'Aucun SKILL.md n’a été trouvé dans l’archive.',
  'sk.err.frontmatter':
    'SKILL.md doit être un texte qui commence par un nom et une description entre des lignes ---.',
  'sk.err.name':
    'Un nom se compose de lettres latines minuscules, de chiffres et de tirets simples, jusqu’à 64 caractères.',
  'sk.err.description': 'Une description est nécessaire, jusqu’à 1024 caractères.',
  'sk.err.size': 'La compétence est trop volumineuse.',
  'sk.err.builtin': 'Une compétence intégrée porte ce nom. Choisissez-en un autre.',
  'sk.err.limit': 'L’application ne conserve pas plus de compétences. Supprimez-en une d’abord.',
  'mcp.title': 'Serveurs MCP',
  'mcp.lead':
    'Connectez vos propres serveurs d’outils (Model Context Protocol, par HTTP). L’assistant peut alors appeler leurs outils, et ce qu’il envoie va à ce serveur. Un serveur que vous ajoutez relève de votre responsabilité.',
  'mcp.empty': 'Aucun serveur pour l’instant.',
  'mcp.add': 'Ajouter un serveur',
  'mcp.url': 'Adresse',
  'mcp.name': 'Nom (facultatif)',
  'mcp.auth': 'Autorisation',
  'mcp.authNone': 'Aucune',
  'mcp.authHeaders': 'En-têtes',
  'mcp.authOauth': 'Se connecter (OAuth)',
  'mcp.headerName': 'Nom de l’en-tête',
  'mcp.headerValue': 'Valeur',
  'mcp.headerAdd': 'Ajouter un en-tête',
  'mcp.headersNote':
    'Les valeurs sont chiffrées et conservées sur cet appareil, comme vos clés. Elles ne sont envoyées qu’à ce serveur.',
  'mcp.oauthNote':
    'Vous serez dirigé vers la page de connexion du serveur, puis ramené ici. La connexion est conservée chiffrée sur cet appareil.',
  'mcp.connecting': 'Connexion…',
  'mcp.needsAuth': 'Connexion requise',
  'mcp.notConnected': 'Non connecté',
  'mcp.use': 'Utiliser le serveur {name}',
  'mcp.reconnect': 'Reconnecter',
  'mcp.refresh': 'Actualiser les outils',
  'mcp.refreshHint':
    'Relit les outils, les compétences et les apps du serveur sur la même connexion : pas de nouvelle identification, et une discussion en train de répondre garde ses outils jusqu’à la fin. Si le serveur ne peut pas les lister de nouveau, il est reconnecté depuis le début : ses outils disparaissent un instant, et un appel fait à ce moment peut échouer.',
  'mcp.remove': 'Retirer',
  'mcp.removeConfirm': 'Retirer {name} de cet appareil, avec ses en-têtes et sa connexion ?',
  'mcp.signIn': 'Se connecter',
  'mcp.signOut': 'Se déconnecter',
  'mcp.tools': 'Outils : {count}',
  'mcp.readOnly': 'lecture seule',
  'mcp.toolsNote':
    'Chaque outil suit le mode d’autorisation de la discussion (actuellement : {mode}), sauf si vous lui donnez sa propre autorisation. Les appels de son app suivent le même mode. « Toujours demander » demande à chaque fois, même en Auto, apps comprises. Bloqué : il n’est pas proposé à l’assistant, et les appels de son app sont refusés. Un changement s’applique à partir du message suivant.',
  'mcp.tool.appOnly': 'pour l’app uniquement',
  'mcp.tool.destructive': 'peut supprimer des données',
  'mcp.tool.hasApp': 'a une interface',
  'mcp.tool.appOff':
    'Son interface n’est pas affichée : les apps sont désactivées pour ce serveur.',
  'mcp.perm.for': 'Autorisation pour {name}',
  'mcp.perm.mode': 'Selon le mode',
  'mcp.perm.allow': 'Toujours autoriser',
  'mcp.perm.ask': 'Toujours demander',
  'mcp.perm.deny': 'Bloquer',
  'mcp.perm.warn':
    'Cet outil peut supprimer ou modifier des données sur le serveur. Avec « Toujours autoriser », il s’exécute sans demander, dans tous les modes.',
  'mcp.perm.warnConfirm': 'Autoriser quand même',
  'mcp.perm.badName':
    'Aucune autorisation ne peut être gardée pour le nom de cet outil (trop long, ou avec des caractères impossibles à enregistrer) : il suit donc le mode.',
  'mcp.perm.full':
    'Ce serveur a déjà {max} autorisations propres. Remettez-en d’abord une sur « Selon le mode ».',
  'mcp.perm.notListed': 'Le serveur ne liste plus cet outil. Actualisez ses outils et réessayez.',
  'mcp.perm.shared':
    'Un autre outil de ce serveur a le même nom pour l’assistant : la plus stricte de leurs deux autorisations s’applique aux deux.',
  'mcp.perm.kept':
    'Outils que le serveur ne liste plus et qui gardent une autorisation : {count}. Leurs « Toujours demander » et « Bloquer » s’appliquent de nouveau s’il les liste, alors qu’un « Toujours autoriser » part avec son outil.',
  'mcp.perm.forget': 'Les oublier',
  'mcp.perm.custom': 'Personnalisé',
  'mcp.perm.forGroup': 'Autorisation pour chaque outil de « {group} »',
  'mcp.perm.forAll': 'Autorisation pour chaque outil du serveur {name}',
  'mcp.perm.warnMany':
    'Outils ici qui peuvent supprimer ou modifier des données sur le serveur : {count}. Avec « Toujours autoriser », ils s’exécutent sans demander, dans tous les modes.',
  'mcp.perm.batchFull':
    'Un serveur garde au plus {max} autorisations propres, et cela en ferait {count}. Rien n’a été modifié : choisissez pour un groupe plus petit, ou remettez d’abord certains outils sur « Selon le mode ».',
  'mcp.perm.batchNotListed':
    'Le serveur ne liste plus certains de ces outils. Rien n’a été modifié : actualisez ses outils et réessayez.',
  'mcp.perm.batchBadName':
    'Aucune autorisation ne peut être gardée pour les noms de certains de ces outils. Rien n’a été modifié.',
  'mcp.groupsNote':
    'Chaque outil est dans un seul groupe, le premier qui lui convient : « Pour l’app uniquement », « Modifient ou suppriment des données » (avec interface ou sans), « Interactifs », « Lecture seule ». Ainsi, « Toujours autoriser » sur « Interactifs » ou « Lecture seule » ne couvre jamais un outil qui écrit. L’autorisation d’un groupe est posée sur chacun de ses outils ; un outil changé à part rend le groupe « Personnalisé », et un outil que le serveur ajoute plus tard commence « Selon le mode ».',
  'mcp.group.all': 'Tous les outils',
  'mcp.group.app': 'Pour l’app uniquement',
  'mcp.group.write': 'Modifient ou suppriment des données',
  'mcp.group.interactive': 'Interactifs',
  'mcp.group.read': 'Lecture seule',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Les outils de ce groupe',
  'mcp.group.shown': 'Correspondent : {shown} sur {count}',
  'mcp.group.choiceCount': '{choice} : {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Trouver un outil par son nom',
  'mcp.filterNote':
    'Le filtre ne fait que raccourcir la liste : l’autorisation d’un groupe, et « Tous les outils », s’appliquent toujours à chaque outil du groupe ou du serveur, affiché ou non.',
  'mcp.now.assistant': 'Actuellement, pour l’assistant : {what}',
  'mcp.now.app': 'Actuellement, pour son app : {what}',
  'mcp.effect.runs': 's’exécute sans demander',
  'mcp.effect.asks': 'vous demande d’abord',
  'mcp.effect.blocked': 'bloqué',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Demander',
  'mcp.mode.askAll': 'Toujours demander',
  'mcp.mode.readOnly': 'Lecture seule',
  'mcp.skills': 'Compétences de ce serveur',
  'mcp.skillsFor': 'Compétences du serveur {name}',
  'mcp.skillsNote':
    'Expérimental. Les compétences du serveur sont proposées à l’assistant, et on vous demande dans le chat avant que le texte de l’une d’elles lui parvienne. L’activer reconnecte le serveur, avec le protocole plus récent (2026-07-28) s’il le propose.',
  'mcp.apps': 'Apps de ce serveur',
  'mcp.appsFor': 'Apps du serveur {name}',
  'mcp.appsNote':
    'L’interface propre d’un outil, affichée dans le chat dans un cadre isolé sur un autre site (agent-demo-apps.dudko.workers.dev) : elle ne peut lire ni ce chat, ni vos clés, ni vos fichiers. Ses outils suivent la permission que vous avez choisie pour les outils : en Auto, ils s’exécutent sans demander ; en Demander, un changement attend votre réponse ; en Lecture seule, il est refusé. Une autorisation que vous donnez à un outil dans la liste ci-dessous passe avant le mode. Désactivé par défaut.',
  'mcp.questionsNote':
    'Pendant un appel d’outil, un serveur peut vous demander de remplir un formulaire. Votre réponse ne va qu’à ce serveur : jamais à l’assistant, et elle n’est pas conservée.',
  'mcp.err.url':
    'Saisissez une adresse web comme https://example.com/mcp, sans nom d’utilisateur ni mot de passe.',
  'mcp.err.insecure':
    'Seules les adresses https:// sont acceptées (http:// ne fonctionne que pour localhost).',
  'mcp.err.duplicate': 'Ce serveur est déjà dans la liste.',
  'mcp.err.header':
    'Chaque en-tête a besoin d’un nom et d’une valeur sur une seule ligne. Certains noms sont fixés par le navigateur et ne peuvent pas être utilisés.',
  'mcp.err.limit': 'L’application ne conserve pas plus de serveurs. Retirez-en un d’abord.',
  'mcp.err.noAnswer':
    'Pas de réponse du serveur. Il est injoignable, ou il n’autorise pas les requêtes depuis {origin} (ses réglages CORS doivent autoriser cette adresse).',
  'mcp.err.corsHeaders':
    'Certaines requêtes sont restées sans réponse. Le serveur, ou son serveur de connexion, doit autoriser {origin} et les en-têtes de requête dans ses réglages CORS.',
  'mcp.err.elsewhere':
    'Le serveur a renvoyé l’application vers une autre adresse ({host}). Elle n’est pas suivie.',
  'mcp.err.unauthorized':
    'Le serveur a refusé la requête ({status}). Vérifiez les en-têtes, ou choisissez la connexion.',
  'mcp.err.status': 'Le serveur a répondu par une erreur ({status}).',
  'mcp.err.timeout': 'Le serveur n’a pas répondu à temps.',
  'mcp.err.failed': 'Connexion impossible : cela ne répond pas comme un serveur MCP.',
  'mcp.err.notSaved':
    'Le navigateur ne l’a pas enregistré : son stockage pour ce site est plein ou indisponible. Rien n’a été modifié.',
  'mcp.err.oauth': 'La connexion n’a pas abouti. Réessayez.',
  'pwa.install': 'Installer l’application',
  'pwa.installShort': 'Installer',
  'pwa.iosHint': 'Pour l’installer : touchez Partager, puis « Sur l’écran d’accueil ».',
  'pwa.installed': 'L’application est installée sur cet appareil.',
  'pwa.updateReady': 'Une nouvelle version de l’application est prête.',
  'pwa.reload': 'Recharger',
  'tabs.wiped':
    'Tout ce qui était sur cet appareil a été supprimé dans un autre onglet de l’application : celui-ci a donc redémarré.',
  'tabs.restored':
    'Une sauvegarde a été restaurée dans un autre onglet de l’application : celui-ci a donc redémarré avec elle.',
  'outdated.data':
    'Vos données sont toujours là, sur cet appareil. Une version plus récente de l’application les a reprises, et cette page plus ancienne ne peut pas les lire. Rechargez pour obtenir la nouvelle version.',
  'outdated.still':
    'C’est toujours l’ancienne version. Fermez les autres onglets et fenêtres de l’application, vérifiez que vous êtes en ligne, puis rechargez.',
  'app.crashed': 'Un problème est survenu sur cet écran.',
  'app.resetChat': 'Réinitialiser cette conversation',
  'pwa.offline':
    'Vous êtes hors ligne. L’application s’ouvre sans réseau, mais les réponses ont besoin d’une connexion au fournisseur.',
  'dec.title': 'Décisions',
  'dec.lead':
    'Un petit modèle rapide répond aux questions fermées de l’agent - un message demande-t-il un plan, le travail est-il fini - et les laisse au modèle du chat quand il n’est pas sûr.',
  'dec.off': 'Désactivé',
  'dec.sends':
    'Chaque question - votre message, le plan, les résultats jusqu’ici - part vers {provider} avec votre clé.',
  'dec.sendsServer':
    'Chaque question part vers votre serveur {provider}, qui doit renvoyer les probabilités des jetons (logprobs) ; un serveur qui ne le fait pas n’est pas utilisé.',
  'dec.sendsDevice':
    'Réponse sur cet appareil : rien n’est envoyé. Un petit classifieur - il ne répond que lorsqu’il est sûr.',
  'od.consentDecisions':
    '{size} depuis Hugging Face (huggingface.co), conservés dans ce navigateur sur cet appareil. Il fonctionne ici : ce qu’il lit n’est envoyé nulle part pour cela. Il ne répond aux questions fermées de l’agent que lorsqu’il est sûr, et laisse le reste au modèle du chat. Son environnement d’exécution ({runtime}) vient de ce site.',
  'od.deleteAskDecisions':
    'Supprimer {model} ({size}) de cet appareil ? Les décisions sur cet appareil s’arrêtent jusqu’à ce que vous le téléchargiez de nouveau.',
  'self.chatModel': 'Modèle du chat',
  'self.roleModel': 'Modèle : {role}',
  'self.skill': 'Compétence : {name}',
  'self.connectMcp': 'Connecter un serveur MCP',
  'self.connectMcpText':
    'Ajoute un serveur par son adresse. La clé ou la connexion, vous la saisissez vous-même dans l’application.',
  'self.connectMcpNote': 'Ne connectez qu’un serveur de confiance : ses réponses vont au modèle.',
  'self.serverOff': 'Désactiver un serveur MCP',
  'self.serverOffText': 'Le serveur reste dans la liste ; l’assistant ne reçoit plus ses outils.',
  'self.server': 'Serveur',
  'self.connectProvider': 'Ouvrir le formulaire de connexion d’un fournisseur',
  'self.connectProviderText': 'Vous y saisissez la clé vous-même ; l’assistant ne la voit jamais.',
  'self.provider': 'Fournisseur',
  'self.openSettings': 'Ouvrir une page des réglages',
  'self.openSettingsText': 'Affiche la page ; ne change rien par elle-même.',
  'self.page': 'Page',
  'self.toolsWhere':
    'Vous voyez chaque changement avant qu’il soit fait. Se règle dans l’onglet « Serveurs MCP », sous « Réglages de l’application ».',
}

export default fr
