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
  'prov.cloudflareGateway':
    'Cloudflare AI Gateway juaj: modelet e shumë ofruesve në një adresë të vetme, me figura dhe zë nga Workers AI.',
  'prov.local':
    'Serverat tuaj të përputhshëm me OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, një portë: një ose disa, për bisedë, figura ose të folur. Zakonisht pa çelës; në këtë kompjuter asgjë nuk largohet nga kompjuteri.',
  'prov.localName': 'Serveri juaj (i përputhshëm me OpenAI)',
  'srv.add': 'Shto një server',
  'srv.edit': 'Ndrysho',
  'srv.editTitle': 'Ndrysho {server}',
  'srv.rowBlurb': 'Serveri juaj i përputhshëm me OpenAI.',
  'srv.removeConfirm':
    'Të hiqet {server}? Adresa, çelësi, kokat shtesë, lista e modeleve dhe zërat e vet fshihen nga kjo pajisje, dhe zërat e krijuar në të fshihen në server aty ku API i tij mundet.',
  'srv.name': 'Emri',
  'srv.nameHint': 'Si e quan aplikacioni këtë server, për shembull “Ollama” ose “Figura”.',
  'srv.nameTaken': 'Një tjetër server i juaji e ka këtë emër.',
  'srv.addressHelp':
    'https:// funksionon me çdo host. http:// i thjeshtë funksionon vetëm me localhost dhe 127.0.0.1: kjo faqe ngarkohet me https dhe shfletuesi bllokon kërkesat e saj drejt çdo adrese tjetër http (përmbajtje e përzier).',
  'srv.keepSecret':
    'Lëreni bosh për të mbajtur vlerën e ruajtur. Mbahet vetëm sa kohë që adresa mbetet e njëjtë.',
  'srv.headerName': 'Emri i kokës',
  'srv.headerValue': 'Vlera',
  'srv.headerAdd': 'Shto një kokë',
  'srv.headerRemove': 'Hiqe këtë kokë',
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
  'key.baseUrlHintApp': 'Adresa e tij e përputhshme me OpenAI.',
  'key.plainHttp': 'http i thjeshtë: çelësi dhe biseda udhëtojnë në këtë rrjet të pashifruara.',
  'key.apiKeyOptional': 'Çelësi API (opsional)',
  'key.apiKeyOptionalHint': 'Vetëm nëse serveri e kërkon. Dërgohet vetëm në këtë adresë.',
  'key.window': 'Dritarja e kontekstit (tokenë)',
  'key.windowHint':
    'Vendosni dritaren me të cilën u nis serveri (ndihma më poshtë tregon si). Bosh: ajo që tregon serveri, përndryshe 4.096.',
  'key.tools': 'Thirrjet e mjeteve',
  'key.toolsHint': 'Nëse nuk jeni i sigurt, mbani të parën: punon me çdo model.',
  'key.images': 'Figura',
  'key.imageModel': 'Modeli i figurave (opsional)',
  'key.imageModelHint':
    'Modeli në serverin tuaj që bën figura (POST /v1/images/generations). Bosh: në listë kërkohet një, emri i të cilit e thotë.',
  'key.imageEdits': 'Figura reference',
  'key.speechModel': 'Modeli i të folurit (opsional)',
  'key.speechModelHint':
    'Modeli me të cilin serveri juaj lexon me zë (POST /v1/audio/speech), për shembull tts-1-hd. Bosh: në listë kërkohet një, emri i të cilit e thotë.',
  'key.headers': 'Koka shtesë (opsionale)',
  'key.headersHint':
    'Dërgohen vetëm te adresa e këtij serveri - për shembull CF-Access-Client-Id dhe CF-Access-Client-Secret për një portë pas Cloudflare Access. Një portë e tillë duhet të lejojë edhe origjinën e këtij sajti në parametrat CORS.',
  'cfg.address': 'Adresa e portës',
  'cfg.addressHint':
    'Adresa e portës suaj në domenin tuaj, për shembull https://ai.example.com - me ose pa /compat.',
  'cfg.token': 'Tokeni i portës (opsional)',
  'cfg.tokenHint':
    'Vetëm për një portë me vërtetim: AI Gateway → porta juaj → Settings → Authenticated Gateway → Create token. Dërgohet si cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (opsional)',
  'cfg.accessIdHint':
    'Vetëm për një portë pas Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (opsional)',
  'cfg.accessSecretHint':
    'Shfaqet vetëm një herë, kur krijohet tokeni i shërbimit. Plotësoni të dyja fushat e Access, ose asnjërën.',
  'cfg.imageModel': 'Modeli i figurave (opsional)',
  'cfg.imageModelHint':
    'ID-ja e një modeli të Workers AI, për shembull @cf/black-forest-labs/flux-1-schnell. Lista e portës nuk përmend modele figurash, prandaj ofrohen gjithsesi disa të njohura.',
  'cfg.help':
    'Përdorni një portë në domenin tuaj (AI Gateway → porta juaj → Domains) që lejon {origin}. Një shfletues nuk mund ta thërrasë gateway.ai.cloudflare.com: ai nuk lejon një sajt tjetër t’i lexojë përgjigjet.',
  'cfg.docs': 'Dokumentacioni i Cloudflare AI Gateway',
  'region.international': 'Ndërkombëtar',
  'region.singapore': 'Ndërkombëtar (Singapor)',
  'region.china': 'Kinë',
  'region.beijing': 'Kinë (Pekin)',
  'opt.toolsPrompted': 'Përmes udhëzimeve (çdo model)',
  'opt.toolsNative': 'Thirrje vendase e funksioneve',
  'opt.imagesNo': 'Modelet lexojnë vetëm tekst',
  'opt.imagesYes': 'Modelet lexojnë edhe figura',
  'opt.editsNo': 'Vetëm nga një përshkrim',
  'opt.editsYes': 'Edhe nga figurat tuaja (/v1/images/edits)',
  'local.note':
    'Për të kontrolluar adresën, aplikacioni i kërkon serverit listën e modeleve. Pastaj adresa dhe çelësi ruhen të enkriptuara në këtë shfletues.',
  'local.test': 'Testo lidhjen',
  'local.testing': 'Po testohet…',
  'local.testOk': 'Serveri në {url} përgjigjet. Modelet: {count} - {models}',
  'local.testImages': 'Bën figura: {models}',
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
  'err.unauthorized': 'Ofruesi nuk e pranoi çelësin ({status}). Kontrolloni nëse u kopjua i plotë.',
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
  'err.localImageElsewhere':
    'Serveri juaj u përgjigj me një figurë në një adresë tjetër. Aplikacioni merr figura vetëm nga vetë serveri.',
  'err.localWindow': 'Dritarja e kontekstit është një numër tokenësh, nga 2.048 e lart.',
  'err.localNoModels':
    'Serveri përgjigjet, por nuk liston asnjë model të përdorshëm - as për bisedë, as për figura, as për të folur. Ngarkoni një më parë (për shembull ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access ka nevojë edhe për Client ID, edhe për Client Secret. Plotësoni të dyja ose lërini të dyja bosh.',
  'err.cfHost':
    'Një shfletues nuk mund ta thërrasë gateway.ai.cloudflare.com: ai nuk lejon që {origin} t’i lexojë përgjigjet (CORS). Përdorni një portë në domenin tuaj (AI Gateway → porta juaj → Domains).',
  'err.cfCors':
    'Porta te {url} u përgjigj, por e refuzoi këtë faqe (CORS). Ajo duhet të lejojë {origin}. Pas Cloudflare Access, kontrolloni edhe Client ID dhe Client Secret.',
  'err.cfUnreachable':
    'Asgjë nuk u përgjigj te {url}. Kontrolloni adresën e portës dhe lidhjen tuaj.',
  'err.cfRefused':
    'Porta refuzoi hyrjen ({status}). Kontrolloni tokenin e portës, si dhe Client ID dhe Client Secret të Cloudflare Access.',
  'err.cfUrlInvalid': 'Kjo nuk është adresa e një porte. Shkruani një si https://ai.example.com.',
  'err.cfModel':
    'Modeli i figurave është një ID e Workers AI, si @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Kjo kokë nuk mund të dërgohet: {name}. Përdorni një emër të thjeshtë (shkronja, shifra, viza) që e lejon shfletuesi, me një vlerë në një rresht.',
  'err.serverSaid': '{server} u përgjigj me një gabim ({status}): «{message}»',
  'err.localRun':
    'Serveri juaj nuk u përgjigj. Kontrolloni që punon ende dhe e pranon këtë faqe (Cilësimet → Ofruesit).',
  'err.run':
    'Përgjigjja nuk mund të përfundohej. Provoni sërish; nëse përsëritet, kontrolloni ofruesin dhe modelet e tij te cilësimet.',
  'err.runContext':
    'Kjo bisedë është shumë e gjatë për {model} (dritarja e tij është ~{window} tokenë), edhe me pjesën e mëparshme të përmbledhur. Filloni një bisedë të re ose zgjidhni një model me dritare më të madhe.',
  'err.runContextNoSize':
    'Kjo bisedë është shumë e gjatë për dritaren e {model}, edhe me pjesën e mëparshme të përmbledhur. Filloni një bisedë të re ose zgjidhni një model me dritare më të madhe.',
  'err.runOverhead':
    'Vetëm udhëzimet dhe mjetet e agjentit kërkojnë rreth {tokens} tokenë, më shumë se sa nxë dritarja e {model}. Zgjidhni një model me dritare më të madhe ose çaktivizoni disa serverë MCP dhe aftësi.',
  'err.runNoPlan':
    '{model} nuk ndoqi formatin e agjentit: nuk shkroi asnjë plan që agjenti të mund ta lexonte. Provoni përsëri ose zgjidhni një model më të fuqishëm.',
  'err.runCutOff':
    '{model} u ndërpre në {tokens} tokenë para se të mbaronte planin. Zgjidhni një model më të fuqishëm ose një me dritare më të madhe.',
  'err.runCutAssumed':
    '{model} u ndërpre në {tokens} tokenë para se të mbaronte planin: pjesa e tij e një dritareje prej {window} tokenësh, të cilën aplikacioni e supozoi sepse {server} nuk jep asnjë. Nëse serveri e ekzekuton me një dritare më të madhe, vendoseni te cilësimet e imëta të këtij modeli.',
  'err.runNoAnswer':
    '{model} nuk shkroi asnjë përgjigje. Provoni përsëri ose zgjidhni një model më të fuqishëm.',
  'err.toolsRefused':
    '{server} refuzoi thirrjet e mjeteve për {model}. Te Cilësimet → Ofruesit, vendosni thirrjet e mjeteve në “Përmes udhëzimeve”, ose zgjidhni një model tjetër.',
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
  'tiers.thinkingHint': 'Zgjedhja në vetë bisedën ka përparësi.',
  'tiers.thinkingDevice': 'Në këtë pajisje: e cakton modeli, jo këtu.',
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
  'use.title': 'Modelet në përdorim',
  'use.lead':
    'Përdoren vetëm modelet e aktivizuara këtu: “Automatik” zgjedh mes tyre dhe vetëm ato shfaqen në aplikacion. Një grup i aktivizuar merr edhe modelet që serveri ia shton.',
  'use.choose': 'Zgjidhni modelet',
  'use.needed': {
    one: '{server} ofron {count} model. Zgjidhni cilat mund t’i përdorë aplikacioni. Deri atëherë përdoren vetëm modelet që keni zgjedhur vetë.',
    other:
      '{server} ofron {count} modele. Zgjidhni cilat mund t’i përdorë aplikacioni. Deri atëherë përdoren vetëm modelet që keni zgjedhur vetë.',
  },
  'use.noChat':
    'Asnjë nga modelet në përdorim te {server} nuk mund të bisedojë. Zgjidhni cilat modele mund të përdorë aplikacioni.',
  'use.allUsed': {
    one: '{count} model është në përdorim',
    other: 'Të {count} modelet janë në përdorim',
  },
  'use.some': 'Në përdorim: {used} nga {total}',
  'use.all': 'Të gjitha',
  'use.none': 'Asnjë',
  'use.group': 'Përdor të gjitha modelet e {group}',
  'use.model': 'Përdor {model}',
  'use.other': 'Pa grup',
  'use.count': '{used} nga {total}',
  'use.named': 'Caktuar te cilësimet e serverit',
  'use.pinned': 'Gjithmonë në përdorim: për figura dhe zë',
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
  'chat.voiceMessage': 'Mesazh zanor',
  'chat.notHere':
    'Kjo bisedë nuk është në këtë pajisje. Bisedat ruhen në shfletuesin ku u krijuan: një lidhje drejt një bisede e hap atë vetëm atje.',
  'chats.stops': 'Përgjigjet po shkruhen ende. Kjo i ndal ato.',
  'chat.emptyLead':
    'Pyesni në çdo gjuhë. Për përgjigje të sakta, si shuma, data ose rregullimi i një liste, mund të ekzekutoj një program të vogël.',
  'chat.try1': 'Sa ditë kanë mbetur deri në fund të vitit?',
  'chat.try2': 'Rendite këtë listë dhe hiq përsëritjet: dardhë, mollë, fik, mollë, kivi, dardhë',
  'chat.try3': 'Më ndihmo të shkruaj një refuzim të sjellshëm për një ftesë',
  'chat.orchestrate': 'Ekzekuto një detyrë si graf agjentësh',
  'chat.orchestrateHint': 'Përshkruani detyrën për grafin e agjentëve.',
  'chat.orchestrateExample':
    'Krahaso tri gjuhë programimi për backend:\n1. Mblidh informacion për gjuhët më të njohura\n2. Zgjidh 3 të parat dhe, paralelisht, kriteret për të vlerësuar një gjuhë\n3. Vlerëso paralelisht gjuhët e zgjedhura\n4. Vër kritikë të shqyrtojnë vlerësimet\n5. Përmblidh rezultatin në një tabelë të bukur HTML',
  'chat.settings': 'Cilësimet',
  'chat.provider': 'Ofruesi',
  'chat.auto': 'Automatik',
  'chat.autoAcross': 'Automatik nga të gjithë ofruesit',
  'chat.autoAcrossShort': 'Automatik · të gjithë',
  'chat.thinkingFallback': 'E parazgjedhur ({level} nuk ofrohet për këto modele)',
  'chat.fitDone':
    'U kalua te {model} (dritare ~{window} tokenë): biseda e mëparshme u përmblodh nga {by} që të hyjë.',
  'chat.fitTooLong':
    'U kalua te {model} (dritare ~{window} tokenë): edhe e përmbledhur nga {by}, kjo bisedë është shumë e gjatë për të. Filloni një bisedë të re ose zgjidhni një model me dritare më të madhe.',
  'chat.fitNone':
    'Kjo bisedë është shumë e gjatë për {model} (dritare ~{window} tokenë) dhe asnjë model i lidhur nuk mundi ta përmbledhë. Filloni një bisedë të re ose zgjidhni një model me dritare më të madhe.',
  'chat.runWindow': 'dritarja ~{tokens}',
  'chat.runWindowCompacted': 'dritarja ~{tokens} · u ngjesh',
  'chat.fitOverhead':
    'Dritarja e {model} (~{window} tokenë) është shumë e vogël edhe vetëm për udhëzimet dhe mjetet e asistentit (rreth {tokens} tokenë). Zgjidhni një model me dritare më të madhe.',
  'chat.fitOverheadDevice':
    'Dritarja e {model} (~{window} tokenë) është shumë e vogël për udhëzimet dhe mjetet e asistentit në këtë pajisje (rreth {tokens} tokenë). Zgjidhni një model me dritare më të madhe.',
  'chat.noFileWritten': 'Në këtë përgjigje nuk u shkrua asnjë skedar.',
  'chat.tooSmall': 'shumë i vogël për këtë bisedë',
  'chat.noToolCalls': 'mjete përmes udhëzimeve',
  'models.showAll': 'Shfaq të gjitha modelet',
  'models.hideUnfit': 'Fshih modelet që nuk mund ta ekzekutojnë agjentin',
  'models.hiddenNote':
    "Modele të fshehura që nuk mund ta ekzekutojnë agjentin: {count}. Aktivizojeni për t'i parë me arsyen; mund të zgjidhni përsëri një.",
  'models.whyNotChat': 'nuk është model bisede',
  'models.whyNoTools': 'pa thirrje mjetesh',
  'models.whyTooSmall': 'shumë i vogël për agjentin',
  'picker.title': 'Zgjidhni një model',
  'picker.open': 'Kërko në të gjitha modelet…',
  'picker.search': 'Kërko modele',
  'picker.pinned': 'Të fiksuara',
  'picker.recent': 'Të fundit',
  'picker.pin': 'Fikso {model}',
  'picker.unpin': 'Hiq fiksimin e {model}',
  'picker.none': 'Asnjë model nuk përputhet me “{query}”.',
  'picker.tools': 'mjete',
  'picker.vision': 'imazhe',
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
  'img.leadOff':
    'Asistenti mund të krijojë figura me një model figurash të një ofruesi të lidhur (çdo figurë paguhet me çelësin tuaj), të serverit tuaj ose në këtë pajisje.',
  'img.leadServer':
    'Asistenti krijon figura me një model figurash të serverit tuaj, {server}. Punon atje: asnjë ofrues nuk ju faturon për këtë në një çelës tuajin.',
  'img.leadGateway':
    'Asistenti krijon figura me një model figurash të Workers AI përmes Cloudflare AI Gateway tuaj. Cloudflare i faturon në llogarinë tuaj.',
  'img.leadDevice':
    'Asistenti krijon figura me {model} në këtë pajisje. Punon këtu: falas dhe pa internet, pasi të shkarkohet modeli.',
  'img.off': 'Fikur',
  'img.model': 'Modeli i figurave',
  'img.auto': 'Automatik: {model}',
  'img.none':
    'Asnjë nga ofruesit e lidhur nuk mund të krijojë figura këtu. Google AI, OpenAI, OpenRouter dhe Cloudflare AI Gateway munden.',
  'img.noModel': 'Ky çelës i {provider} nuk ka asnjë model figurash.',
  'img.pictures': 'Kur kërkoj një figurë',
  'img.picturesAsk': 'Më pyet',
  'img.picturesGenerate': 'Gjenero gjithmonë',
  'img.picturesDraw': 'Vizato gjithmonë',
  'img.picturesNote':
    '«Më pyet»: një herë për bisedë, asistenti pyet nëse të gjenerojë një figurë (përdor kuotën e figurave të këtij çelësi) apo ta vizatojë si SVG.',
  'img.picturesNoteServer':
    '«Më pyet»: një herë për bisedë, asistenti pyet nëse të gjenerojë një figurë (e bën serveri juaj) apo ta vizatojë si SVG.',
  'img.picturesNoteGateway':
    'Më pyet: një herë për bisedë, asistenti pyet nëse të gjenerojë një figurë (e bën porta juaj, e faturon Cloudflare) apo ta vizatojë si SVG.',
  'img.picturesNoteDevice':
    '«Më pyet»: një herë për bisedë, asistenti pyet nëse të gjenerojë një figurë (bëhet në këtë pajisje, falas) apo ta vizatojë si SVG.',
  'img.deviceNote':
    'Figurat i bën {model} në këtë pajisje: përshkrimi nuk dërgohet askund dhe është falas. Një figurë është 384 × 384 piksel dhe zgjat disa minuta; biseda tregon sa ka ecur, me Ndalo.',
  'img.deviceNoteCpu':
    'Figurat i bën {model} në këtë pajisje: përshkrimi nuk dërgohet askund dhe është falas. Një figurë është 512 × 512 piksel dhe zgjat disa minuta; biseda tregon sa ka ecur, me Ndalo.',
  'img.deviceNote512':
    'Figurat i bën {model} në këtë pajisje: përshkrimi nuk dërgohet askund dhe është falas. Një figurë është 512 × 512 piksel dhe zgjat disa minuta; biseda tregon sa ka ecur, me Ndalo.',
  'img.deviceNote1024':
    'Figurat i bën {model} në këtë pajisje: përshkrimi nuk dërgohet askund dhe është falas. Një figurë është 1024 × 1024 piksel dhe zgjat disa minuta; biseda tregon sa ka ecur, me Ndalo.',
  'img.deviceOffer':
    'Figurat mund të bëhen edhe në këtë pajisje, pa ofrues dhe pa dërguar asgjë: shkarkoni {model} ({size}) më poshtë, pastaj zgjidhni «{option}» më lart. Punon në çipin grafik dhe zgjat disa minuta për figurë.',
  'img.deviceModel': 'Modeli në këtë pajisje',
  'img.deviceOfferCpu':
    'Figurat mund të bëhen edhe në këtë pajisje, pa ofrues dhe pa dërguar asgjë: shkarkoni {model} ({size}) më poshtë, pastaj zgjidhni «{option}» më lart. Punon në procesor dhe zgjat disa minuta për figurë.',
  'img.deviceAbsent':
    'Figurat duhet të bëhen në këtë pajisje, por {model} nuk është këtu - u fshi, e pastroi shfletuesi, ose kjo është një pajisje tjetër. Shkarkojeni më poshtë ose zgjidhni një ofrues: deri atëherë nuk bëhen figura.',
  'img.deviceMaking': 'Figura po bëhet në këtë pajisje: {percent}%',
  'img.deviceLoading': 'Po ngarkohet {model} në këtë pajisje…',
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
    'Asnjë nga ofruesit tuaj nuk e kthen këtu zërin në tekst (Google, OpenAI, OpenRouter dhe Cloudflare AI Gateway po).',
  'voice.sttModel': 'Modeli zë në tekst',
  'voice.sttSound':
    'Zëri shkon te {provider} me çelësin tuaj, vetëm kur përdorni mikrofonin ose bashkëngjitni një regjistrim. Ajo që dëgjon mikrofoni nuk ruhet në këtë pajisje.',
  'voice.sttCostOpenai': 'OpenAI faturon sipas minutës së audios: rreth $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google e faturon audion si tokena hyrjeje të modelit (rreth 25 në sekondë); një çelës falas ka kufi ditor.',
  'voice.sttCostOpenrouter':
    'Në këtë pajisje regjistrimi kthehet në skedar WAV; OpenRouter ia kalon ofruesit të modelit të zgjedhur, të cilit i kërkohet të shkruajë vetëm atë që u tha. Faturohet si hyrje audio e atij modeli, me çmimet që OpenRouter jep për të.',
  'voice.dictation': 'Diktim: mikrofoni në kutinë e mesazhit',
  'voice.engine': 'E njeh',
  'voice.engineProvider': '{provider}, me çelësin tuaj',
  'voice.engineGateway': 'Cloudflare AI Gateway juaj',
  'voice.engineBrowser': 'Shërbimi i zërit i vetë shfletuesit',
  'voice.engineBrowserNote':
    'Me shërbimin e shfletuesit zëri juaj shkon te prodhuesi i shfletuesit – Google në Chrome, Apple në Safari – jo te një ofrues që keni lidhur.',
  'voice.readTitle': 'Lexim me zë',
  'voice.read': 'Një buton Dëgjo te çdo përgjigje',
  'voice.readBy': 'E lexon',
  'voice.readDevice': 'Zërat e kësaj pajisjeje (falas)',
  'voice.readDeviceNote':
    'Shumica e zërave të shfletuesit janë në këtë pajisje dhe punojnë pa rrjet; një zë në linjë (i shënuar) ia dërgon tekstin prodhuesit të shfletuesit.',
  'voice.online': 'në linjë',
  'voice.readProvider': 'Një zë i {provider}',
  'voice.readClone': 'Zëri juaj në këtë pajisje',
  'voice.readModel': 'Një model zëri në këtë pajisje',
  'voice.cloneNote':
    '{voice} lexon anglisht në këtë pajisje: nuk dërgohet asgjë. Gjuhët e tjera i lexon zëri i pajisjes më poshtë. Pjesa e parë zgjat pak.',
  'voice.modelNote':
    '{model} lexon në këtë pajisje me zërin e zgjedhur: nuk dërgohet asgjë dhe është falas. Një gjuhë që nuk e ka e lexon zëri i pajisjes më poshtë. Pjesa e parë zgjat pak.',
  'voice.cloneOther':
    'Zëri juaj në këtë pajisje flet vetëm anglisht: këtë e lexoi zëri i pajisjes.',
  'voice.modelOther': '{model} nuk e flet këtë gjuhë: e lexoi zëri i pajisjes.',
  'voice.readSends':
    'Teksti i përgjigjes shkon te {provider} me çelësin tuaj sa herë që shtypni Dëgjo.',
  'voice.readSendsServer':
    'Teksti i përgjigjes shkon te serveri juaj, {provider}, sa herë që shtypni Dëgjo.',
  'voice.readSendsGateway':
    'Teksti i përgjigjes kalon nga Cloudflare AI Gateway juaj sa herë që shtypni Dëgjo.',
  'voice.sttSoundGateway':
    'Zëri kalon nga Cloudflare AI Gateway juaj, vetëm kur përdorni mikrofonin ose bashkëngjitni një regjistrim. Ajo që dëgjon mikrofoni nuk ruhet në këtë pajisje.',
  'voice.sttCostCloudflare':
    'Workers AI faturon për minutë audio: rreth $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI faturon sipas tekstit të lexuar: $0.015 (aura-1) ose $0.030 (aura-2) për një mijë shenja.',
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
  'voice.ttsCostLocal': 'Falas: lexon serveri juaj.',
  'voice.readFallback':
    'Serveri juaj nuk u përgjigj, ndaj kjo përgjigje lexohet me zërin e kësaj pajisjeje.',
  'voice.readReplaced':
    '{provider} nuk ka tani asnjë zë në dispozicion, ndaj kjo përgjigje lexohet me një zë tjetër.',
  'voice.readFailed': 'Leximi me zë nuk funksionoi: {reason}',
  'voice.notTranscript':
    'Modeli nuk u përgjigj me transkriptimin e asaj që u tha: zgjidhni një model tjetër zë-në-tekst te Cilësimet → Zëri.',
  'voice.unreadable': 'Ky shfletues nuk arriti ta lexojë regjistrimin.',
  'voice.tooLong': 'Regjistrimi është më i gjatë se 5 minuta.',
  'voice.pendingStt':
    'Shndërrimi i të folurit në tekst është vendosur te {model}, që ende nuk është në këtë pajisje: diktimi dhe mënyra «Me radhë» janë të fikura derisa të shkarkohet.',
  'voice.pendingRead':
    'Leximi me zë është vendosur te {model}, që ende nuk është në këtë pajisje: derisa të shkarkohet, lexojnë zërat e pajisjes.',
  'voice.pendingSetup':
    '{model}, i zgjedhur te Cilësimet → Zëri, nuk mund të punojë në këtë pajisje: zgjidhni atje një model tjetër.',
  'voice.pendingAction': 'Cilësimet e zërit',
  'talk.title': 'Bisedë',
  'talk.lead':
    'Flisni pa duar: asistenti dëgjon, përgjigjet me zë dhe dëgjon sërish. Ajo që thuhet mbetet në bisedë si tekst. Zëri nuk ruhet.',
  'talk.on': 'Bisedë me zë',
  'talk.way': 'Si të flisni',
  'talk.wayLive': 'Transmetim i Google AI',
  'talk.wayChain': 'Njohje dhe lexim me zë',
  'talk.price': 'Rreth {price} në minutë',
  'talk.priceUnder': 'Më pak se {price} në minutë',
  'talk.soundLive': 'Zëri transmetohet te Google AI me çelësin tuaj dhe Google përgjigjet me zë.',
  'talk.soundSent': 'Zëri dërgohet te {provider} me çelësin tuaj që të shkruhet si tekst.',
  'talk.soundServer': 'Zëri dërgohet te serveri juaj, {provider}, që të shkruhet si tekst.',
  'talk.soundGateway': 'Zëri kalon përmes Cloudflare AI Gateway tuaj që të shkruhet si tekst.',
  'talk.soundHere': 'E folura njihet në këtë pajisje dhe zëri i saj nuk dërgohet askund.',
  'talk.readBy': '{provider} i lexon përgjigjet me zë dhe merr tekstin e tyre.',
  'talk.readBrowser': 'Zërat e shfletuesit tuaj i lexojnë përgjigjet.',
  'talk.readHere': 'Një model zëri në këtë pajisje i lexon përgjigjet.',
  'talk.none':
    'Që të flisni këtu, lidhni Google AI ose një ofrues që njeh të folurën, ose shkarkoni një model të të folurit.',
  'talk.name': 'Emri i asistentit',
  'talk.nameHint': 'Me të mund ta thërrisni. Bosh: pa emër.',
  'talk.silence': 'Përfundo pas heshtjes prej',
  'talk.max': 'Biseda më e gjatë',
  'talk.minutes': '{count} min',
  'talk.strict': 'Një «po» me zë kërkon edhe një numër',
  'talk.strictHint':
    'Në një bisedë thoni «po» dhe numrin që dëgjoni; me radhë, e lejon vetëm një buton.',
  'talk.needsPress': 'Këtë e lejon vetëm një buton: një «po» me zë nuk mjafton.',
  'talk.bargeIn': 'Ndërprerja e leximit me zë',
  'talk.bargeInOff': 'Joaktive',
  'talk.bargeInOffHint':
    'Mikrofoni është i mbyllur ndërsa lexohet një përgjigje. Butoni i ndalimit e përfundon leximin.',
  'talk.bargeInAuto': 'E zgjuar',
  'talk.bargeInAutoHint':
    'Vazhdoni të flisni një a dy sekonda për ta ndalur leximin dhe flisni kur aplikacioni të dëgjojë përsëri: ajo që thoni sipër leximit nuk dërgohet. Një fjalë e vetme e shkurtër mund të mos mjaftojë, dhe një zë pak më i fortë se altoparlanti mund të mos e ndalë fare. Me disa zëra, si ata të pajisjes, nuk mund ta dallojë zërin tuaj nga leximi: atëherë mikrofoni mbetet i mbyllur. Kur tingulli i leximit kthehet me shumë vonesë, si me shumë altoparlantë Bluetooth, zëri nuk e ndal: përdorni butonin e ndalimit.',
  'talk.bargeInAlways': 'Gjithmonë',
  'talk.bargeInAlwaysHint': 'Me kufje. Nga altoparlanti asistenti dëgjon veten.',
  'talk.tasks': 'Disa gjëra njëherësh',
  'talk.tasksHint':
    'Deri në 3 detyra punojnë në sfond ndërsa flisni. Secila pyet para se të ndryshojë diçka, dhe mund të pyesni si po shkon ose ta ndalni. Joaktive: një gjë në një kohë.',
  'talk.tasksHintOne':
    'Detyrat punojnë në sfond ndërsa flisni, një nga një: të tjerat presin radhën e tyre. Secila pyet para se të ndryshojë diçka, dhe mund të pyesni si po shkon ose ta ndalni.',
  'talk.taskTokens': 'Buxheti i tokenëve të detyrave',
  'talk.taskTokensHint':
    'Për të gjitha detyrat e një bisede së bashku. Kur mbaron, pyeteni nëse duhet vazhduar.',
  'talk.tokens': '{tokens} tokenë',
  'talk.tokensNone': 'Pa kufi',
  'talk.autopilot': 'Autopiloti në biseda',
  'talk.autopilotHint':
    'Veprimet kryhen pa pyetje, edhe ato të pakthyeshme. Një paralajmërim shfaqet një herë.',
  'talk.consentTitle': 'Të dërgohet zëri te {provider}?',
  'talk.consentKept': 'Zëri nuk ruhet. Ajo që u tha bëhet mesazhe të zakonshme të bisedës.',
  'talk.consentAllow': 'Lejo dhe fillo',
  'talk.autoTitle': 'Po punon me autopilot',
  'talk.autoSoon': 'Kryhet pas njoftimit nëse nuk flisni. Thoni «{stop}» për ta anuluar.',
  'talk.autoIn': 'Kryhet pas {seconds} s nëse nuk flisni. Thoni «{stop}» për ta anuluar.',
  'talk.stop': 'Ndalo',
  'talk.errorKey': 'Çelësi i {provider} mungon ose u refuzua. Kontrollojeni te «Ofruesit».',
  'talk.errorOffline': 'Jeni jashtë linje. Biseda ka nevojë për lidhje.',
  'talk.errorStart': 'Biseda nuk mundi të fillonte.',
  'talk.modes':
    'Çdo mënyrë zanore ndizet me butonin e vet nën fushën e mesazhit. Këtu shihet me çfarë punon secila.',
  'talk.change': 'Ndrysho',
  'set.title': 'Cilësimet',
  'set.back': 'Kthehu te biseda',
  'set.closeConfirm': 'Të mbyllet pa u ruajtur? Ajo që shkruat në formular do të humbasë.',
  'set.language': 'Gjuha',
  'set.languageAuto': 'Automatik: {language}',
  'set.appearance': 'Pamja',
  'set.appearanceStandard': 'Standarde',
  'set.appearanceGlass': 'Xham',
  'set.appearancePaper': 'Letër',
  'set.appearanceContrast': 'Kontrast i lartë',
  'set.appearanceNote':
    'Xhami bëhet vetë i plotë kur pajisja juaj kërkon më pak tejdukshmëri ose më shumë kontrast.',
  'set.providers': 'Ofruesit',
  'set.operator': 'Përgjigjet në bisedë',
  'set.useForChat': 'Përdore në bisedë',
  'set.connected': 'I lidhur',
  'set.connect': 'Lidh',
  'set.recheck': 'Kontrollo çelësin',
  'set.replaceKey': 'Zëvendëso çelësin',
  'set.keyOk': 'Çelësi funksionon.',
  'set.remove': 'Hiq çelësin',
  'set.removeConfirm': 'Të hiqet çelësi për {provider} nga kjo pajisje?',
  'set.models': 'Modelet',
  'set.subagents': 'Agjentë ndihmës',
  'set.subagentsLead':
    'Asistenti mund të nisë ndihmës për pjesë të një detyre. Ata punojnë me të njëjtat modele, shpenzojnë buxhetin e kësaj bisede dhe pyesin para ndryshimeve, ashtu si asistenti.',
  'set.tools': 'Mjetet',
  'set.toolsLead': 'Ajo që asistenti mund ta bëjë vetë. Çfarë çaktivizoni, nuk e merr.',
  'set.runJs': 'Ekzekutimi i JavaScript',
  'set.runJsLead': 'Llogaritje të sakta, data dhe analizë të dhënash. Pa qasje në rrjet.',
  'set.runSql': 'Tabelat SQL',
  'set.runSqlLead': 'Bazë të dhënash në memorie për shuma, grupime dhe renditje. Zgjat një detyrë.',
  'set.workspace': 'Skedarët',
  'set.workspaceLead':
    'Asistenti lexon skedarët tuaj dhe ruan të rinj. Ata mbeten në këtë pajisje. Çaktivizimi nuk fshin asgjë.',
  'set.webFetch': 'Leximi i sajteve',
  'set.webFetchLead': 'Asistenti hap faqe dhe i lexon.',
  'set.hosts': 'Adresa e sajtit',
  'set.hostsNote':
    '{wildcard} përfshin nëndomenet. Nga një shfletues mund të lexohen vetëm sajtet që e lejojnë.',
  'set.hostsNoteAccess':
    '{wildcard} përfshin nëndomenet. Mund të lexohen vetëm sajtet që e lejojnë ose ku e keni lejuar zgjerimin.',
  'set.hostsSecret': 'Kjo duket si fjalëkalim ose çelës.',
  'set.onlyAllowed': 'Vetëm të lejuarat',
  'set.anySite': 'Çdo sajt',
  'set.anySiteWarn':
    'Atëherë asistenti mund të lexojë çdo sajt publik, dhe një faqe mund të ketë tekst të shkruar për ta drejtuar.',
  'set.hostBad': 'Shkruani adresën e një sajti, p.sh. en.wikipedia.org.',
  'set.hostDuplicate': '{host} është tashmë në listë.',
  'set.hostsFull': 'Lista është plot. Hiqni një sajt që të shtoni një tjetër.',
  'set.hostLast':
    'Sajti i fundit mbetet në listë. Që të mos lexohet asnjë sajt, çaktivizoni leximin.',
  'set.hostsAsk': 'Nëse duhet një sajt që nuk është në listë, asistenti do të pyesë në bisedë.',
  'set.siteFromChat': 'shtuar nga biseda',
  'set.keyAdd': 'Shtoni një çelës',
  'set.keyAddSite': 'Shtoni një sajt me çelës',
  'set.keySites': 'Sajte me çelësa',
  'set.keyHeaders': 'Çelësi u shtua: {names}',
  'set.keyMissing': 'Mungon çelësi',
  'set.keyWrites': 'Mund të ndryshojë të dhëna',
  'set.keyListed': 'Sajti shfaqet vetë në listën e të lejuarve.',
  'set.keyHow': 'Si të dërgohet',
  'set.keyBearer': 'Token Bearer',
  'set.keyCustom': 'Krye vetjak',
  'set.keyToken': 'Token',
  'set.keySaved': 'I ruajtur',
  'set.keyReplace': 'Për ta zëvendësuar, shkruani një të ri.',
  'set.keyPrivate': 'Ndihmësi nuk e sheh çelësin. Dërgohet vetëm te {host}.',
  'set.keyPrivateSite': 'Ndihmësi nuk e sheh çelësin. Dërgohet vetëm te ky sajt.',
  'set.keyCors': 'Këtu funksionojnë vetëm shërbimet që pranojnë kërkesa nga një shfletues.',
  'set.keyCorsAccess':
    'Për një shërbim që nuk pranon kërkesa nga një shfletues, hapeni sajtin e tij në një skedë dhe lejojeni zgjerimin atje.',
  'set.keyMoreHeader': 'Shtoni një krye tjetër',
  'set.keyRemoveHeader': 'Hiqni kreun',
  'set.keyWrite': 'Lejo ndryshimin e të dhënave',
  'set.keyWriteNote':
    'Përndryshe ndihmësi mund vetëm të lexojë. Ndryshimet konfirmohen sipas rregullave të zakonshme të bisedës.',
  'set.keyDeleteSite': 'Fshi sajtin',
  'set.keyDelete': 'Fshi çelësin',
  'set.keyDeleteAsk': 'Të fshihet {host}? Fshihet edhe çelësi.',
  'set.keyDeleteLast':
    '{host} është sajti i vetëm i lejuar, ndaj mbetet në listë. Fshihet vetëm çelësi.',
  'set.keyBadHost': 'Shkruani një adresë të saktë, si api.example.com, pa *.',
  'set.keyHasOne': '{host} e ka tashmë një çelës.',
  'set.keyTooMany': 'Jo më shumë se {max} sajte mund të kenë çelësa.',
  'set.keyNoToken': 'Shkruani token-in.',
  'set.keyNoName': 'Shkruani emrin e kreut.',
  'set.keyBadName': '{name} nuk është emër kreu.',
  'set.keyRefusedName': 'Shfletuesi nuk lejon të vendoset {name}.',
  'set.keyTwice': '{name} është shënuar dy herë.',
  'set.keyNoValue': 'Shkruani vlerën e kreut.',
  'set.keyBadValue': 'Një vlerë është një rresht me shkronja latine, shifra dhe shenja.',
  'set.keyManyHeaders': 'Jo më shumë se {max} krerë për një sajt.',
  'set.keyNotSaved': 'Çelësi nuk u ruajt dot.',
  'chat.siteBlocked':
    '{host} nuk iu përgjigj shfletuesit. Këtu funksionojnë vetëm shërbimet që pranojnë kërkesa nga një shfletues; mund edhe që sajti të mos punojë.',
  'chat.siteBlockedAccess':
    '{host} nuk u përgjigj. Nëse nuk pranon kërkesa nga një shfletues, hapeni në një skedë dhe lejojeni zgjerimin atje; mund edhe që sajti të mos punojë.',
  'chat.siteBlockedWrite':
    'Ndryshimi mund të jetë bërë megjithatë: kontrolloni në sajt para se të provoni përsëri.',
  'set.siteListFull':
    'Lista e sajteve është plot, prandaj {host} nuk u ruajt. Tani për tani asistenti mund ta lexojë dhe më vonë do të pyesë përsëri.',
  'set.siteNotSaved':
    '{host} nuk mundi të shtohej në listën e sajteve. Tani për tani asistenti mund ta lexojë dhe më vonë do të pyesë përsëri.',
  'set.ask': 'Pyetje për ju',
  'set.askLead': 'Asistenti mund t’ju pyesë kur i mungon diçka.',
  'set.approvals': 'Miratimet',
  'set.approvalsLead': 'Kur të pyesë para një veprimi. E njëjta gjë ndërrohet në bisedë.',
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
  'set.deleteHeld':
    'Ende nuk është fshirë gjithçka: të dhënat tuaja janë ende në përdorim. Mbyllni skedat dhe dritaret e tjera të aplikacionit dhe fshirja do të përfundojë vetë.',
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
  'bk.part.settingsOver': 'Cilësimet (ato në kopje zëvendësojnë tuajat)',
  'bk.part.models': 'Modele të zgjedhura: {count}',
  'bk.part.skills': 'Aftësi: {count}',
  'bk.part.mcp': 'Serverë MCP: {count}',
  'bk.part.memory': 'Shënime: {count}',
  'bk.part.lessons': 'Mësime: {count}',
  'bk.part.bad': 'Kjo pjesë nuk i kaloi kontrollet dhe lihet jashtë.',
  'bk.replaceSkills': 'Zëvendësoni aftësitë e mia me të njëjtin emër: {names}',
  'bk.fl.lead': 'E bërë nga aplikacioni Flutter. Çfarë nuk ka ky aplikacion mbetet jashtë:',
  'bk.fl.chatSource': 'Biseda me një agjent në server, kthehen si biseda të zakonshme: {count}',
  'bk.fl.skillBuiltin': 'Aftësi me emrin e një aftësie të integruar këtu: {count}',
  'bk.fl.sse': 'Serverë MCP me protokollin e vjetër HTTP+SSE: {count}',
  'bk.fl.deviceChat': 'Modeli i bisedës në atë pajisje: shkarkoni një këtu.',
  'bk.fl.backend': 'Serveri i agjentit: këtu nuk është ofrues.',
  'bk.fl.look': 'Pamja: ky aplikacion mban të vetën.',
  'bk.fl.server': 'Adresa e serverit tuaj kthehet vetëm bashkë me çelësat.',
  'bk.fl.gateway': 'Adresa e portës kthehet vetëm bashkë me çelësat.',
  'bk.fl.settings':
    'Çelësat e vetë aplikacionit Flutter, dritarja e kontekstit dhe raundet për hap, zëri i asaj pajisjeje dhe modelet e shkruara me dorë.',
  'bk.fl.keysLeft': 'Çelësa pa ofrues këtu, të lëna jashtë: {count}',
  'bk.unread': 'Të lëna jashtë, sepse një rikthim nuk mund t’i marrë: {count}',
  'bk.leftOut': 'Nuk janë në skedar, sepse një rikthim nuk do t’i merrte ({count}): {names}',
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
  'own.title': 'Një zë i juaji',
  'own.lead':
    'Përgjigjet mund të lexohen me zërin tuaj: serveri juaj ({server}) e bën nga një incizim i shkurtër i juaji, ose përdor një zë që e ka tashmë. Incizimi shkon vetëm te ai server, te {url}, dhe askund tjetër.',
  'own.needServer':
    'Lidhni fillimisht “{server}” (Cilësimet → Ofruesit) për të shtuar një zë tuajin.',
  'own.how': 'Si',
  'own.howVllm': 'Bëje nga një incizim (vLLM-Omni)',
  'own.howChatterbox': 'Bëje nga një incizim (Chatterbox TTS API)',
  'own.howNamed': 'Një zë që serveri im e ka tashmë',
  'own.name': 'Emri i zërit',
  'own.nameHint': 'Shkronja, shifra, hapësira, pika, viza ose nënvija; deri në 40.',
  'own.errTaken': 'Keni tashmë një zë me këtë emër.',
  'own.consent': 'Përdorni vetëm zërin tuaj, ose atë të dikujt që ju ka lejuar ta kopjoni.',
  'own.chatHint':
    'Ose në bisedë: bashkëngjitni një skedar audio dhe kërkoni “bëje zërin tim nga kjo”.',
  'own.madeRecord': 'Zëri {name} u bë nga incizimi juaj në {server}.',
  'own.record': 'Incizo',
  'own.stop': 'Ndalo',
  'own.pick': 'Zgjidhni një skedar audio',
  'own.clipHint': 'Deri në {seconds} sekonda, në një vend të qetë; jo më shumë se 10 MB.',
  'own.clipReady': 'Incizimi është gati ({size}). Dërgohet vetëm kur ta bëni zërin.',
  'own.keep': 'Mbaje incizimin në këtë pajisje',
  'own.keepHint':
    'Fikur: incizimi zhduket sapo zëri të jetë gati. Ndezur: mbahet vetëm në këtë shfletues (kurrë në kopje rezervë) dhe fshihet bashkë me zërin.',
  'own.create': 'Bëje zërin',
  'own.add': 'Shto zërin',
  'own.created': 'Zëri {name} është gati. Zgjidheni më lart, te Zëri.',
  'own.createdNotKept': 'Zëri {name} është gati, por ky shfletues nuk mundi ta mbajë incizimin.',
  'own.failed': 'Zëri nuk u bë. {reason}',
  'own.errName':
    'Jepini zërit një emër: shkronja, shifra, hapësira, pika, viza ose nënvija, deri në 40.',
  'own.errClip': 'Incizoni një pjesë ose zgjidhni një skedar audio deri në 10 MB.',
  'own.micRefused': 'Mikrofoni nuk u lejua.',
  'own.cloned': '{name} (i klonuar)',
  'own.onServer': '{name} (në serverin tuaj)',
  'own.kept': 'incizimi mbahet këtu',
  'own.deleteAsk':
    'Të fshihet {name}? Incizimi fshihet këtu dhe serverit tuaj i kërkohet ta fshijë zërin.',
  'own.deleted': '{name} u fshi, këtu dhe në serverin tuaj.',
  'own.deletedNamed': '{name} u hoq nga lista; zëri mbetet në serverin tuaj.',
  'own.deleteUnreached':
    '{name} u fshi këtu, por serveri juaj nuk u përgjigj: zëri mund të jetë ende atje.',
  'dv.title': 'Zëri juaj në këtë pajisje',
  'dv.lead':
    'Bëni një zë nga disa sekonda të klipit tuaj dhe dëgjoni përgjigjet me të - bëhet këtu, në çipin grafik, nga Chatterbox. Klipi mbetet në këtë pajisje dhe nuk dërgohet kurrë askund. Vetëm anglisht.',
  'dv.leadMany':
    'Bëni një zë nga disa sekonda të klipit tuaj dhe dëgjoni përgjigjet me të - bëhet këtu, në çipin grafik, nga Chatterbox. Klipi mbetet në këtë pajisje dhe nuk dërgohet kurrë askund.',
  'dv.model': 'Modeli që bën zërin',
  'dv.clipReady': 'Klipi është gati ({size}). Mbetet në këtë pajisje.',
  'dv.created': 'Zëri {name} është gati. Zgjidhni «{option}» te Leximi me zë, më lart.',
  'dv.notKept': 'Zëri nuk u bë: ky shfletues nuk mundi ta ruante klipin.',
  'dv.deleted': '{name} dhe klipi i tij u fshinë nga kjo pajisje.',
  'dv.deleteAsk': 'Të fshihet {name} dhe klipi i tij nga kjo pajisje?',
  'common.cancel': 'Anulo',
  'common.close': 'Mbyll',
  'common.delete': 'Fshi',
  'common.dismiss': 'Mbyll',
  'common.working': 'Po punoj…',
  'tune.title': 'Cilësime të imëta',
  'tune.openFor': 'Cilësime të imëta për {model}',
  'tune.lead':
    'Të avancuara. Aplikacioni i cakton vetë të gjitha këto: ndryshoni një fushë vetëm kur ky model nuk punon mirë. Çdo fushë thotë çfarë jep Auto.',
  'tune.optAuto': 'Auto',
  'tune.save': 'Ruaj',
  'tune.reset': 'Kthe në Auto',
  'tune.resetAll': 'Kthe gjithçka në Auto',
  'tune.errNumber': 'Shkruani një numër të plotë.',
  'tune.errRange': 'Përdorni një numër nga {min} deri në {max}.',
  'tune.window': 'Dritarja e kontekstit (token)',
  'tune.windowNote':
    'Sa lexon modeli njëherësh. Biseda përshtatet me të dhe ngjeshet para se të mbushet.',
  'tune.srcProvider': 'Auto: ~{tokens} (nga ofruesi).',
  'tune.srcAssumed':
    'Auto: ~{tokens} (e supozuar: serveri nuk jep asnjë). Vendosni dritaren me të cilën e ekzekuton serveri.',
  'tune.srcDevice': '{tokens} (në këtë pajisje: e cakton modeli, jo këtu).',
  'tune.windowClamped':
    'Ofruesi jep ~{tokens}: një dritare më e madhe do të refuzohej, prandaj përdoret ~{tokens}.',
  'tune.thinking': 'Të menduarit',
  'tune.thinkingNote':
    'Tokenët e të menduarit paguhen si dalje: një nivel më i lartë ndihmon në detyra të vështira, kushton më shumë dhe zgjat më shumë.',
  'tune.thinkAutoOn': 'Auto: ky model mendon vetë si parazgjedhje.',
  'tune.thinkAutoOff': 'Auto: nuk kërkohet asgjë; vendos ofruesi.',
  'tune.optOff': 'Fikur',
  'tune.optLow': 'I ulët',
  'tune.optMedium': 'Mesatar',
  'tune.optHigh': 'I lartë',
  'tune.optBudget': 'Një buxhet tokenësh',
  'tune.budget': 'Buxheti i të menduarit (token)',
  'tune.budgetNote':
    'Anthropic dhe Gemini pranojnë një buxhet të saktë; ofruesit e tjerë mendojnë në nivelin I lartë.',
  'tune.budgetTooBig': 'Ky buxhet nuk nxë (duhet të jetë nën {tokens}): përdoret «{high}».',
  'tune.cap': 'Kufiri i daljes së një thirrjeje (token)',
  'tune.capNote':
    'Sa më shumë që mund të shkruajë një thirrje. Një përgjigje ose skedar i gjatë kërkon më shumë.',
  'tune.capAuto':
    'Auto: rreth {answer} për një përgjigje dhe {step} për një hap (një pjesë e dritares).',
  'tune.capAutoThinks': 'Auto: pa kufi ndërsa modeli mendon – vlen kufiri i ofruesit.',
  'tune.capClamped': 'Mbi dritaren (~{tokens}): përdoret ~{tokens}.',
  'tune.tools': 'Thirrjet e veglave',
  'tune.toolsNote':
    'Vendase: thirrjet e funksioneve të vetë modelit. Përmes udhëzimeve: JSON në tekst, që çdo model di ta shkruajë.',
  'tune.toolsAuto': 'Auto: {way}.',
  'adv.title': 'Të avancuara',
  'adv.lead':
    'Si punon agjenti me një përgjigje. Auto është ajo që aplikacioni bën vetë; ndryshojini vetëm kur duhet.',
  'adv.compaction': 'Ngjesh bisedat e gjata',
  'adv.compactionNote':
    'Para se dritarja të mbushet, pjesa e mëparshme përmblidhet. Fikur: një bisedë e gjatë ndalet kur nuk nxë më.',
  'adv.threshold': 'Ngjesh në (% të dritares)',
  'adv.thresholdAuto':
    'Auto: {value}%. Më i ulët ngjesh më herët, gjë që kushton një përmbledhje më shpesh.',
  'adv.summariser': 'Kush shkruan përmbledhjet',
  'adv.summariserAuto': 'Auto: modeli që shkruan përgjigjet ({model}).',
  'adv.loopNote':
    'Kufijtë e një përgjigjeje. Një ekzekutim që arrin një kufi ndalet në hapin tjetër dhe përsëri përgjigjet.',
  'adv.maxPlanSteps': 'Hapa në një plan',
  'adv.maxIterations': 'Hapa të ekzekutuar për përgjigje',
  'adv.maxRevisions': 'Rishikime të planit për përgjigje',
  'adv.maxToolCalls': 'Thirrje veglash për përgjigje',
  'adv.helpersPerRun': 'Modele të tjera për përgjigje',
  'adv.stepTimeout': 'Kufiri kohor i një hapi (sekonda)',
  'adv.maxTotalTokens': 'Buxheti i tokenëve për përgjigje',
  'adv.auto': 'Auto: {value}',
  'adv.noLimit': 'pa kufi',
  'device.title': 'Modele në këtë pajisje',
  'device.lead':
    'Modele që punojnë në këtë shfletues, në këtë pajisje. Secili shkarkohet një herë - nga Hugging Face, kodi i modeleve të bisedës edhe nga GitHub - dhe pastaj punon edhe pa lidhje.',
  'device.chatNote':
    'Punon në çipin grafik të pajisjes (WebGPU). Më i vogël dhe më i ngadaltë se modelet në re, me kujtesë të shkurtër të bisedës. Vetëm bisedë - pa figura, kërkim në ueb apo zë përmes tij.',
  'device.checking': 'Po kontrollojmë çfarë mund të ekzekutojë kjo pajisje…',
  'device.noWebgpu':
    'Modelet që kanë nevojë për çipin grafik - modelet e bisedës dhe Whisper large v3 turbo - nuk mund të punojnë në këtë shfletues: nuk ka WebGPU. E kanë Chrome dhe Edge të rinj, si edhe Safari 26. Nuk u shkarkua asgjë. Të folurit në tekst dhe kërkimi sipas kuptimit, më poshtë, punojnë edhe pa të.',
  'device.noAdapter':
    'Modelet që kanë nevojë për çipin grafik - modelet e bisedës dhe Whisper large v3 turbo - nuk mund të punojnë këtu: ky shfletues ka WebGPU, por asnjë çip grafik që mund ta përdorë (ndoshta është i fikur, ose çipi nuk mbështetet). Nuk u shkarkua asgjë. Të folurit në tekst dhe kërkimi sipas kuptimit, më poshtë, punojnë edhe pa të.',
  'device.memoryUnknown':
    'Ky shfletues nuk tregon sa memorie ka pajisja, prandaj ofrohen vetëm modelet që kanë nevojë për jo më shumë se {limit} memorie grafike.',
  'device.size': 'Shkarkim {size} · kërkon {memory} memorie grafike',
  'device.bits': 'version {bits}-bit',
  'device.window1k': 'kujtesë e shkurtër: 1024 tokenë',
  'device.math32': 'versioni për çipa grafikë pa numra 16-bit',
  'device.noF16':
    'Jo në këtë pajisje: çipi i saj grafik nuk ka numrat 16-bit që i duhen këtij versioni.',
  'device.tooBig': 'Shumë i madh për memorien e kësaj pajisjeje.',
  'device.window': 'kontekst ~{window} tokenë në këtë pajisje',
  'device.windowTooSmall':
    'Jo për bisedë: dritarja e tij prej ~{window} tokenësh është shumë e vogël për udhëzimet dhe mjetet e asistentit (i duhen {need}).',
  'device.windowMemory':
    'Jo për bisedë në këtë pajisje: memoria e saj grafike mban për këtë model vetëm një dritare prej ~{window} tokenësh, ndërsa asistentit i duhen {need}.',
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
  'mem.lessonSaved': 'U mësua',
  'mem.lessonUpdated': 'Mësimi u përditësua',
  'mem.lessonForgotten': 'Mësimi u harrua',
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
  'mem.err.forget': 'Nuk u fshi dot. Provoni sërish.',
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
  'pick.model': 'Modeli',
  'pick.choose': 'Zgjidhni një model…',
  'pick.checking': 'Po kontrollohet…',
  'pick.downloaded': 'Shkarkuar',
  'pick.download': 'Shkarko · {size}',
  'pick.downloading': 'Po shkarkohet {percent}%',
  'pick.needsDownload': 'Duhet shkarkuar · {size}',
  'pick.unavailable': 'Nuk është i disponueshëm në këtë pajisje: {reason}',
  'pick.why.noWebgpu': 'pa WebGPU',
  'pick.why.noF16': 'pa shader-f16',
  'pick.why.memory': 'shumë pak memorie',
  'pick.why.memoryUnknown': 'shfletuesi nuk e tregon memorien e tij',
  'pick.why.unsupported': 'ky shfletues nuk mund ta ekzekutojë',
  'pick.why.notChat': 'nuk është i përshtatshëm për bisedë',
  'pick.redownload': 'Shkarko përsëri · {size}',
  'pick.needsNote':
    '{model} nuk është më në këtë pajisje (fshirë ose pastruar nga shfletuesi). Asgjë tjetër nuk përdoret në vend të tij: shkarkojeni përsëri ose zgjidhni një tjetër.',
  'pick.manage': 'Menaxho shkarkimet',
  'pick.keep': 'Mbaj zgjedhjen aktuale',
  'pick.deviceLead':
    'Modelet në këtë pajisje janë falas, dhe ajo me të cilën punojnë mbetet këtu. Një model që ende nuk është shkarkuar tregon së pari madhësinë, licencën dhe burimin, dhe zgjidhet sapo të përfundojë shkarkimi.',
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
  'od.consentImages':
    '{size} nga Hugging Face (huggingface.co), ruhet në këtë shfletues në këtë pajisje. Punon këtu, në çipin grafik: përshkrimet e figurave tuaja nuk dërgohen askund, dhe është falas. Bën një figurë katrore 384 × 384 piksel në disa minuta. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt. Figura që bën vazhdon si çdo figurë: te modeli i bisedës, nëse ai lexon figura.',
  'od.consentImagesCpu':
    '{size} nga Hugging Face (huggingface.co), ruhet në këtë shfletues në këtë pajisje. Punon këtu, në procesor: përshkrimet e figurave tuaja nuk dërgohen askund, dhe është falas. Bën një figurë katrore 512 × 512 piksel në disa minuta. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt. Figura që bën vazhdon si çdo figurë: te modeli i bisedës, nëse ai lexon figura.',
  'od.consentImages512':
    '{size} nga Hugging Face (huggingface.co), ruhet në këtë shfletues në këtë pajisje. Punon këtu, në çipin grafik: përshkrimet e figurave tuaja nuk dërgohen askund, dhe është falas. Bën një figurë katrore 512 × 512 piksel në disa minuta. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt. Figura që bën vazhdon si çdo figurë: te modeli i bisedës, nëse ai lexon figura.',
  'od.consentImages1024':
    '{size} nga Hugging Face (huggingface.co), ruhet në këtë shfletues në këtë pajisje. Punon këtu, në çipin grafik: përshkrimet e figurave tuaja nuk dërgohen askund, dhe është falas. Bën një figurë katrore 1024 × 1024 piksel në disa minuta. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt. Figura që bën vazhdon si çdo figurë: te modeli i bisedës, nëse ai lexon figura.',
  'od.consentSpeech':
    '{size} nga Hugging Face (huggingface.co), ruhet në këtë shfletues në këtë pajisje. Punon këtu, në çipin grafik: klipi juaj dhe teksti që lexon nuk dërgohen askund, dhe është falas. Flet vetëm anglisht. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt.',
  'od.consentSpeechMany':
    '{size} nga Hugging Face (huggingface.co), ruhet në këtë shfletues në këtë pajisje. Punon këtu, në çipin grafik: klipi juaj dhe teksti që lexon nuk dërgohen askund, dhe është falas. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt.',
  'od.consentReader':
    '{size} nga Hugging Face (huggingface.co), ruhen në këtë shfletues në këtë pajisje. Punon këtu: teksti që lexon nuk dërgohet askund dhe është falas. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt.',
  'od.license': 'Licenca: {license}.',
  'od.imageLicence':
    '{license}: çdo përdorim i ligjshëm, edhe tregtar, por jo përdorimet që ndalon Shtojca A - mes tyre përdorimi ushtarak, dëmtimi i të miturve, ngacmimi, dezinformimi dhe diskriminimi.',
  'od.imageLicenceRail':
    '{license}: çdo përdorim i ligjshëm, edhe tregtar, por jo përdorimet që ndalon Shtojca A - mes tyre dëmtimi i të miturve, ngacmimi, dezinformimi dhe diskriminimi.',
  'od.imageLicenceGemma':
    '{license}; koduesi i tij i tekstit, Gemma 2, sipas Kushteve të përdorimit të Gemma: çdo përdorim i ligjshëm, edhe tregtar, por jo përdorimet që ndalon Politika e saj e përdorimit të ndaluar - mes tyre dëmtimi i të miturve, ngacmimi, dezinformimi, imitimi i të tjerëve dhe përmbajtja seksuale eksplicite.',
  'od.ttsLicence':
    '{license}: çdo përdorim i ligjshëm, edhe tregtar, por jo përdorimet që ndalon Shtojca A - mes tyre dëmtimi i të miturve, dezinformimi, ngacmimi, paraqitja si dikush tjetër pa pëlqimin e tij dhe paraqitja e zërit të tij si jo i krijuar nga makina.',
  'od.heavy':
    'Një model i madh për këtë pajisje: në një iPhone, ose në një pajisje me pak memorie, shfletuesi mund ta mbyllë skedën ndërsa punon. Provojeni fillimisht me diçka të shkurtër.',
  'od.download': 'Shkarko ({size})',
  'od.start': 'Shkarko modelin ({size})…',
  'od.semNote':
    'Tekstin e skedarëve dhe bisedave të indeksuara e kthen në vektorë {model} në këtë pajisje: për këtë nuk dërgohet asgjë dhe është falas. Ajo që gjen një kërkim shkon prapë te modeli i bisedës, si me çdo ofrues. Herën e parë zgjat pak.',
  'od.semSwitchAsk':
    'Të kalohet te {model} në këtë pajisje? I gjithë indeksi juaj shndërrohet sërish në vektorë prej tij - nuk dërgohet asgjë, por merr kohë - dhe vektorët e bërë deri tani fshihen.',
  'od.semSwitch': 'Kalo dhe bëji sërish',
  'od.first': 'Shkarkoni fillimisht modelin për ta ndezur.',
  'od.sttModel': 'Modeli në këtë pajisje',
  'od.sttNote':
    'Zërin tuaj e kthen në tekst Whisper në këtë pajisje: regjistrimi nuk dërgohet dhe është falas; teksti shkon pastaj te modeli i bisedës si gjithçka që shkruani. Whisper merr gjuhën e aplikacionit ({language}) dhe nuk dallon tjetër: për të diktuar në një gjuhë tjetër, ndërroni gjuhën e aplikacionit ({where}) ose zgjidhni një ofrues. Whisper base është më i shpejtë; Whisper small gabon më pak (në rusisht rreth gjysma), por është tri herë më i madh në shkarkim dhe në punë.',
  'od.sttMissing': 'modeli nuk është në këtë pajisje (shkarkojeni te Cilësimet → Zëri)',
  'od.sttFailed':
    'modeli në këtë pajisje nuk mundi të punojë (ndoshta shfletuesit i mungon memoria)',
  'od.sttTimeout': 'modeli në këtë pajisje zgjati shumë dhe u ndal',
  'od.sttAbsent':
    'Njohja e të folurit është vendosur në këtë pajisje, por {model} nuk është këtu - u fshi, e pastroi shfletuesi ose kjo është një pajisje tjetër. Shkarkojeni më poshtë ose zgjidhni një ofrues: deri atëherë nuk ka njohje të të folurit.',
  'od.offline': 'Punon pa rrjet: modeli dhe mjedisi i tij i ekzekutimit ruhen këtu.',
  'od.gpuOnly':
    '{model} punon vetëm në çipin grafik (WebGPU), dhe ky shfletues nuk ka asnjë që mund ta përdorë: nuk ofrohet këtu - në procesor do të ishte shumë i ngadaltë. Zgjidhni një model tjetër.',
  'od.gpuFirst':
    'Punon në çipin grafik (WebGPU), me mjedisin e vet të ekzekutimit ({size}) nga ky sajt: shkarkohet me modelin e parë që ka nevojë për të dhe ruhet bashkë me të.',
  'od.sttGpu':
    'Whisper large v3 turbo bën më pak gabime nga të tria; punon në çipin grafik (WebGPU) dhe është shkarkimi më i madh ({size}).',
  'od.englishOnly': 'Vetëm anglisht',
  'od.languages': 'Gjuhët: {list}',
  'od.languagesMany': 'Rreth 100 gjuhë',
  'od.attribution': 'Atribuimi: {text}',
  'od.f16Only':
    '{model} kërkon llogaritje 16-bit në çipin grafik (shader-f16), që ky nuk e ka: nuk ofrohet këtu. Zgjidhni një model tjetër.',
  'od.gpuMemoryUnsure':
    '{model} kërkon rreth {memory} memorie grafike, gjë që ky shfletues nuk mund ta kontrollojë para shkarkimit: në një çip grafik më të dobët mund të mos niset.',
  'od.sttNoteEnglish':
    'Zërin tuaj e kthen në tekst {model} në këtë pajisje: regjistrimi nuk dërgohet dhe është falas; teksti shkon pastaj te modeli i bisedës si gjithçka që shkruani. {model} kupton vetëm anglisht: për një gjuhë tjetër, zgjidhni një model tjetër ose një ofrues.',
  'od.sttNoteGiven':
    'Zërin tuaj e kthen në tekst {model} në këtë pajisje: regjistrimi nuk dërgohet dhe është falas; teksti shkon pastaj te modeli i bisedës si gjithçka që shkruani. {model} merr gjuhën e aplikacionit ({language}) dhe nuk dallon tjetër: për të diktuar në një gjuhë tjetër, ndërroni gjuhën e aplikacionit ({where}) ose zgjidhni një ofrues.',
  'od.sttNoteAuto':
    'Zërin tuaj e kthen në tekst {model} në këtë pajisje: regjistrimi nuk dërgohet dhe është falas; teksti shkon pastaj te modeli i bisedës si gjithçka që shkruani. {model} e gjen vetë gjuhën, ndër ato që rendit rreshti i tij.',
  'od.sttMore': 'Modele të tjera të të folurit në tekst',
  'od.ttsMore': 'Modele zëri në këtë pajisje',
  'od.mayEvict':
    'Shfletuesi mund ta heqë kur pajisjes i mbaron hapësira - dhe Safari, për një sajt që nuk është shtuar në Ekranin bazë, pas 7 ditësh pa vizitë. Mund të shkarkohet përsëri.',
  'od.noSpace':
    'Nuk ka hapësirë të mjaftueshme: shfletuesi i lë këtij sajti {free} dhe modeli kërkon {size}. Lironi hapësirë ose zgjidhni një ofrues.',
  'od.deleteAskSearch':
    'Të fshihet {model} ({size}) nga kjo pajisje? Kërkimi sipas kuptimit fiket dhe vektorët e tij fshihen. Mund ta shkarkoni përsëri dhe ta ndizni.',
  'od.deleteAskVoice':
    'Të fshihet {model} ({size}) nga kjo pajisje? Njohja e të folurit në këtë pajisje ndalon derisa ta shkarkoni përsëri - asnjë ofrues nuk e merr përsipër.',
  'od.deleteAskImages':
    'Të fshihet {model} ({size}) nga kjo pajisje? Figurat në këtë pajisje ndalen derisa ta shkarkoni përsëri - asnjë ofrues nuk e zë vendin.',
  'od.deleteAskSpeech':
    'Të fshihet {model} ({size}) nga kjo pajisje? Zërat tuaj në këtë pajisje ndalojnë së lexuari derisa ta shkarkoni përsëri; lexon zëri i pajisjes.',
  'od.deleteAskReader':
    'Të fshihet {model} ({size}) nga kjo pajisje? Ndalon së lexuari me zë derisa ta shkarkoni sërish; në vend të tij lexon zëri i pajisjes.',
  'od.cloneFailed': 'zëri juaj në këtë pajisje nuk mundi ta lexonte (mund të mungojë memoria)',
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
  'mcp.mode.autopilot': 'Auto',
  'mcp.mode.askWrites': 'Pyet',
  'mcp.mode.askAll': 'Pyet gjithmonë',
  'mcp.mode.readOnly': 'Vetëm lexim',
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
  'outdated.data':
    'Të dhënat tuaja janë ende këtu, në këtë pajisje. I ka marrë përsipër një version më i ri i aplikacionit dhe kjo faqe më e vjetër nuk mund t’i lexojë. Ringarkoni për të marrë versionin më të ri.',
  'outdated.still':
    'Ky është ende versioni i vjetër. Mbyllni skedat dhe dritaret e tjera të aplikacionit, sigurohuni që jeni në linjë, pastaj ringarkoni.',
  'app.crashed': 'Diçka shkoi keq në këtë ekran.',
  'app.resetChat': 'Rivendosni këtë bisedë',
  'pwa.offline':
    'Jeni jashtë linje. Aplikacioni hapet edhe pa rrjet, por përgjigjet kërkojnë lidhje me ofruesin.',
  'dec.title': 'Vendime',
  'dec.lead':
    'Një model i vogël e i shpejtë u përgjigjet pyetjeve të mbyllura të agjentit - a i duhet një mesazhi një plan, a ka mbaruar puna - dhe ia lë ato modelit të bisedës kur nuk është i sigurt.',
  'dec.off': 'Joaktiv',
  'dec.sends':
    'Çdo pyetje - mesazhi juaj, plani, rezultatet deri tani - shkon te {provider} me çelësin tuaj.',
  'dec.sendsServer':
    'Çdo pyetje shkon te serveri juaj {provider}, i cili duhet të kthejë probabilitetet e token-ave (logprobs); një që nuk e bën nuk përdoret.',
  'dec.sendsDevice':
    'Përgjigjet në këtë pajisje: nuk dërgohet asgjë. Një klasifikues i vogël - përgjigjet vetëm kur është i sigurt.',
  'od.consentDecisions':
    '{size} nga Hugging Face (huggingface.co), të ruajtura në këtë shfletues në këtë pajisje. Punon këtu: ajo që lexon nuk dërgohet askund për këtë. U përgjigjet pyetjeve të mbyllura të agjentit vetëm kur është i sigurt dhe pjesën tjetër ia lë modelit të bisedës. Mjedisi i tij i ekzekutimit ({runtime}) vjen nga ky sajt.',
  'od.deleteAskDecisions':
    'Të fshihet {model} ({size}) nga kjo pajisje? Vendimet në këtë pajisje ndalen derisa ta shkarkoni përsëri.',
  'self.chatModel': 'Modeli i bisedës',
  'self.roleModel': 'Modeli: {role}',
  'self.skill': 'Aftësia: {name}',
  'self.connectMcp': 'Lidh një server MCP',
  'self.connectMcpText':
    'Shton një server sipas adresës. Çelësin ose hyrjen i shkruani vetë, në aplikacion.',
  'self.connectMcpNote':
    'Lidhni vetëm një server të cilit i besoni: përgjigjet e tij shkojnë te modeli.',
  'self.serverOff': 'Çaktivizo një server MCP',
  'self.serverOffText': 'Serveri mbetet në listë; asistenti nuk i merr më mjetet e tij.',
  'self.server': 'Serveri',
  'self.connectProvider': 'Hap formularin për lidhjen e një ofruesi',
  'self.connectProviderText': 'Çelësin e shkruani vetë atje; asistenti nuk e sheh.',
  'self.provider': 'Ofruesi',
  'self.openSettings': 'Hap një faqe cilësimesh',
  'self.openSettingsText': 'E shfaq faqen; vetvetiu nuk ndryshon asgjë.',
  'self.page': 'Faqja',
  'self.toolsWhere':
    'Çdo ndryshim e shihni para se të bëhet. Rregullohet te skeda “Serverët MCP”, te “Cilësimet e aplikacionit”.',
}

export default sq
