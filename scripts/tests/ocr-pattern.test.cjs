/* OCR patterns belong to Python's re engine; the browser only transports and stores them. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawn, spawnSync} = require('node:child_process');
const path = require('node:path');
const cdp = require('./cdp.cjs');
const CHROME = cdp.find();
const ROOT = path.resolve(__dirname, '../..');

function startMock() {
  const child = spawn(process.env.PYTHON || 'python3', ['-u', '-c',
    'import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'],
  {cwd:ROOT, stdio:['ignore', 'pipe', 'pipe']});
  const port = new Promise((resolve, reject) => {
    let out = '', err = '';
    const timer = setTimeout(() => reject(Error('mock timeout ' + err)), 5000);
    child.stderr.on('data', value => { err += value; });
    child.once('exit', code => { clearTimeout(timer); reject(Error('mock exit ' + code + err)); });
    child.stdout.on('data', value => {
      out += value;
      if (out.includes('\n')) { clearTimeout(timer); resolve(Number(out.trim())); }
    });
  });
  return {child, port};
}

test('OCR filter uses Python flags, named groups and literal outer whitespace', () => {
  const script = `import json, re
from xscript.android.image import OcrResult, ocr_filter
cases = [('(?i)login', 'LOGIN', 'LOGIN'), ('(?P<word>login)', 'login now', 'login'), (' login ', ' login ', ' login ')]
for pattern, source, expected in cases:
    result = ocr_filter([OcrResult({'text': source, 'rect': [0, 0, 10, 10]})], pattern)
    assert [r.text for r in result] == [expected], (pattern, result)
try:
    ocr_filter([], '(?P<')
except re.error:
    pass
else:
    raise AssertionError('Python must reject the invalid pattern')
print(json.dumps({'cases': len(cases)}))`;
  const result = spawnSync(process.env.PYTHON || 'python3', ['-c', script], {
    cwd:ROOT, encoding:'utf8', timeout:10000,
    env:{...process.env, PYTHONPATH:path.join(ROOT, 'android/python-runtime')},
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(JSON.parse(result.stdout).cases, 3);
});

test('OCR editor tests and stores exact Python patterns without JavaScript validation',
  {skip:!CHROME, timeout:60000 + cdp.LAUNCH_BUDGET_MS}, async t => {
    const mock = startMock();
    let browser;
    try {
      const base = 'http://127.0.0.1:' + await mock.port;
      browser = await cdp.launch(CHROME);
      await browser.goto(base + '/tools/ui/color.html?plug=Ocr');
      await browser.waitFor(() => typeof host !== 'undefined' && host.plugin?.id === 'Ocr');
      await browser.eval(async () => {
        const canvas = document.createElement('canvas'); canvas.width = 80; canvas.height = 60;
        canvas.getContext('2d').fillRect(0, 0, 80, 60);
        window.__ocrFixture = {
          format:'xscript-vision-asset', version:1, id:'ocr-pattern-fixture', name:'OCR pattern fixture',
          createdAt:1794300000000, updatedAt:1794300000000, plugin:'Ocr', codeStyle:'xscript',
          source:{image:'source', label:'synthetic fixture', capturedAt:null}, selection:null,
          config:{rect:null, pattern:'', confidence:0, binary:false, threshold:128, engine:'mlkit'},
          images:[{key:'source', width:80, height:60, png:canvas.toDataURL('image/png')}],
        };
        await host.applyAsset(__ocrFixture);
        window.__requests = [];
        host.vision = async request => {
          __requests.push(request);
          return {lines:[{text:'LOGIN', rect:[0,0,10,10], confidence:1}], ms:1};
        };
      });

      await t.test('typing Python expressions preserves all characters and permits a test', async () => {
        for (const pattern of ['(?i)login', '(?P<word>login)', ' login ']) {
          await browser.eval(pattern => {
            const input = document.getElementById('oc-pattern');
            input.focus(); input.value = pattern; input.dispatchEvent(new Event('input'));
          }, pattern);
          assert.equal(await browser.eval(() => document.getElementById('oc-pattern').classList.contains('field-bad')), false);
          assert.equal(await browser.eval(() => host.plugin.saveState().pattern), pattern);
          await browser.eval(async () => host.plugin.test());
          assert.equal(await browser.eval(() => __requests.at(-1).pattern), pattern);
          assert.equal(await browser.eval(() => document.querySelector('#plug-panel [data-part="summary"]').hidden), false);
        }
      });

      await t.test('both generated API styles pass exact patterns to the real Python filter', async () => {
        const cases = await browser.eval(patterns => {
          const cases = [];
          for (const pattern of patterns) {
            const input = document.getElementById('oc-pattern');
            input.value = pattern; input.dispatchEvent(new Event('input'));
            for (const style of ['xscript', 'ascript']) cases.push({pattern, style, code:host.plugin.code(style)});
          }
          return cases;
        }, [' login ', '(?i)login', '(?P<word>login)', String.raw`quote['"]\d+\\path`]);
        const script = `import contextlib, io, json, sys
from xscript.android import image, screen
from ascript.android.screen import Ocr
original_filter = image.ocr_filter
captured = []
def capture_filter(results, pattern, confidence=0.0):
    captured.append(pattern)
    return original_filter(results, pattern, confidence)
image.ocr_filter = capture_filter
image.ocr = lambda *args, **kwargs: []
screen.set_ocr_engine('mlkit')
cases = json.load(sys.stdin)
for case in cases:
    captured.clear()
    with contextlib.redirect_stdout(io.StringIO()):
        exec(compile(case['code'], 'generated-ocr-' + case['style'], 'exec'), {})
    assert captured == [case['pattern']], (case, captured)
print(json.dumps({'cases': len(cases)}))`;
        const result = spawnSync(process.env.PYTHON || 'python3', ['-c', script], {
          cwd:ROOT, encoding:'utf8', timeout:10000, input:JSON.stringify(cases),
          env:{...process.env, PYTHONPATH:path.join(ROOT, 'android/python-runtime')},
        });
        assert.equal(result.status, 0, result.stderr || result.error?.message);
        assert.equal(JSON.parse(result.stdout).cases, 8);
      });

      await t.test('an invalid Python expression reaches device validation and shows its error', async () => {
        await browser.eval(() => {
          const input = document.getElementById('oc-pattern'); input.value = '(?P<'; input.dispatchEvent(new Event('input'));
          host.vision = async request => {
            __requests.push(request);
            throw Error('bad character in group name at position 4');
          };
          document.querySelector('#plug-panel [data-a="test"]').click();
        });
        await browser.waitFor(() => !document.querySelector('#plug-panel [data-a="test"]').disabled);
        assert.equal(await browser.eval(() => __requests.at(-1).pattern), '(?P<');
        assert.equal(await browser.eval(() => document.querySelector('#plug-panel [data-part="summary"]').hidden), true);
        assert.match(await browser.eval(() => document.body.textContent), /bad character in group name at position 4/);
      });

      await t.test('local asset serialize, IndexedDB and reopen preserve Python syntax without requests', async () => {
        const value = await browser.eval(async () => {
          const input = document.getElementById('oc-pattern'); input.value = '(?i:login) (?P<name>user) ';
          input.dispatchEvent(new Event('input'));
          const asset = XS_VISION_ASSETS.parse(XS_VISION_ASSETS.serialize(await host.buildAsset('Python pattern')));
          const library = await XS_VISION_ASSETS.openLibrary();
          await library.add(asset);
          const stored = await library.get(asset.id);
          const before = __requests.length;
          await host.applyAsset(stored);
          const roundtrip = await host.buildAsset('Reopened');
          await library.remove(asset.id);
          return {pattern:roundtrip.config.pattern, text:document.getElementById('oc-pattern').value, requests:__requests.length - before};
        });
        assert.deepEqual(value, {pattern:'(?i:login) (?P<name>user) ', text:'(?i:login) (?P<name>user) ', requests:0});
      });
      assert.deepEqual(browser.errors, []);
    } finally {
      if (browser) await browser.close();
      mock.child.kill();
    }
  });
