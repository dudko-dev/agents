// What the screens of the storage move (`apps/app/src/switch/`) say in the side panel where the
// web app says "tab": the extension's pages are side panels, one a window. Every language of the
// app has each of them (`tests/switch-texts.test.ts`); the other strings of those screens are the
// app's own.
import type { Locale } from '../../../app/src/i18n/detect.ts'
import type { SwitchTexts } from '../../../app/src/switch/texts/en.ts'

export type PanelKey = 'moving.keep' | 'tab.busy' | 'tabs.close' | 'run.title' | 'banner.otherTab'

type PanelTexts = Pick<SwitchTexts, PanelKey>

export const PANEL_SWITCH_TEXTS: Record<Locale, PanelTexts> = {
  en: {
    'moving.keep': 'Keep this panel open.',
    'tab.busy':
      "The app's panel in another window is working on your data. This one goes on when it is done.",
    'tabs.close': "Close the app's panel in your other windows to go on.",
    'run.title': "An answer is being written in another window's panel",
    'banner.otherTab':
      "Close the app's panel in your other windows so your data can be moved to the new storage.",
  },
  ru: {
    'moving.keep': 'Не закрывайте эту панель.',
    'tab.busy':
      'С вашими данными работает панель приложения в другом окне. Эта панель продолжит, когда та закончит.',
    'tabs.close': 'Чтобы продолжить, закройте панель приложения в других окнах.',
    'run.title': 'В панели другого окна пишется ответ',
    'banner.otherTab':
      'Закройте панель приложения в других окнах, чтобы данные можно было перенести в новое хранилище.',
  },
  uk: {
    'moving.keep': 'Не закривайте цю панель.',
    'tab.busy':
      'З вашими даними працює панель застосунку в іншому вікні. Ця панель продовжить, коли та закінчить.',
    'tabs.close': 'Щоб продовжити, закрийте панель застосунку в інших вікнах.',
    'run.title': 'У панелі іншого вікна пишеться відповідь',
    'banner.otherTab':
      'Закрийте панель застосунку в інших вікнах, щоб дані можна було перенести в нове сховище.',
  },
  be: {
    'moving.keep': 'Не закрывайце гэтую панэль.',
    'tab.busy':
      'З вашымі данымі працуе панэль праграмы ў іншым акне. Гэтая панэль працягне, калі тая скончыць.',
    'tabs.close': 'Каб працягнуць, закрыйце панэль праграмы ў іншых вокнах.',
    'run.title': 'У панэлі іншага акна пішацца адказ',
    'banner.otherTab':
      'Закрыйце панэль праграмы ў іншых вокнах, каб даныя можна было перанесці ў новае сховішча.',
  },
  pl: {
    'moving.keep': 'Nie zamykaj tego panelu.',
    'tab.busy':
      'Na Twoich danych pracuje panel aplikacji w innym oknie. Ten panel ruszy dalej, gdy tamten skończy.',
    'tabs.close': 'Aby kontynuować, zamknij panel aplikacji w pozostałych oknach.',
    'run.title': 'W panelu innego okna powstaje odpowiedź',
    'banner.otherTab':
      'Zamknij panel aplikacji w pozostałych oknach, aby można było przenieść dane do nowego magazynu.',
  },
  cs: {
    'moving.keep': 'Nechte tento panel otevřený.',
    'tab.busy':
      'S vašimi daty pracuje panel aplikace v jiném okně. Tento panel bude pokračovat, až skončí.',
    'tabs.close': 'Pro pokračování zavřete panel aplikace v ostatních oknech.',
    'run.title': 'V panelu jiného okna se píše odpověď',
    'banner.otherTab':
      'Zavřete panel aplikace v ostatních oknech, aby bylo možné data přesunout do nového úložiště.',
  },
  sk: {
    'moving.keep': 'Nechajte tento panel otvorený.',
    'tab.busy':
      'S vašimi údajmi pracuje panel aplikácie v inom okne. Tento panel bude pokračovať, keď skončí.',
    'tabs.close': 'Ak chcete pokračovať, zatvorte panel aplikácie v ostatných oknách.',
    'run.title': 'V paneli iného okna sa píše odpoveď',
    'banner.otherTab':
      'Zatvorte panel aplikácie v ostatných oknách, aby sa údaje dali presunúť do nového úložiska.',
  },
  hr: {
    'moving.keep': 'Ne zatvarajte ovu ploču.',
    'tab.busy':
      'S vašim podacima radi ploča aplikacije u drugom prozoru. Ova će ploča nastaviti kad ona završi.',
    'tabs.close': 'Za nastavak zatvorite ploču aplikacije u ostalim prozorima.',
    'run.title': 'U ploči drugog prozora nastaje odgovor',
    'banner.otherTab':
      'Zatvorite ploču aplikacije u ostalim prozorima kako bi se podaci mogli premjestiti u novu pohranu.',
  },
  sr: {
    'moving.keep': 'Не затварајте ову таблу.',
    'tab.busy':
      'Са вашим подацима ради табла апликације у другом прозору. Ова табла ће наставити кад она заврши.',
    'tabs.close': 'Да бисте наставили, затворите таблу апликације у осталим прозорима.',
    'run.title': 'У табли другог прозора настаје одговор',
    'banner.otherTab':
      'Затворите таблу апликације у осталим прозорима да би подаци могли да се преместе у ново складиште.',
  },
  'sr-Latn': {
    'moving.keep': 'Ne zatvarajte ovu tablu.',
    'tab.busy':
      'Sa vašim podacima radi tabla aplikacije u drugom prozoru. Ova tabla će nastaviti kad ona završi.',
    'tabs.close': 'Da biste nastavili, zatvorite tablu aplikacije u ostalim prozorima.',
    'run.title': 'U tabli drugog prozora nastaje odgovor',
    'banner.otherTab':
      'Zatvorite tablu aplikacije u ostalim prozorima da bi podaci mogli da se premeste u novo skladište.',
  },
  bg: {
    'moving.keep': 'Не затваряйте този панел.',
    'tab.busy':
      'С данните ви работи панелът на приложението в друг прозорец. Този панел ще продължи, когато той приключи.',
    'tabs.close': 'За да продължите, затворете панела на приложението в другите прозорци.',
    'run.title': 'В панела на друг прозорец се пише отговор',
    'banner.otherTab':
      'Затворете панела на приложението в другите прозорци, за да могат данните да се преместят в новото хранилище.',
  },
  ro: {
    'moving.keep': 'Păstrează acest panou deschis.',
    'tab.busy':
      'Panoul aplicației dintr-o altă fereastră lucrează cu datele tale. Acesta continuă când acela termină.',
    'tabs.close': 'Închide panoul aplicației din celelalte ferestre pentru a continua.',
    'run.title': 'În panoul altei ferestre se scrie un răspuns',
    'banner.otherTab':
      'Închide panoul aplicației din celelalte ferestre pentru ca datele să poată fi mutate în noua stocare.',
  },
  hu: {
    'moving.keep': 'Hagyja nyitva ezt a panelt.',
    'tab.busy':
      'Az alkalmazás egy másik ablakban lévő panelje dolgozik az adataival. Ez a panel akkor folytatja, amikor az végzett.',
    'tabs.close': 'A folytatáshoz zárja be az alkalmazás paneljét a többi ablakban.',
    'run.title': 'Egy másik ablak paneljén válasz készül',
    'banner.otherTab':
      'Zárja be az alkalmazás paneljét a többi ablakban, hogy az adatokat át lehessen helyezni az új tárolóba.',
  },
  de: {
    'moving.keep': 'Lassen Sie diese Seitenleiste geöffnet.',
    'tab.busy':
      'Die Seitenleiste der App in einem anderen Fenster arbeitet mit Ihren Daten. Diese hier macht weiter, sobald jene fertig ist.',
    'tabs.close':
      'Schließen Sie die Seitenleiste der App in den anderen Fenstern, um fortzufahren.',
    'run.title': 'In der Seitenleiste eines anderen Fensters wird gerade eine Antwort geschrieben',
    'banner.otherTab':
      'Schließen Sie die Seitenleiste der App in den anderen Fenstern, damit Ihre Daten in den neuen Speicher verschoben werden können.',
  },
  fr: {
    'moving.keep': 'Gardez ce panneau ouvert.',
    'tab.busy':
      'Le panneau de l’application dans une autre fenêtre travaille sur vos données. Celui-ci continuera quand il aura terminé.',
    'tabs.close': 'Fermez le panneau de l’application dans les autres fenêtres pour continuer.',
    'run.title': 'Une réponse est en cours d’écriture dans le panneau d’une autre fenêtre',
    'banner.otherTab':
      'Fermez le panneau de l’application dans les autres fenêtres pour que vos données puissent être déplacées vers le nouveau stockage.',
  },
  it: {
    'moving.keep': 'Tieni aperto questo riquadro.',
    'tab.busy':
      'Il riquadro dell’app in un’altra finestra sta lavorando sui tuoi dati. Questo continuerà quando avrà finito.',
    'tabs.close': 'Chiudi il riquadro dell’app nelle altre finestre per continuare.',
    'run.title': 'Nel riquadro di un’altra finestra si sta scrivendo una risposta',
    'banner.otherTab':
      'Chiudi il riquadro dell’app nelle altre finestre perché i tuoi dati possano essere spostati nel nuovo archivio.',
  },
  es: {
    'moving.keep': 'Mantén abierto este panel.',
    'tab.busy':
      'El panel de la aplicación en otra ventana está trabajando con tus datos. Este seguirá cuando aquel termine.',
    'tabs.close': 'Cierra el panel de la aplicación en las demás ventanas para continuar.',
    'run.title': 'Se está escribiendo una respuesta en el panel de otra ventana',
    'banner.otherTab':
      'Cierra el panel de la aplicación en las demás ventanas para que tus datos puedan moverse al nuevo almacenamiento.',
  },
  pt: {
    'moving.keep': 'Mantenha este painel aberto.',
    'tab.busy':
      'O painel da aplicação noutra janela está a trabalhar com os seus dados. Este continua quando aquele terminar.',
    'tabs.close': 'Feche o painel da aplicação nas outras janelas para continuar.',
    'run.title': 'Está a ser escrita uma resposta no painel de outra janela',
    'banner.otherTab':
      'Feche o painel da aplicação nas outras janelas para que os seus dados possam ser movidos para o novo armazenamento.',
  },
  nl: {
    'moving.keep': 'Houd dit zijvenster open.',
    'tab.busy':
      'Het zijvenster van de app in een ander venster werkt met je gegevens. Dit gaat verder als dat klaar is.',
    'tabs.close': 'Sluit het zijvenster van de app in de andere vensters om door te gaan.',
    'run.title': 'In het zijvenster van een ander venster wordt een antwoord geschreven',
    'banner.otherTab':
      'Sluit het zijvenster van de app in de andere vensters, zodat je gegevens naar de nieuwe opslag kunnen worden verplaatst.',
  },
  da: {
    'moving.keep': 'Hold dette sidepanel åbent.',
    'tab.busy':
      'Appens sidepanel i et andet vindue arbejder med dine data. Dette fortsætter, når det er færdigt.',
    'tabs.close': 'Luk appens sidepanel i de andre vinduer for at fortsætte.',
    'run.title': 'Et svar bliver skrevet i et andet vindues sidepanel',
    'banner.otherTab':
      'Luk appens sidepanel i de andre vinduer, så dine data kan flyttes til det nye lager.',
  },
  sv: {
    'moving.keep': 'Låt den här sidopanelen vara öppen.',
    'tab.busy':
      'Appens sidopanel i ett annat fönster arbetar med dina data. Den här fortsätter när den är klar.',
    'tabs.close': 'Stäng appens sidopanel i de andra fönstren för att fortsätta.',
    'run.title': 'Ett svar skrivs i sidopanelen i ett annat fönster',
    'banner.otherTab':
      'Stäng appens sidopanel i de andra fönstren så att dina data kan flyttas till den nya lagringen.',
  },
  nb: {
    'moving.keep': 'La dette sidepanelet være åpent.',
    'tab.busy':
      'Appens sidepanel i et annet vindu arbeider med dataene dine. Dette fortsetter når det er ferdig.',
    'tabs.close': 'Lukk appens sidepanel i de andre vinduene for å fortsette.',
    'run.title': 'Et svar skrives i sidepanelet i et annet vindu',
    'banner.otherTab':
      'Lukk appens sidepanel i de andre vinduene, slik at dataene dine kan flyttes til det nye lageret.',
  },
  fi: {
    'moving.keep': 'Pidä tämä sivupaneeli auki.',
    'tab.busy':
      'Sovelluksen sivupaneeli toisessa ikkunassa käsittelee tietojasi. Tämä jatkaa, kun se on valmis.',
    'tabs.close': 'Jatka sulkemalla sovelluksen sivupaneeli muista ikkunoista.',
    'run.title': 'Toisen ikkunan sivupaneelissa kirjoitetaan vastausta',
    'banner.otherTab':
      'Sulje sovelluksen sivupaneeli muista ikkunoista, jotta tietosi voidaan siirtää uuteen tallennustilaan.',
  },
  el: {
    'moving.keep': 'Κρατήστε αυτό το πλαίσιο ανοιχτό.',
    'tab.busy':
      'Το πλαίσιο της εφαρμογής σε άλλο παράθυρο δουλεύει με τα δεδομένα σας. Αυτό θα συνεχίσει όταν εκείνο τελειώσει.',
    'tabs.close': 'Κλείστε το πλαίσιο της εφαρμογής στα άλλα παράθυρα για να συνεχίσετε.',
    'run.title': 'Στο πλαίσιο άλλου παραθύρου γράφεται μια απάντηση',
    'banner.otherTab':
      'Κλείστε το πλαίσιο της εφαρμογής στα άλλα παράθυρα ώστε τα δεδομένα σας να μεταφερθούν στον νέο αποθηκευτικό χώρο.',
  },
  sq: {
    'moving.keep': 'Mbajeni këtë panel të hapur.',
    'tab.busy':
      'Paneli i aplikacionit në një dritare tjetër po punon me të dhënat tuaja. Ky do të vazhdojë kur ai të mbarojë.',
    'tabs.close': 'Mbyllni panelin e aplikacionit në dritaret e tjera për të vazhduar.',
    'run.title': 'Në panelin e një dritareje tjetër po shkruhet një përgjigje',
    'banner.otherTab':
      'Mbyllni panelin e aplikacionit në dritaret e tjera që të dhënat të mund të zhvendosen te hapësira e re.',
  },
  ca: {
    'moving.keep': 'Manteniu aquest tauler obert.',
    'tab.busy':
      'El tauler de l’aplicació en una altra finestra treballa amb les vostres dades. Aquest continuarà quan aquell acabi.',
    'tabs.close': 'Tanqueu el tauler de l’aplicació a les altres finestres per continuar.',
    'run.title': 'S’està escrivint una resposta al tauler d’una altra finestra',
    'banner.otherTab':
      'Tanqueu el tauler de l’aplicació a les altres finestres perquè les dades es puguin moure al nou emmagatzematge.',
  },
  tr: {
    'moving.keep': 'Bu paneli açık tutun.',
    'tab.busy':
      'Uygulamanın başka bir penceredeki paneli verileriniz üzerinde çalışıyor. O bitince bu panel devam edecek.',
    'tabs.close': 'Devam etmek için uygulamanın diğer pencerelerdeki panelini kapatın.',
    'run.title': 'Başka bir pencerenin panelinde bir yanıt yazılıyor',
    'banner.otherTab':
      'Verilerinizin yeni depolamaya taşınabilmesi için uygulamanın diğer pencerelerdeki panelini kapatın.',
  },
  'es-419': {
    'moving.keep': 'Deja abierto este panel.',
    'tab.busy':
      'El panel de la app en otra ventana está trabajando con tus datos. Este seguirá cuando aquel termine.',
    'tabs.close': 'Cierra el panel de la app en las demás ventanas para continuar.',
    'run.title': 'Se está escribiendo una respuesta en el panel de otra ventana',
    'banner.otherTab':
      'Cierra el panel de la app en las demás ventanas para que tus datos puedan moverse al nuevo almacenamiento.',
  },
  'pt-BR': {
    'moving.keep': 'Mantenha este painel aberto.',
    'tab.busy':
      'O painel do app em outra janela está trabalhando com seus dados. Este continua quando ele terminar.',
    'tabs.close': 'Feche o painel do app nas outras janelas para continuar.',
    'run.title': 'Uma resposta está sendo escrita no painel de outra janela',
    'banner.otherTab':
      'Feche o painel do app nas outras janelas para que seus dados possam ser movidos para o novo armazenamento.',
  },
  'fr-CA': {
    'moving.keep': 'Gardez ce panneau ouvert.',
    'tab.busy':
      'Le panneau de l’application dans une autre fenêtre travaille sur vos données. Celui-ci continuera quand il aura terminé.',
    'tabs.close': 'Fermez le panneau de l’application dans les autres fenêtres pour continuer.',
    'run.title': 'Une réponse est en train de s’écrire dans le panneau d’une autre fenêtre',
    'banner.otherTab':
      'Fermez le panneau de l’application dans les autres fenêtres pour que vos données puissent être déplacées vers le nouveau stockage.',
  },
  ht: {
    'moving.keep': 'Kite panno sa a louvri.',
    'tab.busy':
      'Panno aplikasyon an nan yon lòt fenèt ap travay ak done w yo. Panno sa a ap kontinye lè li fini.',
    'tabs.close': 'Fèmen panno aplikasyon an nan lòt fenèt yo pou w kontinye.',
    'run.title': 'Gen yon repons k ap ekri nan panno yon lòt fenèt',
    'banner.otherTab':
      'Fèmen panno aplikasyon an nan lòt fenèt yo pou done w yo ka deplase nan nouvo depo a.',
  },
  qu: {
    'moving.keep': 'Kay panelta kichasqata saqiy.',
    'tab.busy':
      'Huk ventanapi appqa panelninmi willaykunaykiwan llamkachkan. Chay tukuptinmi kay panelqa qatinqa.',
    'tabs.close': 'Qatinapaq wakin ventanakunapi appqa panelninta wichqay.',
    'run.title': 'Huk ventanapa panelninpin kutichiy qillqakuchkan',
    'banner.otherTab':
      'Wakin ventanakunapi appqa panelninta wichqay, willaykunayki musuq waqaychanaman astakunanpaq.',
  },
  gn: {
    'moving.keep': 'Eheja ko panel ijurujaha.',
    'tab.busy':
      'Aplicación panel ambue ovetãme omba’apo hína ne marandu ndive. Ko panel osegíta upéva opa vove.',
    'tabs.close': 'Emboty aplicación panel ambue ovetãme esegi hag̃ua.',
    'run.title': 'Ambue ovetã panel-pe ojehai hína peteĩ ñembohovái',
    'banner.otherTab':
      'Emboty aplicación panel ambue ovetãme, ikatu hag̃uáicha oñemongu’e ne marandu pe ñongatuha pyahúpe.',
  },
}
