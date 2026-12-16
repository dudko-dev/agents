// The neural G2P for words the lexicon does not know: the BART models
// PeterReid/graphemes_to_phonemes_en_{us,gb} (Apache-2.0) misaki uses instead of eSpeak - one
// encoder and one decoder layer, d_model 128 - run as misaki-js 0.2.0 runs them (`bart.js`,
// Apache-2.0): plain arithmetic, no ONNX Runtime, greedy, a key cache in the decoder, the output
// not cut at 20 tokens. Every step rounds to float32 where the JavaScript stores in a Float32Array,
// so the arithmetic is the same. The weights are read from the models' own `model.safetensors`
// (the same numbers misaki-js ships as `bart-*.bin`) and their `config.json`.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

const _bos = 1, _eos = 2;

/// A `.safetensors` file's float32 tensors by name (anything else refused).
Map<String, Float32List> readSafetensors(Uint8List bytes) {
  if (bytes.length < 8) throw const FormatException('not safetensors');
  final view = ByteData.sublistView(bytes);
  final n = view.getUint64(0, Endian.little);
  if (n <= 0 || 8 + n > bytes.length) throw const FormatException('not safetensors');
  final header = jsonDecode(utf8.decode(bytes.sublist(8, 8 + n))) as Map<String, Object?>;
  final base = 8 + n;
  final out = <String, Float32List>{};
  for (final MapEntry(:key, :value) in header.entries) {
    if (key == '__metadata__') continue;
    final t = value! as Map;
    if (t['dtype'] != 'F32') throw const FormatException('not float32');
    final offsets = (t['data_offsets'] as List).cast<int>();
    final shape = (t['shape'] as List).cast<int>();
    final count = shape.fold(1, (a, b) => a * b);
    final start = base + offsets[0];
    if (offsets[1] - offsets[0] != count * 4 || base + offsets[1] > bytes.length) {
      throw const FormatException('a broken tensor');
    }
    final copy = Uint8List.fromList(bytes.sublist(start, start + count * 4));
    final f = copy.buffer.asFloat32List();
    if (Endian.host != Endian.little) {
      final d = ByteData.sublistView(bytes, start, start + count * 4);
      for (var i = 0; i < count; i++) {
        f[i] = d.getFloat32(i * 4, Endian.little);
      }
    }
    out[key] = f;
  }
  return out;
}

double _erf(double x) {
  final ax = x.abs();
  if (ax > 6) return x.sign;
  double r;
  if (ax < 2.5) {
    var term = ax;
    var sum = ax;
    for (var n = 1; n < 100; n++) {
      term *= -ax * ax / n;
      final a = term / (2 * n + 1);
      sum += a;
      if (a.abs() < 1e-17) break;
    }
    r = (2 / math.sqrt(math.pi)) * sum;
  } else {
    var f = 0.0;
    for (var n = 60; n >= 1; n--) {
      f = (n / 2) / (ax + f);
    }
    r = 1 - math.exp(-ax * ax) / math.sqrt(math.pi) / (ax + f);
  }
  return x < 0 ? -r : r;
}

double _gelu(double v) => 0.5 * v * (1 + _erf(v / math.sqrt2));

/// The model: a word → its phonemes (misaki's symbols).
class Bart {
  Bart(Map<String, Object?> config, this._t)
    : _d = config['d_model']! as int,
      _encoderLayers = config['encoder_layers']! as int,
      _decoderLayers = config['decoder_layers']! as int,
      _encoderHeads = config['encoder_attention_heads']! as int,
      _decoderHeads = config['decoder_attention_heads']! as int,
      _encoderFfn = config['encoder_ffn_dim']! as int,
      _decoderFfn = config['decoder_ffn_dim']! as int,
      _phonemes = [
        for (final r in (config['phoneme_chars']! as String).runes) String.fromCharCode(r),
      ] {
    final g = (config['grapheme_chars']! as String).runes.toList();
    for (var i = 0; i < g.length; i++) {
      _graphemes[String.fromCharCode(g[i])] = i;
    }
    _shared = _w('model.shared.weight');
    _bias = _t['final_logits_bias'];
    _vocab = _shared.length ~/ _d;
    _positions = _w('model.decoder.embed_positions.weight').length ~/ _d - 2;
  }

  /// From the model's `config.json` and `model.safetensors`.
  factory Bart.fromFiles(Uint8List config, Uint8List weights) =>
      Bart(jsonDecode(utf8.decode(config)) as Map<String, Object?>, readSafetensors(weights));

  final Map<String, Float32List> _t;
  final int _d, _encoderLayers, _decoderLayers, _encoderHeads, _decoderHeads;
  final int _encoderFfn, _decoderFfn;
  final List<String> _phonemes;
  final _graphemes = <String, int>{};
  late final Float32List _shared;
  late final Float32List? _bias;
  late final int _vocab, _positions;
  static const _eps = 1e-5;

  Float32List _w(String name) => _t[name] ?? (throw FormatException('bart: no tensor $name'));

  // x: [n, inDim] · W: [outDim, inDim] (as nn.Linear) + b
  Float32List _linear(Float32List x, int n, Float32List w, Float32List? b, int inDim, int outDim) {
    final y = Float32List(n * outDim);
    for (var i = 0; i < n; i++) {
      final xo = i * inDim;
      for (var o = 0; o < outDim; o++) {
        final wo = o * inDim;
        var s = b != null ? b[o] : 0.0;
        for (var k = 0; k < inDim; k++) {
          s += x[xo + k] * w[wo + k];
        }
        y[i * outDim + o] = s;
      }
    }
    return y;
  }

  Float32List _layerNorm(Float32List x, int n, String prefix) {
    final g = _w('$prefix.weight');
    final b = _w('$prefix.bias');
    final d = _d;
    final y = Float32List(x.length);
    for (var i = 0; i < n; i++) {
      var mean = 0.0;
      for (var k = 0; k < d; k++) {
        mean += x[i * d + k];
      }
      mean /= d;
      var v = 0.0;
      for (var k = 0; k < d; k++) {
        final c = x[i * d + k] - mean;
        v += c * c;
      }
      final inv = 1 / math.sqrt(v / d + _eps);
      for (var k = 0; k < d; k++) {
        y[i * d + k] = (x[i * d + k] - mean) * inv * g[k] + b[k];
      }
    }
    return y;
  }

  static Float32List _add(Float32List a, Float32List b) {
    final y = Float32List(a.length);
    for (var i = 0; i < a.length; i++) {
      y[i] = a[i] + b[i];
    }
    return y;
  }

  Float32List _proj(String p, String name, Float32List x, int n) =>
      _linear(x, n, _w('$p.$name.weight'), _w('$p.$name.bias'), _d, _d);

  // q: [nq, D], k / v: [nkv, D]; causal: query i sees keys 0..offset+i
  Float32List _attend(
    String p,
    int heads,
    Float32List q,
    int nq,
    Float32List k,
    Float32List v,
    int nkv, [
    int? causalOffset,
  ]) {
    final d = _d;
    final hd = d ~/ heads;
    final scale = math.pow(hd, -0.5).toDouble();
    final out = Float32List(nq * d);
    final w = Float64List(nkv);
    for (var h = 0; h < heads; h++) {
      for (var i = 0; i < nq; i++) {
        final last = causalOffset == null ? nkv - 1 : causalOffset + i;
        var max = double.negativeInfinity;
        for (var j = 0; j <= last; j++) {
          var s = 0.0;
          for (var c = 0; c < hd; c++) {
            s += q[i * d + h * hd + c] * scale * k[j * d + h * hd + c];
          }
          w[j] = s;
          if (s > max) max = s;
        }
        var sum = 0.0;
        for (var j = 0; j <= last; j++) {
          sum += w[j] = math.exp(w[j] - max);
        }
        for (var c = 0; c < hd; c++) {
          var s = 0.0;
          for (var j = 0; j <= last; j++) {
            s += w[j] * v[j * d + h * hd + c];
          }
          out[i * d + h * hd + c] = s / sum;
        }
      }
    }
    return _proj(p, 'out_proj', out, nq);
  }

  Float32List _ffn(String p, Float32List x, int n, int ffDim) {
    final h = _linear(x, n, _w('$p.fc1.weight'), _w('$p.fc1.bias'), _d, ffDim);
    for (var i = 0; i < h.length; i++) {
      h[i] = _gelu(h[i]);
    }
    return _linear(h, n, _w('$p.fc2.weight'), _w('$p.fc2.bias'), ffDim, _d);
  }

  Float32List _embed(List<int> ids, String part, [int offset = 0]) {
    final pos = _w('model.$part.embed_positions.weight');
    final d = _d;
    final x = Float32List(ids.length * d);
    for (var i = 0; i < ids.length; i++) {
      for (var k = 0; k < d; k++) {
        x[i * d + k] = _shared[ids[i] * d + k] + pos[(offset + i + 2) * d + k];
      }
    }
    return _layerNorm(x, ids.length, 'model.$part.layernorm_embedding');
  }

  Float32List _encode(List<int> ids) {
    final n = ids.length;
    var h = _embed(ids, 'encoder');
    for (var l = 0; l < _encoderLayers; l++) {
      final p = 'model.encoder.layers.$l';
      final a = '$p.self_attn';
      h = _layerNorm(
        _add(
          h,
          _attend(
            a,
            _encoderHeads,
            _proj(a, 'q_proj', h, n),
            n,
            _proj(a, 'k_proj', h, n),
            _proj(a, 'v_proj', h, n),
            n,
          ),
        ),
        n,
        '$p.self_attn_layer_norm',
      );
      h = _layerNorm(_add(h, _ffn(p, h, n, _encoderFfn)), n, '$p.final_layer_norm');
    }
    return h;
  }

  /// [word]'s phonemes; an empty text when the network stops at once.
  String call(String word) {
    final d = _d;
    final limit = _positions;
    var ids = [_bos, for (final r in word.runes) _graphemes[String.fromCharCode(r)] ?? 3, _eos];
    if (ids.length > _positions) ids = ids.sublist(0, _positions);
    final enc = _encode(ids);
    final nEnc = ids.length;
    final layers = [
      for (var l = 0; l < _decoderLayers; l++)
        (
          k: Float32List(limit * d),
          v: Float32List(limit * d),
          ck: _proj('model.decoder.layers.$l.encoder_attn', 'k_proj', enc, nEnc),
          cv: _proj('model.decoder.layers.$l.encoder_attn', 'v_proj', enc, nEnc),
        ),
    ];
    var n = 0;
    int step(int id) {
      var h = _embed([id], 'decoder', n);
      for (var l = 0; l < layers.length; l++) {
        final layer = layers[l];
        final p = 'model.decoder.layers.$l';
        final a = '$p.self_attn';
        layer.k.setAll(n * d, _proj(a, 'k_proj', h, 1));
        layer.v.setAll(n * d, _proj(a, 'v_proj', h, 1));
        h = _layerNorm(
          _add(
            h,
            _attend(a, _decoderHeads, _proj(a, 'q_proj', h, 1), 1, layer.k, layer.v, n + 1, n),
          ),
          1,
          '$p.self_attn_layer_norm',
        );
        final c = '$p.encoder_attn';
        h = _layerNorm(
          _add(h, _attend(c, _decoderHeads, _proj(c, 'q_proj', h, 1), 1, layer.ck, layer.cv, nEnc)),
          1,
          '$p.encoder_attn_layer_norm',
        );
        h = _layerNorm(_add(h, _ffn(p, h, 1, _decoderFfn)), 1, '$p.final_layer_norm');
      }
      n++;
      var best = 0;
      var bestScore = double.negativeInfinity;
      for (var o = 0; o < _vocab; o++) {
        var s = _bias != null ? _bias[o] : 0.0;
        for (var k = 0; k < d; k++) {
          s += h[k] * _shared[o * d + k];
        }
        if (s > bestScore) {
          bestScore = s;
          best = o;
        }
      }
      return best;
    }

    final out = [_bos];
    while (out.length < limit) {
      final next = out.length == limit - 1 ? _eos : step(out.last);
      out.add(next);
      if (next == _eos) break;
    }
    return out.where((x) => x > 3).map((x) => x < _phonemes.length ? _phonemes[x] : '').join();
  }
}
