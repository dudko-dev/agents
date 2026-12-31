// A chat with a conversation's screen, its state set by the test (agent-web-react's
// `e2e/voice-screen.spec.ts` has the same states).

import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart' show TaskState;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'fake_controller.dart';

/// Letters of real widths (Roboto of the Flutter SDK) under the names the theme asks for: the test
/// font's squares fit nothing a person would see.
Future<void> loadVoiceFonts() async {
  final root = Platform.environment['FLUTTER_ROOT'];
  if (root == null) return;
  final t = AgentChatTheme.resolve();
  for (final family in {'Roboto', ?t.font.family, ?t.mono.family}) {
    final loader = FontLoader(family);
    for (final weight in ['Regular', 'Medium', 'Bold']) {
      final file = File('$root/bin/cache/artifacts/material_fonts/Roboto-$weight.ttf');
      if (file.existsSync()) {
        loader.addFont(Future.value(ByteData.sublistView(file.readAsBytesSync())));
      }
    }
    await loader.load();
  }
}

const voiceRequest = VoiceViewApproval(
  id: 'a1',
  question: 'Create the file reports/sales-december.md?',
  attempt: 0,
  waiting: true,
  title: 'Create the file?',
  detail: 'reports/sales-december.md · 2.1 kB',
  say: (allow: 'yes, create it', deny: 'no'),
);

const voiceAnnounced = VoiceViewApproval(
  id: 'a2',
  question: 'Send the letter to Ann?',
  attempt: 0,
  waiting: true,
  title: 'Send the letter?',
  detail: 'ann@example.com · 3 lines',
  auto: (line: 'Sending in 5 seconds.', stop: 'Stop'),
);

const overheardWords = (
  id: 'o1',
  text:
      'and tell him that we will not be at home before eight, so the parcel should go to the '
      'neighbours. and tell him that we will not be at home before eight, so the parcel should go '
      'to the neighbours.',
);

const longName = 'WMWM WMWM WMWM WMWM WMWM WMWM WMWM WMWMW';

/// A conversation under way, listening.
VoiceViewState voiceOn({
  VoiceMicrophone microphone = VoiceMicrophone.on,
  VoiceSessionStatus status = VoiceSessionStatus.listening,
  bool working = false,
  bool reconnecting = false,
  VoiceViewApproval? approval,
  VoiceCloseReason? closing,
  VoiceViewProblem? problem,
  bool autopilot = true,
  bool muted = false,
  int elapsedSeconds = 760,
  String heard = 'Collect the sales report for the quarter',
  String heardInterim = 'and compare it with',
  String said = '',
  double level = 0.4,
  String? assistantName,
  ({String id, String text})? overheard,
}) => VoiceViewState(
  microphone: microphone,
  status: status,
  working: working,
  reconnecting: reconnecting,
  approval: approval,
  closing: closing,
  problem: problem,
  autopilot: autopilot,
  muted: muted,
  elapsedSeconds: elapsedSeconds,
  heard: heard,
  heardInterim: heardInterim,
  said: said,
  level: level,
  assistantName: assistantName,
  overheard: overheard,
);

const voiceOff = VoiceViewState();

final voiceFailed = voiceOn(
  microphone: VoiceMicrophone.off,
  status: VoiceSessionStatus.idle,
  problem: VoiceViewProblem.notAllowed,
);

final voiceStates = <String, VoiceViewState>{
  'opening': voiceOn(
    microphone: VoiceMicrophone.opening,
    status: VoiceSessionStatus.idle,
    heard: '',
    heardInterim: '',
  ),
  'listening': voiceOn(),
  'thinking': voiceOn(status: VoiceSessionStatus.thinking),
  'speaking': voiceOn(
    status: VoiceSessionStatus.speaking,
    said:
        'Two steps of four are done, I am putting the December table together now, and I will '
        'say when the whole report is ready to read.',
  ),
  'working': voiceOn(working: true),
  'waiting': voiceOn(approval: voiceRequest),
  'waiting for the button': voiceOn(
    approval: const VoiceViewApproval(
      id: 'a3',
      question: 'Create the file reports/sales-december.md?',
      attempt: 0,
      waiting: true,
      strict: VoiceApprovalStrictness.buttonOnly,
    ),
  ),
  'announced': voiceOn(approval: voiceAnnounced),
  'reconnecting': voiceOn(reconnecting: true),
  'overheard': voiceOn(heard: '', heardInterim: '', overheard: overheardWords),
  'speaking with a long name': voiceOn(
    status: VoiceSessionStatus.speaking,
    said: 'Done.',
    assistantName: longName,
    overheard: overheardWords,
  ),
  'closing': voiceOn(
    closing: VoiceCloseReason.silence,
    status: VoiceSessionStatus.speaking,
    said: 'I have not heard you.',
  ),
  'error': voiceFailed,
};

const twoWays = [
  VoiceScreenWay(
    id: 'live',
    title: 'Gemini Live',
    price: r'about $0.02 a minute',
    note: 'Speech goes to Google as it is said.',
  ),
  VoiceScreenWay(
    id: 'steps',
    title: 'Speech to text and a voice',
    price: r'about $0.01 a minute',
    note: 'Each phrase is transcribed, then read aloud.',
  ),
];

const voiceFull = VoiceScreenOptions(
  ways: twoWays,
  limits: VoiceScreenLimits(silenceMinutes: 2, maxMinutes: 30, inSettings: true),
  warnAutopilot: true,
);

/// The chat, its conversation and what the screen asked of its host.
class VoiceRig {
  VoiceRig(
    this.tester, {
    VoiceScreenOptions options = const VoiceScreenOptions(),
    VoiceViewState start = voiceOff,
    bool mute = true,
    bool autopilotOff = true,
    bool send = true,
    VoidCallback? retry,
    ValueListenable<double>? levels,
    this.startsAtOnce = false,
    bool stop = true,
  }) : state = ValueNotifier(start) {
    voice = VoiceScreenController(
      state: state,
      options: options,
      levels: levels,
      onStart: (c) {
        starts.add(c);
        if (startsAtOnce) state.value = voiceStates['opening']!;
      },
      onEnd: () => calls.add('end'),
      onAnswer: (id, d) => calls.add('answer:$id:${d.name}'),
      onMute: mute ? () => calls.add('mute') : null,
      onAutopilotOff: autopilotOff ? () => calls.add('autopilot-off') : null,
      onSendOverheard: send ? (id) => calls.add('send:$id') : null,
      onRetry: retry,
      onDismiss: () => calls.add('dismiss'),
      onWayChange: (id) => calls.add('way:$id'),
      tasks: tasks,
      onStopTask: stop
          ? (id) {
              calls.add('stop:$id');
              return canStop;
            }
          : null,
    );
    addTearDown(() async {
      // The chat lets go of the controller first.
      await tester.pumpWidget(const SizedBox());
      voice.dispose();
      state.dispose();
      tasks.dispose();
      chat.dispose();
      tester.view.reset();
    });
  }

  final WidgetTester tester;
  final ValueNotifier<VoiceViewState> state;

  /// The background tasks the screen is given.
  final tasks = ValueNotifier<List<VoiceChatTask>>(const []);

  /// What a Stop of a task answers.
  var canStop = true;
  final chat = FakeController();
  final starts = <VoiceStartChoice>[];
  final calls = <String>[];
  final bool startsAtOnce;
  late final VoiceScreenController voice;

  /// The chat on a screen of [size]; [build] puts it into a page of the test's own.
  Future<void> pump({
    Size size = const Size(390, 844),
    double scale = 1,
    TextDirection? direction,
    Brightness brightness = Brightness.light,
    bool still = true,
    bool? coarse,
    String? locale,
    double keyboard = 0,
    String? font,
    Widget Function(Widget chat)? around,
    Widget Function(VoiceRig rig)? build,
  }) async {
    tester.view
      ..devicePixelRatio = 1
      ..physicalSize = size
      ..viewInsets = FakeViewPadding(bottom: keyboard);
    Widget body =
        build?.call(this) ??
        AgentChat(controller: chat, voice: voice, coarsePointer: coarse, locale: locale);
    if (around != null) body = around(body);
    await tester.pumpWidget(
      MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: ThemeData(brightness: brightness, fontFamily: font),
        builder: (context, child) {
          final page = MediaQuery(
            data: MediaQuery.of(context).copyWith(
              textScaler: TextScaler.linear(scale),
              disableAnimations: still,
              platformBrightness: brightness,
            ),
            child: child!,
          );
          return direction == null ? page : Directionality(textDirection: direction, child: page);
        },
        home: Scaffold(body: body),
      ),
    );
    await settle();
  }

  Future<void> settle() async {
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pump(const Duration(milliseconds: 400));
  }

  Future<void> show(VoiceViewState next) async {
    state.value = next;
    await settle();
  }

  Future<void> tap(Finder what) async {
    await tester.tap(what);
    await settle();
  }

  AgentLabels get labels =>
      AgentLabels.of(tester.element(find.byKey(const ValueKey('voice-status'))));

  /// What a screen reader is told.
  String get told {
    final node = tester.widget<Semantics>(find.byKey(const ValueKey('voice-status')));
    return node.properties.label!;
  }
}

Finder voiceKey(String key) => find.byKey(ValueKey('voice-$key'));

/// A control of the voice views by its name.
Finder named(String name) => find.byElementPredicate((e) {
  final w = e.widget;
  if (w is! Semantics || w.properties.button != true) return false;
  if (w.properties.label case final label?) return label == name;
  var words = false;
  void look(Element child) {
    final w = child.widget;
    if (w is Text) words = words || w.data == name;
    child.visitChildren(look);
  }

  e.visitChildren(look);
  return words;
}, description: 'the button "$name"');

ApprovalView voiceTaskRequest(String id, [Map<String, Object?> more = const {}]) => ApprovalView({
  'id': id,
  'name': 'fs_write',
  'input': <String, Object?>{'path': 'reports/$id.md'},
  'readOnly': false,
  'status': 'pending',
  ...more,
});

VoiceChatTask voiceTask(
  String id, {
  String? title,
  TaskState state = TaskState.running,
  List<ApprovalView> approvals = const [],
  int done = 0,
  int? planned,
  bool trouble = false,
  int? finishedAt,
}) => VoiceChatTask(
  id: id,
  title: title ?? 'Collect the sales report for December',
  state: state,
  createdAt: 0,
  finishedAt: finishedAt,
  approvals: approvals,
  done: done,
  planned: planned,
  trouble: trouble,
);

/// Several tasks, one of them asking.
List<VoiceChatTask> voiceTasksSome() => [
  voiceTask('t1', done: 2, planned: 5),
  voiceTask(
    't2',
    title: 'Send the letter to Ann about the parcel and the neighbours who take it in',
    state: TaskState.waitingForApproval,
    approvals: [voiceTaskRequest('r1')],
  ),
  voiceTask('t3', title: 'Find a flight', state: TaskState.queued),
  voiceTask('t4', title: 'Tidy the notes', state: TaskState.done, finishedAt: 5),
  voiceTask('t5', title: 'Read the news', state: TaskState.failed, trouble: true, finishedAt: 4),
];
