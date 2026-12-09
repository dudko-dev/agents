// The canvas's strings: what it shows and says to a screen reader. Generic - nothing of agents. A
// port of @dudko.dev/agent-web-ui's `src/canvas/labels.ts` (`CanvasLabels`,
// `defaultCanvasLabels`), the same names and the same English.

/// Every string the canvas shows or says.
class CanvasLabels {
  const CanvasLabels({
    this.canvas = 'Canvas',
    this.help =
        'Tab moves between nodes and their connections. Arrow keys move the selected node, Enter '
        'opens it, Delete removes it, C starts a connection, Escape clears the selection. On the '
        'canvas itself the arrow keys pan, plus and minus zoom, 0 fits everything.',
    this.node = 'node',
    this.edge = _edge,
    this.port = _port,
    this.connectsTo = _connectsTo,
    this.receivesFrom = _receivesFrom,
    this.zoomIn = 'Zoom in',
    this.zoomOut = 'Zoom out',
    this.fit = 'Fit to view',
    this.zoomLevel = _zoomLevel,
    this.connectHint = _connectHint,
    this.cancel = 'Cancel',
    this.connected = _connected,
  });

  /// The canvas's own name for a screen reader.
  final String canvas;

  /// How to use it with a keyboard; read once, when the canvas is focused.
  final String help;

  /// What a node is called (`aria-roledescription`).
  final String node;
  final String Function(String from, String to, [String? description]) edge;
  final String Function(String node, [String? port]) port;
  final String Function(String names) connectsTo;
  final String Function(String names) receivesFrom;
  final String zoomIn;
  final String zoomOut;
  final String fit;
  final String Function(int percent) zoomLevel;

  /// Shown (and announced) while a connection is being made without dragging.
  final String Function(String from) connectHint;
  final String cancel;
  final String Function(String from, String to) connected;

  static String _edge(String from, String to, [String? description]) =>
      'Connection from $from to $to'
      '${description != null && description.isNotEmpty ? ': $description' : ''}';
  static String _port(String node, [String? port]) =>
      'Connect $node${port != null && port.isNotEmpty ? ' ($port)' : ''} to another node';
  static String _connectsTo(String names) => 'Connects to: $names.';
  static String _receivesFrom(String names) => 'Receives from: $names.';
  static String _zoomLevel(int percent) => '$percent%';
  static String _connectHint(String from) => 'Pick the node to connect $from to';
  static String _connected(String from, String to) => 'Connected $from to $to';
}

const CanvasLabels defaultCanvasLabels = CanvasLabels();
