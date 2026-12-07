#pragma once

#include <array>
#include <cstdint>

#include "Config.h"

namespace buddy {

struct DirtyRows {
  int first = 0;
  int count = 0;
};

// The 8-bit canvas has a fixed palette and one byte per pixel. Keep one
// fingerprint per band, so a changed face need not resend the whole sprite.
class SpriteDamage {
 public:
  DirtyRows update(const uint8_t* pixels) {
    int first = kCanvasSize;
    int end = 0;
    for (int row = 0; row < kCanvasSize; row += kBandRows) {
      const int remaining = kCanvasSize - row;
      const int rows = remaining < kBandRows ? remaining : kBandRows;
      uint64_t hash = 14695981039346656037ull;
      const uint8_t* band = pixels + row * kCanvasSize;
      for (int i = 0; i < rows * kCanvasSize; ++i) {
        hash ^= band[i];
        hash *= 1099511628211ull;
      }
      auto& previous = bands_[row / kBandRows];
      if (!valid_ || previous != hash) {
        if (first == kCanvasSize) first = row;
        end = row + rows;
        previous = hash;
      }
    }
    valid_ = true;
    return end == 0 ? DirtyRows{} : DirtyRows{first, end - first};
  }

  void invalidate() { valid_ = false; }

 private:
  static constexpr int kBandRows = 8;
  std::array<uint64_t, (kCanvasSize + kBandRows - 1) / kBandRows> bands_{};
  bool valid_ = false;
};

}  // namespace buddy
