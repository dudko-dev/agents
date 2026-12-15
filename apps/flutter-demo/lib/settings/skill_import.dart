// Importing a SKILL.md from an address: the text is DATA. Only https, no credentials in the
// address, a redirect is not followed (off the web: a browser follows its own, under its
// cross-origin rules), and not a byte over the cap is read.

import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'demo_settings.dart';

/// At most this many bytes of a SKILL.md are read (UTF-8: up to four bytes a character).
const maxSkillMarkdownBytes = maxSkillMarkdownChars * 4;

/// The text at [url] - at most [maxSkillMarkdownBytes] of it. Refused: an address that is not
/// plain https, a redirect, an answer that is not 2xx, a body over the cap.
Future<String> fetchSkillMarkdown(Uri url, {http.Client? client}) async {
  if (skillImportUrl('$url') == null) {
    throw const FormatException('a SKILL.md is imported from an https address');
  }
  final c = client ?? http.Client();
  try {
    final request = http.Request('GET', url)..followRedirects = false;
    final res = await c.send(request).timeout(const Duration(seconds: 20));
    if (res.statusCode >= 300 && res.statusCode < 400) {
      throw const FormatException('the address redirects: give the address of the SKILL.md itself');
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw FormatException('could not fetch the SKILL.md: HTTP ${res.statusCode}');
    }
    final bytes = <int>[];
    await for (final chunk in res.stream.timeout(const Duration(seconds: 20))) {
      if (bytes.length + chunk.length > maxSkillMarkdownBytes) {
        throw const FormatException(
          'the SKILL.md is too long (more than $maxSkillMarkdownBytes bytes)',
        );
      }
      bytes.addAll(chunk);
    }
    return utf8.decode(bytes, allowMalformed: true);
  } on TimeoutException {
    throw const FormatException('the address did not answer in time');
  } finally {
    if (client == null) c.close();
  }
}
