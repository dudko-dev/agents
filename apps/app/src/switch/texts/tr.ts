import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Verileriniz yeni depolamaya taşınıyor',
  'moving.keep': 'Bu sekmeyi açık tutun.',
  'moving.resumed': 'Taşıma sürüyor.',
  'tab.busy':
    'Uygulamanın başka bir sekmesi verileriniz üzerinde çalışıyor. O bitince bu sayfa devam edecek.',
  'tabs.close': 'Devam etmek için uygulamanın diğer sekmelerini kapatın.',
  'run.title': 'Başka bir sekmede bir yanıt yazılıyor',
  'run.body': 'Yanıt hazır olunca verilerinizin taşınması başlayacak.',
  'run.notNow': 'Şimdi değil',
  'notNow.note':
    '“{notNow}” uygulamayı verileriniz olduğu gibiyken açar ve bir sonraki açılışta yeniden sorar.',
  'gone.title': 'Bu cihazda kayıtlı veri bulunamadı',
  'gone.body':
    'Uygulamayı bu tarayıcıda daha önce kullandıysanız verileri kaldırılmış: bir yedeği geri yükleyebilirsiniz. Ya da boş başlayabilirsiniz.',
  'gone.empty': 'Boş başla',
  'copy.title': 'Bu cihazda verilerinizin eski bir kopyası duruyor',
  'copy.body':
    'Uygulamanın yeni depolaması boş. Eski kopyayı geri getirebilir ya da boş başlayabilirsiniz.',
  'copy.changed': 'Eski kopya en son şu tarihte değiştirildi: {date}.',
  'copy.bring': 'Geri getir',
  'wiped.title': 'Uygulamanın başka bir sürümü her şeyi silmiş',
  'wiped.body': 'Verilerinizin bir kısmı hâlâ burada. Kalanı da silinsin mi, yoksa saklansın mı?',
  'wiped.delete': 'Kalanı sil',
  'wiped.keep': 'Sakla',
  'error.title': 'Uygulamanın verileri açılamıyor',
  'error.body': 'Yeniden deneyin. İşe yaramazsa her şeyi silip baştan başlayabilirsiniz.',
  'error.halfMade': 'Verilerinizin bir kısmı eksik olduğu için taşınmadı. Hiçbir şey silinmedi.',
  'banner.noRoom':
    'Verilerinizi yeni depolamaya taşımak için yeterli boş alan yok. Eskisi gibi kullanılıyorlar.',
  'banner.noEstimate':
    'Bu tarayıcı ne kadar boş alan olduğunu söyleyemiyor, bu yüzden verileriniz yeni depolamaya taşınmadı.',
  'banner.noLocks':
    'Bu tarayıcı verilerinizi yeni depolamaya taşıyamıyor. Eskisi gibi kullanılıyorlar.',
  'banner.otherTab':
    'Verilerinizin yeni depolamaya taşınabilmesi için uygulamanın diğer sekmelerini kapatın.',
  'banner.failed':
    'Verileriniz bu kez yeni depolamaya taşınamadı. Eskisi gibi kullanılıyorlar, sonraki açılışta yeniden denenecek.',
  'banner.wontOpen': 'Yeni depolama açılmıyor. Verileriniz eskisi gibi kullanılıyor.',
}

export default texts
