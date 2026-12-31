// Settings → Tools (the web app's `ToolsSection`): a card for reading sites (`web_fetch`), one per
// tool the person can switch off - "Run JavaScript" (`run_js`, the core's sandbox), "SQL tables"
// (`run_sql`, `sql_tables`, `sql_load_file`), "Files" (the workspace: `features.ts`'
// `workspace`), questions to the person (`ask_user`) - and the approvals. OFF MEANS ABSENT: the
// agent does not get the tool, and the instruction does not name it. Files off deletes nothing:
// the files stay and are back when it is on again.
import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/demo_settings.dart';
import '../settings/look.dart';
import '../settings/site_keys.dart';
import '../settings/sites.dart';
import 'controls.dart';
import 'i18n.dart';
import 'site_key_form.dart';

/// The app's words (`set.tools`, `set.toolsLead`, `set.runJs`, `set.runJsLead`, `set.runSql`,
/// `set.runSqlLead`, `set.workspace`, `set.workspaceLead`).
String get toolsTitle => tr('set.tools');
String get toolsLead => tr('set.toolsLead');
String get runJsName => tr('set.runJs');
String get runJsLead => tr('set.runJsLead');
String get runSqlName => tr('set.runSql');
String get runSqlLead => tr('set.runSqlLead');
String get workspaceName => tr('set.workspace');
String get workspaceLead => tr('set.workspaceLead');

/// The tools that work on a file of the workspace besides the `fs_*` ones (the app's
/// `WORKSPACE_TOOLS`): with Files off, none of them reaches the agent or a helper.
const workspaceTools = [
  'sql_load_file',
  'pdf_to_markdown',
  'vectorize_image',
  'search_files',
  'transcribe_audio',
  'make_voice',
];

/// Whether a tool of this name is one that Files off takes away (the app's `isToolOff` for
/// `workspace`): the workspace's own `fs_*` tools and [workspaceTools].
bool isWorkspaceTool(String name) => name.startsWith('fs_') || workspaceTools.contains(name);

/// [tools] without the workspace's tools when Files is off (the same map when it is on).
Map<String, T> withWorkspace<T>(Map<String, T> tools, {required bool on}) => on
    ? tools
    : {
        for (final e in tools.entries)
          if (!isWorkspaceTool(e.key)) e.key: e.value,
      };

/// What the core would mount itself of the workspace when Files is off (the app's
/// `excludedFor`): its own `transcribe_audio` over the workspace's audio files.
const workspaceExcluded = ['transcribe_audio'];

/// run_js's limits, the app's (`use-app-agent.ts`' `SANDBOX_LIMITS`): small programs, exact
/// results.
const sandboxTimeoutMs = 10000;
const sandboxMemoryLimitBytes = 64 * 1024 * 1024;
const sandboxMaxOutputChars = 8000;
const sandboxMaxCodeChars = 20000;

/// "How you compute", the app's (`instructions.ts`' `computeLines`), by the tools on, and - with
/// Files on - its line for a CSV or JSON file of the workspace (`dataFilesLine`); with both off,
/// nothing. [compact]: a small window's one line (`compactComputeLine`).
String computeInstruction({
  required bool runJs,
  required bool runSql,
  bool files = true,
  bool compact = false,
}) {
  if (!runJs && !runSql) return '';
  if (compact) {
    final sql = runSql && files ? ' A CSV or JSON file: sql_load_file, then run_sql.' : '';
    final rows = runSql ? '; for rows and columns use run_sql' : '';
    final line = runJs
        ? '- For exact or mechanical work (arithmetic, dates, counting, sorting, parsing) run a '
              'small JavaScript program with run_js$rows.'
        : '- For rows and columns use run_sql.';
    return 'How you compute:\n$line Say the result in words.$sql\n';
  }
  const js =
      '- When a result must be exact or the work is mechanical, write a small JavaScript program '
      'and run it with run_js instead of working it out in prose: arithmetic and statistics, dates '
      'and units, counting, sorting, deduplicating and grouping, parsing and transforming JSON, CSV '
      'or text, regular expressions, checking your own answer, generating structured data, batch '
      'work over many items.\n';
  final sql =
      '- For data in rows and columns use run_sql (SQLite in memory; the tables last for the '
      'current task only): joins, GROUP BY, window functions, ranking, pivots, deduplication over '
      'many rows.${runJs ? ' Use run_js for shaping text and JSON and for algorithms. When the '
                'answer matters, check one with the other.' : ''}\n';
  final small = runJs && runSql
      ? '- Keep programs and queries small, print or select only what the answer needs, and never '
            'paste large data back into the chat. Do not run code for what a sentence answers.\n'
      : runJs
      ? '- Keep programs small, print only what the answer needs, and never paste large data back '
            'into the chat. Do not run code for what a sentence answers.\n'
      : '- Keep queries small, select only what the answer needs, and never paste large data back '
            'into the chat. Do not run a query for what a sentence answers.\n';
  final data = runSql && runJs
      ? '- For data in a CSV or JSON file, load it with sql_load_file and query it with run_sql, '
            'or read it in a program with await fs.readFile(path). Do not copy a large file into '
            'the chat or into the code.\n'
      : runSql
      ? '- For data in a CSV or JSON file, load it with sql_load_file and query it with run_sql. '
            'Do not copy a large file into the chat.\n'
      : '- For data in a CSV or JSON file, read it in a program with await fs.readFile(path). Do '
            'not copy a large file into the chat or into the code.\n';
  return 'How you compute:\n${runJs ? js : ''}${runSql ? sql : ''}$small'
      '- Tell the user the result in words; they can open your tool calls to see the code.\n'
      '${files ? data : ''}';
}

/// The lines with SQL on and run_js off.
final sqlInstruction = computeInstruction(runJs: false, runSql: true);

/// The lines with both on (the default).
final computeAllInstruction = computeInstruction(runJs: true, runSql: true);

/// The list "Any" replaced, for the person's way back in the same visit of Settings.
class SitesBefore {
  String hosts = '';
}

/// Reading the web as the settings hold it: the switch, the sites' text, which of them "Always"
/// in a chat added, the sites with keys, and their changes.
typedef WebReading = ({
  bool on,
  String hosts,
  List<String> fromChat,
  SiteAccess access,
  SitesBefore before,
  ValueChanged<bool> onSwitch,
  ValueChanged<String> onHosts,
});

/// The consent mode: the stored value of the chat's own switch.
typedef Approvals = ({String mode, ValueChanged<String> onChanged});

/// Settings → Tools: what the assistant can do by itself, a card each.
class ToolsSection extends StatelessWidget {
  const ToolsSection({
    super.key,
    required this.runJs,
    required this.onRunJs,
    required this.runSql,
    required this.onRunSql,
    required this.workspace,
    required this.onWorkspace,
    required this.approvals,
    this.web,
    this.askUser,
  });
  final bool runJs;
  final ValueChanged<bool> onRunJs;
  final bool runSql;
  final ValueChanged<bool> onRunSql;
  final bool workspace;
  final ValueChanged<bool> onWorkspace;
  final Approvals approvals;

  /// Reading the web and asking the person: null for an agent on a server, which has its own
  /// tools.
  final WebReading? web;
  final ({bool value, ValueChanged<bool> onChanged})? askUser;

  @override
  Widget build(BuildContext context) {
    return KeyedSubtree(
      key: const ValueKey('tools-setting'),
      child: AppSection(
        title: toolsTitle,
        children: [
          Lead(toolsLead),
          if (web case final web?) _ReadingSitesCard(web),
          _ToolRow(id: 'runjs', name: runJsName, lead: runJsLead, value: runJs, onChanged: onRunJs),
          _ToolRow(
            id: 'runsql',
            name: runSqlName,
            lead: runSqlLead,
            value: runSql,
            onChanged: onRunSql,
          ),
          _ToolRow(
            id: 'workspace',
            name: workspaceName,
            lead: workspaceLead,
            value: workspace,
            onChanged: onWorkspace,
          ),
          if (askUser case final ask?)
            _ToolRow(
              id: 'askuser',
              switchKey: const ValueKey('check-askUser'),
              name: tr('set.ask'),
              lead: tr('set.askLead'),
              value: ask.value,
              onChanged: ask.onChanged,
            ),
          _ApprovalsCard(approvals),
        ],
      ),
    );
  }
}

/// A card's name (`h3.across__name.tier__name`: the h3's 1.17em, 650, accent-strong).
Widget _cardName(BuildContext context, String name) {
  final look = DemoLook.read(context);
  return Text(
    name,
    style: look.text(size: 18.72, weight: const FontWeight(650), color: look.accentStrong),
  );
}

/// A tool's card (`section.card.tier`): its name, its switch, a sentence about it.
class _ToolRow extends StatelessWidget {
  const _ToolRow({
    required this.id,
    required this.name,
    required this.lead,
    required this.value,
    required this.onChanged,
    this.switchKey,
    this.below,
  });
  final String id;
  final String name;
  final String lead;
  final bool value;
  final ValueChanged<bool> onChanged;
  final Key? switchKey;

  /// What the card holds under its sentence, with its own space above.
  final Widget? below;

  @override
  Widget build(BuildContext context) {
    return AppCard(
      key: ValueKey('$id-setting'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              children: [
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 18.72),
                    child: _cardName(context, name),
                  ),
                ),
                const SizedBox(width: 12),
                AppSwitch(
                  key: switchKey ?? ValueKey('$id-switch'),
                  value: value,
                  onChanged: onChanged,
                  semanticLabel: name,
                ),
              ],
            ),
          ),
          const SizedBox(height: 6),
          Lead(lead),
          ?below,
        ],
      ),
    );
  }
}

/// Reading sites: the switch, the choice between the listed sites and any, and the list. An
/// empty text of sites means ANY site: only "Any" writes it, so the last site is not removed.
/// Under the list: a site off it is asked about in the chat; one "Always" there added is marked.
///
/// A site of the list can have a key ([SiteKeyForm]): headers sent to that one host. A site with a
/// key is read without being listed, so it has its row here whether the list names it or not -
/// under "Any" in a block of its own. Deleting one asks first: the key goes too. The key of the
/// only listed site goes alone, the site staying, as an empty list would read any site.
class _ReadingSitesCard extends StatefulWidget {
  const _ReadingSitesCard(this.web);
  final WebReading web;

  @override
  State<_ReadingSitesCard> createState() => _ReadingSitesCardState();
}

/// A host as compared: the case and a last dot do not matter.
String _sameHost(String host) => host.toLowerCase().replaceFirst(RegExp(r'\.+$'), '');

class _ReadingSitesCardState extends State<_ReadingSitesCard> {
  String _typed = '';

  /// Why the last change was not made, and the site it was about.
  ({SiteRefusal why, String site})? _said;

  /// The key form open: a site's (by its host), or a new site's ('').
  String? _open;

  List<String> get _sites => egressHostsOf(widget.web.hosts);
  List<SiteKeyRecord> get _keyed => widget.web.access.sites;
  bool _listed(String host) => _sites.any((s) => _sameHost(s) == host);

  void _choose(bool any) {
    if (any == _sites.isEmpty) return;
    final web = widget.web;
    setState(() => _said = null);
    if (any) web.before.hosts = web.hosts;
    final back = web.before.hosts.isEmpty ? defaultEgressAllow : web.before.hosts;
    web.onHosts(any ? '' : back);
  }

  void _add() {
    final typed = _typed.trim();
    if (typed.isEmpty) return;
    final next = addSite(widget.web.hosts, typed);
    final hosts = next.hosts;
    setState(() {
      _said = hosts == null ? (why: next.refused!, site: typed) : null;
      if (hosts != null) _typed = '';
    });
    if (hosts != null) widget.web.onHosts(hosts);
  }

  void _remove(int at) {
    final next = removeSite(widget.web.hosts, at);
    final site = _sites[at];
    setState(() => _said = next == null ? (why: SiteRefusal.last, site: site) : null);
    if (next != null) widget.web.onHosts(next);
  }

  /// A site with a key is deleted only after the person says so again.
  Future<void> _delete(String host) async {
    final onlyListed = _sites.length == 1 && _listed(host);
    final title = tr(onlyListed ? 'set.keyDelete' : 'set.keyDeleteSite');
    final go = await confirmDialog(
      context,
      title: title,
      text: tr(onlyListed ? 'set.keyDeleteLast' : 'set.keyDeleteAsk', {'host': host}),
      confirm: title,
      danger: true,
    );
    if (!go || !mounted) return;
    final web = widget.web;
    setState(() {
      _open = null;
      _said = null;
    });
    // The key first: from here on nothing is sent.
    await web.access.remove(host);
    final at = _sites.indexWhere((s) => _sameHost(s) == host);
    final next = at < 0 ? null : removeSite(web.hosts, at);
    if (next != null) web.onHosts(next);
    // "Any" keeps the list it replaced for the way back: the deleted site leaves that too.
    if (_sites.isEmpty && web.before.hosts.isNotEmpty) {
      web.before.hosts = [
        for (final s in egressHostsOf(web.before.hosts))
          if (_sameHost(s) != host) s,
      ].join(', ');
    }
  }

  String _words(({SiteRefusal why, String site}) said) => switch (said.why) {
    SiteRefusal.secret => tr('set.hostsSecret'),
    SiteRefusal.bad => tr('set.hostBad'),
    SiteRefusal.duplicate => tr('set.hostDuplicate', {'host': said.site}),
    SiteRefusal.full => tr('set.hostsFull'),
    SiteRefusal.last => tr('set.hostLast'),
  };

  SiteKeyForm _form({String? host, SiteKeyRecord? record, bool missing = false}) => SiteKeyForm(
    key: ValueKey('site-key-form-${host ?? ''}'),
    host: host,
    record: record,
    missing: missing,
    access: widget.web.access,
    listed: _sites.isNotEmpty,
    onDone: () => setState(() => _open = null),
    onDelete: record == null ? null : () => unawaited(_delete(record.host)),
  );

  /// A site's row: its name, what is said of it, and its buttons; its key form under it.
  Widget _row(BuildContext context, String site, int? at, SiteKeyRecord? key) {
    final look = DemoLook.read(context);
    final host = _sameHost(site);
    final missing = key != null && !widget.web.access.present.contains(key.host);
    final small = bodyText(look, size: 13, color: look.muted);
    return Container(
      key: ValueKey('site-$site'),
      padding: const EdgeInsets.symmetric(vertical: 8),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: look.border)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          // The buttons go under a name they would squeeze (a narrow screen, large text), and a
          // name longer than the line breaks after a dot, never inside a part.
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            runSpacing: 4,
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    site.replaceAll('.', '.\u200b'),
                    semanticsLabel: site,
                    textDirection: TextDirection.ltr,
                    style: bodyText(look),
                  ),
                  if (widget.web.fromChat.contains(site.toLowerCase()))
                    Text(
                      tr('set.siteFromChat'),
                      key: ValueKey('site-from-chat-$site'),
                      style: small,
                    ),
                  if (key != null)
                    missing
                        ? Text(
                            tr('set.keyMissing'),
                            key: ValueKey('site-key-missing-$site'),
                            style: small.copyWith(color: look.danger),
                          )
                        : Text(
                            tr('set.keyHeaders', {'names': key.headers.join(', ')}),
                            key: ValueKey('site-key-names-$site'),
                            style: small,
                          ),
                  if (key?.write ?? false) Text(tr('set.keyWrites'), style: small),
                ],
              ),
              Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 12,
                runSpacing: 4,
                children: [
                  if (key != null)
                    AppButton(
                      key: ValueKey('site-edit-$site'),
                      small: true,
                      label: tr('mem.edit'),
                      semanticLabel: '${tr('mem.edit')} $site',
                      onPressed: () => setState(() => _open = host),
                    )
                  else if (canHaveKey(host))
                    _KeyLink(
                      key: ValueKey('site-key-add-$site'),
                      label: tr('set.keyAdd'),
                      semanticLabel: '${tr('set.keyAdd')} $site',
                      onPressed: () => setState(() => _open = host),
                    ),
                  AppButton(
                    key: ValueKey('site-remove-$site'),
                    small: true,
                    label: tr('mcp.remove'),
                    semanticLabel: '${tr('mcp.remove')} $site',
                    onPressed: () => key != null ? unawaited(_delete(key.host)) : _remove(at!),
                  ),
                ],
              ),
            ],
          ),
          _unfolding(
            context,
            _open == host ? _form(host: host, record: key, missing: missing) : null,
          ),
        ],
      ),
    );
  }

  /// A part that unfolds and folds, at once when motion is reduced.
  Widget _unfolding(BuildContext context, Widget? child) {
    final motion = ChatMotion.of(context);
    final shown = child ?? const SizedBox(width: double.infinity);
    return motion.move == Duration.zero
        ? shown
        : AnimatedSize(
            duration: motion.move,
            curve: motion.curve,
            alignment: AlignmentDirectional.topStart,
            child: shown,
          );
  }

  Widget _addKeyed() => _KeyLink(
    key: const ValueKey('site-key-add-site'),
    label: tr('set.keyAddSite'),
    inset: false,
    onPressed: () => setState(() => _open = ''),
  );

  Widget _newForm(BuildContext context) => _unfolding(context, _open == '' ? _form() : null);

  Widget _any(BuildContext context) {
    final look = DemoLook.read(context);
    final keyed = _keyed;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        AppNote(tr('set.anySiteWarn'), key: const ValueKey('any-site-warning')),
        if (keyed.isNotEmpty) ...[
          const SizedBox(height: 12),
          Semantics(
            header: true,
            child: Text(
              tr('set.keySites'),
              key: const ValueKey('sites-keyed'),
              style: look.text(size: 16, weight: const FontWeight(650)),
            ),
          ),
          const SizedBox(height: 8),
          for (final key in keyed) _row(context, key.host, null, key),
        ],
        const SizedBox(height: 4),
        Align(alignment: AlignmentDirectional.centerStart, child: _addKeyed()),
        _newForm(context),
      ],
    );
  }

  Widget _list(BuildContext context) {
    final sites = _sites;
    final keyed = _keyed;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (final (at, site) in sites.indexed)
          _row(context, site, at, keyed.where((k) => k.host == _sameHost(site)).firstOrNull),
        for (final key in keyed)
          if (!_listed(key.host)) _row(context, key.host, null, key),
        const SizedBox(height: 6),
        LayoutBuilder(
          builder: (context, box) {
            // The link beside the field where there is room for both, else under the note.
            final beside = box.maxWidth / MediaQuery.textScalerOf(context).scale(1) >= 560;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: TextBox(
                        key: const ValueKey('input-site'),
                        app: true,
                        maxLength: egressAllowMax,
                        keyboardType: TextInputType.url,
                        semanticLabel: tr('set.hosts'),
                        placeholder: tr('set.hosts'),
                        value: _typed,
                        onChanged: (text) => setState(() {
                          _typed = text;
                          _said = null;
                        }),
                        onSubmitted: _add,
                      ),
                    ),
                    const SizedBox(width: 8),
                    AppButton(
                      key: const ValueKey('site-add'),
                      label: tr('mem.add'),
                      onPressed: _add,
                    ),
                    if (beside) ...[const SizedBox(width: 8), _addKeyed()],
                  ],
                ),
                const SizedBox(height: 6),
                Note(
                  '',
                  // A browser reads only what CORS lets it; an app on a device has no such limit.
                  spans: withCode(
                    context,
                    tr(kIsWeb ? 'set.hostsNote' : 'fl.caps.hostsNote'),
                    const {'wildcard': '*.host'},
                  ),
                ),
                if (!beside) Align(alignment: AlignmentDirectional.centerStart, child: _addKeyed()),
              ],
            );
          },
        ),
        if (_said case final said?) ...[
          const SizedBox(height: 6),
          Note(_words(said), key: const ValueKey('site-refused'), tone: NoteTone.warn),
        ],
        const SizedBox(height: 6),
        Note(tr('set.hostsAsk'), key: const ValueKey('site-ask-note')),
        _newForm(context),
      ],
    );
  }

  Widget _choice(BuildContext context) {
    final any = _sites.isEmpty;
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            container: true,
            explicitChildNodes: true,
            label: tr('set.webFetch'),
            child: Wrap(
              spacing: 20,
              children: [
                RadioOption(
                  key: const ValueKey('sites-listed'),
                  label: tr('set.onlyAllowed'),
                  selected: !any,
                  onSelect: () => _choose(false),
                ),
                RadioOption(
                  key: const ValueKey('sites-any'),
                  label: tr('set.anySite'),
                  selected: any,
                  onSelect: () => _choose(true),
                ),
              ],
            ),
          ),
          const SizedBox(height: 6),
          if (any) _any(context) else _list(context),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final choice = widget.web.on ? _choice(context) : null;
    return _ToolRow(
      id: 'webfetch',
      switchKey: const ValueKey('check-egress'),
      name: tr('set.webFetch'),
      lead: tr('set.webFetchLead'),
      value: widget.web.on,
      onChanged: widget.web.onSwitch,
      below: _unfolding(context, choice),
    );
  }
}

/// `.sites__keylink`: a link among the buttons, 40 px to touch, without a button's frame.
class _KeyLink extends StatelessWidget {
  const _KeyLink({
    super.key,
    required this.label,
    required this.onPressed,
    this.semanticLabel,
    this.inset = true,
  });
  final String label;
  final String? semanticLabel;
  final VoidCallback onPressed;

  /// Padding at its sides, as among buttons; a line of its own has none.
  final bool inset;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return ControlSemantics(
      button: true,
      label: semanticLabel ?? label,
      onTap: onPressed,
      child: ChatPressable(
        onPressed: onPressed,
        builder: (context, state) => Container(
          constraints: const BoxConstraints(minHeight: 40),
          padding: EdgeInsets.symmetric(horizontal: inset ? 8 : 0, vertical: 8),
          // As wide as its words: beside a row's buttons, not on a line of its own.
          child: Align(
            alignment: AlignmentDirectional.centerStart,
            widthFactor: 1,
            heightFactor: 1,
            child: Text(
              label,
              style: look
                  .text(
                    size: inset ? 14 : 16,
                    weight: const FontWeight(550),
                    color: look.accentStrong,
                  )
                  .copyWith(
                    decoration: state.hovered || state.focused ? TextDecoration.underline : null,
                    decorationColor: look.accentStrong,
                  ),
            ),
          ),
        ),
      ),
    );
  }
}

/// "Approvals": the chat's consent modes, in its words; the chosen one's sentence under them.
class _ApprovalsCard extends StatelessWidget {
  const _ApprovalsCard(this.approvals);
  final Approvals approvals;

  static String _words(String mode) => switch (mode) {
    'ask-writes' => 'mode.askWrites',
    'ask-all' => 'mode.askAll',
    'read-only' => 'mode.readOnly',
    _ => 'mode.autopilot',
  };

  @override
  Widget build(BuildContext context) {
    final labels = AgentLabels.of(context);
    return AppCard(
      key: const ValueKey('approvals-setting'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          _cardName(context, tr('set.approvals')),
          const SizedBox(height: 8),
          Lead(tr('set.approvalsLead')),
          const SizedBox(height: 6),
          Semantics(
            container: true,
            explicitChildNodes: true,
            label: tr('set.approvals'),
            child: Wrap(
              spacing: 20,
              children: [
                for (final mode in approvalModes)
                  RadioOption(
                    key: ValueKey('approval-$mode'),
                    label: labels.t(_words(mode)),
                    selected: mode == approvals.mode,
                    onSelect: () => approvals.onChanged(mode),
                  ),
              ],
            ),
          ),
          Note(labels.t('${_words(approvals.mode)}Hint'), key: const ValueKey('approvals-hint')),
        ],
      ),
    );
  }
}
