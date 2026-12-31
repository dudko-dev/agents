// "Yes" by voice: whether a spoken reply is ACCEPTED as the answer to a request for approval - a
// port of agent-web-ui's `voice/approvals.ts`. A SECURITY BOUNDARY. What a reply means is read by a
// model ([VoiceApprovalOptions.read], a seam); whether it counts is decided here, in code, and an
// "allow" counts only when all of these hold:
//
// - the utterance BEGAN after the agent had finished saying the question (and a moment more, for
//   the echo of its own voice), with no other speech of the agent since: neither echo nor
//   something said earlier ever counts;
// - it came from the owner's own microphone ([VoiceSource.owner]), never from another participant;
// - the request is still pending and in time when the reader answers, and the owner is not saying
//   anything else and has not since ("yes... no, wait");
// - `strict` is satisfied.
//
// A "deny" of the owner is accepted always. Silence is a deny; so is a question that could not be
// said, and one that stays unclear. A reader that fails is unclear.
//
// No clock of its own beyond the ones handed in, no audio: the session feeds it.

import 'dart:async';
import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;

import 'own_words.dart' show isSameWord, wordsOf;

/// Whose voice it is: the owner's own microphone, or anybody else's channel (a call).
enum VoiceSource { owner, other }

enum VoiceApprovalVerdict {
  allow,
  deny,
  unclear,

  /// The words were no answer, they were said to somebody else: it goes on waiting.
  none,
}

enum VoiceApprovalDecision { allow, deny }

/// Read what a reply means: the host's call to a model. The reply is what a microphone heard -
/// hand it to the model as data. Give it no tool and no other question. It is anything somebody near
/// the microphone said after the question, also to somebody else: tell the model so
/// (`createApprovalReader` does). A model's answer that is none of the four words is
/// [VoiceApprovalVerdict.unclear].
typedef ReadApprovalReply =
    Future<VoiceApprovalVerdict> Function({
      required String question,
      required String reply,
      required AbortSignal signal,
    });

enum VoiceApprovalStrictness {
  /// An explicit spoken yes to the question is enough.
  off,

  /// The reply must also hold the two-digit code the question said.
  code,

  /// Voice only refuses; allowing takes `answer` - a button of the host.
  buttonOnly,
}

class VoiceApprovalRequest {
  VoiceApprovalRequest({required this.id, required String question, this.detail})
    : question = (({required attempt, code}) => question);

  /// A question made anew every time it is asked; with [VoiceApprovalStrictness.code] it must say
  /// `code`.
  const VoiceApprovalRequest.asking({required this.id, required this.question, this.detail});

  final String id;

  /// What the agent asks, naming the whole action ("Send the report to Ivan by e-mail?").
  final String Function({required int attempt, String? code}) question;

  /// Everything about it, for a screen: the question says it short.
  final String? detail;
}

enum VoiceApprovalReason {
  /// The owner said so.
  spoken,

  /// The host's button.
  button,

  /// No answer in time.
  timeout,

  /// Asked `maxAsks` times and never clear.
  unclear,

  /// The question could not be said (or not to its end).
  notSpoken,

  /// Taken back by the host.
  cancelled,

  /// The session is over, or was not running.
  closed,
}

class VoiceApprovalResult {
  const VoiceApprovalResult({
    required this.id,
    required this.decision,
    required this.reason,
    this.reply,
  });
  final String id;
  final VoiceApprovalDecision decision;
  final VoiceApprovalReason reason;

  /// The words it was decided on.
  final String? reply;
}

class VoiceApprovalOptions {
  const VoiceApprovalOptions({
    this.read,
    this.strict = VoiceApprovalStrictness.off,
    this.timeoutMs = voiceApprovalTimeoutMs,
    this.maxAsks = voiceApprovalMaxAsks,
    this.echoGuardMs = voiceApprovalEchoGuardMs,
    this.createCode,
  });

  /// Without a reader no reply is read: approvals are the button's only.
  final ReadApprovalReply? read;
  final VoiceApprovalStrictness strict;

  /// How long the answer is waited for after the question was said.
  final num timeoutMs;

  /// How often it is asked in all while the reply is unclear.
  final int maxAsks;

  /// A reply counts only when it began this long after the agent fell silent.
  final num echoGuardMs;

  /// The two-digit code of [VoiceApprovalStrictness.code] (default: random, a new one for every
  /// ask).
  final String Function()? createCode;
}

/// The request being asked now.
class PendingVoiceApproval {
  const PendingVoiceApproval({
    required this.id,
    required this.question,
    required this.attempt,
    required this.strict,
    required this.waiting,
    this.detail,
  });
  final String id;

  /// The question as it was last asked.
  final String question;

  /// The request's [VoiceApprovalRequest.detail].
  final String? detail;
  final int attempt;
  final VoiceApprovalStrictness strict;

  /// The question has been said: the answer is waited for.
  final bool waiting;

  @override
  bool operator ==(Object other) =>
      other is PendingVoiceApproval &&
      other.id == id &&
      other.question == question &&
      other.detail == detail &&
      other.attempt == attempt &&
      other.strict == strict &&
      other.waiting == waiting;
  @override
  int get hashCode => Object.hash(id, question, detail, attempt, strict, waiting);
}

const voiceApprovalTimeoutMs = 30000;
const voiceApprovalMaxAsks = 3;
const voiceApprovalEchoGuardMs = 250;

/// A question that has not been said to its end by then never will be.
const _askCapMs = 60000;

/// Fewer words than this are never taken for an echo: "no" stands, whatever the question says.
const _echoWords = 4;
const _echoShare = 0.8;

/// Whether a reply is the question heard again: nearly all of its words, in the question's order.
bool _isEcho(String reply, String question) {
  final heard = wordsOf(reply);
  if (heard.length < _echoWords) return false;
  final asked = wordsOf(question);
  var from = 0;
  var found = 0;
  for (final said in heard) {
    final at = asked.indexWhere((q) => isSameWord(q.word, said.word), from);
    if (at < 0) continue;
    found++;
    from = at + 1;
  }
  return found >= heard.length * _echoShare;
}

/// Set a timer; gives what cancels it.
typedef VoiceSetTimer = void Function() Function(void Function() run, num ms);

final _random = math.Random.secure();
String _randomCode() => '${10 + _random.nextInt(90)}';

final _apartDigits = RegExp(r'(?<!\d)(\d)[\s,.-]+(\d)(?!\d)');
final _numbers = RegExp(r'\d+');

/// Whether a reply says [code]: as a number of its own ("47", "4 7"), and no other number with it -
/// a list of guesses is not the code.
bool saysCode(String reply, String code) {
  final joined = reply.replaceAllMapped(_apartDigits, (m) => '${m[1]}${m[2]}');
  final numbers = _numbers.allMatches(joined).map((m) => m[0]).toSet();
  return numbers.length == 1 && numbers.contains(code);
}

class _Current {
  _Current(this.request, this.result);
  final VoiceApprovalRequest request;
  final Completer<VoiceApprovalResult> result;
  var question = '';
  var attempt = 0;
  String? code;

  /// When the question was first begun: an earlier utterance is the conversation's.
  num? startedAt;

  /// When it was said to its end - the last time it was asked.
  num? askedAt;
  num deadline = double.infinity;

  /// What the owner has said since.
  var said = <String>[];

  /// Words of it may be missing: only a refusal is taken from it.
  var incomplete = false;

  /// Counts what the owner says, begun and ended: an "allow" read before the last is out of date.
  var version = 0;
  var earlyAsked = false;

  /// A "yes" was said over it: asked again as soon as it has been said.
  var again = false;

  /// Aborts the asking and the reading.
  final controller = AbortController();
  void Function()? clearTimer;
}

/// Requests for approval, asked by voice one at a time (`createVoiceApprovals`).
class VoiceApprovals {
  /// [ask] says the question, now, not to be spoken over, and answers whether it was said to its
  /// end. [now] is a monotonic clock in ms. [onResult]: a request was decided - called before its
  /// future completes.
  VoiceApprovals(
    this._options, {
    required Future<bool> Function(
      String text, {
      required AbortSignal signal,
      required void Function() onStart,
    })
    ask,
    required num Function() now,
    required VoiceSetTimer setTimer,
    void Function(PendingVoiceApproval? pending)? onChange,
    void Function(VoiceApprovalResult result)? onResult,
  }) : _say = ask,
       _now = now,
       _setTimer = setTimer,
       _onChange = onChange,
       _onResult = onResult,
       _maxAsks = math.max(1, _options.maxAsks),
       _echoGuardMs = math.max(0, _options.echoGuardMs);

  final VoiceApprovalOptions _options;
  final Future<bool> Function(
    String text, {
    required AbortSignal signal,
    required void Function() onStart,
  })
  _say;
  final num Function() _now;
  final VoiceSetTimer _setTimer;
  final void Function(PendingVoiceApproval?)? _onChange;
  final void Function(VoiceApprovalResult)? _onResult;
  final int _maxAsks;
  final num _echoGuardMs;

  final _queue = <(VoiceApprovalRequest, Completer<VoiceApprovalResult>)>[];
  final _live = <String, ({VoiceSource source, num at})>{};
  _Current? _current;
  var _speaking = false;
  num _quietAt = double.negativeInfinity;
  var _closed = false;

  PendingVoiceApproval? get pending => switch (_current) {
    null => null,
    final c => PendingVoiceApproval(
      id: c.request.id,
      question: c.question,
      detail: (c.request.detail ?? '').isEmpty ? null : c.request.detail,
      attempt: c.attempt,
      strict: _options.strict,
      waiting: c.askedAt != null,
    ),
  };

  /// Ask; one request at a time, in order. Never fails for what the person did.
  Future<VoiceApprovalResult> request(VoiceApprovalRequest request) {
    if (_closed) {
      return Future.value(
        VoiceApprovalResult(
          id: request.id,
          decision: VoiceApprovalDecision.deny,
          reason: VoiceApprovalReason.closed,
        ),
      );
    }
    final result = Completer<VoiceApprovalResult>();
    _queue.add((request, result));
    if (_current == null) _next();
    return result.future;
  }

  /// The host's own button (on screen, trusted): counts whenever the request is pending.
  bool answer(String id, VoiceApprovalDecision decision) =>
      _decideById(id, decision, VoiceApprovalReason.button);

  bool cancel(String id) =>
      _decideById(id, VoiceApprovalDecision.deny, VoiceApprovalReason.cancelled);

  /// Everything pending is denied.
  void close() {
    _closed = true;
    final waiting = List.of(_queue);
    _queue.clear();
    for (final (request, result) in waiting) {
      _decide(request, result, VoiceApprovalDecision.deny, VoiceApprovalReason.closed);
    }
    if (_current case final c?) {
      _settle(c, VoiceApprovalDecision.deny, VoiceApprovalReason.closed);
    }
  }

  /// The agent began or stopped making sound.
  void agentSpeaking(bool speaking) {
    if (_speaking && !speaking) _quietAt = _now();
    _speaking = speaking;
  }

  /// Somebody began to speak at [at] (`now`'s clock; when the speech BEGAN, not when noticed).
  void utteranceStarted({required String id, required VoiceSource source, required num at}) {
    _live[id] = (source: source, at: at);
    if (source == VoiceSource.owner) _current?.version++;
  }

  /// What they said ('' for nothing); [incomplete]: words of it may be missing. True: it was the
  /// answer's, not the conversation's.
  bool utteranceEnded(String id, String text, {bool incomplete = false}) {
    final utterance = _live.remove(id);
    final c = _current;
    if (utterance == null || c == null || _options.read == null) return false;
    if (utterance.source != VoiceSource.owner) return false;
    c.version++;
    final startedAt = c.startedAt;
    // Begun before the question was: it answers something else.
    final mine = startedAt != null && utterance.at >= startedAt;
    final reply = text.trim();
    final counts =
        mine &&
        !_speaking &&
        utterance.at >= math.max(c.askedAt ?? double.infinity, _quietAt) + _echoGuardMs;
    // The agent's own question, come back through the microphone, answers nothing: not even "no".
    // (What begins once the echo guard is over is the person's, whatever it repeats.)
    final echo = !counts && _isEcho(reply, c.question);
    // Also when nothing is left of it: a lost "no" must not leave the "yes" before it standing.
    if (incomplete && (counts || (mine && c.said.isNotEmpty))) c.incomplete = true;
    if (counts && reply.isNotEmpty) {
      c.said.add(reply);
    } else if (mine && reply.isNotEmpty && !echo) {
      unawaited(_read(c, reply, counts: false));
    }
    // Read as a whole, and again after a noise: "yes" is not lost by a cough.
    if (c.said.isNotEmpty) unawaited(_read(c, c.said.join(' '), counts: true));
    return mine;
  }

  void _changed() => _onChange?.call(pending);

  bool _decideById(String id, VoiceApprovalDecision decision, VoiceApprovalReason reason) {
    final c = _current;
    if (c != null && c.request.id == id) {
      _settle(c, decision, reason);
      return true;
    }
    final at = _queue.indexWhere((q) => q.$1.id == id);
    if (at < 0) return false;
    final (request, result) = _queue.removeAt(at);
    _decide(request, result, decision, reason);
    return true;
  }

  void _settle(
    _Current c,
    VoiceApprovalDecision decision,
    VoiceApprovalReason reason, [
    String? reply,
  ]) {
    if (_current != c) return;
    _current = null;
    c.clearTimer?.call();
    c.controller.abort();
    _decide(c.request, c.result, decision, reason, reply);
    // A listener of the abort or the result may have asked for the next one already.
    if (_current == null && !_next()) _changed();
  }

  void _decide(
    VoiceApprovalRequest request,
    Completer<VoiceApprovalResult> result,
    VoiceApprovalDecision decision,
    VoiceApprovalReason reason, [
    String? reply,
  ]) {
    final whole = VoiceApprovalResult(
      id: request.id,
      decision: decision,
      reason: reason,
      reply: reply,
    );
    _onResult?.call(whole);
    result.complete(whole);
  }

  bool _next() {
    if (_queue.isEmpty) return false;
    final (request, result) = _queue.removeAt(0);
    _ask(_current = _Current(request, result));
    return true;
  }

  void _ask(_Current c) {
    c.attempt++;
    c.askedAt = null;
    c.again = false;
    c.deadline = double.infinity;
    c.said = [];
    c.incomplete = false;
    c.version++;
    if (_options.strict == VoiceApprovalStrictness.code) {
      final last = c.code;
      final create = _options.createCode;
      do {
        c.code = (create ?? _randomCode)();
      } while (create == null && c.code == last);
    }
    try {
      c.question = c.request.question(attempt: c.attempt, code: c.code);
    } catch (_) {
      c.question = '';
    }
    final code = c.code;
    // A question that cannot be answered as asked is not asked.
    if (c.question.trim().isEmpty || (code != null && !c.question.contains(code))) {
      return _settle(c, VoiceApprovalDecision.deny, VoiceApprovalReason.notSpoken);
    }
    c.clearTimer?.call();
    c.clearTimer = _setTimer(
      () => _settle(c, VoiceApprovalDecision.deny, VoiceApprovalReason.notSpoken),
      _askCapMs,
    );
    _changed();
    unawaited(_asking(c, c.attempt));
  }

  Future<void> _asking(_Current c, int attempt) async {
    bool completed;
    try {
      completed = await _say(
        c.question,
        signal: c.controller.signal,
        onStart: () => c.startedAt ??= _now(),
      );
    } catch (_) {
      completed = false;
    }
    if (_current != c || c.attempt != attempt) return;
    if (!completed) return _settle(c, VoiceApprovalDecision.deny, VoiceApprovalReason.notSpoken);
    if (c.again) return _ask(c);
    final askedAt = c.askedAt = _now();
    c.deadline = askedAt + _options.timeoutMs;
    c.clearTimer?.call();
    c.clearTimer = _setTimer(
      () => _settle(c, VoiceApprovalDecision.deny, VoiceApprovalReason.timeout),
      _options.timeoutMs,
    );
    _changed();
  }

  /// An utterance of the owner is under way, or its words are still being recognized.
  bool get _ownerIsSpeaking => _live.values.any((u) => u.source == VoiceSource.owner);

  /// Read a reply. [counts]: it may allow; else only a refusal is taken from it.
  Future<void> _read(_Current c, String reply, {required bool counts}) async {
    final version = c.version;
    final attempt = c.attempt;
    VoiceApprovalVerdict verdict;
    try {
      verdict = await _options.read!(
        question: c.question,
        reply: reply,
        signal: c.controller.signal,
      );
    } catch (_) {
      verdict = VoiceApprovalVerdict.unclear;
    }
    // Settled meanwhile (a button, the time, the host): the answer comes too late.
    if (_current != c) return;
    if (_now() >= c.deadline) {
      return _settle(c, VoiceApprovalDecision.deny, VoiceApprovalReason.timeout);
    }
    if (verdict == VoiceApprovalVerdict.deny) {
      return _settle(c, VoiceApprovalDecision.deny, VoiceApprovalReason.spoken, reply);
    }
    // Said to somebody else: read no more. Words that came after them are read by themselves.
    if (verdict == VoiceApprovalVerdict.none) {
      final said = c.said.join(' ');
      if (counts && c.attempt == attempt && said.startsWith(reply)) {
        final rest = said.substring(reply.length).trim();
        c.said
          ..clear()
          ..addAll([if (rest.isNotEmpty) rest]);
      }
      return;
    }
    // The owner is saying something else, or has since, or was asked again: that decides.
    if (c.version != version || c.attempt != attempt || _ownerIsSpeaking) return;
    final allow = verdict == VoiceApprovalVerdict.allow;
    if (!counts) {
      // "Yes" over the end of the question: it never counts, but the person thinks they have
      // answered - asked again, once.
      if (allow && !c.earlyAsked && c.attempt < _maxAsks) {
        c.earlyAsked = true;
        // A question still being said is said to its end first.
        if (c.askedAt == null) {
          c.again = true;
        } else {
          _ask(c);
        }
      }
      return;
    }
    if (allow && _options.strict == VoiceApprovalStrictness.buttonOnly) return;
    // "Send it" may have been "don't send it": asked again.
    if (allow &&
        !c.incomplete &&
        (_options.strict != VoiceApprovalStrictness.code || saysCode(reply, c.code!))) {
      return _settle(c, VoiceApprovalDecision.allow, VoiceApprovalReason.spoken, reply);
    }
    if (c.attempt >= _maxAsks) {
      return _settle(c, VoiceApprovalDecision.deny, VoiceApprovalReason.unclear, reply);
    }
    _ask(c);
  }
}
