/// Off the web nothing tells of a change of devices: the package links no plugin for it. A host
/// gives its own (`VoiceTurnsEchoGateOptions(onDeviceChange:)`).
void Function() platformDeviceChange(void Function() changed) => () {};
