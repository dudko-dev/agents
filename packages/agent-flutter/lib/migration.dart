/// The one-time move of a device's database from sembast to the storage ports: pure Dart (no
/// Flutter, no SQLite), so it runs under `dart` as well as in an app. See [migrateFromSembast].
library;

export 'src/store/migration/engine.dart'
    show
        MigrationOptions,
        MigrationProgress,
        MigrationStatus,
        isMigrationComplete,
        markMigrationComplete,
        migrateFromSembast,
        migrationStatus,
        resetMigration;
export 'src/store/migration/handlers.dart' show Legacy;
export 'src/store/migration/item.dart' show carryNamespace;
export 'src/store/migration/legacy_open.dart'
    show deleteLegacyDatabase, legacyExists, openLegacyDatabase, openLegacyDatabaseForWriting;
export 'src/store/migration/lock.dart' show MigrationLease, MigrationLock;
export 'src/store/migration/start_move.dart' show MigrationStart, startMove;
export 'src/store/migration/report.dart'
    show MigrationMismatch, MigrationReport, RowCount, StoreOutcome, StoreReport;
