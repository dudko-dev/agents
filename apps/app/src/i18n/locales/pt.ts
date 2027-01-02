import type { Catalog } from '../en.ts'

/** Português (Portugal). Imperativo na forma de cortesia, como nas aplicações portuguesas. */
const pt: Catalog = {
  'onb.title': 'O seu assistente, aqui no navegador',
  'onb.lead':
    'Ligue um fornecedor de modelos com a sua própria chave de API. A chave é encriptada e guardada neste dispositivo, e só é enviada a esse fornecedor.',
  'onb.pick': 'Escolha um fornecedor',
  'onb.more': 'Pode ligar mais fornecedores depois, nas definições.',
  'prov.google': 'Modelos Gemini. Há um plano gratuito.',
  'prov.anthropic': 'Modelos Claude.',
  'prov.openai': 'Modelos GPT.',
  'prov.openrouter': 'Uma só chave para modelos de muitas empresas.',
  'prov.deepseek': 'Modelos DeepSeek.',
  'prov.qwen': 'Modelos Qwen da Alibaba Cloud.',
  'prov.kimi': 'Modelos Kimi da Moonshot AI.',
  'prov.cloudflareGateway':
    'O seu Cloudflare AI Gateway: os modelos de muitos fornecedores num só endereço, com imagens e voz do Workers AI.',
  'prov.local':
    'Os seus próprios servidores compatíveis com OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, um gateway: um ou vários, para chat, imagens ou voz. Normalmente sem chave; neste computador, nada sai dele.',
  'prov.localName': 'O seu servidor (compatível com OpenAI)',
  'srv.add': 'Adicionar um servidor',
  'srv.edit': 'Editar',
  'srv.editTitle': 'Editar {server}',
  'srv.rowBlurb': 'O seu próprio servidor compatível com OpenAI.',
  'srv.removeConfirm':
    'Remover {server}? O endereço, a chave, os cabeçalhos extra, a lista de modelos e as vozes próprias são apagados deste dispositivo, e as vozes criadas nele são apagadas no servidor quando a sua API o permite.',
  'srv.name': 'Nome',
  'srv.nameHint': 'Como a app chama este servidor, por exemplo «Ollama» ou «Imagens».',
  'srv.nameTaken': 'Outro dos seus servidores tem este nome.',
  'srv.addressHelp':
    'https:// funciona com qualquer anfitrião. O http:// simples só funciona com localhost e 127.0.0.1: esta página é servida por https e o navegador bloqueia os pedidos dela a qualquer outro endereço http (conteúdo misto).',
  'srv.keepSecret':
    'Deixe vazio para manter o valor guardado. Só é mantido enquanto o endereço for o mesmo.',
  'srv.headerName': 'Nome do cabeçalho',
  'srv.headerValue': 'Valor',
  'srv.headerAdd': 'Adicionar um cabeçalho',
  'srv.headerRemove': 'Remover este cabeçalho',
  'prov.webllmName': 'Conversa neste dispositivo',
  'prov.webllm':
    'Um modelo de conversa no seu navegador, transferido uma vez do Hugging Face e do GitHub: sem chave, e o que lhe escreve fica no dispositivo. Só conversa - sem imagens, pesquisa na web ou voz através dele.',
  'key.title': 'Ligar {provider}',
  'key.apiKey': 'Chave de API',
  'key.getKey': 'Onde obter uma chave',
  'key.show': 'Mostrar',
  'key.hide': 'Ocultar',
  'key.connect': 'Ligar',
  'key.checking': 'A verificar…',
  'key.back': 'Voltar',
  'key.note':
    'Para verificar a chave, a aplicação pede ao fornecedor a lista de modelos. Depois, a chave fica guardada, encriptada, neste navegador.',
  'key.required': 'Preencha este campo.',
  'key.region': 'Região',
  'key.regionHint': 'Uma chave só funciona na região onde foi criada.',
  'key.baseUrl': 'Endereço do servidor',
  'key.baseUrlHint':
    'O seu endereço compatível com OpenAI. http simples só em localhost ou 127.0.0.1.',
  'key.baseUrlHintApp': 'O seu endereço compatível com OpenAI.',
  'key.plainHttp': 'http simples: a chave e o chat circulam nesta rede sem encriptação.',
  'key.apiKeyOptional': 'Chave de API (opcional)',
  'key.apiKeyOptionalHint': 'Só se o servidor pedir uma. É enviada apenas para este endereço.',
  'key.window': 'Janela de contexto (tokens)',
  'key.windowHint':
    'Indique a janela com que o servidor foi iniciado (a ajuda abaixo diz como). Vazio: o que o servidor indicar, senão 4096.',
  'key.tools': 'Chamadas de ferramentas',
  'key.toolsHint': 'Em caso de dúvida, mantenha a primeira: funciona com qualquer modelo.',
  'key.images': 'Imagens',
  'key.imageModel': 'Modelo de imagens (opcional)',
  'key.imageModelHint':
    'O modelo do seu servidor que cria imagens (POST /v1/images/generations). Vazio: procura-se na lista um cujo nome o indique.',
  'key.imageEdits': 'Imagens de referência',
  'key.speechModel': 'Modelo de voz (opcional)',
  'key.speechModelHint':
    'O modelo com que o seu servidor lê em voz alta (POST /v1/audio/speech), por exemplo tts-1-hd. Vazio: procura-se na lista um cujo nome o indique.',
  'key.headers': 'Cabeçalhos extra (opcional)',
  'key.headersHint':
    'Enviados apenas para o endereço deste servidor - por exemplo CF-Access-Client-Id e CF-Access-Client-Secret para um gateway atrás do Cloudflare Access. Esse gateway também tem de permitir a origem deste site nas definições CORS.',
  'cfg.address': 'Endereço do gateway',
  'cfg.addressHint':
    'O endereço do seu gateway no seu próprio domínio, por exemplo https://ai.example.com - com ou sem /compat.',
  'cfg.token': 'Token do gateway (opcional)',
  'cfg.tokenHint':
    'Só para um gateway com autenticação: AI Gateway → o seu gateway → Settings → Authenticated Gateway → Create token. É enviado como cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (opcional)',
  'cfg.accessIdHint':
    'Só para um gateway atrás do Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (opcional)',
  'cfg.accessSecretHint':
    'É mostrado uma única vez, quando o token de serviço é criado. Preencha os dois campos do Access ou nenhum.',
  'cfg.imageModel': 'Modelo de imagens (opcional)',
  'cfg.imageModelHint':
    'O ID de um modelo do Workers AI, por exemplo @cf/black-forest-labs/flux-1-schnell. A lista do gateway não indica modelos de imagens, por isso alguns conhecidos são oferecidos na mesma.',
  'cfg.help':
    'Use um gateway no seu próprio domínio (AI Gateway → o seu gateway → Domains) que permita {origin}. Um navegador não consegue chamar gateway.ai.cloudflare.com: este não deixa outro site ler as respostas.',
  'cfg.docs': 'Documentação do Cloudflare AI Gateway',
  'region.international': 'Internacional',
  'region.singapore': 'Internacional (Singapura)',
  'region.china': 'China',
  'region.beijing': 'China (Pequim)',
  'opt.toolsPrompted': 'Através de instruções (qualquer modelo)',
  'opt.toolsNative': 'Chamada de funções nativa',
  'opt.imagesNo': 'Os modelos só leem texto',
  'opt.imagesYes': 'Os modelos também leem imagens',
  'opt.editsNo': 'Só a partir de uma descrição',
  'opt.editsYes': 'Também a partir das suas imagens (/v1/images/edits)',
  'local.note':
    'Para verificar o endereço, a aplicação pede ao servidor a sua lista de modelos. Depois, o endereço e a chave são guardados cifrados neste navegador.',
  'local.test': 'Testar a ligação',
  'local.testing': 'A testar…',
  'local.testOk': 'O servidor em {url} responde. Modelos: {count} - {models}',
  'local.testImages': 'Cria imagens: {models}',
  'local.help.title': 'Como iniciar o seu servidor para esta página',
  'local.help.intro':
    'A aplicação chama o servidor diretamente desta página: nada passa por terceiros. Inicie o servidor, deixe-o aceitar esta página ({origin}) e escreva o seu endereço acima.',
  'local.help.address': 'Endereço:',
  'local.help.allow': 'Deixe-o aceitar esta página:',
  'local.help.ollamaMac': 'Aplicação para macOS: execute isto e depois reinicie o Ollama:',
  'local.help.ollamaLinux':
    'Serviço Linux: execute systemctl edit ollama.service, acrescente esta linha em [Service], depois systemctl daemon-reload e reinicie o Ollama:',
  'local.help.lmstudioApp':
    'Na aplicação: Developer → Server Settings → Enable CORS. Ou inicie o servidor com:',
  'local.help.llamaNote':
    'Aceita qualquer página, a menos que corra com --tools, --agent ou MCP; as versões recentes escutam na porta 9931.',
  'local.help.window':
    'Indique a janela de contexto que o servidor usa realmente (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'O Chrome, o Edge e o Firefox podem perguntar se este site pode aceder a dispositivos da sua rede: permita.',
  'local.help.safari':
    'O Safari (Mac, iPhone, iPad) não deixa um site aceder a um servidor do seu computador: use o Chrome, o Edge ou o Firefox.',
  'local.help.lan':
    'Um servidor noutro computador da sua rede (http://192.168…) é recusado pelos navegadores e pela política de segurança da aplicação: dê-lhe um endereço https.',
  'local.help.more': 'Mais no guia da aplicação',
  'err.unauthorized':
    'O fornecedor não aceitou a chave ({status}). Confirme que a copiou por inteiro.',
  'err.forbidden': 'A chave não tem acesso a isto (403). Verifique as permissões dela.',
  'err.rateLimited':
    'O fornecedor está a recusar por agora (429): demasiados pedidos ou quota esgotada.',
  'err.noBalance':
    'O fornecedor recusou: o saldo da conta esgotou-se ({status}). Carregue-o no fornecedor e tente novamente.',
  'err.contentFilter':
    'O filtro de conteúdo do fornecedor recusou este pedido ({status}). Reformule-o e tente novamente.',
  'err.notFound': 'O fornecedor não conhece este endereço (404).',
  'err.server': 'O fornecedor respondeu com um erro ({status}). Tente de novo daqui a pouco.',
  'err.network':
    'Não foi possível contactar o fornecedor. Verifique a ligação; uma extensão do navegador também pode bloquear o pedido.',
  'err.offline': 'Está sem ligação à internet. Ligue-se e tente de novo.',
  'err.noModels':
    'A chave funciona, mas o fornecedor não tem nenhum modelo de conversa capaz de usar ferramentas.',
  'err.badResponse': 'O fornecedor respondeu de uma forma que a aplicação não esperava.',
  'err.invalidCredential':
    'Alguns dados não estão no formato usado pelo fornecedor. Verifique-os e tente novamente.',
  'err.localUnreachable':
    'Nada respondeu em {url}. Verifique se o servidor está a correr neste endereço e porta. No Safari um site não consegue aceder ao seu computador: use o Chrome, o Edge ou o Firefox.',
  'err.localCors':
    'O servidor em {url} respondeu mas recusou esta página (CORS). Deixe-o aceitar {origin} - {fix} - e reinicie-o.',
  'err.localBlocked':
    'O navegador não deixa este site aceder a {url}. Permita o acesso à sua rede ou a este dispositivo nas definições do site (junto à barra de endereço) e tente de novo.',
  'err.localUrlInvalid':
    'Isto não é um endereço de servidor. Escreva um como http://localhost:11434/v1.',
  'err.localUrlScheme': 'Só podem ser usados endereços http:// e https://.',
  'err.localUrlInsecure':
    'O http simples só funciona em localhost ou 127.0.0.1 (este computador): noutros sítios os navegadores recusam-no a partir de uma página https, e a política de segurança da aplicação também. Para um servidor noutro computador use https.',
  'err.localUrlUserinfo':
    'Não ponha nome de utilizador nem palavra-passe no endereço: escreva a chave no seu próprio campo.',
  'err.localUrlQuery': 'Escreva o endereço sem ? nem #.',
  'err.localUrlOutside':
    'A aplicação não enviou nenhum pedido fora do endereço do servidor ({base}): só esse endereço recebe a chave.',
  'err.localImageElsewhere':
    'O seu servidor respondeu com uma imagem noutro endereço. A app só obtém imagens do próprio servidor.',
  'err.localWindow': 'A janela de contexto é um número de tokens, a partir de 2048.',
  'err.localNoModels':
    'O servidor responde, mas não lista nenhum modelo utilizável - nem de chat, nem de imagens, nem de voz. Carregue um primeiro (por exemplo ollama pull llama3.2).',
  'err.cfAccessPair':
    'O Cloudflare Access precisa do Client ID e do Client Secret. Preencha os dois ou deixe os dois vazios.',
  'err.cfHost':
    'Um navegador não consegue chamar gateway.ai.cloudflare.com: este não deixa {origin} ler as respostas (CORS). Use um gateway no seu próprio domínio (AI Gateway → o seu gateway → Domains).',
  'err.cfCors':
    'O gateway em {url} respondeu, mas recusou esta página (CORS). Tem de permitir {origin}. Atrás do Cloudflare Access, verifique também o Client ID e o Client Secret.',
  'err.cfUnreachable': 'Nada respondeu em {url}. Verifique o endereço do gateway e a sua ligação.',
  'err.cfRefused':
    'O gateway recusou o acesso ({status}). Verifique o token do gateway e o Client ID e o Client Secret do Cloudflare Access.',
  'err.cfUrlInvalid':
    'Isto não é o endereço de um gateway. Introduza um como https://ai.example.com.',
  'err.cfModel':
    'O modelo de imagens é um ID do Workers AI, como @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Este cabeçalho não pode ser enviado: {name}. Use um nome simples (letras, algarismos, hífenes) que o navegador permita, com um valor numa só linha.',
  'err.serverSaid': '{server} respondeu com um erro ({status}): «{message}»',
  'err.localRun':
    'O seu servidor não respondeu. Verifique se continua a correr e aceita esta página (Definições → Fornecedores).',
  'err.run':
    'Não foi possível concluir a resposta. Tente novamente; se voltar a acontecer, verifique o fornecedor e os seus modelos nas definições.',
  'err.runContext':
    'Esta conversa é demasiado longa para {model} (a janela dele é de ~{window} tokens), mesmo com a parte anterior resumida. Comece um novo chat ou escolha um modelo com uma janela maior.',
  'err.runContextNoSize':
    'Esta conversa é demasiado longa para a janela de {model}, mesmo com a parte anterior resumida. Comece um novo chat ou escolha um modelo com uma janela maior.',
  'err.runOverhead':
    'Só as instruções e as ferramentas do agente precisam de cerca de {tokens} tokens, mais do que cabe na janela de {model}. Escolha um modelo com uma janela maior ou desative alguns servidores MCP e competências.',
  'err.runNoPlan':
    '{model} não seguiu o formato do agente: não escreveu nenhum plano que o agente pudesse ler. Tente novamente ou escolha um modelo mais forte.',
  'err.runCutOff':
    '{model} foi cortado em {tokens} tokens antes de terminar o plano. Escolha um modelo mais forte ou um com uma janela maior.',
  'err.runCutAssumed':
    '{model} foi cortado em {tokens} tokens antes de terminar o plano: a sua parte de uma janela de {window} tokens que a app presumiu porque {server} não indica nenhuma. Se o servidor o executar com uma janela maior, indique-a nas definições finas deste modelo.',
  'err.runNoAnswer':
    '{model} não escreveu nenhuma resposta. Tente novamente ou escolha um modelo mais forte.',
  'err.toolsRefused':
    '{server} recusou chamadas de ferramentas para {model}. Em Definições → Fornecedores, defina as chamadas de ferramentas como «Através de instruções» ou escolha outro modelo.',
  'tiers.title': 'Modelos',
  'tiers.providerTitle': 'Modelos de {provider}',
  'tiers.lead': 'Escolhidos para si a partir da oferta de {provider}. Pode mudar qualquer um.',
  'tiers.leadAll':
    'Escolhidos para si a partir da oferta dos seus fornecedores. Cada papel pode ser de qualquer modelo de qualquer um deles.',
  'tiers.providerLead':
    'O modelo que {provider} dá a cada papel. Escolha um dos seus modelos para o usar nesse papel.',
  'tiers.allRoles': 'Papéis entre todos os fornecedores',
  'tiers.smart': 'Inteligente',
  'tiers.smartHint': 'Planeia o trabalho e escreve a resposta.',
  'tiers.medium': 'Equilibrado',
  'tiers.mediumHint': 'Faz a maior parte do trabalho.',
  'tiers.cheap': 'Rápido',
  'tiers.single':
    'O chat usa {model} para tudo. Estes três voltam a aplicar-se quando escolher «Automático» no chat.',
  'tiers.cheapHint': 'Passos simples, ao custo mais baixo.',
  'tiers.thinkingHint': 'A escolha feita no chat tem prioridade.',
  'tiers.thinkingDevice': 'Neste dispositivo: definido pelo modelo, não aqui.',
  'tiers.acrossHint':
    'Cada papel é escolhido entre todos os seus fornecedores: o mais forte para «Inteligente», o de melhor relação qualidade-preço para «Equilibrado», o mais barato para «Rápido». Cada chamada vai para o seu próprio fornecedor, com a sua própria chave.',
  'tiers.fallback':
    'A sua escolha, {model} ({provider}), não está disponível agora, por isso este papel usa «Automático».',
  'tiers.inUse': 'Em uso',
  'tiers.inUseHere': 'Em uso',
  'tiers.inUseElsewhere': 'Em uso: {model} · {provider}',
  'tiers.auto': 'Automático',
  'tiers.chooseHere': 'Escolha um modelo…',
  'tiers.window': '{tokens} tokens de contexto',
  'tiers.count': {
    one: '{count} modelo adequado',
    many: '{count} de modelos adequados',
    other: '{count} modelos adequados',
  },
  'tiers.reused':
    'Este fornecedor tem menos de três modelos adequados, por isso um modelo tem mais de um papel.',
  'tiers.updated': 'Lista de {date}',
  'tiers.refresh': 'Atualizar a lista',
  'tiers.continue': 'Começar a conversar',
  'use.title': 'Modelos em uso',
  'use.lead':
    'Só são usados os modelos ativados aqui: o “Automático” escolhe entre eles e só eles aparecem na aplicação. Um grupo ativado inclui também os modelos que o servidor lhe acrescentar.',
  'use.choose': 'Escolher modelos',
  'use.needed': {
    one: '{server} disponibiliza {count} modelo. Escolha quais a aplicação pode usar. Até lá, só são usados os modelos que escolheu.',
    many: '{server} disponibiliza {count} de modelos. Escolha quais a aplicação pode usar. Até lá, só são usados os modelos que escolheu.',
    other:
      '{server} disponibiliza {count} modelos. Escolha quais a aplicação pode usar. Até lá, só são usados os modelos que escolheu.',
  },
  'use.noChat':
    'Nenhum dos modelos em uso em {server} consegue conversar. Escolha que modelos a aplicação pode usar.',
  'use.allUsed': {
    one: '{count} modelo em uso',
    many: 'Todos os {count} de modelos em uso',
    other: 'Todos os {count} modelos em uso',
  },
  'use.some': 'Em uso: {used} de {total}',
  'use.all': 'Todos',
  'use.none': 'Nenhum',
  'use.group': 'Usar todos os modelos de {group}',
  'use.model': 'Usar {model}',
  'use.other': 'Sem grupo',
  'use.count': '{used} de {total}',
  'use.named': 'Definido nas definições do servidor',
  'use.pinned': 'Sempre em uso: para imagens e voz',
  'unavail.message': '{model} ({tier}) não está disponível com esta chave.',
  'unavail.noBalance': '{model} ({tier}): o saldo da conta {provider} esgotou-se.',
  'unavail.refused': '{model} ({tier}): {provider} não aceitou a chave.',
  'unavail.action': 'Escolher outro modelo',
  'reason.newest': '{family} mais recente',
  'reason.newestPreview': '{family} mais recente, em pré-visualização',
  'reason.cheapest': 'o mais barato entre os que usam ferramentas',
  'reason.priciest': 'o mais caro, logo provavelmente o mais capaz',
  'reason.middle': 'com preço entre os outros dois',
  'reason.nearest': 'o mais próximo dos que restam',
  'reason.reused': 'o mesmo que «{tier}»',
  'reason.only': 'o único modelo adequado',
  'reason.override': 'a sua escolha',
  'reason.across': '{reason}, o melhor dos seus fornecedores para este papel',
  'chat.emptyTitle': 'Em que posso ajudar?',
  'chat.voiceMessage': 'Mensagem de voz',
  'chat.notHere':
    'Esta conversa não está neste dispositivo. As conversas ficam no navegador em que foram criadas: uma ligação para uma conversa só a abre lá.',
  'chats.stops': 'Ainda há respostas a ser escritas. Isto interrompe-as.',
  'chat.emptyLead':
    'Pergunte em qualquer língua. Para respostas exatas, como somas, datas ou arrumar uma lista, posso executar um pequeno programa.',
  'chat.try1': 'Quantos dias faltam para o fim do ano?',
  'chat.try2': 'Ordena esta lista e tira os repetidos: pera, maçã, figo, maçã, kiwi, pera',
  'chat.try3': 'Ajuda-me a escrever uma recusa simpática a um convite',
  'chat.orchestrate': 'Executar uma tarefa como um grafo de agentes',
  'chat.orchestrateHint': 'Descreva a tarefa para o grafo de agentes.',
  'chat.orchestrateExample':
    'Compara três linguagens de programação para o backend:\n1. Reúne informação sobre as linguagens mais populares\n2. Escolhe as 3 primeiras e, em paralelo, os critérios para avaliar uma linguagem\n3. Avalia em paralelo as linguagens escolhidas\n4. Põe críticos a rever as avaliações\n5. Junta o resultado numa tabela HTML bonita',
  'chat.settings': 'Definições',
  'chat.provider': 'Fornecedor',
  'chat.auto': 'Automático',
  'chat.autoAcross': 'Automático entre fornecedores',
  'chat.autoAcrossShort': 'Automático · todos',
  'chat.thinkingFallback': 'Predefinição ({level} não disponível para estes modelos)',
  'chat.fitDone':
    'Mudado para {model} (janela de ~{window} tokens): a conversa anterior foi resumida por {by} para caber.',
  'chat.fitTooLong':
    'Mudado para {model} (janela de ~{window} tokens): mesmo resumida por {by}, esta conversa é demasiado longa para ele. Comece um novo chat ou escolha um modelo com uma janela maior.',
  'chat.fitNone':
    'Esta conversa é demasiado longa para {model} (janela de ~{window} tokens) e nenhum modelo ligado conseguiu resumi-la. Comece um novo chat ou escolha um modelo com uma janela maior.',
  'chat.runWindow': 'janela ~{tokens}',
  'chat.runWindowCompacted': 'janela ~{tokens} · compactada',
  'chat.fitOverhead':
    'A janela de {model} (~{window} tokens) é pequena demais mesmo só para as instruções e ferramentas do assistente (cerca de {tokens} tokens). Escolha um modelo com uma janela maior.',
  'chat.fitOverheadDevice':
    'A janela de {model} (~{window} tokens) é pequena demais para as instruções e ferramentas do assistente neste dispositivo (cerca de {tokens} tokens). Escolha um modelo com uma janela maior.',
  'chat.noFileWritten': 'Nenhum ficheiro foi escrito nesta resposta.',
  'chat.tooSmall': 'demasiado pequeno para este chat',
  'chat.noToolCalls': 'ferramentas através de instruções',
  'models.showAll': 'Mostrar todos os modelos',
  'models.hideUnfit': 'Ocultar modelos que não conseguem executar o agente',
  'models.hiddenNote':
    'Modelos ocultos que não conseguem executar o agente: {count}. Ative para os ver com o motivo; pode ainda escolher um.',
  'models.whyNotChat': 'não é um modelo de chat',
  'models.whyNoTools': 'sem chamadas de ferramentas',
  'models.whyTooSmall': 'demasiado pequeno para o agente',
  'picker.title': 'Escolha um modelo',
  'picker.open': 'Pesquisar em todos os modelos…',
  'picker.search': 'Pesquisar modelos',
  'picker.pinned': 'Afixados',
  'picker.recent': 'Recentes',
  'picker.pin': 'Afixar {model}',
  'picker.unpin': 'Desafixar {model}',
  'picker.none': 'Nenhum modelo corresponde a «{query}».',
  'picker.tools': 'ferramentas',
  'picker.vision': 'imagens',
  'chat.allModels': 'Todos os modelos…',
  'files.add': 'Adicionar ficheiros',
  'files.downloadAll': 'Transferir tudo (.zip)',
  'files.clear': 'Apagar todos os ficheiros',
  'files.clearConfirm': 'Apagar todos os ficheiros deste dispositivo? Não é possível anular.',
  'files.note': 'Os ficheiros ficam neste navegador. O assistente pode lê-los e escrever novos.',
  'files.tooLarge': '{name} tem mais de {mb} MB, por isso não foi adicionado.',
  'files.tooManyPixels': '{name} tem mais de {mp} megapíxeis, por isso não foi adicionado.',
  'files.originalNotKept':
    '{name} tem mais de {mb} MB, por isso só o texto foi guardado neste dispositivo - o original não foi guardado.',
  'files.quota':
    'Este navegador já não tem espaço para {name}. Apague alguns ficheiros e tente de novo.',
  'files.failed': 'Não foi possível guardar {name}.',
  'files.zipTooLarge':
    'Os ficheiros têm mais de {mb} MB no total: é demasiado para um só arquivo neste navegador. Transfira-os um a um.',
  'files.zipFailed': 'Não foi possível criar o arquivo.',
  'pdf.scanSeen': 'Digitalização · páginas que o assistente vê: {shown} de {total}',
  'pdf.scanNoImages':
    'Digitalização · este modelo de chat não lê imagens, por isso o assistente não a vê',
  'pdf.mixedSeen': 'Páginas digitalizadas que o assistente vê como imagens: {shown} de {pages}',
  'pdf.mixedNoImages': 'Páginas digitalizadas que este modelo de chat não consegue ler: {pages}',
  'pdf.scanReading': 'A ler a digitalização {name}: página {page} de {total}',
  'pdf.scanStop': 'Parar',
  'pdf.scanUnreadable':
    'Este PDF é uma digitalização, e nenhuma das suas páginas pôde ser lida como imagem.',
  'pdf.scanProtected':
    'Este PDF está protegido por palavra-passe ou tem restrições, por isso as suas páginas digitalizadas não podem ser lidas aqui. Uma cópia guardada sem proteção (por exemplo, impressa para PDF) pode.',
  'pdf.scanStopped': 'Parado: nada de {name} foi anexado.',
  'pdf.failed':
    'Não foi possível ler este PDF. Pode estar danificado, protegido por palavra-passe ou ser demasiado grande.',
  'att.noImages':
    'O modelo da conversa não consegue ler imagens. Escolha outro modelo nas Definições ou descreva a imagem por palavras.',
  'att.noFiles':
    'O modelo da conversa não consegue ler este tipo de ficheiro. Cole antes o texto dele.',
  'img.title': 'Imagens',
  'img.lead':
    'O assistente pode criar imagens com um modelo de imagens de um fornecedor ligado. Cada imagem é paga com a sua chave.',
  'img.leadOff':
    'O assistente pode criar imagens com um modelo de imagens de um fornecedor ligado (cada imagem é paga com a sua chave), do seu próprio servidor ou neste dispositivo.',
  'img.leadServer':
    'O assistente cria imagens com um modelo de imagens do seu servidor, {server}. Corre lá: nenhum fornecedor cobra nada numa chave sua.',
  'img.leadGateway':
    'O assistente cria imagens com um modelo de imagens do Workers AI através do seu Cloudflare AI Gateway. A Cloudflare cobra-as na sua conta.',
  'img.leadDevice':
    'O assistente cria imagens com {model} neste dispositivo. Corre aqui: grátis e offline depois de o modelo ser descarregado.',
  'img.off': 'Desativado',
  'img.model': 'Modelo de imagens',
  'img.auto': 'Automático: {model}',
  'img.none':
    'Nenhum dos fornecedores ligados consegue criar imagens aqui. O Google AI, a OpenAI, o OpenRouter e o Cloudflare AI Gateway conseguem.',
  'img.noModel': 'Esta chave de {provider} não tem nenhum modelo de imagens.',
  'img.pictures': 'Quando peço uma imagem',
  'img.picturesAsk': 'Perguntar-me',
  'img.picturesGenerate': 'Gerar sempre',
  'img.picturesDraw': 'Desenhar sempre',
  'img.picturesNote':
    '«Perguntar-me»: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (usa a quota de imagens desta chave) ou desenhá-la em SVG.',
  'img.picturesNoteServer':
    '«Perguntar-me»: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (o seu servidor fá-la) ou desenhá-la em SVG.',
  'img.picturesNoteGateway':
    'Perguntar-me: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (o seu gateway fá-la, a Cloudflare cobra) ou desenhá-la em SVG.',
  'img.picturesNoteDevice':
    '«Perguntar-me»: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (feita neste dispositivo, grátis) ou desenhá-la em SVG.',
  'img.deviceNote':
    'As imagens são criadas por {model} neste dispositivo: a descrição não é enviada para lado nenhum, e é gratuito. Uma imagem tem 384 × 384 píxeis e demora alguns minutos; o chat mostra o progresso, com Parar.',
  'img.deviceNoteCpu':
    'As imagens são criadas por {model} neste dispositivo: a descrição não é enviada para lado nenhum, e é gratuito. Uma imagem tem 512 × 512 píxeis e demora alguns minutos; o chat mostra o progresso, com Parar.',
  'img.deviceNote512':
    'As imagens são criadas por {model} neste dispositivo: a descrição não é enviada para lado nenhum, e é gratuito. Uma imagem tem 512 × 512 píxeis e demora alguns minutos; o chat mostra o progresso, com Parar.',
  'img.deviceNote1024':
    'As imagens são criadas por {model} neste dispositivo: a descrição não é enviada para lado nenhum, e é gratuito. Uma imagem tem 1024 × 1024 píxeis e demora alguns minutos; o chat mostra o progresso, com Parar.',
  'img.deviceOffer':
    'As imagens também podem ser criadas neste dispositivo, sem fornecedor e sem enviar nada: transfira {model} ({size}) abaixo e depois escolha «{option}» acima. Corre no chip gráfico e demora alguns minutos por imagem.',
  'img.deviceModel': 'Modelo neste dispositivo',
  'img.deviceOfferCpu':
    'As imagens também podem ser criadas neste dispositivo, sem fornecedor e sem enviar nada: transfira {model} ({size}) abaixo e depois escolha «{option}» acima. Corre no processador e demora alguns minutos por imagem.',
  'img.deviceAbsent':
    'As imagens devem ser criadas neste dispositivo, mas {model} não está aqui - eliminado, limpo pelo navegador, ou este é outro dispositivo. Transfira-o abaixo ou escolha um fornecedor: até lá, não se cria nenhuma imagem.',
  'img.deviceMaking': 'A criar a imagem neste dispositivo: {percent}%',
  'img.deviceLoading': 'A carregar {model} neste dispositivo…',
  'img.references':
    'Para uma imagem sua ou de algo que mostre (uma fotografia anexada, uma imagem dos seus ficheiros), o assistente envia essa imagem para {provider} juntamente com a descrição, para que o resultado se pareça com ela.',
  'img.noReferences':
    'Este modelo de imagens trabalha só com palavras: não consegue usar uma fotografia anexada, por isso uma imagem sua não se vai parecer consigo.',
  'img.refused': 'A imagem não foi criada. {reason}',
  'search.title': 'Pesquisa na web',
  'search.lead':
    'O assistente pode pesquisar na web quando uma pergunta precisa de factos atuais. Os resultados aparecem sob o passo dele e a resposta cita-os; um resultado abre num novo separador. A própria aplicação não descarrega nenhuma página.',
  'search.on': 'Pesquisar na web',
  'search.model': 'Modelo que pesquisa',
  'search.noModel': 'Esta chave do {provider} não tem nenhum modelo que consiga pesquisar.',
  'search.sends':
    'Uma pesquisa envia ao {provider} apenas a consulta que o assistente escreve - nunca a sua conversa nem os seus ficheiros - com a sua chave do {provider}.',
  'search.costGoogle':
    'Cada pesquisa é uma chamada curta ao Gemini com o Google Search. O nível gratuito da Google permite cerca de 20 pesquisas por dia por modelo e chave; alguns modelos, e as contas mais recentes, não têm pesquisas gratuitas.',
  'search.costAnthropic':
    'A Anthropic cobra 10 USD por cada 1000 pesquisas. Um administrador da conta pode desativar a pesquisa na web.',
  'search.costOpenai':
    'A OpenAI cobra 10 USD por cada 1000 pesquisas com um modelo de raciocínio, 25 USD sem ele.',
  'search.costOpenrouter':
    'O OpenRouter desconta cada pesquisa dos seus créditos (cerca de 0,007 USD com a pesquisa Exa), também com um modelo gratuito.',
  'search.costKimi': 'A Moonshot AI cobra 0,005 USD por pesquisa.',
  'search.costQwen':
    'O Model Studio cobra cada pesquisa: 10 USD por cada 1000 em Singapura, cerca de 0,57 USD por cada 1000 em Pequim.',
  'search.tokens':
    'Os tokens do modelo de pesquisa acrescem; contam no consumo da resposta, as tarifas por pesquisa não.',
  'search.failed':
    'A pesquisa na web não foi feita ({model}). {reason} A resposta continuou sem ela.',
  'search.quota':
    'A quota de pesquisa deste modelo com esta chave esgotou-se por agora ({status}), ou o plano da chave não a inclui.',
  'search.notOffered':
    'Este modelo não está disponível para esta chave ({status}): escolha outro modelo para a pesquisa.',
  'search.disabled':
    'A pesquisa na web está desativada para esta conta; o administrador dela pode ativá-la.',
  'search.action': 'Definições da pesquisa na web',
  'voice.title': 'Voz',
  'voice.lead': 'Fale em vez de escrever e ouça as respostas.',
  'voice.stt': 'Fala para texto',
  'voice.sttNone':
    'Nenhum dos seus fornecedores transforma aqui a fala em texto (a Google, a OpenAI, o OpenRouter e o Cloudflare AI Gateway sim).',
  'voice.sttModel': 'Modelo de fala para texto',
  'voice.sttSound':
    'O som vai para {provider} com a sua chave, só quando usa o microfone ou anexa uma gravação. O que o microfone ouve não fica neste dispositivo.',
  'voice.sttCostOpenai': 'A OpenAI cobra ao minuto de áudio: cerca de $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'A Google cobra o áudio como tokens de entrada do modelo (cerca de 25 por segundo); uma chave gratuita tem um limite diário.',
  'voice.sttCostOpenrouter':
    'Neste dispositivo a gravação é convertida num ficheiro WAV; o OpenRouter passa-a ao fornecedor do modelo escolhido, a quem se pede que escreva apenas o que foi dito. É cobrada como entrada de áudio desse modelo, aos preços que o OpenRouter indica para ele.',
  'voice.dictation': 'Ditado: o microfone na caixa de mensagem',
  'voice.engine': 'Reconhecido por',
  'voice.engineProvider': '{provider}, com a sua chave',
  'voice.engineGateway': 'O seu Cloudflare AI Gateway',
  'voice.engineBrowser': 'O serviço de voz do próprio navegador',
  'voice.engineBrowserNote':
    'Com o serviço do navegador a sua voz vai para o fabricante do navegador — Google no Chrome, Apple no Safari —, não para um fornecedor que tenha ligado.',
  'voice.readTitle': 'Leitura em voz alta',
  'voice.read': 'Um botão Ouvir em cada resposta',
  'voice.readBy': 'Lido por',
  'voice.readDevice': 'As vozes deste dispositivo (gratuito)',
  'voice.readDeviceNote':
    'A maioria das vozes do navegador está neste dispositivo e funciona sem rede; uma voz online (assinalada) envia o texto ao fabricante do navegador.',
  'voice.online': 'online',
  'voice.readProvider': 'Uma voz de {provider}',
  'voice.readClone': 'A sua voz neste dispositivo',
  'voice.readModel': 'Um modelo de voz neste dispositivo',
  'voice.cloneNote':
    '{voice} lê em inglês neste dispositivo: nada é enviado. Os outros idiomas são lidos pela voz do dispositivo, abaixo. O primeiro excerto demora um pouco.',
  'voice.modelNote':
    '{model} lê neste dispositivo com a voz escolhida: nada é enviado, e é gratuito. Um idioma que não tem é lido pela voz do dispositivo abaixo. O primeiro trecho demora um pouco.',
  'voice.cloneOther':
    'A sua voz neste dispositivo só fala inglês: isto foi lido pela voz do dispositivo.',
  'voice.modelOther': '{model} não fala este idioma: foi lido pela voz do dispositivo.',
  'voice.readSends':
    'O texto da resposta vai para {provider} com a sua chave sempre que carrega em Ouvir.',
  'voice.readSendsServer':
    'O texto da resposta vai para o seu servidor, {provider}, sempre que carrega em Ouvir.',
  'voice.readSendsGateway':
    'O texto da resposta passa pelo seu Cloudflare AI Gateway sempre que carrega em Ouvir.',
  'voice.sttSoundGateway':
    'O som passa pelo seu Cloudflare AI Gateway, só quando usa o microfone ou anexa uma gravação. O que o microfone ouve não fica neste dispositivo.',
  'voice.sttCostCloudflare':
    'O Workers AI cobra por minuto de áudio: cerca de $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'O Workers AI cobra pelo texto lido: $0.015 (aura-1) ou $0.030 (aura-2) por mil caracteres.',
  'voice.ttsModel': 'Modelo de texto para fala',
  'voice.ttsCostOpenai':
    'A OpenAI cobra pelo texto lido: cerca de $0.015 por minuto (gpt-4o-mini-tts), $15 por milhão de caracteres (tts-1).',
  'voice.ttsCostGoogle':
    'A Google cobra a fala como tokens de saída do modelo; uma chave gratuita tem um limite diário.',
  'voice.voice': 'Voz',
  'voice.voiceDefault': 'a predefinida do navegador',
  'voice.noDeviceVoice':
    'Este navegador não tem voz para esta língua: as respostas são lidas com a voz predefinida.',
  'voice.cannotRead':
    'Este navegador não consegue ler em voz alta. Escolha a voz de um fornecedor ou outro navegador.',
  'voice.failed': 'A fala para texto não funcionou: {reason}',
  'voice.ttsCostLocal': 'Grátis: lê o seu próprio servidor.',
  'voice.readFallback':
    'O seu servidor não respondeu, por isso esta resposta é lida com a voz deste dispositivo.',
  'voice.readReplaced':
    '{provider} não tem nenhuma voz disponível neste momento, por isso esta resposta é lida com outra voz.',
  'voice.readFailed': 'A leitura em voz alta não funcionou: {reason}',
  'voice.notTranscript':
    'O modelo não respondeu com uma transcrição do que foi dito: escolha outro modelo de fala para texto em Definições → Voz.',
  'voice.unreadable': 'Este navegador não conseguiu ler a gravação.',
  'voice.tooLong': 'A gravação tem mais de 5 minutos.',
  'voice.pendingStt':
    'A conversão de voz em texto usa {model}, que ainda não está neste dispositivo: o ditado e o modo «À vez» ficam desligados até ser transferido.',
  'voice.pendingRead':
    'A leitura em voz alta usa {model}, que ainda não está neste dispositivo: até ser transferido, leem as vozes do dispositivo.',
  'voice.pendingSetup':
    '{model}, escolhido em Definições → Voz, não pode funcionar neste dispositivo: escolha outro modelo aí.',
  'voice.pendingAction': 'Definições de voz',
  'talk.title': 'Conversa',
  'talk.lead':
    'Fale de mãos livres: o assistente ouve, responde em voz alta e volta a ouvir. O que é dito fica na conversa como texto. O som não é guardado.',
  'talk.on': 'Conversa por voz',
  'talk.way': 'Como falar',
  'talk.wayLive': 'Transmissão do Google AI',
  'talk.wayChain': 'Reconhecimento e leitura em voz alta',
  'talk.price': 'Cerca de {price} por minuto',
  'talk.priceUnder': 'Menos de {price} por minuto',
  'talk.soundLive':
    'O som é transmitido para o Google AI com a sua chave, e o Google responde em voz alta.',
  'talk.soundSent': 'O som é enviado para {provider} com a sua chave para ser escrito como texto.',
  'talk.soundServer':
    'O som é enviado para o seu servidor, {provider}, para ser escrito como texto.',
  'talk.soundGateway': 'O som passa pelo seu Cloudflare AI Gateway para ser escrito como texto.',
  'talk.soundHere':
    'A fala é reconhecida neste dispositivo e o seu som não é enviado para lado nenhum.',
  'talk.readBy': '{provider} lê as respostas em voz alta e recebe o texto delas.',
  'talk.readBrowser': 'As vozes do seu navegador leem as respostas.',
  'talk.readHere': 'Um modelo de voz neste dispositivo lê as respostas.',
  'talk.none':
    'Para falar aqui, ligue o Google AI ou um fornecedor que reconheça fala, ou transfira um modelo de voz.',
  'talk.name': 'Nome do assistente',
  'talk.nameHint': 'Pode chamá-lo por ele. Vazio: sem nome.',
  'talk.silence': 'Terminar após silêncio de',
  'talk.max': 'Conversa mais longa',
  'talk.minutes': '{count} min',
  'talk.strict': 'Um «sim» falado precisa também de um número',
  'talk.strictHint':
    'Numa conversa, diga «sim» e o número que ouvir; à vez, só um botão o permite.',
  'talk.needsPress': 'Só um botão permite isto: um «sim» falado não chega.',
  'talk.bargeIn': 'Interromper a leitura com a voz',
  'talk.bargeInOff': 'Desligado',
  'talk.bargeInOffHint':
    'O microfone está fechado enquanto uma resposta é lida. O botão parar termina a leitura.',
  'talk.bargeInAuto': 'Inteligente',
  'talk.bargeInAutoHint':
    'Continue a falar um ou dois segundos para parar a leitura e fale quando a aplicação voltar a ouvir: o que disser por cima da leitura não é enviado. Uma única palavra curta pode não bastar, e uma voz pouco mais alta do que o altifalante pode nem sequer a parar. Com algumas vozes, como as do aparelho, não consegue distinguir a sua voz da leitura: o microfone mantém-se então fechado. Quando o som da leitura regressa com muito atraso, como em muitas colunas Bluetooth, a voz não a para: use o botão de parar.',
  'talk.bargeInAlways': 'Sempre',
  'talk.bargeInAlwaysHint':
    'Com auscultadores. Num altifalante, o assistente ouve-se a si próprio.',
  'talk.tasks': 'Várias coisas ao mesmo tempo',
  'talk.tasksHint':
    'Até 3 tarefas trabalham em segundo plano enquanto fala. Cada uma pergunta antes de alterar algo, e pode perguntar como está a correr ou pará-la. Desativado: uma coisa de cada vez.',
  'talk.tasksHintOne':
    'As tarefas trabalham em segundo plano enquanto fala, uma de cada vez: as outras aguardam a sua vez. Cada uma pergunta antes de alterar algo, e pode perguntar como está a correr ou pará-la.',
  'talk.taskTokens': 'Orçamento de tokens das tarefas',
  'talk.taskTokensHint':
    'Para todas as tarefas de uma conversa em conjunto. Quando se esgota, é-lhe perguntado se é para continuar.',
  'talk.tokens': '{tokens} tokens',
  'talk.tokensNone': 'Sem limite',
  'talk.autopilot': 'Piloto automático nas conversas',
  'talk.autopilotHint':
    'As ações correm sem perguntas, incluindo as irreversíveis. É mostrado um aviso uma vez.',
  'talk.consentTitle': 'Enviar o som para {provider}?',
  'talk.consentKept':
    'O som não é guardado. O que foi dito passa a ser mensagens normais da conversa.',
  'talk.consentAllow': 'Permitir e começar',
  'talk.autoTitle': 'Em piloto automático',
  'talk.autoSoon': 'É executado após o anúncio se não falar. Diga «{stop}» para cancelar.',
  'talk.autoIn': 'É executado dentro de {seconds} s se não falar. Diga «{stop}» para cancelar.',
  'talk.stop': 'Parar',
  'talk.errorKey':
    'A chave de {provider} está em falta ou foi recusada. Verifique-a em «Fornecedores».',
  'talk.errorOffline': 'Está offline. Uma conversa precisa de ligação.',
  'talk.errorStart': 'Não foi possível iniciar a conversa.',
  'talk.modes':
    'Cada modo de voz é ligado pelo seu próprio botão por baixo da caixa de mensagem. Aqui vê-se com que funciona cada um.',
  'talk.change': 'Alterar',
  'set.title': 'Definições',
  'set.back': 'Voltar à conversa',
  'set.closeConfirm': 'Fechar sem guardar? O que escreveu no formulário será perdido.',
  'set.language': 'Idioma',
  'set.languageAuto': 'Automático: {language}',
  'set.appearance': 'Aspeto',
  'set.appearanceStandard': 'Padrão',
  'set.appearanceGlass': 'Vidro',
  'set.appearancePaper': 'Papel',
  'set.appearanceContrast': 'Alto contraste',
  'set.appearanceNote':
    'O vidro fica opaco por si só quando o dispositivo pede menos transparência ou mais contraste.',
  'set.providers': 'Fornecedores',
  'set.operator': 'Responde na conversa',
  'set.useForChat': 'Usar na conversa',
  'set.connected': 'Ligado',
  'set.connect': 'Ligar',
  'set.recheck': 'Verificar a chave',
  'set.replaceKey': 'Substituir a chave',
  'set.keyOk': 'A chave funciona.',
  'set.remove': 'Remover a chave',
  'set.removeConfirm': 'Remover a chave de {provider} deste dispositivo?',
  'set.models': 'Modelos',
  'set.subagents': 'Agentes auxiliares',
  'set.subagentsLead':
    'O assistente pode iniciar ajudantes para partes de uma tarefa. Usam os mesmos modelos, gastam o orçamento desta conversa e pedem autorização antes de fazer alterações, tal como o assistente.',
  'set.tools': 'Ferramentas',
  'set.toolsLead': 'O que o assistente faz sozinho. O que desligar ele não recebe.',
  'set.runJs': 'Executar JavaScript',
  'set.runJsLead': 'Cálculos exatos, datas e análise de dados. Sem acesso à rede.',
  'set.runSql': 'Tabelas SQL',
  'set.runSqlLead':
    'Uma base de dados em memória para totais, agrupamentos e classificações. Dura uma tarefa.',
  'set.workspace': 'Ficheiros',
  'set.workspaceLead':
    'O assistente lê os seus ficheiros e guarda novos. Ficam neste dispositivo. Desligar não apaga nada.',
  'set.webFetch': 'Leitura de sites',
  'set.webFetchLead': 'O assistente abre páginas e lê-as.',
  'set.hosts': 'Endereço do site',
  'set.hostsNote':
    '{wildcard} inclui os subdomínios. Num navegador, só é possível ler os sites que o permitem.',
  'set.hostsNoteAccess':
    '{wildcard} inclui os subdomínios. Só é possível ler os sites que o permitem ou nos quais permitiu a extensão.',
  'set.hostsSecret': 'Isto parece uma palavra-passe ou uma chave.',
  'set.onlyAllowed': 'Só os permitidos',
  'set.anySite': 'Qualquer um',
  'set.anySiteWarn':
    'Assim o assistente pode ler qualquer site público, e uma página pode conter texto escrito para o conduzir.',
  'set.hostBad': 'Escreva o endereço de um site, por exemplo en.wikipedia.org.',
  'set.hostDuplicate': '{host} já está na lista.',
  'set.hostsFull': 'A lista está cheia. Remova um site para adicionar outro.',
  'set.hostLast': 'O último site fica na lista. Para não ler nenhum site, desligue a leitura.',
  'set.hostsAsk':
    'Se for preciso um site que não está na lista, o assistente pergunta na conversa.',
  'set.siteFromChat': 'adicionado a partir da conversa',
  'set.keyAdd': 'Adicionar uma chave',
  'set.keyAddSite': 'Adicionar um site com chave',
  'set.keySites': 'Sites com chaves',
  'set.keyHeaders': 'Chave adicionada: {names}',
  'set.keyMissing': 'Falta a chave',
  'set.keyWrites': 'Pode alterar dados',
  'set.keyListed': 'O site aparece sozinho na lista dos permitidos.',
  'set.keyHow': 'Como enviar',
  'set.keyBearer': 'Token Bearer',
  'set.keyCustom': 'Cabeçalho próprio',
  'set.keyToken': 'Token',
  'set.keySaved': 'Guardado',
  'set.keyReplace': 'Para o substituir, escreva um novo.',
  'set.keyPrivate': 'O assistente não vê a chave. Só é enviada para {host}.',
  'set.keyPrivateSite': 'O assistente não vê a chave. Só é enviada para este site.',
  'set.keyCors': 'Aqui só funcionam os serviços que aceitam pedidos a partir de um navegador.',
  'set.keyCorsAccess':
    'Para um serviço que não aceita pedidos a partir de um navegador, abra o site dele num separador e permita aí a extensão.',
  'set.keyMoreHeader': 'Adicionar outro cabeçalho',
  'set.keyRemoveHeader': 'Remover o cabeçalho',
  'set.keyWrite': 'Permitir alterar dados',
  'set.keyWriteNote':
    'Caso contrário, o assistente só pode ler. As alterações são confirmadas pelas regras habituais da conversa.',
  'set.keyDeleteSite': 'Eliminar site',
  'set.keyDelete': 'Eliminar chave',
  'set.keyDeleteAsk': 'Eliminar {host}? A chave também é eliminada.',
  'set.keyDeleteLast':
    '{host} é o único site permitido, por isso fica na lista. Só a chave é eliminada.',
  'set.keyBadHost': 'Escreva um só endereço exato, como api.example.com, sem *.',
  'set.keyHasOne': '{host} já tem uma chave.',
  'set.keyTooMany': 'No máximo {max} sites podem ter chaves.',
  'set.keyNoToken': 'Escreva o token.',
  'set.keyNoName': 'Escreva o nome do cabeçalho.',
  'set.keyBadName': '{name} não é um nome de cabeçalho.',
  'set.keyRefusedName': 'O navegador não permite definir {name}.',
  'set.keyTwice': '{name} aparece duas vezes.',
  'set.keyNoValue': 'Escreva o valor do cabeçalho.',
  'set.keyBadValue': 'Um valor é uma linha de letras latinas, algarismos e sinais.',
  'set.keyManyHeaders': 'No máximo {max} cabeçalhos por site.',
  'set.keyNotSaved': 'Não foi possível guardar a chave.',
  'chat.siteBlocked':
    '{host} não respondeu ao navegador. Aqui só funcionam os serviços que aceitam pedidos a partir de um navegador; o site também pode estar em baixo.',
  'chat.siteBlockedAccess':
    '{host} não respondeu. Se não aceitar pedidos a partir de um navegador, abra-o num separador e permita aí a extensão; o site também pode estar em baixo.',
  'chat.siteBlockedWrite':
    'A alteração pode ter sido feita mesmo assim: verifique no site antes de tentar de novo.',
  'set.siteListFull':
    'A lista de sites está cheia, por isso {host} não foi guardado. Por agora o assistente pode lê-lo e volta a perguntar mais tarde.',
  'set.siteNotSaved':
    'Não foi possível adicionar {host} à lista de sites. Por agora o assistente pode lê-lo e volta a perguntar mais tarde.',
  'set.ask': 'Perguntas para si',
  'set.askLead': 'O assistente pode perguntar quando lhe faltar alguma coisa.',
  'set.approvals': 'Aprovações',
  'set.approvalsLead': 'Quando perguntar antes de uma ação. O mesmo muda-se na conversa.',
  'set.data': 'Os seus dados',
  'set.dataText':
    'As chaves, as conversas e as definições ficam neste navegador. As suas mensagens só vão para os fornecedores cujos modelos respondem na conversa, cada um com a sua própria chave.',
  'set.dataFiles':
    'Os ficheiros que adiciona e os que o assistente escreve também ficam neste navegador e são apagados com tudo o resto.',
  'set.deleteAll': 'Apagar tudo neste dispositivo',
  'set.deleteAllText':
    'Remove deste navegador as suas chaves, conversas, listas de modelos e definições, e a cópia offline da aplicação. Os fornecedores não guardam nada disso.',
  'set.deleteAllConfirm':
    'Apagar as suas chaves, conversas, listas de modelos e definições deste dispositivo? Não é possível anular.',
  'legal.note': 'Gratuito e de código aberto, disponibilizado tal como está, sem garantia.',
  'legal.terms': 'Termos de utilização',
  'legal.support': 'Apoiar o projeto',
  'set.deleteAllGo': 'Apagar tudo',
  'set.deleteHeld':
    'Ainda não foi tudo apagado: os seus dados ainda estão a ser usados. Feche os outros separadores e janelas da aplicação, e a eliminação termina sozinha.',
  'bk.backUpFirst': 'Fazer primeiro uma cópia',
  'bk.title': 'Cópia de segurança',
  'bk.lead':
    'Um só ficheiro com as suas conversas, definições, modelos escolhidos, competências e servidores MCP – e, se quiser, os seus ficheiros e chaves. Guarde-o fora deste navegador: em Ficheiros, numa nuvem ou num computador.',
  'bk.ios':
    'No iPhone e no iPad, cada cópia da aplicação no ecrã principal guarda as suas próprias chaves, conversas e ficheiros: uma cópia adicionada de novo começa vazia, e remover uma cópia apaga o que ela contém. Para passar para uma cópia nova, faça uma cópia de segurança na antiga e restaure-a na nova.',
  'bk.last': 'Última cópia de segurança: {date}',
  'bk.never': 'Última cópia de segurança: nunca',
  'bk.backUp': 'Fazer cópia de segurança',
  'bk.restore': 'Restaurar uma cópia de segurança',
  'bk.start': 'Vem de outra cópia da aplicação? Restaure aqui a cópia de segurança dela.',
  'bk.includeFiles': 'Incluir os ficheiros',
  'bk.filesCount': 'Ficheiros: {count}, {size}',
  'bk.passphraseTitle': 'Chaves (opcional)',
  'bk.passphrase': 'Frase-passe',
  'bk.passphraseAgain': 'Frase-passe novamente',
  'bk.passphraseHint':
    'Pelo menos {min} caracteres. Algumas palavras sem relação entre si são fáceis de lembrar e difíceis de adivinhar.',
  'bk.strength.weak': 'Robustez: fraca',
  'bk.strength.fair': 'Robustez: média',
  'bk.strength.strong': 'Robustez: forte',
  'bk.noKeys':
    'Sem frase-passe, as chaves não ficam nesta cópia – terá de as introduzir de novo depois de restaurar.',
  'bk.withKeys':
    'As suas chaves e os valores dos cabeçalhos MCP vão para a cópia, cifrados com esta frase-passe. Sem ela ninguém os pode ler, nem esta aplicação. Guarde a frase-passe longe do ficheiro.',
  'bk.oauthNote':
    'As sessões iniciadas em servidores MCP nunca vão numa cópia: depois de restaurar, inicie sessão de novo.',
  'bk.download': 'Transferir a cópia de segurança',
  'bk.saved': 'Guardada como {name}. Guarde-a fora deste navegador.',
  'bk.err.short': 'A frase-passe tem menos de {min} caracteres.',
  'bk.err.mismatch': 'As duas frases-passe não são iguais.',
  'bk.err.files':
    'Os seus ficheiros ocupam mais de {mb} MB no total: é demasiado para uma cópia. Desmarque «Incluir os ficheiros» ou apague primeiro alguns ficheiros.',
  'bk.err.failed': 'Não foi possível fazer a cópia de segurança. Nada foi guardado.',
  'bk.restoreLead':
    'Escolha um ficheiro de cópia de segurança desta aplicação. Nada é escrito antes de ver o que contém.',
  'bk.choose': 'Escolher o ficheiro da cópia',
  'bk.made': 'Feita em {date}.',
  'bk.part.chats': 'Conversas: {count}',
  'bk.part.settings': 'Definições (as suas são substituídas)',
  'bk.part.settingsOver': 'Definições (as da cópia substituem as suas)',
  'bk.part.models': 'Modelos escolhidos: {count}',
  'bk.part.skills': 'Competências: {count}',
  'bk.part.mcp': 'Servidores MCP: {count}',
  'bk.part.memory': 'Notas: {count}',
  'bk.part.lessons': 'Lições: {count}',
  'bk.part.bad': 'Esta parte não passou nas verificações e fica de fora.',
  'bk.replaceSkills': 'Substituir as minhas competências com o mesmo nome: {names}',
  'bk.fl.lead': 'Feita pela app Flutter. O que esta app não tem fica de fora:',
  'bk.fl.chatSource':
    'Conversas com um agente num servidor, voltam como conversas normais: {count}',
  'bk.fl.skillBuiltin': 'Competências com o nome de uma competência integrada aqui: {count}',
  'bk.fl.sse': 'Servidores MCP com o protocolo antigo HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'O modelo de conversa daquele dispositivo: transfira um aqui.',
  'bk.fl.backend': 'O servidor do agente: aqui não é um fornecedor.',
  'bk.fl.look': 'O seu aspeto: esta app mantém o seu.',
  'bk.fl.server': 'O endereço do seu servidor só volta com as chaves.',
  'bk.fl.gateway': 'O endereço do gateway só volta com as chaves.',
  'bk.fl.settings':
    'Os interruptores próprios da app Flutter, a janela de contexto e as rondas por passo, a voz daquele dispositivo e os modelos escritos à mão.',
  'bk.fl.keysLeft': 'Chaves sem fornecedor aqui, deixadas de fora: {count}',
  'bk.unread': 'Deixados de fora, porque um restauro não os consegue aceitar: {count}',
  'bk.leftOut': 'Não estão no ficheiro, porque um restauro não os aceitaria ({count}): {names}',
  'bk.merge':
    'As conversas e os ficheiros são acrescentados aos seus, e nada seu é substituído. Uma conversa que esteja nos dois lados fica na versão mais recente.',
  'bk.keysInside': 'As chaves estão nesta cópia, protegidas por uma frase-passe.',
  'bk.keysOutside': 'As chaves não estão nesta cópia – terá de as introduzir de novo.',
  'bk.keysPassphrase': 'Frase-passe da cópia',
  'bk.restoreNow': 'Restaurar',
  'bk.restoreNoKeys': 'Restaurar sem as chaves',
  'bk.err.notBackup': 'Este ficheiro não é uma cópia de segurança desta aplicação.',
  'bk.err.damaged':
    'Esta cópia está danificada ou foi alterada e não pode ser lida. Nada foi restaurado.',
  'bk.err.tooLarge':
    'Este ficheiro é maior do que uma cópia de segurança desta aplicação pode ser.',
  'bk.err.newer':
    'Esta cópia foi feita por uma versão mais recente da aplicação. Recarregue a aplicação para a atualizar e tente de novo.',
  'bk.err.needPassphrase': 'Introduza a frase-passe da cópia, ou restaure sem as chaves.',
  'bk.err.passphrase': 'Esta frase-passe não abre as chaves desta cópia. Nada foi restaurado.',
  'bk.err.write':
    'não foi possível escrever esta parte (o armazenamento está cheio?) e nada dela foi guardado.',
  'bk.done': 'Restaurado. Reinicie a aplicação para ver tudo.',
  'bk.res.chats':
    'Conversas: adicionadas {added}, atualizadas {updated}, mantidas como estavam {kept}.',
  'bk.res.files':
    'Ficheiros: adicionados {added} ({renamed} deles ao lado de um ficheiro com o mesmo nome), já existiam {same}.',
  'bk.res.skills':
    'Competências: adicionadas {added}, substituídas {replaced}, suas mantidas {kept}.',
  'bk.res.mcp': 'Servidores MCP: adicionados {added}, já existiam {kept}.',
  'bk.res.mcpAllow':
    'Os servidores MCP restaurados trazem de volta «Permitir sempre» para algumas das suas ferramentas ({count}). Verifique-as em Definições, Servidores MCP.',
  'bk.res.memory': 'Notas: {added} adicionadas, {kept} já cá estavam.',
  'bk.res.memoryFull': 'As notas estão cheias: {count} ficaram de fora.',
  'bk.res.lessons': 'Lições: {added} adicionadas, {kept} já cá estavam.',
  'bk.res.lessonsFull': 'As lições estão cheias: {count} ficaram de fora.',
  'bk.res.models': 'Modelos escolhidos: restaurados.',
  'bk.res.settings': 'Definições: restauradas.',
  'bk.res.keys': 'Chaves: restauradas {added}, mantidas {kept} (este dispositivo tem as suas).',
  'bk.res.noKeys':
    'Nenhuma chave foi restaurada: introduza-as de novo em Definições, Fornecedores.',
  'bk.res.signIn':
    'Servidores MCP com início de sessão: inicie sessão de novo em Definições, Servidores MCP.',
  'bk.res.noHeaders':
    'Os servidores MCP cujos valores de cabeçalho não estavam na cópia não conseguem ligar-se: remova-os e adicione-os de novo com os valores.',
  'bk.restart': 'Reiniciar a aplicação',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplicação e dados',
  'own.title': 'Uma voz sua',
  'own.lead':
    'As respostas podem ser lidas com uma voz sua: o seu servidor ({server}) cria-a a partir de um clip curto seu, ou usa uma voz que já tem. O clip vai só para esse servidor, em {url}, e para mais lado nenhum.',
  'own.needServer':
    'Ligue primeiro «{server}» (Definições → Fornecedores) para adicionar uma voz sua.',
  'own.how': 'Como',
  'own.howVllm': 'Criá-la a partir de um clip (vLLM-Omni)',
  'own.howChatterbox': 'Criá-la a partir de um clip (Chatterbox TTS API)',
  'own.howNamed': 'Uma voz que o meu servidor já tem',
  'own.name': 'Nome da voz',
  'own.nameHint': 'Letras, algarismos, espaços, pontos, hífenes ou sublinhados; até 40.',
  'own.errTaken': 'Já tem uma voz com este nome.',
  'own.consent': 'Use apenas a sua própria voz, ou a de quem lhe deu autorização para a copiar.',
  'own.chatHint': 'Ou no chat: anexe um ficheiro de áudio e peça «faz a minha voz a partir disto».',
  'own.madeRecord': 'Voz {name} criada a partir da sua gravação em {server}.',
  'own.record': 'Gravar',
  'own.stop': 'Parar',
  'own.pick': 'Escolher um ficheiro de áudio',
  'own.clipHint': 'Até {seconds} segundos, num sítio sossegado; 10 MB no máximo.',
  'own.clipReady': 'Clip pronto ({size}). Só é enviado quando criar a voz.',
  'own.keep': 'Guardar o clip neste dispositivo',
  'own.keepHint':
    'Desligado: o clip desaparece quando a voz fica pronta. Ligado: guardado só neste navegador (nunca numa cópia de segurança) e apagado com a voz.',
  'own.create': 'Criar a voz',
  'own.add': 'Adicionar a voz',
  'own.created': 'A voz {name} está pronta. Escolha-a acima, em Voz.',
  'own.createdNotKept':
    'A voz {name} está pronta, mas este navegador não conseguiu guardar o clip.',
  'own.failed': 'A voz não foi criada. {reason}',
  'own.errName':
    'Dê um nome à voz: letras, algarismos, espaços, pontos, hífenes ou sublinhados, até 40.',
  'own.errClip': 'Grave um clip ou escolha um ficheiro de áudio até 10 MB.',
  'own.micRefused': 'O microfone não foi autorizado.',
  'own.cloned': '{name} (clonada)',
  'own.onServer': '{name} (no seu servidor)',
  'own.kept': 'clip guardado aqui',
  'own.deleteAsk':
    'Apagar {name}? O clip é apagado aqui e pede-se ao seu servidor que apague a voz.',
  'own.deleted': '{name} foi apagada, aqui e no seu servidor.',
  'own.deletedNamed': '{name} foi tirada desta lista; a voz continua no seu servidor.',
  'own.deleteUnreached':
    '{name} foi apagada aqui, mas o seu servidor não respondeu: a voz pode ainda lá estar.',
  'dv.title': 'A sua voz neste dispositivo',
  'dv.lead':
    'Crie uma voz com alguns segundos de um clipe seu e ouça as respostas com ela - feita aqui, no chip gráfico, pelo Chatterbox. O clipe fica neste dispositivo e nunca é enviado. Só inglês.',
  'dv.leadMany':
    'Crie uma voz com alguns segundos de um clipe seu e ouça as respostas com ela - feita aqui, no chip gráfico, pelo Chatterbox. O clipe fica neste dispositivo e nunca é enviado.',
  'dv.model': 'Modelo que cria a voz',
  'dv.clipReady': 'Clipe pronto ({size}). Fica neste dispositivo.',
  'dv.created': 'A voz {name} está pronta. Escolha «{option}» em Ler em voz alta, acima.',
  'dv.notKept': 'A voz não foi criada: este navegador não conseguiu guardar o clipe.',
  'dv.deleted': '{name} e o clipe foram eliminados deste dispositivo.',
  'dv.deleteAsk': 'Eliminar {name} e o clipe deste dispositivo?',
  'common.cancel': 'Cancelar',
  'common.close': 'Fechar',
  'common.delete': 'Apagar',
  'common.dismiss': 'Fechar',
  'common.working': 'A trabalhar…',
  'tune.title': 'Definições finas',
  'tune.openFor': 'Definições finas de {model}',
  'tune.lead':
    'Avançado. A app define tudo isto sozinha: altere um campo só se este modelo não funcionar bem. Cada campo diz o que dá o Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Guardar',
  'tune.reset': 'Repor em Auto',
  'tune.resetAll': 'Repor tudo em Auto',
  'tune.errNumber': 'Escreva um número inteiro.',
  'tune.errRange': 'Use um número de {min} a {max}.',
  'tune.window': 'Janela de contexto (tokens)',
  'tune.windowNote':
    'Quanto o modelo lê de uma vez. A conversa é ajustada a ela e compactada antes de ficar cheia.',
  'tune.srcProvider': 'Auto: ~{tokens} (do fornecedor).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (presumida: o servidor não indica nenhuma). Indique a janela com que o servidor o executa.',
  'tune.srcDevice': '{tokens} (neste dispositivo: definida pelo modelo, não aqui).',
  'tune.windowClamped':
    'O fornecedor indica ~{tokens}: uma janela maior seria recusada, por isso usa-se ~{tokens}.',
  'tune.thinking': 'Raciocínio',
  'tune.thinkingNote':
    'Os tokens de raciocínio pagam-se como saída: um nível mais alto ajuda em tarefas difíceis, custa mais e demora mais.',
  'tune.thinkAutoOn': 'Auto: este modelo raciocina por predefinição.',
  'tune.thinkAutoOff': 'Auto: nada é pedido; decide o fornecedor.',
  'tune.optOff': 'Desligado',
  'tune.optLow': 'Baixo',
  'tune.optMedium': 'Médio',
  'tune.optHigh': 'Alto',
  'tune.optBudget': 'Um orçamento de tokens',
  'tune.budget': 'Orçamento de raciocínio (tokens)',
  'tune.budgetNote':
    'A Anthropic e o Gemini aceitam um orçamento exato; os outros fornecedores raciocinam em Alto.',
  'tune.budgetTooBig':
    'Este orçamento não cabe (tem de ser inferior a {tokens}): é usado «{high}».',
  'tune.cap': 'Limite de saída de uma chamada (tokens)',
  'tune.capNote':
    'O máximo que uma chamada pode escrever. Uma resposta ou um ficheiro longo precisa de mais.',
  'tune.capAuto':
    'Auto: cerca de {answer} para uma resposta e {step} para um passo (uma parte da janela).',
  'tune.capAutoThinks':
    'Auto: sem limite enquanto o modelo raciocina; aplica-se o limite do fornecedor.',
  'tune.capClamped': 'Acima da janela (~{tokens}): usa-se ~{tokens}.',
  'tune.tools': 'Chamadas de ferramentas',
  'tune.toolsNote':
    'Nativas: as chamadas de função do próprio modelo. Por instruções: JSON no texto, que qualquer modelo sabe escrever.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Avançado',
  'adv.lead':
    'Como o agente trabalha uma resposta. Auto é o que a app faz sozinha; altere isto só quando precisar.',
  'adv.compaction': 'Compactar conversas longas',
  'adv.compactionNote':
    'Antes de a janela ficar cheia, a parte anterior é resumida. Desligado: uma conversa longa para quando já não couber.',
  'adv.threshold': 'Compactar aos (% da janela)',
  'adv.thresholdAuto':
    'Auto: {value}%. Mais baixo compacta mais cedo, o que custa um resumo mais vezes.',
  'adv.summariser': 'Quem escreve os resumos',
  'adv.summariserAuto': 'Auto: o modelo que escreve as respostas ({model}).',
  'adv.loopNote':
    'Limites de uma resposta. Uma execução que atinja um para no passo seguinte e responde na mesma.',
  'adv.maxPlanSteps': 'Passos num plano',
  'adv.maxIterations': 'Passos executados por resposta',
  'adv.maxRevisions': 'Revisões do plano por resposta',
  'adv.maxToolCalls': 'Chamadas de ferramentas por resposta',
  'adv.helpersPerRun': 'Outros modelos consultados por resposta',
  'adv.stepTimeout': 'Tempo máximo de um passo (segundos)',
  'adv.maxTotalTokens': 'Orçamento de tokens por resposta',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'sem limite',
  'device.title': 'Modelos neste dispositivo',
  'device.lead':
    'Modelos que correm neste navegador, neste dispositivo. Cada um é transferido uma vez - do Hugging Face, e o código dos modelos de conversa também do GitHub - e depois funciona mesmo sem ligação.',
  'device.chatNote':
    'Corre no chip gráfico do dispositivo (WebGPU). Mais pequeno e lento do que os modelos na nuvem, com memória curta da conversa. Só conversa - sem imagens, pesquisa na web ou voz através dele.',
  'device.checking': 'A verificar o que este dispositivo consegue executar…',
  'device.noWebgpu':
    'Os modelos que precisam do chip gráfico - os modelos de chat e o Whisper large v3 turbo - não podem funcionar neste navegador: não tem WebGPU. O Chrome e o Edge recentes, e o Safari 26, têm-no. Nada foi transferido. A voz para texto e a pesquisa por significado, abaixo, funcionam sem ele.',
  'device.noAdapter':
    'Os modelos que precisam do chip gráfico - os modelos de chat e o Whisper large v3 turbo - não podem funcionar aqui: este navegador tem WebGPU, mas nenhum chip gráfico que possa usar (talvez esteja desligado, ou o chip não é suportado). Nada foi transferido. A voz para texto e a pesquisa por significado, abaixo, funcionam sem ele.',
  'device.memoryUnknown':
    'Este navegador não indica quanta memória o dispositivo tem, por isso só são oferecidos modelos que precisam de, no máximo, {limit} de memória gráfica.',
  'device.size': 'Transferência de {size} · precisa de {memory} de memória gráfica',
  'device.bits': 'versão de {bits} bits',
  'device.window1k': 'memória curta: 1024 tokens',
  'device.math32': 'a versão para chips gráficos sem números de 16 bits',
  'device.noF16':
    'Não neste dispositivo: o chip gráfico não tem os números de 16 bits de que esta versão precisa.',
  'device.tooBig': 'Demasiado grande para a memória deste dispositivo.',
  'device.window': 'contexto de ~{window} tokens neste dispositivo',
  'device.windowTooSmall':
    'Não para o chat: a sua janela de ~{window} tokens é pequena demais para as instruções e ferramentas do assistente (precisa de {need}).',
  'device.windowMemory':
    'Não para o chat neste dispositivo: a sua memória gráfica só comporta uma janela de ~{window} tokens para este modelo, e o assistente precisa de {need}.',
  'device.unknownRow':
    'Não oferecido aqui: o navegador não indica se o dispositivo tem memória para ele.',
  'device.showAll': 'Mostrar todos os modelos',
  'device.download': 'Transferir',
  'device.resume': 'Continuar a transferência',
  'device.downloaded': 'No dispositivo',
  'device.partial': 'Transferido em parte',
  'device.progress': 'A transferir e a iniciar: {percent}%',
  'device.stop': 'Parar a transferência',
  'device.stopped':
    'Parado. O que foi transferido fica no dispositivo: continuar transfere só o resto.',
  'device.failed': 'Não foi possível iniciar o modelo neste dispositivo.',
  'device.failedNetwork':
    'A transferência foi interrompida (a ligação ou o servidor). O que foi transferido fica guardado: continuar transfere só o resto.',
  'device.failedGpu':
    'O chip gráfico deste dispositivo não conseguiu executar o modelo (pouca memória, ou não suportado). Experimente um mais pequeno.',
  'device.ready': '{model} está pronto: responde neste dispositivo.',
  'device.kept': 'Este navegador guarda o modelo até o eliminar.',
  'device.mayEvict':
    'O navegador não prometeu guardá-lo: quando faltar espaço no dispositivo, pode eliminar o modelo - nesse caso, transfira-o aqui de novo.',
  'device.continue': 'Continuar',
  'device.delete': 'Eliminar o modelo',
  'device.deleteConfirm':
    'Eliminar {model} deste dispositivo? Transferir de novo transfere tudo outra vez.',
  'device.consentTitle': 'Transferir {model}?',
  'device.consentText':
    'Cerca de {size} serão transferidos de {hosts} (os ficheiros do modelo e a sua biblioteca) e guardados neste dispositivo, neste navegador - numa ligação limitada, isso gasta dados. Depois, este modelo responde no dispositivo: o que lhe escreve não é enviado para lado nenhum. A aplicação continua a enviar o que ativou - modelos de outros fornecedores, os seus servidores MCP, a pesquisa na web. Elimine o modelo aqui quando quiser.',
  'device.consentRuntime':
    'A aplicação também guarda o seu motor de conversa neste dispositivo ({size}), para que o modelo continue a funcionar offline depois de a aplicação ser atualizada. É apagado com o último modelo.',
  'device.consentLicence': 'Ao transferi-lo, aceita a licença do modelo:',
  'device.licenceLabel': 'A sua licença:',
  'device.nonCommercial':
    'Não é para uso comercial: a sua licença só permite investigação e avaliação.',
  'device.commercialLimited':
    'Uso comercial só para organizações com receita anual abaixo de 10 milhões de dólares (segundo a sua licença).',
  'device.licenceOnCard': 'leia-a na ficha do modelo',
  'device.consentOk': 'Transferir {size}',
  'device.remove': 'Remover, com os modelos',
  'device.removeConfirm':
    'Remover “Conversa neste dispositivo” e eliminar todos os modelos transferidos para este dispositivo?',
  'mem.title': 'Memória',
  'mem.lead':
    'A memória do próprio assistente, guardada neste dispositivo. O assistente escreve-a ele próprio: notas sobre o que vai ajudar numa conversa seguinte – os seus projetos, as decisões tomadas, o que prefere – e lições sobre como se fazem as coisas aqui. As notas vão com cada pedido para o modelo que responde; uma lição só quando o assistente a escolhe (até lá, o nome e quando se aplica). Cada alteração aparece na conversa com «Anular», e aqui pode corrigir ou eliminar o que quiser.',
  'mem.on': 'Lembrar de uma conversa para a outra',
  'mem.off':
    'Desligado: o assistente não lê as suas notas e lições e não escreve novas. O que está guardado fica até o eliminar.',
  'mem.notesTitle': 'O que o assistente lembra',
  'mem.notesLead':
    'Notas que tomou nas suas conversas: os seus projetos, decisões, preferências. Vão para o modelo com cada pedido.',
  'mem.addOpen': 'Pedir ao assistente que se lembre de algo',
  'mem.addLabel': 'De que se deve lembrar?',
  'mem.add': 'Adicionar',
  'mem.addHint':
    'Uma nota curta, por exemplo «Uso o sistema métrico» ou «O projeto do jardim é para maio». Até {max} caracteres.',
  'mem.count': 'Notas: {count} de {max}',
  'mem.none':
    'Ainda não há notas. O assistente escreve uma quando algo vai ajudar numa conversa seguinte.',
  'mem.byYou': 'Dito por si · {date}',
  'mem.byAssistant': 'Anotado pelo assistente · {date}',
  'mem.edit': 'Editar',
  'mem.editLabel': 'A nota',
  'mem.save': 'Guardar',
  'mem.lessonsTitle': 'O que aprendeu',
  'mem.lessonsLead':
    'Lições que escreveu para si próprio: como se faz aqui um tipo de tarefa, o que resultou. O modelo vê o nome de cada lição e quando se aplica; o assistente lê uma lição quando a escolhe.',
  'mem.lessonsCount': 'Lições: {count} de {max}',
  'mem.lessonsNone':
    'Ainda não há lições. O assistente escreve uma quando descobre como fazer algo.',
  'mem.lessonBy': 'Escrita pelo assistente · {date}',
  'mem.lessonRevised': 'Reescrita, versão {revision} · {date}',
  'mem.lessonFrom': 'Fontes: {sources}',
  'mem.lessonSaved': 'Aprendido',
  'mem.lessonUpdated': 'Lição atualizada',
  'mem.lessonForgotten': 'Lição esquecida',
  'mem.forgetAll': 'Esquecer tudo',
  'mem.forgetAllConfirm':
    'Esquecer todas as notas e todas as lições do assistente? Não é possível anular.',
  'mem.data':
    'As notas e as lições fazem parte da cópia de segurança como dados, como as suas conversas: não ficam sob a frase-passe. «Apagar tudo neste dispositivo» também as apaga.',
  'mem.err.empty': 'Escreva primeiro a nota.',
  'mem.err.long': 'Uma nota pode ter até {max} caracteres. Divida-a em notas mais curtas.',
  'mem.err.secret': 'Isto parece uma palavra-passe ou uma chave. A memória nunca guarda uma.',
  'mem.err.card': 'Isto parece um número de cartão. A memória nunca guarda um.',
  'mem.err.duplicate': 'Isto já está guardado.',
  'mem.err.full': 'As notas estão cheias. Elimine uma para libertar espaço.',
  'mem.err.missing': 'Esta nota já não está na memória.',
  'mem.err.failed': 'Não foi possível guardar. Tente novamente.',
  'mem.err.forget': 'Não foi possível eliminar. Tente novamente.',
  'mem.err.lessonsFull': 'As lições estão cheias. Elimine uma para libertar espaço.',
  'mem.err.lessonChanged': 'Esta lição mudou desde então: nada foi anulado.',
  'ks.title': 'O índice da memória: os seus ficheiros e conversas',
  'ks.lead':
    'O assistente consegue encontrar coisas nos ficheiros de texto do seu espaço de trabalho (notas, Markdown, CSV, JSON, HTML), no texto dos PDF anexados e nas suas conversas anteriores, sem que diga onde estão. O índice em que pesquisa fica só neste dispositivo e não custa nada: ao modelo que responde só vai o que a pesquisa encontra, como o resto da conversa. Os ficheiros com mais de {max} MB ficam de fora.',
  'ks.scans':
    'Um PDF digitalizado não tem texto, por isso não está nesta pesquisa: o assistente lê as páginas como imagens no chat em que o anexou.',
  'ks.on': 'Pesquisar nos meus ficheiros e conversas',
  'ks.off':
    'Desligado: o assistente não pode pesquisar nos seus ficheiros e conversas, e o índice é apagado deste dispositivo. Ligue-o para o criar de novo.',
  'ks.semTitle': 'Pesquisa por significado',
  'ks.semLead':
    'Também encontra o que quer dizer, não só as palavras que escreve: «a fatura do canalizador» pode encontrar uma nota sobre «pagamento da reparação do cano». Precisa de um fornecedor ligado que faça embeddings, ou de um modelo transferido para este dispositivo, e está desligada até a ligar.',
  'ks.semOn': 'Pesquisa por significado',
  'ks.semNoProvider':
    'Nenhum dos fornecedores ligados faz embeddings aqui (Google, OpenAI, OpenRouter e Qwen fazem). Ligue um deles para ativar; a pesquisa por palavras funciona como está.',
  'ks.semModel': 'Modelo de embeddings',
  'ks.semNoModel': '{provider} não lista nenhum modelo de embeddings para esta chave.',
  'ks.semNoAuto':
    'Aqui nenhum modelo de {provider} é escolhido automaticamente (só o seria um pago, feito para muitas línguas, com espaço para uma parte longa): escolha um para ativar.',
  'ks.semUnread':
    'Os modelos de embeddings de {provider} não puderam ser lidos neste momento: nada é enviado até serem lidos. A pesquisa por palavras funciona como está.',
  'ks.semOffProvider':
    'A pesquisa por significado desligou-se sozinha: {provider}, que fazia os vetores, já não está ligado ou já não os consegue fazer. Nada foi enviado a outro fornecedor, e os vetores foram apagados. Ative-a de novo para escolher quem os faz.',
  'ks.semOffModel':
    'A pesquisa por significado desligou-se sozinha: {model} já não está na lista de modelos de {provider}. Nada foi enviado a outro modelo, e os vetores foram apagados. Ative-a de novo para escolher um modelo.',
  'ks.semOffUnsaved':
    'A pesquisa por significado desligou-se sozinha: nenhum fornecedor estava guardado para fazer os vetores. Nada foi enviado a outro fornecedor, e os vetores foram apagados. Ative-a de novo para escolher quem os faz.',
  'ks.semOffDevice':
    'A pesquisa por significado desligou-se sozinha: o modelo dela não está neste dispositivo - foi apagado, o navegador limpou-o ou este é outro dispositivo (uma cópia de segurança não o leva). Nada foi enviado a um fornecedor e os vetores foram apagados. Transfira o modelo de novo para a voltar a ligar.',
  'od.title': 'Neste dispositivo',
  'pick.model': 'Modelo',
  'pick.choose': 'Escolha um modelo…',
  'pick.checking': 'A verificar…',
  'pick.downloaded': 'Transferido',
  'pick.download': 'Transferir · {size}',
  'pick.downloading': 'A transferir {percent}%',
  'pick.needsDownload': 'Precisa de ser transferido · {size}',
  'pick.unavailable': 'Indisponível neste dispositivo: {reason}',
  'pick.why.noWebgpu': 'sem WebGPU',
  'pick.why.noF16': 'sem shader-f16',
  'pick.why.memory': 'memória insuficiente',
  'pick.why.memoryUnknown': 'o navegador não indica a sua memória',
  'pick.why.unsupported': 'este navegador não o consegue executar',
  'pick.why.notChat': 'não é adequado para o chat',
  'pick.redownload': 'Transferir novamente · {size}',
  'pick.needsNote':
    '{model} já não está neste dispositivo (eliminado ou apagado pelo navegador). Nada mais é usado em vez dele: transfira-o novamente ou escolha outro.',
  'pick.manage': 'Gerir transferências',
  'pick.keep': 'Manter a escolha atual',
  'pick.deviceLead':
    'Os modelos neste dispositivo são gratuitos, e aquilo com que trabalham fica aqui. Um modelo ainda não transferido mostra primeiro o tamanho, a licença e a origem, e é escolhido quando a transferência termina.',
  'od.unsupported': 'Este navegador não consegue executar modelos no dispositivo.',
  'od.tooBig':
    'Este modelo é grande demais para este dispositivo: o navegador fecharia o separador enquanto corre. Escolha um mais pequeno ou um fornecedor.',
  'od.downloading': 'A transferir: {loaded} de {total}',
  'od.stop': 'Parar',
  'od.ready': 'Transferido: {size} neste dispositivo.',
  'od.delete': 'Eliminar o modelo transferido',
  'od.stopped':
    'Parado. Os ficheiros que chegaram inteiros ficam guardados: transferir de novo continua daí.',
  'od.failed': 'A transferência não terminou. Nada danificado fica guardado - tente de novo.',
  'od.consentAsk': 'Transferir {model} para este dispositivo?',
  'od.consentWhat':
    '{size} da Hugging Face (huggingface.co), guardados neste navegador neste dispositivo. Funciona aqui: as suas gravações e o texto dos seus ficheiros e conversas não são enviados para lado nenhum por causa dele. O que produz segue como tudo o que escreve: uma transcrição para a sua mensagem, os excertos que uma pesquisa encontra para o modelo da conversa. O ambiente de execução ({runtime}) vem deste site.',
  'od.consentImages':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Corre aqui, no chip gráfico: as descrições das suas imagens não são enviadas para lado nenhum, e é gratuito. Cria uma imagem quadrada de 384 × 384 píxeis em alguns minutos. O seu ambiente de execução ({runtime}) vem deste site. A imagem criada segue como qualquer imagem: para o modelo do chat, se este ler imagens.',
  'od.consentImagesCpu':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Corre aqui, no processador: as descrições das suas imagens não são enviadas para lado nenhum, e é gratuito. Cria uma imagem quadrada de 512 × 512 píxeis em alguns minutos. O seu ambiente de execução ({runtime}) vem deste site. A imagem criada segue como qualquer imagem: para o modelo do chat, se este ler imagens.',
  'od.consentImages512':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Corre aqui, no chip gráfico: as descrições das suas imagens não são enviadas para lado nenhum, e é gratuito. Cria uma imagem quadrada de 512 × 512 píxeis em alguns minutos. O seu ambiente de execução ({runtime}) vem deste site. A imagem criada segue como qualquer imagem: para o modelo do chat, se este ler imagens.',
  'od.consentImages1024':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Corre aqui, no chip gráfico: as descrições das suas imagens não são enviadas para lado nenhum, e é gratuito. Cria uma imagem quadrada de 1024 × 1024 píxeis em alguns minutos. O seu ambiente de execução ({runtime}) vem deste site. A imagem criada segue como qualquer imagem: para o modelo do chat, se este ler imagens.',
  'od.consentSpeech':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Corre aqui, no chip gráfico: o seu clipe e o texto que lê não são enviados para lado nenhum, e é gratuito. Só fala inglês. O seu ambiente de execução ({runtime}) vem deste site.',
  'od.consentSpeechMany':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Corre aqui, no chip gráfico: o seu clipe e o texto que lê não são enviados para lado nenhum, e é gratuito. O seu ambiente de execução ({runtime}) vem deste site.',
  'od.consentReader':
    '{size} da Hugging Face (huggingface.co), guardados neste navegador neste dispositivo. Funciona aqui: o texto que lê não é enviado para lado nenhum, e é gratuito. O ambiente de execução ({runtime}) vem deste site.',
  'od.license': 'Licença: {license}.',
  'od.imageLicence':
    '{license}: qualquer utilização lícita, incluindo comercial, mas não as utilizações que o Anexo A proíbe - entre elas uso militar, prejudicar menores, assédio, desinformação e discriminação.',
  'od.imageLicenceRail':
    '{license}: qualquer utilização lícita, incluindo comercial, mas não as utilizações que o Anexo A proíbe - entre elas prejudicar menores, assédio, desinformação e discriminação.',
  'od.imageLicenceGemma':
    '{license}; o seu codificador de texto, Gemma 2, ao abrigo dos Termos de Utilização do Gemma: qualquer utilização lícita, incluindo comercial, mas não as utilizações que a sua Política de Utilização Proibida proíbe - entre elas prejudicar menores, assédio, desinformação, usurpação de identidade e conteúdo sexualmente explícito.',
  'od.ttsLicence':
    '{license}: qualquer uso lícito, comercial também, mas não os usos que o seu Anexo A proíbe - entre eles prejudicar menores, desinformação, assédio, fazer-se passar por alguém sem consentimento e apresentar a sua fala como não gerada por máquina.',
  'od.heavy':
    'Um modelo grande para este dispositivo: num iPhone, ou num aparelho com pouca memória, o navegador pode fechar o separador enquanto corre. Experimente primeiro com algo curto.',
  'od.download': 'Transferir ({size})',
  'od.start': 'Transferir o modelo ({size})…',
  'od.semNote':
    'O texto dos ficheiros e conversas indexados é transformado em vetores pelo {model} neste dispositivo: nada é enviado para isso e é gratuito. O que uma pesquisa encontra continua a ir para o modelo da conversa, como com qualquer fornecedor. Da primeira vez demora um pouco.',
  'od.semSwitchAsk':
    'Mudar para {model} neste dispositivo? Todo o seu índice é novamente transformado em vetores por ele (nada é enviado, mas demora algum tempo) e os vetores feitos até agora são apagados.',
  'od.semSwitch': 'Mudar e fazer de novo',
  'od.first': 'Transfira primeiro o modelo para ligar isto.',
  'od.sttModel': 'Modelo neste dispositivo',
  'od.sttNote':
    'A sua voz é transformada em texto pelo Whisper neste dispositivo: a gravação não é enviada e é gratuito; o texto segue depois para o modelo da conversa como tudo o que escreve. O Whisper recebe o idioma da aplicação ({language}) e não deteta outro: para ditar noutro idioma, mude o idioma da aplicação ({where}) ou escolha um fornecedor. O Whisper base é mais rápido; o Whisper small erra menos (em russo, cerca de metade), mas é três vezes maior na transferência e no trabalho.',
  'od.sttMissing': 'o modelo não está neste dispositivo (transfira-o em Definições → Voz)',
  'od.sttFailed':
    'o modelo deste dispositivo não conseguiu correr (talvez falte memória ao navegador)',
  'od.sttTimeout': 'o modelo deste dispositivo demorou demasiado e foi parado',
  'od.sttAbsent':
    'O reconhecimento de voz está definido para este dispositivo, mas o {model} não está aqui - foi apagado, o navegador limpou-o ou este é outro dispositivo. Transfira-o abaixo ou escolha um fornecedor: até lá não há reconhecimento de voz.',
  'od.offline': 'Funciona sem rede: o modelo e o seu ambiente de execução ficam aqui.',
  'od.gpuOnly':
    '{model} só funciona no chip gráfico (WebGPU), e este navegador não tem nenhum que possa usar: não é oferecido aqui - no processador seria lento demais. Escolha outro modelo.',
  'od.gpuFirst':
    'Funciona no chip gráfico (WebGPU), com um ambiente de execução próprio ({size}) deste site: transferido com o primeiro modelo que precisa dele e guardado com ele.',
  'od.sttGpu':
    'O Whisper large v3 turbo é o que erra menos dos três; funciona no chip gráfico (WebGPU) e é a maior transferência ({size}).',
  'od.englishOnly': 'Apenas inglês',
  'od.languages': 'Línguas: {list}',
  'od.languagesMany': 'Cerca de 100 línguas',
  'od.attribution': 'Atribuição: {text}',
  'od.f16Only':
    '{model} precisa de cálculo de 16 bits no chip gráfico (shader-f16), que este não tem: não é oferecido aqui. Escolha outro modelo.',
  'od.gpuMemoryUnsure':
    '{model} precisa de cerca de {memory} de memória gráfica, o que este navegador não consegue verificar antes da transferência: num chip gráfico mais fraco, pode não arrancar.',
  'od.sttNoteEnglish':
    'A sua voz é transformada em texto pelo {model} neste dispositivo: a gravação não é enviada e é gratuito; o texto segue depois para o modelo da conversa como tudo o que escreve. {model} só entende inglês: para outro idioma, escolha outro modelo ou um fornecedor.',
  'od.sttNoteGiven':
    'A sua voz é transformada em texto pelo {model} neste dispositivo: a gravação não é enviada e é gratuito; o texto segue depois para o modelo da conversa como tudo o que escreve. O {model} recebe o idioma da aplicação ({language}) e não deteta outro: para ditar noutro idioma, mude o idioma da aplicação ({where}) ou escolha um fornecedor.',
  'od.sttNoteAuto':
    'A sua voz é transformada em texto pelo {model} neste dispositivo: a gravação não é enviada e é gratuito; o texto segue depois para o modelo da conversa como tudo o que escreve. {model} identifica o idioma sozinho, entre os indicados na sua linha.',
  'od.sttMore': 'Outros modelos de voz para texto',
  'od.ttsMore': 'Modelos de voz neste dispositivo',
  'od.mayEvict':
    'O navegador pode removê-lo quando o dispositivo ficar sem espaço - e o Safari, para um site que não está no ecrã principal, após 7 dias sem visita. Pode ser transferido de novo.',
  'od.noSpace':
    'Não há espaço suficiente: o navegador deixa {free} a este site e o modelo precisa de {size}. Liberte espaço ou escolha um fornecedor.',
  'od.deleteAskSearch':
    'Apagar {model} ({size}) deste dispositivo? A pesquisa por significado desliga-se e os vetores dela são apagados. Pode transferi-lo de novo e voltar a ligá-la.',
  'od.deleteAskVoice':
    'Apagar {model} ({size}) deste dispositivo? O reconhecimento de voz neste dispositivo para até o transferir de novo - nenhum fornecedor o substitui.',
  'od.deleteAskImages':
    'Eliminar {model} ({size}) deste dispositivo? As imagens neste dispositivo param até o voltar a transferir - nenhum fornecedor o substitui.',
  'od.deleteAskSpeech':
    'Eliminar {model} ({size}) deste dispositivo? As suas vozes neste dispositivo deixam de ler até o voltar a transferir; a voz do dispositivo lê em vez delas.',
  'od.deleteAskReader':
    'Eliminar {model} ({size}) deste dispositivo? Deixa de ler em voz alta até o transferir de novo; a voz do dispositivo lê em vez dele.',
  'od.cloneFailed': 'a sua voz neste dispositivo não conseguiu ler isto (talvez falte memória)',
  'od.errMissing':
    'Não foi possível transcrever a mensagem de voz: o modelo não está neste dispositivo (transfira-o em Definições → Voz).',
  'od.errTimeout':
    'Não foi possível transcrever a mensagem de voz: o modelo deste dispositivo demorou demasiado e foi parado.',
  'od.errFailed':
    'Não foi possível transcrever a mensagem de voz: o modelo deste dispositivo não conseguiu funcionar (talvez falte memória ao navegador).',
  'ks.semSends':
    'Ligada, o texto dos ficheiros e conversas indexados é enviado para {provider} ({model}) com a sua chave, algumas partes de cada vez, e transformado em vetores - listas de números que representam o significado. Cada pesquisa envia também a sua consulta. Os vetores ficam neste dispositivo; uma cópia de segurança não os inclui (são refeitos a partir do texto). Desligar apaga-os.',
  'ks.semSwitchAsk':
    'Mudar para {provider} ({model})? O texto de todo o seu índice é enviado de novo para lá com a sua chave, e os vetores feitos até agora são apagados.',
  'ks.semSwitch': 'Mudar e enviar de novo',
  'ks.semCost':
    'Para enviar o que o índice tem agora: cerca de {tokens} tokens, cerca de {cost} ao preço de tabela do fornecedor.',
  'ks.semCostUnknown': 'Para enviar o que o índice tem agora: cerca de {tokens} tokens.',
  'ks.semProgress': 'Partes do índice com vetores: {embedded} de {chunks}.',
  'ks.semStarting': 'Começa quando uma conversa está aberta.',
  'ks.semBuilding': 'A criar vetores, algumas partes de cada vez…',
  'ks.semWaiting':
    'Foi atingido o limite por minuto do fornecedor: nova tentativa dentro de um minuto.',
  'ks.semDone': 'Pronto: todo o índice também é pesquisado por significado.',
  'ks.semPaused': 'Parada: nada é enviado até retomar (ou voltar a abrir a app).',
  'ks.semFull':
    'Foi atingido o limite de {max} vetores: o resto do índice é pesquisado só por palavras.',
  'ks.semFailed': 'Parada: {reason} A pesquisa por palavras funciona como antes.',
  'ks.semFail.refused': 'o fornecedor recusou a chave.',
  'ks.semFail.quota': 'a quota do fornecedor foi atingida.',
  'ks.semFail.noBalance': 'a conta não tem saldo.',
  'ks.semFail.notOffered': 'este modelo não está disponível para esta chave.',
  'ks.semFail.network': 'o fornecedor não respondeu.',
  'ks.semFail.unusable':
    'o modelo enviou vetores que não podem ser guardados (de outro tamanho que o pedido ou que o dos já guardados): escolha outro modelo de embeddings.',
  'ks.semFail.failed': 'não foi possível usar a resposta do fornecedor.',
  'ks.semFail.deviceMissing': 'o modelo já não está neste dispositivo.',
  'ks.semFail.deviceFailed':
    'o modelo deste dispositivo não conseguiu funcionar (talvez falte memória ao navegador).',
  'ks.semQueryFailed': 'A última pesquisa não pôde usar o significado e pesquisou só por palavras.',
  'ks.semSent': 'Enviado desta página até agora: {tokens} tokens.',
  'ks.semSentAbout': 'Enviado desta página até agora: cerca de {tokens} tokens.',
  'ks.semStop': 'Parar',
  'ks.semResume': 'Retomar',
  'ks.semRetry': 'Tentar novamente',
  'sk.title': 'Competências',
  'sk.lead':
    'Uma competência é um conjunto de instruções para um tipo de tarefa. O assistente vê a descrição de cada competência e só lê o resto quando uma tarefa precisa.',
  'sk.dataNote':
    'Tudo numa competência é texto. A aplicação não executa nada dela: o assistente pode ler os seus ficheiros e só executa código no seu próprio ambiente isolado, depois de lhe perguntar. Uma competência que adiciona é da sua responsabilidade.',
  'sk.builtin': 'Incluídas',
  'sk.yours': 'As suas competências',
  'sk.none': 'Ainda não adicionou nenhuma competência.',
  'sk.add': 'Adicionar uma competência',
  'sk.addHint':
    'Um ficheiro Markdown (.md), ou um arquivo .zip ou .skill com uma ou mais pastas de competências (cada uma com um SKILL.md).',
  'sk.use': 'Usar a competência {name}',
  'sk.view': 'Ver',
  'sk.delete': 'Eliminar',
  'sk.deleteConfirm': 'Eliminar a competência {name} deste dispositivo?',
  'sk.files': 'Ficheiros: {count}',
  'sk.skipped': 'Deixados de fora (não são texto): {count}',
  'sk.reviewTitle': 'Adicionar às suas competências',
  'sk.name': 'Nome',
  'sk.description': 'Quando usar',
  'sk.save': 'Adicionar',
  'sk.replace': 'Substituir a competência que já tem com este nome',
  'sk.err.type': 'Escolha um ficheiro .md, .zip ou .skill.',
  'sk.err.archive': 'Este ficheiro não é um arquivo ZIP, ou está danificado.',
  'sk.err.big':
    'O arquivo é demasiado grande: demasiados ficheiros, demasiados bytes, ou descomprime-se em muito mais do que o seu tamanho.',
  'sk.err.entry':
    'O arquivo tem uma entrada que não pode ser usada: um caminho fora do arquivo, uma ligação ou o mesmo nome duas vezes.',
  'sk.err.encrypted': 'O arquivo está protegido por palavra-passe. Remova-a e tente de novo.',
  'sk.err.method':
    'O arquivo usa uma compressão que esta aplicação não sabe ler. Guarde-o como ZIP normal.',
  'sk.err.noSkill': 'Não foi encontrado nenhum SKILL.md no arquivo.',
  'sk.err.frontmatter':
    'SKILL.md tem de ser texto que começa com um nome e uma descrição entre linhas ---.',
  'sk.err.name':
    'Um nome são letras latinas minúsculas, algarismos e hífenes simples, até 64 caracteres.',
  'sk.err.description': 'É necessária uma descrição, até 1024 caracteres.',
  'sk.err.size': 'A competência é demasiado grande.',
  'sk.err.builtin': 'Uma competência incluída tem este nome. Escolha outro.',
  'sk.err.limit': 'A aplicação não guarda mais competências. Elimine uma primeiro.',
  'mcp.title': 'Servidores MCP',
  'mcp.lead':
    'Ligue os seus próprios servidores de ferramentas (Model Context Protocol, por HTTP). O assistente pode então chamar as ferramentas deles, e o que envia vai para esse servidor. Um servidor que adiciona é da sua responsabilidade.',
  'mcp.empty': 'Ainda não há servidores.',
  'mcp.add': 'Adicionar um servidor',
  'mcp.url': 'Endereço',
  'mcp.name': 'Nome (opcional)',
  'mcp.auth': 'Autorização',
  'mcp.authNone': 'Nenhuma',
  'mcp.authHeaders': 'Cabeçalhos',
  'mcp.authOauth': 'Iniciar sessão (OAuth)',
  'mcp.headerName': 'Nome do cabeçalho',
  'mcp.headerValue': 'Valor',
  'mcp.headerAdd': 'Adicionar um cabeçalho',
  'mcp.headersNote':
    'Os valores são cifrados e guardados neste dispositivo, como as suas chaves. São enviados apenas a este servidor.',
  'mcp.oauthNote':
    'Será levado à página de início de sessão do servidor e trazido de volta aqui. A sessão fica guardada cifrada neste dispositivo.',
  'mcp.connecting': 'A ligar…',
  'mcp.needsAuth': 'É preciso iniciar sessão',
  'mcp.notConnected': 'Não ligado',
  'mcp.use': 'Usar o servidor {name}',
  'mcp.reconnect': 'Ligar de novo',
  'mcp.refresh': 'Atualizar ferramentas',
  'mcp.refreshHint':
    'Volta a ler as ferramentas, competências e apps do servidor pela mesma ligação: sem novo início de sessão, e uma conversa que está a responder mantém as ferramentas que tem até terminar. Se o servidor não as conseguir listar de novo, é ligado do início: as suas ferramentas desaparecem por um momento e uma chamada feita nessa altura pode falhar.',
  'mcp.remove': 'Remover',
  'mcp.removeConfirm': 'Remover {name} deste dispositivo, com os seus cabeçalhos e a sua sessão?',
  'mcp.signIn': 'Iniciar sessão',
  'mcp.signOut': 'Terminar sessão',
  'mcp.tools': 'Ferramentas: {count}',
  'mcp.readOnly': 'só leitura',
  'mcp.toolsNote':
    'Cada ferramenta segue o modo de permissão da conversa (agora: {mode}), a menos que lhe dê uma permissão própria. As chamadas da sua app seguem o mesmo modo. «Perguntar sempre» pergunta sempre, mesmo em Auto, apps incluídas. Bloqueada: não é oferecida ao assistente, e as chamadas da sua app são recusadas. Uma alteração aplica-se a partir da mensagem seguinte.',
  'mcp.tool.appOnly': 'só para a app',
  'mcp.tool.destructive': 'pode apagar dados',
  'mcp.tool.hasApp': 'tem uma interface',
  'mcp.tool.appOff':
    'A sua interface não é mostrada: as apps estão desativadas para este servidor.',
  'mcp.perm.for': 'Permissão para {name}',
  'mcp.perm.mode': 'Conforme o modo',
  'mcp.perm.allow': 'Permitir sempre',
  'mcp.perm.ask': 'Perguntar sempre',
  'mcp.perm.deny': 'Bloquear',
  'mcp.perm.warn':
    'Esta ferramenta pode apagar ou alterar dados no servidor. Com «Permitir sempre» é executada sem perguntar, em qualquer modo.',
  'mcp.perm.warnConfirm': 'Permitir mesmo assim',
  'mcp.perm.badName':
    'Não é possível guardar uma permissão para o nome desta ferramenta (demasiado longo ou com caracteres que não podem ser guardados), por isso segue o modo.',
  'mcp.perm.full':
    'Este servidor já tem {max} permissões próprias. Volte a pôr uma em «Conforme o modo» primeiro.',
  'mcp.perm.notListed':
    'O servidor já não lista esta ferramenta. Atualize as ferramentas dele e tente novamente.',
  'mcp.perm.shared':
    'Outra ferramenta deste servidor tem o mesmo nome para o assistente: aplica-se às duas a mais restrita das duas permissões.',
  'mcp.perm.kept':
    'Ferramentas que o servidor não lista agora e que mantêm uma permissão: {count}. O seu «Perguntar sempre» e «Bloquear» voltam a valer se ele as listar; um «Permitir sempre» desaparece com a ferramenta.',
  'mcp.perm.forget': 'Esquecê-las',
  'mcp.perm.custom': 'Personalizado',
  'mcp.perm.forGroup': 'Permissão para cada ferramenta em «{group}»',
  'mcp.perm.forAll': 'Permissão para cada ferramenta do servidor {name}',
  'mcp.perm.warnMany':
    'Ferramentas aqui que podem apagar ou alterar dados no servidor: {count}. Com «Permitir sempre» são executadas sem perguntar, em qualquer modo.',
  'mcp.perm.batchFull':
    'Um servidor guarda no máximo {max} permissões próprias, e isto daria {count}. Nada foi alterado: escolha para um grupo mais pequeno ou volte primeiro a pôr algumas ferramentas em «Conforme o modo».',
  'mcp.perm.batchNotListed':
    'O servidor não lista agora algumas destas ferramentas. Nada foi alterado: atualize as ferramentas dele e tente novamente.',
  'mcp.perm.batchBadName':
    'Não é possível guardar uma permissão para os nomes de algumas destas ferramentas. Nada foi alterado.',
  'mcp.groupsNote':
    'Cada ferramenta está num só grupo, o primeiro que lhe serve: «Só para a app», «Alteram ou apagam dados» (com interface ou sem), «Interativas», «Só leitura». Assim, «Permitir sempre» em «Interativas» ou «Só leitura» nunca abrange uma ferramenta que escreve. A permissão de um grupo é posta em cada uma das suas ferramentas; uma ferramenta alterada à parte deixa o grupo em «Personalizado», e uma que o servidor acrescente mais tarde começa em «Conforme o modo».',
  'mcp.group.all': 'Todas as ferramentas',
  'mcp.group.app': 'Só para a app',
  'mcp.group.write': 'Alteram ou apagam dados',
  'mcp.group.interactive': 'Interativas',
  'mcp.group.read': 'Só leitura',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Ferramentas deste grupo',
  'mcp.group.shown': 'Correspondem: {shown} de {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Encontrar uma ferramenta pelo nome',
  'mcp.filterNote':
    'O filtro só encurta a lista: a permissão de um grupo, e «Todas as ferramentas», continuam a ser postas em cada ferramenta do grupo ou do servidor, mostrada ou não.',
  'mcp.now.assistant': 'Agora, para o assistente: {what}',
  'mcp.now.app': 'Agora, para a sua app: {what}',
  'mcp.effect.runs': 'é executada sem perguntar',
  'mcp.effect.asks': 'pergunta-lhe primeiro',
  'mcp.effect.blocked': 'bloqueada',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Perguntar',
  'mcp.mode.askAll': 'Perguntar sempre',
  'mcp.mode.readOnly': 'Só leitura',
  'mcp.skills': 'Competências deste servidor',
  'mcp.skillsFor': 'Competências do servidor {name}',
  'mcp.skillsNote':
    'Experimental. As competências do servidor são oferecidas ao assistente, e é-lhe perguntado no chat antes de o texto de uma lhe chegar. Ativar volta a ligar, com o protocolo mais recente (2026-07-28) se o servidor o tiver.',
  'mcp.apps': 'Apps deste servidor',
  'mcp.appsFor': 'Apps do servidor {name}',
  'mcp.appsNote':
    'A interface própria de uma ferramenta, mostrada no chat numa moldura isolada noutro site (agent-demo-apps.dudko.workers.dev): não pode ler este chat, as suas chaves nem os seus ficheiros. As suas ferramentas seguem a permissão que escolheu para as ferramentas: em Auto são executadas sem perguntar, em Perguntar uma alteração espera pela sua resposta e em Só leitura é recusada. Uma permissão que der a uma ferramenta na lista abaixo prevalece sobre o modo. Desativado por predefinição.',
  'mcp.questionsNote':
    'Durante uma chamada a uma ferramenta, um servidor pode pedir-lhe que preencha um formulário. A sua resposta vai só para esse servidor: nunca para o assistente, e não é guardada.',
  'mcp.err.url':
    'Introduza um endereço web como https://example.com/mcp, sem nome de utilizador nem palavra-passe.',
  'mcp.err.insecure':
    'Só podem ser usados endereços https:// (http:// funciona apenas para localhost).',
  'mcp.err.duplicate': 'Este servidor já está na lista.',
  'mcp.err.header':
    'Cada cabeçalho precisa de um nome e de um valor numa só linha. Alguns nomes são definidos pelo navegador e não podem ser usados.',
  'mcp.err.limit': 'A aplicação não guarda mais servidores. Remova um primeiro.',
  'mcp.err.noAnswer':
    'Sem resposta do servidor. Está inacessível, ou não permite pedidos de {origin} (as suas definições CORS têm de permitir este endereço).',
  'mcp.err.corsHeaders':
    'Alguns pedidos ficaram sem resposta. O servidor, ou o seu servidor de início de sessão, tem de permitir {origin} e os cabeçalhos dos pedidos nas definições CORS.',
  'mcp.err.elsewhere':
    'O servidor encaminhou a aplicação para outro endereço ({host}). Isso não é seguido.',
  'mcp.err.unauthorized':
    'O servidor recusou o pedido ({status}). Verifique os cabeçalhos, ou escolha iniciar sessão.',
  'mcp.err.status': 'O servidor respondeu com um erro ({status}).',
  'mcp.err.timeout': 'O servidor não respondeu a tempo.',
  'mcp.err.failed': 'Não foi possível ligar: isto não responde como um servidor MCP.',
  'mcp.err.notSaved':
    'O navegador não guardou isto: o armazenamento dele para este site está cheio ou indisponível. Nada foi alterado.',
  'mcp.err.oauth': 'O início de sessão não foi concluído. Tente de novo.',
  'pwa.install': 'Instalar a aplicação',
  'pwa.installShort': 'Instalar',
  'pwa.iosHint': 'Para instalar, toque em Partilhar e depois em «Adicionar ao ecrã principal».',
  'pwa.installed': 'A aplicação está instalada neste dispositivo.',
  'pwa.updateReady': 'Está pronta uma nova versão da aplicação.',
  'pwa.reload': 'Recarregar',
  'tabs.wiped':
    'Tudo o que havia neste dispositivo foi apagado noutro separador da aplicação, por isso este recomeçou.',
  'tabs.restored':
    'Foi restaurada uma cópia de segurança noutro separador da aplicação, por isso este recomeçou com ela.',
  'outdated.data':
    'Os seus dados continuam aqui, neste dispositivo. Uma versão mais recente da aplicação passou a usá-los, e esta página antiga não os consegue ler. Recarregue para obter a versão mais recente.',
  'outdated.still':
    'Esta continua a ser a versão antiga. Feche os outros separadores e janelas da aplicação, confirme que está online e recarregue.',
  'app.crashed': 'Algo correu mal neste ecrã.',
  'app.resetChat': 'Repor esta conversa',
  'pwa.offline':
    'Está offline. A aplicação abre sem rede, mas as respostas precisam de ligação ao fornecedor.',
  'dec.title': 'Decisões',
  'dec.lead':
    'Um modelo pequeno e rápido responde às perguntas fechadas do agente - se uma mensagem precisa de um plano, se o trabalho está feito - e deixa-as ao modelo do chat quando não tem certeza.',
  'dec.off': 'Desligado',
  'dec.sends':
    'Cada pergunta - a sua mensagem, o plano, os resultados até agora - vai para {provider} com a sua chave.',
  'dec.sendsServer':
    'Cada pergunta vai para o seu servidor {provider}, que tem de devolver as probabilidades dos tokens (logprobs); um que não o faça não é usado.',
  'dec.sendsDevice':
    'Respondido neste dispositivo: nada é enviado. Um classificador pequeno - responde só quando tem certeza.',
  'od.consentDecisions':
    '{size} do Hugging Face (huggingface.co), guardados neste navegador neste dispositivo. Funciona aqui: o que lê não é enviado para lado nenhum por causa disso. Responde às perguntas fechadas do agente só quando tem certeza, e deixa o resto ao modelo do chat. O seu ambiente de execução ({runtime}) vem deste site.',
  'od.deleteAskDecisions':
    'Eliminar {model} ({size}) deste dispositivo? As decisões neste dispositivo param até o voltar a transferir.',
  'self.chatModel': 'Modelo da conversa',
  'self.roleModel': 'Modelo: {role}',
  'self.skill': 'Competência: {name}',
  'self.connectMcp': 'Ligar um servidor MCP',
  'self.connectMcpText':
    'Adiciona um servidor pelo endereço. A chave ou o início de sessão são introduzidos por si, na aplicação.',
  'self.connectMcpNote':
    'Ligue apenas um servidor em que confia: o que ele responde chega ao modelo.',
  'self.serverOff': 'Desligar um servidor MCP',
  'self.serverOffText':
    'O servidor continua na lista; o assistente deixa de receber as ferramentas dele.',
  'self.server': 'Servidor',
  'self.connectProvider': 'Abrir o formulário para ligar um fornecedor',
  'self.connectProviderText': 'A chave é escrita por si aí; o assistente nunca a vê.',
  'self.provider': 'Fornecedor',
  'self.openSettings': 'Abrir uma página das Definições',
  'self.openSettingsText': 'Mostra a página; por si só não altera nada.',
  'self.page': 'Página',
  'self.toolsWhere':
    'Vê cada alteração antes de ser feita. Configura-se no separador «Servidores MCP», em «Definições da aplicação».',
}

export default pt
