#include "dudko_tts_plugin.h"

#include <flutter/standard_method_codec.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Media.Core.h>
#include <winrt/Windows.Storage.Streams.h>

#include <cwctype>
#include <utility>

namespace dudko_agent_flutter_tts {

namespace {

using flutter::EncodableList;
using flutter::EncodableMap;
using flutter::EncodableValue;
using winrt::Windows::Media::Core::MediaSource;
using winrt::Windows::Media::Playback::MediaPlaybackState;
using winrt::Windows::Media::Playback::MediaPlayer;
using winrt::Windows::Media::SpeechSynthesis::SpeechSynthesizer;
using winrt::Windows::Media::SpeechSynthesis::VoiceInformation;

constexpr wchar_t kWindowClass[] = L"DudkoAgentTtsReports";

// The reports: WPARAM is the number of the text.
constexpr UINT kSynthesized = WM_APP + 1;
constexpr UINT kEnded = WM_APP + 2;
constexpr UINT kFailed = WM_APP + 3;

// How long a player may take to open a synthesized text.
constexpr std::chrono::seconds kOpening{10};

const EncodableValue* Find(const EncodableMap& map, const char* key) {
  const auto found = map.find(EncodableValue(key));
  return found == map.end() ? nullptr : &found->second;
}

const std::string* Text(const EncodableMap& map, const char* key) {
  const EncodableValue* value = Find(map, key);
  return value == nullptr ? nullptr : std::get_if<std::string>(value);
}

std::optional<int64_t> Integer(const EncodableMap& map, const char* key) {
  const EncodableValue* value = Find(map, key);
  if (value == nullptr) return std::nullopt;
  if (const auto* narrow = std::get_if<int32_t>(value)) return *narrow;
  if (const auto* wide = std::get_if<int64_t>(value)) return *wide;
  return std::nullopt;
}

std::string Describe(const winrt::hresult_error& error) {
  return winrt::to_string(error.message());
}

// `language` is a BCP 47 tag or its first part: "en" is spoken by "en-US".
bool Speaks(const VoiceInformation& voice, const std::string& language) {
  const winrt::hstring of = voice.Language();
  const winrt::hstring wanted = winrt::to_hstring(language);
  if (of.size() < wanted.size()) return false;
  for (uint32_t i = 0; i < wanted.size(); i++) {
    if (std::towlower(of[i]) != std::towlower(wanted[i])) return false;
  }
  return of.size() == wanted.size() || of[wanted.size()] == L'-';
}

}  // namespace

void DudkoTtsPlugin::RegisterWithRegistrar(
    flutter::PluginRegistrarWindows* registrar) {
  registrar->AddPlugin(
      std::make_unique<DudkoTtsPlugin>(registrar->messenger()));
}

DudkoTtsPlugin::DudkoTtsPlugin(flutter::BinaryMessenger* messenger)
    : channel_(std::make_unique<flutter::MethodChannel<EncodableValue>>(
          messenger, "dev.dudko.agent/tts",
          &flutter::StandardMethodCodec::GetInstance())) {
  WNDCLASSEXW window_class = {};
  window_class.cbSize = sizeof(window_class);
  window_class.lpfnWndProc = WindowProc;
  window_class.hInstance = ::GetModuleHandleW(nullptr);
  window_class.lpszClassName = kWindowClass;
  // Fails when an earlier engine of this process registered it: the same class.
  ::RegisterClassExW(&window_class);
  window_ = ::CreateWindowExW(0, kWindowClass, L"", 0, 0, 0, 0, 0, HWND_MESSAGE,
                              nullptr, window_class.hInstance, nullptr);
  if (window_ != nullptr) {
    ::SetWindowLongPtrW(window_, GWLP_USERDATA,
                        reinterpret_cast<LONG_PTR>(this));
  }
  channel_->SetMethodCallHandler([this](const auto& call, auto result) {
    HandleMethodCall(call, std::move(result));
  });
}

DudkoTtsPlugin::~DudkoTtsPlugin() {
  channel_->SetMethodCallHandler(nullptr);
  Release();
  if (window_ != nullptr) {
    ::SetWindowLongPtrW(window_, GWLP_USERDATA, 0);
    ::DestroyWindow(window_);
  }
}

LRESULT CALLBACK DudkoTtsPlugin::WindowProc(HWND window, UINT message,
                                            WPARAM wparam, LPARAM lparam) {
  auto* plugin = reinterpret_cast<DudkoTtsPlugin*>(
      ::GetWindowLongPtrW(window, GWLP_USERDATA));
  if (plugin == nullptr || message < kSynthesized || message > kFailed) {
    return ::DefWindowProcW(window, message, wparam, lparam);
  }
  if (static_cast<uint64_t>(wparam) != plugin->generation_ ||
      plugin->waiting_ == nullptr) {
    return 0;
  }
  if (message == kSynthesized) {
    plugin->Synthesized();
  } else if (message == kEnded) {
    plugin->Finish();
  } else {
    plugin->Finish("the text could not be played (error " +
                   std::to_string(static_cast<long>(lparam)) + ")");
  }
  return 0;
}

void DudkoTtsPlugin::HandleMethodCall(
    const flutter::MethodCall<EncodableValue>& call,
    std::unique_ptr<Result> result) {
  const std::string& method = call.method_name();
  const auto* arguments = std::get_if<EncodableMap>(call.arguments());
  if (method == "voices") {
    Voices(*result);
  } else if (method == "speak" && arguments != nullptr) {
    Speak(*arguments, std::move(result));
  } else if (method == "stop") {
    Finish();
    result->Success();
  } else if (method == "speaking" && arguments != nullptr) {
    const auto id = Integer(*arguments, "id");
    result->Success(EncodableValue(id.has_value() && Speaking(*id)));
  } else {
    result->NotImplemented();
  }
}

void DudkoTtsPlugin::Voices(Result& result) {
  try {
    EncodableList voices;
    for (const VoiceInformation& voice : SpeechSynthesizer::AllVoices()) {
      voices.push_back(EncodableValue(EncodableMap{
          {EncodableValue("name"),
           EncodableValue(winrt::to_string(voice.DisplayName()))},
          {EncodableValue("locale"),
           EncodableValue(winrt::to_string(voice.Language()))},
      }));
    }
    result.Success(EncodableValue(voices));
  } catch (const winrt::hresult_error& error) {
    result.Error("tts", Describe(error));
  }
}

void DudkoTtsPlugin::Speak(const EncodableMap& arguments,
                           std::unique_ptr<Result> result) {
  const auto id = Integer(arguments, "id");
  const std::string* text = Text(arguments, "text");
  if (!id.has_value() || text == nullptr) {
    result->Error("tts", "speak needs an id and a text");
    return;
  }
  Finish();  // The text before this one is over.
  if (text->find_first_not_of(" \t\r\n") == std::string::npos) {
    result->Success();
    return;
  }
  if (window_ == nullptr) {
    result->Error("tts", "no window for the synthesizer's reports");
    return;
  }
  const std::string* name = nullptr;
  const std::string* locale = nullptr;
  const EncodableValue* voice = Find(arguments, "voice");
  if (const auto* map =
          voice == nullptr ? nullptr : std::get_if<EncodableMap>(voice)) {
    name = Text(*map, "name");
    locale = Text(*map, "locale");
  }
  id_ = *id;
  waiting_ = std::move(result);
  try {
    if (synthesizer_ == nullptr) synthesizer_ = SpeechSynthesizer();
    synthesizer_.Voice(
        ChooseVoice(name, locale, Text(arguments, "language")));
    synthesis_ =
        synthesizer_.SynthesizeTextToStreamAsync(winrt::to_hstring(*text));
    synthesis_.Completed([window = window_, generation = generation_](
                             auto const&, auto const&) {
      ::PostMessageW(window, kSynthesized, static_cast<WPARAM>(generation), 0);
    });
  } catch (const winrt::hresult_error& error) {
    Finish(Describe(error));
  }
}

void DudkoTtsPlugin::Synthesized() {
  try {
    // Throws when the synthesis failed.
    const auto stream = synthesis_.GetResults();
    player_ = MediaPlayer();
    player_.Source(MediaSource::CreateFromStream(stream, stream.ContentType()));
    player_.MediaEnded([window = window_, generation = generation_](
                           auto const&, auto const&) {
      ::PostMessageW(window, kEnded, static_cast<WPARAM>(generation), 0);
    });
    player_.MediaFailed([window = window_, generation = generation_](
                            auto const&, auto const& args) {
      ::PostMessageW(window, kFailed, static_cast<WPARAM>(generation),
                     static_cast<LPARAM>(args.ExtendedErrorCode()));
    });
    player_.Play();
    played_at_ = std::chrono::steady_clock::now();
    channel_->InvokeMethod(
        "start", std::make_unique<EncodableValue>(EncodableMap{
                     {EncodableValue("id"), EncodableValue(id_)}}));
  } catch (const winrt::hresult_error& error) {
    Finish(Describe(error));
  }
}

bool DudkoTtsPlugin::Speaking(int64_t id) {
  if (waiting_ == nullptr || id != id_) return false;
  // Still being synthesized.
  if (player_ == nullptr) return synthesis_ != nullptr;
  try {
    const auto session = player_.PlaybackSession();
    switch (session.PlaybackState()) {
      case MediaPlaybackState::Playing:
        return true;
      // Paused by the system's media keys, not at its end.
      case MediaPlaybackState::Paused:
        return session.Position() < session.NaturalDuration();
      default:
        return std::chrono::steady_clock::now() - played_at_ < kOpening;
    }
  } catch (const winrt::hresult_error&) {
    return false;
  }
}

void DudkoTtsPlugin::Finish(const std::optional<std::string>& error) {
  Release();
  if (waiting_ == nullptr) return;
  const std::unique_ptr<Result> waiting = std::move(waiting_);
  if (error.has_value()) {
    waiting->Error("tts", *error);
  } else {
    waiting->Success();
  }
}

void DudkoTtsPlugin::Release() {
  generation_++;
  try {
    if (synthesis_ != nullptr) synthesis_.Cancel();
    if (player_ != nullptr) player_.Close();
  } catch (const winrt::hresult_error&) {
    // Gone already.
  }
  synthesis_ = nullptr;
  player_ = nullptr;
}

VoiceInformation DudkoTtsPlugin::ChooseVoice(const std::string* name,
                                             const std::string* locale,
                                             const std::string* language) {
  const auto voices = SpeechSynthesizer::AllVoices();
  if (name != nullptr && locale != nullptr) {
    for (const VoiceInformation& voice : voices) {
      if (winrt::to_string(voice.DisplayName()) == *name &&
          winrt::to_string(voice.Language()) == *locale) {
        return voice;
      }
    }
  }
  // The system's own voice when it speaks the language, else one that does.
  // It is null on a system without voices: the synthesizer refuses that itself.
  const VoiceInformation standard = SpeechSynthesizer::DefaultVoice();
  if (language != nullptr &&
      (standard == nullptr || !Speaks(standard, *language))) {
    for (const VoiceInformation& voice : voices) {
      if (Speaks(voice, *language)) return voice;
    }
  }
  return standard;
}

}  // namespace dudko_agent_flutter_tts
