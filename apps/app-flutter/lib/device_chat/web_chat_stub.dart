// Off the web there is no WebLLM: the model on the device is llama.cpp (`engines/llama.dart`).

import 'web_chat.dart';

/// The page module and the worker of WebLLM's catalogue, or null.
WebChatPlatform? webChatPlatform() => null;
