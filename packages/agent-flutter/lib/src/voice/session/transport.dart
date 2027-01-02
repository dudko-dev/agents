// How a voice session hears and speaks: a port of agent-web-ui's `voice/transport.ts`. The session
// decides WHAT happens - who is answered, when it closes, which "yes" counts; a transport carries
// it: audio in, words and audio out.

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;

import 'approvals.dart';

/// Carries a voice session. `GeminiLiveTransport` is one over a realtime model.
///
/// The rule for every one: the model must not ACT on words the session has not released with
/// [respond] - no answer heard, no function called. The session sees an utterance first; a "yes" to
/// a request for approval is never released, and a model that hears it anyway could run the very
/// action that is being asked about. What a realtime one needs:
/// - its connection, and a short-lived key or a server of the host's for it;
/// - the provider's automatic answers OFF. A model that answers by itself and cannot be told not to
///   (Gemini Live) has its audio AND its function calls held until [respond] (which names the
///   utterance), and thrown away when none comes;
/// - `onUtteranceStart` from the provider's own speech events, with the time the speech BEGAN;
/// - `onTranscript` with `incomplete` when words may be missing;
/// - `onAgentSpeech` from what is PLAYED, not from what has arrived: a model sends audio faster
///   than it is heard - and, on barge-in, the provider told how much was played;
/// - [ask] as a response outside the conversation, its words exactly the text given, checked
///   against the transcript: `completed: false` when they differ;
/// - its released function calls through `onFunctionCall` / [sendFunctionResult], those it takes
///   back through `onFunctionCallCancelled`; none of them may approve;
/// - reconnecting within the provider's session limit: `onReconnecting` while it does.
abstract class VoiceTransport {
  /// Open the microphone and listen. Called inside the person's tap, once per session; the
  /// transport may ask for the permission here and nowhere else. Fails when it cannot listen.
  ///
  /// Sound heard until [echoGuardMs] after the agent fell silent must never be in the transcript of
  /// an utterance that began later: an echo would answer a request for approval.
  Future<void> open(VoiceTransportHandlers handlers, {required num echoGuardMs});

  /// Stop everything at once: the microphone let go, sound stopped, calls aborted. An answer under
  /// way ends first (`onTurnEnd`, before [close] returns). May be called while [open] is pending.
  void close();

  /// Answer an utterance, by its [id] where the transport holds its audio, or any text. A later one
  /// of the owner replaces an answer under way.
  void respond({String? id, required String text, required VoiceSource source});

  /// Say a text of the host's, after what is being said, never over the person.
  Future<SpokenText> say(String text);

  /// Say a question for approval: before anything else that waits, never over the person, and not
  /// to be spoken over. `completed` only when it was said to its end.
  Future<SpokenText> ask(
    String text, {
    required AbortSignal signal,
    required void Function() onStart,
  });

  /// While on, nothing but [ask] is said: the answer under way waits.
  void hold(bool on);

  /// Stop the answer under way, those that wait and what is being said (but a question for
  /// approval). Nothing new starts by itself.
  void interrupt();

  /// Answer `onFunctionCall`. Nothing for a transport whose model calls no functions.
  void sendFunctionResult(String id, Object? output) {}
}

/// A transport that told its model the conversation's language, and can tell it a new one without
/// losing the conversation. One without this asks the language at each use.
abstract interface class VoiceLanguageAware {
  void languageChanged();
}

/// A transport of a model that talks: it can be handed what the app has to tell - a
/// task has ended - as data, and says it in its own words. A transport without this has the text
/// said by [VoiceTransport.say].
abstract interface class VoiceAnnouncer {
  /// A turn like any other (`onTurnStart`, `onTurnEnd`) with the id given back; no function of it
  /// is run. Null: not now (somebody speaks, an answer goes, a question waits), ask again later.
  String? announce(String note);

  /// What the model is to know and say nothing about.
  void note(String text);
}

class SpokenText {
  const SpokenText({required this.completed, required this.spoken});
  final bool completed;

  /// The part of the text that was said.
  final String spoken;
}

/// One answer of the agent.
class VoiceTurn {
  const VoiceTurn({
    required this.id,
    required this.text,
    required this.spoken,
    required this.interrupted,
    this.error,
  });
  final String id;

  /// The answer as far as it was written.
  final String text;

  /// The part of it the person was given: what the transcript should show when [interrupted]. In
  /// the answer's own characters; a code block, which is not read out, counts once it was passed.
  final String spoken;

  /// Stopped before its end: spoken over, replaced by the next question, or the session ended.
  final bool interrupted;
  final Object? error;
}

/// What a transport tells the session.
abstract class VoiceTransportHandlers {
  /// Somebody began to speak, [agoMs] ago. Every start is followed by one [onTranscript].
  void onUtteranceStart({required String id, required VoiceSource source, required num agoMs});

  /// They stopped; the words are being recognized.
  void onUtteranceEnd(String id);

  /// Their words so far, where the transport has them before they end. Shown, never acted on.
  void onPartialTranscript(String id, String text) {}

  /// The text of a turn so far, as it is written.
  void onTurnText(String id, String text) {}

  /// What they said; '' when nothing was (a noise, a failed recognition). [incomplete]: words may
  /// be missing, at either end - the recording began after the speech did, the recognition failed,
  /// the connection was lost, words were still to come. A transport must say so: "don't send it"
  /// without its first word is a yes. An approval takes only a refusal from such a reply, and asks
  /// again for anything else.
  ///
  /// [over], where the transport knows it (the chain that stops on words): the sentences of the
  /// agent that sounded while these words were heard, or just before.
  void onTranscript(String id, String text, {bool incomplete = false, String? over});

  /// The agent began or stopped being HEARD.
  void onAgentSpeech(bool speaking);

  /// The person spoke over the agent and it stopped. The turn it stopped ends just before.
  void onBargeIn();
  void onTurnStart(String id);
  void onTurnEnd(VoiceTurn turn);

  /// The model asks the host to run a function; answer with
  /// [VoiceTransport.sendFunctionResult]. Only for words released with [VoiceTransport.respond]: a
  /// call made before that is held.
  void onFunctionCall({required String id, required String name, required Object? arguments});

  /// The model no longer wants the result of a call (it was spoken over).
  void onFunctionCallCancelled(String id);

  /// The connection is being made anew: nothing is heard until it is false again.
  void onReconnecting(bool reconnecting);

  /// [fatal]: the transport cannot go on (the microphone was lost); the session ends.
  /// [utterance]: it is the recognition of that utterance that failed.
  void onError(Object error, {required bool fatal, String? utterance});
}
