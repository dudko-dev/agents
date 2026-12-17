// The page context of the web build, for a chat embedded in a host page (Flutter's element
// embedding, or an iframe): OFF by default, turned on only by start-up options -
//
// - `context`: the collectors to switch on, by name (`path title selection`; the element's
//   `page-context` names - a field's value is never switched on this way);
// - `contextFrom`: the host page around an iframe whose context is taken - its exact origins,
//   separated by spaces or commas (`https://shop.example`).
//
// Both from `--dart-define` ONLY (main.dart never reads them from the address - with element
// embedding that is the HOST page's address): what the chat shares and who may post into it is
// the deployer's choice, not a link's. The site's own build sets neither.
//
// Off the web nothing (a native build has no page). What is shared shows in the composer's
// "Sharing: …" chip, where the person turns it off for a message.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

/// The page context the app's chat shares, or null (the default: nothing).
PageContextOptions? appPageContextOptions({
  required bool web,
  String? names,
  String? frameOrigins,
}) {
  if (!web) return null;
  final collect = PageContextCollect.fromNames(names ?? '');
  PageContextFrame? frame;
  final origins = (frameOrigins ?? '').split(RegExp(r'[\s,]+')).where((o) => o.isNotEmpty).toList();
  if (origins.isNotEmpty) {
    try {
      frame = PageContextFrame(allowedOrigins: origins);
    } on ArgumentError {
      frame = null; // one bad origin: no frame at all, never a looser one
    }
  }
  if (collect.none && frame == null) return null;
  return PageContextOptions(collect: collect, frame: frame);
}
