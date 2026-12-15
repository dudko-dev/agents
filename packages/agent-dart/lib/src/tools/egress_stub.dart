// Where there is no `dart:io` (the web): no socket and no resolver of our own, so nothing is
// pinned - the browser's `fetch` is the boundary (see `egress.dart`).

import 'egress.dart';

const pinsAddresses = false;

EgressTransport? createPinnedTransport(ResolvedEgressPolicy Function() policy) => null;
