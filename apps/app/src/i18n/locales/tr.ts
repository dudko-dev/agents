import type { Catalog } from '../en.ts'

/** Türkçe. "Siz" hitabı. */
const tr: Catalog = {
  'onb.title': 'Asistanınız, doğrudan tarayıcıda',
  'onb.lead':
    'Kendi API anahtarınızla bir model sağlayıcısı bağlayın. Anahtar şifrelenir, bu cihazda saklanır ve yalnızca o sağlayıcıya gönderilir.',
  'onb.pick': 'Bir sağlayıcı seçin',
  'onb.more': 'Başka sağlayıcıları daha sonra ayarlardan bağlayabilirsiniz.',
  'prov.google': 'Gemini modelleri. Ücretsiz bir katman var.',
  'prov.anthropic': 'Claude modelleri.',
  'prov.openai': 'GPT modelleri.',
  'prov.openrouter': 'Birçok şirketin modelleri için tek anahtar.',
  'prov.deepseek': 'DeepSeek modelleri.',
  'prov.qwen': 'Alibaba Cloud’un Qwen modelleri.',
  'prov.kimi': 'Moonshot AI’ın Kimi modelleri.',
  'prov.cloudflareGateway':
    'Sizin Cloudflare AI Gateway’iniz: birçok sağlayıcının modelleri tek bir adreste, Workers AI’dan görsel ve konuşma da dahil.',
  'prov.local':
    'Kendi OpenAI uyumlu sunucularınız - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, bir ağ geçidi: bir veya birkaç tane, sohbet, görsel ya da konuşma için. Genellikle anahtarsız; bu bilgisayarda hiçbir şey bilgisayardan çıkmaz.',
  'prov.localName': 'Sunucunuz (OpenAI uyumlu)',
  'srv.add': 'Sunucu ekle',
  'srv.edit': 'Düzenle',
  'srv.editTitle': '{server} düzenle',
  'srv.rowBlurb': 'Kendi OpenAI uyumlu sunucunuz.',
  'srv.removeConfirm':
    '{server} kaldırılsın mı? Adresi, anahtarı, ek başlıkları, model listesi ve kendi sesleri bu cihazdan silinir; üzerinde yapılan sesler de API’si izin verdiği yerde sunucuda silinir.',
  'srv.name': 'Ad',
  'srv.nameHint': 'Uygulamanın bu sunucuya verdiği ad, örneğin “Ollama” veya “Görseller”.',
  'srv.nameTaken': 'Başka bir sunucunuz bu adı zaten kullanıyor.',
  'srv.addressHelp':
    'https:// her ana bilgisayarla çalışır. Düz http:// yalnızca localhost ve 127.0.0.1 ile çalışır: bu sayfa https üzerinden açılır ve tarayıcı buradan başka herhangi bir http adresine yapılan istekleri engeller (karışık içerik).',
  'srv.keepSecret':
    'Kayıtlı değeri korumak için boş bırakın. Yalnızca adres aynı kaldıkça korunur.',
  'srv.headerName': 'Başlık adı',
  'srv.headerValue': 'Değer',
  'srv.headerAdd': 'Başlık ekle',
  'srv.headerRemove': 'Bu başlığı kaldır',
  'prov.webllmName': 'Bu cihazda sohbet',
  'prov.webllm':
    'Tarayıcınızda bir sohbet modeli, Hugging Face ve GitHub’dan bir kez indirilir: anahtar yok ve ona yazdıklarınız cihazda kalır. Yalnızca sohbet - onunla resim, web araması veya ses yok.',
  'key.title': '{provider} bağlantısı',
  'key.apiKey': 'API anahtarı',
  'key.getKey': 'Anahtar nereden alınır',
  'key.show': 'Göster',
  'key.hide': 'Gizle',
  'key.connect': 'Bağla',
  'key.checking': 'Denetleniyor…',
  'key.back': 'Geri',
  'key.note':
    'Anahtarı denetlemek için uygulama sağlayıcıdan model listesini ister. Ardından anahtar bu tarayıcıda şifreli olarak saklanır.',
  'key.required': 'Bu alanı doldurun.',
  'key.region': 'Bölge',
  'key.regionHint': 'Bir anahtar yalnızca oluşturulduğu bölgede çalışır.',
  'key.baseUrl': 'Sunucu adresi',
  'key.baseUrlHint': 'OpenAI uyumlu adresi. Düz http yalnızca localhost veya 127.0.0.1 üzerinde.',
  'key.baseUrlHintApp': 'OpenAI uyumlu adresi.',
  'key.plainHttp': 'Düz http: anahtar ve sohbet bu ağ üzerinden şifrelenmeden gider.',
  'key.apiKeyOptional': 'API anahtarı (isteğe bağlı)',
  'key.apiKeyOptionalHint': 'Yalnızca sunucu isterse. Yalnızca bu adrese gönderilir.',
  'key.window': 'Bağlam penceresi (token)',
  'key.windowHint':
    'Sunucunun başlatıldığı pencereyi girin (aşağıdaki yardım nasıl yapılacağını söyler). Boş: sunucunun bildirdiği, yoksa 4.096.',
  'key.tools': 'Araç çağrıları',
  'key.toolsHint': 'Emin değilseniz ilkini bırakın: her modelle çalışır.',
  'key.images': 'Resimler',
  'key.imageModel': 'Görsel modeli (isteğe bağlı)',
  'key.imageModelHint':
    'Sunucunuzda görsel üreten model (POST /v1/images/generations). Boş: listesinde adı bunu söyleyen bir model aranır.',
  'key.imageEdits': 'Örnek görseller',
  'key.speechModel': 'Konuşma modeli (isteğe bağlı)',
  'key.speechModelHint':
    'Sunucunuzun sesli okuduğu model (POST /v1/audio/speech), örneğin tts-1-hd. Boş: listesinde adı bunu söyleyen bir model aranır.',
  'key.headers': 'Ek başlıklar (isteğe bağlı)',
  'key.headersHint':
    'Yalnızca bu sunucunun adresine gönderilir - örneğin Cloudflare Access arkasındaki bir ağ geçidi için CF-Access-Client-Id ve CF-Access-Client-Secret. Böyle bir ağ geçidi CORS ayarlarında bu sitenin kaynağına da izin vermelidir.',
  'cfg.address': 'Ağ geçidinin adresi',
  'cfg.addressHint':
    'Kendi alan adınızdaki ağ geçidinizin adresi, örneğin https://ai.example.com - /compat ile ya da onsuz.',
  'cfg.token': 'Ağ geçidi belirteci (isteğe bağlı)',
  'cfg.tokenHint':
    'Yalnızca kimlik doğrulamalı bir ağ geçidi için: AI Gateway → ağ geçidiniz → Settings → Authenticated Gateway → Create token. cf-aig-authorization olarak gönderilir.',
  'cfg.accessId': 'Cloudflare Access: Client ID (isteğe bağlı)',
  'cfg.accessIdHint':
    'Yalnızca Cloudflare Access arkasındaki bir ağ geçidi için: Zero Trust → Access controls → Service credentials → Service Tokens.',
  'cfg.accessSecret': 'Cloudflare Access: Client Secret (isteğe bağlı)',
  'cfg.accessSecretHint':
    'Yalnızca bir kez, hizmet belirteci oluşturulurken gösterilir. İki Access alanını da doldurun ya da hiçbirini doldurmayın.',
  'cfg.imageModel': 'Görsel modeli (isteğe bağlı)',
  'cfg.imageModelHint':
    'Bir Workers AI modelinin kimliği, örneğin @cf/black-forest-labs/flux-1-schnell. Ağ geçidinin listesinde görsel modeli yoktur, bu yüzden bilinen birkaç model yine de sunulur.',
  'cfg.help':
    'Kendi alan adınızda, {origin} adresine izin veren bir ağ geçidi kullanın (AI Gateway → ağ geçidiniz → Domains). Tarayıcı gateway.ai.cloudflare.com adresini çağıramaz: başka bir sitenin yanıtlarını okumasına izin vermez.',
  'cfg.docs': 'Cloudflare AI Gateway belgeleri',
  'region.international': 'Uluslararası',
  'region.singapore': 'Uluslararası (Singapur)',
  'region.china': 'Çin',
  'region.beijing': 'Çin (Pekin)',
  'opt.toolsPrompted': 'Talimatlar yoluyla (her model)',
  'opt.toolsNative': 'Yerel işlev çağırma',
  'opt.imagesNo': 'Modeller yalnızca metin okur',
  'opt.imagesYes': 'Modeller resimleri de okur',
  'opt.editsNo': 'Yalnızca bir açıklamadan',
  'opt.editsYes': 'Görsellerinizden de (/v1/images/edits)',
  'local.note':
    'Adresi denetlemek için uygulama sunucudan model listesini ister. Ardından adres ve anahtar bu tarayıcıda şifreli olarak saklanır.',
  'local.test': 'Bağlantıyı sına',
  'local.testing': 'Sınanıyor…',
  'local.testOk': '{url} adresindeki sunucu yanıt veriyor. Modeller: {count} - {models}',
  'local.testImages': 'Görsel üretir: {models}',
  'local.help.title': 'Sunucunuzu bu sayfa için nasıl başlatırsınız',
  'local.help.intro':
    'Uygulama sunucuyu doğrudan bu sayfadan çağırır: hiçbir şey başkasından geçmez. Sunucuyu başlatın, bu sayfayı ({origin}) kabul etmesine izin verin, ardından adresini yukarıya girin.',
  'local.help.address': 'Adres:',
  'local.help.allow': 'Bu sayfayı kabul etmesine izin verin:',
  'local.help.ollamaMac': 'macOS uygulaması: bunu çalıştırın, sonra Ollama’yı yeniden başlatın:',
  'local.help.ollamaLinux':
    'Linux hizmeti: systemctl edit ollama.service çalıştırın, bu satırı [Service] altına ekleyin, sonra systemctl daemon-reload ve Ollama’yı yeniden başlatın:',
  'local.help.lmstudioApp':
    'Uygulamada: Developer → Server Settings → Enable CORS. Ya da sunucuyu şöyle başlatın:',
  'local.help.llamaNote':
    '--tools, --agent veya MCP ile çalışmıyorsa her sayfayı kabul eder; yeni sürümler 9931 numaralı bağlantı noktasını dinler.',
  'local.help.window':
    'Bağlam penceresini sunucunun gerçekten kullandığına ayarlayın (Ollama: OLLAMA_CONTEXT_LENGTH, llama-server: -c, vLLM: --max-model-len).',
  'local.help.permission':
    'Chrome, Edge ve Firefox bu sitenin ağınızdaki cihazlara erişip erişemeyeceğini sorabilir: izin verin.',
  'local.help.safari':
    'Safari (Mac, iPhone, iPad) bir web sitesinin bilgisayarınızdaki sunucuya erişmesine izin vermez: Chrome, Edge veya Firefox kullanın.',
  'local.help.lan':
    'Ağınızdaki başka bir bilgisayardaki sunucuyu (http://192.168…) tarayıcılar ve uygulamanın güvenlik ilkesi reddeder: ona bir https adresi verin.',
  'local.help.more': 'Uygulama kılavuzunda daha fazlası',
  'err.unauthorized':
    'Sağlayıcı anahtarı kabul etmedi ({status}). Anahtarın tamamını kopyaladığınızdan emin olun.',
  'err.forbidden': 'Anahtarın buna erişimi yok (403). İzinlerini denetleyin.',
  'err.rateLimited': 'Sağlayıcı şimdilik reddediyor (429): çok fazla istek var ya da kota doldu.',
  'err.noBalance':
    'Sağlayıcı reddetti: hesabın bakiyesi tükendi ({status}). Sağlayıcıda bakiye yükleyip yeniden deneyin.',
  'err.contentFilter':
    'Sağlayıcının içerik filtresi bu isteği reddetti ({status}). Başka türlü ifade edip yeniden deneyin.',
  'err.notFound': 'Sağlayıcı bu adresi tanımıyor (404).',
  'err.server': 'Sağlayıcı bir hatayla yanıt verdi ({status}). Biraz sonra yeniden deneyin.',
  'err.network':
    'Sağlayıcıya ulaşılamadı. Bağlantıyı denetleyin; bir tarayıcı eklentisi de isteği engelleyebilir.',
  'err.offline': 'Çevrimdışısınız. Bağlanın ve yeniden deneyin.',
  'err.noModels': 'Anahtar çalışıyor, ancak sağlayıcının araç çağırabilen bir sohbet modeli yok.',
  'err.badResponse': 'Sağlayıcı, uygulamanın beklemediği bir şekilde yanıt verdi.',
  'err.invalidCredential':
    'Bazı bilgiler sağlayıcının kullandığı biçimde değil. Kontrol edip tekrar deneyin.',
  'err.localUnreachable':
    '{url} adresinde hiçbir şey yanıt vermedi. Sunucunun bu adres ve bağlantı noktasında çalıştığını denetleyin. Safari’de bir web sitesi bilgisayarınıza erişemez: Chrome, Edge veya Firefox kullanın.',
  'err.localCors':
    '{url} adresindeki sunucu yanıt verdi ama bu sayfayı reddetti (CORS). {origin} adresini kabul etmesine izin verin - {fix} - ve yeniden başlatın.',
  'err.localBlocked':
    'Tarayıcı bu sitenin {url} adresine erişmesine izin vermiyor. Site ayarlarında (adres çubuğunun yanında) ağınıza veya bu cihaza erişime izin verin, sonra yeniden deneyin.',
  'err.localUrlInvalid':
    'Bu bir sunucu adresi değil. http://localhost:11434/v1 gibi bir adres girin.',
  'err.localUrlScheme': 'Yalnızca http:// ve https:// adresleri kullanılabilir.',
  'err.localUrlInsecure':
    'Düz http yalnızca localhost veya 127.0.0.1 (bu bilgisayar) üzerinde çalışır: başka yerlerde tarayıcılar bunu bir https sayfasından reddeder, uygulamanın güvenlik ilkesi de öyle. Başka bir bilgisayardaki sunucu için https kullanın.',
  'err.localUrlUserinfo':
    'Adrese kullanıcı adı veya parola koymayın: anahtarı kendi alanına girin.',
  'err.localUrlQuery': 'Adresi ? veya # olmadan girin.',
  'err.localUrlOutside':
    'Uygulama, sunucunun adresi ({base}) dışına istek göndermedi: anahtarı yalnızca bu adres alır.',
  'err.localImageElsewhere':
    'Sunucunuz başka bir adresteki bir görselle yanıt verdi. Uygulama görselleri yalnızca sunucunun kendisinden alır.',
  'err.localWindow': 'Bağlam penceresi bir token sayısıdır, 2.048 ve üzeri.',
  'err.localNoModels':
    'Sunucu yanıt veriyor ama kullanılabilir bir model listelemiyor - ne sohbet, ne görsel, ne konuşma modeli. Önce birini yükleyin (örneğin ollama pull llama3.2).',
  'err.cfAccessPair':
    'Cloudflare Access hem Client ID hem Client Secret ister. İkisini de doldurun ya da ikisini de boş bırakın.',
  'err.cfHost':
    'Tarayıcı gateway.ai.cloudflare.com adresini çağıramaz: {origin} adresinin yanıtlarını okumasına izin vermez (CORS). Kendi alan adınızda bir ağ geçidi kullanın (AI Gateway → ağ geçidiniz → Domains).',
  'err.cfCors':
    '{url} adresindeki ağ geçidi yanıt verdi ama bu sayfayı reddetti (CORS). {origin} adresine izin vermeli. Cloudflare Access arkasındaysa Client ID ve Client Secret’ı da kontrol edin.',
  'err.cfUnreachable':
    '{url} adresinde hiçbir şey yanıt vermedi. Ağ geçidi adresini ve bağlantınızı kontrol edin.',
  'err.cfRefused':
    'Ağ geçidi erişimi reddetti ({status}). Ağ geçidi belirtecini ve Cloudflare Access’in Client ID ile Client Secret değerlerini kontrol edin.',
  'err.cfUrlInvalid': 'Bu bir ağ geçidi adresi değil. https://ai.example.com gibi bir adres girin.',
  'err.cfModel':
    'Görsel modeli bir Workers AI kimliğidir, örneğin @cf/black-forest-labs/flux-1-schnell.',
  'err.localHeader':
    'Bu başlık gönderilemez: {name}. Tarayıcının izin verdiği basit bir ad (harf, rakam, tire) ve tek satırlık bir değer kullanın.',
  'err.serverSaid': '{server} bir hatayla yanıt verdi ({status}): “{message}”',
  'err.localRun':
    'Sunucunuz yanıt vermedi. Hâlâ çalıştığını ve bu sayfayı kabul ettiğini kontrol edin (Ayarlar → Sağlayıcılar).',
  'err.run':
    'Yanıt tamamlanamadı. Tekrar deneyin; yinelenirse ayarlardan sağlayıcıyı ve modellerini kontrol edin.',
  'err.runContext':
    'Bu konuşma, önceki kısmı özetlense bile {model} için çok uzun (penceresi ~{window} token). Yeni bir sohbet başlatın veya daha büyük pencereli bir model seçin.',
  'err.runContextNoSize':
    'Bu konuşma, önceki kısmı özetlense bile {model} penceresi için çok uzun. Yeni bir sohbet başlatın veya daha büyük pencereli bir model seçin.',
  'err.runOverhead':
    'Yalnızca ajanın talimatları ve araçları yaklaşık {tokens} token gerektiriyor; bu, {model} penceresinin alabileceğinden fazla. Daha büyük pencereli bir model seçin veya bazı MCP sunucularını ve becerileri kapatın.',
  'err.runNoPlan':
    '{model} ajanın biçimine uymadı: ajanın okuyabileceği bir plan yazmadı. Yeniden deneyin veya daha güçlü bir model seçin.',
  'err.runCutOff':
    '{model} planını bitirmeden {tokens} tokende kesildi. Daha güçlü veya daha büyük pencereli bir model seçin.',
  'err.runCutAssumed':
    '{model}, planını bitirmeden {tokens} tokende kesildi: uygulamanın, {server} hiçbir pencere belirtmediği için varsaydığı {window} tokenlik pencereden payı. Sunucu onu daha büyük bir pencereyle çalıştırıyorsa, bunu bu modelin ince ayarlarına girin.',
  'err.runNoAnswer': '{model} bir yanıt yazmadı. Yeniden deneyin veya daha güçlü bir model seçin.',
  'err.toolsRefused':
    '{server}, {model} için araç çağrılarını reddetti. Ayarlar → Sağlayıcılar bölümünde araç çağrılarını “Talimatlar yoluyla” olarak ayarlayın veya başka bir model seçin.',
  'tiers.title': 'Modeller',
  'tiers.providerTitle': '{provider} modelleri',
  'tiers.lead':
    '{provider} tarafından sunulanlar arasından sizin için seçildi. Her birini değiştirebilirsiniz.',
  'tiers.leadAll':
    'Sağlayıcılarınızın sunduklarından sizin için seçildi. Her rol, herhangi birinin herhangi bir modeli olabilir.',
  'tiers.providerLead':
    '{provider} sağlayıcısının her role verdiği model. O rolde kullanmak için modellerinden birini seçin.',
  'tiers.allRoles': 'Tüm sağlayıcılardaki roller',
  'tiers.smart': 'Akıllı',
  'tiers.smartHint': 'İşi planlar ve yanıtı yazar.',
  'tiers.medium': 'Dengeli',
  'tiers.mediumHint': 'İşin çoğunu yapar.',
  'tiers.cheap': 'Hızlı',
  'tiers.single':
    'Sohbet her şey için {model} modelini kullanıyor. Sohbette “Otomatik” seçtiğinizde bu üçü yeniden geçerli olur.',
  'tiers.cheapHint': 'Basit adımlar, en düşük maliyetle.',
  'tiers.thinkingHint': 'Sohbette yapılan seçim önceliklidir.',
  'tiers.thinkingDevice': 'Bu cihazda: model belirler, burada değil.',
  'tiers.acrossHint':
    'Her rol tüm sağlayıcılarınız arasından seçilir: “Akıllı” için en güçlüsü, “Dengeli” için fiyatına göre en iyisi, “Hızlı” için en ucuzu. Her çağrı kendi sağlayıcısına, kendi anahtarıyla gider.',
  'tiers.fallback':
    'Seçiminiz {model} ({provider}) şu anda kullanılamıyor, bu yüzden bu rol için “Otomatik” kullanılıyor.',
  'tiers.inUse': 'Kullanımda',
  'tiers.inUseHere': 'Kullanımda',
  'tiers.inUseElsewhere': 'Kullanımda: {model} · {provider}',
  'tiers.auto': 'Otomatik',
  'tiers.chooseHere': 'Bir model seçin…',
  'tiers.window': '{tokens} token bağlam',
  'tiers.count': { one: '{count} uygun model', other: '{count} uygun model' },
  'tiers.reused':
    'Bu sağlayıcının üçten az uygun modeli var, bu yüzden bir model birden fazla rol üstleniyor.',
  'tiers.updated': '{date} tarihli liste',
  'tiers.refresh': 'Listeyi yenile',
  'tiers.continue': 'Sohbete başla',
  'use.title': 'Kullanılan modeller',
  'use.lead':
    'Yalnızca burada açık olan modeller kullanılır: “Otomatik” bunların arasından seçer ve uygulamada yalnızca bunlar listelenir. Açık bir grup, sunucunun ona eklediği modelleri de alır.',
  'use.choose': 'Model seç',
  'use.needed': {
    one: '{server} {count} model sunuyor. Uygulamanın hangilerini kullanabileceğini seçin. O zamana kadar yalnızca kendi seçtiğiniz modeller kullanılır.',
    other:
      '{server} {count} model sunuyor. Uygulamanın hangilerini kullanabileceğini seçin. O zamana kadar yalnızca kendi seçtiğiniz modeller kullanılır.',
  },
  'use.noChat':
    '{server} üzerinde kullanılan modellerin hiçbiri sohbet edemiyor. Uygulamanın hangi modelleri kullanabileceğini seçin.',
  'use.allUsed': {
    one: '{count} model kullanılıyor',
    other: '{count} modelin tümü kullanılıyor',
  },
  'use.some': 'Kullanılan: {used}/{total}',
  'use.all': 'Tümü',
  'use.none': 'Hiçbiri',
  'use.group': '{group} grubundaki tüm modelleri kullan',
  'use.model': '{model} modelini kullan',
  'use.other': 'Grupsuz',
  'use.count': '{used}/{total}',
  'use.named': 'Sunucu ayarlarında belirlenmiş',
  'use.pinned': 'Her zaman kullanımda: görsel ve konuşma için',
  'unavail.message': '{model} ({tier}) bu anahtarla kullanılamıyor.',
  'unavail.noBalance': '{model} ({tier}): {provider} hesabının bakiyesi tükendi.',
  'unavail.refused': '{model} ({tier}): {provider} anahtarı kabul etmedi.',
  'unavail.action': 'Başka bir model seçin',
  'reason.newest': 'en yeni {family}',
  'reason.newestPreview': 'en yeni {family}, önizleme sürümü',
  'reason.cheapest': 'araç kullananlar arasında en ucuzu',
  'reason.priciest': 'en pahalısı, yani büyük olasılıkla en yeteneklisi',
  'reason.middle': 'fiyatı diğer ikisinin arasında',
  'reason.nearest': 'kalanlar arasında en yakını',
  'reason.reused': '“{tier}” ile aynı',
  'reason.only': 'tek uygun model',
  'reason.override': 'sizin seçiminiz',
  'reason.across': '{reason}, sağlayıcılarınız arasında bu rol için en iyisi',
  'chat.emptyTitle': 'Nasıl yardımcı olabilirim?',
  'chat.voiceMessage': 'Sesli mesaj',
  'chat.notHere':
    'Bu sohbet bu cihazda yok. Sohbetler oluşturuldukları tarayıcıda saklanır: bir sohbetin bağlantısı onu yalnızca orada açar.',
  'chats.stops': 'Yanıtlar hâlâ yazılıyor. Bu işlem onları durdurur.',
  'chat.emptyLead':
    'İstediğiniz dilde sorun. Toplamlar, tarihler ya da bir listeyi düzenlemek gibi kesin yanıtlar için küçük bir program çalıştırabilirim.',
  'chat.try1': 'Yılın bitmesine kaç gün kaldı?',
  'chat.try2': 'Bu listeyi sırala ve tekrarları çıkar: armut, elma, incir, elma, kivi, armut',
  'chat.try3': 'Bir daveti kibarca geri çevirmek için yazmama yardım et',
  'chat.orchestrate': 'Bir görevi ajan grafiği olarak çalıştır',
  'chat.orchestrateHint': 'Ajan grafiği için görevi açıklayın.',
  'chat.orchestrateExample':
    'Backend için üç programlama dilini karşılaştır:\n1. En popüler diller hakkında bilgi topla\n2. İlk 3’ü seç ve paralel olarak bir dili değerlendirme ölçütlerini seç\n3. Seçilen dilleri paralel olarak değerlendir\n4. Değerlendirmeleri eleştirmenlere gözden geçirt\n5. Sonucu güzel bir HTML tablosunda topla',
  'chat.settings': 'Ayarlar',
  'chat.provider': 'Sağlayıcı',
  'chat.auto': 'Otomatik',
  'chat.autoAcross': 'Tüm sağlayıcılarda otomatik',
  'chat.autoAcrossShort': 'Otomatik · tümü',
  'chat.thinkingFallback': 'Varsayılan ({level} bu modeller için kullanılamıyor)',
  'chat.fitDone':
    '{model} modeline geçildi (pencere ~{window} token): önceki konuşma sığması için {by} tarafından özetlendi.',
  'chat.fitTooLong':
    '{model} modeline geçildi (pencere ~{window} token): {by} tarafından özetlense bile bu konuşma onun için çok uzun. Yeni bir sohbet başlatın veya daha büyük pencereli bir model seçin.',
  'chat.fitNone':
    'Bu konuşma {model} için çok uzun (pencere ~{window} token) ve bağlı hiçbir model onu özetleyemedi. Yeni bir sohbet başlatın veya daha büyük pencereli bir model seçin.',
  'chat.runWindow': 'pencere ~{tokens}',
  'chat.runWindowCompacted': 'pencere ~{tokens} · sıkıştırıldı',
  'chat.fitOverhead':
    '{model} modelinin penceresi (~{window} token) yalnızca asistanın talimatları ve araçları için bile çok küçük (yaklaşık {tokens} token). Daha büyük pencereli bir model seçin.',
  'chat.fitOverheadDevice':
    '{model} modelinin penceresi (~{window} token) bu cihazda asistanın talimatları ve araçları için çok küçük (yaklaşık {tokens} token). Daha büyük pencereli bir model seçin.',
  'chat.noFileWritten': 'Bu yanıtta hiçbir dosya yazılmadı.',
  'chat.tooSmall': 'bu sohbet için çok küçük',
  'chat.noToolCalls': 'talimatlar yoluyla araçlar',
  'models.showAll': 'Tüm modelleri göster',
  'models.hideUnfit': 'Ajanı çalıştıramayan modelleri gizle',
  'models.hiddenNote':
    'Ajanı çalıştıramayan gizli modeller: {count}. Nedeniyle görmek için açın; yine de birini seçebilirsiniz.',
  'models.whyNotChat': 'sohbet modeli değil',
  'models.whyNoTools': 'araç çağrısı yok',
  'models.whyTooSmall': 'ajan için çok küçük',
  'picker.title': 'Bir model seçin',
  'picker.open': 'Tüm modellerde ara…',
  'picker.search': 'Model ara',
  'picker.pinned': 'Sabitlenenler',
  'picker.recent': 'Son kullanılanlar',
  'picker.pin': '{model} sabitle',
  'picker.unpin': '{model} sabitlemesini kaldır',
  'picker.none': '“{query}” ile eşleşen model yok.',
  'picker.tools': 'araçlar',
  'picker.vision': 'görseller',
  'chat.allModels': 'Tüm modeller…',
  'files.add': 'Dosya ekle',
  'files.downloadAll': 'Tümünü indir (.zip)',
  'files.clear': 'Tüm dosyaları sil',
  'files.clearConfirm': 'Bu cihazdaki tüm dosyalar silinsin mi? Bu işlem geri alınamaz.',
  'files.note': 'Dosyalar bu tarayıcıda kalır. Asistan onları okuyabilir ve yenilerini yazabilir.',
  'files.tooLarge': '{name} {mb} MB’tan büyük olduğu için eklenmedi.',
  'files.tooManyPixels': '{name} {mp} megapikselden büyük olduğu için eklenmedi.',
  'files.originalNotKept':
    '{name} {mb} MB’tan büyük olduğu için bu cihazda yalnızca metni saklandı; orijinal kaydedilmedi.',
  'files.quota': 'Bu tarayıcıda {name} için yer kalmadı. Bazı dosyaları silip yeniden deneyin.',
  'files.failed': '{name} kaydedilemedi.',
  'files.zipTooLarge':
    'Dosyalar toplamda {mb} MB’tan büyük: bu tarayıcıda tek bir arşiv için fazla. Dosyaları tek tek indirin.',
  'files.zipFailed': 'Arşiv oluşturulamadı.',
  'pdf.scanSeen': 'Tarama · asistanın gördüğü sayfalar: {shown}/{total}',
  'pdf.scanNoImages': 'Tarama · bu sohbet modeli resim okuyamıyor, bu yüzden asistan onu göremiyor',
  'pdf.mixedSeen': 'Asistanın resim olarak gördüğü taranmış sayfalar: {shown}/{pages}',
  'pdf.mixedNoImages': 'Bu sohbet modelinin okuyamadığı taranmış sayfalar: {pages}',
  'pdf.scanReading': '{name} taraması okunuyor: sayfa {page}/{total}',
  'pdf.scanStop': 'Durdur',
  'pdf.scanUnreadable': 'Bu PDF bir tarama ve sayfalarının hiçbiri resim olarak okunamadı.',
  'pdf.scanProtected':
    'Bu PDF parolayla korunuyor veya kısıtlanmış, bu yüzden taranmış sayfaları burada okunamaz. Korumasız kaydedilmiş bir kopyası (örneğin PDF olarak yazdırılmış) okunabilir.',
  'pdf.scanStopped': 'Durduruldu: {name} dosyasından hiçbir şey eklenmedi.',
  'pdf.failed': 'Bu PDF okunamadı. Bozuk, parola korumalı veya çok büyük olabilir.',
  'att.noImages':
    'Sohbet modeli görselleri okuyamıyor. Ayarlar’dan başka bir model seçin veya görseli sözcüklerle anlatın.',
  'att.noFiles': 'Sohbet modeli bu tür dosyayı okuyamıyor. Bunun yerine metnini yapıştırın.',
  'img.title': 'Görseller',
  'img.lead':
    'Asistan, bağlı bir sağlayıcının görsel modeliyle resim oluşturabilir. Her resmin ücreti anahtarınızla ödenir.',
  'img.leadOff':
    'Asistan, bağlı bir sağlayıcının görsel modeliyle (her resmin ücreti anahtarınızla ödenir), kendi sunucunuzla ya da bu cihazda resim oluşturabilir.',
  'img.leadServer':
    'Asistan, sunucunuzun ({server}) görsel modeliyle resim oluşturur. Orada çalışır: hiçbir sağlayıcı bunun için anahtarınızdan ücret almaz.',
  'img.leadGateway':
    'Asistan, Cloudflare AI Gateway’iniz üzerinden bir Workers AI görsel modeliyle resim oluşturur. Cloudflare ücretini hesabınıza yazar.',
  'img.leadDevice':
    'Asistan, bu cihazda {model} ile resim oluşturur. Burada çalışır: ücretsizdir ve model indirildikten sonra çevrimdışı da çalışır.',
  'img.off': 'Kapalı',
  'img.model': 'Görsel modeli',
  'img.auto': 'Otomatik: {model}',
  'img.none':
    'Bağlı sağlayıcıların hiçbiri burada görsel oluşturamıyor. Google AI, OpenAI, OpenRouter ve Cloudflare AI Gateway oluşturabilir.',
  'img.noModel': 'Bu {provider} anahtarında hiç görsel modeli yok.',
  'img.pictures': 'Bir görsel istediğimde',
  'img.picturesAsk': 'Bana sor',
  'img.picturesGenerate': 'Her zaman oluştur',
  'img.picturesDraw': 'Her zaman çiz',
  'img.picturesNote':
    '“Bana sor”: asistan her sohbette bir kez, görsel mi oluşturacağını (bu anahtarın görsel kotasını kullanır) yoksa SVG olarak mı çizeceğini sorar.',
  'img.picturesNoteServer':
    '“Bana sor”: asistan her sohbette bir kez, görsel mi oluşturacağını (sunucunuz yapar) yoksa SVG olarak mı çizeceğini sorar.',
  'img.picturesNoteGateway':
    'Bana sor: asistan her sohbette bir kez, görsel mi üretsin (ağ geçidiniz yapar, ücretini Cloudflare alır) yoksa SVG olarak mı çizsin diye sorar.',
  'img.picturesNoteDevice':
    '“Bana sor”: asistan her sohbette bir kez, görsel mi oluşturacağını (bu cihazda, ücretsiz yapılır) yoksa SVG olarak mı çizeceğini sorar.',
  'img.deviceNote':
    'Görselleri bu cihazda {model} oluşturur: açıklama hiçbir yere gönderilmez ve ücretsizdir. Bir görsel 384 × 384 pikseldir ve birkaç dakika sürer; sohbet ne kadarının bittiğini Durdur düğmesiyle gösterir.',
  'img.deviceNoteCpu':
    'Görselleri bu cihazda {model} oluşturur: açıklama hiçbir yere gönderilmez ve ücretsizdir. Bir görsel 512 × 512 pikseldir ve birkaç dakika sürer; sohbet ne kadarının bittiğini Durdur düğmesiyle gösterir.',
  'img.deviceNote512':
    'Görselleri bu cihazda {model} oluşturur: açıklama hiçbir yere gönderilmez ve ücretsizdir. Bir görsel 512 × 512 pikseldir ve birkaç dakika sürer; sohbet ne kadarının bittiğini Durdur düğmesiyle gösterir.',
  'img.deviceNote1024':
    'Görselleri bu cihazda {model} oluşturur: açıklama hiçbir yere gönderilmez ve ücretsizdir. Bir görsel 1024 × 1024 pikseldir ve birkaç dakika sürer; sohbet ne kadarının bittiğini Durdur düğmesiyle gösterir.',
  'img.deviceOffer':
    'Görseller bu cihazda da, sağlayıcı olmadan ve hiçbir şey gönderilmeden oluşturulabilir: aşağıdan {model} ({size}) indirin, sonra yukarıda “{option}” seçin. Grafik çipinde çalışır ve görsel başına birkaç dakika sürer.',
  'img.deviceModel': 'Bu cihazdaki model',
  'img.deviceOfferCpu':
    'Görseller bu cihazda da, sağlayıcı olmadan ve hiçbir şey gönderilmeden oluşturulabilir: aşağıdan {model} ({size}) indirin, sonra yukarıda “{option}” seçin. İşlemcide çalışır ve görsel başına birkaç dakika sürer.',
  'img.deviceAbsent':
    'Görseller bu cihazda oluşturulacak şekilde ayarlı, ama {model} burada değil - silinmiş, tarayıcı temizlemiş ya da bu başka bir cihaz. Aşağıdan indirin veya bir sağlayıcı seçin: o zamana kadar görsel oluşturulmaz.',
  'img.deviceMaking': 'Görsel bu cihazda oluşturuluyor: %{percent}',
  'img.deviceLoading': '{model} bu cihazda yükleniyor…',
  'img.references':
    'Sizin ya da gösterdiğiniz bir şeyin görseli için (eklenmiş bir fotoğraf, dosyalarınızdaki bir görsel) asistan, sonuç ona benzesin diye bu görseli açıklamayla birlikte {provider} hizmetine gönderir.',
  'img.noReferences':
    'Bu görsel modeli yalnızca sözcüklerle çalışır: eklenmiş bir fotoğrafı kullanamaz, bu yüzden sizin görseliniz size benzemez.',
  'img.refused': 'Resim oluşturulmadı. {reason}',
  'search.title': 'Web araması',
  'search.lead':
    "Asistan, bir soru güncel bilgi gerektirdiğinde web'de arama yapabilir. Sonuçlar adımının altında görünür ve yanıt onlara atıf yapar; bir sonuç yeni sekmede açılır. Uygulamanın kendisi hiçbir sayfayı indirmez.",
  'search.on': "Web'de ara",
  'search.model': 'Arama yapan model',
  'search.noModel': 'Bu {provider} anahtarında arama yapabilen bir model yok.',
  'search.sends':
    'Bir arama {provider} sağlayıcısına yalnızca asistanın yazdığı sorguyu gönderir - asla konuşmanızı veya dosyalarınızı değil - {provider} anahtarınızla.',
  'search.costGoogle':
    "Her arama, Google Search ile kısa bir Gemini çağrısıdır. Google'ın ücretsiz katmanı model ve anahtar başına günde yaklaşık 20 aramaya izin verir; bazı modellerde ve yeni hesaplarda ücretsiz arama yoktur.",
  'search.costAnthropic':
    'Anthropic 1.000 arama için 10 USD ücret alır. Hesabın bir yöneticisi web aramasını kapatabilir.',
  'search.costOpenai':
    'OpenAI, akıl yürüten bir modelle 1.000 arama için 10 USD, onsuz 25 USD ücret alır.',
  'search.costOpenrouter':
    'OpenRouter her aramayı kredilerinizden düşer (Exa aramasıyla yaklaşık 0,007 USD), ücretsiz bir modelde de.',
  'search.costKimi': 'Moonshot AI arama başına 0,005 USD ücret alır.',
  'search.costQwen':
    "Model Studio her arama için ücret alır: Singapur'da 1.000 arama için 10 USD, Pekin'de 1.000 arama için yaklaşık 0,57 USD.",
  'search.tokens':
    "Arama modelinin token'ları buna eklenir; yanıtın kullanımına sayılırlar, arama başına ücretler sayılmaz.",
  'search.failed': 'Web araması yapılmadı ({model}). {reason} Yanıt onsuz devam etti.',
  'search.quota':
    'Bu modelin bu anahtardaki arama kotası şimdilik doldu ({status}) ya da anahtarın planında hiç yok.',
  'search.notOffered':
    'Bu model bu anahtar için kullanılamıyor ({status}): arama için başka bir model seçin.',
  'search.disabled': 'Web araması bu hesap için kapalı; yöneticisi açabilir.',
  'search.action': 'Web araması ayarları',
  'voice.title': 'Ses',
  'voice.lead': 'Yazmak yerine konuşun ve yanıtları dinleyin.',
  'voice.stt': 'Konuşmadan metne',
  'voice.sttNone':
    'Sağlayıcılarınızdan hiçbiri burada konuşmayı metne çevirmiyor (Google, OpenAI, OpenRouter ve Cloudflare AI Gateway çeviriyor).',
  'voice.sttModel': 'Konuşmadan metne modeli',
  'voice.sttSound':
    'Ses, yalnızca mikrofonu kullandığınızda veya bir kayıt eklediğinizde anahtarınızla {provider} sağlayıcısına gider. Mikrofonun duyduğu bu cihazda saklanmaz.',
  'voice.sttCostOpenai':
    'OpenAI ses dakikası başına ücret alır: yaklaşık $0.0045 (gpt-transcribe).',
  'voice.sttCostGoogle':
    'Google sesi modelin girdi tokenleri olarak ücretlendirir (saniyede yaklaşık 25); ücretsiz anahtarın günlük sınırı vardır.',
  'voice.sttCostOpenrouter':
    "Bu cihazda kayıt bir WAV dosyasına dönüştürülür; OpenRouter onu seçilen modelin kendi sağlayıcısına iletir ve sağlayıcıdan yalnızca söyleneni yazması istenir. Bu modelin ses girdisi olarak, OpenRouter'ın onun için listelediği fiyatlarla ücretlendirilir.",
  'voice.dictation': 'Dikte: mesaj kutusundaki mikrofon',
  'voice.engine': 'Tanıyan',
  'voice.engineProvider': '{provider}, anahtarınızla',
  'voice.engineGateway': 'Cloudflare AI Gateway’iniz',
  'voice.engineBrowser': 'Tarayıcının kendi konuşma hizmeti',
  'voice.engineBrowserNote':
    'Tarayıcının hizmetiyle sesiniz tarayıcıyı yapana gider – Chrome’da Google, Safari’de Apple – bağladığınız bir sağlayıcıya değil.',
  'voice.readTitle': 'Sesli okuma',
  'voice.read': 'Her yanıtta bir Dinle düğmesi',
  'voice.readBy': 'Okuyan',
  'voice.readDevice': 'Bu cihazın sesleri (ücretsiz)',
  'voice.readDeviceNote':
    'Tarayıcının seslerinin çoğu bu cihazdadır ve çevrimdışı çalışır; çevrimiçi bir ses (işaretli) metni tarayıcıyı yapana gönderir.',
  'voice.online': 'çevrimiçi',
  'voice.readProvider': '{provider} sesi',
  'voice.readClone': 'Bu cihazdaki sesiniz',
  'voice.readModel': 'Bu cihazda bir ses modeli',
  'voice.cloneNote':
    '{voice} bu cihazda İngilizce okur: hiçbir şey gönderilmez. Diğer dilleri aşağıdaki cihaz sesi okur. İlk parça biraz sürer.',
  'voice.modelNote':
    '{model} bu cihazda seçilen sesle okur: hiçbir şey gönderilmez ve ücretsizdir. Bilmediği bir dili aşağıdaki cihaz sesi okur. İlk parça biraz sürer.',
  'voice.cloneOther': 'Bu cihazdaki sesiniz yalnızca İngilizce konuşur: bunu cihazın sesi okudu.',
  'voice.modelOther': '{model} bu dili konuşmuyor: cihazın sesi okudu.',
  'voice.readSends':
    'Dinle’ye her bastığınızda yanıtın metni anahtarınızla {provider} sağlayıcısına gider.',
  'voice.readSendsServer': 'Dinle’ye her bastığınızda yanıtın metni sunucunuza ({provider}) gider.',
  'voice.readSendsGateway':
    'Dinle’ye her bastığınızda yanıtın metni Cloudflare AI Gateway’inizden geçer.',
  'voice.sttSoundGateway':
    'Ses, yalnızca mikrofonu kullandığınızda veya bir kayıt eklediğinizde Cloudflare AI Gateway’inizden geçer. Mikrofonun duyduğu bu cihazda saklanmaz.',
  'voice.sttCostCloudflare':
    'Workers AI ses dakikası başına ücretlendirir: yaklaşık $0.0005 (whisper-large-v3-turbo).',
  'voice.ttsCostCloudflare':
    'Workers AI okunan metne göre ücretlendirir: bin karakter başına $0.015 (aura-1) ya da $0.030 (aura-2).',
  'voice.ttsModel': 'Metinden konuşmaya modeli',
  'voice.ttsCostOpenai':
    'OpenAI okunan metin için ücret alır: dakikada yaklaşık $0.015 (gpt-4o-mini-tts), milyon karakter başına $15 (tts-1).',
  'voice.ttsCostGoogle':
    'Google konuşmayı modelin çıktı tokenleri olarak ücretlendirir; ücretsiz anahtarın günlük sınırı vardır.',
  'voice.voice': 'Ses',
  'voice.voiceDefault': 'tarayıcının varsayılanı',
  'voice.noDeviceVoice': 'Bu tarayıcının bu dil için sesi yok: yanıtlar varsayılan sesiyle okunur.',
  'voice.cannotRead':
    'Bu tarayıcı sesli okuyamıyor. Bir sağlayıcının sesini ya da başka bir tarayıcı seçin.',
  'voice.failed': 'Konuşmadan metne çalışmadı: {reason}',
  'voice.ttsCostLocal': 'Ücretsiz: kendi sunucunuz okur.',
  'voice.readFallback': 'Sunucunuz yanıt vermedi, bu yüzden bu yanıt bu cihazın sesiyle okunuyor.',
  'voice.readReplaced':
    '{provider} şu anda kullanılabilir bir ses sunmuyor, bu yüzden bu yanıt başka bir sesle okunuyor.',
  'voice.readFailed': 'Sesli okuma çalışmadı: {reason}',
  'voice.notTranscript':
    'Model, söylenenin dökümüyle yanıt vermedi: Ayarlar → Ses bölümünden başka bir konuşmadan metne modeli seçin.',
  'voice.unreadable': 'Bu tarayıcı kaydı okuyamadı.',
  'voice.tooLong': 'Kayıt 5 dakikadan uzun.',
  'voice.pendingStt':
    'Konuşmayı metne çevirme {model} olarak ayarlı ve bu model henüz bu cihazda yok: indirilene kadar dikte ve “Sırayla” modu kapalı.',
  'voice.pendingRead':
    'Sesli okuma {model} olarak ayarlı ve bu model henüz bu cihazda yok: indirilene kadar cihazın sesleri okur.',
  'voice.pendingSetup':
    'Ayarlar → Ses bölümünde seçilen {model} bu cihazda çalışamıyor: oradan başka bir model seçin.',
  'voice.pendingAction': 'Ses ayarları',
  'talk.title': 'Konuşma',
  'talk.lead':
    'Ellerinizi kullanmadan konuşun: asistan dinler, sesli yanıt verir ve yeniden dinler. Söylenenler sohbette metin olarak kalır. Ses saklanmaz.',
  'talk.on': 'Sesli konuşma',
  'talk.way': 'Konuşma yöntemi',
  'talk.wayLive': 'Google AI canlı akışı',
  'talk.wayChain': 'Tanıma ve sesli okuma',
  'talk.price': 'Dakikada yaklaşık {price}',
  'talk.priceUnder': 'Dakikada {price} altında',
  'talk.soundLive': 'Ses, anahtarınızla Google AI’a canlı aktarılır ve Google sesli yanıt verir.',
  'talk.soundSent': 'Ses, yazıya dökülmesi için anahtarınızla {provider} hizmetine gönderilir.',
  'talk.soundServer': 'Ses, yazıya dökülmesi için sunucunuza, {provider}, gönderilir.',
  'talk.soundGateway': 'Ses, yazıya dökülmesi için Cloudflare AI Gateway’inizden geçer.',
  'talk.soundHere': 'Konuşma bu cihazda tanınır ve sesi hiçbir yere gönderilmez.',
  'talk.readBy': 'Yanıtları {provider} sesli okur ve metinlerini alır.',
  'talk.readBrowser': 'Yanıtları tarayıcınızın sesleri okur.',
  'talk.readHere': 'Yanıtları bu cihazdaki bir ses modeli okur.',
  'talk.none':
    'Burada konuşmak için Google AI’ı ya da konuşma tanıyan bir sağlayıcıyı bağlayın veya bir konuşma modeli indirin.',
  'talk.name': 'Asistanın adı',
  'talk.nameHint': 'Ona bu adla seslenebilirsiniz. Boş: ad yok.',
  'talk.silence': 'Şu kadar sessizlikten sonra bitir',
  'talk.max': 'En uzun konuşma',
  'talk.minutes': '{count} dk',
  'talk.strict': 'Sözlü “evet” için bir sayı da gerekir',
  'talk.strictHint':
    'Konuşmada “evet” ve duyduğunuz sayıyı söyleyin; Sırayla modunda yalnızca bir düğme izin verir.',
  'talk.needsPress': 'Buna yalnızca bir düğmeyle izin verilir: sözlü “evet” yetmez.',
  'talk.bargeIn': 'Okumayı sesle kesme',
  'talk.bargeInOff': 'Kapalı',
  'talk.bargeInOffHint': 'Bir yanıt okunurken mikrofon kapalıdır. Durdur düğmesi okumayı bitirir.',
  'talk.bargeInAuto': 'Akıllı',
  'talk.bargeInAutoHint':
    'Okumayı durdurmak için bir iki saniye konuşmayı sürdürün ve uygulama dinlemeye başlayınca konuşun: okumanın üstüne söyledikleriniz gönderilmez. Tek bir kısa sözcük yetmeyebilir; hoparlörden yalnızca biraz daha yüksek bir ses ise okumayı hiç durdurmayabilir. Cihazın kendi sesleri gibi bazı seslerde sesinizi okumadan ayırt edemez: o zaman mikrofon kapalı kalır. Okumanın sesi çok geç geri geliyorsa, örneğin birçok Bluetooth hoparlörde, sesiniz okumayı durdurmaz: durdurma düğmesini kullanın.',
  'talk.bargeInAlways': 'Her zaman',
  'talk.bargeInAlwaysHint': 'Kulaklıkla. Hoparlörde asistan kendi sesini duyar.',
  'talk.tasks': 'Aynı anda birkaç iş',
  'talk.tasksHint':
    'Siz konuşurken arka planda en fazla 3 görev çalışır. Her biri bir şeyi değiştirmeden önce sorar; nasıl gittiğini sorabilir veya durdurabilirsiniz. Kapalı: her seferinde tek iş.',
  'talk.tasksHintOne':
    'Siz konuşurken görevler arka planda teker teker çalışır: diğerleri sırasını bekler. Her biri bir şeyi değiştirmeden önce sorar; nasıl gittiğini sorabilir veya durdurabilirsiniz.',
  'talk.taskTokens': 'Görevlerin token bütçesi',
  'talk.taskTokensHint':
    'Bir konuşmanın tüm görevleri için toplam. Bittiğinde devam edilsin mi diye sorulur.',
  'talk.tokens': '{tokens} token',
  'talk.tokensNone': 'Sınır yok',
  'talk.autopilot': 'Konuşmalarda otopilot',
  'talk.autopilotHint':
    'İşlemler, geri alınamayanlar da, sorulmadan çalışır. Bir kez uyarı gösterilir.',
  'talk.consentTitle': 'Ses {provider} hizmetine gönderilsin mi?',
  'talk.consentKept': 'Ses saklanmaz. Söylenenler sohbetin olağan iletileri olur.',
  'talk.consentAllow': 'İzin ver ve başlat',
  'talk.autoTitle': 'Otopilotta çalışıyor',
  'talk.autoSoon': 'Konuşmazsanız duyurudan sonra çalışır. İptal için “{stop}” deyin.',
  'talk.autoIn': 'Konuşmazsanız {seconds} sn sonra çalışır. İptal için “{stop}” deyin.',
  'talk.stop': 'Durdur',
  'talk.errorKey':
    '{provider} anahtarı yok ya da reddedildi. “Sağlayıcılar” bölümünden denetleyin.',
  'talk.errorOffline': 'Çevrimdışısınız. Konuşma için bağlantı gerekir.',
  'talk.errorStart': 'Konuşma başlatılamadı.',
  'talk.modes':
    'Her ses modu, mesaj kutusunun altındaki kendi düğmesiyle açılır. Her birinin neyle çalıştığı burada görünür.',
  'talk.change': 'Değiştir',
  'set.title': 'Ayarlar',
  'set.back': 'Sohbete dön',
  'set.closeConfirm': 'Kaydetmeden kapatılsın mı? Forma yazdıklarınız kaybolacak.',
  'set.language': 'Dil',
  'set.languageAuto': 'Otomatik: {language}',
  'set.appearance': 'Görünüm',
  'set.appearanceStandard': 'Standart',
  'set.appearanceGlass': 'Cam',
  'set.appearancePaper': 'Kâğıt',
  'set.appearanceContrast': 'Yüksek kontrast',
  'set.appearanceNote':
    'Cihazınız daha az saydamlık ya da daha fazla kontrast istediğinde cam kendiliğinden opak olur.',
  'set.providers': 'Sağlayıcılar',
  'set.operator': 'Sohbette yanıt veriyor',
  'set.useForChat': 'Sohbette kullan',
  'set.connected': 'Bağlı',
  'set.connect': 'Bağla',
  'set.recheck': 'Anahtarı denetle',
  'set.replaceKey': 'Anahtarı değiştir',
  'set.keyOk': 'Anahtar çalışıyor.',
  'set.remove': 'Anahtarı kaldır',
  'set.removeConfirm': '{provider} anahtarı bu cihazdan kaldırılsın mı?',
  'set.models': 'Modeller',
  'set.subagents': 'Yardımcı ajanlar',
  'set.subagentsLead':
    'Asistan, bir görevin bölümleri için yardımcılar başlatabilir. Aynı modellerde çalışırlar, bu sohbetin bütçesini harcarlar ve değişiklik yapmadan önce sorarlar; tıpkı asistan gibi.',
  'set.tools': 'Araçlar',
  'set.toolsLead': 'Asistanın kendi başına yapabildikleri. Kapattığınızı alamaz.',
  'set.runJs': 'JavaScript çalıştırma',
  'set.runJsLead': 'Kesin hesaplar, tarihler ve veri ayrıştırma. Ağ erişimi yok.',
  'set.runSql': 'SQL tabloları',
  'set.runSqlLead':
    'Toplamlar, gruplama ve sıralama için bellekte bir veritabanı. Bir görev boyunca yaşar.',
  'set.workspace': 'Dosyalar',
  'set.workspaceLead':
    'Asistan dosyalarınızı okur ve yenilerini kaydeder. Dosyalar bu cihazda kalır. Kapatmak hiçbir şeyi silmez.',
  'set.webFetch': 'Siteleri okuma',
  'set.webFetchLead': 'Asistan sayfaları açar ve okur.',
  'set.hosts': 'Site adresi',
  'set.hostsNote':
    '{wildcard} alt alan adlarını kapsar. Tarayıcıda yalnızca buna izin veren siteler okunabilir.',
  'set.hostsNoteAccess':
    '{wildcard} alt alan adlarını kapsar. Yalnızca buna izin veren veya uzantıya izin verdiğiniz siteler okunabilir.',
  'set.hostsSecret': 'Bu bir parola ya da anahtara benziyor.',
  'set.onlyAllowed': 'Yalnızca izin verilenler',
  'set.anySite': 'Herhangi biri',
  'set.anySiteWarn':
    'Asistan bu durumda herkese açık her siteyi okuyabilir ve bir sayfada onu yönlendirmek için yazılmış metin olabilir.',
  'set.hostBad': 'Bir site adresi girin, örneğin en.wikipedia.org.',
  'set.hostDuplicate': '{host} zaten listede.',
  'set.hostsFull': 'Liste dolu. Başka bir site eklemek için birini kaldırın.',
  'set.hostLast': 'Son site listede kalır. Hiçbir site okunmasın istiyorsanız okumayı kapatın.',
  'set.hostsAsk': 'Listede olmayan bir site gerekirse asistan sohbette sorar.',
  'set.siteFromChat': 'sohbetten eklendi',
  'set.keyAdd': 'Anahtar ekle',
  'set.keyAddSite': 'Anahtarlı site ekle',
  'set.keySites': 'Anahtarlı siteler',
  'set.keyHeaders': 'Anahtar eklendi: {names}',
  'set.keyMissing': 'Anahtar yok',
  'set.keyWrites': 'Veri değiştirebilir',
  'set.keyListed': 'Site, izin verilenler listesinde kendiliğinden görünür.',
  'set.keyHow': 'Nasıl gönderilsin',
  'set.keyBearer': 'Bearer belirteci',
  'set.keyCustom': 'Özel üstbilgi',
  'set.keyToken': 'Belirteç',
  'set.keySaved': 'Kaydedildi',
  'set.keyReplace': 'Değiştirmek için yenisini yazın.',
  'set.keyPrivate': 'Asistan anahtarı görmez. Yalnızca {host} adresine gönderilir.',
  'set.keyPrivateSite': 'Asistan anahtarı görmez. Yalnızca bu siteye gönderilir.',
  'set.keyCors': 'Burada yalnızca tarayıcıdan gelen istekleri kabul eden hizmetler çalışır.',
  'set.keyCorsAccess':
    'Tarayıcıdan gelen istekleri kabul etmeyen bir hizmet için sitesini bir sekmede açın ve uzantıya orada izin verin.',
  'set.keyMoreHeader': 'Bir üstbilgi daha ekle',
  'set.keyRemoveHeader': 'Üstbilgiyi kaldır',
  'set.keyWrite': 'Verilerin değiştirilmesine izin ver',
  'set.keyWriteNote':
    'Yoksa asistan yalnızca okuyabilir. Değişiklikler sohbetin olağan kurallarına göre onaylanır.',
  'set.keyDeleteSite': 'Siteyi sil',
  'set.keyDelete': 'Anahtarı sil',
  'set.keyDeleteAsk': '{host} silinsin mi? Anahtarı da silinir.',
  'set.keyDeleteLast':
    '{host} izin verilen tek site olduğu için listede kalır. Yalnızca anahtarı silinir.',
  'set.keyBadHost': 'api.example.com gibi tek bir tam adres yazın, * olmadan.',
  'set.keyHasOne': '{host} için zaten bir anahtar var.',
  'set.keyTooMany': 'En fazla {max} sitenin anahtarı olabilir.',
  'set.keyNoToken': 'Belirteci yazın.',
  'set.keyNoName': 'Üstbilgi adını yazın.',
  'set.keyBadName': '{name} bir üstbilgi adı değil.',
  'set.keyRefusedName': 'Tarayıcı {name} üstbilgisinin ayarlanmasına izin vermez.',
  'set.keyTwice': '{name} iki kez yazılmış.',
  'set.keyNoValue': 'Üstbilginin değerini yazın.',
  'set.keyBadValue': 'Değer; Latin harfleri, rakamlar ve işaretlerden oluşan tek bir satırdır.',
  'set.keyManyHeaders': 'Bir site için en fazla {max} üstbilgi.',
  'set.keyNotSaved': 'Anahtar kaydedilemedi.',
  'chat.siteBlocked':
    '{host} tarayıcıya yanıt vermedi. Burada yalnızca tarayıcıdan gelen istekleri kabul eden hizmetler çalışır; site kapalı da olabilir.',
  'chat.siteBlockedAccess':
    '{host} yanıt vermedi. Tarayıcıdan gelen istekleri kabul etmiyorsa onu bir sekmede açın ve uzantıya orada izin verin; site kapalı da olabilir.',
  'chat.siteBlockedWrite':
    'Değişiklik yine de yapılmış olabilir: yeniden denemeden önce sitede kontrol edin.',
  'set.siteListFull':
    'Site listesi dolu olduğu için {host} kaydedilmedi. Asistan şimdilik okuyabilir, daha sonra yeniden sorar.',
  'set.siteNotSaved':
    '{host} site listesine eklenemedi. Asistan şimdilik okuyabilir, daha sonra yeniden sorar.',
  'set.ask': 'Size sorular',
  'set.askLead': 'Asistan bir şey eksik kaldığında size sorabilir.',
  'set.approvals': 'Onaylar',
  'set.approvalsLead': 'Bir işlemden önce ne zaman sorulacağı. Aynı ayar sohbette de değişir.',
  'set.data': 'Verileriniz',
  'set.dataText':
    'Anahtarlar, sohbetler ve ayarlar bu tarayıcıda kalır. Mesajlarınız yalnızca modelleri sohbette yanıt veren sağlayıcılara, her birine kendi anahtarıyla gider.',
  'set.dataFiles':
    'Eklediğiniz ve asistanın yazdığı dosyalar da bu tarayıcıda saklanır ve diğer her şeyle birlikte silinir.',
  'set.deleteAll': 'Bu cihazdaki her şeyi sil',
  'set.deleteAllText':
    'Anahtarlarınızı, sohbetlerinizi, model listelerinizi ve ayarlarınızı bu tarayıcıdan, uygulamanın çevrimdışı kopyasıyla birlikte kaldırır. Sağlayıcılar bunlardan hiçbirini saklamaz.',
  'set.deleteAllConfirm':
    'Anahtarlarınız, sohbetleriniz, model listeleriniz ve ayarlarınız bu cihazdan silinsin mi? Bu işlem geri alınamaz.',
  'legal.note': 'Ücretsiz ve açık kaynak, olduğu gibi ve hiçbir garanti olmadan sunulur.',
  'legal.terms': 'Kullanım koşulları',
  'legal.support': 'Projeye destek',
  'set.deleteAllGo': 'Her şeyi sil',
  'set.deleteHeld':
    'Henüz her şey silinmedi: verileriniz hâlâ kullanımda. Uygulamanın diğer sekmelerini ve pencerelerini kapatın; silme işlemi kendiliğinden tamamlanır.',
  'bk.backUpFirst': 'Önce yedekle',
  'bk.title': 'Yedek',
  'bk.lead':
    'Sohbetleriniz, ayarlarınız, seçtiğiniz modeller, becerileriniz ve MCP sunucularınızla tek bir dosya – isterseniz dosyalarınız ve anahtarlarınızla birlikte. Bu tarayıcının dışında saklayın: Dosyalar’da, bir bulutta ya da bir bilgisayarda.',
  'bk.ios':
    'iPhone ve iPad’de ana ekrandaki her uygulama kopyasının kendi anahtarları, sohbetleri ve dosyaları vardır: yeniden eklenen bir kopya boş başlar, bir kopyayı kaldırmak da içindekileri siler. Yeni bir kopyaya geçmek için eskisinde yedekleyin, yenisinde geri yükleyin.',
  'bk.last': 'Son yedek: {date}',
  'bk.never': 'Son yedek: henüz yok',
  'bk.backUp': 'Yedekle',
  'bk.restore': 'Yedekten geri yükle',
  'bk.start':
    'Uygulamanın başka bir kopyasından mı geliyorsunuz? Onun yedeğini burada geri yükleyin.',
  'bk.includeFiles': 'Dosyaları da ekle',
  'bk.filesCount': 'Dosyalar: {count}, {size}',
  'bk.passphraseTitle': 'Anahtarlar (isteğe bağlı)',
  'bk.passphrase': 'Parola cümlesi',
  'bk.passphraseAgain': 'Parola cümlesi tekrar',
  'bk.passphraseHint':
    'En az {min} karakter. Birbiriyle ilgisiz birkaç sözcük kolay hatırlanır, zor tahmin edilir.',
  'bk.strength.weak': 'Güç: zayıf',
  'bk.strength.fair': 'Güç: orta',
  'bk.strength.strong': 'Güç: güçlü',
  'bk.noKeys':
    'Parola cümlesi olmadan anahtarlar bu yedekte yer almaz – geri yüklemeden sonra onları yeniden gireceksiniz.',
  'bk.withKeys':
    'Anahtarlarınız ve MCP üst bilgi değerleri bu parola cümlesiyle şifrelenerek yedeğe girer. O olmadan kimse onları okuyamaz, bu uygulama da. Parola cümlesini dosyadan ayrı saklayın.',
  'bk.oauthNote':
    'MCP sunucularındaki oturumlar hiçbir zaman yedekte yer almaz: geri yüklemeden sonra yeniden oturum açın.',
  'bk.download': 'Yedeği indir',
  'bk.saved': '{name} olarak kaydedildi. Bu tarayıcının dışında saklayın.',
  'bk.err.short': 'Parola cümlesi {min} karakterden kısa.',
  'bk.err.mismatch': 'İki parola cümlesi aynı değil.',
  'bk.err.files':
    'Dosyalarınız toplamda {mb} MB’tan büyük: tek bir yedek için fazla. “Dosyaları da ekle” işaretini kaldırın ya da önce bazı dosyaları silin.',
  'bk.err.failed': 'Yedek oluşturulamadı. Hiçbir şey kaydedilmedi.',
  'bk.restoreLead':
    'Bu uygulamanın oluşturduğu bir yedek dosyası seçin. İçinde ne olduğunu görmeden hiçbir şey yazılmaz.',
  'bk.choose': 'Yedek dosyasını seç',
  'bk.made': 'Oluşturulma: {date}.',
  'bk.part.chats': 'Sohbetler: {count}',
  'bk.part.settings': 'Ayarlar (sizinkiler değiştirilir)',
  'bk.part.settingsOver': 'Ayarlar (yedektekiler sizinkilerin yerini alır)',
  'bk.part.models': 'Seçilen modeller: {count}',
  'bk.part.skills': 'Beceriler: {count}',
  'bk.part.mcp': 'MCP sunucuları: {count}',
  'bk.part.memory': 'Notlar: {count}',
  'bk.part.lessons': 'Dersler: {count}',
  'bk.part.bad': 'Bu bölüm denetimlerden geçemedi ve dışarıda bırakıldı.',
  'bk.replaceSkills': 'Aynı adlı becerilerimi değiştir: {names}',
  'bk.fl.lead': 'Flutter uygulaması tarafından yapıldı. Bu uygulamada olmayanlar dışarıda kalır:',
  'bk.fl.chatSource': 'Bir sunucudaki ajanla sohbetler, normal sohbet olarak döner: {count}',
  'bk.fl.skillBuiltin': 'Burada yerleşik bir becerinin adını taşıyan beceriler: {count}',
  'bk.fl.sse': 'Eski HTTP+SSE protokolüyle çalışan MCP sunucuları: {count}',
  'bk.fl.deviceChat': 'O cihazdaki sohbet modeli: burada bir model indirin.',
  'bk.fl.backend': 'Ajan sunucusu: burada bir sağlayıcı değil.',
  'bk.fl.look': 'Görünüm: bu uygulama kendi görünümünü korur.',
  'bk.fl.server': 'Sunucunuzun adresi yalnızca anahtarlarla birlikte geri gelir.',
  'bk.fl.gateway': 'Ağ geçidinin adresi yalnızca anahtarlarla birlikte geri gelir.',
  'bk.fl.settings':
    'Flutter uygulamasının kendi anahtarları, bağlam penceresi ve adım başına turları, o cihazın sesi ve elle yazılan modeller.',
  'bk.fl.keysLeft': 'Burada sağlayıcısı olmayan anahtarlar, dışarıda bırakıldı: {count}',
  'bk.unread': 'Geri yükleme bunları alamadığı için dışarıda bırakıldı: {count}',
  'bk.leftOut': 'Geri yükleme bunları almayacağı için dosyada yok ({count}): {names}',
  'bk.merge':
    'Sohbetler ve dosyalar sizinkilerin yanına eklenir, sizin hiçbir şeyinizin üzerine yazılmaz. İki tarafta da olan bir sohbet daha yeni sürümüyle kalır.',
  'bk.keysInside': 'Anahtarlar bu yedekte, bir parola cümlesiyle korunuyor.',
  'bk.keysOutside': 'Anahtarlar bu yedekte yok – onları yeniden gireceksiniz.',
  'bk.keysPassphrase': 'Yedeğin parola cümlesi',
  'bk.restoreNow': 'Geri yükle',
  'bk.restoreNoKeys': 'Anahtarlar olmadan geri yükle',
  'bk.err.notBackup': 'Bu dosya bu uygulamanın bir yedeği değil.',
  'bk.err.damaged':
    'Bu yedek bozuk ya da değiştirilmiş, bu yüzden okunamıyor. Hiçbir şey geri yüklenmedi.',
  'bk.err.tooLarge': 'Bu dosya, bu uygulamanın bir yedeğinin olabileceğinden büyük.',
  'bk.err.newer':
    'Bu yedek uygulamanın daha yeni bir sürümüyle oluşturulmuş. Güncellemek için uygulamayı yeniden yükleyin, sonra tekrar deneyin.',
  'bk.err.needPassphrase': 'Yedeğin parola cümlesini girin ya da anahtarlar olmadan geri yükleyin.',
  'bk.err.passphrase':
    'Bu parola cümlesi bu yedeğin anahtarlarını açmıyor. Hiçbir şey geri yüklenmedi.',
  'bk.err.write': 'bu bölüm yazılamadı (depolama dolu mu?) ve ondan hiçbir şey tutulmadı.',
  'bk.done': 'Geri yüklendi. Her şeyi görmek için uygulamayı yeniden başlatın.',
  'bk.res.chats': 'Sohbetler: eklenen {added}, güncellenen {updated}, olduğu gibi kalan {kept}.',
  'bk.res.files':
    'Dosyalar: eklenen {added} (bunlardan {renamed} tanesi aynı adlı bir dosyanın yanına), zaten olan {same}.',
  'bk.res.skills':
    'Beceriler: eklenen {added}, değiştirilen {replaced}, korunan sizinkiler {kept}.',
  'bk.res.mcp': 'MCP sunucuları: eklenen {added}, zaten olan {kept}.',
  'bk.res.mcpAllow':
    'Geri yüklenen MCP sunucuları bazı araçları için “Her zaman izin ver” ayarını geri getiriyor ({count}). Ayarlar, MCP sunucuları bölümünden denetleyin.',
  'bk.res.memory': 'Notlar: {added} eklendi, {kept} zaten buradaydı.',
  'bk.res.memoryFull': 'Notlar doldu: {count} dışarıda kaldı.',
  'bk.res.lessons': 'Dersler: {added} eklendi, {kept} zaten buradaydı.',
  'bk.res.lessonsFull': 'Dersler doldu: {count} dışarıda kaldı.',
  'bk.res.models': 'Seçilen modeller: geri yüklendi.',
  'bk.res.settings': 'Ayarlar: geri yüklendi.',
  'bk.res.keys':
    'Anahtarlar: geri yüklenen {added}, korunan {kept} (bu cihazın kendi anahtarları var).',
  'bk.res.noKeys':
    'Hiçbir anahtar geri yüklenmedi: onları Ayarlar, Sağlayıcılar bölümünde yeniden girin.',
  'bk.res.signIn':
    'Oturum açılan MCP sunucuları: Ayarlar, MCP sunucuları bölümünde yeniden oturum açın.',
  'bk.res.noHeaders':
    'Üst bilgi değerleri yedekte olmayan MCP sunucuları bağlanamaz: onları kaldırın ve değerleriyle yeniden ekleyin.',
  'bk.restart': 'Uygulamayı yeniden başlat',
  // ── skills and MCP servers ──
  'set.tabApp': 'Uygulama ve veriler',
  'own.title': 'Kendi sesiniz',
  'own.lead':
    'Yanıtlar kendi sesinizle okunabilir: sunucunuz ({server}) bunu sizden kısa bir kayıttan yapar ya da zaten sahip olduğu bir sesi kullanır. Kayıt yalnızca o sunucuya, {url} adresine gider, başka hiçbir yere gitmez.',
  'own.needServer':
    'Kendi sesinizi eklemek için önce “{server}” bağlantısını kurun (Ayarlar → Sağlayıcılar).',
  'own.how': 'Nasıl',
  'own.howVllm': 'Bir kayıttan yap (vLLM-Omni)',
  'own.howChatterbox': 'Bir kayıttan yap (Chatterbox TTS API)',
  'own.howNamed': 'Sunucumda zaten olan bir ses',
  'own.name': 'Sesin adı',
  'own.nameHint': 'Harfler, rakamlar, boşluklar, noktalar, tireler veya alt çizgiler; en fazla 40.',
  'own.errTaken': 'Bu adda bir sesiniz zaten var.',
  'own.consent':
    'Yalnızca kendi sesinizi ya da sahibinin kopyalamanıza izin verdiği bir sesi kullanın.',
  'own.chatHint': 'Ya da sohbette: bir ses dosyası ekleyin ve “bundan sesimi yap” deyin.',
  'own.madeRecord': '{name} sesi, kaydınızdan {server} üzerinde yapıldı.',
  'own.record': 'Kaydet',
  'own.stop': 'Durdur',
  'own.pick': 'Bir ses dosyası seçin',
  'own.clipHint': 'En fazla {seconds} saniye, sessiz bir yerde; en fazla 10 MB.',
  'own.clipReady': 'Kayıt hazır ({size}). Yalnızca sesi yaptığınızda gönderilir.',
  'own.keep': 'Kaydı bu cihazda sakla',
  'own.keepHint':
    'Kapalı: ses hazır olunca kayıt silinir. Açık: yalnızca bu tarayıcıda saklanır (hiçbir zaman yedekte değil) ve sesle birlikte silinir.',
  'own.create': 'Sesi yap',
  'own.add': 'Sesi ekle',
  'own.created': '{name} sesi hazır. Yukarıda, Ses altında seçin.',
  'own.createdNotKept': '{name} sesi hazır, ama bu tarayıcı kaydı saklayamadı.',
  'own.failed': 'Ses yapılmadı. {reason}',
  'own.errName':
    'Sese bir ad verin: harfler, rakamlar, boşluklar, noktalar, tireler veya alt çizgiler, en fazla 40.',
  'own.errClip': "Bir kayıt yapın ya da en fazla 10 MB'lık bir ses dosyası seçin.",
  'own.micRefused': 'Mikrofona izin verilmedi.',
  'own.cloned': '{name} (klonlanmış)',
  'own.onServer': '{name} (sunucunuzda)',
  'own.kept': 'kayıt burada saklanıyor',
  'own.deleteAsk': '{name} silinsin mi? Kayıt burada silinir ve sunucunuzdan sesi silmesi istenir.',
  'own.deleted': '{name} hem burada hem sunucunuzda silindi.',
  'own.deletedNamed': '{name} bu listeden kaldırıldı; ses sunucunuzda kalıyor.',
  'own.deleteUnreached':
    '{name} burada silindi, ama sunucunuz yanıt vermedi: ses hâlâ orada olabilir.',
  'dv.title': 'Bu cihazdaki sesiniz',
  'dv.lead':
    'Kendi kaydınızın birkaç saniyesinden bir ses yapın ve yanıtları onunla dinleyin - burada, grafik çipinde, Chatterbox ile yapılır. Kayıt bu cihazda kalır ve hiçbir yere gönderilmez. Yalnızca İngilizce.',
  'dv.leadMany':
    'Kendi kaydınızın birkaç saniyesinden bir ses yapın ve yanıtları onunla dinleyin - burada, grafik çipinde, Chatterbox ile yapılır. Kayıt bu cihazda kalır ve hiçbir yere gönderilmez.',
  'dv.model': 'Sesi oluşturan model',
  'dv.clipReady': 'Kayıt hazır ({size}). Bu cihazda kalır.',
  'dv.created': '{name} sesi hazır. Yukarıda Sesli okuma altında “{option}” seçin.',
  'dv.notKept': 'Ses oluşturulmadı: bu tarayıcı kaydı saklayamadı.',
  'dv.deleted': '{name} ve kaydı bu cihazdan silindi.',
  'dv.deleteAsk': '{name} ve kaydı bu cihazdan silinsin mi?',
  'common.cancel': 'İptal',
  'common.close': 'Kapat',
  'common.delete': 'Sil',
  'common.dismiss': 'Kapat',
  'common.working': 'Çalışıyor…',
  'tune.title': 'İnce ayarlar',
  'tune.openFor': '{model} için ince ayarlar',
  'tune.lead':
    'Gelişmiş. Uygulama bunların hepsini kendisi ayarlar: bir alanı yalnızca bu model iyi çalışmıyorsa değiştirin. Her alan Otomatik’in ne verdiğini söyler.',
  'tune.optAuto': 'Otomatik',
  'tune.save': 'Kaydet',
  'tune.reset': 'Otomatik’e döndür',
  'tune.resetAll': 'Tümünü Otomatik’e döndür',
  'tune.errNumber': 'Bir tam sayı yazın.',
  'tune.errRange': '{min} ile {max} arasında bir sayı kullanın.',
  'tune.window': 'Bağlam penceresi (token)',
  'tune.windowNote':
    'Modelin bir kerede ne kadar okuduğu. Sohbet buna göre ayarlanır ve dolmadan önce sıkıştırılır.',
  'tune.srcProvider': 'Otomatik: ~{tokens} (sağlayıcıdan).',
  'tune.srcAssumed':
    'Otomatik: ~{tokens} (varsayılan: sunucu belirtmiyor). Sunucunun onu çalıştırdığı pencereyi girin.',
  'tune.srcDevice': '{tokens} (bu cihazda: model belirler, burada değil).',
  'tune.windowClamped':
    'Sağlayıcı ~{tokens} belirtiyor: daha büyük bir pencere reddedilir, bu yüzden ~{tokens} kullanılır.',
  'tune.thinking': 'Düşünme',
  'tune.thinkingNote':
    'Düşünme tokenleri çıktı olarak ücretlendirilir: daha yüksek bir düzey zor işlerde yardımcı olur, daha pahalıdır ve daha uzun sürer.',
  'tune.thinkAutoOn': 'Otomatik: bu model varsayılan olarak kendisi düşünür.',
  'tune.thinkAutoOff': 'Otomatik: hiçbir şey istenmez; sağlayıcı karar verir.',
  'tune.optOff': 'Kapalı',
  'tune.optLow': 'Düşük',
  'tune.optMedium': 'Orta',
  'tune.optHigh': 'Yüksek',
  'tune.optBudget': 'Bir token bütçesi',
  'tune.budget': 'Düşünme bütçesi (token)',
  'tune.budgetNote':
    'Anthropic ve Gemini kesin bir bütçe alır; diğer sağlayıcılar Yüksek düzeyde düşünür.',
  'tune.budgetTooBig': 'Bu bütçe sığmıyor ({tokens} altında olmalı): “{high}” kullanılıyor.',
  'tune.cap': 'Bir çağrının çıktı sınırı (token)',
  'tune.capNote':
    'Bir çağrının yazabileceği en fazla miktar. Uzun bir yanıt ya da dosya daha fazlasını ister.',
  'tune.capAuto':
    'Otomatik: bir yanıt için yaklaşık {answer}, bir adım için {step} (pencerenin bir payı).',
  'tune.capAutoThinks':
    'Otomatik: model düşünürken sınır yok – sağlayıcının kendi sınırı geçerlidir.',
  'tune.capClamped': 'Pencerenin üstünde (~{tokens}): ~{tokens} kullanılır.',
  'tune.tools': 'Araç çağrıları',
  'tune.toolsNote':
    'Yerel: modelin kendi işlev çağrıları. Talimatlarla: metinde JSON, ki her model yazabilir.',
  'tune.toolsAuto': 'Otomatik: {way}.',
  'adv.title': 'Gelişmiş',
  'adv.lead':
    'Ajanın bir yanıt üzerinde nasıl çalıştığı. Otomatik, uygulamanın kendi yaptığıdır; yalnızca gerektiğinde değiştirin.',
  'adv.compaction': 'Uzun sohbetleri sıkıştır',
  'adv.compactionNote':
    'Pencere dolmadan önce önceki kısım özetlenir. Kapalı: uzun bir sohbet artık sığmadığında durur.',
  'adv.threshold': 'Sıkıştırma eşiği (pencerenin %’si)',
  'adv.thresholdAuto':
    'Otomatik: %{value}. Daha düşük, daha erken sıkıştırır ve daha sık özet maliyeti doğurur.',
  'adv.summariser': 'Özetleri kim yazar',
  'adv.summariserAuto': 'Otomatik: yanıtları yazan model ({model}).',
  'adv.loopNote':
    'Bir yanıtın sınırları. Birine ulaşan bir çalıştırma sonraki adımda durur ve yine de yanıt verir.',
  'adv.maxPlanSteps': 'Bir plandaki adımlar',
  'adv.maxIterations': 'Yanıt başına çalıştırılan adımlar',
  'adv.maxRevisions': 'Yanıt başına plan düzeltmeleri',
  'adv.maxToolCalls': 'Yanıt başına araç çağrıları',
  'adv.helpersPerRun': 'Yanıt başına diğer modeller',
  'adv.stepTimeout': 'Bir adımın süre sınırı (saniye)',
  'adv.maxTotalTokens': 'Yanıt başına token bütçesi',
  'adv.auto': 'Otomatik: {value}',
  'adv.noLimit': 'sınır yok',
  'device.title': 'Bu cihazdaki modeller',
  'device.lead':
    'Bu tarayıcıda, bu cihazda çalışan modeller. Her biri bir kez indirilir - Hugging Face’ten, sohbet modellerinin kodu ayrıca GitHub’dan - ve sonra çevrimdışı da çalışır.',
  'device.chatNote':
    'Cihazın grafik çipinde çalışır (WebGPU). Bulut modellerinden daha küçük ve yavaş, sohbeti kısa süre hatırlar. Yalnızca sohbet - onunla resim, web araması veya ses yok.',
  'device.checking': 'Bu cihazın neleri çalıştırabileceği kontrol ediliyor…',
  'device.noWebgpu':
    'Grafik çipine ihtiyaç duyan modeller - sohbet modelleri ve Whisper large v3 turbo - bu tarayıcıda çalışamaz: WebGPU yok. Yeni Chrome ve Edge ile Safari 26’da var. Hiçbir şey indirilmedi. Aşağıdaki konuşmadan metne ve anlama göre arama onsuz da çalışır.',
  'device.noAdapter':
    'Grafik çipine ihtiyaç duyan modeller - sohbet modelleri ve Whisper large v3 turbo - burada çalışamaz: bu tarayıcıda WebGPU var, ancak kullanabileceği bir grafik çipi yok (kapatılmış olabilir ya da çip desteklenmiyor). Hiçbir şey indirilmedi. Aşağıdaki konuşmadan metne ve anlama göre arama onsuz da çalışır.',
  'device.memoryUnknown':
    'Bu tarayıcı cihazın ne kadar belleği olduğunu söylemiyor; bu yüzden yalnızca en fazla {limit} grafik belleği gereken modeller sunulur.',
  'device.size': 'İndirme {size} · {memory} grafik belleği gerekir',
  'device.bits': '{bits} bit sürüm',
  'device.window1k': 'kısa bellek: 1.024 token',
  'device.math32': '16 bit sayıları olmayan grafik çipleri için sürüm',
  'device.noF16':
    'Bu cihazda değil: grafik çipi bu sürümün gerektirdiği 16 bit sayıları desteklemiyor.',
  'device.tooBig': 'Bu cihazın belleği için fazla büyük.',
  'device.window': 'bu cihazda ~{window} token bağlam',
  'device.windowTooSmall':
    'Sohbet için değil: ~{window} tokenlik penceresi asistanın talimatları ve araçları için çok küçük ({need} gerekiyor).',
  'device.windowMemory':
    'Bu cihazda sohbet için değil: grafik belleği bu model için yalnızca ~{window} tokenlik bir pencere alıyor, asistanın ise {need} gerekiyor.',
  'device.unknownRow':
    'Burada sunulmuyor: tarayıcı, cihazın bunun için yeterli belleği olup olmadığını söylemiyor.',
  'device.showAll': 'Tüm modelleri göster',
  'device.download': 'İndir',
  'device.resume': 'İndirmeye devam et',
  'device.downloaded': 'Cihazda',
  'device.partial': 'Kısmen indirildi',
  'device.progress': 'İndiriliyor ve başlatılıyor: %{percent}',
  'device.stop': 'İndirmeyi durdur',
  'device.stopped':
    'Durduruldu. İndirilenler cihazda kalır: devam etmek yalnızca geri kalanı indirir.',
  'device.failed': 'Model bu cihazda başlatılamadı.',
  'device.failedNetwork':
    'İndirme kesildi (bağlantı veya sunucu). İndirilenler saklanır: devam etmek yalnızca geri kalanı indirir.',
  'device.failedGpu':
    'Bu cihazın grafik çipi modeli çalıştıramadı (bellek az veya desteklenmiyor). Daha küçük bir model deneyin.',
  'device.ready': '{model} hazır: bu cihazda yanıt veriyor.',
  'device.kept': 'Bu tarayıcı modeli siz silene kadar saklar.',
  'device.mayEvict':
    'Tarayıcı onu saklayacağına söz vermedi: cihazda yer azalınca modeli silebilir - o zaman buradan yeniden indirin.',
  'device.continue': 'Devam',
  'device.delete': 'Modeli sil',
  'device.deleteConfirm':
    '{model} bu cihazdan silinsin mi? Yeniden indirmek her şeyi baştan indirir.',
  'device.consentTitle': '{model} indirilsin mi?',
  'device.consentText':
    'Yaklaşık {size}, {hosts} adreslerinden indirilip (modelin dosyaları ve kitaplığı) bu cihazda, bu tarayıcıda saklanacak - kotalı bağlantıda veri harcar. Sonrasında bu model cihazda yanıt verir: ona yazdıklarınız hiçbir yere gönderilmez. Uygulama açtığınız şeyleri yine gönderir - diğer sağlayıcıların modelleri, MCP sunucularınız, web araması. Modeli burada istediğiniz zaman silebilirsiniz.',
  'device.consentRuntime':
    'Uygulama, sohbet motorunu da bu cihazda tutar ({size}); böylece model, uygulama güncellendikten sonra da çevrimdışı çalışmaya devam eder. Son modelle birlikte silinir.',
  'device.consentLicence': 'İndirerek modelin lisansını kabul edersiniz:',
  'device.licenceLabel': 'Lisansı:',
  'device.nonCommercial':
    'Ticari kullanım için değil: lisansı yalnızca araştırma ve değerlendirmeye izin verir.',
  'device.commercialLimited':
    'Ticari kullanım yalnızca yıllık geliri 10 milyon doların altındaki kuruluşlar için (lisansına göre).',
  'device.licenceOnCard': 'modelin kartında okuyun',
  'device.consentOk': '{size} indir',
  'device.remove': 'Modelleriyle birlikte kaldır',
  'device.removeConfirm':
    '“Bu cihazda sohbet” kaldırılsın ve bu cihaza indirilen tüm modeller silinsin mi?',
  'mem.title': 'Bellek',
  'mem.lead':
    'Asistanın kendi belleği, bu cihazda saklanır. Asistan onu kendisi yazar: sonraki bir sohbette işe yarayacak şeyler hakkında notlar – projelerin, alınan kararlar, neyi tercih ettiğin – ve burada işlerin nasıl yapıldığına dair dersler. Notlar her istekle yanıt veren modele gider; bir ders ise yalnızca asistan onu seçtiğinde (o zamana kadar adı ve ne zaman geçerli olduğu). Her değişiklik sohbette "Geri al" ile görünür ve burada her şeyi düzeltebilir ya da silebilirsin.',
  'mem.on': 'Sohbetten sohbete hatırla',
  'mem.off':
    'Kapalı: asistan notlarını ve derslerini okumaz, yenilerini yazmaz. Saklananlar sen silene kadar kalır.',
  'mem.notesTitle': 'Asistanın hatırladıkları',
  'mem.notesLead':
    'Sohbetlerinde aldığı notlar: projelerin, kararların, tercihlerin. Her istekle modele gider.',
  'mem.addOpen': 'Asistana bir şeyi hatırlamasını söyle',
  'mem.addLabel': 'Neyi hatırlamalı?',
  'mem.add': 'Ekle',
  'mem.addHint':
    'Kısa bir not, örneğin "Metrik birimler kullanıyorum" ya da "Bahçe projesi mayısta bitmeli". En fazla {max} karakter.',
  'mem.count': 'Notlar: {count} / {max}',
  'mem.none':
    'Henüz not yok. Asistan, sonraki bir sohbette işe yarayacak bir şey olduğunda not alır.',
  'mem.byYou': 'Sen söyledin · {date}',
  'mem.byAssistant': 'Asistan not aldı · {date}',
  'mem.edit': 'Düzenle',
  'mem.editLabel': 'Not',
  'mem.save': 'Kaydet',
  'mem.lessonsTitle': 'Öğrendikleri',
  'mem.lessonsLead':
    'Kendisi için yazdığı dersler: burada bir tür görevin nasıl yapıldığı, neyin işe yaradığı. Model her dersin adını ve ne zaman geçerli olduğunu görür; asistan bir dersi seçtiğinde okur.',
  'mem.lessonsCount': 'Dersler: {count} / {max}',
  'mem.lessonsNone':
    'Henüz ders yok. Asistan bir şeyin nasıl yapılacağını bulduğunda bir ders yazar.',
  'mem.lessonBy': 'Asistan yazdı · {date}',
  'mem.lessonRevised': 'Yeniden yazıldı, sürüm {revision} · {date}',
  'mem.lessonFrom': 'Kaynaklar: {sources}',
  'mem.lessonSaved': 'Öğrenildi',
  'mem.lessonUpdated': 'Ders güncellendi',
  'mem.lessonForgotten': 'Ders unutuldu',
  'mem.forgetAll': 'Her şeyi unut',
  'mem.forgetAllConfirm': 'Asistanın tüm notları ve tüm dersleri unutulsun mu? Bu geri alınamaz.',
  'mem.data':
    'Notlar ve dersler, sohbetlerin gibi veri olarak yedeğin bir parçasıdır: parola cümlesiyle korunmaz. "Bu cihazdaki her şeyi sil" onları da siler.',
  'mem.err.empty': 'Önce notu yaz.',
  'mem.err.long': 'Bir not en fazla {max} karakter olabilir. Daha kısalarına böl.',
  'mem.err.secret': 'Bu bir parola ya da anahtara benziyor. Bellek bunları asla saklamaz.',
  'mem.err.card': 'Bu bir kart numarasına benziyor. Bellek bunu asla saklamaz.',
  'mem.err.duplicate': 'Bu zaten hatırlanıyor.',
  'mem.err.full': 'Notlar doldu. Yer açmak için birini sil.',
  'mem.err.missing': 'Bu not artık bellekte değil.',
  'mem.err.failed': 'Kaydedilemedi. Yeniden dene.',
  'mem.err.forget': 'Silinemedi. Yeniden dene.',
  'mem.err.lessonsFull': 'Dersler doldu. Yer açmak için birini sil.',
  'mem.err.lessonChanged': 'Bu ders o zamandan beri değişti: hiçbir şey geri alınmadı.',
  'ks.title': 'Belleğin dizini: dosyaların ve sohbetlerin',
  'ks.lead':
    'Asistan, çalışma alanındaki metin dosyalarında (notlar, Markdown, CSV, JSON, HTML), eklediğin PDF’lerin metninde ve önceki sohbetlerinde, nerede olduklarını söylemesen de bir şeyleri bulabilir. Aradığı dizin yalnızca bu cihazda durur ve hiçbir ücreti yoktur: yanıt veren modele, sohbetin geri kalanı gibi, yalnızca aramanın bulduğu gider. {max} MB’tan büyük dosyalar dışarıda bırakılır.',
  'ks.scans':
    'Taranmış bir PDF metin içermez, bu yüzden bu aramada yer almaz: asistan sayfalarını eklediğiniz sohbette resim olarak okur.',
  'ks.on': 'Dosyalarımda ve sohbetlerimde ara',
  'ks.off':
    'Kapalı: asistan dosyalarında ve sohbetlerinde arama yapamaz ve dizin bu cihazdan silinir. Yeniden oluşturmak için aç.',
  'ks.semTitle': 'Anlama göre arama',
  'ks.semLead':
    'Yalnızca yazdığınız kelimeleri değil, ne demek istediğinizi de bulur: “tesisatçının faturası”, “boru tamiri için ödeme” hakkındaki bir notu bulabilir. Embedding yapan bağlı bir sağlayıcı ya da bu cihaza indirilmiş bir model gerekir ve siz açana kadar kapalıdır.',
  'ks.semOn': 'Anlama göre arama',
  'ks.semNoProvider':
    'Bağlı sağlayıcılarınızın hiçbiri burada embedding yapmıyor (Google, OpenAI, OpenRouter ve Qwen yapıyor). Açmak için bunlardan birini bağlayın; kelimeyle arama olduğu gibi çalışır.',
  'ks.semModel': 'Embedding modeli',
  'ks.semNoModel': '{provider} bu anahtar için hiçbir embedding modeli listelemiyor.',
  'ks.semNoAuto':
    'Burada {provider} modellerinden hiçbiri otomatik seçilmez (yalnızca çok dil için yapılmış, uzun bir parçaya yer veren ücretli bir model seçilirdi): açmak için birini seçin.',
  'ks.semUnread':
    '{provider} embedding modelleri şu anda okunamadı: okunana kadar hiçbir şey gönderilmez. Kelimeyle arama olduğu gibi çalışır.',
  'ks.semOffProvider':
    'Anlama göre arama kendiliğinden kapandı: vektörleri yapan {provider} artık bağlı değil ya da artık onları yapamıyor. Başka bir sağlayıcıya hiçbir şey gönderilmedi ve vektörler silindi. Onları kimin yapacağını seçmek için yeniden açın.',
  'ks.semOffModel':
    'Anlama göre arama kendiliğinden kapandı: {model} artık {provider} modelleri listesinde yok. Başka bir modele hiçbir şey gönderilmedi ve vektörler silindi. Bir model seçmek için yeniden açın.',
  'ks.semOffUnsaved':
    'Anlama göre arama kendiliğinden kapandı: vektörleri yapacak bir sağlayıcı kaydedilmemişti. Başka bir sağlayıcıya hiçbir şey gönderilmedi ve vektörler silindi. Onları kimin yapacağını seçmek için yeniden açın.',
  'ks.semOffDevice':
    'Anlama göre arama kendiliğinden kapandı: modeli bu cihazda değil - silinmiş, tarayıcı temizlemiş ya da bu başka bir cihaz (yedek onu taşımaz). Hiçbir sağlayıcıya bir şey gönderilmedi ve vektörler silindi. Yeniden açmak için modeli tekrar indirin.',
  'od.title': 'Bu cihazda',
  'pick.model': 'Model',
  'pick.choose': 'Bir model seçin…',
  'pick.checking': 'Denetleniyor…',
  'pick.downloaded': 'İndirildi',
  'pick.download': 'İndir · {size}',
  'pick.downloading': 'İndiriliyor %{percent}',
  'pick.needsDownload': 'İndirilmesi gerekiyor · {size}',
  'pick.unavailable': 'Bu cihazda kullanılamaz: {reason}',
  'pick.why.noWebgpu': 'WebGPU yok',
  'pick.why.noF16': 'shader-f16 yok',
  'pick.why.memory': 'bellek yetersiz',
  'pick.why.memoryUnknown': 'tarayıcı belleğini bildirmiyor',
  'pick.why.unsupported': 'bu tarayıcı onu çalıştıramaz',
  'pick.why.notChat': 'sohbet için uygun değil',
  'pick.redownload': 'Yeniden indir · {size}',
  'pick.needsNote':
    '{model} artık bu cihazda değil (silindi veya tarayıcı tarafından temizlendi). Yerine başka bir şey kullanılmaz: yeniden indirin veya başka birini seçin.',
  'pick.manage': 'İndirmeleri yönet',
  'pick.keep': 'Mevcut seçimi koru',
  'pick.deviceLead':
    'Bu cihazdaki modeller ücretsizdir ve üzerinde çalıştıkları burada kalır. Henüz indirilmemiş bir model önce boyutunu, lisansını ve kaynağını gösterir ve indirme bitince seçilir.',
  'od.unsupported': 'Bu tarayıcı modelleri cihazda çalıştıramaz.',
  'od.tooBig':
    'Bu model bu cihaz için fazla büyük: çalışırken tarayıcı sekmeyi kapatır. Daha küçük bir model ya da bir sağlayıcı seçin.',
  'od.downloading': 'İndiriliyor: {loaded} / {total}',
  'od.stop': 'Durdur',
  'od.ready': 'İndirildi: bu cihazda {size}.',
  'od.delete': 'İndirilen modeli sil',
  'od.stopped': 'Durduruldu. Tam gelen dosyalar saklanır: yeniden indirme oradan devam eder.',
  'od.failed': 'İndirme tamamlanmadı. Bozuk hiçbir şey saklanmadı - yeniden deneyin.',
  'od.consentAsk': '{model} bu cihaza indirilsin mi?',
  'od.consentWhat':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazdaki bu tarayıcıda saklanır. Burada çalışır: kayıtlarınız ve dosyalarınızla sohbetlerinizin metni bunun için hiçbir yere gönderilmez. Ürettiği şey, yazdığınız her şey gibi yoluna devam eder: döküm mesajınıza, bir aramanın bulduğu parçalar sohbetin modeline. Çalışma ortamı ({runtime}) bu siteden gelir.',
  'od.consentImages':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazda bu tarayıcıda saklanır. Burada, grafik çipinde çalışır: görsellerinizin açıklamaları hiçbir yere gönderilmez ve ücretsizdir. Birkaç dakikada 384 × 384 piksellik kare bir görsel oluşturur. Çalışma ortamı ({runtime}) bu siteden gelir. Oluşturduğu görsel her görsel gibi devam eder: görselleri okuyorsa sohbetin modeline.',
  'od.consentImagesCpu':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazda bu tarayıcıda saklanır. Burada, işlemcide çalışır: görsellerinizin açıklamaları hiçbir yere gönderilmez ve ücretsizdir. Birkaç dakikada 512 × 512 piksellik kare bir görsel oluşturur. Çalışma ortamı ({runtime}) bu siteden gelir. Oluşturduğu görsel her görsel gibi devam eder: görselleri okuyorsa sohbetin modeline.',
  'od.consentImages512':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazda bu tarayıcıda saklanır. Burada, grafik çipinde çalışır: görsellerinizin açıklamaları hiçbir yere gönderilmez ve ücretsizdir. Birkaç dakikada 512 × 512 piksellik kare bir görsel oluşturur. Çalışma ortamı ({runtime}) bu siteden gelir. Oluşturduğu görsel her görsel gibi devam eder: görselleri okuyorsa sohbetin modeline.',
  'od.consentImages1024':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazda bu tarayıcıda saklanır. Burada, grafik çipinde çalışır: görsellerinizin açıklamaları hiçbir yere gönderilmez ve ücretsizdir. Birkaç dakikada 1024 × 1024 piksellik kare bir görsel oluşturur. Çalışma ortamı ({runtime}) bu siteden gelir. Oluşturduğu görsel her görsel gibi devam eder: görselleri okuyorsa sohbetin modeline.',
  'od.consentSpeech':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazda bu tarayıcıda saklanır. Burada, grafik çipinde çalışır: kaydınız ve okuduğu metin hiçbir yere gönderilmez ve ücretsizdir. Yalnızca İngilizce konuşur. Çalışma ortamı ({runtime}) bu siteden gelir.',
  'od.consentSpeechMany':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazda bu tarayıcıda saklanır. Burada, grafik çipinde çalışır: kaydınız ve okuduğu metin hiçbir yere gönderilmez ve ücretsizdir. Çalışma ortamı ({runtime}) bu siteden gelir.',
  'od.consentReader':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazdaki bu tarayıcıda saklanır. Burada çalışır: okuduğu metin hiçbir yere gönderilmez ve ücretsizdir. Çalışma ortamı ({runtime}) bu siteden gelir.',
  'od.license': 'Lisans: {license}.',
  'od.imageLicence':
    '{license}: ticari dahil her türlü yasal kullanım; ancak Ek A’nın yasakladığı kullanımlar hariç - aralarında askerî kullanım, reşit olmayanlara zarar, taciz, dezenformasyon ve ayrımcılık var.',
  'od.imageLicenceRail':
    '{license}: ticari dahil her türlü yasal kullanım; ancak Ek A’nın yasakladığı kullanımlar hariç - aralarında reşit olmayanlara zarar, taciz, dezenformasyon ve ayrımcılık var.',
  'od.imageLicenceGemma':
    "{license}; metin kodlayıcısı Gemma 2, Gemma Kullanım Koşulları altında: ticari dahil her yasal kullanım, ama Yasaklı Kullanım Politikası'nın yasakladıkları hariç - aralarında küçüklere zarar vermek, taciz, dezenformasyon, başkasının kimliğine bürünmek ve müstehcen cinsel içerik.",
  'od.ttsLicence':
    '{license}: ticari dahil her yasal kullanım, ancak Ek A’nın yasakladıkları değil - aralarında reşit olmayanlara zarar vermek, dezenformasyon, taciz, birinin rızası olmadan onun kimliğine bürünmek ve ürettiği konuşmayı makine üretimi değilmiş gibi göstermek var.',
  'od.heavy':
    'Bu cihaz için büyük bir model: iPhone’da ya da belleği az bir cihazda tarayıcı, model çalışırken sekmeyi kapatabilir. Önce kısa bir şeyle deneyin.',
  'od.download': 'İndir ({size})',
  'od.start': 'Modeli indir ({size})…',
  'od.semNote':
    'Dizinlenen dosyaların ve sohbetlerin metnini bu cihazda {model} vektörlere çevirir: bunun için hiçbir şey gönderilmez ve ücretsizdir. Bir aramanın bulduğu şey, her sağlayıcıda olduğu gibi yine sohbetin modeline gider. İlk seferde biraz sürer.',
  'od.semSwitchAsk':
    'Bu cihazdaki {model} modeline geçilsin mi? Tüm dizininiz onunla yeniden vektörlere dönüştürülür - hiçbir şey gönderilmez ama biraz zaman alır - ve şimdiye kadar yapılan vektörler silinir.',
  'od.semSwitch': 'Geç ve yeniden oluştur',
  'od.first': 'Bunu açmak için önce modeli indirin.',
  'od.sttModel': 'Bu cihazdaki model',
  'od.sttNote':
    'Sesinizi bu cihazda Whisper metne çevirir: kayıt gönderilmez ve ücretsizdir; metin ardından yazdığınız her şey gibi sohbetin modeline gider. Whisper uygulamanın dilini ({language}) alır ve başka bir dili algılamaz: başka bir dilde dikte etmek için uygulamanın dilini değiştirin ({where}) ya da bir sağlayıcı seçin. Whisper base daha hızlıdır; Whisper small daha az hata yapar (Rusçada yaklaşık yarısı kadar), ama indirmesi de çalışması da üç kat büyüktür.',
  'od.sttMissing': 'model bu cihazda değil (Ayarlar → Ses bölümünden indirin)',
  'od.sttFailed': 'bu cihazdaki model çalışamadı (tarayıcının belleği yetmiyor olabilir)',
  'od.sttTimeout': 'bu cihazdaki model çok uzun sürdü ve durduruldu',
  'od.sttAbsent':
    'Konuşma tanıma bu cihaza ayarlı, ama {model} burada değil - silinmiş, tarayıcı temizlemiş ya da bu başka bir cihaz. Aşağıdan indirin ya da bir sağlayıcı seçin: o zamana kadar konuşma tanıma yok.',
  'od.offline': 'Çevrimdışı çalışır: model ve çalışma ortamı burada saklanır.',
  'od.gpuOnly':
    '{model} yalnızca grafik çipinde (WebGPU) çalışır ve bu tarayıcının kullanabileceği bir çip yok: burada sunulmuyor - işlemcide fazlasıyla yavaş olurdu. Başka bir model seçin.',
  'od.gpuFirst':
    'Grafik çipinde (WebGPU), bu siteden gelen kendi çalışma ortamıyla ({size}) çalışır: ona ihtiyaç duyan ilk modelle birlikte indirilir ve onunla saklanır.',
  'od.sttGpu':
    'Whisper large v3 turbo üçü arasında en az hatayı yapar; grafik çipinde (WebGPU) çalışır ve en büyük indirmedir ({size}).',
  'od.englishOnly': 'Yalnızca İngilizce',
  'od.languages': 'Diller: {list}',
  'od.languagesMany': 'Yaklaşık 100 dil',
  'od.attribution': 'Atıf: {text}',
  'od.f16Only':
    '{model}, grafik yongasında 16 bit hesaplama (shader-f16) gerektirir; bu yongada yok: burada sunulmuyor. Başka bir model seçin.',
  'od.gpuMemoryUnsure':
    '{model} yaklaşık {memory} grafik belleği gerektirir; bu tarayıcı bunu indirmeden önce denetleyemez: daha zayıf bir grafik yongasında başlamayabilir.',
  'od.sttNoteEnglish':
    'Sesinizi bu cihazda {model} metne çevirir: kayıt gönderilmez ve ücretsizdir; metin ardından yazdığınız her şey gibi sohbetin modeline gider. {model} yalnızca İngilizce anlar: başka bir dil için başka bir model ya da bir sağlayıcı seçin.',
  'od.sttNoteGiven':
    'Sesinizi bu cihazda {model} metne çevirir: kayıt gönderilmez ve ücretsizdir; metin ardından yazdığınız her şey gibi sohbetin modeline gider. {model} uygulamanın dilini ({language}) alır ve başka bir dili algılamaz: başka bir dilde dikte etmek için uygulamanın dilini değiştirin ({where}) ya da bir sağlayıcı seçin.',
  'od.sttNoteAuto':
    'Sesinizi bu cihazda {model} metne çevirir: kayıt gönderilmez ve ücretsizdir; metin ardından yazdığınız her şey gibi sohbetin modeline gider. {model} dili kendisi bulur; satırında sayılanlar arasından.',
  'od.sttMore': 'Diğer konuşmadan metne modelleri',
  'od.ttsMore': 'Bu cihazdaki ses modelleri',
  'od.mayEvict':
    'Cihazda yer azaldığında tarayıcı onu kaldırabilir - Safari ise Ana Ekran’a eklenmemiş bir site için 7 gün ziyaret edilmezse. Yeniden indirilebilir.',
  'od.noSpace':
    'Yeterli yer yok: tarayıcı bu siteye {free} bırakıyor, model ise {size} istiyor. Yer açın ya da bir sağlayıcı seçin.',
  'od.deleteAskSearch':
    '{model} ({size}) bu cihazdan silinsin mi? Anlama göre arama kapanır ve vektörleri silinir. Yeniden indirip açabilirsiniz.',
  'od.deleteAskVoice':
    '{model} ({size}) bu cihazdan silinsin mi? Bu cihazdaki konuşma tanıma, siz onu yeniden indirene kadar durur - hiçbir sağlayıcı devralmaz.',
  'od.deleteAskImages':
    '{model} ({size}) bu cihazdan silinsin mi? Bu cihazdaki görseller, onu yeniden indirene kadar durur - hiçbir sağlayıcı yerine geçmez.',
  'od.deleteAskSpeech':
    '{model} ({size}) bu cihazdan silinsin mi? Bu cihazdaki sesleriniz, onu yeniden indirene kadar okumaz; yerine cihazın sesi okur.',
  'od.deleteAskReader':
    '{model} ({size}) bu cihazdan silinsin mi? Yeniden indirene kadar sesli okumayı bırakır; onun yerine cihazın sesi okur.',
  'od.cloneFailed': 'bu cihazdaki sesiniz bunu okuyamadı (cihazın belleği yetmiyor olabilir)',
  'od.errMissing':
    'Sesli mesajın dökümü çıkarılamadı: model bu cihazda değil (Ayarlar → Ses bölümünden indirin).',
  'od.errTimeout':
    'Sesli mesajın dökümü çıkarılamadı: bu cihazdaki model çok uzun sürdü ve durduruldu.',
  'od.errFailed':
    'Sesli mesajın dökümü çıkarılamadı: bu cihazdaki model çalışamadı (tarayıcının belleği yetmiyor olabilir).',
  'ks.semSends':
    'Açıkken dizine alınmış dosyalarınızın ve sohbetlerinizin metni anahtarınızla {provider} ({model}) sağlayıcısına birkaç parça halinde gönderilir ve vektörlere - anlamı temsil eden sayı listelerine - dönüştürülür. Her arama sorgusunu da gönderir. Vektörler bu cihazda kalır; bir yedek bunları taşımaz (metinden yeniden yapılır). Kapatmak onları siler.',
  'ks.semSwitchAsk':
    '{provider} ({model}) sağlayıcısına geçilsin mi? Tüm dizininizin metni anahtarınızla oraya yeniden gönderilir ve şimdiye kadar yapılan vektörler silinir.',
  'ks.semSwitch': 'Geç ve yeniden gönder',
  'ks.semCost':
    'Dizinde şu an olanı göndermek için: yaklaşık {tokens} token, sağlayıcının liste fiyatıyla yaklaşık {cost}.',
  'ks.semCostUnknown': 'Dizinde şu an olanı göndermek için: yaklaşık {tokens} token.',
  'ks.semProgress': 'Vektörü olan dizin parçaları: {embedded} / {chunks}.',
  'ks.semStarting': 'Bir sohbet açıkken başlar.',
  'ks.semBuilding': 'Vektörler yapılıyor, birkaç parça birden…',
  'ks.semWaiting': 'Sağlayıcının dakikalık sınırına ulaşıldı: bir dakika sonra yeniden denenecek.',
  'ks.semDone': 'Hazır: dizinin tamamında anlama göre de arama yapılıyor.',
  'ks.semPaused':
    'Durduruldu: siz devam edene (ya da uygulamayı yeniden açana) kadar hiçbir şey gönderilmez.',
  'ks.semFull':
    '{max} vektör sınırına ulaşıldı: dizinin geri kalanında yalnızca kelimeyle arama yapılır.',
  'ks.semFailed': 'Durduruldu: {reason} Kelimeyle arama eskisi gibi çalışır.',
  'ks.semFail.refused': 'sağlayıcı anahtarı reddetti.',
  'ks.semFail.quota': 'sağlayıcının kotası doldu.',
  'ks.semFail.noBalance': 'hesapta bakiye kalmadı.',
  'ks.semFail.notOffered': 'bu model bu anahtar için kullanılamıyor.',
  'ks.semFail.network': 'sağlayıcı yanıt vermedi.',
  'ks.semFail.unusable':
    'model saklanamayan vektörler gönderdi (istenenden ya da saklananlardan farklı boyutta): başka bir embedding modeli seçin.',
  'ks.semFail.failed': 'sağlayıcının yanıtı kullanılamadı.',
  'ks.semFail.deviceMissing': 'model artık bu cihazda değil.',
  'ks.semFail.deviceFailed':
    'bu cihazdaki model çalışamadı (tarayıcının belleği yetmiyor olabilir).',
  'ks.semQueryFailed': 'Son arama anlamı kullanamadı, bu yüzden yalnızca kelimeyle aradı.',
  'ks.semSent': 'Bu sayfadan şimdiye kadar gönderilen: {tokens} token.',
  'ks.semSentAbout': 'Bu sayfadan şimdiye kadar gönderilen: yaklaşık {tokens} token.',
  'ks.semStop': 'Durdur',
  'ks.semResume': 'Devam et',
  'ks.semRetry': 'Tekrar dene',
  'sk.title': 'Beceriler',
  'sk.lead':
    'Beceri, bir görev türü için bir talimat kümesidir. Asistan her becerinin açıklamasını görür ve gerisini yalnızca bir görev gerektirdiğinde okur.',
  'sk.dataNote':
    'Bir becerideki her şey metindir. Uygulama ondan hiçbir şey çalıştırmaz: asistan dosyalarını okuyabilir ve kodu yalnızca kendi korumalı alanında, size sorduktan sonra çalıştırır. Eklediğiniz bir beceri sizin sorumluluğunuzdadır.',
  'sk.builtin': 'Yerleşik',
  'sk.yours': 'Becerileriniz',
  'sk.none': 'Henüz hiç beceri eklemediniz.',
  'sk.add': 'Beceri ekle',
  'sk.addHint':
    'Bir Markdown dosyası (.md) ya da bir veya daha fazla beceri klasörü içeren (her birinde SKILL.md olan) bir .zip veya .skill arşivi.',
  'sk.use': '{name} becerisini kullan',
  'sk.view': 'Görüntüle',
  'sk.delete': 'Sil',
  'sk.deleteConfirm': '{name} becerisi bu cihazdan silinsin mi?',
  'sk.files': 'Dosyalar: {count}',
  'sk.skipped': 'Dışarıda bırakılan (metin değil): {count}',
  'sk.reviewTitle': 'Becerilerinize ekleyin',
  'sk.name': 'Ad',
  'sk.description': 'Ne zaman kullanılır',
  'sk.save': 'Ekle',
  'sk.replace': 'Bu adla zaten sahip olduğunuz beceriyi değiştir',
  'sk.err.type': 'Bir .md, .zip veya .skill dosyası seçin.',
  'sk.err.archive': 'Bu dosya bir ZIP arşivi değil ya da bozuk.',
  'sk.err.big':
    'Arşiv çok büyük: çok fazla dosya, çok fazla bayt ya da boyutunun çok üstünde bir boyuta açılıyor.',
  'sk.err.entry':
    'Arşivde kullanılamayan bir girdi var: arşivin dışına çıkan bir yol, bir bağlantı ya da aynı ad iki kez.',
  'sk.err.encrypted': 'Arşiv parola ile korunuyor. Parolayı kaldırıp yeniden deneyin.',
  'sk.err.method':
    'Arşiv, bu uygulamanın okuyamadığı bir sıkıştırma kullanıyor. Standart ZIP olarak kaydedin.',
  'sk.err.noSkill': 'Arşivde SKILL.md bulunamadı.',
  'sk.err.frontmatter':
    'SKILL.md, --- satırları arasında bir ad ve bir açıklamayla başlayan bir metin olmalıdır.',
  'sk.err.name':
    'Ad, küçük Latin harfleri, rakamlar ve tek kısa çizgilerden oluşur, en fazla 64 karakter.',
  'sk.err.description': 'Bir açıklama gerekli, en fazla 1024 karakter.',
  'sk.err.size': 'Beceri çok büyük.',
  'sk.err.builtin': 'Yerleşik bir beceri bu adı taşıyor. Başka bir ad seçin.',
  'sk.err.limit': 'Uygulama daha fazla beceri saklamaz. Önce birini silin.',
  'mcp.title': 'MCP sunucuları',
  'mcp.lead':
    'Kendi araç sunucularınızı bağlayın (Model Context Protocol, HTTP üzerinden). Asistan o zaman araçlarını çağırabilir ve gönderdiği şey o sunucuya gider. Eklediğiniz bir sunucu sizin sorumluluğunuzdadır.',
  'mcp.empty': 'Henüz sunucu yok.',
  'mcp.add': 'Sunucu ekle',
  'mcp.url': 'Adres',
  'mcp.name': 'Ad (isteğe bağlı)',
  'mcp.auth': 'Yetkilendirme',
  'mcp.authNone': 'Yok',
  'mcp.authHeaders': 'Üstbilgiler',
  'mcp.authOauth': 'Oturum aç (OAuth)',
  'mcp.headerName': 'Üstbilgi adı',
  'mcp.headerValue': 'Değer',
  'mcp.headerAdd': 'Üstbilgi ekle',
  'mcp.headersNote':
    'Değerler şifrelenir ve anahtarlarınız gibi bu cihazda saklanır. Yalnızca bu sunucuya gönderilir.',
  'mcp.oauthNote':
    'Sunucunun oturum açma sayfasına gönderilecek ve buraya geri getirileceksiniz. Oturum bu cihazda şifreli olarak saklanır.',
  'mcp.connecting': 'Bağlanıyor…',
  'mcp.needsAuth': 'Oturum açmak gerekiyor',
  'mcp.notConnected': 'Bağlı değil',
  'mcp.use': '{name} sunucusunu kullan',
  'mcp.reconnect': 'Yeniden bağlan',
  'mcp.refresh': 'Araçları yenile',
  'mcp.refreshHint':
    'Sunucunun araçlarını, becerilerini ve uygulamalarını aynı bağlantı üzerinden yeniden okur: yeni oturum açma yok, yanıt veren bir sohbet de bitene kadar araçlarını korur. Sunucu onları yeniden listeleyemezse baştan bağlanır: araçları bir an için kaybolur ve o sırada yapılan bir çağrı başarısız olabilir.',
  'mcp.remove': 'Kaldır',
  'mcp.removeConfirm': '{name}, üstbilgileri ve oturumuyla birlikte bu cihazdan kaldırılsın mı?',
  'mcp.signIn': 'Oturum aç',
  'mcp.signOut': 'Oturumu kapat',
  'mcp.tools': 'Araçlar: {count}',
  'mcp.readOnly': 'salt okunur',
  'mcp.toolsNote':
    'Her araç, kendi izni verilmedikçe sohbetin izin kipini izler (şu an: {mode}). Uygulamasının çağrıları da aynı kipe göre işler. “Her zaman sor” her seferinde sorar, Otomatik kipte bile, uygulamalar dahil. Engelli: asistana sunulmaz ve uygulamasının çağrıları reddedilir. Bir değişiklik sonraki iletiden itibaren geçerlidir.',
  'mcp.tool.appOnly': 'yalnızca uygulama için',
  'mcp.tool.destructive': 'veri silebilir',
  'mcp.tool.hasApp': 'arayüzü var',
  'mcp.tool.appOff': 'Arayüzü gösterilmiyor: bu sunucu için uygulamalar kapalı.',
  'mcp.perm.for': '{name} için izin',
  'mcp.perm.mode': 'Kipe göre',
  'mcp.perm.allow': 'Her zaman izin ver',
  'mcp.perm.ask': 'Her zaman sor',
  'mcp.perm.deny': 'Engelle',
  'mcp.perm.warn':
    'Bu araç sunucudaki verileri silebilir veya değiştirebilir. “Her zaman izin ver” ile her kipte sormadan çalışır.',
  'mcp.perm.warnConfirm': 'Yine de izin ver',
  'mcp.perm.badName':
    'Bu aracın adı için izin saklanamaz (çok uzun veya saklanamayan karakterler içeriyor), bu yüzden kipe göre çalışır.',
  'mcp.perm.full':
    'Bu sunucunun zaten {max} kendi izni var. Önce birini “Kipe göre” ayarına geri alın.',
  'mcp.perm.notListed': 'Sunucu artık bu aracı listelemiyor. Araçlarını yenileyip yeniden deneyin.',
  'mcp.perm.shared':
    'Bu sunucunun başka bir aracı asistan için aynı ada sahip: ikisine de iki izinden daha katı olanı uygulanır.',
  'mcp.perm.kept':
    'Sunucunun şu an listelemediği ama izni saklanan araçlar: {count}. “Her zaman sor” ve “Engelle” ayarları sunucu onları yeniden listelerse yine geçerli olur; “Her zaman izin ver” aracıyla birlikte gider.',
  'mcp.perm.forget': 'Unut',
  'mcp.perm.custom': 'Özel',
  'mcp.perm.forGroup': '“{group}” içindeki her araç için izin',
  'mcp.perm.forAll': '{name} sunucusunun her aracı için izin',
  'mcp.perm.warnMany':
    'Burada sunucudaki verileri silebilecek veya değiştirebilecek araçlar: {count}. “Her zaman izin ver” ile her kipte sormadan çalışırlar.',
  'mcp.perm.batchFull':
    'Bir sunucu en fazla {max} kendi iznini tutar; bu, sayıyı {count} yapardı. Hiçbir şey değişmedi: daha küçük bir grup için seçin ya da önce bazı araçları “Kipe göre” ayarına geri alın.',
  'mcp.perm.batchNotListed':
    'Sunucu şu anda bu araçların bazılarını listelemiyor. Hiçbir şey değişmedi: araçlarını yenileyip yeniden deneyin.',
  'mcp.perm.batchBadName':
    'Bu araçların bazılarının adları için izin saklanamaz. Hiçbir şey değişmedi.',
  'mcp.groupsNote':
    'Her araç yalnızca tek bir grupta, uyduğu ilk grupta yer alır: “Yalnızca uygulama için”, “Veri değiştirir veya siler” (arayüzlü ya da arayüzsüz), “Etkileşimli”, “Salt okunur”. Bu yüzden “Etkileşimli” ya da “Salt okunur” için “Her zaman izin ver”, yazan bir aracı asla kapsamaz. Bir grubun izni her aracına ayrı ayrı verilir; tek başına değiştirilen bir araç grubu “Özel” yapar, sunucunun sonradan eklediği araç ise “Kipe göre” başlar.',
  'mcp.group.all': 'Tüm araçlar',
  'mcp.group.app': 'Yalnızca uygulama için',
  'mcp.group.write': 'Veri değiştirir veya siler',
  'mcp.group.interactive': 'Etkileşimli',
  'mcp.group.read': 'Salt okunur',
  'mcp.group.head': '{group} · {count}',
  'mcp.group.list': 'Bu gruptaki araçlar',
  'mcp.group.shown': 'Eşleşen: {shown} / {count}',
  'mcp.group.choiceCount': '{choice}: {count}',
  'mcp.group.effectCount': '{what} ({count})',
  'mcp.filter': 'Adına göre araç bul',
  'mcp.filterNote':
    'Filtre yalnızca listeyi daraltır: bir grubun izni ve “Tüm araçlar”, gösterilsin ya da gösterilmesin, yine grubun ya da sunucunun her aracına verilir.',
  'mcp.now.assistant': 'Şu an, asistan için: {what}',
  'mcp.now.app': 'Şu an, uygulaması için: {what}',
  'mcp.effect.runs': 'sormadan çalışır',
  'mcp.effect.asks': 'önce size sorar',
  'mcp.effect.blocked': 'engelli',
  'mcp.mode.autopilot': 'Otomatik',
  'mcp.mode.askWrites': 'Sor',
  'mcp.mode.askAll': 'Her zaman sor',
  'mcp.mode.readOnly': 'Yalnızca okuma',
  'mcp.skills': 'Bu sunucunun becerileri',
  'mcp.skillsFor': '{name} sunucusunun becerileri',
  'mcp.skillsNote':
    'Deneysel. Sunucunun becerileri asistana sunulur ve birinin metni ona ulaşmadan önce sohbette size sorulur. Açmak sunucuya yeniden bağlanır; sunucuda varsa daha yeni protokolle (2026-07-28).',
  'mcp.apps': 'Bu sunucunun uygulamaları',
  'mcp.appsFor': '{name} sunucusunun uygulamaları',
  'mcp.appsNote':
    'Bir aracın kendi arayüzü, sohbette başka bir sitede (agent-demo-apps.dudko.workers.dev) yalıtılmış bir çerçevede gösterilir: bu sohbeti, anahtarlarınızı veya dosyalarınızı okuyamaz. Araçları, araçlar için seçtiğiniz izne uyar: Otomatik’te sormadan çalışır, Sor’da bir değişiklik yanıtınızı bekler, Yalnızca okuma’da reddedilir. Aşağıdaki listede tek bir araca verdiğiniz izin kipten önce gelir. Varsayılan olarak kapalı.',
  'mcp.questionsNote':
    'Bir araç çağrısı sırasında sunucu sizden bir form doldurmanızı isteyebilir. Yanıtınız yalnızca o sunucuya gider: asla asistana gitmez ve saklanmaz.',
  'mcp.err.url':
    'İçinde kullanıcı adı veya parola olmadan, https://example.com/mcp gibi bir web adresi girin.',
  'mcp.err.insecure':
    'Yalnızca https:// adresleri kullanılabilir (http:// yalnızca localhost için çalışır).',
  'mcp.err.duplicate': 'Bu sunucu zaten listede.',
  'mcp.err.header':
    'Her üstbilginin tek satırda bir adı ve bir değeri olmalı. Bazı adları tarayıcı belirler ve kullanılamaz.',
  'mcp.err.limit': 'Uygulama daha fazla sunucu saklamaz. Önce birini kaldırın.',
  'mcp.err.noAnswer':
    'Sunucudan yanıt yok. Ulaşılamıyor ya da {origin} adresinden gelen isteklere izin vermiyor (CORS ayarları bu adrese izin vermelidir).',
  'mcp.err.corsHeaders':
    'Bazı istekler yanıtsız kaldı. Sunucu ya da oturum açma sunucusu, CORS ayarlarında {origin} adresine ve istek üstbilgilerine izin vermelidir.',
  'mcp.err.elsewhere': 'Sunucu uygulamayı başka bir adrese yönlendirdi ({host}). Bu izlenmez.',
  'mcp.err.unauthorized':
    'Sunucu isteği reddetti ({status}). Üstbilgileri denetleyin ya da oturum açmayı seçin.',
  'mcp.err.status': 'Sunucu bir hatayla yanıt verdi ({status}).',
  'mcp.err.timeout': 'Sunucu zamanında yanıt vermedi.',
  'mcp.err.failed': 'Bağlanılamadı: bu, bir MCP sunucusu gibi yanıt vermiyor.',
  'mcp.err.notSaved':
    'Tarayıcı bunu kaydetmedi: bu site için depolama alanı dolu ya da kullanılamıyor. Hiçbir şey değişmedi.',
  'mcp.err.oauth': 'Oturum açma tamamlanmadı. Yeniden deneyin.',
  'pwa.install': 'Uygulamayı yükleyin',
  'pwa.installShort': 'Yükle',
  'pwa.iosHint': 'Yüklemek için Paylaş’a, ardından “Ana Ekrana Ekle”ye dokunun.',
  'pwa.installed': 'Uygulama bu cihazda yüklü.',
  'pwa.updateReady': 'Uygulamanın yeni sürümü hazır.',
  'pwa.reload': 'Yeniden yükle',
  'tabs.wiped':
    'Bu cihazdaki her şey uygulamanın başka bir sekmesinde silindi, bu yüzden bu sekme yeniden başladı.',
  'tabs.restored':
    'Uygulamanın başka bir sekmesinde bir yedek geri yüklendi, bu yüzden bu sekme onunla yeniden başladı.',
  'outdated.data':
    'Verileriniz hâlâ burada, bu cihazda. Uygulamanın daha yeni bir sürümü onları devraldı ve bu eski sayfa onları okuyamıyor. Yeni sürümü almak için yeniden yükleyin.',
  'outdated.still':
    'Bu hâlâ eski sürüm. Uygulamanın diğer sekmelerini ve pencerelerini kapatın, çevrimiçi olduğunuzdan emin olun, sonra yeniden yükleyin.',
  'app.crashed': 'Bu ekranda bir şeyler ters gitti.',
  'app.resetChat': 'Bu sohbeti sıfırla',
  'pwa.offline':
    'Çevrimdışısınız. Uygulama ağ olmadan da açılır, ancak yanıtlar için sağlayıcıyla bağlantı gerekir.',
  'dec.title': 'Kararlar',
  'dec.lead':
    'Küçük ve hızlı bir model, ajanın kapalı sorularını yanıtlar - bir mesajın plana ihtiyacı var mı, iş bitti mi - ve emin olmadığında bunları sohbetin modeline bırakır.',
  'dec.off': 'Kapalı',
  'dec.sends':
    'Her soru - mesajınız, plan, şimdiye kadarki sonuçlar - anahtarınızla {provider} sağlayıcısına gider.',
  'dec.sendsServer':
    'Her soru, token olasılıklarını (logprobs) döndürmesi gereken {provider} sunucunuza gider; döndürmeyen bir sunucu kullanılmaz.',
  'dec.sendsDevice':
    'Bu cihazda yanıtlanır: hiçbir şey gönderilmez. Küçük bir sınıflandırıcı - yalnızca emin olduğunda yanıtlar.',
  'od.consentDecisions':
    'Hugging Face’ten (huggingface.co) {size}, bu cihazdaki bu tarayıcıda saklanır. Burada çalışır: okuduğu şey bunun için hiçbir yere gönderilmez. Ajanın kapalı sorularını yalnızca emin olduğunda yanıtlar ve gerisini sohbetin modeline bırakır. Çalışma ortamı ({runtime}) bu siteden gelir.',
  'od.deleteAskDecisions':
    '{model} ({size}) bu cihazdan silinsin mi? Bu cihazdaki kararlar, onu yeniden indirene kadar durur.',
  'self.chatModel': 'Sohbet modeli',
  'self.roleModel': 'Model: {role}',
  'self.skill': 'Beceri: {name}',
  'self.connectMcp': 'Bir MCP sunucusu bağla',
  'self.connectMcpText':
    'Sunucuyu adresiyle ekler. Anahtarı veya oturumu uygulamada siz girersiniz.',
  'self.connectMcpNote':
    'Yalnızca güvendiğiniz bir sunucuyu bağlayın: verdiği yanıtlar modele gider.',
  'self.serverOff': 'Bir MCP sunucusunu kapat',
  'self.serverOffText': 'Sunucu listede kalır; asistan artık araçlarını almaz.',
  'self.server': 'Sunucu',
  'self.connectProvider': 'Sağlayıcı bağlama formunu aç',
  'self.connectProviderText': 'Anahtarı oraya siz yazarsınız; asistan onu hiç görmez.',
  'self.provider': 'Sağlayıcı',
  'self.openSettings': 'Bir Ayarlar sayfasını aç',
  'self.openSettingsText': 'Sayfayı gösterir; kendiliğinden bir şey değiştirmez.',
  'self.page': 'Sayfa',
  'self.toolsWhere':
    'Her değişikliği yapılmadan önce görürsünüz. “MCP sunucuları” sekmesinde, “Uygulama ayarları” altında ayarlanır.',
}

export default tr
