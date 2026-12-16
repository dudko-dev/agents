// The store screenshots' model: a scripted endpoint on 127.0.0.1 that answers the app's real
// requests as Google AI (Gemini's REST API, streamed or not) and OpenAI (its model listing) would.
// Every answer is canned. The stage is read from the system instruction ("You are the PLANNER"
// ...), the scenario from the person's request, the step from the executor's prompt, progress
// from the tool results already in the request. No key is checked or kept.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'store_fixtures.dart';

const _itinerary = '''# Three days in the Dolomites, for two

## Day 1 - Arrive and warm up
- Morning train to Ortisei, check in, leave the bags
- Easy loop on the Seceda plateau (2.5 h, 400 m up)
- Dinner in town, early night

## Day 2 - The long one
- Cable car to Col Raiser, hike to Rifugio Firenze (5 h)
- Picnic lunch at the hut, back down by 17:00

## Day 3 - Lakes and home
- Lago di Braies at sunrise, the shore path (1.5 h)
- Afternoon train home
''';

const _packing = '''# Packing list (two people)

- [ ] Hiking boots, broken in
- [ ] Rain jacket and a warm layer each
- [ ] Sun hat, sunglasses, sunscreen
- [ ] 2 x 1.5 L water bottles
- [ ] First-aid kit and blister plasters
- [ ] Offline map and a power bank
- [ ] Snacks for the long day
''';

const _budget = '''item,per person (EUR),for two (EUR)
Train tickets,85,170
Guesthouse (2 nights),90,180
Cable cars,38,76
Food and huts,75,150
Total,288,576
''';

/// The request of scene 01 (a plan of three steps, each writing a file).
const tripRequest =
    'Plan a 3-day hiking trip in the Dolomites for two: an itinerary, a packing list and a '
    'budget. Save each as a file.';

/// The request of scene 02 (a picture made by the provider's image model).
const pictureRequest = 'Make a cover picture for the trip plan.';

typedef _Step = ({
  String description,
  String outcome,
  String tool,
  String complexity,
  Map<String, Object?> args,
  String done,
});

typedef _Scenario = ({RegExp match, String thought, List<_Step> steps, String answer});

final List<_Scenario> _scenarios = [
  (
    match: RegExp('Dolomites', caseSensitive: false),
    thought:
        'Three deliverables: an itinerary, a packing list and a budget. Each goes into its own '
        'file so they can be opened later.',
    steps: [
      (
        description: 'Draft the day-by-day itinerary and save it as /trip/itinerary.md',
        outcome: 'itinerary.md in the workspace',
        tool: 'fs_write',
        complexity: 'medium',
        args: {'path': '/trip/itinerary.md', 'content': _itinerary},
        done: 'Saved the itinerary to /trip/itinerary.md: three days, one long hike on day 2.',
      ),
      (
        description: 'Write a packing list for two and save it as /trip/packing-list.md',
        outcome: 'packing-list.md in the workspace',
        tool: 'fs_write',
        complexity: 'low',
        args: {'path': '/trip/packing-list.md', 'content': _packing},
        done: 'Saved a seven-item packing list to /trip/packing-list.md.',
      ),
      (
        description: 'Estimate the budget and save it as /trip/budget.csv',
        outcome: 'budget.csv with a total',
        tool: 'fs_write',
        complexity: 'low',
        args: {'path': '/trip/budget.csv', 'content': _budget},
        done: 'Saved the budget to /trip/budget.csv: about 576 EUR for two.',
      ),
    ],
    answer: '''Your three-day trip is planned and saved in **/trip**:

1. **itinerary.md** - Seceda on day 1, the long hike to Rifugio Firenze on day 2, Lago di Braies at sunrise on day 3.
2. **packing-list.md** - seven essentials for two, rain gear included.
3. **budget.csv** - an estimate for two:

| Item | For two (EUR) |
| --- | ---: |
| Train tickets | 170 |
| Guesthouse, 2 nights | 180 |
| Cable cars | 76 |
| Food and huts | 150 |
| **Total** | **576** |

Prices are estimates - check the cable car timetable before day 2.''',
  ),
  (
    match: RegExp('cover picture', caseSensitive: false),
    thought: 'One picture for the cover of the trip plan.',
    steps: [
      (
        description: 'Generate a cover picture of mountains at sunrise',
        outcome: 'a picture in /media',
        tool: 'generate_image',
        complexity: 'low',
        args: {
          'prompt':
              'A calm flat illustration of jagged mountain peaks at sunrise above a small alpine '
              'lake, soft warm colours',
          'aspectRatio': '4:3',
        },
        done: 'Generated the cover picture.',
      ),
    ],
    answer:
        'Here is a cover for your trip plan: jagged peaks at sunrise over a small alpine lake. '
        'It is saved in **/media**, next to the plan in /trip.',
  ),
];

/// The scripted endpoint. [picture] is the PNG the image model "makes".
class ScriptedModels {
  ScriptedModels(this.picture);
  final Uint8List picture;
  late final HttpServer _server;

  /// Each request, for the log when a scene goes wrong.
  final log = <String>[];

  int get port => _server.port;

  Future<void> start() async {
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    _server.listen(_handle);
  }

  Future<void> close() => _server.close(force: true);

  Future<void> _handle(HttpRequest req) async {
    final raw = await utf8.decoder.bind(req).join();
    final path = req.uri.path;
    try {
      if (path.startsWith('/openai/')) {
        log.add('openai ${req.method} $path');
        if (req.method == 'GET' && path.endsWith('/models')) {
          return await _send(req, 200, openAiModelsJson);
        }
        return await _send(
          req,
          404,
          jsonEncode({
            'error': {'message': 'not scripted'},
          }),
        );
      }
      if (req.method == 'GET' && RegExp(r'/models/?$').hasMatch(path)) {
        log.add('google listing');
        return await _send(req, 200, googleModelsJson);
      }
      final m = RegExp(r'/models/([^:/]+):(\w+)').firstMatch(path);
      if (m == null) {
        log.add('unknown ${req.method} $path');
        return await _send(
          req,
          404,
          jsonEncode({
            'error': {'code': 404, 'status': 'NOT_FOUND'},
          }),
        );
      }
      final body = raw.isEmpty ? <String, Object?>{} : jsonDecode(raw) as Map<String, Object?>;
      final config = body['generationConfig'] as Map<String, Object?>? ?? const {};
      final modalities = config['responseModalities'] as List<Object?>? ?? const [];
      if (modalities.contains('IMAGE')) {
        log.add('image ${m.group(1)}');
        return await _send(
          req,
          200,
          jsonEncode(
            _chunk([
              {
                'inlineData': {'mimeType': 'image/png', 'data': base64Encode(picture)},
              },
            ]),
          ),
        );
      }
      final out = _answer(body);
      log.add('${m.group(1)} ${m.group(2)} ${out.stage}');
      if (m.group(2) == 'streamGenerateContent') {
        req.response.statusCode = 200;
        req.response.headers.contentType = ContentType('text', 'event-stream', charset: 'utf-8');
        final text = out.parts.first['text'];
        if (text is String && out.stage == 'synthesizer') {
          // The answer streamed in a few pieces, as a real stream arrives.
          const n = 4;
          final size = (text.length / n).ceil();
          for (var i = 0; i < n; i++) {
            final end = ((i + 1) * size).clamp(0, text.length);
            final piece = _chunk([
              {'text': text.substring(i * size, end)},
            ], last: i == n - 1);
            req.response.write('data: ${jsonEncode(piece)}\n\n');
            await req.response.flush();
            await Future<void>.delayed(const Duration(milliseconds: 60));
          }
        } else {
          req.response.write('data: ${jsonEncode(_chunk(out.parts))}\n\n');
        }
        return await req.response.close();
      }
      return await _send(req, 200, jsonEncode(_chunk(out.parts)));
    } catch (e) {
      log.add('error $path: $e');
      return await _send(
        req,
        500,
        jsonEncode({
          'error': {'message': '$e'},
        }),
      );
    }
  }

  Future<void> _send(HttpRequest req, int status, String body) {
    req.response
      ..statusCode = status
      ..headers.contentType = ContentType.json
      ..write(body);
    return req.response.close();
  }

  static Map<String, Object?> _chunk(List<Map<String, Object?>> parts, {bool last = true}) => {
    'candidates': [
      {
        'content': {'role': 'model', 'parts': parts},
        if (last) 'finishReason': 'STOP',
        'index': 0,
      },
    ],
    'usageMetadata': {
      'promptTokenCount': 1840,
      'candidatesTokenCount': 212,
      'totalTokenCount': 2052,
    },
    'modelVersion': 'scripted',
  };

  static String _stageOf(String system) {
    for (final s in const ['PLANNER', 'EXECUTOR', 'REPLANNER', 'SYNTHESIZER']) {
      if (system.contains('You are the $s')) return s.toLowerCase();
    }
    return 'other';
  }

  static ({String stage, List<Map<String, Object?>> parts}) _answer(Map<String, Object?> body) {
    final system = ((body['systemInstruction'] as Map?)?['parts'] as List? ?? const [])
        .map((p) => (p as Map)['text'] ?? '')
        .join('\n');
    final stage = _stageOf(system);
    final contents = (body['contents'] as List? ?? const []).cast<Map<String, Object?>>();
    final parts = [
      for (final c in contents) ...(c['parts'] as List? ?? const []).cast<Map<String, Object?>>(),
    ];
    final all = parts.map((p) => p['text'] ?? '').join('\n');
    final goal = RegExp(r'GOAL: ([^\n]+)').firstMatch(all)?.group(1);
    final lastUser = contents.lastWhere((c) => c['role'] == 'user', orElse: () => const {});
    final lastText = (lastUser['parts'] as List? ?? const [])
        .map((p) => (p as Map)['text'] ?? '')
        .join('\n');
    _Scenario? find(String text) {
      for (final s in _scenarios) {
        if (s.match.hasMatch(text)) return s;
      }
      return null;
    }

    // The latest request decides the scenario (the chat's history holds the earlier one too).
    final sc = find(goal ?? lastText) ?? find(lastText) ?? find(all);
    final responses = parts.where((p) => p['functionResponse'] != null).length;
    List<Map<String, Object?>> text(String t) => [
      {'text': t},
    ];
    if (sc == null) {
      return (
        stage: stage,
        parts: text(
          stage == 'planner'
              ? jsonEncode({
                  'thought': 'One step.',
                  'steps': [
                    {'description': 'Answer the question', 'complexity': 'low'},
                  ],
                })
              : 'Happy to help. What would you like to plan?',
        ),
      );
    }
    switch (stage) {
      case 'planner':
        return (
          stage: stage,
          parts: text(
            jsonEncode({
              'thought': sc.thought,
              'steps': [
                for (final s in sc.steps)
                  {
                    'description': s.description,
                    'expectedOutcome': s.outcome,
                    'suggestedTools': [s.tool],
                    'complexity': s.complexity,
                  },
              ],
            }),
          ),
        );
      case 'executor':
        final n = RegExp(r'STEP (\d+)/\d+').firstMatch(all);
        var idx = n == null ? 0 : int.parse(n.group(1)!) - 1;
        if (idx < 0 || idx >= sc.steps.length) idx = 0;
        final step = sc.steps[idx];
        if (responses == 0) {
          return (
            stage: stage,
            parts: [
              {
                'functionCall': {'name': step.tool, 'args': step.args},
              },
            ],
          );
        }
        return (stage: stage, parts: text(step.done));
      case 'replanner':
        final done = sc.steps.where((s) => all.contains(s.done)).length;
        final finish = done >= sc.steps.length;
        return (
          stage: stage,
          parts: text(
            jsonEncode({
              'decision': finish ? 'finish' : 'continue',
              'reason': finish ? 'Every part is saved.' : 'The next step is still to do.',
            }),
          ),
        );
      case 'synthesizer':
        return (stage: stage, parts: text(sc.answer));
      default:
        return (stage: stage, parts: text('OK'));
    }
  }
}
