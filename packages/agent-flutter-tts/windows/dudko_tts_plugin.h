#ifndef FLUTTER_PLUGIN_DUDKO_TTS_PLUGIN_H_
#define FLUTTER_PLUGIN_DUDKO_TTS_PLUGIN_H_

#include <flutter/encodable_value.h>
#include <flutter/method_channel.h>
#include <flutter/plugin_registrar_windows.h>
#include <windows.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Media.Playback.h>
#include <winrt/Windows.Media.SpeechSynthesis.h>

#include <chrono>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>

namespace dudko_agent_flutter_tts {

// The `dev.dudko.agent/tts` channel on Windows: one text at a time, synthesized
// by Windows.Media.SpeechSynthesis and played by a MediaPlayer.
//
// WinRT reports on threads of its own; each report is posted to a message-only
// window of the platform thread, with the number of the text it is about.
class DudkoTtsPlugin : public flutter::Plugin {
 public:
  static void RegisterWithRegistrar(flutter::PluginRegistrarWindows* registrar);

  explicit DudkoTtsPlugin(flutter::BinaryMessenger* messenger);
  ~DudkoTtsPlugin() override;

  DudkoTtsPlugin(const DudkoTtsPlugin&) = delete;
  DudkoTtsPlugin& operator=(const DudkoTtsPlugin&) = delete;

 private:
  using Result = flutter::MethodResult<flutter::EncodableValue>;

  static LRESULT CALLBACK WindowProc(HWND window, UINT message, WPARAM wparam,
                                     LPARAM lparam);

  void HandleMethodCall(
      const flutter::MethodCall<flutter::EncodableValue>& call,
      std::unique_ptr<Result> result);

  void Voices(Result& result);
  void Speak(const flutter::EncodableMap& arguments,
             std::unique_ptr<Result> result);
  bool Speaking(int64_t id);

  // What a posted report means for the text it names.
  void Synthesized();
  // Lets go of the synthesis and the player, and answers the waiting call:
  // read or stopped, or failed with `error`.
  void Finish(const std::optional<std::string>& error = std::nullopt);
  void Release();

  winrt::Windows::Media::SpeechSynthesis::VoiceInformation ChooseVoice(
      const std::string* name, const std::string* locale,
      const std::string* language);

  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>> channel_;
  HWND window_ = nullptr;

  // The text being read: its Dart id and the call that waits for it.
  std::unique_ptr<Result> waiting_;
  int64_t id_ = 0;
  // Counts up with every text and every stop: a report with another number is
  // about a text that is over.
  uint64_t generation_ = 0;
  winrt::Windows::Media::SpeechSynthesis::SpeechSynthesizer synthesizer_{
      nullptr};
  winrt::Windows::Foundation::IAsyncOperation<
      winrt::Windows::Media::SpeechSynthesis::SpeechSynthesisStream>
      synthesis_{nullptr};
  winrt::Windows::Media::Playback::MediaPlayer player_{nullptr};
  std::chrono::steady_clock::time_point played_at_{};
};

}  // namespace dudko_agent_flutter_tts

#endif  // FLUTTER_PLUGIN_DUDKO_TTS_PLUGIN_H_
