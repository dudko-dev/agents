// The words of pictures on this device (the app's `od.consentImages*`, `od.imageLicence*`,
// `od.gpuOnly` / `od.f16Only`, `od.deleteAskImages`): the consent says what is downloaded, where it
// runs and what its licence forbids before a byte is fetched - each model's own words, its licence
// named and linked (SANA-Sprint's second, Gemma's terms, too); Delete says that no provider takes
// over; a model that does not run here is listed with why.

import '../app/i18n.dart';
import '../ondevice/device_option_picker.dart';
import '../search/device/catalog.dart';
import '../search/device/device_ui.dart';
import 'picture_catalog.dart';
import 'picture_worker_spec.dart';
import 'pictures.dart';

/// The app's `od.consentImagesCpu`, with where the files are kept and where the runtime comes from
/// as this platform has them, and the side of the model's picture.
String odConsentImagesCpu(
  String size, {
  required String keptWhere,
  required String runtime,
  int side = 512,
}) => tr('fl.od.consentImagesCpu', {
  'size': size,
  'kept': keptWhere,
  'runtime': runtime,
  'side': '$side',
});

/// The app's `od.imageLicenceRail`: what the model's licence forbids (OpenRAIL-M's Attachment A).
String odImageLicenceRail(String license) => tr('od.imageLicenceRail', {'license': license});

/// The app's `od.deleteAskImages`.
String odDeleteAskImages(String model, String size) =>
    tr('od.deleteAskImages', {'model': model, 'size': size});

/// The size of the picture worker's runtime (onnxruntime-web's WebGPU build and the worker), as
/// the consents of the web build's graphics-chip models say it.
String get pictureGpuRuntimeSize => formatModelSize(pictureGpuRuntimeBytes);

/// What the consent says [m]'s download is and does, on this platform ([web]: the browser's).
String Function(String size, {required String keptWhere, required String runtime})
pictureConsentWhat(DeviceImageModel m, {required bool web}) {
  if (web && m.webgpu) {
    // The web app's own words: kept in this browser, the runtime (its size) from this site.
    return (size, {required keptWhere, required runtime}) {
      final values = {'size': size, 'runtime': pictureGpuRuntimeSize};
      return switch (m.size) {
        384 => tr('od.consentImages', values),
        512 => tr('od.consentImages512', values),
        _ => tr('od.consentImages1024', values),
      };
    };
  }
  return (size, {required keptWhere, required runtime}) =>
      odConsentImagesCpu(size, keptWhere: keptWhere, runtime: runtime, side: m.size);
}

/// What [m]'s licence forbids, said before the yes (null: nothing beyond the licence).
String? pictureUseRestrictions(DeviceImageModel m) => switch (m.restrictions) {
  UseRestrictions.rail => tr('od.imageLicenceRail', {'license': m.license}),
  UseRestrictions.deepseek => tr('od.imageLicence', {'license': m.license}),
  UseRestrictions.gemma => tr('od.imageLicenceGemma', {'license': m.license}),
  null => null,
};

/// The line under [m]'s name: where it runs and what it needs.
String? pictureDetail(DeviceImageModel m, {required bool web}) {
  if (web && m.webgpu) {
    final first = tr('od.gpuFirst', {'size': pictureGpuRuntimeSize});
    final memory = m.gpuMemory;
    return memory == null
        ? first
        : '$first ${tr('od.gpuMemoryUnsure', {'model': m.label, 'memory': formatModelSize(memory)})}';
  }
  if (m.native == NativeReach.desktop) {
    return tr('fl.img.desktopOnly', {'model': m.label, 'memory': formatModelSize(m.memory ?? 0)});
  }
  return null;
}

/// What happens while [m] makes the pictures (said once it is here and chosen).
String pictureNote(DeviceImageModel m) =>
    tr('fl.img.deviceNote', {'model': m.label, 'side': '${m.size}'});

/// Why [m] is not offered here, short (its row) and whole (the note when it is picked).
({String short, String note}) pictureWhyNot(DeviceImageModel m, String why) {
  final memory = formatModelSize(m.memory ?? 0);
  return switch (why) {
    'noWebgpu' => (
      short: tr('pick.unavailable', {'reason': tr('pick.why.noWebgpu')}),
      note: tr('od.gpuOnly', {'model': m.label}),
    ),
    'noF16' => (
      short: tr('pick.unavailable', {'reason': tr('pick.why.noF16')}),
      note: tr('od.f16Only', {'model': m.label}),
    ),
    'webOnly' => (
      short: tr('pick.unavailable', {'reason': tr('fl.pick.why.webOnly')}),
      note: tr('fl.img.webOnly', {'model': m.label}),
    ),
    'desktopOnly' => (
      short: tr('pick.unavailable', {'reason': tr('fl.pick.why.desktopOnly')}),
      note: tr('fl.img.desktopOnly', {'model': m.label, 'memory': memory}),
    ),
    _ => (
      short: tr('pick.unavailable', {'reason': tr('pick.why.unsupported')}),
      note: tr('pick.unavailable', {'reason': tr('pick.why.unsupported')}),
    ),
  };
}

/// [c]'s row in the picker: its consent, licence and words on this platform.
DeviceChoice pictureChoice(
  DevicePicturesController c, {
  required bool web,
  required String runtimeNote,
  required String keptWhere,
  required void Function(String href) onOpenLink,
}) {
  final m = c.model;
  return DeviceChoice(
    controller: c,
    runtimeNote: runtimeNote,
    keptWhere: keptWhere,
    onOpenLink: onOpenLink,
    deleteAsk: odDeleteAskImages,
    detail: pictureDetail(m, web: web),
    consentWhat: pictureConsentWhat(m, web: web),
    useRestrictions: pictureUseRestrictions(m),
    alsoUnder: m.alsoUnder,
  );
}

/// Every model of pictures, in the app's order: its choice where it runs here, else why not.
List<DeviceModelRow> pictureRows(
  DevicePictures device, {
  required DeviceChoice Function(DevicePicturesController c) choiceOf,
}) => [
  for (final m in deviceImageModels)
    if (device.controllers[m.id] case final c?)
      DeviceModelRow(id: m.id, label: m.label, choice: choiceOf(c))
    else if (device.whyNot(m) case final why?)
      () {
        final w = pictureWhyNot(m, why);
        return DeviceModelRow(id: m.id, label: m.label, whyShort: w.short, whyNote: w.note);
      }(),
];
