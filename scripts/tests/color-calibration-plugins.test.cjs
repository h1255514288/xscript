/* Calibration adapters and async work must affect the exact colour group the user reviewed. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const plain = value => JSON.parse(JSON.stringify(value));
const pending = () => {let resolve;const promise=new Promise(ok=>{resolve=ok;});return {promise,resolve};};
const slot = (color='#102030',diff=null,x=1,y=2) => ({x,y,color,diff});
const slots = (...values) => Array.from({length:9},(_,index)=>values[index]??null);

class Element {
  constructor() {this.children=[];this.queries=new Map();this.listeners={};this.dataset={};this.style={};this.classList={add(){}};this.firstChild={};}
  set innerHTML(value) {this.html=value;this.children=[];this.queries.clear();}
  get innerHTML() {return this.html||'';}
  querySelector(selector) {if(!this.queries.has(selector))this.queries.set(selector,new Element());return this.queries.get(selector);}
  appendChild(child) {this.children.push(child);return child;}
  addEventListener(name,callback) {this.listeners[name]=callback;}
  setAttribute(name,value) {this[name]=value;}
}

function setup(id='FindColors',config) {
  const calls=[],sandbox={console,Map,Set,Promise,JSON,Number,Array,Object,setTimeout,clearTimeout,
    document:{createElement:()=>new Element()},
    localStorage:{getItem:()=>null,setItem(){}},
    XS:{icon:()=>'',esc:String,copy(){},toast:(...args)=>calls.push(['toast',...args]),prompt:async()=>null,
      rgb:hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)),hex:(...values)=>'#'+values.map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase()},
  };
  sandbox.window=sandbox;vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT,'android/app/src/main/assets/tools/plug-colors.js'),'utf8'),sandbox);
  const plugins=Object.fromEntries(sandbox.XS_PLUGINS.map(plugin=>[plugin.id,plugin]));
  const p=plugins[id],host={tab:{snap:{id:'source'}},ORI:[[2,'default']],redraw(){},flash:(...args)=>calls.push(['flash',...args])};
  host.ui={row:()=>'',options:()=>'',rectRow:()=>({html:'',bind:()=>({show(){}})}),num:(v,min,max,def)=>Number.isFinite(+v)?Math.max(min,Math.min(max,+v)):def,
    code:(_element,build)=>({update(){calls.push(['code',build('xscript')]);}}),run:(_button,task)=>task()};
  host.plugin=p;
  p.loadState(config||(id==='FindColors'?{slots:slots(slot())}:{groups:[slots(slot())],active:0}));
  const panel=new Element();p.mount(panel,host);
  return {p,plugins,host,panel,calls,XS:sandbox.XS};
}

function patch(index=0,color='#aabbcc',diff='#010203') {return {index,color,diff};}
function clickGroup(p,index) {p.q('[data-part="groups"]').children[index].onclick({target:{closest:()=>null}});}

function slotAction(p, index, action) {
  return p.q('[data-part="slots"]').children[index].listeners.click({target:{closest:()=>({dataset:{a:action}})}});
}

for (const id of ['FindColors','CompareColors']) {
  test(`${id} edits a frozen pixel coordinate and preserves its tolerance and other settings`, async()=>{
    const original=slots(slot('#102030','#010203'),null,slot('#405060',null,6,4));
    const {p,host,XS}=setup(id,id==='FindColors'?{slots:original,diff:.8765,ori:7}:{groups:[slots(),original],active:1,diff:.8765,sim:.75});
    const before=plain(p.saveState());
    host.tab.px={width:8,height:6,ctx:{getImageData(x,y,w,h){assert.deepEqual([x,y,w,h],[5,3,1,1]);return {data:[0xAA,0xBB,0xCC,255]};}}};
    XS.prompt=async()=> '5, 3';
    await slotAction(p,0,'edit');
    const expected=plain(before),values=id==='FindColors'?expected.slots:expected.groups[1];
    values[0]={x:5,y:3,color:'#AABBCC',diff:'#010203'};
    assert.deepEqual(plain(p.saveState()),expected);
    assert.match(p.code('xscript'),/5,3,#AABBCC-#010203/);
    assert.match(p.code('ascript'),/5,3,#AABBCC-#010203/);
  });

  test(`${id} refuses invalid, transparent and stale point edits without losing existing points`,async()=>{
    const {p,host,XS,calls}=setup(id);const before=plain(p.saveState());
    host.tab.px={width:8,height:6,ctx:{getImageData:()=>({data:[1,2,3,128]})}};
    for (const value of [null,'1.5,2','-1,2','8,2','1,6','9007199254740992,0','1,2,3','1,2']) {
      XS.prompt=async()=>value;await slotAction(p,0,'edit');assert.deepEqual(plain(p.saveState()),before);
    }
    assert.ok(calls.some(c=>c[0]==='toast'&&/透明/.test(c[1])));
    host.tab.px.ctx.getImageData=()=>({data:[1,2,3,255]});
    let wait=pending();XS.prompt=()=>wait.promise;
    let editing=slotAction(p,0,'edit');p.onTab();wait.resolve('2,3');await editing;
    assert.deepEqual(plain(p.saveState()),before);
    wait=pending();XS.prompt=()=>wait.promise;editing=slotAction(p,0,'edit');
    const changed=plain(before);if(id==='FindColors')changed.slots[0].color='#ABCDEF';else changed.groups[0][0].color='#ABCDEF';
    p.loadState(changed);wait.resolve('2,3');await editing;
    assert.deepEqual(plain(p.saveState()),changed);
  });
}

test('FindColors promotes the chosen sample to the first occupied anchor, preserving sparse slots and offsets',async()=>{
  const original=slots(null,slot('#102030','#010203',1,2),null,slot('#405060',null,6,4));
  const {p}=setup('FindColors',{slots:original,rect:[0,0,8,6],diff:.8765,ori:7,space:12,all:true});
  const before=plain(p.saveState());
  await slotAction(p,3,'anchor');
  const expected=plain(before);[expected.slots[1],expected.slots[3]]=[expected.slots[3],expected.slots[1]];
  assert.deepEqual(plain(p.saveState()),expected);
  const rows=p.q('[data-part="slots"]').children;
  assert.match(rows[1].querySelector('.point-label').textContent,/基准点/);
  assert.match(rows[3].querySelector('.point-label').textContent,/\(-5, -2\)/);
  assert.match(p.code('xscript'),/6,4,#405060\|1,2,#102030-#010203/);
  assert.match(p.code('ascript'),/6,4,#405060\|1,2,#102030-#010203/);
  await slotAction(p,1,'anchor');assert.deepEqual(plain(p.saveState()),expected);
});

for(const id of ['FindColors','CompareColors']) {
  test(`${id} exposes cloned nine-slot calibration state and atomically preserves coordinates/settings`,()=>{
    const original=slots(slot(),null,slot('#445566','#090807',7,8));
    const config=id==='FindColors'?{slots:original,rect:[0,0,30,40],diff:.72,ori:7,space:12,all:true}
      :{groups:[slots(),original,slots(slot('#FFFFFF'))],active:1,diff:.72,sim:.5};
    const {p}=setup(id,config),before=plain(p.saveState()),reading=p.calibrationState();
    assert.equal(reading.group,id==='FindColors'?null:1);assert.equal(reading.slots.length,9);
    reading.slots[0].color='#FFFFFF';assert.equal(p.calibrationState().slots[0].color,'#102030');
    const after=p.applyCalibration(reading.signature,[patch(),patch(2,'#123456',null)]);
    assert.notEqual(after.signature,reading.signature);
    assert.deepEqual(plain(after.slots),slots(slot('#AABBCC','#010203'),null,slot('#123456',null,7,8)));
    const expected=before;
    if(id==='FindColors')expected.slots=plain(after.slots);else expected.groups[1]=plain(after.slots);
    assert.deepEqual(plain(p.saveState()),expected);
    for(const style of ['xscript','ascript'])assert.match(p.code(style),/#AABBCC-#010203/);
  });

  test(`${id} validates the entire patch before mutation, including duplicates, holes and zero tolerance`,()=>{
    const {p}=setup(id),reading=p.calibrationState(),before=plain(p.saveState());
    const invalids=[[],Array(1),[patch(),patch()], [patch(),patch(1)], [patch(),patch(-1)], [patch(),patch(9)],
      [patch(),patch(.5)],[patch(),patch(0,'#XYZXYZ')],[patch(),patch(0,'#FFFFFF',undefined)],
      [patch(0,'#123')],[patch(0,'112233')],[patch(0,'#112233','112233')],[{index:0,color:'#FFFFFF',diff:undefined}],null];
    for(const value of invalids) {
      assert.throws(()=>p.applyCalibration(reading.signature,value));
      assert.deepEqual(plain(p.saveState()),before);
      assert.equal(p.calibrationState().signature,reading.signature);
    }
    p.applyCalibration(reading.signature,[patch(0,'#000000','#000000')]);
    assert.match(p.code('xscript'),/#000000-#000000/);
  });

  test(`${id} single undo restores old colours/null tolerances without accepting repeated or stale undo`,()=>{
    const {p}=setup(id),before=p.calibrationState();
    const applied=p.applyCalibration(before.signature,[patch()]);
    const undo=before.slots.flatMap((s,index)=>s?[{index,color:s.color,diff:s.diff}]:[]);
    assert.throws(()=>p.applyCalibration(before.signature,undo),/已变化/);
    const restored=p.applyCalibration(applied.signature,undo);
    assert.deepEqual(plain(restored.slots),plain(before.slots));
    assert.notEqual(restored.signature,before.signature);
    assert.throws(()=>p.applyCalibration(applied.signature,undo),/已变化/);
    const appliedAgain=p.applyCalibration(restored.signature,[patch()]);
    p.onSlotKey(1,{x:9,y:10,color:'#ABCDEF'});
    assert.throws(()=>p.applyCalibration(appliedAgain.signature,undo),/已变化/);
  });

  test(`${id} lifecycle and identical reload invalidate old review signatures`,()=>{
    const {p,host}=setup(id);
    for(const action of [()=>p.onTab(),()=>p.loadState(p.saveState()),()=>p.changed(),()=>{p.unmount();p.host=host;}]) {
      const reading=p.calibrationState();action();
      assert.throws(()=>p.applyCalibration(reading.signature,[patch()]),/已变化/);
    }
  });

  test(`${id} canceled and stale colour dialogs never write into another image or calibration`,async()=>{
    const {p,XS}=setup(id),reading=p.calibrationState();
    let dialog=pending();XS.prompt=()=>dialog.promise;
    let editing=p.q('[data-part="slots"]').children[0].listeners.click({target:{closest:()=>({dataset:{a:'diff'}})}});
    dialog.resolve(null);await editing;
    assert.equal(p.calibrationState().signature,reading.signature);
    dialog=pending();XS.prompt=()=>dialog.promise;
    editing=p.q('[data-part="slots"]').children[0].listeners.click({target:{closest:()=>({dataset:{a:'diff'}})}});
    p.onTab();dialog.resolve('#FFFFFF');await editing;
    assert.equal(p.calibrationState().slots[0].diff,null);
    dialog=pending();XS.prompt=()=>dialog.promise;
    editing=p.q('[data-part="slots-head"]').querySelector('[data-a="paste"]').onclick();
    const applied=p.applyCalibration(p.calibrationState().signature,[patch()]);
    dialog.resolve('5,6,#FFFFFF-#080808');await editing;
    assert.equal(p.calibrationState().signature,applied.signature);
    assert.equal(p.calibrationState().slots[0].color,'#AABBCC');
    XS.prompt=async()=>'#102030,#18312C';
    await p.q('[data-part="slots"]').children[0].listeners.click({target:{closest:()=>({dataset:{a:'diff'}})}});
    assert.equal(p.calibrationState().slots[0].diff,'#081104');
  });

  test(`${id} applying calibration invalidates pending vision results and fixes their source/settings`,async()=>{
    const {p,host}=setup(id),reply=pending(),source=host.tab,requests=[];
    host.vision=(req,tab)=>{requests.push([plain(req),tab]);return reply.promise;};
    const testing=p.test();
    assert.equal(requests[0][1],source);
    p.applyCalibration(p.calibrationState().signature,[patch()]);
    const before=plain(p.marks());
    reply.resolve({points:[[4,5]],truncated:false,match:true,hits:1,need:1,details:[{x:1,y:2,expected:'#102030',actual:'#102030',ok:true}],ms:1});
    await testing;
    assert.deepEqual(plain(p.marks()),before);
  });

  test(`${id} switching away and back or unmounting discards a late vision response`,async()=>{
    const {p,host}=setup(id);
    for(const mutate of [()=>{p.onTab();p.onTab();},()=>{p.unmount();p.host=host;},()=>p.loadState(p.saveState())]) {
      const reply=pending();host.vision=()=>reply.promise;const testing=p.test();mutate();
      const before=plain(p.marks());
      reply.resolve({points:[[4,5]],match:true,details:[{x:1,y:2,expected:'#102030',actual:'#102030',ok:true}],ms:1});
      await testing;assert.deepEqual(plain(p.marks()),before);
    }
  });
}

test('CompareColors group switches invalidate previews even after returning, preserving empty group indexes',()=>{
  const {p}=setup('CompareColors',{groups:[slots(),slots(slot()),slots(slot('#999999'))],active:1});
  const old=p.calibrationState();clickGroup(p,2);clickGroup(p,1);
  assert.throws(()=>p.applyCalibration(old.signature,[patch()]),/已变化/);
  const state=p.applyCalibration(p.calibrationState().signature,[patch()]);
  assert.equal(state.group,1);assert.deepEqual(plain(p.saveState().groups[0]),slots());
  assert.equal(p.saveState().groups[2][0].color,'#999999');
});

test('CompareColors stops a multi-group vision request chain after calibration changes',async()=>{
  const {p,host}=setup('CompareColors',{groups:[slots(slot()),slots(slot('#AABBCC'))],active:0}),reply=pending();
  let calls=0;host.vision=()=>{calls++;return reply.promise;};const testing=p.test();
  p.applyCalibration(p.calibrationState().signature,[patch()]);
  reply.resolve({match:true,details:[],ms:1});await testing;assert.equal(calls,1);
});

test('CompareColors calibration code preserves leading empty group indexes in both APIs',()=>{
  const cases=[];
  for(const sim of [1,.5]) {
    const {p}=setup('CompareColors',{groups:[slots(),slots(),slots(slot())],active:2,sim});
    p.applyCalibration(p.calibrationState().signature,[patch(0,'#102030','#081104')]);
    for(const style of ['xscript','ascript'])cases.push({code:p.code(style)});
  }
  const script=String.raw`
import contextlib,io,json,os,sys
sys.stdin.reconfigure(encoding='utf-8');sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0,os.path.abspath('android/python-runtime'));sys.path.insert(0,os.path.abspath('android/python-runtime/tests'))
import numpy as np
from fake_device import FakeDevice,patch_bridge
source=np.full((8,9,3),255,dtype=np.uint8);source[2,1]=[0x2c,0x31,0x18]
fake=FakeDevice(source);undo=patch_bridge(fake)
try:
 for case in json.load(sys.stdin):
  ns={};fake.capture_calls=0
  with contextlib.redirect_stdout(io.StringIO()):exec(case['code'],ns)
  assert ns['res']==2,ns['res']
  assert fake.capture_calls==1,fake.capture_calls
finally:undo()
print('ok')
`;
  const result=spawnSync(process.env.PYTHON||'python3',['-c',script],{cwd:ROOT,input:JSON.stringify(cases),encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr||result.stdout);assert.equal(result.stdout.trim(),'ok');
});

test('calibrated code uses actual Python RGB per-channel tolerances including zero and 255 boundaries',()=>{
  const cases=[];
  for(const id of ['FindColors','CompareColors']) {
    const {p}=setup(id);p.applyCalibration(p.calibrationState().signature,[patch(0,'#102030','#081104')]);
    for(const style of ['xscript','ascript'])cases.push({id,style,code:p.code(style)});
  }
  const script=String.raw`
import contextlib,io,json,os,sys
sys.stdin.reconfigure(encoding='utf-8');sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0,os.path.abspath('android/python-runtime'));sys.path.insert(0,os.path.abspath('android/python-runtime/tests'))
import numpy as np
from fake_device import FakeDevice,patch_bridge
from xscript.android import image
source=np.full((8,9,3),255,dtype=np.uint8);source[2,1]=[0x2c,0x31,0x18]
fake=FakeDevice(source);undo=patch_bridge(fake)
try:
 for case in json.load(sys.stdin):
  ns={}
  with contextlib.redirect_stdout(io.StringIO()):exec(case['code'],ns)
  result=ns.get('p',ns.get('ok',ns.get('res')))
  assert bool(result),(case,result)
 assert image.compare_colors('1,2,#102030-#081104',sim=1,image=source)
 assert not image.compare_colors('1,2,#102030-#081103',sim=1,image=source)
 assert not image.compare_colors('1,2,#102030-#000000',sim=0,image=source)
 assert image.compare_colors('0,0,#000000-#FFFFFF',sim=1,image=source)
 assert not image.compare_colors('0,0,#000000-#FFFFFE',sim=1,image=source)
finally:undo()
print('ok')
`;
  const result=spawnSync(process.env.PYTHON||'python3',['-c',script],{cwd:ROOT,input:JSON.stringify(cases),encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr||result.stdout);assert.equal(result.stdout.trim(),'ok');
});
