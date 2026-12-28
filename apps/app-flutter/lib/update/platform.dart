// The updater of this platform: none on the web, Android and iOS (`installer_stub.dart`,
// `installer_io.dart`).

export 'installer_stub.dart' if (dart.library.io) 'installer_io.dart' show platformUpdateInstaller;
