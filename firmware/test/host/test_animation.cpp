// Host test for AnimationEngine. Time-derived motion must not depend on how
// often the bridge repeats the same snapshot, and a genuine state change must
// be reported exactly once.
#include "AnimationEngine.h"

#include <cstdio>
#include <cstdlib>

#include "Config.h"

static void check(bool condition, const char* message) {
  if (condition) return;
  fprintf(stderr, "FAIL: %s\n", message);
  exit(1);
}

int main() {
  using namespace buddy;

  AnimationEngine engine;
  engine.begin(1000);

  // The boot state is Offline; begin() must not report a spurious change.
  engine.tick(1000, BuddyState::Offline, false);
  check(!engine.takeStateChanged(), "identical boot snapshot reports a change");

  // Thinking is reported: exactly one change notification, then silence.
  engine.tick(1100, BuddyState::Thinking, false);
  check(engine.takeStateChanged(), "Thinking change not reported");
  check(!engine.takeStateChanged(), "change flag not consumed");

  // Repeated identical snapshots (the bridge sends state every second) keep a
  // single clock: age keeps growing, elapsed keeps advancing, no restart.
  engine.tick(1110, BuddyState::Thinking, false);
  engine.tick(1210, BuddyState::Thinking, false);
  check(engine.frame().elapsedMs == 210, "elapsed clock did not advance");
  check(engine.frame().age == 110, "state clock restarted on a repeated snapshot");
  check(engine.frame().cycleMs == 210, "cycle not derived from elapsed time");
  check(!engine.takeStateChanged(), "repeated snapshot reported a change");

  // Working follows Thinking: the flag fires once and the pose clock resets.
  engine.tick(1220, BuddyState::Working, false);
  check(engine.takeStateChanged(), "Working change not reported");
  engine.tick(1230, BuddyState::Working, false);
  check(!engine.takeStateChanged(), "repeated Working snapshot reported a change");
  check(engine.frame().age == 10, "Working entry clock did not start from the transition");
  check(engine.frame().previous == BuddyState::Thinking, "previous expression lost on transition");

  // Cadence: active states re-render on the active frame interval, Idle on the
  // slower idle interval. Quiet mode is deliberately calm but alive.
  check(engine.intervalMs(BuddyState::Thinking) == kFrameIntervalActiveMs,
        "Thinking cadence is not the active interval");
  check(engine.intervalMs(BuddyState::Working) == kFrameIntervalActiveMs,
        "Working cadence is not the active interval");
  check(engine.intervalMs(BuddyState::Idle) == kFrameIntervalIdleMs,
        "Idle cadence is not the idle interval");
  engine.tick(1240, BuddyState::Working, true);
  check(engine.intervalMs(BuddyState::Working) == 250, "quiet cadence lost");
  check(engine.frame().lid == 0, "quiet mode did not suspend the blink");
  check(!engine.takeStateChanged(), "quiet flag tick reported a change");

  puts("firmware animation tests: PASS");
  return 0;
}
