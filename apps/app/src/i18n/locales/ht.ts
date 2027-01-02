import type { Catalog } from '../en.ts'

/** Kreyòl ayisyen. Ak "ou". Not reviewed by a native speaker yet (LOCALE_META.reviewed: false). */
const ht: Catalog = {
  'onb.title': 'Asistan ou, dirèkteman nan navigatè a',
  'onb.lead':
    'Konekte yon founisè modèl ak pwòp kle API ou. Kle a chifre epi li rete sou aparèy sa a, e se sèlman founisè sa a yo voye l bay.',
  'onb.pick': 'Chwazi yon founisè',
  'onb.more': 'Ou ka konekte lòt founisè pita nan paramèt yo.',
  'prov.google': 'Modèl Gemini. Gen yon plan gratis.',
  'prov.anthropic': 'Modèl Claude.',
  'prov.openai': 'Modèl GPT.',
  'prov.openrouter': 'Yon sèl kle pou modèl anpil konpayi.',
  'prov.deepseek': 'Modèl DeepSeek yo.',
  'prov.qwen': 'Modèl Qwen ki soti nan Alibaba Cloud.',
  'prov.kimi': 'Modèl Kimi ki soti nan Moonshot AI.',
  'prov.cloudflareGateway':
    'Cloudflare AI Gateway ou: modèl anpil founisè sou yon sèl adrès, ak imaj epi vwa ki soti nan Workers AI.',
  'prov.local':
    'Pwòp sèvè ou yo ki konpatib ak OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, yon pòtay: youn oswa plizyè, pou chat, imaj oswa vwa. Anjeneral san kle; sou òdinatè sa a, anyen pa kite òdinatè a.',
  'prov.localName': 'Sèvè ou (konpatib ak OpenAI)',
  'srv.add': 'Ajoute yon sèvè',
  'srv.edit': 'Modifye',
  'srv.editTitle': 'Modifye {server}',
  'srv.rowBlurb': 'Pwòp sèvè ou ki konpatib ak OpenAI.',
  'srv.removeConfirm':
    'Retire {server}? Adrès li, kle li, antèt anplis yo, lis modèl yo ak pwòp vwa li yo efase sou aparèy sa a, epi vwa ki te fèt sou li yo efase sou sèvè a kote API li kapab.',
  'srv.name': 'Non',
  'srv.nameHint': 'Kijan aplikasyon an rele sèvè sa a, pa egzanp “Ollama” oswa “Imaj”.',
  'srv.nameTaken': 'Yon lòt nan sèvè ou yo deja gen non sa a.',
  'srv.addressHelp':
    'https:// mache ak nenpòt lame. http:// senp mache sèlman ak localhost ak 127.0.0.1: paj sa a chaje an https, epi navigatè a bloke demann li yo pou nenpòt lòt adrès http (kontni melanje).',
  'srv.keepSecret':
    'Kite l vid pou kenbe valè ki anrejistre a. Li rete sèlman toutotan adrès la pa chanje.',
  'srv.headerName': 'Non antèt la',
  'srv.headerValue': 'Valè',
  'srv.headerAdd': 'Ajoute yon antèt',
  'srv.headerRemove': 'Retire antèt sa a',
  'prov.webllmName': 'Chat sou aparèy sa a',
  'prov.webllm':
    'Yon modèl chat nan navigatè ou, ou telechaje yon sèl fwa nan Hugging Face ak GitHub: pa gen kle, e sa ou ekri l rete sou aparèy la. Chat sèlman - pa gen imaj, rechèch sou entènèt oswa vwa atravè l.',
  'key.title': 'Konekte {provider}',
  'key.apiKey': 'Kle API',
  'key.getKey': 'Ki kote pou w jwenn yon kle',
  'key.show': 'Montre',
  'key.hide': 'Kache',
  'key.connect': 'Konekte',
  'key.checking': 'N ap verifye…',
  'key.back': 'Retounen',
  'key.note':
    'Pou verifye kle a, aplikasyon an mande founisè a lis modèl li yo. Apre sa, kle a anrejistre chifre nan navigatè sa a.',
  'key.required': 'Ranpli chan sa a.',
  'key.region': 'Rejyon',
  'key.regionHint': 'Yon kle mache sèlman nan rejyon kote li te kreye a.',
  'key.baseUrl': 'Adrès sèvè a',
  'key.baseUrlHint': 'Adrès li konpatib ak OpenAI. http senp sèlman sou localhost oswa 127.0.0.1.',
  'key.baseUrlHintApp': 'Adrès li konpatib ak OpenAI.',
  'key.plainHttp': 'http senp: kle a ak chat la vwayaje sou rezo sa a san chifreman.',
  'key.apiKeyOptional': 'Kle API (si w vle)',
  'key.apiKeyOptionalHint': 'Sèlman si sèvè a mande youn. Li voye sèlman nan adrès sa a.',
  'key.window': 'Fenèt kontèks (token)',
  'key.windowHint':
    'Mete fenèt sèvè a te demare avè l la (èd ki anba a di kijan). Vid: sa sèvè a bay, sinon 4 096.',
  'key.tools': 'Apèl zouti',
  'key.toolsHint': 'Si w pa sèten, kite premye a: li mache ak nenpòt modèl.',
  'key.images': 'Imaj',
  'key.imageModel': 'Modèl imaj (si ou vle)',
  'key.imageModelHint':
    'Modèl sou sèvè w la ki fè imaj (POST /v1/images/generations). Vid: yo chèche nan lis li youn ki gen sa nan non li.',
  'key.imageEdits': 'Imaj referans',
  'key.speechModel': 'Modèl pawòl (si ou vle)',
  'key.speechModelHint':
    'Modèl sèvè w la itilize pou li fò (POST /v1/audio/speech), pa egzanp tts-1-hd. Vid: yo chèche nan lis li youn ki gen sa nan non li.',
  'key.headers': 'Antèt anplis (opsyonèl)',
  'key.headersHint':
    'Yo voye yo sèlman bay adrès sèvè sa a - pa egzanp CF-Access-Client-Id ak CF-Access-Client-Secret pou yon pòtay dèyè Cloudflare Access. Yon pòtay konsa dwe pèmèt orijin sit sa a tou nan paramèt CORS li.',
  'cfg.address': 'Adrès pasrèl la',
  'cfg.addressHint':
    'Adrès pasrèl ou sou pwòp domèn ou, pa egzanp https://ai.example.com - avèk oswa san /compat.',
  'cfg.token': 'Jeton pasrèl la (si ou vle)',
  'cfg.tokenHint':
    'Sèlman pou yon pasrèl ki mande otantifikasyon: AI Gateway → pasrèl ou → Settings → Authenticated Gateway → Create token. Yo voye l kòm cf-aig-authorization.',
  'cfg.accessId': 'Cloudflare Access: Client ID (si ou vle)',
  'cfg.accessIdHint':
    'Sèlman pou yon pasrèl ki dèyè Cloudflare Access: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (si ou vle)',
  'cfg.accessSecretHint':
    'Yo montre l yon sèl fwa, lè jeton sèvis la kreye. Ranpli toulede chan Access yo, oswa okenn.',
  'cfg.imageModel': 'Modèl imaj (si ou vle)',
  'cfg.imageModelHint':
    'ID yon modèl Workers AI, pa egzanp @cf/black-forest-labs/flux-1-schnell. Lis pasrèl la pa gen okenn modèl imaj, kidonk yo ofri kèk modèl ki konnen kanmenm.',
  'cfg.help':
    'Sèvi ak yon pasrèl sou pwòp domèn ou (AI Gateway → pasrèl ou → Domains) ki pèmèt {origin}. Yon navigatè pa ka rele gateway.ai.cloudflare.com: li pa kite yon lòt sit li repons li yo.',
  'cfg.docs': 'Dokimantasyon Cloudflare AI Gateway',
  'region.international': 'Entènasyonal',
  'region.singapore': 'Entènasyonal (Sengapou)',
  'region.china': 'Lachin',
  'region.beijing': 'Lachin (Beijing)',
  'opt.toolsPrompted': 'Atravè enstriksyon (nenpòt modèl)',
  'opt.toolsNative': 'Apèl fonksyon natif',
  'opt.imagesNo': 'Modèl yo li tèks sèlman',
  'opt.imagesYes': 'Modèl yo li imaj tou',
  'opt.editsNo': 'Sèlman apati yon deskripsyon',
  'opt.editsYes': 'Apati imaj ou yo tou (/v1/images/edits)',
  'local.note':
    'Pou tcheke adrès la, aplikasyon an mande sèvè a lis modèl li yo. Apre sa, adrès la ak kle a anrejistre ankripte nan navigatè sa a.',
  'local.test': 'Teste koneksyon an',
  'local.testing': 'N ap teste…',
  'local.testOk': 'Sèvè ki nan {url} reponn. Modèl: {count} - {models}',
  'local.testImages': 'Fè imaj: {models}',
  'local.help.title': 'Kijan pou lanse sèvè w pou paj sa a',
  'local.help.intro':
    'Aplikasyon an rele sèvè a dirèkteman sot nan paj sa a: anyen pa pase nan men lòt moun. Lanse sèvè a, kite l aksepte paj sa a ({origin}), epi antre adrès li anwo a.',
  'local.help.address': 'Adrès:',
  'local.help.allow': 'Kite l aksepte paj sa a:',
  'local.help.ollamaMac': 'Aplikasyon macOS: kouri sa a, epi relanse Ollama:',
  'local.help.ollamaLinux':
    'Sèvis Linux: kouri systemctl edit ollama.service, ajoute liy sa a anba [Service], apre sa systemctl daemon-reload epi relanse Ollama:',
  'local.help.lmstudioApp':
    'Nan aplikasyon an: Developer → Server Settings → Enable CORS. Oswa lanse sèvè a konsa:',
  'local.help.llamaNote':
    'Li aksepte tout paj sof si l ap mache ak --tools, --agent oswa MCP; nouvo vèsyon yo koute sou pò 9931.',
  'local.help.window':
    'Mete fenèt kontèks sèvè a itilize vrèman (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge ak Firefox ka mande si sit sa a ka rive sou aparèy rezo w yo: pèmèt li.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) pa kite yon sit rive sou yon sèvè nan òdinatè w: sèvi ak Chrome, Edge oswa Firefox.',
  'local.help.lan':
    'Navigatè yo ak politik sekirite aplikasyon an refize yon sèvè sou yon lòt òdinatè nan rezo w (http://192.168…): ba li yon adrès https.',
  'local.help.more': 'Plis nan gid aplikasyon an',
  'err.unauthorized': 'Founisè a pa aksepte kle a ({status}). Verifye ou kopye l nèt.',
  'err.forbidden': 'Kle a pa gen aksè nan sa (403). Verifye pèmisyon li yo.',
  'err.rateLimited': 'Founisè a refize pou kounye a (429): twòp demann, oswa kota a fini.',
  'err.noBalance':
    'Founisè a refize: balans kont lan fini ({status}). Rechaje li kay founisè a epi eseye ankò.',
  'err.contentFilter':
    'Filtè kontni founisè a refize demann sa a ({status}). Di li yon lòt jan epi eseye ankò.',
  'err.notFound': 'Founisè a pa konnen adrès sa a (404).',
  'err.server': 'Founisè a reponn ak yon erè ({status}). Eseye ankò nan yon ti moman.',
  'err.network':
    'Nou pa t ka jwenn founisè a. Verifye koneksyon an; yon ekstansyon navigatè ka bloke demann lan tou.',
  'err.offline': 'Ou pa konekte ak entènèt. Konekte epi eseye ankò.',
  'err.noModels': 'Kle a mache, men founisè a pa gen okenn modèl chat ki ka rele zouti.',
  'err.badResponse': 'Founisè a reponn yon fason aplikasyon an pa t ap tann.',
  'err.invalidCredential':
    'Kèk enfòmasyon pa nan fòm founisè a itilize a. Verifye yo epi eseye ankò.',
  'err.localUnreachable':
    'Anyen pa reponn nan {url}. Tcheke si sèvè a ap mache sou adrès ak pò sa a. Nan Safari yon sit pa ka rive sou òdinatè w: sèvi ak Chrome, Edge oswa Firefox.',
  'err.localCors':
    'Sèvè nan {url} reponn men li refize paj sa a (CORS). Kite l aksepte {origin} - {fix} - epi relanse l.',
  'err.localBlocked':
    'Navigatè a pa kite sit sa a rive sou {url}. Pèmèt aksè nan rezo w oswa aparèy sa a nan paramèt sit la (bò ba adrès la), epi eseye ankò.',
  'err.localUrlInvalid':
    'Sa a pa yon adrès sèvè. Antre yon adrès tankou http://localhost:11434/v1.',
  'err.localUrlScheme': 'Se sèlman adrès http:// ak https:// ou ka itilize.',
  'err.localUrlInsecure':
    'http senp mache sèlman sou localhost oswa 127.0.0.1 (òdinatè sa a): lòt kote navigatè yo refize l depi yon paj https, epi politik sekirite aplikasyon an tou. Pou yon sèvè sou yon lòt òdinatè, sèvi ak https.',
  'err.localUrlUserinfo':
    'Pa mete non itilizatè oswa modpas nan adrès la: antre kle a nan pwòp chan pa l.',
  'err.localUrlQuery': 'Antre adrès la san ? ni #.',
  'err.localUrlOutside':
    'Aplikasyon an pa voye okenn demann deyò adrès sèvè a ({base}): se sèlman adrès sa a ki resevwa kle a.',
  'err.localImageElsewhere':
    'Sèvè w la reponn ak yon imaj nan yon lòt adrès. Aplikasyon an pran imaj sèlman nan sèvè a menm.',
  'err.localWindow': 'Fenèt kontèks la se yon kantite token, apati 2 048.',
  'err.localNoModels':
    'Sèvè a reponn, men li pa bay okenn modèl ki ka sèvi - ni pou chat, ni pou imaj, ni pou vwa. Chaje youn anvan (pa egzanp ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access bezwen ni Client ID ni Client Secret. Ranpli toulede, oswa kite toulede vid.',
  'err.cfHost':
    'Yon navigatè pa ka rele gateway.ai.cloudflare.com: li pa kite {origin} li repons li yo (CORS). Sèvi ak yon pasrèl sou pwòp domèn ou (AI Gateway → pasrèl ou → Domains).',
  'err.cfCors':
    'Pasrèl la nan {url} reponn men li refize paj sa a (CORS). Li dwe pèmèt {origin}. Si li dèyè Cloudflare Access, tcheke Client ID ak Client Secret tou.',
  'err.cfUnreachable': 'Anyen pa reponn nan {url}. Tcheke adrès pasrèl la ak koneksyon ou.',
  'err.cfRefused':
    'Pasrèl la refize aksè ({status}). Tcheke jeton pasrèl la, ak Client ID ak Client Secret Cloudflare Access la.',
  'err.cfUrlInvalid': 'Sa a pa adrès yon pasrèl. Antre youn tankou https://ai.example.com.',
  'err.cfModel': 'Modèl imaj la se yon ID Workers AI, tankou @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Antèt sa a pa ka voye: {name}. Sèvi ak yon non senp (lèt, chif, tirè) navigatè a pèmèt, ak yon valè sou yon sèl liy.',
  'err.serverSaid': '{server} reponn ak yon erè ({status}): «{message}»',
  'err.localRun':
    'Sèvè ou pa reponn. Verifye li toujou ap mache epi li aksepte paj sa a (Paramèt → Founisè).',
  'err.run':
    'Repons lan pa t ka fini. Eseye ankò; si sa kontinye rive, verifye founisè a ak modèl li yo nan paramèt yo.',
  'err.runContext':
    'Konvèsasyon sa a twò long pou {model} (fenèt li se ~{window} token), menm avèk pati anvan an rezime. Kòmanse yon nouvo chat, oswa chwazi yon modèl ki gen yon fenèt pi gwo.',
  'err.runContextNoSize':
    'Konvèsasyon sa a twò long pou fenèt {model}, menm avèk pati anvan an rezime. Kòmanse yon nouvo chat, oswa chwazi yon modèl ki gen yon fenèt pi gwo.',
  'err.runOverhead':
    'Sèlman enstriksyon ak zouti ajan an bezwen anviwon {tokens} token, plis pase sa fenèt {model} ka kenbe. Chwazi yon modèl ki gen yon fenèt pi gwo, oswa fèmen kèk sèvè MCP ak konpetans.',
  'err.runNoPlan':
    '{model} pa swiv fòma ajan an: li pa ekri okenn plan ajan an ka li. Eseye ankò, oswa chwazi yon modèl ki pi fò.',
  'err.runCutOff':
    '{model} te koupe nan {tokens} token anvan li fini plan li. Chwazi yon modèl ki pi fò, oswa youn ki gen yon fenèt pi gwo.',
  'err.runCutAssumed':
    '{model} te koupe nan {tokens} token anvan li fini plan li: pati pa li nan yon fenèt {window} token aplikasyon an te sipoze paske {server} pa bay okenn. Si sèvè a itilize yon fenèt pi gwo pou li, mete l nan reglaj fen modèl sa a.',
  'err.runNoAnswer': '{model} pa ekri okenn repons. Eseye ankò, oswa chwazi yon modèl ki pi fò.',
  'err.toolsRefused':
    '{server} refize apèl zouti pou {model}. Nan Paramèt → Founisè, mete apèl zouti li yo sou “Atravè enstriksyon”, oswa chwazi yon lòt modèl.',
  'tiers.title': 'Modèl yo',
  'tiers.providerTitle': 'Modèl {provider} yo',
  'tiers.lead': 'Nou chwazi yo pou ou nan sa {provider} ofri. Ou ka chanje nenpòt nan yo.',
  'tiers.leadAll':
    'Nou chwazi yo pou ou nan sa founisè ou yo ofri. Chak wòl ka nenpòt modèl nenpòt nan yo.',
  'tiers.providerLead':
    'Modèl {provider} bay chak wòl. Chwazi youn nan modèl li yo pou sèvi ak li pou wòl sa a.',
  'tiers.allRoles': 'Wòl yo nan tout founisè yo',
  'tiers.smart': 'Entèlijan',
  'tiers.smartHint': 'Li planifye travay la epi li ekri repons lan.',
  'tiers.medium': 'Balanse',
  'tiers.mediumHint': 'Li fè pi fò nan travay la.',
  'tiers.cheap': 'Rapid',
  'tiers.single':
    'Chat la sèvi ak {model} pou tout bagay. Twa sa yo aplike ankò lè ou chwazi “Otomatik” nan chat la.',
  'tiers.cheapHint': 'Etap senp yo, pou pi ba pri a.',
  'tiers.thinkingHint': 'Chwa ou fè nan chat la gen priyorite.',
  'tiers.thinkingDevice': 'Sou aparèy sa a: se modèl la ki fikse li, pa isit la.',
  'tiers.acrossHint':
    'Chak wòl chwazi nan tout founisè ou yo: pi fò a pou "Entèlijan", pi bon valè a pou "Balanse", pi bon mache a pou "Rapid". Chak apèl ale kay pwòp founisè li, ak pwòp kle li.',
  'tiers.fallback':
    'Chwa ou, {model} ({provider}), pa disponib kounye a, kidonk wòl sa a sèvi ak "Otomatik".',
  'tiers.inUse': 'Ap itilize',
  'tiers.inUseHere': 'Ap itilize',
  'tiers.inUseElsewhere': 'Ap itilize: {model} · {provider}',
  'tiers.auto': 'Otomatik',
  'tiers.chooseHere': 'Chwazi yon modèl…',
  'tiers.window': '{tokens} token kontèks',
  'tiers.count': { one: '{count} modèl ki bon', other: '{count} modèl ki bon' },
  'tiers.reused':
    'Founisè sa a gen mwens pase twa modèl ki bon, kidonk yon modèl jwe plis pase yon wòl.',
  'tiers.updated': 'Lis {date}',
  'tiers.refresh': 'Rafrechi lis la',
  'tiers.continue': 'Kòmanse pale',
  'use.title': 'Modèl k ap itilize',
  'use.lead':
    'Se sèlman modèl ki limen isit yo ki itilize: “Otomatik” chwazi pami yo, epi se yo sèlman ki parèt nan aplikasyon an. Yon gwoup ki limen pran tou modèl sèvè a ajoute ladan l.',
  'use.choose': 'Chwazi modèl',
  'use.needed': {
    one: '{server} ofri {count} modèl. Chwazi kilès aplikasyon an ka itilize. Jiskaske ou fè sa, se sèlman modèl ou te chwazi ou menm yo ki itilize.',
    other:
      '{server} ofri {count} modèl. Chwazi kilès aplikasyon an ka itilize. Jiskaske ou fè sa, se sèlman modèl ou te chwazi ou menm yo ki itilize.',
  },
  'use.noChat':
    'Okenn nan modèl k ap itilize sou {server} pa ka fè konvèsasyon. Chwazi ki modèl aplikasyon an ka itilize.',
  'use.allUsed': {
    one: '{count} modèl ap itilize',
    other: 'Tout {count} modèl yo ap itilize',
  },
  'use.some': 'Ap itilize: {used} sou {total}',
  'use.all': 'Tout',
  'use.none': 'Okenn',
  'use.group': 'Itilize tout modèl {group}',
  'use.model': 'Itilize {model}',
  'use.other': 'San gwoup',
  'use.count': '{used} sou {total}',
  'use.named': 'Mete nan paramèt sèvè a',
  'use.pinned': 'Toujou itilize: pou imaj ak vwa',
  'unavail.message': '{model} ({tier}) pa disponib ak kle sa a.',
  'unavail.noBalance': '{model} ({tier}): balans kont {provider} lan fini.',
  'unavail.refused': '{model} ({tier}): {provider} pa aksepte kle a.',
  'unavail.action': 'Chwazi yon lòt modèl',
  'reason.newest': '{family} ki pi nouvo a',
  'reason.newestPreview': '{family} ki pi nouvo a, yon vèsyon esè',
  'reason.cheapest': 'sa ki pi bon mache pami sa ki sèvi ak zouti',
  'reason.priciest': 'sa ki pi chè a, kidonk petèt sa ki pi kapab',
  'reason.middle': 'pri li ant de lòt yo',
  'reason.nearest': 'sa ki pi pre pami sa ki rete yo',
  'reason.reused': 'menm ak “{tier}”',
  'reason.only': 'sèl modèl ki bon an',
  'reason.override': 'chwa pa w',
  'reason.across': '{reason}, pi bon nan founisè ou yo pou wòl sa a',
  'chat.emptyTitle': 'Kijan m ka ede w?',
  'chat.voiceMessage': 'Mesaj vokal',
  'chat.notHere':
    'Konvèsasyon sa a pa sou aparèy sa a. Konvèsasyon yo rete nan navigatè kote yo te kreye yo: yon lyen pou youn louvri l sèlman la.',
  'chats.stops': 'Repons yo ap ekri toujou. Sa ap kanpe yo.',
  'chat.emptyLead':
    'Poze kesyon nan nenpòt lang. Pou repons egzak, tankou adisyon, dat oswa ranje yon lis, mwen ka lanse yon ti pwogram.',
  'chat.try1': 'Konbyen jou ki rete anvan ane a fini?',
  'chat.try2': 'Ranje lis sa a epi retire sa ki repete yo: pwa, pòm, fig, pòm, kiwi, pwa',
  'chat.try3': 'Ede m ekri yon refi janti pou yon envitasyon',
  'chat.orchestrate': 'Fè yon travay kòm yon graf ajan',
  'chat.orchestrateHint': 'Dekri travay la pou graf ajan yo.',
  'chat.orchestrateExample':
    'Konpare twa langaj pwogramasyon pou backend:\n1. Ranmase enfòmasyon sou langaj ki pi popilè yo\n2. Chwazi 3 premye yo, epi an menm tan chwazi kritè pou evalye yon langaj\n3. Evalye langaj ou chwazi yo an paralèl\n4. Fè kritik revize evalyasyon yo\n5. Mete rezilta a nan yon bèl tablo HTML',
  'chat.settings': 'Paramèt',
  'chat.provider': 'Founisè',
  'chat.auto': 'Otomatik',
  'chat.autoAcross': 'Otomatik nan tout founisè yo',
  'chat.autoAcrossShort': 'Otomatik · tout',
  'chat.thinkingFallback': 'Pa defo ({level} pa disponib pou modèl sa yo)',
  'chat.fitDone':
    'Chanje pou {model} (fenèt ~{window} token): {by} rezime konvèsasyon anvan an pou l ka anfòm.',
  'chat.fitTooLong':
    'Chanje pou {model} (fenèt ~{window} token): menm rezime pa {by}, konvèsasyon sa a twò long pou li. Kòmanse yon nouvo chat, oswa chwazi yon modèl ki gen yon fenèt pi gwo.',
  'chat.fitNone':
    'Konvèsasyon sa a twò long pou {model} (fenèt ~{window} token), e okenn modèl ki konekte pa t ka rezime l. Kòmanse yon nouvo chat, oswa chwazi yon modèl ki gen yon fenèt pi gwo.',
  'chat.runWindow': 'fenèt ~{tokens}',
  'chat.runWindowCompacted': 'fenèt ~{tokens} · konprese',
  'chat.fitOverhead':
    'Fenèt {model} (~{window} token) twò piti menm pou enstriksyon ak zouti asistan an sèlman (anviwon {tokens} token). Chwazi yon modèl ki gen yon fenèt pi gran.',
  'chat.fitOverheadDevice':
    'Fenèt {model} (~{window} token) twò piti pou enstriksyon ak zouti asistan an sou aparèy sa a (anviwon {tokens} token). Chwazi yon modèl ki gen yon fenèt pi gran.',
  'chat.noFileWritten': 'Pa gen okenn fichye ki te ekri nan repons sa a.',
  'chat.tooSmall': 'twò piti pou chat sa a',
  'chat.noToolCalls': 'zouti atravè enstriksyon',
  'models.showAll': 'Montre tout modèl yo',
  'models.hideUnfit': 'Kache modèl ki pa ka fè ajan an mache',
  'models.hiddenNote':
    'Modèl kache ki pa ka fè ajan an mache: {count}. Limen sa a pou wè yo ak rezon an; ou ka toujou chwazi youn.',
  'models.whyNotChat': 'se pa yon modèl chat',
  'models.whyNoTools': 'pa gen apèl zouti',
  'models.whyTooSmall': 'twò piti pou ajan an',
  'picker.title': 'Chwazi yon modèl',
  'picker.open': 'Chèche nan tout modèl yo…',
  'picker.search': 'Chèche modèl',
  'picker.pinned': 'Epengle',
  'picker.recent': 'Resan',
  'picker.pin': 'Epengle {model}',
  'picker.unpin': 'Retire {model}',
  'picker.none': 'Pa gen modèl ki koresponn ak “{query}”.',
  'picker.tools': 'zouti',
  'picker.vision': 'imaj',
  'chat.allModels': 'Tout modèl yo…',
  'files.add': 'Ajoute fichye',
  'files.downloadAll': 'Telechaje tout (.zip)',
  'files.clear': 'Efase tout fichye yo',
  'files.clearConfirm': 'Efase tout fichye yo sou aparèy sa a? Ou pa ka defèt sa.',
  'files.note': 'Fichye yo rete nan navigatè sa a. Asistan an ka li yo epi ekri lòt.',
  'files.tooLarge': '{name} pi gwo pase {mb} MB, kidonk li pa ajoute.',
  'files.tooManyPixels': '{name} gen plis pase {mp} megapiksèl, kidonk li pa ajoute.',
  'files.originalNotKept':
    '{name} pi gwo pase {mb} MB, kidonk se sèlman tèks li ki rete sou aparèy sa a - orijinal la pa anrejistre.',
  'files.quota': 'Navigatè sa a pa gen plas ankò pou {name}. Efase kèk fichye epi eseye ankò.',
  'files.failed': 'Nou pa t ka anrejistre {name}.',
  'files.zipTooLarge':
    'Fichye yo depase {mb} MB ansanm: se twòp pou yon sèl achiv nan navigatè sa a. Telechaje yo youn pa youn.',
  'files.zipFailed': 'Achiv la pa t kapab fèt.',
  'pdf.scanSeen': 'Eskanè · paj asistan an wè: {shown} sou {total}',
  'pdf.scanNoImages': 'Eskanè · modèl chat sa a pa ka li foto, kidonk asistan an pa ka wè l',
  'pdf.mixedSeen': 'Paj eskanè asistan an wè kòm foto: {shown} sou {pages}',
  'pdf.mixedNoImages': 'Paj eskanè modèl chat sa a pa ka li: {pages}',
  'pdf.scanReading': 'Ap li eskanè {name}: paj {page} sou {total}',
  'pdf.scanStop': 'Kanpe',
  'pdf.scanUnreadable': 'PDF sa a se yon eskanè, e pa gen okenn paj ladan l ki te ka li kòm foto.',
  'pdf.scanProtected':
    'PDF sa a pwoteje ak modpas oswa li gen restriksyon, kidonk paj eskane li yo pa ka li isit la. Yon kopi ki anrejistre san pwoteksyon (pa egzanp, enprime an PDF) ka li.',
  'pdf.scanStopped': 'Kanpe: anyen nan {name} pa te tache.',
  'pdf.failed': 'Nou pa t ka li PDF sa a. Li ka domaje, pwoteje ak yon modpas oswa twò gwo.',
  'att.noImages':
    'Modèl chat la pa ka li imaj. Chwazi yon lòt modèl nan Paramèt, oswa dekri imaj la ak mo.',
  'att.noFiles': 'Modèl chat la pa ka li kalite fichye sa a. Kole tèks li pito.',
  'img.title': 'Imaj',
  'img.lead':
    'Asistan an ka fè imaj ak yon modèl imaj yon founisè ki konekte. Chak imaj peye ak kle ou.',
  'img.leadOff':
    'Asistan an ka fè imaj ak yon modèl imaj yon founisè ki konekte (chak imaj peye ak kle ou), pwòp sèvè ou, oswa sou aparèy sa a.',
  'img.leadServer':
    'Asistan an fè imaj ak yon modèl imaj sèvè ou, {server}. Li mache la: okenn founisè pa fè kle ou peye pou sa.',
  'img.leadGateway':
    'Asistan an fè imaj ak yon modèl imaj Workers AI atravè Cloudflare AI Gateway ou. Cloudflare fè kont ou peye pou sa.',
  'img.leadDevice':
    'Asistan an fè imaj ak {model} sou aparèy sa a. Li mache isit la: gratis, epi san entènèt yon fwa modèl la telechaje.',
  'img.off': 'Etenn',
  'img.model': 'Modèl imaj',
  'img.auto': 'Otomatik: {model}',
  'img.none':
    'Okenn nan founisè ki konekte yo pa ka fè imaj isit la. Google AI, OpenAI, OpenRouter ak Cloudflare AI Gateway kapab.',
  'img.noModel': 'Kle {provider} sa a pa gen okenn modèl imaj.',
  'img.pictures': 'Lè m mande yon imaj',
  'img.picturesAsk': 'Mande m',
  'img.picturesGenerate': 'Toujou jenere',
  'img.picturesDraw': 'Toujou desinen',
  'img.picturesNote':
    '«Mande m»: yon fwa pa chat, asistan an mande si pou l jenere yon imaj (sa sèvi ak kota imaj kle sa a) oswa desinen l an SVG.',
  'img.picturesNoteServer':
    '«Mande m»: yon fwa pa chat, asistan an mande si pou l jenere yon imaj (se sèvè ou ki fè l) oswa desinen l an SVG.',
  'img.picturesNoteGateway':
    'Mande m: yon fwa pou chak chat, asistan an mande si pou l jenere yon imaj (pasrèl ou fè l, Cloudflare fè w peye) oswa desine l kòm SVG.',
  'img.picturesNoteDevice':
    '«Mande m»: yon fwa pa chat, asistan an mande si pou l jenere yon imaj (fèt sou aparèy sa a, gratis) oswa desinen l an SVG.',
  'img.deviceNote':
    'Se {model} ki fè imaj yo sou aparèy sa a: deskripsyon an pa voye okenn kote, epi li gratis. Yon imaj gen 384 × 384 piksèl epi li pran kèk minit; chat la montre kote li rive, ak Kanpe.',
  'img.deviceNoteCpu':
    'Se {model} ki fè imaj yo sou aparèy sa a: deskripsyon an pa voye okenn kote, epi li gratis. Yon imaj gen 512 × 512 piksèl epi li pran kèk minit; chat la montre kote li rive, ak Kanpe.',
  'img.deviceNote512':
    'Se {model} ki fè imaj yo sou aparèy sa a: deskripsyon an pa voye okenn kote, epi li gratis. Yon imaj gen 512 × 512 piksèl epi li pran kèk minit; chat la montre kote li rive, ak Kanpe.',
  'img.deviceNote1024':
    'Se {model} ki fè imaj yo sou aparèy sa a: deskripsyon an pa voye okenn kote, epi li gratis. Yon imaj gen 1024 × 1024 piksèl epi li pran kèk minit; chat la montre kote li rive, ak Kanpe.',
  'img.deviceOffer':
    'Ou ka fè imaj sou aparèy sa a tou, san founisè epi san voye anyen: telechaje {model} ({size}) anba a, apre sa chwazi “{option}” anlè a. Li mache sou chip grafik la epi li pran kèk minit pou chak imaj.',
  'img.deviceModel': 'Modèl sou aparèy sa a',
  'img.deviceOfferCpu':
    'Ou ka fè imaj sou aparèy sa a tou, san founisè epi san voye anyen: telechaje {model} ({size}) anba a, apre sa chwazi “{option}” anlè a. Li mache sou pwosesè a epi li pran kèk minit pou chak imaj.',
  'img.deviceAbsent':
    'Imaj yo dwe fèt sou aparèy sa a, men {model} pa la - yo efase l, navigatè a netwaye l, oswa se yon lòt aparèy. Telechaje l anba a, oswa chwazi yon founisè: jiska lè sa a pa gen imaj ki fèt.',
  'img.deviceMaking': 'N ap fè imaj la sou aparèy sa a: {percent}%',
  'img.deviceLoading': 'N ap chaje {model} sou aparèy sa a…',
  'img.references':
    'Pou yon imaj ou oswa yon bagay ou montre (yon foto ou tache, yon imaj nan fichye ou), asistan an voye imaj sa a bay {provider} ansanm ak deskripsyon an, pou rezilta a sanble l.',
  'img.noReferences':
    'Modèl imaj sa a travay ak mo sèlman: li pa ka sèvi ak yon foto ou tache, kidonk yon imaj ou p ap sanble w.',
  'img.refused': 'Imaj la pa fèt. {reason}',
  'search.title': 'Rechèch sou entènèt',
  'search.lead':
    'Asistan an ka chèche sou entènèt lè yon kesyon bezwen enfòmasyon ki ajou. Rezilta yo parèt anba etap li a epi repons lan site yo; yon rezilta louvri nan yon nouvo onglè. Aplikasyon an li menm pa telechaje okenn paj.',
  'search.on': 'Chèche sou entènèt',
  'search.model': 'Modèl ki fè rechèch la',
  'search.noModel': 'Kle {provider} sa a pa gen okenn modèl ki ka fè rechèch.',
  'search.sends':
    'Yon rechèch voye bay {provider} sèlman kesyon asistan an ekri a - pa janm konvèsasyon ou oswa fichye ou yo - avèk kle {provider} ou a.',
  'search.costGoogle':
    'Chak rechèch se yon ti apèl Gemini avèk Google Search. Nivo gratis Google la pèmèt anviwon 20 rechèch pa jou pou chak modèl ak kle; gen kèk modèl, ak kont ki pi nouvo, ki pa gen rechèch gratis.',
  'search.costAnthropic':
    'Anthropic fè peye 10 USD pou 1 000 rechèch. Yon administratè kont lan ka fèmen rechèch sou entènèt.',
  'search.costOpenai':
    'OpenAI fè peye 10 USD pou 1 000 rechèch avèk yon modèl ki rezone, 25 USD san li.',
  'search.costOpenrouter':
    'OpenRouter retire chak rechèch nan kredi ou (anviwon 0,007 USD avèk rechèch Exa), menm avèk yon modèl gratis.',
  'search.costKimi': 'Moonshot AI fè peye 0,005 USD pou chak rechèch.',
  'search.costQwen':
    'Model Studio fè peye chak rechèch: 10 USD pou 1 000 nan Singapou, anviwon 0,57 USD pou 1 000 nan Beijing.',
  'search.tokens':
    'Token modèl rechèch la vin anplis; yo konte nan konsomasyon repons lan, frè pou chak rechèch yo pa konte.',
  'search.failed':
    'Rechèch sou entènèt la pa t fèt ({model}). {reason} Repons lan kontinye san li.',
  'search.quota':
    'Kota rechèch modèl sa a sou kle sa a fini pou kounye a ({status}), oswa plan kle a pa genyen.',
  'search.notOffered':
    'Modèl sa a pa disponib pou kle sa a ({status}): chwazi yon lòt modèl pou rechèch la.',
  'search.disabled': 'Rechèch sou entènèt fèmen pou kont sa a; administratè li ka louvri l.',
  'search.action': 'Paramèt rechèch la',
  'voice.title': 'Vwa',
  'voice.lead': 'Pale olye de tape, epi koute repons yo.',
  'voice.stt': 'Vwa an tèks',
  'voice.sttNone':
    'Okenn nan founisè ou yo pa fè vwa vin tèks isit la (Google, OpenAI, OpenRouter ak Cloudflare AI Gateway fè l).',
  'voice.sttModel': 'Modèl vwa an tèks',
  'voice.sttSound':
    'Son an ale kay {provider} ak kle ou, sèlman lè ou sèvi ak mikwofòn nan oswa ou tache yon anrejistreman. Sa mikwofòn nan tande pa rete sou aparèy sa a.',
  'voice.sttCostOpenai': 'OpenAI fè peye pa minit odyo: anviwon $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google fè peye odyo a kòm token antre modèl la (anviwon 25 pa segonn); yon kle gratis gen yon limit chak jou.',
  'voice.sttCostOpenrouter':
    'Sou aparèy sa a, anrejistreman an vin tounen yon fichye WAV; OpenRouter pase l bay founisè modèl ou chwazi a, epi yo mande l ekri sèlman sa ki te di. Yo fakture l tankou antre odyo modèl sa a, ak pri OpenRouter bay pou li.',
  'voice.dictation': 'Dikte: mikwofòn ki nan bwat mesaj la',
  'voice.engine': 'Ki rekonèt li',
  'voice.engineProvider': '{provider}, ak kle pa ou',
  'voice.engineGateway': 'Cloudflare AI Gateway ou',
  'voice.engineBrowser': 'Sèvis vwa navigatè a menm',
  'voice.engineBrowserNote':
    'Avèk sèvis navigatè a, vwa ou ale kay moun ki fè navigatè a — Google nan Chrome, Apple nan Safari — pa kay yon founisè ou konekte.',
  'voice.readTitle': 'Li awotvwa',
  'voice.read': 'Yon bouton Koute sou chak repons',
  'voice.readBy': 'Ki li li',
  'voice.readDevice': 'Vwa aparèy sa a (gratis)',
  'voice.readDeviceNote':
    'Pifò nan vwa navigatè a sou aparèy sa a epi yo mache san entènèt; yon vwa sou entènèt (ki make) voye tèks la bay moun ki fè navigatè a.',
  'voice.online': 'sou entènèt',
  'voice.readProvider': 'Yon vwa {provider}',
  'voice.readClone': 'Vwa ou sou aparèy sa a',
  'voice.readModel': 'Yon modèl vwa sou aparèy sa a',
  'voice.cloneNote':
    '{voice} li angle sou aparèy sa a: anyen pa voye. Lòt lang yo, se vwa aparèy la anba a ki li yo. Premye moso a pran tan.',
  'voice.modelNote':
    '{model} li sou aparèy sa a ak vwa ou chwazi a: anyen pa voye, epi li gratis. Yon lang li pa genyen se vwa aparèy la anba a ki li l. Premye moso a pran yon ti tan.',
  'voice.cloneOther': 'Vwa ou sou aparèy sa a pale angle sèlman: se vwa aparèy la ki li sa a.',
  'voice.modelOther': '{model} pa pale lang sa a: se vwa aparèy la ki li l.',
  'voice.readSends': 'Tèks repons lan ale kay {provider} ak kle ou chak fwa ou peze Koute.',
  'voice.readSendsServer': 'Tèks repons lan ale sou sèvè ou, {provider}, chak fwa ou peze Koute.',
  'voice.readSendsGateway':
    'Tèks repons lan pase nan Cloudflare AI Gateway ou chak fwa ou peze Koute.',
  'voice.sttSoundGateway':
    'Son an pase nan Cloudflare AI Gateway ou, sèlman lè ou sèvi ak mikwofòn nan oswa ou tache yon anrejistreman. Sa mikwofòn nan tande pa rete sou aparèy sa a.',
  'voice.sttCostCloudflare':
    'Workers AI fè w peye pa minit odyo: anviwon $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI fè w peye dapre tèks li li: $0.015 (aura-1) oswa $0.030 (aura-2) pou chak mil karaktè.',
  'voice.ttsModel': 'Modèl tèks an vwa',
  'voice.ttsCostOpenai':
    'OpenAI fè peye pou tèks ki li a: anviwon $0.015 pa minit (gpt-4o-mini-tts), $15 pou chak milyon karaktè (tts-1).',
  'voice.ttsCostGoogle':
    'Google fè peye vwa a kòm token sòti modèl la; yon kle gratis gen yon limit chak jou.',
  'voice.voice': 'Vwa',
  'voice.voiceDefault': 'vwa navigatè a pa defo',
  'voice.noDeviceVoice': 'Navigatè sa a pa gen vwa pou lang sa a: repons yo li ak vwa pa defo li.',
  'voice.cannotRead':
    'Navigatè sa a pa ka li awotvwa. Chwazi vwa yon founisè, oswa yon lòt navigatè.',
  'voice.failed': 'Vwa an tèks pa mache: {reason}',
  'voice.ttsCostLocal': 'Gratis: se pwòp sèvè ou ki li l.',
  'voice.readFallback': 'Sèvè w la pa reponn, kidonk repons sa a li ak vwa aparèy sa a.',
  'voice.readReplaced':
    '{provider} pa gen vwa disponib kounye a, kidonk repons sa a li ak yon lòt vwa.',
  'voice.readFailed': 'Li awotvwa pa mache: {reason}',
  'voice.notTranscript':
    'Modèl la pa reponn ak yon transkripsyon sa ki te di: chwazi yon lòt modèl vwa an tèks nan Paramèt → Vwa.',
  'voice.unreadable': 'Navigatè sa a pa t ka li anrejistreman an.',
  'voice.tooLong': 'Anrejistreman an pi long pase 5 minit.',
  'voice.pendingStt':
    'Vwa an tèks se {model}, ki poko sou aparèy sa a: dikte ak mòd «Youn apre lòt» fèmen jiskaske ou telechaje l.',
  'voice.pendingRead':
    'Li awotvwa se {model}, ki poko sou aparèy sa a: jiskaske ou telechaje l, se vwa aparèy la ki li.',
  'voice.pendingSetup':
    '{model}, ou chwazi nan Paramèt → Vwa, pa ka mache sou aparèy sa a: chwazi yon lòt modèl la.',
  'voice.pendingAction': 'Paramèt vwa',
  'talk.title': 'Konvèsasyon',
  'talk.lead':
    'Pale san men: asistan an koute, li reponn byen fò epi li koute ankò. Sa ki di rete nan chat la kòm tèks. Son an pa sere.',
  'talk.on': 'Konvèsasyon ak vwa',
  'talk.way': 'Fason pou pale',
  'talk.wayLive': 'Difizyon Google AI',
  'talk.wayChain': 'Rekonesans ak lekti byen fò',
  'talk.price': 'Anviwon {price} pa minit',
  'talk.priceUnder': 'Mwens pase {price} pa minit',
  'talk.soundLive': 'Son an ale dirèkteman nan Google AI ak kle pa w, epi Google reponn byen fò.',
  'talk.soundSent': 'Son an voye bay {provider} ak kle pa w pou l ekri l an tèks.',
  'talk.soundServer': 'Son an voye sou sèvè pa w, {provider}, pou l ekri l an tèks.',
  'talk.soundGateway': 'Son an pase nan Cloudflare AI Gateway pa w pou l ekri l an tèks.',
  'talk.soundHere': 'Aparèy sa a rekonèt pawòl la, epi son li pa voye okenn kote.',
  'talk.readBy': '{provider} li repons yo byen fò epi li resevwa tèks yo.',
  'talk.readBrowser': 'Vwa navigatè w la li repons yo.',
  'talk.readHere': 'Yon modèl vwa sou aparèy sa a li repons yo.',
  'talk.none':
    'Pou pale isit la, konekte Google AI oswa yon founisè ki rekonèt pawòl, oswa telechaje yon modèl pawòl.',
  'talk.name': 'Non asistan an',
  'talk.nameHint': 'Ou ka rele l ak li. Vid: pa gen non.',
  'talk.silence': 'Fini apre silans pandan',
  'talk.max': 'Konvèsasyon ki pi long',
  'talk.minutes': '{count} min',
  'talk.strict': 'Yon wi ak vwa bezwen yon nimewo tou',
  'talk.strictHint':
    'Nan yon konvèsasyon, di “wi” ak nimewo ou tande a; youn apre lòt, se yon bouton sèlman ki pèmèt li.',
  'talk.needsPress': 'Se yon bouton sèlman ki pèmèt sa a: yon “wi” ak vwa pa ase.',
  'talk.bargeIn': 'Koupe lekti a ak vwa',
  'talk.bargeInOff': 'Etenn',
  'talk.bargeInOffHint': 'Mikwo a fèmen pandan y ap li yon repons. Bouton kanpe a fini lekti a.',
  'talk.bargeInAuto': 'Entèlijan',
  'talk.bargeInAutoHint':
    'Kontinye pale yon segonn oswa de pou kanpe lekti a, epi pale lè aplikasyon an ap koute: sa ou di pandan lekti a pa voye. Yon sèl ti mo kapab pa sifi, epi yon vwa ki apèn pi fò pase opalè a kapab pa kanpe li ditou. Avèk kèk vwa, tankou vwa aparèy la, li pa ka distenge vwa ou ak lekti a: lè sa a mikwo a rete fèmen. Lè son lekti a retounen ak anpil reta, tankou sou anpil opalè Bluetooth, vwa ou pa kanpe li: sèvi ak bouton pou kanpe a.',
  'talk.bargeInAlways': 'Toujou',
  'talk.bargeInAlwaysHint': 'Ak kas ekoutè. Sou oparlè, asistan an tande tèt li.',
  'talk.tasks': 'Plizyè bagay an menm tan',
  'talk.tasksHint':
    'Jiska 3 travay ap fèt nan background pandan w ap pale. Chak mande anvan li chanje yon bagay, epi ou ka mande kijan sa ap mache oswa kanpe l. Etenn: yon sèl bagay alafwa.',
  'talk.tasksHintOne':
    'Travay yo ap fèt nan background pandan w ap pale, youn alafwa: lòt yo ap tann tou pa yo. Chak mande anvan li chanje yon bagay, epi ou ka mande kijan sa ap mache oswa kanpe l.',
  'talk.taskTokens': 'Bidjè token pou travay yo',
  'talk.taskTokensHint':
    'Pou tout travay yon konvèsasyon ansanm. Lè li fini, yo mande w si pou yo kontinye.',
  'talk.tokens': '{tokens} token',
  'talk.tokensNone': 'San limit',
  'talk.autopilot': 'Pilòt otomatik nan konvèsasyon',
  'talk.autopilotHint':
    'Aksyon yo fèt san kesyon, menm sa ki pa ka defèt. Yon avètisman parèt yon fwa.',
  'talk.consentTitle': 'Voye son an bay {provider}?',
  'talk.consentKept': 'Son an pa sere. Sa ki te di vin mesaj òdinè nan chat la.',
  'talk.consentAllow': 'Pèmèt epi kòmanse',
  'talk.autoTitle': 'Ap mache sou pilòt otomatik',
  'talk.autoSoon': 'Li ap fèt apre anons lan si ou pa pale. Di “{stop}” pou anile.',
  'talk.autoIn': 'Li ap fèt nan {seconds} s si ou pa pale. Di “{stop}” pou anile.',
  'talk.stop': 'Sispann',
  'talk.errorKey': 'Kle {provider} a manke oswa yo refize l. Verifye l nan “Founisè”.',
  'talk.errorOffline': 'Ou pa sou entènèt. Yon konvèsasyon bezwen koneksyon.',
  'talk.errorStart': 'Konvèsasyon an pa t ka kòmanse.',
  'talk.modes':
    'Chak mòd vwa limen ak pwòp bouton pa l anba bwat mesaj la. Men sou kisa chak ap mache.',
  'talk.change': 'Chanje',
  'set.title': 'Paramèt',
  'set.back': 'Retounen nan chat la',
  'set.closeConfirm': 'Fèmen san anrejistre? Sa ou te tape nan fòm nan ap pèdi.',
  'set.language': 'Lang',
  'set.languageAuto': 'Otomatik: {language}',
  'set.appearance': 'Aparans',
  'set.appearanceStandard': 'Estanda',
  'set.appearanceGlass': 'Vit',
  'set.appearancePaper': 'Papye',
  'set.appearanceContrast': 'Gwo kontras',
  'set.appearanceNote':
    'Vit la vin solid poukont li lè aparèy ou mande mwens transparans oswa plis kontras.',
  'set.providers': 'Founisè yo',
  'set.operator': 'Li reponn nan chat la',
  'set.useForChat': 'Sèvi avè l nan chat la',
  'set.connected': 'Konekte',
  'set.connect': 'Konekte',
  'set.recheck': 'Verifye kle a',
  'set.replaceKey': 'Chanje kle a',
  'set.keyOk': 'Kle a mache.',
  'set.remove': 'Retire kle a',
  'set.removeConfirm': 'Retire kle {provider} sou aparèy sa a?',
  'set.models': 'Modèl yo',
  'set.subagents': 'Ajan asistan',
  'set.subagentsLead':
    'Asistan an ka lanse asistan pou kèk pati nan yon travay. Yo mache sou menm modèl yo, yo depanse bidjè chat sa a epi yo mande anvan yo fè chanjman, menm jan ak asistan an.',
  'set.tools': 'Zouti',
  'set.toolsLead': 'Sa asistan an ka fè poukont li. Etenn yon bagay, epi li pa p genyen li.',
  'set.runJs': 'Kouri JavaScript',
  'set.runJsLead': 'Kalkil egzak, dat ak analiz done. San aksè nan rezo a.',
  'set.runSql': 'Tablo SQL',
  'set.runSqlLead': 'Yon bazdone nan memwa pou total, gwoupman ak klasman. Li dire pou yon travay.',
  'set.workspace': 'Fichye',
  'set.workspaceLead':
    'Asistan an li fichye ou yo epi li anrejistre nouvo. Yo rete sou aparèy sa a. Lè ou etenn li, anyen pa efase.',
  'set.webFetch': 'Lekti sit yo',
  'set.webFetchLead': 'Asistan an louvri paj epi li li yo.',
  'set.hosts': 'Adrès sit la',
  'set.hostsNote':
    '{wildcard} kouvri soudomèn yo. Nan yon navigatè, se sèlman sit ki pèmèt sa a ou ka li.',
  'set.hostsNoteAccess':
    '{wildcard} kouvri soudomèn yo. Se sèlman sit ki pèmèt sa a, oswa kote ou bay ekstansyon an pèmisyon, ou ka li.',
  'set.hostsSecret': 'Sa sanble ak yon modpas oswa yon kle.',
  'set.onlyAllowed': 'Sèlman sa ki otorize',
  'set.anySite': 'Nenpòt',
  'set.anySiteWarn':
    'Asistan an ka li nenpòt sit piblik, epi yon paj ka gen tèks ki ekri pou dirije li.',
  'set.hostBad': 'Antre adrès yon sit, pa egzanp en.wikipedia.org.',
  'set.hostDuplicate': '{host} deja nan lis la.',
  'set.hostsFull': 'Lis la plen. Retire yon sit pou ajoute yon lòt.',
  'set.hostLast': 'Dènye sit la rete nan lis la. Pou pa li okenn sit, etenn lekti a.',
  'set.hostsAsk': 'Si w bezwen yon sit ki pa nan lis la, asistan an ap mande nan chat la.',
  'set.siteFromChat': 'ajoute apati chat la',
  'set.keyAdd': 'Ajoute yon kle',
  'set.keyAddSite': 'Ajoute yon sit ak kle',
  'set.keySites': 'Sit ki gen kle',
  'set.keyHeaders': 'Kle ajoute: {names}',
  'set.keyMissing': 'Kle a manke',
  'set.keyWrites': 'Ka chanje done',
  'set.keyListed': 'Sit la ap parèt poukont li nan lis sit yo otorize yo.',
  'set.keyHow': 'Kijan pou voye l',
  'set.keyBearer': 'Jeton Bearer',
  'set.keyCustom': 'Antèt pèsonèl',
  'set.keyToken': 'Jeton',
  'set.keySaved': 'Anrejistre',
  'set.keyReplace': 'Pou ranplase l, tape yon nouvo.',
  'set.keyPrivate': 'Asistan an pa wè kle a. Li ale sèlman sou {host}.',
  'set.keyPrivateSite': 'Asistan an pa wè kle a. Li ale sèlman sou sit sa a.',
  'set.keyCors': 'Isit la se sèlman sèvis ki aksepte demann ki soti nan yon navigatè ki mache.',
  'set.keyCorsAccess':
    'Pou yon sèvis ki pa aksepte demann ki soti nan yon navigatè, louvri sit li nan yon onglè epi bay ekstansyon an pèmisyon la.',
  'set.keyMoreHeader': 'Ajoute yon lòt antèt',
  'set.keyRemoveHeader': 'Retire antèt la',
  'set.keyWrite': 'Pèmèt chanje done',
  'set.keyWriteNote':
    'Sinon asistan an ka li sèlman. Chanjman yo konfime selon règ abityèl chat la.',
  'set.keyDeleteSite': 'Efase sit la',
  'set.keyDelete': 'Efase kle a',
  'set.keyDeleteAsk': 'Efase {host}? Kle li a ap efase tou.',
  'set.keyDeleteLast':
    '{host} se sèl sit ki otorize, kidonk li rete nan lis la. Se sèlman kle a ki efase.',
  'set.keyBadHost': 'Tape yon sèl adrès egzak, tankou api.example.com, san *.',
  'set.keyHasOne': '{host} gen yon kle deja.',
  'set.keyTooMany': 'Pa plis pase {max} sit ki ka gen kle.',
  'set.keyNoToken': 'Tape jeton an.',
  'set.keyNoName': 'Tape non antèt la.',
  'set.keyBadName': '{name} se pa yon non antèt.',
  'set.keyRefusedName': 'Yon navigatè pa kite ou mete {name}.',
  'set.keyTwice': '{name} parèt de fwa.',
  'set.keyNoValue': 'Tape valè antèt la.',
  'set.keyBadValue': 'Yon valè se yon sèl liy lèt laten, chif ak siy.',
  'set.keyManyHeaders': 'Pa plis pase {max} antèt pou yon sit.',
  'set.keyNotSaved': 'Nou pa t kapab anrejistre kle a.',
  'chat.siteBlocked':
    '{host} pa reponn navigatè a. Isit la se sèlman sèvis ki aksepte demann ki soti nan yon navigatè ki mache; sit la ka an pàn tou.',
  'chat.siteBlockedAccess':
    '{host} pa reponn. Si li pa aksepte demann ki soti nan yon navigatè, louvri l nan yon onglè epi bay ekstansyon an pèmisyon la; sit la ka an pàn tou.',
  'chat.siteBlockedWrite': 'Chanjman an ka fèt kanmenm: verifye sou sit la anvan ou eseye ankò.',
  'set.siteListFull':
    'Lis sit yo plen, kidonk {host} pa sove. Pou kounye a asistan an ka li l, epi l ap mande ankò pita.',
  'set.siteNotSaved':
    'Nou pa t ka ajoute {host} nan lis sit yo. Pou kounye a asistan an ka li l, epi l ap mande ankò pita.',
  'set.ask': 'Kesyon pou ou',
  'set.askLead': 'Asistan an ka mande ou lè yon bagay manke li.',
  'set.approvals': 'Apwobasyon',
  'set.approvalsLead': 'Kilè pou mande anvan yon aksyon. Menm chwa a chanje nan chat la.',
  'set.data': 'Done ou yo',
  'set.dataText':
    'Kle yo, chat yo ak paramèt yo rete nan navigatè sa a. Mesaj ou yo ale sèlman bay founisè ki gen modèl ki reponn nan chat la, chak ak pwòp kle li.',
  'set.dataFiles':
    'Fichye ou ajoute ak sa asistan an ekri yo rete nan navigatè sa a tou, epi yo efase ansanm ak tout rès la.',
  'set.deleteAll': 'Efase tout bagay sou aparèy sa a',
  'set.deleteAllText':
    'Retire kle ou yo, konvèsasyon yo, lis modèl yo ak paramèt ou yo nan navigatè sa a, ansanm ak kopi aplikasyon an san entènèt. Founisè yo pa kenbe anyen ladan yo.',
  'set.deleteAllConfirm':
    'Efase kle ou yo, konvèsasyon yo, lis modèl yo ak paramèt ou yo sou aparèy sa a? Ou pa ka defèt sa.',
  'legal.note': 'Gratis epi sous louvri, li bay jan li ye a, san garanti.',
  'legal.terms': 'Kondisyon itilizasyon',
  'legal.support': 'Sipòte pwojè a',
  'set.deleteAllGo': 'Efase tout',
  'set.deleteHeld':
    'Poko tout efase: done ou yo toujou ap sèvi. Fèmen lòt onglè ak fenèt aplikasyon an, epi efasman an ap fini poukont li.',
  'bk.backUpFirst': 'Fè yon sovgad anvan',
  'bk.title': 'Sovgad',
  'bk.lead':
    'Yon sèl fichye ak chat ou yo, paramèt ou yo, modèl ou chwazi yo, konpetans ou yo ak sèvè MCP ou yo – epi, si ou vle, fichye ou yo ak kle ou yo. Kenbe l andeyò navigatè sa a: nan Fichye, nan yon nwaj oswa sou yon òdinatè.',
  'bk.ios':
    'Sou iPhone ak iPad, chak kopi aplikasyon an sou ekran dakèy la gen pwòp kle li, pwòp chat li ak pwòp fichye li: yon kopi ou ajoute ankò kòmanse vid, epi lè ou retire yon kopi, sa l te genyen efase. Pou pase sou yon nouvo kopi, fè yon sovgad nan ansyen an epi restore l nan nouvo a.',
  'bk.last': 'Dènye sovgad: {date}',
  'bk.never': 'Dènye sovgad: poko janm',
  'bk.backUp': 'Fè yon sovgad',
  'bk.restore': 'Restore apati yon sovgad',
  'bk.start': 'Ou soti nan yon lòt kopi aplikasyon an? Restore sovgad li isit la.',
  'bk.includeFiles': 'Mete fichye yo ladan l',
  'bk.filesCount': 'Fichye: {count}, {size}',
  'bk.passphraseTitle': 'Kle (si ou vle)',
  'bk.passphrase': 'Fraz sekrè',
  'bk.passphraseAgain': 'Fraz sekrè a ankò',
  'bk.passphraseHint':
    'Omwen {min} karaktè. Kèk mo ki pa gen rapò youn ak lòt fasil pou sonje e difisil pou devine.',
  'bk.strength.weak': 'Fòs: fèb',
  'bk.strength.fair': 'Fòs: mwayen',
  'bk.strength.strong': 'Fòs: fò',
  'bk.noKeys':
    'San fraz sekrè, kle yo pa nan sovgad sa a – w ap antre yo ankò apre restorasyon an.',
  'bk.withKeys':
    'Kle ou yo ak valè antèt MCP yo ap antre nan sovgad la, chifre ak fraz sekrè sa a. San li pèsonn pa ka li yo, menm aplikasyon sa a pa kapab. Kenbe fraz sekrè a apa de fichye a.',
  'bk.oauthNote':
    'Koneksyon sou sèvè MCP yo pa janm nan yon sovgad: apre restorasyon an, konekte ankò.',
  'bk.download': 'Telechaje sovgad la',
  'bk.saved': 'Anrejistre kòm {name}. Kenbe l andeyò navigatè sa a.',
  'bk.err.short': 'Fraz sekrè a gen mwens pase {min} karaktè.',
  'bk.err.mismatch': 'De fraz sekrè yo pa menm.',
  'bk.err.files':
    'Fichye ou yo depase {mb} MB ansanm: twòp pou yon sèl sovgad. Retire mak la sou “Mete fichye yo ladan l”, oswa efase kèk fichye anvan.',
  'bk.err.failed': 'Nou pa t ka fè sovgad la. Anyen pa t anrejistre.',
  'bk.restoreLead':
    'Chwazi yon fichye sovgad aplikasyon sa a te fè. Anyen p ap ekri anvan ou wè sa ki ladan l.',
  'bk.choose': 'Chwazi fichye sovgad la',
  'bk.made': 'Fèt {date}.',
  'bk.part.chats': 'Chat: {count}',
  'bk.part.settings': 'Paramèt (pa ou yo ap ranplase)',
  'bk.part.settingsOver': 'Paramèt (sa ki nan sovgad la ranplase pa ou yo)',
  'bk.part.models': 'Modèl chwazi: {count}',
  'bk.part.skills': 'Konpetans: {count}',
  'bk.part.mcp': 'Sèvè MCP: {count}',
  'bk.part.memory': 'Nòt: {count}',
  'bk.part.lessons': 'Leson: {count}',
  'bk.part.bad': 'Pati sa a pa t pase verifikasyon yo, li rete deyò.',
  'bk.replaceSkills': 'Ranplase konpetans mwen ki gen menm non: {names}',
  'bk.fl.lead': 'Se aplikasyon Flutter la ki fè l. Sa aplikasyon sa a pa genyen rete deyò:',
  'bk.fl.chatSource': 'Chat ak yon ajan sou yon sèvè, yo tounen kòm chat òdinè: {count}',
  'bk.fl.skillBuiltin': 'Konpetans ki gen non yon konpetans entegre isit la: {count}',
  'bk.fl.sse': 'Sèvè MCP sou ansyen pwotokòl HTTP+SSE a: {count}',
  'bk.fl.deviceChat': 'Modèl chat sou aparèy sa a: telechaje youn isit la.',
  'bk.fl.backend': 'Sèvè ajan an: li pa yon founisè isit la.',
  'bk.fl.look': 'Aparans li: aplikasyon sa a kenbe pa l.',
  'bk.fl.server': 'Adrès sèvè ou a tounen sèlman ak kle yo.',
  'bk.fl.gateway': 'Adrès pasrèl la tounen sèlman ak kle yo.',
  'bk.fl.settings':
    'Pwòp bouton aplikasyon Flutter la, fenèt kontèks li ak kantite tou pa etap, vwa aparèy sa a ak modèl ki tape alamen yo.',
  'bk.fl.keysLeft': 'Kle ki pa gen founisè isit la, kite deyò: {count}',
  'bk.unread': 'Kite deyò, paske yon restorasyon pa ka pran yo: {count}',
  'bk.leftOut': 'Yo pa nan fichye a, paske yon restorasyon pa t ap pran yo ({count}): {names}',
  'bk.merge':
    'Chat ak fichye yo ajoute bò kote pa ou yo, epi anyen pa ou pa efase. Yon chat ki nan toude rete nan vèsyon ki pi resan an.',
  'bk.keysInside': 'Kle yo nan sovgad sa a, pwoteje ak yon fraz sekrè.',
  'bk.keysOutside': 'Kle yo pa nan sovgad sa a – w ap antre yo ankò.',
  'bk.keysPassphrase': 'Fraz sekrè sovgad la',
  'bk.restoreNow': 'Restore',
  'bk.restoreNoKeys': 'Restore san kle yo',
  'bk.err.notBackup': 'Fichye sa a se pa yon sovgad aplikasyon sa a.',
  'bk.err.damaged':
    'Sovgad sa a domaje oswa yo chanje l, kidonk nou pa ka li l. Anyen pa t restore.',
  'bk.err.tooLarge': 'Fichye sa a pi gwo pase yon sovgad aplikasyon sa a ka ye.',
  'bk.err.newer':
    'Se yon vèsyon aplikasyon an ki pi nouvo ki te fè sovgad sa a. Rechaje aplikasyon an pou mete l ajou, epi eseye ankò.',
  'bk.err.needPassphrase': 'Tape fraz sekrè sovgad la, oswa restore san kle yo.',
  'bk.err.passphrase': 'Fraz sekrè sa a pa louvri kle sovgad sa a. Anyen pa t restore.',
  'bk.err.write': 'nou pa t ka ekri pati sa a (eske espas la plen?), epi anyen ladan l pa t kenbe.',
  'bk.done': 'Restore fini. Rekòmanse aplikasyon an pou w wè tout bagay.',
  'bk.res.chats': 'Chat: ajoute {added}, mete ajou {updated}, kite jan yo te ye {kept}.',
  'bk.res.files':
    'Fichye: ajoute {added} ({renamed} ladan yo bò kote yon fichye ki gen menm non), te la deja {same}.',
  'bk.res.skills': 'Konpetans: ajoute {added}, ranplase {replaced}, pa ou yo kenbe {kept}.',
  'bk.res.mcp': 'Sèvè MCP: ajoute {added}, te la deja {kept}.',
  'bk.res.mcpAllow':
    'Sèvè MCP ki retabli yo remete “Toujou pèmèt” pou kèk nan zouti yo ({count}). Tcheke yo nan Paramèt, Sèvè MCP.',
  'bk.res.memory': 'Nòt: {added} ajoute, {kept} te deja la.',
  'bk.res.memoryFull': 'Nòt yo plen: {count} rete deyò.',
  'bk.res.lessons': 'Leson: {added} ajoute, {kept} te deja la.',
  'bk.res.lessonsFull': 'Leson yo plen: {count} rete deyò.',
  'bk.res.models': 'Modèl chwazi: restore.',
  'bk.res.settings': 'Paramèt: restore.',
  'bk.res.keys': 'Kle: restore {added}, kenbe {kept} (aparèy sa a gen pa l).',
  'bk.res.noKeys': 'Pa gen okenn kle ki restore: antre yo ankò nan Paramèt, Founisè yo.',
  'bk.res.signIn': 'Sèvè MCP ki mande koneksyon: konekte ankò nan Paramèt, Sèvè MCP.',
  'bk.res.noHeaders':
    'Sèvè MCP ki pa t gen valè antèt yo nan sovgad la pa ka konekte: retire yo epi ajoute yo ankò ak valè yo.',
  'bk.restart': 'Rekòmanse aplikasyon an',
  // ── skills and MCP servers ──
  'set.tabApp': 'Aplikasyon ak done',
  'own.title': 'Yon vwa pa w',
  'own.lead':
    'Yo ka li repons yo ak pwòp vwa ou: sèvè w la ({server}) fè l ak yon ti anrejistreman vwa w, oswa li itilize yon vwa li gen deja. Anrejistreman an ale sèlman nan sèvè sa a, nan {url}, e okenn lòt kote.',
  'own.needServer': 'Konekte “{server}” anvan (Paramèt → Founisè yo) pou ajoute yon vwa pa w.',
  'own.how': 'Kijan',
  'own.howVllm': 'Fè l ak yon anrejistreman (vLLM-Omni)',
  'own.howChatterbox': 'Fè l ak yon anrejistreman (Chatterbox TTS API)',
  'own.howNamed': 'Yon vwa sèvè mwen an gen deja',
  'own.name': 'Non vwa a',
  'own.nameHint': 'Lèt, chif, espas, pwen, tirè oswa soulinyen; jiska 40.',
  'own.errTaken': 'Ou gen yon vwa ak non sa a deja.',
  'own.consent': 'Sèvi ak pwòp vwa ou sèlman, oswa vwa yon moun ki ba w pèmisyon kopye l.',
  'own.chatHint': 'Oswa nan chat la: tache yon fichye odyo epi mande “fè vwa mwen ak sa a”.',
  'own.madeRecord': 'Vwa {name} fèt ak anrejistreman ou sou {server}.',
  'own.record': 'Anrejistre',
  'own.stop': 'Kanpe',
  'own.pick': 'Chwazi yon fichye odyo',
  'own.clipHint': 'Jiska {seconds} segonn, nan yon kote ki trankil; 10 MB pi plis.',
  'own.clipReady': 'Anrejistreman an pare ({size}). Li voye sèlman lè w fè vwa a.',
  'own.keep': 'Kenbe anrejistreman an sou aparèy sa a',
  'own.keepHint':
    'Fèmen: anrejistreman an disparèt lè vwa a fin fèt. Louvri: kenbe sèlman nan navigatè sa a (janm nan yon sovgad) epi efase ansanm ak vwa a.',
  'own.create': 'Fè vwa a',
  'own.add': 'Ajoute vwa a',
  'own.created': 'Vwa {name} pare. Chwazi l anwo a, anba Vwa.',
  'own.createdNotKept': 'Vwa {name} pare, men navigatè sa a pa t ka kenbe anrejistreman an.',
  'own.failed': 'Vwa a pa fèt. {reason}',
  'own.errName': 'Bay vwa a yon non: lèt, chif, espas, pwen, tirè oswa soulinyen, jiska 40.',
  'own.errClip': 'Anrejistre yon moso oswa chwazi yon fichye odyo jiska 10 MB.',
  'own.micRefused': 'Mikwo a pa t otorize.',
  'own.cloned': '{name} (klone)',
  'own.onServer': '{name} (sou sèvè w la)',
  'own.kept': 'anrejistreman kenbe isit la',
  'own.deleteAsk':
    'Efase {name}? Anrejistreman an efase isit la epi yo mande sèvè w la pou l efase vwa a.',
  'own.deleted': '{name} efase, isit la ak sou sèvè w la.',
  'own.deletedNamed': '{name} retire nan lis la; vwa a rete sou sèvè w la.',
  'own.deleteUnreached': '{name} efase isit la, men sèvè w la pa reponn: vwa a ka toujou la.',
  'dv.title': 'Vwa ou sou aparèy sa a',
  'dv.lead':
    'Fè yon vwa ak kèk segonn nan pwòp klip ou epi tande repons yo nan li - li fèt isit la, sou chip grafik la, pa Chatterbox. Klip la rete sou aparèy sa a epi li pa janm voye. Angle sèlman.',
  'dv.leadMany':
    'Fè yon vwa ak kèk segonn nan pwòp klip ou epi tande repons yo nan li - li fèt isit la, sou chip grafik la, pa Chatterbox. Klip la rete sou aparèy sa a epi li pa janm voye.',
  'dv.model': 'Modèl ki fè vwa a',
  'dv.clipReady': 'Klip la pare ({size}). Li rete sou aparèy sa a.',
  'dv.created': 'Vwa {name} la pare. Chwazi “{option}” anba Li awotvwa anlè a.',
  'dv.notKept': 'Vwa a pa fèt: navigatè sa a pa t ka kenbe klip la.',
  'dv.deleted': '{name} ak klip li efase sou aparèy sa a.',
  'dv.deleteAsk': 'Efase {name} ak klip li sou aparèy sa a?',
  'common.cancel': 'Anile',
  'common.close': 'Fèmen',
  'common.delete': 'Efase',
  'common.dismiss': 'Fèmen',
  'common.working': 'M ap travay…',
  'tune.title': 'Reglaj fen',
  'tune.openFor': 'Reglaj fen pou {model}',
  'tune.lead':
    'Avanse. Aplikasyon an regle tout bagay sa yo pou kont li: chanje yon chan sèlman si modèl sa a pa mache byen. Chak chan di sa Oto bay.',
  'tune.optAuto': 'Oto',
  'tune.save': 'Anrejistre',
  'tune.reset': 'Retounen sou Oto',
  'tune.resetAll': 'Remete tout sou Oto',
  'tune.errNumber': 'Tape yon nonm antye.',
  'tune.errRange': 'Sèvi ak yon nonm ant {min} ak {max}.',
  'tune.window': 'Fenèt kontèks (token)',
  'tune.windowNote':
    'Konbyen modèl la li an yon sèl fwa. Konvèsasyon an ajiste sou li epi li konprese anvan li plen.',
  'tune.srcProvider': 'Oto: ~{tokens} (soti nan founisè a).',
  'tune.srcAssumed':
    'Oto: ~{tokens} (sipoze: sèvè a pa bay okenn). Mete fenèt sèvè a itilize pou li.',
  'tune.srcDevice': '{tokens} (sou aparèy sa a: se modèl la ki fikse li, pa isit la).',
  'tune.windowClamped':
    'Founisè a bay ~{tokens}: yon fenèt pi gwo t ap refize, kidonk se ~{tokens} ki itilize.',
  'tune.thinking': 'Refleksyon',
  'tune.thinkingNote':
    'Token refleksyon yo peye tankou sòti: yon nivo pi wo ede nan travay difisil, li koute plis epi li pran plis tan.',
  'tune.thinkAutoOn': 'Oto: modèl sa a reflechi pou kont li pa defo.',
  'tune.thinkAutoOff': 'Oto: yo pa mande anyen; se founisè a ki deside.',
  'tune.optOff': 'Fèmen',
  'tune.optLow': 'Ba',
  'tune.optMedium': 'Mwayen',
  'tune.optHigh': 'Wo',
  'tune.optBudget': 'Yon bidjè token',
  'tune.budget': 'Bidjè refleksyon (token)',
  'tune.budgetNote':
    'Anthropic ak Gemini pran yon bidjè egzak; lòt founisè yo reflechi nan nivo Wo.',
  'tune.budgetTooBig': 'Bidjè sa a twò gwo (li dwe anba {tokens}): yo sèvi ak «{high}».',
  'tune.cap': 'Limit sòti yon apèl (token)',
  'tune.capNote': 'Pi plis yon apèl ka ekri. Yon repons oswa yon fichye long bezwen plis.',
  'tune.capAuto':
    'Oto: anviwon {answer} pou yon repons ak {step} pou yon etap (yon pati nan fenèt la).',
  'tune.capAutoThinks': 'Oto: pa gen limit pandan modèl la ap reflechi – limit founisè a aplike.',
  'tune.capClamped': 'Pi wo pase fenèt la (~{tokens}): se ~{tokens} ki itilize.',
  'tune.tools': 'Apèl zouti',
  'tune.toolsNote':
    'Natif: pwòp apèl fonksyon modèl la. Atravè enstriksyon: JSON nan tèks la, ke nenpòt modèl ka ekri.',
  'tune.toolsAuto': 'Oto: {way}.',
  'adv.title': 'Avanse',
  'adv.lead':
    'Kijan ajan an travay sou yon repons. Oto se sa aplikasyon an fè pou kont li; chanje sa yo sèlman lè w bezwen.',
  'adv.compaction': 'Konprese konvèsasyon long yo',
  'adv.compactionNote':
    'Anvan fenèt la plen, pati anvan an rezime. Fèmen: yon chat long kanpe lè li pa antre ankò.',
  'adv.threshold': 'Konprese a (% fenèt la)',
  'adv.thresholdAuto': 'Oto: {value}%. Pi ba konprese pi bonè, sa ki koute yon rezime pi souvan.',
  'adv.summariser': 'Kiyès ki ekri rezime yo',
  'adv.summariserAuto': 'Oto: modèl ki ekri repons yo ({model}).',
  'adv.loopNote':
    'Limit yon repons. Yon egzekisyon ki rive nan youn kanpe nan pwochen etap la epi li reponn kanmenm.',
  'adv.maxPlanSteps': 'Etap nan yon plan',
  'adv.maxIterations': 'Etap egzekite pou chak repons',
  'adv.maxRevisions': 'Revizyon plan pou chak repons',
  'adv.maxToolCalls': 'Apèl zouti pou chak repons',
  'adv.helpersPerRun': 'Lòt modèl pou chak repons',
  'adv.stepTimeout': 'Limit tan yon etap (segonn)',
  'adv.maxTotalTokens': 'Bidjè token pou chak repons',
  'adv.auto': 'Oto: {value}',
  'adv.noLimit': 'pa gen limit',
  'device.title': 'Modèl sou aparèy sa a',
  'device.lead':
    'Modèl ki mache nan navigatè sa a, sou aparèy sa a. Ou telechaje chak yon sèl fwa - nan Hugging Face, epi kòd modèl chat yo nan GitHub tou - epi apre sa li mache menm san entènèt.',
  'device.chatNote':
    'Li mache sou chip grafik aparèy la (WebGPU). Pi piti e pi dousman pase modèl nwaj yo, ak yon memwa kout sou chat la. Chat sèlman - pa gen imaj, rechèch sou entènèt oswa vwa atravè l.',
  'device.checking': 'N ap tcheke sa aparèy sa a ka fè mache…',
  'device.noWebgpu':
    'Modèl ki bezwen chip grafik la - modèl chat yo ak Whisper large v3 turbo - pa ka mache nan navigatè sa a: li pa gen WebGPU. Chrome ak Edge resan, ak Safari 26, genyen l. Anyen pa telechaje. Pawòl an tèks ak rechèch pa sans, anba a, mache san li.',
  'device.noAdapter':
    'Modèl ki bezwen chip grafik la - modèl chat yo ak Whisper large v3 turbo - pa ka mache isit la: navigatè sa a gen WebGPU, men li pa gen okenn chip grafik li gen dwa sèvi (petèt li etenn, oswa chip la pa sipòte). Anyen pa telechaje. Pawòl an tèks ak rechèch pa sans, anba a, mache san li.',
  'device.memoryUnknown':
    'Navigatè sa a pa di konbyen memwa aparèy la genyen, kidonk se sèlman modèl ki bezwen pi plis {limit} memwa grafik yo ofri.',
  'device.size': 'Telechajman {size} · bezwen {memory} memwa grafik',
  'device.bits': 'vèsyon {bits} bit',
  'device.window1k': 'memwa kout: 1 024 token',
  'device.math32': 'vèsyon pou chip grafik ki pa gen nonm 16 bit',
  'device.noF16': 'Pa sou aparèy sa a: chip grafik li a pa gen nonm 16 bit vèsyon sa a bezwen.',
  'device.tooBig': 'Twò gwo pou memwa aparèy sa a.',
  'device.window': 'kontèks ~{window} token sou aparèy sa a',
  'device.windowTooSmall':
    'Pa pou chat: fenèt li ki gen ~{window} token twò piti pou enstriksyon ak zouti asistan an (li bezwen {need}).',
  'device.windowMemory':
    'Pa pou chat sou aparèy sa a: memwa grafik li kenbe yon fenèt ~{window} token sèlman pou modèl sa a, epi asistan an bezwen {need}.',
  'device.unknownRow': 'Pa ofri isit la: navigatè a pa di si aparèy la gen ase memwa pou li.',
  'device.showAll': 'Montre tout modèl yo',
  'device.download': 'Telechaje',
  'device.resume': 'Kontinye telechajman an',
  'device.downloaded': 'Sou aparèy la',
  'device.partial': 'Telechaje an pati',
  'device.progress': 'Telechajman ak demaraj: {percent}%',
  'device.stop': 'Kanpe telechajman an',
  'device.stopped': 'Kanpe. Sa ki te telechaje rete sou aparèy la: kontinye a pran sèlman rès la.',
  'device.failed': 'Modèl la pa t ka demare sou aparèy sa a.',
  'device.failedNetwork':
    'Telechajman an koupe (koneksyon an, oswa sèvè a). Sa ki te telechaje kenbe: kontinye a pran sèlman rès la.',
  'device.failedGpu':
    'Chip grafik aparèy sa a pa t ka fè modèl la mache (twò piti memwa, oswa pa sipòte). Eseye yon pi piti.',
  'device.ready': '{model} pare: li reponn sou aparèy sa a.',
  'device.kept': 'Navigatè sa a kenbe modèl la jiskaske ou efase l.',
  'device.mayEvict':
    'Navigatè a pa pwomèt pou l kenbe l: lè aparèy la manke espas, li ka efase modèl la - lè sa a, telechaje l ankò la a.',
  'device.continue': 'Kontinye',
  'device.delete': 'Efase modèl la',
  'device.deleteConfirm':
    'Efase {model} sou aparèy sa a? Telechaje l ankò ap pran tout bagay ankò.',
  'device.consentTitle': 'Telechaje {model}?',
  'device.consentText':
    'Anviwon {size} ap telechaje soti nan {hosts} (fichye modèl la ak bibliyotèk li) epi rete sou aparèy sa a, nan navigatè sa a - sou yon koneksyon limite, sa koute done. Apre sa, modèl sa a reponn sou aparèy la: sa ou ekri l pa voye okenn kote. Aplikasyon an toujou voye sa ou aktive - modèl lòt founisè, sèvè MCP ou yo, rechèch sou entènèt. Ou ka efase modèl la la a nenpòt ki lè.',
  'device.consentRuntime':
    'Aplikasyon an kenbe motè chat li tou sou aparèy sa a ({size}), pou modèl la kontinye mache san entènèt apre aplikasyon an fin mete ajou. Li efase ansanm ak dènye modèl la.',
  'device.consentLicence': 'Lè ou telechaje l, ou aksepte lisans modèl la:',
  'device.licenceLabel': 'Lisans li:',
  'device.nonCommercial':
    'Pa pou itilizasyon komèsyal: lisans li pèmèt sèlman rechèch ak evalyasyon.',
  'device.commercialLimited':
    'Itilizasyon komèsyal sèlman pou òganizasyon ki fè mwens pase 10 milyon dola chak ane (dapre lisans li).',
  'device.licenceOnCard': 'li l sou fich modèl la',
  'device.consentOk': 'Telechaje {size}',
  'device.remove': 'Retire, ak modèl li yo',
  'device.removeConfirm':
    'Retire “Chat sou aparèy sa a” epi efase tout modèl ki telechaje sou aparèy sa a?',
  'mem.title': 'Memwa',
  'mem.lead':
    'Memwa pwòp asistan an, ki rete sou aparèy sa a. Se asistan an menm ki ekri l: nòt sou sa k ap ede nan yon chat pita – pwojè ou yo, desizyon ki pran, sa ou pito – ak leson sou fason pou fè bagay isit la. Nòt yo ale ak chak demann bay modèl ki reponn lan; yon leson sèlman lè asistan an chwazi l (anvan sa, se non li ak kilè li aplike sèlman). Chak chanjman parèt nan chat la ak "Anile", epi isit la ou ka korije oswa efase nenpòt bagay.',
  'mem.on': 'Sonje de yon chat a yon lòt',
  'mem.off':
    'Fèmen: asistan an pa li nòt ak leson li yo, epi li pa ekri lòt nouvo. Sa ki sove rete jiskaske ou efase l.',
  'mem.notesTitle': 'Sa asistan an sonje',
  'mem.notesLead':
    'Nòt li pran nan chat ou yo: pwojè ou yo, desizyon, preferans. Yo ale bay modèl la ak chak demann.',
  'mem.addOpen': 'Di asistan an sonje yon bagay',
  'mem.addLabel': 'Kisa li dwe sonje?',
  'mem.add': 'Ajoute',
  'mem.addHint':
    'Yon ti nòt kout, pa egzanp "Mwen sèvi ak sistèm metrik" oswa "Pwojè jaden an dwe fini an me". Jiska {max} karaktè.',
  'mem.count': 'Nòt: {count} sou {max}',
  'mem.none': 'Poko gen nòt. Asistan an ekri youn lè yon bagay ap ede nan yon chat pita.',
  'mem.byYou': 'Se ou ki di l · {date}',
  'mem.byAssistant': 'Se asistan an ki note l · {date}',
  'mem.edit': 'Modifye',
  'mem.editLabel': 'Nòt la',
  'mem.save': 'Sove',
  'mem.lessonsTitle': 'Sa li aprann',
  'mem.lessonsLead':
    'Leson li ekri pou tèt li: kijan pou fè yon kalite travay isit la, sa ki te mache. Modèl la wè non chak leson ak kilè li aplike; asistan an li yon leson lè li chwazi l.',
  'mem.lessonsCount': 'Leson: {count} sou {max}',
  'mem.lessonsNone': 'Poko gen leson. Asistan an ekri youn lè li jwenn kijan pou fè yon bagay.',
  'mem.lessonBy': 'Se asistan an ki ekri l · {date}',
  'mem.lessonRevised': 'Reekri, vèsyon {revision} · {date}',
  'mem.lessonFrom': 'Sous: {sources}',
  'mem.lessonSaved': 'Aprann',
  'mem.lessonUpdated': 'Leson mete ajou',
  'mem.lessonForgotten': 'Leson bliye',
  'mem.forgetAll': 'Bliye tout',
  'mem.forgetAllConfirm': 'Bliye tout nòt ak tout leson asistan an genyen? Ou pa ka anile sa.',
  'mem.data':
    'Nòt ak leson yo fè pati sovgad la kòm done, tankou chat ou yo: yo pa anba fraz sekrè a. "Efase tout bagay sou aparèy sa a" efase yo tou.',
  'mem.err.empty': 'Ekri nòt la anvan.',
  'mem.err.long': 'Yon nòt ka gen jiska {max} karaktè. Divize l an pi kout.',
  'mem.err.secret': 'Sa sanble ak yon modpas oswa yon kle. Memwa pa janm kenbe sa.',
  'mem.err.card': 'Sa sanble ak yon nimewo kat. Memwa pa janm kenbe sa.',
  'mem.err.duplicate': 'Sa a deja sonje.',
  'mem.err.full': 'Nòt yo plen. Efase youn pou fè plas.',
  'mem.err.missing': 'Nòt sa a pa nan memwa a ankò.',
  'mem.err.failed': 'Nou pa t kapab sove sa. Eseye ankò.',
  'mem.err.forget': 'Nou pa t kapab efase sa. Eseye ankò.',
  'mem.err.lessonsFull': 'Leson yo plen. Efase youn pou fè plas.',
  'mem.err.lessonChanged': 'Leson sa a chanje depi lè sa a: anyen pa anile.',
  'ks.title': 'Endèks memwa a: fichye ak chat ou yo',
  'ks.lead':
    'Asistan an ka jwenn bagay nan fichye tèks espas travay ou (nòt, Markdown, CSV, JSON, HTML), nan tèks PDF ou te tache yo ak nan ansyen chat ou yo, san ou pa di l kote yo ye. Endèks li chèche ladan l lan rete sou aparèy sa a sèlman e li pa koute anyen: se sèlman sa rechèch la jwenn ki ale bay modèl ki reponn lan, menm jan ak rès chat la. Fichye ki depase {max} MB yo pa ladan l.',
  'ks.scans':
    'Yon PDF eskanè pa gen tèks, kidonk li pa nan rechèch sa a: asistan an li paj li yo kòm foto nan chat kote ou te tache l la.',
  'ks.on': 'Chèche nan fichye ak chat mwen yo',
  'ks.off':
    'Etenn: asistan an pa ka chèche nan fichye ak chat ou yo, e yo efase endèks la sou aparèy sa a. Limen l pou yo bati l ankò.',
  'ks.semTitle': 'Rechèch pa sans',
  'ks.semLead':
    'Li jwenn sa ou vle di tou, pa sèlman mo ou tape yo: “fakti plonbye a” ka jwenn yon nòt sou “peman pou reparasyon tiyo a”. Li bezwen yon founisè ki konekte ki fè embeddings, oswa yon modèl ki telechaje sou aparèy sa a, epi li fèmen jiskaske ou limen l.',
  'ks.semOn': 'Rechèch pa sans',
  'ks.semNoProvider':
    'Okenn nan founisè ki konekte yo pa fè embeddings isit la (Google, OpenAI, OpenRouter ak Qwen fè l). Konekte youn ladan yo pou limen sa; rechèch pa mo mache jan l ye a.',
  'ks.semModel': 'Modèl embeddings',
  'ks.semNoModel': '{provider} pa bay okenn modèl embeddings pou kle sa a.',
  'ks.semNoAuto':
    'Isit la, okenn modèl {provider} pa chwazi otomatikman (se ta sèlman yon modèl ki peye, ki fèt pou anpil lang, ki gen plas pou yon pati ki long): chwazi youn pou limen sa.',
  'ks.semUnread':
    'Yo pa t ka li modèl embeddings {provider} yo kounye a: anyen pa voye jiskaske yo li yo. Rechèch pa mo mache jan l ye a.',
  'ks.semOffProvider':
    'Rechèch pa sans fèmen poukont li: {provider}, ki t ap fè vektè yo, pa konekte ankò oswa li pa ka fè yo ankò. Yo pa voye anyen bay yon lòt founisè, epi yo efase vektè yo. Limen l ankò pou w chwazi kiyès ki fè yo.',
  'ks.semOffModel':
    'Rechèch pa sans fèmen poukont li: {model} pa nan lis modèl {provider} yo ankò. Yo pa voye anyen bay yon lòt modèl, epi yo efase vektè yo. Limen l ankò pou w chwazi yon modèl.',
  'ks.semOffUnsaved':
    'Rechèch pa sans fèmen poukont li: pa t gen okenn founisè ki te anrejistre pou fè vektè yo. Yo pa voye anyen bay yon lòt founisè, epi yo efase vektè yo. Limen l ankò pou w chwazi kiyès ki fè yo.',
  'ks.semOffDevice':
    'Rechèch pa sans fèmen poukont li: modèl li pa sou aparèy sa a - yo efase l, navigatè a netwaye l, oswa se yon lòt aparèy (yon sovgad pa pote l). Yo pa voye anyen bay okenn founisè, epi yo efase vektè yo. Telechaje modèl la ankò pou limen l.',
  'od.title': 'Sou aparèy sa a',
  'pick.model': 'Modèl',
  'pick.choose': 'Chwazi yon modèl…',
  'pick.checking': 'N ap verifye…',
  'pick.downloaded': 'Telechaje',
  'pick.download': 'Telechaje · {size}',
  'pick.downloading': 'Ap telechaje {percent}%',
  'pick.needsDownload': 'Fòk ou telechaje l · {size}',
  'pick.unavailable': 'Pa disponib sou aparèy sa a: {reason}',
  'pick.why.noWebgpu': 'pa gen WebGPU',
  'pick.why.noF16': 'pa gen shader-f16',
  'pick.why.memory': 'twò piti memwa',
  'pick.why.memoryUnknown': 'navigatè a pa di konbyen memwa li genyen',
  'pick.why.unsupported': 'navigatè sa a pa ka fè l mache',
  'pick.why.notChat': 'pa bon pou chat',
  'pick.redownload': 'Telechaje ankò · {size}',
  'pick.needsNote':
    '{model} pa sou aparèy sa a ankò (efase, oswa navigatè a netwaye l). Pa gen lòt ki itilize nan plas li: telechaje l ankò, oswa chwazi yon lòt.',
  'pick.manage': 'Jere telechajman yo',
  'pick.keep': 'Kenbe chwa aktyèl la',
  'pick.deviceLead':
    'Modèl ki sou aparèy sa a gratis, epi sa yo travay sou li rete la a. Yon modèl ki poko telechaje montre gwosè li, lisans li ak kote li soti anvan, epi li chwazi lè telechajman an fini.',
  'od.unsupported': 'Navigatè sa a pa ka fè modèl yo mache sou aparèy la.',
  'od.tooBig':
    'Modèl sa a twò gwo pou aparèy sa a: navigatè a ta fèmen onglè a pandan l ap mache. Chwazi yon pi piti, oswa yon founisè.',
  'od.downloading': 'Ap telechaje: {loaded} sou {total}',
  'od.stop': 'Kanpe',
  'od.ready': 'Telechaje: {size} sou aparèy sa a.',
  'od.delete': 'Efase modèl ki telechaje a',
  'od.stopped': 'Kanpe. Fichye ki te rive antye yo rete: si ou telechaje ankò, l ap kontinye la.',
  'od.failed': 'Telechajman an pa fini. Yo pa kenbe anyen ki kase - eseye ankò.',
  'od.consentAsk': 'Telechaje {model} sou aparèy sa a?',
  'od.consentWhat':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la: anrejistreman ou yo ak tèks fichye ak chat ou yo pa voye okenn kote pou li. Sa li fè kontinye wout li tankou tout sa ou ekri: yon transkripsyon nan mesaj ou, pasaj yon rechèch jwenn yo ale bay modèl chat la. Motè li ({runtime}) soti nan sit sa a.',
  'od.consentImages':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la, sou chip grafik la: deskripsyon imaj ou yo pa voye okenn kote, epi li gratis. Li fè yon imaj kare 384 × 384 piksèl nan kèk minit. Anviwònman egzekisyon li ({runtime}) soti nan sit sa a. Imaj li fè a kontinye tankou nenpòt imaj: bay modèl chat la, si li li imaj.',
  'od.consentImagesCpu':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la, sou pwosesè a: deskripsyon imaj ou yo pa voye okenn kote, epi li gratis. Li fè yon imaj kare 512 × 512 piksèl nan kèk minit. Anviwònman egzekisyon li ({runtime}) soti nan sit sa a. Imaj li fè a kontinye tankou nenpòt imaj: bay modèl chat la, si li li imaj.',
  'od.consentImages512':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la, sou chip grafik la: deskripsyon imaj ou yo pa voye okenn kote, epi li gratis. Li fè yon imaj kare 512 × 512 piksèl nan kèk minit. Anviwònman egzekisyon li ({runtime}) soti nan sit sa a. Imaj li fè a kontinye tankou nenpòt imaj: bay modèl chat la, si li li imaj.',
  'od.consentImages1024':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la, sou chip grafik la: deskripsyon imaj ou yo pa voye okenn kote, epi li gratis. Li fè yon imaj kare 1024 × 1024 piksèl nan kèk minit. Anviwònman egzekisyon li ({runtime}) soti nan sit sa a. Imaj li fè a kontinye tankou nenpòt imaj: bay modèl chat la, si li li imaj.',
  'od.consentSpeech':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la, sou chip grafik la: klip ou ak tèks li li a pa voye okenn kote, epi li gratis. Li pale angle sèlman. Anviwònman egzekisyon li ({runtime}) soti nan sit sa a.',
  'od.consentSpeechMany':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la, sou chip grafik la: klip ou ak tèks li li a pa voye okenn kote, epi li gratis. Anviwònman egzekisyon li ({runtime}) soti nan sit sa a.',
  'od.consentReader':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la: tèks li li a pa voye okenn kote, epi li gratis. Motè li ({runtime}) soti nan sit sa a.',
  'od.license': 'Lisans: {license}.',
  'od.imageLicence':
    '{license}: nenpòt itilizasyon legal, menm komèsyal, men pa itilizasyon Aneks A li entèdi yo - pami yo itilizasyon militè, fè minè mal, arasman, dezenfòmasyon ak diskriminasyon.',
  'od.imageLicenceRail':
    '{license}: nenpòt itilizasyon legal, menm komèsyal, men pa itilizasyon Aneks A li entèdi yo - pami yo fè minè mal, arasman, dezenfòmasyon ak diskriminasyon.',
  'od.imageLicenceGemma':
    '{license}; ankodè tèks li, Gemma 2, anba Kondisyon Itilizasyon Gemma: nenpòt itilizasyon legal, menm komèsyal, men pa itilizasyon Politik Itilizasyon Entèdi li yo entèdi - pami yo fè minè mal, arasman, dezenfòmasyon, pran idantite yon lòt moun ak kontni seksyèl eksplisit.',
  'od.ttsLicence':
    '{license}: nenpòt itilizasyon legal, menm komèsyal, men pa sa Anèks A li a entèdi - pami yo fè timoun mal, fo enfòmasyon, arasman, pran pòz yon lòt moun san konsantman l, ak fè kwè vwa li pa soti nan yon machin.',
  'od.heavy':
    'Yon gwo modèl pou aparèy sa a: sou yon iPhone, oswa yon aparèy ki gen ti memwa, navigatè a ka fèmen onglè a pandan l ap mache. Eseye l sou yon bagay kout anvan.',
  'od.download': 'Telechaje ({size})',
  'od.start': 'Telechaje modèl la ({size})…',
  'od.semNote':
    '{model} sou aparèy sa a fè tèks fichye ak chat ki endekse yo tounen vektè: yo pa voye anyen pou sa, epi li gratis. Sa yon rechèch jwenn toujou ale bay modèl chat la, tankou ak nenpòt founisè. Premye fwa a li pran yon ti tan.',
  'od.semSwitchAsk':
    'Chanje pou {model} sou aparèy sa a? Tout endèks ou a ap tounen vektè ankò avèk li - anyen pa voye, men sa pran yon ti tan - epi vektè ki te fèt jiskaprezan yo ap efase.',
  'od.semSwitch': 'Chanje epi refè',
  'od.first': 'Telechaje modèl la anvan pou w ka limen sa a.',
  'od.sttModel': 'Modèl sou aparèy sa a',
  'od.sttNote':
    'Whisper sou aparèy sa a fè vwa w tounen tèks: yo pa voye anrejistreman an, epi li gratis; apre sa tèks la ale bay modèl chat la tankou tout sa ou tape. Whisper resevwa lang aplikasyon an ({language}) epi li pa rekonèt yon lòt: pou dikte nan yon lòt lang, chanje lang aplikasyon an ({where}) oswa chwazi yon founisè. Whisper base pi rapid; Whisper small fè mwens erè (an ris anviwon mwatye), men li twa fwa pi gwo pou telechaje ak pou travay.',
  'od.sttMissing': 'modèl la pa sou aparèy sa a (telechaje l nan Paramèt → Vwa)',
  'od.sttFailed': 'modèl ki sou aparèy sa a pa t ka mache (petèt navigatè a manke memwa)',
  'od.sttTimeout': 'modèl ki sou aparèy sa a pran twòp tan epi yo kanpe l',
  'od.sttAbsent':
    'Rekonesans vwa mete sou aparèy sa a, men {model} pa la - yo efase l, navigatè a netwaye l, oswa se yon lòt aparèy. Telechaje l anba a, oswa chwazi yon founisè: jiska lè sa a pa gen rekonesans vwa.',
  'od.offline': 'Li mache san entènèt: modèl la ak motè li rete isit la.',
  'od.gpuOnly':
    '{model} mache sèlman sou chip grafik la (WebGPU), e navigatè sa a pa gen okenn li gen dwa sèvi: yo pa ofri l isit la - sou processeur a li ta twò dousman. Chwazi yon lòt modèl.',
  'od.gpuFirst':
    'Li mache sou chip grafik la (WebGPU), ak pwòp anviwònman egzekisyon li ({size}) ki soti sou sit sa a: li telechaje ak premye modèl ki bezwen l, epi yo kenbe l avè l.',
  'od.sttGpu':
    'Whisper large v3 turbo fè mwens erè pase twa yo; li mache sou chip grafik la (WebGPU) e se pi gwo telechajman an ({size}).',
  'od.englishOnly': 'Angle sèlman',
  'od.languages': 'Lang: {list}',
  'od.languagesMany': 'Anviwon 100 lang',
  'od.attribution': 'Atribisyon: {text}',
  'od.f16Only':
    '{model} bezwen kalkil 16 bit sou chip grafik la (shader-f16), e sa a pa genyen l: li pa ofri isit la. Chwazi yon lòt modèl.',
  'od.gpuMemoryUnsure':
    '{model} bezwen anviwon {memory} memwa grafik, e navigatè sa a pa ka verifye sa anvan telechajman an: sou yon chip grafik ki pi fèb, li ka pa demare.',
  'od.sttNoteEnglish':
    '{model} sou aparèy sa a fè vwa w tounen tèks: yo pa voye anrejistreman an, epi li gratis; apre sa tèks la ale bay modèl chat la tankou tout sa ou tape. {model} konprann angle sèlman: pou yon lòt lang, chwazi yon lòt modèl oswa yon founisè.',
  'od.sttNoteGiven':
    '{model} sou aparèy sa a fè vwa w tounen tèks: yo pa voye anrejistreman an, epi li gratis; apre sa tèks la ale bay modèl chat la tankou tout sa ou tape. {model} resevwa lang aplikasyon an ({language}) epi li pa rekonèt yon lòt: pou dikte nan yon lòt lang, chanje lang aplikasyon an ({where}) oswa chwazi yon founisè.',
  'od.sttNoteAuto':
    '{model} sou aparèy sa a fè vwa w tounen tèks: yo pa voye anrejistreman an, epi li gratis; apre sa tèks la ale bay modèl chat la tankou tout sa ou tape. {model} jwenn lang lan poukont li, pami sa ki sou liy li a.',
  'od.sttMore': 'Lòt modèl pou vwa an tèks',
  'od.ttsMore': 'Modèl vwa sou aparèy sa a',
  'od.mayEvict':
    'Navigatè a ka retire l lè aparèy la manke espas - epi Safari, pou yon sit ki pa sou ekran Akèy la, apre 7 jou san vizit. Ou ka telechaje l ankò.',
  'od.noSpace':
    'Pa gen ase plas: navigatè a kite {free} pou sit sa a, epi modèl la bezwen {size}. Libere plas, oswa chwazi yon founisè.',
  'od.deleteAskSearch':
    'Efase {model} ({size}) sou aparèy sa a? Rechèch pa sans ap fèmen epi y ap efase vektè li yo. Ou ka telechaje l ankò epi limen l.',
  'od.deleteAskVoice':
    'Efase {model} ({size}) sou aparèy sa a? Rekonesans vwa sou aparèy sa a ap kanpe jiskaske ou telechaje l ankò - okenn founisè pa pran plas li.',
  'od.deleteAskImages':
    'Efase {model} ({size}) sou aparèy sa a? Imaj sou aparèy sa a kanpe jiskaske ou telechaje l ankò - okenn founisè pa pran plas li.',
  'od.deleteAskSpeech':
    'Efase {model} ({size}) sou aparèy sa a? Vwa ou yo sou aparèy sa a sispann li jiskaske ou telechaje l ankò; se vwa aparèy la k ap li pito.',
  'od.deleteAskReader':
    'Efase {model} ({size}) sou aparèy sa a? Li sispann li awotvwa jiskaske ou telechaje l ankò; se vwa aparèy la k ap li pito.',
  'od.cloneFailed': 'vwa ou sou aparèy sa a pa t ka li l (petèt aparèy la manke memwa)',
  'od.errMissing':
    'Yo pa t ka transkri mesaj vokal la: modèl la pa sou aparèy sa a (telechaje l nan Paramèt → Vwa).',
  'od.errTimeout':
    'Yo pa t ka transkri mesaj vokal la: modèl ki sou aparèy sa a pran twòp tan epi yo kanpe l.',
  'od.errFailed':
    'Yo pa t ka transkri mesaj vokal la: modèl ki sou aparèy sa a pa t ka mache (petèt navigatè a manke memwa).',
  'ks.semSends':
    'Lè l limen, tèks fichye ak chat ou ki endekse yo voye bay {provider} ({model}) ak kle ou, kèk pati alafwa, epi yo tounen vektè - lis chif ki reprezante sans lan. Chak rechèch voye demann li tou. Vektè yo rete sou aparèy sa a; yon backup pa pote yo (yo refè yo ak tèks la). Fèmen l efase yo.',
  'ks.semSwitchAsk':
    'Chanje pou {provider} ({model})? Yo voye tèks tout endèks ou a ba li ankò ak kle ou, epi yo efase vektè yo te fè jiskaprezan yo.',
  'ks.semSwitch': 'Chanje epi voye ankò',
  'ks.semCost':
    'Pou voye sa endèks la genyen kounye a: anviwon {tokens} token, anviwon {cost} selon pri founisè a.',
  'ks.semCostUnknown': 'Pou voye sa endèks la genyen kounye a: anviwon {tokens} token.',
  'ks.semProgress': 'Pati nan endèks la ki gen vektè: {embedded} sou {chunks}.',
  'ks.semStarting': 'L ap kòmanse lè yon chat louvri.',
  'ks.semBuilding': 'N ap fè vektè, kèk pati alafwa…',
  'ks.semWaiting': 'Limit founisè a pa minit rive: n ap eseye ankò nan yon minit.',
  'ks.semDone': 'Pare: tout endèks la chèche pa sans tou.',
  'ks.semPaused': 'Kanpe: anyen pa voye jiskaske ou kontinye (oswa ouvri app la ankò).',
  'ks.semFull': 'Limit {max} vektè a rive: rès endèks la chèche pa mo sèlman.',
  'ks.semFailed': 'Kanpe: {reason} Rechèch pa mo mache jan l te ye a.',
  'ks.semFail.refused': 'founisè a refize kle a.',
  'ks.semFail.quota': 'kota founisè a fini.',
  'ks.semFail.noBalance': 'kont lan pa gen balans ankò.',
  'ks.semFail.notOffered': 'modèl sa a pa disponib pou kle sa a.',
  'ks.semFail.network': 'founisè a pa reponn.',
  'ks.semFail.unusable':
    'modèl la voye vektè ki pa ka kenbe (yon lòt gwosè pase sa yo te mande a, oswa pase sa ki deja kenbe yo): chwazi yon lòt modèl embeddings.',
  'ks.semFail.failed': 'yo pa t ka itilize repons founisè a.',
  'ks.semFail.deviceMissing': 'modèl la pa sou aparèy sa a ankò.',
  'ks.semFail.deviceFailed':
    'modèl ki sou aparèy sa a pa t ka mache (petèt navigatè a manke memwa).',
  'ks.semQueryFailed': 'Dènye rechèch la pa t ka itilize sans, kidonk li chèche pa mo sèlman.',
  'ks.semSent': 'Voye depi paj sa a jiska prezan: {tokens} token.',
  'ks.semSentAbout': 'Voye depi paj sa a jiska prezan: anviwon {tokens} token.',
  'ks.semStop': 'Kanpe',
  'ks.semResume': 'Kontinye',
  'ks.semRetry': 'Eseye ankò',
  'sk.title': 'Konpetans',
  'sk.lead':
    'Yon konpetans se yon seri enstriksyon pou yon kalite travay. Asistan an wè deskripsyon chak konpetans epi li li rès la sèlman lè yon travay bezwen l.',
  'sk.dataNote':
    'Tout sa ki nan yon konpetans se tèks. Aplikasyon an pa lanse anyen ladan l: asistan an ka li fichye li yo, epi li lanse kòd sèlman nan pwòp espas izole li, apre li fin mande w. Yon konpetans ou ajoute se responsablite pa w.',
  'sk.builtin': 'Entegre',
  'sk.yours': 'Konpetans ou yo',
  'sk.none': 'Ou poko ajoute okenn konpetans.',
  'sk.add': 'Ajoute yon konpetans',
  'sk.addHint':
    'Yon fichye Markdown (.md), oswa yon achiv .zip oswa .skill ki gen youn oswa plizyè dosye konpetans (chak ak yon SKILL.md).',
  'sk.use': 'Sèvi ak konpetans {name}',
  'sk.view': 'Gade',
  'sk.delete': 'Efase',
  'sk.deleteConfirm': 'Efase konpetans {name} sou aparèy sa a?',
  'sk.files': 'Fichye: {count}',
  'sk.skipped': 'Kite deyò (pa tèks): {count}',
  'sk.reviewTitle': 'Ajoute nan konpetans ou yo',
  'sk.name': 'Non',
  'sk.description': 'Ki lè pou sèvi avè l',
  'sk.save': 'Ajoute',
  'sk.replace': 'Ranplase konpetans ou genyen deja ak non sa a',
  'sk.err.type': 'Chwazi yon fichye .md, .zip oswa .skill.',
  'sk.err.archive': 'Fichye sa a pa yon achiv ZIP, oswa li domaje.',
  'sk.err.big':
    'Achiv la twò gwo: twòp fichye, twòp okte, oswa li dekonprese an anpil plis pase gwosè li.',
  'sk.err.entry':
    'Achiv la gen yon antre ki pa ka itilize: yon chemen deyò achiv la, yon lyen oswa menm non an de fwa.',
  'sk.err.encrypted': 'Achiv la pwoteje ak yon modpas. Retire modpas la epi eseye ankò.',
  'sk.err.method':
    'Achiv la sèvi ak yon konpresyon aplikasyon sa a pa ka li. Anrejistre l kòm yon ZIP estanda.',
  'sk.err.noSkill': 'Nou pa jwenn okenn SKILL.md nan achiv la.',
  'sk.err.frontmatter':
    'SKILL.md dwe yon tèks ki kòmanse ak yon non ak yon deskripsyon ant liy ---.',
  'sk.err.name': 'Yon non se lèt laten miniskil, chif ak tirè senp, jiska 64 karaktè.',
  'sk.err.description': 'Yon deskripsyon nesesè, jiska 1024 karaktè.',
  'sk.err.size': 'Konpetans lan twò gwo.',
  'sk.err.builtin': 'Yon konpetans entegre gen non sa a. Chwazi yon lòt.',
  'sk.err.limit': 'Aplikasyon an pa kenbe plis konpetans. Efase youn anvan.',
  'mcp.title': 'Sèvè MCP',
  'mcp.lead':
    'Konekte pwòp sèvè zouti ou yo (Model Context Protocol, sou HTTP). Asistan an ka rele zouti yo lè sa a, epi sa li voye ale nan sèvè sa a. Yon sèvè ou ajoute se responsablite pa w.',
  'mcp.empty': 'Poko gen sèvè.',
  'mcp.add': 'Ajoute yon sèvè',
  'mcp.url': 'Adrès',
  'mcp.name': 'Non (si ou vle)',
  'mcp.auth': 'Otorizasyon',
  'mcp.authNone': 'Okenn',
  'mcp.authHeaders': 'Antèt',
  'mcp.authOauth': 'Konekte (OAuth)',
  'mcp.headerName': 'Non antèt la',
  'mcp.headerValue': 'Valè',
  'mcp.headerAdd': 'Ajoute yon antèt',
  'mcp.headersNote':
    'Valè yo chifre epi yo rete sou aparèy sa a, tankou kle ou yo. Yo voye yo sèlman bay sèvè sa a.',
  'mcp.oauthNote':
    'N ap voye w sou paj koneksyon sèvè a epi n ap mennen w tounen isit la. Koneksyon an rete chifre sou aparèy sa a.',
  'mcp.connecting': 'N ap konekte…',
  'mcp.needsAuth': 'Fòk ou konekte',
  'mcp.notConnected': 'Pa konekte',
  'mcp.use': 'Sèvi ak sèvè {name}',
  'mcp.reconnect': 'Konekte ankò',
  'mcp.refresh': 'Rafrechi zouti yo',
  'mcp.refreshHint':
    'Li li zouti, konpetans ak aplikasyon sèvè a ankò sou menm koneksyon an: pa gen nouvo koneksyon kont, epi yon chat k ap reponn kenbe zouti li genyen jiskaske li fini. Si sèvè a pa ka mete yo nan lis ankò, li konekte depi nan kòmansman: zouti li yo disparèt pou yon ti moman, epi yon apèl yo fè lè sa a ka echwe.',
  'mcp.remove': 'Retire',
  'mcp.removeConfirm': 'Retire {name} sou aparèy sa a, ansanm ak antèt li yo ak koneksyon li?',
  'mcp.signIn': 'Konekte',
  'mcp.signOut': 'Dekonekte',
  'mcp.tools': 'Zouti: {count}',
  'mcp.readOnly': 'lekti sèlman',
  'mcp.toolsNote':
    'Chak zouti swiv mòd pèmisyon chat la (kounye a: {mode}) sof si ou ba li pwòp pèmisyon pa li. Apèl aplikasyon li an swiv menm mòd la. “Toujou mande” mande chak fwa, menm nan Oto, aplikasyon yo tou. Bloke: yo pa ofri asistan an li, epi yo refize apèl aplikasyon li. Yon chanjman aplike apati pwochen mesaj la.',
  'mcp.tool.appOnly': 'pou aplikasyon an sèlman',
  'mcp.tool.destructive': 'ka efase done',
  'mcp.tool.hasApp': 'gen yon entèfas',
  'mcp.tool.appOff': 'Yo pa montre entèfas li: aplikasyon yo etenn pou sèvè sa a.',
  'mcp.perm.for': 'Pèmisyon pou {name}',
  'mcp.perm.mode': 'Selon mòd la',
  'mcp.perm.allow': 'Toujou pèmèt',
  'mcp.perm.ask': 'Toujou mande',
  'mcp.perm.deny': 'Bloke',
  'mcp.perm.warn':
    'Zouti sa a ka efase oswa chanje done sou sèvè a. Avèk “Toujou pèmèt” li mache san mande, nan tout mòd.',
  'mcp.perm.warnConfirm': 'Pèmèt kanmenm',
  'mcp.perm.badName':
    'Yo pa ka kenbe yon pèmisyon pou non zouti sa a (li twò long, oswa li gen karaktè ki pa ka anrejistre), kidonk li swiv mòd la.',
  'mcp.perm.full': 'Sèvè sa a gen {max} pèmisyon pa li deja. Remete youn sou “Selon mòd la” anvan.',
  'mcp.perm.notListed':
    'Sèvè a pa mete zouti sa a nan lis li kounye a. Rafrechi zouti li yo epi eseye ankò.',
  'mcp.perm.shared':
    'Yon lòt zouti sèvè sa a gen menm non an pou asistan an: pèmisyon ki pi sevè nan de yo aplike pou toude.',
  'mcp.perm.kept':
    'Zouti sèvè a pa mete nan lis li kounye a ki kenbe yon pèmisyon: {count}. “Toujou mande” ak “Bloke” yo aplike ankò si li mete yo nan lis la; yon “Toujou pèmèt” ale ak zouti li.',
  'mcp.perm.forget': 'Bliye yo',
  'mcp.perm.custom': 'Pèsonalize',
  'mcp.perm.forGroup': 'Pèmisyon pou chak zouti nan “{group}”',
  'mcp.perm.forAll': 'Pèmisyon pou chak zouti sèvè {name}',
  'mcp.perm.warnMany':
    'Zouti isit ki ka efase oswa chanje done sou sèvè a: {count}. Avèk “Toujou pèmèt” yo mache san mande, nan tout mòd.',
  'mcp.perm.batchFull':
    'Yon sèvè kenbe {max} pèmisyon pa li pou pi plis, e sa a ta fè {count}. Anyen pa chanje: chwazi pou yon gwoup ki pi piti, oswa remete kèk zouti sou “Selon mòd la” anvan.',
  'mcp.perm.batchNotListed':
    'Sèvè a pa bay kèk nan zouti sa yo kounye a. Anyen pa chanje: rafrechi zouti li yo epi eseye ankò.',
  'mcp.perm.batchBadName':
    'Yo pa ka kenbe yon pèmisyon pou non kèk nan zouti sa yo. Anyen pa chanje.',
  'mcp.groupsNote':
    'Chak zouti nan yon sèl gwoup, premye ki koresponn: “Pou aplikasyon an sèlman”, “Chanje oswa efase done” (avèk yon entèfas oswa san), “Entèaktif”, “Lekti sèlman”. Konsa “Toujou pèmèt” sou “Entèaktif” oswa “Lekti sèlman” pa janm kouvri yon zouti ki ekri. Pèmisyon yon gwoup mete sou chak zouti ladan l; yon zouti ou chanje apa fè gwoup la vin “Pèsonalize”, epi youn sèvè a ajoute pita kòmanse “Selon mòd la”.',
  'mcp.group.all': 'Tout zouti yo',
  'mcp.group.app': 'Pou aplikasyon an sèlman',
  'mcp.group.write': 'Chanje oswa efase done',
  'mcp.group.interactive': 'Entèaktif',
  'mcp.group.read': 'Lekti sèlman',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Zouti nan gwoup sa a',
  'mcp.group.shown': 'Ki koresponn: {shown} sou {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Chèche yon zouti pa non',
  'mcp.filterNote':
    'Filt la sèlman fè lis la pi kout: pèmisyon yon gwoup, ak “Tout zouti yo”, toujou mete sou chak zouti nan gwoup la oswa sèvè a, kit li parèt kit li pa parèt.',
  'mcp.now.assistant': 'Kounye a, pou asistan an: {what}',
  'mcp.now.app': 'Kounye a, pou aplikasyon li: {what}',
  'mcp.effect.runs': 'mache san mande',
  'mcp.effect.asks': 'mande ou anvan',
  'mcp.effect.blocked': 'bloke',
  'mcp.mode.autopilot': 'Oto',
  'mcp.mode.askWrites': 'Mande',
  'mcp.mode.askAll': 'Toujou mande',
  'mcp.mode.readOnly': 'Lekti sèlman',
  'mcp.skills': 'Konpetans sèvè sa a',
  'mcp.skillsFor': 'Konpetans sèvè {name}',
  'mcp.skillsNote':
    'Eksperimantal. Yo ofri asistan an konpetans sèvè a, e y ap mande w nan chat la anvan tèks youn ladan yo rive kote l. Lè w aktive l, li rekonekte, ak pwotokòl ki pi nouvo a (2026-07-28) si sèvè a genyen l.',
  'mcp.apps': 'Aplikasyon sèvè sa a',
  'mcp.appsFor': 'Aplikasyon sèvè {name}',
  'mcp.appsNote':
    'Pwòp entèfas yon zouti, ki parèt nan chat la nan yon ankadreman izole sou yon lòt sit (agent-demo-apps.dudko.workers.dev): li pa ka li chat sa a, kle ou yo ni fichye ou yo. Zouti li yo swiv pèmisyon ou chwazi pou zouti yo: anba Oto yo lanse san mande, anba Mande yon chanjman ap tann repons ou, anba Lekti sèlman yo refize l. Yon pèmisyon ou bay yon zouti nan lis ki anba a pase anvan mòd la. Fèmen pa defo.',
  'mcp.questionsNote':
    'Pandan yon apèl zouti, yon sèvè ka mande w ranpli yon fòm. Repons ou ale sèlman bay sèvè sa a: janm bay asistan an, e yo pa kenbe l.',
  'mcp.err.url':
    'Antre yon adrès wèb tankou https://example.com/mcp, san non itilizatè ni modpas ladan l.',
  'mcp.err.insecure':
    'Se sèlman adrès https:// ki ka itilize (http:// mache sèlman pou localhost).',
  'mcp.err.duplicate': 'Sèvè sa a deja nan lis la.',
  'mcp.err.header':
    'Chak antèt bezwen yon non ak yon valè sou yon sèl liy. Gen kèk non se navigatè a ki mete yo, yo pa ka itilize.',
  'mcp.err.limit': 'Aplikasyon an pa kenbe plis sèvè. Retire youn anvan.',
  'mcp.err.noAnswer':
    'Sèvè a pa reponn. Nou pa ka jwenn li, oswa li pa pèmèt demann ki soti nan {origin} (paramèt CORS li yo dwe pèmèt adrès sa a).',
  'mcp.err.corsHeaders':
    'Gen kèk demann ki rete san repons. Sèvè a, oswa sèvè koneksyon li a, dwe pèmèt {origin} ak antèt demann yo nan paramèt CORS li yo.',
  'mcp.err.elsewhere': 'Sèvè a voye aplikasyon an sou yon lòt adrès ({host}). Nou pa swiv sa.',
  'mcp.err.unauthorized':
    'Sèvè a refize demann lan ({status}). Verifye antèt yo, oswa chwazi koneksyon.',
  'mcp.err.status': 'Sèvè a reponn ak yon erè ({status}).',
  'mcp.err.timeout': 'Sèvè a pa reponn alè.',
  'mcp.err.failed': 'Nou pa t ka konekte: sa a pa reponn tankou yon sèvè MCP.',
  'mcp.err.notSaved':
    'Navigatè a pa anrejistre sa: depo li pou sit sa a plen oswa li pa disponib. Anyen pa chanje.',
  'mcp.err.oauth': 'Koneksyon an pa fini. Eseye ankò.',
  'pwa.install': 'Enstale aplikasyon an',
  'pwa.installShort': 'Enstale',
  'pwa.iosHint': 'Pou enstale l: tape Pataje, epi “Ajoute sou ekran dakèy”.',
  'pwa.installed': 'Aplikasyon an enstale sou aparèy sa a.',
  'pwa.updateReady': 'Yon nouvo vèsyon aplikasyon an pare.',
  'pwa.reload': 'Rechaje',
  'tabs.wiped':
    'Yo efase tout bagay sou aparèy sa a nan yon lòt onglè aplikasyon an, kidonk onglè sa a rekòmanse.',
  'tabs.restored':
    'Yo restore yon sovgad nan yon lòt onglè aplikasyon an, kidonk onglè sa a rekòmanse avè l.',
  'outdated.data':
    'Done ou yo toujou la, sou aparèy sa a. Yon vèsyon pi nouvo aplikasyon an pran yo an chaj, epi paj ki pi ansyen sa a pa ka li yo. Rechaje pou jwenn vèsyon ki pi nouvo a.',
  'outdated.still':
    'Sa a toujou se ansyen vèsyon an. Fèmen lòt onglè ak fenèt aplikasyon an, asire ou sou entènèt, epi rechaje.',
  'app.crashed': 'Gen yon bagay ki pa mache sou ekran sa a.',
  'app.resetChat': 'Reyinisyalize konvèsasyon sa a',
  'pwa.offline':
    'Ou pa sou entènèt. Aplikasyon an louvri san rezo, men repons yo bezwen koneksyon ak founisè a.',
  'dec.title': 'Desizyon',
  'dec.lead':
    'Yon ti modèl rapid reponn kesyon fèmen ajan an - èske yon mesaj bezwen yon plan, èske travay la fini - epi li kite yo pou modèl chat la lè li pa sèten.',
  'dec.off': 'Etenn',
  'dec.sends':
    'Chak kesyon - mesaj ou, plan an, rezilta yo jiska kounye a - ale bay {provider} ak kle ou.',
  'dec.sendsServer':
    'Chak kesyon ale sou sèvè ou {provider}, ki dwe voye pwobabilite token yo (logprobs); yon sèvè ki pa fè sa pa sèvi.',
  'dec.sendsDevice':
    'Repons sou aparèy sa a: anyen pa voye. Yon ti klasifikatè - li reponn sèlman lè li sèten.',
  'od.consentDecisions':
    '{size} soti nan Hugging Face (huggingface.co), kenbe nan navigatè sa a sou aparèy sa a. Li mache isit la: sa li li pa voye okenn kote pou sa. Li reponn kesyon fèmen ajan an sèlman lè li sèten, epi li kite rès la pou modèl chat la. Anviwònman egzekisyon li ({runtime}) soti nan sit sa a.',
  'od.deleteAskDecisions':
    'Efase {model} ({size}) sou aparèy sa a? Desizyon sou aparèy sa a ap kanpe jiskaske ou telechaje l ankò.',
  'self.chatModel': 'Modèl chat la',
  'self.roleModel': 'Modèl: {role}',
  'self.skill': 'Konpetans: {name}',
  'self.connectMcp': 'Konekte yon sèvè MCP',
  'self.connectMcpText':
    'Li ajoute yon sèvè ak adrès li. Se ou menm ki tape kle a oswa konekte, nan aplikasyon an.',
  'self.connectMcpNote': 'Konekte sèlman yon sèvè ou fè konfyans: sa li reponn ale nan modèl la.',
  'self.serverOff': 'Etenn yon sèvè MCP',
  'self.serverOffText': 'Sèvè a rete nan lis la; asistan an pa resevwa zouti li yo ankò.',
  'self.server': 'Sèvè',
  'self.connectProvider': 'Louvri fòm pou konekte yon founisè',
  'self.connectProviderText': 'Se ou menm ki tape kle a la; asistan an pa janm wè li.',
  'self.provider': 'Founisè',
  'self.openSettings': 'Louvri yon paj paramèt',
  'self.openSettingsText': 'Li montre paj la; poukont li li pa chanje anyen.',
  'self.page': 'Paj',
  'self.toolsWhere':
    'Ou wè chak chanjman anvan li fèt. Yo regle sa nan onglè “Sèvè MCP”, anba “Paramèt aplikasyon an”.',
}

export default ht
