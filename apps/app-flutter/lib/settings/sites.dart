// The sites `web_fetch` may read, as Settings → Tools lists them (the web app's
// `agent/egress.ts`): one text of hosts, as it is kept and backed up. An empty text means ANY
// site, so only the person's own choice writes it: the last site of a list is never removed.
// With a list, another public https site is asked about in the chat (`EgressPolicy.ask`);
// "Always" there adds its host to the list ([allowSite]), marked as from a chat.
import 'package:dudko_agent/dudko_agent.dart' show findSecret;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show whatwgHref;

import 'demo_settings.dart';

/// Why a change to the list was not made.
enum SiteRefusal { secret, bad, duplicate, full, last }

/// A domain name, `*.` before it or not, or an IPv4 address or range.
final _hostShape = RegExp(
  r'^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\.?$|^\d{1,3}(\.\d{1,3}){3}(/\d{1,2})?$',
  caseSensitive: false,
);

/// An IPv4 range, which a URL would cut to its address.
final _ipv4Range = RegExp(r'^\d{1,3}(\.\d{1,3}){3}/\d{1,2}$');

final _typedParts = RegExp(
  r'^([a-z][a-z0-9+.-]*://)?(\*\.)?(.*)$',
  caseSensitive: false,
  dotAll: true,
);
final _webScheme = RegExp(r'^https?://$', caseSensitive: false);

/// One site as compared with another: the case and a last dot do not matter.
String _same(String host) => host.toLowerCase().replaceFirst(RegExp(r'\.+$'), '');

/// What a person types or pastes as a site, down to its host: a URL to its host name (lower case,
/// punycode, no port, no last dot), a `*.` before it kept; an IPv4 range as it is.
({String? site, SiteRefusal? refused}) siteOf(String text) {
  const bad = (site: null, refused: SiteRefusal.bad);
  const secret = (site: null, refused: SiteRefusal.secret);
  final typed = text.trim();
  if (findSecret(typed) != null) return secret;
  if (_ipv4Range.hasMatch(typed)) return (site: typed, refused: null);
  final parts = _typedParts.firstMatch(typed)!;
  final scheme = parts.group(1) ?? 'https://';
  if (!_webScheme.hasMatch(scheme)) return bad;
  final href = whatwgHref('$scheme${parts.group(3)}');
  final url = href == null ? null : Uri.tryParse(href);
  if (url == null) return bad;
  if (url.userInfo.contains(':')) return secret;
  final site = '${parts.group(2) ?? ''}${_same(url.host)}';
  return url.userInfo.isEmpty && _hostShape.hasMatch(site) ? (site: site, refused: null) : bad;
}

/// The stored text with one more site, or why not.
({String? hosts, SiteRefusal? refused}) addSite(String stored, String typed) {
  final read = siteOf(typed);
  final site = read.site;
  if (site == null) return (hosts: null, refused: read.refused);
  final now = egressHostsOf(stored);
  if (now.any((host) => _same(host) == site)) return (hosts: null, refused: SiteRefusal.duplicate);
  final hosts = [...now, site].join(', ');
  if (hosts.length > egressAllowMax) return (hosts: null, refused: SiteRefusal.full);
  return isEgressAllow(hosts)
      ? (hosts: hosts, refused: null)
      : (hosts: null, refused: SiteRefusal.secret);
}

/// The stored text without its site number [at]; null for the last one.
String? removeSite(String stored, int at) {
  final now = egressHostsOf(stored);
  if (now.length < 2) return null;
  return [
    for (final (i, host) in now.indexed)
      if (i != at) host,
  ].join(', ');
}

/// The most marks of a site added from a chat that are kept (a list holds fewer sites).
const chatSitesMax = 100;

/// A host as "Always" in a chat stores it: one exact host as [siteOf] writes it - never a
/// wildcard, a range or a URL.
bool isChatSite(Object? value) =>
    value is String &&
    value.length <= 253 &&
    !value.contains('*') &&
    !value.contains('/') &&
    siteOf(value).site == value;

/// "Always" on a site the chat asked about: the settings that keep it, by the rules of a typed
/// site, or why it is not kept. No change where the list already has the host, or is empty: that
/// is "Any", and one host there would make it the only one read.
({Map<String, Object?> patch, SiteRefusal? refused}) allowSite(
  String egressAllow,
  List<String> fromChat,
  String host,
) {
  const unchanged = <String, Object?>{};
  final sites = egressHostsOf(egressAllow);
  if (sites.isEmpty) return (patch: unchanged, refused: null);
  final read = siteOf(host);
  final site = read.site;
  if (site == null) return (patch: unchanged, refused: read.refused);
  // The host as the core asked about it, or nothing: not what a URL or a pattern is cut to.
  if (site != _same(host) || !isChatSite(site)) return (patch: unchanged, refused: SiteRefusal.bad);
  final next = addSite(egressAllow, host);
  final hosts = next.hosts;
  if (hosts == null) {
    final refused = next.refused == SiteRefusal.duplicate ? null : next.refused;
    return (patch: unchanged, refused: refused);
  }
  final marks = [
    for (final h in fromChat)
      if (h != site && sites.any((s) => _same(s) == h)) h,
    site,
  ];
  return (
    patch: {
      'egressAllow': hosts,
      'egressFromChat': marks.length > chatSitesMax
          ? marks.sublist(marks.length - chatSitesMax)
          : marks,
    },
    refused: null,
  );
}

/// The marks after the person's own change of the list from [before] to [after]: a site they took
/// away, or typed themselves, is not one a chat added. A change to or from "Any" keeps them, as
/// the list comes back.
List<String> keptChatSites(List<String> marks, String before, String after) {
  final was = {for (final h in egressHostsOf(before)) _same(h)};
  final now = {for (final h in egressHostsOf(after)) _same(h)};
  if (was.isEmpty || now.isEmpty) return marks;
  return [
    for (final h in marks)
      if (was.contains(h) && now.contains(h)) h,
  ];
}
