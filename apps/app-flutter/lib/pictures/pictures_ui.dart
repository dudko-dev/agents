// The words of pictures on this device (the app's `od.consentImagesCpu`, `od.imageLicenceRail`,
// `od.deleteAskImages`): the consent says what is downloaded, where it runs and what its licence
// forbids before a byte is fetched; Delete says that no provider takes over.

/// The app's `od.consentImagesCpu`, with where the files are kept and where the runtime comes from
/// as this platform has them.
String odConsentImagesCpu(String size, {required String keptWhere, required String runtime}) =>
    '$size from Hugging Face (huggingface.co), $keptWhere. It runs here, on the processor: the '
    'descriptions of your pictures are not sent anywhere for it, and it is free. It makes a square '
    'picture of 512 × 512 pixels in a few minutes. $runtime The picture it makes goes on like any '
    'picture: to the chat’s model, when it reads pictures.';

/// The app's `od.imageLicenceRail`: what the model's licence forbids (OpenRAIL-M's Attachment A).
String odImageLicenceRail(String license) =>
    '$license: any lawful use, commercial too, but not the uses its Attachment A forbids - among '
    'them harming minors, harassment, disinformation and discrimination.';

/// The app's `od.deleteAskImages`.
String odDeleteAskImages(String model, String size) =>
    'Delete $model ($size) from this device? Pictures on this device stop until you download it '
    'again - no provider takes over.';
