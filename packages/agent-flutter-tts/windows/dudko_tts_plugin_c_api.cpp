#include "include/dudko_agent_flutter_tts/dudko_tts_plugin_c_api.h"

#include <flutter/plugin_registrar_windows.h>

#include "dudko_tts_plugin.h"

void DudkoTtsPluginCApiRegisterWithRegistrar(
    FlutterDesktopPluginRegistrarRef registrar) {
  dudko_agent_flutter_tts::DudkoTtsPlugin::RegisterWithRegistrar(
      flutter::PluginRegistrarManager::GetInstance()
          ->GetRegistrar<flutter::PluginRegistrarWindows>(registrar));
}
