// What the browser says that no other platform does (`quota_raw_web.dart`): off the web nothing is
// recognised here.

/// Whether [error] is a browser's own "no room" error, as it came: always false off the web.
bool rawQuotaFailure(Object? error) => false;
