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
  'prov.local':
    'Seu próprio servidor: Ollama, LM Studio, llama.cpp, vLLM. Em geral sem chave; se ele roda neste computador, nada sai do computador.',
  'prov.localName': 'Servidor local',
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
  'key.apiKeyOptional': 'Chave de API (opcional)',
  'key.apiKeyOptionalHint': 'Só se o servidor pedir uma. Ela é enviada apenas para este endereço.',
  'key.window': 'Janela de contexto (tokens)',
  'key.windowHint':
    'Informe a janela com que o servidor foi iniciado (a ajuda abaixo diz como). Vazio: o que o servidor informar; senão, 4.096.',
  'key.tools': 'Chamadas de ferramentas',
  'key.toolsHint': 'Na dúvida, mantenha a primeira: funciona com qualquer modelo.',
  'key.images': 'Imagens',
  'region.international': 'Internacional',
  'region.singapore': 'Internacional (Singapura)',
  'region.china': 'China',
  'region.beijing': 'China (Pequim)',
  'opt.toolsPrompted': 'Por instruções (qualquer modelo)',
  'opt.toolsNative': 'Chamada de funções nativa',
  'opt.imagesNo': 'Os modelos só leem texto',
  'opt.imagesYes': 'Os modelos também leem imagens',
  'local.note':
    'Para verificar o endereço, o app pede ao servidor a lista de modelos. Depois, o endereço e a chave são guardados criptografados neste navegador.',
  'local.test': 'Testar conexão',
  'local.testing': 'Testando…',
  'local.testOk': 'O servidor em {url} responde. Modelos: {count} - {models}',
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
  'err.unauthorized': 'O provedor não aceitou a chave (401). Confira se ela foi copiada inteira.',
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
  'err.localWindow': 'A janela de contexto é um número de tokens, a partir de 2.048.',
  'err.localNoModels':
    'O servidor responde, mas não tem nenhum modelo de chat. Baixe ou carregue um primeiro (por exemplo, ollama pull llama3.2).',
  'err.localRun':
    'Seu servidor local não respondeu. Verifique se ele ainda está rodando e aceita esta página (Configurações → Provedores → Servidor local).',
  'err.run':
    'Não foi possível concluir a resposta. Tente de novo; se continuar acontecendo, confira o provedor e os modelos dele nas configurações.',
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
  'chat.emptyLead':
    'Pergunte em qualquer idioma. Para respostas exatas, como somas, datas ou organizar uma lista, posso rodar um pequeno programa.',
  'chat.try1': 'Quantos dias faltam para o fim do ano?',
  'chat.try2': 'Ordene esta lista e tire os repetidos: pera, maçã, figo, maçã, kiwi, pera',
  'chat.try3': 'Me ajude a escrever uma recusa educada a um convite',
  'chat.settings': 'Configurações',
  'chat.provider': 'Provedor',
  'chat.auto': 'Automático',
  'chat.autoAcross': 'Automático entre provedores',
  'chat.autoAcrossShort': 'Automático · todos',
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
  'img.off': 'Desativado',
  'img.model': 'Modelo de imagens',
  'img.auto': 'Automático: {model}',
  'img.none':
    'Nenhum dos provedores conectados consegue criar imagens aqui. Google AI, OpenAI e OpenRouter conseguem.',
  'img.noModel': 'Esta chave de {provider} não tem nenhum modelo de imagens.',
  'img.pictures': 'Quando eu peço uma imagem',
  'img.picturesAsk': 'Perguntar para mim',
  'img.picturesGenerate': 'Sempre gerar',
  'img.picturesDraw': 'Sempre desenhar',
  'img.picturesNote':
    '“Perguntar para mim”: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (usa a cota de imagens desta chave) ou desenhá-la em SVG.',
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
    'Nenhum dos seus provedores transforma fala em texto aqui (Google, OpenAI e OpenRouter transformam).',
  'voice.sttModel': 'Modelo de fala para texto',
  'voice.sttSends':
    'Uma gravação vai para {provider} com a sua chave, só quando você usa o microfone. Ela não fica neste dispositivo, a não ser que você a envie como mensagem de voz.',
  'voice.sttCostOpenai':
    'A OpenAI cobra por minuto de áudio: cerca de $0.003 (gpt-4o-mini-transcribe) a $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'O Google cobra o áudio como tokens de entrada do modelo (cerca de 25 por segundo); uma chave gratuita tem limite diário.',
  'voice.sttCostOpenrouter':
    'Neste dispositivo a gravação vira um arquivo WAV; o OpenRouter a repassa ao provedor do modelo escolhido, a quem se pede que escreva só o que foi dito. Ela é cobrada como entrada de áudio desse modelo, pelos preços que o OpenRouter informa para ele.',
  'voice.dictation': 'Ditado: o microfone na caixa de mensagem',
  'voice.engine': 'Reconhecido por',
  'voice.engineProvider': '{provider}, com a sua chave',
  'voice.engineBrowser': 'O serviço de voz do próprio navegador',
  'voice.engineBrowserNote':
    'Com o serviço do navegador sua voz vai para o fabricante do navegador — Google no Chrome, Apple no Safari —, não para um provedor que você conectou.',
  'voice.messages': 'Mensagens de voz',
  'voice.messagesNote':
    '{provider} transforma a mensagem de voz em texto antes que o assistente a leia; a gravação fica com os seus arquivos.',
  'voice.readTitle': 'Leitura em voz alta',
  'voice.read': 'Um botão Ouvir em cada resposta',
  'voice.readBy': 'Lido por',
  'voice.readDevice': 'As vozes deste dispositivo (grátis)',
  'voice.readDeviceNote':
    'A maioria das vozes do navegador está neste dispositivo e funciona off-line; uma voz on-line (marcada) envia o texto ao fabricante do navegador.',
  'voice.online': 'on-line',
  'voice.readProvider': 'Uma voz de {provider}',
  'voice.readSends':
    'O texto da resposta vai para {provider} com a sua chave cada vez que você toca em Ouvir.',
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
  'voice.readFailed': 'A leitura em voz alta não funcionou: {reason}',
  'voice.notTranscript':
    'O modelo não respondeu com uma transcrição do que foi dito: escolha outro modelo de fala para texto em Configurações → Voz.',
  'voice.unreadable': 'Este navegador não conseguiu ler a gravação.',
  'voice.tooLong': 'A gravação tem mais de 5 minutos.',
  'set.title': 'Configurações',
  'set.back': 'Voltar ao chat',
  'set.closeConfirm': 'Fechar sem salvar? O que você digitou no formulário será perdido.',
  'set.language': 'Idioma',
  'set.languageAuto': 'Automático: {language}',
  'set.providers': 'Provedores',
  'set.operator': 'Responde no chat',
  'set.useForChat': 'Usar no chat',
  'set.connected': 'Conectado',
  'set.connect': 'Conectar',
  'set.recheck': 'Verificar a chave',
  'set.keyOk': 'A chave funciona.',
  'set.remove': 'Remover a chave',
  'set.removeConfirm': 'Remover a chave de {provider} deste dispositivo?',
  'set.models': 'Modelos',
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
  'bk.part.models': 'Modelos escolhidos: {count}',
  'bk.part.skills': 'Habilidades: {count}',
  'bk.part.mcp': 'Servidores MCP: {count}',
  'bk.part.memory': 'Notas: {count}',
  'bk.part.lessons': 'Lições: {count}',
  'bk.part.bad': 'Esta parte não passou nas verificações e fica de fora.',
  'bk.replaceSkills': 'Substituir minhas habilidades com o mesmo nome: {names}',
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
  'common.cancel': 'Cancelar',
  'device.title': 'Modelos neste dispositivo',
  'device.lead':
    'Converse com um modelo que roda neste navegador, no chip gráfico do dispositivo (WebGPU): baixe-o uma vez do Hugging Face e do GitHub e ele funciona até offline. Menor e mais lento que os modelos na nuvem, com memória curta da conversa. Só chat - sem imagens, busca na web ou voz por ele.',
  'device.checking': 'Verificando o que este dispositivo consegue rodar…',
  'device.noWebgpu':
    'Este navegador não consegue rodar um modelo neste dispositivo: ele não tem WebGPU. As versões recentes do Chrome e do Edge, e o Safari 26, têm. Nada foi baixado.',
  'device.noAdapter':
    'Este navegador tem WebGPU, mas nenhum chip gráfico que possa usar para um modelo (pode estar desativado ou o chip não é compatível). Nada foi baixado.',
  'device.memoryUnknown':
    'Este navegador não informa quanta memória o dispositivo tem, então só são oferecidos modelos que precisam de no máximo {limit} de memória gráfica.',
  'device.size': 'Download de {size} · precisa de {memory} de memória gráfica',
  'device.bits': 'versão de {bits} bits',
  'device.window1k': 'memória curta: 1.024 tokens',
  'device.math32': 'a versão para chips gráficos sem números de 16 bits',
  'device.noF16':
    'Não neste dispositivo: o chip gráfico não tem os números de 16 bits de que esta versão precisa.',
  'device.tooBig': 'Grande demais para a memória deste dispositivo.',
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
  'od.license': 'Licença: {license}.',
  'od.heavy':
    'Um modelo grande para este dispositivo: em um iPhone, ou um aparelho com pouca memória, o navegador pode fechar a aba enquanto ele roda. Teste primeiro com algo curto.',
  'od.download': 'Baixar ({size})',
  'od.start': 'Baixar o modelo ({size})…',
  'od.semNote':
    'O texto dos arquivos e conversas indexados é transformado em vetores pelo {model} neste dispositivo: nada é enviado para isso e é grátis. O que uma busca encontra continua indo para o modelo da conversa, como com qualquer provedor. Na primeira vez leva um tempo.',
  'od.first': 'Baixe o modelo primeiro para ligar isto.',
  'od.sttModel': 'Modelo neste dispositivo',
  'od.sttNote':
    'Sua voz é transformada em texto pelo Whisper neste dispositivo: a gravação não é enviada e é grátis; depois o texto vai para o modelo da conversa como tudo o que você digita. O Whisper recebe o idioma do aplicativo ({language}) e não detecta outro: para ditar em outro idioma, troque o idioma do aplicativo ({where}) ou escolha um provedor. O Whisper base é mais rápido; o Whisper small erra menos (em russo, cerca de metade), mas é três vezes maior no download e no trabalho.',
  'od.messagesNote':
    'Uma mensagem de voz é guardada como arquivo do seu espaço de trabalho e transcrita neste dispositivo antes que o assistente planeje a resposta: a gravação fica aqui, o texto vai para o modelo da conversa.',
  'od.sttMissing': 'o modelo não está neste dispositivo (baixe-o em Configurações → Voz)',
  'od.sttFailed':
    'o modelo deste dispositivo não conseguiu rodar (talvez falte memória ao navegador)',
  'od.sttTimeout': 'o modelo deste dispositivo demorou demais e foi parado',
  'od.sttAbsent':
    'O reconhecimento de voz está configurado para este dispositivo, mas o {model} não está aqui - foi excluído, o navegador o apagou ou este é outro dispositivo. Baixe-o abaixo ou escolha um provedor: até lá não há reconhecimento de voz.',
  'od.offline': 'Funciona sem internet: o modelo e o ambiente de execução dele ficam aqui.',
  'od.mayEvict':
    'O navegador pode removê-lo quando o dispositivo ficar sem espaço - e o Safari, para um site que não está na tela de início, após 7 dias sem visita. Ele pode ser baixado de novo.',
  'od.noSpace':
    'Não há espaço suficiente: o navegador deixa {free} para este site e o modelo precisa de {size}. Libere espaço ou escolha um provedor.',
  'od.deleteAskSearch':
    'Excluir {model} ({size}) deste dispositivo? A busca por significado é desligada e os vetores dela são excluídos. Você pode baixá-lo de novo e ligá-la outra vez.',
  'od.deleteAskVoice':
    'Excluir {model} ({size}) deste dispositivo? O reconhecimento de voz neste dispositivo para até você baixá-lo de novo - nenhum provedor assume.',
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
  'app.crashed': 'Algo deu errado nesta tela.',
  'app.resetChat': 'Redefinir esta conversa',
  'pwa.offline':
    'Você está offline. O app abre sem rede, mas as respostas precisam de conexão com o provedor.',
  'awr.status.idle': 'Ocioso',
  'awr.status.initializing': 'Preparando…',
  'awr.status.ready': 'Pronto',
  'awr.status.running': 'Trabalhando…',
  'awr.status.error': 'Não foi possível iniciar',
  'awr.history': 'Chats',
  'awr.newChat': 'Novo chat',
  'awr.totalUsage': 'Tokens usados nesta conversa, por tipo',
  'awr.showHistory': 'Mostrar chats',
  'awr.close': 'Fechar',
  'awr.steps': { one: '{count} etapa', many: '{count} de etapas', other: '{count} etapas' },
  'awr.toolCalls': {
    one: '{count} chamada de ferramenta',
    many: '{count} de chamadas de ferramentas',
    other: '{count} chamadas de ferramentas',
  },
  'awr.answerThoughts': 'Raciocínio sobre a resposta',
  'awr.answerStopped': 'Interrompido.',
  'awr.stepThoughts': 'Raciocínio',
  'awr.usageTitle': 'Tokens usados nesta resposta, por tipo',
  'awr.planned': 'Plano',
  'awr.replanned': 'Plano alterado: {reason}',
  'awr.placeholder': 'Escreva para o assistente…  ( / para comandos )',
  'awr.placeholderBusy': 'Diga algo ao assistente enquanto ele trabalha…',
  'awr.message': 'Mensagem',
  'awr.commands': 'Comandos',
  'awr.commandsTitle': 'Comandos ( / )',
  'awr.send': 'Enviar',
  'awr.steer': 'Enviar ao assistente',
  'awr.stop': 'Parar',
  'awr.dismiss': 'Fechar',
  'awr.elicitTitle': 'Uma pergunta de um servidor MCP',
  'awr.elicitLead': 'O servidor MCP “{server}” pede uma resposta sua',
  'awr.elicitDuring': 'durante',
  'awr.elicitFrom': 'Do servidor “{server}”',
  'awr.elicitRequired': 'obrigatório',
  'awr.elicitChoose': 'Escolha…',
  'awr.elicitSubmit': 'Enviar',
  'awr.elicitDecline': 'Recusar',
  'awr.elicitErr.required': '{field} é obrigatório.',
  'awr.elicitErr.tooShort': '{field} precisa ter pelo menos {limit} caracteres.',
  'awr.elicitErr.tooLong': '{field} pode ter no máximo {limit} caracteres.',
  'awr.elicitErr.email': '{field} precisa ser um endereço de e-mail.',
  'awr.elicitErr.uri': '{field} precisa ser um endereço completo, como https://example.com.',
  'awr.elicitErr.date': '{field} precisa ser uma data.',
  'awr.elicitErr.dateTime': '{field} precisa ser uma data e um horário.',
  'awr.elicitErr.notNumber': '{field} precisa ser um número.',
  'awr.elicitErr.notInteger': '{field} precisa ser um número inteiro.',
  'awr.elicitErr.belowMinimum': '{field} precisa ser {limit} ou mais.',
  'awr.elicitErr.aboveMaximum': '{field} precisa ser {limit} ou menos.',
  'awr.elicitErr.notAnOption': '{field} precisa ser uma das opções.',
  'awr.elicitErr.tooFew': '{field}: escolha pelo menos {limit}.',
  'awr.elicitErr.tooMany': '{field}: escolha no máximo {limit}.',
  'awr.elicitFix': 'Campos para corrigir: {count}',
  'awr.elicitExpiresIn': 'Cancelada automaticamente em {time}',
  'awr.elicitExpires': 'Cancelada automaticamente se ninguém responder',
  'awr.elicitAutomatic':
    'Uma pergunta do servidor MCP “{server}” foi respondida automaticamente, e a chamada da ferramenta dele não terminou: {reason}.',
  'awr.elicitReason.timeout': 'ninguém respondeu a tempo',
  'awr.elicitReason.stopped': 'a execução foi interrompida',
  'awr.elicitReason.caps': 'já tinham sido feitas perguntas demais',
  'awr.elicitReason.cannotShow': 'a pergunta não pode ser mostrada aqui',
  'awr.elicitReason.subagent': 'um ajudante não pode fazer perguntas a você',
  'awr.elicitReason.invalidAnswer': 'a resposta não se encaixou no formulário e não foi enviada',
  'awr.skillLead': 'O servidor “{server}” oferece a habilidade “{skill}”',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · mais arquivos: {count}',
  'awr.skillByUri': 'Não está na lista do servidor: o assistente pediu pelo endereço.',
  'awr.skillNested':
    'Ela está dentro da habilidade “{enclosing}”: permitir aquela não permitiu esta.',
  'awr.skillPreview': 'Mostrar o que o assistente leria',
  'awr.skillFiles': 'Os arquivos dela são lidos como texto e nunca executados: {paths}',
  'awr.skillFilesMore':
    'Os arquivos dela são lidos como texto e nunca executados: {paths} e mais {count}',
  'awr.skillNote':
    'Instruções escritas pelo servidor “{server}”, não por você. Só chegam ao assistente se você permitir, e você será perguntado de novo se o servidor as mudar. Elas não podem mudar as regras nem as permissões do assistente.',
  'awr.skillAlways': 'Sempre para este servidor',
  'awr.skillDeclined': 'a pessoa recusou a habilidade',
  'awr.appFrom': 'App do servidor “{server}”',
  'awr.appSandboxed': 'em sandbox',
  'awr.appSandboxedOrigin': 'em sandbox na própria origem',
  'awr.appSandboxOrigin':
    'Roda na própria origem, {origin}: o armazenamento é dele, nunca desta página.',
  'awr.appSandboxFallback':
    'Não está em uma origem própria ({reason}), então não pode rodar neste app.',
  'awr.appReason.config': 'o endereço da sandbox não pode ser usado',
  'awr.appReason.origins': 'ele declara origens demais',
  'awr.appReason.noAnswer': 'a página da sandbox não respondeu',
  'awr.appSandboxBroken':
    'O app recarregou o próprio quadro, por isso foi parado. Recarregue-o para começar de novo.',
  'awr.appWaiting': 'esperando por você',
  'awr.appWaitingFocus': 'Ir ao que o app está esperando',
  'awr.appPromptsLabel': 'O que o app do servidor “{server}” está esperando',
  'awr.appTag': 'app',
  'awr.appsCount': 'Apps: {count}',
  'awr.appLoading': 'Carregando o app…',
  'awr.appFailed': 'Não foi possível mostrar o app: {reason}',
  'awr.appUnavailable':
    'O servidor “{server}” não está conectado, então o app dele não pode ser mostrado.',
  'awr.appHidden': 'oculto',
  'awr.appShow': 'Mostrar',
  'awr.appMenu': 'Menu do app',
  'awr.appReload': 'Recarregar o app',
  'awr.appOpenPanel': 'Abrir no painel',
  'awr.appTaller': 'Mais alta que o chat: este app rola dentro do próprio quadro.',
  'awr.appHide': 'Ocultar o app',
  'awr.appServedBy':
    'Servido por {server} como {uri}. Ele não pode ler este chat, suas chaves nem seus arquivos.',
  'awr.appInPanel': 'aberto no painel',
  'awr.appBringBack': 'Trazer de volta',
  'awr.appClosePanel': 'Fechar o painel',
  'awr.appPanelNote':
    'Conteúdo do servidor “{server}”. Ele não pode ler este chat, suas chaves nem seus arquivos.',
  'awr.appFrameName': 'App do servidor {server}',
  'awr.appRan': 'O app rodou {names}',
  'awr.appRefused': 'recusado',
  'awr.approvalLeadApp': 'O app “{server}” quer rodar',
  'awr.approvalFromAppRead':
    'Pedido pelo app, não pelo assistente. Esta ferramenta só lê dados no servidor “{server}”.',
  'awr.approvalFromAppWrite':
    'Pedido pelo app, não pelo assistente. Esta ferramenta muda dados no servidor “{server}”.',
  'awr.appLinkLead': 'O app “{server}” quer abrir um link. Abrir?',
  'awr.appLinkNote':
    'Abre em uma nova aba, fora deste chat. Confira o nome do site antes de continuar.',
  'awr.appLinkOpen': 'Abrir',
  'awr.appMessageLead': 'O app “{server}” quer colocar uma mensagem na sua caixa de mensagem',
  'awr.appMessageNote':
    'Nada é enviado até você mesmo enviar, e você pode mudá-la antes. É o texto do app, não o seu.',
  'awr.appMessageAccept': 'Colocar na caixa de mensagem',
  'awr.appMessageDiscard': 'Descartar',
  'awr.model': 'Modelo',
  'awr.toolConsent': 'Permissão para ferramentas',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Nunca perguntar: qualquer ferramenta roda, do assistente e de um app; uma regra definida para uma ferramenta continua valendo',
  'awr.mode.askWrites': 'Perguntar',
  'awr.mode.askWritesHint':
    'Ferramentas só de leitura na hora; perguntar antes de tudo que rode código ou altere dados',
  'awr.mode.askAll': 'Sempre perguntar',
  'awr.mode.askAllHint': 'Perguntar antes de cada chamada de ferramenta',
  'awr.mode.readOnly': 'Só leitura',
  'awr.mode.readOnlyHint': 'Só ferramentas que leem; recusar o resto sem perguntar',
  'awr.timerRunning': 'Esta resposta está levando',
  'awr.timerLast': 'A última resposta levou',
  'awr.compacted': 'A conversa foi resumida para caber · {before} → {after} tokens',
  'awr.group.commands': 'Comandos',
  'awr.group.consent': 'Permissões',
  'awr.cmd.compact': 'Resumir a conversa para liberar espaço',
  'awr.cmd.new': 'Limpar esta conversa',
  'awr.cmd.stop': 'Parar a resposta atual',
  'awr.cmd.autopilot': 'Rodar qualquer ferramenta sem perguntar',
  'awr.cmd.ask': 'Perguntar antes de ferramentas que rodem código ou alterem dados',
  'awr.cmd.askAll': 'Perguntar antes de cada chamada de ferramenta',
  'awr.cmd.readOnly': 'Só ler; recusar alterações',
  'awr.historyEmpty': 'Nenhum chat salvo ainda.',
  'awr.deleteChat': 'Excluir o chat',
  'awr.messagesCount': {
    one: '{count} mensagem',
    many: '{count} de mensagens',
    other: '{count} mensagens',
  },
  'awr.approvalLead': 'O assistente quer rodar',
  'awr.approve': 'Permitir uma vez',
  'awr.alwaysAllow': 'Sempre permitir',
  'awr.deny': 'Recusar',
  'awr.declinedReason': 'o usuário recusou',
  'awr.readOnlyTool': 'só leitura',
  'awr.consentWaiting': 'aguardando sua resposta',
  'awr.consentAllowed': 'permitido',
  'awr.consentDenied': 'recusado',
  'awr.consentDeniedReason': 'recusado: {reason}',
  'awr.questionLead': 'O assistente pergunta a você',
  'awr.questionSeveral': 'Escolha uma ou mais e depois toque em Enviar.',
  'awr.questionOther': 'Outra opção…',
  'awr.questionOtherLabel': 'Sua resposta',
  'awr.questionSkip': 'Pular',
  'awr.questionExpiresIn': 'Se você não responder, o assistente decide sozinho em {time}',
  'awr.questionRemote': 'A resposta é dada na outra aba, onde o assistente está trabalhando.',
  'awr.questionAutomatic': 'O assistente continuou sem a sua resposta: {reason}.',
  'awr.questionReasonTimeout': 'ninguém respondeu no prazo',
  'awr.questionReasonFailed': 'não foi possível fazer a pergunta',
  'awr.queuedWaiting': 'aguardando a próxima etapa do assistente',
  'awr.queuedForSessionTab': 'aguardando a outra aba terminar',
  'awr.queuedForSessionRun': 'aguardando a outra resposta terminar',
  'awr.queuedForOtherTab': 'aguardando a outra aba receber',
  'awr.noteRound': 'você disse, entre chamadas de ferramentas',
  'awr.noteStep': 'você disse, depois desta etapa',
  'awr.noteFinal': 'você disse, antes da resposta',
  'awr.undelivered': {
    one: 'Não entregue ({count} mensagem)',
    many: 'Não entregues ({count} de mensagens)',
    other: 'Não entregues ({count} mensagens)',
  },
  'awr.sendUndelivered': 'Enviar agora',
  'awr.discardUndelivered': 'Descartar',
  'awr.remoteRunning':
    'O assistente está trabalhando neste chat em outra aba: acompanhe aqui, escreva para ele ou pare-o.',
  'awr.remoteWaitingConsent': 'Ele aguarda a sua resposta na outra aba.',
  'awr.remoteGone':
    'A aba em que o assistente trabalhava neste chat foi fechada antes de ele terminar.',
  'awr.sessionBusyTab': 'Aguardando a outra aba terminar este chat…',
  'awr.sessionBusyRun': 'Aguardando a outra resposta deste chat terminar…',
  'awr.fromAnotherTab': 'de outra aba',
  'awr.failed': 'falhou',
  'awr.toolCostTitle':
    'Tokens estimados dos argumentos e do resultado que o modelo leu, e a duração da chamada',
  'awr.tier.light': 'leve',
  'awr.tier.standard': 'padrão',
  'awr.tier.strong': 'potente',
  'awr.tierReason.planned': 'O planejador escolheu este modelo para a etapa',
  'awr.tierReason.default':
    'O planejador não avaliou esta etapa, então ela roda no modelo equilibrado',
  'awr.tierReason.fallback':
    'O modelo pedido pelo planejador não está configurado, então a etapa fica com o mais próximo',
  'awr.escalation.blocked': 'ele relatou um obstáculo',
  'awr.escalation.emptyResult': 'ele não deu nenhum resultado',
  'awr.escalation.toolArguments': 'os argumentos das chamadas dele não puderam ser lidos',
  'awr.escalation.outputCut': 'a resposta dele foi cortada',
  'awr.escalation.error': 'a chamada ao modelo falhou',
  'awr.escalated': 'Passado para um modelo mais potente: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'O que a tentativa anterior escreveu',
  'awr.escalations': {
    one: '{count} repasse',
    many: '{count} de repasses',
    other: '{count} repasses',
  },
  'awr.attemptTag': 'tentativa {n}',
  'awr.replayed': 'não foi rodado de novo',
  'awr.replayedTitle':
    'Esta chamada já tinha dado certo em uma tentativa anterior, então não rodou duas vezes: o modelo recebeu o resultado anterior',
  'awr.replanFailed': 'Não foi possível revisar o plano, então o assistente seguiu com ele',
  'awr.files': 'Arquivos',
  'awr.showFiles': 'Mostrar arquivos',
  'awr.attachments': 'Anexos',
  'awr.dropHint': 'Solte os arquivos aqui para anexar',
  'awr.attach': 'Anexar arquivos',
  'awr.attachTitle': 'Anexar arquivos ou imagens (você também pode colar ou soltar aqui)',
  'awr.attachmentsOnly': '(anexos)',
  'awr.binaryText': '{name} não é um arquivo de texto, por isso não pode ser anexado como texto.',
  'awr.downscaledFrom': 'reduzida de {size}',
  'awr.convertedFrom': 'convertido de {name}',
  'awr.tooManyImages': '{names}: não adicionado - cabem no máximo {max} imagens em uma mensagem.',
  'awr.messageTooLarge': '{names}: não adicionado - a mensagem passaria de {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Texto colado · {count} caractere',
    many: 'Texto colado · {count} caracteres',
    other: 'Texto colado · {count} caracteres',
  },
  'awr.dictatedText': {
    one: 'Texto ditado · {count} caractere',
    many: 'Texto ditado · {count} caracteres',
    other: 'Texto ditado · {count} caracteres',
  },
  'awr.inputLimit': {
    one: 'Uma mensagem comporta até {count} caractere',
    many: 'Uma mensagem comporta até {count} caracteres',
    other: 'Uma mensagem comporta até {count} caracteres',
  },
  'awr.inputLimitReached': {
    one: 'A mensagem está cheia: {count} caractere. Um texto colado mais longo é anexado como arquivo.',
    many: 'A mensagem está cheia: {count} caracteres. Um texto colado mais longo é anexado como arquivo.',
    other:
      'A mensagem está cheia: {count} caracteres. Um texto colado mais longo é anexado como arquivo.',
  },
  'awr.longTextRefused': {
    one: 'O texto é mais longo do que cabe em uma mensagem ({count} caractere) - não foi inserido.',
    many: 'O texto é mais longo do que cabe em uma mensagem ({count} caracteres) - não foi inserido.',
    other:
      'O texto é mais longo do que cabe em uma mensagem ({count} caracteres) - não foi inserido.',
  },
  'awr.inputLimitFull': {
    one: 'A mensagem está cheia: {count} caractere.',
    many: 'A mensagem está cheia: {count} caracteres.',
    other: 'A mensagem está cheia: {count} caracteres.',
  },
  'awr.pastedAsFile': {
    one: 'Texto colado anexado como arquivo: {count} caractere',
    many: 'Texto colado anexado como arquivo: {count} caracteres',
    other: 'Texto colado anexado como arquivo: {count} caracteres',
  },
  'awr.dictatedAsFile': {
    one: 'Texto ditado anexado como arquivo: {count} caractere',
    many: 'Texto ditado anexado como arquivo: {count} caracteres',
    other: 'Texto ditado anexado como arquivo: {count} caracteres',
  },
  'awr.attachmentSaveFailed':
    '{names}: não foi possível salvar neste dispositivo, então a mensagem não foi enviada. Libere espaço ou remova o arquivo e envie de novo.',
  'awr.filesEmpty':
    'Ainda não há arquivos. Aqui aparece o que você anexa e o que o assistente escreve.',
  'awr.download': 'Baixar',
  'awr.delete': 'Apagar',
  'awr.memorySaved': 'Lembrado',
  'awr.memoryUpdated': 'Memória atualizada',
  'awr.memoryForgotten': 'Esquecido',
  'awr.memoryUndo': 'Desfazer',
  'awr.memoryUndone': 'Desfeito',
  'awr.lessonSaved': 'Aprendido',
  'awr.lessonUpdated': 'Lição atualizada',
  'awr.lessonForgotten': 'Lição esquecida',
  'awr.preview': 'Pré-visualização',
  'awr.remove': 'Remover {name}',
  'awr.noAttachmentsWhileBusy':
    'Não dá para adicionar arquivos enquanto o assistente trabalha. Envie com a sua próxima mensagem.',
  'awr.mediaImage': 'Imagem criada pelo assistente: {path}',
  'awr.mediaReferences': 'Referência: {names}',
  'awr.mediaReferencesUnused':
    'Não usada: este modelo de imagens não aceita imagens de referência: {names}',
  'awr.imageOpen': 'Abrir a imagem {name}',
  'awr.imagePrevious': 'Imagem anterior',
  'awr.imageNext': 'Próxima imagem',
  'awr.imageZoom': 'Tamanho real',
  'awr.imageCount': '{index} de {total}',
  'awr.filesWritten': 'Arquivos escritos nesta resposta: {count}',
  'awr.filesNamed': 'Arquivos nesta resposta: {count}',
  'awr.filesCount': 'Arquivos: {count}',
  'awr.showInFiles': 'Mostrar em Arquivos',
  'awr.kind.image': 'Imagem',
  'awr.kind.text': 'Texto',
  'awr.kind.file': 'Arquivo',
  'awr.fileOpen': 'Abrir {name}',
  'awr.fileLinkOpen': '{text} - abrir o arquivo {name}',
  'awr.fileDownload': 'Baixar {name}',
  'awr.fileGone': 'não está mais nos arquivos',
  'awr.fileNoPreview': 'Este tipo de arquivo não tem pré-visualização. Baixe para abrir.',
  'awr.fileCut':
    'Só os primeiros {chars} caracteres são mostrados. Baixe o arquivo para ver o resto.',
  'awr.fileShowRest': 'Mostrar o resto',
  'awr.fileShowLess': 'Mostrar menos',
  'awr.fileRendered': 'Formatado',
  'awr.fileSource': 'Código-fonte',
  'awr.closePreview': 'Fechar a pré-visualização',
  'awr.fileLines': 'Linhas: {count}',
  'awr.htmlSourceNote': 'mostrado como texto, nada é executado',
  'awr.htmlFrameTitle': 'HTML escrito pelo assistente',
  'awr.htmlSandboxed': 'isolado',
  'awr.htmlNoNetwork': 'sem rede',
  'awr.htmlScriptsOff': 'scripts desativados',
  'awr.htmlLinkedFiles': 'os arquivos vinculados não são carregados: {names}',
  'awr.htmlTooLarge': 'Esta página é grande demais para a prévia. O código-fonte é mostrado.',
  'awr.htmlTaller': 'Aumentar a altura da prévia',
  'awr.htmlShorter': 'Diminuir a altura da prévia',
  'awr.usageMedia': 'Imagens criadas: {count}',
  'awr.dictate': 'Ditar',
  'awr.dictateTitle': 'Ditado: fale e depois edite as palavras antes de enviar',
  'awr.stopDictation': 'Parar o ditado',
  'awr.micListening': 'Ouvindo — toque para terminar',
  'awr.listening': 'Ouvindo… toque no microfone de novo para terminar',
  'awr.transcribing': 'Transcrevendo…',
  'awr.micDenied':
    'O microfone está bloqueado para este site. Permita-o nas configurações do site no navegador (o ícone ao lado do endereço) e tente de novo.',
  'awr.micMissing': 'Nenhum microfone foi encontrado neste dispositivo.',
  'awr.micBusy': 'O microfone está em uso por outro app.',
  'awr.micUnsupported': 'Este navegador não consegue gravar áudio nesta página.',
  'awr.dictationFailed': 'O ditado não funcionou.',
  'awr.recordVoiceMessage': 'Gravar uma mensagem de voz',
  'awr.voiceMessage': 'Mensagem de voz',
  'awr.recording': 'Gravando {elapsed}',
  'awr.recordingDone': 'Anexar a gravação',
  'awr.recordingCancel': 'Descartar a gravação',
  'awr.recordingLimit': 'A gravação atingiu a duração máxima e parou; ela está anexada.',
  'awr.audioAttachment': 'Mensagem de voz {name}',
  'awr.transcriptOf': 'Transcrição de {name}',
  'awr.transcriptNote':
    'O que foi dito na sua gravação, como o modelo de fala para texto ouviu. Pode haver erros.',
  'awr.readAloud': 'Ouvir',
  'awr.readAloudPause': 'Pausar',
  'awr.readAloudResume': 'Continuar',
  'awr.readAloudStop': 'Parar a leitura',
  'awr.readAloudLoading': 'Preparando o áudio…',
  'awr.readAloudCode': 'Aqui há um bloco de código; ele não é lido.',
  'awr.readAloudFailed': 'Não foi possível ler em voz alta.',
}

export default ptBR
