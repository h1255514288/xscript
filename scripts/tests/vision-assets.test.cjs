/* Portable web vision assets: pure schema checks need neither a phone nor a browser. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../android/app/src/main/assets/tools/vision-assets.js');

const clone = value => JSON.parse(JSON.stringify(value));
// The pure layer deliberately checks IHDR only. The workbench must decode the complete PNG before applying it.
function png(width = 100, height = 80, length = 33) {
  const bytes = Buffer.alloc(length);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(13, 8); bytes.write('IHDR', 12);
  bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  bytes[24] = 8; bytes[25] = 6;
  return 'data:image/png;base64,' + bytes.toString('base64');
}
const point = (x = 4, y = 6) => ({ x, y, color: '#Aa00Ff', diff: '#010203' });
const slots = () => [point(), null, point(10, 12), ...Array(6).fill(null)];
function asset(plugin = 'FindColors') {
  const value = {
    format: 'xscript-vision-asset', version: 1, id: 'test:1', name: '设置按钮 😀', createdAt: 1794300000000, updatedAt: 1794300000100,
    plugin, codeStyle: 'xscript', source: { image: 'source', label: '截图 "A"', capturedAt: 1794300000000 },
    selection: [0, 0, 100, 80], config: null, images: [{ key: 'source', width: 100, height: 80, png: png() }],
  };
  if (plugin === 'FindColors') value.config = { slots: slots(), rect: [0, 0, 100, 80], diff: 0.98, ori: 2, space: 5, all: false };
  if (plugin === 'CompareColors') value.config = { groups: [slots(), Array(9).fill(null)], active: 1, diff: 0.9, sim: 0.5 };
  if (plugin === 'FindImages') {
    value.images.push({ key: 'template', width: 50, height: 40, png: png(50, 40) });
    value.config = { tpls: [{ image: 'template', rect: [1, 2, 20, 30], name: '确定😀.png' }], rect: null, confidence: 0.9,
      rgb: false, ori: 2, all: false, scale: true, scaleMin: 0.5, scaleMax: 2 };
  }
  if (plugin === 'Ocr') value.config = { rect: null, pattern: '(?i)“A”\\d+\n下一行', confidence: 0, binary: false, threshold: 128, engine: 'mlkit' };
  return value;
}

for (const plugin of ['FindColors', 'CompareColors', 'FindImages', 'Ocr']) {
  test(plugin + ' preserves every accepted parameter through validate / serialize / parse', () => {
    const original = asset(plugin);
    assert.deepEqual(A.validate(original), original);
    assert.deepEqual(A.parse(A.serialize(original)), original);
    original.codeStyle = 'ascript'; original.source.capturedAt = null; original.selection = null;
    assert.deepEqual(A.parse(A.serialize(original)), original);
  });
}

test('exports the same pure API for CommonJS and browser global without opening a database', () => {
  assert.equal(globalThis.XS_VISION_ASSETS, A);
  assert.equal(A.FORMAT, 'xscript-vision-asset'); assert.equal(A.VERSION, 1);
  assert.equal(Object.isFrozen(A.LIMITS), true);
});

test('clones are independent in both directions, including PNGs, rectangles and sparse color slots', () => {
  const original = asset('FindImages'), saved = A.validate(original);
  original.config.tpls[0].name = 'changed.png'; original.images[0].width = 1;
  assert.equal(saved.config.tpls[0].name, '确定😀.png'); assert.equal(saved.images[0].width, 100);
  saved.selection[0] = 5; assert.equal(original.selection[0], 0);
  const color = asset(), copy = A.parse(A.serialize(color));
  copy.config.slots[0].color = '#FFFFFF'; assert.equal(color.config.slots[0].color, '#Aa00Ff');
  color.config.slots[2] = null; assert.notEqual(copy.config.slots[2], null);
});

test('accepts UI boundary values without coercion, clamping, slot compaction or color case changes', () => {
  const find = asset(); find.config.diff = 0.5; find.config.ori = 1; find.config.space = 0;
  assert.deepEqual(A.validate(find), find);
  find.config.diff = 1; find.config.ori = 8; find.config.space = 500; find.config.all = true;
  find.config.slots[0] = { x: 99, y: 79, color: '#aabbcc', diff: null };
  assert.deepEqual(A.validate(find), find);
  const compare = asset('CompareColors'); compare.config.groups = Array.from({ length: 9 }, slots); compare.config.active = 8; compare.config.sim = 0.1;
  assert.deepEqual(A.validate(compare), compare);
  const image = asset('FindImages'); image.config.scaleMin = 0.1; image.config.scaleMax = 5; image.config.confidence = 0.5;
  image.config.tpls = Array.from({ length: 8 }, (_, i) => ({ image: 'template', rect: [0, 0, 3, 3], name: 'tpl_' + i + '.png' }));
  assert.deepEqual(A.validate(image), image);
  image.config.tpls = []; assert.deepEqual(A.validate(image), image);
  const ocr = asset('Ocr'); ocr.config.threshold = 0; ocr.config.confidence = 1; ocr.config.binary = true; assert.deepEqual(A.validate(ocr), ocr);
  ocr.config.threshold = 255; ocr.config.pattern = ''; assert.deepEqual(A.validate(ocr), ocr);
});

const invalid = [
  ['unknown format', a => { a.format = 'other'; }], ['unknown version', a => { a.version = 2; }],
  ['empty id', a => { a.id = ''; }], ['long id', a => { a.id = 'a'.repeat(101); }], ['whitespace name', a => { a.name = '  '; }],
  ['long name', a => { a.name = 'a'.repeat(81); }], ['control name', a => { a.name = 'a\n'; }], ['invalid unicode', a => { a.id = '\ud800'; }],
  ['missing field', a => { delete a.selection; }], ['top-level script', a => { a.code = "raise Exception('injected')"; }],
  ['unrecognized plugin', a => { a.plugin = 'Python'; }], ['unsupported style', a => { a.codeStyle = 'javascript'; }],
  ['timestamp string', a => { a.createdAt = '1'; }], ['timestamp NaN', a => { a.createdAt = NaN; }],
  ['timestamp infinite', a => { a.updatedAt = Infinity; }], ['reversed time', a => { a.updatedAt = a.createdAt - 1; }],
  ['fractional timestamp', a => { a.createdAt += 0.5; }], ['source credentials', a => { a.source.token = 'secret'; }],
  ['source url', a => { a.source.url = 'https://invalid/'; }], ['missing source image', a => { a.source.image = 'missing'; }],
  ['source time zero', a => { a.source.capturedAt = 0; }], ['empty images', a => { a.images = []; }],
  ['duplicate image keys', a => { a.images.push(clone(a.images[0])); }],
  ['unknown image field', a => { a.images[0].url = '/tools/snapshots/old.png'; }],
  ['wrong image dimensions', a => { a.images[0].width = 99; }], ['fractional dimensions', a => { a.images[0].width = 0.5; }],
  ['external PNG', a => { a.images[0].png = 'https://example.com/test.png'; }], ['wrong MIME', a => { a.images[0].png = a.images[0].png.replace('image/png', 'image/jpeg'); }],
  ['empty PNG', a => { a.images[0].png = 'data:image/png;base64,'; }], ['invalid base64', a => { a.images[0].png = 'data:image/png;base64,!!!!'; }],
  ['base64 missing padding', a => { a.images[0].png = 'data:image/png;base64,AAAAA'; }],
  ['empty selection', a => { a.selection = [1, 1, 1, 1]; }], ['reversed selection', a => { a.selection = [10, 2, 1, 10]; }],
  ['selection outside image', a => { a.selection = [0, 0, 101, 80]; }], ['fractional selection', a => { a.selection = [0.5, 0, 1, 1]; }],
  ['negative selection', a => { a.selection = [-1, 0, 1, 1]; }], ['bad rect shape', a => { a.selection = [0, 0, 1]; }],
  ['results field', a => { a.config.results = { ok: true }; }], ['project field', a => { a.config.project = 'demo'; }],
  ['object numeric coercion', a => { a.config.diff = '0.98'; }], ['diff outside UI range', a => { a.config.diff = 0.49; }],
  ['diff beyond 1', a => { a.config.diff = 1.01; }], ['orientation zero', a => { a.config.ori = 0; }],
  ['orientation 9', a => { a.config.ori = 9; }], ['orientation fractional', a => { a.config.ori = 1.5; }],
  ['space negative', a => { a.config.space = -1; }], ['space large', a => { a.config.space = 501; }],
  ['space fractional', a => { a.config.space = 1.5; }], ['all string', a => { a.config.all = 'false'; }],
  ['too few slots', a => { a.config.slots.pop(); }], ['too many slots', a => { a.config.slots.push(null); }],
  ['slot array holes', a => { delete a.config.slots[1]; }], ['slot unknown field', a => { a.config.slots[0].code = 'x()'; }],
  ['slot x outside', a => { a.config.slots[0].x = 100; }], ['slot y outside', a => { a.config.slots[0].y = 80; }],
  ['slot negative', a => { a.config.slots[0].x = -1; }], ['slot fractional', a => { a.config.slots[0].x = 1.2; }],
  ['slot color malformed', a => { a.config.slots[0].color = 'red'; }], ['slot diff malformed', a => { a.config.slots[0].diff = '#GGGGGG'; }],
  ['slot no diff', a => { delete a.config.slots[0].diff; }],
];
for (const [label, mutate] of invalid) test('rejects ' + label, () => {
  const value = asset(); mutate(value); assert.throws(() => A.validate(value), Error);
});

test('rejects malformed FindImages configuration and transient references', () => {
  const changes = [
    a => { a.config.tpls[0].snapId = 'old'; }, a => { a.config.tpls[0].saved = 'demo:res/img/a.png'; },
    a => { a.config.tpls[0].thumb = 'data:'; }, a => { a.config.tpls[0].image = 'missing'; },
    a => { a.config.tpls[0].rect = null; }, a => { a.config.tpls[0].rect = [0, 0, 2, 3]; },
    a => { a.config.tpls[0].rect = [0, 0, 51, 40]; }, a => { a.config.tpls[0].name = '../a.png'; },
    a => { a.config.tpls[0].name = 'a.jpg'; }, a => { a.config.tpls[0].name = 'a b.png'; },
    a => { a.config.tpls.push(clone(a.config.tpls[0])); }, a => { a.config.tpls = Array(9).fill(a.config.tpls[0]); },
    a => { a.config.confidence = 0.4; }, a => { a.config.scaleMin = 0.09; }, a => { a.config.scaleMax = 5.01; },
    a => { a.config.scaleMin = 3; a.config.scaleMax = 2; }, a => { a.config.rgb = 1; },
    a => { a.config.scale = 'true'; }, a => { a.config.ori = 10; },
  ];
  for (const mutate of changes) { const value = asset('FindImages'); mutate(value); assert.throws(() => A.validate(value), Error); }
});

test('rejects malformed CompareColors groups, proportions and active indices', () => {
  const changes = [a => { a.config.groups = []; }, a => { a.config.groups = Array(10).fill(slots()); },
    a => { a.config.groups[0] = null; }, a => { a.config.active = 2; }, a => { a.config.active = -1; },
    a => { a.config.active = 0.5; }, a => { a.config.sim = 0.09; }, a => { a.config.sim = 1.1; },
    a => { a.config.diff = 0.49; }];
  for (const mutate of changes) { const value = asset('CompareColors'); mutate(value); assert.throws(() => A.validate(value), Error); }
});

test('OCR remains fixed to mlkit, preserves pattern text and bounds its binary options', () => {
  const changes = [a => { delete a.config.engine; }, a => { a.config.engine = 'paddle'; },
    a => { a.config.confidence = -0.1; }, a => { a.config.confidence = 1.1; }, a => { a.config.pattern = 'a'.repeat(4097); },
    a => { a.config.pattern = '\0'; }, a => { a.config.binary = 1; }, a => { a.config.threshold = 256; },
    a => { a.config.threshold = 0.5; }, a => { a.config.rect = [0, 0, 200, 100]; }];
  for (const mutate of changes) { const value = asset('Ocr'); mutate(value); assert.throws(() => A.validate(value), Error); }
});

test('rejects executable object shapes without invoking getters, toJSON or prototypes', () => {
  let called = false;
  const getter = asset(); Object.defineProperty(getter, 'name', { enumerable: true, get() { called = true; return 'x'; } });
  assert.throws(() => A.validate(getter)); assert.equal(called, false);
  const callable = asset(); callable.toJSON = () => { called = true; return {}; };
  assert.throws(() => A.validate(callable)); assert.equal(called, false);
  const inherited = Object.assign(Object.create({ code: 'execute' }), asset()); assert.throws(() => A.validate(inherited));
  const extra = asset(); extra.images[Symbol('code')] = 'x'; assert.throws(() => A.validate(extra));
  assert.throws(() => A.parse('{"__proto__": {"polluted": true}}')); assert.equal({}.polluted, undefined);
});

test('bounds image count, byte sizes, pixels and IHDR dimensions before browser decoding', () => {
  const tooMany = asset(); tooMany.images = Array.from({ length: 9 }, (_, i) => ({ ...tooMany.images[0], key: i ? 'image' + i : 'source' }));
  assert.throws(() => A.validate(tooMany), /图像/);
  const large = asset(); large.images[0].png = png(100, 80, A.LIMITS.pngBytes + 1); assert.throws(() => A.validate(large), /2 MiB/);
  const exact = asset(); exact.images[0].png = png(100, 80, A.LIMITS.pngBytes); assert.deepEqual(A.validate(exact), exact);
  const pixels = asset(); pixels.images[0] = { key: 'source', width: 4001, height: 4000, png: png(4001, 4000) };
  assert.throws(() => A.validate(pixels), /1600/);
  const boundary = asset(); boundary.images[0] = { key: 'source', width: 4000, height: 4000, png: png(4000, 4000) }; assert.deepEqual(A.validate(boundary), boundary);
  for (const offset of [0, 8, 12, 19, 23]) {
    const value = asset(), bytes = Buffer.from(value.images[0].png.split(',')[1], 'base64'); bytes[offset] ^= 1;
    value.images[0].png = 'data:image/png;base64,' + bytes.toString('base64'); assert.throws(() => A.validate(value), /PNG/);
  }
});

test('bounds the entire JSON by UTF-8 bytes, including parsing before JSON allocation', () => {
  assert.throws(() => A.parse('not json'), /JSON/); assert.throws(() => A.parse(null), /JSON/);
  assert.throws(() => A.parse(' '.repeat(A.LIMITS.jsonBytes + 1)), /12 MiB/);
  assert.throws(() => A.parse('中'.repeat(Math.floor(A.LIMITS.jsonBytes / 3) + 1)), /12 MiB/);
  const value = asset(); value.images = Array.from({ length: 5 }, (_, i) => ({ key: i ? 'image' + i : 'source', width: 100, height: 80, png: png(100, 80, A.LIMITS.pngBytes) }));
  assert.throws(() => A.validate(value), /12 MiB/); assert.throws(() => A.serialize(value), /12 MiB/);
});

test('database failure remains explicit so file import/export can remain available', async () => {
  const previous = globalThis.indexedDB;
  try {
    delete globalThis.indexedDB; await assert.rejects(A.openLibrary(), /文件导入和导出/);
    globalThis.indexedDB = { open() { throw new Error('denied'); } }; await assert.rejects(A.openLibrary(), /文件导入和导出/);
    assert.deepEqual(A.parse(A.serialize(asset())), asset());
  } finally { if (previous === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = previous; }
});
