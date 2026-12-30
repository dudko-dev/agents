package dev.dudko.agent.tts

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.util.Locale

/** The system's [TextToSpeech], with no audio focus asked for: other sound goes on. */
internal class AndroidEngine(context: Context, ready: (Boolean) -> Unit, events: EngineEvents) :
    Engine {
    private val tts = TextToSpeech(context) { status -> ready(status == TextToSpeech.SUCCESS) }

    init {
        tts.setOnUtteranceProgressListener(
            object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String) = events.started(utteranceId)

                override fun onDone(utteranceId: String) = events.ended(utteranceId)

                override fun onStop(utteranceId: String, interrupted: Boolean) =
                    events.ended(utteranceId)

                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String) =
                    events.failed(utteranceId, TextToSpeech.ERROR)

                override fun onError(utteranceId: String, errorCode: Int) =
                    events.failed(utteranceId, errorCode)
            },
        )
    }

    override fun voices(): List<EngineVoice> =
        tts.voices.orEmpty().map {
            EngineVoice(it.name, it.locale.toLanguageTag(), it.isNetworkConnectionRequired)
        }

    override fun useVoice(name: String, locale: String): Boolean {
        val voice: Voice = tts.voices.orEmpty()
            .firstOrNull { it.name == name && it.locale.toLanguageTag() == locale } ?: return false
        return tts.setVoice(voice) == TextToSpeech.SUCCESS
    }

    override fun useLanguage(tag: String): Boolean {
        val locale = Locale.forLanguageTag(tag)
        if (tts.isLanguageAvailable(locale) < TextToSpeech.LANG_AVAILABLE) return false
        return tts.setLanguage(locale) >= TextToSpeech.LANG_AVAILABLE
    }

    override fun useDefaultVoice() {
        // Some engines throw here: they keep the voice they have.
        runCatching {
            val voice = tts.defaultVoice
            if (voice == null || tts.setVoice(voice) != TextToSpeech.SUCCESS) {
                tts.setLanguage(Locale.getDefault())
            }
        }
    }

    override fun speak(text: String, utterance: String): Boolean =
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utterance) == TextToSpeech.SUCCESS

    override fun stop() {
        tts.stop()
    }

    override fun isSpeaking(): Boolean = tts.isSpeaking

    override fun shutdown() {
        tts.shutdown()
    }
}
