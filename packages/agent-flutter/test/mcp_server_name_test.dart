// A server's name, as the app makes it (`serverNameOf`): typed, else its host, never one taken.
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('typed: cleaned to letters, digits, _ and - (a tool name starts with it)', () {
    expect(mcpServerNameOf('My docs!', 'https://x.example.com/mcp', []), 'My_docs');
    expect(mcpServerNameOf('  __docs--  ', 'https://x.example.com', []), 'docs');
    expect(mcpServerNameOf('a' * 60, 'https://x.example.com', []).length, 40);
  });

  test('left empty: the host, without www / mcp / api, its first label', () {
    expect(mcpServerNameOf('', 'https://mcp.linear.app/sse', []), 'linear');
    expect(mcpServerNameOf('', 'https://www.example.com/mcp', []), 'example');
    expect(mcpServerNameOf('', 'https://api.github-copilot.com', []), 'github-copilot');
    expect(mcpServerNameOf('', 'http://127.0.0.1:8080/mcp', []), '127');
    expect(mcpServerNameOf('', 'not an address', []), 'server');
  });

  test('a name taken gets a number, within 40', () {
    expect(mcpServerNameOf('docs', 'https://x.example.com', ['docs']), 'docs_2');
    expect(mcpServerNameOf('docs', 'https://x.example.com', ['docs', 'docs_2']), 'docs_3');
    final long = 'b' * 40;
    expect(mcpServerNameOf(long, 'https://x', [long]), '${'b' * 37}_2');
  });

  test('a long name cut at `_` is numbered without `__`', () {
    final long = '${'b' * 36}_cc';
    expect(mcpServerNameOf(long, 'https://x', [long]), '${'b' * 36}_2');
  });
}
