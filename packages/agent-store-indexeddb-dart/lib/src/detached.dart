// What an instance tells its host when the database is taken from under it.
import 'package:dudko_agent_store/ports.dart';

/// Why an [IndexedDbStorage](store.dart) can no longer be used.
enum DetachReason {
  /// Another tab or window asked for a newer version of the database (a newer release is
  /// upgrading it), and this instance's connection closed to let it. Reload the page: the code
  /// here is the older one.
  upgradedElsewhere,

  /// The database was deleted (another tab's "delete everything", or this page's own call to
  /// `IndexedDbStorage.deleteDatabase`), and this instance's connection closed to let it.
  deleted,

  /// The browser closed the connection by itself: the person cleared the site's data, the disk
  /// failed. Nothing of this instance's can be saved any more.
  closedByBrowser,

  /// A write found that the store was stamped with a newer schema than this code knows (a newer
  /// release opened it meanwhile), and refused to write.
  newerSchema,
}

/// The instance stopped being usable, and why: told once on `IndexedDbStorage.onDetached`, and
/// kept in `IndexedDbStorage.detached`. Every call after it fails with [code] (the same
/// [StorageError] the next save would have failed with), so a host that shows a reload screen at
/// once, rather than on the next failed save, loses nothing by it.
final class StoreDetached {
  const StoreDetached(this.reason, this.code, this.message);

  final DetachReason reason;

  /// The code the calls now fail with: `schema_too_new` where a newer release is in charge,
  /// `store_unusable` where the database is gone.
  final String code;

  final String message;

  @override
  String toString() => 'StoreDetached($reason: $message)';
}
