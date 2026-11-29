#include "TouchManager.h"
#include "Arduino.h"
#include <cassert>
#include <cstdio>

namespace {
int mockLevel = 0;
}

int digitalRead(int pin) {
  assert(pin == buddy::kTouchPin);
  return mockLevel;
}

void pinMode(int pin, int mode) {
  assert(pin == buddy::kTouchPin && mode == INPUT_PULLDOWN);
}

// The five gestures and their exclusivity are deterministic: every timestamp is
// explicit and the triple window is a protocol constant, not a wall clock.
int main() {
  using buddy::Gesture;
  buddy::TouchManager touch;
  touch.begin();
  auto edge = [&](int level, unsigned at) {
    mockLevel = level;
    assert(touch.poll(at) == Gesture::None);
    return touch.poll(at + buddy::kDebounceMs);
  };
  // Short: a single tap is still reported after the double-press window and is
  // not delayed by the triple window.
  assert(edge(1, 100) == Gesture::None);
  assert(edge(0, 180) == Gesture::None);
  assert(touch.poll(566) == Gesture::Short);
  // Double: released at 1035, reported once the triple window (240 ms) expired
  // without a third press.
  assert(edge(1, 700) == Gesture::None);
  assert(edge(0, 800) == Gesture::None);
  assert(edge(1, 900) == Gesture::None);
  assert(edge(0, 1000) == Gesture::None);
  assert(touch.poll(1275) == Gesture::Double);
  // Long and very long stay exclusive and suppress any pending multi-tap.
  assert(edge(1, 1500) == Gesture::None);
  assert(edge(0, 3200) == Gesture::Long);
  assert(edge(1, 4000) == Gesture::None);
  assert(touch.poll(9035) == Gesture::VeryLong);
  assert(touch.poll(9060) == Gesture::None);
  assert(touch.poll(9100) == Gesture::None);
  assert(edge(0, 9200) == Gesture::None);
  assert(touch.poll(10000) == Gesture::None);

  // Triple: three taps, each inside the double-press window; the third release
  // reports Triple and never Double first.
  assert(edge(1, 11000) == Gesture::None);
  assert(edge(0, 11080) == Gesture::None);
  assert(edge(1, 11200) == Gesture::None);
  assert(edge(0, 11280) == Gesture::None);
  assert(edge(1, 11400) == Gesture::None);
  assert(edge(0, 11480) == Gesture::Triple);

  // A long third press is a Long, not a Triple: the long gesture stays
  // exclusive even when two short taps precede it.
  assert(edge(1, 12000) == Gesture::None);
  assert(edge(0, 12080) == Gesture::None);
  assert(edge(1, 12200) == Gesture::None);
  assert(edge(0, 12280) == Gesture::None);
  assert(edge(1, 12400) == Gesture::None);
  assert(edge(0, 14400) == Gesture::Long);

  // After a triple the FSM is clean: the next single tap is a Short.
  assert(edge(1, 16000) == Gesture::None);
  assert(edge(0, 16080) == Gesture::None);
  assert(touch.poll(16470) == Gesture::Short);

  // And a double with no third tap still arrives after the triple window.
  assert(edge(1, 20000) == Gesture::None);
  assert(edge(0, 20080) == Gesture::None);
  assert(edge(1, 20200) == Gesture::None);
  assert(edge(0, 20280) == Gesture::None);
  assert(touch.poll(20555) == Gesture::Double);

  puts("firmware gestures with mock GPIO: PASS");
}
