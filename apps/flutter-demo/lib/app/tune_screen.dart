// A model's fine settings - the app's `ui/ModelTuneScreen.tsx` with `ui/settings/TuneFields.tsx`
// under `app.css`'s `.tune-screen` / `.fields` / `.field.tune` / `.tune__row`: the model's name
// with its provider's badge, the lead, then the context window, thinking (and a budget), the
// output cap of one call and the way it calls tools - each empty for Auto, with what Auto gives
// said under it, a typed number checked against its bounds and refused in words, "Reset to Auto"
// while one is set, and "Reset all to Auto" once anything is.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/demo_settings.dart' show demoWindow;
import '../settings/look.dart';
import 'controls.dart';
import 'tuning.dart';
import 'words.dart';

/// The screen's content (`ModelTuneScreen`).
class TuneFields extends StatelessWidget {
  const TuneFields({
    super.key,
    required this.provider,
    required this.providerName,
    required this.model,
    required this.tuning,
    required this.onTune,
    required this.onReset,
  });

  final String provider;
  final String providerName;

  /// The model as its provider lists it (not tuned).
  final ModelInfo model;
  final ModelTuning tuning;

  /// A field changed: its value, or null for Auto.
  final void Function(Map<String, Object?> patch) onTune;
  final VoidCallback onReset;

  static const _thinkingWords = {
    'off': 'Off',
    'low': 'Low',
    'medium': 'Medium',
    'high': 'High',
    'xhigh': 'Extra high',
    'max': 'Max',
    'budget': 'A token budget',
  };

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final t = tuning;
    final tuned = tuneModel(model, t);
    final source = windowSourceOf(model, t);
    final autoWindow = model.contextWindow ?? demoWindow;
    final window = tuned.contextWindow ?? demoWindow;
    final windowAuto = model.windowAssumed || model.contextWindow == null
        ? 'Auto: ~${compactTokens(autoWindow)} (assumed: the server names none). Set the window '
              'the server runs it with.'
        : 'Auto: ~${compactTokens(autoWindow)} (from the provider).';
    final caps = autoCaps(model.id, t, window);
    final capAuto = caps == null
        ? "Auto: no cap while the model thinks - the provider's own limit applies."
        : 'Auto: about ${compactTokens(caps.answer)} for an answer and '
              '${compactTokens(caps.step)} for a step (a share of the window).';
    final above = levelsAbove(provider, model.id);
    return Gapped(
      key: const ValueKey('tune-screen'),
      gap: 12,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          alignment: WrapAlignment.spaceBetween,
          children: [
            SectionTitle(model.label),
            _TitleBadge(providerName, key: const ValueKey('tune-provider')),
          ],
        ),
        Text(
          'Advanced. The app sets all of this by itself: change a field only when this model '
          'does not run well. Each field says what Auto gives.',
          style: _appText(look, color: look.muted),
        ),
        TuneNumber(
          key: const ValueKey('tune-window'),
          field: 'window',
          label: 'Context window (tokens)',
          note:
              'How much the model reads at once. The conversation is fitted to it and compacted '
              'before it is full.',
          auto: windowAuto,
          value: t.window,
          onSave: (v) => onTune({'window': v}),
          clamped: source == 'clamped'
              ? 'The provider lists ~${compactTokens(window)}: a larger window would be refused, '
                    'so ~${compactTokens(window)} is used.'
              : null,
        ),
        TuneSelect(
          key: const ValueKey('tune-thinking'),
          id: 'thinking',
          label: 'Thinking',
          note:
              'Thinking tokens are paid for as output: a higher level helps on hard tasks, costs '
              'more and takes longer.',
          auto: reasonsByDefault(model.id)
              ? 'Auto: this model thinks by its own default.'
              : 'Auto: nothing is asked; the provider decides.',
          value: t.thinking ?? '',
          options: [
            for (final l in ['off', 'low', 'medium', 'high']) (l, _thinkingWords[l]!),
            for (final l in ['xhigh', 'max'])
              if (above.contains(l) || t.thinking == l) (l, _thinkingWords[l]!),
            ('budget', _thinkingWords['budget']!),
          ],
          onChanged: (v) => onTune(
            v == 'budget'
                ? {
                    'thinking': {'budget': t.budget ?? defaultBudget},
                  }
                : {'thinking': v},
          ),
        ),
        if (t.thinking == 'budget')
          TuneNumber(
            key: const ValueKey('tune-budget'),
            field: 'budget',
            label: 'Thinking budget (tokens)',
            auto: 'Anthropic and Gemini take an exact budget; other providers think at High.',
            value: t.budget,
            onSave: (v) => onTune({
              'thinking': v == null ? 'high' : {'budget': v},
            }),
          ),
        TuneNumber(
          key: const ValueKey('tune-cap'),
          field: 'outputCap',
          label: 'Output cap of one call (tokens)',
          note: 'The most one call may write. A long answer or file needs more.',
          auto: capAuto,
          value: t.outputCap,
          onSave: (v) => onTune({'outputCap': v}),
          clamped: t.outputCap != null && t.outputCap! > window
              ? 'Above the window (~${compactTokens(window)}): ~${compactTokens(window)} is used.'
              : null,
        ),
        TuneSelect(
          key: const ValueKey('tune-tools'),
          id: 'tools',
          label: 'Tool calls',
          note:
              "Native: the model's own function calls. Through instructions: JSON in its text, "
              'which any model can write.',
          auto:
              'Auto: ${model.tools ? 'Native function calling' : 'Through instructions (any model)'}.',
          value: t.tools ?? '',
          options: const [
            ('native', 'Native function calling'),
            ('prompted', 'Through instructions (any model)'),
          ],
          onChanged: (v) => onTune({'tools': v}),
        ),
        if (!t.isEmpty)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: const ValueKey('tune-reset-all'),
              label: 'Reset all to Auto',
              onPressed: onReset,
            ),
          ),
      ],
    );
  }
}

/// A group of digits the way English writes them (the error's bounds: "2,048").
String groupedDigits(int n) {
  final s = '$n';
  final out = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) out.write(',');
    out.write(s[i]);
  }
  return out.toString();
}

/// The words of a refused number (`tune.errNumber` / `tune.errRange`).
String tuneErrorText(({int? value, String? error, int min, int max}) r) => r.error == 'number'
    ? 'Type a whole number.'
    : 'Use a number from ${groupedDigits(r.min)} to ${groupedDigits(r.max)}.';

/// The app's text: `body`'s line height, 1.55.
TextStyle _appText(DemoLook look, {double size = 16, FontWeight? weight, Color? color}) =>
    bodyText(look, size: size, weight: weight, color: color).copyWith(height: 1.55);

/// `.field.tune`'s label, 550.
Widget _label(DemoLook look, String text) =>
    Text(text, style: _appText(look, weight: FontWeight.w500));

/// `.hint` / `.muted.small`: 14 px, muted.
Widget _small(DemoLook look, String text, {Key? key}) => Text(
  text,
  key: key,
  style: _appText(look, size: 14, color: look.muted),
);

/// The number's field in its row (`.tune__input`): what the buttons leave of [row], between
/// 140 and 240 - Save beside it always, Reset to Auto while there is room for both.
double _fieldWidth(double row, {required bool reset}) {
  const save = 8 + 60.0;
  const resetWidth = 8 + 120.0;
  var w = row - save - (reset ? resetWidth : 0);
  if (w < 140) w = row - save;
  return w.clamp(140, 240).toDouble();
}

/// A number of the fine settings (`TuneNumber`): empty is Auto, Save checks it, Enter too.
class TuneNumber extends StatefulWidget {
  const TuneNumber({
    super.key,
    required this.field,
    required this.label,
    this.note,
    required this.auto,
    required this.value,
    required this.onSave,
    this.clamped,
  });
  final String field;
  final String label;
  final String? note;
  final String auto;
  final int? value;
  final ValueChanged<int?> onSave;
  final String? clamped;

  @override
  State<TuneNumber> createState() => _TuneNumberState();
}

class _TuneNumberState extends State<TuneNumber> {
  late String _text = widget.value?.toString() ?? '';
  String? _error;

  @override
  void didUpdateWidget(TuneNumber old) {
    super.didUpdateWidget(old);
    // A reset (or another place's change) is shown as it is stored.
    if (old.value != widget.value) {
      _text = widget.value?.toString() ?? '';
      _error = null;
    }
  }

  void _save() {
    if (_text.trim().isEmpty) {
      setState(() => _error = null);
      widget.onSave(null);
      return;
    }
    final checked = checkNumber(widget.field, _text);
    if (checked.value != null) {
      setState(() => _error = null);
      widget.onSave(checked.value);
      return;
    }
    setState(() => _error = tuneErrorText(checked));
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Gapped(
      gap: 6,
      children: [
        _label(look, widget.label),
        if (widget.note != null) _small(look, widget.note!),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            LayoutBuilder(
              // `flex: 1 1 140px; max-width: 240px`: as wide as the row leaves beside Save (and
              // Reset to Auto, which goes to the next line when the field would be under 140).
              builder: (context, c) => SizedBox(
                width: _fieldWidth(c.maxWidth, reset: widget.value != null),
                child: TextBox(
                  key: ValueKey('${widget.field}-input'),
                  app: true,
                  value: _text,
                  placeholder: 'Auto',
                  number: true,
                  semanticLabel: widget.label,
                  invalid: _error != null,
                  onChanged: (v) => _text = v,
                  onSubmitted: _save,
                ),
              ),
            ),
            AppButton(
              key: ValueKey('${widget.field}-save'),
              label: 'Save',
              small: true,
              onPressed: _save,
            ),
            if (widget.value != null)
              AppButton(
                key: ValueKey('${widget.field}-reset'),
                label: 'Reset to Auto',
                small: true,
                ghost: true,
                onPressed: () {
                  setState(() {
                    _text = '';
                    _error = null;
                  });
                  widget.onSave(null);
                },
              ),
          ],
        ),
        _small(look, widget.auto),
        if (_error != null)
          Semantics(
            liveRegion: true,
            child: Text(
              _error!,
              key: ValueKey('${widget.field}-error'),
              style: _appText(look, size: 14, color: look.danger),
            ),
          ),
        if (widget.clamped != null) AppNote(widget.clamped!),
      ],
    );
  }
}

/// A choice of the fine settings (`TuneSelect`): Auto first (empty), what Auto gives under it.
class TuneSelect extends StatelessWidget {
  const TuneSelect({
    super.key,
    required this.id,
    required this.label,
    this.note,
    required this.auto,
    required this.value,
    required this.options,
    required this.onChanged,
  });

  /// The select's key: `<id>-select`.
  final String id;
  final String label;
  final String? note;
  final String auto;
  final String value;
  final List<(String, String)> options;

  /// The value chosen, or null for Auto.
  final ValueChanged<String?> onChanged;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Gapped(
      gap: 6,
      children: [
        _label(look, label),
        if (note != null) _small(look, note!),
        SelectBox<String>(
          key: ValueKey('$id-select'),
          app: true,
          semanticLabel: label,
          value: value,
          options: [
            const SelectOption('', 'Auto'),
            for (final (v, l) in options) SelectOption(v, l),
          ],
          onChanged: (v) => onChanged(v.isEmpty ? null : v),
        ),
        _small(look, auto),
      ],
    );
  }
}

/// `.badge.tier__provider` inside the `h2.section-title`: the badge's 12 px, its pill and border,
/// and the title's upper case and spacing (0.06em), at `body`'s line height.
class _TitleBadge extends StatelessWidget {
  const _TitleBadge(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: look.borderStrong),
      ),
      child: Text(
        text.toUpperCase(),
        maxLines: 1,
        style: _appText(
          look,
          size: 12,
          weight: FontWeight.w600,
          color: look.muted,
        ).copyWith(letterSpacing: 12 * 0.06),
      ),
    );
  }
}
