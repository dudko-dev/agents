package dev.dudko.agent.tts

/** A voice as the engine names it, its locale as a BCP 47 tag. */
internal data class EngineVoice(val name: String, val locale: String, val network: Boolean)

/** What [Speaker] needs of the device's text-to-speech engine: the seam its tests fake. */
internal interface Engine {
    fun voices(): List<EngineVoice>

    /** Reads with this voice from now on; false when the engine has none of that name and locale. */
    fun useVoice(name: String, locale: String): Boolean

    /** Reads in this language from now on; false when the engine has nothing for it. */
    fun useLanguage(tag: String): Boolean

    fun useDefaultVoice()

    /** Starts reading, in place of whatever it reads; false when it refuses. */
    fun speak(text: String, utterance: String): Boolean

    fun stop()

    fun isSpeaking(): Boolean

    fun shutdown()
}

/** How the engine tells what became of an utterance; from any thread. */
internal interface EngineEvents {
    fun started(utterance: String)

    /** Read to the end, or stopped. */
    fun ended(utterance: String)

    fun failed(utterance: String, code: Int)
}

/** The answer to one call from Dart, given once. */
internal interface Reply {
    fun success(value: Any?)

    fun error(message: String)
}

private const val NO_ENGINE = "no text-to-speech engine could be started"

/**
 * One text at a time on the device's engine. The engine is started when first asked for, and what
 * is asked while it starts waits; one that refuses a text is replaced by a new one, once. Every
 * [speak] is answered: read to the end, stopped, or failed.
 *
 * Called on the main thread only; [post] brings the engine's reports there.
 */
internal class Speaker(
    private val create: (ready: (Boolean) -> Unit, events: EngineEvents) -> Engine,
    private val post: (() -> Unit) -> Unit,
    private val onStart: (Int) -> Unit,
) {
    private class Utterance(
        val id: Int,
        val text: String,
        val voice: Pair<String, String>?,
        val language: String?,
        val reply: Reply,
    )

    private var engine: Engine? = null
    private var ready = false
    private val waiting = mutableListOf<(Engine?) -> Unit>()
    private var current: Utterance? = null

    // A report of an utterance that is no longer the current one - stopped, replaced - is nothing.
    private val events = object : EngineEvents {
        override fun started(utterance: String) = post { own(utterance)?.let { onStart(it.id) } }

        override fun ended(utterance: String) = post { own(utterance)?.let { end(it) } }

        override fun failed(utterance: String, code: Int) = post {
            own(utterance)?.let { fail(it, "the text-to-speech engine failed (error $code)") }
        }
    }

    fun voices(reply: Reply) = withEngine { engine ->
        if (engine == null) {
            reply.error(NO_ENGINE)
        } else {
            val voices = try {
                engine.voices()
            } catch (e: RuntimeException) {
                null
            }
            if (voices == null) {
                reply.error("the engine could not list its voices")
            } else {
                reply.success(
                    voices.map {
                        mapOf("name" to it.name, "locale" to it.locale, "network" to it.network)
                    },
                )
            }
        }
    }

    /** [voice] is a name and a locale. */
    fun speak(id: Int, text: String, voice: Pair<String, String>?, language: String?, reply: Reply) {
        cancel()
        val utterance = Utterance(id, text, voice, language, reply)
        current = utterance
        // Nothing to read: some engines report nothing for it.
        if (text.isBlank()) return end(utterance)
        withEngine { if (current === utterance) read(it, utterance, again = true) }
    }

    fun stop() {
        cancel()
        if (ready) engine?.stop()
    }

    /** Whether the text of [id] is still being read. */
    fun speaking(id: Int): Boolean = ready && current?.id == id && engine?.isSpeaking() == true

    fun close() {
        cancel()
        discard()
        drain()
    }

    private fun read(engine: Engine?, utterance: Utterance, again: Boolean) {
        if (engine == null) return fail(utterance, NO_ENGINE)
        val accepted = try {
            val voice = utterance.voice
            val chosen = voice != null && engine.useVoice(voice.first, voice.second)
            val spoken = utterance.language
            if (!chosen && !(spoken != null && engine.useLanguage(spoken))) engine.useDefaultVoice()
            engine.speak(utterance.text, utterance.id.toString())
        } catch (e: RuntimeException) {
            false
        }
        if (accepted) return
        // The engine's service may be gone (updated, stopped by the system): a new one, once.
        discard()
        if (!again) return fail(utterance, "the text-to-speech engine refused the text")
        withEngine { if (current === utterance) read(it, utterance, again = false) }
    }

    private fun withEngine(action: (Engine?) -> Unit) {
        if (ready) return action(engine)
        waiting.add(action)
        if (engine != null) return
        var created: Engine? = null
        try {
            // The report comes on the main thread after this returns, however early it is made.
            created = create({ ok -> post { initialised(created, ok) } }, events)
            engine = created
        } catch (e: RuntimeException) {
            drain()
        }
    }

    private fun initialised(which: Engine?, ok: Boolean) {
        if (which == null || which !== engine) return
        if (ok) ready = true else discard()
        drain()
    }

    private fun discard() {
        val gone = engine ?: return
        engine = null
        ready = false
        gone.shutdown()
    }

    private fun drain() {
        val actions = waiting.toList()
        waiting.clear()
        for (action in actions) {
            // One of them may have started a new engine: the rest wait for it.
            if (engine != null && !ready) waiting.add(action) else action(engine)
        }
    }

    private fun own(utterance: String) = current?.takeIf { it.id.toString() == utterance }

    private fun cancel() {
        current?.let { end(it) }
    }

    private fun end(utterance: Utterance) {
        if (current !== utterance) return
        current = null
        utterance.reply.success(null)
    }

    private fun fail(utterance: Utterance, message: String) {
        if (current !== utterance) return
        current = null
        utterance.reply.error(message)
    }
}
