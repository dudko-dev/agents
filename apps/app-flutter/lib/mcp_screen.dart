// The demo's MCP servers screen: the package's `McpServersPanel` (add, remove, switch off, connect
// again, sign in, a rule per tool) and "Try a tool": the PERSON calls one tool of a connected
// server with arguments they write - to check a server before the assistant uses it. A server's
// question during that call shows as the same card the chat shows.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';
import 'app/i18n.dart';

/// Opens a server's link (URL mode) in the browser, on the person's tap only.
Future<void> openElicitationLink(Uri url) async {
  await launchUrl(url, mode: LaunchMode.externalApplication);
}

class McpScreen extends StatelessWidget {
  const McpScreen({
    super.key,
    required this.servers,
    this.tryAtStart,
    this.callAtStart = false,
    this.asks,
  });
  final McpServers servers;

  /// Whether a server's request to the person is for here: one of a chat that is not shown waits
  /// in that chat (`AgentController.asksShownChat`). Null: every one.
  final bool Function(String id)? asks;

  /// A tool picked once its server is connected (a start-up option, for a link or a screenshot).
  final String? tryAtStart;

  /// Whether [tryAtStart] is also called then, without a press: the build's own option only,
  /// never a link's.
  final bool callAtStart;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Scaffold(
      backgroundColor: t.bg,
      appBar: AppBar(backgroundColor: t.bg, foregroundColor: t.fg, title: Text(tr('mcp.title'))),
      body: SafeArea(
        child: LayoutBuilder(
          builder: (context, box) {
            final panel = McpServersPanel(servers: servers, showTitle: false);
            final tryIt = _TryTool(
              servers: servers,
              asks: asks,
              tryAtStart: tryAtStart,
              callAtStart: callAtStart,
            );
            if (box.maxWidth < 760) {
              return Column(
                children: [
                  Expanded(child: panel),
                  ConstrainedBox(
                    constraints: BoxConstraints(maxHeight: box.maxHeight * 0.55),
                    child: tryIt,
                  ),
                ],
              );
            }
            return Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(child: panel),
                SizedBox(width: 420, child: tryIt),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _TryTool extends StatefulWidget {
  const _TryTool({required this.servers, this.asks, this.tryAtStart, required this.callAtStart});
  final McpServers servers;
  final bool Function(String id)? asks;
  final String? tryAtStart;
  final bool callAtStart;

  @override
  State<_TryTool> createState() => _TryToolState();
}

class _TryToolState extends State<_TryTool> {
  String? _tool;
  final _args = TextEditingController(text: '{}');
  String? _result;
  bool _busy = false;
  bool _tried = false;

  @override
  void initState() {
    super.initState();
    widget.servers.addListener(_maybeTry);
    _maybeTry();
  }

  void _maybeTry() {
    final name = widget.tryAtStart;
    if (_tried || name == null || widget.servers.tools[name] == null) return;
    _tried = true;
    _tool = name;
    if (widget.callAtStart) {
      WidgetsBinding.instance.addPostFrameCallback((_) => unawaited(_call()));
    } else if (mounted) {
      WidgetsBinding.instance.addPostFrameCallback((_) => setState(() {}));
    }
  }

  Future<void> _call() async {
    final tool = widget.servers.tools[_tool];
    if (tool == null) return;
    Object? args;
    try {
      args = jsonDecode(_args.text);
    } catch (_) {
      setState(() => _result = tr('fl.try.notJson'));
      return;
    }
    setState(() {
      _busy = true;
      _result = null;
    });
    try {
      final out = await tool.execute!(args, ToolCallOptions(toolCallId: 'try'));
      if (mounted) setState(() => _result = out is String ? out : jsonEncode(out));
    } catch (e) {
      if (mounted) setState(() => _result = tr('fl.try.failed', {'error': errorMessage(e)}));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void dispose() {
    widget.servers.removeListener(_maybeTry);
    _args.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.servers,
    builder: (context, _) {
      final t = AgentChatTheme.of(context);
      final names = widget.servers.tools.keys.toList();
      final tool = names.contains(_tool) ? _tool : null;
      final questions = [
        for (final e in widget.servers.pendingElicitations)
          if (widget.asks?.call(e.id) ?? true) e,
      ];
      return ListView(
        padding: EdgeInsets.all(t.gap(12)),
        children: [
          ElicitationPrompt(
            elicitations: questions,
            onAnswer: widget.servers.answerElicitation,
            onOpenLink: openElicitationLink,
          ),
          if (questions.isNotEmpty) SizedBox(height: t.gap(8)),
          ChatCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  header: true,
                  child: Text(tr('fl.try.title'), style: t.text(weight: FontWeight.w700)),
                ),
                SizedBox(height: t.gap(8)),
                DropdownButtonFormField<String>(
                  initialValue: tool,
                  isExpanded: true,
                  decoration: InputDecoration(
                    labelText: tr('fl.try.tool'),
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                  items: [
                    for (final n in names)
                      DropdownMenuItem(
                        value: n,
                        child: Text(n, overflow: TextOverflow.ellipsis),
                      ),
                  ],
                  onChanged: (v) => setState(() => _tool = v),
                ),
                SizedBox(height: t.gap(8)),
                TextField(
                  controller: _args,
                  maxLines: 3,
                  style: t.text(mono: true),
                  decoration: InputDecoration(
                    labelText: tr('fl.try.args'),
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                ),
                SizedBox(height: t.gap(8)),
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: ChatButton(
                    label: _busy ? tr('fl.try.calling') : tr('fl.try.call'),
                    filled: true,
                    onPressed: tool == null || _busy ? null : _call,
                  ),
                ),
                if (_result != null) ...[
                  SizedBox(height: t.gap(8)),
                  SelectableText(_result!, style: t.text(mono: true, size: t.fontSize * 0.86)),
                ],
              ],
            ),
          ),
        ],
      );
    },
  );
}
