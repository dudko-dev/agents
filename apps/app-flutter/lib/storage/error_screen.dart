// The screen a launch shows when the storage cannot be opened and the old database must not be
// used instead (`start_io.dart`: the new store is there, and does not open or read). Nothing of
// the app runs behind it; it offers what can be done: try again, save a copy of the files before
// anything else is tried, and - on a computer - quit.

import 'package:material_ui/material_ui.dart';

import '../app/i18n.dart';
import 'start_types.dart';

class StorageErrorScreen extends StatefulWidget {
  const StorageErrorScreen({super.key, required this.problem, required this.onRetry});

  final StorageBlocked problem;

  /// The person asked to try again.
  final VoidCallback onRetry;

  @override
  State<StorageErrorScreen> createState() => _StorageErrorScreenState();
}

class _StorageErrorScreenState extends State<StorageErrorScreen> {
  var _retrying = false;
  var _exporting = false;

  /// What the last copy came to: its words, or null before one was tried.
  String? _exported;
  var _exportFailed = false;

  // `runApp` with a new problem (the retry failed too) updates this state, it does not make a new
  // one: what the last problem left (a Retry that was pressed, a copy that was saved) is not this
  // problem's.
  @override
  void didUpdateWidget(StorageErrorScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.problem, widget.problem)) {
      _retrying = false;
      _exporting = false;
      _exported = null;
      _exportFailed = false;
    }
  }

  Future<void> _export() async {
    final export = widget.problem.export;
    if (export == null) return;
    setState(() {
      _exporting = true;
      _exported = null;
    });
    try {
      final saved = await export();
      if (!mounted) return;
      setState(() {
        _exporting = false;
        _exportFailed = false;
        _exported = saved ? tr('fl.storage.exported') : null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _exporting = false;
        _exportFailed = true;
        // Too much for one copy: the folder is the way (its path is on this screen too).
        _exported = e is StorageCopyTooLarge
            ? tr('fl.storage.exportTooLarge', {'folder': e.folder})
            : tr('fl.storage.exportFailed', {'error': '$e'});
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final dark = WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark;
    final problem = widget.problem;
    return MaterialApp(
      title: 'AI Agent by dudko.dev',
      debugShowCheckedModeBanner: false,
      locale: materialLocaleOf(appLanguage),
      supportedLocales: [for (final tag in appLocales) appLocaleOf(tag)],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF3F51B5),
          brightness: dark ? Brightness.dark : Brightness.light,
        ),
      ),
      builder: (context, child) =>
          Directionality(textDirection: appTextDirection(appLanguage), child: child!),
      home: Scaffold(
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 480),
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Semantics(
                        header: true,
                        liveRegion: true,
                        child: Text(
                          tr('fl.storage.errorTitle'),
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Text(tr('fl.storage.errorBody')),
                      const SizedBox(height: 12),
                      // What the store said: for the person who reports it.
                      SelectableText(
                        problem.detail,
                        key: const ValueKey('storage-error-detail'),
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                      if (problem.folder != null) ...[
                        const SizedBox(height: 12),
                        SelectableText(
                          tr('fl.storage.folder', {'folder': problem.folder!}),
                          key: const ValueKey('storage-folder'),
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ],
                      const SizedBox(height: 24),
                      Wrap(
                        spacing: 12,
                        runSpacing: 12,
                        children: [
                          FilledButton(
                            key: const ValueKey('storage-retry'),
                            onPressed: _retrying || _exporting
                                ? null
                                : () {
                                    setState(() => _retrying = true);
                                    widget.onRetry();
                                  },
                            child: Text(tr('fl.storage.retry')),
                          ),
                          if (problem.export != null)
                            OutlinedButton(
                              key: const ValueKey('storage-export'),
                              onPressed: _retrying || _exporting ? null : _export,
                              child: Text(tr('fl.storage.export')),
                            ),
                          if (problem.quit != null)
                            TextButton(
                              key: const ValueKey('storage-quit'),
                              onPressed: problem.quit,
                              child: Text(tr('fl.storage.quit')),
                            ),
                        ],
                      ),
                      if (_exporting || _retrying) ...[
                        const SizedBox(height: 16),
                        const LinearProgressIndicator(),
                      ],
                      if (_exported != null) ...[
                        const SizedBox(height: 16),
                        Semantics(
                          liveRegion: true,
                          child: Text(
                            _exported!,
                            key: const ValueKey('storage-export-result'),
                            style: _exportFailed
                                ? TextStyle(color: Theme.of(context).colorScheme.error)
                                : null,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
