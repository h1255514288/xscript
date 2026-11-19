const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const C = require('../../android/app/src/main/assets/tools/color-calibration.js');
const point = (x = 0, y = 0, color = '#000000', diff = null) => ({ x, y, color, diff });
const slots = (...points) => [...points, ...Array(9 - points.length).fill(null)];
function frame(width = 3, height = 2, color = [0, 0, 0, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set(color, at);
  return { width, height, data };
}
function write(image, x, y, rgba) { image.data.set(rgba, (y * image.width + x) * 4); }
const input = () => ({ reference: frame(), comparison: frame(), slots: slots(point()), margin: 0 });

test('CommonJS and browser global expose the same pure analyze contract', () => {
  assert.equal(globalThis.XS_COLOR_CALIBRATION, C); assert.equal(C.MAX_PIXELS, 16_000_000);
  const context = { Uint8ClampedArray, ArrayBuffer };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../../android/app/src/main/assets/tools/color-calibration.js'), 'utf8'), context);
  assert.equal(typeof context.XS_COLOR_CALIBRATION.analyze, 'function');
  const result = context.XS_COLOR_CALIBRATION.analyze(input()); assert.equal(result.pointCount, 1);
});

test('samples exact x/y in row-major RGBA order; preserves sparse slot indices and original data', () => {
  const value = input();
  write(value.reference, 2, 1, [100, 150, 200, 255]); write(value.comparison, 2, 1, [90, 170, 250, 255]);
  write(value.reference, 1, 0, [1, 2, 3, 255]); write(value.comparison, 1, 0, [3, 1, 1, 255]);
  value.slots = [null, point(2, 1, '#aabbcc', '#0a0b0c'), null, null, point(1, 0), ...Array(4).fill(null)];
  value.margin = 5;
  assert.deepEqual(C.analyze(value), {
    rows: [
      { index: 1, x: 2, y: 1, original: { color: '#aabbcc', diff: '#0a0b0c' }, reference: '#6496C8', comparison: '#5AAAFA', delta: '#0A1432', suggested: '#0F1937' },
      { index: 4, x: 1, y: 0, original: { color: '#000000', diff: null }, reference: '#010203', comparison: '#030101', delta: '#020102', suggested: '#070607' },
    ], changedCount: 2, pointCount: 2, proposedChangeCount: 2,
  });
});

test('difference is symmetric and each channel clamps separately after integer margin', () => {
  const value = input(); value.reference = frame(1, 1, [255, 254, 0, 255]); value.comparison = frame(1, 1, [0, 200, 255, 255]); value.margin = 64;
  const row = C.analyze(value).rows[0]; assert.equal(row.delta, '#FF36FF'); assert.equal(row.suggested, '#FF76FF');
  [value.reference, value.comparison] = [value.comparison, value.reference];
  assert.equal(C.analyze(value).rows[0].delta, row.delta); assert.equal(C.analyze(value).rows[0].suggested, row.suggested);
});

test('same RGB emits explicit exact tolerance and counts differences independently of proposed replacement', () => {
  const value = input(); value.slots = slots(point(0, 0, '#000000', null));
  assert.deepEqual(C.analyze(value), { rows: [{ index: 0, x: 0, y: 0, original: { color: '#000000', diff: null },
    reference: '#000000', comparison: '#000000', delta: '#000000', suggested: '#000000' }], changedCount: 0, pointCount: 1, proposedChangeCount: 1 });
  value.slots[0].diff = '#000000'; assert.equal(C.analyze(value).proposedChangeCount, 0);
  value.margin = 1; assert.equal(C.analyze(value).proposedChangeCount, 1); assert.equal(C.analyze(value).changedCount, 0);
  value.reference = frame(1, 1, [170, 187, 204, 255]); value.comparison = frame(1, 1, [171, 189, 207, 255]);
  value.slots = slots(point(0, 0, '#aabbcc', '#020304'));
  assert.equal(C.analyze(value).proposedChangeCount, 0); assert.equal(C.analyze(value).changedCount, 1);
});

test('reads but never modifies frozen inputs, buffers or returned original slot values', () => {
  const value = input(); value.slots[8] = point(2, 1, '#aabbcc', '#ffffff');
  Object.freeze(value.slots[0]); Object.freeze(value.slots[8]); Object.freeze(value.slots); Object.freeze(value.reference); Object.freeze(value.comparison); Object.freeze(value);
  const beforeA = value.reference.data.slice(), beforeB = value.comparison.data.slice();
  const result = C.analyze(value); result.rows[0].original.color = '#FFFFFF'; result.rows[0].x = 1;
  assert.equal(value.slots[0].color, '#000000'); assert.equal(value.slots[0].x, 0);
  assert.deepEqual(value.reference.data, beforeA); assert.deepEqual(value.comparison.data, beforeB);
  assert.equal(C.analyze(value).rows[0].original.color, '#000000');
});

test('only sampled pixels must be opaque; zero alpha and partial alpha cannot be calibrated', () => {
  const value = input(); write(value.reference, 2, 1, [1, 2, 3, 0]); assert.equal(C.analyze(value).pointCount, 1);
  for (const side of ['reference', 'comparison']) for (const alpha of [0, 1, 127, 254]) {
    const invalid = input(); invalid[side].data[3] = alpha; assert.throws(() => C.analyze(invalid), /不透明/);
  }
});

const invalid = [
  ['empty input', () => null], ['missing reference', v => { delete v.reference; }], ['missing comparison', v => { delete v.comparison; }],
  ['zero dimension', v => { v.reference.width = 0; }], ['negative dimension', v => { v.reference.height = -1; }],
  ['fractional dimension', v => { v.reference.width = 1.5; }], ['string dimension', v => { v.reference.width = '3'; }],
  ['infinite dimension', v => { v.reference.height = Infinity; }], ['NaN dimension', v => { v.reference.width = NaN; }],
  ['too many pixels', v => { v.reference = { width: 4001, height: 4000, data: new Uint8ClampedArray(0) }; }],
  ['swapped orientation', v => { v.comparison = frame(2, 3); }], ['different width', v => { v.comparison = frame(4, 2); }],
  ['different height', v => { v.comparison = frame(3, 1); }], ['missing buffer', v => { delete v.reference.data; }],
  ['ordinary array', v => { v.reference.data = [...v.reference.data]; }], ['Uint8Array buffer', v => { v.reference.data = new Uint8Array(24); }],
  ['DataView buffer', v => { v.reference.data = new DataView(new ArrayBuffer(24)); }], ['short buffer', v => { v.reference.data = new Uint8ClampedArray(23); }],
  ['long buffer', v => { v.reference.data = new Uint8ClampedArray(25); }], ['missing margin', v => { delete v.margin; }],
  ['negative margin', v => { v.margin = -1; }], ['too large margin', v => { v.margin = 65; }],
  ['fractional margin', v => { v.margin = 0.5; }], ['string margin', v => { v.margin = '1'; }], ['NaN margin', v => { v.margin = NaN; }],
  ['missing slots', v => { delete v.slots; }], ['eight slots', v => { v.slots.pop(); }], ['ten slots', v => { v.slots.push(null); }],
  ['empty slots', v => { v.slots.fill(null); }], ['array hole', v => { delete v.slots[8]; }], ['undefined slot', v => { v.slots[8] = undefined; }],
  ['array slot', v => { v.slots[0] = [0, 0, '#000000']; }], ['missing x', v => { delete v.slots[0].x; }],
  ['negative x', v => { v.slots[0].x = -1; }], ['negative y', v => { v.slots[0].y = -1; }],
  ['x right edge', v => { v.slots[0].x = 3; }], ['y bottom edge', v => { v.slots[0].y = 2; }],
  ['fractional x', v => { v.slots[0].x = 0.1; }], ['fractional y', v => { v.slots[0].y = 0.1; }],
  ['numeric string x', v => { v.slots[0].x = '0'; }], ['NaN x', v => { v.slots[0].x = NaN; }],
  ['invalid color', v => { v.slots[0].color = '#12345G'; }], ['bare color', v => { v.slots[0].color = '123456'; }],
  ['short color', v => { v.slots[0].color = '#FFF'; }], ['alpha color', v => { v.slots[0].color = '#000000FF'; }],
  ['missing color', v => { delete v.slots[0].color; }], ['missing diff', v => { delete v.slots[0].diff; }],
  ['numeric diff', v => { v.slots[0].diff = 0; }], ['invalid diff', v => { v.slots[0].diff = '#00000Z'; }],
];
for (const [label, mutate] of invalid) test('rejects ' + label, () => {
  let value = input(); const replacement = mutate(value); if (replacement !== undefined) value = replacement;
  assert.throws(() => C.analyze(value), Error);
});

test('accepts typed-array subviews without reading pixels before their byte offset', () => {
  const buffer = new Uint8ClampedArray([100, 100, 100, 0, 12, 34, 56, 255, 200, 200, 200, 0]);
  const value = input(); value.reference = { width: 1, height: 1, data: buffer.subarray(4, 8) }; value.comparison = frame(1, 1, [13, 35, 57, 255]);
  assert.equal(C.analyze(value).rows[0].reference, '#0C2238'); assert.equal(C.analyze(value).rows[0].delta, '#010101');
});

test('accepts the exact 16 million pixel boundary without copying full frames', () => {
  const buffer = new Uint8ClampedArray(C.MAX_PIXELS * 4); buffer.set([20, 40, 60, 255], buffer.length - 4);
  const value = { reference: { width: 4000, height: 4000, data: buffer }, comparison: { width: 4000, height: 4000, data: buffer },
    slots: slots(point(3999, 3999)), margin: 0 };
  assert.equal(C.analyze(value).rows[0].reference, '#14283C'); assert.equal(C.analyze(value).changedCount, 0);
});

test('calculated channel tolerances agree with the actual pure Python color matcher at inclusive boundaries', () => {
  const value = input(); value.reference = frame(1, 1, [100, 150, 200, 255]); value.comparison = frame(1, 1, [90, 170, 250, 255]);
  const row = C.analyze(value).rows[0];
  const python = process.env.XSCRIPT_TEST_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const result = spawnSync(python, ['-c', String.raw`
import importlib.util, json, pathlib, sys, types
runtime = pathlib.Path(sys.argv[1])
for name in ("xscript", "xscript.runtime", "xscript.runtime.bridge"):
    sys.modules[name] = types.ModuleType(name)
sys.modules["xscript.runtime"].runstats = None
sys.modules["xscript.runtime.bridge"].bridge = None
spec = importlib.util.spec_from_file_location("calibration_image", runtime / "image.py")
image = importlib.util.module_from_spec(spec)
spec.loader.exec_module(image)
row = json.loads(sys.stdin.read())
expected = image.hex_to_rgb(row["reference"])
actual = image.hex_to_rgb(row["comparison"])
tolerance = image.hex_to_rgb(row["suggested"])
assert all(abs(a-b) <= limit for a,b,limit in zip(actual, expected, tolerance))
if image.np is not None:
    np = image.np
    assert bool(image._channel_ok(np.array(actual[::-1], dtype=np.uint8), expected, tolerance))
    outside = list(actual)
    outside[0] -= 1
    assert not bool(image._channel_ok(np.array(outside[::-1], dtype=np.uint8), expected, tolerance))
    assert image.compare_colors("0,0," + row["reference"] + "-" + row["suggested"], sim=1, image=np.array([[actual[::-1]]], dtype=np.uint8))
    assert not image.compare_colors("0,0," + row["reference"] + "-#000000", sim=0.5, image=np.array([[actual[::-1]]], dtype=np.uint8))
print("ok")
`, path.resolve(__dirname, '../../android/python-runtime/xscript/android')], { input: JSON.stringify(row), encoding: 'utf8', timeout: 10000 });
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout.trim(), 'ok');
});
