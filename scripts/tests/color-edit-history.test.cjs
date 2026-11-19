/* Colour edits can be recovered without restoring unrelated settings or stale results. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ROOT=path.resolve(__dirname,'../..'),plain=value=>JSON.parse(JSON.stringify(value));
const point=(x=1,color='#102030',diff=null)=>({x,y:2,color,diff});
const slots=(...values)=>Array.from({length:9},(_,i)=>values[i]??null);
class Element {
  constructor(){this.children=[];this.queries=new Map();this.listeners={};this.dataset={};this.style={};this.classList={add(){}};this.firstChild={};}
  set innerHTML(value){this.html=value;this.children=[];this.queries.clear();}
  get innerHTML(){return this.html||'';}
  querySelector(selector){if(!this.queries.has(selector))this.queries.set(selector,new Element());return this.queries.get(selector);}
  appendChild(child){this.children.push(child);return child;}
  addEventListener(name,callback){this.listeners[name]=callback;}
  setAttribute(name,value){this[name]=value;}
}
function setup(id='FindColors',config,mounted=true){
  const sandbox={console,Map,Set,Promise,JSON,Number,Array,Object,setTimeout,clearTimeout,document:{createElement:()=>new Element()},
    XS:{icon:()=>'',esc:String,copy(){},toast(){},prompt:async()=>null,rgb:hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)),hex:(...v)=>'#'+v.map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()}};
  sandbox.window=sandbox;vm.createContext(sandbox);vm.runInContext(fs.readFileSync(path.join(ROOT,'android/app/src/main/assets/tools/plug-colors.js'),'utf8'),sandbox);
  const p=sandbox.XS_PLUGINS.find(p=>p.id===id),host={tab:{snap:{id:'frozen'}},ORI:[[2,'default']],redraw(){},flash(){}};
  host.ui={row:()=>'',options:()=>'',rectRow:()=>({html:'',bind:()=>({show(){}})}),num:(v,min,max,def)=>Number.isFinite(+v)?Math.max(min,Math.min(max,+v)):def,
    code:()=>({update(){}}),run:(_button,task)=>task()};
  p.loadState(config||(id==='FindColors'?{slots:slots(point())}:{groups:[slots(point())],active:0}));
  const panel=new Element();
  if(mounted)p.mount(panel,host);else p.host=host;
  return {p,host,panel,XS:sandbox.XS};
}
const action=(p,i,a)=>p.q('[data-part="slots"]').children[i].listeners.click({target:{closest:()=>({dataset:{a}})}});
const button=(p,a)=>p.q('[data-a="'+a+'"]');
const group=(p,i,remove=false)=>p.q('[data-part="groups"]').children[i].onclick({target:{closest:()=>remove?{}:null}});

for(const id of ['FindColors','CompareColors']){
  test(id+' restores headless code-generation state when a host exists before DOM mounting',()=>{
    const {p}=setup(id,undefined,false);
    const values=slots(point(9,'#ABCDEF','#000000'));
    const config=id==='FindColors'?{slots:values,diff:.73}:{groups:[values],active:0,diff:.73};
    assert.doesNotThrow(()=>p.loadState(config));
    assert.deepEqual(plain(p.calibrationState().slots),values);
    assert.match(p.code('xscript'),/9,2,#ABCDEF-#000000/);
    assert.match(p.code('ascript'),/9,2,#ABCDEF-#000000/);
  });
  test(id+' undoes and redoes overwrite/delete/clear while preserving search settings',async()=>{
    const {p,panel}=setup(id),before=plain(p.saveState());
    assert.equal(button(p,'undo-edit').disabled,true);assert.equal(button(p,'redo-edit').disabled,true);
    p.onSlotKey(1,point(7,'#ABCDEF','#010203'));
    const edited=plain(p.saveState());
    assert.equal(button(p,'undo-edit').disabled,false);assert.equal(button(p,'redo-edit').disabled,true);
    p.undoEdit();assert.deepEqual(plain(p.saveState()),before);
    p.redoEdit();assert.deepEqual(plain(p.saveState()),edited);
    await action(p,0,'del');assert.equal(p.calibrationState().slots[0],null);
    p.undoEdit();assert.deepEqual(plain(p.saveState()),edited);
    p.q('[data-part="slots-head"]').querySelector('[data-a="reset"]').onclick();
    p.undoEdit();assert.deepEqual(plain(p.saveState()),edited);
    const field=panel.querySelector(id==='FindColors'?'#fc-diff':'#cc-diff');field.value='.71';field.oninput();
    p.undoEdit();assert.deepEqual(plain(p.calibrationState().slots),before.slots||before.groups[0]);
    assert.equal(p.saveState().diff,.71,'undo does not restore an old similarity value');
    assert.match(p.code('xscript'),/0.71/);assert.match(p.code('ascript'),/0.71/);
  });
  test(id+' preserves empty slots and tolerances through pasted edits and truncates redo on a new edit',async()=>{
    const {p,XS}=setup(id),before=plain(p.saveState());
    XS.prompt=async()=> '5,2,#112233-#000000|7,2,#FFFFFF';
    await p.q('[data-part="slots-head"]').querySelector('[data-a="paste"]').onclick();
    const pasted=plain(p.saveState());
    p.undoEdit();assert.deepEqual(plain(p.saveState()),before);
    p.redoEdit();assert.deepEqual(plain(p.saveState()),pasted);
    p.undoEdit();p.onSlotKey(4,point(9,'#445566'));
    assert.equal(button(p,'redo-edit').disabled,true);p.redoEdit();
    assert.equal(p.calibrationState().slots[3].color,'#445566');assert.equal(p.calibrationState().slots[1],null);
    assert.equal(JSON.stringify(p.saveState()).includes('history'),false,'history is not exported in assets');
  });
  test(id+' retains at most twenty edits and clears history for tab/reload/plugin lifecycle',()=>{
    const {p,host}=setup(id);
    for(let i=1;i<=25;i++)p.onSlotKey(1,point(i,'#112233'));
    for(let i=0;i<30;i++)p.undoEdit();
    assert.equal(p.calibrationState().slots[0].x,5);assert.equal(button(p,'undo-edit').disabled,true);
    let x=31;
    for(const reset of [()=>p.onTab(),()=>p.loadState(p.saveState()),()=>{p.unmount();p.mount(new Element(),host);}]){
      p.onSlotKey(1,point(x,'#334455'));assert.equal(button(p,'undo-edit').disabled,false);
      reset();p.undoEdit();assert.equal(p.calibrationState().slots[0].x,x++);assert.equal(button(p,'redo-edit').disabled,true);
    }
  });
  test(id+' undo invalidates pending recognition and calibration signatures',async()=>{
    const {p,host}=setup(id);p.onSlotKey(1,point(5,'#445566'));
    let finish;host.vision=()=>new Promise(resolve=>finish=resolve);
    const testing=p.test(),review=p.calibrationState();p.undoEdit();
    assert.throws(()=>p.applyCalibration(review.signature,[{index:0,color:'#FFFFFF',diff:null}]),/已变化/);
    finish({points:[[4,5]],match:true,hits:1,need:1,details:[{x:5,y:2,expected:'#445566',actual:'#445566',ok:true}],ms:1});await testing;
    assert.equal(p.q('[data-part="res"]').children.length,0,'late result does not return');
    assert.equal(p.calibrationState().slots[0].color,'#102030');
  });
  test(id+' identical state after undo never revives an old colour prompt or calibration review',async()=>{
    const {p,XS}=setup(id),before=plain(p.saveState()),review=p.calibrationState();
    let finish;XS.prompt=()=>new Promise(resolve=>finish=resolve);
    const editing=action(p,0,'diff');p.onSlotKey(1,point(7,'#ABCDEF'));p.undoEdit();
    assert.deepEqual(plain(p.saveState()),before);
    assert.notEqual(p.calibrationState().signature,review.signature);
    finish('#FFFFFF');await editing;assert.deepEqual(plain(p.saveState()),before);
    assert.throws(()=>p.applyCalibration(review.signature,[{index:0,color:'#FFFFFF',diff:null}]),/已变化/);
  });
}
test('FindColors can undo anchor promotion without changing the current search region',async()=>{
  const {p}=setup('FindColors',{slots:slots(null,point(1,'#112233','#010203'),null,point(7,'#445566')),rect:[0,0,20,20]});
  const before=plain(p.calibrationState().slots);await action(p,3,'anchor');
  p.onRect([2,2,18,18]);p.undoEdit();assert.deepEqual(plain(p.calibrationState().slots),before);
  assert.deepEqual(plain(p.saveState().rect),[2,2,18,18]);
});
test('CompareColors undo restores deleted groups and returns to the edited group',()=>{
  const original={groups:[slots(point(1,'#112233','#010203')),slots(null,point(7,'#445566','#000000'))],active:1,diff:.8,sim:.75};
  const {p}=setup('CompareColors',original);group(p,1,true);assert.equal(p.saveState().groups.length,1);
  p.undoEdit();assert.deepEqual(plain(p.saveState()),original);
  p.redoEdit();assert.equal(p.saveState().groups.length,1);
  p.undoEdit();group(p,0);p.onSlotKey(1,point(9));p.undoEdit();
  assert.equal(p.saveState().active,0);assert.equal(p.saveState().groups[1][1].diff,'#000000');
  p.q('[data-part="groups"]').children.at(-1).onclick();assert.equal(p.saveState().groups.length,3);
  p.undoEdit();assert.equal(p.saveState().groups.length,2);
});
