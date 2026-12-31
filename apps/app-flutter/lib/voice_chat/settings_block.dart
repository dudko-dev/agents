// Settings → Voice → Conversation (apps/app's ConversationBlock.tsx): talking hands free, on until
// the person switches it off. Switching it off forgets who was allowed to get the sound.

import 'package:dudko_agent_flutter/voice_session.dart' show cleanAssistantName;
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../app/words.dart' show compactTokens;
import '../settings/demo_settings.dart' show voiceChatTaskTokenChoices;
import '../settings/look.dart';
import '../settings/controls.dart';
import 'conversation.dart';
import 'logic.dart';
import 'words.dart';

class ConversationBlock extends StatefulWidget {
  const ConversationBlock({
    super.key,
    required this.settings,
    required this.route,
    required this.nameOf,
    required this.onChange,
  });
  final ConversationSettings settings;
  final ConversationRoute route;
  final String Function(String provider) nameOf;
  final void Function(Map<String, Object?> changes) onChange;

  @override
  State<ConversationBlock> createState() => _ConversationBlockState();
}

class _ConversationBlockState extends State<ConversationBlock> {
  /// What is typed, shown as it is; what is kept is the cleaned name.
  late String _name = widget.settings.name;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final talk = widget.settings;
    final route = widget.route;
    final onChange = widget.onChange;
    final ways = waysFor(googleKey: route.googleKey, chain: route.chain, canSpeak: route.canSpeak);
    final way = wayOf(talk.way, ways);
    final small = look.text(size: 14, color: look.muted).copyWith(height: 1.55);
    final strong = look.text(weight: const FontWeight(550)).copyWith(height: 1.55);
    Widget minutes(String key, String label, int value, List<int> offered, String setting) =>
        Gapped(
          gap: 6,
          children: [
            Text(label, style: strong),
            SelectBox<int>(
              key: ValueKey(key),
              app: true,
              value: value,
              semanticLabel: label,
              // A value of another device's that the list lacks is listed too.
              options: [
                for (final n in {...offered, value}.toList()..sort())
                  SelectOption(n, tr('talk.minutes', {'count': n})),
              ],
              onChanged: (n) => onChange({setting: n}),
            ),
          ],
        );
    return Gapped(
      key: const ValueKey('talk'),
      gap: 12,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Semantics(
            header: true,
            child: Text(
              tr('talk.title'),
              style: look.text(size: 16, weight: const FontWeight(650)),
            ),
          ),
        ),
        Text(tr('talk.lead'), style: small),
        if (way == null)
          AppNote(tr('talk.none'), key: const ValueKey('talk-none'))
        else ...[
          SwitchRow(
            key: const ValueKey('talk-on'),
            label: tr('talk.on'),
            value: talk.on,
            // Switched off: what was agreed to is asked again.
            onChanged: (on) => onChange(
              on ? {'voiceChat': true} : {'voiceChat': false, 'voiceChatConsent': <String>[]},
            ),
          ),
          if (talk.on) ...[
            Gapped(
              gap: 4,
              children: [
                Text(tr('talk.way'), style: strong),
                for (final w in ways)
                  _Way(
                    key: ValueKey('talk-way-$w'),
                    title: wayTitle(w),
                    price: switch (priceOf(w, route.chain)) {
                      final price? => priceText(price),
                      null => null,
                    },
                    note:
                        '${soundSentence(w, route.chain, widget.nameOf)} '
                                '${readSentence(w, route.chain, widget.nameOf)}'
                            .trim(),
                    selected: w == way,
                    onSelect: () => onChange({'voiceChatWay': w}),
                  ),
              ],
            ),
            Gapped(
              gap: 6,
              children: [
                Text(tr('talk.name'), style: strong),
                TextBox(
                  key: const ValueKey('talk-name'),
                  app: true,
                  value: _name,
                  maxLength: voiceNameChars,
                  semanticLabel: tr('talk.name'),
                  onChanged: (typed) {
                    setState(() => _name = typed);
                    onChange({'voiceChatName': cleanAssistantName(typed) ?? ''});
                  },
                ),
                Text(tr('talk.nameHint'), style: small),
              ],
            ),
            minutes(
              'talk-silence',
              tr('talk.silence'),
              talk.silenceMinutes,
              voiceSilenceChoices,
              'voiceChatSilenceMinutes',
            ),
            minutes(
              'talk-max',
              tr('talk.max'),
              talk.maxMinutes,
              voiceLengthChoices,
              'voiceChatMaxMinutes',
            ),
            SwitchRow(
              key: const ValueKey('talk-tasks'),
              label: tr('talk.tasks'),
              lead: tr('talk.tasksHint'),
              value: talk.tasks,
              onChanged: (on) => onChange({'voiceChatTasks': on}),
            ),
            if (talk.tasks)
              Gapped(
                gap: 6,
                children: [
                  Text(tr('talk.taskTokens'), style: strong),
                  SelectBox<int>(
                    key: const ValueKey('talk-task-tokens'),
                    app: true,
                    value: talk.taskTokens,
                    semanticLabel: tr('talk.taskTokens'),
                    // Another device's budget that the list lacks is listed too.
                    options: [
                      for (final n in {...voiceChatTaskTokenChoices, talk.taskTokens})
                        SelectOption(
                          n,
                          n == 0
                              ? tr('talk.tokensNone')
                              : tr('talk.tokens', {'tokens': compactTokens(n)}),
                        ),
                    ],
                    onChanged: (n) => onChange({'voiceChatTaskTokens': n}),
                  ),
                  Text(tr('talk.taskTokensHint'), style: small),
                ],
              ),
            SwitchRow(
              key: const ValueKey('talk-autopilot'),
              label: tr('talk.autopilot'),
              lead: tr('talk.autopilotHint'),
              value: talk.autopilot,
              onChanged: (on) => onChange({'voiceChatAutopilot': on}),
            ),
            SwitchRow(
              key: const ValueKey('talk-strict'),
              label: tr('talk.strict'),
              lead: tr('talk.strictHint'),
              value: talk.strict,
              onChanged: (on) => onChange({'voiceChatStrict': on}),
            ),
          ],
        ],
      ],
    );
  }
}

/// A way to talk: a radio, its name, its price and where the sound goes.
class _Way extends StatelessWidget {
  const _Way({
    super.key,
    required this.title,
    required this.price,
    required this.note,
    required this.selected,
    required this.onSelect,
  });
  final String title;
  final String? price;
  final String note;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final small = look.text(size: 14, color: look.muted).copyWith(height: 1.55);
    return ControlSemantics(
      radio: true,
      checked: selected,
      button: true,
      label: [title, ?price, note].join('. '),
      onTap: onSelect,
      child: GestureDetector(
        onTap: onSelect,
        behavior: HitTestBehavior.opaque,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 3),
                    child: AppRadio(on: selected),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: ExcludeSemantics(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(title, style: look.text(weight: const FontWeight(650))),
                          if (price != null) Text(price!, style: small),
                          Text(note, style: small),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
