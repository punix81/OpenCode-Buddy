#include "TouchManager.h"

#include <Arduino.h>

namespace buddy {
namespace {

uint32_t clampValue(uint32_t value, uint32_t low, uint32_t high) {
  if (value < low) {
    return low;
  }
  return value > high ? high : value;
}

}  // namespace

void TouchManager::begin() {
  // Verified in the reference firmware: GPIO6, active HIGH, internal pulldown.
  // BUDDY_TOUCH_ACTIVE_LOW is a diagnostic variant for modules wired active-low.
#if defined(BUDDY_TOUCH_ACTIVE_LOW) && BUDDY_TOUCH_ACTIVE_LOW
  pinMode(kTouchPin, INPUT_PULLUP);
#else
  pinMode(kTouchPin, INPUT_PULLDOWN);
#endif
}

void TouchManager::setTimings(const GestureTimings& value) {
  timings_.debounceMs = clampValue(value.debounceMs, 10, 200);
  timings_.doubleWindowMs = clampValue(value.doubleWindowMs, 150, 800);
  timings_.longMs = clampValue(value.longMs, 800, 3000);
  timings_.veryLongMs = clampValue(value.veryLongMs, 3000, 10000);

  if (timings_.veryLongMs <= timings_.longMs) {
    timings_.veryLongMs = timings_.longMs + 1000;
  }
}

Gesture TouchManager::poll(uint32_t now) {
#if defined(BUDDY_TOUCH_ACTIVE_LOW) && BUDDY_TOUCH_ACTIVE_LOW
  const bool reading = digitalRead(kTouchPin) == LOW;
#else
  const bool reading = digitalRead(kTouchPin) == HIGH;
#endif

  if (reading != raw_) {
    raw_ = reading;
    lastRawChange_ = now;
    ++rawEdges_;
  }

  if (raw_ != stable_ && now - lastRawChange_ >= timings_.debounceMs) {
    stable_ = raw_;
    if (stable_) {
      pressStart_ = now;
      veryLongFired_ = false;
    } else {
      const uint32_t held = now - pressStart_;
      lastRelease_ = now;

      if (veryLongFired_) {
        // Already reported; suppress Long, Short and Triple on release.
        veryLongFired_ = false;
        doublePending_ = false;
      } else if (held >= timings_.longMs) {
        // A long press is not part of a double or triple: discard both.
        shortPending_ = false;
        doublePending_ = false;
        lastLatencyMs_ = held;
        return Gesture::Long;
      } else if (doublePending_) {
        // Third short press: the triple is decided on release, so a long third
        // press above stays exclusive.
        doublePending_ = false;
        lastLatencyMs_ = now - pressStart_;
        return Gesture::Triple;
      } else if (shortPending_ && now - shortPendingAt_ <= timings_.doubleWindowMs) {
        shortPending_ = false;
        // Do not report Double yet: a third tap inside the triple window turns
        // this into Triple. A single tap is never delayed by this.
        doublePending_ = true;
        doublePendingAt_ = now;
      } else {
        shortPending_ = true;
        shortPendingAt_ = now;
      }
    }
  }

  if (stable_ && !veryLongFired_ && now - pressStart_ >= timings_.veryLongMs) {
    veryLongFired_ = true;
    shortPending_ = false;
    doublePending_ = false;
    lastLatencyMs_ = now - pressStart_;
    return Gesture::VeryLong;
  }

  // The double is reported once the triple window has elapsed without a third
  // press. While the third press is held, stable_ is true and nothing fires.
  if (!stable_ && doublePending_ && now - doublePendingAt_ >= kTripleWindowMs) {
    doublePending_ = false;
    lastLatencyMs_ = now - doublePendingAt_;
    return Gesture::Double;
  }

  if (!stable_ && shortPending_ && now - shortPendingAt_ > timings_.doubleWindowMs) {
    shortPending_ = false;
    lastLatencyMs_ = now - lastRelease_;
    return Gesture::Short;
  }

  return Gesture::None;
}

}  // namespace buddy
