import type { Catalog } from '../en.ts'

/** Deutsch. Anrede mit „Sie“. */
const de: Catalog = {
  'onb.title': 'Ihr Assistent, direkt im Browser',
  'onb.lead':
    'Verbinden Sie einen Modellanbieter mit Ihrem eigenen API-Schlüssel. Der Schlüssel wird verschlüsselt auf diesem Gerät gespeichert und nur an diesen Anbieter gesendet.',
  'onb.pick': 'Anbieter wählen',
  'onb.more': 'Weitere Anbieter können Sie später in den Einstellungen verbinden.',
  'prov.google': 'Gemini-Modelle. Es gibt ein kostenloses Kontingent.',
  'prov.anthropic': 'Claude-Modelle.',
  'prov.openai': 'GPT-Modelle.',
  'prov.openrouter': 'Ein Schlüssel für Modelle vieler Firmen.',
  'prov.deepseek': 'DeepSeek-Modelle.',
  'prov.qwen': 'Qwen-Modelle von Alibaba Cloud.',
  'prov.kimi': 'Kimi-Modelle von Moonshot AI.',
  'prov.cloudflareGateway':
    'Ihr Cloudflare AI Gateway: die Modelle vieler Anbieter unter einer Adresse, dazu Bilder und Sprache aus Workers AI.',
  'prov.local':
    'Ihre eigenen OpenAI-kompatiblen Server - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, ein Gateway: einer oder mehrere, für Chat, Bilder oder Sprache. Meist ohne Schlüssel; auf diesem Computer verlässt nichts den Computer.',
  'prov.localName': 'Ihr Server (OpenAI-kompatibel)',
  'srv.add': 'Server hinzufügen',
  'srv.edit': 'Bearbeiten',
  'srv.editTitle': '{server} bearbeiten',
  'srv.rowBlurb': 'Ihr eigener OpenAI-kompatibler Server.',
  'srv.removeConfirm':
    '{server} entfernen? Adresse, Schlüssel, zusätzliche Header, Modellliste und eigene Stimmen werden von diesem Gerät gelöscht, und die dort erstellten Stimmen werden auf dem Server gelöscht, wo seine API das kann.',
  'srv.name': 'Name',
  'srv.nameHint': 'Wie die App diesen Server nennt, zum Beispiel „Ollama“ oder „Bilder“.',
  'srv.nameTaken': 'Einer Ihrer anderen Server hat diesen Namen.',
  'srv.addressHelp':
    'https:// funktioniert mit jedem Host. Einfaches http:// nur mit localhost und 127.0.0.1: Diese Seite wird über https geladen, und der Browser blockiert von dort Anfragen an jede andere http-Adresse (gemischte Inhalte).',
  'srv.keepSecret':
    'Leer lassen, um den gespeicherten Wert zu behalten. Er bleibt nur, solange die Adresse gleich bleibt.',
  'srv.headerName': 'Header-Name',
  'srv.headerValue': 'Wert',
  'srv.headerAdd': 'Header hinzufügen',
  'srv.headerRemove': 'Diesen Header entfernen',
  'prov.webllmName': 'Chat auf diesem Gerät',
  'prov.webllm':
    'Ein Chatmodell in Ihrem Browser, einmal von Hugging Face und GitHub geladen: kein Schlüssel, und was Sie ihm schreiben, bleibt auf dem Gerät. Nur Chat - keine Bilder, Websuche oder Sprache darüber.',
  'key.title': '{provider} verbinden',
  'key.apiKey': 'API-Schlüssel',
  'key.getKey': 'Woher bekomme ich einen Schlüssel?',
  'key.show': 'Anzeigen',
  'key.hide': 'Ausblenden',
  'key.connect': 'Verbinden',
  'key.checking': 'Wird geprüft…',
  'key.back': 'Zurück',
  'key.note':
    'Zur Prüfung fragt die App beim Anbieter die Liste seiner Modelle ab. Danach wird der Schlüssel verschlüsselt in diesem Browser gespeichert.',
  'key.required': 'Bitte füllen Sie dieses Feld aus.',
  'key.region': 'Region',
  'key.regionHint': 'Ein Schlüssel funktioniert nur in der Region, in der er erstellt wurde.',
  'key.baseUrl': 'Serveradresse',
  'key.baseUrlHint':
    'Seine OpenAI-kompatible Adresse. Einfaches http nur auf localhost oder 127.0.0.1.',
  'key.baseUrlHintApp': 'Seine OpenAI-kompatible Adresse.',
  'key.plainHttp': 'Einfaches http: Schlüssel und Chat gehen unverschlüsselt über dieses Netzwerk.',
  'key.apiKeyOptional': 'API-Schlüssel (optional)',
  'key.apiKeyOptionalHint':
    'Nur wenn der Server einen verlangt. Er wird nur an diese Adresse gesendet.',
  'key.window': 'Kontextfenster (Token)',
  'key.windowHint':
    'Geben Sie das Fenster an, mit dem der Server gestartet wurde (wie, steht in der Hilfe unten). Leer: was der Server angibt, sonst 4.096.',
  'key.tools': 'Werkzeugaufrufe',
  'key.toolsHint': 'Im Zweifel die erste Option behalten: Sie funktioniert mit jedem Modell.',
  'key.images': 'Bilder',
  'key.imageModel': 'Bildmodell (optional)',
  'key.imageModelHint':
    'Das Modell Ihres Servers, das Bilder erzeugt (POST /v1/images/generations). Leer: eines, dessen Name es sagt, wird in seiner Liste gefunden.',
  'key.imageEdits': 'Referenzbilder',
  'key.speechModel': 'Sprachmodell (optional)',
  'key.speechModelHint':
    'Das Modell, mit dem Ihr Server vorliest (POST /v1/audio/speech), zum Beispiel tts-1-hd. Leer: eines, dessen Name es sagt, wird in seiner Liste gefunden.',
  'key.headers': 'Zusätzliche Header (optional)',
  'key.headersHint':
    'Nur an die Adresse dieses Servers gesendet - zum Beispiel CF-Access-Client-Id und CF-Access-Client-Secret für ein Gateway hinter Cloudflare Access. Ein solches Gateway muss in seinen CORS-Einstellungen auch die Herkunft dieser Seite erlauben.',
  'cfg.address': 'Adresse des Gateways',
  'cfg.addressHint':
    'Die Adresse Ihres Gateways auf Ihrer eigenen Domain, zum Beispiel https://ai.example.com - mit oder ohne /compat.',
  'cfg.token': 'Gateway-Token (optional)',
  'cfg.tokenHint':
    'Nur für ein Gateway mit Authentifizierung: AI Gateway → Ihr Gateway → Settings → Authenticated Gateway → Create token. Wird als cf-aig-authorization gesendet.',
  'cfg.accessId': 'Cloudflare Access: Client ID (optional)',
  'cfg.accessIdHint':
    'Nur für ein Gateway hinter Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (optional)',
  'cfg.accessSecretHint':
    'Wird nur einmal angezeigt, beim Erstellen des Service-Tokens. Füllen Sie beide Access-Felder aus oder keines.',
  'cfg.imageModel': 'Bildmodell (optional)',
  'cfg.imageModelHint':
    'Die ID eines Workers-AI-Modells, zum Beispiel @cf/black-forest-labs/flux-1-schnell. Die Liste des Gateways nennt keine Bildmodelle, darum werden einige bekannte trotzdem angeboten.',
  'cfg.help':
    'Nutzen Sie ein Gateway auf Ihrer eigenen Domain (AI Gateway → Ihr Gateway → Domains), das {origin} zulässt. Ein Browser kann gateway.ai.cloudflare.com nicht aufrufen: Dort darf eine andere Website die Antworten nicht lesen.',
  'cfg.docs': 'Dokumentation zum Cloudflare AI Gateway',
  'region.international': 'International',
  'region.singapore': 'International (Singapur)',
  'region.china': 'China',
  'region.beijing': 'China (Peking)',
  'opt.toolsPrompted': 'Über Anweisungen (jedes Modell)',
  'opt.toolsNative': 'Natives Function Calling',
  'opt.imagesNo': 'Die Modelle lesen nur Text',
  'opt.imagesYes': 'Die Modelle lesen auch Bilder',
  'opt.editsNo': 'Nur aus einer Beschreibung',
  'opt.editsYes': 'Auch aus Ihren Bildern (/v1/images/edits)',
  'local.note':
    'Zur Prüfung der Adresse fragt die App den Server nach seiner Modellliste. Danach werden Adresse und Schlüssel verschlüsselt in diesem Browser gespeichert.',
  'local.test': 'Verbindung testen',
  'local.testing': 'Wird getestet…',
  'local.testOk': 'Der Server unter {url} antwortet. Modelle: {count} - {models}',
  'local.testImages': 'Erzeugt Bilder: {models}',
  'local.help.title': 'So starten Sie Ihren Server für diese Seite',
  'local.help.intro':
    'Die App ruft den Server direkt von dieser Seite auf: Nichts läuft über Dritte. Starten Sie den Server, erlauben Sie ihm diese Seite ({origin}) und geben Sie oben seine Adresse ein.',
  'local.help.address': 'Adresse:',
  'local.help.allow': 'Diese Seite erlauben:',
  'local.help.ollamaMac': 'macOS-App: Führen Sie dies aus und starten Sie Ollama dann neu:',
  'local.help.ollamaLinux':
    'Linux-Dienst: Führen Sie systemctl edit ollama.service aus, fügen Sie diese Zeile unter [Service] ein, dann systemctl daemon-reload, und starten Sie Ollama neu:',
  'local.help.lmstudioApp':
    'In der App: Developer → Server Settings → Enable CORS. Oder starten Sie den Server so:',
  'local.help.llamaNote':
    'Er erlaubt jede Seite, außer er läuft mit --tools, --agent oder MCP; neuere Builds lauschen auf Port 9931.',
  'local.help.window':
    'Tragen Sie das Kontextfenster ein, das der Server wirklich nutzt (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge und Firefox fragen eventuell, ob diese Website Geräte in Ihrem Netzwerk erreichen darf: Erlauben Sie es.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) lässt keine Website einen Server auf Ihrem Computer erreichen: Nutzen Sie Chrome, Edge oder Firefox.',
  'local.help.lan':
    'Einen Server auf einem anderen Computer Ihres Netzwerks (http://192.168…) lehnen Browser und die Sicherheitsrichtlinie der App ab: Geben Sie ihm eine https-Adresse.',
  'local.help.more': 'Mehr in der Anleitung der App',
  'err.unauthorized':
    'Der Anbieter hat den Schlüssel nicht akzeptiert ({status}). Prüfen Sie, ob er vollständig kopiert wurde.',
  'err.forbidden': 'Der Schlüssel hat dafür keine Berechtigung (403). Prüfen Sie seine Rechte.',
  'err.rateLimited':
    'Der Anbieter lehnt gerade ab (429): zu viele Anfragen oder das Kontingent ist aufgebraucht.',
  'err.noBalance':
    'Der Anbieter hat abgelehnt: Das Guthaben des Kontos ist aufgebraucht ({status}). Laden Sie es beim Anbieter auf und versuchen Sie es erneut.',
  'err.contentFilter':
    'Der Inhaltsfilter des Anbieters hat diese Anfrage abgelehnt ({status}). Formulieren Sie sie anders und versuchen Sie es erneut.',
  'err.notFound': 'Der Anbieter kennt diese Adresse nicht (404).',
  'err.server':
    'Der Anbieter hat mit einem Fehler geantwortet ({status}). Versuchen Sie es gleich noch einmal.',
  'err.network':
    'Der Anbieter ist nicht erreichbar. Prüfen Sie die Verbindung; auch eine Browsererweiterung kann die Anfrage blockieren.',
  'err.offline': 'Sie sind offline. Stellen Sie eine Verbindung her und versuchen Sie es erneut.',
  'err.noModels':
    'Der Schlüssel funktioniert, aber der Anbieter hat kein Chatmodell, das Werkzeuge aufrufen kann.',
  'err.badResponse': 'Der Anbieter hat anders geantwortet, als die App erwartet hat.',
  'err.invalidCredential':
    'Einige Angaben haben nicht die Form, die der Anbieter verwendet. Bitte prüfen Sie sie und versuchen Sie es erneut.',
  'err.localUnreachable':
    'Unter {url} hat nichts geantwortet. Prüfen Sie, ob der Server unter dieser Adresse und diesem Port läuft. In Safari kann eine Website Ihren Computer nicht erreichen: Nutzen Sie Chrome, Edge oder Firefox.',
  'err.localCors':
    'Der Server unter {url} hat geantwortet, diese Seite aber abgelehnt (CORS). Erlauben Sie ihm {origin} - {fix} - und starten Sie ihn neu.',
  'err.localBlocked':
    'Der Browser lässt diese Website {url} nicht erreichen. Erlauben Sie in den Website-Einstellungen (neben der Adressleiste) den Zugriff auf Ihr Netzwerk bzw. dieses Gerät und versuchen Sie es erneut.',
  'err.localUrlInvalid':
    'Das ist keine Serveradresse. Geben Sie z. B. http://localhost:11434/v1 ein.',
  'err.localUrlScheme': 'Nur http://- und https://-Adressen sind möglich.',
  'err.localUrlInsecure':
    'Einfaches http geht nur mit localhost oder 127.0.0.1 (dieser Computer): Anderswo lehnen Browser es von einer https-Seite ab, ebenso die Sicherheitsrichtlinie der App. Für einen Server auf einem anderen Computer nutzen Sie https.',
  'err.localUrlUserinfo':
    'Kein Benutzername oder Passwort in die Adresse: Geben Sie den Schlüssel in sein eigenes Feld ein.',
  'err.localUrlQuery': 'Geben Sie die Adresse ohne ? oder # ein.',
  'err.localUrlOutside':
    'Die App hat keine Anfrage außerhalb der Adresse des Servers ({base}) gesendet: Nur diese Adresse erhält den Schlüssel.',
  'err.localImageElsewhere':
    'Ihr Server hat mit einem Bild unter einer anderen Adresse geantwortet. Die App holt Bilder nur vom Server selbst.',
  'err.localWindow': 'Das Kontextfenster ist eine Anzahl Token, ab 2.048.',
  'err.localNoModels':
    'Der Server antwortet, nennt aber kein nutzbares Modell - kein Chat-, Bild- oder Sprachmodell. Laden Sie zuerst eines (zum Beispiel ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access braucht Client ID und Client Secret. Füllen Sie beide aus oder lassen Sie beide leer.',
  'err.cfHost':
    'Ein Browser kann gateway.ai.cloudflare.com nicht aufrufen: {origin} darf die Antworten nicht lesen (CORS). Nutzen Sie ein Gateway auf Ihrer eigenen Domain (AI Gateway → Ihr Gateway → Domains).',
  'err.cfCors':
    'Das Gateway unter {url} hat geantwortet, aber diese Seite abgelehnt (CORS). Es muss {origin} zulassen. Hinter Cloudflare Access prüfen Sie auch Client ID und Client Secret.',
  'err.cfUnreachable':
    'Unter {url} hat nichts geantwortet. Prüfen Sie die Adresse des Gateways und Ihre Verbindung.',
  'err.cfRefused':
    'Das Gateway hat den Zugriff verweigert ({status}). Prüfen Sie das Gateway-Token sowie Client ID und Client Secret von Cloudflare Access.',
  'err.cfUrlInvalid':
    'Das ist keine Gateway-Adresse. Geben Sie eine wie https://ai.example.com ein.',
  'err.cfModel':
    'Das Bildmodell ist eine Workers-AI-ID, zum Beispiel @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Dieser Header kann nicht gesendet werden: {name}. Verwenden Sie einen einfachen Namen (Buchstaben, Ziffern, Bindestriche), den der Browser erlaubt, mit einem Wert in einer Zeile.',
  'err.serverSaid': '{server} hat mit einem Fehler geantwortet ({status}): „{message}“',
  'err.localRun':
    'Ihr Server hat nicht geantwortet. Prüfen Sie, ob er noch läuft und diese Seite erlaubt (Einstellungen → Anbieter).',
  'err.run':
    'Die Antwort konnte nicht fertiggestellt werden. Versuchen Sie es erneut; passiert es wieder, prüfen Sie den Anbieter und seine Modelle in den Einstellungen.',
  'err.runContext':
    'Dieses Gespräch ist für {model} zu lang (sein Fenster hat ~{window} Token), auch mit zusammengefasstem früheren Teil. Beginnen Sie einen neuen Chat oder wählen Sie ein Modell mit größerem Fenster.',
  'err.runContextNoSize':
    'Dieses Gespräch ist für das Fenster von {model} zu lang, auch mit zusammengefasstem früheren Teil. Beginnen Sie einen neuen Chat oder wählen Sie ein Modell mit größerem Fenster.',
  'err.runOverhead':
    'Allein die Anweisungen und Werkzeuge des Agenten brauchen etwa {tokens} Token, mehr als das Fenster von {model} fasst. Wählen Sie ein Modell mit größerem Fenster oder schalten Sie einige MCP-Server und Skills aus.',
  'err.runNoPlan':
    '{model} hat sich nicht an das Format des Agenten gehalten: kein Plan, den der Agent lesen konnte. Versuchen Sie es erneut oder wählen Sie ein stärkeres Modell.',
  'err.runCutOff':
    '{model} wurde bei {tokens} Token abgeschnitten, bevor sein Plan fertig war. Wählen Sie ein stärkeres Modell oder eines mit größerem Fenster.',
  'err.runCutAssumed':
    '{model} wurde bei {tokens} Tokens abgeschnitten, bevor der Plan fertig war: sein Anteil an einem Fenster von {window} Tokens, das die App angenommen hat, weil {server} keins nennt. Wenn der Server es mit einem größeren Fenster ausführt, tragen Sie es in den Feineinstellungen dieses Modells ein.',
  'err.runNoAnswer':
    '{model} hat keine Antwort geschrieben. Versuchen Sie es erneut oder wählen Sie ein stärkeres Modell.',
  'err.toolsRefused':
    '{server} hat Werkzeugaufrufe für {model} abgelehnt. Stellen Sie unter Einstellungen → Anbieter die Werkzeugaufrufe auf „Über Anweisungen“ oder wählen Sie ein anderes Modell.',
  'tiers.title': 'Modelle',
  'tiers.providerTitle': 'Modelle von {provider}',
  'tiers.lead': 'Für Sie aus dem Angebot von {provider} ausgewählt. Jedes lässt sich ändern.',
  'tiers.leadAll':
    'Für Sie aus dem Angebot Ihrer Anbieter ausgewählt. Jede Rolle kann jedes Modell jedes Anbieters übernehmen.',
  'tiers.providerLead':
    'Das Modell, das {provider} jeder Rolle gibt. Wählen Sie eines seiner Modelle, um es für diese Rolle zu verwenden.',
  'tiers.allRoles': 'Rollen über alle Anbieter',
  'tiers.smart': 'Klug',
  'tiers.smartHint': 'Plant die Arbeit und schreibt die Antwort.',
  'tiers.medium': 'Ausgewogen',
  'tiers.mediumHint': 'Erledigt den Großteil der Arbeit.',
  'tiers.cheap': 'Schnell',
  'tiers.single':
    'Im Chat ist {model} für alles eingestellt. Diese drei gelten wieder, sobald Sie im Chat „Auto“ wählen.',
  'tiers.cheapHint': 'Einfache Schritte zum niedrigsten Preis.',
  'tiers.thinkingHint': 'Die Wahl im Chat hat Vorrang.',
  'tiers.thinkingDevice': 'Auf diesem Gerät: vom Modell festgelegt, nicht hier.',
  'tiers.acrossHint':
    'Jede Rolle wird aus all Ihren Anbietern gewählt: das stärkste Modell für „Klug“, das mit dem besten Preis-Leistungs-Verhältnis für „Ausgewogen“, das günstigste für „Schnell“. Jeder Aufruf geht an seinen eigenen Anbieter, mit dessen eigenem Schlüssel.',
  'tiers.fallback':
    'Ihre Wahl, {model} ({provider}), ist gerade nicht verfügbar, daher gilt für diese Rolle „Auto“.',
  'tiers.inUse': 'In Verwendung',
  'tiers.inUseHere': 'In Verwendung',
  'tiers.inUseElsewhere': 'In Verwendung: {model} · {provider}',
  'tiers.auto': 'Automatisch',
  'tiers.chooseHere': 'Modell wählen…',
  'tiers.window': '{tokens} Token Kontext',
  'tiers.count': { one: '{count} passendes Modell', other: '{count} passende Modelle' },
  'tiers.reused':
    'Dieser Anbieter hat weniger als drei passende Modelle, daher übernimmt ein Modell mehrere Rollen.',
  'tiers.updated': 'Liste vom {date}',
  'tiers.refresh': 'Liste aktualisieren',
  'tiers.continue': 'Unterhaltung beginnen',
  'use.title': 'Verwendete Modelle',
  'use.lead':
    'Nur die hier eingeschalteten Modelle werden verwendet: „Automatisch“ wählt unter ihnen, und nur sie erscheinen in der App. Eine eingeschaltete Gruppe übernimmt auch die Modelle, die der Server ihr später hinzufügt.',
  'use.choose': 'Modelle auswählen',
  'use.needed': {
    one: '{server} führt {count} Modell. Wählen Sie, welche die App verwenden darf. Bis dahin werden nur die Modelle verwendet, die Sie selbst gewählt haben.',
    other:
      '{server} führt {count} Modelle. Wählen Sie, welche die App verwenden darf. Bis dahin werden nur die Modelle verwendet, die Sie selbst gewählt haben.',
  },
  'use.noChat':
    'Keines der auf {server} verwendeten Modelle kann chatten. Wählen Sie, welche Modelle die App verwenden darf.',
  'use.allUsed': {
    one: '{count} Modell wird verwendet',
    other: 'Alle {count} Modelle werden verwendet',
  },
  'use.some': 'Verwendet: {used} von {total}',
  'use.all': 'Alle',
  'use.none': 'Keine',
  'use.group': 'Alle Modelle von {group} verwenden',
  'use.model': '{model} verwenden',
  'use.other': 'Ohne Gruppe',
  'use.count': '{used} von {total}',
  'use.named': 'In den Einstellungen des Servers festgelegt',
  'use.pinned': 'Immer in Gebrauch: für Bilder und Sprache',
  'unavail.message': '{model} ({tier}) ist mit diesem Schlüssel nicht verfügbar.',
  'unavail.noBalance': '{model} ({tier}): Das Guthaben des {provider}-Kontos ist aufgebraucht.',
  'unavail.refused': '{model} ({tier}): {provider} hat den Schlüssel nicht akzeptiert.',
  'unavail.action': 'Anderes Modell wählen',
  'reason.newest': 'neuestes {family}',
  'reason.newestPreview': 'neuestes {family}, eine Vorschauversion',
  'reason.cheapest': 'günstigstes unter den Modellen, die Werkzeuge nutzen',
  'reason.priciest': 'teuerstes, also vermutlich das fähigste',
  'reason.middle': 'preislich zwischen den beiden anderen',
  'reason.nearest': 'das nächstliegende der übrigen',
  'reason.reused': 'dasselbe wie „{tier}“',
  'reason.only': 'das einzige passende Modell',
  'reason.override': 'Ihre Wahl',
  'reason.across': '{reason}, das beste Ihrer Anbieter für diese Rolle',
  'chat.emptyTitle': 'Wobei kann ich helfen?',
  'chat.voiceMessage': 'Sprachnachricht',
  'chat.notHere':
    'Dieser Chat ist nicht auf diesem Gerät. Chats bleiben in dem Browser, in dem sie entstanden sind: Ein Link zu einem Chat öffnet ihn nur dort.',
  'chats.stops': 'Antworten werden noch geschrieben. Damit werden sie angehalten.',
  'chat.emptyLead':
    'Fragen Sie in jeder Sprache. Für genaue Antworten – Summen, Daten, eine Liste ordnen – kann ich ein kleines Programm ausführen.',
  'chat.try1': 'Wie viele Tage sind es noch bis zum Jahresende?',
  'chat.try2':
    'Sortiere diese Liste und entferne Doppelte: Birne, Apfel, Feige, Apfel, Kiwi, Birne',
  'chat.try3': 'Hilf mir, eine Einladung höflich abzusagen',
  'chat.orchestrate': 'Eine Aufgabe als Graph von Agenten ausführen',
  'chat.orchestrateHint': 'Beschreiben Sie die Aufgabe für den Graphen von Agenten.',
  'chat.orchestrateExample':
    'Vergleiche drei Programmiersprachen für das Backend:\n1. Sammle Informationen über die beliebtesten Sprachen\n2. Wähle die Top 3 und lege parallel die Kriterien fest, nach denen eine Sprache bewertet wird\n3. Bewerte die gewählten Sprachen parallel\n4. Lass Kritiker die Bewertungen prüfen\n5. Fasse das Ergebnis in einer schönen HTML-Tabelle zusammen',
  'chat.settings': 'Einstellungen',
  'chat.provider': 'Anbieter',
  'chat.auto': 'Auto',
  'chat.autoAcross': 'Auto über alle Anbieter',
  'chat.autoAcrossShort': 'Auto · alle',
  'chat.thinkingFallback': 'Standard ({level} für diese Modelle nicht verfügbar)',
  'chat.fitDone':
    'Zu {model} gewechselt (Fenster ~{window} Token): Das frühere Gespräch wurde von {by} zusammengefasst, damit es passt.',
  'chat.fitTooLong':
    'Zu {model} gewechselt (Fenster ~{window} Token): Auch von {by} zusammengefasst ist dieses Gespräch dafür zu lang. Beginnen Sie einen neuen Chat oder wählen Sie ein Modell mit größerem Fenster.',
  'chat.fitNone':
    'Dieses Gespräch ist für {model} zu lang (Fenster ~{window} Token), und kein verbundenes Modell konnte es zusammenfassen. Beginnen Sie einen neuen Chat oder wählen Sie ein Modell mit größerem Fenster.',
  'chat.runWindow': 'Fenster ~{tokens}',
  'chat.runWindowCompacted': 'Fenster ~{tokens} · verdichtet',
  'chat.fitOverhead':
    'Das Fenster von {model} (~{window} Tokens) ist schon für die Anweisungen und Werkzeuge des Assistenten allein zu klein (etwa {tokens} Tokens). Wähle ein Modell mit größerem Fenster.',
  'chat.fitOverheadDevice':
    'Das Fenster von {model} (~{window} Tokens) ist auf diesem Gerät zu klein für die Anweisungen und Werkzeuge des Assistenten (etwa {tokens} Tokens). Wähle ein Modell mit größerem Fenster.',
  'chat.noFileWritten': 'In dieser Antwort wurde keine Datei geschrieben.',
  'chat.tooSmall': 'zu klein für diesen Chat',
  'chat.noToolCalls': 'Werkzeuge über Anweisungen',
  'models.showAll': 'Alle Modelle anzeigen',
  'models.hideUnfit': 'Modelle ausblenden, die den Agenten nicht ausführen können',
  'models.hiddenNote':
    'Ausgeblendete Modelle, die den Agenten nicht ausführen können: {count}. Einschalten, um sie mit dem Grund zu sehen; wählen können Sie trotzdem.',
  'models.whyNotChat': 'kein Chatmodell',
  'models.whyNoTools': 'keine Werkzeugaufrufe',
  'models.whyTooSmall': 'zu klein für den Agenten',
  'picker.title': 'Modell wählen',
  'picker.open': 'Alle Modelle durchsuchen…',
  'picker.search': 'Modelle suchen',
  'picker.pinned': 'Angeheftet',
  'picker.recent': 'Zuletzt',
  'picker.pin': '{model} anheften',
  'picker.unpin': '{model} lösen',
  'picker.none': 'Kein Modell passt zu „{query}“.',
  'picker.tools': 'Werkzeuge',
  'picker.vision': 'Bilder',
  'chat.allModels': 'Alle Modelle…',
  'files.add': 'Dateien hinzufügen',
  'files.downloadAll': 'Alle herunterladen (.zip)',
  'files.clear': 'Alle Dateien löschen',
  'files.clearConfirm':
    'Alle Dateien von diesem Gerät löschen? Das lässt sich nicht rückgängig machen.',
  'files.note':
    'Dateien bleiben in diesem Browser. Der Assistent kann sie lesen und neue schreiben.',
  'files.tooLarge': '{name} ist größer als {mb} MB und wurde deshalb nicht hinzugefügt.',
  'files.tooManyPixels': '{name} hat mehr als {mp} Megapixel und wurde deshalb nicht hinzugefügt.',
  'files.originalNotKept':
    '{name} ist größer als {mb} MB, deshalb wurde auf diesem Gerät nur der Text gespeichert - das Original nicht.',
  'files.quota':
    'In diesem Browser ist kein Platz mehr für {name}. Löschen Sie einige Dateien und versuchen Sie es erneut.',
  'files.failed': '{name} konnte nicht gespeichert werden.',
  'files.zipTooLarge':
    'Die Dateien sind zusammen größer als {mb} MB: zu viel für ein Archiv in diesem Browser. Laden Sie sie einzeln herunter.',
  'files.zipFailed': 'Das Archiv konnte nicht erstellt werden.',
  'pdf.scanSeen': 'Scan · Seiten, die der Assistent sieht: {shown} von {total}',
  'pdf.scanNoImages':
    'Scan · dieses Chatmodell kann keine Bilder lesen, der Assistent sieht ihn also nicht',
  'pdf.mixedSeen': 'Gescannte Seiten, die der Assistent als Bilder sieht: {shown} von {pages}',
  'pdf.mixedNoImages': 'Gescannte Seiten, die dieses Chatmodell nicht lesen kann: {pages}',
  'pdf.scanReading': 'Der Scan {name} wird gelesen: Seite {page} von {total}',
  'pdf.scanStop': 'Stopp',
  'pdf.scanUnreadable':
    'Dieses PDF ist ein Scan, und keine seiner Seiten konnte als Bild gelesen werden.',
  'pdf.scanProtected':
    'Dieses PDF ist mit einem Passwort geschützt oder eingeschränkt, daher können seine gescannten Seiten hier nicht gelesen werden. Eine ohne Schutz gespeicherte Kopie (zum Beispiel als PDF gedruckt) schon.',
  'pdf.scanStopped': 'Gestoppt: Von {name} wurde nichts angehängt.',
  'pdf.failed':
    'Dieses PDF konnte nicht gelesen werden. Es ist möglicherweise beschädigt, passwortgeschützt oder zu groß.',
  'att.noImages':
    'Das Chat-Modell kann keine Bilder lesen. Wählen Sie in den Einstellungen ein anderes Modell oder beschreiben Sie das Bild in Worten.',
  'att.noFiles':
    'Das Chat-Modell kann diese Art von Datei nicht lesen. Fügen Sie stattdessen den Text ein.',
  'img.title': 'Bilder',
  'img.lead':
    'Der Assistent kann Bilder mit einem Bildmodell eines verbundenen Anbieters erstellen. Jedes Bild wird über Ihren Schlüssel bezahlt.',
  'img.leadOff':
    'Der Assistent kann Bilder mit einem Bildmodell eines verbundenen Anbieters (jedes Bild wird über Ihren Schlüssel bezahlt), Ihres eigenen Servers oder auf diesem Gerät erstellen.',
  'img.leadServer':
    'Der Assistent erstellt Bilder mit einem Bildmodell Ihres Servers {server}. Es läuft dort: Kein Anbieter rechnet dafür über einen Schlüssel von Ihnen ab.',
  'img.leadGateway':
    'Der Assistent erstellt Bilder mit einem Bildmodell von Workers AI über Ihr Cloudflare AI Gateway. Cloudflare rechnet sie über Ihr Konto ab.',
  'img.leadDevice':
    'Der Assistent erstellt Bilder mit {model} auf diesem Gerät. Es läuft hier: kostenlos und offline, sobald das Modell heruntergeladen ist.',
  'img.off': 'Aus',
  'img.model': 'Bildmodell',
  'img.auto': 'Automatisch: {model}',
  'img.none':
    'Keiner der verbundenen Anbieter kann hier Bilder erstellen. Google AI, OpenAI, OpenRouter und Cloudflare AI Gateway können es.',
  'img.noModel': 'Dieser {provider}-Schlüssel hat kein Bildmodell.',
  'img.pictures': 'Wenn ich um ein Bild bitte',
  'img.picturesAsk': 'Mich fragen',
  'img.picturesGenerate': 'Immer generieren',
  'img.picturesDraw': 'Immer zeichnen',
  'img.picturesNote':
    '„Mich fragen“: Einmal pro Chat fragt der Assistent, ob er ein Bild generieren (das verbraucht das Bildkontingent dieses Schlüssels) oder es als SVG zeichnen soll.',
  'img.picturesNoteServer':
    '„Mich fragen“: Einmal pro Chat fragt der Assistent, ob er ein Bild generieren (das macht Ihr Server) oder es als SVG zeichnen soll.',
  'img.picturesNoteGateway':
    'Nachfragen: Einmal je Chat fragt der Assistent, ob er ein Bild erzeugen (Ihr Gateway macht es, Cloudflare rechnet ab) oder es als SVG zeichnen soll.',
  'img.picturesNoteDevice':
    '„Mich fragen“: Einmal pro Chat fragt der Assistent, ob er ein Bild generieren (entsteht auf diesem Gerät, kostenlos) oder es als SVG zeichnen soll.',
  'img.deviceNote':
    'Bilder macht {model} auf diesem Gerät: Die Beschreibung wird nirgendwohin gesendet, und es ist kostenlos. Ein Bild hat 384 × 384 Pixel und dauert ein paar Minuten; der Chat zeigt, wie weit es ist, mit Stopp.',
  'img.deviceNoteCpu':
    'Bilder macht {model} auf diesem Gerät: Die Beschreibung wird nirgendwohin gesendet, und es ist kostenlos. Ein Bild hat 512 × 512 Pixel und dauert ein paar Minuten; der Chat zeigt, wie weit es ist, mit Stopp.',
  'img.deviceNote512':
    'Bilder macht {model} auf diesem Gerät: Die Beschreibung wird nirgendwohin gesendet, und es ist kostenlos. Ein Bild hat 512 × 512 Pixel und dauert ein paar Minuten; der Chat zeigt, wie weit es ist, mit Stopp.',
  'img.deviceNote1024':
    'Bilder macht {model} auf diesem Gerät: Die Beschreibung wird nirgendwohin gesendet, und es ist kostenlos. Ein Bild hat 1024 × 1024 Pixel und dauert ein paar Minuten; der Chat zeigt, wie weit es ist, mit Stopp.',
  'img.deviceOffer':
    'Bilder können auch auf diesem Gerät entstehen, ohne Anbieter und ohne dass etwas gesendet wird: Laden Sie {model} ({size}) unten herunter und wählen Sie dann oben „{option}“. Es läuft auf dem Grafikchip und braucht ein paar Minuten pro Bild.',
  'img.deviceModel': 'Modell auf diesem Gerät',
  'img.deviceOfferCpu':
    'Bilder können auch auf diesem Gerät entstehen, ohne Anbieter und ohne dass etwas gesendet wird: Laden Sie {model} ({size}) unten herunter und wählen Sie dann oben „{option}“. Es läuft auf dem Prozessor und braucht ein paar Minuten pro Bild.',
  'img.deviceAbsent':
    'Bilder sollen auf diesem Gerät entstehen, aber {model} ist nicht da - gelöscht, vom Browser entfernt oder ein anderes Gerät. Laden Sie es unten herunter oder wählen Sie einen Anbieter: bis dahin entstehen keine Bilder.',
  'img.deviceMaking': 'Das Bild entsteht auf diesem Gerät: {percent} %',
  'img.deviceLoading': '{model} wird auf diesem Gerät geladen…',
  'img.references':
    'Für ein Bild von Ihnen oder von etwas, das Sie zeigen (ein angehängtes Foto, ein Bild aus Ihren Dateien), sendet der Assistent dieses Bild zusammen mit der Beschreibung an {provider}, damit das Ergebnis ihm ähnelt.',
  'img.noReferences':
    'Dieses Bildmodell arbeitet nur mit Worten: Ein angehängtes Foto kann es nicht verwenden, ein Bild von Ihnen sieht Ihnen daher nicht ähnlich.',
  'img.refused': 'Das Bild wurde nicht erstellt. {reason}',
  'search.title': 'Websuche',
  'search.lead':
    'Der Assistent kann im Web nachschlagen, wenn eine Frage aktuelle Fakten braucht. Die Ergebnisse stehen unter seinem Schritt, und die Antwort nennt sie als Quellen; ein Ergebnis öffnet sich in einem neuen Tab. Die App selbst ruft keine Seite ab.',
  'search.on': 'Im Web suchen',
  'search.model': 'Modell für die Suche',
  'search.noModel': 'Dieser {provider}-Schlüssel listet kein Modell, das suchen kann.',
  'search.sends':
    'Eine Suche schickt {provider} nur die Suchanfrage, die der Assistent schreibt - nie Ihr Gespräch oder Ihre Dateien - mit Ihrem {provider}-Schlüssel.',
  'search.costGoogle':
    'Jede Suche ist ein kurzer Gemini-Aufruf mit Google Search. Die kostenlose Stufe von Google erlaubt etwa 20 Suchen pro Tag, Modell und Schlüssel; manche Modelle und neuere Konten haben keine kostenlosen Suchen.',
  'search.costAnthropic':
    'Anthropic berechnet 10 USD pro 1.000 Suchen. Ein Administrator des Kontos kann die Websuche abschalten.',
  'search.costOpenai':
    'OpenAI berechnet 10 USD pro 1.000 Suchen mit einem Reasoning-Modell, 25 USD ohne.',
  'search.costOpenrouter':
    'OpenRouter bucht jede Suche von Ihrem Guthaben ab (etwa 0,007 USD mit der Exa-Suche), auch bei einem kostenlosen Modell.',
  'search.costKimi': 'Moonshot AI berechnet 0,005 USD pro Suche.',
  'search.costQwen':
    'Model Studio berechnet jede Suche: 10 USD pro 1.000 in Singapur, etwa 0,57 USD pro 1.000 in Peking.',
  'search.tokens':
    'Die Token des Suchmodells kommen hinzu; sie zählen zum Verbrauch der Antwort, die Gebühren pro Suche nicht.',
  'search.failed': 'Die Websuche lief nicht ({model}). {reason} Die Antwort ging ohne sie weiter.',
  'search.quota':
    'Das Suchkontingent dieses Modells mit diesem Schlüssel ist vorerst aufgebraucht ({status}), oder der Tarif des Schlüssels enthält keines.',
  'search.notOffered':
    'Dieses Modell ist für diesen Schlüssel nicht verfügbar ({status}): Wählen Sie ein anderes Modell für die Suche.',
  'search.disabled':
    'Die Websuche ist für dieses Konto abgeschaltet; sein Administrator kann sie einschalten.',
  'search.action': 'Einstellungen der Websuche',
  'voice.title': 'Sprache',
  'voice.lead': 'Sprechen statt tippen, und die Antworten anhören.',
  'voice.stt': 'Sprache zu Text',
  'voice.sttNone':
    'Keiner Ihrer Anbieter macht hier aus Sprache Text (Google, OpenAI, OpenRouter und Cloudflare AI Gateway können es).',
  'voice.sttModel': 'Sprache-zu-Text-Modell',
  'voice.sttSound':
    'Der Ton geht mit Ihrem Schlüssel an {provider}, nur wenn Sie das Mikrofon benutzen oder eine Aufnahme anhängen. Was das Mikrofon hört, bleibt nicht auf diesem Gerät.',
  'voice.sttCostOpenai': 'OpenAI rechnet pro Minute Audio ab: etwa $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google berechnet das Audio als Eingabe-Tokens des Modells (etwa 25 pro Sekunde); ein kostenloser Schlüssel hat ein Tageslimit.',
  'voice.sttCostOpenrouter':
    'Auf diesem Gerät wird die Aufnahme in eine WAV-Datei umgewandelt; OpenRouter gibt sie an den Anbieter des gewählten Modells weiter, der gebeten wird, nur das Gesagte aufzuschreiben. Abgerechnet wird sie als Audio-Eingabe dieses Modells, zu den Preisen, die OpenRouter dafür angibt.',
  'voice.dictation': 'Diktat: das Mikrofon im Nachrichtenfeld',
  'voice.engine': 'Erkannt von',
  'voice.engineProvider': '{provider}, mit Ihrem Schlüssel',
  'voice.engineGateway': 'Ihr Cloudflare AI Gateway',
  'voice.engineBrowser': 'Der Sprachdienst des Browsers',
  'voice.engineBrowserNote':
    'Mit dem Dienst des Browsers geht Ihre Stimme an dessen Hersteller – Google in Chrome, Apple in Safari –, nicht an einen Anbieter, den Sie verbunden haben.',
  'voice.readTitle': 'Vorlesen',
  'voice.read': 'Eine Anhören-Taste an jeder Antwort',
  'voice.readBy': 'Gelesen von',
  'voice.readDevice': 'Die Stimmen dieses Geräts (kostenlos)',
  'voice.readDeviceNote':
    'Die meisten Stimmen des Browsers liegen auf diesem Gerät und funktionieren offline; eine Online-Stimme (markiert) schickt den Text an den Hersteller des Browsers.',
  'voice.online': 'online',
  'voice.readProvider': 'Eine Stimme von {provider}',
  'voice.readClone': 'Ihre Stimme auf diesem Gerät',
  'voice.readModel': 'Ein Sprachmodell auf diesem Gerät',
  'voice.cloneNote':
    '{voice} liest Englisch auf diesem Gerät: Nichts wird gesendet. Andere Sprachen liest die Stimme des Geräts unten. Das erste Stück dauert eine Weile.',
  'voice.modelNote':
    '{model} liest auf diesem Gerät mit der gewählten Stimme: Nichts wird gesendet, und es ist kostenlos. Eine Sprache, die es nicht hat, liest die Stimme des Geräts unten. Das erste Stück dauert eine Weile.',
  'voice.cloneOther':
    'Ihre Stimme auf diesem Gerät spricht nur Englisch: Das hat die Stimme des Geräts vorgelesen.',
  'voice.modelOther':
    '{model} spricht diese Sprache nicht: Die Stimme des Geräts hat es vorgelesen.',
  'voice.readSends':
    'Der Text der Antwort geht mit Ihrem Schlüssel an {provider}, jedes Mal, wenn Sie Anhören drücken.',
  'voice.readSendsServer':
    'Der Text der Antwort geht an Ihren Server {provider}, jedes Mal, wenn Sie Anhören drücken.',
  'voice.readSendsGateway':
    'Der Text der Antwort geht über Ihr Cloudflare AI Gateway, jedes Mal, wenn Sie Anhören drücken.',
  'voice.sttSoundGateway':
    'Der Ton geht über Ihr Cloudflare AI Gateway, nur wenn Sie das Mikrofon benutzen oder eine Aufnahme anhängen. Was das Mikrofon hört, bleibt nicht auf diesem Gerät.',
  'voice.sttCostCloudflare':
    'Workers AI rechnet nach Audiominuten ab: etwa $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI rechnet nach gelesenem Text ab: $0.015 (aura-1) oder $0.030 (aura-2) je tausend Zeichen.',
  'voice.ttsModel': 'Text-zu-Sprache-Modell',
  'voice.ttsCostOpenai':
    'OpenAI rechnet den gelesenen Text ab: etwa $0.015 pro Minute (gpt-4o-mini-tts), $15 pro Million Zeichen (tts-1).',
  'voice.ttsCostGoogle':
    'Google berechnet die Sprache als Ausgabe-Tokens des Modells; ein kostenloser Schlüssel hat ein Tageslimit.',
  'voice.voice': 'Stimme',
  'voice.voiceDefault': 'die Standardstimme des Browsers',
  'voice.noDeviceVoice':
    'Dieser Browser hat keine Stimme für diese Sprache: Antworten werden mit seiner Standardstimme gelesen.',
  'voice.cannotRead':
    'Dieser Browser kann nicht vorlesen. Wählen Sie die Stimme eines Anbieters oder einen anderen Browser.',
  'voice.failed': 'Sprache zu Text hat nicht funktioniert: {reason}',
  'voice.ttsCostLocal': 'Kostenlos: Ihr eigener Server liest vor.',
  'voice.readFallback':
    'Ihr Server hat nicht geantwortet, daher wird diese Antwort mit der Stimme dieses Geräts vorgelesen.',
  'voice.readReplaced':
    '{provider} hat gerade keine Stimme verfügbar, daher wird diese Antwort mit einer anderen Stimme vorgelesen.',
  'voice.readFailed': 'Das Vorlesen hat nicht funktioniert: {reason}',
  'voice.notTranscript':
    'Das Modell hat nicht mit einer Abschrift des Gesagten geantwortet: Wählen Sie unter Einstellungen → Sprache ein anderes Sprache-zu-Text-Modell.',
  'voice.unreadable': 'Dieser Browser konnte die Aufnahme nicht lesen.',
  'voice.tooLong': 'Die Aufnahme ist länger als 5 Minuten.',
  'voice.pendingStt':
    'Die Spracherkennung ist auf {model} gestellt, das noch nicht auf diesem Gerät ist: Diktat und der Modus „Abwechselnd“ sind aus, bis es heruntergeladen ist.',
  'voice.pendingRead':
    'Das Vorlesen ist auf {model} gestellt, das noch nicht auf diesem Gerät ist: Bis es heruntergeladen ist, lesen die Stimmen des Geräts vor.',
  'voice.pendingSetup':
    '{model}, gewählt unter Einstellungen → Sprache, kann auf diesem Gerät nicht laufen: Wählen Sie dort ein anderes Modell.',
  'voice.pendingAction': 'Spracheinstellungen',
  'talk.title': 'Gespräch',
  'talk.lead':
    'Sprechen Sie freihändig: Der Assistent hört zu, antwortet laut und hört wieder zu. Das Gesagte bleibt als Text im Chat. Der Ton wird nicht gespeichert.',
  'talk.on': 'Sprachgespräch',
  'talk.way': 'So sprechen Sie',
  'talk.wayLive': 'Google-AI-Streaming',
  'talk.wayChain': 'Erkennen und Vorlesen',
  'talk.price': 'Etwa {price} pro Minute',
  'talk.priceUnder': 'Unter {price} pro Minute',
  'talk.soundLive':
    'Der Ton wird mit Ihrem Schlüssel an Google AI gestreamt, und Google antwortet laut.',
  'talk.soundSent':
    'Der Ton wird mit Ihrem Schlüssel an {provider} gesendet, um ihn als Text zu schreiben.',
  'talk.soundServer':
    'Der Ton wird an Ihren Server, {provider}, gesendet, um ihn als Text zu schreiben.',
  'talk.soundGateway':
    'Der Ton läuft über Ihr Cloudflare AI Gateway, um als Text geschrieben zu werden.',
  'talk.soundHere': 'Sprache wird auf diesem Gerät erkannt, ihr Ton wird nirgendwohin gesendet.',
  'talk.readBy': '{provider} liest die Antworten vor und erhält ihren Text.',
  'talk.readBrowser': 'Die Stimmen Ihres Browsers lesen die Antworten vor.',
  'talk.readHere': 'Ein Sprachmodell auf diesem Gerät liest die Antworten vor.',
  'talk.none':
    'Um hier zu sprechen, verbinden Sie Google AI oder einen Anbieter mit Spracherkennung oder laden Sie ein Sprachmodell herunter.',
  'talk.name': 'Name des Assistenten',
  'talk.nameHint': 'So können Sie ihn ansprechen. Leer: kein Name.',
  'talk.silence': 'Beenden nach Stille von',
  'talk.max': 'Längstes Gespräch',
  'talk.minutes': '{count} Min.',
  'talk.strict': 'Ein gesprochenes Ja braucht auch eine Zahl',
  'talk.strictHint':
    'Im Gespräch sagen Sie „ja“ und die Zahl, die Sie hören; bei „Abwechselnd“ erlaubt es nur ein Knopf.',
  'talk.needsPress': 'Das erlaubt nur ein Knopf: ein gesprochenes „Ja“ genügt nicht.',
  'talk.bargeIn': 'Vorlesen per Stimme unterbrechen',
  'talk.bargeInOff': 'Aus',
  'talk.bargeInOffHint':
    'Während eine Antwort vorgelesen wird, ist das Mikrofon aus. Die Stopp-Taste beendet das Vorlesen.',
  'talk.bargeInAuto': 'Intelligent',
  'talk.bargeInAutoHint':
    'Sprechen Sie ein bis zwei Sekunden weiter, um das Vorlesen zu beenden, und sprechen Sie, sobald zugehört wird: Was Sie über das Vorlesen sprechen, wird nicht gesendet. Ein einzelnes kurzes Wort reicht womöglich nicht, und eine Stimme, die kaum lauter als der Lautsprecher ist, beendet es vielleicht gar nicht. Bei manchen Stimmen, etwa denen des Geräts, kann die App Ihre Stimme nicht vom Vorlesen unterscheiden: Dann bleibt das Mikrofon aus. Kommt der Ton des Vorlesens stark verzögert zurück, wie bei vielen Bluetooth-Lautsprechern, beendet Ihre Stimme es nicht: Nutzen Sie die Stopptaste.',
  'talk.bargeInAlways': 'Immer',
  'talk.bargeInAlwaysHint': 'Mit Kopfhörern. Über den Lautsprecher hört der Assistent sich selbst.',
  'talk.tasks': 'Mehreres gleichzeitig',
  'talk.tasksHint':
    'Bis zu 3 Aufgaben arbeiten im Hintergrund, während Sie sprechen. Jede fragt, bevor sie etwas ändert; Sie können nach dem Stand fragen oder sie stoppen. Aus: eines nach dem anderen.',
  'talk.tasksHintOne':
    'Aufgaben arbeiten im Hintergrund, während Sie sprechen, immer nur eine: Die anderen warten, bis sie an der Reihe sind. Jede fragt, bevor sie etwas ändert; Sie können nach dem Stand fragen oder sie stoppen.',
  'talk.taskTokens': 'Token-Budget der Aufgaben',
  'talk.taskTokensHint':
    'Für alle Aufgaben eines Gesprächs zusammen. Ist es aufgebraucht, werden Sie gefragt, ob es weitergehen soll.',
  'talk.tokens': '{tokens} Tokens',
  'talk.tokensNone': 'Keine Grenze',
  'talk.autopilot': 'Autopilot in Gesprächen',
  'talk.autopilotHint':
    'Aktionen laufen ohne Rückfragen, auch unumkehrbare. Ein Hinweis erscheint einmal.',
  'talk.consentTitle': 'Ton an {provider} senden?',
  'talk.consentKept':
    'Der Ton wird nicht gespeichert. Das Gesagte wird zu gewöhnlichen Nachrichten im Chat.',
  'talk.consentAllow': 'Erlauben und starten',
  'talk.autoTitle': 'Läuft im Autopilot',
  'talk.autoSoon':
    'Es läuft nach der Ansage, wenn Sie nicht sprechen. Sagen Sie „{stop}“, um abzubrechen.',
  'talk.autoIn':
    'Es läuft in {seconds} s, wenn Sie nicht sprechen. Sagen Sie „{stop}“, um abzubrechen.',
  'talk.stop': 'Stopp',
  'talk.errorKey':
    'Der Schlüssel für {provider} fehlt oder wurde abgelehnt. Prüfen Sie ihn unter „Anbieter“.',
  'talk.errorOffline': 'Sie sind offline. Ein Gespräch braucht eine Verbindung.',
  'talk.errorStart': 'Das Gespräch konnte nicht beginnen.',
  'talk.modes':
    'Jeder Sprachmodus wird mit seiner eigenen Taste unter dem Nachrichtenfeld eingeschaltet. Hier sehen Sie, womit jeder läuft.',
  'talk.change': 'Ändern',
  'set.title': 'Einstellungen',
  'set.back': 'Zurück zum Chat',
  'set.closeConfirm': 'Ohne Speichern schließen? Ihre Eingaben im Formular gehen verloren.',
  'set.language': 'Sprache',
  'set.languageAuto': 'Automatisch: {language}',
  'set.appearance': 'Darstellung',
  'set.appearanceStandard': 'Standard',
  'set.appearanceGlass': 'Glas',
  'set.appearancePaper': 'Papier',
  'set.appearanceContrast': 'Hoher Kontrast',
  'set.appearanceNote':
    'Glas wird von selbst deckend, wenn dein Gerät weniger Transparenz oder mehr Kontrast verlangt.',
  'set.providers': 'Anbieter',
  'set.operator': 'Antwortet im Chat',
  'set.useForChat': 'Im Chat verwenden',
  'set.connected': 'Verbunden',
  'set.connect': 'Verbinden',
  'set.recheck': 'Schlüssel prüfen',
  'set.replaceKey': 'Schlüssel ersetzen',
  'set.keyOk': 'Der Schlüssel funktioniert.',
  'set.remove': 'Schlüssel entfernen',
  'set.removeConfirm': 'Den Schlüssel für {provider} von diesem Gerät entfernen?',
  'set.models': 'Modelle',
  'set.subagents': 'Hilfsagenten',
  'set.subagentsLead':
    'Der Assistent kann für Teile einer Aufgabe Helfer starten. Sie laufen auf denselben Modellen, verbrauchen das Budget dieses Chats und fragen vor Änderungen nach – wie der Assistent selbst.',
  'set.tools': 'Werkzeuge',
  'set.toolsLead': 'Was der Assistent selbst kann. Was Sie ausschalten, bekommt er nicht.',
  'set.runJs': 'JavaScript ausführen',
  'set.runJsLead': 'Exakte Berechnungen, Datumsangaben und Datenauswertung. Ohne Netzzugriff.',
  'set.runSql': 'SQL-Tabellen',
  'set.runSqlLead':
    'Eine Datenbank im Arbeitsspeicher für Summen, Gruppen und Ranglisten. Sie hält eine Aufgabe lang.',
  'set.workspace': 'Dateien',
  'set.workspaceLead':
    'Der Assistent liest Ihre Dateien und speichert neue. Sie bleiben auf diesem Gerät. Ausschalten löscht nichts.',
  'set.webFetch': 'Websites lesen',
  'set.webFetchLead': 'Der Assistent öffnet Seiten und liest sie.',
  'set.hosts': 'Adresse der Website',
  'set.hostsNote':
    '{wildcard} umfasst Subdomains. Aus dem Browser lassen sich nur Websites lesen, die das erlauben.',
  'set.hostsNoteAccess':
    '{wildcard} umfasst Subdomains. Lesen lassen sich nur Websites, die das erlauben oder auf denen Sie die Erweiterung erlaubt haben.',
  'set.hostsSecret': 'Das sieht nach einem Passwort oder Schlüssel aus.',
  'set.onlyAllowed': 'Nur erlaubte',
  'set.anySite': 'Alle',
  'set.anySiteWarn':
    'Dann kann der Assistent jede öffentliche Website lesen, und eine Seite kann Text enthalten, der ihn steuern soll.',
  'set.hostBad': 'Geben Sie eine Website-Adresse ein, zum Beispiel en.wikipedia.org.',
  'set.hostDuplicate': '{host} steht schon in der Liste.',
  'set.hostsFull': 'Die Liste ist voll. Entfernen Sie eine Website, um eine andere hinzuzufügen.',
  'set.hostLast':
    'Die letzte Website bleibt in der Liste. Soll keine Website gelesen werden, schalten Sie das Lesen aus.',
  'set.hostsAsk':
    'Wird eine Website gebraucht, die nicht in der Liste steht, fragt der Assistent im Chat.',
  'set.siteFromChat': 'im Chat hinzugefügt',
  'set.keyAdd': 'Schlüssel hinzufügen',
  'set.keyAddSite': 'Website mit Schlüssel hinzufügen',
  'set.keySites': 'Websites mit Schlüsseln',
  'set.keyHeaders': 'Schlüssel hinzugefügt: {names}',
  'set.keyMissing': 'Schlüssel fehlt',
  'set.keyWrites': 'Darf Daten ändern',
  'set.keyListed': 'Die Website erscheint von selbst in der Liste der erlaubten.',
  'set.keyHow': 'Wie er gesendet wird',
  'set.keyBearer': 'Bearer-Token',
  'set.keyCustom': 'Eigener Header',
  'set.keyToken': 'Token',
  'set.keySaved': 'Gespeichert',
  'set.keyReplace': 'Zum Ersetzen geben Sie einen neuen ein.',
  'set.keyPrivate': 'Der Assistent sieht den Schlüssel nicht. Er wird nur an {host} gesendet.',
  'set.keyPrivateSite':
    'Der Assistent sieht den Schlüssel nicht. Er wird nur an diese Website gesendet.',
  'set.keyCors': 'Hier funktionieren nur Dienste, die Anfragen aus einem Browser annehmen.',
  'set.keyCorsAccess':
    'Bei einem Dienst, der keine Anfragen aus einem Browser annimmt, öffnen Sie seine Website in einem Tab und erlauben Sie dort die Erweiterung.',
  'set.keyMoreHeader': 'Weiteren Header hinzufügen',
  'set.keyRemoveHeader': 'Header entfernen',
  'set.keyWrite': 'Ändern von Daten erlauben',
  'set.keyWriteNote':
    'Sonst kann der Assistent nur lesen. Änderungen werden nach den üblichen Regeln des Chats bestätigt.',
  'set.keyDeleteSite': 'Website löschen',
  'set.keyDelete': 'Schlüssel löschen',
  'set.keyDeleteAsk': '{host} löschen? Der Schlüssel wird auch gelöscht.',
  'set.keyDeleteLast':
    '{host} ist die einzige erlaubte Website und bleibt deshalb in der Liste. Gelöscht wird nur der Schlüssel.',
  'set.keyBadHost': 'Geben Sie genau eine Adresse ein, etwa api.example.com, ohne *.',
  'set.keyHasOne': '{host} hat schon einen Schlüssel.',
  'set.keyTooMany': 'Höchstens {max} Websites können Schlüssel haben.',
  'set.keyNoToken': 'Geben Sie das Token ein.',
  'set.keyNoName': 'Geben Sie den Header-Namen ein.',
  'set.keyBadName': '{name} ist kein Header-Name.',
  'set.keyRefusedName': 'Ein Browser lässt nicht zu, {name} zu setzen.',
  'set.keyTwice': '{name} ist doppelt angegeben.',
  'set.keyNoValue': 'Geben Sie den Wert des Headers ein.',
  'set.keyBadValue': 'Ein Wert ist eine Zeile aus lateinischen Buchstaben, Ziffern und Zeichen.',
  'set.keyManyHeaders': 'Höchstens {max} Header für eine Website.',
  'set.keyNotSaved': 'Der Schlüssel konnte nicht gespeichert werden.',
  'chat.siteBlocked':
    '{host} hat dem Browser nicht geantwortet. Hier funktionieren nur Dienste, die Anfragen aus einem Browser annehmen; die Website kann auch nicht erreichbar sein.',
  'chat.siteBlockedAccess':
    '{host} hat nicht geantwortet. Falls es keine Anfragen aus einem Browser annimmt, öffnen Sie es in einem Tab und erlauben Sie dort die Erweiterung; die Website kann auch nicht erreichbar sein.',
  'chat.siteBlockedWrite':
    'Die Änderung wurde möglicherweise trotzdem vorgenommen: Prüfen Sie es auf der Website, bevor Sie es erneut versuchen.',
  'set.siteListFull':
    'Die Liste der Websites ist voll, daher wurde {host} nicht gespeichert. Der Assistent kann die Website vorerst lesen und fragt später erneut.',
  'set.siteNotSaved':
    '{host} konnte nicht zur Liste der Websites hinzugefügt werden. Der Assistent kann die Website vorerst lesen und fragt später erneut.',
  'set.ask': 'Rückfragen an Sie',
  'set.askLead': 'Der Assistent kann nachfragen, wenn ihm etwas fehlt.',
  'set.approvals': 'Bestätigungen',
  'set.approvalsLead':
    'Wann vor einer Aktion gefragt wird. Dasselbe lässt sich im Chat umschalten.',
  'set.data': 'Ihre Daten',
  'set.dataText':
    'Schlüssel, Chats und Einstellungen bleiben in diesem Browser. Ihre Nachrichten gehen nur an die Anbieter, deren Modelle im Chat antworten, jeweils mit deren eigenem Schlüssel.',
  'set.dataFiles':
    'Dateien, die Sie hinzufügen und die der Assistent schreibt, werden ebenfalls in diesem Browser aufbewahrt und mit allem anderen gelöscht.',
  'set.deleteAll': 'Alles auf diesem Gerät löschen',
  'set.deleteAllText':
    'Entfernt Ihre Schlüssel, Unterhaltungen, Modelllisten und Einstellungen aus diesem Browser sowie die Offline-Kopie der App. Die Anbieter speichern nichts davon.',
  'set.deleteAllConfirm':
    'Ihre Schlüssel, Unterhaltungen, Modelllisten und Einstellungen von diesem Gerät löschen? Das lässt sich nicht rückgängig machen.',
  'legal.note': 'Kostenlos und quelloffen, bereitgestellt wie besehen, ohne Gewährleistung.',
  'legal.terms': 'Nutzungsbedingungen',
  'legal.support': 'Projekt unterstützen',
  'set.deleteAllGo': 'Alles löschen',
  'set.deleteHeld':
    'Noch ist nicht alles gelöscht: Ihre Daten werden noch verwendet. Schließen Sie die anderen Tabs und Fenster der App, dann wird das Löschen von selbst abgeschlossen.',
  'bk.backUpFirst': 'Zuerst sichern',
  'bk.title': 'Sicherung',
  'bk.lead':
    'Eine Datei mit Ihren Chats, Einstellungen, Modellwahlen, Skills und MCP-Servern – und, wenn Sie möchten, Ihren Dateien und Schlüsseln. Bewahren Sie sie außerhalb dieses Browsers auf: in „Dateien“, in einem Cloud-Speicher oder auf einem Computer.',
  'bk.ios':
    'Auf iPhone und iPad hat jede Kopie der App auf dem Home-Bildschirm ihre eigenen Schlüssel, Chats und Dateien: Eine neu hinzugefügte Kopie beginnt leer, und wer eine Kopie entfernt, löscht, was sie enthält. Für den Umzug in eine neue Kopie sichern Sie in der alten und stellen in der neuen wieder her.',
  'bk.last': 'Letzte Sicherung: {date}',
  'bk.never': 'Letzte Sicherung: noch keine',
  'bk.backUp': 'Sichern',
  'bk.restore': 'Aus einer Sicherung wiederherstellen',
  'bk.start':
    'Sie wechseln von einer anderen Kopie der App? Stellen Sie hier deren Sicherung wieder her.',
  'bk.includeFiles': 'Dateien einschließen',
  'bk.filesCount': 'Dateien: {count}, {size}',
  'bk.passphraseTitle': 'Schlüssel (optional)',
  'bk.passphrase': 'Passphrase',
  'bk.passphraseAgain': 'Passphrase wiederholen',
  'bk.passphraseHint':
    'Mindestens {min} Zeichen. Einige Wörter ohne Zusammenhang sind leicht zu merken und schwer zu erraten.',
  'bk.strength.weak': 'Stärke: schwach',
  'bk.strength.fair': 'Stärke: mittel',
  'bk.strength.strong': 'Stärke: stark',
  'bk.noKeys':
    'Ohne Passphrase sind die Schlüssel nicht in dieser Sicherung – nach dem Wiederherstellen geben Sie sie erneut ein.',
  'bk.withKeys':
    'Ihre Schlüssel und die Header-Werte der MCP-Server kommen in die Sicherung, verschlüsselt mit dieser Passphrase. Ohne sie kann niemand sie lesen, auch diese App nicht. Bewahren Sie die Passphrase getrennt von der Datei auf.',
  'bk.oauthNote':
    'Anmeldungen bei MCP-Servern sind nie in einer Sicherung: Melden Sie sich nach dem Wiederherstellen erneut an.',
  'bk.download': 'Sicherung herunterladen',
  'bk.saved': 'Gespeichert als {name}. Bewahren Sie sie außerhalb dieses Browsers auf.',
  'bk.err.short': 'Die Passphrase ist kürzer als {min} Zeichen.',
  'bk.err.mismatch': 'Die beiden Passphrasen stimmen nicht überein.',
  'bk.err.files':
    'Ihre Dateien sind zusammen größer als {mb} MB – zu viel für eine Sicherung. Deaktivieren Sie „Dateien einschließen“ oder löschen Sie zuerst einige Dateien.',
  'bk.err.failed': 'Die Sicherung konnte nicht erstellt werden. Es wurde nichts gespeichert.',
  'bk.restoreLead':
    'Wählen Sie eine Sicherungsdatei dieser App. Nichts wird geschrieben, bevor Sie gesehen haben, was darin ist.',
  'bk.choose': 'Sicherungsdatei wählen',
  'bk.made': 'Erstellt am {date}.',
  'bk.part.chats': 'Chats: {count}',
  'bk.part.settings': 'Einstellungen (Ihre werden ersetzt)',
  'bk.part.settingsOver': 'Einstellungen (die aus der Sicherung ersetzen Ihre)',
  'bk.part.models': 'Modellwahlen: {count}',
  'bk.part.skills': 'Skills: {count}',
  'bk.part.mcp': 'MCP-Server: {count}',
  'bk.part.memory': 'Notizen: {count}',
  'bk.part.lessons': 'Lektionen: {count}',
  'bk.part.bad': 'Dieser Teil hat die Prüfung nicht bestanden und wird ausgelassen.',
  'bk.replaceSkills': 'Meine Skills gleichen Namens ersetzen: {names}',
  'bk.fl.lead': 'Von der Flutter-App erstellt. Was diese App nicht hat, bleibt draußen:',
  'bk.fl.chatSource': 'Chats mit einem Agenten auf einem Server, als normale Chats: {count}',
  'bk.fl.skillBuiltin': 'Skills mit dem Namen eines eingebauten Skills hier: {count}',
  'bk.fl.sse': 'MCP-Server über das ältere HTTP+SSE-Protokoll: {count}',
  'bk.fl.deviceChat': 'Das Chatmodell auf jenem Gerät: Laden Sie hier eines herunter.',
  'bk.fl.backend': 'Der Agentenserver: Er ist hier kein Anbieter.',
  'bk.fl.look': 'Das Aussehen: Diese App behält ihr eigenes.',
  'bk.fl.server': 'Die Adresse Ihres Servers kommt nur mit den Schlüsseln zurück.',
  'bk.fl.gateway': 'Die Adresse des Gateways kommt nur mit den Schlüsseln zurück.',
  'bk.fl.settings':
    'Eigene Schalter der Flutter-App, ihr Kontextfenster und ihre Runden pro Schritt, die Stimme jenes Geräts und von Hand eingegebene Modelle.',
  'bk.fl.keysLeft': 'Schlüssel ohne Anbieter hier, ausgelassen: {count}',
  'bk.unread': 'Ausgelassen, weil eine Wiederherstellung sie nicht übernehmen kann: {count}',
  'bk.leftOut':
    'Nicht in der Datei, weil eine Wiederherstellung sie nicht übernehmen würde ({count}): {names}',
  'bk.merge':
    'Chats und Dateien kommen neben Ihre, nichts von Ihnen wird überschrieben. Ein Chat, der in beiden ist, bleibt in seiner neueren Fassung.',
  'bk.keysInside': 'Die Schlüssel sind in dieser Sicherung, geschützt durch eine Passphrase.',
  'bk.keysOutside': 'Die Schlüssel sind nicht in dieser Sicherung – Sie geben sie erneut ein.',
  'bk.keysPassphrase': 'Passphrase der Sicherung',
  'bk.restoreNow': 'Wiederherstellen',
  'bk.restoreNoKeys': 'Ohne Schlüssel wiederherstellen',
  'bk.err.notBackup': 'Diese Datei ist keine Sicherung dieser App.',
  'bk.err.damaged':
    'Diese Sicherung ist beschädigt oder wurde verändert und kann nicht gelesen werden. Es wurde nichts wiederhergestellt.',
  'bk.err.tooLarge': 'Diese Datei ist größer, als eine Sicherung dieser App sein kann.',
  'bk.err.newer':
    'Diese Sicherung stammt von einer neueren Version der App. Laden Sie die App neu, um sie zu aktualisieren, und versuchen Sie es dann noch einmal.',
  'bk.err.needPassphrase':
    'Geben Sie die Passphrase der Sicherung ein oder stellen Sie ohne Schlüssel wieder her.',
  'bk.err.passphrase':
    'Diese Passphrase öffnet die Schlüssel dieser Sicherung nicht. Es wurde nichts wiederhergestellt.',
  'bk.err.write':
    'dieser Teil konnte nicht geschrieben werden (ist der Speicher voll?), und nichts davon wurde behalten.',
  'bk.done': 'Wiederhergestellt. Starten Sie die App neu, um alles zu sehen.',
  'bk.res.chats':
    'Chats: hinzugefügt {added}, aktualisiert {updated}, unverändert belassen {kept}.',
  'bk.res.files':
    'Dateien: hinzugefügt {added} (davon {renamed} neben einer Datei gleichen Namens), bereits vorhanden {same}.',
  'bk.res.skills': 'Skills: hinzugefügt {added}, ersetzt {replaced}, Ihre behalten {kept}.',
  'bk.res.mcp': 'MCP-Server: hinzugefügt {added}, bereits vorhanden {kept}.',
  'bk.res.mcpAllow':
    'Die wiederhergestellten MCP-Server bringen „Immer erlauben“ für einige ihrer Tools zurück ({count}). Prüfen Sie sie unter Einstellungen, MCP-Server.',
  'bk.res.memory': 'Notizen: {added} hinzugefügt, {kept} waren schon da.',
  'bk.res.memoryFull': 'Die Notizen sind voll: {count} weggelassen.',
  'bk.res.lessons': 'Lektionen: {added} hinzugefügt, {kept} waren schon da.',
  'bk.res.lessonsFull': 'Die Lektionen sind voll: {count} weggelassen.',
  'bk.res.models': 'Modellwahlen: wiederhergestellt.',
  'bk.res.settings': 'Einstellungen: wiederhergestellt.',
  'bk.res.keys': 'Schlüssel: wiederhergestellt {added}, behalten {kept} (dieses Gerät hat eigene).',
  'bk.res.noKeys':
    'Es wurden keine Schlüssel wiederhergestellt: Geben Sie sie unter Einstellungen, Anbieter erneut ein.',
  'bk.res.signIn':
    'MCP-Server mit Anmeldung: Melden Sie sich unter Einstellungen, MCP-Server erneut an.',
  'bk.res.noHeaders':
    'MCP-Server, deren Header-Werte nicht in der Sicherung waren, können sich nicht verbinden: Entfernen Sie sie und fügen Sie sie mit den Werten erneut hinzu.',
  'bk.restart': 'App neu starten',
  // ── skills and MCP servers ──
  'set.tabApp': 'App und Daten',
  'own.title': 'Eine eigene Stimme',
  'own.lead':
    'Antworten können mit einer eigenen Stimme vorgelesen werden: Ihr Server ({server}) erstellt sie aus einem kurzen Clip von Ihnen oder nutzt eine Stimme, die er schon hat. Der Clip geht nur an diesen Server, unter {url}, und sonst nirgendwohin.',
  'own.needServer':
    'Verbinden Sie zuerst „{server}“ (Einstellungen → Anbieter), um eine eigene Stimme hinzuzufügen.',
  'own.how': 'Wie',
  'own.howVllm': 'Aus einem Clip erstellen (vLLM-Omni)',
  'own.howChatterbox': 'Aus einem Clip erstellen (Chatterbox TTS API)',
  'own.howNamed': 'Eine Stimme, die mein Server schon hat',
  'own.name': 'Name der Stimme',
  'own.nameHint':
    'Buchstaben, Ziffern, Leerzeichen, Punkte, Bindestriche oder Unterstriche; bis zu 40.',
  'own.errTaken': 'Sie haben schon eine Stimme mit diesem Namen.',
  'own.consent':
    'Verwenden Sie nur Ihre eigene Stimme oder eine, deren Sprecher Ihnen das Kopieren erlaubt hat.',
  'own.chatHint':
    'Oder im Chat: Hängen Sie eine Audiodatei an und bitten Sie: „Mach daraus meine Stimme“.',
  'own.madeRecord': 'Stimme {name} aus Ihrer Aufnahme auf {server} erstellt.',
  'own.record': 'Aufnehmen',
  'own.stop': 'Stopp',
  'own.pick': 'Audiodatei wählen',
  'own.clipHint': 'Bis zu {seconds} Sekunden, an einem ruhigen Ort; höchstens 10 MB.',
  'own.clipReady': 'Clip bereit ({size}). Er wird erst gesendet, wenn Sie die Stimme erstellen.',
  'own.keep': 'Clip auf diesem Gerät behalten',
  'own.keepHint':
    'Aus: Der Clip ist weg, sobald die Stimme erstellt ist. An: nur in diesem Browser behalten (nie in einer Sicherung) und mit der Stimme gelöscht.',
  'own.create': 'Stimme erstellen',
  'own.add': 'Stimme hinzufügen',
  'own.created': 'Die Stimme {name} ist bereit. Wählen Sie sie oben unter Stimme.',
  'own.createdNotKept':
    'Die Stimme {name} ist bereit, aber dieser Browser konnte den Clip nicht behalten.',
  'own.failed': 'Die Stimme wurde nicht erstellt. {reason}',
  'own.errName':
    'Geben Sie der Stimme einen Namen: Buchstaben, Ziffern, Leerzeichen, Punkte, Bindestriche oder Unterstriche, bis zu 40.',
  'own.errClip': 'Nehmen Sie einen Clip auf oder wählen Sie eine Audiodatei bis 10 MB.',
  'own.micRefused': 'Das Mikrofon wurde nicht erlaubt.',
  'own.cloned': '{name} (geklont)',
  'own.onServer': '{name} (auf Ihrem Server)',
  'own.kept': 'Clip hier behalten',
  'own.deleteAsk':
    '{name} löschen? Der Clip wird hier gelöscht, und Ihr Server wird gebeten, die Stimme zu löschen.',
  'own.deleted': '{name} ist gelöscht, hier und auf Ihrem Server.',
  'own.deletedNamed': '{name} ist aus dieser Liste entfernt; die Stimme bleibt auf Ihrem Server.',
  'own.deleteUnreached':
    '{name} ist hier gelöscht, aber Ihr Server hat nicht geantwortet: Die Stimme kann noch dort sein.',
  'dv.title': 'Ihre Stimme auf diesem Gerät',
  'dv.lead':
    'Machen Sie aus ein paar Sekunden Ihres eigenen Clips eine Stimme und hören Sie Antworten darin - hier gemacht, auf dem Grafikchip, von Chatterbox. Der Clip bleibt auf diesem Gerät und wird nie gesendet. Nur Englisch.',
  'dv.leadMany':
    'Machen Sie aus ein paar Sekunden Ihres eigenen Clips eine Stimme und hören Sie Antworten darin - hier gemacht, auf dem Grafikchip, von Chatterbox. Der Clip bleibt auf diesem Gerät und wird nie gesendet.',
  'dv.model': 'Modell, das die Stimme macht',
  'dv.clipReady': 'Clip bereit ({size}). Er bleibt auf diesem Gerät.',
  'dv.created': 'Die Stimme {name} ist bereit. Wählen Sie oben bei Vorlesen „{option}“.',
  'dv.notKept': 'Die Stimme wurde nicht erstellt: Dieser Browser konnte den Clip nicht speichern.',
  'dv.deleted': '{name} und der Clip sind von diesem Gerät gelöscht.',
  'dv.deleteAsk': '{name} und den Clip von diesem Gerät löschen?',
  'common.cancel': 'Abbrechen',
  'common.close': 'Schließen',
  'common.delete': 'Löschen',
  'common.dismiss': 'Schließen',
  'common.working': 'Arbeite…',
  'tune.title': 'Feineinstellungen',
  'tune.openFor': 'Feineinstellungen für {model}',
  'tune.lead':
    'Erweitert. Die App stellt all das selbst ein: Ändern Sie ein Feld nur, wenn dieses Modell nicht gut läuft. Jedes Feld sagt, was Automatisch ergibt.',
  'tune.optAuto': 'Automatisch',
  'tune.save': 'Speichern',
  'tune.reset': 'Auf Automatisch zurücksetzen',
  'tune.resetAll': 'Alles auf Automatisch zurücksetzen',
  'tune.errNumber': 'Geben Sie eine ganze Zahl ein.',
  'tune.errRange': 'Verwenden Sie eine Zahl von {min} bis {max}.',
  'tune.window': 'Kontextfenster (Tokens)',
  'tune.windowNote':
    'Wie viel das Modell auf einmal liest. Das Gespräch wird daran angepasst und verdichtet, bevor es voll ist.',
  'tune.srcProvider': 'Automatisch: ~{tokens} (vom Anbieter).',
  'tune.srcAssumed':
    'Automatisch: ~{tokens} (angenommen: der Server nennt keins). Tragen Sie das Fenster ein, mit dem der Server es ausführt.',
  'tune.srcDevice': '{tokens} (auf diesem Gerät: vom Modell festgelegt, nicht hier).',
  'tune.windowClamped':
    'Der Anbieter nennt ~{tokens}: Ein größeres Fenster würde abgelehnt, daher wird ~{tokens} verwendet.',
  'tune.thinking': 'Denken',
  'tune.thinkingNote':
    'Denk-Tokens werden als Ausgabe bezahlt: Eine höhere Stufe hilft bei schweren Aufgaben, kostet mehr und dauert länger.',
  'tune.thinkAutoOn': 'Automatisch: Dieses Modell denkt von sich aus.',
  'tune.thinkAutoOff': 'Automatisch: Es wird nichts verlangt; der Anbieter entscheidet.',
  'tune.optOff': 'Aus',
  'tune.optLow': 'Niedrig',
  'tune.optMedium': 'Mittel',
  'tune.optHigh': 'Hoch',
  'tune.optBudget': 'Ein Token-Budget',
  'tune.budget': 'Denkbudget (Tokens)',
  'tune.budgetNote':
    'Anthropic und Gemini nehmen ein genaues Budget; andere Anbieter denken auf Hoch.',
  'tune.budgetTooBig':
    'Dieses Budget passt nicht (es muss unter {tokens} liegen): „{high}“ wird verwendet.',
  'tune.cap': 'Ausgabegrenze eines Aufrufs (Tokens)',
  'tune.capNote':
    'Das Meiste, was ein Aufruf schreiben darf. Eine lange Antwort oder Datei braucht mehr.',
  'tune.capAuto':
    'Automatisch: etwa {answer} für eine Antwort und {step} für einen Schritt (ein Anteil des Fensters).',
  'tune.capAutoThinks':
    'Automatisch: keine Grenze, während das Modell denkt – es gilt das Limit des Anbieters.',
  'tune.capClamped': 'Über dem Fenster (~{tokens}): ~{tokens} wird verwendet.',
  'tune.tools': 'Tool-Aufrufe',
  'tune.toolsNote':
    'Nativ: die eigenen Funktionsaufrufe des Modells. Über Anweisungen: JSON in seinem Text, das jedes Modell schreiben kann.',
  'tune.toolsAuto': 'Automatisch: {way}.',
  'adv.title': 'Erweitert',
  'adv.lead':
    'Wie der Agent eine Antwort erarbeitet. Automatisch ist, was die App selbst tut; ändern Sie das nur bei Bedarf.',
  'adv.compaction': 'Lange Gespräche verdichten',
  'adv.compactionNote':
    'Bevor das Fenster voll ist, wird der frühere Teil zusammengefasst. Aus: Ein langer Chat bricht ab, sobald er nicht mehr passt.',
  'adv.threshold': 'Verdichten bei (% des Fensters)',
  'adv.thresholdAuto':
    'Automatisch: {value} %. Niedriger verdichtet früher und kostet öfter eine Zusammenfassung.',
  'adv.summariser': 'Wer die Zusammenfassungen schreibt',
  'adv.summariserAuto': 'Automatisch: das Modell, das die Antworten schreibt ({model}).',
  'adv.loopNote':
    'Grenzen einer Antwort. Ein Lauf, der eine erreicht, hält beim nächsten Schritt an und antwortet trotzdem.',
  'adv.maxPlanSteps': 'Schritte in einem Plan',
  'adv.maxIterations': 'Ausgeführte Schritte pro Antwort',
  'adv.maxRevisions': 'Planänderungen pro Antwort',
  'adv.maxToolCalls': 'Tool-Aufrufe pro Antwort',
  'adv.helpersPerRun': 'Befragte andere Modelle pro Antwort',
  'adv.stepTimeout': 'Zeitlimit eines Schritts (Sekunden)',
  'adv.maxTotalTokens': 'Token-Budget pro Antwort',
  'adv.auto': 'Automatisch: {value}',
  'adv.noLimit': 'keine Grenze',
  'device.title': 'Modelle auf diesem Gerät',
  'device.lead':
    'Modelle, die in diesem Browser auf diesem Gerät laufen. Jedes wird einmal geladen - von Hugging Face, der Code der Chat-Modelle auch von GitHub - und funktioniert danach auch offline.',
  'device.chatNote':
    'Läuft auf dem Grafikchip des Geräts (WebGPU). Kleiner und langsamer als die Cloud-Modelle, mit kurzem Gedächtnis für den Chat. Nur Chat - keine Bilder, Websuche oder Sprache darüber.',
  'device.checking': 'Prüfe, was dieses Gerät ausführen kann…',
  'device.noWebgpu':
    'Die Modelle, die den Grafikchip brauchen - die Chat-Modelle und Whisper large v3 turbo - können in diesem Browser nicht laufen: Er hat kein WebGPU. Aktuelle Versionen von Chrome und Edge sowie Safari 26 haben es. Es wurde nichts heruntergeladen. Sprache zu Text und die Suche nach Bedeutung weiter unten funktionieren auch ohne.',
  'device.noAdapter':
    'Die Modelle, die den Grafikchip brauchen - die Chat-Modelle und Whisper large v3 turbo - können hier nicht laufen: Dieser Browser hat WebGPU, aber keinen Grafikchip, den er nutzen darf (vielleicht ausgeschaltet, oder der Chip wird nicht unterstützt). Es wurde nichts heruntergeladen. Sprache zu Text und die Suche nach Bedeutung weiter unten funktionieren auch ohne.',
  'device.memoryUnknown':
    'Dieser Browser sagt nicht, wie viel Speicher das Gerät hat - daher werden nur Modelle angeboten, die höchstens {limit} Grafikspeicher brauchen.',
  'device.size': 'Download {size} · braucht {memory} Grafikspeicher',
  'device.bits': '{bits}-Bit-Version',
  'device.window1k': 'kurzes Gedächtnis: 1.024 Tokens',
  'device.math32': 'die Version für Grafikchips ohne 16-Bit-Zahlen',
  'device.noF16':
    'Nicht auf diesem Gerät: Sein Grafikchip kann die 16-Bit-Zahlen nicht, die diese Version braucht.',
  'device.tooBig': 'Zu groß für den Speicher dieses Geräts.',
  'device.window': 'Kontext ~{window} Tokens auf diesem Gerät',
  'device.windowTooSmall':
    'Nicht für den Chat: Sein Fenster von ~{window} Tokens ist zu klein für die Anweisungen und Werkzeuge des Assistenten (er braucht {need}).',
  'device.windowMemory':
    'Nicht für den Chat auf diesem Gerät: Sein Grafikspeicher fasst für dieses Modell nur ein Fenster von ~{window} Tokens, der Assistent braucht {need}.',
  'device.unknownRow':
    'Hier nicht angeboten: Der Browser sagt nicht, ob das Gerät genug Speicher dafür hat.',
  'device.showAll': 'Alle Modelle zeigen',
  'device.download': 'Herunterladen',
  'device.resume': 'Download fortsetzen',
  'device.downloaded': 'Auf dem Gerät',
  'device.partial': 'Teilweise heruntergeladen',
  'device.progress': 'Wird geladen und gestartet: {percent} %',
  'device.stop': 'Download anhalten',
  'device.stopped':
    'Angehalten. Was geladen wurde, bleibt auf dem Gerät: Fortsetzen lädt nur den Rest.',
  'device.failed': 'Das Modell konnte auf diesem Gerät nicht gestartet werden.',
  'device.failedNetwork':
    'Der Download brach ab (die Verbindung oder der Server). Was geladen wurde, bleibt: Fortsetzen lädt nur den Rest.',
  'device.failedGpu':
    'Der Grafikchip dieses Geräts konnte das Modell nicht ausführen (zu wenig Speicher oder nicht unterstützt). Versuchen Sie ein kleineres.',
  'device.ready': '{model} ist bereit: Es antwortet auf diesem Gerät.',
  'device.kept': 'Dieser Browser behält das Modell, bis Sie es löschen.',
  'device.mayEvict':
    'Der Browser hat nicht zugesagt, es zu behalten: Wird der Platz auf dem Gerät knapp, kann er das Modell löschen - laden Sie es dann hier erneut.',
  'device.continue': 'Weiter',
  'device.delete': 'Modell löschen',
  'device.deleteConfirm':
    '{model} von diesem Gerät löschen? Ein neuer Download lädt alles noch einmal.',
  'device.consentTitle': '{model} herunterladen?',
  'device.consentText':
    'Etwa {size} werden von {hosts} geladen (die Dateien des Modells und seine Bibliothek) und auf diesem Gerät, in diesem Browser, gespeichert - bei begrenztem Datenvolumen kostet das Daten. Danach antwortet dieses Modell auf dem Gerät: Was Sie ihm schreiben, wird nirgendwohin gesendet. Die App sendet weiterhin, was Sie eingeschaltet haben - Modelle anderer Anbieter, Ihre MCP-Server, die Websuche. Sie können das Modell hier jederzeit löschen.',
  'device.consentRuntime':
    'Die App behält auch ihre Chat-Engine auf diesem Gerät ({size}), damit das Modell nach einem Update der App offline weiter funktioniert. Sie wird mit dem letzten Modell gelöscht.',
  'device.consentLicence': 'Mit dem Download akzeptieren Sie die Lizenz des Modells:',
  'device.licenceLabel': 'Seine Lizenz:',
  'device.nonCommercial':
    'Nicht für kommerzielle Nutzung: Seine Lizenz erlaubt nur Forschung und Evaluierung.',
  'device.commercialLimited':
    'Kommerzielle Nutzung nur für Organisationen mit weniger als 10 Millionen US-Dollar Jahresumsatz (laut seiner Lizenz).',
  'device.licenceOnCard': 'lesen Sie sie auf der Karte des Modells',
  'device.consentOk': '{size} herunterladen',
  'device.remove': 'Entfernen, mit den Modellen',
  'device.removeConfirm':
    '„Chat auf diesem Gerät“ entfernen und alle auf dieses Gerät geladenen Modelle löschen?',
  'mem.title': 'Gedächtnis',
  'mem.lead':
    'Das eigene Gedächtnis des Assistenten, auf diesem Gerät gespeichert. Der Assistent schreibt es selbst: Notizen zu dem, was in einem späteren Chat hilft – deine Projekte, getroffene Entscheidungen, was du bevorzugst – und Lektionen, wie man hier Dinge erledigt. Die Notizen gehen mit jeder Anfrage an das Modell, das antwortet; eine Lektion nur, wenn der Assistent sie auswählt (bis dahin ihr Name und wann sie gilt). Jede Änderung erscheint im Chat mit „Rückgängig“, und hier kannst du alles korrigieren oder löschen.',
  'mem.on': 'Zwischen Chats merken',
  'mem.off':
    'Aus: Der Assistent liest seine Notizen und Lektionen nicht und schreibt keine neuen. Was gespeichert ist, bleibt, bis du es löschst.',
  'mem.notesTitle': 'Was sich der Assistent merkt',
  'mem.notesLead':
    'Notizen aus deinen Chats: deine Projekte, Entscheidungen, Vorlieben. Sie gehen mit jeder Anfrage an das Modell.',
  'mem.addOpen': 'Dem Assistenten etwas zum Merken sagen',
  'mem.addLabel': 'Was soll er sich merken?',
  'mem.add': 'Hinzufügen',
  'mem.addHint':
    'Eine kurze Notiz, zum Beispiel „Ich nutze metrische Einheiten“ oder „Das Gartenprojekt ist im Mai fällig“. Bis zu {max} Zeichen.',
  'mem.count': 'Notizen: {count} von {max}',
  'mem.none':
    'Noch keine Notizen. Der Assistent schreibt eine, wenn etwas in einem späteren Chat hilft.',
  'mem.byYou': 'Von dir gesagt · {date}',
  'mem.byAssistant': 'Vom Assistenten notiert · {date}',
  'mem.edit': 'Bearbeiten',
  'mem.editLabel': 'Die Notiz',
  'mem.save': 'Speichern',
  'mem.lessonsTitle': 'Was er gelernt hat',
  'mem.lessonsLead':
    'Lektionen, die er sich selbst aufgeschrieben hat: wie man hier eine Art von Aufgabe erledigt, was funktioniert hat. Das Modell sieht von jeder Lektion den Namen und wann sie gilt; der Assistent liest eine Lektion, wenn er sie auswählt.',
  'mem.lessonsCount': 'Lektionen: {count} von {max}',
  'mem.lessonsNone':
    'Noch keine Lektionen. Der Assistent schreibt eine auf, wenn er herausfindet, wie etwas geht.',
  'mem.lessonBy': 'Vom Assistenten aufgeschrieben · {date}',
  'mem.lessonRevised': 'Neu geschrieben, Fassung {revision} · {date}',
  'mem.lessonFrom': 'Quellen: {sources}',
  'mem.lessonSaved': 'Gelernt',
  'mem.lessonUpdated': 'Lektion aktualisiert',
  'mem.lessonForgotten': 'Lektion vergessen',
  'mem.forgetAll': 'Alles vergessen',
  'mem.forgetAllConfirm':
    'Alle Notizen und alle Lektionen des Assistenten vergessen? Das lässt sich nicht rückgängig machen.',
  'mem.data':
    'Notizen und Lektionen gehören zur Sicherung, als Daten wie deine Chats: Sie stehen nicht unter der Passphrase. „Alles auf diesem Gerät löschen“ entfernt sie auch.',
  'mem.err.empty': 'Schreib zuerst die Notiz.',
  'mem.err.long': 'Eine Notiz darf bis zu {max} Zeichen lang sein. Teile sie in kürzere auf.',
  'mem.err.secret':
    'Das sieht nach einem Passwort oder Schlüssel aus. Das Gedächtnis speichert so etwas nie.',
  'mem.err.card': 'Das sieht nach einer Kartennummer aus. Das Gedächtnis speichert so etwas nie.',
  'mem.err.duplicate': 'Das ist schon gemerkt.',
  'mem.err.full': 'Die Notizen sind voll. Lösche eine, um Platz zu schaffen.',
  'mem.err.missing': 'Diese Notiz ist nicht mehr im Gedächtnis.',
  'mem.err.failed': 'Das ließ sich nicht speichern. Versuch es noch einmal.',
  'mem.err.forget': 'Das ließ sich nicht löschen. Versuch es noch einmal.',
  'mem.err.lessonsFull': 'Die Lektionen sind voll. Lösche eine, um Platz zu schaffen.',
  'mem.err.lessonChanged':
    'Diese Lektion hat sich seitdem geändert: Nichts wurde rückgängig gemacht.',
  'ks.title': 'Der Index des Gedächtnisses: deine Dateien und Chats',
  'ks.lead':
    'Der Assistent findet Dinge in den Textdateien deines Arbeitsbereichs (Notizen, Markdown, CSV, JSON, HTML), im Text angehängter PDFs und in deinen früheren Chats, ohne dass du sagen musst, wo sie sind. Der Index, den er durchsucht, liegt nur auf diesem Gerät und kostet nichts: Nur was eine Suche findet, geht an das Modell, das antwortet, wie der Rest des Chats. Dateien über {max} MB bleiben außen vor.',
  'ks.scans':
    'Ein gescanntes PDF hat keinen Text und ist daher nicht in dieser Suche: Der Assistent liest seine Seiten als Bilder in dem Chat, an den Sie es angehängt haben.',
  'ks.on': 'Meine Dateien und Chats durchsuchen',
  'ks.off':
    'Aus: Der Assistent kann deine Dateien und Chats nicht durchsuchen, und der Index ist von diesem Gerät gelöscht. Schalte es ein, um ihn neu aufzubauen.',
  'ks.semTitle': 'Suche nach Bedeutung',
  'ks.semLead':
    'Findet auch, was Sie meinen, nicht nur die getippten Wörter: „die Rechnung vom Klempner“ kann eine Notiz über „Zahlung für die Rohrreparatur“ finden. Es braucht einen verbundenen Anbieter, der Embeddings erstellt, oder ein auf dieses Gerät heruntergeladenes Modell, und ist aus, bis Sie es einschalten.',
  'ks.semOn': 'Suche nach Bedeutung',
  'ks.semNoProvider':
    'Keiner Ihrer verbundenen Anbieter erstellt hier Embeddings (Google, OpenAI, OpenRouter und Qwen tun es). Verbinden Sie einen davon, um es einzuschalten; die Suche nach Wörtern funktioniert wie bisher.',
  'ks.semModel': 'Embedding-Modell',
  'ks.semNoModel': '{provider} listet für diesen Schlüssel kein Embedding-Modell.',
  'ks.semNoAuto':
    'Hier wird kein Modell von {provider} automatisch gewählt (nur ein kostenpflichtiges für viele Sprachen, mit Platz für einen langen Teil, käme infrage): Wählen Sie eines, um die Suche einzuschalten.',
  'ks.semUnread':
    'Die Embedding-Modelle von {provider} konnten gerade nicht gelesen werden: Es wird nichts gesendet, bis sie gelesen sind. Die Suche nach Wörtern funktioniert wie bisher.',
  'ks.semOffProvider':
    'Die Suche nach Bedeutung hat sich selbst ausgeschaltet: {provider}, der die Vektoren erstellt hat, ist nicht mehr verbunden oder kann sie nicht mehr erstellen. An keinen anderen Anbieter wurde etwas gesendet, und die Vektoren wurden gelöscht. Schalten Sie sie wieder ein, um zu wählen, wer sie erstellt.',
  'ks.semOffModel':
    'Die Suche nach Bedeutung hat sich selbst ausgeschaltet: {model} steht nicht mehr in der Modellliste von {provider}. An kein anderes Modell wurde etwas gesendet, und die Vektoren wurden gelöscht. Schalten Sie sie wieder ein, um ein Modell zu wählen.',
  'ks.semOffUnsaved':
    'Die Suche nach Bedeutung hat sich selbst ausgeschaltet: Es war kein Anbieter gespeichert, der die Vektoren erstellt. An keinen anderen Anbieter wurde etwas gesendet, und die Vektoren wurden gelöscht. Schalten Sie sie wieder ein, um zu wählen, wer sie erstellt.',
  'ks.semOffDevice':
    'Die Suche nach Bedeutung hat sich selbst ausgeschaltet: Ihr Modell ist nicht auf diesem Gerät - gelöscht, vom Browser entfernt, oder dies ist ein anderes Gerät (eine Sicherung trägt es nicht mit). An keinen Anbieter wurde etwas gesendet, und die Vektoren wurden gelöscht. Laden Sie das Modell erneut herunter, um sie wieder einzuschalten.',
  'od.title': 'Auf diesem Gerät',
  'pick.model': 'Modell',
  'pick.choose': 'Modell wählen…',
  'pick.checking': 'Wird geprüft…',
  'pick.downloaded': 'Heruntergeladen',
  'pick.download': 'Herunterladen · {size}',
  'pick.downloading': 'Wird heruntergeladen: {percent} %',
  'pick.needsDownload': 'Muss heruntergeladen werden · {size}',
  'pick.unavailable': 'Auf diesem Gerät nicht verfügbar: {reason}',
  'pick.why.noWebgpu': 'kein WebGPU',
  'pick.why.noF16': 'kein shader-f16',
  'pick.why.memory': 'zu wenig Speicher',
  'pick.why.memoryUnknown': 'der Browser nennt seinen Speicher nicht',
  'pick.why.unsupported': 'dieser Browser kann es nicht ausführen',
  'pick.why.notChat': 'nicht für den Chat geeignet',
  'pick.redownload': 'Erneut herunterladen · {size}',
  'pick.needsNote':
    '{model} ist nicht mehr auf diesem Gerät (gelöscht oder vom Browser entfernt). Nichts anderes wird stattdessen verwendet: Laden Sie es erneut herunter oder wählen Sie ein anderes.',
  'pick.manage': 'Downloads verwalten',
  'pick.keep': 'Aktuelle Auswahl behalten',
  'pick.deviceLead':
    'Modelle auf diesem Gerät sind kostenlos, und woran sie arbeiten, bleibt hier. Ein Modell, das noch nicht heruntergeladen ist, zeigt zuerst Größe, Lizenz und Quelle und wird ausgewählt, sobald der Download fertig ist.',
  'od.unsupported': 'Dieser Browser kann keine Modelle auf dem Gerät ausführen.',
  'od.tooBig':
    'Dieses Modell ist für dieses Gerät zu groß: Der Browser würde den Tab schließen, während es läuft. Wählen Sie ein kleineres oder einen Anbieter.',
  'od.downloading': 'Wird geladen: {loaded} von {total}',
  'od.stop': 'Stoppen',
  'od.ready': 'Heruntergeladen: {size} auf diesem Gerät.',
  'od.delete': 'Geladenes Modell löschen',
  'od.stopped':
    'Gestoppt. Die vollständig angekommenen Dateien bleiben: Erneutes Laden macht dort weiter.',
  'od.failed':
    'Der Download wurde nicht fertig. Nichts Beschädigtes wird behalten - versuchen Sie es erneut.',
  'od.consentAsk': '{model} auf dieses Gerät laden?',
  'od.consentWhat':
    '{size} von Hugging Face (huggingface.co), gespeichert in diesem Browser auf diesem Gerät. Es läuft hier: Ihre Aufnahmen und der Text Ihrer Dateien und Chats werden dafür nirgendwohin gesendet. Was es erzeugt, geht weiter wie alles, was Sie schreiben: ein Transkript in Ihre Nachricht, die Stellen, die eine Suche findet, an das Modell des Chats. Die Laufzeit ({runtime}) kommt von dieser Website.',
  'od.consentImages':
    '{size} von Hugging Face (huggingface.co), in diesem Browser auf diesem Gerät gespeichert. Es läuft hier, auf dem Grafikchip: Die Beschreibungen Ihrer Bilder werden dafür nirgendwohin gesendet, und es ist kostenlos. Es macht in ein paar Minuten ein quadratisches Bild mit 384 × 384 Pixeln. Seine Laufzeitumgebung ({runtime}) kommt von dieser Website. Das Bild geht weiter wie jedes Bild: an das Modell des Chats, wenn es Bilder liest.',
  'od.consentImagesCpu':
    '{size} von Hugging Face (huggingface.co), in diesem Browser auf diesem Gerät gespeichert. Es läuft hier, auf dem Prozessor: Die Beschreibungen Ihrer Bilder werden dafür nirgendwohin gesendet, und es ist kostenlos. Es macht in ein paar Minuten ein quadratisches Bild mit 512 × 512 Pixeln. Seine Laufzeitumgebung ({runtime}) kommt von dieser Website. Das Bild geht weiter wie jedes Bild: an das Modell des Chats, wenn es Bilder liest.',
  'od.consentImages512':
    '{size} von Hugging Face (huggingface.co), in diesem Browser auf diesem Gerät gespeichert. Es läuft hier, auf dem Grafikchip: Die Beschreibungen Ihrer Bilder werden dafür nirgendwohin gesendet, und es ist kostenlos. Es macht in ein paar Minuten ein quadratisches Bild mit 512 × 512 Pixeln. Seine Laufzeitumgebung ({runtime}) kommt von dieser Website. Das Bild geht weiter wie jedes Bild: an das Modell des Chats, wenn es Bilder liest.',
  'od.consentImages1024':
    '{size} von Hugging Face (huggingface.co), in diesem Browser auf diesem Gerät gespeichert. Es läuft hier, auf dem Grafikchip: Die Beschreibungen Ihrer Bilder werden dafür nirgendwohin gesendet, und es ist kostenlos. Es macht in ein paar Minuten ein quadratisches Bild mit 1024 × 1024 Pixeln. Seine Laufzeitumgebung ({runtime}) kommt von dieser Website. Das Bild geht weiter wie jedes Bild: an das Modell des Chats, wenn es Bilder liest.',
  'od.consentSpeech':
    '{size} von Hugging Face (huggingface.co), in diesem Browser auf diesem Gerät gespeichert. Es läuft hier, auf dem Grafikchip: Ihr Clip und der Text, den es vorliest, werden nirgendwohin gesendet, und es ist kostenlos. Es spricht nur Englisch. Seine Laufzeitumgebung ({runtime}) kommt von dieser Website.',
  'od.consentSpeechMany':
    '{size} von Hugging Face (huggingface.co), in diesem Browser auf diesem Gerät gespeichert. Es läuft hier, auf dem Grafikchip: Ihr Clip und der Text, den es vorliest, werden nirgendwohin gesendet, und es ist kostenlos. Seine Laufzeitumgebung ({runtime}) kommt von dieser Website.',
  'od.consentReader':
    '{size} von Hugging Face (huggingface.co), gespeichert in diesem Browser auf diesem Gerät. Es läuft hier: Der Text, den es vorliest, wird nirgendwohin gesendet, und es ist kostenlos. Die Laufzeit ({runtime}) kommt von dieser Website.',
  'od.license': 'Lizenz: {license}.',
  'od.imageLicence':
    '{license}: jede rechtmäßige Nutzung, auch kommerziell, aber nicht die Nutzungen, die sein Anhang A verbietet - darunter militärische Nutzung, Schaden für Minderjährige, Belästigung, Desinformation und Diskriminierung.',
  'od.imageLicenceRail':
    '{license}: jede rechtmäßige Nutzung, auch kommerziell, aber nicht die Nutzungen, die sein Anhang A verbietet - darunter Schaden für Minderjährige, Belästigung, Desinformation und Diskriminierung.',
  'od.imageLicenceGemma':
    '{license}; sein Textencoder Gemma 2 unter den Gemma-Nutzungsbedingungen: jede rechtmäßige Nutzung, auch kommerziell, aber nicht die Nutzungen, die ihre Richtlinie zur verbotenen Nutzung verbietet - darunter Schaden für Minderjährige, Belästigung, Desinformation, Identitätstäuschung und sexuell explizite Inhalte.',
  'od.ttsLicence':
    '{license}: jede rechtmäßige Nutzung, auch kommerziell, aber nicht die Nutzungen, die sein Anhang A verbietet - darunter Schaden für Minderjährige, Desinformation, Belästigung, sich ohne Einwilligung als jemand anderes auszugeben und seine Sprache als nicht maschinell erzeugt auszugeben.',
  'od.heavy':
    'Ein großes Modell für dieses Gerät: Auf einem iPhone oder einem Gerät mit wenig Speicher kann der Browser den Tab schließen, während es läuft. Probieren Sie es zuerst mit etwas Kurzem.',
  'od.download': 'Laden ({size})',
  'od.start': 'Modell laden ({size})…',
  'od.semNote':
    'Der Text der indexierten Dateien und Chats wird von {model} auf diesem Gerät in Vektoren umgewandelt: Dafür wird nichts gesendet, und es ist kostenlos. Was eine Suche findet, geht weiterhin an das Modell des Chats, wie bei jedem Anbieter. Beim ersten Mal dauert es eine Weile.',
  'od.semSwitchAsk':
    'Zu {model} auf diesem Gerät wechseln? Dein ganzer Index wird damit erneut in Vektoren umgewandelt – es wird nichts gesendet, aber es dauert eine Weile –, und die bisherigen Vektoren werden gelöscht.',
  'od.semSwitch': 'Wechseln und neu erstellen',
  'od.first': 'Laden Sie zuerst das Modell, um dies einzuschalten.',
  'od.sttModel': 'Modell auf diesem Gerät',
  'od.sttNote':
    'Ihre Stimme wird von Whisper auf diesem Gerät in Text umgewandelt: Die Aufnahme wird nicht gesendet, und es ist kostenlos; der Text geht dann an das Modell des Chats wie alles, was Sie tippen. Whisper bekommt die Sprache der App ({language}) und erkennt keine andere: Um in einer anderen Sprache zu diktieren, wechseln Sie die Sprache der App ({where}) oder wählen Sie einen Anbieter. Whisper base ist schneller; Whisper small macht weniger Fehler (auf Russisch etwa halb so viele), ist aber dreimal so groß beim Laden und bei der Arbeit.',
  'od.sttMissing':
    'das Modell ist nicht auf diesem Gerät (laden Sie es unter Einstellungen → Sprache)',
  'od.sttFailed':
    'das Modell auf diesem Gerät konnte nicht laufen (dem Browser fehlt vielleicht Speicher)',
  'od.sttTimeout': 'das Modell auf diesem Gerät brauchte zu lange und wurde angehalten',
  'od.sttAbsent':
    'Die Spracherkennung ist auf dieses Gerät gestellt, aber {model} ist nicht hier - gelöscht, vom Browser entfernt, oder dies ist ein anderes Gerät. Laden Sie es unten herunter, oder wählen Sie einen Anbieter: Bis dahin gibt es keine Spracherkennung.',
  'od.offline': 'Es funktioniert offline: Das Modell und seine Laufzeit sind hier gespeichert.',
  'od.gpuOnly':
    '{model} läuft nur auf dem Grafikchip (WebGPU), und dieser Browser hat keinen, den er nutzen darf: Hier wird es nicht angeboten - auf dem Prozessor wäre es viel zu langsam. Wählen Sie ein anderes Modell.',
  'od.gpuFirst':
    'Es läuft auf dem Grafikchip (WebGPU), mit einer eigenen Laufzeitumgebung ({size}) von dieser Website: Sie wird mit dem ersten Modell heruntergeladen, das sie braucht, und mit ihm gespeichert.',
  'od.sttGpu':
    'Whisper large v3 turbo macht von den dreien die wenigsten Fehler; es läuft auf dem Grafikchip (WebGPU) und ist der größte Download ({size}).',
  'od.englishOnly': 'Nur Englisch',
  'od.languages': 'Sprachen: {list}',
  'od.languagesMany': 'Rund 100 Sprachen',
  'od.attribution': 'Namensnennung: {text}',
  'od.f16Only':
    '{model} braucht 16-Bit-Rechnung auf dem Grafikchip (shader-f16), die dieser nicht hat: Es wird hier nicht angeboten. Wählen Sie ein anderes Modell.',
  'od.gpuMemoryUnsure':
    '{model} braucht etwa {memory} Grafikspeicher, was dieser Browser vor dem Download nicht prüfen kann: Auf einem schwächeren Grafikchip startet es vielleicht nicht.',
  'od.sttNoteEnglish':
    'Ihre Stimme wird von {model} auf diesem Gerät in Text umgewandelt: Die Aufnahme wird nicht gesendet, und es ist kostenlos; der Text geht dann an das Modell des Chats wie alles, was Sie tippen. {model} versteht nur Englisch: Für eine andere Sprache wählen Sie ein anderes Modell oder einen Anbieter.',
  'od.sttNoteGiven':
    'Ihre Stimme wird von {model} auf diesem Gerät in Text umgewandelt: Die Aufnahme wird nicht gesendet, und es ist kostenlos; der Text geht dann an das Modell des Chats wie alles, was Sie tippen. {model} bekommt die Sprache der App ({language}) und erkennt keine andere: Um in einer anderen Sprache zu diktieren, wechseln Sie die Sprache der App ({where}) oder wählen Sie einen Anbieter.',
  'od.sttNoteAuto':
    'Ihre Stimme wird von {model} auf diesem Gerät in Text umgewandelt: Die Aufnahme wird nicht gesendet, und es ist kostenlos; der Text geht dann an das Modell des Chats wie alles, was Sie tippen. {model} erkennt die Sprache selbst - unter denen, die seine Zeile nennt.',
  'od.sttMore': 'Weitere Modelle für Sprache zu Text',
  'od.ttsMore': 'Sprachmodelle auf diesem Gerät',
  'od.mayEvict':
    'Der Browser kann es entfernen, wenn auf dem Gerät der Platz knapp wird - und Safari bei einer Website, die nicht zum Home-Bildschirm hinzugefügt ist, nach 7 Tagen ohne Besuch. Es lässt sich erneut herunterladen.',
  'od.noSpace':
    'Nicht genug Platz: Der Browser lässt dieser Website {free}, und das Modell braucht {size}. Schaffen Sie Platz, oder wählen Sie einen Anbieter.',
  'od.deleteAskSearch':
    '{model} ({size}) von diesem Gerät löschen? Die Suche nach Bedeutung wird ausgeschaltet und ihre Vektoren werden gelöscht. Sie können es erneut herunterladen und sie wieder einschalten.',
  'od.deleteAskVoice':
    '{model} ({size}) von diesem Gerät löschen? Die Spracherkennung auf diesem Gerät endet, bis Sie es erneut herunterladen - kein Anbieter springt ein.',
  'od.deleteAskImages':
    '{model} ({size}) von diesem Gerät löschen? Bilder auf diesem Gerät gibt es dann nicht mehr, bis Sie es wieder herunterladen - kein Anbieter springt ein.',
  'od.deleteAskSpeech':
    '{model} ({size}) von diesem Gerät löschen? Ihre Stimmen auf diesem Gerät lesen nicht mehr vor, bis Sie es wieder herunterladen; stattdessen liest die Stimme des Geräts.',
  'od.deleteAskReader':
    '{model} ({size}) von diesem Gerät löschen? Es liest nicht mehr vor, bis Sie es wieder herunterladen; stattdessen liest die Stimme des Geräts.',
  'od.cloneFailed':
    'Ihre Stimme auf diesem Gerät konnte es nicht vorlesen (dem Gerät fehlt vielleicht Speicher)',
  'od.errMissing':
    'Die Sprachnachricht konnte nicht transkribiert werden: Das Modell ist nicht auf diesem Gerät (laden Sie es unter Einstellungen → Sprache).',
  'od.errTimeout':
    'Die Sprachnachricht konnte nicht transkribiert werden: Das Modell auf diesem Gerät brauchte zu lange und wurde angehalten.',
  'od.errFailed':
    'Die Sprachnachricht konnte nicht transkribiert werden: Das Modell auf diesem Gerät konnte nicht laufen (dem Browser fehlt vielleicht Speicher).',
  'ks.semSends':
    'Eingeschaltet wird der Text Ihrer indexierten Dateien und Chats mit Ihrem Schlüssel an {provider} ({model}) gesendet, einige Teile auf einmal, und in Vektoren verwandelt - Zahlenreihen, die für die Bedeutung stehen. Jede Suche sendet auch ihre Anfrage. Die Vektoren bleiben auf diesem Gerät; eine Sicherung enthält sie nicht (sie werden aus dem Text neu erstellt). Ausschalten löscht sie.',
  'ks.semSwitchAsk':
    'Zu {provider} ({model}) wechseln? Der Text Ihres gesamten Index wird mit Ihrem Schlüssel erneut dorthin gesendet, und die bisher erstellten Vektoren werden gelöscht.',
  'ks.semSwitch': 'Wechseln und neu senden',
  'ks.semCost':
    'Zu senden für das, was der Index jetzt enthält: etwa {tokens} Tokens, etwa {cost} zum Listenpreis des Anbieters.',
  'ks.semCostUnknown': 'Zu senden für das, was der Index jetzt enthält: etwa {tokens} Tokens.',
  'ks.semProgress': 'Teile des Index mit Vektoren: {embedded} von {chunks}.',
  'ks.semStarting': 'Beginnt, wenn ein Chat offen ist.',
  'ks.semBuilding': 'Vektoren werden erstellt, einige Teile auf einmal…',
  'ks.semWaiting': 'Das Minutenlimit des Anbieters ist erreicht: neuer Versuch in einer Minute.',
  'ks.semDone': 'Fertig: Der ganze Index wird auch nach Bedeutung durchsucht.',
  'ks.semPaused': 'Angehalten: Nichts wird gesendet, bis Sie fortsetzen (oder die App neu öffnen).',
  'ks.semFull':
    'Die Grenze von {max} Vektoren ist erreicht: Der Rest des Index wird nur nach Wörtern durchsucht.',
  'ks.semFailed': 'Angehalten: {reason} Die Suche nach Wörtern funktioniert wie bisher.',
  'ks.semFail.refused': 'der Anbieter hat den Schlüssel abgelehnt.',
  'ks.semFail.quota': 'das Kontingent des Anbieters ist erreicht.',
  'ks.semFail.noBalance': 'das Konto hat kein Guthaben mehr.',
  'ks.semFail.notOffered': 'dieses Modell ist für diesen Schlüssel nicht verfügbar.',
  'ks.semFail.network': 'der Anbieter hat nicht geantwortet.',
  'ks.semFail.unusable':
    'das Modell hat Vektoren geschickt, die sich nicht speichern lassen (eine andere Größe als angefragt oder als die gespeicherten): Wählen Sie ein anderes Embedding-Modell.',
  'ks.semFail.failed': 'die Antwort des Anbieters war nicht verwendbar.',
  'ks.semFail.deviceMissing': 'das Modell ist nicht mehr auf diesem Gerät.',
  'ks.semFail.deviceFailed':
    'das Modell auf diesem Gerät konnte nicht laufen (dem Browser fehlt vielleicht Speicher).',
  'ks.semQueryFailed':
    'Die letzte Suche konnte die Bedeutung nicht nutzen und hat nur nach Wörtern gesucht.',
  'ks.semSent': 'Bisher von dieser Seite gesendet: {tokens} Tokens.',
  'ks.semSentAbout': 'Bisher von dieser Seite gesendet: etwa {tokens} Tokens.',
  'ks.semStop': 'Anhalten',
  'ks.semResume': 'Fortsetzen',
  'ks.semRetry': 'Erneut versuchen',
  'sk.title': 'Skills',
  'sk.lead':
    'Ein Skill ist eine Sammlung von Anweisungen für eine Art von Aufgabe. Der Assistent sieht die Beschreibung jedes Skills und liest den Rest nur, wenn eine Aufgabe ihn braucht.',
  'sk.dataNote':
    'Alles in einem Skill ist Text. Die App führt nichts daraus aus: Der Assistent kann die Dateien lesen und führt Code nur in seiner eigenen Sandbox aus, nachdem er Sie gefragt hat. Für einen Skill, den Sie hinzufügen, sind Sie verantwortlich.',
  'sk.builtin': 'Eingebaut',
  'sk.yours': 'Ihre Skills',
  'sk.none': 'Sie haben noch keine Skills hinzugefügt.',
  'sk.add': 'Skill hinzufügen',
  'sk.addHint':
    'Eine Markdown-Datei (.md) oder ein .zip- oder .skill-Archiv mit einem oder mehreren Skill-Ordnern (jeder mit einer SKILL.md).',
  'sk.use': 'Skill {name} verwenden',
  'sk.view': 'Ansehen',
  'sk.delete': 'Löschen',
  'sk.deleteConfirm': 'Den Skill {name} von diesem Gerät löschen?',
  'sk.files': 'Dateien: {count}',
  'sk.skipped': 'Ausgelassen (kein Text): {count}',
  'sk.reviewTitle': 'Zu Ihren Skills hinzufügen',
  'sk.name': 'Name',
  'sk.description': 'Wann er verwendet wird',
  'sk.save': 'Hinzufügen',
  'sk.replace': 'Den vorhandenen Skill mit diesem Namen ersetzen',
  'sk.err.type': 'Wählen Sie eine .md-, .zip- oder .skill-Datei.',
  'sk.err.archive': 'Diese Datei ist kein ZIP-Archiv oder sie ist beschädigt.',
  'sk.err.big':
    'Das Archiv ist zu groß: zu viele Dateien, zu viele Bytes, oder es entpackt sich auf ein Vielfaches seiner Größe.',
  'sk.err.entry':
    'Das Archiv enthält einen Eintrag, der nicht verwendet werden kann: einen Pfad außerhalb des Archivs, einen Link oder denselben Namen zweimal.',
  'sk.err.encrypted':
    'Das Archiv ist mit einem Passwort geschützt. Entfernen Sie das Passwort und versuchen Sie es erneut.',
  'sk.err.method':
    'Das Archiv nutzt eine Kompression, die diese App nicht lesen kann. Speichern Sie es als normales ZIP.',
  'sk.err.noSkill': 'Im Archiv wurde keine SKILL.md gefunden.',
  'sk.err.frontmatter':
    'SKILL.md muss Text sein, der mit einem Namen und einer Beschreibung zwischen ---Zeilen beginnt.',
  'sk.err.name':
    'Ein Name besteht aus lateinischen Kleinbuchstaben, Ziffern und einzelnen Bindestrichen, bis zu 64 Zeichen.',
  'sk.err.description': 'Eine Beschreibung ist nötig, bis zu 1024 Zeichen.',
  'sk.err.size': 'Der Skill ist zu groß.',
  'sk.err.builtin': 'Ein eingebauter Skill trägt diesen Namen. Wählen Sie einen anderen.',
  'sk.err.limit': 'Mehr Skills speichert die App nicht. Löschen Sie zuerst einen.',
  'mcp.title': 'MCP-Server',
  'mcp.lead':
    'Verbinden Sie eigene Tool-Server (Model Context Protocol, über HTTP). Der Assistent kann dann deren Tools aufrufen, und was er sendet, geht an diesen Server. Für einen Server, den Sie hinzufügen, sind Sie verantwortlich.',
  'mcp.empty': 'Noch keine Server.',
  'mcp.add': 'Server hinzufügen',
  'mcp.url': 'Adresse',
  'mcp.name': 'Name (optional)',
  'mcp.auth': 'Autorisierung',
  'mcp.authNone': 'Keine',
  'mcp.authHeaders': 'Header',
  'mcp.authOauth': 'Anmelden (OAuth)',
  'mcp.headerName': 'Header-Name',
  'mcp.headerValue': 'Wert',
  'mcp.headerAdd': 'Header hinzufügen',
  'mcp.headersNote':
    'Die Werte werden verschlüsselt auf diesem Gerät gespeichert, wie Ihre Schlüssel. Sie werden nur an diesen Server gesendet.',
  'mcp.oauthNote':
    'Sie werden zur Anmeldeseite des Servers geleitet und hierher zurückgebracht. Die Anmeldung wird verschlüsselt auf diesem Gerät gespeichert.',
  'mcp.connecting': 'Verbinde…',
  'mcp.needsAuth': 'Anmeldung nötig',
  'mcp.notConnected': 'Nicht verbunden',
  'mcp.use': 'Server {name} verwenden',
  'mcp.reconnect': 'Erneut verbinden',
  'mcp.refresh': 'Tools aktualisieren',
  'mcp.refreshHint':
    'Liest die Tools, Skills und Apps des Servers über dieselbe Verbindung neu ein: keine neue Anmeldung, und ein Chat, der gerade antwortet, behält seine Tools, bis er fertig ist. Kann der Server sie nicht erneut aufführen, wird er neu verbunden: Seine Tools fehlen dann kurz, und ein Aufruf in diesem Moment kann fehlschlagen.',
  'mcp.remove': 'Entfernen',
  'mcp.removeConfirm': '{name} mit seinen Headern und seiner Anmeldung von diesem Gerät entfernen?',
  'mcp.signIn': 'Anmelden',
  'mcp.signOut': 'Abmelden',
  'mcp.tools': 'Tools: {count}',
  'mcp.readOnly': 'nur lesend',
  'mcp.toolsNote':
    'Jedes Tool folgt dem Berechtigungsmodus des Chats (jetzt: {mode}), außer Sie geben ihm eine eigene Berechtigung. Die Aufrufe seiner App folgen demselben Modus. „Immer fragen“ fragt jedes Mal, auch unter „Auto“, auch bei Apps. Gesperrt: Dem Assistenten wird es nicht angeboten, und Aufrufe seiner App werden abgelehnt. Eine Änderung gilt ab der nächsten Nachricht.',
  'mcp.tool.appOnly': 'nur für die App',
  'mcp.tool.destructive': 'kann Daten löschen',
  'mcp.tool.hasApp': 'hat eine Oberfläche',
  'mcp.tool.appOff': 'Seine Oberfläche wird nicht gezeigt: Apps sind für diesen Server aus.',
  'mcp.perm.for': 'Berechtigung für {name}',
  'mcp.perm.mode': 'Nach Modus',
  'mcp.perm.allow': 'Immer erlauben',
  'mcp.perm.ask': 'Immer fragen',
  'mcp.perm.deny': 'Sperren',
  'mcp.perm.warn':
    'Dieses Tool kann Daten auf dem Server löschen oder ändern. Mit „Immer erlauben“ läuft es ohne Nachfrage, in jedem Modus.',
  'mcp.perm.warnConfirm': 'Trotzdem erlauben',
  'mcp.perm.badName':
    'Für den Namen dieses Tools lässt sich keine Berechtigung speichern (zu lang oder mit Zeichen, die nicht gespeichert werden können), daher gilt der Modus.',
  'mcp.perm.full':
    'Dieser Server hat schon {max} eigene Berechtigungen. Setzen Sie zuerst eine auf „Nach Modus“ zurück.',
  'mcp.perm.notListed':
    'Der Server führt dieses Tool gerade nicht auf. Aktualisieren Sie seine Tools und versuchen Sie es erneut.',
  'mcp.perm.shared':
    'Ein anderes Tool dieses Servers hat für den Assistenten denselben Namen: Für beide gilt die strengere ihrer zwei Berechtigungen.',
  'mcp.perm.kept':
    'Tools, die der Server gerade nicht aufführt und die eine Berechtigung behalten: {count}. Ihr „Immer fragen“ und „Sperren“ gilt wieder, wenn er sie aufführt; ein „Immer erlauben“ geht mit seinem Tool.',
  'mcp.perm.forget': 'Vergessen',
  'mcp.perm.custom': 'Individuell',
  'mcp.perm.forGroup': 'Berechtigung für jedes Tool in „{group}“',
  'mcp.perm.forAll': 'Berechtigung für jedes Tool des Servers {name}',
  'mcp.perm.warnMany':
    'Tools hier, die Daten auf dem Server löschen oder ändern können: {count}. Mit „Immer erlauben“ laufen sie ohne Nachfrage, in jedem Modus.',
  'mcp.perm.batchFull':
    'Ein Server behält höchstens {max} eigene Berechtigungen, und so wären es {count}. Nichts wurde geändert: Wählen Sie für eine kleinere Gruppe, oder setzen Sie zuerst einige Tools auf „Nach Modus“ zurück.',
  'mcp.perm.batchNotListed':
    'Der Server führt einige dieser Tools gerade nicht auf. Nichts wurde geändert: Aktualisieren Sie seine Tools und versuchen Sie es erneut.',
  'mcp.perm.batchBadName':
    'Für die Namen einiger dieser Tools lässt sich keine Berechtigung speichern. Nichts wurde geändert.',
  'mcp.groupsNote':
    'Jedes Tool ist in nur einer Gruppe, der ersten, die passt: „Nur für die App“, „Ändern oder löschen Daten“ (mit Oberfläche oder ohne), „Interaktiv“, „Nur lesend“. „Immer erlauben“ für „Interaktiv“ oder „Nur lesend“ erfasst darum nie ein Tool, das schreibt. Die Berechtigung einer Gruppe wird bei jedem ihrer Tools gesetzt; ein einzeln geändertes Tool macht die Gruppe „Individuell“, und eines, das der Server später hinzufügt, beginnt mit „Nach Modus“.',
  'mcp.group.all': 'Alle Tools',
  'mcp.group.app': 'Nur für die App',
  'mcp.group.write': 'Ändern oder löschen Daten',
  'mcp.group.interactive': 'Interaktiv',
  'mcp.group.read': 'Nur lesend',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Tools dieser Gruppe',
  'mcp.group.shown': 'Treffer: {shown} von {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Tool nach Namen suchen',
  'mcp.filterNote':
    'Der Filter kürzt nur die Liste: Die Berechtigung einer Gruppe und „Alle Tools“ werden weiter bei jedem Tool der Gruppe oder des Servers gesetzt, ob angezeigt oder nicht.',
  'mcp.now.assistant': 'Jetzt, für den Assistenten: {what}',
  'mcp.now.app': 'Jetzt, für seine App: {what}',
  'mcp.effect.runs': 'läuft ohne Nachfrage',
  'mcp.effect.asks': 'fragt Sie zuerst',
  'mcp.effect.blocked': 'gesperrt',
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Fragen',
  'mcp.mode.askAll': 'Immer fragen',
  'mcp.mode.readOnly': 'Nur lesen',
  'mcp.skills': 'Skills dieses Servers',
  'mcp.skillsFor': 'Skills des Servers {name}',
  'mcp.skillsNote':
    'Experimentell. Die Skills des Servers werden dem Assistenten angeboten, und bevor der Text eines Skills ihn erreicht, werden Sie im Chat gefragt. Beim Einschalten wird neu verbunden, mit dem neueren Protokoll (2026-07-28), wo der Server es hat.',
  'mcp.apps': 'Apps dieses Servers',
  'mcp.appsFor': 'Apps des Servers {name}',
  'mcp.appsNote':
    'Die eigene Oberfläche eines Werkzeugs, im Chat in einem abgeschotteten Rahmen auf einer anderen Website angezeigt (agent-demo-apps.dudko.workers.dev): Sie kann diesen Chat, Ihre Schlüssel und Ihre Dateien nicht lesen. Seine Werkzeuge folgen der Berechtigung, die Sie für Werkzeuge gewählt haben: Unter „Auto“ laufen sie ohne Nachfrage, unter „Fragen“ wartet eine Änderung auf Ihre Antwort, unter „Nur lesen“ wird sie abgelehnt. Eine Berechtigung, die Sie einem einzelnen Tool in der Liste unten geben, geht dem Modus vor. Standardmäßig aus.',
  'mcp.questionsNote':
    'Während eines Werkzeugaufrufs kann ein Server Sie bitten, ein Formular auszufüllen. Ihre Antwort geht nur an diesen Server: nie an den Assistenten, und sie wird nicht gespeichert.',
  'mcp.err.url':
    'Geben Sie eine Webadresse wie https://example.com/mcp ein, ohne Benutzernamen oder Passwort darin.',
  'mcp.err.insecure':
    'Es können nur https://-Adressen verwendet werden (http:// funktioniert nur für localhost).',
  'mcp.err.duplicate': 'Dieser Server steht schon in der Liste.',
  'mcp.err.header':
    'Jeder Header braucht einen Namen und einen Wert in einer Zeile. Manche Namen setzt der Browser, sie können nicht verwendet werden.',
  'mcp.err.limit': 'Mehr Server speichert die App nicht. Entfernen Sie zuerst einen.',
  'mcp.err.noAnswer':
    'Keine Antwort vom Server. Er ist nicht erreichbar oder erlaubt keine Anfragen von {origin} (seine CORS-Einstellungen müssen diese Adresse erlauben).',
  'mcp.err.corsHeaders':
    'Einige Anfragen blieben ohne Antwort. Der Server oder sein Anmeldeserver muss {origin} und die Anfrage-Header in seinen CORS-Einstellungen erlauben.',
  'mcp.err.elsewhere':
    'Der Server hat die App an eine andere Adresse verwiesen ({host}). Dem wird nicht gefolgt.',
  'mcp.err.unauthorized':
    'Der Server hat die Anfrage abgelehnt ({status}). Prüfen Sie die Header oder wählen Sie die Anmeldung.',
  'mcp.err.status': 'Der Server hat mit einem Fehler geantwortet ({status}).',
  'mcp.err.timeout': 'Der Server hat nicht rechtzeitig geantwortet.',
  'mcp.err.failed': 'Verbindung nicht möglich: Das antwortet nicht wie ein MCP-Server.',
  'mcp.err.notSaved':
    'Der Browser hat das nicht gespeichert: Sein Speicher für diese Website ist voll oder nicht verfügbar. Nichts wurde geändert.',
  'mcp.err.oauth': 'Die Anmeldung wurde nicht abgeschlossen. Versuchen Sie es erneut.',
  'pwa.install': 'App installieren',
  'pwa.installShort': 'Installieren',
  'pwa.iosHint': 'Zum Installieren tippen Sie auf „Teilen“ und dann auf „Zum Home-Bildschirm“.',
  'pwa.installed': 'Die App ist auf diesem Gerät installiert.',
  'pwa.updateReady': 'Eine neue Version der App ist bereit.',
  'pwa.reload': 'Neu laden',
  'tabs.wiped':
    'Alles auf diesem Gerät wurde in einem anderen Tab der App gelöscht, deshalb hat dieser Tab neu begonnen.',
  'tabs.restored':
    'In einem anderen Tab der App wurde eine Sicherung wiederhergestellt, deshalb hat dieser Tab mit ihr neu begonnen.',
  'outdated.data':
    'Ihre Daten sind noch da, auf diesem Gerät. Eine neuere Version der App hat sie übernommen, und diese ältere Seite kann sie nicht lesen. Laden Sie neu, um die neuere Version zu bekommen.',
  'outdated.still':
    'Das ist noch die ältere Version. Schließen Sie die anderen Tabs und Fenster der App, prüfen Sie, dass Sie online sind, und laden Sie dann neu.',
  'app.crashed': 'Auf diesem Bildschirm ist etwas schiefgegangen.',
  'app.resetChat': 'Diese Unterhaltung zurücksetzen',
  'pwa.offline':
    'Sie sind offline. Die App öffnet sich auch ohne Netz, aber Antworten brauchen eine Verbindung zum Anbieter.',
  'dec.title': 'Entscheidungen',
  'dec.lead':
    'Ein kleines, schnelles Modell beantwortet die geschlossenen Fragen des Agenten - braucht eine Nachricht einen Plan, ist die Arbeit erledigt - und überlässt sie dem Modell des Chats, wenn es nicht sicher ist.',
  'dec.off': 'Aus',
  'dec.sends':
    'Jede Frage - Ihre Nachricht, der Plan, die bisherigen Ergebnisse - geht mit Ihrem Schlüssel an {provider}.',
  'dec.sendsServer':
    'Jede Frage geht an Ihren Server {provider}, der Token-Wahrscheinlichkeiten (logprobs) liefern muss; einer, der das nicht tut, wird nicht verwendet.',
  'dec.sendsDevice':
    'Auf diesem Gerät beantwortet: Nichts wird gesendet. Ein kleiner Klassifikator - er antwortet nur, wenn er sicher ist.',
  'od.consentDecisions':
    '{size} von Hugging Face (huggingface.co), in diesem Browser auf diesem Gerät gespeichert. Er läuft hier: Was er liest, wird dafür nirgendwohin gesendet. Er beantwortet die geschlossenen Fragen des Agenten nur, wenn er sicher ist, und überlässt den Rest dem Modell des Chats. Seine Laufzeitumgebung ({runtime}) kommt von dieser Website.',
  'od.deleteAskDecisions':
    '{model} ({size}) von diesem Gerät löschen? Entscheidungen auf diesem Gerät enden, bis Sie es erneut herunterladen.',
  'self.chatModel': 'Chat-Modell',
  'self.roleModel': 'Modell: {role}',
  'self.skill': 'Skill: {name}',
  'self.connectMcp': 'MCP-Server verbinden',
  'self.connectMcpText':
    'Fügt einen Server über seine Adresse hinzu. Schlüssel oder Anmeldung geben Sie selbst in der App ein.',
  'self.connectMcpNote':
    'Verbinden Sie nur einen Server, dem Sie vertrauen: Seine Antworten gehen an das Modell.',
  'self.serverOff': 'MCP-Server ausschalten',
  'self.serverOffText':
    'Der Server bleibt in der Liste; der Assistent erhält seine Tools nicht mehr.',
  'self.server': 'Server',
  'self.connectProvider': 'Formular zum Verbinden eines Anbieters öffnen',
  'self.connectProviderText':
    'Den Schlüssel geben Sie dort selbst ein; der Assistent sieht ihn nie.',
  'self.provider': 'Anbieter',
  'self.openSettings': 'Eine Seite der Einstellungen öffnen',
  'self.openSettingsText': 'Zeigt die Seite; ändert selbst nichts.',
  'self.page': 'Seite',
  'self.toolsWhere':
    'Sie sehen jede Änderung, bevor sie gemacht wird. Einzurichten im Tab „MCP-Server“ unter „App-Einstellungen“.',
}

export default de
