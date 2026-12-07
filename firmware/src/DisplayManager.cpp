#include "DisplayManager.h"
#include "Theme.h"

namespace buddy {

bool DisplayManager::begin() {
  panel_.init();
  panel_.setRotation(kDisplayRotation);
  panel_.fillScreen(panel_.color565(8,14,25));

  if (!ui::initCanvas(canvas_)) {
    ready_ = false;
    return false;
  }

  canvas_.fillScreen(0);
  damage_.invalidate();
  ready_ = true;
  push();
  return true;
}

bool DisplayManager::push() {
  if (!ready_) {
    return false;
  }
  const uint8_t* data = static_cast<const uint8_t*>(canvas_.getBuffer());
  if (data == nullptr || canvas_.bufferLength() != kCanvasSize * kCanvasSize) {
    damage_.invalidate();
    canvas_.pushSprite(kCanvasX, kCanvasY);
    return true;
  }

  const DirtyRows rows = damage_.update(data);
  if (rows.count == 0) return false;

  // LovyanGFX clips both the panel window and the sprite source offset.
  panel_.setClipRect(kCanvasX, kCanvasY + rows.first, kCanvasSize, rows.count);
  canvas_.pushSprite(kCanvasX, kCanvasY);
  panel_.clearClipRect();
  return true;
}

}  // namespace buddy
