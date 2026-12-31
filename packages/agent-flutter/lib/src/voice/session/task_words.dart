// What a voice conversation says of its background tasks, and what the transcript keeps of them: a
// port of agent-web-ui's `voice/task-words.ts`. A task's own answer may say "sent" beside a call
// that failed: its state and what did not work come first, its answer last and as its own words.
// (The phrases are fields of `VoiceChatWords`.)

/// A background task that is over, as the voice tells of it.
class VoiceTaskNews {
  const VoiceTaskNews({
    required this.title,
    required this.failed,
    this.answer = '',
    this.trouble = false,
  });
  final String title;

  /// It failed; else it finished.
  final bool failed;

  /// The beginning of its answer, in plain words; '' when it has none, failed or had trouble.
  final String answer;

  /// Not everything in it worked, though it finished.
  final bool trouble;
}

/// How a background task ended.
enum VoiceTaskEnd { done, failed, stopped }

String _quoted(Iterable<String> titles) => titles.map((t) => '"$t"').join(', ');

String defaultTasksOver(List<VoiceTaskNews> tasks) {
  if (tasks case [final VoiceTaskNews task]) {
    if (task.failed) return 'The task "${task.title}" failed. The details are in the chat.';
    final how = task.trouble ? 'has finished, but not everything in it worked' : 'is finished';
    final more = task.trouble
        ? ' The details are in the chat.'
        : task.answer.isEmpty
        ? ''
        : ' It answers: ${task.answer}';
    return 'The task "${task.title}" $how.$more';
  }
  String? of(String end, bool Function(VoiceTaskNews t) which) {
    final titles = [
      for (final t in tasks)
        if (which(t)) t.title,
    ];
    return titles.isEmpty ? null : '$end: ${_quoted(titles)}.';
  }

  return [
    of('Finished', (t) => !t.failed && !t.trouble),
    of('Finished, but not everything worked', (t) => !t.failed && t.trouble),
    of('Failed', (t) => t.failed),
  ].nonNulls.join(' ');
}

String defaultTasksOnScreen(List<String> titles) =>
    'Please answer on the screen, for: ${_quoted(titles)}.';
String defaultActionOfTask(String action, String title) => '$action, for the task "$title"';
String defaultQuestionOfTask(String question, String title) => 'The task "$title" asks: $question';

String defaultTaskMessage({
  required String title,
  required VoiceTaskEnd end,
  required String text,
  required bool trouble,
}) {
  final how = switch (end) {
    VoiceTaskEnd.done => trouble ? 'finished, but not everything in it worked' : 'finished',
    VoiceTaskEnd.failed => 'failed',
    VoiceTaskEnd.stopped =>
      trouble ? 'stopped, and not everything in it worked or is known' : 'stopped',
  };
  final own = end == VoiceTaskEnd.failed
      ? ''
      : "The task's own words${trouble ? ', which may leave that out' : ''}:\n\n";
  return 'Background task "$title": $how.${text.isEmpty ? '' : '\n\n$own$text'}';
}

String defaultOnIt(List<String> asked) => "I'm on it: ${_quoted(asked)}.";
String defaultGaveUp({required bool kept}) => kept
    ? 'That took me too long. I have kept what you asked for: say "go on" to try again, or "never mind".'
    : 'That took me too long. If you asked for more, say it again.';
String defaultStartedOnly(List<String> titles) =>
    'I have started: ${_quoted(titles)}. Then something went wrong with my answer; if you asked for more, say it again.';
String defaultTasksGoOn(List<String> titles) =>
    'Still working in the background: ${_quoted(titles)}. A change that needs your approval waits for it on the screen.';
