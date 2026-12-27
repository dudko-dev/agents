// The family tables' readers - the port of the app's `models/families.ts` (and `onDeviceClass` of
// `providers/webllm.ts`): which family a model id is of, the role the family stands for, its
// version. The tables themselves are `data.g.dart`, GENERATED from the app's source.

import '../providers/model_info.dart';
import 'data.g.dart' as data;

/// The three roles a model plays in the agent: plans and answers / most steps / simple steps.
const List<String> tiers = ['smart', 'medium', 'cheap'];

/// The window when nothing says otherwise: what the core assumes for a cloud model.
const int defaultWindow = data.defaultWindow;

/// A family table's answer for one id (`Found`). [kind]: `smart`, `medium`, `cheap`, `premium`
/// (never picked on its own), or null - no family the app knows (ranked by price).
class Found {
  const Found({
    this.kind,
    required this.family,
    required this.key,
    required this.version,
    this.preview = false,
    this.date = 0,
    this.priority = 0,
  });
  final String? kind;

  /// The family's name in the reasons ("newest Opus").
  final String family;

  /// The family's identity across versions (vendor + family).
  final String key;

  /// Version numbers from the id, most significant first ([5, 5] for opus-5-5).
  final List<num> version;
  final bool preview;

  /// A snapshot date in the id (YYYYMMDD), 0 for an alias without one.
  final int date;

  /// Order among the families of one tier: lower first.
  final int priority;

  Map<String, Object?> toJson() => {
    if (kind != null) 'kind': kind,
    'family': family,
    'key': key,
    'version': version,
    'preview': preview,
    'date': date,
    'priority': priority,
  };
}

/// A model placed in its provider's family table (`Classified`).
class Classified extends Found {
  Classified(this.model, Found f)
    : super(
        kind: f.kind,
        family: f.family,
        key: f.key,
        version: f.version,
        preview: f.preview,
        date: f.date,
        priority: f.priority,
      );
  final ModelInfo model;
}

List<num> _num(String? s) =>
    s == null || s.isEmpty ? const [] : [for (final n in s.split('.')) num.parse(n)];

int _ymd(String? y, String? m, String? d) =>
    y != null && m != null && d != null ? int.parse('$y$m$d') : 0;

// ── Anthropic ─────────────────────────────────────────────────────────────────

/// claude-opus-5-5, claude-sonnet-4-5-20250929, claude-3-7-sonnet-20250219, claude-opus-4.5.
Found? anthropicClass(String id, [String vendor = 'anthropic']) {
  final m = RegExp(r'^claude-([a-z0-9.-]+)$').firstMatch(id);
  if (m == null) return null;
  final parts = m[1]!.split(RegExp('[-.]'));
  final name = parts.where(data.anthropicFamilies.containsKey).firstOrNull;
  if (name == null) return null;
  final date = int.parse(parts.where((p) => RegExp(r'^\d{8}$').hasMatch(p)).firstOrNull ?? '0');
  final version = [
    for (final p in parts)
      if (RegExp(r'^\d{1,2}$').hasMatch(p)) int.parse(p),
  ];
  final (kind, family) = data.anthropicFamilies[name]!;
  return Found(kind: kind, family: family, key: '$vendor:$name', version: version, date: date);
}

// ── Google ────────────────────────────────────────────────────────────────────

final _gemini = RegExp(
  r'^gemini-(\d+(?:\.\d+)?)-(pro|flash-lite|flash)(?:-(preview|exp)(?:-[\d-]+)?|-\d{3})?$',
);

/// `gemini-<version>-<pro|flash|flash-lite>`, optionally -preview / -exp or -001; and the Gemini 4
/// code names, by their exact ids.
Found? googleClass(String id, [String vendor = 'google']) {
  final named = data.googleNamed[id];
  if (named != null) {
    final (kind, family, key, version, priority) = named;
    return Found(
      kind: kind,
      family: family,
      key: '$vendor:$key',
      version: [...version],
      priority: priority,
    );
  }
  final m = _gemini.firstMatch(id);
  if (m == null) return null;
  final (kind, family) = data.googleFamilies[m[2]]!;
  return Found(
    kind: kind,
    family: family,
    key: '$vendor:${m[2]}',
    version: _num(m[1]),
    preview: m[3] != null,
  );
}

// ── OpenAI ────────────────────────────────────────────────────────────────────

final _openaiPro = RegExp(r'^(?:gpt-(\d+(?:\.\d+)?)|o(\d+))-pro(?:-(\d{4})-(\d{2})-(\d{2}))?$');
final _openaiGpt = RegExp(
  r'^gpt-(\d+(?:\.\d+)?)o?(?:-(mini|nano|astra|sol|terra|luna))?(?:-(\d{4})-(\d{2})-(\d{2}))?$',
);
final _openaiO = RegExp(r'^o(\d+)(-mini)?(?:-(\d{4})-(\d{2})-(\d{2}))?$');

/// `gpt-<v>[o][-variant][-YYYY-MM-DD]`, the o-series as smart candidates after GPT, "pro" premium.
Found? openaiClass(String id, [String vendor = 'openai']) {
  final pro = _openaiPro.firstMatch(id);
  if (pro != null) {
    return Found(
      kind: 'premium',
      family: 'Pro',
      key: '$vendor:pro',
      version: _num(pro[1] ?? pro[2]),
      date: _ymd(pro[3], pro[4], pro[5]),
    );
  }
  final gpt = _openaiGpt.firstMatch(id);
  if (gpt != null) {
    final (kind, family) = data.openaiVariants[gpt[2] ?? '']!;
    return Found(
      kind: kind,
      family: family,
      key: '$vendor:gpt-${gpt[2] ?? ''}',
      version: _num(gpt[1]),
      date: _ymd(gpt[3], gpt[4], gpt[5]),
      priority: data.openaiVariantPriority[gpt[2] ?? ''] ?? 0,
    );
  }
  final o = _openaiO.firstMatch(id);
  if (o != null) {
    return Found(
      kind: 'smart',
      family: o[2] != null ? 'o-series mini' : 'o-series',
      key: '$vendor:o${o[2] ?? ''}',
      version: _num(o[1]),
      date: _ymd(o[3], o[4], o[5]),
      priority: o[2] != null ? 2 : 1,
    );
  }
  return null;
}

// ── Other vendors, as OpenRouter names them ───────────────────────────────────

Found? _vendorClass(String table, String key, String variant, String? version) {
  final (kind, family) = data.openrouterVendors[table]![variant]!;
  return Found(kind: kind, family: family, key: '$key:$variant', version: _num(version));
}

Found? _xaiClass(String id) {
  final m = RegExp(r'^grok-(\d+(?:\.\d+)?)(?:-(fast|mini))?(?:-beta)?$').firstMatch(id);
  return m == null ? null : _vendorClass('xai', 'x-ai', m[2] ?? '', m[1]);
}

Found? _deepseekClass(String id) {
  final m = RegExp(r'^deepseek-v(\d+(?:\.\d+)?)(?:-(pro|flash))?$').firstMatch(id);
  return m == null ? null : _vendorClass('deepseek', 'deepseek', m[2] ?? '', m[1]);
}

Found? _llamaClass(String id) {
  final m = RegExp(r'^llama-(\d+(?:\.\d+)?)-(maverick|scout)$').firstMatch(id);
  return m == null ? null : _vendorClass('llama', 'meta', m[2]!, m[1]);
}

Found? _mistralClass(String id) {
  final m = RegExp(r'^mistral-(large|medium|small)(?:-(\d+\.\d+))?').firstMatch(id);
  return m == null ? null : _vendorClass('mistral', 'mistral', m[1]!, m[2]);
}

final Map<String, Found? Function(String)> _openrouterVendors = {
  'anthropic': (n) => anthropicClass(n, 'anthropic'),
  'google': (n) => googleClass(n, 'google'),
  'openai': (n) => openaiClass(n, 'openai'),
  'x-ai': _xaiClass,
  'deepseek': _deepseekClass,
  'meta-llama': _llamaClass,
  'mistralai': _mistralClass,
};

/// OpenRouter's `vendor/name` ids, onto the same family tables; a `:free` / `:thinking` variant
/// is never picked on its own.
Found? openrouterClass(String id) {
  if (id.contains(':')) return null;
  final parts = id.split('/');
  final name = parts.length > 1 ? parts[1] : '';
  return name.isEmpty ? null : _openrouterVendors[parts[0]]?.call(name);
}

/// A Cloudflare AI Gateway's ids (`/compat/models`), `<provider>/<model>` (`gatewayClass`): a
/// known vendor's model goes onto its family table as OpenRouter's do; a Workers AI model, and
/// any other, is placed by the size its id names, as on the person's own server.
Found gatewayClass(String id) {
  final slash = id.indexOf('/');
  final vendor = slash > 0 ? id.substring(0, slash) : '';
  final found = slash > 0
      ? openrouterClass('${data.gatewayVendors[vendor] ?? vendor}/${id.substring(slash + 1)}')
      : null;
  return found ?? localClass(id);
}

// ── DeepSeek, Qwen and Kimi, on their own APIs ────────────────────────────────

/// deepseek-flash, deepseek-v4-pro, deepseek-v4.1-flash-1017.
Found? deepseekDirectClass(String id) {
  final m = RegExp(r'^deepseek-(?:v(\d+(?:\.\d+)?)-)?(pro|flash)(?:-\d{4})?$').firstMatch(id);
  if (m == null) return null;
  final (kind, family) = data.deepseekFamilies[m[2]]!;
  return Found(kind: kind, family: family, key: 'deepseek:${m[2]}', version: _num(m[1]));
}

/// qwen4-max, qwen3.7-plus, qwen3.8-flash; the unversioned aliases and their snapshots.
Found? qwenClass(String id) {
  final m = RegExp(
    r'^qwen(\d+(?:\.\d+)?)?-(max|plus|flash)(?:-(latest|preview)|-(\d{4})-(\d{2})-(\d{2}))?$',
  ).firstMatch(id);
  if (m == null) return null;
  final (kind, family) = data.qwenFamilies[m[2]]!;
  return Found(
    kind: kind,
    family: family,
    key: 'qwen:${m[2]}',
    version: _num(m[1]),
    preview: m[3] == 'preview',
    date: _ymd(m[4], m[5], m[6]),
  );
}

/// What the docs say of a Model Studio model (`qwenFacts`): the listing has ids only.
({bool tools, int? contextWindow, bool vision}) qwenFacts(String id) {
  int? window;
  for (final (re, w) in data.qwenWindows) {
    if (re.hasMatch(id)) {
      window = w;
      break;
    }
  }
  return (
    tools: data.qwenChat.hasMatch(id) && !data.qwenNonChat.hasMatch(id),
    contextWindow: window,
    vision: data.qwenVision.contains(id),
  );
}

/// kimi-k3.1-pro, kimi-k3; `-highspeed` is premium.
Found? kimiClass(String id) {
  final m = RegExp(r'^kimi-k(\d+(?:\.\d+)?)(-pro)?(-highspeed)?$').firstMatch(id);
  if (m == null) return null;
  final variant = m[2] != null ? 'pro' : '';
  final (kind, family) = data.kimiFamilies[variant]!;
  return Found(
    kind: m[3] != null ? 'premium' : kind,
    family: m[3] != null ? '$family Highspeed' : family,
    key: 'kimi:$variant${m[3] ?? ''}',
    version: _num(m[1]),
  );
}

// ── the person's own models ───────────────────────────────────────────────────

final _localSize = RegExp(
  r'(?:^|[^a-z0-9.])(?:(\d+)x)?(\d+(?:\.\d+)?)b(?![a-z])',
  caseSensitive: false,
);

/// A model of the person's own server (`localClass`): no family, its version the parameter count
/// its id names (`8x7b` → [56]).
Found localClass(String id) {
  final m = _localSize.firstMatch(id);
  final size = m == null ? null : num.parse(m[2]!) * (m[1] != null ? num.parse(m[1]!) : 1);
  return Found(
    family: id,
    key: 'local:$id',
    version: size == null ? const [] : [size],
    priority: 9,
  );
}

final _deviceSize = RegExp(r'(?:^|[-_])(\d+(?:[._]\d+)?)([bm])(?=[-_]|$)', caseSensitive: false);
final _deviceParams = <(RegExp, num)>[
  (RegExp(r'^Phi-(3|3\.5|4)-mini', caseSensitive: false), 3.8),
  (RegExp(r'^phi-2', caseSensitive: false), 2.7),
  (RegExp(r'^phi-1_5', caseSensitive: false), 1.4),
];

/// A model on this device by the size its id names (`onDeviceClass`): 3B and more Smart, from
/// 1.6B Balanced, the rest Fast. Its key is `device:<size>` (the app's `webllm:<size>`).
Found onDeviceClass(String id) {
  final named = _deviceSize.firstMatch(id);
  final num billions;
  if (named != null) {
    billions =
        num.parse(named[1]!.replaceFirst('_', '.')) / (named[2]!.toLowerCase() == 'm' ? 1000 : 1);
  } else {
    billions = _deviceParams.where((p) => p.$1.hasMatch(id)).firstOrNull?.$2 ?? 2;
  }
  final size = billions >= 3 ? 'large' : (billions >= 1.6 ? 'medium' : 'small');
  return Found(
    kind: size == 'large' ? 'smart' : (size == 'medium' ? 'medium' : 'cheap'),
    family: 'local $size',
    key: 'device:$size',
    version: [billions == billions.truncate() ? billions.toInt() : billions],
  );
}

/// A model in no family the app knows: ranked by price.
Classified unclassified(ModelInfo model) => Classified(
  model,
  Found(family: model.label, key: '?:${model.id}', version: const [], priority: 9),
);

/// Anthropic's windows: what Anthropic publishes per family.
int anthropicWindow(String id) {
  final c = anthropicClass(id);
  if (c == null) return 200000;
  final v = c.version.isEmpty ? 0 : c.version[0];
  return data.anthropicMillionFrom5.contains(c.family) && v >= 5 ? 1000000 : 200000;
}

/// OpenAI's windows: the listing has none.
int? openaiWindow(String id) {
  final w = data.openaiWindows;
  final gpt = RegExp(r'^gpt-(\d+)(?:\.(\d+))?').firstMatch(id);
  if (gpt != null) {
    final major = int.parse(gpt[1]!);
    if (major >= 6) return w['gpt6'];
    if (major == 5) return w['gpt5'];
    if (id.startsWith('gpt-4.1')) return w['gpt41'];
    return w['gpt'];
  }
  if (RegExp(r'^o\d').hasMatch(id)) return w['o'];
  return null;
}

/// Compare two version arrays: positive when [a] is newer.
num compareVersions(List<num> a, List<num> b) {
  final n = a.length > b.length ? a.length : b.length;
  for (var i = 0; i < n; i++) {
    final d = (i < a.length ? a[i] : 0) - (i < b.length ? b[i] : 0);
    if (d != 0) return d;
  }
  return 0;
}
