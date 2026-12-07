// Host test for AnimationEngine. Time-derived motion must not depend on how
// often the bridge repeats the same snapshot, and a genuine state change must
// be reported exactly once.
#include "AnimationEngine.h"

#include <cstdio>
#include <cstdlib>

#include "Config.h"
#include "SpriteDamage.h"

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

  AnimationEngine sustained;
  sustained.begin(0);
  sustained.tick(0, BuddyState::Thinking, false);
  check(sustained.takeStateChanged(), "entering a sustained Thinking state");
  sustained.tick(180350, BuddyState::Thinking, false);
  const auto thinkingStep = sustained.frame().activityStep;
  check(sustained.frame().age == 180350, "Thinking clock stopped during a long silence");
  sustained.tick(180350, BuddyState::Working, false);
  check(sustained.takeStateChanged(), "Working transition must repaint immediately");
  check(sustained.frame().activityStep == thinkingStep, "activity step jumped on transition");
  sustained.tick(180360, BuddyState::Working, false);
  check(sustained.frame().activityStep != thinkingStep, "activity loop paused at transition");
  sustained.tick(360350, BuddyState::Working, false);
  check(sustained.frame().age == 180000, "Working clock stopped during a long silence");
  const auto workingStep = sustained.frame().activityStep;
  sustained.tick(360710, BuddyState::Working, false);
  check(sustained.frame().activityStep != workingStep, "Working loop stopped after three minutes");
  check(!sustained.takeStateChanged(), "unchanged Working state forced a repaint");
  sustained.tick(360711, BuddyState::Idle, false);
  check(sustained.takeStateChanged(), "Idle transition must repaint immediately");
  check(sustained.intervalMs(BuddyState::Idle) == kFrameIntervalIdleMs, "Idle cadence did not resume");

  std::array<uint8_t, kCanvasSize * kCanvasSize> pixels{};
  SpriteDamage damage;
  const auto initial = damage.update(pixels.data());
  check(initial.first == 0 && initial.count == kCanvasSize, "initial frame must repaint the canvas");
  check(damage.update(pixels.data()).count == 0, "an identical frame was pushed again");
  constexpr int eyesRow = 91;
  constexpr int mouthRow = 126;
  pixels[eyesRow * kCanvasSize + 70] = 1;
  pixels[mouthRow * kCanvasSize + 99] = 1;
  const auto animated = damage.update(pixels.data());
  check(animated.first <= eyesRow && animated.first + animated.count > mouthRow &&
        animated.count < kCanvasSize, "partial refresh did not cover both animated features");
  check(damage.update(pixels.data()).count == 0, "partial frame was pushed twice");
  pixels.back() = 2;
  const auto last = damage.update(pixels.data());
  check(last.first > mouthRow && last.first + last.count == kCanvasSize, "last band was not sent");
  damage.invalidate();
  check(damage.update(pixels.data()).count == kCanvasSize, "invalidation did not repaint the canvas");

  puts("firmware animation tests: PASS");
  return 0;
}
