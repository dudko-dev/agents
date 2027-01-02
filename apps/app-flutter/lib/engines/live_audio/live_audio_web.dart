// The microphone and the loudspeaker of a voice conversation in the browser: `createGeminiLiveAudio`
// of agent-web-ui (`voice/gemini-live-audio.ts`) in Dart, line for line; a change there is made
// here too. The microphone's pause and resume are its speech detector's (`voice/detector.ts`).

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:web/web.dart' as web;

import 'capture_worklet.dart';
import 'mic_errors.dart';
import 'pausable.dart';
import 'pcm_player.dart';

/// The sound of one voice session (`GeminiLiveTransport.createAudio`).
GeminiLiveAudio platformLiveAudio() => WebLiveAudio();

/// The person can speak over the agent: the browser cancels its echo.
bool liveAudioBargeIn(GeminiLiveAudio audio) => true;

/// No sound check in a browser: it cancels what it plays.
GeminiLiveAudio platformSoundCheckAudio({required bool processing}) => platformLiveAudio();

/// The browser cancels the echo of whatever it plays: readings need no loudspeaker of their own.
PcmPlayer Function()? platformTalkOutput() => null;

/// A context that does not run for this long hears and says nothing: the session must end.
const _stuck = Duration(seconds: 5);

class WebLiveAudio extends GeminiLiveAudio implements PausableLiveAudio, FadingSound {
  bool _closed = false;
  web.MediaStream? _stream;
  web.AudioContext? _input;
  web.AudioContext? _output;
  web.AudioWorkletNode? _capture;
  web.MediaStreamAudioSourceNode? _source;
  void Function(Object error)? _onLost;
  var _paused = false;
  // Which microphone is the one wanted: a pause and a resume pass one over.
  var _turn = 0;
  final _nodes = <({web.AudioBufferSourceNode node, double at, double duration})>[];

  /// What has played out and is no longer in [_nodes].
  double _past = 0;
  double _next = 0;
  // A streamed voice arrives unevenly: what begins anew starts a little later.
  final _lead = VoiceLead();

  /// What every piece plays through; a fade turns it down and the next piece gets a new one.
  web.GainNode? _gain;

  /// Keep a context running: a phone call or the system suspends it, and nothing would be heard
  /// while the page shows an open microphone. Completes when it runs, or with an error when it does
  /// not.
  Future<void> _run(web.AudioContext context) {
    final done = Completer<void>();
    late final StreamSubscription<web.Event> changes;
    late final Timer timer;
    void look([Object? _]) {
      if (done.isCompleted || (!_closed && context.state != 'running')) return;
      timer.cancel();
      unawaited(changes.cancel());
      done.complete();
    }

    timer = Timer(_stuck, () {
      unawaited(changes.cancel());
      done.completeError(StateError('The sound was stopped by the browser or the system'));
    });
    changes = _stateChanges(context).listen(look);
    context.resume().toDart.then(look, onError: (Object _) {});
    look();
    return done.future;
  }

  static Stream<web.Event> _stateChanges(web.AudioContext context) =>
      const web.EventStreamProvider<web.Event>('statechange').forTarget(context);

  static void _stop(web.MediaStream? stream) {
    for (final track in stream?.getTracks().toDart ?? const <web.MediaStreamTrack>[]) {
      track.stop();
    }
  }

  static Future<web.MediaStream> _microphone() async {
    try {
      return await web.window.navigator.mediaDevices
          .getUserMedia(
            web.MediaStreamConstraints(
              audio: web.MediaTrackConstraints(
                echoCancellation: true.toJS,
                noiseSuppression: true.toJS,
                autoGainControl: true.toJS,
                channelCount: 1.toJS,
              ),
            ),
          )
          .toDart;
    } catch (error) {
      throw microphoneRefused('$error');
    }
  }

  /// Hear [stream], once there is something to hear it with.
  void _connect(web.MediaStream stream) {
    final input = _input;
    final capture = _capture;
    if (input == null || capture == null) return;
    _source?.disconnect();
    _source = input.createMediaStreamSource(stream)..connect(capture);
    final turn = _turn;
    for (final track in stream.getAudioTracks().toDart) {
      track.addEventListener(
        'ended',
        ((web.Event _) {
          if (!_closed && turn == _turn) _onLost?.call(StateError('The microphone was lost'));
        }).toJS,
      );
    }
  }

  @override
  void pauseMicrophone() {
    if (_closed || _paused) return;
    _paused = true;
    _turn++;
    _source?.disconnect();
    _source = null;
    _stop(_stream);
    _stream = null;
  }

  @override
  Future<void> resumeMicrophone() async {
    if (_closed || !_paused) return;
    _paused = false;
    final turn = ++_turn;
    final stream = await _microphone();
    // Closed or paused again while the browser asked.
    if (_closed || turn != _turn) return _stop(stream);
    _stream = stream;
    _connect(stream);
  }

  void _release() {
    _stop(_stream);
    for (final context in [_input, _output]) {
      if (context != null && context.state != 'closed') {
        context.close().toDart.ignore();
      }
    }
  }

  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) async {
    // In the tap's own task: a context made later stays silent on iOS.
    final input = _input = web.AudioContext(
      web.AudioContextOptions(latencyHint: 'interactive'.toJS),
    );
    // At the model's rate: pieces resampled one by one would click where they meet.
    final output = _output = web.AudioContext(
      web.AudioContextOptions(latencyHint: 'interactive'.toJS, sampleRate: geminiLiveOutputRate),
    );
    final contexts = [input, output];
    for (final context in contexts) {
      context.resume().toDart.ignore();
    }
    _onLost = onLost;
    final turn = _turn;
    final stream = await _microphone();
    // Closed while the browser asked: the microphone goes at once. Paused then: it goes too, and
    // a resume asks for its own.
    if (_closed) {
      _stop(stream);
      return _release();
    }
    if (turn == _turn) {
      _stream = stream;
    } else {
      _stop(stream);
    }
    final url = web.URL.createObjectURL(
      web.Blob([captureWorklet.toJS].toJS, web.BlobPropertyBag(type: 'text/javascript')),
    );
    try {
      await input.audioWorklet.addModule(url).toDart;
    } finally {
      web.URL.revokeObjectURL(url);
    }
    if (_closed) return;
    final capture = web.AudioWorkletNode(
      input,
      'dd-gemini-live-capture',
      web.AudioWorkletNodeOptions(channelCount: 1, channelCountMode: 'explicit'),
    );
    capture.port.onmessage = ((web.MessageEvent event) {
      if (!_closed && !_paused) onAudio((event.data! as JSInt16Array).toDart);
    }).toJS;
    _capture = capture;
    if (_stream case final now?) _connect(now);
    // It writes silence; a node that leads nowhere may not run.
    capture.connect(input.destination);
    await Future.wait(contexts.map(_run));
    if (_closed) return;
    for (final context in contexts) {
      var trying = false;
      _stateChanges(context).listen((_) async {
        if (_closed || trying || context.state == 'running') return;
        trying = true;
        try {
          await _run(context);
        } catch (err) {
          if (!_closed) onLost(err);
        } finally {
          trying = false;
        }
      });
    }
  }

  @override
  void play(Int16List pcm) {
    final output = _output;
    if (_closed || output == null || pcm.isEmpty) return;
    final buffer = output.createBuffer(1, pcm.length, geminiLiveOutputRate);
    final samples = Float32List(pcm.length);
    for (var i = 0; i < pcm.length; i++) {
      samples[i] = pcm[i] / 0x8000;
    }
    buffer.copyToChannel(samples.toJS, 0);
    final gain = _gain ??= output.createGain()..connect(output.destination);
    final node = output.createBufferSource()
      ..buffer = buffer
      ..connect(gain);
    final now = output.currentTime;
    _next = _lead.startOf(_next, now);
    node.start(_next);
    _nodes.add((node: node, at: _next, duration: buffer.duration));
    _next += buffer.duration;
  }

  /// The moment of the output's clock that is being heard.
  double _heardAt() {
    final output = _output;
    if (output == null) return 0;
    // Not in every Safari.
    final late = (output as JSObject).getProperty<JSNumber?>('outputLatency'.toJS)?.toDartDouble;
    return output.currentTime - (late != null && late > 0 ? late : output.baseLatency);
  }

  @override
  num playedMs() {
    final now = _heardAt();
    while (_nodes.isNotEmpty && _nodes.first.at + _nodes.first.duration <= now) {
      _past += _nodes.removeAt(0).duration;
    }
    return (_past + (_nodes.isEmpty ? 0 : math.max(0, now - _nodes.first.at))) * 1000;
  }

  @override
  void silence() {
    for (final (:node, at: _, duration: _) in _nodes) {
      node
        ..stop()
        ..disconnect();
    }
    _forget();
  }

  /// Nothing of what was given is counted any more.
  void _forget() {
    _nodes.clear();
    _past = 0;
    _next = 0;
  }

  @override
  Future<void>? fadeOut(num ms) {
    final output = _output;
    final gain = _gain;
    if (_closed || output == null || gain == null || _nodes.isEmpty || !(ms > 0)) return null;
    final now = output.currentTime;
    final end = now + ms / 1000;
    gain.gain
      ..setValueAtTime(gain.gain.value, now)
      ..linearRampToValueAtTime(0, end);
    // One that would begin after that is never heard.
    for (final (:node, at: _, duration: _) in _nodes) {
      node.stop(end);
    }
    // The last to end: the gain is wanted until nothing plays through it.
    _nodes.last.node.onended = ((web.Event _) => gain.disconnect()).toJS;
    _gain = null;
    _forget();
    return Future.delayed(Duration(microseconds: (ms * 1000).round()));
  }

  @override
  Future<Int16List> decode(SpeechAudio audio) async {
    final output = _output;
    if (output == null) return Int16List(0);
    // Resampled to the context's rate. A copy: the browser takes the buffer it is given.
    final buffer = await output.decodeAudioData(Uint8List.fromList(audio.bytes).buffer.toJS).toDart;
    final samples = buffer.getChannelData(0).toDart;
    return Int16List.fromList([for (final v in samples) (v.clamp(-1, 1) * 0x7fff).truncate()]);
  }

  @override
  void close() {
    if (_closed) return;
    silence();
    _closed = true;
    _release();
  }
}
