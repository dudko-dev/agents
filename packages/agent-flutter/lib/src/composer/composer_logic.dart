// The pure helpers behind the composer: a port of agent-web-ui's `composer.ts` (slash commands,
// what Enter means while the agent works or starts, attachments and their bounds, the long-text
// rule, the menus' keys), the same names and answers. No Flutter: `test/composer_logic_test.dart`
// runs every function on the cases `tool/gen_composer_fixtures.mjs` made with the TypeScript.

import 'dart:typed_data';

import 'package:characters/characters.dart';

import '../state/json.dart';

/// A command offered when the input starts with "/" (`SlashCommand`).
class SlashCommand {
  const SlashCommand({
    required this.name,
    required this.description,
    this.kind = 'action',
    this.args = 'optional',
    this.accepts,
    this.argsHint,
    this.examples = const [],
    this.run,
    this.transform,
    this.group,
    this.startsRun = false,
    this.opensView = false,
  });

  /// Typed after the slash, e.g. "compact" for "/compact".
  final String name;
  final String description;

  /// 'action' runs at once on Enter (e.g. /compact); 'prefix' stays in the input and rewrites the
  /// goal on submit (e.g. `/chess-coach <goal>`).
  final String kind;

  /// For 'action' commands: 'optional' (the default) runs at once with whatever follows the
  /// name; 'required' (e.g. `/orchestrate <task>`) asks for the text first.
  final String args;

  /// For 'action' commands: whether the text after the name is one it can take. Text it refuses is
  /// not run: the box stays and the notice says what to type ([argsHint], else [description]).
  final bool Function(String args)? accepts;

  /// What to write after the name, in the host's words: said when the command is picked and when
  /// Enter finds nothing after the name.
  final String? argsHint;

  /// Texts the person can take with one tap where the command asks for its text.
  final List<String> examples;

  /// For 'action' commands: what to do (receives the text after the name).
  final Future<void> Function(String args)? run;

  /// For 'prefix' commands: the goal to send, built from the text after the name.
  final String Function(String args)? transform;

  /// Grouping label in the palette ("Commands", "Skills", …).
  final String? group;

  /// For 'action' commands: [run] sends a message to the agent. It is refused where a message is
  /// ([AgentController.runRefusal]), and the text stays in the box.
  final bool startsRun;

  /// For 'action' commands: [run] opens a view and sends nothing. Enter runs it at once, inside
  /// the keystroke, also while the agent works (the built-in "/voice").
  final bool opensView;
}

final _slash = RegExp(r'^\/([\w-]*)(?:\s+([\s\S]*))?$');

/// "/name rest of text" → (name, args); null unless the text starts with "/".
({String name, String args})? parseSlash(String text) {
  final m = _slash.firstMatch(text.trimLeft());
  if (m == null) return null;
  return (name: m[1]!.toLowerCase(), args: (m[2] ?? '').trim());
}

/// What pressing Enter does while the agent is working: 'idle' | 'steer' | 'attachments' |
/// 'ignore' (`steerIntent`).
String steerIntent({
  required String raw,
  required bool busy,
  required bool steering,
  required bool hasAttachments,
}) {
  if (!busy) return 'idle';
  if (!steering) return 'ignore';
  if (raw.isEmpty && !hasAttachments) return 'ignore';
  if (parseSlash(raw) != null) return 'ignore';
  return hasAttachments ? 'attachments' : 'steer';
}

/// What a send means when the agent is not working: 'send' | 'wait' | 'refuse' | 'ignore'
/// (`notReadyIntent`).
String notReadyIntent({
  required String status,
  required bool ready,
  required bool disabled,
  required bool hasContent,
}) {
  if (!hasContent) return 'ignore';
  if (disabled) return 'refuse';
  if (ready) return 'send';
  if (status == 'initializing') return 'wait';
  return 'refuse';
}

/// Why a send is refused now: 'disabled' | 'failed' | 'unavailable' (`notReadyReason`).
String notReadyReason({required String status, required bool disabled}) =>
    disabled ? 'disabled' : (status == 'error' ? 'failed' : 'unavailable');

/// Where a remembered send stands now: 'wait' | 'send' | 'failed' | 'stop' (`waitingSendStep`).
String waitingSendStep({required String status, required bool ready, required bool disabled}) {
  if (disabled) return 'stop';
  if (ready) return 'send';
  if (status == 'initializing' || status == 'running') return 'wait';
  if (status == 'error') return 'failed';
  return 'stop';
}

/// Whether a command takes the text after its name.
bool commandNeedsText({String? kind, String? args}) => kind == 'prefix' || args == 'required';

/// What picking a command from the "/" menu does: 'prefill' | 'run'.
String commandPickAction({String? kind, String? args}) =>
    commandNeedsText(kind: kind, args: args) ? 'prefill' : 'run';

/// What Enter on "/name text" does: 'run' | 'send' | 'needs-text' | 'unknown'
/// (`commandSubmitIntent`; [hasCommand] false = no such command).
String commandSubmitIntent({
  required bool hasCommand,
  String? kind,
  String? argsRule,
  required String args,
  required bool hasAttachments,
  bool Function(String args)? accepts,
}) {
  if (!hasCommand) return 'unknown';
  if (kind == 'prefix') return args.isNotEmpty || hasAttachments ? 'send' : 'needs-text';
  if (argsRule == 'required' && args.isEmpty) return 'needs-text';
  return accepts != null && !accepts(args) ? 'needs-text' : 'run';
}

/// The words of the notice for a command that needs text: the label, then the host's hint.
String commandNeedsTextNotice({
  required String name,
  required String description,
  String? argsHint,
  required String Function(String name) commandNeedsTextLabel,
}) {
  final hint = (argsHint ?? description).trim();
  final said = commandNeedsTextLabel(name);
  return hint.isNotEmpty ? '$said $hint' : said;
}

/// The longest title an example's button shows.
const commandExampleTitleMax = 80;

/// What an example's button is named by: its first line, without a closing colon, cut.
String commandExampleTitle(String example) {
  final first = example
      .trim()
      .split(RegExp(r'\r?\n'))
      .first
      .trim()
      .replaceFirst(RegExp(r'[:：]\s*$'), '');
  return first.length > commandExampleTitleMax
      ? '${first.substring(0, commandExampleTitleMax - 1).trimRight()}…'
      : first;
}

/// What the box holds once an example is taken.
String commandWithExample(String name, String example) => '/$name ${example.trim()}';

/// Commands matching what was typed after "/" - name prefix first, then substring.
List<T> filterCommands<T>(
  List<T> commands,
  String query, {
  required String Function(T c) name,
  required String Function(T c) description,
}) {
  final q = query.toLowerCase();
  if (q.isEmpty) return commands;
  final starts = commands.where((c) => name(c).toLowerCase().startsWith(q)).toList();
  final contains = commands
      .where(
        (c) =>
            !starts.contains(c) &&
            (name(c).toLowerCase().contains(q) || description(c).toLowerCase().contains(q)),
      )
      .toList();
  return [...starts, ...contains];
}

/// A file kept with a converted attachment when the message is sent (the React app's
/// `keepSentAttachments`): a PDF's original, a long document's whole text. [name] is a file name
/// under `/attachments/`; [content] a String (text) or a `Uint8List`. Where the attachment's text
/// names `/attachments/<name>` and that path is taken, the text is made to name the free path the
/// companion went to.
typedef AttachmentCompanion = ({String name, Object content, String mediaType});

/// Something attached to the next message (`ComposerAttachment`):
/// - `text` - its content is inlined into the goal (works with every model);
/// - `image` / `pdf` / `file` - sent to the model as a file part (a model that takes that kind).
class ComposerAttachment {
  ComposerAttachment({
    String? id,
    required this.name,
    required this.mediaType,
    String? kind,
    int? size,
    this.text,
    this.data,
    this.path,
    this.note,
    this.converted = false,
    this.companions = const [],
  }) : kind = kind ?? attachmentKindOf(mediaType, name),
       size = size ?? data?.length ?? (text != null ? _utf8Length(text) : null),
       id = id ?? '$name-${_ids++}';

  static int _ids = 0;
  final String id;
  final String name;

  /// 'text' | 'image' | 'pdf' | 'file'.
  final String kind;
  final String mediaType;

  /// Its size in bytes (`bytes`).
  final int? size;

  /// Text content (kind 'text'). Changed only where a companion went to another path than the
  /// one it names (`saveAttachments`).
  String? text;

  /// The bytes (kinds image / pdf / file).
  final Uint8List? data;

  /// Where it was saved in the workspace, if it was.
  String? path;

  /// "converted from report.pdf" and the like.
  final String? note;

  /// A text the host made (`convertFile`): it goes to the model as it is, never cut.
  final bool converted;

  /// Files the host keeps with it when the message is SENT (`ConvertedFile.companions`): written
  /// into the workspace right after it, all or nothing with the message's attachments.
  final List<AttachmentCompanion> companions;

  /// What a message's chip keeps (the transcript's attachment).
  Json toJson() => {'name': name, 'mediaType': mediaType, 'size': ?size, 'path': ?path};
}

int _utf8Length(String s) {
  var n = 0;
  for (final r in s.runes) {
    n += r < 0x80 ? 1 : (r < 0x800 ? 2 : (r < 0x10000 ? 3 : 4));
  }
  return n;
}

final _textMediaType = RegExp(r'json|xml|yaml|javascript|typescript|csv|markdown|x-sh|sql|toml');
final _textName = RegExp(
  r'\.(txt|md|markdown|json|csv|tsv|ya?ml|xml|html?|css|m?[jt]sx?|py|sh|log|sql|toml|ini|env)$',
  caseSensitive: false,
);
final _pdfName = RegExp(r'\.pdf$', caseSensitive: false);

/// The kind of an attachment from its media type and name.
String attachmentKindOf(String mediaType, String name) {
  if (mediaType.startsWith('image/')) return 'image';
  if (mediaType == 'application/pdf' || _pdfName.hasMatch(name)) return 'pdf';
  if (mediaType.startsWith('text/') ||
      _textMediaType.hasMatch(mediaType) ||
      _textName.hasMatch(name)) {
    return 'text';
  }
  return 'file';
}

/// The beginning of a long text (`TextExcerpt`).
class TextExcerpt {
  const TextExcerpt({
    required this.text,
    required this.lastLine,
    required this.lineWhole,
    required this.totalLines,
  });
  final String text;
  final int lastLine;
  final bool lineWhole;
  final int totalLines;
  Json toJson() => {
    'text': text,
    'lastLine': lastLine,
    'lineWhole': lineWhole,
    'totalLines': totalLines,
  };
}

/// A text's lines as the core's `fs_read` counts them.
int lineCountOf(String text) {
  final lines = text.split('\n');
  return lines.length > 1 && lines.last.isEmpty ? lines.length - 1 : lines.length;
}

/// At most [maxChars] characters from the start of [text], at a line's end when one is in the
/// second half, never in the middle of a surrogate pair.
TextExcerpt textExcerpt(String text, num maxChars) {
  final totalLines = lineCountOf(text);
  if (text.length <= maxChars) {
    return TextExcerpt(text: text, lastLine: totalLines, lineWhole: true, totalLines: totalLines);
  }
  var end = maxChars.floor() < 0 ? 0 : maxChars.floor();
  if (end > 0) {
    final code = text.codeUnitAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  final head = text.substring(0, end);
  final lineEnd = head.lastIndexOf('\n');
  final atLine = lineEnd >= end / 2;
  final cut = atLine ? head.substring(0, lineEnd) : head;
  final lastLine = cut.split('\n').length;
  return TextExcerpt(text: cut, lastLine: lastLine, lineWhole: atLine, totalLines: totalLines);
}

/// The note in front of an excerpt, for the MODEL (English, like the rest of the goal).
String excerptNote(TextExcerpt excerpt, int totalChars, [String readTool = 'fs_read']) {
  final from = excerpt.lineWhole ? excerpt.lastLine + 1 : excerpt.lastLine;
  return '[This is only the beginning of a long text: the first ${excerpt.text.length} of $totalChars characters (lines 1-${excerpt.lastLine} of ${excerpt.totalLines}${excerpt.lineWhole ? '' : ', line ${excerpt.lastLine} cut'}). The whole text is in the file named above - read on with $readTool from line $from (startLine / endLine), or search it, only when the answer needs it.]';
}

/// The goal the agent receives: the typed text followed by each attached TEXT file in a fenced
/// block; the other files saved in the workspace named with their path (`withAttachments`).
String withAttachments(
  String text,
  List<ComposerAttachment> files, {
  int? excerptChars,
  String readTool = 'fs_read',
}) {
  final texts = files.where((f) => f.kind == 'text' && f.text != null).toList();
  final saved = files.where((f) => f.kind != 'text' && f.path != null).toList();
  if (texts.isEmpty && saved.isEmpty) return text;
  final blocks = [
    for (final f in texts)
      () {
        final whole = f.text!;
        final cuts =
            excerptChars != null && f.path != null && !f.converted && whole.length > excerptChars;
        final excerpt = cuts ? textExcerpt(whole, excerptChars) : null;
        final body = excerpt != null ? excerpt.text : whole;
        final fence = body.contains('```') ? '~~~' : '```';
        if (excerpt != null) {
          return '### ${f.name} (its beginning; the whole text: ${f.path})\n${excerptNote(excerpt, whole.length, readTool)}\n$fence\n$body\n$fence';
        }
        final where = f.path != null ? ' (also saved as ${f.path})' : '';
        return '### ${f.name}$where\n$fence\n$body\n$fence';
      }(),
  ];
  String kind(ComposerAttachment f) =>
      f.kind == 'image' ? 'picture' : (f.kind == 'pdf' ? 'PDF' : 'file');
  final lines = [
    for (final f in saved)
      '- ${kind(f)} "${f.name.replaceAll(RegExp(r'["\s]+'), ' ').trim()}" (also saved as ${f.path})',
  ];
  return [
    text,
    if (blocks.isNotEmpty) 'Attached file(s):\n${blocks.join('\n\n')}',
    if (lines.isNotEmpty) 'Also attached:\n${lines.join('\n')}',
  ].join('\n\n');
}

/// The size bounds of an attachment (`AttachmentBounds`; these are the defaults).
class AttachmentBounds {
  const AttachmentBounds({
    this.maxBytes = 20 * 1024 * 1024,
    this.maxSourceBytes = 50 * 1024 * 1024,
    this.imageMaxSourcePixels = 200000000,
    this.maxImages = 20,
    this.maxTotalBytes = 20 * 1024 * 1024,
  });
  final int maxBytes;
  final int maxSourceBytes;
  final int imageMaxSourcePixels;
  final int maxImages;
  final int maxTotalBytes;
  Json toJson() => {
    'maxBytes': maxBytes,
    'maxSourceBytes': maxSourceBytes,
    'imageMaxSourcePixels': imageMaxSourcePixels,
    'maxImages': maxImages,
    'maxTotalBytes': maxTotalBytes,
  };
}

/// How an attachment goes to the model: 'convert' | 'downscale' | 'none'
/// (`attachmentTransformOf`; [imageMaxDimension] null = false: as it is).
String attachmentTransformOf({
  required String kind,
  required String mediaType,
  required int? imageMaxDimension,
  required bool converts,
}) => converts
    ? 'convert'
    : kind == 'image' &&
          imageMaxDimension != null &&
          mediaType != 'image/gif' &&
          mediaType != 'image/svg+xml'
    ? 'downscale'
    : 'none';

/// The bound an attachment is over ('bytes' | 'pixels') and its value, or null
/// (`attachmentOverLimit`; [stage] 'original' | 'sent').
({String bound, int limit})? attachmentOverLimit({
  required int bytes,
  int? pixels,
  required String stage,
  required String transform,
  AttachmentBounds bounds = const AttachmentBounds(),
}) {
  if (stage == 'original' && transform != 'none') {
    final sourceBytes = bounds.maxSourceBytes > bounds.maxBytes
        ? bounds.maxSourceBytes
        : bounds.maxBytes;
    if (bytes > sourceBytes) return (bound: 'bytes', limit: sourceBytes);
    if (transform == 'downscale' && pixels != null && pixels > bounds.imageMaxSourcePixels) {
      return (bound: 'pixels', limit: bounds.imageMaxSourcePixels);
    }
    return null;
  }
  return bytes > bounds.maxBytes ? (bound: 'bytes', limit: bounds.maxBytes) : null;
}

/// Which limit of ONE message adding [next] would break: 'images' | 'bytes' | null.
String? messageOverLimit(
  List<({String kind, int bytes})> inMessage,
  ({String kind, int bytes}) next, {
  AttachmentBounds bounds = const AttachmentBounds(),
}) {
  if (next.kind == 'image' &&
      inMessage.where((a) => a.kind == 'image').length >= bounds.maxImages) {
    return 'images';
  }
  final total = inMessage.fold<int>(0, (n, a) => n + a.bytes);
  return total + next.bytes > bounds.maxTotalBytes ? 'bytes' : null;
}

/// The transcript label for a message with attachments.
String attachmentLabel(String text, List<String> names) =>
    names.isNotEmpty ? '$text\n📎 ${names.join(', ')}' : text;

/// Can the current model take this attachment? The reason it can't, or null.
String? attachmentRefusal(
  String kind,
  ({bool? images, bool? pdf, bool? files})? caps, [
  bool canConvertPdf = false,
]) {
  if (kind == 'text' || caps == null) return null;
  if (kind == 'image' && caps.images == false) {
    return "This model can't see images — switch to a vision-capable model (Gemini, Claude, GPT-4o/5) to attach one.";
  }
  if (kind == 'pdf' && caps.pdf == false && !canConvertPdf) {
    return "This model can't read PDF files — convert it to text first, or switch to Gemini, Claude or GPT-4o/5.";
  }
  if (kind == 'file' && caps.files == false) {
    return "This model can't take file attachments — paste the text instead.";
  }
  return null;
}

/// One run of a menu's rows that share a section (`MenuSection`).
class MenuSection<T> {
  MenuSection(this.section, this.options);
  final String? section;
  final List<T> options;
}

/// A menu's rows as it draws them: each run of rows that share a section under one heading, in
/// the order given (`menuSections`).
List<MenuSection<T>> menuSections<T>(List<T> options, String? Function(T o) sectionOf) {
  final out = <MenuSection<T>>[];
  for (final o in options) {
    final s = sectionOf(o);
    final section = s == null || s.isEmpty ? null : s;
    if (out.isNotEmpty && out.last.section == section) {
      out.last.options.add(o);
    } else {
      out.add(MenuSection(section, [o]));
    }
  }
  return out;
}

/// The row a key moves to in a menu of [count] rows from row [index] (-1: none focused):
/// 'ArrowDown' / 'ArrowUp' / 'Home' / 'End' (`menuKeyTarget`).
int? menuKeyTarget(String key, int index, int count) {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown':
      return index < 0 ? 0 : (index + 1) % count;
    case 'ArrowUp':
      return index < 0 ? count - 1 : (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
  }
  return null;
}

/// 950 → "0s", 61000 → "1m 1s", 3725000 → "1h 2m".
String formatElapsed(num ms) {
  final s = ms < 0 ? 0 : (ms / 1000).floor();
  if (s < 60) return '${s}s';
  final m = s ~/ 60;
  if (m < 60) return '${m}m ${s % 60}s';
  return '${m ~/ 60}h ${m % 60}m';
}

/// The counter shows from this share of the limit on.
const inputCounterFrom = 0.9;

/// Whether the counter is shown for [count] characters of [max].
bool inputCounterShown(int count, int max) => count >= (max * inputCounterFrom).ceil();

/// A text's length as the box holds it: a line break is one `\n`, in UTF-16 code units.
int boxLength(String text) => text.replaceAll(RegExp(r'\r\n?'), '\n').length;

/// Whether inserting [inserted] into [current] over its selection [start, end) keeps the box
/// within [max].
bool insertionFits(String current, int start, int end, String inserted, int max) =>
    current.length - (end - start < 0 ? 0 : end - start) + boxLength(inserted) <= max;

/// Whether [text] is ONE character as a person types it: one grapheme.
bool isOneCharacter(String text) {
  if (text.isEmpty) return false;
  if (text.length == 1) return true;
  return text.characters.length == 1;
}

/// Where text goes in a box with a limit: 'insert' | 'stop' | 'attach' | 'refuse'.
String longTextRoute({
  required String current,
  required int start,
  required int end,
  required String inserted,
  required int? max,
  required bool attachments,
  bool fromBox = false,
}) {
  if (max == null) return 'insert';
  if (insertionFits(current, start, end, inserted, max)) return 'insert';
  if (fromBox && isOneCharacter(inserted)) return 'stop';
  return attachments ? 'attach' : 'refuse';
}

bool _isHigh(int code) => code >= 0xd800 && code <= 0xdbff;
bool _isLow(int code) => code >= 0xdc00 && code <= 0xdfff;

/// What an edit inserted that took the box over [max]: the part of [next] not in [prev], by
/// their common start and end, never splitting a surrogate pair (`overflowOf`). Null when the
/// box is within [max] or did not grow.
String? overflowOf(String prev, String next, int max) {
  if (next.length <= max || next.length <= prev.length) return null;
  var head = 0;
  final most = prev.length < next.length ? prev.length : next.length;
  while (head < most && prev.codeUnitAt(head) == next.codeUnitAt(head)) {
    head += 1;
  }
  if (head > 0 &&
      head < next.length &&
      _isHigh(next.codeUnitAt(head - 1)) &&
      _isLow(next.codeUnitAt(head))) {
    head -= 1;
  }
  var tail = 0;
  while (tail < most - head &&
      prev.codeUnitAt(prev.length - 1 - tail) == next.codeUnitAt(next.length - 1 - tail)) {
    tail += 1;
  }
  final to = next.length - tail;
  if (tail > 0 &&
      to < next.length &&
      _isLow(next.codeUnitAt(to)) &&
      _isHigh(next.codeUnitAt(to - 1))) {
    tail -= 1;
  }
  return next.substring(head, next.length - tail);
}

String _two(int n) => n.toString().padLeft(2, '0');

/// The name of a text attachment made from a paste or a dictation, by local time:
/// `pasted-2026-11-30-140509.txt` (`-2`, `-3`… when [taken] holds it).
String longTextName(DateTime at, [String kind = 'pasted', List<String> taken = const []]) {
  final stem =
      '$kind-${at.year}-${_two(at.month)}-${_two(at.day)}-${_two(at.hour)}${_two(at.minute)}${_two(at.second)}';
  var name = '$stem.txt';
  for (var n = 2; taken.contains(name); n += 1) {
    name = '$stem-$n.txt';
  }
  return name;
}

/// A voice message's file name, from when it was recorded: `voice-2026-11-29-105200.wav`.
String voiceMessageName(DateTime at, String extension) =>
    'voice-${at.year}-${_two(at.month)}-${_two(at.day)}-${_two(at.hour)}${_two(at.minute)}${_two(at.second)}.$extension';

/// A recording's length as a clock: `0:07`, `12:30`, `1:02:05`.
String formatClock(num ms) {
  final s = ms < 0 ? 0 : (ms / 1000).floor();
  final h = s ~/ 3600;
  final m = (s % 3600) ~/ 60;
  return h > 0 ? '$h:${_two(m)}:${_two(s % 60)}' : '$m:${_two(s % 60)}';
}

final _dataUrlRe = RegExp(r'^data:([^;,]+)?(;base64)?,(.*)$', dotAll: true);

/// A data URL's parts (base64 or URL-encoded text).
({String content, String encoding, String mimeType}) dataUrlParts(String dataUrl) {
  final m = _dataUrlRe.firstMatch(dataUrl);
  if (m == null) throw const FormatException('not a data URL');
  final mimeType = m[1] ?? 'application/octet-stream';
  return m[2] != null
      ? (content: m[3]!, encoding: 'base64', mimeType: mimeType)
      : (content: Uri.decodeComponent(m[3]!), encoding: 'utf8', mimeType: mimeType);
}

/// One path segment out of an attachment's name (`a b.txt` → `a_b.txt`).
/// Letters and digits of any script stay, and a name over 80 characters is cut before its
/// extension.
String attachmentFileName(String name) {
  final s = name.replaceAll(RegExp(r'[^\p{L}\p{M}\p{N}._-]+', unicode: true), '_').runes.toList();
  if (s.length <= 80) return s.isEmpty ? 'file' : String.fromCharCodes(s);
  final dot = s.lastIndexOf(0x2e);
  final ext = dot > 0 && s.length - dot <= 12 ? s.sublist(dot) : const <int>[];
  return String.fromCharCodes([...s.sublist(0, 80 - ext.length), ...ext]);
}

/// Where an attachment goes in the workspace: `/attachments/<name>`, or `<stem>-2<ext>`, `-3`…
/// when that path is [taken].
Future<String> freeAttachmentPath(String name, Future<bool> Function(String path) taken) async {
  final file = attachmentFileName(name);
  final dot = file.lastIndexOf('.');
  final stem = dot > 0 ? file.substring(0, dot) : file;
  final ext = dot > 0 ? file.substring(dot) : '';
  var path = '/attachments/$file';
  for (var n = 2; await taken(path); n += 1) {
    path = '/attachments/$stem-$n$ext';
  }
  return path;
}
