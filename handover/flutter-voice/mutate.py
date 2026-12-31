# Mutation checks of the Flutter voice press holds and the fixes around them.
# Put `flutter` on PATH, then from packages/agent-flutter: python3 <this file> package
#                           from apps/app-flutter:        python3 <this file> app
# Each line breaks one guard and asks that the named test file goes red (CAUGHT).
import os, subprocess, sys

env = dict(os.environ, CI='true')


def run(path, old, new, tests, name):
    src = open(path).read()
    assert src.count(old) == 1, (name, src.count(old))
    open(path, 'w').write(src.replace(old, new))
    try:
        r = subprocess.run(['flock', '/tmp/heavy.lock', 'flutter', 'test', '--no-pub', '--reporter=failures-only', *tests], env=env, capture_output=True, text=True)
        print(('CAUGHT ' if r.returncode else 'MISSED ') + name, flush=True)
    finally:
        open(path, 'w').write(src)


if sys.argv[1:] == ['package']:
    t = ['test/voice_screen_test.dart']
    b = ['test/voice_button_test.dart']
    d = 'lib/src/voice/screen/dialog.dart'
    run(d, "    final begin = SettledPress(\n      child: button(", "    final begin = Center(\n      child: button(", b, 'start button not held')
    run(d, "        ? SettledPress(\n            child: button(", "        ? Center(\n            child: button(", b, 'start-asking button not held')
    run('lib/src/widgets/settled_press.dart', 'absorbing: _timer != null', 'absorbing: false', b, 'hold absorbs nothing')
    c = 'lib/src/widgets/composer.dart'
    run(c, "    if (!talks) {\n      _voiceMeant = true;\n", "    if (!talks) {\n      _voiceMeant = _voiceMeant || running || canSend;\n", b, 'no hold after a conversation')
    run(c, "    if (!talks) {\n      _voiceMeant = true;\n", "    if (!talks) {\n      _voiceMeant = _voiceMeant || voice != null || running || canSend;\n", b, 'no hold for a box built during one')
    run('lib/src/widgets/agent_chat.dart', '      key: _composerKey,\n', '', b, 'composer state not kept')
    run('lib/src/state/reducer.dart', "event['beyondGrant'] == true ?", "event['beyondGrant'] == 1 ?", ['test/reducer_test.dart'], 'beyondGrant dropped')
    run('lib/src/voice/screen/approval.dart', "          SettledPress(\n            child: VoiceWordButton(", "          Opacity(\n            opacity: 1,\n            child: VoiceWordButton(", t, 'Allow not held')
    run('lib/src/voice/screen/screen.dart', "            SettledPress(\n              child: after(", "            Opacity(\n              opacity: 1,\n              child: after(", t, 'screen Retry not held')
    run('lib/src/voice/screen/bar.dart', "                      SettledPress(\n                        child: VoiceWordButton(", "                      Opacity(\n                        opacity: 1,\n                        child: VoiceWordButton(", t, 'bar Retry not held')
    run('lib/src/voice/screen/parts.dart', "            child: SettledPress(\n              key:", "            child: Opacity(\n              opacity: 1,\n              key:", t, 'overheard Send not held')
    run('lib/src/voice/screen/parts.dart', "              key: ValueKey('voice-held-${words.id}'),\n", "", t, 'overheard hold not per line')
elif sys.argv[1:] == ['app']:
    run('lib/voice_chat/consent_dialog.dart', "                            SettledPress(\n                              child: AppButton(", "                            Center(\n                              child: AppButton(", ['test/voice_chat_test.dart'], 'sound consent not held')
    run('lib/demo_app.dart', "openLink: _openLink, held: _consentHeld);", "openLink: _openLink);", ['test/voice_chat_test.dart'], 'message consent not held')
    run('lib/backup/web.dart', "\n      when seen.isFinite && seen == seen.roundToDouble()) {", " when seen.isFinite) {", ['test/backup_settings_test.dart'], 'fractional warning version taken')
else:
    sys.exit('package or app')
