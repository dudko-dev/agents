import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Přesouvání vašich dat do nového úložiště',
  'moving.keep': 'Nechte tuto kartu otevřenou.',
  'moving.resumed': 'Pokračujeme v přesunu.',
  'tab.busy': 'S vašimi daty pracuje jiná karta aplikace. Tato stránka bude pokračovat, až skončí.',
  'tabs.close': 'Pro pokračování zavřete ostatní karty aplikace.',
  'run.title': 'V jiné kartě se píše odpověď',
  'run.body': 'Přesun dat začne, až bude hotová.',
  'run.notNow': 'Teď ne',
  'notNow.note':
    '„{notNow}“ otevře aplikaci s vašimi daty tak, jak jsou, a při příštím spuštění se zeptá znovu.',
  'gone.title': 'V tomto zařízení nebyla nalezena žádná uložená data',
  'gone.body':
    'Pokud jste aplikaci v tomto prohlížeči už používali, její data byla odstraněna: můžete obnovit zálohu. Nebo začít s prázdnou aplikací.',
  'gone.empty': 'Začít s prázdnou',
  'copy.title': 'V tomto zařízení je ještě starší kopie vašich dat',
  'copy.body':
    'Nové úložiště aplikace je prázdné. Můžete starší kopii vrátit, nebo začít s prázdnou aplikací.',
  'copy.changed': 'Starší kopie byla naposledy změněna: {date}.',
  'copy.bring': 'Vrátit ji',
  'wiped.title': 'Jiná verze aplikace všechno smazala',
  'wiped.body': 'Část vašich dat tu stále je. Smazat i zbytek, nebo ho ponechat?',
  'wiped.delete': 'Smazat zbytek',
  'wiped.keep': 'Ponechat',
  'error.title': 'Data aplikace nelze otevřít',
  'error.body': 'Zkuste to znovu. Pokud to nepomůže, můžete všechno smazat a začít znovu.',
  'error.halfMade': 'Část vašich dat není úplná, a proto nebyla přesunuta. Nic nebylo smazáno.',
  'banner.noRoom':
    'Na přesun dat do nového úložiště není dost volného místa. Používají se jako dříve.',
  'banner.noEstimate':
    'Tento prohlížeč neumí říct, kolik je volného místa, takže data do nového úložiště přesunuta nebyla.',
  'banner.noLocks':
    'Tento prohlížeč nedokáže data do nového úložiště přesunout. Používají se jako dříve.',
  'banner.otherTab':
    'Zavřete ostatní karty aplikace, aby bylo možné data přesunout do nového úložiště.',
  'banner.failed':
    'Tentokrát se data do nového úložiště přesunout nepodařilo. Používají se jako dříve a při příštím spuštění to zkusíme znovu.',
  'banner.wontOpen': 'Nové úložiště nejde otevřít. Vaše data se používají jako dříve.',
}

export default texts
