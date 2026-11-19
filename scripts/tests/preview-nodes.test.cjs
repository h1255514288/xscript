const {test} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {createPreview} = require('../preview_nodes.cjs');
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + server.address().port)));
// Node fetch normalizes Host; use the HTTP client to exercise the server's actual host check.
const postStatus = (url, headers) => new Promise((resolve,reject) => {
  const request = http.request(url,{method:'POST',headers},response => {response.resume();response.on('end',()=>resolve(response.statusCode));});
  request.on('error',reject);request.end('{}');
});
test('node preview serves source assets, forwards paired evals, and rejects foreign origins and project writes', async () => {
  const received = [];
  const device = http.createServer((req,res) => {let body=''; req.on('data', b=>body+=b); req.on('end',()=>{received.push({url:req.url, headers:req.headers,body}); res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ok:true}));});});
  const deviceUrl = await listen(device), preview = createPreview({device:deviceUrl,token:'test-pairing-code'});
  const base = await listen(preview);
  try {
    const home = await fetch(base, {redirect:'manual'}); assert.equal(home.status,302); assert.equal(home.headers.get('location'),'/tools/ui/nodes.html');
    let r = await fetch(base + '/tools/ui/nodes.html'); assert.equal(r.status,200); assert.match(await r.text(),/节点工作台/);
    r = await fetch(base + '/tools/ui/combo.js?f=editor-nodes.js,nodes-page.js'); assert.equal(r.status,200); assert.match(await r.text(),/initNodes/);
    r = await fetch(base + '/tools/ui/combo.js?f=..%2F..%2FREADME.md'); assert.equal(r.status,404);
    r = await fetch(base + '/eval',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-XScript-Client':'tools'},body:'{"code":"_result = 1"}'}); assert.equal(r.status,200);
    assert.equal(received[0].headers.authorization,'Bearer test-pairing-code');assert.equal(received[0].headers.origin,deviceUrl);assert.equal(received[0].body,'{"code":"_result = 1"}');
    assert.equal((await fetch(base+'/eval',{method:'POST',headers:{Origin:'https://foreign.invalid','X-XScript-Client':'tools'}})).status,403);
    assert.equal((await fetch(base+'/eval',{method:'POST'})).status,405);
    assert.equal((await fetch(base+'/projects/example',{method:'DELETE'})).status,405);
    for (const route of ['/tools/snapshots','/tools/vision','/tools/snapshots/123_1/crop']) {
      const denied = await fetch(base+route,{method:'POST',headers:{Origin:base,'X-XScript-Client':'tools'},body:'test'});
      assert.equal(denied.status,405);assert.match(await denied.text(),/Node preview/);
    }
    assert.equal(received.length,1);
  } finally {await Promise.all([new Promise(r=>preview.close(r)),new Promise(r=>device.close(r))]);}
});

test('vision preview forwards only its three explicit POST routes and preserves PNG bytes and device headers', async () => {
  const received = [];
  const device = http.createServer((req,res) => {
    const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',()=>{
      received.push({method:req.method,url:req.url,headers:req.headers,body:Buffer.concat(chunks)});
      res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':'device-session=hidden'});res.end('{"ok":true}');
    });
  });
  const deviceUrl = await listen(device), preview = createPreview({device:deviceUrl,token:'vision-pairing',vision:true});
  const base = await listen(preview);
  const headers = {Origin:base,'X-XScript-Client':'tools','Content-Type':'application/json'};
  try {
    let r = await fetch(base,{redirect:'manual'});assert.equal(r.status,302);assert.equal(r.headers.get('location'),'/tools/ui/color.html');
    r = await fetch(base+'/tools/ui/color.html');assert.equal(r.status,200);assert.match(await r.text(),/识别资产/);
    const png = Buffer.from([137,80,78,71,13,10,26,10,0,255,128,42]);
    r = await fetch(base+'/tools/snapshots',{method:'POST',headers:{...headers,'Content-Type':'image/png',Authorization:'Bearer browser-override',Referer:'https://foreign.invalid/'},body:png});
    assert.equal(r.status,200);assert.equal(r.headers.get('set-cookie'),null);assert.equal(r.headers.get('cache-control'),'no-store');
    assert.deepEqual(received[0].body,png);assert.equal(received[0].headers['content-type'],'image/png');assert.equal(received[0].headers['content-length'],String(png.length));
    assert.equal(received[0].headers.authorization,'Bearer vision-pairing');assert.equal(received[0].headers.origin,deviceUrl);
    assert.equal(received[0].headers.referer,deviceUrl+'/');assert.equal(received[0].headers['x-xscript-client'],'tools');
    r = await fetch(base+'/tools/snapshots',{method:'POST',headers});assert.equal(r.status,200);assert.equal(received[1].body.length,0);
    const vision = '{"snapshot":"1794300000000_1","op":"find_image"}';
    r = await fetch(base+'/tools/vision?test=1',{method:'POST',headers,body:vision});assert.equal(r.status,200);
    assert.equal(received[2].url,'/tools/vision?test=1');assert.equal(received[2].body.toString(),vision);
    const crop = '{"project":"demo","path":"res/img/button.png","rect":[0,0,10,10]}';
    r = await fetch(base+'/tools/snapshots/Abc_123-xyz/crop',{method:'POST',headers,body:crop});assert.equal(r.status,200);
    assert.equal(received[3].url,'/tools/snapshots/Abc_123-xyz/crop');assert.equal(received[3].body.toString(),crop);
    r = await fetch(base+'/eval',{method:'POST',headers,body:'{"code":"_result=1"}'});assert.equal(r.status,200);
    const forwarded = received.length;
    for (const route of ['/tools/snapshots/','/tools/snapshots/123_1','/tools/snapshots/123_1.png','/tools/snapshots/123_1/crop/',
      '/tools/snapshots/with.dot/crop','/tools/snapshots/a%2Fb/crop','/tools/snapshots/a%20b/crop',
      '/tools/snapshots/a/b/crop','/tools/snapshots//crop','/tools/snapshots/id/crop/extra','/tools/vision/','/tools/snapshots-extra','/tools/vision-extra',
      '/projects/demo/run','/projects/demo/file','/projects/demo/files','/projects','/run','/tools/datasets/sample']) {
      r = await fetch(base+route,{method:'POST',headers,body:'{}'});
      assert.equal(r.status,405,route);assert.match(await r.text(),/Vision preview/);
    }
    for (const method of ['PUT','DELETE','PATCH','OPTIONS']) for (const route of ['/tools/snapshots','/tools/vision','/tools/snapshots/123_1/crop','/projects/demo/file']) {
      assert.equal((await fetch(base+route,{method,headers,body:'{}'})).status,405,method+' '+route);
    }
    for (const route of ['/tools/snapshots','/tools/vision','/tools/snapshots/123_1/crop','/eval']) {
      assert.equal((await fetch(base+route,{method:'POST'})).status,405,'client header required for '+route);
      assert.equal((await fetch(base+route,{method:'POST',headers:{...headers,Origin:'https://foreign.invalid'},body:'{}'})).status,403,'foreign origin '+route);
      assert.equal(await postStatus(base+route,{...headers,Host:'foreign.invalid'}),403,'foreign host '+route);
    }
    assert.equal(received.length,forwarded,'denied writes never reach device');
  } finally {await Promise.all([new Promise(r=>preview.close(r)),new Promise(r=>device.close(r))]);}
});
