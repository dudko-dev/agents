package dev.dudko.agent.tts

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** An engine that does what a test tells it and records what it was asked. */
private class FakeEngine(val ready: (Boolean) -> Unit, val events: EngineEvents) : Engine {
    val asked = mutableListOf<String>()
    var voices = listOf(EngineVoice("Anna", "en-US", false))
    var refuses = false
    var speaking = false
    var closed = false

    override fun voices() = voices

    override fun useVoice(name: String, locale: String): Boolean {
        asked += "voice $name $locale"
        return voices.any { it.name == name && it.locale == locale }
    }

    override fun useLanguage(tag: String): Boolean {
        asked += "language $tag"
        return voices.any { it.locale == tag }
    }

    override fun useDefaultVoice() {
        asked += "default"
    }

    override fun speak(text: String, utterance: String): Boolean {
        asked += "speak $utterance $text"
        return !refuses
    }

    override fun stop() {
        asked += "stop"
    }

    override fun isSpeaking() = speaking

    override fun shutdown() {
        closed = true
    }
}

private class Answer : Reply {
    var given = 0
    var value: Any? = null
    var failure: String? = null

    override fun success(value: Any?) {
        given++
        this.value = value
    }

    override fun error(message: String) {
        given++
        failure = message
    }
}

private class Setup {
    val engines = mutableListOf<FakeEngine>()
    val started = mutableListOf<Int>()
    private val main = ArrayDeque<() -> Unit>()
    var refusing = false

    val speaker = Speaker(
        create = { ready, events ->
            FakeEngine(ready, events).also {
                it.refuses = refusing
                engines += it
            }
        },
        post = { main.addLast(it) },
        onStart = { started += it },
    )

    val engine get() = engines.last()

    /** Runs what was posted to the main thread. */
    fun run() {
        while (main.isNotEmpty()) main.removeFirst()()
    }

    fun start(ok: Boolean = true) {
        engine.ready(ok)
        run()
    }

    fun speak(
        id: Int,
        text: String = "text",
        voice: Pair<String, String>? = null,
        language: String? = null,
    ) = Answer().also { speaker.speak(id, text, voice, language, it) }
}

class SpeakerTest {
    @Test
    fun whatIsAskedWhileTheEngineStartsWaitsForIt() {
        val s = Setup()
        val voices = Answer().also { s.speaker.voices(it) }
        val spoken = s.speak(1)
        assertEquals(1, s.engines.size)
        assertEquals(0, voices.given)
        assertTrue(s.engine.asked.isEmpty())
        s.start()
        assertEquals(
            listOf(mapOf("name" to "Anna", "locale" to "en-US", "network" to false)),
            voices.value,
        )
        assertEquals(listOf("default", "speak 1 text"), s.engine.asked)
        assertEquals(0, spoken.given)
    }

    @Test
    fun anEngineThatDoesNotStartIsAnErrorAndTheNextCallTriesAgain() {
        val s = Setup()
        val voices = Answer().also { s.speaker.voices(it) }
        val spoken = s.speak(1)
        s.start(ok = false)
        assertTrue(s.engine.closed)
        assertEquals("no text-to-speech engine could be started", voices.failure)
        assertEquals("no text-to-speech engine could be started", spoken.failure)
        s.speak(2)
        assertEquals(2, s.engines.size)
        s.start()
        assertTrue("speak 2 text" in s.engine.asked)
    }

    @Test
    fun theVoiceElseTheLanguageElseTheDefault() {
        val s = Setup()
        s.speak(1, voice = "Anna" to "en-US", language = "de-DE")
        s.start()
        assertEquals(listOf("voice Anna en-US", "speak 1 text"), s.engine.asked)
        s.engine.asked.clear()
        s.speak(2, voice = "Gone" to "en-US", language = "en-US")
        assertEquals(listOf("voice Gone en-US", "language en-US", "speak 2 text"), s.engine.asked)
        s.engine.asked.clear()
        s.speak(3, language = "xx")
        assertEquals(listOf("language xx", "default", "speak 3 text"), s.engine.asked)
    }

    @Test
    fun theStartIsToldAndTheEndAnswers() {
        val s = Setup()
        val spoken = s.speak(1)
        s.start()
        s.engine.events.started("1")
        s.engine.events.ended("1")
        s.run()
        assertEquals(listOf(1), s.started)
        assertEquals(1, spoken.given)
        assertEquals(null, spoken.failure)
    }

    @Test
    fun anErrorOfTheEngineIsTheAnswer() {
        val s = Setup()
        val spoken = s.speak(1)
        s.start()
        s.engine.events.failed("1", -7)
        s.run()
        assertEquals("the text-to-speech engine failed (error -7)", spoken.failure)
    }

    @Test
    fun aNewTextEndsTheOneBeforeWhoseLateReportsAreNothing() {
        val s = Setup()
        val first = s.speak(1)
        s.start()
        val second = s.speak(2)
        assertEquals(1, first.given)
        assertEquals(null, first.failure)
        // The engine reports the flushed one afterwards.
        s.engine.events.started("1")
        s.engine.events.ended("1")
        s.engine.events.failed("1", -1)
        s.run()
        assertEquals(1, first.given)
        assertEquals(0, second.given)
        assertTrue(s.started.isEmpty())
    }

    @Test
    fun stopAnswersAtOnce() {
        val s = Setup()
        val spoken = s.speak(1)
        s.start()
        s.speaker.stop()
        assertEquals(1, spoken.given)
        assertEquals(null, spoken.failure)
        assertEquals("stop", s.engine.asked.last())
        s.engine.events.ended("1")
        s.run()
        assertEquals(1, spoken.given)
    }

    @Test
    fun aTextStoppedWhileTheEngineStartsIsNotReadLater() {
        val s = Setup()
        val spoken = s.speak(1)
        s.speaker.stop()
        assertEquals(1, spoken.given)
        s.start()
        assertTrue(s.engine.asked.none { it.startsWith("speak") })
    }

    @Test
    fun aRefusedTextIsTriedOnANewEngineOnce() {
        val s = Setup()
        s.speak(1)
        s.start()
        s.engine.refuses = true
        val spoken = s.speak(2)
        assertTrue(s.engines[0].closed)
        assertEquals(2, s.engines.size)
        s.start()
        assertTrue("speak 2 text" in s.engine.asked)
        assertEquals(0, spoken.given)
    }

    @Test
    fun aTextRefusedTwiceIsAnErrorNotALoop() {
        val s = Setup()
        s.refusing = true
        val spoken = s.speak(1)
        s.start()
        s.start()
        assertEquals("the text-to-speech engine refused the text", spoken.failure)
        assertEquals(2, s.engines.size)
        assertTrue(s.engines.all { it.closed })
    }

    @Test
    fun nothingToReadIsAnsweredAtOnce() {
        val s = Setup()
        val spoken = s.speak(1, text = "  ")
        assertEquals(1, spoken.given)
        assertTrue(s.engines.isEmpty())
    }

    @Test
    fun speakingIsAboutTheTextBeingReadOnly() {
        val s = Setup()
        s.speak(1)
        assertFalse(s.speaker.speaking(1))
        s.start()
        s.engine.speaking = true
        assertTrue(s.speaker.speaking(1))
        assertFalse(s.speaker.speaking(2))
        s.engine.speaking = false
        assertFalse(s.speaker.speaking(1))
    }

    @Test
    fun closingAnswersWhatWaitsAndShutsTheEngineDown() {
        val s = Setup()
        val voices = Answer().also { s.speaker.voices(it) }
        val spoken = s.speak(1)
        s.speaker.close()
        assertEquals(1, voices.given)
        assertEquals(1, spoken.given)
        assertTrue(s.engine.closed)
        // The engine's late report of its start.
        s.start()
        assertTrue(s.engine.asked.isEmpty())
    }
}
