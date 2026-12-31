// What a voice conversation says of its background tasks, and what the transcript keeps of them: a
// port of agent-web-ui's `voice/task-words.ts`. A task's own answer may say "sent" beside a call
// that failed: its state and what did not work come first, its answer last and as its own words.
// (The phrases are fields of `VoiceChatWords`.)

/// A background task that is over, as the voice tells of it.
class VoiceTaskNews {
  const VoiceTaskNews({
    required this.title,
    required this.state,
    this.answer = '',
    this.trouble = false,
  });
  final String title;

  /// How it ended. [VoiceTaskEnd.unfinished]: not all of what was asked was done.
  final VoiceTaskEnd state;
  bool get failed => state == VoiceTaskEnd.failed;

  /// The beginning of its answer, in plain words; '' when it has none, failed, was stopped or had
  /// trouble. For a host's own words: the default ones leave the answer on the screen.
  final String answer;

  /// Not everything in it worked, though it finished.
  final bool trouble;
}

/// How a background task ended.
enum VoiceTaskEnd {
  done,
  failed,
  stopped,

  /// It ended, and not all of what was asked was done: a part only, or it needs the person.
  unfinished,
}

String _quoted(Iterable<String> titles) => titles.map((t) => '"$t"').join(', ');

/// The app's own words, for when no model can tell it: the state, and not the answer (that is on
/// the screen).
String defaultTasksOver(List<VoiceTaskNews> tasks) {
  String sentence(VoiceTaskNews task) {
    final how = task.state == VoiceTaskEnd.unfinished
        ? 'not done, or not all of it'
        : task.trouble
        ? 'stopped, and not everything in it worked or is known'
        : 'stopped';
    return 'Background task "${task.title}": $how.';
  }

  if (tasks case [final VoiceTaskNews task]) {
    if (task.failed) return 'The task "${task.title}" failed. The details are in the chat.';
    if (task.state != VoiceTaskEnd.done) return sentence(task);
    return task.trouble
        ? 'The task "${task.title}" has finished, but not everything in it worked. The details are in the chat.'
        : 'The task "${task.title}" is finished.';
  }
  List<String> of(String end, bool Function(VoiceTaskNews t) which) {
    final titles = [
      for (final t in tasks)
        if (which(t)) t.title,
    ];
    return titles.isEmpty ? const [] : ['$end: ${_quoted(titles)}.'];
  }

  return [
    ...of('Finished', (t) => t.state == VoiceTaskEnd.done && !t.trouble),
    ...of('Finished, but not everything worked', (t) => t.state == VoiceTaskEnd.done && t.trouble),
    ...tasks.where((t) => t.state == VoiceTaskEnd.unfinished).map(sentence),
    ...of('Failed', (t) => t.failed),
    ...tasks.where((t) => t.state == VoiceTaskEnd.stopped).map(sentence),
  ].join(' ');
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
    VoiceTaskEnd.unfinished => 'not done, or not all of it',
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
