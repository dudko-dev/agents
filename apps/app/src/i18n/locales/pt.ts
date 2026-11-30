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
  'prov.local':
    'O seu próprio servidor: Ollama, LM Studio, llama.cpp, vLLM. Em geral sem chave; se correr neste computador, nada sai do computador.',
  'prov.localName': 'Servidor local',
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
  'key.apiKeyOptional': 'Chave de API (opcional)',
  'key.apiKeyOptionalHint': 'Só se o servidor pedir uma. É enviada apenas para este endereço.',
  'key.window': 'Janela de contexto (tokens)',
  'key.windowHint':
    'Indique a janela com que o servidor foi iniciado (a ajuda abaixo diz como). Vazio: o que o servidor indicar, senão 4096.',
  'key.tools': 'Chamadas de ferramentas',
  'key.toolsHint': 'Em caso de dúvida, mantenha a primeira: funciona com qualquer modelo.',
  'key.images': 'Imagens',
  'region.international': 'Internacional',
  'region.singapore': 'Internacional (Singapura)',
  'region.china': 'China',
  'region.beijing': 'China (Pequim)',
  'opt.toolsPrompted': 'Através de instruções (qualquer modelo)',
  'opt.toolsNative': 'Chamada de funções nativa',
  'opt.imagesNo': 'Os modelos só leem texto',
  'opt.imagesYes': 'Os modelos também leem imagens',
  'local.note':
    'Para verificar o endereço, a aplicação pede ao servidor a sua lista de modelos. Depois, o endereço e a chave são guardados cifrados neste navegador.',
  'local.test': 'Testar a ligação',
  'local.testing': 'A testar…',
  'local.testOk': 'O servidor em {url} responde. Modelos: {count} - {models}',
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
  'err.unauthorized': 'O fornecedor não aceitou a chave (401). Confirme que a copiou por inteiro.',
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
  'err.localWindow': 'A janela de contexto é um número de tokens, a partir de 2048.',
  'err.localNoModels':
    'O servidor responde, mas não tem nenhum modelo de conversa. Transfira ou carregue um primeiro (por exemplo, ollama pull llama3.2).',
  'err.localRun':
    'O seu servidor local não respondeu. Verifique se ainda está a correr e aceita esta página (Definições → Fornecedores → Servidor local).',
  'err.run':
    'Não foi possível concluir a resposta. Tente novamente; se voltar a acontecer, verifique o fornecedor e os seus modelos nas definições.',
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
  'chat.emptyLead':
    'Pergunte em qualquer língua. Para respostas exatas, como somas, datas ou arrumar uma lista, posso executar um pequeno programa.',
  'chat.try1': 'Quantos dias faltam para o fim do ano?',
  'chat.try2': 'Ordena esta lista e tira os repetidos: pera, maçã, figo, maçã, kiwi, pera',
  'chat.try3': 'Ajuda-me a escrever uma recusa simpática a um convite',
  'chat.settings': 'Definições',
  'chat.provider': 'Fornecedor',
  'chat.auto': 'Automático',
  'chat.autoAcross': 'Automático entre fornecedores',
  'chat.autoAcrossShort': 'Automático · todos',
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
  'img.off': 'Desativado',
  'img.model': 'Modelo de imagens',
  'img.auto': 'Automático: {model}',
  'img.none':
    'Nenhum dos fornecedores ligados consegue criar imagens aqui. O Google AI, a OpenAI e o OpenRouter conseguem.',
  'img.noModel': 'Esta chave de {provider} não tem nenhum modelo de imagens.',
  'img.pictures': 'Quando peço uma imagem',
  'img.picturesAsk': 'Perguntar-me',
  'img.picturesGenerate': 'Gerar sempre',
  'img.picturesDraw': 'Desenhar sempre',
  'img.picturesNote':
    '«Perguntar-me»: uma vez por conversa, o assistente pergunta se deve gerar uma imagem (usa a quota de imagens desta chave) ou desenhá-la em SVG.',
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
    'Nenhum dos seus fornecedores transforma aqui a fala em texto (a Google, a OpenAI e o OpenRouter sim).',
  'voice.sttModel': 'Modelo de fala para texto',
  'voice.sttSends':
    'Uma gravação vai para {provider} com a sua chave, só quando usa o microfone. Não fica neste dispositivo, a menos que a envie como mensagem de voz.',
  'voice.sttCostOpenai':
    'A OpenAI cobra ao minuto de áudio: cerca de $0.003 (gpt-4o-mini-transcribe) a $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'A Google cobra o áudio como tokens de entrada do modelo (cerca de 25 por segundo); uma chave gratuita tem um limite diário.',
  'voice.sttCostOpenrouter':
    'Neste dispositivo a gravação é convertida num ficheiro WAV; o OpenRouter passa-a ao fornecedor do modelo escolhido, a quem se pede que escreva apenas o que foi dito. É cobrada como entrada de áudio desse modelo, aos preços que o OpenRouter indica para ele.',
  'voice.dictation': 'Ditado: o microfone na caixa de mensagem',
  'voice.engine': 'Reconhecido por',
  'voice.engineProvider': '{provider}, com a sua chave',
  'voice.engineBrowser': 'O serviço de voz do próprio navegador',
  'voice.engineBrowserNote':
    'Com o serviço do navegador a sua voz vai para o fabricante do navegador — Google no Chrome, Apple no Safari —, não para um fornecedor que tenha ligado.',
  'voice.messages': 'Mensagens de voz',
  'voice.messagesNote':
    '{provider} transforma a mensagem de voz em texto antes de o assistente a ler; a gravação fica com os seus ficheiros.',
  'voice.readTitle': 'Leitura em voz alta',
  'voice.read': 'Um botão Ouvir em cada resposta',
  'voice.readBy': 'Lido por',
  'voice.readDevice': 'As vozes deste dispositivo (gratuito)',
  'voice.readDeviceNote':
    'A maioria das vozes do navegador está neste dispositivo e funciona sem rede; uma voz online (assinalada) envia o texto ao fabricante do navegador.',
  'voice.online': 'online',
  'voice.readProvider': 'Uma voz de {provider}',
  'voice.readSends':
    'O texto da resposta vai para {provider} com a sua chave sempre que carrega em Ouvir.',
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
  'voice.readFailed': 'A leitura em voz alta não funcionou: {reason}',
  'voice.notTranscript':
    'O modelo não respondeu com uma transcrição do que foi dito: escolha outro modelo de fala para texto em Definições → Voz.',
  'voice.unreadable': 'Este navegador não conseguiu ler a gravação.',
  'voice.tooLong': 'A gravação tem mais de 5 minutos.',
  'set.title': 'Definições',
  'set.back': 'Voltar à conversa',
  'set.closeConfirm': 'Fechar sem guardar? O que escreveu no formulário será perdido.',
  'set.language': 'Idioma',
  'set.languageAuto': 'Automático: {language}',
  'set.providers': 'Fornecedores',
  'set.operator': 'Responde na conversa',
  'set.useForChat': 'Usar na conversa',
  'set.connected': 'Ligado',
  'set.connect': 'Ligar',
  'set.recheck': 'Verificar a chave',
  'set.keyOk': 'A chave funciona.',
  'set.remove': 'Remover a chave',
  'set.removeConfirm': 'Remover a chave de {provider} deste dispositivo?',
  'set.models': 'Modelos',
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
  'bk.part.models': 'Modelos escolhidos: {count}',
  'bk.part.skills': 'Competências: {count}',
  'bk.part.mcp': 'Servidores MCP: {count}',
  'bk.part.memory': 'Notas: {count}',
  'bk.part.lessons': 'Lições: {count}',
  'bk.part.bad': 'Esta parte não passou nas verificações e fica de fora.',
  'bk.replaceSkills': 'Substituir as minhas competências com o mesmo nome: {names}',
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
  'common.cancel': 'Cancelar',
  'device.title': 'Modelos neste dispositivo',
  'device.lead':
    'Converse com um modelo que corre neste navegador, no chip gráfico do dispositivo (WebGPU): transfira-o uma vez do Hugging Face e do GitHub e funciona mesmo sem ligação. Mais pequeno e lento do que os modelos na nuvem, com memória curta da conversa. Só conversa - sem imagens, pesquisa na web ou voz através dele.',
  'device.checking': 'A verificar o que este dispositivo consegue executar…',
  'device.noWebgpu':
    'Este navegador não consegue executar um modelo neste dispositivo: não tem WebGPU. As versões recentes do Chrome e do Edge, e o Safari 26, têm. Nada foi transferido.',
  'device.noAdapter':
    'Este navegador tem WebGPU, mas nenhum chip gráfico que possa usar para um modelo (pode estar desativado ou o chip não é suportado). Nada foi transferido.',
  'device.memoryUnknown':
    'Este navegador não indica quanta memória o dispositivo tem, por isso só são oferecidos modelos que precisam de, no máximo, {limit} de memória gráfica.',
  'device.size': 'Transferência de {size} · precisa de {memory} de memória gráfica',
  'device.bits': 'versão de {bits} bits',
  'device.window1k': 'memória curta: 1024 tokens',
  'device.math32': 'a versão para chips gráficos sem números de 16 bits',
  'device.noF16':
    'Não neste dispositivo: o chip gráfico não tem os números de 16 bits de que esta versão precisa.',
  'device.tooBig': 'Demasiado grande para a memória deste dispositivo.',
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
  'od.license': 'Licença: {license}.',
  'od.heavy':
    'Um modelo grande para este dispositivo: num iPhone, ou num aparelho com pouca memória, o navegador pode fechar o separador enquanto corre. Experimente primeiro com algo curto.',
  'od.download': 'Transferir ({size})',
  'od.start': 'Transferir o modelo ({size})…',
  'od.semNote':
    'O texto dos ficheiros e conversas indexados é transformado em vetores pelo {model} neste dispositivo: nada é enviado para isso e é gratuito. O que uma pesquisa encontra continua a ir para o modelo da conversa, como com qualquer fornecedor. Da primeira vez demora um pouco.',
  'od.first': 'Transfira primeiro o modelo para ligar isto.',
  'od.sttModel': 'Modelo neste dispositivo',
  'od.sttNote':
    'A sua voz é transformada em texto pelo Whisper neste dispositivo: a gravação não é enviada e é gratuito; o texto segue depois para o modelo da conversa como tudo o que escreve. O Whisper recebe o idioma da aplicação ({language}) e não deteta outro: para ditar noutro idioma, mude o idioma da aplicação ({where}) ou escolha um fornecedor. O Whisper base é mais rápido; o Whisper small erra menos (em russo, cerca de metade), mas é três vezes maior na transferência e no trabalho.',
  'od.messagesNote':
    'Uma mensagem de voz é guardada como ficheiro do seu espaço de trabalho e transcrita neste dispositivo antes de o assistente planear a resposta: a gravação fica aqui, o texto vai para o modelo da conversa.',
  'od.sttMissing': 'o modelo não está neste dispositivo (transfira-o em Definições → Voz)',
  'od.sttFailed':
    'o modelo deste dispositivo não conseguiu correr (talvez falte memória ao navegador)',
  'od.sttTimeout': 'o modelo deste dispositivo demorou demasiado e foi parado',
  'od.sttAbsent':
    'O reconhecimento de voz está definido para este dispositivo, mas o {model} não está aqui - foi apagado, o navegador limpou-o ou este é outro dispositivo. Transfira-o abaixo ou escolha um fornecedor: até lá não há reconhecimento de voz.',
  'od.offline': 'Funciona sem rede: o modelo e o seu ambiente de execução ficam aqui.',
  'od.mayEvict':
    'O navegador pode removê-lo quando o dispositivo ficar sem espaço - e o Safari, para um site que não está no ecrã principal, após 7 dias sem visita. Pode ser transferido de novo.',
  'od.noSpace':
    'Não há espaço suficiente: o navegador deixa {free} a este site e o modelo precisa de {size}. Liberte espaço ou escolha um fornecedor.',
  'od.deleteAskSearch':
    'Apagar {model} ({size}) deste dispositivo? A pesquisa por significado desliga-se e os vetores dela são apagados. Pode transferi-lo de novo e voltar a ligá-la.',
  'od.deleteAskVoice':
    'Apagar {model} ({size}) deste dispositivo? O reconhecimento de voz neste dispositivo para até o transferir de novo - nenhum fornecedor o substitui.',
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
  'app.crashed': 'Algo correu mal neste ecrã.',
  'app.resetChat': 'Repor esta conversa',
  'pwa.offline':
    'Está offline. A aplicação abre sem rede, mas as respostas precisam de ligação ao fornecedor.',
  'awr.status.idle': 'Inativo',
  'awr.status.initializing': 'A preparar…',
  'awr.status.ready': 'Pronto',
  'awr.status.running': 'A trabalhar…',
  'awr.status.error': 'Não foi possível iniciar',
  'awr.history': 'Conversas',
  'awr.newChat': 'Nova conversa',
  'awr.totalUsage': 'Tokens usados nesta conversa, por tipo',
  'awr.showHistory': 'Mostrar conversas',
  'awr.close': 'Fechar',
  'awr.steps': { one: '{count} passo', many: '{count} de passos', other: '{count} passos' },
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
  'awr.placeholder': 'Escreva ao assistente…  ( / para comandos )',
  'awr.placeholderBusy': 'Diga algo ao assistente enquanto ele trabalha…',
  'awr.message': 'Mensagem',
  'awr.commands': 'Comandos',
  'awr.commandsTitle': 'Comandos ( / )',
  'awr.send': 'Enviar',
  'awr.steer': 'Enviar ao assistente',
  'awr.stop': 'Parar',
  'awr.dismiss': 'Fechar',
  'awr.elicitTitle': 'Uma pergunta de um servidor MCP',
  'awr.elicitLead': 'O servidor MCP «{server}» pede-lhe uma resposta',
  'awr.elicitDuring': 'durante',
  'awr.elicitFrom': 'Do servidor «{server}»',
  'awr.elicitRequired': 'obrigatório',
  'awr.elicitChoose': 'Escolha…',
  'awr.elicitSubmit': 'Enviar',
  'awr.elicitDecline': 'Recusar',
  'awr.elicitErr.required': '{field} é obrigatório.',
  'awr.elicitErr.tooShort': '{field} tem de ter pelo menos {limit} caracteres.',
  'awr.elicitErr.tooLong': '{field} pode ter no máximo {limit} caracteres.',
  'awr.elicitErr.email': '{field} tem de ser um endereço de email.',
  'awr.elicitErr.uri': '{field} tem de ser um endereço completo, como https://example.com.',
  'awr.elicitErr.date': '{field} tem de ser uma data.',
  'awr.elicitErr.dateTime': '{field} tem de ser uma data e uma hora.',
  'awr.elicitErr.notNumber': '{field} tem de ser um número.',
  'awr.elicitErr.notInteger': '{field} tem de ser um número inteiro.',
  'awr.elicitErr.belowMinimum': '{field} tem de ser {limit} ou mais.',
  'awr.elicitErr.aboveMaximum': '{field} tem de ser {limit} ou menos.',
  'awr.elicitErr.notAnOption': '{field} tem de ser uma das opções.',
  'awr.elicitErr.tooFew': '{field}: escolha pelo menos {limit}.',
  'awr.elicitErr.tooMany': '{field}: escolha no máximo {limit}.',
  'awr.elicitFix': 'Campos a corrigir: {count}',
  'awr.elicitExpiresIn': 'Cancelada automaticamente dentro de {time}',
  'awr.elicitExpires': 'Cancelada automaticamente se ninguém responder',
  'awr.elicitAutomatic':
    'Uma pergunta do servidor MCP «{server}» teve resposta automática e a chamada à sua ferramenta não terminou: {reason}.',
  'awr.elicitReason.timeout': 'ninguém respondeu a tempo',
  'awr.elicitReason.stopped': 'a execução foi parada',
  'awr.elicitReason.caps': 'já tinham sido feitas demasiadas perguntas',
  'awr.elicitReason.cannotShow': 'a pergunta não pode ser mostrada aqui',
  'awr.elicitReason.subagent': 'um ajudante não pode fazer-lhe perguntas',
  'awr.elicitReason.invalidAnswer': 'a resposta não correspondia ao formulário e não foi enviada',
  'awr.skillLead': 'O servidor «{server}» oferece a competência «{skill}»',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · mais ficheiros: {count}',
  'awr.skillByUri': 'Não está na lista do servidor: o assistente pediu-a pelo endereço.',
  'awr.skillNested': 'Está dentro da competência «{enclosing}»: permitir essa não permitiu esta.',
  'awr.skillPreview': 'Mostrar o que o assistente leria',
  'awr.skillFiles': 'Os seus ficheiros são lidos como texto e nunca executados: {paths}',
  'awr.skillFilesMore':
    'Os seus ficheiros são lidos como texto e nunca executados: {paths} e mais {count}',
  'awr.skillNote':
    'Instruções escritas pelo servidor «{server}», não por si. Só chegam ao assistente se o permitir, e voltará a ser perguntado se o servidor as alterar. Não podem mudar as regras nem as permissões do assistente.',
  'awr.skillAlways': 'Sempre para este servidor',
  'awr.skillDeclined': 'a pessoa recusou a competência',
  'awr.appFrom': 'App do servidor «{server}»',
  'awr.appSandboxed': 'em sandbox',
  'awr.appSandboxedOrigin': 'em sandbox na sua própria origem',
  'awr.appSandboxOrigin':
    'Corre na sua própria origem, {origin}: o armazenamento é dela, nunca desta página.',
  'awr.appSandboxFallback':
    'Não está numa origem própria ({reason}), por isso não pode correr nesta app.',
  'awr.appReason.config': 'o endereço da sandbox não pode ser usado',
  'awr.appReason.origins': 'declara demasiadas origens',
  'awr.appReason.noAnswer': 'a página da sandbox não respondeu',
  'awr.appSandboxBroken':
    'A app recarregou a sua moldura, por isso foi parada. Recarregue-a para recomeçar.',
  'awr.appWaiting': 'à sua espera',
  'awr.appWaitingFocus': 'Ir para o que a app aguarda',
  'awr.appPromptsLabel': 'O que a app do servidor «{server}» aguarda',
  'awr.appTag': 'app',
  'awr.appsCount': 'Apps: {count}',
  'awr.appLoading': 'A carregar a app…',
  'awr.appFailed': 'Não foi possível mostrar a app: {reason}',
  'awr.appUnavailable':
    'O servidor «{server}» não está ligado, por isso a sua app não pode ser mostrada.',
  'awr.appHidden': 'oculta',
  'awr.appShow': 'Mostrar',
  'awr.appMenu': 'Menu da app',
  'awr.appReload': 'Recarregar a app',
  'awr.appOpenPanel': 'Abrir no painel',
  'awr.appTaller': 'Mais alta do que o chat: esta app desliza dentro da sua moldura.',
  'awr.appHide': 'Ocultar a app',
  'awr.appServedBy':
    'Servida por {server} como {uri}. Não pode ler este chat, as suas chaves nem os seus ficheiros.',
  'awr.appInPanel': 'aberta no painel',
  'awr.appBringBack': 'Trazer de volta',
  'awr.appClosePanel': 'Fechar o painel',
  'awr.appPanelNote':
    'Conteúdo do servidor «{server}». Não pode ler este chat, as suas chaves nem os seus ficheiros.',
  'awr.appFrameName': 'App do servidor {server}',
  'awr.appRan': 'A app executou {names}',
  'awr.appRefused': 'recusado',
  'awr.approvalLeadApp': 'A app «{server}» quer executar',
  'awr.approvalFromAppRead':
    'Pedido pela app, não pelo assistente. Esta ferramenta só lê dados no servidor «{server}».',
  'awr.approvalFromAppWrite':
    'Pedido pela app, não pelo assistente. Esta ferramenta altera dados no servidor «{server}».',
  'awr.appLinkLead': 'A app «{server}» quer abrir uma ligação. Abrir?',
  'awr.appLinkNote':
    'Abre num novo separador, fora deste chat. Verifique o nome do site antes de continuar.',
  'awr.appLinkOpen': 'Abrir',
  'awr.appMessageLead': 'A app «{server}» quer pôr uma mensagem na sua caixa de mensagem',
  'awr.appMessageNote':
    'Nada é enviado até o enviar você mesmo, e pode alterá-la primeiro. É o texto da app, não o seu.',
  'awr.appMessageAccept': 'Pôr na caixa de mensagem',
  'awr.appMessageDiscard': 'Descartar',
  'awr.model': 'Modelo',
  'awr.toolConsent': 'Permissão para ferramentas',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Nunca perguntar: qualquer ferramenta é executada, do assistente e de uma app; uma regra definida para uma ferramenta continua a valer',
  'awr.mode.askWrites': 'Perguntar',
  'awr.mode.askWritesHint':
    'As ferramentas só de leitura de imediato; perguntar antes de tudo o que execute código ou altere dados',
  'awr.mode.askAll': 'Perguntar sempre',
  'awr.mode.askAllHint': 'Perguntar antes de cada chamada de ferramenta',
  'awr.mode.readOnly': 'Só leitura',
  'awr.mode.readOnlyHint': 'Só ferramentas que leem; recusar o resto sem perguntar',
  'awr.timerRunning': 'Esta resposta dura há',
  'awr.timerLast': 'A última resposta demorou',
  'awr.compacted': 'A conversa foi resumida para caber · {before} → {after} tokens',
  'awr.group.commands': 'Comandos',
  'awr.group.consent': 'Permissões',
  'awr.cmd.compact': 'Resumir a conversa para libertar espaço',
  'awr.cmd.new': 'Limpar esta conversa',
  'awr.cmd.stop': 'Parar a resposta atual',
  'awr.cmd.autopilot': 'Executar qualquer ferramenta sem perguntar',
  'awr.cmd.ask': 'Perguntar antes de ferramentas que executem código ou alterem dados',
  'awr.cmd.askAll': 'Perguntar antes de cada chamada de ferramenta',
  'awr.cmd.readOnly': 'Só ler; recusar alterações',
  'awr.historyEmpty': 'Ainda não há conversas guardadas.',
  'awr.deleteChat': 'Eliminar a conversa',
  'awr.messagesCount': {
    one: '{count} mensagem',
    many: '{count} de mensagens',
    other: '{count} mensagens',
  },
  'awr.approvalLead': 'O assistente quer executar',
  'awr.approve': 'Permitir uma vez',
  'awr.alwaysAllow': 'Permitir sempre',
  'awr.deny': 'Recusar',
  'awr.declinedReason': 'o utilizador recusou',
  'awr.readOnlyTool': 'só leitura',
  'awr.consentWaiting': 'à espera da sua resposta',
  'awr.consentAllowed': 'permitido',
  'awr.consentDenied': 'recusado',
  'awr.consentDeniedReason': 'recusado: {reason}',
  'awr.questionLead': 'O assistente pergunta-lhe',
  'awr.questionSeveral': 'Escolha uma ou mais e depois Enviar.',
  'awr.questionOther': 'Outra…',
  'awr.questionOtherLabel': 'A sua resposta',
  'awr.questionSkip': 'Saltar',
  'awr.questionExpiresIn': 'Se não responder, o assistente decide sozinho dentro de {time}',
  'awr.questionRemote': 'Responde-se no outro separador, onde o assistente está a trabalhar.',
  'awr.questionAutomatic': 'O assistente continuou sem a sua resposta: {reason}.',
  'awr.questionReasonTimeout': 'ninguém respondeu a tempo',
  'awr.questionReasonFailed': 'não foi possível fazer-lhe a pergunta',
  'awr.queuedWaiting': 'à espera do próximo passo do assistente',
  'awr.queuedForSessionTab': 'à espera de que o outro separador termine',
  'awr.queuedForSessionRun': 'à espera de que termine a outra resposta',
  'awr.queuedForOtherTab': 'à espera de que o outro separador a receba',
  'awr.noteRound': 'disse, entre chamadas de ferramentas',
  'awr.noteStep': 'disse, depois deste passo',
  'awr.noteFinal': 'disse, antes da resposta',
  'awr.undelivered': {
    one: 'Por entregar ({count} mensagem)',
    many: 'Por entregar ({count} de mensagens)',
    other: 'Por entregar ({count} mensagens)',
  },
  'awr.sendUndelivered': 'Enviar agora',
  'awr.discardUndelivered': 'Descartar',
  'awr.remoteRunning':
    'O assistente está a trabalhar nesta conversa noutro separador: acompanhe-o aqui, escreva-lhe ou pare-o.',
  'awr.remoteWaitingConsent': 'Aguarda a sua resposta no outro separador.',
  'awr.remoteGone':
    'O separador onde o assistente trabalhava nesta conversa fechou-se antes de ele terminar.',
  'awr.sessionBusyTab': 'À espera de que o outro separador termine esta conversa…',
  'awr.sessionBusyRun': 'À espera de que termine a outra resposta desta conversa…',
  'awr.fromAnotherTab': 'de outro separador',
  'awr.failed': 'falhou',
  'awr.toolCostTitle':
    'Tokens estimados dos argumentos e do resultado que o modelo leu, e a duração da chamada',
  'awr.tier.light': 'leve',
  'awr.tier.standard': 'normal',
  'awr.tier.strong': 'potente',
  'awr.tierReason.planned': 'O planeador escolheu este modelo para o passo',
  'awr.tierReason.default':
    'O planeador não avaliou este passo, por isso corre no modelo equilibrado',
  'awr.tierReason.fallback':
    'O modelo pedido pelo planeador não está definido, por isso o passo é feito pelo mais próximo',
  'awr.escalation.blocked': 'comunicou um obstáculo',
  'awr.escalation.emptyResult': 'não deu nenhum resultado',
  'awr.escalation.toolArguments': 'os argumentos das suas chamadas não se conseguiam ler',
  'awr.escalation.outputCut': 'a sua resposta foi cortada',
  'awr.escalation.error': 'a chamada ao modelo falhou',
  'awr.escalated': 'Passado a um modelo mais potente: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'O que a tentativa anterior escreveu',
  'awr.escalations': {
    one: '{count} passagem',
    many: '{count} de passagens',
    other: '{count} passagens',
  },
  'awr.attemptTag': 'tentativa {n}',
  'awr.replayed': 'não voltou a ser executado',
  'awr.replayedTitle':
    'Esta chamada já tinha resultado numa tentativa anterior, por isso não foi executada duas vezes: o modelo recebeu o resultado anterior',
  'awr.replanFailed': 'Não foi possível rever o plano, por isso o assistente continuou com ele',
  'awr.files': 'Ficheiros',
  'awr.showFiles': 'Mostrar ficheiros',
  'awr.attachments': 'Anexos',
  'awr.dropHint': 'Largue aqui os ficheiros para os anexar',
  'awr.attach': 'Anexar ficheiros',
  'awr.attachTitle': 'Anexar ficheiros ou imagens (também os pode colar ou largar)',
  'awr.attachmentsOnly': '(anexos)',
  'awr.binaryText': '{name} não é um ficheiro de texto, por isso não pode ser anexado como texto.',
  'awr.downscaledFrom': 'reduzida de {size}',
  'awr.convertedFrom': 'convertido de {name}',
  'awr.tooManyImages': '{names}: não adicionado - cabem no máximo {max} imagens numa mensagem.',
  'awr.messageTooLarge': '{names}: não adicionado - a mensagem passaria de {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Texto colado · {count} carácter',
    many: 'Texto colado · {count} caracteres',
    other: 'Texto colado · {count} caracteres',
  },
  'awr.dictatedText': {
    one: 'Texto ditado · {count} carácter',
    many: 'Texto ditado · {count} caracteres',
    other: 'Texto ditado · {count} caracteres',
  },
  'awr.inputLimit': {
    one: 'Uma mensagem leva até {count} carácter',
    many: 'Uma mensagem leva até {count} caracteres',
    other: 'Uma mensagem leva até {count} caracteres',
  },
  'awr.inputLimitReached': {
    one: 'A mensagem está cheia: {count} carácter. Um texto colado mais longo é anexado como ficheiro.',
    many: 'A mensagem está cheia: {count} caracteres. Um texto colado mais longo é anexado como ficheiro.',
    other:
      'A mensagem está cheia: {count} caracteres. Um texto colado mais longo é anexado como ficheiro.',
  },
  'awr.longTextRefused': {
    one: 'O texto é mais longo do que cabe numa mensagem ({count} carácter) - não foi inserido.',
    many: 'O texto é mais longo do que cabe numa mensagem ({count} caracteres) - não foi inserido.',
    other:
      'O texto é mais longo do que cabe numa mensagem ({count} caracteres) - não foi inserido.',
  },
  'awr.inputLimitFull': {
    one: 'A mensagem está cheia: {count} carácter.',
    many: 'A mensagem está cheia: {count} caracteres.',
    other: 'A mensagem está cheia: {count} caracteres.',
  },
  'awr.pastedAsFile': {
    one: 'Texto colado anexado como ficheiro: {count} carácter',
    many: 'Texto colado anexado como ficheiro: {count} caracteres',
    other: 'Texto colado anexado como ficheiro: {count} caracteres',
  },
  'awr.dictatedAsFile': {
    one: 'Texto ditado anexado como ficheiro: {count} carácter',
    many: 'Texto ditado anexado como ficheiro: {count} caracteres',
    other: 'Texto ditado anexado como ficheiro: {count} caracteres',
  },
  'awr.attachmentSaveFailed':
    '{names}: não foi possível guardar neste dispositivo, por isso a mensagem não foi enviada. Liberte espaço ou remova o ficheiro e envie de novo.',
  'awr.filesEmpty':
    'Ainda não há ficheiros. Aqui aparece o que anexar e o que o assistente escrever.',
  'awr.download': 'Transferir',
  'awr.delete': 'Apagar',
  'awr.memorySaved': 'Guardado na memória',
  'awr.memoryUpdated': 'Memória atualizada',
  'awr.memoryForgotten': 'Esquecido',
  'awr.memoryUndo': 'Anular',
  'awr.memoryUndone': 'Anulado',
  'awr.lessonSaved': 'Aprendido',
  'awr.lessonUpdated': 'Lição atualizada',
  'awr.lessonForgotten': 'Lição esquecida',
  'awr.preview': 'Pré-visualização',
  'awr.remove': 'Remover {name}',
  'awr.noAttachmentsWhileBusy':
    'Não é possível adicionar ficheiros enquanto o assistente trabalha. Envie-os com a próxima mensagem.',
  'awr.mediaImage': 'Imagem criada pelo assistente: {path}',
  'awr.mediaReferences': 'Referência: {names}',
  'awr.mediaReferencesUnused':
    'Não utilizada: este modelo de imagens não aceita imagens de referência: {names}',
  'awr.imageOpen': 'Abrir a imagem {name}',
  'awr.imagePrevious': 'Imagem anterior',
  'awr.imageNext': 'Imagem seguinte',
  'awr.imageZoom': 'Tamanho real',
  'awr.imageCount': '{index} de {total}',
  'awr.filesWritten': 'Ficheiros escritos nesta resposta: {count}',
  'awr.filesNamed': 'Ficheiros nesta resposta: {count}',
  'awr.filesCount': 'Ficheiros: {count}',
  'awr.showInFiles': 'Mostrar em Ficheiros',
  'awr.kind.image': 'Imagem',
  'awr.kind.text': 'Texto',
  'awr.kind.file': 'Ficheiro',
  'awr.fileOpen': 'Abrir {name}',
  'awr.fileLinkOpen': '{text} - abrir o ficheiro {name}',
  'awr.fileDownload': 'Transferir {name}',
  'awr.fileGone': 'já não está nos ficheiros',
  'awr.fileNoPreview': 'Este tipo de ficheiro não tem pré-visualização. Transfira-o para o abrir.',
  'awr.fileCut':
    'Só são mostrados os primeiros {chars} caracteres. Transfira o ficheiro para ver o resto.',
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
  'awr.htmlLinkedFiles': 'os ficheiros ligados não são carregados: {names}',
  'awr.htmlTooLarge':
    'Esta página é demasiado grande para a pré-visualização. É mostrado o código-fonte.',
  'awr.htmlTaller': 'Aumentar a altura da pré-visualização',
  'awr.htmlShorter': 'Reduzir a altura da pré-visualização',
  'awr.usageMedia': 'Imagens criadas: {count}',
  'awr.dictate': 'Ditar',
  'awr.dictateTitle': 'Ditado: fale e depois edite as palavras antes de enviar',
  'awr.stopDictation': 'Parar o ditado',
  'awr.micListening': 'A ouvir — toque para terminar',
  'awr.listening': 'A ouvir… toque de novo no microfone para terminar',
  'awr.transcribing': 'A transcrever…',
  'awr.micDenied':
    'O microfone está bloqueado para este site. Permita-o nas definições do site no navegador (o ícone junto ao endereço) e tente de novo.',
  'awr.micMissing': 'Não foi encontrado nenhum microfone neste dispositivo.',
  'awr.micBusy': 'O microfone está a ser usado por outra aplicação.',
  'awr.micUnsupported': 'Este navegador não consegue gravar áudio nesta página.',
  'awr.dictationFailed': 'O ditado não funcionou.',
  'awr.recordVoiceMessage': 'Gravar uma mensagem de voz',
  'awr.voiceMessage': 'Mensagem de voz',
  'awr.recording': 'A gravar {elapsed}',
  'awr.recordingDone': 'Anexar a gravação',
  'awr.recordingCancel': 'Descartar a gravação',
  'awr.recordingLimit': 'A gravação atingiu a duração máxima e parou; está anexada.',
  'awr.audioAttachment': 'Mensagem de voz {name}',
  'awr.transcriptOf': 'Transcrição de {name}',
  'awr.transcriptNote':
    'O que foi dito na sua gravação, tal como o modelo de fala para texto ouviu. Pode haver erros.',
  'awr.readAloud': 'Ouvir',
  'awr.readAloudPause': 'Pausar',
  'awr.readAloudResume': 'Continuar',
  'awr.readAloudStop': 'Parar a leitura',
  'awr.readAloudLoading': 'A preparar o áudio…',
  'awr.readAloudCode': 'Aqui há um bloco de código; não é lido.',
  'awr.readAloudFailed': 'Não foi possível ler em voz alta.',
}

export default pt
