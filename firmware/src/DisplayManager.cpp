#include "DisplayManager.h"
#include "Theme.h"

namespace buddy {
namespace {

// FNV-1a 64-bit. ~48 KB per call, a few microseconds: cheap enough to run on
// every rendered frame so identical frames never reach the panel twice.
uint64_t fnv1a64(const uint8_t* data, size_t length) {
  uint64_t hash = 14695981039346656037ull;
  for (size_t i = 0; i < length; ++i) {
    hash ^= data[i];
    hash *= 1099511628211ull;
  }
  return hash;
}

}  // namespace

bool DisplayManager::begin() {
  panel_.init();
  panel_.setRotation(kDisplayRotation);
  panel_.fillScreen(panel_.color565(8,14,25));

  if (!ui::initCanvas(canvas_)) {
    ready_ = false;
    return false;
  }

  canvas_.fillScreen(0);
  ready_ = true;
  push();
  return true;
}

bool DisplayManager::push() {
  if (!ready_) {
    return false;
  }
  // The frame is one 220 x 220 palette push (~29 ms over SPI at 27 MHz). When
  // the canvas is byte-identical to the last pushed frame the panel already
  // shows exactly that image, so pushing again wastes a full-screen refresh.
  const uint8_t* data = static_cast<const uint8_t*>(canvas_.getBuffer());
  const size_t bytes = canvas_.bufferLength();
  if (data != nullptr && bytes > 0 && bytes <= kPushHashCapacity) {
    const uint64_t hash = fnv1a64(data, bytes);
    if (pushed_ && hash == pushedHash_) {
      return false;
    }
    pushedHash_ = hash;
    pushed_ = true;
  }
  canvas_.pushSprite(kCanvasX, kCanvasY);
  return true;
}

}  // namespace buddy
