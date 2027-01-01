import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Türkçe (`tr`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Bir süredir sessizlik var, bu yüzden dinlemeyi bırakıyorum.',
  maxDuration: 'Süre sınırına ulaştık, bu yüzden dinlemeyi bırakıyorum.',
  stopped: 'Durduruldu.',
  autopilotOff: 'Otopilot kapalı. Her izin isteği sizi bekliyor.',
  notReady: 'Henüz hazır değilim.',
  failed: 'Bu olmadı.',
  announce: 'Sıradaki işim: {action}. Önce sormamı isterseniz bir şey söyleyin.',
  mayI: 'Şunu yapabilir miyim: {action}?',
  mayICode: 'Şunu yapabilir miyim: {action}? İzin vermek için “evet” ve {code} deyin.',
  onScreen: 'Lütfen ekrandan yanıtlayın.',
  question: '{question} Seçenekler: {options}.',
  chooseOption: 'Lütfen şunlardan birini seçin: {options}.',
  writeFile: '{path} dosyasını yazmak',
  deleteFile: '{path} dosyasını silmek',
  skill: '{server} sunucusunun {name} becerisini okumak',
  setting: '{label} ayarını {from} yerine {to} yapmak',
  settingTo: '{label} ayarını {to} yapmak',
  action: '{label} işlemini yapmak',
  address: '{url} adresinde',
  tool: '{tool} aracını kullanmak',
  serverTool: '{server} sunucusunun {tool} aracını kullanmak',
  more: 've devamı ekranda',
  details: 'ayrıntılar ekranda',
  on: 'açık',
  off: 'kapalı',
  autopilotOffPhrases: 'bana sor, otopilotu kapat',
  allowPhrases:
    'evet, tamam, olur, tabii, devam, yap, yapın, gönder, gönderin, izin veriyorum, onaylıyorum',
  denyPhrases: 'hayır, yapma, gönderme, reddet, şimdi değil, olmaz',
  quote: '“{text}”',
  please: 'lütfen',
  stopPhrases:
    'dur, durdur, durun, durdurun, bunu durdur, onu durdur, iptal, iptal et, iptal edin, bunu iptal et, görevi durdur, görevi iptal et, yeter, yeter artık, dur artık',
  takeBackPhrases:
    'boş ver, boşver, boş verin, boşverin, vazgeçtim, unut gitsin, unutun gitsin, unut bunu, gerek kalmadı',
  taskDone: '{title} görevi bitti.',
  taskAnswer: 'Cevabı şu: {answer}',
  taskTrouble: '{title} görevi bitti, ama içindeki her şey başarılı olmadı. Ayrıntılar sohbette.',
  taskFailed: '{title} görevi başarısız oldu. Ayrıntılar sohbette.',
  tasksDone: 'Bitenler: {titles}.',
  tasksTrouble: 'Bitti, ama her şey başarılı olmadı: {titles}.',
  tasksFailed: 'Başarısız olanlar: {titles}.',
  tasksOnScreen: 'Lütfen ekranda cevap verin. Bekleyen görevler: {titles}.',
  actionOfTask: '{title} görevi için {action}',
  questionOfTask: '{title} görevi soruyor: {question}',
  taskMessage: 'Arka plan görevi {title}: {how}.',
  howDone: 'bitti',
  howTrouble: 'bitti, ama içindeki her şey başarılı olmadı',
  howUnfinished: 'yapılmadı ya da yalnızca bir kısmı yapıldı',
  howFailed: 'başarısız oldu',
  howStopped: 'durduruldu',
  howStoppedTrouble: 'durduruldu; her şey başarılı olmadı ya da bu bilinmiyor',
  ownWords: 'Görevin kendi sözleri:',
  ownWordsTrouble: 'Görevin, bunu söylemeyebilecek kendi sözleri:',
  onIt: 'İlgileniyorum: {titles}.',
  stillThinking: 'Hâlâ düşünüyorum.',
  gaveUpKept:
    'Bu çok uzun sürdü. İsteğinizi sakladım: yeniden denemem için “devam et” ya da {back} deyin.',
  gaveUp: 'Bu çok uzun sürdü. Başka bir şey de istediyseniz yeniden söyleyin.',
  startedOnly:
    'Başladım: {titles}. Sonra cevabımda bir sorun çıktı. Başka bir şey de istediyseniz yeniden söyleyin.',
  tasksGoOn:
    'Arka planda çalışma sürüyor: {titles}. İzninizi gerektiren bir değişiklik ekranda bekliyor.',
  budgetUsedUp:
    'Arka plan görevlerinin token bütçesi bitti, bu yüzden erken sona erdiler. Yenisiyle devam edilsin mi?',
  budgetMore: 'Evet',
  budgetEnough: 'Hayır',
}

export const words = voiceWordsFromCatalog(catalog)
