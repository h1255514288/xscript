/* Same-coordinate RGB calibration. Computes a proposal only; never changes slots, images or a device. */
(function (root, factory) {
  "use strict";
  const api = factory();
  root.XS_COLOR_CALIBRATION = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis, function () {
  "use strict";
  const MAX_PIXELS = 16_000_000;
  const HEX = /^#[0-9a-f]{6}$/i;
  const fail = (message) => { throw new Error(message); };
  const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
  const hex = (channels) => "#" + channels.map((value) => value.toString(16).padStart(2, "0")).join("").toUpperCase();

  function image(value, label) {
    if (!value || typeof value !== "object" || !integer(value.width, 1, MAX_PIXELS) || !integer(value.height, 1, MAX_PIXELS)) {
      fail(label + "尺寸必须为正整数");
    }
    if (value.width * value.height > MAX_PIXELS) fail(label + "不能超过 1600 万像素");
    if (!ArrayBuffer.isView(value.data) || Object.prototype.toString.call(value.data) !== "[object Uint8ClampedArray]" ||
      value.data.length !== value.width * value.height * 4) fail(label + "必须包含与尺寸一致的 Uint8ClampedArray RGBA 数据");
  }

  function sample(frame, x, y, label) {
    const offset = (y * frame.width + x) * 4;
    if (frame.data[offset + 3] !== 255) fail(label + "第 (" + x + ", " + y + ") 点不是完全不透明像素，无法可靠校准");
    return [frame.data[offset], frame.data[offset + 1], frame.data[offset + 2]];
  }

  /**
   * analyze({reference:{width,height,data}, comparison:{width,height,data}, slots:[slot|null] × 9, margin:0..64})
   * Row indices are the original zero-based slot positions. Applying a row replaces color with reference and diff
   * with suggested. #000000 is an explicit exact match; no global similarity or old tolerance is inferred.
   * changedCount counts RGB differences between the two sampled images, not recognition hits.
   */
  function analyze(input) {
    if (!input || typeof input !== "object") fail("请提供参考图、对照图与颜色槽位");
    const { reference, comparison, slots, margin } = input;
    image(reference, "参考图"); image(comparison, "对照图");
    if (reference.width !== comparison.width || reference.height !== comparison.height) {
      fail("两张图片尺寸必须完全一致；请使用同分辨率、同方向的截图，不会自动缩放或旋转");
    }
    if (!integer(margin, 0, 64)) fail("额外余量必须为 0～64 的整数");
    if (!Array.isArray(slots) || slots.length !== 9) fail("颜色槽位必须为 9 项，以 null 表示空槽");
    const rows = [];
    let changedCount = 0, proposedChangeCount = 0;
    for (let index = 0; index < slots.length; index += 1) {
      const slot = slots[index];
      if (slot === null) continue;
      if (!slot || typeof slot !== "object" || Array.isArray(slot) || !integer(slot.x, 0, reference.width - 1) ||
        !integer(slot.y, 0, reference.height - 1)) fail("第 " + (index + 1) + " 个颜色点必须使用图像范围内的整数坐标");
      if (typeof slot.color !== "string" || !HEX.test(slot.color) ||
        (slot.diff !== null && (typeof slot.diff !== "string" || !HEX.test(slot.diff)))) {
        fail("第 " + (index + 1) + " 个颜色点必须使用 #RRGGBB 颜色，以及 null 或 #RRGGBB 偏色");
      }
      const a = sample(reference, slot.x, slot.y, "参考图");
      const b = sample(comparison, slot.x, slot.y, "对照图");
      const delta = a.map((channel, i) => Math.abs(channel - b[i]));
      const color = hex(a), difference = hex(delta), suggested = hex(delta.map((channel) => Math.min(255, channel + margin)));
      if (delta.some((channel) => channel !== 0)) changedCount += 1;
      if (slot.color.toUpperCase() !== color || slot.diff === null || slot.diff.toUpperCase() !== suggested) proposedChangeCount += 1;
      rows.push({ index, x: slot.x, y: slot.y, original: { color: slot.color, diff: slot.diff },
        reference: color, comparison: hex(b), delta: difference, suggested });
    }
    if (!rows.length) fail("请先选择至少一个颜色点");
    return { rows, changedCount, pointCount: rows.length, proposedChangeCount };
  }

  return Object.freeze({ MAX_PIXELS, analyze });
});
