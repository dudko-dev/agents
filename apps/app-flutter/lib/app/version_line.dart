// Settings → App and data: which build this is - the version from pubspec.yaml, "Version 0.0.2".
// Off the web package_info_plus reads the platform's own record (the bundle, the package, the
// executable's version resource); on the web the build's `version.json`.

import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'controls.dart';
import 'i18n.dart';

/// The muted "Version 0.0.2" line; nothing until the platform answers, nothing if it fails.
class AppVersionLine extends StatefulWidget {
  const AppVersionLine({super.key});
  @override
  State<AppVersionLine> createState() => _AppVersionLineState();
}

class _AppVersionLineState extends State<AppVersionLine> {
  late final Future<PackageInfo> _info = PackageInfo.fromPlatform();

  @override
  Widget build(BuildContext context) => FutureBuilder<PackageInfo>(
    future: _info,
    builder: (context, snap) {
      final version = snap.data?.version ?? '';
      if (version.isEmpty) return const SizedBox.shrink();
      return Lead(tr('fl.appVersion', {'version': version}), size: 13);
    },
  );
}
