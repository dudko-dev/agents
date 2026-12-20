// The screen a launch shows while its old database is moved to the new store (once, on a device):
// a name, a line of what is happening, and a bar. Nothing else of the app is on screen then - and
// nothing of it runs: no store of the app is open yet.

import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:material_ui/material_ui.dart';

import '../app/i18n.dart';

/// [progress] is how far the move is (0 to 1), or null while that is not known yet.
class StorageUpdateScreen extends StatelessWidget {
  const StorageUpdateScreen({super.key, required this.progress});

  final ValueListenable<double?> progress;

  @override
  Widget build(BuildContext context) {
    final dark = WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark;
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
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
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
                        tr('fl.storage.title'),
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(tr('fl.storage.body')),
                    const SizedBox(height: 24),
                    ValueListenableBuilder<double?>(
                      valueListenable: progress,
                      builder: (context, value, _) => LinearProgressIndicator(
                        value: value,
                        semanticsLabel: tr('fl.storage.title'),
                        semanticsValue: value == null ? null : '${(value * 100).round()}%',
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
