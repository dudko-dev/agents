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
  'prov.local':
    'Il tuo server: Ollama, LM Studio, llama.cpp, vLLM. Di solito senza chiave; se gira su questo computer, nulla lascia il computer.',
  'prov.localName': 'Server locale',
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
  'key.apiKeyOptional': 'Chiave API (facoltativa)',
  'key.apiKeyOptionalHint': 'Solo se il server la richiede. Viene inviata solo a questo indirizzo.',
  'key.window': 'Finestra di contesto (token)',
  'key.windowHint':
    'Indica la finestra con cui è stato avviato il server (l’aiuto qui sotto spiega come). Vuoto: ciò che indica il server, altrimenti 4.096.',
  'key.tools': 'Chiamate agli strumenti',
  'key.toolsHint': 'Se non sei sicuro, lascia la prima: funziona con qualsiasi modello.',
  'key.images': 'Immagini',
  'region.international': 'Internazionale',
  'region.singapore': 'Internazionale (Singapore)',
  'region.china': 'Cina',
  'region.beijing': 'Cina (Pechino)',
  'opt.toolsPrompted': 'Tramite istruzioni (qualsiasi modello)',
  'opt.toolsNative': 'Chiamata di funzioni nativa',
  'opt.imagesNo': 'I modelli leggono solo testo',
  'opt.imagesYes': 'I modelli leggono anche le immagini',
  'local.note':
    'Per verificare l’indirizzo, l’app chiede al server il suo elenco di modelli. Poi indirizzo e chiave vengono salvati cifrati in questo browser.',
  'local.test': 'Prova la connessione',
  'local.testing': 'Prova in corso…',
  'local.testOk': 'Il server su {url} risponde. Modelli: {count} - {models}',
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
    'Il fornitore non ha accettato la chiave (401). Controlla di averla copiata per intero.',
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
  'err.localWindow': 'La finestra di contesto è un numero di token, da 2.048 in su.',
  'err.localNoModels':
    'Il server risponde ma non elenca alcun modello di chat. Scaricane o caricane uno prima (per esempio ollama pull llama3.2).',
  'err.localRun':
    'Il tuo server locale non ha risposto. Controlla che sia ancora attivo e accetti questa pagina (Impostazioni → Fornitori → Server locale).',
  'err.run':
    'Non è stato possibile completare la risposta. Riprova; se succede ancora, controlla il fornitore e i suoi modelli nelle impostazioni.',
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
  'chat.emptyLead':
    'Chiedi in qualsiasi lingua. Per risposte esatte, come somme, date o un elenco da riordinare, posso eseguire un piccolo programma.',
  'chat.try1': 'Quanti giorni mancano alla fine dell’anno?',
  'chat.try2': 'Ordina questo elenco e togli i doppioni: pera, mela, fico, mela, kiwi, pera',
  'chat.try3': 'Aiutami a scrivere un cortese rifiuto a un invito',
  'chat.settings': 'Impostazioni',
  'chat.provider': 'Fornitore',
  'chat.auto': 'Auto',
  'chat.autoAcross': 'Auto tra tutti i fornitori',
  'chat.autoAcrossShort': 'Auto · tutti',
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
  'img.off': 'Disattivato',
  'img.model': 'Modello di immagini',
  'img.auto': 'Automatico: {model}',
  'img.none':
    'Nessuno dei fornitori collegati può creare immagini qui. Google AI, OpenAI e OpenRouter possono.',
  'img.noModel': 'Questa chiave {provider} non ha alcun modello di immagini.',
  'img.pictures': 'Quando chiedo un’immagine',
  'img.picturesAsk': 'Chiedimelo',
  'img.picturesGenerate': 'Genera sempre',
  'img.picturesDraw': 'Disegna sempre',
  'img.picturesNote':
    '«Chiedimelo»: una volta per chat, l’assistente chiede se generare un’immagine (usa la quota di immagini di questa chiave) o disegnarla in SVG.',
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
    'Nessuno dei vostri fornitori trasforma qui la voce in testo (Google, OpenAI e OpenRouter sì).',
  'voice.sttModel': 'Modello voce-testo',
  'voice.sttSends':
    'Una registrazione va a {provider} con la vostra chiave, solo quando usate il microfono. Non resta su questo dispositivo, a meno che non la inviate come messaggio vocale.',
  'voice.sttCostOpenai':
    'OpenAI addebita al minuto di audio: circa $0.003 (gpt-4o-mini-transcribe) fino a $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google addebita l’audio come token di input del modello (circa 25 al secondo); una chiave gratuita ha un limite giornaliero.',
  'voice.sttCostOpenrouter':
    'Su questo dispositivo la registrazione diventa un file WAV; OpenRouter la passa al fornitore del modello scelto, a cui si chiede di scrivere solo ciò che è stato detto. È fatturata come input audio di quel modello, ai prezzi che OpenRouter indica per esso.',
  'voice.dictation': 'Dettatura: il microfono nella casella del messaggio',
  'voice.engine': 'Riconosciuto da',
  'voice.engineProvider': '{provider}, con la vostra chiave',
  'voice.engineBrowser': 'Il servizio vocale del browser stesso',
  'voice.engineBrowserNote':
    'Con il servizio del browser la vostra voce va al produttore del browser – Google in Chrome, Apple in Safari – e non a un fornitore che avete collegato.',
  'voice.messages': 'Messaggi vocali',
  'voice.messagesNote':
    '{provider} trasforma un messaggio vocale in testo prima che l’assistente lo legga; la registrazione resta con i vostri file.',
  'voice.readTitle': 'Lettura ad alta voce',
  'voice.read': 'Un pulsante Ascolta su ogni risposta',
  'voice.readBy': 'Letto da',
  'voice.readDevice': 'Le voci di questo dispositivo (gratis)',
  'voice.readDeviceNote':
    'La maggior parte delle voci del browser è su questo dispositivo e funziona offline; una voce online (segnata) invia il testo al produttore del browser.',
  'voice.online': 'online',
  'voice.readProvider': 'Una voce di {provider}',
  'voice.readSends':
    'Il testo della risposta va a {provider} con la vostra chiave ogni volta che premete Ascolta.',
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
  'voice.readFailed': 'La lettura ad alta voce non ha funzionato: {reason}',
  'voice.notTranscript':
    'Il modello non ha risposto con una trascrizione di ciò che è stato detto: scegliete un altro modello da voce a testo in Impostazioni → Voce.',
  'voice.unreadable': 'Questo browser non è riuscito a leggere la registrazione.',
  'voice.tooLong': 'La registrazione dura più di 5 minuti.',
  'set.title': 'Impostazioni',
  'set.back': 'Torna alla chat',
  'set.closeConfirm': 'Chiudere senza salvare? Ciò che hai scritto nel modulo andrà perso.',
  'set.language': 'Lingua',
  'set.languageAuto': 'Automatica: {language}',
  'set.providers': 'Fornitori',
  'set.operator': 'Risponde nella chat',
  'set.useForChat': 'Usa nella chat',
  'set.connected': 'Collegato',
  'set.connect': 'Collega',
  'set.recheck': 'Verifica la chiave',
  'set.keyOk': 'La chiave funziona.',
  'set.remove': 'Rimuovi la chiave',
  'set.removeConfirm': 'Rimuovere la chiave di {provider} da questo dispositivo?',
  'set.models': 'Modelli',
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
  'bk.part.models': 'Modelli scelti: {count}',
  'bk.part.skills': 'Skill: {count}',
  'bk.part.mcp': 'Server MCP: {count}',
  'bk.part.memory': 'Note: {count}',
  'bk.part.lessons': 'Lezioni: {count}',
  'bk.part.bad': 'Questa parte non ha superato i controlli e viene lasciata fuori.',
  'bk.replaceSkills': 'Sostituisci le mie skill con lo stesso nome: {names}',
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
  'common.cancel': 'Annulla',
  'device.title': 'Modelli su questo dispositivo',
  'device.lead':
    'Chatta con un modello che gira in questo browser, sul chip grafico del dispositivo (WebGPU): scaricalo una volta da Hugging Face e GitHub e funziona anche offline. Più piccolo e lento dei modelli nel cloud, con una memoria breve della chat. Solo chat: niente immagini, ricerca web o voce tramite esso.',
  'device.checking': 'Verifica di cosa può eseguire questo dispositivo…',
  'device.noWebgpu':
    'Questo browser non può eseguire un modello su questo dispositivo: non ha WebGPU. Ce l’hanno le versioni recenti di Chrome ed Edge, e Safari 26. Non è stato scaricato nulla.',
  'device.noAdapter':
    'Questo browser ha WebGPU, ma nessun chip grafico che possa usare per un modello (potrebbe essere disattivato, o il chip non è supportato). Non è stato scaricato nulla.',
  'device.memoryUnknown':
    'Questo browser non dice quanta memoria ha il dispositivo, quindi sono offerti solo i modelli che richiedono al massimo {limit} di memoria grafica.',
  'device.size': 'Download di {size} · richiede {memory} di memoria grafica',
  'device.bits': 'versione a {bits} bit',
  'device.window1k': 'memoria breve: 1.024 token',
  'device.math32': 'la versione per chip grafici senza numeri a 16 bit',
  'device.noF16':
    'Non su questo dispositivo: il suo chip grafico non ha i numeri a 16 bit di cui questa versione ha bisogno.',
  'device.tooBig': 'Troppo grande per la memoria di questo dispositivo.',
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
  'od.license': 'Licenza: {license}.',
  'od.heavy':
    'Un modello grande per questo dispositivo: su un iPhone, o un dispositivo con poca memoria, il browser può chiudere la scheda mentre funziona. Provalo prima su qualcosa di breve.',
  'od.download': 'Scarica ({size})',
  'od.start': 'Scarica il modello ({size})…',
  'od.semNote':
    'Il testo dei file e delle chat indicizzati viene trasformato in vettori da {model} su questo dispositivo: per farlo non si invia nulla ed è gratis. Ciò che una ricerca trova va comunque al modello della chat, come con qualsiasi fornitore. La prima volta ci vuole un po’.',
  'od.first': 'Scarica prima il modello per attivarlo.',
  'od.sttModel': 'Modello su questo dispositivo',
  'od.sttNote':
    'La tua voce viene trasformata in testo da Whisper su questo dispositivo: la registrazione non viene inviata ed è gratis; il testo poi va al modello della chat come tutto ciò che digiti. Whisper riceve la lingua dell’app ({language}) e non ne rileva un’altra: per dettare in un’altra lingua, cambia la lingua dell’app ({where}) o scegli un fornitore. Whisper base è più veloce; Whisper small sbaglia meno (in russo circa la metà), ma è tre volte più grande da scaricare e da far lavorare.',
  'od.messagesNote':
    'Un messaggio vocale viene conservato come file del tuo spazio di lavoro e trascritto su questo dispositivo prima che l’assistente pianifichi la risposta: la registrazione resta qui, il suo testo va al modello della chat.',
  'od.sttMissing': 'il modello non è su questo dispositivo (scaricalo in Impostazioni → Voce)',
  'od.sttFailed':
    'il modello su questo dispositivo non è riuscito a funzionare (forse il browser ha poca memoria)',
  'od.sttTimeout': 'il modello di questo dispositivo ha impiegato troppo ed è stato fermato',
  'od.sttAbsent':
    'Il riconoscimento vocale è impostato su questo dispositivo, ma {model} non c’è - eliminato, cancellato dal browser, oppure questo è un altro dispositivo. Scaricalo qui sotto o scegli un fornitore: fino ad allora non c’è riconoscimento vocale.',
  'od.offline': 'Funziona offline: il modello e il suo ambiente di esecuzione sono conservati qui.',
  'od.mayEvict':
    'Il browser può rimuoverlo quando il dispositivo resta senza spazio - e Safari, per un sito non aggiunto alla schermata Home, dopo 7 giorni senza visite. Si può scaricare di nuovo.',
  'od.noSpace':
    'Spazio insufficiente: il browser lascia a questo sito {free} e il modello richiede {size}. Libera spazio o scegli un fornitore.',
  'od.deleteAskSearch':
    'Eliminare {model} ({size}) da questo dispositivo? La ricerca per significato si disattiva e i suoi vettori vengono eliminati. Puoi scaricarlo di nuovo e riattivarla.',
  'od.deleteAskVoice':
    'Eliminare {model} ({size}) da questo dispositivo? Il riconoscimento vocale su questo dispositivo si ferma finché non lo scarichi di nuovo - nessun fornitore subentra.',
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
  'app.crashed': 'Qualcosa è andato storto in questa schermata.',
  'app.resetChat': 'Reimposta questa chat',
  'pwa.offline':
    'Sei offline. L’app si apre anche senza rete, ma per le risposte serve una connessione al fornitore.',
  'awr.status.idle': 'In attesa',
  'awr.status.initializing': 'Preparazione…',
  'awr.status.ready': 'Pronto',
  'awr.status.running': 'Al lavoro…',
  'awr.status.error': 'Avvio non riuscito',
  'awr.history': 'Chat',
  'awr.newChat': 'Nuova chat',
  'awr.totalUsage': 'Token usati in questa conversazione, per tipo',
  'awr.showHistory': 'Mostra le chat',
  'awr.close': 'Chiudi',
  'awr.steps': { one: '{count} passaggio', many: '{count} di passaggi', other: '{count} passaggi' },
  'awr.toolCalls': {
    one: '{count} chiamata a strumenti',
    many: '{count} di chiamate a strumenti',
    other: '{count} chiamate a strumenti',
  },
  'awr.answerThoughts': 'Ragionamento sulla risposta',
  'awr.answerStopped': 'Interrotto.',
  'awr.stepThoughts': 'Ragionamento',
  'awr.usageTitle': 'Token usati per questa risposta, per tipo',
  'awr.planned': 'Piano',
  'awr.replanned': 'Piano modificato: {reason}',
  'awr.placeholder': 'Scrivi all’assistente…  ( / per i comandi )',
  'awr.placeholderBusy': 'Di’ qualcosa all’assistente mentre lavora…',
  'awr.message': 'Messaggio',
  'awr.commands': 'Comandi',
  'awr.commandsTitle': 'Comandi ( / )',
  'awr.send': 'Invia',
  'awr.steer': 'Invia all’assistente',
  'awr.stop': 'Interrompi',
  'awr.dismiss': 'Chiudi',
  'awr.elicitTitle': 'Una domanda da un server MCP',
  'awr.elicitLead': 'Il server MCP «{server}» ti chiede una risposta',
  'awr.elicitDuring': 'durante',
  'awr.elicitFrom': 'Dal server «{server}»',
  'awr.elicitRequired': 'obbligatorio',
  'awr.elicitChoose': 'Scegli…',
  'awr.elicitSubmit': 'Invia',
  'awr.elicitDecline': 'Rifiuta',
  'awr.elicitErr.required': '{field} è obbligatorio.',
  'awr.elicitErr.tooShort': '{field} deve avere almeno {limit} caratteri.',
  'awr.elicitErr.tooLong': '{field} può avere al massimo {limit} caratteri.',
  'awr.elicitErr.email': '{field} deve essere un indirizzo email.',
  'awr.elicitErr.uri': '{field} deve essere un indirizzo completo, come https://example.com.',
  'awr.elicitErr.date': '{field} deve essere una data.',
  'awr.elicitErr.dateTime': '{field} deve essere una data con l’ora.',
  'awr.elicitErr.notNumber': '{field} deve essere un numero.',
  'awr.elicitErr.notInteger': '{field} deve essere un numero intero.',
  'awr.elicitErr.belowMinimum': '{field} deve essere {limit} o più.',
  'awr.elicitErr.aboveMaximum': '{field} deve essere {limit} o meno.',
  'awr.elicitErr.notAnOption': '{field} deve essere una delle opzioni.',
  'awr.elicitErr.tooFew': '{field}: scegline almeno {limit}.',
  'awr.elicitErr.tooMany': '{field}: scegline al massimo {limit}.',
  'awr.elicitFix': 'Campi da correggere: {count}',
  'awr.elicitExpiresIn': 'Annullata automaticamente tra {time}',
  'awr.elicitExpires': 'Annullata automaticamente se nessuno risponde',
  'awr.elicitAutomatic':
    'Una domanda del server MCP «{server}» ha ricevuto una risposta automatica e la chiamata al suo strumento non è terminata: {reason}.',
  'awr.elicitReason.timeout': 'nessuno ha risposto in tempo',
  'awr.elicitReason.stopped': 'l’esecuzione è stata interrotta',
  'awr.elicitReason.caps': 'erano già state fatte troppe domande',
  'awr.elicitReason.cannotShow': 'la domanda non si può mostrare qui',
  'awr.elicitReason.subagent': 'un aiutante non può farti domande',
  'awr.elicitReason.invalidAnswer': 'la risposta non corrispondeva al modulo e non è stata inviata',
  'awr.skillLead': 'Il server «{server}» offre la competenza «{skill}»',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · altri file: {count}',
  'awr.skillByUri': 'Non è nell’elenco del server: l’assistente l’ha chiesta con il suo indirizzo.',
  'awr.skillNested':
    'Si trova dentro la competenza «{enclosing}»: consentire quella non ha consentito questa.',
  'awr.skillPreview': 'Mostra cosa leggerebbe l’assistente',
  'awr.skillFiles': 'I suoi file sono letti come testo e mai eseguiti: {paths}',
  'awr.skillFilesMore': 'I suoi file sono letti come testo e mai eseguiti: {paths} e altri {count}',
  'awr.skillNote':
    'Istruzioni scritte dal server «{server}», non da te. Arrivano all’assistente solo se lo consenti, e ti verrà chiesto di nuovo se il server le cambia. Non possono cambiare le regole né i permessi dell’assistente.',
  'awr.skillAlways': 'Sempre per questo server',
  'awr.skillDeclined': 'la persona ha rifiutato la competenza',
  'awr.appFrom': 'App del server «{server}»',
  'awr.appSandboxed': 'in sandbox',
  'awr.appSandboxedOrigin': 'in sandbox sulla propria origine',
  'awr.appSandboxOrigin':
    'Gira sulla propria origine, {origin}: la sua memoria è sua, mai di questa pagina.',
  'awr.appSandboxFallback':
    'Non è su un’origine propria ({reason}), quindi non può girare in questa app.',
  'awr.appReason.config': 'l’indirizzo della sandbox non è utilizzabile',
  'awr.appReason.origins': 'dichiara troppe origini',
  'awr.appReason.noAnswer': 'la pagina della sandbox non ha risposto',
  'awr.appSandboxBroken':
    'L’app ha ricaricato il suo riquadro, quindi è stata fermata. Ricaricala per ricominciare.',
  'awr.appWaiting': 'ti aspetta',
  'awr.appWaitingFocus': 'Vai a ciò che l’app aspetta',
  'awr.appPromptsLabel': 'Ciò che aspetta l’app del server «{server}»',
  'awr.appTag': 'app',
  'awr.appsCount': 'App: {count}',
  'awr.appLoading': 'Caricamento dell’app…',
  'awr.appFailed': 'Impossibile mostrare l’app: {reason}',
  'awr.appUnavailable':
    'Il server «{server}» non è connesso, quindi la sua app non si può mostrare.',
  'awr.appHidden': 'nascosta',
  'awr.appShow': 'Mostra',
  'awr.appMenu': 'Menu dell’app',
  'awr.appReload': 'Ricarica l’app',
  'awr.appOpenPanel': 'Apri nel pannello',
  'awr.appTaller': 'Più alta della chat: questa app scorre dentro il suo riquadro.',
  'awr.appHide': 'Nascondi l’app',
  'awr.appServedBy':
    'Fornita da {server} come {uri}. Non può leggere questa chat, le tue chiavi né i tuoi file.',
  'awr.appInPanel': 'aperta nel pannello',
  'awr.appBringBack': 'Riporta qui',
  'awr.appClosePanel': 'Chiudi il pannello',
  'awr.appPanelNote':
    'Contenuto del server «{server}». Non può leggere questa chat, le tue chiavi né i tuoi file.',
  'awr.appFrameName': 'App del server {server}',
  'awr.appRan': 'L’app ha eseguito {names}',
  'awr.appRefused': 'rifiutato',
  'awr.approvalLeadApp': 'L’app «{server}» vuole eseguire',
  'awr.approvalFromAppRead':
    'Lo chiede l’app, non l’assistente. Questo strumento legge soltanto dati sul server «{server}».',
  'awr.approvalFromAppWrite':
    'Lo chiede l’app, non l’assistente. Questo strumento modifica dati sul server «{server}».',
  'awr.appLinkLead': 'L’app «{server}» vuole aprire un link. Aprirlo?',
  'awr.appLinkNote':
    'Si apre in una nuova scheda, fuori da questa chat. Controlla il nome del sito prima di continuare.',
  'awr.appLinkOpen': 'Apri',
  'awr.appMessageLead': 'L’app «{server}» vuole mettere un messaggio nella tua casella',
  'awr.appMessageNote':
    'Non viene inviato nulla finché non lo invii tu, e puoi prima modificarlo. È il testo dell’app, non il tuo.',
  'awr.appMessageAccept': 'Metti nella casella del messaggio',
  'awr.appMessageDiscard': 'Scarta',
  'awr.model': 'Modello',
  'awr.toolConsent': 'Permesso per gli strumenti',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Non chiedere mai: ogni strumento viene eseguito, dell’assistente e di un’app; una regola impostata per uno strumento vale ancora',
  'awr.mode.askWrites': 'Chiedi',
  'awr.mode.askWritesHint':
    'Gli strumenti di sola lettura subito; chiedi prima di tutto ciò che esegue codice o modifica dati',
  'awr.mode.askAll': 'Chiedi sempre',
  'awr.mode.askAllHint': 'Chiedi prima di ogni chiamata a uno strumento',
  'awr.mode.readOnly': 'Sola lettura',
  'awr.mode.readOnlyHint': 'Solo strumenti che leggono; rifiuta il resto senza chiedere',
  'awr.timerRunning': 'Questa risposta dura da',
  'awr.timerLast': 'L’ultima risposta ha richiesto',
  'awr.compacted': 'La conversazione è stata riassunta per starci · {before} → {after} token',
  'awr.group.commands': 'Comandi',
  'awr.group.consent': 'Permessi',
  'awr.cmd.compact': 'Riassumi la conversazione per liberare spazio',
  'awr.cmd.new': 'Svuota questa conversazione',
  'awr.cmd.stop': 'Interrompi la risposta in corso',
  'awr.cmd.autopilot': 'Esegui ogni strumento senza chiedere',
  'awr.cmd.ask': 'Chiedi prima degli strumenti che eseguono codice o modificano dati',
  'awr.cmd.askAll': 'Chiedi prima di ogni chiamata a uno strumento',
  'awr.cmd.readOnly': 'Solo lettura; rifiuta le modifiche',
  'awr.historyEmpty': 'Ancora nessuna chat salvata.',
  'awr.deleteChat': 'Elimina la chat',
  'awr.messagesCount': {
    one: '{count} messaggio',
    many: '{count} di messaggi',
    other: '{count} messaggi',
  },
  'awr.approvalLead': 'L’assistente vuole eseguire',
  'awr.approve': 'Consenti una volta',
  'awr.alwaysAllow': 'Consenti sempre',
  'awr.deny': 'Nega',
  'awr.declinedReason': 'l’utente ha rifiutato',
  'awr.readOnlyTool': 'sola lettura',
  'awr.consentWaiting': 'in attesa della tua risposta',
  'awr.consentAllowed': 'consentito',
  'awr.consentDenied': 'negato',
  'awr.consentDeniedReason': 'negato: {reason}',
  'awr.questionLead': 'L’assistente ti chiede',
  'awr.questionSeveral': 'Scegline una o più, poi Invia.',
  'awr.questionOther': 'Altro…',
  'awr.questionOtherLabel': 'La tua risposta',
  'awr.questionSkip': 'Salta',
  'awr.questionExpiresIn': 'Se non rispondi, l’assistente deciderà da solo tra {time}',
  'awr.questionRemote': 'Si risponde nell’altra scheda, dove lavora l’assistente.',
  'awr.questionAutomatic': 'L’assistente è andato avanti senza la tua risposta: {reason}.',
  'awr.questionReasonTimeout': 'nessuno ha risposto in tempo',
  'awr.questionReasonFailed': 'non è stato possibile farti la domanda',
  'awr.queuedWaiting': 'in attesa del prossimo passaggio dell’assistente',
  'awr.queuedForSessionTab': 'in attesa che l’altra scheda finisca',
  'awr.queuedForSessionRun': 'in attesa che finisca l’altra risposta',
  'awr.queuedForOtherTab': 'in attesa che l’altra scheda lo riceva',
  'awr.noteRound': 'hai detto, tra due chiamate a strumenti',
  'awr.noteStep': 'hai detto, dopo questo passaggio',
  'awr.noteFinal': 'hai detto, prima della risposta',
  'awr.undelivered': {
    one: 'Non consegnato ({count} messaggio)',
    many: 'Non consegnati ({count} di messaggi)',
    other: 'Non consegnati ({count} messaggi)',
  },
  'awr.sendUndelivered': 'Invia ora',
  'awr.discardUndelivered': 'Scarta',
  'awr.remoteRunning':
    'L’assistente sta lavorando a questa chat in un’altra scheda: seguilo qui, scrivigli o interrompilo.',
  'awr.remoteWaitingConsent': 'Aspetta la tua risposta nell’altra scheda.',
  'awr.remoteGone':
    'La scheda in cui l’assistente lavorava a questa chat si è chiusa prima che finisse.',
  'awr.sessionBusyTab': 'In attesa che l’altra scheda finisca questa chat…',
  'awr.sessionBusyRun': 'In attesa che finisca l’altra risposta di questa chat…',
  'awr.fromAnotherTab': 'da un’altra scheda',
  'awr.failed': 'non riuscita',
  'awr.toolCostTitle':
    'Token stimati degli argomenti e del risultato letto dal modello, e durata della chiamata',
  'awr.tier.light': 'leggero',
  'awr.tier.standard': 'standard',
  'awr.tier.strong': 'potente',
  'awr.tierReason.planned': 'Il pianificatore ha scelto questo modello per il passaggio',
  'awr.tierReason.default':
    'Il pianificatore non ha valutato questo passaggio, quindi gira sul modello bilanciato',
  'awr.tierReason.fallback':
    'Il modello chiesto dal pianificatore non è impostato, quindi il passaggio lo svolge il più vicino',
  'awr.escalation.blocked': 'ha segnalato un ostacolo',
  'awr.escalation.emptyResult': 'non ha prodotto alcun risultato',
  'awr.escalation.toolArguments': 'gli argomenti delle sue chiamate restavano illeggibili',
  'awr.escalation.outputCut': 'la sua risposta è stata troncata',
  'awr.escalation.error': 'la chiamata al modello non è riuscita',
  'awr.escalated': 'Passato a un modello più potente: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Cosa aveva scritto il tentativo precedente',
  'awr.escalations': {
    one: '{count} passaggio di mano',
    many: '{count} di passaggi di mano',
    other: '{count} passaggi di mano',
  },
  'awr.attemptTag': 'tentativo {n}',
  'awr.replayed': 'non rieseguito',
  'awr.replayedTitle':
    'Questa chiamata era già riuscita in un tentativo precedente, quindi non è stata eseguita due volte: il modello ha ricevuto il risultato precedente',
  'awr.replanFailed':
    'Non è stato possibile rivedere il piano: l’assistente ha proseguito con quello',
  'awr.files': 'File',
  'awr.showFiles': 'Mostra i file',
  'awr.attachments': 'Allegati',
  'awr.dropHint': 'Trascina qui i file per allegarli',
  'awr.attach': 'Allega file',
  'awr.attachTitle': 'Allega file o immagini (puoi anche incollarli o trascinarli)',
  'awr.attachmentsOnly': '(allegati)',
  'awr.binaryText': '{name} non è un file di testo, quindi non può essere allegato come testo.',
  'awr.downscaledFrom': 'ridotta da {size}',
  'awr.convertedFrom': 'convertito da {name}',
  'awr.tooManyImages': '{names}: non aggiunto - in un messaggio stanno al massimo {max} immagini.',
  'awr.messageTooLarge': '{names}: non aggiunto - il messaggio supererebbe {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Testo incollato · {count} carattere',
    many: 'Testo incollato · {count} caratteri',
    other: 'Testo incollato · {count} caratteri',
  },
  'awr.dictatedText': {
    one: 'Testo dettato · {count} carattere',
    many: 'Testo dettato · {count} caratteri',
    other: 'Testo dettato · {count} caratteri',
  },
  'awr.inputLimit': {
    one: 'Un messaggio contiene al massimo {count} carattere',
    many: 'Un messaggio contiene al massimo {count} caratteri',
    other: 'Un messaggio contiene al massimo {count} caratteri',
  },
  'awr.inputLimitReached': {
    one: 'Il messaggio è pieno: {count} carattere. Un testo incollato più lungo viene allegato come file.',
    many: 'Il messaggio è pieno: {count} caratteri. Un testo incollato più lungo viene allegato come file.',
    other:
      'Il messaggio è pieno: {count} caratteri. Un testo incollato più lungo viene allegato come file.',
  },
  'awr.longTextRefused': {
    one: 'Il testo è più lungo di quanto contenga un messaggio ({count} carattere): non è stato inserito.',
    many: 'Il testo è più lungo di quanto contenga un messaggio ({count} caratteri): non è stato inserito.',
    other:
      'Il testo è più lungo di quanto contenga un messaggio ({count} caratteri): non è stato inserito.',
  },
  'awr.inputLimitFull': {
    one: 'Il messaggio è pieno: {count} carattere.',
    many: 'Il messaggio è pieno: {count} caratteri.',
    other: 'Il messaggio è pieno: {count} caratteri.',
  },
  'awr.pastedAsFile': {
    one: 'Testo incollato allegato come file: {count} carattere',
    many: 'Testo incollato allegato come file: {count} caratteri',
    other: 'Testo incollato allegato come file: {count} caratteri',
  },
  'awr.dictatedAsFile': {
    one: 'Testo dettato allegato come file: {count} carattere',
    many: 'Testo dettato allegato come file: {count} caratteri',
    other: 'Testo dettato allegato come file: {count} caratteri',
  },
  'awr.attachmentSaveFailed':
    '{names}: impossibile salvarlo su questo dispositivo, quindi il messaggio non è stato inviato. Liberate spazio o rimuovete il file, poi inviate di nuovo.',
  'awr.filesEmpty':
    'Ancora nessun file. Qui compare ciò che alleghi e ciò che scrive l’assistente.',
  'awr.download': 'Scarica',
  'awr.delete': 'Elimina',
  'awr.memorySaved': 'Ricordato',
  'awr.memoryUpdated': 'Memoria aggiornata',
  'awr.memoryForgotten': 'Dimenticato',
  'awr.memoryUndo': 'Annulla',
  'awr.memoryUndone': 'Annullato',
  'awr.lessonSaved': 'Imparato',
  'awr.lessonUpdated': 'Lezione aggiornata',
  'awr.lessonForgotten': 'Lezione dimenticata',
  'awr.preview': 'Anteprima',
  'awr.remove': 'Rimuovi {name}',
  'awr.noAttachmentsWhileBusy':
    'Non si possono aggiungere file mentre l’assistente lavora. Inviali con il prossimo messaggio.',
  'awr.mediaImage': 'Immagine creata dall’assistente: {path}',
  'awr.mediaReferences': 'Riferimento: {names}',
  'awr.mediaReferencesUnused':
    'Non usata: questo modello di immagini non accetta immagini di riferimento: {names}',
  'awr.imageOpen': "Apri l'immagine {name}",
  'awr.imagePrevious': 'Immagine precedente',
  'awr.imageNext': 'Immagine successiva',
  'awr.imageZoom': 'Dimensioni reali',
  'awr.imageCount': '{index} di {total}',
  'awr.filesWritten': 'File scritti in questa risposta: {count}',
  'awr.filesNamed': 'File in questa risposta: {count}',
  'awr.filesCount': 'File: {count}',
  'awr.showInFiles': 'Mostra nei file',
  'awr.kind.image': 'Immagine',
  'awr.kind.text': 'Testo',
  'awr.kind.file': 'File',
  'awr.fileOpen': 'Apri {name}',
  'awr.fileLinkOpen': '{text} - apri il file {name}',
  'awr.fileDownload': 'Scarica {name}',
  'awr.fileGone': 'non è più tra i file',
  'awr.fileNoPreview': 'Questo tipo di file non ha un’anteprima. Scaricalo per aprirlo.',
  'awr.fileCut': 'Sono mostrati solo i primi {chars} caratteri. Scarica il file per il resto.',
  'awr.fileShowRest': 'Mostra il resto',
  'awr.fileShowLess': 'Mostra meno',
  'awr.fileRendered': 'Formattato',
  'awr.fileSource': 'Sorgente',
  'awr.closePreview': 'Chiudi l’anteprima',
  'awr.fileLines': 'Righe: {count}',
  'awr.htmlSourceNote': 'mostrato come testo, non viene eseguito nulla',
  'awr.htmlFrameTitle': 'HTML scritto dall’assistente',
  'awr.htmlSandboxed': 'isolato',
  'awr.htmlNoNetwork': 'senza rete',
  'awr.htmlScriptsOff': 'script disattivati',
  'awr.htmlLinkedFiles': 'i file collegati non vengono caricati: {names}',
  'awr.htmlTooLarge':
    'Questa pagina è troppo grande per l’anteprima. Viene mostrato il codice sorgente.',
  'awr.htmlTaller': 'Aumenta l’altezza dell’anteprima',
  'awr.htmlShorter': 'Riduci l’altezza dell’anteprima',
  'awr.usageMedia': 'Immagini create: {count}',
  'awr.dictate': 'Detta',
  'awr.dictateTitle': 'Dettatura: parlate, poi correggete le parole prima di inviare',
  'awr.stopDictation': 'Interrompi la dettatura',
  'awr.micListening': 'In ascolto — toccate per finire',
  'awr.listening': 'In ascolto… toccate di nuovo il microfono per finire',
  'awr.transcribing': 'Trascrizione…',
  'awr.micDenied':
    'Il microfono è bloccato per questo sito. Consentitelo nelle impostazioni del sito del browser (l’icona accanto all’indirizzo) e riprovate.',
  'awr.micMissing': 'Su questo dispositivo non è stato trovato alcun microfono.',
  'awr.micBusy': 'Il microfono è in uso da un’altra app.',
  'awr.micUnsupported': 'Questo browser non può registrare audio su questa pagina.',
  'awr.dictationFailed': 'La dettatura non ha funzionato.',
  'awr.recordVoiceMessage': 'Registra un messaggio vocale',
  'awr.voiceMessage': 'Messaggio vocale',
  'awr.recording': 'Registrazione {elapsed}',
  'awr.recordingDone': 'Allega la registrazione',
  'awr.recordingCancel': 'Scarta la registrazione',
  'awr.recordingLimit':
    'La registrazione ha raggiunto la durata massima e si è fermata; è allegata.',
  'awr.audioAttachment': 'Messaggio vocale {name}',
  'awr.transcriptOf': 'Trascrizione di {name}',
  'awr.transcriptNote':
    'Ciò che è stato detto nella vostra registrazione, come l’ha sentito il modello voce-testo. Può contenere errori.',
  'awr.readAloud': 'Ascolta',
  'awr.readAloudPause': 'Pausa',
  'awr.readAloudResume': 'Riprendi',
  'awr.readAloudStop': 'Interrompi la lettura',
  'awr.readAloudLoading': 'Preparazione dell’audio…',
  'awr.readAloudCode': 'Qui c’è un blocco di codice; non viene letto.',
  'awr.readAloudFailed': 'Non è stato possibile leggerlo ad alta voce.',
}

export default it
