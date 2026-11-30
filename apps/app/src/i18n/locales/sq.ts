import type { Catalog } from '../en.ts'

/** Shqip. Me "ju" (trajtë mirësjelljeje). */
const sq: Catalog = {
  'onb.title': 'Asistenti juaj, drejt në shfletues',
  'onb.lead':
    'Lidhni një ofrues modelesh me çelësin tuaj API. Çelësi enkriptohet dhe ruhet në këtë pajisje, dhe i dërgohet vetëm atij ofruesi.',
  'onb.pick': 'Zgjidhni një ofrues',
  'onb.more': 'Ofrues të tjerë mund t’i lidhni më vonë te cilësimet.',
  'prov.google': 'Modelet Gemini. Ka një plan falas.',
  'prov.anthropic': 'Modelet Claude.',
  'prov.openai': 'Modelet GPT.',
  'prov.openrouter': 'Një çelës për modelet e shumë kompanive.',
  'prov.deepseek': 'Modelet DeepSeek.',
  'prov.qwen': 'Modelet Qwen nga Alibaba Cloud.',
  'prov.kimi': 'Modelet Kimi nga Moonshot AI.',
  'prov.local':
    'Serveri juaj: Ollama, LM Studio, llama.cpp, vLLM. Zakonisht pa çelës; nëse punon në këtë kompjuter, asgjë nuk largohet nga kompjuteri.',
  'prov.localName': 'Server lokal',
  'prov.webllmName': 'Bisedë në këtë pajisje',
  'prov.webllm':
    'Një model bisede në shfletuesin tuaj, i shkarkuar një herë nga Hugging Face dhe GitHub: pa çelës, dhe ajo që i shkruani mbetet në pajisje. Vetëm bisedë - pa figura, kërkim në ueb apo zë përmes tij.',
  'key.title': 'Lidhja: {provider}',
  'key.apiKey': 'Çelësi API',
  'key.getKey': 'Ku ta merrni një çelës',
  'key.show': 'Shfaq',
  'key.hide': 'Fshih',
  'key.connect': 'Lidh',
  'key.checking': 'Po kontrollohet…',
  'key.back': 'Prapa',
  'key.note':
    'Për ta kontrolluar çelësin, aplikacioni i kërkon ofruesit listën e modeleve. Pastaj çelësi ruhet i enkriptuar në këtë shfletues.',
  'key.required': 'Plotësoni këtë fushë.',
  'key.region': 'Rajoni',
  'key.regionHint': 'Një çelës punon vetëm në rajonin ku është krijuar.',
  'key.baseUrl': 'Adresa e serverit',
  'key.baseUrlHint':
    'Adresa e tij e përputhshme me OpenAI. http i thjeshtë vetëm në localhost ose 127.0.0.1.',
  'key.apiKeyOptional': 'Çelësi API (opsional)',
  'key.apiKeyOptionalHint': 'Vetëm nëse serveri e kërkon. Dërgohet vetëm në këtë adresë.',
  'key.window': 'Dritarja e kontekstit (tokenë)',
  'key.windowHint':
    'Vendosni dritaren me të cilën u nis serveri (ndihma më poshtë tregon si). Bosh: ajo që tregon serveri, përndryshe 4.096.',
  'key.tools': 'Thirrjet e mjeteve',
  'key.toolsHint': 'Nëse nuk jeni i sigurt, mbani të parën: punon me çdo model.',
  'key.images': 'Figura',
  'region.international': 'Ndërkombëtar',
  'region.singapore': 'Ndërkombëtar (Singapor)',
  'region.china': 'Kinë',
  'region.beijing': 'Kinë (Pekin)',
  'opt.toolsPrompted': 'Përmes udhëzimeve (çdo model)',
  'opt.toolsNative': 'Thirrje vendase e funksioneve',
  'opt.imagesNo': 'Modelet lexojnë vetëm tekst',
  'opt.imagesYes': 'Modelet lexojnë edhe figura',
  'local.note':
    'Për të kontrolluar adresën, aplikacioni i kërkon serverit listën e modeleve. Pastaj adresa dhe çelësi ruhen të enkriptuara në këtë shfletues.',
  'local.test': 'Testo lidhjen',
  'local.testing': 'Po testohet…',
  'local.testOk': 'Serveri në {url} përgjigjet. Modelet: {count} - {models}',
  'local.help.title': 'Si ta nisni serverin për këtë faqe',
  'local.help.intro':
    'Aplikacioni e thërret serverin drejtpërdrejt nga kjo faqe: asgjë nuk kalon përmes të tjerëve. Nisni serverin, lejojeni të pranojë këtë faqe ({origin}), pastaj shkruani adresën e tij më lart.',
  'local.help.address': 'Adresa:',
  'local.help.allow': 'Lejojeni të pranojë këtë faqe:',
  'local.help.ollamaMac': 'Aplikacioni për macOS: ekzekutoni këtë, pastaj rinisni Ollama:',
  'local.help.ollamaLinux':
    'Shërbimi në Linux: ekzekutoni systemctl edit ollama.service, shtoni këtë rresht nën [Service], pastaj systemctl daemon-reload dhe rinisni Ollama:',
  'local.help.lmstudioApp':
    'Në aplikacion: Developer → Server Settings → Enable CORS. Ose nisni serverin me:',
  'local.help.llamaNote':
    'Pranon çdo faqe, përveç kur punon me --tools, --agent ose MCP; versionet e reja dëgjojnë në portën 9931.',
  'local.help.window':
    'Vendosni dritaren e kontekstit që serveri përdor vërtet (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge dhe Firefox mund të pyesin nëse kjo faqe mund të arrijë pajisjet e rrjetit tuaj: lejojeni.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) nuk lejon një faqe interneti të arrijë një server në kompjuterin tuaj: përdorni Chrome, Edge ose Firefox.',
  'local.help.lan':
    'Një server në një kompjuter tjetër të rrjetit tuaj (http://192.168…) refuzohet nga shfletuesit dhe nga politika e sigurisë së aplikacionit: jepini një adresë https.',
  'local.help.more': 'Më shumë në udhëzuesin e aplikacionit',
  'err.unauthorized': 'Ofruesi nuk e pranoi çelësin (401). Kontrolloni nëse u kopjua i plotë.',
  'err.forbidden': 'Çelësi nuk ka qasje këtu (403). Kontrolloni lejet e tij.',
  'err.rateLimited': 'Ofruesi refuzon për momentin (429): shumë kërkesa ose kuota është shteruar.',
  'err.noBalance':
    'Ofruesi refuzoi: balanca e llogarisë ka mbaruar ({status}). Mbusheni te ofruesi dhe provoni përsëri.',
  'err.contentFilter':
    'Filtri i përmbajtjes i ofruesit e refuzoi këtë kërkesë ({status}). Formulojeni ndryshe dhe provoni përsëri.',
  'err.notFound': 'Ofruesi nuk e njeh këtë adresë (404).',
  'err.server': 'Ofruesi u përgjigj me një gabim ({status}). Provoni sërish pas pak.',
  'err.network':
    'Ofruesi nuk u arrit. Kontrolloni lidhjen; edhe një shtesë e shfletuesit mund ta bllokojë kërkesën.',
  'err.offline': 'Jeni jashtë linje. Lidhuni dhe provoni sërish.',
  'err.noModels': 'Çelësi funksionon, por ofruesi nuk ka asnjë model bisede që thërret mjete.',
  'err.badResponse': 'Ofruesi u përgjigj ndryshe nga sa priste aplikacioni.',
  'err.invalidCredential':
    'Disa të dhëna nuk janë në formën që përdor ofruesi. Kontrollojini dhe provoni sërish.',
  'err.localUnreachable':
    'Asgjë nuk u përgjigj në {url}. Kontrolloni që serveri punon në këtë adresë dhe portë. Në Safari një faqe interneti nuk arrin kompjuterin tuaj: përdorni Chrome, Edge ose Firefox.',
  'err.localCors':
    'Serveri në {url} u përgjigj, por e refuzoi këtë faqe (CORS). Lejojeni të pranojë {origin} - {fix} - dhe riniseni.',
  'err.localBlocked':
    'Shfletuesi nuk e lejon këtë faqe të arrijë {url}. Lejoni qasjen në rrjet ose në këtë pajisje te cilësimet e faqes (pranë shiritit të adresës), pastaj provoni sërish.',
  'err.localUrlInvalid': 'Kjo nuk është adresë serveri. Shkruani p.sh. http://localhost:11434/v1.',
  'err.localUrlScheme': 'Mund të përdoren vetëm adresat http:// dhe https://.',
  'err.localUrlInsecure':
    'http i thjeshtë punon vetëm në localhost ose 127.0.0.1 (ky kompjuter): gjetkë shfletuesit e refuzojnë nga një faqe https, po ashtu edhe politika e sigurisë së aplikacionit. Për një server në një kompjuter tjetër përdorni https.',
  'err.localUrlUserinfo':
    'Mos vendosni emër përdoruesi apo fjalëkalim në adresë: shkruajeni çelësin në fushën e tij.',
  'err.localUrlQuery': 'Shkruani adresën pa ? ose #.',
  'err.localUrlOutside':
    'Aplikacioni nuk dërgoi asnjë kërkesë jashtë adresës së serverit ({base}): vetëm ajo adresë merr çelësin.',
  'err.localWindow': 'Dritarja e kontekstit është një numër tokenësh, nga 2.048 e lart.',
  'err.localNoModels':
    'Serveri përgjigjet, por nuk ka asnjë model bisede. Shkarkoni ose ngarkoni një më parë (p.sh. ollama pull llama3.2).',
  'err.localRun':
    'Serveri juaj lokal nuk u përgjigj. Kontrolloni që ende punon dhe e pranon këtë faqe (Cilësimet → Ofruesit → Server lokal).',
  'err.run':
    'Përgjigjja nuk mund të përfundohej. Provoni sërish; nëse përsëritet, kontrolloni ofruesin dhe modelet e tij te cilësimet.',
  'tiers.title': 'Modelet',
  'tiers.providerTitle': 'Modelet e {provider}',
  'tiers.lead': 'Të zgjedhura për ju nga oferta e {provider}. Mund ta ndryshoni secilin.',
  'tiers.leadAll':
    'Të zgjedhura për ju nga oferta e ofruesve tuaj. Çdo rol mund të jetë çdo model i cilitdo prej tyre.',
  'tiers.providerLead':
    'Modeli që {provider} i jep çdo roli. Zgjidhni një nga modelet e tij për ta përdorur për këtë rol.',
  'tiers.allRoles': 'Rolet nga të gjithë ofruesit',
  'tiers.smart': 'I zgjuar',
  'tiers.smartHint': 'Planifikon punën dhe shkruan përgjigjen.',
  'tiers.medium': 'I balancuar',
  'tiers.mediumHint': 'Bën pjesën më të madhe të punës.',
  'tiers.cheap': 'I shpejtë',
  'tiers.single':
    'Biseda përdor {model} për gjithçka. Këto tre vlejnë sërish kur zgjidhni “Automatik” në bisedë.',
  'tiers.cheapHint': 'Hapa të thjeshtë, me koston më të ulët.',
  'tiers.acrossHint':
    'Çdo rol zgjidhet nga të gjithë ofruesit tuaj: modeli më i fortë për “I zgjuar”, vlera më e mirë për “I balancuar”, më i liri për “I shpejtë”. Çdo thirrje shkon te ofruesi i vet, me çelësin e vet.',
  'tiers.fallback':
    'Zgjedhja juaj, {model} ({provider}), nuk është e disponueshme tani, prandaj për këtë rol përdoret “Automatik”.',
  'tiers.inUse': 'Në përdorim',
  'tiers.inUseHere': 'Në përdorim',
  'tiers.inUseElsewhere': 'Në përdorim: {model} · {provider}',
  'tiers.auto': 'Automatik',
  'tiers.chooseHere': 'Zgjidhni një model…',
  'tiers.window': '{tokens} token-a kontekst',
  'tiers.count': { one: '{count} model i përshtatshëm', other: '{count} modele të përshtatshme' },
  'tiers.reused':
    'Ky ofrues ka më pak se tre modele të përshtatshme, prandaj një model ka më shumë se një rol.',
  'tiers.updated': 'Lista e {date}',
  'tiers.refresh': 'Rifresko listën',
  'tiers.continue': 'Filloni bisedën',
  'unavail.message': 'Modeli {model} ({tier}) nuk është i disponueshëm me këtë çelës.',
  'unavail.noBalance': '{model} ({tier}): balanca e llogarisë {provider} ka mbaruar.',
  'unavail.refused': '{model} ({tier}): {provider} nuk e pranoi çelësin.',
  'unavail.action': 'Zgjidhni një model tjetër',
  'reason.newest': '{family} më i ri',
  'reason.newestPreview': '{family} më i ri, version paraprak',
  'reason.cheapest': 'më i liri nga ata që përdorin mjete',
  'reason.priciest': 'më i shtrenjti, pra ndoshta më i aftë',
  'reason.middle': 'me çmim mes dy të tjerëve',
  'reason.nearest': 'më i afërti nga ata që mbetën',
  'reason.reused': 'i njëjti me „{tier}”',
  'reason.only': 'modeli i vetëm i përshtatshëm',
  'reason.override': 'zgjedhja juaj',
  'reason.across': '{reason}, më i miri nga ofruesit tuaj për këtë rol',
  'chat.emptyTitle': 'Si mund t’ju ndihmoj?',
  'chat.emptyLead':
    'Pyesni në çdo gjuhë. Për përgjigje të sakta, si shuma, data ose rregullimi i një liste, mund të ekzekutoj një program të vogël.',
  'chat.try1': 'Sa ditë kanë mbetur deri në fund të vitit?',
  'chat.try2': 'Rendite këtë listë dhe hiq përsëritjet: dardhë, mollë, fik, mollë, kivi, dardhë',
  'chat.try3': 'Më ndihmo të shkruaj një refuzim të sjellshëm për një ftesë',
  'chat.settings': 'Cilësimet',
  'chat.provider': 'Ofruesi',
  'chat.auto': 'Automatik',
  'chat.autoAcross': 'Automatik nga të gjithë ofruesit',
  'chat.autoAcrossShort': 'Automatik · të gjithë',
  'chat.allModels': 'Të gjitha modelet…',
  'files.add': 'Shto skedarë',
  'files.downloadAll': 'Shkarko të gjitha (.zip)',
  'files.clear': 'Fshi të gjithë skedarët',
  'files.clearConfirm': 'Të fshihen të gjithë skedarët nga kjo pajisje? Kjo nuk mund të zhbëhet.',
  'files.note':
    'Skedarët mbeten në këtë shfletues. Asistenti mund t’i lexojë dhe të shkruajë të rinj.',
  'files.tooLarge': '{name} është më i madh se {mb} MB, prandaj nuk u shtua.',
  'files.tooManyPixels': '{name} ka më shumë se {mp} megapiksel, prandaj nuk u shtua.',
  'files.originalNotKept':
    '{name} është më i madh se {mb} MB, prandaj në këtë pajisje u ruajt vetëm teksti i tij - origjinali nuk u ruajt.',
  'files.quota': 'Ky shfletues nuk ka më vend për {name}. Fshini disa skedarë dhe provoni përsëri.',
  'files.failed': '{name} nuk mund të ruhej.',
  'files.zipTooLarge':
    'Skedarët janë së bashku më shumë se {mb} MB: është tepër për një arkiv të vetëm në këtë shfletues. Shkarkojini një nga një.',
  'files.zipFailed': 'Arkivi nuk mund të krijohej.',
  'pdf.scanSeen': 'Skanim · faqe që sheh asistenti: {shown} nga {total}',
  'pdf.scanNoImages': 'Skanim · ky model bisede nuk lexon figura, ndaj asistenti nuk e sheh',
  'pdf.mixedSeen': 'Faqe të skanuara që asistenti i sheh si figura: {shown} nga {pages}',
  'pdf.mixedNoImages': 'Faqe të skanuara që ky model bisede nuk mund t’i lexojë: {pages}',
  'pdf.scanReading': 'Po lexohet skanimi {name}: faqja {page} nga {total}',
  'pdf.scanStop': 'Ndalo',
  'pdf.scanUnreadable':
    'Ky PDF është skanim dhe asnjë nga faqet e tij nuk mund të lexohej si figurë.',
  'pdf.scanProtected':
    'Ky PDF është i mbrojtur me fjalëkalim ose i kufizuar, prandaj faqet e tij të skanuara nuk mund të lexohen këtu. Një kopje e ruajtur pa mbrojtje (për shembull, e printuar në PDF) mund të lexohet.',
  'pdf.scanStopped': 'U ndal: asgjë nga {name} nuk u bashkëngjit.',
  'pdf.failed':
    'Ky PDF nuk mund të lexohej. Mund të jetë i dëmtuar, i mbrojtur me fjalëkalim ose tepër i madh.',
  'att.noImages':
    'Modeli i bisedës nuk mund të lexojë figura. Zgjidhni një model tjetër te Cilësimet ose përshkruajeni figurën me fjalë.',
  'att.noFiles':
    'Modeli i bisedës nuk mund ta lexojë këtë lloj skedari. Ngjitni tekstin e tij në vend të kësaj.',
  'img.title': 'Figura',
  'img.lead':
    'Asistenti mund të krijojë figura me një model figurash të një ofruesi të lidhur. Çdo figurë paguhet me çelësin tuaj.',
  'img.off': 'Fikur',
  'img.model': 'Modeli i figurave',
  'img.auto': 'Automatik: {model}',
  'img.none':
    'Asnjë nga ofruesit e lidhur nuk mund të krijojë figura këtu. Google AI, OpenAI dhe OpenRouter munden.',
  'img.noModel': 'Ky çelës i {provider} nuk ka asnjë model figurash.',
  'img.pictures': 'Kur kërkoj një figurë',
  'img.picturesAsk': 'Më pyet',
  'img.picturesGenerate': 'Gjenero gjithmonë',
  'img.picturesDraw': 'Vizato gjithmonë',
  'img.picturesNote':
    '«Më pyet»: një herë për bisedë, asistenti pyet nëse të gjenerojë një figurë (përdor kuotën e figurave të këtij çelësi) apo ta vizatojë si SVG.',
  'img.references':
    'Për një figurë me ju ose me diçka që tregoni (një foto e bashkëngjitur, një figurë nga skedarët tuaj), asistenti e dërgon atë figurë te {provider} bashkë me përshkrimin, që rezultati t’i ngjajë.',
  'img.noReferences':
    'Ky model figurash punon vetëm me fjalë: nuk mund të përdorë një foto të bashkëngjitur, ndaj një figurë me ju nuk do t’ju ngjajë.',
  'img.refused': 'Figura nuk u krijua. {reason}',
  'search.title': 'Kërkim në ueb',
  'search.lead':
    'Asistenti mund të kërkojë në ueb kur një pyetje ka nevojë për fakte të përditësuara. Rezultatet shfaqen nën hapin e tij dhe përgjigjja i citon; një rezultat hapet në një skedë të re. Vetë aplikacioni nuk shkarkon asnjë faqe.',
  'search.on': 'Kërko në ueb',
  'search.model': 'Modeli që kërkon',
  'search.noModel': 'Ky çelës {provider} nuk ka asnjë model që mund të kërkojë.',
  'search.sends':
    'Një kërkim i dërgon {provider} vetëm pyetjen që shkruan asistenti - kurrë bisedën apo skedarët tuaj - me çelësin tuaj {provider}.',
  'search.costGoogle':
    'Çdo kërkim është një thirrje e shkurtër te Gemini me Google Search. Niveli falas i Google lejon rreth 20 kërkime në ditë për model dhe çelës; disa modele, dhe llogaritë më të reja, nuk kanë kërkime falas.',
  'search.costAnthropic':
    'Anthropic faturon 10 USD për 1.000 kërkime. Një administrator i llogarisë mund ta çaktivizojë kërkimin në ueb.',
  'search.costOpenai':
    'OpenAI faturon 10 USD për 1.000 kërkime me një model arsyetimi, 25 USD pa të.',
  'search.costOpenrouter':
    'OpenRouter e zbret çdo kërkim nga kreditet tuaja (rreth 0,007 USD me kërkimin Exa), edhe me një model falas.',
  'search.costKimi': 'Moonshot AI faturon 0,005 USD për kërkim.',
  'search.costQwen':
    'Model Studio faturon çdo kërkim: 10 USD për 1.000 në Singapor, rreth 0,57 USD për 1.000 në Pekin.',
  'search.tokens':
    'Tokenët e modelit të kërkimit shtohen; ata llogariten në konsumin e përgjigjes, tarifat për kërkim jo.',
  'search.failed': 'Kërkimi në ueb nuk u krye ({model}). {reason} Përgjigjja vazhdoi pa të.',
  'search.quota':
    'Kuota e kërkimit e këtij modeli me këtë çelës është shteruar për momentin ({status}), ose plani i çelësit nuk ka.',
  'search.notOffered':
    'Ky model nuk është i disponueshëm për këtë çelës ({status}): zgjidhni një model tjetër për kërkimin.',
  'search.disabled':
    'Kërkimi në ueb është i çaktivizuar për këtë llogari; administratori i saj mund ta aktivizojë.',
  'search.action': 'Cilësimet e kërkimit në ueb',
  'voice.title': 'Zëri',
  'voice.lead': 'Flisni në vend që të shkruani dhe dëgjoni përgjigjet.',
  'voice.stt': 'Nga zëri në tekst',
  'voice.sttNone':
    'Asnjë nga ofruesit tuaj nuk e kthen këtu zërin në tekst (Google, OpenAI dhe OpenRouter po).',
  'voice.sttModel': 'Modeli zë në tekst',
  'voice.sttSends':
    'Një regjistrim shkon te {provider} me çelësin tuaj, vetëm kur përdorni mikrofonin. Nuk ruhet në këtë pajisje, përveç nëse e dërgoni si mesazh zanor.',
  'voice.sttCostOpenai':
    'OpenAI faturon sipas minutës së audios: rreth $0.003 (gpt-4o-mini-transcribe) deri në $0.006 (gpt-4o-transcribe, whisper-1).',
  'voice.sttCostGoogle':
    'Google e faturon audion si tokena hyrjeje të modelit (rreth 25 në sekondë); një çelës falas ka kufi ditor.',
  'voice.sttCostOpenrouter':
    'Në këtë pajisje regjistrimi kthehet në skedar WAV; OpenRouter ia kalon ofruesit të modelit të zgjedhur, të cilit i kërkohet të shkruajë vetëm atë që u tha. Faturohet si hyrje audio e atij modeli, me çmimet që OpenRouter jep për të.',
  'voice.dictation': 'Diktim: mikrofoni në kutinë e mesazhit',
  'voice.engine': 'E njeh',
  'voice.engineProvider': '{provider}, me çelësin tuaj',
  'voice.engineBrowser': 'Shërbimi i zërit i vetë shfletuesit',
  'voice.engineBrowserNote':
    'Me shërbimin e shfletuesit zëri juaj shkon te prodhuesi i shfletuesit – Google në Chrome, Apple në Safari – jo te një ofrues që keni lidhur.',
  'voice.messages': 'Mesazhe zanore',
  'voice.messagesNote':
    '{provider} e kthen mesazhin zanor në tekst para se asistenti ta lexojë; regjistrimi ruhet me skedarët tuaj.',
  'voice.readTitle': 'Lexim me zë',
  'voice.read': 'Një buton Dëgjo te çdo përgjigje',
  'voice.readBy': 'E lexon',
  'voice.readDevice': 'Zërat e kësaj pajisjeje (falas)',
  'voice.readDeviceNote':
    'Shumica e zërave të shfletuesit janë në këtë pajisje dhe punojnë pa rrjet; një zë në linjë (i shënuar) ia dërgon tekstin prodhuesit të shfletuesit.',
  'voice.online': 'në linjë',
  'voice.readProvider': 'Një zë i {provider}',
  'voice.readSends':
    'Teksti i përgjigjes shkon te {provider} me çelësin tuaj sa herë që shtypni Dëgjo.',
  'voice.ttsModel': 'Modeli tekst në zë',
  'voice.ttsCostOpenai':
    'OpenAI faturon tekstin e lexuar: rreth $0.015 në minutë (gpt-4o-mini-tts), $15 për milion karaktere (tts-1).',
  'voice.ttsCostGoogle':
    'Google e faturon zërin si tokena dalje të modelit; një çelës falas ka kufi ditor.',
  'voice.voice': 'Zëri',
  'voice.voiceDefault': 'zëri i parazgjedhur i shfletuesit',
  'voice.noDeviceVoice':
    'Ky shfletues nuk ka zë për këtë gjuhë: përgjigjet lexohen me zërin e tij të parazgjedhur.',
  'voice.cannotRead':
    'Ky shfletues nuk lexon dot me zë. Zgjidhni zërin e një ofruesi ose një shfletues tjetër.',
  'voice.failed': 'Zëri në tekst nuk funksionoi: {reason}',
  'voice.readFailed': 'Leximi me zë nuk funksionoi: {reason}',
  'voice.notTranscript':
    'Modeli nuk u përgjigj me transkriptimin e asaj që u tha: zgjidhni një model tjetër zë-në-tekst te Cilësimet → Zëri.',
  'voice.unreadable': 'Ky shfletues nuk arriti ta lexojë regjistrimin.',
  'voice.tooLong': 'Regjistrimi është më i gjatë se 5 minuta.',
  'set.title': 'Cilësimet',
  'set.back': 'Kthehu te biseda',
  'set.closeConfirm': 'Të mbyllet pa u ruajtur? Ajo që shkruat në formular do të humbasë.',
  'set.language': 'Gjuha',
  'set.languageAuto': 'Automatik: {language}',
  'set.providers': 'Ofruesit',
  'set.operator': 'Përgjigjet në bisedë',
  'set.useForChat': 'Përdore në bisedë',
  'set.connected': 'I lidhur',
  'set.connect': 'Lidh',
  'set.recheck': 'Kontrollo çelësin',
  'set.keyOk': 'Çelësi funksionon.',
  'set.remove': 'Hiq çelësin',
  'set.removeConfirm': 'Të hiqet çelësi për {provider} nga kjo pajisje?',
  'set.models': 'Modelet',
  'set.data': 'Të dhënat tuaja',
  'set.dataText':
    'Çelësat, bisedat dhe cilësimet mbeten në këtë shfletues. Mesazhet tuaja shkojnë vetëm te ofruesit, modelet e të cilëve përgjigjen në bisedë, secili me çelësin e vet.',
  'set.dataFiles':
    'Skedarët që shtoni dhe ata që shkruan asistenti ruhen gjithashtu në këtë shfletues dhe fshihen bashkë me gjithçka tjetër.',
  'set.deleteAll': 'Fshini gjithçka në këtë pajisje',
  'set.deleteAllText':
    'Heq nga ky shfletues çelësat, bisedat, listat e modeleve dhe cilësimet tuaja, si dhe kopjen jashtë linje të aplikacionit. Ofruesit nuk ruajnë asgjë prej tyre.',
  'set.deleteAllConfirm':
    'Të fshihen çelësat, bisedat, listat e modeleve dhe cilësimet tuaja nga kjo pajisje? Kjo nuk mund të zhbëhet.',
  'legal.note': 'Falas dhe me burim të hapur, ofrohet siç është, pa garanci.',
  'legal.terms': 'Kushtet e përdorimit',
  'legal.support': 'Mbështet projektin',
  'set.deleteAllGo': 'Fshi gjithçka',
  'bk.backUpFirst': 'Bëni fillimisht një kopje',
  'bk.title': 'Kopje rezervë',
  'bk.lead':
    'Një skedar i vetëm me bisedat, cilësimet, modelet e zgjedhura, aftësitë dhe serverët tuaj MCP – dhe, nëse doni, me skedarët dhe çelësat tuaj. Ruajeni jashtë këtij shfletuesi: te Skedarët, në një re ose në një kompjuter.',
  'bk.ios':
    'Në iPhone dhe iPad, çdo kopje e aplikacionit në ekranin bazë ka çelësat, bisedat dhe skedarët e vet: një kopje e shtuar sërish nis bosh, dhe heqja e një kopjeje fshin gjithçka që ajo mban. Për të kaluar në një kopje të re, bëni një kopje rezervë te e vjetra dhe rikthejeni te e reja.',
  'bk.last': 'Kopja rezervë e fundit: {date}',
  'bk.never': 'Kopja rezervë e fundit: asnjëherë',
  'bk.backUp': 'Bëni kopje rezervë',
  'bk.restore': 'Riktheni nga një kopje rezervë',
  'bk.start': 'Po vini nga një kopje tjetër e aplikacionit? Riktheni këtu kopjen e saj rezervë.',
  'bk.includeFiles': 'Përfshini skedarët',
  'bk.filesCount': 'Skedarë: {count}, {size}',
  'bk.passphraseTitle': 'Çelësat (opsionale)',
  'bk.passphrase': 'Frazëkalimi',
  'bk.passphraseAgain': 'Frazëkalimi sërish',
  'bk.passphraseHint':
    'Të paktën {min} shenja. Disa fjalë pa lidhje me njëra-tjetrën mbahen mend lehtë dhe gjenden vështirë.',
  'bk.strength.weak': 'Fortësia: e dobët',
  'bk.strength.fair': 'Fortësia: mesatare',
  'bk.strength.strong': 'Fortësia: e fortë',
  'bk.noKeys': 'Pa frazëkalim, çelësat nuk janë në këtë kopje – pas rikthimit do t’i jepni sërish.',
  'bk.withKeys':
    'Çelësat tuaj dhe vlerat e kokave MCP hyjnë në kopje, të fshehtëzuara me këtë frazëkalim. Pa të askush nuk mund t’i lexojë, as ky aplikacion. Ruajeni frazëkalimin veç skedarit.',
  'bk.oauthNote':
    'Hyrjet në serverët MCP nuk janë kurrë në një kopje rezervë: pas rikthimit, hyni sërish.',
  'bk.download': 'Shkarkoni kopjen rezervë',
  'bk.saved': 'U ruajt si {name}. Ruajeni jashtë këtij shfletuesi.',
  'bk.err.short': 'Frazëkalimi ka më pak se {min} shenja.',
  'bk.err.mismatch': 'Dy frazëkalimet nuk janë njësoj.',
  'bk.err.files':
    'Skedarët tuaj kalojnë gjithsej {mb} MB: shumë për një kopje. Hiqni shenjën te “Përfshini skedarët” ose fshini fillimisht disa skedarë.',
  'bk.err.failed': 'Kopja rezervë nuk u bë dot. Nuk u ruajt asgjë.',
  'bk.restoreLead':
    'Zgjidhni një skedar kopjeje rezervë të bërë nga ky aplikacion. Nuk shkruhet asgjë para se të shihni çfarë ka brenda.',
  'bk.choose': 'Zgjidhni skedarin e kopjes',
  'bk.made': 'Bërë më {date}.',
  'bk.part.chats': 'Biseda: {count}',
  'bk.part.settings': 'Cilësimet (tuajat zëvendësohen)',
  'bk.part.models': 'Modele të zgjedhura: {count}',
  'bk.part.skills': 'Aftësi: {count}',
  'bk.part.mcp': 'Serverë MCP: {count}',
  'bk.part.memory': 'Shënime: {count}',
  'bk.part.lessons': 'Mësime: {count}',
  'bk.part.bad': 'Kjo pjesë nuk i kaloi kontrollet dhe lihet jashtë.',
  'bk.replaceSkills': 'Zëvendësoni aftësitë e mia me të njëjtin emër: {names}',
  'bk.merge':
    'Bisedat dhe skedarët shtohen pranë tuajave dhe asgjë e juaja nuk mbishkruhet. Një bisedë që është në të dyja mbetet në versionin më të ri.',
  'bk.keysInside': 'Çelësat janë në këtë kopje, të mbrojtur me frazëkalim.',
  'bk.keysOutside': 'Çelësat nuk janë në këtë kopje – do t’i jepni sërish.',
  'bk.keysPassphrase': 'Frazëkalimi i kopjes',
  'bk.restoreNow': 'Riktheni',
  'bk.restoreNoKeys': 'Riktheni pa çelësat',
  'bk.err.notBackup': 'Ky skedar nuk është kopje rezervë e këtij aplikacioni.',
  'bk.err.damaged':
    'Kjo kopje është e dëmtuar ose është ndryshuar, prandaj nuk lexohet dot. Nuk u rikthye asgjë.',
  'bk.err.tooLarge':
    'Ky skedar është më i madh se sa mund të jetë një kopje rezervë e këtij aplikacioni.',
  'bk.err.newer':
    'Kjo kopje është bërë nga një version më i ri i aplikacionit. Ringarkoni aplikacionin që të përditësohet dhe provoni sërish.',
  'bk.err.needPassphrase': 'Jepni frazëkalimin e kopjes, ose riktheni pa çelësat.',
  'bk.err.passphrase': 'Ky frazëkalim nuk i hap çelësat e kësaj kopjeje. Nuk u rikthye asgjë.',
  'bk.err.write':
    'kjo pjesë nuk u shkrua dot (mos është plot hapësira?) dhe nuk u mbajt asgjë prej saj.',
  'bk.done': 'U rikthye. Rinisni aplikacionin që të shihni gjithçka.',
  'bk.res.chats':
    'Biseda: të shtuara {added}, të përditësuara {updated}, të lëna siç ishin {kept}.',
  'bk.res.files':
    'Skedarë: të shtuar {added} (prej tyre {renamed} pranë një skedari me të njëjtin emër), ishin tashmë {same}.',
  'bk.res.skills':
    'Aftësi: të shtuara {added}, të zëvendësuara {replaced}, tuajat të mbajtura {kept}.',
  'bk.res.mcp': 'Serverë MCP: të shtuar {added}, ishin tashmë {kept}.',
  'bk.res.mcpAllow':
    'Serverët MCP të rikthyer sjellin sërish «Lejo gjithmonë» për disa nga mjetet e tyre ({count}). Kontrollojini te Cilësimet, Serverët MCP.',
  'bk.res.memory': 'Shënime: {added} të shtuara, {kept} ishin tashmë këtu.',
  'bk.res.memoryFull': 'Shënimet janë plot: {count} u lanë jashtë.',
  'bk.res.lessons': 'Mësime: {added} të shtuara, {kept} ishin tashmë këtu.',
  'bk.res.lessonsFull': 'Mësimet janë plot: {count} u lanë jashtë.',
  'bk.res.models': 'Modelet e zgjedhura: u rikthyen.',
  'bk.res.settings': 'Cilësimet: u rikthyen.',
  'bk.res.keys': 'Çelësa: të rikthyer {added}, të mbajtur {kept} (kjo pajisje ka të vetët).',
  'bk.res.noKeys': 'Nuk u rikthye asnjë çelës: jepini sërish te Cilësimet, Ofruesit.',
  'bk.res.signIn': 'Serverë MCP me hyrje: hyni sërish te Cilësimet, Serverët MCP.',
  'bk.res.noHeaders':
    'Serverët MCP, vlerat e kokave të të cilëve nuk ishin në kopje, nuk lidhen dot: hiqini dhe shtojini sërish me vlerat.',
  'bk.restart': 'Rinisni aplikacionin',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplikacioni dhe të dhënat',
  'common.cancel': 'Anulo',
  'device.title': 'Modele në këtë pajisje',
  'device.lead':
    'Bisedoni me një model që punon në këtë shfletues, në çipin grafik të pajisjes (WebGPU): shkarkojeni një herë nga Hugging Face dhe GitHub dhe punon edhe pa lidhje. Më i vogël dhe më i ngadaltë se modelet në re, me kujtesë të shkurtër të bisedës. Vetëm bisedë - pa figura, kërkim në ueb apo zë përmes tij.',
  'device.checking': 'Po kontrollojmë çfarë mund të ekzekutojë kjo pajisje…',
  'device.noWebgpu':
    'Ky shfletues nuk mund të ekzekutojë një model në këtë pajisje: nuk ka WebGPU. E kanë versionet e reja të Chrome dhe Edge, si dhe Safari 26. Nuk u shkarkua asgjë.',
  'device.noAdapter':
    'Ky shfletues ka WebGPU, por asnjë çip grafik që mund ta përdorë për një model (mund të jetë i fikur ose çipi nuk mbështetet). Nuk u shkarkua asgjë.',
  'device.memoryUnknown':
    'Ky shfletues nuk tregon sa memorie ka pajisja, prandaj ofrohen vetëm modelet që kanë nevojë për jo më shumë se {limit} memorie grafike.',
  'device.size': 'Shkarkim {size} · kërkon {memory} memorie grafike',
  'device.bits': 'version {bits}-bit',
  'device.window1k': 'kujtesë e shkurtër: 1024 tokenë',
  'device.math32': 'versioni për çipa grafikë pa numra 16-bit',
  'device.noF16':
    'Jo në këtë pajisje: çipi i saj grafik nuk ka numrat 16-bit që i duhen këtij versioni.',
  'device.tooBig': 'Shumë i madh për memorien e kësaj pajisjeje.',
  'device.unknownRow':
    'Nuk ofrohet këtu: shfletuesi nuk tregon nëse pajisja ka memorie të mjaftueshme për të.',
  'device.showAll': 'Shfaq të gjitha modelet',
  'device.download': 'Shkarko',
  'device.resume': 'Vazhdo shkarkimin',
  'device.downloaded': 'Në pajisje',
  'device.partial': 'Shkarkuar pjesërisht',
  'device.progress': 'Po shkarkohet dhe nis: {percent}%',
  'device.stop': 'Ndalo shkarkimin',
  'device.stopped':
    'U ndal. Çfarë u shkarkua mbetet në pajisje: vazhdimi merr vetëm pjesën tjetër.',
  'device.failed': 'Modeli nuk mund të nisej në këtë pajisje.',
  'device.failedNetwork':
    'Shkarkimi u ndërpre (lidhja ose serveri). Çfarë u shkarkua ruhet: vazhdimi merr vetëm pjesën tjetër.',
  'device.failedGpu':
    'Çipi grafik i kësaj pajisjeje nuk e ekzekutoi dot modelin (pak memorie, ose nuk mbështetet). Provoni një më të vogël.',
  'device.ready': '{model} është gati: përgjigjet në këtë pajisje.',
  'device.kept': 'Ky shfletues e mban modelin derisa ta fshini.',
  'device.mayEvict':
    'Shfletuesi nuk premtoi ta mbajë: kur pajisjes i mbaron hapësira, mund ta fshijë modelin - atëherë shkarkojeni sërish këtu.',
  'device.continue': 'Vazhdo',
  'device.delete': 'Fshi modelin',
  'device.deleteConfirm':
    'Të fshihet {model} nga kjo pajisje? Shkarkimi sërish i merr të gjitha nga e para.',
  'device.consentTitle': 'Të shkarkohet {model}?',
  'device.consentText':
    'Rreth {size} do të shkarkohen nga {hosts} (skedarët e modelit dhe biblioteka e tij) dhe do të ruhen në këtë pajisje, në këtë shfletues - në një lidhje me kufi të dhënash kushton të dhëna. Pastaj ky model përgjigjet në pajisje: ajo që i shkruani nuk dërgohet askund. Aplikacioni vazhdon të dërgojë atë që keni aktivizuar - modelet e ofruesve të tjerë, serverët tuaj MCP, kërkimin në ueb. Fshijeni modelin këtu kurdo.',
  'device.consentRuntime':
    'Aplikacioni mban gjithashtu në këtë pajisje motorin e tij të bisedës ({size}), që modeli të vazhdojë të punojë pa lidhje edhe pasi aplikacioni përditësohet. Fshihet bashkë me modelin e fundit.',
  'device.consentLicence': 'Duke e shkarkuar, pranoni licencën e modelit:',
  'device.licenceLabel': 'Licenca e tij:',
  'device.nonCommercial': 'Jo për përdorim tregtar: licenca e tij lejon vetëm kërkim dhe vlerësim.',
  'device.commercialLimited':
    'Përdorim tregtar vetëm për organizata me të ardhura vjetore nën 10 milionë dollarë (sipas licencës së tij).',
  'device.licenceOnCard': 'lexojeni në kartën e modelit',
  'device.consentOk': 'Shkarko {size}',
  'device.remove': 'Hiqe, bashkë me modelet',
  'device.removeConfirm':
    'Të hiqet “Bisedë në këtë pajisje” dhe të fshihen të gjitha modelet e shkarkuara në këtë pajisje?',
  'mem.title': 'Kujtesa',
  'mem.lead':
    'Kujtesa e vetë asistentit, e mbajtur në këtë pajisje. Asistenti e shkruan vetë: shënime për atë që do të ndihmojë në një bisedë të mëvonshme – projektet tuaja, vendimet e marra, çfarë preferoni – dhe mësime se si bëhen gjërat këtu. Shënimet shkojnë me çdo kërkesë te modeli që përgjigjet; një mësim vetëm kur asistenti e zgjedh (deri atëherë, emri i tij dhe kur vlen). Çdo ndryshim shfaqet në bisedë me «Zhbëje», dhe këtu mund të korrigjoni ose fshini çdo gjë.',
  'mem.on': 'Mbaj mend nga një bisedë te tjetra',
  'mem.off':
    'Joaktive: asistenti nuk i lexon shënimet dhe mësimet e tij dhe nuk shkruan të reja. Ajo që është ruajtur mbetet derisa ta fshini.',
  'mem.notesTitle': 'Çfarë mban mend asistenti',
  'mem.notesLead':
    'Shënime që ka mbajtur në bisedat tuaja: projektet, vendimet, preferencat tuaja. Shkojnë te modeli me çdo kërkesë.',
  'mem.addOpen': 'Thojini asistentit të mbajë mend diçka',
  'mem.addLabel': 'Çfarë duhet të mbajë mend?',
  'mem.add': 'Shto',
  'mem.addHint':
    'Një shënim i shkurtër, për shembull «Përdor njësitë metrike» ose «Projekti i kopshtit duhet gati në maj». Deri në {max} karaktere.',
  'mem.count': 'Shënime: {count} nga {max}',
  'mem.none':
    'Ende pa shënime. Asistenti shkruan një kur diçka do të ndihmojë në një bisedë të mëvonshme.',
  'mem.byYou': 'Thënë nga ju · {date}',
  'mem.byAssistant': 'Shënuar nga asistenti · {date}',
  'mem.edit': 'Ndrysho',
  'mem.editLabel': 'Shënimi',
  'mem.save': 'Ruaj',
  'mem.lessonsTitle': 'Çfarë ka mësuar',
  'mem.lessonsLead':
    'Mësime që i ka shkruar për vete: si bëhet këtu një lloj detyre, çfarë funksionoi. Modeli sheh emrin e çdo mësimi dhe kur vlen; asistenti e lexon mësimin kur e zgjedh.',
  'mem.lessonsCount': 'Mësime: {count} nga {max}',
  'mem.lessonsNone': 'Ende pa mësime. Asistenti shkruan një kur zbulon si bëhet diçka.',
  'mem.lessonBy': 'Shkruar nga asistenti · {date}',
  'mem.lessonRevised': 'Rishkruar, versioni {revision} · {date}',
  'mem.lessonFrom': 'Burime: {sources}',
  'mem.forgetAll': 'Harro gjithçka',
  'mem.forgetAllConfirm':
    'Të harrohen të gjitha shënimet dhe të gjitha mësimet e asistentit? Kjo nuk mund të zhbëhet.',
  'mem.data':
    'Shënimet dhe mësimet janë pjesë e kopjes rezervë si të dhëna, ashtu si bisedat tuaja: nuk janë nën frazëkalimin. «Fshini gjithçka në këtë pajisje» i fshin edhe ato.',
  'mem.err.empty': 'Shkruani së pari shënimin.',
  'mem.err.long': 'Një shënim mund të ketë deri në {max} karaktere. Ndajeni në më të shkurtër.',
  'mem.err.secret': 'Kjo duket si fjalëkalim ose çelës. Kujtesa nuk i ruan kurrë.',
  'mem.err.card': 'Kjo duket si numër karte. Kujtesa nuk e ruan kurrë.',
  'mem.err.duplicate': 'Kjo mbahet mend tashmë.',
  'mem.err.full': 'Shënimet janë plot. Fshini një për të liruar vend.',
  'mem.err.missing': 'Ky shënim nuk është më në kujtesë.',
  'mem.err.failed': 'Nuk u ruajt dot. Provoni sërish.',
  'mem.err.lessonsFull': 'Mësimet janë plot. Fshini një për të liruar vend.',
  'mem.err.lessonChanged': 'Ky mësim ka ndryshuar që atëherë: nuk u zhbë asgjë.',
  'ks.title': 'Indeksi i kujtesës: skedarët dhe bisedat tuaja',
  'ks.lead':
    'Asistenti mund të gjejë gjëra në skedarët tekst të hapësirës suaj të punës (shënime, Markdown, CSV, JSON, HTML), në tekstin e PDF-ve të bashkëngjitura dhe në bisedat tuaja të mëparshme, pa i thënë ku janë. Indeksi ku kërkon ndodhet vetëm në këtë pajisje dhe nuk kushton asgjë: te modeli që përgjigjet shkon vetëm ajo që gjen kërkimi, si pjesa tjetër e bisedës. Skedarët mbi {max} MB lihen jashtë.',
  'ks.scans':
    'Një PDF i skanuar nuk ka tekst, ndaj nuk është në këtë kërkim: asistenti i lexon faqet e tij si figura në bisedën ku e bashkëngjitët.',
  'ks.on': 'Kërko në skedarët dhe bisedat e mia',
  'ks.off':
    'Joaktive: asistenti nuk mund të kërkojë në skedarët dhe bisedat tuaja, dhe indeksi fshihet nga kjo pajisje. Aktivizojeni që të ndërtohet përsëri.',
  'ks.semTitle': 'Kërkim sipas kuptimit',
  'ks.semLead':
    'Gjen edhe atë që keni parasysh, jo vetëm fjalët që shkruani: “fatura nga hidrauliku” mund të gjejë një shënim për “pagesën për riparimin e tubit”. Duhet një ofrues i lidhur që bën embeddings, ose një model i shkarkuar në këtë pajisje, dhe është i fikur derisa ta ndizni.',
  'ks.semOn': 'Kërkim sipas kuptimit',
  'ks.semNoProvider':
    'Asnjë nga ofruesit e lidhur nuk bën embeddings këtu (Google, OpenAI, OpenRouter dhe Qwen po). Lidhni njërin prej tyre për ta ndezur; kërkimi me fjalë punon si më parë.',
  'ks.semModel': 'Modeli i embeddings',
  'ks.semNoModel': '{provider} nuk liston asnjë model embeddings për këtë çelës.',
  'ks.semNoAuto':
    'Këtu asnjë model i {provider} nuk zgjidhet automatikisht (do të zgjidhej vetëm një me pagesë, i bërë për shumë gjuhë, me vend për një pjesë të gjatë): zgjidhni një për ta ndezur.',
  'ks.semUnread':
    'Modelet embeddings të {provider} nuk mund të lexoheshin tani: nuk dërgohet asgjë derisa të lexohen. Kërkimi me fjalë punon si më parë.',
  'ks.semOffProvider':
    'Kërkimi sipas kuptimit u fik vetë: {provider}, që bënte vektorët, nuk është më i lidhur ose nuk mund t’i bëjë më. Asgjë nuk u dërgua te një ofrues tjetër dhe vektorët u fshinë. Ndizeni përsëri për të zgjedhur kush i bën.',
  'ks.semOffModel':
    'Kërkimi sipas kuptimit u fik vetë: {model} nuk është më në listën e modeleve të {provider}. Asgjë nuk u dërgua te një model tjetër dhe vektorët u fshinë. Ndizeni përsëri për të zgjedhur një model.',
  'ks.semOffUnsaved':
    'Kërkimi sipas kuptimit u fik vetë: nuk ishte ruajtur asnjë ofrues për të bërë vektorët. Asgjë nuk u dërgua te një ofrues tjetër dhe vektorët u fshinë. Ndizeni përsëri për të zgjedhur kush i bën.',
  'ks.semOffDevice':
    'Kërkimi sipas kuptimit u fik vetë: modeli i tij nuk është në këtë pajisje - u fshi, e pastroi shfletuesi ose kjo është një pajisje tjetër (kopja rezervë nuk e mbart). Asgjë nuk iu dërgua ndonjë ofruesi dhe vektorët u fshinë. Shkarkojeni përsëri modelin për ta ndezur.',
  'od.title': 'Në këtë pajisje',
  'od.unsupported': 'Ky shfletues nuk mund të ekzekutojë modele në pajisje.',
  'od.tooBig':
    'Ky model është shumë i madh për këtë pajisje: shfletuesi do ta mbyllte skedën ndërsa punon. Zgjidhni një më të vogël ose një ofrues.',
  'od.downloading': 'Po shkarkohet: {loaded} nga {total}',
  'od.stop': 'Ndalo',
  'od.ready': 'U shkarkua: {size} në këtë pajisje.',
  'od.delete': 'Fshi modelin e shkarkuar',
  'od.stopped': 'U ndal. Skedarët që mbërritën të plotë ruhen: shkarkimi i ri vazhdon prej andej.',
  'od.failed': 'Shkarkimi nuk përfundoi. Nuk ruhet asgjë e dëmtuar - provoni përsëri.',
  'od.consentAsk': 'Të shkarkohet {model} në këtë pajisje?',
  'od.consentWhat':
    '{size} nga Hugging Face (huggingface.co), ruhen në këtë shfletues në këtë pajisje. Punon këtu: regjistrimet tuaja dhe teksti i skedarëve dhe bisedave tuaja nuk dërgohen askund për të. Ajo që prodhon vazhdon si gjithçka që shkruani: një transkriptim në mesazhin tuaj, pjesët që gjen një kërkim te modeli i bisedës. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt.',
  'od.license': 'Licenca: {license}.',
  'od.heavy':
    'Një model i madh për këtë pajisje: në një iPhone, ose në një pajisje me pak memorie, shfletuesi mund ta mbyllë skedën ndërsa punon. Provojeni fillimisht me diçka të shkurtër.',
  'od.download': 'Shkarko ({size})',
  'od.start': 'Shkarko modelin ({size})…',
  'od.semNote':
    'Tekstin e skedarëve dhe bisedave të indeksuara e kthen në vektorë {model} në këtë pajisje: për këtë nuk dërgohet asgjë dhe është falas. Ajo që gjen një kërkim shkon prapë te modeli i bisedës, si me çdo ofrues. Herën e parë zgjat pak.',
  'od.first': 'Shkarkoni fillimisht modelin për ta ndezur.',
  'od.sttModel': 'Modeli në këtë pajisje',
  'od.sttNote':
    'Zërin tuaj e kthen në tekst Whisper në këtë pajisje: regjistrimi nuk dërgohet dhe është falas; teksti shkon pastaj te modeli i bisedës si gjithçka që shkruani. Whisper merr gjuhën e aplikacionit ({language}) dhe nuk dallon tjetër: për të diktuar në një gjuhë tjetër, ndërroni gjuhën e aplikacionit ({where}) ose zgjidhni një ofrues. Whisper base është më i shpejtë; Whisper small gabon më pak (në rusisht rreth gjysma), por është tri herë më i madh në shkarkim dhe në punë.',
  'od.messagesNote':
    'Një mesazh zanor ruhet si skedar i hapësirës suaj të punës dhe transkriptohet në këtë pajisje para se asistenti të planifikojë përgjigjen: regjistrimi mbetet këtu, teksti i tij shkon te modeli i bisedës.',
  'od.sttMissing': 'modeli nuk është në këtë pajisje (shkarkojeni te Cilësimet → Zëri)',
  'od.sttFailed':
    'modeli në këtë pajisje nuk mundi të punojë (ndoshta shfletuesit i mungon memoria)',
  'od.sttTimeout': 'modeli në këtë pajisje zgjati shumë dhe u ndal',
  'od.sttAbsent':
    'Njohja e të folurit është vendosur në këtë pajisje, por {model} nuk është këtu - u fshi, e pastroi shfletuesi ose kjo është një pajisje tjetër. Shkarkojeni më poshtë ose zgjidhni një ofrues: deri atëherë nuk ka njohje të të folurit.',
  'od.offline': 'Punon pa rrjet: modeli dhe mjedisi i tij i ekzekutimit ruhen këtu.',
  'od.mayEvict':
    'Shfletuesi mund ta heqë kur pajisjes i mbaron hapësira - dhe Safari, për një sajt që nuk është shtuar në Ekranin bazë, pas 7 ditësh pa vizitë. Mund të shkarkohet përsëri.',
  'od.noSpace':
    'Nuk ka hapësirë të mjaftueshme: shfletuesi i lë këtij sajti {free} dhe modeli kërkon {size}. Lironi hapësirë ose zgjidhni një ofrues.',
  'od.deleteAskSearch':
    'Të fshihet {model} ({size}) nga kjo pajisje? Kërkimi sipas kuptimit fiket dhe vektorët e tij fshihen. Mund ta shkarkoni përsëri dhe ta ndizni.',
  'od.deleteAskVoice':
    'Të fshihet {model} ({size}) nga kjo pajisje? Njohja e të folurit në këtë pajisje ndalon derisa ta shkarkoni përsëri - asnjë ofrues nuk e merr përsipër.',
  'od.errMissing':
    'Mesazhi zanor nuk u transkriptua dot: modeli nuk është në këtë pajisje (shkarkojeni te Cilësimet → Zëri).',
  'od.errTimeout':
    'Mesazhi zanor nuk u transkriptua dot: modeli në këtë pajisje zgjati shumë dhe u ndal.',
  'od.errFailed':
    'Mesazhi zanor nuk u transkriptua dot: modeli në këtë pajisje nuk mundi të punonte (ndoshta shfletuesit i mungon memoria).',
  'ks.semSends':
    'Kur është ndezur, teksti i skedarëve dhe bisedave të indeksuara dërgohet te {provider} ({model}) me çelësin tuaj, disa pjesë njëherësh, dhe kthehet në vektorë - lista numrash që përfaqësojnë kuptimin. Çdo kërkim dërgon edhe pyetjen e vet. Vektorët mbeten në këtë pajisje; një kopje rezervë nuk i përmban (bëhen përsëri nga teksti). Fikja i fshin.',
  'ks.semSwitchAsk':
    'Të kalohet te {provider} ({model})? Teksti i gjithë indeksit tuaj dërgohet përsëri atje me çelësin tuaj, dhe vektorët e bërë deri tani fshihen.',
  'ks.semSwitch': 'Kalo dhe dërgo përsëri',
  'ks.semCost':
    'Për të dërguar atë që ka tani indeksi: rreth {tokens} tokenë, rreth {cost} me çmimin e listës së ofruesit.',
  'ks.semCostUnknown': 'Për të dërguar atë që ka tani indeksi: rreth {tokens} tokenë.',
  'ks.semProgress': 'Pjesë të indeksit me vektorë: {embedded} nga {chunks}.',
  'ks.semStarting': 'Fillon kur një bisedë është e hapur.',
  'ks.semBuilding': 'Po bëhen vektorët, disa pjesë njëherësh…',
  'ks.semWaiting': 'U arrit kufiri i ofruesit për minutë: provohet sërish pas një minute.',
  'ks.semDone': 'Gati: i gjithë indeksi kërkohet edhe sipas kuptimit.',
  'ks.semPaused':
    'Ndalur: nuk dërgohet asgjë derisa të vazhdoni (ose ta hapni sërish aplikacionin).',
  'ks.semFull':
    'U arrit kufiri prej {max} vektorësh: pjesa tjetër e indeksit kërkohet vetëm me fjalë.',
  'ks.semFailed': 'Ndalur: {reason} Kërkimi me fjalë punon si më parë.',
  'ks.semFail.refused': 'ofruesi e refuzoi çelësin.',
  'ks.semFail.quota': 'u arrit kuota e ofruesit.',
  'ks.semFail.noBalance': 'llogaria nuk ka më gjendje.',
  'ks.semFail.notOffered': 'ky model nuk është i disponueshëm për këtë çelës.',
  'ks.semFail.network': 'ofruesi nuk u përgjigj.',
  'ks.semFail.unusable':
    'modeli dërgoi vektorë që nuk mund të ruhen (me madhësi tjetër nga ajo e kërkuar ose nga ato të ruajtura): zgjidhni një model tjetër embeddings.',
  'ks.semFail.failed': 'përgjigja e ofruesit nuk mund të përdorej.',
  'ks.semFail.deviceMissing': 'modeli nuk është më në këtë pajisje.',
  'ks.semFail.deviceFailed':
    'modeli në këtë pajisje nuk mundi të punonte (ndoshta shfletuesit i mungon memoria).',
  'ks.semQueryFailed': 'Kërkimi i fundit nuk mundi të përdorte kuptimin dhe kërkoi vetëm me fjalë.',
  'ks.semSent': 'Dërguar nga kjo faqe deri tani: {tokens} tokenë.',
  'ks.semSentAbout': 'Dërguar nga kjo faqe deri tani: rreth {tokens} tokenë.',
  'ks.semStop': 'Ndalo',
  'ks.semResume': 'Vazhdo',
  'ks.semRetry': 'Provo sërish',
  'sk.title': 'Aftësitë',
  'sk.lead':
    'Një aftësi është një grup udhëzimesh për një lloj detyre. Asistenti sheh përshkrimin e çdo aftësie dhe lexon pjesën tjetër vetëm kur një detyrë e kërkon.',
  'sk.dataNote':
    'Gjithçka në një aftësi është tekst. Aplikacioni nuk ekzekuton asgjë prej saj: asistenti mund t’i lexojë skedarët e saj dhe ekzekuton kod vetëm në mjedisin e vet të izoluar, pasi t’ju pyesë. Një aftësi që shtoni është përgjegjësia juaj.',
  'sk.builtin': 'Të integruara',
  'sk.yours': 'Aftësitë tuaja',
  'sk.none': 'Nuk keni shtuar ende asnjë aftësi.',
  'sk.add': 'Shto një aftësi',
  'sk.addHint':
    'Një skedar Markdown (.md), ose një arkiv .zip a .skill me një ose më shumë dosje aftësish (secila me një SKILL.md).',
  'sk.use': 'Përdor aftësinë {name}',
  'sk.view': 'Shiko',
  'sk.delete': 'Fshi',
  'sk.deleteConfirm': 'Të fshihet aftësia {name} nga kjo pajisje?',
  'sk.files': 'Skedarë: {count}',
  'sk.skipped': 'Të lënë jashtë (jo tekst): {count}',
  'sk.reviewTitle': 'Shto te aftësitë tuaja',
  'sk.name': 'Emri',
  'sk.description': 'Kur përdoret',
  'sk.save': 'Shto',
  'sk.replace': 'Zëvendëso aftësinë që e keni tashmë me këtë emër',
  'sk.err.type': 'Zgjidhni një skedar .md, .zip ose .skill.',
  'sk.err.archive': 'Ky skedar nuk është arkiv ZIP, ose është i dëmtuar.',
  'sk.err.big':
    'Arkivi është tepër i madh: tepër skedarë, tepër bajte, ose shpaketohet në shumë më tepër se madhësia e tij.',
  'sk.err.entry':
    'Arkivi ka një zë që nuk mund të përdoret: një shteg jashtë arkivit, një lidhje ose të njëjtin emër dy herë.',
  'sk.err.encrypted':
    'Arkivi është i mbrojtur me fjalëkalim. Hiqeni fjalëkalimin dhe provoni sërish.',
  'sk.err.method':
    'Arkivi përdor një ngjeshje që ky aplikacion nuk e lexon dot. Ruajeni si ZIP standard.',
  'sk.err.noSkill': 'Në arkiv nuk u gjet asnjë SKILL.md.',
  'sk.err.frontmatter':
    'SKILL.md duhet të jetë tekst që fillon me një emër dhe një përshkrim midis rreshtave ---.',
  'sk.err.name':
    'Emri përbëhet nga shkronja të vogla latine, shifra dhe viza të vetme, deri në 64 shenja.',
  'sk.err.description': 'Nevojitet një përshkrim, deri në 1024 shenja.',
  'sk.err.size': 'Aftësia është tepër e madhe.',
  'sk.err.builtin': 'Një aftësi e integruar e ka këtë emër. Zgjidhni një tjetër.',
  'sk.err.limit': 'Aplikacioni nuk mban më shumë aftësi. Fshini një më parë.',
  'mcp.title': 'Serverët MCP',
  'mcp.lead':
    'Lidhni serverët tuaj të mjeteve (Model Context Protocol, përmes HTTP). Asistenti mund t’i thërrasë atëherë mjetet e tyre, dhe ajo që dërgon shkon te ai server. Një server që shtoni është përgjegjësia juaj.',
  'mcp.empty': 'Ende nuk ka serverë.',
  'mcp.add': 'Shto një server',
  'mcp.url': 'Adresa',
  'mcp.name': 'Emri (opsional)',
  'mcp.auth': 'Autorizimi',
  'mcp.authNone': 'Asnjë',
  'mcp.authHeaders': 'Kryet',
  'mcp.authOauth': 'Hyni (OAuth)',
  'mcp.headerName': 'Emri i kreut',
  'mcp.headerValue': 'Vlera',
  'mcp.headerAdd': 'Shto një krye',
  'mcp.headersNote':
    'Vlerat shifrohen dhe mbahen në këtë pajisje, si çelësat tuaj. Ato i dërgohen vetëm këtij serveri.',
  'mcp.oauthNote':
    'Do të dërgoheni te faqja e hyrjes së serverit dhe do të ktheheni këtu. Hyrja mbahet e shifruar në këtë pajisje.',
  'mcp.connecting': 'Po lidhet…',
  'mcp.needsAuth': 'Nevojitet hyrja',
  'mcp.notConnected': 'Jo i lidhur',
  'mcp.use': 'Përdor serverin {name}',
  'mcp.reconnect': 'Lidhu sërish',
  'mcp.refresh': 'Rifresko mjetet',
  'mcp.refreshHint':
    'Lexon sërish mjetet, aftësitë dhe aplikacionet e serverit në të njëjtën lidhje: pa hyrje të re, dhe një bisedë që po përgjigjet i mban mjetet e saj derisa të mbarojë. Nëse serveri nuk mund t’i listojë sërish, lidhet nga e para: mjetet e tij zhduken për një çast dhe një thirrje e bërë atëherë mund të dështojë.',
  'mcp.remove': 'Hiq',
  'mcp.removeConfirm': 'Të hiqet {name} nga kjo pajisje, bashkë me kryet dhe hyrjen e tij?',
  'mcp.signIn': 'Hyni',
  'mcp.signOut': 'Dilni',
  'mcp.tools': 'Mjete: {count}',
  'mcp.readOnly': 'vetëm lexim',
  'mcp.toolsNote':
    'Çdo mjet ndjek mënyrën e lejeve të bisedës (tani: {mode}), përveç nëse i jepni një leje të vetën. Thirrjet e aplikacionit të tij ndjekin të njëjtën mënyrë. «Pyet gjithmonë» pyet çdo herë, edhe në Auto, edhe për aplikacionet. I bllokuar: nuk i ofrohet asistentit dhe thirrjet e aplikacionit të tij refuzohen. Një ndryshim vlen nga mesazhi i ardhshëm.',
  'mcp.tool.appOnly': 'vetëm për aplikacionin',
  'mcp.tool.destructive': 'mund të fshijë të dhëna',
  'mcp.tool.hasApp': 'ka një ndërfaqe',
  'mcp.tool.appOff': 'Ndërfaqja e tij nuk shfaqet: aplikacionet janë të fikura për këtë server.',
  'mcp.perm.for': 'Leje për {name}',
  'mcp.perm.mode': 'Sipas mënyrës',
  'mcp.perm.allow': 'Lejo gjithmonë',
  'mcp.perm.ask': 'Pyet gjithmonë',
  'mcp.perm.deny': 'Blloko',
  'mcp.perm.warn':
    'Ky mjet mund të fshijë ose ndryshojë të dhëna në server. Me «Lejo gjithmonë» ekzekutohet pa pyetur, në çdo mënyrë.',
  'mcp.perm.warnConfirm': 'Lejo gjithsesi',
  'mcp.perm.badName':
    'Për emrin e këtij mjeti nuk mund të ruhet leje (shumë i gjatë ose me shenja që nuk mund të ruhen), ndaj ndjek mënyrën.',
  'mcp.perm.full':
    'Ky server ka tashmë {max} leje të vetat. Kthejeni më parë një te «Sipas mënyrës».',
  'mcp.perm.notListed':
    'Serveri nuk e liston më këtë mjet. Rifreskoni mjetet e tij dhe provoni sërish.',
  'mcp.perm.shared':
    'Një mjet tjetër i këtij serveri ka të njëjtin emër për asistentin: për të dyja vlen leja më e rreptë nga dy lejet e tyre.',
  'mcp.perm.kept':
    'Mjete që serveri nuk i liston tani dhe që ruajnë një leje: {count}. «Pyet gjithmonë» dhe «Blloko» e tyre vlejnë sërish nëse i liston; një «Lejo gjithmonë» ikën bashkë me mjetin e vet.',
  'mcp.perm.forget': 'Harroji',
  'mcp.perm.custom': 'I personalizuar',
  'mcp.perm.forGroup': 'Leje për çdo mjet te «{group}»',
  'mcp.perm.forAll': 'Leje për çdo mjet të serverit {name}',
  'mcp.perm.warnMany':
    'Mjete këtu që mund të fshijnë ose ndryshojnë të dhëna në server: {count}. Me «Lejo gjithmonë» ekzekutohen pa pyetur, në çdo mënyrë.',
  'mcp.perm.batchFull':
    'Një server mban më së shumti {max} leje të vetat, dhe kjo do t’i bënte {count}. Asgjë nuk ndryshoi: zgjidhni për një grup më të vogël, ose kthejini më parë disa mjete te «Sipas mënyrës».',
  'mcp.perm.batchNotListed':
    'Serveri nuk i rendit tani disa nga këto mjete. Asgjë nuk ndryshoi: rifreskoni mjetet e tij dhe provoni përsëri.',
  'mcp.perm.batchBadName':
    'Nuk mund të ruhet leje për emrat e disa prej këtyre mjeteve. Asgjë nuk ndryshoi.',
  'mcp.groupsNote':
    'Çdo mjet është vetëm në një grup, të parin që i përshtatet: «Vetëm për aplikacionin», «Ndryshojnë ose fshijnë të dhëna» (me ndërfaqe ose pa), «Ndërvepruese», «Vetëm lexim». Ndaj «Lejo gjithmonë» te «Ndërvepruese» ose «Vetëm lexim» nuk mbulon kurrë një mjet që shkruan. Leja e një grupi vendoset te secili prej mjeteve të tij; një mjet i ndryshuar më vete e bën grupin «I personalizuar», dhe një që serveri shton më vonë nis me «Sipas mënyrës».',
  'mcp.group.all': 'Të gjitha mjetet',
  'mcp.group.app': 'Vetëm për aplikacionin',
  'mcp.group.write': 'Ndryshojnë ose fshijnë të dhëna',
  'mcp.group.interactive': 'Ndërvepruese',
  'mcp.group.read': 'Vetëm lexim',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Mjetet e këtij grupi',
  'mcp.group.shown': 'Përputhen: {shown} nga {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Gjeni një mjet sipas emrit',
  'mcp.filterNote':
    'Filtri vetëm e ngushton listën: leja e një grupi, dhe «Të gjitha mjetet», vendosen ende te çdo mjet i grupit ose i serverit, i shfaqur apo jo.',
  'mcp.now.assistant': 'Tani, për asistentin: {what}',
  'mcp.now.app': 'Tani, për aplikacionin e tij: {what}',
  'mcp.effect.runs': 'ekzekutohet pa pyetur',
  'mcp.effect.asks': 'ju pyet më parë',
  'mcp.effect.blocked': 'i bllokuar',
  'mcp.skills': 'Aftësitë e këtij serveri',
  'mcp.skillsFor': 'Aftësitë e serverit {name}',
  'mcp.skillsNote':
    'Eksperimentale. Aftësitë e serverit i ofrohen asistentit dhe ju pyesim në bisedë para se teksti i ndonjërës t’i arrijë. Aktivizimi lidhet sërish, me protokollin më të ri (2026-07-28) nëse serveri e ka.',
  'mcp.apps': 'Aplikacionet e këtij serveri',
  'mcp.appsFor': 'Aplikacionet e serverit {name}',
  'mcp.appsNote':
    'Ndërfaqja e vetë një mjeti, e shfaqur në bisedë në një kornizë të izoluar në një sajt tjetër (agent-demo-apps.dudko.workers.dev): nuk mund ta lexojë këtë bisedë, çelësat apo skedarët tuaj. Mjetet e tij ndjekin lejen që keni zgjedhur për mjetet: nën Auto ekzekutohen pa pyetur, nën Pyet një ndryshim pret përgjigjen tuaj, nën Vetëm lexim refuzohet. Një leje që i jepni një mjeti në listën më poshtë ka përparësi ndaj mënyrës. Joaktiv si parazgjedhje.',
  'mcp.questionsNote':
    'Gjatë thirrjes së një mjeti, një server mund t’ju kërkojë të plotësoni një formular. Përgjigjja juaj shkon vetëm te ai server: kurrë te asistenti, dhe nuk ruhet.',
  'mcp.err.url':
    'Shkruani një adresë uebi si https://example.com/mcp, pa emër përdoruesi ose fjalëkalim në të.',
  'mcp.err.insecure': 'Mund të përdoren vetëm adresa https:// (http:// punon vetëm për localhost).',
  'mcp.err.duplicate': 'Ky server është tashmë në listë.',
  'mcp.err.header':
    'Çdo kre ka nevojë për një emër dhe një vlerë në një rresht. Disa emra i vendos shfletuesi dhe nuk mund të përdoren.',
  'mcp.err.limit': 'Aplikacioni nuk mban më shumë serverë. Hiqni një më parë.',
  'mcp.err.noAnswer':
    'Nuk ka përgjigje nga serveri. Nuk arrihet, ose nuk lejon kërkesa nga {origin} (cilësimet e tij CORS duhet ta lejojnë këtë adresë).',
  'mcp.err.corsHeaders':
    'Disa kërkesa mbetën pa përgjigje. Serveri, ose serveri i tij i hyrjes, duhet të lejojë {origin} dhe kryet e kërkesave në cilësimet CORS.',
  'mcp.err.elsewhere':
    'Serveri e drejtoi aplikacionin te një adresë tjetër ({host}). Ajo nuk ndiqet.',
  'mcp.err.unauthorized':
    'Serveri e refuzoi kërkesën ({status}). Kontrolloni kryet, ose zgjidhni hyrjen.',
  'mcp.err.status': 'Serveri u përgjigj me një gabim ({status}).',
  'mcp.err.timeout': 'Serveri nuk u përgjigj në kohë.',
  'mcp.err.failed': 'Lidhja nuk u arrit: kjo nuk përgjigjet si server MCP.',
  'mcp.err.notSaved':
    'Shfletuesi nuk e ruajti këtë: hapësira e tij për këtë sajt është plot ose nuk është e disponueshme. Asgjë nuk ndryshoi.',
  'mcp.err.oauth': 'Hyrja nuk u përfundua. Provoni sërish.',
  'pwa.install': 'Instaloni aplikacionin',
  'pwa.installShort': 'Instalo',
  'pwa.iosHint': 'Për ta instaluar, prekni Ndaj dhe pastaj „Shto në ekranin bazë”.',
  'pwa.installed': 'Aplikacioni është instaluar në këtë pajisje.',
  'pwa.updateReady': 'Një version i ri i aplikacionit është gati.',
  'pwa.reload': 'Ringarko',
  'tabs.wiped':
    'Gjithçka në këtë pajisje u fshi në një skedë tjetër të aplikacionit, prandaj kjo skedë filloi nga e para.',
  'tabs.restored':
    'Në një skedë tjetër të aplikacionit u rikthye një kopje rezervë, prandaj kjo skedë filloi nga e para me të.',
  'app.crashed': 'Diçka shkoi keq në këtë ekran.',
  'app.resetChat': 'Rivendosni këtë bisedë',
  'pwa.offline':
    'Jeni jashtë linje. Aplikacioni hapet edhe pa rrjet, por përgjigjet kërkojnë lidhje me ofruesin.',
  'awr.status.idle': 'Në pritje',
  'awr.status.initializing': 'Po përgatitet…',
  'awr.status.ready': 'Gati',
  'awr.status.running': 'Po punoj…',
  'awr.status.error': 'Nisja dështoi',
  'awr.history': 'Bisedat',
  'awr.newChat': 'Bisedë e re',
  'awr.totalUsage': 'Token-at e përdorur në këtë bisedë, sipas llojit',
  'awr.showHistory': 'Shfaq bisedat',
  'awr.close': 'Mbyll',
  'awr.steps': { one: '{count} hap', other: '{count} hapa' },
  'awr.toolCalls': { one: '{count} thirrje mjeti', other: '{count} thirrje mjetesh' },
  'awr.answerThoughts': 'Mendime për përgjigjen',
  'awr.answerStopped': 'U ndal.',
  'awr.stepThoughts': 'Mendime',
  'awr.usageTitle': 'Token-at e përdorur për këtë përgjigje, sipas llojit',
  'awr.planned': 'Plani',
  'awr.replanned': 'Plani u ndryshua: {reason}',
  'awr.placeholder': 'Shkruajini asistentit…  ( / për komandat )',
  'awr.placeholderBusy': 'Thoni diçka asistentit ndërsa punon…',
  'awr.message': 'Mesazh',
  'awr.commands': 'Komandat',
  'awr.commandsTitle': 'Komandat ( / )',
  'awr.send': 'Dërgo',
  'awr.steer': 'Dërgoja asistentit',
  'awr.stop': 'Ndalo',
  'awr.dismiss': 'Mbyll',
  'awr.elicitTitle': 'Një pyetje nga një server MCP',
  'awr.elicitLead': 'Serveri MCP “{server}” kërkon përgjigjen tuaj',
  'awr.elicitDuring': 'gjatë',
  'awr.elicitFrom': 'Nga serveri “{server}”',
  'awr.elicitRequired': 'e detyrueshme',
  'awr.elicitChoose': 'Zgjidhni…',
  'awr.elicitSubmit': 'Dërgo',
  'awr.elicitDecline': 'Refuzo',
  'awr.elicitErr.required': '{field} është i detyrueshëm.',
  'awr.elicitErr.tooShort': '{field} duhet të ketë të paktën {limit} karaktere.',
  'awr.elicitErr.tooLong': '{field} mund të ketë më së shumti {limit} karaktere.',
  'awr.elicitErr.email': '{field} duhet të jetë një adresë email-i.',
  'awr.elicitErr.uri': '{field} duhet të jetë një adresë e plotë, si https://example.com.',
  'awr.elicitErr.date': '{field} duhet të jetë një datë.',
  'awr.elicitErr.dateTime': '{field} duhet të jetë një datë dhe një orë.',
  'awr.elicitErr.notNumber': '{field} duhet të jetë një numër.',
  'awr.elicitErr.notInteger': '{field} duhet të jetë një numër i plotë.',
  'awr.elicitErr.belowMinimum': '{field} duhet të jetë {limit} ose më shumë.',
  'awr.elicitErr.aboveMaximum': '{field} duhet të jetë {limit} ose më pak.',
  'awr.elicitErr.notAnOption': '{field} duhet të jetë një nga opsionet.',
  'awr.elicitErr.tooFew': '{field}: zgjidhni të paktën {limit}.',
  'awr.elicitErr.tooMany': '{field}: zgjidhni më së shumti {limit}.',
  'awr.elicitFix': 'Fusha për t’u korrigjuar: {count}',
  'awr.elicitExpiresIn': 'Anulohet automatikisht pas {time}',
  'awr.elicitExpires': 'Anulohet automatikisht nëse nuk përgjigjet askush',
  'awr.elicitAutomatic':
    'Një pyetje e serverit MCP “{server}” mori përgjigje automatike dhe thirrja e mjetit të tij nuk përfundoi: {reason}.',
  'awr.elicitReason.timeout': 'askush nuk u përgjigj në kohë',
  'awr.elicitReason.stopped': 'ekzekutimi u ndal',
  'awr.elicitReason.caps': 'ishin bërë tashmë shumë pyetje',
  'awr.elicitReason.cannotShow': 'pyetja nuk mund të shfaqet këtu',
  'awr.elicitReason.subagent': 'një ndihmësi nuk i lejohet t’ju pyesë',
  'awr.elicitReason.invalidAnswer': 'përgjigjja nuk i përshtatej formularit dhe nuk u dërgua',
  'awr.skillLead': 'Serveri “{server}” ofron aftësinë “{skill}”',
  'awr.skillSize': 'SKILL.md {size}',
  'awr.skillSizeFiles': 'SKILL.md {size} · skedarë të tjerë: {count}',
  'awr.skillByUri': 'Nuk është në listën e serverit: asistenti e kërkoi me adresën e saj.',
  'awr.skillNested': 'Ndodhet brenda aftësisë “{enclosing}”: lejimi i asaj nuk e lejoi këtë.',
  'awr.skillPreview': 'Shfaq çfarë do të lexonte asistenti',
  'awr.skillFiles': 'Skedarët e saj lexohen si tekst dhe nuk ekzekutohen kurrë: {paths}',
  'awr.skillFilesMore':
    'Skedarët e saj lexohen si tekst dhe nuk ekzekutohen kurrë: {paths} dhe {count} të tjerë',
  'awr.skillNote':
    'Udhëzime të shkruara nga serveri “{server}”, jo nga ju. I arrijnë asistentit vetëm nëse e lejoni, dhe do t’ju pyesim sërish nëse serveri i ndryshon. Nuk mund të ndryshojnë rregullat ose lejet e asistentit.',
  'awr.skillAlways': 'Gjithmonë për këtë server',
  'awr.skillDeclined': 'personi e refuzoi aftësinë',
  'awr.appFrom': 'Aplikacion nga serveri “{server}”',
  'awr.appSandboxed': 'i izoluar',
  'awr.appSandboxedOrigin': 'i izoluar në origjinën e vet',
  'awr.appSandboxOrigin':
    'Punon në origjinën e vet, {origin}: hapësira e ruajtjes është e veta, kurrë e kësaj faqeje.',
  'awr.appSandboxFallback':
    'Nuk është në një origjinë të vetën ({reason}), ndaj nuk mund të punojë në këtë aplikacion.',
  'awr.appReason.config': 'adresa e mjedisit të izoluar nuk mund të përdoret',
  'awr.appReason.origins': 'deklaron shumë origjina',
  'awr.appReason.noAnswer': 'faqja e mjedisit të izoluar nuk u përgjigj',
  'awr.appSandboxBroken':
    'Aplikacioni ringarkoi kornizën e vet, ndaj u ndal. Ringarkojeni që të fillojë nga e para.',
  'awr.appWaiting': 'ju pret',
  'awr.appWaitingFocus': 'Shko te ajo që pret aplikacioni',
  'awr.appPromptsLabel': 'Çfarë pret aplikacioni nga serveri “{server}”',
  'awr.appTag': 'aplikacion',
  'awr.appsCount': 'Aplikacione: {count}',
  'awr.appLoading': 'Po ngarkohet aplikacioni…',
  'awr.appFailed': 'Aplikacioni nuk mund të shfaqej: {reason}',
  'awr.appUnavailable':
    'Serveri “{server}” nuk është i lidhur, ndaj aplikacioni i tij nuk mund të shfaqet.',
  'awr.appHidden': 'i fshehur',
  'awr.appShow': 'Shfaq',
  'awr.appMenu': 'Menyja e aplikacionit',
  'awr.appReload': 'Ringarko aplikacionin',
  'awr.appOpenPanel': 'Hape në panel',
  'awr.appTaller': 'Më e lartë se biseda - ky aplikacion lëviz brenda kornizës së vet.',
  'awr.appHide': 'Fshihe aplikacionin',
  'awr.appServedBy':
    'Shërbehet nga {server} si {uri}. Nuk mund ta lexojë këtë bisedë, çelësat apo skedarët tuaj.',
  'awr.appInPanel': 'i hapur në panel',
  'awr.appBringBack': 'Ktheje',
  'awr.appClosePanel': 'Mbyll panelin',
  'awr.appPanelNote':
    'Përmbajtje nga serveri “{server}”. Nuk mund ta lexojë këtë bisedë, çelësat apo skedarët tuaj.',
  'awr.appFrameName': 'Aplikacion nga serveri {server}',
  'awr.appRan': 'Aplikacioni ekzekutoi {names}',
  'awr.appRefused': 'u refuzua',
  'awr.approvalLeadApp': 'Aplikacioni “{server}” dëshiron të ekzekutojë',
  'awr.approvalFromAppRead':
    'E kërkon aplikacioni, jo asistenti. Ky mjet vetëm lexon të dhëna në serverin “{server}”.',
  'awr.approvalFromAppWrite':
    'E kërkon aplikacioni, jo asistenti. Ky mjet ndryshon të dhëna në serverin “{server}”.',
  'awr.appLinkLead': 'Aplikacioni “{server}” dëshiron të hapë një lidhje. Ta hapë?',
  'awr.appLinkNote':
    'Hapet në një skedë të re, jashtë kësaj bisede. Kontrolloni emrin e sajtit para se të vazhdoni.',
  'awr.appLinkOpen': 'Hap',
  'awr.appMessageLead':
    'Aplikacioni “{server}” dëshiron të vendosë një mesazh në kutinë tuaj të mesazhit',
  'awr.appMessageNote':
    'Asgjë nuk dërgohet derisa ta dërgoni vetë, dhe mund ta ndryshoni më parë. Është teksti i aplikacionit, jo i juaji.',
  'awr.appMessageAccept': 'Vendose në kutinë e mesazhit',
  'awr.appMessageDiscard': 'Hidhe',
  'awr.model': 'Modeli',
  'awr.toolConsent': 'Leje për mjetet',
  'awr.mode.autopilot': 'Auto',
  'awr.mode.autopilotHint':
    'Mos pyet kurrë: ekzekutohet çdo mjet, i asistentit dhe i një aplikacioni; një rregull i vendosur për një mjet vlen ende',
  'awr.mode.askWrites': 'Pyet',
  'awr.mode.askWritesHint':
    'Mjetet që vetëm lexojnë menjëherë; pyet përpara gjithçkaje që ekzekuton kod ose ndryshon të dhëna',
  'awr.mode.askAll': 'Pyet gjithmonë',
  'awr.mode.askAllHint': 'Pyet përpara çdo thirrjeje mjeti',
  'awr.mode.readOnly': 'Vetëm lexim',
  'awr.mode.readOnlyHint': 'Vetëm mjetet që lexojnë; pjesa tjetër refuzohet pa pyetur',
  'awr.timerRunning': 'Kjo përgjigje zgjat tashmë',
  'awr.timerLast': 'Përgjigjja e fundit zgjati',
  'awr.compacted': 'Biseda u përmblodh që të nxërë · {before} → {after} token-a',
  'awr.group.commands': 'Komandat',
  'awr.group.consent': 'Lejet',
  'awr.cmd.compact': 'Përmblidh bisedën për të liruar vend',
  'awr.cmd.new': 'Pastro këtë bisedë',
  'awr.cmd.stop': 'Ndalo përgjigjen aktuale',
  'awr.cmd.autopilot': 'Ekzekuto çdo mjet pa pyetur',
  'awr.cmd.ask': 'Pyet përpara mjeteve që ekzekutojnë kod ose ndryshojnë të dhëna',
  'awr.cmd.askAll': 'Pyet përpara çdo thirrjeje mjeti',
  'awr.cmd.readOnly': 'Vetëm lexim; refuzo ndryshimet',
  'awr.historyEmpty': 'Ende nuk ka biseda të ruajtura.',
  'awr.deleteChat': 'Fshi bisedën',
  'awr.messagesCount': { one: '{count} mesazh', other: '{count} mesazhe' },
  'awr.approvalLead': 'Asistenti dëshiron të ekzekutojë',
  'awr.approve': 'Lejo një herë',
  'awr.alwaysAllow': 'Lejo gjithmonë',
  'awr.deny': 'Refuzo',
  'awr.declinedReason': 'përdoruesi refuzoi',
  'awr.readOnlyTool': 'vetëm lexim',
  'awr.consentWaiting': 'pret përgjigjen tuaj',
  'awr.consentAllowed': 'lejuar',
  'awr.consentDenied': 'refuzuar',
  'awr.consentDeniedReason': 'refuzuar: {reason}',
  'awr.questionLead': 'Asistenti ju pyet',
  'awr.questionSeveral': 'Zgjidhni një ose më shumë, pastaj Dërgo.',
  'awr.questionOther': 'Tjetër…',
  'awr.questionOtherLabel': 'Përgjigjja juaj',
  'awr.questionSkip': 'Kapërce',
  'awr.questionExpiresIn': 'Nëse nuk përgjigjeni, asistenti vendos vetë pas {time}',
  'awr.questionRemote': 'Përgjigjet në skedën tjetër, ku punon asistenti.',
  'awr.questionAutomatic': 'Asistenti vazhdoi pa përgjigjen tuaj: {reason}.',
  'awr.questionReasonTimeout': 'askush nuk u përgjigj në kohë',
  'awr.questionReasonFailed': 'pyetja nuk ju bë dot',
  'awr.queuedWaiting': 'pret hapin e radhës të asistentit',
  'awr.queuedForSessionTab': 'pret që skeda tjetër të mbarojë',
  'awr.queuedForSessionRun': 'pret që të mbarojë përgjigjja tjetër',
  'awr.queuedForOtherTab': 'pret që skeda tjetër ta marrë',
  'awr.noteRound': 'thatë, mes thirrjeve të mjeteve',
  'awr.noteStep': 'thatë, pas këtij hapi',
  'awr.noteFinal': 'thatë, para përgjigjes',
  'awr.undelivered': {
    one: 'I padorëzuar ({count} mesazh)',
    other: 'Të padorëzuar ({count} mesazhe)',
  },
  'awr.sendUndelivered': 'Dërgo tani',
  'awr.discardUndelivered': 'Hidh poshtë',
  'awr.remoteRunning':
    'Asistenti po punon për këtë bisedë në një skedë tjetër: ndiqeni këtu, shkruajini ose ndaleni.',
  'awr.remoteWaitingConsent': 'Pret përgjigjen tuaj në skedën tjetër.',
  'awr.remoteGone': 'Skeda ku asistenti po punonte për këtë bisedë u mbyll para se ai të mbaronte.',
  'awr.sessionBusyTab': 'Në pritje që skeda tjetër ta mbarojë këtë bisedë…',
  'awr.sessionBusyRun': 'Në pritje që të mbarojë përgjigjja tjetër në këtë bisedë…',
  'awr.fromAnotherTab': 'nga një skedë tjetër',
  'awr.failed': 'dështoi',
  'awr.toolCostTitle':
    'Token-a të vlerësuar të argumenteve dhe të rezultatit që lexoi modeli, si dhe kohëzgjatja e thirrjes',
  'awr.tier.light': 'i lehtë',
  'awr.tier.standard': 'standard',
  'awr.tier.strong': 'i fuqishëm',
  'awr.tierReason.planned': 'Planifikuesi zgjodhi këtë model për hapin',
  'awr.tierReason.default':
    'Planifikuesi nuk e vlerësoi këtë hap, prandaj ai ekzekutohet me modelin e balancuar',
  'awr.tierReason.fallback':
    'Modeli që kërkoi planifikuesi nuk është caktuar, prandaj hapin e bën më i afërti',
  'awr.escalation.blocked': 'raportoi një pengesë',
  'awr.escalation.emptyResult': 'nuk dha asnjë rezultat',
  'awr.escalation.toolArguments': 'argumentet e thirrjeve të tij nuk lexoheshin',
  'awr.escalation.outputCut': 'përgjigjja e tij u ndërpre',
  'awr.escalation.error': 'thirrja e modelit dështoi',
  'awr.escalated': 'Iu kalua një modeli më të fuqishëm: {from} → {to} ({reason})',
  'awr.escalatedAttemptText': 'Çfarë shkroi përpjekja e mëparshme',
  'awr.escalations': { one: '{count} kalim', other: '{count} kalime' },
  'awr.attemptTag': 'përpjekja {n}',
  'awr.replayed': 'nuk u ekzekutua sërish',
  'awr.replayedTitle':
    'Kjo thirrje kishte pasur sukses në një përpjekje të mëparshme, prandaj nuk u ekzekutua dy herë: modeli mori rezultatin e mëparshëm',
  'awr.replanFailed': 'Plani nuk u rishikua dot, prandaj asistenti vazhdoi me të',
  'awr.files': 'Skedarë',
  'awr.showFiles': 'Shfaq skedarët',
  'awr.attachments': 'Bashkëngjitje',
  'awr.dropHint': 'Lëshoni skedarët këtu për t’i bashkëngjitur',
  'awr.attach': 'Bashkëngjit skedarë',
  'awr.attachTitle': 'Bashkëngjit skedarë ose figura (mund edhe t’i ngjitni ose t’i lëshoni këtu)',
  'awr.attachmentsOnly': '(bashkëngjitje)',
  'awr.binaryText': '{name} nuk është skedar teksti, prandaj nuk mund të bashkëngjitet si tekst.',
  'awr.downscaledFrom': 'zvogëluar nga {size}',
  'awr.convertedFrom': 'shndërruar nga {name}',
  'awr.tooManyImages': '{names}: nuk u shtua - në një mesazh hyjnë të shumtën {max} figura.',
  'awr.messageTooLarge': '{names}: nuk u shtua - mesazhi do të kalonte {mb} MB.',
  'awr.inputCount': '{n} / {max}',
  'awr.pastedText': {
    one: 'Tekst i ngjitur · {count} karakter',
    other: 'Tekst i ngjitur · {count} karaktere',
  },
  'awr.dictatedText': {
    one: 'Tekst i diktuar · {count} karakter',
    other: 'Tekst i diktuar · {count} karaktere',
  },
  'awr.inputLimit': {
    one: 'Një mesazh mban deri në {count} karakter',
    other: 'Një mesazh mban deri në {count} karaktere',
  },
  'awr.inputLimitReached': {
    one: 'Mesazhi është plot: {count} karakter. Një tekst i ngjitur më i gjatë bashkëngjitet si skedar.',
    other:
      'Mesazhi është plot: {count} karaktere. Një tekst i ngjitur më i gjatë bashkëngjitet si skedar.',
  },
  'awr.longTextRefused': {
    one: 'Teksti është më i gjatë se sa mban një mesazh ({count} karakter) - nuk u fut.',
    other: 'Teksti është më i gjatë se sa mban një mesazh ({count} karaktere) - nuk u fut.',
  },
  'awr.inputLimitFull': {
    one: 'Mesazhi është plot: {count} karakter.',
    other: 'Mesazhi është plot: {count} karaktere.',
  },
  'awr.pastedAsFile': {
    one: 'Teksti i ngjitur u bashkëngjit si skedar: {count} karakter',
    other: 'Teksti i ngjitur u bashkëngjit si skedar: {count} karaktere',
  },
  'awr.dictatedAsFile': {
    one: 'Teksti i diktuar u bashkëngjit si skedar: {count} karakter',
    other: 'Teksti i diktuar u bashkëngjit si skedar: {count} karaktere',
  },
  'awr.attachmentSaveFailed':
    '{names}: nuk u ruajt dot në këtë pajisje, ndaj mesazhi nuk u dërgua. Lironi hapësirë ose hiqeni skedarin dhe dërgojeni përsëri.',
  'awr.filesEmpty':
    'Ende nuk ka skedarë. Këtu shfaqet ajo që bashkëngjitni dhe ajo që shkruan asistenti.',
  'awr.download': 'Shkarko',
  'awr.delete': 'Fshi',
  'awr.memorySaved': 'U mbajt mend',
  'awr.memoryUpdated': 'Kujtesa u përditësua',
  'awr.memoryForgotten': 'U harrua',
  'awr.memoryUndo': 'Zhbëje',
  'awr.memoryUndone': 'U zhbë',
  'awr.lessonSaved': 'U mësua',
  'awr.lessonUpdated': 'Mësimi u përditësua',
  'awr.lessonForgotten': 'Mësimi u harrua',
  'awr.preview': 'Parapamje',
  'awr.remove': 'Hiq {name}',
  'awr.noAttachmentsWhileBusy':
    'Nuk mund të shtohen skedarë ndërsa asistenti punon. Dërgojini me mesazhin tuaj të ardhshëm.',
  'awr.mediaImage': 'Figurë e krijuar nga asistenti: {path}',
  'awr.mediaReferences': 'Referencë: {names}',
  'awr.mediaReferencesUnused':
    'Nuk u përdor – ky model figurash nuk merr figura reference: {names}',
  'awr.imageOpen': 'Hap figurën {name}',
  'awr.imagePrevious': 'Figura e mëparshme',
  'awr.imageNext': 'Figura tjetër',
  'awr.imageZoom': 'Madhësia e plotë',
  'awr.imageCount': '{index} nga {total}',
  'awr.filesWritten': 'Skedarë të shkruar në këtë përgjigje: {count}',
  'awr.filesNamed': 'Skedarë në këtë përgjigje: {count}',
  'awr.filesCount': 'Skedarë: {count}',
  'awr.showInFiles': 'Shfaq te Skedarët',
  'awr.kind.image': 'Figurë',
  'awr.kind.text': 'Tekst',
  'awr.kind.file': 'Skedar',
  'awr.fileOpen': 'Hap {name}',
  'awr.fileLinkOpen': '{text} - hap skedarin {name}',
  'awr.fileDownload': 'Shkarko {name}',
  'awr.fileGone': 'nuk është më te skedarët',
  'awr.fileNoPreview': 'Ky lloj skedari nuk ka parapamje. Shkarkojeni për ta hapur.',
  'awr.fileCut': 'Shfaqen vetëm {chars} shenjat e para. Shkarkoni skedarin për pjesën tjetër.',
  'awr.fileShowRest': 'Shfaq pjesën tjetër',
  'awr.fileShowLess': 'Shfaq më pak',
  'awr.fileRendered': 'I formatuar',
  'awr.fileSource': 'Burimi',
  'awr.closePreview': 'Mbyll parapamjen',
  'awr.fileLines': 'Rreshta: {count}',
  'awr.htmlSourceNote': 'shfaqet si tekst, asgjë nuk ekzekutohet',
  'awr.htmlFrameTitle': 'HTML i shkruar nga asistenti',
  'awr.htmlSandboxed': 'i izoluar',
  'awr.htmlNoNetwork': 'pa rrjet',
  'awr.htmlScriptsOff': 'skriptet të fikura',
  'awr.htmlLinkedFiles': 'skedarët e lidhur nuk ngarkohen: {names}',
  'awr.htmlTooLarge': 'Kjo faqe është shumë e madhe për parapamje. Shfaqet kodi i saj burimor.',
  'awr.htmlTaller': 'Bëje parapamjen më të lartë',
  'awr.htmlShorter': 'Bëje parapamjen më të ulët',
  'awr.usageMedia': 'Figura të krijuara: {count}',
  'awr.dictate': 'Dikto',
  'awr.dictateTitle': 'Diktim: flisni, pastaj ndreqni fjalët para dërgimit',
  'awr.stopDictation': 'Ndalo diktimin',
  'awr.micListening': 'Po dëgjoj — prekni për të mbaruar',
  'awr.listening': 'Po dëgjoj… prekni sërish mikrofonin për të mbaruar',
  'awr.transcribing': 'Po transkriptohet…',
  'awr.micDenied':
    'Mikrofoni është bllokuar për këtë sajt. Lejojeni te cilësimet e sajtit në shfletues (ikona pranë adresës) dhe provoni përsëri.',
  'awr.micMissing': 'Në këtë pajisje nuk u gjet mikrofon.',
  'awr.micBusy': 'Mikrofoni po përdoret nga një aplikacion tjetër.',
  'awr.micUnsupported': 'Ky shfletues nuk mund të regjistrojë audio në këtë faqe.',
  'awr.dictationFailed': 'Diktimi nuk funksionoi.',
  'awr.recordVoiceMessage': 'Regjistro një mesazh zanor',
  'awr.voiceMessage': 'Mesazh zanor',
  'awr.recording': 'Po regjistrohet {elapsed}',
  'awr.recordingDone': 'Bashkëngjit regjistrimin',
  'awr.recordingCancel': 'Hidhe regjistrimin',
  'awr.recordingLimit':
    'Regjistrimi arriti kohëzgjatjen më të madhe dhe u ndal; është bashkëngjitur.',
  'awr.audioAttachment': 'Mesazh zanor {name}',
  'awr.transcriptOf': 'Transkripti i {name}',
  'awr.transcriptNote':
    'Çfarë u tha në regjistrimin tuaj, ashtu si e dëgjoi modeli zë në tekst. Mund të ketë gabime.',
  'awr.readAloud': 'Dëgjo',
  'awr.readAloudPause': 'Pauzë',
  'awr.readAloudResume': 'Vazhdo',
  'awr.readAloudStop': 'Ndalo leximin',
  'awr.readAloudLoading': 'Po përgatitet audioja…',
  'awr.readAloudCode': 'Këtu ka një bllok kodi; nuk lexohet.',
  'awr.readAloudFailed': 'Nuk u lexua dot me zë.',
}

export default sq
