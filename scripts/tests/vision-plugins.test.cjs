/* Portable vision configurations: no network on restore, stale results, explicit project writes and real Python code. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const TOOLS = path.join(ROOT, 'android/app/src/main/assets/tools');
const plain = x => JSON.parse(JSON.stringify(x));
const pending = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
const px = {width: 100, height: 100, canvas: {}};
const template = (id='local:source', name='one.png') => ({snapId:id, name, rect:[1,2,10,11], saved:null});
const slot = (x=1,y=2,color='#336699') => ({x,y,color,diff:null});

function setup() {
  const calls = [], storage = new Map([['xs-fi-project','demo']]);
  const sandbox = {
    console, Map, Promise, setTimeout, clearTimeout,
    localStorage: {getItem:k=>storage.get(k)??null, setItem:(k,v)=>storage.set(k,v)},
    document: {createElement(tag) {
      if(tag==='button')return {querySelector:()=>({}),addEventListener(){}};
      assert.equal(tag,'canvas');
      return {getContext:()=>({drawImage(){}}),toDataURL:()=> 'data:image/png;base64,thumb'};
    }},
    XS: {
      loadPixels:async url=>{calls.push(['pixels',url]);return px;},
      api:async (...args)=>{calls.push(['api',...args]);return {files:[],dirs:[]};},
      confirm:async (...args)=>{calls.push(['confirm',...args]);return false;},
      toast(){}, pyStr:JSON.stringify,
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const name of ['plug-colors.js','plug-image.js']) vm.runInContext(fs.readFileSync(path.join(TOOLS,name),'utf8'),sandbox,{filename:name});
  const plugins = Object.fromEntries(sandbox.XS_PLUGINS.map(p=>[p.id,p]));
  const renderers = Object.fromEntries(Object.entries(plugins).map(([id,p])=>[id,p.renderResults]));
  const host = {tab:{snap:{id:'local:source'}}, snapshotPixels:async()=>px, templateSnapshot:async()=> 'device-source', redraw(){},flash(){}};
  for (const plugin of Object.values(plugins)) {
    plugin.render=()=>{}; plugin.renderResults=()=>{}; plugin.host=host;
  }
  return {plugins,host,calls,XS:sandbox.XS,renderers};
}

test('FindImages restores embedded pixels without a device URL and resets saved project claims',async()=>{
  const {plugins:{FindImages:p},calls}=setup();
  await p.loadState({tpls:[{...template(),saved:'old:res/img/one.png'}]}, {pixels:new Map([['local:source',px]])});
  assert.equal(calls.length,0);
  assert.equal(p.saveState().tpls.length,1);
  assert.equal(p.saveState().tpls[0].saved,null);
  assert.match(p.code('xscript'),/先点“保存模板”/);
});

test('missing source templates are retained, reported and blocked without quiet deletion or writes',async()=>{
  const {plugins:{FindImages:p},host,calls}=setup();
  host.snapshotPixels=async()=>{throw Error('gone');};
  await p.loadState({tpls:[template()]});
  assert.equal(p.saveState().tpls.length,1);
  await assert.rejects(p.test(),/来源图片不可用/);
  await assert.rejects(p.saveAll(),/来源图片不可用/);
  assert.equal(calls.length,0);
});

test('an explicit pixels map never falls back to network for a missing embedded source',async()=>{
  const {plugins:{FindImages:p},calls}=setup();
  await p.loadState({tpls:[template()]},{pixels:new Map()});
  assert.equal(p.saveState().tpls.length,1);
  await assert.rejects(p.test(),/来源图片不可用/);
  assert.deepEqual(calls,[]);
});

test('slow older thumbnail restore cannot filter or modify newer templates',async()=>{
  const {plugins:{FindImages:p},host}=setup();
  const old=pending();host.snapshotPixels=id=>id==='old'?old.promise:Promise.resolve(px);
  const a=p.loadState({tpls:[template('old','old.png')]});
  await p.loadState({tpls:[template('new','new.png')]});
  old.reject(Error('gone'));await a;
  assert.deepEqual(plain(p.saveState().tpls),[template('new','new.png')]);
  host.vision=async()=>({hits:[],ms:1});
  await p.test();
});

test('template save checks exact destination and cancellation performs no upload or crop',async()=>{
  const {plugins:{FindImages:p},XS,host,calls}=setup();
  await p.loadState({tpls:[template()]},{pixels:new Map([['local:source',px]])});
  XS.api=async(method,url,body)=>{calls.push([method,url,body]);return {files:[{path:'res/img/one.png'}],dirs:[]};};
  host.templateSnapshot=async()=>assert.fail('cancel must not upload a PNG');
  await p.saveAll();
  assert.equal(calls[0][1],'/projects/demo/files');
  assert.equal(calls.filter(c=>c[0]==='POST').length,0);
  assert.match(calls.find(c=>c[0]==='confirm')[2],/demo\/res\/img\/one.png/);
});

test('template save rejects failed/malformed listing and writes only mapped IDs after explicit overwrite consent',async()=>{
  const {plugins:{FindImages:p},XS,host}=setup();
  await p.loadState({tpls:[template()]},{pixels:new Map([['local:source',px]])});
  XS.api=async()=>{throw Error('listing failed');};
  await assert.rejects(p.saveAll(),/listing failed/);
  XS.api=async()=>({});await assert.rejects(p.saveAll(),/无法检查目标文件/);
  const calls=[];
  XS.confirm=async()=>true;
  XS.api=async(method,url,body)=>{calls.push([method,url,body]);return method==='GET'?{files:[{path:'res/img/one.png'}],dirs:[]}:{project:'demo',path:body.path};};
  host.templateSnapshot=async id=>{assert.equal(id,'local:source');return 'mapped';};
  await p.saveAll();
  assert.equal(calls[1][1],'/tools/snapshots/mapped/crop');
  assert.deepEqual(plain(calls[1][2]),{rect:[1,2,10,11],project:'demo',path:'res/img/one.png'});
  assert.equal(p.saveState().tpls[0].saved,'demo:res/img/one.png');
});

test('save keeps all template destinations even after updating the first saved flag',async()=>{
  const {plugins:{FindImages:p},XS}=setup();
  await p.loadState({tpls:[template(),template('local:source','two.png')]},{pixels:new Map([['local:source',px]])});
  const writes=[];
  XS.api=async(method,url,body)=>{if(method==='GET')return{files:[],dirs:[]};writes.push(body.path);return {project:'demo',path:body.path};};
  await p.saveAll();
  assert.deepEqual(writes,['res/img/one.png','res/img/two.png']);
  assert.ok(p.saveState().tpls.every(t=>t.saved));
});

test('a pruned template cache invalidates only its mapped source and requires a fresh explicit save',async()=>{
  for(const message of ['missing snapshot','missing template snapshot']) {
    const {plugins:{FindImages:p},XS,host}=setup();
    await p.loadState({tpls:[template()]},{pixels:new Map([['local:source',px]])});
    const invalidated=[],calls=[];
    host.invalidateSnapshot=id=>invalidated.push(id);
    XS.api=async(method,url)=>{
      calls.push([method,url]);
      if(method==='GET')return {files:[],dirs:[]};
      throw Error(message);
    };
    await assert.rejects(p.saveAll(),/再次保存并确认重新上传本地资产/);
    assert.deepEqual(invalidated,['local:source']);
    assert.deepEqual(calls,[['GET','/projects/demo/files'],['POST','/tools/snapshots/device-source/crop']]);
    assert.equal(p.saveState().tpls[0].saved,null);
  }
});

test('other template save errors preserve the mapping and original actionable error',async()=>{
  const {plugins:{FindImages:p},XS,host}=setup();
  await p.loadState({tpls:[template()]},{pixels:new Map([['local:source',px]])});
  host.invalidateSnapshot=()=>assert.fail('non-cache errors must not discard the mapping');
  XS.api=async(method)=>{if(method==='GET')return {files:[],dirs:[]};throw Error('project is read only');};
  await assert.rejects(p.saveAll(),/project is read only/);
  assert.equal(p.saveState().tpls[0].saved,null);
});

test('late save confirmation cannot upload or write the replacement configuration',async()=>{
  const {plugins:{FindImages:p},XS,host}=setup(), wait=pending();
  await p.loadState({tpls:[template()]},{pixels:new Map([['local:source',px]])});
  XS.api=async()=>({files:[{path:'res/img/one.png'}],dirs:[]});XS.confirm=()=>wait.promise;
  host.templateSnapshot=async()=>assert.fail('replaced config must not upload');
  const saving=p.saveAll();await Promise.resolve();await Promise.resolve();
  await p.loadState({tpls:[template('next','next.png')]},{pixels:new Map([['next',px]])});
  wait.resolve(true);await saving;
  assert.equal(p.saveState().tpls[0].saved,null);
});

const configs = {
  FindImages:{tpls:[template()],confidence:0.9,all:false},
  FindColors:{slots:[slot()],diff:0.98,all:false},
  CompareColors:{groups:[[slot()]],active:0,diff:0.9,sim:1},
  Ocr:{pattern:'',confidence:0},
};
const output = {hits:[{rect:[1,2,10,11],confidence:1,center_x:5,center_y:6}],points:[[5,6]],ms:1,
                details:[{x:1,y:2,expected:'#336699',ok:true}],match:true,lines:[{rect:[1,2,10,11],text:'test'}]};

test('FindColors reports preview truncation only when searching all matches',async()=>{
  const {plugins:{FindColors:p},host,renderers}=setup();
  const summary={},count={},rows={firstChild:{},appendChild(){}};
  p.q=selector=>selector.includes('summary')?summary:selector.includes('res-count')?count:rows;
  p.renderResults=renderers.FindColors;
  const requested=[];
  host.vision=async request=>{requested.push(request.max_num);return {points:[[5,6]],truncated:true,ms:1};};
  p.loadState({slots:[slot()],all:false});await p.test();
  assert.match(summary.textContent,/找到 1 处/);
  assert.doesNotMatch(summary.textContent,/100/);
  p.loadState({slots:[slot()],all:true});await p.test();
  assert.match(summary.textContent,/仅显示前 100 个/);
  assert.deepEqual(requested,[1,100]);
});

for(const id of Object.keys(configs)) {
  test(`${id}: restoration clears prior results and changed source discards late replies`,async()=>{
    const {plugins,host}=setup(),p=plugins[id];
    await p.loadState(configs[id],{pixels:new Map([['local:source',px]])});
    host.vision=async(_req,tab)=>{assert.equal(tab,host.tab);return output;};
    await p.test();
    assert.ok(JSON.stringify(p.marks()).includes(id==='FindColors'?'rects':id==='CompareColors'?'ok':'rect'));
    await p.loadState(configs[id],{pixels:new Map([['local:source',px]])});
    assert.ok(!JSON.stringify(p.marks()).includes('"ok"'));
    const deferred=pending();host.vision=()=>deferred.promise;
    const running=p.test();host.tab={snap:{id:'replacement'}};deferred.resolve(output);await running;
    const marks=p.marks();
    assert.ok(!JSON.stringify(marks).includes('"ok"'));
    if(id==='FindImages'||id==='Ocr')assert.deepEqual(plain(marks.rects||[]),[]);
    if(id==='FindColors')assert.deepEqual(plain(marks.rects),[]);
  });

  test(`${id}: changed settings and unmount/remount discard late replies`,async()=>{
    const {plugins,host}=setup(),p=plugins[id];
    await p.loadState(configs[id],{pixels:new Map([['local:source',px]])});
    const deferred=pending();host.vision=()=>deferred.promise;
    const running=p.test();p.unmount();p.host=host;deferred.resolve(output);await running;
    assert.ok(!JSON.stringify(p.marks()).includes('"ok"'));
    if(id==='FindImages')assert.ok((p.marks().rects||[]).every(r=>r.state!=='ok'));
    if(id==='Ocr')assert.deepEqual(plain(p.marks().rects||[]),[]);
  });
}

function runPython(cases) {
  const script=String.raw`
import contextlib,io,json,os,sys,tempfile
sys.stdin.reconfigure(encoding='utf-8');sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0,os.path.abspath('android/python-runtime'))
sys.path.insert(0,os.path.abspath('android/python-runtime/tests'))
import cv2,numpy as np
from fake_device import FakeDevice,patch_bridge
from xscript.android import image,system
from xscript.runtime import runner,vision
from ascript.android.screen import FindImages
cases=json.load(sys.stdin);out=[]
with tempfile.TemporaryDirectory() as tmp:
 os.makedirs(os.path.join(tmp,'res/img'));runner._context['project_dir']=tmp
 rng=np.random.default_rng(82);source=rng.integers(0,256,(100,140,3),dtype=np.uint8)
 cv2.imwrite(system.R.img('one.png'),source[15:25,20:30]);cv2.imwrite(system.R.img('two.png'),source[60:70,80:90])
 cv2.imwrite(system.R.img('none.png'),rng.integers(0,256,(10,10,3),dtype=np.uint8))
 source_path=os.path.join(tmp,'source.png');cv2.imwrite(source_path,source)
 fake=FakeDevice(source);undo=patch_bridge(fake)
 try:
  assert isinstance(system.R.img('one.png'),str)
  assert len(system.R.img('one.png','two.png'))==2
  for item in cases:
   fake.capture_calls=0;namespace={}
   with contextlib.redirect_stdout(io.StringIO()):exec(item['code'],namespace)
   if item['kind']=='image':
    expected=[]
    for name in item['names']:
     req={'op':'find_image','image':source_path,'template_path':system.R.img(name),'confidence':.99,'ori':item['ori'],'maxcnt':20 if item['all'] else 1}
     expected.extend(vision.run(req)['hits'])
     if not item['all'] and expected:break
    actual=namespace['res'];assert [h['rect'] for h in actual]==[h['rect'] for h in expected],(actual,expected)
    assert fake.capture_calls==1,fake.capture_calls
    out.append({'kind':'image','matches':len(actual),'captures':fake.capture_calls})
   else:
    assert namespace['res']==1,namespace['res']
    out.append({'kind':'compare','result':namespace['res']})
 finally:undo()
print(json.dumps(out))
`;
  const result=spawnSync(process.env.PYTHON||'python3',['-c',script],{cwd:ROOT,input:JSON.stringify(cases),encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr||result.stdout);
  return JSON.parse(result.stdout);
}

test('generated image code executes against the real Python runtime with UI first/all/template ordering and ori',async()=>{
  const {plugins:{FindImages:p}}=setup(), cases=[];
  for(const style of ['xscript','ascript'])for(const all of [false,true])for(const names of [['none.png','two.png','one.png'],['one.png']]) {
    await p.loadState({tpls:names.map(n=>template('local:source',n)),confidence:0.99,ori:7,all},{pixels:new Map([['local:source',px]])});
    cases.push({code:p.code(style),kind:'image',names,ori:7,all});
  }
  const out=runPython(cases);
  assert.equal(out.length,cases.length);assert.ok(out.every(r=>r.captures===1&&r.matches>0));
});

test('generated comparison code retains empty group indexes in both APIs',()=>{
  const {plugins:{CompareColors:p}}=setup();
  // Source is randomized: a tolerance of #FFFFFF guarantees an in-bounds match regardless of its color.
  p.loadState({groups:[[],[{...slot(),diff:'#FFFFFF'}]],active:1,diff:0.9,sim:1});
  const out=runPython(['xscript','ascript'].map(style=>({kind:'compare',code:p.code(style)})));
  assert.ok(out.every(r=>r.result===1));
});

test('generated code preserves finite imported precision instead of rounding to three decimals',async()=>{
  const {plugins}=setup();
  plugins.FindColors.loadState({slots:[slot()],diff:.5004});
  plugins.CompareColors.loadState({groups:[[slot()]],diff:.5004,sim:.6004});
  await plugins.FindImages.loadState({tpls:[template()],confidence:.5004,scale:true,scaleMin:.5004,scaleMax:1.23456},
    {pixels:new Map([['local:source',px]])});
  plugins.Ocr.loadState({confidence:.5004});
  for(const style of ['xscript','ascript'])for(const p of Object.values(plugins))assert.match(p.code(style),/0\.5004/);
  assert.match(plugins.FindImages.code('xscript'),/1\.23456/);
  assert.match(plugins.CompareColors.code('xscript'),/0\.6004/);
});
