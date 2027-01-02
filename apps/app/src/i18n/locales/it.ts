import type { Catalog } from '../en.ts'

/** Italiano. Del tu, come nelle app di uso comune. */
const it: Catalog = {
  'onb.title': 'Il tuo assistente, nel browser',
  'onb.lead':
    'Collega un fornitore di modelli con la tua chiave API. La chiave viene cifrata e conservata su questo dispositivo, e inviata solo a quel fornitore.',
  'onb.pick': 'Scegli un fornitore',
  'onb.more': 'Potrai collegare altri fornitori più tardi nelle impostazioni.',
  'prov.google': 'Modelli Gemini. C’è un piano gratuito.',
  'prov.anthropic': 'Modelli Claude.',
  'prov.openai': 'Modelli GPT.',
  'prov.openrouter': 'Una sola chiave per i modelli di molte aziende.',
  'prov.deepseek': 'Modelli DeepSeek.',
  'prov.qwen': 'Modelli Qwen di Alibaba Cloud.',
  'prov.kimi': 'Modelli Kimi di Moonshot AI.',
  'prov.cloudflareGateway':
    'Il vostro Cloudflare AI Gateway: i modelli di molti fornitori a un solo indirizzo, con immagini e voce di Workers AI.',
  'prov.local':
    'I tuoi server compatibili OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, un gateway: uno o più, per chat, immagini o voce. Di solito senza chiave; su questo computer nulla ne esce.',
  'prov.localName': 'Il tuo server (compatibile OpenAI)',
  'srv.add': 'Aggiungi un server',
  'srv.edit': 'Modifica',
  'srv.editTitle': 'Modifica {server}',
  'srv.rowBlurb': 'Il tuo server compatibile OpenAI.',
  'srv.removeConfirm':
    'Rimuovere {server}? Indirizzo, chiave, intestazioni aggiuntive, elenco dei modelli e le sue voci vengono eliminati da questo dispositivo, e le voci create su di esso vengono eliminate sul server dove la sua API lo consente.',
  'srv.name': 'Nome',
  'srv.nameHint': 'Come l’app chiama questo server, per esempio «Ollama» o «Immagini».',
  'srv.nameTaken': 'Un altro dei tuoi server ha questo nome.',
  'srv.addressHelp':
    'https:// funziona con qualsiasi host. Il semplice http:// funziona solo con localhost e 127.0.0.1: questa pagina è servita in https e il browser blocca le sue richieste a qualsiasi altro indirizzo http (contenuto misto).',
  'srv.keepSecret':
    'Lascia vuoto per mantenere il valore salvato. Resta solo finché l’indirizzo è lo stesso.',
  'srv.headerName': 'Nome dell’intestazione',
  'srv.headerValue': 'Valore',
  'srv.headerAdd': 'Aggiungi un’intestazione',
  'srv.headerRemove': 'Rimuovi questa intestazione',
  'prov.webllmName': 'Chat su questo dispositivo',
  'prov.webllm':
    'Un modello di chat nel tuo browser, scaricato una volta da Hugging Face e GitHub: nessuna chiave, e ciò che gli scrivi resta sul dispositivo. Solo chat: niente immagini, ricerca web o voce tramite esso.',
  'key.title': 'Collega {provider}',
  'key.apiKey': 'Chiave API',
  'key.getKey': 'Dove trovare una chiave',
  'key.show': 'Mostra',
  'key.hide': 'Nascondi',
  'key.connect': 'Collega',
  'key.checking': 'Verifica in corso…',
  'key.back': 'Indietro',
  'key.note':
    'Per verificare la chiave, l’app chiede al fornitore l’elenco dei modelli. Poi la chiave viene salvata cifrata in questo browser.',
  'key.required': 'Compila questo campo.',
  'key.region': 'Regione',
  'key.regionHint': 'Una chiave funziona solo nella regione in cui è stata creata.',
  'key.baseUrl': 'Indirizzo del server',
  'key.baseUrlHint':
    'Il suo indirizzo compatibile con OpenAI. http semplice solo su localhost o 127.0.0.1.',
  'key.baseUrlHintApp': 'Il suo indirizzo compatibile con OpenAI.',
  'key.plainHttp': 'http semplice: la chiave e la chat viaggiano su questa rete senza cifratura.',
  'key.apiKeyOptional': 'Chiave API (facoltativa)',
  'key.apiKeyOptionalHint': 'Solo se il server la richiede. Viene inviata solo a questo indirizzo.',
  'key.window': 'Finestra di contesto (token)',
  'key.windowHint':
    'Indica la finestra con cui è stato avviato il server (l’aiuto qui sotto spiega come). Vuoto: ciò che indica il server, altrimenti 4.096.',
  'key.tools': 'Chiamate agli strumenti',
  'key.toolsHint': 'Se non sei sicuro, lascia la prima: funziona con qualsiasi modello.',
  'key.images': 'Immagini',
  'key.imageModel': 'Modello di immagini (facoltativo)',
  'key.imageModelHint':
    'Il modello del tuo server che crea immagini (POST /v1/images/generations). Vuoto: se ne cerca uno nella lista il cui nome lo indica.',
  'key.imageEdits': 'Immagini di riferimento',
  'key.speechModel': 'Modello vocale (facoltativo)',
  'key.speechModelHint':
    'Il modello con cui il tuo server legge ad alta voce (POST /v1/audio/speech), per esempio tts-1-hd. Vuoto: se ne cerca uno nella lista il cui nome lo indica.',
  'key.headers': 'Intestazioni aggiuntive (facoltative)',
  'key.headersHint':
    'Inviate solo all’indirizzo di questo server - per esempio CF-Access-Client-Id e CF-Access-Client-Secret per un gateway dietro Cloudflare Access. Un gateway del genere deve anche consentire l’origine di questo sito nelle impostazioni CORS.',
  'cfg.address': 'Indirizzo del gateway',
  'cfg.addressHint':
    'L’indirizzo del vostro gateway sul vostro dominio, per esempio https://ai.example.com - con o senza /compat.',
  'cfg.token': 'Token del gateway (facoltativo)',
  'cfg.tokenHint':
    'Solo per un gateway con autenticazione: AI Gateway → il vostro gateway → Settings → Authenticated Gateway → Create token. Inviato come cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (facoltativo)',
  'cfg.accessIdHint':
    'Solo per un gateway dietro Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (facoltativo)',
  'cfg.accessSecretHint':
    'Viene mostrato una sola volta, alla creazione del token di servizio. Compilate entrambi i campi di Access, o nessuno.',
  'cfg.imageModel': 'Modello per immagini (facoltativo)',
  'cfg.imageModelHint':
    'L’ID di un modello Workers AI, per esempio @cf/black-forest-labs/flux-1-schnell. L’elenco del gateway non ne nomina nessuno per immagini, perciò alcuni noti sono offerti comunque.',
  'cfg.help':
    'Usate un gateway sul vostro dominio (AI Gateway → il vostro gateway → Domains) che consenta {origin}. Un browser non può chiamare gateway.ai.cloudflare.com: non lascia che un altro sito ne legga le risposte.',
  'cfg.docs': 'Documentazione di Cloudflare AI Gateway',
  'region.international': 'Internazionale',
  'region.singapore': 'Internazionale (Singapore)',
  'region.china': 'Cina',
  'region.beijing': 'Cina (Pechino)',
  'opt.toolsPrompted': 'Tramite istruzioni (qualsiasi modello)',
  'opt.toolsNative': 'Chiamata di funzioni nativa',
  'opt.imagesNo': 'I modelli leggono solo testo',
  'opt.imagesYes': 'I modelli leggono anche le immagini',
  'opt.editsNo': 'Solo da una descrizione',
  'opt.editsYes': 'Anche dalle tue immagini (/v1/images/edits)',
  'local.note':
    'Per verificare l’indirizzo, l’app chiede al server il suo elenco di modelli. Poi indirizzo e chiave vengono salvati cifrati in questo browser.',
  'local.test': 'Prova la connessione',
  'local.testing': 'Prova in corso…',
  'local.testOk': 'Il server su {url} risponde. Modelli: {count} - {models}',
  'local.testImages': 'Crea immagini: {models}',
  'local.help.title': 'Come avviare il tuo server per questa pagina',
  'local.help.intro':
    'L’app chiama il server direttamente da questa pagina: nulla passa per terzi. Avvia il server, fagli accettare questa pagina ({origin}), poi inserisci il suo indirizzo qui sopra.',
  'local.help.address': 'Indirizzo:',
  'local.help.allow': 'Fagli accettare questa pagina:',
  'local.help.ollamaMac': 'App per macOS: esegui questo, poi riavvia Ollama:',
  'local.help.ollamaLinux':
    'Servizio Linux: esegui systemctl edit ollama.service, aggiungi questa riga sotto [Service], poi systemctl daemon-reload e riavvia Ollama:',
  'local.help.lmstudioApp':
    'Nell’app: Developer → Server Settings → Enable CORS. Oppure avvia il server con:',
  'local.help.llamaNote':
    'Accetta ogni pagina a meno che non giri con --tools, --agent o MCP; le versioni recenti ascoltano sulla porta 9931.',
  'local.help.window':
    'Imposta la finestra di contesto che il server usa davvero (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge e Firefox possono chiedere se questo sito può raggiungere i dispositivi della tua rete: consentilo.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) non lascia che un sito raggiunga un server sul tuo computer: usa Chrome, Edge o Firefox.',
  'local.help.lan':
    'Un server su un altro computer della tua rete (http://192.168…) viene rifiutato dai browser e dalla politica di sicurezza dell’app: dagli un indirizzo https.',
  'local.help.more': 'Di più nella guida dell’app',
  'err.unauthorized':
    'Il fornitore non ha accettato la chiave ({status}). Controlla di averla copiata per intero.',
  'err.forbidden': 'La chiave non ha accesso a questa risorsa (403). Controlla i suoi permessi.',
  'err.rateLimited': 'Il fornitore per ora rifiuta (429): troppe richieste, oppure quota esaurita.',
  'err.noBalance':
    'Il fornitore ha rifiutato: il saldo dell’account è esaurito ({status}). Ricaricalo presso il fornitore e riprova.',
  'err.contentFilter':
    'Il filtro dei contenuti del fornitore ha rifiutato questa richiesta ({status}). Riformulala e riprova.',
  'err.notFound': 'Il fornitore non conosce questo indirizzo (404).',
  'err.server': 'Il fornitore ha risposto con un errore ({status}). Riprova tra poco.',
  'err.network':
    'Impossibile raggiungere il fornitore. Controlla la connessione; anche un’estensione del browser può bloccare la richiesta.',
  'err.offline': 'Sei offline. Connettiti e riprova.',
  'err.noModels':
    'La chiave funziona, ma il fornitore non ha modelli di chat in grado di chiamare strumenti.',
  'err.badResponse': 'Il fornitore ha risposto in un modo che l’app non si aspettava.',
  'err.invalidCredential':
    'Alcuni dati non sono nella forma usata dal fornitore. Controllali e riprova.',
  'err.localUnreachable':
    'Nessuna risposta da {url}. Controlla che il server sia in esecuzione a questo indirizzo e porta. In Safari un sito non può raggiungere il tuo computer: usa Chrome, Edge o Firefox.',
  'err.localCors':
    'Il server su {url} ha risposto ma ha rifiutato questa pagina (CORS). Fagli accettare {origin} - {fix} - e riavvialo.',
  'err.localBlocked':
    'Il browser non lascia che questo sito raggiunga {url}. Consenti l’accesso alla rete o a questo dispositivo nelle impostazioni del sito (accanto alla barra degli indirizzi), poi riprova.',
  'err.localUrlInvalid':
    'Questo non è un indirizzo di server. Inseriscine uno come http://localhost:11434/v1.',
  'err.localUrlScheme': 'Si possono usare solo indirizzi http:// e https://.',
  'err.localUrlInsecure':
    'L’http semplice funziona solo su localhost o 127.0.0.1 (questo computer): altrove i browser lo rifiutano da una pagina https, e così la politica di sicurezza dell’app. Per un server su un altro computer usa https.',
  'err.localUrlUserinfo':
    'Non mettere nome utente o password nell’indirizzo: inserisci la chiave nel suo campo.',
  'err.localUrlQuery': 'Inserisci l’indirizzo senza ? o #.',
  'err.localUrlOutside':
    'L’app non ha inviato richieste fuori dall’indirizzo del server ({base}): solo quell’indirizzo riceve la chiave.',
  'err.localImageElsewhere':
    'Il tuo server ha risposto con un’immagine a un altro indirizzo. L’app prende immagini solo dal server stesso.',
  'err.localWindow': 'La finestra di contesto è un numero di token, da 2.048 in su.',
  'err.localNoModels':
    'Il server risponde, ma non elenca alcun modello utilizzabile: né chat, né immagini, né voce. Caricane prima uno (per esempio ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access richiede sia il Client ID sia il Client Secret. Compilateli entrambi o lasciateli entrambi vuoti.',
  'err.cfHost':
    'Un browser non può chiamare gateway.ai.cloudflare.com: non lascia che {origin} ne legga le risposte (CORS). Usate un gateway sul vostro dominio (AI Gateway → il vostro gateway → Domains).',
  'err.cfCors':
    'Il gateway a {url} ha risposto ma ha rifiutato questa pagina (CORS). Deve consentire {origin}. Dietro Cloudflare Access, controllate anche il Client ID e il Client Secret.',
  'err.cfUnreachable':
    'Nessuna risposta da {url}. Controllate l’indirizzo del gateway e la connessione.',
  'err.cfRefused':
    'Il gateway ha negato l’accesso ({status}). Controllate il token del gateway e il Client ID e il Client Secret di Cloudflare Access.',
  'err.cfUrlInvalid':
    'Questo non è l’indirizzo di un gateway. Inseritene uno come https://ai.example.com.',
  'err.cfModel':
    'Il modello per immagini è un ID di Workers AI, come @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Questa intestazione non può essere inviata: {name}. Usa un nome semplice (lettere, cifre, trattini) che il browser consente, con un valore su una sola riga.',
  'err.serverSaid': '{server} ha risposto con un errore ({status}): «{message}»',
  'err.localRun':
    'Il tuo server non ha risposto. Controlla che sia ancora in esecuzione e accetti questa pagina (Impostazioni → Fornitori).',
  'err.run':
    'Non è stato possibile completare la risposta. Riprova; se succede ancora, controlla il fornitore e i suoi modelli nelle impostazioni.',
  'err.runContext':
    'Questa conversazione è troppo lunga per {model} (la sua finestra è di ~{window} token), anche con la parte precedente riassunta. Inizia una nuova chat o scegli un modello con una finestra più ampia.',
  'err.runContextNoSize':
    'Questa conversazione è troppo lunga per la finestra di {model}, anche con la parte precedente riassunta. Inizia una nuova chat o scegli un modello con una finestra più ampia.',
  'err.runOverhead':
    "Le sole istruzioni e gli strumenti dell'agente richiedono circa {tokens} token, più di quanti ne contenga la finestra di {model}. Scegli un modello con una finestra più ampia o disattiva alcuni server MCP e skill.",
  'err.runNoPlan':
    "{model} non ha seguito il formato dell'agente: non ha scritto un piano che l'agente potesse leggere. Riprova o scegli un modello più potente.",
  'err.runCutOff':
    '{model} è stato interrotto a {tokens} token prima di finire il piano. Scegli un modello più potente o con una finestra più ampia.',
  'err.runCutAssumed':
    '{model} è stato interrotto a {tokens} token prima di finire il piano: la sua quota di una finestra di {window} token che l’app ha presunto perché {server} non ne indica nessuna. Se il server lo esegue con una finestra più grande, indicala nelle impostazioni fini di questo modello.',
  'err.runNoAnswer':
    '{model} non ha scritto alcuna risposta. Riprova o scegli un modello più potente.',
  'err.toolsRefused':
    '{server} ha rifiutato le chiamate agli strumenti per {model}. In Impostazioni → Fornitori imposta le chiamate agli strumenti su «Tramite istruzioni» o scegli un altro modello.',
  'tiers.title': 'Modelli',
  'tiers.providerTitle': 'Modelli di {provider}',
  'tiers.lead': 'Scelti per te tra quelli offerti da {provider}. Puoi cambiarli uno per uno.',
  'tiers.leadAll':
    'Scelti per te tra quelli offerti dai tuoi fornitori. Ogni ruolo può essere svolto da qualsiasi modello di uno qualsiasi di loro.',
  'tiers.providerLead':
    'Il modello che {provider} assegna a ogni ruolo. Scegli uno dei suoi modelli per usarlo in quel ruolo.',
  'tiers.allRoles': 'Ruoli tra tutti i fornitori',
  'tiers.smart': 'Intelligente',
  'tiers.smartHint': 'Pianifica il lavoro e scrive la risposta.',
  'tiers.medium': 'Bilanciato',
  'tiers.mediumHint': 'Fa la maggior parte del lavoro.',
  'tiers.cheap': 'Veloce',
  'tiers.single':
    'La chat usa {model} per tutto. Questi tre tornano validi quando scegli «Auto» nella chat.',
  'tiers.cheapHint': 'Passaggi semplici, al costo più basso.',
  'tiers.thinkingHint': 'La scelta fatta nella chat ha la precedenza.',
  'tiers.thinkingDevice': 'Su questo dispositivo: fissato dal modello, non qui.',
  'tiers.acrossHint':
    'Ogni ruolo viene scelto tra tutti i tuoi fornitori: il più potente per «Intelligente», il miglior rapporto qualità-prezzo per «Bilanciato», il più economico per «Veloce». Ogni chiamata va al proprio fornitore, con la sua chiave.',
  'tiers.fallback':
    'La tua scelta, {model} ({provider}), ora non è disponibile, quindi per questo ruolo si usa «Auto».',
  'tiers.inUse': 'In uso',
  'tiers.inUseHere': 'In uso',
  'tiers.inUseElsewhere': 'In uso: {model} · {provider}',
  'tiers.auto': 'Automatico',
  'tiers.chooseHere': 'Scegli un modello…',
  'tiers.window': '{tokens} token di contesto',
  'tiers.count': {
    one: '{count} modello adatto',
    many: '{count} di modelli adatti',
    other: '{count} modelli adatti',
  },
  'tiers.reused':
    'Questo fornitore ha meno di tre modelli adatti, quindi un modello svolge più ruoli.',
  'tiers.updated': 'Elenco del {date}',
  'tiers.refresh': 'Aggiorna l’elenco',
  'tiers.continue': 'Inizia a chattare',
  'use.title': 'Modelli in uso',
  'use.lead':
    'Si usano solo i modelli attivati qui: «Automatico» sceglie tra questi e solo questi compaiono nell’app. Un gruppo attivato include anche i modelli che il server vi aggiunge.',
  'use.choose': 'Scegli i modelli',
  'use.needed': {
    one: '{server} offre {count} modello. Scegli quali può usare l’app. Fino ad allora si usano solo i modelli che hai scelto tu.',
    many: '{server} offre {count} di modelli. Scegli quali può usare l’app. Fino ad allora si usano solo i modelli che hai scelto tu.',
    other:
      '{server} offre {count} modelli. Scegli quali può usare l’app. Fino ad allora si usano solo i modelli che hai scelto tu.',
  },
  'use.noChat':
    'Nessuno dei modelli in uso su {server} può chattare. Scegli quali modelli può usare l’app.',
  'use.allUsed': {
    one: '{count} modello è in uso',
    many: 'Tutti i {count} di modelli sono in uso',
    other: 'Tutti i {count} modelli sono in uso',
  },
  'use.some': 'In uso: {used} di {total}',
  'use.all': 'Tutti',
  'use.none': 'Nessuno',
  'use.group': 'Usa tutti i modelli di {group}',
  'use.model': 'Usa {model}',
  'use.other': 'Senza gruppo',
  'use.count': '{used} di {total}',
  'use.named': 'Impostato nelle impostazioni del server',
  'use.pinned': 'Sempre in uso: per immagini e voce',
  'unavail.message': '{model} ({tier}) non è disponibile con questa chiave.',
  'unavail.noBalance': '{model} ({tier}): il saldo dell’account {provider} è esaurito.',
  'unavail.refused': '{model} ({tier}): {provider} non ha accettato la chiave.',
  'unavail.action': 'Scegli un altro modello',
  'reason.newest': '{family} più recente',
  'reason.newestPreview': '{family} più recente, in anteprima',
  'reason.cheapest': 'il più economico tra quelli che usano strumenti',
  'reason.priciest': 'il più caro, quindi probabilmente il più capace',
  'reason.middle': 'prezzo tra gli altri due',
  'reason.nearest': 'il più vicino tra i rimanenti',
  'reason.reused': 'lo stesso di «{tier}»',
  'reason.only': 'l’unico modello adatto',
  'reason.override': 'scelta tua',
  'reason.across': '{reason}, il migliore dei tuoi fornitori per questo ruolo',
  'chat.emptyTitle': 'Come posso aiutarti?',
  'chat.voiceMessage': 'Messaggio vocale',
  'chat.notHere':
    'Questa chat non è su questo dispositivo. Le chat restano nel browser in cui sono state create: un link a una chat la apre solo lì.',
  'chats.stops': 'Alcune risposte sono ancora in corso. Così si interrompono.',
  'chat.emptyLead':
    'Chiedi in qualsiasi lingua. Per risposte esatte, come somme, date o un elenco da riordinare, posso eseguire un piccolo programma.',
  'chat.try1': 'Quanti giorni mancano alla fine dell’anno?',
  'chat.try2': 'Ordina questo elenco e togli i doppioni: pera, mela, fico, mela, kiwi, pera',
  'chat.try3': 'Aiutami a scrivere un cortese rifiuto a un invito',
  'chat.orchestrate': 'Esegui un’attività come grafo di agenti',
  'chat.orchestrateHint': 'Descrivi l’attività per il grafo di agenti.',
  'chat.orchestrateExample':
    'Confronta tre linguaggi di programmazione per il backend:\n1. Raccogli informazioni sui linguaggi più popolari\n2. Scegli i primi 3 e, in parallelo, i criteri per valutare un linguaggio\n3. Valuta in parallelo i linguaggi scelti\n4. Fai rivedere le valutazioni da alcuni critici\n5. Raccogli il risultato in una bella tabella HTML',
  'chat.settings': 'Impostazioni',
  'chat.provider': 'Fornitore',
  'chat.auto': 'Auto',
  'chat.autoAcross': 'Auto tra tutti i fornitori',
  'chat.autoAcrossShort': 'Auto · tutti',
  'chat.thinkingFallback': 'Predefinito ({level} non disponibile per questi modelli)',
  'chat.fitDone':
    'Passato a {model} (finestra di ~{window} token): la conversazione precedente è stata riassunta da {by} per starci.',
  'chat.fitTooLong':
    'Passato a {model} (finestra di ~{window} token): anche riassunta da {by}, questa conversazione è troppo lunga per lui. Inizia una nuova chat o scegli un modello con una finestra più ampia.',
  'chat.fitNone':
    'Questa conversazione è troppo lunga per {model} (finestra di ~{window} token) e nessun modello collegato è riuscito a riassumerla. Inizia una nuova chat o scegli un modello con una finestra più ampia.',
  'chat.runWindow': 'finestra ~{tokens}',
  'chat.runWindowCompacted': 'finestra ~{tokens} · compattata',
  'chat.fitOverhead':
    'La finestra di {model} (~{window} token) è troppo piccola già per le sole istruzioni e strumenti dell’assistente (circa {tokens} token). Scegli un modello con una finestra più grande.',
  'chat.fitOverheadDevice':
    'La finestra di {model} (~{window} token) è troppo piccola per le istruzioni e gli strumenti dell’assistente su questo dispositivo (circa {tokens} token). Scegli un modello con una finestra più grande.',
  'chat.noFileWritten': 'In questa risposta non è stato scritto alcun file.',
  'chat.tooSmall': 'troppo piccolo per questa chat',
  'chat.noToolCalls': 'strumenti tramite istruzioni',
  'models.showAll': 'Mostra tutti i modelli',
  'models.hideUnfit': "Nascondi i modelli che non possono far funzionare l'agente",
  'models.hiddenNote':
    "Modelli nascosti che non possono far funzionare l'agente: {count}. Attiva per vederli con il motivo; puoi comunque sceglierne uno.",
  'models.whyNotChat': 'non è un modello di chat',
  'models.whyNoTools': 'nessuna chiamata agli strumenti',
  'models.whyTooSmall': "troppo piccolo per l'agente",
  'picker.title': 'Scegli un modello',
  'picker.open': 'Cerca tra tutti i modelli…',
  'picker.search': 'Cerca modelli',
  'picker.pinned': 'Fissati',
  'picker.recent': 'Recenti',
  'picker.pin': 'Fissa {model}',
  'picker.unpin': 'Sblocca {model}',
  'picker.none': 'Nessun modello corrisponde a «{query}».',
  'picker.tools': 'strumenti',
  'picker.vision': 'immagini',
  'chat.allModels': 'Tutti i modelli…',
  'files.add': 'Aggiungi file',
  'files.downloadAll': 'Scarica tutto (.zip)',
  'files.clear': 'Elimina tutti i file',
  'files.clearConfirm': 'Eliminare tutti i file da questo dispositivo? Non si può annullare.',
  'files.note': 'I file restano in questo browser. L’assistente può leggerli e scriverne di nuovi.',
  'files.tooLarge': '{name} supera {mb} MB, quindi non è stato aggiunto.',
  'files.tooManyPixels': '{name} supera i {mp} megapixel, quindi non è stato aggiunto.',
  'files.originalNotKept':
    '{name} supera {mb} MB, quindi su questo dispositivo è stato conservato solo il testo: l’originale non è stato salvato.',
  'files.quota': 'In questo browser non c’è più spazio per {name}. Elimina alcuni file e riprova.',
  'files.failed': 'Non è stato possibile salvare {name}.',
  'files.zipTooLarge':
    'I file superano {mb} MB in totale: troppo per un solo archivio in questo browser. Scaricali uno alla volta.',
  'files.zipFailed': 'Non è stato possibile creare l’archivio.',
  'pdf.scanSeen': "Scansione · pagine che l'assistente vede: {shown} di {total}",
  'pdf.scanNoImages':
    "Scansione · questo modello di chat non legge le immagini, quindi l'assistente non la vede",
  'pdf.mixedSeen': "Pagine scansionate che l'assistente vede come immagini: {shown} di {pages}",
  'pdf.mixedNoImages': 'Pagine scansionate che questo modello di chat non può leggere: {pages}',
  'pdf.scanReading': 'Lettura della scansione {name}: pagina {page} di {total}',
  'pdf.scanStop': 'Interrompi',
  'pdf.scanUnreadable':
    'Questo PDF è una scansione e nessuna delle sue pagine è stata letta come immagine.',
  'pdf.scanProtected':
    'Questo PDF è protetto da password o soggetto a restrizioni, quindi le sue pagine scansionate non si possono leggere qui. Una copia salvata senza protezione (ad esempio stampata in PDF) sì.',
  'pdf.scanStopped': 'Interrotto: nulla di {name} è stato allegato.',
  'pdf.failed':
    'Non è stato possibile leggere questo PDF. Potrebbe essere danneggiato, protetto da password o troppo grande.',
  'att.noImages':
    'Il modello della chat non sa leggere le immagini. Scegli un altro modello nelle Impostazioni o descrivi l’immagine a parole.',
  'att.noFiles':
    'Il modello della chat non sa leggere questo tipo di file. Incolla invece il suo testo.',
  'img.title': 'Immagini',
  'img.lead':
    'L’assistente può creare immagini con un modello di immagini di un fornitore collegato. Ogni immagine si paga con la tua chiave.',
  'img.leadOff':
    'L’assistente può creare immagini con un modello di immagini di un fornitore collegato (ogni immagine si paga con la tua chiave), del tuo server o su questo dispositivo.',
  'img.leadServer':
    'L’assistente crea immagini con un modello di immagini del tuo server, {server}. Gira lì: nessun fornitore addebita nulla a una tua chiave.',
  'img.leadGateway':
    'L’assistente crea immagini con un modello per immagini di Workers AI attraverso il vostro Cloudflare AI Gateway. Cloudflare le addebita sul vostro account.',
  'img.leadDevice':
    'L’assistente crea immagini con {model} su questo dispositivo. Gira qui: gratis, e offline una volta scaricato il modello.',
  'img.off': 'Disattivato',
  'img.model': 'Modello di immagini',
  'img.auto': 'Automatico: {model}',
  'img.none':
    'Nessuno dei fornitori collegati può creare immagini qui. Google AI, OpenAI, OpenRouter e Cloudflare AI Gateway possono.',
  'img.noModel': 'Questa chiave {provider} non ha alcun modello di immagini.',
  'img.pictures': 'Quando chiedo un’immagine',
  'img.picturesAsk': 'Chiedimelo',
  'img.picturesGenerate': 'Genera sempre',
  'img.picturesDraw': 'Disegna sempre',
  'img.picturesNote':
    '«Chiedimelo»: una volta per chat, l’assistente chiede se generare un’immagine (usa la quota di immagini di questa chiave) o disegnarla in SVG.',
  'img.picturesNoteServer':
    '«Chiedimelo»: una volta per chat, l’assistente chiede se generare un’immagine (la fa il tuo server) o disegnarla in SVG.',
  'img.picturesNoteGateway':
    'Chiedimelo: una volta per chat, l’assistente chiede se generare un’immagine (la crea il vostro gateway, la addebita Cloudflare) o disegnarla in SVG.',
  'img.picturesNoteDevice':
    '«Chiedimelo»: una volta per chat, l’assistente chiede se generare un’immagine (fatta su questo dispositivo, gratis) o disegnarla in SVG.',
  'img.deviceNote':
    'Le immagini le crea {model} su questo dispositivo: la descrizione non viene inviata da nessuna parte ed è gratis. Un’immagine è di 384 × 384 pixel e richiede qualche minuto; la chat mostra a che punto è, con Interrompi.',
  'img.deviceNoteCpu':
    'Le immagini le crea {model} su questo dispositivo: la descrizione non viene inviata da nessuna parte ed è gratis. Un’immagine è di 512 × 512 pixel e richiede qualche minuto; la chat mostra a che punto è, con Interrompi.',
  'img.deviceNote512':
    'Le immagini le crea {model} su questo dispositivo: la descrizione non viene inviata da nessuna parte ed è gratis. Un’immagine è di 512 × 512 pixel e richiede qualche minuto; la chat mostra a che punto è, con Interrompi.',
  'img.deviceNote1024':
    'Le immagini le crea {model} su questo dispositivo: la descrizione non viene inviata da nessuna parte ed è gratis. Un’immagine è di 1024 × 1024 pixel e richiede qualche minuto; la chat mostra a che punto è, con Interrompi.',
  'img.deviceOffer':
    'Le immagini si possono creare anche su questo dispositivo, senza fornitore e senza inviare nulla: scarica {model} ({size}) qui sotto, poi scegli «{option}» qui sopra. Funziona sul chip grafico e richiede qualche minuto per immagine.',
  'img.deviceModel': 'Modello su questo dispositivo',
  'img.deviceOfferCpu':
    'Le immagini si possono creare anche su questo dispositivo, senza fornitore e senza inviare nulla: scarica {model} ({size}) qui sotto, poi scegli «{option}» qui sopra. Funziona sul processore e richiede qualche minuto per immagine.',
  'img.deviceAbsent':
    'Le immagini devono essere create su questo dispositivo, ma {model} non c’è: eliminato, cancellato dal browser o questo è un altro dispositivo. Scaricalo qui sotto o scegli un fornitore: fino ad allora non si crea alcuna immagine.',
  'img.deviceMaking': 'Immagine in creazione su questo dispositivo: {percent}%',
  'img.deviceLoading': 'Caricamento di {model} su questo dispositivo…',
  'img.references':
    'Per un’immagine di te o di qualcosa che mostri (una foto allegata, un’immagine dei tuoi file), l’assistente invia quell’immagine a {provider} insieme alla descrizione, perché il risultato le somigli.',
  'img.noReferences':
    'Questo modello di immagini lavora solo con le parole: non può usare una foto allegata, quindi un’immagine di te non ti somiglierà.',
  'img.refused': 'L’immagine non è stata creata. {reason}',
  'search.title': 'Ricerca web',
  'search.lead':
    'L’assistente può cercare sul web quando una domanda richiede fatti aggiornati. I risultati compaiono sotto il suo passaggio e la risposta li cita; un risultato si apre in una nuova scheda. L’app stessa non scarica nessuna pagina.',
  'search.on': 'Cerca sul web',
  'search.model': 'Modello che cerca',
  'search.noModel': 'Questa chiave di {provider} non ha nessun modello in grado di cercare.',
  'search.sends':
    'Una ricerca invia a {provider} solo la query scritta dall’assistente - mai la tua conversazione o i tuoi file - con la tua chiave di {provider}.',
  'search.costGoogle':
    'Ogni ricerca è una breve chiamata a Gemini con Google Search. Il piano gratuito di Google consente circa 20 ricerche al giorno per modello e chiave; alcuni modelli, e gli account più recenti, non hanno ricerche gratuite.',
  'search.costAnthropic':
    'Anthropic addebita 10 USD ogni 1.000 ricerche. Un amministratore dell’account può disattivare la ricerca web.',
  'search.costOpenai':
    'OpenAI addebita 10 USD ogni 1.000 ricerche con un modello di ragionamento, 25 USD senza.',
  'search.costOpenrouter':
    'OpenRouter addebita ogni ricerca sui tuoi crediti (circa 0,007 USD con la ricerca Exa), anche con un modello gratuito.',
  'search.costKimi': 'Moonshot AI addebita 0,005 USD per ricerca.',
  'search.costQwen':
    'Model Studio addebita ogni ricerca: 10 USD ogni 1.000 a Singapore, circa 0,57 USD ogni 1.000 a Pechino.',
  'search.tokens':
    'I token del modello di ricerca si aggiungono; contano nel consumo della risposta, le tariffe per ricerca no.',
  'search.failed':
    'La ricerca web non è stata eseguita ({model}). {reason} La risposta è andata avanti senza.',
  'search.quota':
    'La quota di ricerca di questo modello con questa chiave è esaurita per ora ({status}), oppure il piano della chiave non ne prevede.',
  'search.notOffered':
    'Questo modello non è disponibile per questa chiave ({status}): scegli un altro modello per la ricerca.',
  'search.disabled':
    'La ricerca web è disattivata per questo account; il suo amministratore può attivarla.',
  'search.action': 'Impostazioni della ricerca web',
  'voice.title': 'Voce',
  'voice.lead': 'Parlate invece di scrivere e ascoltate le risposte.',
  'voice.stt': 'Dalla voce al testo',
  'voice.sttNone':
    'Nessuno dei vostri fornitori trasforma qui la voce in testo (Google, OpenAI, OpenRouter e Cloudflare AI Gateway sì).',
  'voice.sttModel': 'Modello voce-testo',
  'voice.sttSound':
    'L’audio va a {provider} con la vostra chiave, solo quando usate il microfono o allegate una registrazione. Ciò che sente il microfono non resta su questo dispositivo.',
  'voice.sttCostOpenai': 'OpenAI addebita al minuto di audio: circa $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google addebita l’audio come token di input del modello (circa 25 al secondo); una chiave gratuita ha un limite giornaliero.',
  'voice.sttCostOpenrouter':
    'Su questo dispositivo la registrazione diventa un file WAV; OpenRouter la passa al fornitore del modello scelto, a cui si chiede di scrivere solo ciò che è stato detto. È fatturata come input audio di quel modello, ai prezzi che OpenRouter indica per esso.',
  'voice.dictation': 'Dettatura: il microfono nella casella del messaggio',
  'voice.engine': 'Riconosciuto da',
  'voice.engineProvider': '{provider}, con la vostra chiave',
  'voice.engineGateway': 'Il vostro Cloudflare AI Gateway',
  'voice.engineBrowser': 'Il servizio vocale del browser stesso',
  'voice.engineBrowserNote':
    'Con il servizio del browser la vostra voce va al produttore del browser – Google in Chrome, Apple in Safari – e non a un fornitore che avete collegato.',
  'voice.readTitle': 'Lettura ad alta voce',
  'voice.read': 'Un pulsante Ascolta su ogni risposta',
  'voice.readBy': 'Letto da',
  'voice.readDevice': 'Le voci di questo dispositivo (gratis)',
  'voice.readDeviceNote':
    'La maggior parte delle voci del browser è su questo dispositivo e funziona offline; una voce online (segnata) invia il testo al produttore del browser.',
  'voice.online': 'online',
  'voice.readProvider': 'Una voce di {provider}',
  'voice.readClone': 'La tua voce su questo dispositivo',
  'voice.readModel': 'Un modello vocale su questo dispositivo',
  'voice.cloneNote':
    '{voice} legge l’inglese su questo dispositivo: non viene inviato nulla. Le altre lingue le legge la voce del dispositivo, qui sotto. La prima parte richiede un po’.',
  'voice.modelNote':
    '{model} legge su questo dispositivo con la voce scelta: non viene inviato nulla ed è gratis. Una lingua che non ha la legge la voce del dispositivo qui sotto. Il primo pezzo richiede un po’ di tempo.',
  'voice.cloneOther':
    'La tua voce su questo dispositivo parla solo inglese: questo è stato letto dalla voce del dispositivo.',
  'voice.modelOther': '{model} non parla questa lingua: l’ha letto la voce del dispositivo.',
  'voice.readSends':
    'Il testo della risposta va a {provider} con la vostra chiave ogni volta che premete Ascolta.',
  'voice.readSendsServer':
    'Il testo della risposta va al vostro server, {provider}, ogni volta che premete Ascolta.',
  'voice.readSendsGateway':
    'Il testo della risposta passa dal vostro Cloudflare AI Gateway ogni volta che premete Ascolta.',
  'voice.sttSoundGateway':
    'L’audio passa dal vostro Cloudflare AI Gateway, solo quando usate il microfono o allegate una registrazione. Ciò che sente il microfono non resta su questo dispositivo.',
  'voice.sttCostCloudflare':
    'Workers AI addebita al minuto di audio: circa $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI addebita in base al testo letto: $0.015 (aura-1) o $0.030 (aura-2) ogni mille caratteri.',
  'voice.ttsModel': 'Modello testo-voce',
  'voice.ttsCostOpenai':
    'OpenAI addebita il testo letto: circa $0.015 al minuto (gpt-4o-mini-tts), $15 per milione di caratteri (tts-1).',
  'voice.ttsCostGoogle':
    'Google addebita la voce come token di output del modello; una chiave gratuita ha un limite giornaliero.',
  'voice.voice': 'Voce',
  'voice.voiceDefault': 'quella predefinita del browser',
  'voice.noDeviceVoice':
    'Questo browser non ha una voce per questa lingua: le risposte vengono lette con la sua voce predefinita.',
  'voice.cannotRead':
    'Questo browser non sa leggere ad alta voce. Scegliete la voce di un fornitore o un altro browser.',
  'voice.failed': 'La voce in testo non ha funzionato: {reason}',
  'voice.ttsCostLocal': 'Gratis: legge il tuo server.',
  'voice.readFallback':
    'Il tuo server non ha risposto, quindi questa risposta viene letta con la voce di questo dispositivo.',
  'voice.readReplaced':
    '{provider} al momento non ha una voce disponibile, quindi questa risposta viene letta con un’altra voce.',
  'voice.readFailed': 'La lettura ad alta voce non ha funzionato: {reason}',
  'voice.notTranscript':
    'Il modello non ha risposto con una trascrizione di ciò che è stato detto: scegliete un altro modello da voce a testo in Impostazioni → Voce.',
  'voice.unreadable': 'Questo browser non è riuscito a leggere la registrazione.',
  'voice.tooLong': 'La registrazione dura più di 5 minuti.',
  'voice.pendingStt':
    'La trascrizione vocale usa {model}, che non è ancora su questo dispositivo: la dettatura e la modalità «A turni» sono disattivate finché non lo scarichi.',
  'voice.pendingRead':
    'La lettura ad alta voce usa {model}, che non è ancora su questo dispositivo: finché non lo scarichi, leggono le voci del dispositivo.',
  'voice.pendingSetup':
    '{model}, scelto in Impostazioni → Voce, non può funzionare su questo dispositivo: scegli lì un altro modello.',
  'voice.pendingAction': 'Impostazioni voce',
  'talk.title': 'Conversazione',
  'talk.lead':
    'Parli a mani libere: l’assistente ascolta, risponde ad alta voce e ascolta di nuovo. Ciò che viene detto resta nella chat come testo. L’audio non viene conservato.',
  'talk.on': 'Conversazione vocale',
  'talk.way': 'Come parlare',
  'talk.wayLive': 'Streaming di Google AI',
  'talk.wayChain': 'Riconoscimento e lettura ad alta voce',
  'talk.price': 'Circa {price} al minuto',
  'talk.priceUnder': 'Meno di {price} al minuto',
  'talk.soundLive':
    'L’audio viene trasmesso a Google AI con la sua chiave e Google risponde ad alta voce.',
  'talk.soundSent': 'L’audio viene inviato a {provider} con la sua chiave per trascriverlo.',
  'talk.soundServer': 'L’audio viene inviato al suo server, {provider}, per trascriverlo.',
  'talk.soundGateway': 'L’audio passa per il suo Cloudflare AI Gateway per essere trascritto.',
  'talk.soundHere':
    'Il parlato viene riconosciuto su questo dispositivo e il suo audio non viene inviato da nessuna parte.',
  'talk.readBy': '{provider} legge le risposte ad alta voce e ne riceve il testo.',
  'talk.readBrowser': 'Le voci del suo browser leggono le risposte.',
  'talk.readHere': 'Un modello vocale su questo dispositivo legge le risposte.',
  'talk.none':
    'Per parlare qui, colleghi Google AI o un fornitore che riconosce il parlato, oppure scarichi un modello vocale.',
  'talk.name': 'Nome dell’assistente',
  'talk.nameHint': 'Può chiamarlo così. Vuoto: nessun nome.',
  'talk.silence': 'Termina dopo un silenzio di',
  'talk.max': 'Conversazione più lunga',
  'talk.minutes': '{count} min',
  'talk.strict': 'Per il «sì» a voce serve anche un numero',
  'talk.strictHint':
    'In una conversazione dica «sì» e il numero che sente; a turni, la consente solo un pulsante.',
  'talk.needsPress': 'Questo lo consente solo un pulsante: un «sì» a voce non basta.',
  'talk.bargeIn': 'Interrompere la lettura con la voce',
  'talk.bargeInOff': 'Disattivata',
  'talk.bargeInOffHint':
    'Il microfono è chiuso mentre viene letta una risposta. Il pulsante di stop termina la lettura.',
  'talk.bargeInAuto': 'Intelligente',
  'talk.bargeInAutoHint':
    'Continui a parlare per un secondo o due per fermare la lettura e parli quando l’app torna ad ascoltare: quello che dice sopra la lettura non viene inviato. Una sola parola breve può non bastare, e una voce appena più forte dell’altoparlante può non fermarla affatto. Con alcune voci, come quelle del dispositivo, non può distinguere la sua voce dalla lettura: il microfono allora resta chiuso. Quando l’audio della lettura torna con molto ritardo, come con molti altoparlanti Bluetooth, la voce non la ferma: usi il pulsante di arresto.',
  'talk.bargeInAlways': 'Sempre',
  'talk.bargeInAlwaysHint': 'Con le cuffie. Dall’altoparlante l’assistente sente se stesso.',
  'talk.tasks': 'Più cose insieme',
  'talk.tasksHint':
    'Fino a 3 attività lavorano in background mentre parla. Ognuna chiede prima di modificare qualcosa, e può chiedere a che punto è o fermarla. Disattivato: una cosa alla volta.',
  'talk.tasksHintOne':
    'Le attività lavorano in background mentre parla, una alla volta: le altre aspettano il proprio turno. Ognuna chiede prima di modificare qualcosa, e può chiedere a che punto è o fermarla.',
  'talk.taskTokens': 'Budget di token delle attività',
  'talk.taskTokensHint':
    'Per tutte le attività di una conversazione insieme. Quando è esaurito, le viene chiesto se continuare.',
  'talk.tokens': '{tokens} token',
  'talk.tokensNone': 'Nessun limite',
  'talk.autopilot': 'Pilota automatico nelle conversazioni',
  'talk.autopilotHint':
    'Le azioni vengono eseguite senza domande, anche quelle irreversibili. Un avviso compare una volta.',
  'talk.consentTitle': 'Inviare l’audio a {provider}?',
  'talk.consentKept':
    'L’audio non viene conservato. Ciò che è stato detto diventa normali messaggi della chat.',
  'talk.consentAllow': 'Consenti e avvia',
  'talk.autoTitle': 'In pilota automatico',
  'talk.autoSoon': 'Viene eseguito dopo l’annuncio se lei non parla. Dica «{stop}» per annullare.',
  'talk.autoIn': 'Viene eseguito tra {seconds} s se lei non parla. Dica «{stop}» per annullare.',
  'talk.stop': 'Ferma',
  'talk.errorKey':
    'La chiave di {provider} manca o è stata rifiutata. La controlli in «Fornitori».',
  'talk.errorOffline': 'Lei è offline. Per una conversazione serve la connessione.',
  'talk.errorStart': 'Impossibile avviare la conversazione.',
  'talk.modes':
    'Ogni modalità vocale si attiva con il proprio pulsante sotto il campo del messaggio. Qui si vede su cosa funziona ciascuna.',
  'talk.change': 'Modifica',
  'set.title': 'Impostazioni',
  'set.back': 'Torna alla chat',
  'set.closeConfirm': 'Chiudere senza salvare? Ciò che hai scritto nel modulo andrà perso.',
  'set.language': 'Lingua',
  'set.languageAuto': 'Automatica: {language}',
  'set.appearance': 'Aspetto',
  'set.appearanceStandard': 'Standard',
  'set.appearanceGlass': 'Vetro',
  'set.appearancePaper': 'Carta',
  'set.appearanceContrast': 'Contrasto elevato',
  'set.appearanceNote':
    'Il vetro diventa opaco da solo quando il dispositivo chiede meno trasparenza o più contrasto.',
  'set.providers': 'Fornitori',
  'set.operator': 'Risponde nella chat',
  'set.useForChat': 'Usa nella chat',
  'set.connected': 'Collegato',
  'set.connect': 'Collega',
  'set.recheck': 'Verifica la chiave',
  'set.replaceKey': 'Sostituisci la chiave',
  'set.keyOk': 'La chiave funziona.',
  'set.remove': 'Rimuovi la chiave',
  'set.removeConfirm': 'Rimuovere la chiave di {provider} da questo dispositivo?',
  'set.models': 'Modelli',
  'set.subagents': 'Agenti di supporto',
  'set.subagentsLead':
    "L'assistente può avviare degli aiutanti per parti di un compito. Usano gli stessi modelli, consumano il budget di questa chat e chiedono prima di apportare modifiche, come l'assistente.",
  'set.tools': 'Strumenti',
  'set.toolsLead': 'Quello che l’assistente sa fare da sé. Ciò che disattivate non lo riceve.',
  'set.runJs': 'Eseguire JavaScript',
  'set.runJsLead': 'Calcoli esatti, date e analisi dei dati. Senza accesso alla rete.',
  'set.runSql': 'Tabelle SQL',
  'set.runSqlLead':
    'Un database in memoria per totali, raggruppamenti e classifiche. Dura un’attività.',
  'set.workspace': 'File',
  'set.workspaceLead':
    'L’assistente legge i vostri file e ne salva di nuovi. Restano su questo dispositivo. Disattivarlo non elimina nulla.',
  'set.webFetch': 'Lettura dei siti',
  'set.webFetchLead': 'L’assistente apre le pagine e le legge.',
  'set.hosts': 'Indirizzo del sito',
  'set.hostsNote':
    '{wildcard} comprende i sottodomini. Da un browser si possono leggere solo i siti che lo consentono.',
  'set.hostsNoteAccess':
    '{wildcard} comprende i sottodomini. Si possono leggere solo i siti che lo consentono o su cui avete consentito l’estensione.',
  'set.hostsSecret': 'Sembra una password o una chiave.',
  'set.onlyAllowed': 'Solo quelli consentiti',
  'set.anySite': 'Qualsiasi',
  'set.anySiteWarn':
    'L’assistente può allora leggere qualsiasi sito pubblico, e una pagina può contenere testo scritto per guidarlo.',
  'set.hostBad': 'Inserite l’indirizzo di un sito, per esempio en.wikipedia.org.',
  'set.hostDuplicate': '{host} è già nell’elenco.',
  'set.hostsFull': 'L’elenco è pieno. Rimuovete un sito per aggiungerne un altro.',
  'set.hostLast':
    'L’ultimo sito resta nell’elenco. Per non leggere nessun sito, disattivate la lettura.',
  'set.hostsAsk': 'Se serve un sito che non è nell’elenco, l’assistente lo chiede nella chat.',
  'set.siteFromChat': 'aggiunto dalla chat',
  'set.keyAdd': 'Aggiungi una chiave',
  'set.keyAddSite': 'Aggiungi un sito con chiave',
  'set.keySites': 'Siti con chiave',
  'set.keyHeaders': 'Chiave aggiunta: {names}',
  'set.keyMissing': 'Manca la chiave',
  'set.keyWrites': 'Può modificare i dati',
  'set.keyListed': 'Il sito compare da solo nell’elenco di quelli consentiti.',
  'set.keyHow': 'Come inviarla',
  'set.keyBearer': 'Token Bearer',
  'set.keyCustom': 'Intestazione personalizzata',
  'set.keyToken': 'Token',
  'set.keySaved': 'Salvato',
  'set.keyReplace': 'Per sostituirlo, digitatene uno nuovo.',
  'set.keyPrivate': 'L’assistente non vede la chiave. Viene inviata solo a {host}.',
  'set.keyPrivateSite': 'L’assistente non vede la chiave. Viene inviata solo a questo sito.',
  'set.keyCors': 'Qui funzionano solo i servizi che accettano richieste da un browser.',
  'set.keyCorsAccess':
    'Per un servizio che non accetta richieste da un browser, aprite il suo sito in una scheda e consentite lì l’estensione.',
  'set.keyMoreHeader': 'Aggiungi un’altra intestazione',
  'set.keyRemoveHeader': 'Rimuovi l’intestazione',
  'set.keyWrite': 'Consenti di modificare i dati',
  'set.keyWriteNote':
    'Altrimenti l’assistente può solo leggere. Le modifiche si confermano secondo le normali regole della chat.',
  'set.keyDeleteSite': 'Elimina il sito',
  'set.keyDelete': 'Elimina la chiave',
  'set.keyDeleteAsk': 'Eliminare {host}? Viene eliminata anche la chiave.',
  'set.keyDeleteLast':
    '{host} è l’unico sito consentito, quindi resta nell’elenco. Viene eliminata solo la chiave.',
  'set.keyBadHost': 'Digitate un solo indirizzo esatto, come api.example.com, senza *.',
  'set.keyHasOne': '{host} ha già una chiave.',
  'set.keyTooMany': 'Non più di {max} siti possono avere una chiave.',
  'set.keyNoToken': 'Digitate il token.',
  'set.keyNoName': 'Digitate il nome dell’intestazione.',
  'set.keyBadName': '{name} non è un nome di intestazione.',
  'set.keyRefusedName': 'Il browser non permette di impostare {name}.',
  'set.keyTwice': '{name} compare due volte.',
  'set.keyNoValue': 'Digitate il valore dell’intestazione.',
  'set.keyBadValue': 'Un valore è una riga di lettere latine, cifre e segni.',
  'set.keyManyHeaders': 'Non più di {max} intestazioni per sito.',
  'set.keyNotSaved': 'Impossibile salvare la chiave.',
  'chat.siteBlocked':
    '{host} non ha risposto al browser. Qui funzionano solo i servizi che accettano richieste da un browser; il sito potrebbe anche non essere raggiungibile.',
  'chat.siteBlockedAccess':
    '{host} non ha risposto. Se non accetta richieste da un browser, apritelo in una scheda e consentite lì l’estensione; il sito potrebbe anche non essere raggiungibile.',
  'chat.siteBlockedWrite':
    'La modifica potrebbe essere stata fatta comunque: controllate sul sito prima di riprovare.',
  'set.siteListFull':
    'L’elenco dei siti è pieno, quindi {host} non è stato salvato. Per ora l’assistente può leggerlo, più avanti lo chiederà di nuovo.',
  'set.siteNotSaved':
    'Non è stato possibile aggiungere {host} all’elenco dei siti. Per ora l’assistente può leggerlo, più avanti lo chiederà di nuovo.',
  'set.ask': 'Domande per voi',
  'set.askLead': 'L’assistente può chiedervi un chiarimento quando gli manca qualcosa.',
  'set.approvals': 'Conferme',
  'set.approvalsLead': 'Quando chiedere prima di un’azione. Lo stesso si cambia nella chat.',
  'set.data': 'I tuoi dati',
  'set.dataText':
    'Chiavi, chat e impostazioni restano in questo browser. I tuoi messaggi vanno solo ai fornitori i cui modelli rispondono nella chat, ciascuno con la propria chiave.',
  'set.dataFiles':
    'Anche i file che aggiungi e quelli che scrive l’assistente restano in questo browser e vengono eliminati con tutto il resto.',
  'set.deleteAll': 'Elimina tutto da questo dispositivo',
  'set.deleteAllText':
    'Rimuove da questo browser le tue chiavi, chat, elenchi di modelli e impostazioni, e la copia offline dell’app. I fornitori non ne conservano nulla.',
  'set.deleteAllConfirm':
    'Eliminare chiavi, chat, elenchi di modelli e impostazioni da questo dispositivo? Non si può annullare.',
  'legal.note': "Gratuito e open source, fornito così com'è, senza garanzia.",
  'legal.terms': "Condizioni d'uso",
  'legal.support': 'Sostenere il progetto',
  'set.deleteAllGo': 'Elimina tutto',
  'set.deleteHeld':
    'Non è ancora stato eliminato tutto: i tuoi dati sono ancora in uso. Chiudi le altre schede e finestre dell’app e l’eliminazione si completerà da sola.',
  'bk.backUpFirst': 'Prima fai un backup',
  'bk.title': 'Backup',
  'bk.lead':
    'Un solo file con le tue chat, impostazioni, modelli scelti, skill e server MCP – e, se vuoi, i tuoi file e le tue chiavi. Conservalo fuori da questo browser: in File, su un cloud o su un computer.',
  'bk.ios':
    'Su iPhone e iPad ogni copia dell’app nella schermata Home ha chiavi, chat e file suoi: una copia aggiunta di nuovo parte vuota, e rimuovere una copia cancella ciò che contiene. Per passare a una copia nuova, fai un backup in quella vecchia e ripristinalo in quella nuova.',
  'bk.last': 'Ultimo backup: {date}',
  'bk.never': 'Ultimo backup: mai',
  'bk.backUp': 'Fai un backup',
  'bk.restore': 'Ripristina da un backup',
  'bk.start': 'Arrivi da un’altra copia dell’app? Ripristina qui il suo backup.',
  'bk.includeFiles': 'Includi i file',
  'bk.filesCount': 'File: {count}, {size}',
  'bk.passphraseTitle': 'Chiavi (facoltativo)',
  'bk.passphrase': 'Passphrase',
  'bk.passphraseAgain': 'Ripeti la passphrase',
  'bk.passphraseHint':
    'Almeno {min} caratteri. Alcune parole senza legame tra loro sono facili da ricordare e difficili da indovinare.',
  'bk.strength.weak': 'Robustezza: bassa',
  'bk.strength.fair': 'Robustezza: media',
  'bk.strength.strong': 'Robustezza: alta',
  'bk.noKeys':
    'Senza passphrase le chiavi non sono in questo backup – dopo il ripristino le inserirai di nuovo.',
  'bk.withKeys':
    'Le tue chiavi e i valori delle intestazioni MCP entrano nel backup, cifrati con questa passphrase. Senza di essa nessuno può leggerli, nemmeno questa app. Conserva la passphrase separata dal file.',
  'bk.oauthNote':
    'Gli accessi ai server MCP non sono mai in un backup: dopo il ripristino, accedi di nuovo.',
  'bk.download': 'Scarica il backup',
  'bk.saved': 'Salvato come {name}. Conservalo fuori da questo browser.',
  'bk.err.short': 'La passphrase è più corta di {min} caratteri.',
  'bk.err.mismatch': 'Le due passphrase non coincidono.',
  'bk.err.files':
    'I tuoi file superano in tutto {mb} MB: troppo per un backup. Togli la spunta a «Includi i file» o elimina prima qualche file.',
  'bk.err.failed': 'Non è stato possibile fare il backup. Non è stato salvato nulla.',
  'bk.restoreLead':
    'Scegli un file di backup fatto da questa app. Non viene scritto nulla prima che tu abbia visto cosa contiene.',
  'bk.choose': 'Scegli il file di backup',
  'bk.made': 'Fatto il {date}.',
  'bk.part.chats': 'Chat: {count}',
  'bk.part.settings': 'Impostazioni (le tue vengono sostituite)',
  'bk.part.settingsOver': 'Impostazioni (quelle nel backup sostituiscono le tue)',
  'bk.part.models': 'Modelli scelti: {count}',
  'bk.part.skills': 'Skill: {count}',
  'bk.part.mcp': 'Server MCP: {count}',
  'bk.part.memory': 'Note: {count}',
  'bk.part.lessons': 'Lezioni: {count}',
  'bk.part.bad': 'Questa parte non ha superato i controlli e viene lasciata fuori.',
  'bk.replaceSkills': 'Sostituisci le mie skill con lo stesso nome: {names}',
  'bk.fl.lead': "Creato dall'app Flutter. Ciò che questa app non ha resta fuori:",
  'bk.fl.chatSource': 'Chat con un agente su un server, tornano come chat normali: {count}',
  'bk.fl.skillBuiltin': 'Skill con il nome di una skill integrata qui: {count}',
  'bk.fl.sse': 'Server MCP sul vecchio protocollo HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'Il modello di chat di quel dispositivo: scaricane uno qui.',
  'bk.fl.backend': "Il server dell'agente: qui non è un fornitore.",
  'bk.fl.look': 'Il suo aspetto: questa app mantiene il proprio.',
  'bk.fl.server': "L'indirizzo del tuo server torna solo con le chiavi.",
  'bk.fl.gateway': "L'indirizzo del gateway torna solo con le chiavi.",
  'bk.fl.settings':
    "Gli interruttori propri dell'app Flutter, la sua finestra di contesto e i giri per passo, la voce di quel dispositivo e i modelli digitati a mano.",
  'bk.fl.keysLeft': 'Chiavi senza fornitore qui, escluse: {count}',
  'bk.unread': 'Esclusi, perché un ripristino non può riprenderli: {count}',
  'bk.leftOut': 'Non sono nel file, perché un ripristino non li riprenderebbe ({count}): {names}',
  'bk.merge':
    'Chat e file si aggiungono ai tuoi, e nulla di tuo viene sovrascritto. Una chat presente in entrambi resta nella versione più recente.',
  'bk.keysInside': 'Le chiavi sono in questo backup, protette da una passphrase.',
  'bk.keysOutside': 'Le chiavi non sono in questo backup – le inserirai di nuovo.',
  'bk.keysPassphrase': 'Passphrase del backup',
  'bk.restoreNow': 'Ripristina',
  'bk.restoreNoKeys': 'Ripristina senza le chiavi',
  'bk.err.notBackup': 'Questo file non è un backup di questa app.',
  'bk.err.damaged':
    'Questo backup è danneggiato o è stato modificato, quindi non si può leggere. Non è stato ripristinato nulla.',
  'bk.err.tooLarge': 'Questo file è più grande di quanto possa essere un backup di questa app.',
  'bk.err.newer':
    'Questo backup è stato fatto da una versione più recente dell’app. Ricarica l’app per aggiornarla e riprova.',
  'bk.err.needPassphrase': 'Inserisci la passphrase del backup, oppure ripristina senza le chiavi.',
  'bk.err.passphrase':
    'Questa passphrase non apre le chiavi di questo backup. Non è stato ripristinato nulla.',
  'bk.err.write':
    'non è stato possibile scrivere questa parte (lo spazio è pieno?) e non ne è stato tenuto nulla.',
  'bk.done': 'Ripristinato. Riavvia l’app per vedere tutto.',
  'bk.res.chats': 'Chat: aggiunte {added}, aggiornate {updated}, lasciate com’erano {kept}.',
  'bk.res.files':
    'File: aggiunti {added} (di cui {renamed} accanto a un file con lo stesso nome), già presenti {same}.',
  'bk.res.skills': 'Skill: aggiunte {added}, sostituite {replaced}, tue tenute {kept}.',
  'bk.res.mcp': 'Server MCP: aggiunti {added}, già presenti {kept}.',
  'bk.res.mcpAllow':
    'I server MCP ripristinati riportano «Consenti sempre» per alcuni loro strumenti ({count}). Controllali in Impostazioni, Server MCP.',
  'bk.res.memory': 'Note: {added} aggiunte, {kept} c’erano già.',
  'bk.res.memoryFull': 'Le note sono al completo: {count} lasciate fuori.',
  'bk.res.lessons': 'Lezioni: {added} aggiunte, {kept} c’erano già.',
  'bk.res.lessonsFull': 'Le lezioni sono al completo: {count} lasciate fuori.',
  'bk.res.models': 'Modelli scelti: ripristinati.',
  'bk.res.settings': 'Impostazioni: ripristinate.',
  'bk.res.keys': 'Chiavi: ripristinate {added}, tenute {kept} (questo dispositivo ha le sue).',
  'bk.res.noKeys':
    'Non è stata ripristinata nessuna chiave: inseriscile di nuovo in Impostazioni, Fornitori.',
  'bk.res.signIn': 'Server MCP con accesso: accedi di nuovo in Impostazioni, Server MCP.',
  'bk.res.noHeaders':
    'I server MCP i cui valori di intestazione non erano nel backup non possono connettersi: rimuovili e aggiungili di nuovo con i loro valori.',
  'bk.restart': 'Riavvia l’app',
  // ── skills and MCP servers ──
  'set.tabApp': 'App e dati',
  'own.title': 'Una voce tua',
  'own.lead':
    'Le risposte possono essere lette con una voce tua: il tuo server ({server}) la crea da una breve registrazione tua, o usa una voce che ha già. La registrazione va solo a quel server, a {url}, e da nessun’altra parte.',
  'own.needServer':
    'Collega prima «{server}» (Impostazioni → Fornitori) per aggiungere una voce tua.',
  'own.how': 'Come',
  'own.howVllm': 'Crearla da una registrazione (vLLM-Omni)',
  'own.howChatterbox': 'Crearla da una registrazione (Chatterbox TTS API)',
  'own.howNamed': 'Una voce che il mio server ha già',
  'own.name': 'Nome della voce',
  'own.nameHint': 'Lettere, cifre, spazi, punti, trattini o trattini bassi; fino a 40.',
  'own.errTaken': 'Hai già una voce con questo nome.',
  'own.consent': 'Usa solo la tua voce, o quella di chi ti ha permesso di copiarla.',
  'own.chatHint': 'Oppure nella chat: allega un file audio e chiedi «fai la mia voce da questo».',
  'own.madeRecord': 'Voce {name} creata dalla tua registrazione su {server}.',
  'own.record': 'Registra',
  'own.stop': 'Ferma',
  'own.pick': 'Scegli un file audio',
  'own.clipHint': 'Fino a {seconds} secondi, in un luogo silenzioso; al massimo 10 MB.',
  'own.clipReady': 'Registrazione pronta ({size}). Viene inviata solo quando crei la voce.',
  'own.keep': 'Conserva la registrazione su questo dispositivo',
  'own.keepHint':
    'Spento: la registrazione sparisce appena creata la voce. Acceso: conservata solo in questo browser (mai in un backup) ed eliminata con la voce.',
  'own.create': 'Crea la voce',
  'own.add': 'Aggiungi la voce',
  'own.created': 'La voce {name} è pronta. Sceglila sopra, sotto Voce.',
  'own.createdNotKept':
    'La voce {name} è pronta, ma questo browser non ha potuto conservare la registrazione.',
  'own.failed': 'La voce non è stata creata. {reason}',
  'own.errName':
    'Dai un nome alla voce: lettere, cifre, spazi, punti, trattini o trattini bassi, fino a 40.',
  'own.errClip': 'Registra una clip o scegli un file audio fino a 10 MB.',
  'own.micRefused': 'Il microfono non è stato consentito.',
  'own.cloned': '{name} (clonata)',
  'own.onServer': '{name} (sul tuo server)',
  'own.kept': 'registrazione conservata qui',
  'own.deleteAsk':
    'Eliminare {name}? La sua registrazione viene eliminata qui e al tuo server si chiede di eliminare la voce.',
  'own.deleted': '{name} è eliminata, qui e sul tuo server.',
  'own.deletedNamed': '{name} è tolta da questo elenco; la voce resta sul tuo server.',
  'own.deleteUnreached':
    '{name} è eliminata qui, ma il tuo server non ha risposto: la voce potrebbe essere ancora lì.',
  'dv.title': 'La tua voce su questo dispositivo',
  'dv.lead':
    'Crea una voce da pochi secondi di una tua clip e ascolta le risposte con essa: fatta qui, sul chip grafico, da Chatterbox. La clip resta su questo dispositivo e non viene mai inviata. Solo inglese.',
  'dv.leadMany':
    'Crea una voce da pochi secondi di una tua clip e ascolta le risposte con essa: fatta qui, sul chip grafico, da Chatterbox. La clip resta su questo dispositivo e non viene mai inviata.',
  'dv.model': 'Modello che crea la voce',
  'dv.clipReady': 'Clip pronta ({size}). Resta su questo dispositivo.',
  'dv.created': 'La voce {name} è pronta. Scegli «{option}» in Lettura ad alta voce, qui sopra.',
  'dv.notKept': 'La voce non è stata creata: questo browser non ha potuto conservare la clip.',
  'dv.deleted': '{name} e la sua clip sono stati eliminati da questo dispositivo.',
  'dv.deleteAsk': 'Eliminare {name} e la sua clip da questo dispositivo?',
  'common.cancel': 'Annulla',
  'common.close': 'Chiudi',
  'common.delete': 'Elimina',
  'common.dismiss': 'Chiudi',
  'common.working': 'Al lavoro…',
  'tune.title': 'Impostazioni fini',
  'tune.openFor': 'Impostazioni fini di {model}',
  'tune.lead':
    'Avanzate. L’app imposta tutto questo da sola: cambia un campo solo se questo modello non funziona bene. Ogni campo dice cosa dà Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Salva',
  'tune.reset': 'Torna ad Auto',
  'tune.resetAll': 'Riporta tutto su Auto',
  'tune.errNumber': 'Scrivi un numero intero.',
  'tune.errRange': 'Usa un numero da {min} a {max}.',
  'tune.window': 'Finestra di contesto (token)',
  'tune.windowNote':
    'Quanto legge il modello in una volta. La conversazione vi viene adattata e compattata prima che sia piena.',
  'tune.srcProvider': 'Auto: ~{tokens} (dal fornitore).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (presunta: il server non ne indica nessuna). Indica la finestra con cui il server lo esegue.',
  'tune.srcDevice': '{tokens} (su questo dispositivo: fissata dal modello, non qui).',
  'tune.windowClamped':
    'Il fornitore indica ~{tokens}: una finestra più grande verrebbe rifiutata, quindi si usa ~{tokens}.',
  'tune.thinking': 'Ragionamento',
  'tune.thinkingNote':
    'I token di ragionamento si pagano come output: un livello più alto aiuta nei compiti difficili, costa di più e richiede più tempo.',
  'tune.thinkAutoOn': 'Auto: questo modello ragiona per impostazione propria.',
  'tune.thinkAutoOff': 'Auto: non si chiede nulla; decide il fornitore.',
  'tune.optOff': 'Disattivato',
  'tune.optLow': 'Basso',
  'tune.optMedium': 'Medio',
  'tune.optHigh': 'Alto',
  'tune.optBudget': 'Un budget di token',
  'tune.budget': 'Budget di ragionamento (token)',
  'tune.budgetNote':
    'Anthropic e Gemini accettano un budget esatto; gli altri fornitori ragionano su Alto.',
  'tune.budgetTooBig':
    'Questo budget non ci sta (deve essere inferiore a {tokens}): si usa «{high}».',
  'tune.cap': 'Limite di output di una chiamata (token)',
  'tune.capNote':
    'Il massimo che una chiamata può scrivere. Una risposta o un file lungo ne richiede di più.',
  'tune.capAuto':
    'Auto: circa {answer} per una risposta e {step} per un passo (una quota della finestra).',
  'tune.capAutoThinks':
    'Auto: nessun limite mentre il modello ragiona; vale il limite del fornitore.',
  'tune.capClamped': 'Oltre la finestra (~{tokens}): si usa ~{tokens}.',
  'tune.tools': 'Chiamate agli strumenti',
  'tune.toolsNote':
    'Native: le chiamate di funzione del modello stesso. Tramite istruzioni: JSON nel testo, che ogni modello sa scrivere.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Avanzate',
  'adv.lead':
    'Come l’agente elabora una risposta. Auto è ciò che l’app fa da sola; cambia queste voci solo se serve.',
  'adv.compaction': 'Compatta le conversazioni lunghe',
  'adv.compactionNote':
    'Prima che la finestra sia piena, la parte precedente viene riassunta. Disattivato: una chat lunga si ferma quando non ci sta più.',
  'adv.threshold': 'Compatta al (% della finestra)',
  'adv.thresholdAuto': 'Auto: {value}%. Più basso compatta prima, e costa un riassunto più spesso.',
  'adv.summariser': 'Chi scrive i riassunti',
  'adv.summariserAuto': 'Auto: il modello che scrive le risposte ({model}).',
  'adv.loopNote':
    'Limiti di una risposta. Un’esecuzione che ne raggiunge uno si ferma al passo successivo e risponde comunque.',
  'adv.maxPlanSteps': 'Passi in un piano',
  'adv.maxIterations': 'Passi eseguiti per risposta',
  'adv.maxRevisions': 'Revisioni del piano per risposta',
  'adv.maxToolCalls': 'Chiamate agli strumenti per risposta',
  'adv.helpersPerRun': 'Altri modelli consultati per risposta',
  'adv.stepTimeout': 'Tempo massimo di un passo (secondi)',
  'adv.maxTotalTokens': 'Budget di token per risposta',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'nessun limite',
  'device.title': 'Modelli su questo dispositivo',
  'device.lead':
    'Modelli che girano in questo browser, su questo dispositivo. Ciascuno si scarica una volta - da Hugging Face, e il codice dei modelli di chat anche da GitHub - e poi funziona anche offline.',
  'device.chatNote':
    'Gira sul chip grafico del dispositivo (WebGPU). Più piccolo e lento dei modelli nel cloud, con una memoria breve della chat. Solo chat: niente immagini, ricerca web o voce tramite esso.',
  'device.checking': 'Verifica di cosa può eseguire questo dispositivo…',
  'device.noWebgpu':
    'I modelli che hanno bisogno del chip grafico - i modelli di chat e Whisper large v3 turbo - non possono funzionare in questo browser: non ha WebGPU. Ce l’hanno Chrome ed Edge recenti e Safari 26. Non è stato scaricato nulla. La dettatura e la ricerca per significato, qui sotto, funzionano anche senza.',
  'device.noAdapter':
    'I modelli che hanno bisogno del chip grafico - i modelli di chat e Whisper large v3 turbo - non possono funzionare qui: questo browser ha WebGPU, ma nessun chip grafico che possa usare (forse è disattivato, o il chip non è supportato). Non è stato scaricato nulla. La dettatura e la ricerca per significato, qui sotto, funzionano anche senza.',
  'device.memoryUnknown':
    'Questo browser non dice quanta memoria ha il dispositivo, quindi sono offerti solo i modelli che richiedono al massimo {limit} di memoria grafica.',
  'device.size': 'Download di {size} · richiede {memory} di memoria grafica',
  'device.bits': 'versione a {bits} bit',
  'device.window1k': 'memoria breve: 1.024 token',
  'device.math32': 'la versione per chip grafici senza numeri a 16 bit',
  'device.noF16':
    'Non su questo dispositivo: il suo chip grafico non ha i numeri a 16 bit di cui questa versione ha bisogno.',
  'device.tooBig': 'Troppo grande per la memoria di questo dispositivo.',
  'device.window': 'contesto di ~{window} token su questo dispositivo',
  'device.windowTooSmall':
    'Non per la chat: la sua finestra di ~{window} token è troppo piccola per le istruzioni e gli strumenti dell’assistente (ne servono {need}).',
  'device.windowMemory':
    'Non per la chat su questo dispositivo: la sua memoria grafica regge per questo modello una finestra di soli ~{window} token, e all’assistente ne servono {need}.',
  'device.unknownRow':
    'Non offerto qui: il browser non dice se il dispositivo ha abbastanza memoria per questo modello.',
  'device.showAll': 'Mostra tutti i modelli',
  'device.download': 'Scarica',
  'device.resume': 'Riprendi il download',
  'device.downloaded': 'Sul dispositivo',
  'device.partial': 'Scaricato in parte',
  'device.progress': 'Download e avvio: {percent}%',
  'device.stop': 'Ferma il download',
  'device.stopped':
    'Fermato. Ciò che è stato scaricato resta sul dispositivo: riprendere scarica solo il resto.',
  'device.failed': 'Non è stato possibile avviare il modello su questo dispositivo.',
  'device.failedNetwork':
    'Il download si è interrotto (la connessione o il server). Ciò che è stato scaricato resta: riprendere scarica solo il resto.',
  'device.failedGpu':
    'Il chip grafico di questo dispositivo non è riuscito a eseguire il modello (poca memoria, o non supportato). Prova un modello più piccolo.',
  'device.ready': '{model} è pronto: risponde su questo dispositivo.',
  'device.kept': 'Questo browser conserva il modello finché non lo elimini.',
  'device.mayEvict':
    'Il browser non ha promesso di conservarlo: se sul dispositivo manca spazio può eliminare il modello; in quel caso scaricalo di nuovo qui.',
  'device.continue': 'Continua',
  'device.delete': 'Elimina il modello',
  'device.deleteConfirm':
    'Eliminare {model} da questo dispositivo? Riscaricarlo scarica di nuovo tutto.',
  'device.consentTitle': 'Scaricare {model}?',
  'device.consentText':
    'Verranno scaricati circa {size} da {hosts} (i file del modello e la sua libreria) e tenuti su questo dispositivo, in questo browser: con una connessione a consumo costa dati. Dopo, questo modello risponde sul dispositivo: ciò che gli scrivi non viene inviato da nessuna parte. L’app invia comunque ciò che hai attivato: modelli di altri fornitori, i tuoi server MCP, la ricerca web. Puoi eliminare il modello qui in qualsiasi momento.',
  'device.consentRuntime':
    'L’app conserva anche il suo motore di chat su questo dispositivo ({size}), così il modello continua a funzionare offline dopo un aggiornamento dell’app. Viene eliminato con l’ultimo modello.',
  'device.consentLicence': 'Scaricandolo accetti la licenza del modello:',
  'device.licenceLabel': 'La sua licenza:',
  'device.nonCommercial':
    'Non per uso commerciale: la sua licenza consente solo ricerca e valutazione.',
  'device.commercialLimited':
    'Uso commerciale solo per organizzazioni con meno di 10 milioni di dollari di fatturato annuo (secondo la sua licenza).',
  'device.licenceOnCard': 'leggila nella scheda del modello',
  'device.consentOk': 'Scarica {size}',
  'device.remove': 'Rimuovi, con i modelli',
  'device.removeConfirm':
    'Rimuovere «Chat su questo dispositivo» ed eliminare tutti i modelli scaricati su questo dispositivo?',
  'mem.title': 'Memoria',
  'mem.lead':
    'La memoria propria dell’assistente, conservata su questo dispositivo. L’assistente la scrive da sé: note su ciò che servirà in una chat successiva – i tuoi progetti, le decisioni prese, ciò che preferisci – e lezioni su come si fanno le cose qui. Le note vanno con ogni richiesta al modello che risponde; una lezione solo quando l’assistente la sceglie (fino ad allora, il suo nome e quando vale). Ogni modifica compare nella chat con «Annulla», e qui puoi correggere o eliminare qualsiasi cosa.',
  'mem.on': 'Ricordare da una chat all’altra',
  'mem.off':
    'Disattivata: l’assistente non legge le sue note e le sue lezioni e non ne scrive di nuove. Ciò che è conservato resta finché non lo elimini.',
  'mem.notesTitle': 'Cosa ricorda l’assistente',
  'mem.notesLead':
    'Note che ha preso nelle tue chat: i tuoi progetti, decisioni, preferenze. Vanno al modello con ogni richiesta.',
  'mem.addOpen': 'Chiedi all’assistente di ricordare qualcosa',
  'mem.addLabel': 'Cosa deve ricordare?',
  'mem.add': 'Aggiungi',
  'mem.addHint':
    'Una nota breve, per esempio «Uso il sistema metrico» o «Il progetto dell’orto va consegnato a maggio». Fino a {max} caratteri.',
  'mem.count': 'Note: {count} su {max}',
  'mem.none':
    'Ancora nessuna nota. L’assistente ne scrive una quando qualcosa servirà in una chat successiva.',
  'mem.byYou': 'Detto da te · {date}',
  'mem.byAssistant': 'Annotato dall’assistente · {date}',
  'mem.edit': 'Modifica',
  'mem.editLabel': 'La nota',
  'mem.save': 'Salva',
  'mem.lessonsTitle': 'Cosa ha imparato',
  'mem.lessonsLead':
    'Lezioni che ha scritto per sé: come si fa qui un tipo di compito, cosa ha funzionato. Il modello vede il nome di ogni lezione e quando vale; l’assistente legge una lezione quando la sceglie.',
  'mem.lessonsCount': 'Lezioni: {count} su {max}',
  'mem.lessonsNone':
    'Ancora nessuna lezione. L’assistente ne scrive una quando capisce come fare qualcosa.',
  'mem.lessonBy': 'Scritta dall’assistente · {date}',
  'mem.lessonRevised': 'Riscritta, versione {revision} · {date}',
  'mem.lessonFrom': 'Fonti: {sources}',
  'mem.lessonSaved': 'Imparato',
  'mem.lessonUpdated': 'Lezione aggiornata',
  'mem.lessonForgotten': 'Lezione dimenticata',
  'mem.forgetAll': 'Dimentica tutto',
  'mem.forgetAllConfirm':
    'Dimenticare tutte le note e tutte le lezioni dell’assistente? Non si può annullare.',
  'mem.data':
    'Le note e le lezioni fanno parte del backup come dati, come le tue chat: non sono protette dalla passphrase. «Elimina tutto da questo dispositivo» le cancella insieme al resto.',
  'mem.err.empty': 'Scrivi prima la nota.',
  'mem.err.long': 'Una nota può avere fino a {max} caratteri. Dividila in note più brevi.',
  'mem.err.secret': 'Sembra una password o una chiave. La memoria non ne conserva mai.',
  'mem.err.card': 'Sembra un numero di carta. La memoria non ne conserva mai.',
  'mem.err.duplicate': 'Questo è già ricordato.',
  'mem.err.full': 'Le note sono al completo. Eliminane una per fare spazio.',
  'mem.err.missing': 'Questa nota non è più in memoria.',
  'mem.err.failed': 'Non è stato possibile salvare. Riprova.',
  'mem.err.forget': 'Non è stato possibile eliminare. Riprova.',
  'mem.err.lessonsFull': 'Le lezioni sono al completo. Eliminane una per fare spazio.',
  'mem.err.lessonChanged': 'Questa lezione è cambiata da allora: non è stato annullato nulla.',
  'ks.title': 'L’indice della memoria: i tuoi file e le tue chat',
  'ks.lead':
    'L’assistente può trovare ciò che cerchi nei file di testo del tuo spazio di lavoro (note, Markdown, CSV, JSON, HTML), nel testo dei PDF allegati e nelle tue chat passate, senza che tu dica dove si trova. L’indice in cui cerca resta solo su questo dispositivo e non costa nulla: al modello che risponde va solo ciò che la ricerca trova, come il resto della chat. I file oltre {max} MB vengono esclusi.',
  'ks.scans':
    "Un PDF scansionato non ha testo, quindi non è in questa ricerca: l'assistente ne legge le pagine come immagini nella chat in cui l'hai allegato.",
  'ks.on': 'Cerca nei miei file e nelle mie chat',
  'ks.off':
    'Disattivato: l’assistente non può cercare nei tuoi file e nelle tue chat, e l’indice è eliminato da questo dispositivo. Attivalo per ricostruirlo.',
  'ks.semTitle': 'Ricerca per significato',
  'ks.semLead':
    'Trova anche ciò che intendi, non solo le parole che scrivi: «la fattura dell’idraulico» può trovare una nota sul «pagamento per la riparazione del tubo». Serve un fornitore collegato che crei embedding, o un modello scaricato su questo dispositivo, ed è disattivata finché non la attivi.',
  'ks.semOn': 'Ricerca per significato',
  'ks.semNoProvider':
    'Nessuno dei fornitori collegati crea embedding qui (Google, OpenAI, OpenRouter e Qwen sì). Collegane uno per attivarla; la ricerca per parole funziona come prima.',
  'ks.semModel': 'Modello di embedding',
  'ks.semNoModel': '{provider} non elenca alcun modello di embedding per questa chiave.',
  'ks.semNoAuto':
    'Qui nessun modello di {provider} viene scelto automaticamente (lo sarebbe solo uno a pagamento, fatto per molte lingue, con spazio per una parte lunga): scegline uno per attivarla.',
  'ks.semUnread':
    'Al momento non è stato possibile leggere i modelli di embedding di {provider}: non si invia nulla finché non sono letti. La ricerca per parole funziona come prima.',
  'ks.semOffProvider':
    'La ricerca per significato si è disattivata da sola: {provider}, che creava i vettori, non è più collegato o non può più crearli. Non è stato inviato nulla a un altro fornitore e i vettori sono stati eliminati. Riattivala per scegliere chi li crea.',
  'ks.semOffModel':
    'La ricerca per significato si è disattivata da sola: {model} non è più nell’elenco dei modelli di {provider}. Non è stato inviato nulla a un altro modello e i vettori sono stati eliminati. Riattivala per scegliere un modello.',
  'ks.semOffUnsaved':
    'La ricerca per significato si è disattivata da sola: non era salvato nessun fornitore per creare i vettori. Non è stato inviato nulla a un altro fornitore e i vettori sono stati eliminati. Riattivala per scegliere chi li crea.',
  'ks.semOffDevice':
    'La ricerca per significato si è disattivata da sola: il suo modello non è su questo dispositivo - eliminato, cancellato dal browser, oppure questo è un altro dispositivo (un backup non lo contiene). Nulla è stato inviato a un fornitore e i vettori sono stati eliminati. Scarica di nuovo il modello per riattivarla.',
  'od.title': 'Su questo dispositivo',
  'pick.model': 'Modello',
  'pick.choose': 'Scegli un modello…',
  'pick.checking': 'Verifica…',
  'pick.downloaded': 'Scaricato',
  'pick.download': 'Scarica · {size}',
  'pick.downloading': 'Download {percent}%',
  'pick.needsDownload': 'Da scaricare · {size}',
  'pick.unavailable': 'Non disponibile su questo dispositivo: {reason}',
  'pick.why.noWebgpu': 'niente WebGPU',
  'pick.why.noF16': 'niente shader-f16',
  'pick.why.memory': 'memoria insufficiente',
  'pick.why.memoryUnknown': 'il browser non indica la sua memoria',
  'pick.why.unsupported': 'questo browser non può eseguirlo',
  'pick.why.notChat': 'non adatto alla chat',
  'pick.redownload': 'Scarica di nuovo · {size}',
  'pick.needsNote':
    '{model} non è più su questo dispositivo (eliminato o cancellato dal browser). Al suo posto non viene usato nient’altro: scaricalo di nuovo o scegline un altro.',
  'pick.manage': 'Gestisci i download',
  'pick.keep': 'Mantieni la scelta attuale',
  'pick.deviceLead':
    'I modelli su questo dispositivo sono gratuiti e ciò su cui lavorano resta qui. Un modello non ancora scaricato mostra prima dimensione, licenza e provenienza, e viene scelto quando il download è finito.',
  'od.unsupported': 'Questo browser non può eseguire modelli sul dispositivo.',
  'od.tooBig':
    'Questo modello è troppo grande per questo dispositivo: il browser chiuderebbe la scheda mentre funziona. Scegline uno più piccolo o un fornitore.',
  'od.downloading': 'Download: {loaded} di {total}',
  'od.stop': 'Interrompi',
  'od.ready': 'Scaricato: {size} su questo dispositivo.',
  'od.delete': 'Elimina il modello scaricato',
  'od.stopped':
    'Interrotto. I file arrivati interi restano: scaricando di nuovo si riprende da lì.',
  'od.failed': 'Il download non è terminato. Non resta nulla di danneggiato: riprova.',
  'od.consentAsk': 'Scaricare {model} su questo dispositivo?',
  'od.consentWhat':
    '{size} da Hugging Face (huggingface.co), conservati in questo browser su questo dispositivo. Funziona qui: le tue registrazioni e il testo dei tuoi file e delle tue chat non vengono inviati da nessuna parte per questo. Ciò che produce prosegue come tutto ciò che scrivi: una trascrizione nel tuo messaggio, i passi che una ricerca trova al modello della chat. Il suo ambiente di esecuzione ({runtime}) arriva da questo sito.',
  'od.consentImages':
    '{size} da Hugging Face (huggingface.co), conservato in questo browser su questo dispositivo. Funziona qui, sul chip grafico: le descrizioni delle tue immagini non vengono inviate da nessuna parte, ed è gratis. Crea un’immagine quadrata di 384 × 384 pixel in qualche minuto. Il suo ambiente di esecuzione ({runtime}) arriva da questo sito. L’immagine creata prosegue come ogni immagine: al modello della chat, se legge le immagini.',
  'od.consentImagesCpu':
    '{size} da Hugging Face (huggingface.co), conservato in questo browser su questo dispositivo. Funziona qui, sul processore: le descrizioni delle tue immagini non vengono inviate da nessuna parte, ed è gratis. Crea un’immagine quadrata di 512 × 512 pixel in qualche minuto. Il suo ambiente di esecuzione ({runtime}) arriva da questo sito. L’immagine creata prosegue come ogni immagine: al modello della chat, se legge le immagini.',
  'od.consentImages512':
    '{size} da Hugging Face (huggingface.co), conservato in questo browser su questo dispositivo. Funziona qui, sul chip grafico: le descrizioni delle tue immagini non vengono inviate da nessuna parte, ed è gratis. Crea un’immagine quadrata di 512 × 512 pixel in qualche minuto. Il suo ambiente di esecuzione ({runtime}) arriva da questo sito. L’immagine creata prosegue come ogni immagine: al modello della chat, se legge le immagini.',
  'od.consentImages1024':
    '{size} da Hugging Face (huggingface.co), conservato in questo browser su questo dispositivo. Funziona qui, sul chip grafico: le descrizioni delle tue immagini non vengono inviate da nessuna parte, ed è gratis. Crea un’immagine quadrata di 1024 × 1024 pixel in qualche minuto. Il suo ambiente di esecuzione ({runtime}) arriva da questo sito. L’immagine creata prosegue come ogni immagine: al modello della chat, se legge le immagini.',
  'od.consentSpeech':
    '{size} da Hugging Face (huggingface.co), conservato in questo browser su questo dispositivo. Funziona qui, sul chip grafico: la tua clip e il testo che legge non vengono inviati da nessuna parte, ed è gratis. Parla solo inglese. Il suo ambiente di esecuzione ({runtime}) arriva da questo sito.',
  'od.consentSpeechMany':
    '{size} da Hugging Face (huggingface.co), conservato in questo browser su questo dispositivo. Funziona qui, sul chip grafico: la tua clip e il testo che legge non vengono inviati da nessuna parte, ed è gratis. Il suo ambiente di esecuzione ({runtime}) arriva da questo sito.',
  'od.consentReader':
    '{size} da Hugging Face (huggingface.co), conservati in questo browser su questo dispositivo. Funziona qui: il testo che legge non viene inviato da nessuna parte ed è gratis. Il suo ambiente di esecuzione ({runtime}) arriva da questo sito.',
  'od.license': 'Licenza: {license}.',
  'od.imageLicence':
    '{license}: qualsiasi uso lecito, anche commerciale, ma non gli usi vietati dal suo allegato A, tra cui l’uso militare, nuocere ai minori, le molestie, la disinformazione e la discriminazione.',
  'od.imageLicenceRail':
    '{license}: qualsiasi uso lecito, anche commerciale, ma non gli usi vietati dal suo allegato A, tra cui nuocere ai minori, le molestie, la disinformazione e la discriminazione.',
  'od.imageLicenceGemma':
    "{license}; il suo codificatore di testo, Gemma 2, secondo i Termini d'uso di Gemma: qualsiasi uso lecito, anche commerciale, ma non gli usi vietati dalla sua Politica sugli usi vietati - tra cui nuocere ai minori, le molestie, la disinformazione, l'impersonificazione e i contenuti sessualmente espliciti.",
  'od.ttsLicence':
    '{license}: qualsiasi uso lecito, anche commerciale, ma non gli usi che il suo Allegato A vieta - tra cui nuocere ai minori, la disinformazione, le molestie, fingersi qualcun altro senza il suo consenso e spacciare la sua voce per non generata da una macchina.',
  'od.heavy':
    'Un modello grande per questo dispositivo: su un iPhone, o un dispositivo con poca memoria, il browser può chiudere la scheda mentre funziona. Provalo prima su qualcosa di breve.',
  'od.download': 'Scarica ({size})',
  'od.start': 'Scarica il modello ({size})…',
  'od.semNote':
    'Il testo dei file e delle chat indicizzati viene trasformato in vettori da {model} su questo dispositivo: per farlo non si invia nulla ed è gratis. Ciò che una ricerca trova va comunque al modello della chat, come con qualsiasi fornitore. La prima volta ci vuole un po’.',
  'od.semSwitchAsk':
    'Passare a {model} su questo dispositivo? Tutto il tuo indice viene di nuovo trasformato in vettori da questo modello (non viene inviato nulla, ma richiede un po’ di tempo) e i vettori creati finora vengono eliminati.',
  'od.semSwitch': 'Cambia e rifai',
  'od.first': 'Scarica prima il modello per attivarlo.',
  'od.sttModel': 'Modello su questo dispositivo',
  'od.sttNote':
    'La tua voce viene trasformata in testo da Whisper su questo dispositivo: la registrazione non viene inviata ed è gratis; il testo poi va al modello della chat come tutto ciò che digiti. Whisper riceve la lingua dell’app ({language}) e non ne rileva un’altra: per dettare in un’altra lingua, cambia la lingua dell’app ({where}) o scegli un fornitore. Whisper base è più veloce; Whisper small sbaglia meno (in russo circa la metà), ma è tre volte più grande da scaricare e da far lavorare.',
  'od.sttMissing': 'il modello non è su questo dispositivo (scaricalo in Impostazioni → Voce)',
  'od.sttFailed':
    'il modello su questo dispositivo non è riuscito a funzionare (forse il browser ha poca memoria)',
  'od.sttTimeout': 'il modello di questo dispositivo ha impiegato troppo ed è stato fermato',
  'od.sttAbsent':
    'Il riconoscimento vocale è impostato su questo dispositivo, ma {model} non c’è - eliminato, cancellato dal browser, oppure questo è un altro dispositivo. Scaricalo qui sotto o scegli un fornitore: fino ad allora non c’è riconoscimento vocale.',
  'od.offline': 'Funziona offline: il modello e il suo ambiente di esecuzione sono conservati qui.',
  'od.gpuOnly':
    '{model} funziona solo sul chip grafico (WebGPU), e questo browser non ne ha nessuno che possa usare: qui non è offerto - sul processore sarebbe troppo lento. Scegli un altro modello.',
  'od.gpuFirst':
    'Funziona sul chip grafico (WebGPU), con un ambiente di esecuzione proprio ({size}) da questo sito: si scarica con il primo modello che ne ha bisogno e resta con esso.',
  'od.sttGpu':
    'Whisper large v3 turbo è quello che sbaglia meno dei tre; funziona sul chip grafico (WebGPU) ed è il download più grande ({size}).',
  'od.englishOnly': 'Solo inglese',
  'od.languages': 'Lingue: {list}',
  'od.languagesMany': 'Circa 100 lingue',
  'od.attribution': 'Attribuzione: {text}',
  'od.f16Only':
    '{model} richiede calcoli a 16 bit sul chip grafico (shader-f16), che questo non ha: qui non è offerto. Scegliete un altro modello.',
  'od.gpuMemoryUnsure':
    '{model} richiede circa {memory} di memoria grafica, cosa che questo browser non può verificare prima del download: su un chip grafico più debole potrebbe non avviarsi.',
  'od.sttNoteEnglish':
    'La tua voce viene trasformata in testo da {model} su questo dispositivo: la registrazione non viene inviata ed è gratis; il testo poi va al modello della chat come tutto ciò che digiti. {model} capisce solo l’inglese: per un’altra lingua, scegli un altro modello o un fornitore.',
  'od.sttNoteGiven':
    'La tua voce viene trasformata in testo da {model} su questo dispositivo: la registrazione non viene inviata ed è gratis; il testo poi va al modello della chat come tutto ciò che digiti. {model} riceve la lingua dell’app ({language}) e non ne rileva un’altra: per dettare in un’altra lingua, cambia la lingua dell’app ({where}) o scegli un fornitore.',
  'od.sttNoteAuto':
    'La tua voce viene trasformata in testo da {model} su questo dispositivo: la registrazione non viene inviata ed è gratis; il testo poi va al modello della chat come tutto ciò che digiti. {model} riconosce da sé la lingua, tra quelle elencate nella sua riga.',
  'od.sttMore': 'Altri modelli di riconoscimento vocale',
  'od.ttsMore': 'Modelli vocali su questo dispositivo',
  'od.mayEvict':
    'Il browser può rimuoverlo quando il dispositivo resta senza spazio - e Safari, per un sito non aggiunto alla schermata Home, dopo 7 giorni senza visite. Si può scaricare di nuovo.',
  'od.noSpace':
    'Spazio insufficiente: il browser lascia a questo sito {free} e il modello richiede {size}. Libera spazio o scegli un fornitore.',
  'od.deleteAskSearch':
    'Eliminare {model} ({size}) da questo dispositivo? La ricerca per significato si disattiva e i suoi vettori vengono eliminati. Puoi scaricarlo di nuovo e riattivarla.',
  'od.deleteAskVoice':
    'Eliminare {model} ({size}) da questo dispositivo? Il riconoscimento vocale su questo dispositivo si ferma finché non lo scarichi di nuovo - nessun fornitore subentra.',
  'od.deleteAskImages':
    'Eliminare {model} ({size}) da questo dispositivo? Le immagini su questo dispositivo si fermano finché non lo scarichi di nuovo: nessun fornitore subentra.',
  'od.deleteAskSpeech':
    'Eliminare {model} ({size}) da questo dispositivo? Le tue voci su questo dispositivo smettono di leggere finché non lo scarichi di nuovo; legge la voce del dispositivo.',
  'od.deleteAskReader':
    'Eliminare {model} ({size}) da questo dispositivo? Smette di leggere ad alta voce finché non lo scarichi di nuovo; al suo posto legge la voce del dispositivo.',
  'od.cloneFailed':
    'la tua voce su questo dispositivo non ha potuto leggerlo (forse manca memoria)',
  'od.errMissing':
    'Non è stato possibile trascrivere il messaggio vocale: il modello non è su questo dispositivo (scaricalo in Impostazioni → Voce).',
  'od.errTimeout':
    'Non è stato possibile trascrivere il messaggio vocale: il modello di questo dispositivo ha impiegato troppo ed è stato fermato.',
  'od.errFailed':
    'Non è stato possibile trascrivere il messaggio vocale: il modello di questo dispositivo non è riuscito a funzionare (forse al browser manca memoria).',
  'ks.semSends':
    'Attivata, il testo dei file e delle chat indicizzati viene inviato a {provider} ({model}) con la tua chiave, poche parti alla volta, e trasformato in vettori: elenchi di numeri che rappresentano il significato. Ogni ricerca invia anche la sua domanda. I vettori restano su questo dispositivo; un backup non li contiene (si rifanno dal testo). Disattivarla li elimina.',
  'ks.semSwitchAsk':
    'Passare a {provider} ({model})? Il testo di tutto il tuo indice viene inviato di nuovo lì con la tua chiave, e i vettori creati finora vengono eliminati.',
  'ks.semSwitch': 'Cambia e invia di nuovo',
  'ks.semCost':
    'Da inviare per ciò che l’indice contiene ora: circa {tokens} token, circa {cost} al prezzo di listino del fornitore.',
  'ks.semCostUnknown': 'Da inviare per ciò che l’indice contiene ora: circa {tokens} token.',
  'ks.semProgress': 'Parti dell’indice con vettori: {embedded} su {chunks}.',
  'ks.semStarting': 'Inizia quando una chat è aperta.',
  'ks.semBuilding': 'Creazione dei vettori, poche parti alla volta…',
  'ks.semWaiting': 'Raggiunto il limite al minuto del fornitore: nuovo tentativo tra un minuto.',
  'ks.semDone': 'Pronto: tutto l’indice viene cercato anche per significato.',
  'ks.semPaused': 'Interrotta: non viene inviato nulla finché non riprendi (o riapri l’app).',
  'ks.semFull':
    'Raggiunto il limite di {max} vettori: il resto dell’indice viene cercato solo per parole.',
  'ks.semFailed': 'Interrotta: {reason} La ricerca per parole funziona come prima.',
  'ks.semFail.refused': 'il fornitore ha rifiutato la chiave.',
  'ks.semFail.quota': 'la quota del fornitore è esaurita.',
  'ks.semFail.noBalance': 'l’account non ha più credito.',
  'ks.semFail.notOffered': 'questo modello non è disponibile per questa chiave.',
  'ks.semFail.network': 'il fornitore non ha risposto.',
  'ks.semFail.unusable':
    'il modello ha inviato vettori che non si possono conservare (di dimensione diversa da quella chiesta o da quella dei vettori conservati): scegli un altro modello di embedding.',
  'ks.semFail.failed': 'non è stato possibile usare la risposta del fornitore.',
  'ks.semFail.deviceMissing': 'il modello non è più su questo dispositivo.',
  'ks.semFail.deviceFailed':
    'il modello di questo dispositivo non è riuscito a funzionare (forse al browser manca memoria).',
  'ks.semQueryFailed':
    'L’ultima ricerca non ha potuto usare il significato e ha cercato solo per parole.',
  'ks.semSent': 'Inviati da questa pagina finora: {tokens} token.',
  'ks.semSentAbout': 'Inviati da questa pagina finora: circa {tokens} token.',
  'ks.semStop': 'Interrompi',
  'ks.semResume': 'Riprendi',
  'ks.semRetry': 'Riprova',
  'sk.title': 'Skill',
  'sk.lead':
    'Una skill è un insieme di istruzioni per un tipo di compito. L’assistente vede la descrizione di ogni skill e legge il resto solo quando un compito lo richiede.',
  'sk.dataNote':
    'Tutto in una skill è testo. L’app non ne esegue nulla: l’assistente può leggerne i file ed esegue codice solo nella propria sandbox, dopo avertelo chiesto. Una skill che aggiungi è sotto la tua responsabilità.',
  'sk.builtin': 'Integrate',
  'sk.yours': 'Le tue skill',
  'sk.none': 'Non hai ancora aggiunto nessuna skill.',
  'sk.add': 'Aggiungi una skill',
  'sk.addHint':
    'Un file Markdown (.md), oppure un archivio .zip o .skill con una o più cartelle di skill (ognuna con un SKILL.md).',
  'sk.use': 'Usa la skill {name}',
  'sk.view': 'Mostra',
  'sk.delete': 'Elimina',
  'sk.deleteConfirm': 'Eliminare la skill {name} da questo dispositivo?',
  'sk.files': 'File: {count}',
  'sk.skipped': 'Esclusi (non sono testo): {count}',
  'sk.reviewTitle': 'Aggiungi alle tue skill',
  'sk.name': 'Nome',
  'sk.description': 'Quando usarla',
  'sk.save': 'Aggiungi',
  'sk.replace': 'Sostituisci la skill che hai già con questo nome',
  'sk.err.type': 'Scegli un file .md, .zip o .skill.',
  'sk.err.archive': 'Questo file non è un archivio ZIP, oppure è danneggiato.',
  'sk.err.big':
    'L’archivio è troppo grande: troppi file, troppi byte, oppure si espande in molto più della sua dimensione.',
  'sk.err.entry':
    'L’archivio contiene una voce che non si può usare: un percorso fuori dall’archivio, un collegamento o lo stesso nome due volte.',
  'sk.err.encrypted': 'L’archivio è protetto da password. Togli la password e riprova.',
  'sk.err.method':
    'L’archivio usa una compressione che questa app non sa leggere. Salvalo come ZIP standard.',
  'sk.err.noSkill': 'Nell’archivio non è stato trovato nessun SKILL.md.',
  'sk.err.frontmatter':
    'SKILL.md deve essere un testo che inizia con un nome e una descrizione tra righe ---.',
  'sk.err.name':
    'Un nome è fatto di lettere latine minuscole, cifre e trattini singoli, fino a 64 caratteri.',
  'sk.err.description': 'Serve una descrizione, fino a 1024 caratteri.',
  'sk.err.size': 'La skill è troppo grande.',
  'sk.err.builtin': 'Una skill integrata ha questo nome. Scegline un altro.',
  'sk.err.limit': 'L’app non conserva più skill di così. Eliminane prima una.',
  'mcp.title': 'Server MCP',
  'mcp.lead':
    'Collega i tuoi server di strumenti (Model Context Protocol, su HTTP). L’assistente potrà chiamarne gli strumenti, e ciò che invia va a quel server. Un server che aggiungi è sotto la tua responsabilità.',
  'mcp.empty': 'Ancora nessun server.',
  'mcp.add': 'Aggiungi un server',
  'mcp.url': 'Indirizzo',
  'mcp.name': 'Nome (facoltativo)',
  'mcp.auth': 'Autorizzazione',
  'mcp.authNone': 'Nessuna',
  'mcp.authHeaders': 'Intestazioni',
  'mcp.authOauth': 'Accedi (OAuth)',
  'mcp.headerName': 'Nome dell’intestazione',
  'mcp.headerValue': 'Valore',
  'mcp.headerAdd': 'Aggiungi un’intestazione',
  'mcp.headersNote':
    'I valori sono cifrati e conservati su questo dispositivo, come le tue chiavi. Vengono inviati solo a questo server.',
  'mcp.oauthNote':
    'Verrai portato alla pagina di accesso del server e poi di nuovo qui. L’accesso è conservato cifrato su questo dispositivo.',
  'mcp.connecting': 'Connessione…',
  'mcp.needsAuth': 'Serve l’accesso',
  'mcp.notConnected': 'Non connesso',
  'mcp.use': 'Usa il server {name}',
  'mcp.reconnect': 'Connetti di nuovo',
  'mcp.refresh': 'Aggiorna gli strumenti',
  'mcp.refreshHint':
    'Rilegge strumenti, skill e app del server sulla stessa connessione: nessun nuovo accesso, e una chat che sta rispondendo tiene i suoi strumenti finché non finisce. Se il server non riesce a elencarli di nuovo, viene ricollegato da capo: i suoi strumenti spariscono per un momento e una chiamata fatta allora può non riuscire.',
  'mcp.remove': 'Rimuovi',
  'mcp.removeConfirm':
    'Rimuovere {name} da questo dispositivo, con le sue intestazioni e il suo accesso?',
  'mcp.signIn': 'Accedi',
  'mcp.signOut': 'Esci',
  'mcp.tools': 'Strumenti: {count}',
  'mcp.readOnly': 'sola lettura',
  'mcp.toolsNote':
    'Ogni strumento segue la modalità di autorizzazione della chat (ora: {mode}), a meno che tu non gli dia un’autorizzazione propria. Le chiamate della sua app seguono la stessa modalità. «Chiedi sempre» chiede ogni volta, anche in Auto, app comprese. Bloccato: non viene offerto all’assistente e le chiamate della sua app vengono rifiutate. Una modifica vale dal messaggio successivo.',
  'mcp.tool.appOnly': 'solo per l’app',
  'mcp.tool.destructive': 'può cancellare dati',
  'mcp.tool.hasApp': 'ha un’interfaccia',
  'mcp.tool.appOff':
    'La sua interfaccia non viene mostrata: le app sono disattivate per questo server.',
  'mcp.perm.for': 'Autorizzazione per {name}',
  'mcp.perm.mode': 'Secondo la modalità',
  'mcp.perm.allow': 'Consenti sempre',
  'mcp.perm.ask': 'Chiedi sempre',
  'mcp.perm.deny': 'Blocca',
  'mcp.perm.warn':
    'Questo strumento può cancellare o modificare dati sul server. Con «Consenti sempre» viene eseguito senza chiedere, in ogni modalità.',
  'mcp.perm.warnConfirm': 'Consenti comunque',
  'mcp.perm.badName':
    'Non si può salvare un permesso per il nome di questo strumento (troppo lungo o con caratteri che non si possono salvare), quindi segue la modalità.',
  'mcp.perm.full':
    'Questo server ha già {max} permessi propri. Riporta prima uno a «Secondo la modalità».',
  'mcp.perm.notListed':
    'Il server ora non elenca questo strumento. Aggiorna i suoi strumenti e riprova.',
  'mcp.perm.shared':
    'Un altro strumento di questo server ha lo stesso nome per l’assistente: a entrambi si applica il più restrittivo dei loro due permessi.',
  'mcp.perm.kept':
    'Strumenti che il server ora non elenca e che conservano un permesso: {count}. Il loro «Chiedi sempre» e «Blocca» valgono di nuovo se li elenca; un «Consenti sempre» se ne va con il suo strumento.',
  'mcp.perm.forget': 'Dimenticali',
  'mcp.perm.custom': 'Personalizzato',
  'mcp.perm.forGroup': 'Autorizzazione per ogni strumento in «{group}»',
  'mcp.perm.forAll': 'Autorizzazione per ogni strumento del server {name}',
  'mcp.perm.warnMany':
    'Strumenti qui che possono cancellare o modificare dati sul server: {count}. Con «Consenti sempre» vengono eseguiti senza chiedere, in ogni modalità.',
  'mcp.perm.batchFull':
    'Un server conserva al massimo {max} permessi propri, e così sarebbero {count}. Non è cambiato nulla: scegli per un gruppo più piccolo, o riporta prima alcuni strumenti a «Secondo la modalità».',
  'mcp.perm.batchNotListed':
    'Il server ora non elenca alcuni di questi strumenti. Non è cambiato nulla: aggiorna i suoi strumenti e riprova.',
  'mcp.perm.batchBadName':
    'Non si può conservare un’autorizzazione per i nomi di alcuni di questi strumenti. Non è cambiato nulla.',
  'mcp.groupsNote':
    'Ogni strumento è in un solo gruppo, il primo che gli si addice: «Solo per l’app», «Modificano o cancellano dati» (con interfaccia o senza), «Interattivi», «Sola lettura». Così «Consenti sempre» su «Interattivi» o «Sola lettura» non copre mai uno strumento che scrive. L’autorizzazione di un gruppo si imposta su ciascuno dei suoi strumenti; uno strumento cambiato da solo rende il gruppo «Personalizzato», e uno che il server aggiunge dopo parte da «Secondo la modalità».',
  'mcp.group.all': 'Tutti gli strumenti',
  'mcp.group.app': 'Solo per l’app',
  'mcp.group.write': 'Modificano o cancellano dati',
  'mcp.group.interactive': 'Interattivi',
  'mcp.group.read': 'Sola lettura',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Gli strumenti di questo gruppo',
  'mcp.group.shown': 'Corrispondono: {shown} su {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Trova uno strumento per nome',
  'mcp.filterNote':
    'Il filtro restringe solo l’elenco: l’autorizzazione di un gruppo, e «Tutti gli strumenti», si impostano comunque su ogni strumento del gruppo o del server, mostrato o no.',
  'mcp.now.assistant': 'Ora, per l’assistente: {what}',
  'mcp.now.app': 'Ora, per la sua app: {what}',
  'mcp.effect.runs': 'viene eseguito senza chiedere',
  'mcp.effect.asks': 'prima ti chiede',
  'mcp.effect.blocked': 'bloccato',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Chiedi',
  'mcp.mode.askAll': 'Chiedi sempre',
  'mcp.mode.readOnly': 'Sola lettura',
  'mcp.skills': 'Competenze di questo server',
  'mcp.skillsFor': 'Competenze del server {name}',
  'mcp.skillsNote':
    'Sperimentale. Le competenze del server sono offerte all’assistente, e ti viene chiesto nella chat prima che il testo di una gli arrivi. Attivandolo ci si riconnette, con il protocollo più recente (2026-07-28) se il server lo ha.',
  'mcp.apps': 'App di questo server',
  'mcp.appsFor': 'App del server {name}',
  'mcp.appsNote':
    'L’interfaccia propria di uno strumento, mostrata nella chat in un riquadro isolato su un altro sito (agent-demo-apps.dudko.workers.dev): non può leggere questa chat, le tue chiavi né i tuoi file. I suoi strumenti seguono il permesso che hai scelto per gli strumenti: in Auto vengono eseguiti senza chiedere, in Chiedi una modifica aspetta la tua risposta, in Sola lettura viene rifiutata. Un permesso che dai a un singolo strumento nell’elenco qui sotto ha la precedenza sulla modalità. Disattivato per impostazione predefinita.',
  'mcp.questionsNote':
    'Durante una chiamata a uno strumento un server può chiederti di compilare un modulo. La tua risposta va solo a quel server: mai all’assistente, e non viene conservata.',
  'mcp.err.url':
    'Inserisci un indirizzo web come https://example.com/mcp, senza nome utente né password.',
  'mcp.err.insecure':
    'Si possono usare solo indirizzi https:// (http:// funziona solo per localhost).',
  'mcp.err.duplicate': 'Questo server è già nell’elenco.',
  'mcp.err.header':
    'Ogni intestazione ha bisogno di un nome e di un valore su una sola riga. Alcuni nomi sono impostati dal browser e non si possono usare.',
  'mcp.err.limit': 'L’app non conserva più server di così. Rimuovine prima uno.',
  'mcp.err.noAnswer':
    'Nessuna risposta dal server. È irraggiungibile, oppure non consente richieste da {origin} (le sue impostazioni CORS devono consentire questo indirizzo).',
  'mcp.err.corsHeaders':
    'Alcune richieste non hanno avuto risposta. Il server, o il suo server di accesso, deve consentire {origin} e le intestazioni delle richieste nelle impostazioni CORS.',
  'mcp.err.elsewhere':
    'Il server ha indirizzato l’app verso un altro indirizzo ({host}). Non viene seguito.',
  'mcp.err.unauthorized':
    'Il server ha rifiutato la richiesta ({status}). Controlla le intestazioni, oppure scegli l’accesso.',
  'mcp.err.status': 'Il server ha risposto con un errore ({status}).',
  'mcp.err.timeout': 'Il server non ha risposto in tempo.',
  'mcp.err.failed': 'Impossibile connettersi: non risponde come un server MCP.',
  'mcp.err.notSaved':
    'Il browser non l’ha salvato: il suo spazio per questo sito è pieno o non disponibile. Non è cambiato nulla.',
  'mcp.err.oauth': 'L’accesso non è stato completato. Riprova.',
  'pwa.install': 'Installa l’app',
  'pwa.installShort': 'Installa',
  'pwa.iosHint': 'Per installarla tocca Condividi, poi «Aggiungi alla schermata Home».',
  'pwa.installed': 'L’app è installata su questo dispositivo.',
  'pwa.updateReady': 'È pronta una nuova versione dell’app.',
  'pwa.reload': 'Ricarica',
  'tabs.wiped':
    'In un’altra scheda dell’app è stato eliminato tutto da questo dispositivo, quindi questa scheda è ripartita.',
  'tabs.restored':
    'In un’altra scheda dell’app è stato ripristinato un backup, quindi questa scheda è ripartita con quello.',
  'outdated.data':
    'I tuoi dati sono ancora qui, su questo dispositivo. Li ha presi in carico una versione più recente dell’app e questa pagina più vecchia non può leggerli. Ricarica per avere la versione più recente.',
  'outdated.still':
    'Questa è ancora la versione vecchia. Chiudi le altre schede e finestre dell’app, controlla di essere online, poi ricarica.',
  'app.crashed': 'Qualcosa è andato storto in questa schermata.',
  'app.resetChat': 'Reimposta questa chat',
  'pwa.offline':
    'Sei offline. L’app si apre anche senza rete, ma per le risposte serve una connessione al fornitore.',
  'dec.title': 'Decisioni',
  'dec.lead':
    'Un modello piccolo e veloce risponde alle domande chiuse dell’agente - un messaggio richiede un piano, il lavoro è finito - e le lascia al modello della chat quando non è sicuro.',
  'dec.off': 'Disattivato',
  'dec.sends':
    'Ogni domanda - il tuo messaggio, il piano, i risultati finora - va a {provider} con la tua chiave.',
  'dec.sendsServer':
    'Ogni domanda va al tuo server {provider}, che deve restituire le probabilità dei token (logprobs); uno che non lo fa non viene usato.',
  'dec.sendsDevice':
    'Risposta su questo dispositivo: non viene inviato nulla. Un piccolo classificatore - risponde solo quando è sicuro.',
  'od.consentDecisions':
    '{size} da Hugging Face (huggingface.co), conservati in questo browser su questo dispositivo. Funziona qui: ciò che legge non viene inviato da nessuna parte per questo. Risponde alle domande chiuse dell’agente solo quando è sicuro, e lascia il resto al modello della chat. Il suo ambiente di esecuzione ({runtime}) viene da questo sito.',
  'od.deleteAskDecisions':
    'Eliminare {model} ({size}) da questo dispositivo? Le decisioni su questo dispositivo si fermano finché non lo scarichi di nuovo.',
  'self.chatModel': 'Modello della chat',
  'self.roleModel': 'Modello: {role}',
  'self.skill': 'Skill: {name}',
  'self.connectMcp': 'Collega un server MCP',
  'self.connectMcpText':
    'Aggiunge un server dal suo indirizzo. La chiave o l’accesso li inserisci tu, nell’app.',
  'self.connectMcpNote': 'Collega solo un server di cui ti fidi: ciò che risponde va al modello.',
  'self.serverOff': 'Disattiva un server MCP',
  'self.serverOffText':
    'Il server resta nell’elenco; l’assistente non ne riceve più gli strumenti.',
  'self.server': 'Server',
  'self.connectProvider': 'Apri il modulo per collegare un fornitore',
  'self.connectProviderText': 'La chiave la scrivi tu lì; l’assistente non la vede mai.',
  'self.provider': 'Fornitore',
  'self.openSettings': 'Apri una pagina delle impostazioni',
  'self.openSettingsText': 'Mostra la pagina; da sola non cambia nulla.',
  'self.page': 'Pagina',
  'self.toolsWhere':
    'Vedi ogni modifica prima che venga fatta. Si imposta nella scheda «Server MCP», in «Impostazioni dell’app».',
}

export default it
