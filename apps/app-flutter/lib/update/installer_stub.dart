// The web build: nothing replaces itself there (`installer_io.dart` is the computers').

import 'installer.dart';

/// No updater on the web.
UpdateInstaller? platformUpdateInstaller() => null;
