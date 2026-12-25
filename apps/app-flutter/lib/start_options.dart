// The start-up options (`main.dart` says what each does): a link's (the web's query string), or
// the build's --dart-define. Which of them came from a link is kept: anybody can write a link, so
// the app asks before doing what one asks for that reaches another machine (`demo_app.dart`).

const _optionNames = [
  'backend',
  'ask',
  'preset',
  'theme',
  'lang',
  'mcp',
  'mcpTry',
  'context',
  'contextFrom',
];

String _defined(String name) => switch (name) {
  'backend' => const String.fromEnvironment('backend'),
  'ask' => const String.fromEnvironment('ask'),
  'preset' => const String.fromEnvironment('preset'),
  'theme' => const String.fromEnvironment('theme'),
  'lang' => const String.fromEnvironment('lang'),
  'mcp' => const String.fromEnvironment('mcp'),
  'mcpTry' => const String.fromEnvironment('mcpTry'),
  'context' => const String.fromEnvironment('context'),
  'contextFrom' => const String.fromEnvironment('contextFrom'),
  _ => '',
};

/// The options of a launch at [address] with the caller's [own] on top, and the names of those
/// the address gave ([linked]).
({Map<String, String> options, Set<String> linked}) startOptions(
  Uri address, [
  Map<String, String> own = const {},
]) {
  final options = <String, String>{};
  final linked = <String>{};
  for (final name in _optionNames) {
    // The page context (`context`, `contextFrom`) is the build's, never a link's: what the chat
    // shares and who may post into it is the deployer's choice.
    final fromLink = name.startsWith('context') ? null : address.queryParameters[name];
    if (fromLink != null && fromLink.isNotEmpty) {
      options[name] = fromLink;
      linked.add(name);
    } else if (_defined(name).isNotEmpty) {
      options[name] = _defined(name);
    }
  }
  options.addAll(own);
  linked.removeAll(own.keys);
  return (options: options, linked: linked);
}
