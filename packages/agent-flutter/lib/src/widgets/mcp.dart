// MCP on the person's side: the card of a server's question (`ElicitationPrompt`, a port of the
// React package's) and the servers screen (`McpServersPanel`: add, remove, switch off, connect
// again, sign in, a rule per tool).
//
// The question card's guards (the web card's): everything the SERVER wrote - its message, a
// field's title and description, an option's title, a link - is drawn as plain text under a
// caption that says whose words they are, never as markup; a link is shown in full and opened
// only by the person's tap on "Open" (https, or http on this device; no credentials); what the
// person types lives in the card's own state and goes to `onAnswer` once - not into the agent's
// state, its events or the transcript - and a new question starts from an empty form.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../mcp/elicitation_form.dart';
import '../mcp/mcp_servers.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'parts.dart';

/// Opens a link of URL mode (the host's: `url_launcher`, a browser tab). Called only from the
/// person's tap on "Open", and only for an address [elicitationLink] says may be opened.
typedef OpenElicitationLink = Future<void> Function(Uri url);

/// A server's question: a form to fill in or a link to open, one at a time, with a count; and
/// the questions nobody answered (a timeout, a stopped run, a cap), said so.
class ElicitationPrompt extends StatefulWidget {
  const ElicitationPrompt({
    super.key,
    required this.elicitations,
    required this.onAnswer,
    this.outcomes = const [],
    this.showOutcomes = true,
    this.showExpiry = true,
    this.onOpenLink,
  });

  /// The questions waiting (`McpServers.pendingElicitations`).
  final List<PendingElicitation> elicitations;

  /// The person's decision; the values go here and nowhere else.
  final void Function(String id, McpElicitationResult result) onAnswer;

  /// The run's questions as the reducer keeps them (`AgentSnapshot.elicitations`).
  final List<ElicitationView> outcomes;
  final bool showOutcomes;
  final bool showExpiry;
  final OpenElicitationLink? onOpenLink;

  @override
  State<ElicitationPrompt> createState() => _ElicitationPromptState();
}

class _ElicitationPromptState extends State<ElicitationPrompt> {
  final _dismissed = <String>{};
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _schedule();
  }

  @override
  void didUpdateWidget(ElicitationPrompt old) {
    super.didUpdateWidget(old);
    _schedule();
  }

  void _schedule() {
    final wants = widget.showExpiry && widget.elicitations.any((e) => e.expiresAt != null);
    if (wants && _tick == null) {
      _tick = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() {});
      });
    } else if (!wants) {
      _tick?.cancel();
      _tick = null;
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final automatic = widget.showOutcomes
        ? [
            for (final o in widget.outcomes)
              if (o.automatic && o.status != 'pending' && !_dismissed.contains(o.id)) o,
          ]
        : const <ElicitationView>[];
    final current = widget.elicitations.isEmpty ? null : widget.elicitations.first;
    if (current == null && automatic.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final o in automatic)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(8)),
            child: Semantics(
              liveRegion: true,
              child: ChatCard(
                accent: t.warn,
                padding: EdgeInsets.only(left: t.gap(12)),
                child: Row(
                  children: [
                    Icon(Icons.error_outline, size: 16, color: t.warn),
                    SizedBox(width: t.gap(6)),
                    Expanded(
                      child: Text(
                        l.t('elicitAutomatic', {
                          'server': o.server,
                          'reason': l.t('elicitReason.${elicitationReasonKey(o.reason)}'),
                        }),
                        style: t.text(size: t.fontSize * 0.9),
                      ),
                    ),
                    ChatIconButton(
                      icon: Icons.close,
                      tooltip: l.t('dismiss'),
                      onPressed: () => setState(() => _dismissed.add(o.id)),
                    ),
                  ],
                ),
              ),
            ),
          ),
        if (current != null)
          _QuestionCard(
            // Keyed by the question: the next one starts from an empty form.
            key: ValueKey('elicit-${current.id}'),
            pending: current,
            total: widget.elicitations.length,
            showExpiry: widget.showExpiry,
            onAnswer: (r) => widget.onAnswer(current.id, r),
            onOpenLink: widget.onOpenLink,
          ),
      ],
    );
  }
}

class _QuestionCard extends StatefulWidget {
  const _QuestionCard({
    super.key,
    required this.pending,
    required this.total,
    required this.showExpiry,
    required this.onAnswer,
    this.onOpenLink,
  });
  final PendingElicitation pending;
  final int total;
  final bool showExpiry;
  final void Function(McpElicitationResult result) onAnswer;
  final OpenElicitationLink? onOpenLink;

  @override
  State<_QuestionCard> createState() => _QuestionCardState();
}

class _QuestionCardState extends State<_QuestionCard> {
  late Map<String, Object> _draft;
  final _text = <String, TextEditingController>{};
  Map<String, ElicitationIssue>? _issues;
  bool _opened = false;
  bool _answered = false;

  McpElicitationRequest get _r => widget.pending.request;

  @override
  void initState() {
    super.initState();
    _draft = elicitationInitialDraft(_r.requestedSchema);
    for (final f in elicitationFields(_r.requestedSchema)) {
      final v = _draft[f.name];
      if (v is String) _text[f.name] = TextEditingController(text: v);
    }
  }

  @override
  void dispose() {
    // What was typed goes with the card.
    for (final c in _text.values) {
      c.clear();
      c.dispose();
    }
    _draft = const {};
    super.dispose();
  }

  void _answer(McpElicitationResult result) {
    if (_answered) return;
    _answered = true;
    widget.onAnswer(result);
  }

  void _change(String name, Object value) {
    setState(() {
      _draft = {..._draft, name: value};
      if (_issues != null) {
        final o = elicitationFormAnswer(_r.requestedSchema, _draft);
        _issues = o.ok ? const {} : o.issues;
      }
    });
  }

  void _submit() {
    final o = elicitationFormAnswer(_r.requestedSchema, _draft);
    if (o.ok) {
      _answer(McpElicitationResult.accept(o.content));
    } else {
      setState(() => _issues = o.issues);
    }
  }

  Widget _serverText(AgentChatTheme t, AgentLabels l, List<Widget> children) => Container(
    padding: EdgeInsets.all(t.gap(10)),
    decoration: BoxDecoration(
      border: Border(left: BorderSide(color: t.border, width: 3)),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          l.t('elicitFrom', {'server': _r.server}),
          style: t.text(size: t.fontSize * 0.82, color: t.muted),
        ),
        if (_r.message.isNotEmpty) ...[
          SizedBox(height: t.gap(4)),
          // The server's words: plain text.
          Text(_r.message, style: t.text()),
        ],
        ...children,
      ],
    ),
  );

  Widget _field(AgentChatTheme t, AgentLabels l, ElicitationField f) {
    final issue = _issues?[f.name];
    final error = issue == null
        ? null
        : l.t('elicitErr.${issue.kind}', {
            'field': f.label,
            'limit': issue.limit == null ? '' : issue.limit!,
          });
    final label = f.required ? '${f.label} * (${l.t('elicitRequired')})' : f.label;
    final hint = f.description == null
        ? null
        : Text(
            f.description!,
            style: t.text(size: t.fontSize * 0.82, color: t.muted),
          );
    final errorText = error == null
        ? null
        : Semantics(
            liveRegion: true,
            child: Text(
              error,
              style: t.text(size: t.fontSize * 0.82, color: t.danger),
            ),
          );
    Widget body;
    switch (f.control) {
      case ElicitationControl.checkbox:
        body = CheckboxListTile(
          value: _draft[f.name] == true,
          onChanged: (v) => _change(f.name, v == true),
          title: Text(label, style: t.text()),
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          dense: true,
          minTileHeight: minTarget,
        );
      case ElicitationControl.multiselect:
        final picked = (_draft[f.name] as List?)?.cast<String>() ?? const <String>[];
        body = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              header: true,
              child: Text(label, style: t.text(weight: FontWeight.w600)),
            ),
            for (final o in f.options ?? const <ElicitationOption>[])
              CheckboxListTile(
                value: picked.contains(o.value),
                onChanged: (v) => _change(f.name, [
                  for (final x in picked)
                    if (x != o.value) x,
                  if (v == true) o.value,
                ]),
                title: Text(o.label, style: t.text()),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                dense: true,
                minTileHeight: minTarget,
              ),
          ],
        );
      case ElicitationControl.select:
        final value = '${_draft[f.name] ?? ''}';
        body = DropdownButtonFormField<String>(
          initialValue: value.isEmpty ? null : value,
          isExpanded: true,
          decoration: InputDecoration(
            labelText: label,
            border: const OutlineInputBorder(),
            isDense: true,
          ),
          hint: Text(l.t('elicitChoose'), style: t.text(color: t.muted)),
          items: [
            for (final o in f.options ?? const <ElicitationOption>[])
              DropdownMenuItem(
                value: o.value,
                child: Text(o.label, overflow: TextOverflow.ellipsis, style: t.text()),
              ),
          ],
          onChanged: (v) => _change(f.name, v ?? ''),
        );
      default:
        final controller = _text.putIfAbsent(f.name, TextEditingController.new);
        body = TextField(
          controller: controller,
          style: t.text(),
          autocorrect: false,
          enableSuggestions: false,
          keyboardType: switch (f.control) {
            ElicitationControl.email => TextInputType.emailAddress,
            ElicitationControl.url => TextInputType.url,
            ElicitationControl.number => TextInputType.numberWithOptions(
              signed: true,
              decimal: f.schema['type'] != 'integer',
            ),
            ElicitationControl.date || ElicitationControl.datetime => TextInputType.datetime,
            _ => TextInputType.text,
          },
          decoration: InputDecoration(
            labelText: label,
            hintText: switch (f.control) {
              ElicitationControl.date => 'YYYY-MM-DD',
              ElicitationControl.datetime => 'YYYY-MM-DDTHH:MM',
              _ => null,
            },
            isDense: true,
            border: const OutlineInputBorder(),
          ),
          onChanged: (v) => _change(f.name, v),
          onSubmitted: (_) => _submit(),
        );
    }
    return Padding(
      key: ValueKey('elicit-field-${f.name}'),
      padding: EdgeInsets.only(top: t.gap(10)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [body, ?hint, ?errorText],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final r = _r;
    final expires = widget.pending.expiresAt;
    final left = expires == null
        ? null
        : Duration(milliseconds: expires - DateTime.now().millisecondsSinceEpoch);
    final head = Semantics(
      liveRegion: true,
      child: Wrap(
        spacing: t.gap(6),
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Icon(Icons.help_outline, size: 16, color: t.accent),
          Text(l.t('elicitLead', {'server': r.server}), style: t.text(weight: FontWeight.w600)),
          Text(l.t('elicitDuring'), style: t.text(color: t.muted)),
          Text(r.tool, style: t.text(mono: true, size: t.fontSize * 0.9)),
          if (widget.total > 1)
            Text(
              l.t('elicitCount', {'index': 1, 'total': widget.total}),
              style: t.text(size: t.fontSize * 0.82, color: t.muted),
            ),
        ],
      ),
    );
    final expiry = widget.showExpiry
        ? Padding(
            padding: EdgeInsets.only(top: t.gap(4)),
            child: Text(
              left == null
                  ? l.t('elicitExpires')
                  : l.t('elicitExpiresIn', {'time': formatCountdown(left)}),
              style: t.text(size: t.fontSize * 0.8, color: t.muted),
            ),
          )
        : null;
    final decline = ChatButton(
      label: l.t('elicitDecline'),
      minHeight: 40,
      padding: _elicitAction,
      onPressed: () => _answer(const McpElicitationResult.decline()),
    );
    final cancel = ChatButton(
      label: l.t('cancel'),
      minHeight: 40,
      padding: _elicitAction,
      onPressed: () => _answer(const McpElicitationResult.cancel()),
    );
    List<Widget> body;
    if (r.mode == 'url') {
      final link = elicitationLink(r.url);
      body = [
        _serverText(t, l, [
          SizedBox(height: t.gap(8)),
          Text(l.t('elicitUrlLead', {'server': r.server}), style: t.text(color: t.muted)),
          Text(link.host.isEmpty ? '—' : link.host, style: t.text(weight: FontWeight.w700)),
          Text(
            l.t('elicitUrlFull'),
            style: t.text(size: t.fontSize * 0.82, color: t.muted),
          ),
          SelectableText(link.href, style: t.text(mono: true, size: t.fontSize * 0.86)),
        ]),
        if (!link.openable) Text(l.t('elicitUrlRefused'), style: t.text(color: t.danger)),
        if (_opened) Semantics(liveRegion: true, child: Text(l.t('elicitOpened'), style: t.text())),
        SizedBox(height: t.gap(8)),
        Wrap(
          spacing: t.gap(8),
          runSpacing: t.gap(6),
          children: [
            if (link.openable && widget.onOpenLink != null)
              ChatButton(
                label: l.t('elicitOpen'),
                minHeight: 40,
                padding: _elicitAction,
                icon: Icons.open_in_new,
                filled: !_opened,
                onPressed: () async {
                  await widget.onOpenLink!(Uri.parse(link.href));
                  if (mounted) setState(() => _opened = true);
                },
              ),
            if (link.openable && _opened)
              ChatButton(
                label: l.t('elicitUrlDone'),
                minHeight: 40,
                padding: _elicitAction,
                filled: true,
                onPressed: () => _answer(const McpElicitationResult.accept()),
              ),
            decline,
            cancel,
          ],
        ),
      ];
    } else {
      final fields = elicitationFields(r.requestedSchema);
      final wrong = _issues?.length ?? 0;
      body = [
        _serverText(t, l, [for (final f in fields) _field(t, l, f)]),
        if (wrong > 0)
          Padding(
            padding: EdgeInsets.only(top: t.gap(6)),
            child: Text(l.n('elicitFix', wrong), style: t.text(color: t.danger)),
          ),
        SizedBox(height: t.gap(8)),
        Wrap(
          spacing: t.gap(8),
          runSpacing: t.gap(6),
          children: [
            ChatButton(
              label: l.t('elicitSubmit'),
              filled: true,
              minHeight: 40,
              padding: _elicitAction,
              onPressed: _submit,
            ),
            decline,
            cancel,
          ],
        ),
      ];
    }
    return Semantics(
      container: true,
      label: l.t('elicitTitle'),
      child: ChatCard(
        accent: t.accent,
        child: Shortcuts(
          shortcuts: const {SingleActivator(LogicalKeyboardKey.escape): DismissIntent()},
          child: Actions(
            actions: {
              DismissIntent: CallbackAction<DismissIntent>(
                onInvoke: (_) => _answer(const McpElicitationResult.cancel()),
              ),
            },
            // The check boxes paint their ink here, over the card's colour.
            child: Material(
              type: MaterialType.transparency,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  head,
                  ?expiry,
                  SizedBox(height: t.gap(8)),
                  ...body,
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ── the servers screen ───────────────────────────────────────────────────

/// The person's MCP servers: each with its state, tools and a rule per tool; add one (a name,
/// an https address, the protocol, no authorization / a header kept in the vault / OAuth).
class McpServersPanel extends StatelessWidget {
  const McpServersPanel({
    super.key,
    required this.servers,
    this.showAdd = true,
    this.showTitle = true,
    this.offerApps = false,
  });
  final McpServers servers;
  final bool showAdd;

  /// Offer the switch of a server's MCP Apps (only where the app hosts them: a sandbox page, an
  /// `McpAppHost` in its `AgentChat`). Default false.
  final bool offerApps;

  /// The screen's heading (off under an app bar that says it).
  final bool showTitle;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: servers,
    builder: (context, _) {
      final t = AgentChatTheme.of(context);
      final l = AgentLabels.of(context);
      final list = servers.servers;
      return ListView(
        padding: EdgeInsets.all(t.gap(12)),
        children: [
          if (showTitle) ...[
            Semantics(
              header: true,
              child: Text(
                l.t('mcpTitle'),
                style: t.text(size: t.fontSize * 1.2, weight: FontWeight.w700),
              ),
            ),
            SizedBox(height: t.gap(8)),
          ],
          if (list.isEmpty) Text(l.t('mcpEmpty'), style: t.text(color: t.muted)),
          for (final s in list)
            Padding(
              padding: EdgeInsets.only(bottom: t.gap(10)),
              child: _ServerCard(servers: servers, view: s),
            ),
          if (showAdd) ...[
            SizedBox(height: t.gap(8)),
            McpServerForm(servers: servers, offerApps: offerApps),
          ],
        ],
      );
    },
  );
}

class _ServerCard extends StatelessWidget {
  const _ServerCard({required this.servers, required this.view});
  final McpServers servers;
  final McpServerView view;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final s = view.spec;
    final statusColor = switch (view.status) {
      McpServerStatus.connected => t.ok,
      McpServerStatus.error => t.danger,
      McpServerStatus.needsAuthorization => t.warn,
      _ => t.muted,
    };
    final changed = servers.changed.contains(s.name);
    return ChatCard(
      key: ValueKey('mcp-server-${s.name}'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(s.name, style: t.text(weight: FontWeight.w700)),
                    Text(
                      s.url,
                      style: t.text(size: t.fontSize * 0.82, color: t.muted, mono: true),
                      overflow: TextOverflow.ellipsis,
                    ),
                    Text(
                      [
                        l.t('mcpStatus.${view.status.name}'),
                        if (view.protocol != null) view.protocol!.version,
                        if (view.spec.transport == 'sse') l.t('mcpTransport.sse'),
                        if (view.status == McpServerStatus.connected)
                          l.n('mcpTools', view.tools.length),
                        if (view.skillCount > 0) l.t('mcpSkillsCount', {'count': view.skillCount}),
                      ].join(' · '),
                      style: t.text(size: t.fontSize * 0.86, color: statusColor),
                    ),
                  ],
                ),
              ),
              Semantics(
                toggled: s.enabled,
                label: l.t('mcpEnabled'),
                child: Switch(
                  value: s.enabled,
                  onChanged: (v) => unawaited(servers.setEnabled(s.name, v)),
                ),
              ),
            ],
          ),
          if (view.error != null)
            Padding(
              padding: EdgeInsets.only(top: t.gap(4)),
              // The core's words (with the server's inside): plain text.
              child: Text(
                view.error!,
                style: t.text(size: t.fontSize * 0.86, color: t.danger),
                maxLines: 4,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          if (view.hasHeaders)
            Text(
              l.t('mcpHeadersKept'),
              style: t.text(size: t.fontSize * 0.82, color: t.muted),
            ),
          if (changed)
            Text(
              l.t('mcpToolsChanged'),
              style: t.text(size: t.fontSize * 0.86, color: t.warn),
            ),
          SizedBox(height: t.gap(6)),
          Wrap(
            spacing: t.gap(8),
            runSpacing: t.gap(6),
            children: [
              if (s.auth == McpAuthKind.oauth && view.status == McpServerStatus.needsAuthorization)
                ChatButton(
                  label: l.t('mcpSignIn'),
                  filled: true,
                  icon: Icons.login,
                  onPressed: () => unawaited(servers.signIn(s.name).catchError((Object _) {})),
                ),
              if (changed)
                ChatButton(
                  label: l.t('mcpRefresh'),
                  onPressed: () => unawaited(servers.refresh(s.name)),
                ),
              if (s.enabled)
                ChatButton(
                  label: l.t('mcpReconnect'),
                  icon: Icons.refresh,
                  onPressed: () => unawaited(servers.reconnect(s.name)),
                ),
              if (s.auth == McpAuthKind.oauth && view.status == McpServerStatus.connected)
                ChatButton(
                  label: l.t('mcpSignOut'),
                  onPressed: () => unawaited(servers.signOut(s.name)),
                ),
              ChatButton(
                label: l.t('mcpRemove'),
                danger: true,
                icon: Icons.delete_outline,
                onPressed: () => unawaited(servers.remove(s.name)),
              ),
            ],
          ),
          if (view.tools.isNotEmpty) ...[
            SizedBox(height: t.gap(8)),
            for (final tool in view.tools) _ToolRow(servers: servers, spec: s, tool: tool),
          ],
        ],
      ),
    );
  }
}

class _ToolRow extends StatelessWidget {
  const _ToolRow({required this.servers, required this.spec, required this.tool});
  final McpServers servers;
  final McpServerSpec spec;
  final McpListedTool tool;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final rule = spec.toolPermissions[tool.key];
    final value = rule == null
        ? 'default'
        : switch (rule) {
            ToolPermission.allow => 'allow',
            ToolPermission.ask => 'ask',
            ToolPermission.deny => 'deny',
          };
    return Padding(
      key: ValueKey('mcp-tool-${tool.key}'),
      padding: EdgeInsets.only(top: t.gap(6)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: t.gap(6),
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              // The server's name and words for its tool: plain text.
              Text(tool.title ?? tool.name, style: t.text(weight: FontWeight.w600)),
              Text(
                tool.key,
                style: t.text(mono: true, size: t.fontSize * 0.8, color: t.muted),
              ),
              if (tool.readOnly)
                Text(
                  l.t('mcpReadOnly'),
                  style: t.text(size: t.fontSize * 0.8, color: t.ok),
                ),
              if (tool.destructive)
                Text(
                  l.t('mcpDestructive'),
                  style: t.text(size: t.fontSize * 0.8, color: t.warn),
                ),
            ],
          ),
          if (tool.description.isNotEmpty)
            Text(
              tool.description,
              style: t.text(size: t.fontSize * 0.86, color: t.muted),
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
            ),
          if (tool.mounted) SizedBox(height: t.gap(10)),
          if (tool.mounted)
            DropdownButtonFormField<String>(
              initialValue: value,
              isExpanded: true,
              decoration: InputDecoration(
                labelText: l.t('mcpPermission'),
                isDense: true,
                border: const OutlineInputBorder(),
              ),
              items: [
                for (final v in const ['default', 'allow', 'ask', 'deny'])
                  DropdownMenuItem(
                    value: v,
                    child: Text(l.t('mcpPermission.$v'), style: t.text()),
                  ),
              ],
              onChanged: (v) => unawaited(
                servers.setToolPermission(spec.name, tool.key, switch (v) {
                  'allow' => ToolPermission.allow,
                  'ask' => ToolPermission.ask,
                  'deny' => ToolPermission.deny,
                  _ => null,
                }),
              ),
            ),
        ],
      ),
    );
  }
}

/// The form that adds a server. A header's value goes straight to the vault (`McpServers.add`)
/// and is cleared from the form when saved.
class McpServerForm extends StatefulWidget {
  const McpServerForm({super.key, required this.servers, this.offerApps = false});
  final McpServers servers;

  /// Offer the switch of the server's MCP Apps (off by default).
  final bool offerApps;

  @override
  State<McpServerForm> createState() => _McpServerFormState();
}

class _McpServerFormState extends State<McpServerForm> {
  final _name = TextEditingController();
  final _url = TextEditingController();
  final _header = TextEditingController(text: 'Authorization');
  final _value = TextEditingController();
  String _protocol = 'legacy';
  String _transport = 'streamable-http';
  McpAuthKind _auth = McpAuthKind.none;
  bool _skills = false;
  bool _skillsDynamic = false;
  bool _apps = false;
  String? _error;

  @override
  void dispose() {
    _value.clear();
    for (final c in [_name, _url, _header, _value]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final name = _name.text.trim();
    final url = _url.text.trim();
    try {
      await widget.servers.add(
        McpServerSpec(
          name: name,
          url: url,
          protocol: _transport == 'sse' ? 'legacy' : _protocol,
          transport: _transport,
          auth: _auth,
          // Skills need 2026-07-28: never with the 2025-only choices.
          skills: _skills && _transport != 'sse' && _protocol != 'legacy',
          skillsDynamic: _skills && _skillsDynamic && _transport != 'sse' && _protocol != 'legacy',
          apps: widget.offerApps && _apps,
        ),
        headers: _auth == McpAuthKind.headers && _value.text.isNotEmpty
            ? {_header.text.trim(): _value.text}
            : null,
      );
      if (!mounted) return;
      setState(() {
        _error = null;
        _name.clear();
        _url.clear();
        _value.clear();
      });
    } catch (e) {
      if (mounted) setState(() => _error = errorMessage(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    InputDecoration deco(String label) =>
        InputDecoration(labelText: label, isDense: true, border: const OutlineInputBorder());
    final gap = SizedBox(height: t.gap(8));
    return ChatCard(
      key: const ValueKey('mcp-add'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            header: true,
            child: Text(l.t('mcpAdd'), style: t.text(weight: FontWeight.w700)),
          ),
          gap,
          TextField(controller: _name, decoration: deco(l.t('mcpName')), style: t.text()),
          gap,
          TextField(
            controller: _url,
            decoration: deco(l.t('mcpUrl')),
            keyboardType: TextInputType.url,
            autocorrect: false,
            style: t.text(),
          ),
          gap,
          DropdownButtonFormField<String>(
            key: const ValueKey('mcp-transport'),
            initialValue: _transport,
            isExpanded: true,
            decoration: deco(l.t('mcpTransport')),
            items: [
              for (final p in mcpHttpTransports)
                DropdownMenuItem(
                  value: p,
                  child: Text(l.t('mcpTransport.$p'), style: t.text()),
                ),
            ],
            onChanged: (v) => setState(() => _transport = v ?? 'streamable-http'),
          ),
          gap,
          // HTTP+SSE has no 2026-07-28 form: the protocol is the 2025 revisions there.
          if (_transport != 'sse')
            DropdownButtonFormField<String>(
              initialValue: _protocol,
              isExpanded: true,
              decoration: deco(l.t('mcpProtocol')),
              items: [
                for (final p in mcpProtocolModes)
                  DropdownMenuItem(
                    value: p,
                    child: Text(p, style: t.text()),
                  ),
              ],
              onChanged: (v) => setState(() => _protocol = v ?? 'legacy'),
            ),
          // A server's skills: the Skills extension is written against 2026-07-28.
          if (_transport != 'sse' && _protocol != 'legacy')
            Material(
              type: MaterialType.transparency,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  CheckboxListTile(
                    key: const ValueKey('mcp-skills'),
                    value: _skills,
                    onChanged: (v) => setState(() => _skills = v == true),
                    title: Text(l.t('mcpSkills'), style: t.text()),
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    dense: true,
                    minTileHeight: minTarget,
                  ),
                  if (_skills)
                    CheckboxListTile(
                      key: const ValueKey('mcp-skills-dynamic'),
                      value: _skillsDynamic,
                      onChanged: (v) => setState(() => _skillsDynamic = v == true),
                      title: Text(l.t('mcpSkillsDynamic'), style: t.text()),
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      dense: true,
                      minTileHeight: minTarget,
                    ),
                ],
              ),
            ),
          if (widget.offerApps)
            Material(
              type: MaterialType.transparency,
              child: CheckboxListTile(
                key: const ValueKey('mcp-apps'),
                value: _apps,
                onChanged: (v) => setState(() => _apps = v == true),
                title: Text(l.t('mcpApps'), style: t.text()),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                dense: true,
                minTileHeight: minTarget,
              ),
            ),
          gap,
          DropdownButtonFormField<McpAuthKind>(
            initialValue: _auth,
            isExpanded: true,
            decoration: deco(l.t('mcpAuth')),
            items: [
              for (final k in McpAuthKind.values)
                // Enterprise sign-in is the app's configuration: offered only when it has one.
                if (k != McpAuthKind.enterprise || widget.servers.enterpriseProvider != null)
                  DropdownMenuItem(
                    value: k,
                    child: Text(l.t('mcpAuth.${k.name}'), style: t.text()),
                  ),
            ],
            onChanged: (v) => setState(() => _auth = v ?? McpAuthKind.none),
          ),
          if (_auth == McpAuthKind.headers) ...[
            gap,
            TextField(controller: _header, decoration: deco(l.t('mcpHeaderName')), style: t.text()),
            gap,
            TextField(
              controller: _value,
              obscureText: true,
              autocorrect: false,
              enableSuggestions: false,
              decoration: deco(l.t('mcpHeaderValue')),
              style: t.text(),
            ),
          ],
          if (_error != null) ...[
            gap,
            Semantics(
              liveRegion: true,
              child: Text(_error!, style: t.text(color: t.danger)),
            ),
          ],
          gap,
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: ChatButton(label: l.t('mcpSave'), filled: true, onPressed: _save),
          ),
        ],
      ),
    );
  }
}

// `.awr-elicit__actions .awr-btn`: 40 px at least, 14 px at its sides.
const _elicitAction = EdgeInsets.symmetric(horizontal: 14);
