// What of the person's OWN words a background task may be given: a port of agent-web-ui's
// `voice/own-words.ts`. A SECURITY BOUNDARY: a voice model mishears, invents, and reads texts of
// others, so its account of what the person wants is never an order. A task's order is what the
// person said; the model's text only picks which part of it is that task's, and claims that part:
// one part is never given twice. Of that text nothing but words the person said goes on - an
// address, a link, a number or a name that a page wrote cannot. No words, no task.

import 'dart:math' as math;

import 'package:unorm_dart/unorm_dart.dart' show nfkd;

/// What [OwnWords.take] answers.
sealed class WordsForTask {
  const WordsForTask();
}

class TakenWords extends WordsForTask {
  const TakenWords({
    required this.text,
    this.before,
    this.pointer,
    required this.part,
    required this.others,
    required this.given,
    required this.back,
  });

  /// The order: the person's words, all of what they said at once.
  final String text;

  /// Heard just before, and nothing shows that it was said to the agent: no order.
  final String? before;

  /// Which part of [text] is this task's: words of [text], picked by the model; null when all of it
  /// is.
  final String? pointer;

  /// In the person's own words, what was asked of this task.
  final String part;

  /// The parts of the other tasks that got these words, picked in the same way.
  final List<String> Function() others;

  /// The task has them. Until then they are held for it: nothing else gets them.
  final void Function(String id) given;

  /// It did not start: they are free again.
  final void Function() back;
}

enum WordsRefusal {
  /// Nothing new was said.
  none,

  /// A task has that part.
  given,

  /// The model's text has nothing of what they said.
  unlike,
}

class RefusedWords extends WordsForTask {
  const RefusedWords(this.refused, [this.told]);
  final WordsRefusal refused;

  /// The model was told so: the next such text gets all that is left of these words.
  final void Function()? told;
}

class _Claim {
  _Claim(this.words, {this.task = '', this.start = true, this.pointer = ''});

  /// Which words of the group.
  final Set<int> words;

  /// '' while it is not known.
  String task;

  /// By a new task, or by a correction of one that goes.
  final bool start;
  final String pointer;
}

class _Said {
  _Said(this.text);
  String text;

  /// Where each utterance in it begins.
  final starts = [0];
  var closed = false;
  var used = false;

  /// They answered a question.
  var answer = false;

  /// The model was told once to use the words that were said.
  var told = false;
  final claims = <_Claim>[];
}

/// [telling]: not a little word that any sentence has ("the", "to"). [unspaced]: a character of a
/// language written without spaces, which alone tells nothing.
typedef VoiceWord = ({String word, int from, int to, bool telling, bool unspaced});

/// Of the languages that write short words small; one it lacks makes a repeated part look new.
final _little =
    ('a an the to of in on at by for and or but not no is are was be am i me my we us our you he him '
            'she her it its do did has had can may if as so up out off via too '
            'и а но в во на по к ко с со у о об от до из за не ни да то это я мы ты вы он она оно мне мой моя '
            'мою его ее их им ей нам вас вам нас бы же ли как что для при про под над без вот еще та те тот эту '
            'і й є з зі із та це ти ви він що як від або ще '
            'der die das den dem des ein und zu zum zur von vom mit für bei ist es ich du er sie wir ihr mir '
            'dir im am auf aus '
            'el la los las un una y e o u de del al en con por su sus mi tu te se lo le que si '
            'les une du et ou à au aux par sur mon ma mes ta tes sa ses je il ne pas qui '
            'gli di da dal nel ad ed per ti ci che non è é os um uma do dos das em no na com não '
            'w ze od po się ve bir bu ile')
        .split(' ')
        .toSet();

const _pointerChars = 300;

final _run = RegExp(r'[\p{L}\p{M}\p{N}]+', unicode: true);

/// Languages written without spaces: a run of letters is not one word. Where one ends no part of
/// Dart knows, so each character is one, and only two side by side show that something was said.
final _unspaced = RegExp(
  r'[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmr}\p{sc=Mymr}]',
  unicode: true,
);
final _character = RegExp(r'[\p{L}\p{N}]\p{M}*|\p{M}+', unicode: true);
final _mark = RegExp(r'\p{M}', unicode: true);
final _digit = RegExp(r'\p{N}', unicode: true);
final _smallWord = RegExp(r'^\p{Lu}?\p{Ll}*$', unicode: true);
final _blanks = RegExp(r'[\p{C}\p{Z}\s]+', unicode: true);

List<VoiceWord> wordsOf(String text) {
  VoiceWord word(String said, int from, {bool unspaced = false}) => (
    // Accents and "ё" are written or not, as the recognition likes. (The Greek sigma at a word's
    // end is written as the other one: it has no small form of its own in Dart.)
    word: nfkd(said).replaceAll(_mark, '').toLowerCase().replaceAll('ς', 'σ'),
    from: from,
    to: from + said.length,
    telling: !(_smallWord.hasMatch(said) && _little.contains(said.toLowerCase())),
    unspaced: unspaced,
  );
  final words = [
    for (final m in _run.allMatches(text))
      if (_unspaced.hasMatch(m[0]!))
        for (final c in _character.allMatches(m[0]!)) word(c[0]!, m.start + c.start, unspaced: true)
      else
        word(m[0]!, m.start),
  ];
  // "Do it": then they are all there is.
  if (words.any((w) => w.telling)) return words;
  return [
    for (final w in words)
      (word: w.word, from: w.from, to: w.to, telling: true, unspaced: w.unspaced),
  ];
}

/// The same word, in another form too: "отправь", "отправить"; "report", "reports".
bool isSameWord(String a, String b) {
  if (a == b) return true;
  // 1500 is not 15000.
  if (_digit.hasMatch(a + b)) return false;
  final (short, long) = a.length < b.length ? (a, b) : (b, a);
  var same = 0;
  while (same < short.length && short[same] == long[same]) {
    same++;
  }
  if (same == short.length) return same > 3 && long.length - same < 4;
  return same > 3 && same >= short.length * 0.7;
}

/// One line, cut.
String _noteOf(String text) {
  final line = text.replaceAll(_blanks, ' ').trim();
  if (line.length <= _pointerChars) return line;
  final runes = line.substring(0, _pointerChars).runes.toList();
  return '${String.fromCharCodes(runes.take(runes.length - 1))}…';
}

/// Where in [words] the one at [k] of [wanted] was said: that very word, else another form of it.
List<int> _placesOf(List<VoiceWord> words, List<VoiceWord> wanted, int k) {
  final (:word, :unspaced, from: _, to: _, telling: _) = wanted[k];
  if (unspaced) {
    bool besides(int i, int by) {
      if (i + by < 0 || i + by >= words.length || k + by < 0 || k + by >= wanted.length) {
        return false;
      }
      return words[i + by].word == wanted[k + by].word;
    }

    return [
      for (var i = 0; i < words.length; i++)
        if (words[i].word == word && (besides(i, -1) || besides(i, 1))) i,
    ];
  }
  List<int> where(bool Function(VoiceWord w) same) => [
    for (final (i, w) in words.indexed)
      if (same(w)) i,
  ];
  final exact = where((w) => w.word == word);
  return exact.isNotEmpty ? exact : where((w) => isSameWord(w.word, word));
}

/// Where in [words] the pointer is said word for word, each time it is.
List<List<int>> _quotes(List<VoiceWord> words, List<VoiceWord> pointer) => [
  if (pointer.isNotEmpty)
    for (var i = 0; i + pointer.length <= words.length; i++)
      if (pointer.indexed.every((p) => words[i + p.$1].word == p.$2.word))
        [for (var k = 0; k < pointer.length; k++) i + k],
];

/// The person's words (`createOwnWords`). [judged]: all that comes here was said to the agent. Else
/// only what the model points at, or what calls the agent ([isCalled]), or the newest utterance, is
/// an order.
class OwnWords {
  OwnWords({this.judged = false, this.isCalled});
  final bool judged;
  final bool Function(String text)? isCalled;

  var _said = <_Said>[];
  var _groups = 0;
  var _heard = 0;
  _Said? get _last => _said.lastOrNull;

  bool _isLeft(_Said s) =>
      s.claims.isEmpty ||
      wordsOf(
        s.text,
      ).indexed.any((w) => w.$2.telling && !s.claims.any((c) => c.words.contains(w.$1)));

  /// [mine]: places in [words]; [picked]: the same in the order of the model's text; [at]: where a
  /// quote begins.
  TakenWords _claim(
    _Said s,
    List<VoiceWord> words,
    List<int> mine,
    int? at,
    List<int> picked,
    String? task,
  ) {
    var begins = 0;
    if (!judged) {
      int? named;
      for (final (i, from) in s.starts.indexed) {
        final to = i + 1 < s.starts.length ? s.starts[i + 1] : s.text.length;
        if (isCalled?.call(s.text.substring(from, to)) ?? false) named = from;
      }
      final quoted = at == null ? null : s.starts.lastWhere((from) => from <= words[at].from);
      begins = named != null && quoted != null
          ? math.min(named, quoted)
          : quoted ?? named ?? s.starts.last;
    }
    final text = s.text.substring(begins).trim();
    final before = s.text.substring(0, begins).trim();
    // Only words of the person's, as they said them: nothing the model wrote itself.
    final quote = picked.isNotEmpty && picked.indexed.every((p) => p.$2 == picked.first + p.$1);
    String note;
    if (quote) {
      final to = words[picked.last].to;
      note = s.text.substring(math.min(to, math.max(begins, words[picked.first].from)), to);
    } else {
      // (Characters of a script without spaces that were written together stay together: here
      // each of them is a word of its own.)
      final out = StringBuffer();
      int? end;
      for (final i in picked) {
        final (:from, :to, :unspaced, word: _, telling: _) = words[i];
        if (from < begins) continue;
        if (end != null && !(unspaced && from == end)) out.write(' ');
        out.write(s.text.substring(from, to));
        end = to;
      }
      note = out.toString();
    }
    note = _noteOf(note);
    final mark = _Claim(mine.toSet(), task: task ?? '', start: task == null, pointer: note);
    s.claims.add(mark);
    final all = words.indexed.every((w) => w.$2.from < begins || mark.words.contains(w.$1));
    final pointer = all ? '' : note;
    return TakenWords(
      text: text,
      before: before.isEmpty ? null : before,
      pointer: pointer.isEmpty ? null : pointer,
      part: pointer.isEmpty ? text : pointer,
      others: () => [
        for (final c in s.claims)
          if (c.pointer.isNotEmpty &&
              (task == null || c.task != task) &&
              // (One correction may be for several tasks.)
              c.words.any((i) => !mark.words.contains(i)))
            c.pointer,
      ],
      given: (id) => mark.task = id,
      back: () => s.claims.remove(mark),
    );
  }

  /// How many times so far [heard] was told of words: whether something was said since a moment.
  int get heardCount => _heard;

  /// The owner said something.
  void heard(String text) {
    _heard += 1;
    final s = _last;
    // What is not known to be said to the agent does not join words that a task has.
    if (s == null || s.closed || (!judged && s.claims.isNotEmpty)) {
      s?.closed = true;
      _groups += 1;
      _said.add(_Said(text));
    } else {
      s.starts.add(s.text.length + 1);
      s.text += ' $text';
      s.used = false;
    }
  }

  /// Words from here on are apart from those before, whose call may still be on its way. How many
  /// such groups there were.
  int mark() {
    _last?.closed = true;
    return _groups;
  }

  /// The words before the last mark are gone: their call did not come.
  void forget() => _said = [
    for (final s in _said)
      if (!s.closed) s,
  ];

  /// The latest words are gone.
  void latestGone() {
    if (_said.isNotEmpty) _said.removeLast();
  }

  /// Tasks were stopped on the latest words: what names one of them is no request any more.
  void stopped(List<String> titles) {
    final s = _last;
    if (s == null) return;
    final words = wordsOf(s.text);
    final mine = {
      for (final title in titles.map(wordsOf))
        for (final (k, w) in title.indexed)
          if (w.telling)
            if (w.unspaced)
              ..._placesOf(words, title, k)
            else
              for (final (i, said) in words.indexed)
                if (isSameWord(said.word, w.word)) i,
    };
    if (mine.isNotEmpty) s.claims.add(_Claim(mine));
  }

  /// The words no task has any of were not said to the agent.
  void overheard() => _said = [
    for (final s in _said)
      if (s.claims.isNotEmpty) s,
  ];

  /// The words for a new task or, with [task], for one that goes.
  WordsForTask take(Object? pointer, [String? task]) {
    final wanted = wordsOf(pointer is String ? _noteOf(pointer) : '');
    // A task that goes may be told what another one was, but not what another one does.
    bool taken(_Said s, int i) =>
        s.claims.any((c) => c.words.contains(i) && (task == null || c.start || c.task == task));
    var given = false;
    for (final s in _said.reversed.toList()) {
      final words = wordsOf(s.text);
      for (final quote in _quotes(words, wanted)) {
        if (quote.any((i) => words[i].telling && !taken(s, i))) {
          return _claim(s, words, quote, quote.first, quote, task);
        }
        given = given || quote.any((i) => words[i].telling);
      }
    }
    if (given) return const RefusedWords(WordsRefusal.given);
    final s = _last;
    final words = wordsOf(s?.text ?? '');
    if (s == null || words.isEmpty) return const RefusedWords(WordsRefusal.none);
    bool free(int i) => words[i].telling && !taken(s, i);
    final like = [for (var k = 0; k < wanted.length; k++) _placesOf(words, wanted, k)];
    final mine = {for (final places in like) ...places}.toList();
    if (mine.any(free)) {
      final picked = [
        for (final places in like)
          if (places.isNotEmpty) places.first,
      ];
      return _claim(s, words, mine, null, picked, task);
    }
    final left = [
      for (var i = 0; i < words.length; i++)
        if (!taken(s, i)) i,
    ];
    if (mine.any((i) => words[i].telling) || !left.any(free)) {
      return const RefusedWords(WordsRefusal.given);
    }
    // Nothing in it tells which part it is. Told so once, the model gets what is left of them, and
    // the note is the app's: all of that.
    if (!s.told) return RefusedWords(WordsRefusal.unlike, () => s.told = true);
    return _claim(s, words, left, null, left, task);
  }

  /// All of the latest words, once, if they came after that [mark]: an answer to a question.
  ({String text, void Function() given})? answer(int mark) {
    final s = _last;
    if (s == null || _groups <= mark || s.claims.isNotEmpty) return null;
    return (
      text: s.text,
      given: () {
        s.answer = true;
        s.claims.add(_Claim({for (var i = 0; i < wordsOf(s.text).length; i++) i}));
      },
    );
  }

  /// What the latest words are, or '': an answer to a question is none ("stop" may be an option).
  String get latest {
    final s = _last;
    return s == null || s.answer ? '' : s.text;
  }

  /// The latest words asked for something that is not a stop.
  void used() => _last?.used = true;

  /// The person has spoken since a call last used their words, and not all of it is a task's.
  bool get fresh {
    final s = _last;
    return s != null && !s.used && _isLeft(s);
  }

  /// Some of what they said is no task's.
  bool get left => _said.any(_isLeft);
}
