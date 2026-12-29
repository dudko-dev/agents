/// The agent sets up its own app, with consent every time: the port of
/// `@dudko.dev/agent-web/host-settings`. A host declares settings and actions; `createHostSettings`
/// makes the tools. Without it there is no tool, no prompt text and nothing in any request.
library;

export 'src/host_settings/host_settings.dart';
export 'src/tools/consent_mark.dart' show ToolChangeValue, ToolChangeView, ToolChangeLine;
