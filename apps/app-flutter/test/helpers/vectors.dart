// Every vector a store keeps for a model, read through its pages (the app itself never holds them
// all at once).

import 'dart:typed_data';

import 'package:dudko_agent_app/search/semantic.dart';

Future<Map<String, Float32List>> readVectors(VectorStore store, String model) async {
  final all = <String, Float32List>{};
  await store.read(model, (page) async => all.addAll(page));
  return all;
}
