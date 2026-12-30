// The sites `web_fetch` may read, as Settings → Tools lists them (the web app's
// `agent/egress.ts`): one text of hosts, as it is kept and backed up. An empty text means ANY
// site, so only the person's own choice writes it: the last site of a list is never removed.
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
