// Off the web: the model's files under the app's support directory, by their address -
// `<root>/huggingface.co/<owner>/<name>/resolve/<commit>/<path>` - each written as `.part` and
// renamed only once whole and checked (`download.dart`). The transport is `package:http` with
// redirects NOT followed (the guard judges each), no cookie and no referrer (none is sent).

import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;

import 'catalog.dart';
import 'download.dart';

class FileModelStore implements ModelFileStore {
  FileModelStore(this.root);

  /// The directory the files live under (`device-models` in the app's support directory).
  final Directory root;

  static final _host = Uri.parse(modelHost).host;

  /// The file an address is kept in. Only an address of the model host maps to a file (the
  /// download checks the address first), and only inside [root]: a segment that is empty, a dot
  /// segment or carries a separator once decoded (`%2F`, `%5C`) is refused.
  String pathOf(String url) {
    final u = Uri.parse(url);
    if (u.scheme != 'https' ||
        u.host != _host ||
        u.pathSegments.any(
          (s) => s.isEmpty || s == '..' || s == '.' || s.contains('/') || s.contains(r'\'),
        )) {
      throw ArgumentError('not a model address');
    }
    return p.joinAll([root.path, _host, ...u.pathSegments]);
  }

  @override
  Future<int?> sizeOf(String url) async {
    final f = File(pathOf(url));
    return await f.exists() ? f.length() : null;
  }

  @override
  Future<ModelFileSink> create(String url) async {
    final path = pathOf(url);
    await Directory(p.dirname(path)).create(recursive: true);
    final part = File('$path.part');
    return _FileSink(part, path, part.openWrite());
  }

  @override
  Future<List<String>> keys() async {
    final base = Directory(p.join(root.path, _host));
    if (!await base.exists()) return const [];
    return [
      await for (final e in base.list(recursive: true, followLinks: false))
        if (e is File && !e.path.endsWith('.part'))
          '$modelHost/${p.split(p.relative(e.path, from: base.path)).join('/')}',
    ];
  }

  @override
  Future<void> delete(String url) async {
    final f = File(pathOf(url));
    if (await f.exists()) await f.delete();
    final part = File('${f.path}.part');
    if (await part.exists()) await part.delete();
  }

  /// Bytes the files of the model take here.
  Future<int> bytesKept(DeviceEmbeddingModel model) async {
    var n = 0;
    for (final f in model.files) {
      n += await sizeOf(modelFileUrl(model, f.path)) ?? 0;
    }
    return n;
  }
}

class _FileSink implements ModelFileSink {
  _FileSink(this.part, this.path, this.sink);
  final File part;
  final String path;
  final IOSink sink;
  var _closed = false;

  @override
  Future<void> add(Uint8List bytes) async {
    sink.add(bytes);
    // Hold the download to the disk's pace.
    await sink.flush();
  }

  @override
  Future<void> commit() async {
    _closed = true;
    await sink.close();
    await part.rename(path);
  }

  @override
  Future<void> discard() async {
    if (!_closed) {
      _closed = true;
      try {
        await sink.close();
      } catch (_) {}
    }
    try {
      if (await part.exists()) await part.delete();
    } catch (_) {}
  }
}

/// One GET, redirects not followed, nothing of the person's sent (no cookie jar, no referrer).
ModelFetch httpModelFetch([http.Client? client]) => (Uri url, AbortSignal signal) async {
  final own = client == null;
  final c = client ?? http.Client();
  final request = http.Request('GET', url)..followRedirects = false;
  final stop = Completer<Never>();
  final off = signal.addListener(() {
    if (!stop.isCompleted) stop.completeError(const DownloadStopped());
  });
  try {
    final answer = await Future.any([c.send(request), stop.future]);
    final controller = StreamController<List<int>>();
    StreamSubscription<List<int>>? sub;
    var closed = false;
    void close() {
      if (closed) return;
      closed = true;
      off();
      unawaited(controller.close());
      if (own) c.close();
    }

    controller.onListen = () {
      sub = answer.stream.listen(
        controller.add,
        onError: (Object e, StackTrace s) {
          controller.addError(e, s);
          close();
        },
        onDone: close,
        cancelOnError: true,
      );
    };
    controller.onCancel = () async {
      await sub?.cancel();
      close();
    };
    signal.addListener(() {
      unawaited(sub?.cancel());
      if (!closed) controller.addError(const DownloadStopped());
      close();
    });
    return FetchAnswer(
      status: answer.statusCode,
      url: url,
      location: answer.headers['location'],
      body: controller.stream,
      cancel: () async {
        final listening = sub;
        if (listening != null) {
          await listening.cancel();
        } else if (!closed) {
          // Never read: let the connection go.
          await answer.stream.listen((_) {}).cancel();
        }
        close();
      },
    );
  } catch (e) {
    off();
    if (own) c.close();
    rethrow;
  }
};
