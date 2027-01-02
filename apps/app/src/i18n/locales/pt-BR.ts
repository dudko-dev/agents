import type { Catalog } from '../en.ts'

/** Português (Brasil). Tratamento por "você". */
const ptBR: Catalog = {
  'onb.title': 'Seu assistente, aqui no navegador',
  'onb.lead':
    'Conecte um provedor de modelos com sua própria chave de API. A chave é criptografada e guardada neste dispositivo, e só é enviada a esse provedor.',
  'onb.pick': 'Escolha um provedor',
  'onb.more': 'Você pode conectar outros provedores depois, nas configurações.',
  'prov.google': 'Modelos Gemini. Tem um plano gratuito.',
  'prov.anthropic': 'Modelos Claude.',
  'prov.openai': 'Modelos GPT.',
  'prov.openrouter': 'Uma só chave para modelos de muitas empresas.',
  'prov.deepseek': 'Modelos DeepSeek.',
  'prov.qwen': 'Modelos Qwen da Alibaba Cloud.',
  'prov.kimi': 'Modelos Kimi da Moonshot AI.',
  'prov.cloudflareGateway':
    'Seu Cloudflare AI Gateway: os modelos de muitos provedores em um só endereço, com imagens e voz do Workers AI.',
  'prov.local':
    'Seus próprios servidores compatíveis com OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, um gateway: um ou vários, para chat, imagens ou voz. Normalmente sem chave; neste computador, nada sai dele.',
  'prov.localName': 'Seu servidor (compatível com OpenAI)',
  'srv.add': 'Adicionar um servidor',
  'srv.edit': 'Editar',
  'srv.editTitle': 'Editar {server}',
  'srv.rowBlurb': 'Seu próprio servidor compatível com OpenAI.',
  'srv.removeConfirm':
    'Remover {server}? O endereço, a chave, os cabeçalhos extras, a lista de modelos e as vozes próprias são excluídos deste dispositivo, e as vozes criadas nele são excluídas no servidor quando a API dele permite.',
  'srv.name': 'Nome',
  'srv.nameHint': 'Como o app chama este servidor, por exemplo “Ollama” ou “Imagens”.',
  'srv.nameTaken': 'Outro dos seus servidores tem este nome.',
  'srv.addressHelp':
    'https:// funciona com qualquer host. O http:// simples só funciona com localhost e 127.0.0.1: esta página é servida por https e o navegador bloqueia as solicitações dela para qualquer outro endereço http (conteúdo misto).',
  'srv.keepSecret':
    'Deixe vazio para manter o valor salvo. Ele só é mantido enquanto o endereço for o mesmo.',
  'srv.headerName': 'Nome do cabeçalho',
  'srv.headerValue': 'Valor',
  'srv.headerAdd': 'Adicionar um cabeçalho',
  'srv.headerRemove': 'Remover este cabeçalho',
  'prov.webllmName': 'Chat neste dispositivo',
  'prov.webllm':
    'Um modelo de chat no seu navegador, baixado uma vez do Hugging Face e do GitHub: sem chave, e o que você escreve para ele fica no dispositivo. Só chat - sem imagens, busca na web ou voz por ele.',
  'key.title': 'Conectar {provider}',
  'key.apiKey': 'Chave de API',
  'key.getKey': 'Onde conseguir uma chave',
  'key.show': 'Mostrar',
  'key.hide': 'Ocultar',
  'key.connect': 'Conectar',
  'key.checking': 'Verificando…',
  'key.back': 'Voltar',
  'key.note':
    'Para verificar a chave, o app pede ao provedor a lista de modelos. Depois, a chave fica guardada, criptografada, neste navegador.',
  'key.required': 'Preencha este campo.',
  'key.region': 'Região',
  'key.regionHint': 'Uma chave só funciona na região em que foi criada.',
  'key.baseUrl': 'Endereço do servidor',
  'key.baseUrlHint': 'O endereço compatível com OpenAI. http simples só em localhost ou 127.0.0.1.',
  'key.baseUrlHintApp': 'O endereço compatível com OpenAI.',
  'key.plainHttp': 'http simples: a chave e o chat trafegam por esta rede sem criptografia.',
  'key.apiKeyOptional': 'Chave de API (opcional)',
  'key.apiKeyOptionalHint': 'Só se o servidor pedir uma. Ela é enviada apenas para este endereço.',
  'key.window': 'Janela de contexto (tokens)',
  'key.windowHint':
    'Informe a janela com que o servidor foi iniciado (a ajuda abaixo diz como). Vazio: o que o servidor informar; senão, 4.096.',
  'key.tools': 'Chamadas de ferramentas',
  'key.toolsHint': 'Na dúvida, mantenha a primeira: funciona com qualquer modelo.',
  'key.images': 'Imagens',
  'key.imageModel': 'Modelo de imagens (opcional)',
  'key.imageModelHint':
    'O modelo do seu servidor que cria imagens (POST /v1/images/generations). Vazio: procura-se na lista um cujo nome indique isso.',
  'key.imageEdits': 'Imagens de referência',
  'key.speechModel': 'Modelo de voz (opcional)',
  'key.speechModelHint':
    'O modelo com que o seu servidor lê em voz alta (POST /v1/audio/speech), por exemplo tts-1-hd. Vazio: procura-se na lista um cujo nome indique isso.',
  'key.headers': 'Cabeçalhos extras (opcional)',
  'key.headersHint':
    'Enviados só para o endereço deste servidor - por exemplo CF-Access-Client-Id e CF-Access-Client-Secret para um gateway atrás do Cloudflare Access. Esse gateway também precisa permitir a origem deste site nas configurações de CORS.',
  'cfg.address': 'Endereço do gateway',
  'cfg.addressHint':
    'O endereço do seu gateway no seu próprio domínio, por exemplo https://ai.example.com - com ou sem /compat.',
  'cfg.token': 'Token do gateway (opcional)',
  'cfg.tokenHint':
    'Só para um gateway com autenticação: AI Gateway → seu gateway → Settings → Authenticated Gateway → Create token. Enviado como cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (opcional)',
  'cfg.accessIdHint':
    'Só para um gateway atrás do Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (opcional)',
  'cfg.accessSecretHint':
    'Aparece uma única vez, na criação do token de serviço. Preencha os dois campos do Access ou nenhum.',
  'cfg.imageModel': 'Modelo de imagens (opcional)',
  'cfg.imageModelHint':
    'O ID de um modelo do Workers AI, por exemplo @cf/black-forest-labs/flux-1-schnell. A lista do gateway não traz modelos de imagens, por isso alguns conhecidos são oferecidos mesmo assim.',
  'cfg.help':
    'Use um gateway no seu próprio domínio (AI Gateway → seu gateway → Domains) que permita {origin}. Um navegador não consegue chamar gateway.ai.cloudflare.com: ele não deixa outro site ler as respostas.',
  'cfg.docs': 'Documentação do Cloudflare AI Gateway',
  'region.international': 'Internacional',
  'region.singapore': 'Internacional (Singapura)',
  'region.china': 'China',
  'region.beijing': 'China (Pequim)',
  'opt.toolsPrompted': 'Por instruções (qualquer modelo)',
  'opt.toolsNative': 'Chamada de funções nativa',
  'opt.imagesNo': 'Os modelos só leem texto',
  'opt.imagesYes': 'Os modelos também leem imagens',
  'opt.editsNo': 'Só a partir de uma descrição',
  'opt.editsYes': 'Também a partir das suas imagens (/v1/images/edits)',
  'local.note':
    'Para verificar o endereço, o app pede ao servidor a lista de modelos. Depois, o endereço e a chave são guardados criptografados neste navegador.',
  'local.test': 'Testar conexão',
  'local.testing': 'Testando…',
  'local.testOk': 'O servidor em {url} responde. Modelos: {count} - {models}',
  'local.testImages': 'Cria imagens: {models}',
  'local.help.title': 'Como iniciar seu servidor para esta página',
  'local.help.intro':
    'O app chama o servidor direto desta página: nada passa por terceiros. Inicie o servidor, deixe-o aceitar esta página ({origin}) e digite o endereço acima.',
  'local.help.address': 'Endereço:',
  'local.help.allow': 'Deixe-o aceitar esta página:',
  'local.help.ollamaMac': 'App do macOS: execute isto e depois reinicie o Ollama:',
  'local.help.ollamaLinux':
    'Serviço do Linux: execute systemctl edit ollama.service, adicione esta linha em [Service], depois systemctl daemon-reload e reinicie o Ollama:',
  'local.help.lmstudioApp':
    'No app: Developer → Server Settings → Enable CORS. Ou inicie o servidor com:',
  'local.help.llamaNote':
    'Aceita qualquer página, a menos que rode com --tools, --agent ou MCP; versões novas escutam na porta 9931.',
  'local.help.window':
    'Informe a janela de contexto que o servidor usa de fato (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge e Firefox podem perguntar se este site pode acessar dispositivos da sua rede: permita.',
  'local.help.safari':
    'O Safari (Mac, iPhone, iPad) não deixa um site acessar um servidor do seu computador: use Chrome, Edge ou Firefox.',
  'local.help.lan':
    'Um servidor em outro computador da sua rede (http://192.168…) é recusado pelos navegadores e pela política de segurança do app: dê a ele um endereço https.',
  'local.help.more': 'Mais no guia do app',
  'err.unauthorized':
    'O provedor não aceitou a chave ({status}). Confira se ela foi copiada inteira.',
  'err.forbidden': 'A chave não tem acesso a isso (403). Confira as permissões dela.',
  'err.rateLimited':
    'O provedor está recusando por enquanto (429): solicitações demais ou cota esgotada.',
  'err.noBalance':
    'O provedor recusou: o saldo da conta acabou ({status}). Recarregue no provedor e tente de novo.',
  'err.contentFilter':
    'O filtro de conteúdo do provedor recusou este pedido ({status}). Escreva de outra forma e tente de novo.',
  'err.notFound': 'O provedor não conhece este endereço (404).',
  'err.server': 'O provedor respondeu com um erro ({status}). Tente de novo daqui a pouco.',
  'err.network':
    'Não foi possível falar com o provedor. Confira a conexão; uma extensão do navegador também pode bloquear a solicitação.',
  'err.offline': 'Você está sem internet. Conecte-se e tente de novo.',
  'err.noModels':
    'A chave funciona, mas o provedor não tem nenhum modelo de chat que saiba usar ferramentas.',
  'err.badResponse': 'O provedor respondeu de um jeito que o app não esperava.',
  'err.invalidCredential':
    'Alguns dados não estão no formato usado pelo provedor. Confira e tente de novo.',
  'err.localUnreachable':
    'Nada respondeu em {url}. Verifique se o servidor está rodando neste endereço e porta. No Safari um site não consegue acessar seu computador: use Chrome, Edge ou Firefox.',
  'err.localCors':
    'O servidor em {url} respondeu, mas recusou esta página (CORS). Deixe-o aceitar {origin} - {fix} - e reinicie-o.',
  'err.localBlocked':
    'O navegador não deixa este site acessar {url}. Permita o acesso à sua rede ou a este dispositivo nas configurações do site (ao lado da barra de endereço) e tente de novo.',
  'err.localUrlInvalid':
    'Isto não é um endereço de servidor. Digite algo como http://localhost:11434/v1.',
  'err.localUrlScheme': 'Só é possível usar endereços http:// e https://.',
  'err.localUrlInsecure':
    'O http simples só funciona em localhost ou 127.0.0.1 (este computador): em outros lugares os navegadores o recusam a partir de uma página https, e a política de segurança do app também. Para um servidor em outro computador, use https.',
  'err.localUrlUserinfo':
    'Não coloque nome de usuário nem senha no endereço: digite a chave no campo dela.',
  'err.localUrlQuery': 'Digite o endereço sem ? nem #.',
  'err.localUrlOutside':
    'O app não enviou nenhuma solicitação fora do endereço do servidor ({base}): só esse endereço recebe a chave.',
  'err.localImageElsewhere':
    'Seu servidor respondeu com uma imagem em outro endereço. O app só pega imagens do próprio servidor.',
  'err.localWindow': 'A janela de contexto é um número de tokens, a partir de 2.048.',
  'err.localNoModels':
    'O servidor responde, mas não lista nenhum modelo utilizável - nem de chat, nem de imagens, nem de voz. Carregue um primeiro (por exemplo ollama pull llama3.2).',
  'err.cfAccessPair':
    'O Cloudflare Access precisa do Client ID e do Client Secret. Preencha os dois ou deixe os dois vazios.',
  'err.cfHost':
    'Um navegador não consegue chamar gateway.ai.cloudflare.com: ele não deixa {origin} ler as respostas (CORS). Use um gateway no seu próprio domínio (AI Gateway → seu gateway → Domains).',
  'err.cfCors':
    'O gateway em {url} respondeu, mas recusou esta página (CORS). Ele precisa permitir {origin}. Atrás do Cloudflare Access, confira também o Client ID e o Client Secret.',
  'err.cfUnreachable': 'Nada respondeu em {url}. Confira o endereço do gateway e a sua conexão.',
  'err.cfRefused':
    'O gateway negou o acesso ({status}). Confira o token do gateway e o Client ID e o Client Secret do Cloudflare Access.',
  'err.cfUrlInvalid':
    'Isto não é o endereço de um gateway. Informe um como https://ai.example.com.',
  'err.cfModel':
    'O modelo de imagens é um ID do Workers AI, como @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Este cabeçalho não pode ser enviado: {name}. Use um nome simples (letras, números, hifens) que o navegador permita, com um valor em uma linha só.',
  'err.serverSaid': '{server} respondeu com um erro ({status}): “{message}”',
  'err.localRun':
    'Seu servidor não respondeu. Verifique se ele ainda está rodando e aceita esta página (Configurações → Provedores).',
  'err.run':
    'Não foi possível concluir a resposta. Tente de novo; se continuar acontecendo, confira o provedor e os modelos dele nas configurações.',
  'err.runContext':
    'Esta conversa é longa demais para {model} (a janela dele é de ~{window} tokens), mesmo com a parte anterior resumida. Comece um novo chat ou escolha um modelo com uma janela maior.',
  'err.runContextNoSize':
    'Esta conversa é longa demais para a janela de {model}, mesmo com a parte anterior resumida. Comece um novo chat ou escolha um modelo com uma janela maior.',
  'err.runOverhead':
    'Só as instruções e as ferramentas do agente precisam de cerca de {tokens} tokens, mais do que cabe na janela de {model}. Escolha um modelo com uma janela maior ou desative alguns servidores MCP e habilidades.',
  'err.runNoPlan':
    '{model} não seguiu o formato do agente: não escreveu nenhum plano que o agente pudesse ler. Tente de novo ou escolha um modelo mais forte.',
  'err.runCutOff':
    '{model} foi cortado em {tokens} tokens antes de terminar o plano. Escolha um modelo mais forte ou um com uma janela maior.',
  'err.runCutAssumed':
    '{model} foi cortado em {tokens} tokens antes de terminar o plano: a sua parte de uma janela de {window} tokens que a app presumiu porque {server} não indica nenhuma. Se o servidor o executar com uma janela maior, indique-a nas ajustes finos deste modelo.',
  'err.runNoAnswer':
    '{model} não escreveu nenhuma resposta. Tente de novo ou escolha um modelo mais forte.',
  'err.toolsRefused':
    '{server} recusou chamadas de ferramentas para {model}. Em Configurações → Provedores, defina as chamadas de ferramentas como “Por instruções” ou escolha outro modelo.',
  'tiers.title': 'Modelos',
  'tiers.providerTitle': 'Modelos de {provider}',
  'tiers.lead':
    'Escolhidos para você entre o que {provider} oferece. Você pode trocar qualquer um.',
  'tiers.leadAll':
    'Escolhidos para você entre o que seus provedores oferecem. Cada papel pode ser de qualquer modelo de qualquer um deles.',
  'tiers.providerLead':
    'O modelo que {provider} dá a cada papel. Escolha um dos modelos dele para usá-lo nesse papel.',
  'tiers.allRoles': 'Papéis entre todos os provedores',
  'tiers.smart': 'Inteligente',
  'tiers.smartHint': 'Planeja o trabalho e escreve a resposta.',
  'tiers.medium': 'Equilibrado',
  'tiers.mediumHint': 'Faz a maior parte do trabalho.',
  'tiers.cheap': 'Rápido',
  'tiers.single':
    'O chat usa {model} para tudo. Estes três voltam a valer quando você escolher “Automático” no chat.',
  'tiers.cheapHint': 'Etapas simples, pelo menor custo.',
  'tiers.thinkingHint': 'A escolha feita no chat tem prioridade.',
  'tiers.thinkingDevice': 'Neste dispositivo: definido pelo modelo, não aqui.',
  'tiers.acrossHint':
    'Cada papel é escolhido entre todos os seus provedores: o mais forte para “Inteligente”, o de melhor custo-benefício para “Equilibrado”, o mais barato para “Rápido”. Cada chamada vai para o próprio provedor, com a própria chave.',
  'tiers.fallback':
    'Sua escolha, {model} ({provider}), não está disponível agora, então este papel usa “Automático”.',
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
    'Este provedor tem menos de três modelos adequados, então um modelo faz mais de um papel.',
  'tiers.updated': 'Lista de {date}',
  'tiers.refresh': 'Atualizar a lista',
  'tiers.continue': 'Começar a conversar',
  'use.title': 'Modelos em uso',
  'use.lead':
    'Só são usados os modelos ativados aqui: o “Automático” escolhe entre eles e só eles aparecem no app. Um grupo ativado inclui também os modelos que o servidor adicionar a ele.',
  'use.choose': 'Escolher modelos',
  'use.needed': {
    one: '{server} oferece {count} modelo. Escolha quais o app pode usar. Até lá, só são usados os modelos que você escolheu.',
    many: '{server} oferece {count} de modelos. Escolha quais o app pode usar. Até lá, só são usados os modelos que você escolheu.',
    other:
      '{server} oferece {count} modelos. Escolha quais o app pode usar. Até lá, só são usados os modelos que você escolheu.',
  },
  'use.noChat':
    'Nenhum dos modelos em uso em {server} consegue conversar. Escolha quais modelos o app pode usar.',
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
  'use.named': 'Definido nas configurações do servidor',
  'use.pinned': 'Sempre em uso: para imagens e voz',
  'unavail.message': '{model} ({tier}) não está disponível com esta chave.',
  'unavail.noBalance': '{model} ({tier}): o saldo da conta {provider} acabou.',
  'unavail.refused': '{model} ({tier}): {provider} não aceitou a chave.',
  'unavail.action': 'Escolher outro modelo',
  'reason.newest': '{family} mais recente',
  'reason.newestPreview': '{family} mais recente, em versão prévia',
  'reason.cheapest': 'o mais barato entre os que usam ferramentas',
  'reason.priciest': 'o mais caro, então provavelmente o mais capaz',
  'reason.middle': 'com preço entre os outros dois',
  'reason.nearest': 'o mais próximo dos que sobraram',
  'reason.reused': 'o mesmo que "{tier}"',
  'reason.only': 'o único modelo adequado',
  'reason.override': 'sua escolha',
  'reason.across': '{reason}, o melhor dos seus provedores para este papel',
  'chat.emptyTitle': 'Como posso ajudar?',
  'chat.voiceMessage': 'Mensagem de voz',
  'chat.notHere':
    'Esta conversa não está neste dispositivo. As conversas ficam no navegador em que foram criadas: um link para uma conversa só a abre lá.',
  'chats.stops': 'Respostas ainda estão sendo escritas. Isso as interrompe.',
  'chat.emptyLead':
    'Pergunte em qualquer idioma. Para respostas exatas, como somas, datas ou organizar uma lista, posso rodar um pequeno programa.',
  'chat.try1': 'Quantos dias faltam para o fim do ano?',
  'chat.try2': 'Ordene esta lista e tire os repetidos: pera, maçã, figo, maçã, kiwi, pera',
  'chat.try3': 'Me ajude a escrever uma recusa educada a um convite',
  'chat.orchestrate': 'Executar uma tarefa como um grafo de agentes',
  'chat.orchestrateHint': 'Descreva a tarefa para o grafo de agentes.',
  'chat.orchestrateExample':
    'Compare três linguagens de programação para o backend:\n1. Reúna informações sobre as linguagens mais populares\n2. Escolha as 3 primeiras e, em paralelo, escolha os critérios para avaliar uma linguagem\n3. Avalie em paralelo as linguagens escolhidas\n4. Coloque críticos para revisar as avaliações\n5. Monte o resultado em uma tabela HTML bonita',
  'chat.settings': 'Configurações',
  'chat.provider': 'Provedor',
  'chat.auto': 'Automático',
  'chat.autoAcross': 'Automático entre provedores',
  'chat.autoAcrossShort': 'Automático · todos',
  'chat.thinkingFallback': 'Padrão ({level} não disponível para estes modelos)',
  'chat.fitDone':
    'Trocado para {model} (janela de ~{window} tokens): a conversa anterior foi resumida por {by} para caber.',
  'chat.fitTooLong':
    'Trocado para {model} (janela de ~{window} tokens): mesmo resumida por {by}, esta conversa é longa demais para ele. Comece um novo chat ou escolha um modelo com uma janela maior.',
  'chat.fitNone':
    'Esta conversa é longa demais para {model} (janela de ~{window} tokens) e nenhum modelo conectado conseguiu resumi-la. Comece um novo chat ou escolha um modelo com uma janela maior.',
  'chat.runWindow': 'janela ~{tokens}',
  'chat.runWindowCompacted': 'janela ~{tokens} · compactada',
  'chat.fitOverhead':
    'A janela de {model} (~{window} tokens) é pequena demais até só para as instruções e ferramentas do assistente (cerca de {tokens} tokens). Escolha um modelo com uma janela maior.',
  'chat.fitOverheadDevice':
    'A janela de {model} (~{window} tokens) é pequena demais para as instruções e ferramentas do assistente neste dispositivo (cerca de {tokens} tokens). Escolha um modelo com uma janela maior.',
  'chat.noFileWritten': 'Nenhum arquivo foi gravado nesta resposta.',
  'chat.tooSmall': 'pequeno demais para este chat',
  'chat.noToolCalls': 'ferramentas por instruções',
  'models.showAll': 'Mostrar todos os modelos',
  'models.hideUnfit': 'Ocultar modelos que não conseguem rodar o agente',
  'models.hiddenNote':
    'Modelos ocultos que não conseguem rodar o agente: {count}. Ative para vê-los com o motivo; você ainda pode escolher um.',
  'models.whyNotChat': 'não é um modelo de chat',
  'models.whyNoTools': 'sem chamadas de ferramentas',
  'models.whyTooSmall': 'pequeno demais para o agente',
  'picker.title': 'Escolha um modelo',
  'picker.open': 'Buscar em todos os modelos…',
  'picker.search': 'Buscar modelos',
  'picker.pinned': 'Fixados',
  'picker.recent': 'Recentes',
  'picker.pin': 'Fixar {model}',
  'picker.unpin': 'Desafixar {model}',
  'picker.none': 'Nenhum modelo corresponde a “{query}”.',
  'picker.tools': 'ferramentas',
  'picker.vision': 'imagens',
  'chat.allModels': 'Todos os modelos…',
  'files.add': 'Adicionar arquivos',
  'files.downloadAll': 'Baixar tudo (.zip)',
  'files.clear': 'Apagar todos os arquivos',
  'files.clearConfirm': 'Apagar todos os arquivos deste dispositivo? Não dá para desfazer.',
  'files.note':
    'Os arquivos ficam neste navegador. O assistente pode ler esses arquivos e escrever novos.',
  'files.tooLarge': '{name} tem mais de {mb} MB, por isso não foi adicionado.',
  'files.tooManyPixels': '{name} tem mais de {mp} megapixels, por isso não foi adicionado.',
  'files.originalNotKept':
    '{name} tem mais de {mb} MB, por isso só o texto foi guardado neste dispositivo - o original não foi salvo.',
  'files.quota':
    'Este navegador não tem mais espaço para {name}. Apague alguns arquivos e tente de novo.',
  'files.failed': 'Não foi possível salvar {name}.',
  'files.zipTooLarge':
    'Os arquivos têm mais de {mb} MB no total: é demais para um único arquivo compactado neste navegador. Baixe-os um por um.',
  'files.zipFailed': 'Não foi possível criar o arquivo compactado.',
  'pdf.scanSeen': 'Digitalização · páginas que o assistente vê: {shown} de {total}',
  'pdf.scanNoImages':
    'Digitalização · este modelo de chat não lê imagens, então o assistente não a vê',
  'pdf.mixedSeen': 'Páginas digitalizadas que o assistente vê como imagens: {shown} de {pages}',
  'pdf.mixedNoImages': 'Páginas digitalizadas que este modelo de chat não consegue ler: {pages}',
  'pdf.scanReading': 'Lendo a digitalização {name}: página {page} de {total}',
  'pdf.scanStop': 'Parar',
  'pdf.scanUnreadable':
    'Este PDF é uma digitalização, e nenhuma de suas páginas pôde ser lida como imagem.',
  'pdf.scanProtected':
    'Este PDF é protegido por senha ou tem restrições, então suas páginas digitalizadas não podem ser lidas aqui. Uma cópia salva sem proteção (por exemplo, impressa como PDF) pode.',
  'pdf.scanStopped': 'Parado: nada de {name} foi anexado.',
  'pdf.failed':
    'Não foi possível ler este PDF. Ele pode estar danificado, protegido por senha ou ser grande demais.',
  'att.noImages':
    'O modelo da conversa não consegue ler imagens. Escolha outro modelo nas Configurações ou descreva a imagem com palavras.',
  'att.noFiles':
    'O modelo da conversa não consegue ler este tipo de arquivo. Cole o texto dele em vez disso.',
  'img.title': 'Imagens',
  'img.lead':
    'O assistente pode criar imagens com um modelo de imagens de um provedor conectado. Cada imagem é paga com a sua chave.',
  'img.leadOff':
    'O assistente pode criar imagens com um modelo de imagens de um provedor conectado (cada imagem é paga com a sua chave), do seu próprio servidor ou neste dispositivo.',
  'img.leadServer':
    'O assistente cria imagens com um modelo de imagens do seu servidor, {server}. Ele roda lá: nenhum provedor cobra nada em uma chave sua.',
  'img.leadGateway':
    'O assistente cria imagens com um modelo de imagens do Workers AI por meio do seu Cloudflare AI Gateway. A Cloudflare cobra na sua conta.',
  'img.leadDevice':
    'O assistente cria imagens com {model} neste dispositivo. Ele roda aqui: grátis e offline depois que o modelo é baixado.',
  'img.off': 'Desativado',
  'img.model': 'Modelo de imagens',
  'img.auto': 'Automático: {model}',
  'img.none':
    'Nenhum dos provedores conectados consegue criar imagens aqui. Google AI, OpenAI, OpenRouter e Cloudflare AI Gateway conseguem.',
  'img.noModel': 'Esta chave de {provider} não tem nenhum modelo de imagens.',
  'img.pictures': 'Quando eu peço uma imagem',
  'img.picturesAsk': 'Perguntar para mim',
  'img.picturesGenerate': 'Sempre gerar',
  'img.picturesDraw': 'Sempre desenhar',
  'img.picturesNote':
    '“Perguntar para mim”: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (usa a cota de imagens desta chave) ou desenhá-la em SVG.',
  'img.picturesNoteServer':
    '“Perguntar para mim”: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (o seu servidor a faz) ou desenhá-la em SVG.',
  'img.picturesNoteGateway':
    'Perguntar: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (o seu gateway a faz, a Cloudflare cobra) ou desenhá-la em SVG.',
  'img.picturesNoteDevice':
    '“Perguntar para mim”: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (feita neste dispositivo, grátis) ou desenhá-la em SVG.',
  'img.deviceNote':
    'As imagens são criadas por {model} neste dispositivo: a descrição não é enviada a lugar nenhum, e é grátis. Uma imagem tem 384 × 384 pixels e leva alguns minutos; o chat mostra o andamento, com Parar.',
  'img.deviceNoteCpu':
    'As imagens são criadas por {model} neste dispositivo: a descrição não é enviada a lugar nenhum, e é grátis. Uma imagem tem 512 × 512 pixels e leva alguns minutos; o chat mostra o andamento, com Parar.',
  'img.deviceNote512':
    'As imagens são criadas por {model} neste dispositivo: a descrição não é enviada a lugar nenhum, e é grátis. Uma imagem tem 512 × 512 pixels e leva alguns minutos; o chat mostra o andamento, com Parar.',
  'img.deviceNote1024':
    'As imagens são criadas por {model} neste dispositivo: a descrição não é enviada a lugar nenhum, e é grátis. Uma imagem tem 1024 × 1024 pixels e leva alguns minutos; o chat mostra o andamento, com Parar.',
  'img.deviceOffer':
    'As imagens também podem ser criadas neste dispositivo, sem provedor e sem enviar nada: baixe {model} ({size}) abaixo e depois escolha “{option}” acima. Ele roda no chip gráfico e leva alguns minutos por imagem.',
  'img.deviceModel': 'Modelo neste dispositivo',
  'img.deviceOfferCpu':
    'As imagens também podem ser criadas neste dispositivo, sem provedor e sem enviar nada: baixe {model} ({size}) abaixo e depois escolha “{option}” acima. Ele roda no processador e leva alguns minutos por imagem.',
  'img.deviceAbsent':
    'As imagens devem ser criadas neste dispositivo, mas {model} não está aqui - excluído, limpo pelo navegador, ou este é outro dispositivo. Baixe-o abaixo ou escolha um provedor: até lá, nenhuma imagem é criada.',
  'img.deviceMaking': 'Criando a imagem neste dispositivo: {percent}%',
  'img.deviceLoading': 'Carregando {model} neste dispositivo…',
  'img.references':
    'Para uma imagem sua ou de algo que você mostrar (uma foto anexada, uma imagem dos seus arquivos), o assistente envia essa imagem para {provider} junto com a descrição, para que o resultado se pareça com ela.',
  'img.noReferences':
    'Este modelo de imagens trabalha só com palavras: ele não pode usar uma foto anexada, então uma imagem sua não vai se parecer com você.',
  'img.refused': 'A imagem não foi criada. {reason}',
  'search.title': 'Busca na web',
  'search.lead':
    'O assistente pode pesquisar na web quando uma pergunta precisa de fatos atuais. Os resultados aparecem sob a etapa dele e a resposta os cita; um resultado abre em uma nova aba. O próprio app não baixa nenhuma página.',
  'search.on': 'Pesquisar na web',
  'search.model': 'Modelo que pesquisa',
  'search.noModel': 'Esta chave do {provider} não tem nenhum modelo que possa pesquisar.',
  'search.sends':
    'Uma busca envia ao {provider} só a consulta que o assistente escreve - nunca a sua conversa nem os seus arquivos - com a sua chave do {provider}.',
  'search.costGoogle':
    'Cada busca é uma chamada curta ao Gemini com o Google Search. O nível gratuito do Google permite cerca de 20 buscas por dia por modelo e chave; alguns modelos, e contas mais novas, não têm buscas gratuitas.',
  'search.costAnthropic':
    'A Anthropic cobra US$ 10 a cada 1.000 buscas. Um administrador da conta pode desativar a busca na web.',
  'search.costOpenai':
    'A OpenAI cobra US$ 10 a cada 1.000 buscas com um modelo de raciocínio, US$ 25 sem ele.',
  'search.costOpenrouter':
    'O OpenRouter desconta cada busca dos seus créditos (cerca de US$ 0,007 com a busca Exa), também com um modelo gratuito.',
  'search.costKimi': 'A Moonshot AI cobra US$ 0,005 por busca.',
  'search.costQwen':
    'O Model Studio cobra cada busca: US$ 10 a cada 1.000 em Singapura, cerca de US$ 0,57 a cada 1.000 em Pequim.',
  'search.tokens':
    'Os tokens do modelo de busca são cobrados à parte; eles contam no consumo da resposta, as tarifas por busca não.',
  'search.failed': 'A busca na web não foi feita ({model}). {reason} A resposta seguiu sem ela.',
  'search.quota':
    'A cota de buscas deste modelo com esta chave acabou por enquanto ({status}), ou o plano da chave não inclui nenhuma.',
  'search.notOffered':
    'Este modelo não está disponível para esta chave ({status}): escolha outro modelo para a busca.',
  'search.disabled':
    'A busca na web está desativada para esta conta; o administrador dela pode ativá-la.',
  'search.action': 'Configurações da busca na web',
  'voice.title': 'Voz',
  'voice.lead': 'Fale em vez de digitar e ouça as respostas.',
  'voice.stt': 'Fala para texto',
  'voice.sttNone':
    'Nenhum dos seus provedores transforma fala em texto aqui (Google, OpenAI, OpenRouter e Cloudflare AI Gateway transformam).',
  'voice.sttModel': 'Modelo de fala para texto',
  'voice.sttSound':
    'O som vai para {provider} com a sua chave, só quando você usa o microfone ou anexa uma gravação. O que o microfone ouve não fica neste dispositivo.',
  'voice.sttCostOpenai': 'A OpenAI cobra por minuto de áudio: cerca de $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'O Google cobra o áudio como tokens de entrada do modelo (cerca de 25 por segundo); uma chave gratuita tem limite diário.',
  'voice.sttCostOpenrouter':
    'Neste dispositivo a gravação vira um arquivo WAV; o OpenRouter a repassa ao provedor do modelo escolhido, a quem se pede que escreva só o que foi dito. Ela é cobrada como entrada de áudio desse modelo, pelos preços que o OpenRouter informa para ele.',
  'voice.dictation': 'Ditado: o microfone na caixa de mensagem',
  'voice.engine': 'Reconhecido por',
  'voice.engineProvider': '{provider}, com a sua chave',
  'voice.engineGateway': 'Seu Cloudflare AI Gateway',
  'voice.engineBrowser': 'O serviço de voz do próprio navegador',
  'voice.engineBrowserNote':
    'Com o serviço do navegador sua voz vai para o fabricante do navegador — Google no Chrome, Apple no Safari —, não para um provedor que você conectou.',
  'voice.readTitle': 'Leitura em voz alta',
  'voice.read': 'Um botão Ouvir em cada resposta',
  'voice.readBy': 'Lido por',
  'voice.readDevice': 'As vozes deste dispositivo (grátis)',
  'voice.readDeviceNote':
    'A maioria das vozes do navegador está neste dispositivo e funciona off-line; uma voz on-line (marcada) envia o texto ao fabricante do navegador.',
  'voice.online': 'on-line',
  'voice.readProvider': 'Uma voz de {provider}',
  'voice.readClone': 'Sua voz neste dispositivo',
  'voice.readModel': 'Um modelo de voz neste dispositivo',
  'voice.cloneNote':
    '{voice} lê em inglês neste dispositivo: nada é enviado. Os outros idiomas são lidos pela voz do dispositivo, abaixo. O primeiro trecho demora um pouco.',
  'voice.modelNote':
    '{model} lê neste dispositivo com a voz escolhida: nada é enviado, e é grátis. Um idioma que ele não tem é lido pela voz do dispositivo abaixo. O primeiro trecho demora um pouco.',
  'voice.cloneOther':
    'Sua voz neste dispositivo fala só inglês: isto foi lido pela voz do dispositivo.',
  'voice.modelOther': '{model} não fala este idioma: foi lido pela voz do dispositivo.',
  'voice.readSends':
    'O texto da resposta vai para {provider} com a sua chave cada vez que você toca em Ouvir.',
  'voice.readSendsServer':
    'O texto da resposta vai para o seu servidor, {provider}, cada vez que você toca em Ouvir.',
  'voice.readSendsGateway':
    'O texto da resposta passa pelo seu Cloudflare AI Gateway cada vez que você toca em Ouvir.',
  'voice.sttSoundGateway':
    'O som passa pelo seu Cloudflare AI Gateway, só quando você usa o microfone ou anexa uma gravação. O que o microfone ouve não fica neste dispositivo.',
  'voice.sttCostCloudflare':
    'O Workers AI cobra por minuto de áudio: cerca de $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'O Workers AI cobra pelo texto lido: $0.015 (aura-1) ou $0.030 (aura-2) por mil caracteres.',
  'voice.ttsModel': 'Modelo de texto para fala',
  'voice.ttsCostOpenai':
    'A OpenAI cobra pelo texto lido: cerca de $0.015 por minuto (gpt-4o-mini-tts), $15 por milhão de caracteres (tts-1).',
  'voice.ttsCostGoogle':
    'O Google cobra a fala como tokens de saída do modelo; uma chave gratuita tem limite diário.',
  'voice.voice': 'Voz',
  'voice.voiceDefault': 'a padrão do navegador',
  'voice.noDeviceVoice':
    'Este navegador não tem voz para este idioma: as respostas são lidas com a voz padrão dele.',
  'voice.cannotRead':
    'Este navegador não consegue ler em voz alta. Escolha a voz de um provedor ou outro navegador.',
  'voice.failed': 'A fala para texto não funcionou: {reason}',
  'voice.ttsCostLocal': 'Grátis: quem lê é o seu próprio servidor.',
  'voice.readFallback':
    'Seu servidor não respondeu, então esta resposta é lida com a voz deste dispositivo.',
  'voice.readReplaced':
    '{provider} não tem nenhuma voz disponível agora, então esta resposta é lida com outra voz.',
  'voice.readFailed': 'A leitura em voz alta não funcionou: {reason}',
  'voice.notTranscript':
    'O modelo não respondeu com uma transcrição do que foi dito: escolha outro modelo de fala para texto em Configurações → Voz.',
  'voice.unreadable': 'Este navegador não conseguiu ler a gravação.',
  'voice.tooLong': 'A gravação tem mais de 5 minutos.',
  'voice.pendingStt':
    'A conversão de voz em texto usa {model}, que ainda não está neste dispositivo: o ditado e o modo “Por vez” ficam desligados até que ele seja baixado.',
  'voice.pendingRead':
    'A leitura em voz alta usa {model}, que ainda não está neste dispositivo: até que ele seja baixado, as vozes do dispositivo leem.',
  'voice.pendingSetup':
    '{model}, escolhido em Configurações → Voz, não pode funcionar neste dispositivo: escolha outro modelo lá.',
  'voice.pendingAction': 'Configurações de voz',
  'talk.title': 'Conversa',
  'talk.lead':
    'Fale de mãos livres: o assistente ouve, responde em voz alta e volta a ouvir. O que é dito fica no chat como texto. O som não é armazenado.',
  'talk.on': 'Conversa por voz',
  'talk.way': 'Como falar',
  'talk.wayLive': 'Streaming do Google AI',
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
    'A fala é reconhecida neste dispositivo e o som dela não é enviado a lugar nenhum.',
  'talk.readBy': '{provider} lê as respostas em voz alta e recebe o texto delas.',
  'talk.readBrowser': 'As vozes do seu navegador leem as respostas.',
  'talk.readHere': 'Um modelo de voz neste dispositivo lê as respostas.',
  'talk.none':
    'Para falar aqui, conecte o Google AI ou um provedor que reconheça fala, ou baixe um modelo de voz.',
  'talk.name': 'Nome do assistente',
  'talk.nameHint': 'Você pode chamá-lo por ele. Vazio: sem nome.',
  'talk.silence': 'Encerrar após silêncio de',
  'talk.max': 'Conversa mais longa',
  'talk.minutes': '{count} min',
  'talk.strict': 'Um “sim” falado também precisa de um número',
  'talk.strictHint':
    'Em uma conversa, diga “sim” e o número que ouvir; por vez, só um botão permite.',
  'talk.needsPress': 'Só um botão permite isto: um “sim” falado não basta.',
  'talk.bargeIn': 'Interromper a leitura com a voz',
  'talk.bargeInOff': 'Desligado',
  'talk.bargeInOffHint':
    'O microfone fica fechado enquanto uma resposta é lida. O botão parar encerra a leitura.',
  'talk.bargeInAuto': 'Inteligente',
  'talk.bargeInAutoHint':
    'Continue falando por um ou dois segundos para parar a leitura e fale quando o app voltar a ouvir: o que você disser por cima da leitura não é enviado. Uma única palavra curta pode não bastar, e uma voz pouco mais alta que o alto-falante pode não pará-la de jeito nenhum. Com algumas vozes, como as do aparelho, não consegue distinguir sua voz da leitura: então o microfone continua fechado. Quando o som da leitura volta com muito atraso, como em muitas caixas de som Bluetooth, sua voz não a para: use o botão de parar.',
  'talk.bargeInAlways': 'Sempre',
  'talk.bargeInAlwaysHint': 'Com fones de ouvido. No alto-falante, o assistente ouve a si mesmo.',
  'talk.tasks': 'Várias coisas ao mesmo tempo',
  'talk.tasksHint':
    'Até 3 tarefas trabalham em segundo plano enquanto você fala. Cada uma pergunta antes de mudar algo, e você pode perguntar como está indo ou interrompê-la. Desativado: uma coisa por vez.',
  'talk.tasksHintOne':
    'As tarefas trabalham em segundo plano enquanto você fala, uma de cada vez: as outras esperam a vez. Cada uma pergunta antes de mudar algo, e você pode perguntar como está indo ou interrompê-la.',
  'talk.taskTokens': 'Orçamento de tokens das tarefas',
  'talk.taskTokensHint':
    'Para todas as tarefas de uma conversa juntas. Quando acaba, perguntamos se é para continuar.',
  'talk.tokens': '{tokens} tokens',
  'talk.tokensNone': 'Sem limite',
  'talk.autopilot': 'Piloto automático nas conversas',
  'talk.autopilotHint':
    'As ações são executadas sem perguntas, inclusive as irreversíveis. Um aviso aparece uma vez.',
  'talk.consentTitle': 'Enviar o som para {provider}?',
  'talk.consentKept': 'O som não é armazenado. O que foi dito vira mensagens comuns do chat.',
  'talk.consentAllow': 'Permitir e começar',
  'talk.autoTitle': 'No piloto automático',
  'talk.autoSoon': 'Será executado após o anúncio se você não falar. Diga “{stop}” para cancelar.',
  'talk.autoIn': 'Será executado em {seconds} s se você não falar. Diga “{stop}” para cancelar.',
  'talk.stop': 'Parar',
  'talk.errorKey':
    'A chave do {provider} está faltando ou foi recusada. Verifique em “Provedores”.',
  'talk.errorOffline': 'Você está offline. Uma conversa precisa de conexão.',
  'talk.errorStart': 'Não foi possível iniciar a conversa.',
  'talk.modes':
    'Cada modo de voz é ligado pelo próprio botão abaixo da caixa de mensagem. Aqui você vê com o que cada um funciona.',
  'talk.change': 'Alterar',
  'set.title': 'Configurações',
  'set.back': 'Voltar ao chat',
  'set.closeConfirm': 'Fechar sem salvar? O que você digitou no formulário será perdido.',
  'set.language': 'Idioma',
  'set.languageAuto': 'Automático: {language}',
  'set.appearance': 'Aparência',
  'set.appearanceStandard': 'Padrão',
  'set.appearanceGlass': 'Vidro',
  'set.appearancePaper': 'Papel',
  'set.appearanceContrast': 'Alto contraste',
  'set.appearanceNote':
    'O vidro fica opaco sozinho quando o dispositivo pede menos transparência ou mais contraste.',
  'set.providers': 'Provedores',
  'set.operator': 'Responde no chat',
  'set.useForChat': 'Usar no chat',
  'set.connected': 'Conectado',
  'set.connect': 'Conectar',
  'set.recheck': 'Verificar a chave',
  'set.replaceKey': 'Trocar a chave',
  'set.keyOk': 'A chave funciona.',
  'set.remove': 'Remover a chave',
  'set.removeConfirm': 'Remover a chave de {provider} deste dispositivo?',
  'set.models': 'Modelos',
  'set.subagents': 'Agentes auxiliares',
  'set.subagentsLead':
    'O assistente pode iniciar ajudantes para partes de uma tarefa. Eles usam os mesmos modelos, gastam o orçamento deste chat e pedem permissão antes de fazer alterações, assim como o assistente.',
  'set.tools': 'Ferramentas',
  'set.toolsLead': 'O que o assistente faz sozinho. O que você desligar ele não recebe.',
  'set.runJs': 'Executar JavaScript',
  'set.runJsLead': 'Cálculos exatos, datas e análise de dados. Sem acesso à rede.',
  'set.runSql': 'Tabelas SQL',
  'set.runSqlLead':
    'Um banco de dados na memória para totais, agrupamentos e classificações. Dura uma tarefa.',
  'set.workspace': 'Arquivos',
  'set.workspaceLead':
    'O assistente lê seus arquivos e salva novos. Eles ficam neste dispositivo. Desligar não apaga nada.',
  'set.webFetch': 'Leitura de sites',
  'set.webFetchLead': 'O assistente abre páginas e as lê.',
  'set.hosts': 'Endereço do site',
  'set.hostsNote':
    '{wildcard} inclui os subdomínios. Em um navegador, só é possível ler os sites que permitem isso.',
  'set.hostsNoteAccess':
    '{wildcard} inclui os subdomínios. Só é possível ler os sites que permitem isso ou nos quais você permitiu a extensão.',
  'set.hostsSecret': 'Isto parece uma senha ou uma chave.',
  'set.onlyAllowed': 'Só os permitidos',
  'set.anySite': 'Qualquer um',
  'set.anySiteWarn':
    'Então o assistente pode ler qualquer site público, e uma página pode conter texto escrito para conduzi-lo.',
  'set.hostBad': 'Digite o endereço de um site, por exemplo en.wikipedia.org.',
  'set.hostDuplicate': '{host} já está na lista.',
  'set.hostsFull': 'A lista está cheia. Remova um site para adicionar outro.',
  'set.hostLast': 'O último site fica na lista. Para não ler site nenhum, desligue a leitura.',
  'set.hostsAsk': 'Se for preciso um site fora da lista, o assistente vai perguntar no chat.',
  'set.siteFromChat': 'adicionado pelo chat',
  'set.keyAdd': 'Adicionar uma chave',
  'set.keyAddSite': 'Adicionar um site com chave',
  'set.keySites': 'Sites com chaves',
  'set.keyHeaders': 'Chave adicionada: {names}',
  'set.keyMissing': 'Falta a chave',
  'set.keyWrites': 'Pode alterar dados',
  'set.keyListed': 'O site aparece sozinho na lista de permitidos.',
  'set.keyHow': 'Como enviar',
  'set.keyBearer': 'Token Bearer',
  'set.keyCustom': 'Cabeçalho próprio',
  'set.keyToken': 'Token',
  'set.keySaved': 'Salvo',
  'set.keyReplace': 'Para substituir, digite um novo.',
  'set.keyPrivate': 'O assistente não vê a chave. Ela só é enviada para {host}.',
  'set.keyPrivateSite': 'O assistente não vê a chave. Ela só é enviada para este site.',
  'set.keyCors': 'Aqui só funcionam os serviços que aceitam requisições de um navegador.',
  'set.keyCorsAccess':
    'Para um serviço que não aceita requisições de um navegador, abra o site dele em uma aba e permita a extensão ali.',
  'set.keyMoreHeader': 'Adicionar outro cabeçalho',
  'set.keyRemoveHeader': 'Remover o cabeçalho',
  'set.keyWrite': 'Permitir alterar dados',
  'set.keyWriteNote':
    'Caso contrário, o assistente só pode ler. As alterações são confirmadas pelas regras normais do chat.',
  'set.keyDeleteSite': 'Excluir site',
  'set.keyDelete': 'Excluir chave',
  'set.keyDeleteAsk': 'Excluir {host}? A chave também é excluída.',
  'set.keyDeleteLast':
    '{host} é o único site permitido, então continua na lista. Só a chave é excluída.',
  'set.keyBadHost': 'Digite um só endereço exato, como api.example.com, sem *.',
  'set.keyHasOne': '{host} já tem uma chave.',
  'set.keyTooMany': 'No máximo {max} sites podem ter chaves.',
  'set.keyNoToken': 'Digite o token.',
  'set.keyNoName': 'Digite o nome do cabeçalho.',
  'set.keyBadName': '{name} não é um nome de cabeçalho.',
  'set.keyRefusedName': 'O navegador não permite definir {name}.',
  'set.keyTwice': '{name} aparece duas vezes.',
  'set.keyNoValue': 'Digite o valor do cabeçalho.',
  'set.keyBadValue': 'Um valor é uma linha de letras latinas, números e sinais.',
  'set.keyManyHeaders': 'No máximo {max} cabeçalhos por site.',
  'set.keyNotSaved': 'Não foi possível salvar a chave.',
  'chat.siteBlocked':
    '{host} não respondeu ao navegador. Aqui só funcionam os serviços que aceitam requisições de um navegador; o site também pode estar fora do ar.',
  'chat.siteBlockedAccess':
    '{host} não respondeu. Se ele não aceita requisições de um navegador, abra-o em uma aba e permita a extensão ali; o site também pode estar fora do ar.',
  'chat.siteBlockedWrite':
    'A alteração pode ter sido feita mesmo assim: confira no site antes de tentar de novo.',
  'set.siteListFull':
    'A lista de sites está cheia, por isso {host} não foi salvo. Por enquanto o assistente pode lê-lo e vai perguntar de novo mais tarde.',
  'set.siteNotSaved':
    'Não foi possível adicionar {host} à lista de sites. Por enquanto o assistente pode lê-lo e vai perguntar de novo mais tarde.',
  'set.ask': 'Perguntas para você',
  'set.askLead': 'O assistente pode perguntar quando faltar alguma coisa.',
  'set.approvals': 'Aprovações',
  'set.approvalsLead': 'Quando perguntar antes de uma ação. O mesmo se muda no chat.',
  'set.data': 'Seus dados',
  'set.dataText':
    'Chaves, chats e configurações ficam neste navegador. Suas mensagens só vão para os provedores cujos modelos respondem no chat, cada um com a própria chave.',
  'set.dataFiles':
    'Os arquivos que você adiciona e os que o assistente escreve também ficam neste navegador e são apagados com todo o resto.',
  'set.deleteAll': 'Apagar tudo neste dispositivo',
  'set.deleteAllText':
    'Remove deste navegador suas chaves, conversas, listas de modelos e configurações, e a cópia offline do app. Os provedores não guardam nada disso.',
  'set.deleteAllConfirm':
    'Apagar suas chaves, conversas, listas de modelos e configurações deste dispositivo? Não dá para desfazer.',
  'legal.note': 'Gratuito e de código aberto, fornecido como está, sem garantia.',
  'legal.terms': 'Termos de uso',
  'legal.support': 'Apoiar o projeto',
  'set.deleteAllGo': 'Apagar tudo',
  'set.deleteHeld':
    'Ainda não foi tudo apagado: seus dados ainda estão em uso. Feche as outras abas e janelas do app, e a exclusão termina sozinha.',
  'bk.backUpFirst': 'Fazer backup antes',
  'bk.title': 'Backup',
  'bk.lead':
    'Um só arquivo com seus chats, configurações, modelos escolhidos, habilidades e servidores MCP – e, se você quiser, seus arquivos e suas chaves. Guarde-o fora deste navegador: no app Arquivos, em uma nuvem ou em um computador.',
  'bk.ios':
    'No iPhone e no iPad, cada cópia do app na Tela de Início tem suas próprias chaves, chats e arquivos: uma cópia adicionada de novo começa vazia, e remover uma cópia apaga o que ela contém. Para passar para uma cópia nova, faça um backup na antiga e restaure na nova.',
  'bk.last': 'Último backup: {date}',
  'bk.never': 'Último backup: nunca',
  'bk.backUp': 'Fazer backup',
  'bk.restore': 'Restaurar um backup',
  'bk.start': 'Vindo de outra cópia do app? Restaure o backup dela aqui.',
  'bk.includeFiles': 'Incluir os arquivos',
  'bk.filesCount': 'Arquivos: {count}, {size}',
  'bk.passphraseTitle': 'Chaves (opcional)',
  'bk.passphrase': 'Frase secreta',
  'bk.passphraseAgain': 'Frase secreta de novo',
  'bk.passphraseHint':
    'Pelo menos {min} caracteres. Algumas palavras sem relação entre si são fáceis de lembrar e difíceis de adivinhar.',
  'bk.strength.weak': 'Força: fraca',
  'bk.strength.fair': 'Força: média',
  'bk.strength.strong': 'Força: forte',
  'bk.noKeys':
    'Sem frase secreta, as chaves não vão neste backup – você vai digitá-las de novo depois de restaurar.',
  'bk.withKeys':
    'Suas chaves e os valores dos cabeçalhos MCP vão para o backup, criptografados com esta frase secreta. Sem ela ninguém consegue lê-los, nem este app. Guarde a frase secreta separada do arquivo.',
  'bk.oauthNote':
    'Os logins em servidores MCP nunca vão em um backup: depois de restaurar, faça login de novo.',
  'bk.download': 'Baixar o backup',
  'bk.saved': 'Salvo como {name}. Guarde-o fora deste navegador.',
  'bk.err.short': 'A frase secreta tem menos de {min} caracteres.',
  'bk.err.mismatch': 'As duas frases secretas não são iguais.',
  'bk.err.files':
    'Seus arquivos somam mais de {mb} MB: é demais para um backup. Desmarque “Incluir os arquivos” ou apague alguns arquivos antes.',
  'bk.err.failed': 'Não foi possível fazer o backup. Nada foi salvo.',
  'bk.restoreLead':
    'Escolha um arquivo de backup deste app. Nada é gravado antes de você ver o que há nele.',
  'bk.choose': 'Escolher o arquivo de backup',
  'bk.made': 'Feito em {date}.',
  'bk.part.chats': 'Chats: {count}',
  'bk.part.settings': 'Configurações (as suas são substituídas)',
  'bk.part.settingsOver': 'Configurações (as do backup substituem as suas)',
  'bk.part.models': 'Modelos escolhidos: {count}',
  'bk.part.skills': 'Habilidades: {count}',
  'bk.part.mcp': 'Servidores MCP: {count}',
  'bk.part.memory': 'Notas: {count}',
  'bk.part.lessons': 'Lições: {count}',
  'bk.part.bad': 'Esta parte não passou nas verificações e fica de fora.',
  'bk.replaceSkills': 'Substituir minhas habilidades com o mesmo nome: {names}',
  'bk.fl.lead': 'Feito pelo app Flutter. O que este app não tem fica de fora:',
  'bk.fl.chatSource':
    'Conversas com um agente em um servidor, voltam como conversas comuns: {count}',
  'bk.fl.skillBuiltin': 'Habilidades com o nome de uma habilidade integrada aqui: {count}',
  'bk.fl.sse': 'Servidores MCP com o protocolo antigo HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'O modelo de chat daquele dispositivo: baixe um aqui.',
  'bk.fl.backend': 'O servidor do agente: aqui não é um provedor.',
  'bk.fl.look': 'A aparência: este app mantém a sua.',
  'bk.fl.server': 'O endereço do seu servidor só volta com as chaves.',
  'bk.fl.gateway': 'O endereço do gateway só volta com as chaves.',
  'bk.fl.settings':
    'Os interruptores próprios do app Flutter, a janela de contexto e as rodadas por etapa, a voz daquele dispositivo e os modelos digitados à mão.',
  'bk.fl.keysLeft': 'Chaves sem provedor aqui, deixadas de fora: {count}',
  'bk.unread': 'Deixados de fora, porque uma restauração não consegue aceitá-los: {count}',
  'bk.leftOut': 'Não estão no arquivo, porque uma restauração não os aceitaria ({count}): {names}',
  'bk.merge':
    'Chats e arquivos são adicionados ao lado dos seus, e nada seu é sobrescrito. Um chat que esteja nos dois fica na versão mais recente.',
  'bk.keysInside': 'As chaves estão neste backup, protegidas por uma frase secreta.',
  'bk.keysOutside': 'As chaves não estão neste backup – você vai digitá-las de novo.',
  'bk.keysPassphrase': 'Frase secreta do backup',
  'bk.restoreNow': 'Restaurar',
  'bk.restoreNoKeys': 'Restaurar sem as chaves',
  'bk.err.notBackup': 'Este arquivo não é um backup deste app.',
  'bk.err.damaged':
    'Este backup está danificado ou foi alterado e não pode ser lido. Nada foi restaurado.',
  'bk.err.tooLarge': 'Este arquivo é maior do que um backup deste app pode ser.',
  'bk.err.newer':
    'Este backup foi feito por uma versão mais nova do app. Recarregue o app para atualizá-lo e tente de novo.',
  'bk.err.needPassphrase': 'Digite a frase secreta do backup ou restaure sem as chaves.',
  'bk.err.passphrase': 'Esta frase secreta não abre as chaves deste backup. Nada foi restaurado.',
  'bk.err.write':
    'não foi possível gravar esta parte (o armazenamento está cheio?) e nada dela foi mantido.',
  'bk.done': 'Restaurado. Reinicie o app para ver tudo.',
  'bk.res.chats':
    'Chats: adicionados {added}, atualizados {updated}, mantidos como estavam {kept}.',
  'bk.res.files':
    'Arquivos: adicionados {added} ({renamed} deles ao lado de um arquivo com o mesmo nome), já existiam {same}.',
  'bk.res.skills':
    'Habilidades: adicionadas {added}, substituídas {replaced}, suas mantidas {kept}.',
  'bk.res.mcp': 'Servidores MCP: adicionados {added}, já existiam {kept}.',
  'bk.res.mcpAllow':
    'Os servidores MCP restaurados trazem de volta “Sempre permitir” para algumas das ferramentas deles ({count}). Confira em Configurações, Servidores MCP.',
  'bk.res.memory': 'Notas: {added} adicionadas, {kept} já estavam aqui.',
  'bk.res.memoryFull': 'As notas estão cheias: {count} ficaram de fora.',
  'bk.res.lessons': 'Lições: {added} adicionadas, {kept} já estavam aqui.',
  'bk.res.lessonsFull': 'As lições estão cheias: {count} ficaram de fora.',
  'bk.res.models': 'Modelos escolhidos: restaurados.',
  'bk.res.settings': 'Configurações: restauradas.',
  'bk.res.keys': 'Chaves: restauradas {added}, mantidas {kept} (este dispositivo tem as próprias).',
  'bk.res.noKeys': 'Nenhuma chave foi restaurada: digite-as de novo em Configurações, Provedores.',
  'bk.res.signIn': 'Servidores MCP com login: faça login de novo em Configurações, Servidores MCP.',
  'bk.res.noHeaders':
    'Servidores MCP cujos valores de cabeçalho não estavam no backup não conseguem se conectar: remova-os e adicione de novo com os valores.',
  'bk.restart': 'Reiniciar o app',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplicativo e dados',
  'own.title': 'Uma voz sua',
  'own.lead':
    'As respostas podem ser lidas com uma voz sua: seu servidor ({server}) a cria a partir de um clipe curto seu, ou usa uma voz que já tem. O clipe vai só para esse servidor, em {url}, e para nenhum outro lugar.',
  'own.needServer':
    'Conecte primeiro “{server}” (Configurações → Provedores) para adicionar uma voz sua.',
  'own.how': 'Como',
  'own.howVllm': 'Criar a partir de um clipe (vLLM-Omni)',
  'own.howChatterbox': 'Criar a partir de um clipe (Chatterbox TTS API)',
  'own.howNamed': 'Uma voz que meu servidor já tem',
  'own.name': 'Nome da voz',
  'own.nameHint': 'Letras, números, espaços, pontos, hífens ou sublinhados; até 40.',
  'own.errTaken': 'Você já tem uma voz com este nome.',
  'own.consent': 'Use apenas a sua própria voz, ou a de alguém que deu permissão para copiá-la.',
  'own.chatHint': 'Ou no chat: anexe um arquivo de áudio e peça “faça minha voz a partir disto”.',
  'own.madeRecord': 'Voz {name} criada a partir da sua gravação em {server}.',
  'own.record': 'Gravar',
  'own.stop': 'Parar',
  'own.pick': 'Escolher um arquivo de áudio',
  'own.clipHint': 'Até {seconds} segundos, em um lugar silencioso; 10 MB no máximo.',
  'own.clipReady': 'Clipe pronto ({size}). Ele só é enviado quando você cria a voz.',
  'own.keep': 'Manter o clipe neste dispositivo',
  'own.keepHint':
    'Desligado: o clipe some quando a voz fica pronta. Ligado: mantido só neste navegador (nunca em um backup) e apagado com a voz.',
  'own.create': 'Criar a voz',
  'own.add': 'Adicionar a voz',
  'own.created': 'A voz {name} está pronta. Escolha-a acima, em Voz.',
  'own.createdNotKept':
    'A voz {name} está pronta, mas este navegador não conseguiu manter o clipe.',
  'own.failed': 'A voz não foi criada. {reason}',
  'own.errName':
    'Dê um nome à voz: letras, números, espaços, pontos, hífens ou sublinhados, até 40.',
  'own.errClip': 'Grave um clipe ou escolha um arquivo de áudio de até 10 MB.',
  'own.micRefused': 'O microfone não foi permitido.',
  'own.cloned': '{name} (clonada)',
  'own.onServer': '{name} (no seu servidor)',
  'own.kept': 'clipe mantido aqui',
  'own.deleteAsk':
    'Apagar {name}? O clipe é apagado aqui e seu servidor é solicitado a apagar a voz.',
  'own.deleted': '{name} foi apagada, aqui e no seu servidor.',
  'own.deletedNamed': '{name} foi tirada desta lista; a voz continua no seu servidor.',
  'own.deleteUnreached':
    '{name} foi apagada aqui, mas seu servidor não respondeu: a voz ainda pode estar lá.',
  'dv.title': 'Sua voz neste dispositivo',
  'dv.lead':
    'Crie uma voz com alguns segundos de um clipe seu e ouça as respostas com ela - feita aqui, no chip gráfico, pelo Chatterbox. O clipe fica neste dispositivo e nunca é enviado. Só inglês.',
  'dv.leadMany':
    'Crie uma voz com alguns segundos de um clipe seu e ouça as respostas com ela - feita aqui, no chip gráfico, pelo Chatterbox. O clipe fica neste dispositivo e nunca é enviado.',
  'dv.model': 'Modelo que cria a voz',
  'dv.clipReady': 'Clipe pronto ({size}). Ele fica neste dispositivo.',
  'dv.created': 'A voz {name} está pronta. Escolha “{option}” em Ler em voz alta, acima.',
  'dv.notKept': 'A voz não foi criada: este navegador não conseguiu guardar o clipe.',
  'dv.deleted': '{name} e o clipe foram excluídos deste dispositivo.',
  'dv.deleteAsk': 'Excluir {name} e o clipe deste dispositivo?',
  'common.cancel': 'Cancelar',
  'common.close': 'Fechar',
  'common.delete': 'Apagar',
  'common.dismiss': 'Fechar',
  'common.working': 'Trabalhando…',
  'tune.title': 'Ajustes finos',
  'tune.openFor': 'Ajustes finos de {model}',
  'tune.lead':
    'Avançado. A app define tudo isto sozinha: altere um campo só se este modelo não funcionar bem. Cada campo diz o que dá o Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Salvar',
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
    'Este orçamento não cabe (precisa ser menor que {tokens}): “{high}” é usado.',
  'tune.cap': 'Limite de saída de uma chamada (tokens)',
  'tune.capNote':
    'O máximo que uma chamada pode escrever. Uma resposta ou um arquivo longo precisa de mais.',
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
    'Limites de uma resposta. Uma execução que atinja um para na etapa seguinte e responde na mesma.',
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
    'Modelos que rodam neste navegador, neste dispositivo. Cada um é baixado uma vez - do Hugging Face, e o código dos modelos de chat também do GitHub - e depois funciona até offline.',
  'device.chatNote':
    'Roda no chip gráfico do dispositivo (WebGPU). Menor e mais lento que os modelos na nuvem, com memória curta da conversa. Só chat - sem imagens, busca na web ou voz por ele.',
  'device.checking': 'Verificando o que este dispositivo consegue rodar…',
  'device.noWebgpu':
    'Os modelos que precisam do chip gráfico - os modelos de chat e o Whisper large v3 turbo - não podem funcionar neste navegador: ele não tem WebGPU. Chrome e Edge recentes, e o Safari 26, têm. Nada foi baixado. A voz para texto e a busca por significado, abaixo, funcionam sem ele.',
  'device.noAdapter':
    'Os modelos que precisam do chip gráfico - os modelos de chat e o Whisper large v3 turbo - não podem funcionar aqui: este navegador tem WebGPU, mas nenhum chip gráfico que possa usar (talvez esteja desligado, ou o chip não seja compatível). Nada foi baixado. A voz para texto e a busca por significado, abaixo, funcionam sem ele.',
  'device.memoryUnknown':
    'Este navegador não informa quanta memória o dispositivo tem, então só são oferecidos modelos que precisam de no máximo {limit} de memória gráfica.',
  'device.size': 'Download de {size} · precisa de {memory} de memória gráfica',
  'device.bits': 'versão de {bits} bits',
  'device.window1k': 'memória curta: 1.024 tokens',
  'device.math32': 'a versão para chips gráficos sem números de 16 bits',
  'device.noF16':
    'Não neste dispositivo: o chip gráfico não tem os números de 16 bits de que esta versão precisa.',
  'device.tooBig': 'Grande demais para a memória deste dispositivo.',
  'device.window': 'contexto de ~{window} tokens neste dispositivo',
  'device.windowTooSmall':
    'Não para o chat: a janela dele de ~{window} tokens é pequena demais para as instruções e ferramentas do assistente (ele precisa de {need}).',
  'device.windowMemory':
    'Não para o chat neste dispositivo: a memória gráfica dele só comporta uma janela de ~{window} tokens para este modelo, e o assistente precisa de {need}.',
  'device.unknownRow':
    'Não oferecido aqui: o navegador não informa se o dispositivo tem memória para ele.',
  'device.showAll': 'Mostrar todos os modelos',
  'device.download': 'Baixar',
  'device.resume': 'Continuar o download',
  'device.downloaded': 'No dispositivo',
  'device.partial': 'Baixado em parte',
  'device.progress': 'Baixando e iniciando: {percent}%',
  'device.stop': 'Parar o download',
  'device.stopped': 'Parado. O que foi baixado fica no dispositivo: continuar baixa só o resto.',
  'device.failed': 'Não foi possível iniciar o modelo neste dispositivo.',
  'device.failedNetwork':
    'O download foi interrompido (a conexão ou o servidor). O que foi baixado fica guardado: continuar baixa só o resto.',
  'device.failedGpu':
    'O chip gráfico deste dispositivo não conseguiu rodar o modelo (pouca memória, ou não compatível). Tente um menor.',
  'device.ready': '{model} está pronto: responde neste dispositivo.',
  'device.kept': 'Este navegador guarda o modelo até você excluí-lo.',
  'device.mayEvict':
    'O navegador não prometeu guardá-lo: quando faltar espaço no dispositivo, ele pode excluir o modelo - então baixe-o aqui de novo.',
  'device.continue': 'Continuar',
  'device.delete': 'Excluir o modelo',
  'device.deleteConfirm': 'Excluir {model} deste dispositivo? Baixar de novo baixa tudo outra vez.',
  'device.consentTitle': 'Baixar {model}?',
  'device.consentText':
    'Cerca de {size} serão baixados de {hosts} (os arquivos do modelo e a biblioteca dele) e guardados neste dispositivo, neste navegador - numa conexão limitada, isso gasta dados. Depois, este modelo responde no dispositivo: o que você escreve para ele não é enviado a lugar nenhum. O app continua enviando o que você ativou - modelos de outros provedores, seus servidores MCP, a busca na web. Exclua o modelo aqui quando quiser.',
  'device.consentRuntime':
    'O app também guarda o mecanismo de chat neste dispositivo ({size}), para que o modelo continue funcionando offline depois que o app for atualizado. Ele é apagado junto com o último modelo.',
  'device.consentLicence': 'Ao baixá-lo, você aceita a licença do modelo:',
  'device.licenceLabel': 'Licença dele:',
  'device.nonCommercial':
    'Não é para uso comercial: a licença dele permite só pesquisa e avaliação.',
  'device.commercialLimited':
    'Uso comercial só para organizações com receita anual abaixo de 10 milhões de dólares (segundo a licença dele).',
  'device.licenceOnCard': 'leia-a no cartão do modelo',
  'device.consentOk': 'Baixar {size}',
  'device.remove': 'Remover, com os modelos',
  'device.removeConfirm':
    'Remover “Chat neste dispositivo” e excluir todos os modelos baixados neste dispositivo?',
  'mem.title': 'Memória',
  'mem.lead':
    'A memória do próprio assistente, guardada neste dispositivo. O assistente a escreve sozinho: notas sobre o que vai ajudar em uma conversa futura – seus projetos, decisões tomadas, o que você prefere – e lições sobre como fazer as coisas aqui. As notas vão com cada solicitação para o modelo que responde; uma lição só quando o assistente a escolhe (até lá, o nome dela e quando se aplica). Cada mudança aparece no chat com "Desfazer", e aqui você pode corrigir ou excluir qualquer coisa.',
  'mem.on': 'Lembrar de um chat para outro',
  'mem.off':
    'Desligado: o assistente não lê suas notas e lições e não escreve novas. O que está guardado fica até você excluir.',
  'mem.notesTitle': 'O que o assistente lembra',
  'mem.notesLead':
    'Notas que ele fez nos seus chats: seus projetos, decisões, preferências. Vão para o modelo com cada solicitação.',
  'mem.addOpen': 'Pedir ao assistente que lembre algo',
  'mem.addLabel': 'O que ele deve lembrar?',
  'mem.add': 'Adicionar',
  'mem.addHint':
    'Uma nota curta, por exemplo "Uso o sistema métrico" ou "O projeto do jardim é para maio". Até {max} caracteres.',
  'mem.count': 'Notas: {count} de {max}',
  'mem.none':
    'Ainda não há notas. O assistente escreve uma quando algo vai ajudar em um chat futuro.',
  'mem.byYou': 'Dito por você · {date}',
  'mem.byAssistant': 'Anotado pelo assistente · {date}',
  'mem.edit': 'Editar',
  'mem.editLabel': 'A nota',
  'mem.save': 'Salvar',
  'mem.lessonsTitle': 'O que ele aprendeu',
  'mem.lessonsLead':
    'Lições que ele escreveu para si mesmo: como se faz aqui um tipo de tarefa, o que funcionou. O modelo vê o nome de cada lição e quando se aplica; o assistente lê uma lição quando a escolhe.',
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
    'Esquecer todas as notas e todas as lições do assistente? Não dá para desfazer.',
  'mem.data':
    'Notas e lições fazem parte do backup como dados, como seus chats: não ficam sob a frase secreta. "Apagar tudo neste dispositivo" também as apaga.',
  'mem.err.empty': 'Escreva a nota primeiro.',
  'mem.err.long': 'Uma nota pode ter até {max} caracteres. Divida-a em notas mais curtas.',
  'mem.err.secret': 'Isto parece uma senha ou uma chave. A memória nunca guarda uma.',
  'mem.err.card': 'Isto parece um número de cartão. A memória nunca guarda um.',
  'mem.err.duplicate': 'Isto já está guardado.',
  'mem.err.full': 'As notas estão cheias. Exclua uma para abrir espaço.',
  'mem.err.missing': 'Esta nota não está mais na memória.',
  'mem.err.failed': 'Não foi possível salvar. Tente de novo.',
  'mem.err.forget': 'Não foi possível excluir. Tente de novo.',
  'mem.err.lessonsFull': 'As lições estão cheias. Exclua uma para abrir espaço.',
  'mem.err.lessonChanged': 'Esta lição mudou desde então: nada foi desfeito.',
  'ks.title': 'O índice da memória: seus arquivos e conversas',
  'ks.lead':
    'O assistente consegue encontrar coisas nos arquivos de texto do seu espaço de trabalho (notas, Markdown, CSV, JSON, HTML), no texto dos PDFs anexados e nas suas conversas anteriores, sem que você diga onde estão. O índice em que ele busca fica só neste dispositivo e não custa nada: para o modelo que responde vai só o que a busca encontra, como o resto da conversa. Arquivos com mais de {max} MB ficam de fora.',
  'ks.scans':
    'Um PDF digitalizado não tem texto, então não está nesta busca: o assistente lê as páginas como imagens no chat em que você o anexou.',
  'ks.on': 'Buscar nos meus arquivos e conversas',
  'ks.off':
    'Desligado: o assistente não pode buscar nos seus arquivos e conversas, e o índice é apagado deste dispositivo. Ligue para criá-lo de novo.',
  'ks.semTitle': 'Busca por significado',
  'ks.semLead':
    'Também encontra o que você quer dizer, não só as palavras digitadas: “a nota do encanador” pode encontrar uma anotação sobre “pagamento do conserto do cano”. Precisa de um provedor conectado que faça embeddings, ou de um modelo baixado neste dispositivo, e fica desativada até você ativar.',
  'ks.semOn': 'Busca por significado',
  'ks.semNoProvider':
    'Nenhum dos seus provedores conectados faz embeddings aqui (Google, OpenAI, OpenRouter e Qwen fazem). Conecte um deles para ativar; a busca por palavras funciona como está.',
  'ks.semModel': 'Modelo de embeddings',
  'ks.semNoModel': '{provider} não lista nenhum modelo de embeddings para esta chave.',
  'ks.semNoAuto':
    'Aqui nenhum modelo de {provider} é escolhido automaticamente (só seria um pago, feito para muitos idiomas, com espaço para uma parte longa): escolha um para ativar.',
  'ks.semUnread':
    'Os modelos de embeddings de {provider} não puderam ser lidos agora: nada é enviado até que sejam lidos. A busca por palavras funciona como está.',
  'ks.semOffProvider':
    'A busca por significado se desligou sozinha: {provider}, que fazia os vetores, não está mais conectado ou não consegue mais fazê-los. Nada foi enviado para outro provedor, e os vetores foram apagados. Ative-a de novo para escolher quem os faz.',
  'ks.semOffModel':
    'A busca por significado se desligou sozinha: {model} não está mais na lista de modelos de {provider}. Nada foi enviado para outro modelo, e os vetores foram apagados. Ative-a de novo para escolher um modelo.',
  'ks.semOffUnsaved':
    'A busca por significado se desligou sozinha: nenhum provedor estava salvo para fazer os vetores. Nada foi enviado para outro provedor, e os vetores foram apagados. Ative-a de novo para escolher quem os faz.',
  'ks.semOffDevice':
    'A busca por significado se desligou sozinha: o modelo dela não está neste dispositivo - foi excluído, o navegador o apagou ou este é outro dispositivo (um backup não o leva). Nada foi enviado a um provedor e os vetores foram excluídos. Baixe o modelo de novo para ligá-la outra vez.',
  'od.title': 'Neste dispositivo',
  'pick.model': 'Modelo',
  'pick.choose': 'Escolha um modelo…',
  'pick.checking': 'Verificando…',
  'pick.downloaded': 'Baixado',
  'pick.download': 'Baixar · {size}',
  'pick.downloading': 'Baixando {percent}%',
  'pick.needsDownload': 'Precisa baixar · {size}',
  'pick.unavailable': 'Indisponível neste dispositivo: {reason}',
  'pick.why.noWebgpu': 'sem WebGPU',
  'pick.why.noF16': 'sem shader-f16',
  'pick.why.memory': 'memória insuficiente',
  'pick.why.memoryUnknown': 'o navegador não informa sua memória',
  'pick.why.unsupported': 'este navegador não consegue executá-lo',
  'pick.why.notChat': 'não é adequado para o chat',
  'pick.redownload': 'Baixar de novo · {size}',
  'pick.needsNote':
    '{model} não está mais neste dispositivo (excluído ou apagado pelo navegador). Nada mais é usado no lugar: baixe-o de novo ou escolha outro.',
  'pick.manage': 'Gerenciar downloads',
  'pick.keep': 'Manter a escolha atual',
  'pick.deviceLead':
    'Os modelos neste dispositivo são gratuitos, e aquilo com que trabalham fica aqui. Um modelo ainda não baixado mostra primeiro o tamanho, a licença e a origem, e é escolhido quando o download termina.',
  'od.unsupported': 'Este navegador não consegue executar modelos no dispositivo.',
  'od.tooBig':
    'Este modelo é grande demais para este dispositivo: o navegador fecharia a aba enquanto ele roda. Escolha um menor ou um provedor.',
  'od.downloading': 'Baixando: {loaded} de {total}',
  'od.stop': 'Parar',
  'od.ready': 'Baixado: {size} neste dispositivo.',
  'od.delete': 'Excluir o modelo baixado',
  'od.stopped':
    'Parado. Os arquivos que chegaram inteiros ficam guardados: baixar de novo continua dali.',
  'od.failed': 'O download não terminou. Nada danificado fica guardado - tente de novo.',
  'od.consentAsk': 'Baixar {model} neste dispositivo?',
  'od.consentWhat':
    '{size} do Hugging Face (huggingface.co), guardados neste navegador neste dispositivo. Ele roda aqui: suas gravações e o texto dos seus arquivos e conversas não são enviados para lugar nenhum por causa dele. O que ele produz segue como tudo o que você escreve: uma transcrição para a sua mensagem, os trechos que uma busca encontra para o modelo da conversa. O ambiente de execução ({runtime}) vem deste site.',
  'od.consentImages':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Roda aqui, no chip gráfico: as descrições das suas imagens não são enviadas a lugar nenhum, e é grátis. Cria uma imagem quadrada de 384 × 384 pixels em alguns minutos. Seu ambiente de execução ({runtime}) vem deste site. A imagem criada segue como qualquer imagem: para o modelo do chat, se ele lê imagens.',
  'od.consentImagesCpu':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Roda aqui, no processador: as descrições das suas imagens não são enviadas a lugar nenhum, e é grátis. Cria uma imagem quadrada de 512 × 512 pixels em alguns minutos. Seu ambiente de execução ({runtime}) vem deste site. A imagem criada segue como qualquer imagem: para o modelo do chat, se ele lê imagens.',
  'od.consentImages512':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Roda aqui, no chip gráfico: as descrições das suas imagens não são enviadas a lugar nenhum, e é grátis. Cria uma imagem quadrada de 512 × 512 pixels em alguns minutos. Seu ambiente de execução ({runtime}) vem deste site. A imagem criada segue como qualquer imagem: para o modelo do chat, se ele lê imagens.',
  'od.consentImages1024':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Roda aqui, no chip gráfico: as descrições das suas imagens não são enviadas a lugar nenhum, e é grátis. Cria uma imagem quadrada de 1024 × 1024 pixels em alguns minutos. Seu ambiente de execução ({runtime}) vem deste site. A imagem criada segue como qualquer imagem: para o modelo do chat, se ele lê imagens.',
  'od.consentSpeech':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Roda aqui, no chip gráfico: seu clipe e o texto que ele lê não são enviados a lugar nenhum, e é grátis. Fala só inglês. Seu ambiente de execução ({runtime}) vem deste site.',
  'od.consentSpeechMany':
    '{size} do Hugging Face (huggingface.co), guardado neste navegador neste dispositivo. Roda aqui, no chip gráfico: seu clipe e o texto que ele lê não são enviados a lugar nenhum, e é grátis. Seu ambiente de execução ({runtime}) vem deste site.',
  'od.consentReader':
    '{size} do Hugging Face (huggingface.co), guardados neste navegador neste dispositivo. Funciona aqui: o texto que ele lê não é enviado a lugar nenhum, e é grátis. O ambiente de execução ({runtime}) vem deste site.',
  'od.license': 'Licença: {license}.',
  'od.imageLicence':
    '{license}: qualquer uso lícito, inclusive comercial, mas não os usos que o Anexo A proíbe - entre eles uso militar, prejudicar menores, assédio, desinformação e discriminação.',
  'od.imageLicenceRail':
    '{license}: qualquer uso lícito, inclusive comercial, mas não os usos que o Anexo A proíbe - entre eles prejudicar menores, assédio, desinformação e discriminação.',
  'od.imageLicenceGemma':
    '{license}; seu codificador de texto, Gemma 2, sob os Termos de Uso do Gemma: qualquer uso lícito, inclusive comercial, mas não os usos que sua Política de Uso Proibido proíbe - entre eles prejudicar menores, assédio, desinformação, falsidade ideológica e conteúdo sexualmente explícito.',
  'od.ttsLicence':
    '{license}: qualquer uso lícito, comercial também, mas não os usos que seu Anexo A proíbe - entre eles prejudicar menores, desinformação, assédio, se passar por alguém sem consentimento e apresentar sua fala como não gerada por máquina.',
  'od.heavy':
    'Um modelo grande para este dispositivo: em um iPhone, ou um aparelho com pouca memória, o navegador pode fechar a aba enquanto ele roda. Teste primeiro com algo curto.',
  'od.download': 'Baixar ({size})',
  'od.start': 'Baixar o modelo ({size})…',
  'od.semNote':
    'O texto dos arquivos e conversas indexados é transformado em vetores pelo {model} neste dispositivo: nada é enviado para isso e é grátis. O que uma busca encontra continua indo para o modelo da conversa, como com qualquer provedor. Na primeira vez leva um tempo.',
  'od.semSwitchAsk':
    'Mudar para {model} neste dispositivo? Todo o seu índice é transformado em vetores de novo por ele (nada é enviado, mas leva um tempo) e os vetores feitos até agora são apagados.',
  'od.semSwitch': 'Mudar e fazer de novo',
  'od.first': 'Baixe o modelo primeiro para ligar isto.',
  'od.sttModel': 'Modelo neste dispositivo',
  'od.sttNote':
    'Sua voz é transformada em texto pelo Whisper neste dispositivo: a gravação não é enviada e é grátis; depois o texto vai para o modelo da conversa como tudo o que você digita. O Whisper recebe o idioma do aplicativo ({language}) e não detecta outro: para ditar em outro idioma, troque o idioma do aplicativo ({where}) ou escolha um provedor. O Whisper base é mais rápido; o Whisper small erra menos (em russo, cerca de metade), mas é três vezes maior no download e no trabalho.',
  'od.sttMissing': 'o modelo não está neste dispositivo (baixe-o em Configurações → Voz)',
  'od.sttFailed':
    'o modelo deste dispositivo não conseguiu rodar (talvez falte memória ao navegador)',
  'od.sttTimeout': 'o modelo deste dispositivo demorou demais e foi parado',
  'od.sttAbsent':
    'O reconhecimento de voz está configurado para este dispositivo, mas o {model} não está aqui - foi excluído, o navegador o apagou ou este é outro dispositivo. Baixe-o abaixo ou escolha um provedor: até lá não há reconhecimento de voz.',
  'od.offline': 'Funciona sem internet: o modelo e o ambiente de execução dele ficam aqui.',
  'od.gpuOnly':
    '{model} só funciona no chip gráfico (WebGPU), e este navegador não tem nenhum que possa usar: ele não é oferecido aqui - no processador seria lento demais. Escolha outro modelo.',
  'od.gpuFirst':
    'Funciona no chip gráfico (WebGPU), com um ambiente de execução próprio ({size}) deste site: baixado com o primeiro modelo que precisa dele e guardado com ele.',
  'od.sttGpu':
    'O Whisper large v3 turbo é o que erra menos dos três; funciona no chip gráfico (WebGPU) e é o maior download ({size}).',
  'od.englishOnly': 'Somente inglês',
  'od.languages': 'Idiomas: {list}',
  'od.languagesMany': 'Cerca de 100 idiomas',
  'od.attribution': 'Atribuição: {text}',
  'od.f16Only':
    '{model} precisa de cálculo de 16 bits no chip gráfico (shader-f16), que este não tem: não é oferecido aqui. Escolha outro modelo.',
  'od.gpuMemoryUnsure':
    '{model} precisa de cerca de {memory} de memória gráfica, o que este navegador não consegue verificar antes do download: em um chip gráfico mais fraco, pode não iniciar.',
  'od.sttNoteEnglish':
    'Sua voz é transformada em texto pelo {model} neste dispositivo: a gravação não é enviada e é grátis; depois o texto vai para o modelo da conversa como tudo o que você digita. {model} entende só inglês: para outro idioma, escolha outro modelo ou um provedor.',
  'od.sttNoteGiven':
    'Sua voz é transformada em texto pelo {model} neste dispositivo: a gravação não é enviada e é grátis; depois o texto vai para o modelo da conversa como tudo o que você digita. O {model} recebe o idioma do aplicativo ({language}) e não detecta outro: para ditar em outro idioma, troque o idioma do aplicativo ({where}) ou escolha um provedor.',
  'od.sttNoteAuto':
    'Sua voz é transformada em texto pelo {model} neste dispositivo: a gravação não é enviada e é grátis; depois o texto vai para o modelo da conversa como tudo o que você digita. {model} identifica o idioma sozinho, entre os listados na sua linha.',
  'od.sttMore': 'Outros modelos de voz para texto',
  'od.ttsMore': 'Modelos de voz neste dispositivo',
  'od.mayEvict':
    'O navegador pode removê-lo quando o dispositivo ficar sem espaço - e o Safari, para um site que não está na tela de início, após 7 dias sem visita. Ele pode ser baixado de novo.',
  'od.noSpace':
    'Não há espaço suficiente: o navegador deixa {free} para este site e o modelo precisa de {size}. Libere espaço ou escolha um provedor.',
  'od.deleteAskSearch':
    'Excluir {model} ({size}) deste dispositivo? A busca por significado é desligada e os vetores dela são excluídos. Você pode baixá-lo de novo e ligá-la outra vez.',
  'od.deleteAskVoice':
    'Excluir {model} ({size}) deste dispositivo? O reconhecimento de voz neste dispositivo para até você baixá-lo de novo - nenhum provedor assume.',
  'od.deleteAskImages':
    'Excluir {model} ({size}) deste dispositivo? As imagens neste dispositivo param até você baixá-lo de novo - nenhum provedor assume.',
  'od.deleteAskSpeech':
    'Excluir {model} ({size}) deste dispositivo? Suas vozes neste dispositivo param de ler até você baixá-lo de novo; a voz do dispositivo lê no lugar.',
  'od.deleteAskReader':
    'Excluir {model} ({size}) deste dispositivo? Ele para de ler em voz alta até você baixá-lo de novo; a voz do dispositivo lê no lugar.',
  'od.cloneFailed': 'sua voz neste dispositivo não conseguiu ler isso (talvez falte memória)',
  'od.errMissing':
    'Não foi possível transcrever a mensagem de voz: o modelo não está neste dispositivo (baixe-o em Configurações → Voz).',
  'od.errTimeout':
    'Não foi possível transcrever a mensagem de voz: o modelo deste dispositivo demorou demais e foi parado.',
  'od.errFailed':
    'Não foi possível transcrever a mensagem de voz: o modelo deste dispositivo não conseguiu rodar (talvez falte memória ao navegador).',
  'ks.semSends':
    'Ativada, o texto dos seus arquivos e conversas indexados é enviado ao {provider} ({model}) com a sua chave, algumas partes por vez, e transformado em vetores - listas de números que representam o significado. Cada busca envia também a sua consulta. Os vetores ficam neste dispositivo; um backup não os leva (são refeitos a partir do texto). Desativar apaga-os.',
  'ks.semSwitchAsk':
    'Trocar para {provider} ({model})? O texto de todo o seu índice é enviado de novo para lá com a sua chave, e os vetores feitos até agora são apagados.',
  'ks.semSwitch': 'Trocar e enviar de novo',
  'ks.semCost':
    'Para enviar o que o índice tem agora: cerca de {tokens} tokens, cerca de {cost} pelo preço de tabela do provedor.',
  'ks.semCostUnknown': 'Para enviar o que o índice tem agora: cerca de {tokens} tokens.',
  'ks.semProgress': 'Partes do índice com vetores: {embedded} de {chunks}.',
  'ks.semStarting': 'Começa quando uma conversa está aberta.',
  'ks.semBuilding': 'Criando vetores, algumas partes por vez…',
  'ks.semWaiting': 'O limite por minuto do provedor foi atingido: nova tentativa em um minuto.',
  'ks.semDone': 'Pronto: todo o índice também é buscado por significado.',
  'ks.semPaused': 'Parada: nada é enviado até você retomar (ou abrir o app de novo).',
  'ks.semFull':
    'O limite de {max} vetores foi atingido: o resto do índice é buscado só por palavras.',
  'ks.semFailed': 'Parada: {reason} A busca por palavras funciona como antes.',
  'ks.semFail.refused': 'o provedor recusou a chave.',
  'ks.semFail.quota': 'a cota do provedor foi atingida.',
  'ks.semFail.noBalance': 'a conta está sem saldo.',
  'ks.semFail.notOffered': 'este modelo não está disponível para esta chave.',
  'ks.semFail.network': 'o provedor não respondeu.',
  'ks.semFail.unusable':
    'o modelo enviou vetores que não podem ser guardados (de outro tamanho que o pedido ou que o dos já guardados): escolha outro modelo de embeddings.',
  'ks.semFail.failed': 'não foi possível usar a resposta do provedor.',
  'ks.semFail.deviceMissing': 'o modelo não está mais neste dispositivo.',
  'ks.semFail.deviceFailed':
    'o modelo deste dispositivo não conseguiu rodar (talvez falte memória ao navegador).',
  'ks.semQueryFailed': 'A última busca não pôde usar o significado e buscou só por palavras.',
  'ks.semSent': 'Enviado desta página até agora: {tokens} tokens.',
  'ks.semSentAbout': 'Enviado desta página até agora: cerca de {tokens} tokens.',
  'ks.semStop': 'Parar',
  'ks.semResume': 'Retomar',
  'ks.semRetry': 'Tentar de novo',
  'sk.title': 'Habilidades',
  'sk.lead':
    'Uma habilidade é um conjunto de instruções para um tipo de tarefa. O assistente vê a descrição de cada habilidade e só lê o restante quando uma tarefa precisa.',
  'sk.dataNote':
    'Tudo em uma habilidade é texto. O aplicativo não executa nada dela: o assistente pode ler seus arquivos e só executa código em seu próprio ambiente isolado, depois de perguntar a você. Uma habilidade que você adiciona é de sua responsabilidade.',
  'sk.builtin': 'Integradas',
  'sk.yours': 'Suas habilidades',
  'sk.none': 'Você ainda não adicionou nenhuma habilidade.',
  'sk.add': 'Adicionar uma habilidade',
  'sk.addHint':
    'Um arquivo Markdown (.md), ou um arquivo .zip ou .skill com uma ou mais pastas de habilidades (cada uma com um SKILL.md).',
  'sk.use': 'Usar a habilidade {name}',
  'sk.view': 'Ver',
  'sk.delete': 'Excluir',
  'sk.deleteConfirm': 'Excluir a habilidade {name} deste dispositivo?',
  'sk.files': 'Arquivos: {count}',
  'sk.skipped': 'Deixados de fora (não são texto): {count}',
  'sk.reviewTitle': 'Adicionar às suas habilidades',
  'sk.name': 'Nome',
  'sk.description': 'Quando usar',
  'sk.save': 'Adicionar',
  'sk.replace': 'Substituir a habilidade que você já tem com este nome',
  'sk.err.type': 'Escolha um arquivo .md, .zip ou .skill.',
  'sk.err.archive': 'Este arquivo não é um arquivo ZIP, ou está danificado.',
  'sk.err.big':
    'O arquivo compactado é grande demais: arquivos demais, bytes demais, ou ele se descompacta em muito mais do que seu tamanho.',
  'sk.err.entry':
    'O arquivo compactado tem uma entrada que não pode ser usada: um caminho fora do arquivo, um link ou o mesmo nome duas vezes.',
  'sk.err.encrypted':
    'O arquivo compactado está protegido por senha. Remova a senha e tente de novo.',
  'sk.err.method':
    'O arquivo usa uma compactação que este aplicativo não sabe ler. Salve-o como ZIP padrão.',
  'sk.err.noSkill': 'Nenhum SKILL.md foi encontrado no arquivo compactado.',
  'sk.err.frontmatter':
    'SKILL.md precisa ser um texto que começa com um nome e uma descrição entre linhas ---.',
  'sk.err.name':
    'Um nome são letras latinas minúsculas, dígitos e hifens simples, até 64 caracteres.',
  'sk.err.description': 'É preciso uma descrição, de até 1024 caracteres.',
  'sk.err.size': 'A habilidade é grande demais.',
  'sk.err.builtin': 'Uma habilidade integrada tem este nome. Escolha outro.',
  'sk.err.limit': 'O aplicativo não guarda mais habilidades. Exclua uma primeiro.',
  'mcp.title': 'Servidores MCP',
  'mcp.lead':
    'Conecte seus próprios servidores de ferramentas (Model Context Protocol, por HTTP). O assistente poderá chamar as ferramentas deles, e o que ele envia vai para esse servidor. Um servidor que você adiciona é de sua responsabilidade.',
  'mcp.empty': 'Ainda não há servidores.',
  'mcp.add': 'Adicionar um servidor',
  'mcp.url': 'Endereço',
  'mcp.name': 'Nome (opcional)',
  'mcp.auth': 'Autorização',
  'mcp.authNone': 'Nenhuma',
  'mcp.authHeaders': 'Cabeçalhos',
  'mcp.authOauth': 'Entrar (OAuth)',
  'mcp.headerName': 'Nome do cabeçalho',
  'mcp.headerValue': 'Valor',
  'mcp.headerAdd': 'Adicionar um cabeçalho',
  'mcp.headersNote':
    'Os valores são criptografados e guardados neste dispositivo, como suas chaves. Eles são enviados apenas a este servidor.',
  'mcp.oauthNote':
    'Você será levado à página de login do servidor e trazido de volta para cá. O login fica guardado criptografado neste dispositivo.',
  'mcp.connecting': 'Conectando…',
  'mcp.needsAuth': 'É preciso entrar',
  'mcp.notConnected': 'Não conectado',
  'mcp.use': 'Usar o servidor {name}',
  'mcp.reconnect': 'Conectar de novo',
  'mcp.refresh': 'Atualizar ferramentas',
  'mcp.refreshHint':
    'Lê de novo as ferramentas, habilidades e apps do servidor pela mesma conexão: sem novo login, e um chat que está respondendo mantém as ferramentas que tem até terminar. Se o servidor não conseguir listá-las de novo, ele é conectado do zero: as ferramentas somem por um momento, e uma chamada feita nessa hora pode falhar.',
  'mcp.remove': 'Remover',
  'mcp.removeConfirm': 'Remover {name} deste dispositivo, com seus cabeçalhos e seu login?',
  'mcp.signIn': 'Entrar',
  'mcp.signOut': 'Sair',
  'mcp.tools': 'Ferramentas: {count}',
  'mcp.readOnly': 'somente leitura',
  'mcp.toolsNote':
    'Cada ferramenta segue o modo de permissão do chat (agora: {mode}), a menos que você dê a ela uma permissão própria. As chamadas do app dela seguem o mesmo modo. “Sempre perguntar” pergunta toda vez, mesmo no Auto, apps incluídos. Bloqueada: não é oferecida ao assistente, e as chamadas do app dela são recusadas. A mudança vale a partir da próxima mensagem.',
  'mcp.tool.appOnly': 'só para o app',
  'mcp.tool.destructive': 'pode apagar dados',
  'mcp.tool.hasApp': 'tem uma interface',
  'mcp.tool.appOff':
    'A interface dela não é mostrada: os apps estão desativados para este servidor.',
  'mcp.perm.for': 'Permissão para {name}',
  'mcp.perm.mode': 'Conforme o modo',
  'mcp.perm.allow': 'Sempre permitir',
  'mcp.perm.ask': 'Sempre perguntar',
  'mcp.perm.deny': 'Bloquear',
  'mcp.perm.warn':
    'Esta ferramenta pode apagar ou alterar dados no servidor. Com “Sempre permitir” ela roda sem perguntar, em qualquer modo.',
  'mcp.perm.warnConfirm': 'Permitir mesmo assim',
  'mcp.perm.badName':
    'Não dá para guardar uma permissão para o nome desta ferramenta (longo demais ou com caracteres que não podem ser salvos), então ela segue o modo.',
  'mcp.perm.full':
    'Este servidor já tem {max} permissões próprias. Volte uma para “Conforme o modo” primeiro.',
  'mcp.perm.notListed':
    'O servidor não lista mais esta ferramenta. Atualize as ferramentas dele e tente de novo.',
  'mcp.perm.shared':
    'Outra ferramenta deste servidor tem o mesmo nome para o assistente: vale para as duas a mais restrita das duas permissões.',
  'mcp.perm.kept':
    'Ferramentas que o servidor não lista agora e que mantêm uma permissão: {count}. O “Sempre perguntar” e o “Bloquear” delas voltam a valer se ele as listar; um “Sempre permitir” vai embora com a ferramenta.',
  'mcp.perm.forget': 'Esquecer',
  'mcp.perm.custom': 'Personalizado',
  'mcp.perm.forGroup': 'Permissão para cada ferramenta em “{group}”',
  'mcp.perm.forAll': 'Permissão para cada ferramenta do servidor {name}',
  'mcp.perm.warnMany':
    'Ferramentas aqui que podem apagar ou alterar dados no servidor: {count}. Com “Sempre permitir” elas rodam sem perguntar, em qualquer modo.',
  'mcp.perm.batchFull':
    'Um servidor guarda no máximo {max} permissões próprias, e isto daria {count}. Nada foi alterado: escolha para um grupo menor ou volte primeiro algumas ferramentas para “Conforme o modo”.',
  'mcp.perm.batchNotListed':
    'O servidor não lista algumas dessas ferramentas agora. Nada foi alterado: atualize as ferramentas dele e tente de novo.',
  'mcp.perm.batchBadName':
    'Não é possível guardar uma permissão para os nomes de algumas dessas ferramentas. Nada foi alterado.',
  'mcp.groupsNote':
    'Cada ferramenta fica em um só grupo, o primeiro que serve: “Só para o app”, “Alteram ou apagam dados” (com interface ou sem), “Interativas”, “Somente leitura”. Assim, “Sempre permitir” em “Interativas” ou “Somente leitura” nunca cobre uma ferramenta que grava. A permissão de um grupo é posta em cada uma das suas ferramentas; uma ferramenta alterada sozinha deixa o grupo em “Personalizado”, e uma que o servidor adicionar depois começa em “Conforme o modo”.',
  'mcp.group.all': 'Todas as ferramentas',
  'mcp.group.app': 'Só para o app',
  'mcp.group.write': 'Alteram ou apagam dados',
  'mcp.group.interactive': 'Interativas',
  'mcp.group.read': 'Somente leitura',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Ferramentas deste grupo',
  'mcp.group.shown': 'Correspondem: {shown} de {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Encontrar uma ferramenta pelo nome',
  'mcp.filterNote':
    'O filtro só encurta a lista: a permissão de um grupo, e “Todas as ferramentas”, continuam valendo para cada ferramenta do grupo ou do servidor, mostrada ou não.',
  'mcp.now.assistant': 'Agora, para o assistente: {what}',
  'mcp.now.app': 'Agora, para o app dela: {what}',
  'mcp.effect.runs': 'roda sem perguntar',
  'mcp.effect.asks': 'pergunta a você antes',
  'mcp.effect.blocked': 'bloqueada',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Perguntar',
  'mcp.mode.askAll': 'Sempre perguntar',
  'mcp.mode.readOnly': 'Só leitura',
  'mcp.skills': 'Habilidades deste servidor',
  'mcp.skillsFor': 'Habilidades do servidor {name}',
  'mcp.skillsNote':
    'Experimental. As habilidades do servidor são oferecidas ao assistente, e você é perguntado no chat antes que o texto de uma chegue a ele. Ativar reconecta, com o protocolo mais novo (2026-07-28) se o servidor tiver.',
  'mcp.apps': 'Apps deste servidor',
  'mcp.appsFor': 'Apps do servidor {name}',
  'mcp.appsNote':
    'A interface própria de uma ferramenta, mostrada no chat em um quadro isolado em outro site (agent-demo-apps.dudko.workers.dev): ela não pode ler este chat, suas chaves nem seus arquivos. As ferramentas dela seguem a permissão que você escolheu para ferramentas: no Auto rodam sem perguntar, no Perguntar uma mudança espera a sua resposta e no Só leitura é recusada. Uma permissão que você der a uma ferramenta na lista abaixo vale antes do modo. Desativado por padrão.',
  'mcp.questionsNote':
    'Durante uma chamada de ferramenta, um servidor pode pedir que você preencha um formulário. Sua resposta vai só para esse servidor: nunca para o assistente, e não é guardada.',
  'mcp.err.url':
    'Digite um endereço web como https://example.com/mcp, sem nome de usuário nem senha nele.',
  'mcp.err.insecure':
    'Só é possível usar endereços https:// (http:// funciona apenas para localhost).',
  'mcp.err.duplicate': 'Este servidor já está na lista.',
  'mcp.err.header':
    'Cada cabeçalho precisa de um nome e de um valor em uma só linha. Alguns nomes são definidos pelo navegador e não podem ser usados.',
  'mcp.err.limit': 'O aplicativo não guarda mais servidores. Remova um primeiro.',
  'mcp.err.noAnswer':
    'Sem resposta do servidor. Ele está inacessível, ou não permite solicitações de {origin} (as configurações CORS dele precisam permitir este endereço).',
  'mcp.err.corsHeaders':
    'Algumas solicitações ficaram sem resposta. O servidor, ou seu servidor de login, precisa permitir {origin} e os cabeçalhos das solicitações nas configurações CORS.',
  'mcp.err.elsewhere':
    'O servidor apontou o aplicativo para outro endereço ({host}). Isso não é seguido.',
  'mcp.err.unauthorized':
    'O servidor recusou a solicitação ({status}). Confira os cabeçalhos, ou escolha entrar.',
  'mcp.err.status': 'O servidor respondeu com um erro ({status}).',
  'mcp.err.timeout': 'O servidor não respondeu a tempo.',
  'mcp.err.failed': 'Não foi possível conectar: isto não responde como um servidor MCP.',
  'mcp.err.notSaved':
    'O navegador não salvou isto: o armazenamento dele para este site está cheio ou indisponível. Nada foi alterado.',
  'mcp.err.oauth': 'O login não foi concluído. Tente de novo.',
  'pwa.install': 'Instalar o app',
  'pwa.installShort': 'Instalar',
  'pwa.iosHint': 'Para instalar, toque em Compartilhar e depois em "Adicionar à Tela de Início".',
  'pwa.installed': 'O app está instalado neste dispositivo.',
  'pwa.updateReady': 'Uma nova versão do app está pronta.',
  'pwa.reload': 'Recarregar',
  'tabs.wiped': 'Tudo neste dispositivo foi apagado em outra aba do app, então esta aba recomeçou.',
  'tabs.restored':
    'Um backup foi restaurado em outra aba do app, então esta aba recomeçou com ele.',
  'outdated.data':
    'Seus dados continuam aqui, neste dispositivo. Uma versão mais nova do app assumiu os dados, e esta página antiga não consegue lê-los. Recarregue para obter a versão mais nova.',
  'outdated.still':
    'Esta ainda é a versão antiga. Feche as outras abas e janelas do app, confira se você está online e recarregue.',
  'app.crashed': 'Algo deu errado nesta tela.',
  'app.resetChat': 'Redefinir esta conversa',
  'pwa.offline':
    'Você está offline. O app abre sem rede, mas as respostas precisam de conexão com o provedor.',
  'dec.title': 'Decisões',
  'dec.lead':
    'Um modelo pequeno e rápido responde às perguntas fechadas do agente - se uma mensagem precisa de um plano, se o trabalho está pronto - e as deixa para o modelo do chat quando não tem certeza.',
  'dec.off': 'Desligado',
  'dec.sends':
    'Cada pergunta - sua mensagem, o plano, os resultados até agora - vai para {provider} com sua chave.',
  'dec.sendsServer':
    'Cada pergunta vai para seu servidor {provider}, que precisa retornar as probabilidades dos tokens (logprobs); um que não retorna não é usado.',
  'dec.sendsDevice':
    'Respondido neste dispositivo: nada é enviado. Um classificador pequeno - responde só quando tem certeza.',
  'od.consentDecisions':
    '{size} do Hugging Face (huggingface.co), guardados neste navegador neste dispositivo. Funciona aqui: o que ele lê não é enviado a lugar nenhum por isso. Ele responde às perguntas fechadas do agente só quando tem certeza, e deixa o resto para o modelo do chat. O ambiente de execução ({runtime}) vem deste site.',
  'od.deleteAskDecisions':
    'Excluir {model} ({size}) deste dispositivo? As decisões neste dispositivo param até você baixá-lo de novo.',
  'self.chatModel': 'Modelo do chat',
  'self.roleModel': 'Modelo: {role}',
  'self.skill': 'Habilidade: {name}',
  'self.connectMcp': 'Conectar um servidor MCP',
  'self.connectMcpText':
    'Adiciona um servidor pelo endereço. A chave ou o login você mesmo digita, no app.',
  'self.connectMcpNote':
    'Conecte apenas um servidor em que você confia: o que ele responde chega ao modelo.',
  'self.serverOff': 'Desativar um servidor MCP',
  'self.serverOffText':
    'O servidor continua na lista; o assistente deixa de receber as ferramentas dele.',
  'self.server': 'Servidor',
  'self.connectProvider': 'Abrir o formulário para conectar um provedor',
  'self.connectProviderText': 'Você mesmo digita a chave ali; o assistente nunca a vê.',
  'self.provider': 'Provedor',
  'self.openSettings': 'Abrir uma página das Configurações',
  'self.openSettingsText': 'Mostra a página; sozinha não muda nada.',
  'self.page': 'Página',
  'self.toolsWhere':
    'Você vê cada mudança antes de ela ser feita. Configure na aba “Servidores MCP”, em “Configurações do app”.',
}

export default ptBR
