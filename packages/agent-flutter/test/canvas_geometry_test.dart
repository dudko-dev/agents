// The canvas's maths and the graph sheet's layout, held to the TypeScript: every case of
// test/generated/canvas_cases.json (agent-web-ui's `./canvas` and `./pipeline` run on fixed and
// seeded random inputs by tool/gen_canvas_fixtures.mjs) is run through the Dart port with the same
// arguments, and the answers must be the same - numbers to 1e-6, path strings to their numbers.
// The generator's --check is a test too: a change to the TypeScript makes this red until the
// fixtures are generated again (and the port follows).

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

CanvasPoint _p(Object? j) {
  final m = j as Map;
  return CanvasPoint((m['x'] as num).toDouble(), (m['y'] as num).toDouble());
}

CanvasSize _s(Object? j) {
  final m = j as Map;
  return CanvasSize((m['width'] as num).toDouble(), (m['height'] as num).toDouble());
}

CanvasRect _r(Object? j) {
  final m = j as Map;
  return CanvasRect(
    (m['x'] as num).toDouble(),
    (m['y'] as num).toDouble(),
    (m['width'] as num).toDouble(),
    (m['height'] as num).toDouble(),
  );
}

CanvasViewport _v(Object? j) {
  final m = j as Map;
  return CanvasViewport(
    x: (m['x'] as num).toDouble(),
    y: (m['y'] as num).toDouble(),
    zoom: (m['zoom'] as num).toDouble(),
  );
}

CanvasCurve _c(Object? j) {
  final m = j as Map;
  return CanvasCurve(_p(m['p0']), _p(m['p1']), _p(m['p2']), _p(m['p3']));
}

EdgeRoute _route(Object? j) {
  final m = j as Map;
  return EdgeRoute(
    id: m['id'] as String,
    kind: m['kind'] as String,
    points: [for (final p in m['points'] as List) _p(p)],
    curve: m['curve'] == null ? null : _c(m['curve']),
    path: m['path'] as String,
    label: _p(m['label']),
  );
}

RouteNode _node(Object? j) => RouteNode((j as Map)['id'] as String, _r(j));

double _d(Object? n) => (n as num).toDouble();
double? _od(Object? n) => n == null ? null : _d(n);

/// Runs one case's function in Dart; the answer as JSON.
Object? run(String fn, List<Object?> a) {
  Object? opt(int i) => a.length > i ? a[i] : null;
  switch (fn) {
    case 'clamp':
      return clamp(_d(a[0]), _d(a[1]), _d(a[2]));
    case 'screenToWorld':
      return screenToWorld(_p(a[0]), _v(a[1])).toJson();
    case 'worldToScreen':
      return worldToScreen(_p(a[0]), _v(a[1])).toJson();
    case 'panBy':
      return panBy(_v(a[0]), _d(a[1]), _d(a[2])).toJson();
    case 'zoomAt':
      return (a.length > 3
              ? zoomAt(_v(a[0]), _d(a[1]), _p(a[2]), _d(a[3]), _d(a[4]))
              : zoomAt(_v(a[0]), _d(a[1]), _p(a[2])))
          .toJson();
    case 'pinchViewport':
      final b = a[1] as List;
      final f = a[2] as List;
      return pinchViewport(_v(a[0]), (_p(b[0]), _p(b[1])), (_p(f[0]), _p(f[1]))).toJson();
    case 'centerOn':
      return centerOn(_r(a[0]), _s(a[1]), _d(a[2])).toJson();
    case 'isRectVisible':
      return isRectVisible(_r(a[0]), _s(a[1]), _v(a[2]));
    case 'rectContains':
      return rectContains(_r(a[0]), _p(a[1]));
    case 'inputAnchor':
      return inputAnchor(_r(a[0])).toJson();
    case 'outputAnchor':
      return outputAnchor(_r(a[0]), a[1] as int, a[2] as int).toJson();
    case 'snapTo':
      return snapTo(_d(a[0]), _d(a[1]));
    case 'snapPoint':
      return snapPoint(_p(a[0]), _d(a[1])).toJson();
    case 'boundsOf':
      return boundsOf([for (final r in a[0] as List) _r(r)])?.toJson();
    case 'fitViewport':
      final o = opt(2) as Map?;
      return fitViewport(
        [for (final r in a[0] as List) _r(r)],
        _s(a[1]),
        FitOptions(
          padding: _od(o?['padding']),
          minZoom: _od(o?['minZoom']),
          maxZoom: _od(o?['maxZoom']),
        ),
      ).toJson();
    case 'edgeCurve':
      final o = opt(2) as Map?;
      return edgeCurve(_p(a[0]), _p(a[1]), clearance: _od(o?['clearance'])).toJson();
    case 'curvePath':
      return curvePath(_c(a[0]));
    case 'curvePoint':
      return curvePoint(_c(a[0]), _d(a[1])).toJson();
    case 'distanceToCurve':
      return a.length > 2
          ? distanceToCurve(_c(a[0]), _p(a[1]), a[2] as int)
          : distanceToCurve(_c(a[0]), _p(a[1]));
    case 'segmentHitsRect':
      return segmentHitsRect(_p(a[0]), _p(a[1]), _r(a[2]));
    case 'hitNode':
      return hitNode([for (final n in a[0] as List) _node(n)], _p(a[1]));
    case 'estimateLabelSize':
      return estimateLabelSize(a.isEmpty ? null : a[0] as String?).toJson();
    case 'roundedPath':
      final points = [for (final p in a[0] as List) _p(p)];
      return a.length > 1 ? roundedPath(points, _d(a[1])) : roundedPath(points);
    case 'readingOrder':
      final nodes = [
        for (final n in a[0] as List)
          (id: (n as Map)['id'] as String, x: _d(n['x']), y: _d(n['y'])),
      ];
      return a.length > 1 ? readingOrder(nodes, _d(a[1])) : readingOrder(nodes);
    case 'routeEdges':
      final o = opt(2) as Map?;
      return [
        for (final r in routeEdges(
          [for (final n in a[0] as List) _node(n)],
          [
            for (final e in a[1] as List)
              RouteEdge(
                id: (e as Map)['id'] as String,
                from: e['from'] as String,
                to: e['to'] as String,
                start: _p(e['start']),
                end: _p(e['end']),
                label: e['label'] == null ? null : _s(e['label']),
              ),
          ],
          RouteOptions(
            stub: _od(o?['stub']),
            spacing: _od(o?['spacing']),
            clearance: _od(o?['clearance']),
            radius: _od(o?['radius']),
          ),
        ))
          r.toJson(),
      ];
    case 'distanceToRoute':
      return distanceToRoute(_route(a[0]), _p(a[1]));
    case 'routeHitsRect':
      return routeHitsRect(_route(a[0]), _r(a[1]), _d(a[2]));
    case 'hitEdge':
      return hitEdge([
        for (final e in a[0] as List) HitEdge.route((e as Map)['id'] as String, _route(e['route'])),
      ], _p(a[1]));
    case 'autoLayout':
      final o = (opt(1) as Map?) ?? const {};
      return autoLayout(
        (a[0] as Map).cast<String, Object?>(),
        columnGap: _od(o['columnGap']) ?? 320,
        rowGap: _od(o['rowGap']) ?? 170,
        all: o['all'] == true,
      );
    case 'graphSheetLayout':
      final o = a[1] as Map;
      return graphSheetLayout(
        (a[0] as Map).cast<String, Object?>(),
        width: _d(o['width']),
        height: _d(o['height']),
        columnGap: _od(o['columnGap']) ?? 290,
        rowGap: _od(o['rowGap']) ?? 140,
        padding: _od(o['padding']) ?? 64,
        maxZoom: _od(o['maxZoom']) ?? 1.5,
      );
  }
  throw StateError('no Dart function for $fn');
}

final _number = RegExp(r'-?\d+(\.\d+)?(e[-+]?\d+)?');

/// Where [got] differs from [want] (null: the same), numbers within 1e-6, a path's numbers within
/// a rounding step (the TypeScript and Dart may round a last digit apart).
String? differs(Object? want, Object? got, [String at = r'$']) {
  if (want is num && got is num) {
    return (want - got).abs() <= 1e-6 * (1 + want.abs()) ? null : '$at: $want != $got';
  }
  if (want is String && got is String) {
    if (want == got) return null;
    final a = [for (final m in _number.allMatches(want)) double.parse(m[0]!)];
    final b = [for (final m in _number.allMatches(got)) double.parse(m[0]!)];
    if (want.replaceAll(_number, '#') != got.replaceAll(_number, '#') || a.length != b.length) {
      return '$at: "$want" != "$got"';
    }
    for (var i = 0; i < a.length; i++) {
      if ((a[i] - b[i]).abs() > 0.0101) return '$at: "$want" != "$got"';
    }
    return null;
  }
  if (want is List && got is List) {
    if (want.length != got.length) return '$at: ${want.length} items != ${got.length}';
    for (var i = 0; i < want.length; i++) {
      final d = differs(want[i], got[i], '$at[$i]');
      if (d != null) return d;
    }
    return null;
  }
  if (want is Map && got is Map) {
    final keys = {...want.keys, ...got.keys};
    for (final k in keys) {
      if (want.containsKey(k) != got.containsKey(k)) return '$at.$k: present in one only';
      final d = differs(want[k], got[k], '$at.$k');
      if (d != null) return d;
    }
    return null;
  }
  return want == got ? null : '$at: $want != $got';
}

void main() {
  test('the fixtures are up to date with agent-web-ui (tool/gen_canvas_fixtures.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_canvas_fixtures.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });

  final file = File('test/generated/canvas_cases.json');
  final cases = ((jsonDecode(file.readAsStringSync()) as Map)['cases'] as List)
      .cast<Map<String, Object?>>();

  test('the cases cover every function of the port', () {
    expect(
      {for (final c in cases) c['fn']},
      {
        'clamp',
        'screenToWorld',
        'worldToScreen',
        'panBy',
        'zoomAt',
        'pinchViewport',
        'centerOn',
        'isRectVisible',
        'rectContains',
        'inputAnchor',
        'outputAnchor',
        'snapTo',
        'snapPoint',
        'boundsOf',
        'fitViewport',
        'edgeCurve',
        'curvePath',
        'curvePoint',
        'distanceToCurve',
        'segmentHitsRect',
        'hitNode',
        'estimateLabelSize',
        'roundedPath',
        'readingOrder',
        'routeEdges',
        'distanceToRoute',
        'routeHitsRect',
        'hitEdge',
        'autoLayout',
        'graphSheetLayout',
      },
    );
  });

  final byFn = <String, List<Map<String, Object?>>>{};
  for (final c in cases) {
    (byFn[c['fn'] as String] ??= []).add(c);
  }
  for (final MapEntry(key: fn, value: list) in byFn.entries) {
    test('$fn: the same answers as the TypeScript (${list.length} cases)', () {
      for (final (i, c) in list.indexed) {
        final args = (c['args'] as List).toList();
        final got = jsonDecode(jsonEncode(run(fn, args)));
        final d = differs(c['out'], got);
        expect(d, isNull, reason: '$fn case $i ${jsonEncode(args)}');
      }
    });
  }

  test('JavaScript rounding and numbers', () {
    expect(jsRound(2.5), 3);
    expect(jsRound(-2.5), -2);
    expect(jsRound(0.49999999999999994), 0);
    expect(jsNumber(12.0), '12');
    expect(jsNumber(-0.0), '0');
    expect(jsNumber(12.25), '12.25');
  });
}
