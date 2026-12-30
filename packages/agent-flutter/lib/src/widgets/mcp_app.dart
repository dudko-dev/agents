// MCP Apps in the chat: the frame (`McpAppFrame`, a port of agent-web-react's `<McpAppFrame>` in
// its sandbox mode), the cards for what an app asks besides a tool call (`AppRequestPrompt`) and
// the button that says yes to an app (`ArmedButton`, on agent-web-ui's `createPromptArming`).
//
// An app ALWAYS runs on an origin of its own here: the sandbox page (`McpAppHost.sandboxUrl`) on
// another origin than the frame's page, through the shell - a WebView on Android / iOS / macOS,
// an `<iframe>` on the web, a window of its own on Linux / Windows (`McpAppWindowSurface`: the
// frame then says the app is in its window, offers no full screen, and stops the app when the
// person closes the window). There is no opaque fallback: without a usable sandbox page, or on a
// platform without a web view, the frame says so and the app does not run.
import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AbortController, McpAppResource, AppSamplingView;
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart' show Ticker;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../mcp/mcp_app.dart';
import '../mcp/mcp_app_host.dart';
import '../mcp/mcp_app_surface.dart';
import '../mcp/mcp_app_window.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'parts.dart';
import 'prompts.dart';

final Stopwatch _clock = Stopwatch()..start();

/// The clock of the arming and of the full-screen gesture, in milliseconds (`performance.now()` on
/// the web). Tests replace it.
@visibleForTesting
num Function() appPromptClock = () => _clock.elapsedMicroseconds / 1000;

/// A monotonic clock in milliseconds.
num appPromptNow() => appPromptClock();

/// A button that says yes to an MCP App - its tool call, link, file, sampling - and takes a press
/// only once it has been on screen, uncovered and still for [armMs] (`PromptArming`): until then a
/// press on it does nothing. Moved, covered (by anything hit first at its middle), off screen, or
/// the app in the background: disarmed. A key held down (a repeat) never counts. The ones that
/// say no are plain buttons.
class ArmedButton extends StatefulWidget {
  const ArmedButton({
    super.key,
    required this.label,
    required this.onActivate,
    this.filled = false,
    this.armMs = promptArmMs,
  });
  final String label;
  final VoidCallback onActivate;
  final bool filled;
  final int armMs;

  @override
  State<ArmedButton> createState() => _ArmedButtonState();
}

class _ArmedButtonState extends State<ArmedButton>
    with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  final _key = GlobalKey();
  late PromptArming _arming = PromptArming(widget.armMs);
  late final Ticker _ticker = createTicker((_) => _look());
  bool _armed = false;
  bool _pointer = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _ticker.start();
  }

  // A hidden app draws no frames: the first look when it is back must not find it "still".
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.inactive || state == AppLifecycleState.resumed) return;
    _arming.sample(null, appPromptNow());
    if (_armed && mounted) setState(() => _armed = false);
  }

  @override
  void didUpdateWidget(ArmedButton old) {
    super.didUpdateWidget(old);
    if (old.armMs != widget.armMs) _arming = PromptArming(widget.armMs);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _ticker.dispose();
    super.dispose();
  }

  String? _place() {
    if (!mounted || !TickerMode.valuesOf(context).enabled) return null;
    final life = WidgetsBinding.instance.lifecycleState;
    // Hidden, paused or gone: not shown. `inactive` is not hidden - on the web a press inside the
    // app's frame takes the window's focus, and the card is still in plain view (the web's
    // `ArmedButton` reads only `visibilityState`).
    if (life == AppLifecycleState.hidden ||
        life == AppLifecycleState.paused ||
        life == AppLifecycleState.detached) {
      return null;
    }
    final box = _key.currentContext?.findRenderObject();
    if (box is! RenderBox || !box.attached || !box.hasSize) return null;
    final size = box.size;
    if (size.width < 1 || size.height < 1) return null;
    final view = View.of(context);
    final screen = view.physicalSize / view.devicePixelRatio;
    final topLeft = box.localToGlobal(Offset.zero);
    final center = topLeft + size.center(Offset.zero);
    if (center.dx < 0 || center.dy < 0 || center.dx > screen.width || center.dy > screen.height) {
      return null;
    }
    // Covered: whatever is hit first at its middle is not this button.
    final hit = HitTestResult();
    WidgetsBinding.instance.hitTestInView(hit, center, view.viewId);
    if (!hit.path.any((e) => identical(e.target, box))) return null;
    return '${topLeft.dx.round()},${topLeft.dy.round()},${size.width.round()},${size.height.round()}';
  }

  void _look() {
    final next = _arming.sample(_place(), appPromptNow());
    if (next != _armed && mounted) setState(() => _armed = next);
  }

  @override
  Widget build(BuildContext context) {
    return Focus(
      canRequestFocus: false,
      skipTraversal: true,
      onKeyEvent: (node, event) {
        final key = event.logicalKey == LogicalKeyboardKey.enter
            ? 'Enter'
            : event.logicalKey == LogicalKeyboardKey.space
            ? ' '
            : null;
        if (key == null || event is KeyUpEvent) return KeyEventResult.ignored;
        final counts = _arming.keyDown(
          key: key,
          repeat: event is KeyRepeatEvent,
          at: appPromptNow(),
        );
        return counts ? KeyEventResult.ignored : KeyEventResult.handled;
      },
      child: Listener(
        key: _key,
        behavior: HitTestBehavior.opaque,
        onPointerDown: (_) {
          _pointer = true;
          _arming.pointerDown(appPromptNow());
        },
        child: Semantics(
          enabled: _armed,
          child: Opacity(
            opacity: _armed ? 1 : 0.6,
            child: ChatButton(
              label: widget.label,
              filled: widget.filled,
              minHeight: ChatPointerScope.coarseOf(context) ? minTarget : null,
              onPressed: () {
                final detail = _pointer ? 1 : 0;
                _pointer = false;
                if (_arming.click(detail, appPromptNow())) widget.onActivate();
              },
            ),
          ),
        ),
      ),
    );
  }
}

String _kb(int n) => n < 1024
    ? '$n B'
    : n < 1024 * 1024
    ? '${(n / 1024).toStringAsFixed(1)} KB'
    : '${(n / 1024 / 1024).toStringAsFixed(1)} MB';

/// Cards for what an MCP App asks the host to do besides calling a tool: open a link (the address
/// with its host in bold - what the person checks - opened only on "Open"), put a message in the
/// message box (the app's text; accepted, a draft the person still sends), save a file (its
/// sanitized name, type and size; saved only on "Save file"), or ask the agent's model for an
/// answer (exactly what the model would get, and how much it may write). Each "yes" is an
/// [ArmedButton]; each says it comes from the APP.
class AppRequestPrompt extends StatelessWidget {
  const AppRequestPrompt({super.key, required this.requests, required this.onAnswer});
  final List<AppRequestView> requests;
  final void Function(String id, bool accept, {bool always}) onAnswer;

  @override
  Widget build(BuildContext context) {
    if (requests.isEmpty) return const SizedBox.shrink();
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final small = t.text(size: t.fontSize * 0.82, color: t.muted);
    Widget quote(String text) => Container(
      constraints: const BoxConstraints(maxHeight: 200),
      decoration: BoxDecoration(
        color: t.codeBg,
        borderRadius: BorderRadius.circular(t.radiusControl),
      ),
      child: SingleChildScrollView(
        padding: EdgeInsets.all(t.gap(8)),
        child: Text(text, style: t.text(size: t.fontSize * 0.9)),
      ),
    );
    Widget actions(AppRequestView r, String accept, String decline, {String? always}) => Wrap(
      spacing: t.gap(8),
      runSpacing: t.gap(6),
      children: [
        ArmedButton(
          key: ValueKey('app-accept-${r.id}'),
          label: accept,
          filled: true,
          onActivate: () => onAnswer(r.id, true),
        ),
        if (always != null)
          ArmedButton(
            key: ValueKey('app-always-${r.id}'),
            label: always,
            onActivate: () => onAnswer(r.id, true, always: true),
          ),
        ChatButton(
          key: ValueKey('app-decline-${r.id}'),
          label: decline,
          minHeight: ChatPointerScope.coarseOf(context) ? minTarget : null,
          onPressed: () => onAnswer(r.id, false),
        ),
      ],
    );
    Widget card(AppRequestView r, String lead, List<Widget> body) => Padding(
      padding: EdgeInsets.only(bottom: t.gap(8)),
      child: Semantics(
        container: true,
        label: lead,
        child: ChatCard(
          key: ValueKey('app-request-${r.id}'),
          accent: t.warn,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(lead, style: t.text(weight: FontWeight.w700)),
              SizedBox(height: t.gap(6)),
              ...body,
            ],
          ),
        ),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final r in requests)
          if (r.kind == 'link' && r.link != null)
            card(r, l.t('appLinkLead', {'server': r.server}), [
              Text.rich(
                TextSpan(
                  style: t.text(mono: true, size: t.fontSize * 0.9),
                  children: [
                    TextSpan(text: r.link!.scheme),
                    TextSpan(
                      text: r.link!.host,
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                    TextSpan(text: r.link!.rest),
                  ],
                ),
              ),
              SizedBox(height: t.gap(6)),
              Text(l.t('appLinkNote'), style: small),
              SizedBox(height: t.gap(8)),
              actions(r, l.t('appLinkOpen'), l.t('appCancel')),
            ])
          else if (r.kind == 'download' && r.download != null)
            card(r, l.t('appDownloadLead', {'server': r.server}), [
              Text(r.download!.name, style: t.text(weight: FontWeight.w700, mono: true)),
              Text(
                '${r.download!.mimeType ?? l.t('appDownloadNoType')} · ${_kb(r.download!.size)}',
                style: small,
              ),
              SizedBox(height: t.gap(6)),
              Text(
                '${l.t(r.download!.source == 'link' ? 'appDownloadFromServer' : 'appDownloadFromApp', {'server': r.server})} '
                '${l.t('appDownloadNote')}',
                style: small,
              ),
              SizedBox(height: t.gap(8)),
              actions(r, l.t('appDownloadSave'), l.t('appCancel')),
            ])
          else if (r.kind == 'sampling' && r.sampling != null)
            card(r, l.t('appSamplingLead', {'server': r.server}), [
              ..._samplingTurns(context, r.sampling!, quote),
              Text('${_tokens(l, r.sampling!)} ${l.t('appSamplingNote')}', style: small),
              SizedBox(height: t.gap(8)),
              actions(
                r,
                l.t('appSamplingAllow'),
                l.t('appSamplingDeny'),
                always: l.t('appSamplingAlways'),
              ),
            ])
          else if (r.kind == 'message' && r.text != null)
            card(r, l.t('appMessageLead', {'server': r.server}), [
              quote(r.text!),
              SizedBox(height: t.gap(6)),
              Text(l.t('appMessageNote'), style: small),
              SizedBox(height: t.gap(8)),
              actions(r, l.t('appMessageAccept'), l.t('appMessageDiscard')),
            ]),
      ],
    );
  }
}

String _tokens(AgentLabels l, AppSamplingView s) => s.maxTokens < s.requestedMaxTokens
    ? l.t('appSamplingTokensCut', {'tokens': s.maxTokens, 'asked': s.requestedMaxTokens})
    : l.t('appSamplingTokens', {'tokens': s.maxTokens});

List<Widget> _samplingTurns(
  BuildContext context,
  AppSamplingView s,
  Widget Function(String) quote,
) {
  final t = AgentChatTheme.of(context);
  final l = AgentLabels.of(context);
  final role = t.text(size: t.fontSize * 0.8, color: t.muted, weight: FontWeight.w600);
  return [
    if (s.systemPrompt != null && s.systemPrompt!.isNotEmpty) ...[
      Text(l.t('appSamplingSystem'), style: role),
      quote(s.systemPrompt!),
      SizedBox(height: t.gap(6)),
    ],
    for (final m in s.messages) ...[
      Text(l.t(m.role == 'user' ? 'appSamplingUser' : 'appSamplingAssistant'), style: role),
      if (m.text.isNotEmpty) quote(m.text),
      if (m.images.isNotEmpty)
        Text(
          l.n('appSamplingImages', m.images.length),
          style: t.text(size: t.fontSize * 0.82, color: t.muted),
        ),
      SizedBox(height: t.gap(6)),
    ],
  ];
}

/// Where a frame stands.
enum _Phase { loading, unavailable, failed, cannotRun, running, broken, windowClosed }

/// How long a window of its own (Linux, Windows) may take before the sandbox answers: a native
/// window and its web engine start first (WebView2's cold start takes seconds).
const mcpAppWindowTimeoutMs = 15000;

/// An MCP App in the chat: read from its own server, drawn on an origin of its own through the
/// sandbox page, its requests through the [host]. Its JSON-RPC conversation is agent-web-ui's
/// bridge ([McpAppBridge]: the allow-list, the checks, the cap), its handshake with the sandbox
/// page [McpAppSandboxLink] (the proxy's window AND origin; a second handshake stops the app).
class McpAppFrame extends StatefulWidget {
  const McpAppFrame({
    super.key,
    required this.app,
    required this.host,
    this.surfaceFactory = createMcpAppSurface,
    this.defaultCollapsed = false,
  });
  final McpAppRef app;
  final McpAppHost host;

  /// Makes the drawing surface (tests give a fake). Default: this platform's.
  final McpAppSurfaceFactory surfaceFactory;
  final bool defaultCollapsed;

  @override
  State<McpAppFrame> createState() => _McpAppFrameState();
}

/// Sandbox origins that did not answer: the next frame does not wait for them again.
final Set<String> _silentSandboxes = {};

/// Forget the sandbox origins that did not answer (tests; a host's "try again").
@visibleForTesting
void resetSilentMcpAppSandboxes() => _silentSandboxes.clear();

const _hostInfo = {'name': 'dudko_agent_flutter', 'version': '1'};

class _McpAppFrameState extends State<McpAppFrame> {
  _Phase _phase = _Phase.loading;
  String? _error;
  String? _reasonKey;
  McpAppSurface? _surface;
  McpAppBridge? _bridge;
  McpAppSandboxLink? _link;
  AbortController? _abort;
  final List<StreamSubscription<Object?>> _subs = [];
  final List<Timer> _timers = [];
  bool _collapsed = false;
  bool _onOrigin = false;
  bool _surfaceReady = false;
  int _reload = 0;
  int _height = appDefaultHeight;
  int _cap = appMaxHeight;
  num? _wish;
  bool _overflow = false;
  String _mode = 'inline';
  num _pressedAt = double.negativeInfinity;
  final List<({String name, bool ok})> _calls = [];
  final GlobalKey _surfaceKey = GlobalKey();
  final OverlayPortalController _full = OverlayPortalController();
  String? _scheme;

  McpAppRef get app => widget.app;
  McpAppHost get host => widget.host;

  /// The app is in a window of its own (Linux, Windows), not drawn in the chat.
  bool get _inWindow => _surface is McpAppWindowSurface;

  @override
  void initState() {
    super.initState();
    _collapsed = widget.defaultCollapsed;
    host.addListener(_hostChanged);
    if (!_collapsed) _start();
  }

  @override
  void didUpdateWidget(McpAppFrame old) {
    super.didUpdateWidget(old);
    if (!identical(old.host, widget.host)) {
      old.host.removeListener(_hostChanged);
      widget.host.addListener(_hostChanged);
    }
    if (old.app.id != widget.app.id || !identical(old.host, widget.host)) _restart();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final scheme = AgentChatTheme.of(context).brightness == Brightness.dark ? 'dark' : 'light';
    if (_scheme != null && scheme != _scheme) _bridge?.updateContext({'theme': scheme});
    _scheme = scheme;
    final view = MediaQuery.maybeSizeOf(context)?.height;
    final next = nextAppHeightCap(_cap, view);
    if (next != _cap) {
      _cap = next;
      _bridge?.updateContext({
        'containerDimensions': {'maxHeight': _cap},
      });
      _applyWish();
    }
  }

  void _hostChanged() {
    if (!mounted) return;
    // Its server was not connected yet when the app was drawn: it is now.
    if (_phase == _Phase.unavailable && !_collapsed && host.connectionOf(app.server) != null) {
      unawaited(_start());
      return;
    }
    setState(() {});
  }

  @override
  void dispose() {
    host.removeListener(_hostChanged);
    _stop();
    super.dispose();
  }

  void _restart() {
    _stop();
    if (!_collapsed) _start();
  }

  void _stop() {
    for (final t in _timers) {
      t.cancel();
    }
    _timers.clear();
    for (final s in _subs) {
      s.cancel();
    }
    _subs.clear();
    _bridge?.teardown('the app was closed');
    _bridge?.close();
    _link?.close();
    _abort?.abort();
    _surface?.dispose();
    _bridge = null;
    _link = null;
    _surface = null;
    _abort = null;
    _surfaceReady = false;
    _onOrigin = false;
    if (_mode != 'inline') {
      _mode = 'inline';
      if (_full.isShowing) _full.hide();
    }
  }

  Future<void> _start() async {
    final run = ++_reload;
    setState(() {
      _phase = _Phase.loading;
      _error = null;
      _reasonKey = null;
    });
    if (host.connectionOf(app.server) == null) {
      setState(() => _phase = _Phase.unavailable);
      return;
    }
    McpAppResource resource;
    try {
      resource = await host.read(app);
    } catch (err) {
      if (!mounted || run != _reload) return;
      setState(() {
        _phase = _Phase.failed;
        _error = '$err';
      });
      return;
    }
    if (!mounted || run != _reload) return;
    _place(resource);
  }

  Map<String, Object?> _cspOf(McpAppResource r) => {
    'connectDomains': r.csp.connectDomains,
    'resourceDomains': r.csp.resourceDomains,
  };

  void _cannot(String reasonKey) => setState(() {
    _phase = _Phase.cannotRun;
    _reasonKey = reasonKey;
  });

  void _place(McpAppResource resource) {
    final surface = widget.surfaceFactory();
    if (surface == null) return _cannot('appReason.platform');
    final pageOrigin = host.pageOrigin ?? platformPageOrigin();
    final target = mcpAppSandboxTarget(host.sandboxUrl, app.server, pageOrigin);
    if (!target.ok) {
      surface.dispose();
      return _cannot('appReason.config');
    }
    if (_silentSandboxes.contains(target.origin)) {
      surface.dispose();
      return _cannot('appReason.noAnswer');
    }
    final csp = _cspOf(resource);
    final proxyUrl = mcpAppSandboxProxyUrl(target.base!, csp);
    if (proxyUrl == null) {
      surface.dispose();
      return _cannot('appReason.origins');
    }
    final scheme = _scheme ?? 'light';
    final shell = buildMcpAppSandboxShell(proxyUrl, scheme);
    final window = surface is McpAppWindowSurface ? surface : null;
    window?.title = AgentLabels.of(context).t('appFrom', {'server': app.server});
    final abort = AbortController();
    final link = McpAppSandboxLink(
      origin: target.origin!,
      html: resource.html,
      csp: csp,
      post: surface.post,
    );
    final tool = host.tool(app);
    final bridge = McpAppBridge(
      post: link.send,
      handlers: McpAppBridgeHandlers(
        callTool: (name, args) async {
          try {
            final result = await host.callTool(app, name, args, signal: abort.signal);
            _record(name, true);
            return result;
          } catch (err) {
            _record(name, false);
            rethrow;
          }
        },
        openLink: (link) => host.openLink(app, link, signal: abort.signal),
        message: (text) => host.message(app, text, signal: abort.signal),
        resize: (wish) {
          _wish = wish;
          _applyWish();
        },
        displayMode: (requested) async => _displayMode(requested),
        downloadFile: host.downloads
            ? (file) => host.downloadFile(app, file, signal: abort.signal)
            : null,
        sample: host.sampling ? (params) => host.sample(app, params, signal: abort.signal) : null,
      ),
      hostInfo: _hostInfo,
      hostCapabilities: mcpAppHostCapabilities(csp, host.downloads, host.sampling),
      hostContext: {
        'toolInfo': {
          'tool': {
            'name': app.toolName,
            if (tool != null && tool.description.isNotEmpty) 'description': tool.description,
            'inputSchema': tool?.inputSchema ?? {'type': 'object'},
          },
        },
        'theme': scheme,
        'displayMode': 'inline',
        // A window of its own is not offered full screen: the person sizes the window.
        'availableDisplayModes': host.allowFullscreen && window == null
            ? ['inline', 'fullscreen']
            : ['inline'],
        'containerDimensions': {'maxHeight': _cap},
        'platform': kIsWeb
            ? 'web'
            : (defaultTargetPlatform == TargetPlatform.android ||
                  defaultTargetPlatform == TargetPlatform.iOS)
            ? 'mobile'
            : 'desktop',
        'locale': Localizations.maybeLocaleOf(context)?.toLanguageTag() ?? 'en',
        'timeZone': DateTime.now().timeZoneName,
      },
      toolInput: app.input,
      toolResult: app.result,
      cancelledReason: app.result == null ? 'the result was too large to hand to the app' : null,
    );
    _surface = surface;
    _link = link;
    _bridge = bridge;
    _abort = abort;
    void giveUp() {
      if (link.ready || link.broken || !mounted) return;
      _silentSandboxes.add(target.origin!);
      _stop();
      _cannot('appReason.noAnswer');
    }

    final waitMs = host.sandboxTimeoutMs ?? mcpAppSandboxTimeoutMs;
    _timers.add(
      Timer(
        Duration(
          milliseconds: window != null && waitMs < mcpAppWindowTimeoutMs
              ? mcpAppWindowTimeoutMs
              : waitMs,
        ),
        giveUp,
      ),
    );
    // The window went away: closed by the person (the app stops; Reload opens it again), or it
    // could not be opened (no web engine on this device).
    window?.ended.then((end) {
      if (!mounted || !identical(_surface, surface)) return;
      _stop();
      if (end == McpAppWindowEnd.failed) return _cannot('appReason.platform');
      setState(() => _phase = _Phase.windowClosed);
    });
    _subs.add(
      surface.loaded.listen((_) {
        _timers.add(Timer(const Duration(milliseconds: mcpAppSandboxGraceMs), giveUp));
      }),
    );
    _subs.add(surface.pressed.listen((_) => _pressedAt = appPromptNow()));
    _subs.add(
      surface.messages.listen((m) {
        final input = link.receive(fromProxy: m.fromProxy, eventOrigin: m.origin, data: m.data);
        if (input == 'ready') {
          if (mounted) setState(() => _onOrigin = true);
        } else if (input == 'app') {
          // The page had the person's activation as the app's own message arrived (a click in
          // the app activates its ancestors, our page among them): that is a press inside this
          // frame, where the platform view gets the mouse and Flutter does not (macOS). Only the
          // app's messages through the link, and only the relay's flag - never the app's data.
          if (m.activated) _pressedAt = appPromptNow();
          bridge.receive(m.data);
        } else if (input == 'broken') {
          bridge.close();
          abort.abort();
          if (mounted) {
            setState(() {
              _phase = _Phase.broken;
              _leave();
            });
          }
        }
      }),
    );
    setState(() => _phase = _Phase.running);
    unawaited(
      surface.load(shell: shell, proxyUrl: proxyUrl, pageOrigin: pageOrigin).then((_) {
        if (mounted && identical(_surface, surface)) setState(() => _surfaceReady = true);
      }),
    );
  }

  void _record(String name, bool ok) {
    if (!mounted) return;
    setState(() {
      _calls.add((name: name, ok: ok));
      if (_calls.length > 12) _calls.removeAt(0);
    });
  }

  void _applyWish() {
    final wish = _wish;
    if (wish == null || _mode != 'inline') return;
    final h = clampAppHeight(wish, _cap);
    final over = wish > _cap;
    if (h != _height || over != _overflow) {
      if (mounted) {
        setState(() {
          _height = h;
          _overflow = over;
        });
      }
    }
  }

  /// The person acted inside this frame within the last moments (the web's transient activation).
  bool get _gesture => appPromptNow() - _pressedAt < 5000;

  String _displayMode(String requested) {
    if (requested == 'inline') {
      _leave();
      return 'inline';
    }
    final bridge = _bridge;
    if (requested != 'fullscreen' ||
        !host.allowFullscreen ||
        !_gesture ||
        bridge == null ||
        !(bridge.appDisplayModes?.contains('fullscreen') ?? false)) {
      return _mode;
    }
    _enter();
    return 'fullscreen';
  }

  void _enter() {
    if (_mode == 'fullscreen' || !mounted) return;
    setState(() => _mode = 'fullscreen');
    _full.show();
    _bridge?.updateContext({'displayMode': 'fullscreen'});
  }

  void _leave() {
    if (_mode == 'inline') return;
    _mode = 'inline';
    if (_full.isShowing) _full.hide();
    if (mounted) setState(() {});
    _bridge?.updateContext({
      'displayMode': 'inline',
      'containerDimensions': {'maxHeight': _cap},
    });
    _applyWish();
  }

  void _reloadApp() {
    _stop();
    _wish = null;
    _height = appDefaultHeight;
    _overflow = false;
    _calls.clear();
    if (!_collapsed) _start();
  }

  Widget _note(IconData icon, String text, {Color? color}) {
    final t = AgentChatTheme.of(context);
    return Padding(
      padding: EdgeInsets.all(t.gap(12)),
      child: Row(
        children: [
          Icon(icon, size: 16, color: color ?? t.muted),
          SizedBox(width: t.gap(6)),
          Expanded(
            child: Text(
              text,
              style: t.text(size: t.fontSize * 0.88, color: color ?? t.muted),
            ),
          ),
        ],
      ),
    );
  }

  Widget _body() {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    switch (_phase) {
      case _Phase.loading:
        return _note(Icons.hourglass_empty, l.t('appLoading'));
      case _Phase.unavailable:
        return _note(Icons.error_outline, l.t('appUnavailable', {'server': app.server}));
      case _Phase.failed:
        return _note(
          Icons.error_outline,
          l.t('appFailed', {'reason': _error ?? ''}),
          color: t.danger,
        );
      case _Phase.cannotRun:
        return _note(
          Icons.lock_outline,
          l.t('appSandboxFallback', {'reason': l.t(_reasonKey ?? 'appReason.config')}),
          color: t.warn,
        );
      case _Phase.broken:
        return _note(Icons.error_outline, l.t('appSandboxBroken'), color: t.danger);
      case _Phase.windowClosed:
        return _note(Icons.close, l.t('appWindowClosed'));
      case _Phase.running:
        final s = _surface;
        if (s is McpAppWindowSurface) {
          return KeyedSubtree(key: _surfaceKey, child: _note(Icons.open_in_new, l.t('appWindow')));
        }
        return KeyedSubtree(
          key: _surfaceKey,
          child: Semantics(
            label: l.t('appFrameName', {'server': app.server}),
            child: s == null || !_surfaceReady ? const SizedBox.expand() : s.build(context),
          ),
        );
    }
  }

  Widget _prompts() {
    final p = host.pendingFor(app);
    if (p.approvals.isEmpty && p.requests.isEmpty) return const SizedBox.shrink();
    return Semantics(
      container: true,
      label: AgentLabels.of(context).t('appPromptsLabel', {'server': app.server}),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (p.approvals.isNotEmpty)
            McpAppApprovals(approvals: [for (final a in p.approvals) ApprovalView(a)]),
          AppRequestPrompt(requests: p.requests, onAnswer: host.answer),
        ],
      ),
    );
  }

  Widget _header({required bool full}) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final waiting = host.isWaiting(app);
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: t.gap(8)),
      child: Row(
        children: [
          Icon(Icons.widgets_outlined, size: 16, color: t.icon),
          SizedBox(width: t.gap(6)),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    l.t('appFrom', {'server': app.server}),
                    style: t.text(weight: FontWeight.w600, size: t.fontSize * 0.9),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                Text(
                  [
                    if (_phase == _Phase.running)
                      l.t(_onOrigin ? 'appSandboxedOrigin' : 'appSandboxed'),
                    if (full) l.t('appFullscreenBadge'),
                    if (waiting) l.t('appWaiting'),
                  ].join(' · '),
                  style: t.text(size: t.fontSize * 0.78, color: waiting ? t.warn : t.muted),
                ),
              ],
            ),
          ),
          if (full)
            ChatButton(
              key: const ValueKey('app-fullscreen-exit'),
              label: l.t('appFullscreenExit'),
              icon: Icons.fullscreen_exit,
              onPressed: _leave,
            )
          else ...[
            ChatIconButton(icon: Icons.refresh, tooltip: l.t('appReload'), onPressed: _reloadApp),
            ChatIconButton(
              icon: _collapsed ? Icons.visibility_outlined : Icons.visibility_off_outlined,
              tooltip: l.t(_collapsed ? 'appShow' : 'appHide'),
              onPressed: () {
                setState(() => _collapsed = !_collapsed);
                _collapsed ? _stop() : _start();
              },
            ),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final full = _mode == 'fullscreen';
    final running = _phase == _Phase.running;
    final inline = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _header(full: false),
        if (_collapsed)
          _note(Icons.visibility_off_outlined, l.t('appHidden'))
        else ...[
          if (!full)
            SizedBox(height: running && !_inWindow ? _height.toDouble() : null, child: _body())
          else
            SizedBox(height: _height.toDouble()),
          if (_overflow && !full && !_inWindow)
            Padding(
              padding: EdgeInsets.symmetric(horizontal: t.gap(8)),
              child: Text(
                l.t('appTaller'),
                style: t.text(size: t.fontSize * 0.8, color: t.muted),
              ),
            ),
          if (_calls.isNotEmpty)
            Padding(
              padding: EdgeInsets.symmetric(horizontal: t.gap(8), vertical: t.gap(4)),
              child: Text(
                l.t('appRan', {
                  'names': _calls
                      .map((c) => c.ok ? c.name : '${c.name} (${l.t('appRefused')})')
                      .join(', '),
                }),
                style: t.text(size: t.fontSize * 0.8, color: t.muted),
              ),
            ),
        ],
      ],
    );
    return OverlayPortal(
      controller: _full,
      overlayChildBuilder: (context) => Positioned.fill(
        child: Shortcuts(
          shortcuts: const {SingleActivator(LogicalKeyboardKey.escape): DismissIntent()},
          child: Actions(
            actions: {DismissIntent: CallbackAction<DismissIntent>(onInvoke: (_) => _leave())},
            child: Focus(
              autofocus: true,
              child: Semantics(
                scopesRoute: true,
                explicitChildNodes: true,
                label: l.t('appFrom', {'server': app.server}),
                child: ColoredBox(
                  color: t.bg,
                  child: SafeArea(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        _header(full: true),
                        Flexible(
                          flex: 0,
                          child: ConstrainedBox(
                            constraints: BoxConstraints(
                              maxHeight: MediaQuery.sizeOf(context).height * 0.45,
                            ),
                            child: SingleChildScrollView(
                              padding: EdgeInsets.symmetric(horizontal: t.gap(8)),
                              child: _prompts(),
                            ),
                          ),
                        ),
                        Expanded(child: _body()),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      child: Semantics(
        container: true,
        child: DecoratedBox(
          decoration: BoxDecoration(
            border: Border.all(color: t.cardBorder),
            borderRadius: BorderRadius.circular(t.radiusControl),
          ),
          child: ClipRRect(borderRadius: BorderRadius.circular(t.radiusControl), child: inline),
        ),
      ),
    );
  }
}

/// The consent cards of an app's tool calls, drawn where the app is (full screen): the agent's
/// approval prompt with the app's lead and [ArmedButton]s (`ToolApprovalPrompt` draws the same in
/// the transcript).
class McpAppApprovals extends StatelessWidget {
  const McpAppApprovals({super.key, required this.approvals});
  final List<ApprovalView> approvals;

  @override
  Widget build(BuildContext context) {
    final scope = McpAppApprovalScope.maybeOf(context);
    if (scope == null) return const SizedBox.shrink();
    return ToolApprovalPrompt(
      approvals: approvals,
      allowRemember: scope.allowRemember,
      onApprove: scope.onApprove,
      onDeny: scope.onDeny,
    );
  }
}

/// How the app's consent cards drawn away from the transcript are answered (`AgentChat` puts it
/// above its frames).
class McpAppApprovalScope extends InheritedWidget {
  const McpAppApprovalScope({
    super.key,
    required super.child,
    required this.onApprove,
    required this.onDeny,
    this.allowRemember = true,
  });
  final void Function(String id, {required bool remember}) onApprove;
  final void Function(String id, String? reason) onDeny;
  final bool allowRemember;

  static McpAppApprovalScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<McpAppApprovalScope>();

  @override
  bool updateShouldNotify(McpAppApprovalScope old) =>
      old.onApprove != onApprove || old.onDeny != onDeny || old.allowRemember != allowRemember;
}
