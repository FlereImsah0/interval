package com.fleresjourney.intervaltimer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkoutTest {
    @Test
    fun deadlineArithmeticDoesNotAccumulateDrift() {
        val plan = WorkoutPlan(1, 1, 9999, false, false)
        for (index in 0L until 9999L) {
            val beginning = index * 2000
            assertEquals(Phase(Stage.ACTIVE, index + 1, beginning, beginning + 1000), plan.phaseAt(beginning))
        }
        assertEquals(Stage.COMPLETE, plan.phaseAt(19_997_000L).stage)
    }

    @Test
    fun pauseDoesNotMoveTheNextPhase() {
        var time = 0L
        val workout = Workout(WorkoutPlan(3, 2, 0, true, false)) { time }
        assertEquals(3, countdownAt(workout.snapshot(), -1))
        time = 1200
        workout.pause()
        time += 20_000
        assertEquals(1800L, workout.snapshot().remaining)
        assertNull(countdownAt(workout.snapshot(), 0))
        workout.resume()
        time += 1800
        assertEquals(Stage.REST, workout.snapshot().phase.stage)
        assertEquals(2, countdownAt(workout.snapshot(), 2999))
    }

    @Test
    fun shortPhasesPrioritizeCommandsAndCountdownPreparation() {
        val plan = WorkoutPlan(3, 1, 2, true, false, 3, "hr")
        fun digit(ms: Long): String? {
            val state = TimerSnapshot(plan.phaseAt(ms), ms, false)
            return plan.countdownVoice(state, ms - 1)
        }
        assertNull(plan.transitionVoice(Stage.READY))
        assertEquals("hr-three", digit(0))
        assertEquals("hr-go", plan.transitionVoice(Stage.ACTIVE))
        assertNull(digit(3000))
        assertEquals("hr-two", digit(4000))
        assertEquals("hr-one", digit(5000))
        assertEquals("hr-stop", plan.transitionVoice(Stage.REST))
        assertNull(digit(6000))
        assertEquals("hr-complete", plan.transitionVoice(Stage.COMPLETE))
        assertEquals("en-hold", plan.copy(language = "en", goCue = "hold").transitionVoice(Stage.ACTIVE))
    }

    @Test
    fun sportsAndYogaReserveTimeForTheirSpokenCommands() {
        val yoga = WorkoutPlan(4, 4, 2, true, false, 0, "hr", "pose", "release")
        fun digit(ms: Long) = yoga.countdownVoice(TimerSnapshot(yoga.phaseAt(ms), ms, false), ms - 1)
        assertEquals("hr-run", yoga.copy(goCue = "run").transitionVoice(Stage.ACTIVE))
        assertEquals("en-swim", yoga.copy(language = "en", goCue = "swim").transitionVoice(Stage.ACTIVE))
        assertEquals("hr-pose", yoga.transitionVoice(Stage.ACTIVE))
        assertNull(digit(1000))
        assertEquals("hr-yoga-two", digit(2000))
        assertEquals("hr-release", yoga.transitionVoice(Stage.REST))
        assertNull(digit(6000))
        assertEquals("hr-yoga-one", digit(7000))
        val prep = yoga.copy(language = "en", preparationSeconds = 3)
        val start = TimerSnapshot(prep.phaseAt(0), 0, false)
        assertEquals("en-yoga-three", prep.countdownVoice(start, -1))
        assertEquals("en-three", prep.copy(goCue = "run", restCue = "stop").countdownVoice(start, -1))
        assertEquals("hr-yoga-complete", yoga.transitionVoice(Stage.COMPLETE))
        assertEquals("hr-hold", yoga.copy(activeSeconds = 1).transitionVoice(Stage.ACTIVE))
        assertEquals("hr-relax", yoga.copy(restSeconds = 2).transitionVoice(Stage.REST))
    }

    @Test
    fun roundLimitIncludesRest() {
        assertTrue(runCatching { WorkoutPlan(86_399, 1, 1, false, false) }.isSuccess)
        assertTrue(runCatching { WorkoutPlan(86_399, 12, 1, false, false) }.isFailure)
    }
}
