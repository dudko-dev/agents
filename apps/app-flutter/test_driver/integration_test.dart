// The host side of `flutter drive` for the integration tests (integration_test/). The store
// screenshots are taken by the workflow's own capture server, not here.
import 'package:integration_test/integration_test_driver.dart';

Future<void> main() => integrationDriver();
