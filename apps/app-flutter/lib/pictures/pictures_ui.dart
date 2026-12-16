// The words of pictures on this device (the app's `od.consentImagesCpu`, `od.imageLicenceRail`,
// `od.deleteAskImages`): the consent says what is downloaded, where it runs and what its licence
// forbids before a byte is fetched; Delete says that no provider takes over.

import '../app/i18n.dart';

/// The app's `od.consentImagesCpu`, with where the files are kept and where the runtime comes from
/// as this platform has them.
String odConsentImagesCpu(String size, {required String keptWhere, required String runtime}) =>
    tr('fl.od.consentImagesCpu', {'size': size, 'kept': keptWhere, 'runtime': runtime});

/// The app's `od.imageLicenceRail`: what the model's licence forbids (OpenRAIL-M's Attachment A).
String odImageLicenceRail(String license) => tr('od.imageLicenceRail', {'license': license});

/// The app's `od.deleteAskImages`.
String odDeleteAskImages(String model, String size) =>
    tr('od.deleteAskImages', {'model': model, 'size': size});
