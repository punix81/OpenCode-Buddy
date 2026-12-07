#include "ScreenManager.h"

#include <Arduino.h>

#include <cmath>
#include <cstdio>
#include <cstring>

#include "Config.h"
#include "Dashboard.h"
#include "Localization.h"

namespace buddy {
void ScreenManager::begin(DisplayManager* display, StateManager* state,
                          PreferencesManager* preferences, AnimationEngine* animation,
                          BuddyFace* face) {
  display_ = display;
  state_ = state;
  preferences_ = preferences;
  animation_ = animation;
  face_ = face;

  screen_ = static_cast<ScreenId>(preferences_->lastScreen());
  if (screen_ >= ScreenId::Count) {
    screen_ = ScreenId::Buddy;
  }
  renderedLanguage_ = preferences_->language();
  lastInteraction_ = millis();
  dirty_ = true;
}

void ScreenManager::onGesture(Gesture gesture, uint32_t now) {
  if (gesture == Gesture::None || state_ == nullptr || preferences_ == nullptr) {
    return;
  }

  lastInteraction_ = now;

  switch (gesture) {
    case Gesture::Short: {
      const uint8_t next = (static_cast<uint8_t>(screen_) + 1) % static_cast<uint8_t>(ScreenId::Count);
      screen_ = static_cast<ScreenId>(next);
      preferences_->setLastScreen(next);
      dirty_ = true;
      break;
    }
    case Gesture::Double:
      screen_ = ScreenId::Buddy;
      preferences_->setLastScreen(0);
      dirty_ = true;
      break;
    case Gesture::Long: {
      const bool quiet = !preferences_->quietMode();
      preferences_->setQuietMode(quiet);
      const Language language = languageFrom(preferences_->language());
      snprintf(toast_, sizeof(toast_), "%s",
               tr(language, quiet ? TextId::ToastQuiet : TextId::ToastLoud));
      toastUntil_ = now + 1500;
      dirty_ = true;
      break;
    }
    case Gesture::Triple:
      // The bridge owns the selection: it answers with a new sessions window.
      // Without one there is nothing to show, so the gesture does nothing.
      if (!state_->sessions().known) {
        break;
      }
      screen_ = ScreenId::Sessions;
      preferences_->setLastScreen(static_cast<uint8_t>(screen_));
      dirty_ = true;
      break;
    case Gesture::VeryLong:
      preferences_->reset();
      renderedLanguage_ = preferences_->language();
      renderedMode_ = 2;
      screen_ = ScreenId::Buddy;
      snprintf(toast_, sizeof(toast_), "%s", tr(languageFrom(renderedLanguage_), TextId::ToastReset));
      toastUntil_ = now + 3000;
      dirty_ = true;
      break;
    default:
      break;
  }
}

void ScreenManager::update(uint32_t now) {
  if (display_ == nullptr || state_ == nullptr || preferences_ == nullptr ||
      animation_ == nullptr) {
    return;
  }
  if (!display_->ready()) {
    return;
  }

  // A mode change is a focus change the user must see: MANUAL -> AUTO happens
  // when the pinned session vanished, and a silent jump would look like a bug.
  const SessionBoard& board = state_->sessions();
  if (board.known) {
    const uint8_t mode = board.manualMode ? 1 : 0;
    if (renderedMode_ == 2) {
      renderedMode_ = mode;
    } else if (mode != renderedMode_) {
      renderedMode_ = mode;
      snprintf(toast_, sizeof(toast_), "%s",
               tr(languageFrom(preferences_->language()),
                  mode ? TextId::ToastManual : TextId::ToastAuto));
      toastUntil_ = now + 1500;
      dirty_ = true;
    }
  }

  const bool quiet = preferences_->quietMode();
  // A host override can change the language without a reboot; repaint as soon
  // as the preference changes instead of waiting for the next animation tick.
  if (preferences_->language() != renderedLanguage_) {
    renderedLanguage_ = preferences_->language();
    dirty_ = true;
  }

  if (!quiet && screen_ != ScreenId::Buddy && now - lastInteraction_ >= autoReturnMs_) {
    screen_ = ScreenId::Buddy;
    preferences_->setLastScreen(0);
    dirty_ = true;
    lastInteraction_ = now;
  }

  if (toast_[0] != '\0' && static_cast<int32_t>(now-toastUntil_) >= 0) {
    toast_[0] = '\0';
    dirty_ = true;
  }

  const uint32_t interval =
      screen_ == ScreenId::Buddy ? animation_->intervalMs(state_->state())
                                 : (quiet ? 500 : kDashboardIntervalMs);

  // A reported state change (Thinking -> Working, …) paints the new state in
  // this same loop iteration instead of one interval later. An event repeating
  // the same state never forces a frame (the engine dedupes the clock).
  const bool stateChanged = animation_->takeStateChanged();
  if (dirty_ || stateChanged || animation_->due(now, interval)) {
    render(now);
    animation_->markPushed(now);
    dirty_ = false;
  }
}

void ScreenManager::render(uint32_t now) {
  auto& g = display_->canvas();
  const uint32_t startUs = micros();
  ui::drawScreen(g, screen_, *state_, *face_, animation_->frame(), toast_, now-lastInteraction_,
                 languageFrom(preferences_->language()));
  const bool pushed = display_->push();

  const uint32_t elapsedUs = micros() - startUs;
  if (pushed) {
    ++pushCount_;
  }
  ++renderCount_;
  renderSumUs_ += elapsedUs;
  if (elapsedUs > renderMaxUs_) {
    renderMaxUs_ = elapsedUs;
  }
#if defined(BUDDY_DIAGNOSTICS) && BUDDY_DIAGNOSTICS
  const uint32_t bin = elapsedUs / 1000u;
  ++renderHistogram_[bin < kRenderBins ? bin : kRenderBins - 1];
  ++renderHistogramCount_;
#endif
}

#if defined(BUDDY_DIAGNOSTICS) && BUDDY_DIAGNOSTICS
uint32_t ScreenManager::renderPercentileUs(uint8_t percent) const {
  if (renderHistogramCount_ == 0 || percent == 0) return 0;
  const uint32_t target = (renderHistogramCount_ * percent + 99u) / 100u;
  uint32_t cumulative = 0;
  for (uint16_t bin = 0; bin < kRenderBins; ++bin) {
    cumulative += renderHistogram_[bin];
    if (cumulative >= target) return uint32_t(bin) * 1000u;
  }
  return uint32_t(kRenderBins - 1) * 1000u;
}
#endif

}  // namespace buddy
