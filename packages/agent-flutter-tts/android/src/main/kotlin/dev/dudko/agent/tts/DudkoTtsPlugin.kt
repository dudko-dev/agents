package dev.dudko.agent.tts

import android.os.Handler
import android.os.Looper
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/** The `dev.dudko.agent/tts` channel on Android: a [Speaker] on the system's engine. */
class DudkoTtsPlugin : FlutterPlugin, MethodChannel.MethodCallHandler {
    private var channel: MethodChannel? = null
    private var speaker: Speaker? = null

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        val main = Handler(Looper.getMainLooper())
        val context = binding.applicationContext
        val channel = MethodChannel(binding.binaryMessenger, "dev.dudko.agent/tts")
        speaker = Speaker(
            create = { ready, events -> AndroidEngine(context, ready, events) },
            post = { action -> main.post(action) },
            onStart = { id -> channel.invokeMethod("start", mapOf("id" to id)) },
        )
        channel.setMethodCallHandler(this)
        this.channel = channel
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        channel?.setMethodCallHandler(null)
        channel = null
        speaker?.close()
        speaker = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        val speaker = speaker ?: return result.notImplemented()
        val reply = object : Reply {
            override fun success(value: Any?) = result.success(value)

            override fun error(message: String) = result.error("tts", message, null)
        }
        when (call.method) {
            "voices" -> speaker.voices(reply)
            "speak" -> {
                val id = call.argument<Int>("id")
                val text = call.argument<String>("text")
                if (id == null || text == null) return reply.error("speak needs an id and a text")
                val voice = call.argument<Map<String, String>>("voice")
                val name = voice?.get("name")
                val locale = voice?.get("locale")
                speaker.speak(
                    id,
                    text,
                    if (name != null && locale != null) name to locale else null,
                    call.argument<String>("language"),
                    reply,
                )
            }
            "stop" -> {
                speaker.stop()
                result.success(null)
            }
            "speaking" -> result.success(speaker.speaking(call.argument<Int>("id") ?: -1))
            else -> result.notImplemented()
        }
    }
}
