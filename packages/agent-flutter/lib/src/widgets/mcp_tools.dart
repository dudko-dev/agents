// A connected server's tools and the person's permission for them (the web app's MCP card): one
// picker for all of them, the tools in their groups, a filter for a long list, a row per tool.

part of 'mcp.dart';

/// A tool that may destroy data: MCP's `destructiveHint`, which means something only for a tool
/// that is not read-only.
bool _destroys(McpListedTool tool) => tool.destructive && !tool.readOnly;

/// The groups a server's tools are in, the risk first: each tool in one, the first that fits.
const _toolGroups = ['app', 'write', 'interactive', 'read'];

String _groupOf(McpListedTool tool) => !tool.mounted
    ? 'app'
    : !tool.readOnly
    ? 'write'
    : tool.app != null
    ? 'interactive'
    : 'read';

/// A group with more tools than this starts closed (its picker works while it is closed).
const _openUpTo = 15;

/// A server that lists more tools than this gets the name filter.
const _filterFrom = 20;

const _choices = ['default', 'allow', 'ask', 'deny'];

String _choiceOf(ToolPermission? permission) => switch (permission) {
  null => 'default',
  ToolPermission.allow => 'allow',
  ToolPermission.ask => 'ask',
  ToolPermission.deny => 'deny',
};

ToolPermission? _permissionOf(String choice) => switch (choice) {
  'allow' => ToolPermission.allow,
  'ask' => ToolPermission.ask,
  'deny' => ToolPermission.deny,
  _ => null,
};

/// What a call can come to, in the order it is counted.
const _effects = ['runs', 'asks', 'blocked'];

/// What happens now to a call of [tool] - the assistant's and its app's alike - as the agent's
/// gate decides it: the person's rule for its key, else [mode].
String _effectOf(McpServers servers, McpListedTool tool, ToolApprovalMode mode) =>
    switch (decideToolPermission(
      toolName: tool.key,
      readOnly: tool.readOnly,
      mode: mode,
      rules: servers.toolRules,
    )) {
      ToolPermission.allow => 'runs',
      ToolPermission.ask => 'asks',
      ToolPermission.deny => 'blocked',
    };

/// The line of one tool or of several under [mode]: for the assistant (the tools it is offered)
/// and for their app (the tools it may call), with how many of each when they differ. Empty
/// without a mode, and for a tool neither of them can call.
String _effectsLine(
  AgentLabels l,
  McpServers servers,
  List<McpListedTool> tools,
  ToolApprovalMode? mode,
) {
  if (mode == null) return '';
  String what(List<McpListedTool> of) {
    final counts = <String, int>{};
    for (final tool in of) {
      counts.update(_effectOf(servers, tool, mode), (n) => n + 1, ifAbsent: () => 1);
    }
    if (counts.length == 1) return l.t('mcpEffect.${counts.keys.single}');
    return [
      for (final effect in _effects)
        if (counts[effect] case final count?)
          l.t('mcpGroupEffectCount', {'what': l.t('mcpEffect.$effect'), 'count': count}),
    ].join(', ');
  }

  final model = [
    for (final tool in tools)
      if (tool.mounted) tool,
  ];
  final app = [
    for (final tool in tools)
      if (tool.appCallable) tool,
  ];
  return [
    if (model.isNotEmpty) l.t('mcpNowAssistant', {'what': what(model)}),
    if (app.isNotEmpty) l.t('mcpNowApp', {'what': what(app)}),
  ].join(' · ');
}

/// "All tools", then each group with its picker and its tools. The filter narrows the rows and
/// nothing else: a picker still sets every tool of its group, or of the server.
class _ToolsPanel extends StatefulWidget {
  const _ToolsPanel({required this.servers, required this.spec, required this.tools, this.mode});
  final McpServers servers;
  final McpServerSpec spec;
  final List<McpListedTool> tools;
  final ToolApprovalMode? mode;

  @override
  State<_ToolsPanel> createState() => _ToolsPanelState();
}

class _ToolsPanelState extends State<_ToolsPanel> {
  final _filter = TextEditingController();

  /// The groups opened or closed by hand (or opened by the filter).
  final _open = <String, bool>{};

  @override
  void dispose() {
    _filter.dispose();
    super.dispose();
  }

  /// By the tool's name, the name the assistant sees (without the server's) or its title.
  bool _matches(McpListedTool tool, String needle) {
    final prefix = '${widget.spec.name}__';
    final key = tool.key.startsWith(prefix) ? tool.key.substring(prefix.length) : tool.key;
    return tool.name.toLowerCase().contains(needle) ||
        key.toLowerCase().contains(needle) ||
        (tool.title?.toLowerCase().contains(needle) ?? false);
  }

  void _filtered(String text) {
    final needle = text.trim().toLowerCase();
    setState(() {
      if (needle.isEmpty) return;
      // A group the filter finds a tool in opens; none is closed by it.
      for (final tool in widget.tools) {
        if (_matches(tool, needle)) _open[_groupOf(tool)] = true;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final tools = widget.tools;
    final note = t.text(size: t.fontSize * 0.86, color: t.muted);
    final needle = tools.length > _filterFrom ? _filter.text.trim().toLowerCase() : '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(height: t.gap(6)),
        Text(l.t('mcpGroupsNote'), style: note),
        if (tools.isNotEmpty)
          _PermissionPicker(
            servers: widget.servers,
            spec: widget.spec,
            kind: 'all',
            heading: l.t('mcpGroupHead', {'group': l.t('mcpGroup.all'), 'count': tools.length}),
            label: l.t('mcpPermissionForAll', {'name': widget.spec.name}),
            tools: tools,
            mode: widget.mode,
          ),
        if (tools.length > _filterFrom) ...[
          SizedBox(height: t.gap(14)),
          _McpField(
            label: l.t('mcpFilter'),
            child: ChatTextField(
              key: const ValueKey('mcp-filter'),
              controller: _filter,
              semanticLabel: l.t('mcpFilter'),
              onChanged: _filtered,
              minHeight: minTarget,
              fontSize: 16,
            ),
          ),
          const SizedBox(height: 4),
          Text(l.t('mcpFilterNote'), style: note),
        ],
        for (final group in _toolGroups)
          if ([
                for (final tool in tools)
                  if (_groupOf(tool) == group) tool,
              ]
              case final members when members.isNotEmpty)
            _group(context, group, members, needle),
        // Permissions kept for tools the server does not list now.
        if (widget.servers.unlistedChoices(widget.spec.name) case final kept
            when kept.isNotEmpty) ...[
          SizedBox(height: t.gap(14)),
          Text(l.t('mcpPermissionKept', {'count': kept.length}), style: note),
          const SizedBox(height: 6),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: ChatButton(
              key: const ValueKey('mcp-forget'),
              label: l.t('mcpPermissionForget'),
              minHeight: 36,
              fontSize: 14,
              onPressed: () => unawaited(widget.servers.forgetUnlisted(widget.spec.name)),
            ),
          ),
        ],
      ],
    );
  }

  Widget _group(BuildContext context, String group, List<McpListedTool> members, String needle) {
    final l = AgentLabels.of(context);
    final name = l.t('mcpGroup.$group');
    final shown = needle.isEmpty
        ? members
        : [
            for (final tool in members)
              if (_matches(tool, needle)) tool,
          ];
    final open = _open[group] ?? members.length <= _openUpTo;
    return Column(
      key: ValueKey('mcp-group-$group'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _PermissionPicker(
          servers: widget.servers,
          spec: widget.spec,
          kind: group,
          heading: l.t('mcpGroupHead', {'group': name, 'count': members.length}),
          label: l.t('mcpPermissionForGroup', {'group': name}),
          tools: members,
          mode: widget.mode,
        ),
        const SizedBox(height: 4),
        ChatDisclosure(
          key: ValueKey('mcp-group-list-$group'),
          open: open,
          onToggle: (now) => setState(() => _open[group] = now),
          summary: Text(
            needle.isEmpty
                ? l.t('mcpGroupList')
                : l.t('mcpGroupShown', {'shown': shown.length, 'count': members.length}),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final tool in shown)
                _ToolRow(
                  // Keyed: a warning open on a row stays with its tool.
                  key: ValueKey('mcp-row-${tool.key}'),
                  servers: widget.servers,
                  spec: widget.spec,
                  tool: tool,
                  mode: widget.mode,
                ),
            ],
          ),
        ),
      ],
    );
  }
}

/// The permission of several tools at once: their common choice, "Custom" with how many hold
/// each when they differ. "Always allow" over tools that may destroy data says how many first,
/// and is kept only on the second press.
class _PermissionPicker extends StatefulWidget {
  const _PermissionPicker({
    required this.servers,
    required this.spec,
    required this.kind,
    required this.heading,
    required this.label,
    required this.tools,
    this.mode,
  });
  final McpServers servers;
  final McpServerSpec spec;
  final String kind;
  final String heading;
  final String label;
  final List<McpListedTool> tools;
  final ToolApprovalMode? mode;

  @override
  State<_PermissionPicker> createState() => _PermissionPickerState();
}

class _PermissionPickerState extends State<_PermissionPicker> {
  /// The tools "Always allow" would let destroy data, while it is asked about (0: not asked).
  int _warning = 0;

  static String _commonOf(_PermissionPicker picker) {
    String? common;
    for (final tool in picker.tools) {
      final choice = _choiceOf(picker.spec.toolPermissions[tool.key]);
      if (common != null && choice != common) return 'custom';
      common = choice;
    }
    return common ?? 'default';
  }

  @override
  void didUpdateWidget(_PermissionPicker old) {
    super.didUpdateWidget(old);
    if (_commonOf(old) != _commonOf(widget) || old.tools.length != widget.tools.length) {
      _warning = 0;
    }
  }

  void _save(String choice) {
    setState(() => _warning = 0);
    unawaited(
      widget.servers.setToolPermissions(widget.spec.name, {
        for (final tool in widget.tools) tool.key: _permissionOf(choice),
      }),
    );
  }

  void _choose(String choice) {
    final covered = choice != 'allow'
        ? 0
        : widget.tools
              .where(
                (tool) =>
                    _destroys(tool) &&
                    widget.spec.toolPermissions[tool.key] != ToolPermission.allow,
              )
              .length;
    if (covered == 0) return _save(choice);
    setState(() => _warning = covered);
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final value = _warning > 0 ? 'allow' : _commonOf(widget);
    int holding(String choice) => widget.tools
        .where((tool) => _choiceOf(widget.spec.toolPermissions[tool.key]) == choice)
        .length;
    return Padding(
      padding: EdgeInsets.only(top: t.gap(14)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(widget.heading, style: t.text(weight: FontWeight.w600)),
          SizedBox(height: t.gap(6)),
          ChatSelect<String>(
            key: ValueKey('mcp-permission-group-${widget.kind}'),
            label: widget.label,
            value: value,
            placeholder: l.t('mcpPermission.custom'),
            options: [for (final v in _choices) (v, l.t('mcpPermission.$v'))],
            onChanged: _choose,
          ),
          if (value == 'custom') ...[
            const SizedBox(height: 4),
            Text(
              [
                for (final choice in _choices)
                  if (holding(choice) case final count when count > 0)
                    l.t('mcpGroupChoiceCount', {
                      'choice': l.t('mcpPermission.$choice'),
                      'count': count,
                    }),
              ].join(' · '),
              style: t.text(size: t.fontSize * 0.86, color: t.muted),
            ),
          ] else if (_effectsLine(l, widget.servers, widget.tools, widget.mode) case final now
              when now.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              now,
              key: ValueKey('mcp-now-group-${widget.kind}'),
              style: t.text(size: t.fontSize * 0.86, color: t.muted),
            ),
          ],
          _Unfold(
            open: _warning > 0,
            child: _Warning(
              key: ValueKey('mcp-warn-group-${widget.kind}'),
              words: l.t('mcpPermissionWarnMany', {'count': _warning}),
              confirm: l.t('mcpPermissionWarnConfirm'),
              onConfirm: () => _save('allow'),
              onCancel: () => setState(() => _warning = 0),
            ),
          ),
        ],
      ),
    );
  }
}

/// One listed tool and the person's permission for it. "Always allow" on a tool that may destroy
/// data is said first and kept only on the second press.
class _ToolRow extends StatefulWidget {
  const _ToolRow({
    super.key,
    required this.servers,
    required this.spec,
    required this.tool,
    this.mode,
  });
  final McpServers servers;
  final McpServerSpec spec;
  final McpListedTool tool;
  final ToolApprovalMode? mode;

  @override
  State<_ToolRow> createState() => _ToolRowState();
}

class _ToolRowState extends State<_ToolRow> {
  /// "Always allow" chosen on a tool that may destroy data, not kept yet.
  bool _confirming = false;

  @override
  void didUpdateWidget(_ToolRow old) {
    super.didUpdateWidget(old);
    if (old.spec.toolPermissions[old.tool.key] != widget.spec.toolPermissions[widget.tool.key]) {
      _confirming = false;
    }
  }

  void _save(ToolPermission? permission) {
    setState(() => _confirming = false);
    unawaited(widget.servers.setToolPermission(widget.spec.name, widget.tool.key, permission));
  }

  void _choose(String value) {
    final rule = widget.spec.toolPermissions[widget.tool.key];
    if (value == 'allow' && _destroys(widget.tool) && rule != ToolPermission.allow) {
      setState(() => _confirming = true);
      return;
    }
    _save(switch (value) {
      'allow' => ToolPermission.allow,
      'ask' => ToolPermission.ask,
      'deny' => ToolPermission.deny,
      _ => null,
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final tool = widget.tool;
    final rule = widget.spec.toolPermissions[tool.key];
    final value = _confirming
        ? 'allow'
        : switch (rule) {
            null => 'default',
            ToolPermission.allow => 'allow',
            ToolPermission.ask => 'ask',
            ToolPermission.deny => 'deny',
          };
    final small = t.fontSize * 0.86;
    // `.mcp-tool`: the tool's key (mono) with its badges, its title and words, its rule.
    return Padding(
      key: ValueKey('mcp-tool-${tool.key}'),
      padding: EdgeInsets.only(top: t.gap(10)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 6,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              // The server's name and words for its tool: plain text.
              Text(tool.mounted ? tool.key : tool.name, style: t.text(mono: true, size: small)),
              // Not offered to the model: the server's own app may still call it.
              if (!tool.mounted) _Pill(l.t('mcpAppOnly')),
              if (tool.readOnly) _Pill(l.t('mcpReadOnly')),
              if (tool.destructive) _Pill(l.t('mcpDestructive'), color: t.danger),
              if (tool.app != null) _Pill(l.t('mcpHasApp')),
            ],
          ),
          if (tool.title != null && tool.title != tool.name)
            Text(tool.title!, style: t.text(size: small)),
          if (tool.description.isNotEmpty)
            Text(
              tool.description,
              style: t.text(size: small, color: t.muted),
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
            ),
          if (tool.app != null && !widget.spec.apps) ...[
            const SizedBox(height: 4),
            Text(
              l.t('mcpAppOff'),
              style: t.text(size: small, color: t.muted),
            ),
          ],
          SizedBox(height: t.gap(6)),
          ChatSelect<String>(
            key: ValueKey('mcp-permission-${tool.key}'),
            label: l.t('mcpPermission'),
            value: value,
            options: [
              for (final v in const ['default', 'allow', 'ask', 'deny'])
                (v, l.t('mcpPermission.$v')),
            ],
            onChanged: _choose,
          ),
          if (_effectsLine(l, widget.servers, [tool], widget.mode) case final now
              when now.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              now,
              key: ValueKey('mcp-now-${tool.key}'),
              style: t.text(size: small, color: t.muted),
            ),
          ],
          _Unfold(
            open: _confirming,
            child: _Warning(
              key: ValueKey('mcp-warn-${tool.key}'),
              words: l.t('mcpPermissionWarn'),
              confirm: l.t('mcpPermissionWarnConfirm'),
              onConfirm: () => _save(ToolPermission.allow),
              onCancel: () => setState(() => _confirming = false),
            ),
          ),
        ],
      ),
    );
  }
}

/// What opens under a row grows into its place, unless motion is reduced.
class _Unfold extends StatelessWidget {
  const _Unfold({required this.open, required this.child});
  final bool open;
  final Widget child;

  @override
  Widget build(BuildContext context) => AnimatedSize(
    duration: MediaQuery.disableAnimationsOf(context)
        ? Duration.zero
        : const Duration(milliseconds: 160),
    curve: Curves.easeOut,
    alignment: Alignment.topCenter,
    child: open ? child : const SizedBox(width: double.infinity),
  );
}

/// A warning with the one press that goes on, and Cancel (`.mcp-tool__warn`).
class _Warning extends StatelessWidget {
  const _Warning({
    super.key,
    required this.words,
    required this.confirm,
    required this.onConfirm,
    required this.onCancel,
  });
  final String words;
  final String confirm;
  final VoidCallback onConfirm;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return Padding(
      padding: EdgeInsets.only(top: t.gap(6)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            liveRegion: true,
            child: Text(words, style: t.text(color: t.danger)),
          ),
          SizedBox(height: t.gap(6)),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              ChatButton(
                label: confirm,
                danger: true,
                minHeight: 36,
                fontSize: 14,
                onPressed: onConfirm,
              ),
              ChatButton(label: l.t('cancel'), minHeight: 36, fontSize: 14, onPressed: onCancel),
            ],
          ),
        ],
      ),
    );
  }
}
