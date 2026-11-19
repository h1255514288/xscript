/* Frozen layout analysis: local matching must agree with the real Python query engine. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const {EditorNodes:N} = require('../../android/app/src/main/assets/tools/editor-nodes.js');

const rect = {l:0,t:0,r:100,b:100};
const leaf = (path, extra={}) => ({path, rect, children:[], ...extra});
const a = leaf('0/1',{id:'pkg:id/title',type:'android.widget.TextView',text:'登录 A+B',depth:2,clickable:true});
const b = leaf('0/8',{id:'pkg:id/title',type:'android.widget.TextView',text:'登录',depth:2,clickable:false});
const system = leaf('0/9',{package:'com.android.systemui',text:'登录'});
const layout = leaf('0',{type:'FrameLayout',children:[a,b,system]});
const roots = [layout];
const c = (field,value,op='exact') => ({field,value,op,enabled:true});
const paths = result => result.matches.map(n=>n.path);

test('overlapping candidates include enclosing layouts, ordered like screenshot picking',()=>{
  assert.deepEqual(N.hitCandidates(roots,50,50).map(n=>n.path),['0/9','0/8','0/1','0']);
  assert.equal(N.hitCandidates(roots,50,50)[0],N.hitTest(roots,50,50));
  assert.deepEqual(N.hitCandidates(roots,100,50),[],'right edge is excluded');
  assert.deepEqual(N.hitCandidates(roots,50,50,true).map(n=>n.path),['0/8','0/1','0']);
  const tiny=leaf('tiny',{rect:{l:10,t:10,r:20,b:20}});
  assert.equal(N.hitCandidates([...roots,tiny],15,15)[0],tiny);
});

test('family navigation follows actual sibling arrays including sparse paths and multiple roots',()=>{
  assert.deepEqual(N.nodeFamily(roots,a),{parent:layout,child:null,previous:null,next:b,position:1,siblings:3});
  assert.equal(N.nodeFamily(roots,b).next,system);
  assert.equal(N.nodeFamily(roots,b,true).next,null);
  assert.equal(N.nodeFamily(roots,layout).child,a);
  assert.equal(N.nodeFamily([layout,a],layout).next,a);
  assert.deepEqual(N.nodeFamily(roots,leaf('missing')),{parent:null,child:null,previous:null,next:null,position:0,siblings:0});
  assert.equal(N.nodeFamily(roots,system,true).parent,null);
});

test('local criteria preview uses AND, literal contains, short names and runtime missing-field defaults',()=>{
  assert.deepEqual(paths(N.previewCriteria(roots,[c('id','title')])),['0/1','0/8']);
  assert.deepEqual(paths(N.previewCriteria(roots,[c('type','TextView'),c('text','A+B','contains')])),['0/1']);
  assert.deepEqual(paths(N.previewCriteria(roots,[c('text','登录'),c('clickable',false)])),['0/8','0/9']);
  assert.deepEqual(paths(N.previewCriteria(roots,[c('text','登录')],{excludeSystem:true})),['0/8']);
  assert.deepEqual(paths(N.previewCriteria(roots,[c('enabled',true)])),['0','0/1','0/8','0/9']);
  assert.deepEqual(paths(N.previewCriteria(roots,[c('childCount',3)])),['0']);
  assert.deepEqual(paths(N.previewCriteria(roots,[c('depth',0)])),['0','0/9'],'missing depth follows runtime zero default');
  assert.equal(N.previewCriteria(roots,[c('text','changed')]).matches.length,0);
});

test('preview never simulates Python regex, XPath, coordinate actions or relations in JavaScript',()=>{
  for (const [criteria,options] of [[[],{}],[[c('text','(?i)login','regex')],{}],[[c('text','')],{kind:'xpath'}],
    [[c('text','登录')],{kind:'tap'}],[[c('text','登录')],{relation:'parent'}],[[c('depth',NaN)],{}]]) {
    const result=N.previewCriteria(roots,criteria,options);
    assert.equal(result.supported,false);assert.deepEqual(result.matches,[]);assert.ok(result.reason);
  }
});

test('matching counts the full frozen tree beyond rendered row limits without changing it',()=>{
  const large=[leaf('0',{children:Array.from({length:2105},(_,i)=>leaf('0/'+i,{text:'same'}))})];
  const before=JSON.stringify(large);
  assert.equal(N.rows(large).rows.length,2000);
  assert.equal(N.previewCriteria(large,[c('text','same')]).matches.length,2105);
  assert.equal(JSON.stringify(large),before);
});

test('supported local filters agree with xscript.android.tree.match_node on actual fixtures',()=>{
  const cases=[[c('id','title')],[c('type','TextView')],[c('text','登录','contains')],[c('text','A+B','contains')],
    [c('clickable',false)],[c('enabled',true)],[c('visible',false)],[c('depth',0)],[c('childCount',3)],
    [c('id','title'),c('clickable',true)],[c('hint','')],[c('text','登录')]];
  const nodes=[layout,a,b,system];
  const py=`import json,sys
from xscript.android.tree import match_node
nodes,cases=json.loads(sys.argv[1])
print(json.dumps([[n['path'] for n in nodes if match_node(n,[(c['field'],c['op'],c['value']) for c in case])] for case in cases]))`;
  const result=spawnSync(process.env.PYTHON||'python3',['-c',py,JSON.stringify([nodes,cases])],{
    encoding:'utf8',env:{...process.env,PYTHONPATH:path.resolve(__dirname,'../../android/python-runtime')}});
  assert.equal(result.status,0,result.stderr||result.error?.message);
  assert.deepEqual(cases.map(criteria=>paths(N.previewCriteria(roots,criteria))),JSON.parse(result.stdout));
});
