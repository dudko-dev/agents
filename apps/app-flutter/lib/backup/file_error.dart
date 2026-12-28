// What the system said when a file could not be read (`restoreReason`): its number and words,
// never the path.
import 'dart:io';

String? fileErrorCode(Object err) => switch (err) {
  FileSystemException(:final osError?) => 'errno ${osError.errorCode}, ${osError.message}',
  _ => null,
};
