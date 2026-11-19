/* Draft identities and bounded text must survive reloads without crossing device or file boundaries. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Drafts = require('../../android/app/src/main/assets/tools/editor-drafts.js');

const scope = (origin='http://127.0.0.1:19860', device='device-01', app='com.xscript.app') => JSON.stringify([origin,device,app]);
function draft(patch={}) {
  const value={version:1,scope:scope(),project:'演示_工程2',path:'lib/中文.py',writer:'page-01',
    content:'print("草稿😀")\r\n',base:'print("saved")\n',updatedAt:1790000000000,reason:'editing',...patch};
  if (!Object.hasOwn(patch,'id')) value.id=Drafts.key(value.scope,value.project,value.path,value.writer);
  return value;
}

test('exports the same small API in CommonJS and a browser global without accessing storage',()=>{
  assert.equal(globalThis.EditorDrafts,Drafts);
  assert.deepEqual(Object.keys(Drafts).sort(),['LIMITS','key','openStore','validate']);
  assert.deepEqual(Drafts.LIMITS,{MAX_RECORDS:100,MAX_BYTES:16777216,MAX_TEXT_BYTES:1048576});
  assert.ok(Object.isFrozen(Drafts)); assert.ok(Object.isFrozen(Drafts.LIMITS));
  const sandbox={URL,TextEncoder}; sandbox.window=sandbox;
  Object.defineProperty(sandbox,'indexedDB',{get(){throw Error('storage must stay lazy');}});
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../android/app/src/main/assets/tools/editor-drafts.js'),'utf8'),sandbox);
  assert.deepEqual(Object.keys(sandbox.EditorDrafts).sort(),Object.keys(Drafts).sort());
  assert.equal(sandbox.EditorDrafts.key(scope(),'demo','a.py','page'),Drafts.key(scope(),'demo','a.py','page'));
});

test('validate snapshots frozen records, preserves exact text and accepts restoration protection records',()=>{
  for(const reason of ['editing','before-restore']) {
    const input=Object.freeze(draft({content:'第一行\r\n第二行\r\0 e\u0301 é 😀 \\ "\n\ud800',reason}));
    const output=Drafts.validate(input);
    assert.deepEqual(output,input); assert.notEqual(output,input);
    output.content='changed'; assert.notEqual(output.content,input.content);
  }
  const protection=draft({content:'saved\r\n',base:'saved\r\n',reason:'before-restore'});
  assert.deepEqual(Drafts.validate(protection),protection,'content===base is a valid protection snapshot');
  assert.equal(Drafts.validate(draft({content:'',base:''})).content,'','empty files are meaningful drafts');
  const ordinary=Object.assign(Object.create(null),draft());
  assert.deepEqual(Drafts.validate(ordinary),{...ordinary});
});

test('identity includes origin, device, application, project, exact path and writer',()=>{
  const values=[
    draft(),draft({scope:scope('http://127.0.0.1:19861')}),draft({scope:scope(undefined,'device-02')}),
    draft({scope:scope(undefined,undefined,'com.example.pack')}),draft({project:'另一个'}),
    draft({path:'Lib/中文.py'}),draft({path:'lib/中́文.py'}),draft({writer:'page-02'}),
  ];
  assert.equal(new Set(values.map(value=>value.id)).size,values.length);
  const key=Drafts.key(scope(),'demo','a:b,"c.py','writer:"one');
  assert.deepEqual(JSON.parse(key),[scope(),'demo','a:b,"c.py','writer:"one']);
  assert.notEqual(Drafts.key(scope(),'demo','é.py','page'),Drafts.key(scope(),'demo','e\u0301.py','page'),'do not merge distinct Unicode names');
});

const invalidScopes=[undefined,null,{},[],0,'','  ', 'invalid', 'null','{}',JSON.stringify(['http://localhost','device']),
  JSON.stringify(['http://localhost','device','app','extra']), '["http://localhost", "device", "app"]',
  ...['file:///tmp','ftp://localhost','http://localhost/','HTTP://LOCALHOST','http://localhost:80','http://user:secret@localhost',
    'http://localhost/path','http://localhost?token=secret','http://localhost#part'].map(origin=>scope(origin)),
  scope(undefined,''),scope(undefined,' device'),scope(undefined,'device\nline'),scope(undefined,undefined,''),
  scope(undefined,undefined,'app\0id'),JSON.stringify([12,'device','app'])];
for(const [index,value] of invalidScopes.entries()) {
  test(`rejects unsafe, incomplete or noncanonical device scope ${index+1}`,()=>{
    assert.throws(()=>Drafts.key(value,'demo','file.py','page'),/草稿/);
  });
}

test('accepts canonical HTTP/HTTPS and IPv6 origins',()=>{
  for(const origin of ['http://localhost','https://localhost','http://[::1]:19860','https://192.168.1.12:9860']) {
    const value=draft({scope:scope(origin)});
    assert.equal(Drafts.validate(value).scope,value.scope);
  }
});

for(const value of [undefined,null,12,'','9start','has space','../other','a:b','a-b','.hidden','demo\0']) {
  test(`rejects invalid project ${String(value)}`,()=>{
    assert.throws(()=>Drafts.key(scope(),value,'file.py','page'),/工程/);
  });
}
for(const value of [undefined,null,12,'','/file.py','../file.py','a/../file.py','./file.py','a/./file.py','a//file.py',
  'a\\b.py','file.py/','a/.hidden','a/__pycache__/file.py','a\0b.py',' file.py','file.py ']) {
  test(`rejects invalid or ambiguous path ${String(value)}`,()=>{
    assert.throws(()=>Drafts.key(scope(),'demo',value,'page'),/路径/);
  });
}
test('writer identity is required and cannot contain hidden control characters',()=>{
  for(const writer of [undefined,null,0,'',' page','page ','page\n2','page\0id']) {
    assert.throws(()=>Drafts.key(scope(),'demo','file.py',writer),/页面/);
  }
});

test('rejects malformed records and every missing field without invoking accessors',()=>{
  for(const value of [undefined,null,0,'record',[],new Date(),Object.assign(Object.create({}),draft())]) {
    assert.throws(()=>Drafts.validate(value),/JSON/);
  }
  for(const field of Object.keys(draft())) {
    const missing=draft();delete missing[field];assert.throws(()=>Drafts.validate(missing),/字段/);
  }
  for(const field of ['cookie','token','credentials','toJSON']) {
    assert.throws(()=>Drafts.validate({...draft(),[field]:'not allowed'}),/字段/);
  }
  const symbol=draft();symbol[Symbol('extra')]=1;assert.throws(()=>Drafts.validate(symbol),/字段/);
  const hidden=draft();Object.defineProperty(hidden,'writer',{value:hidden.writer,enumerable:false});assert.throws(()=>Drafts.validate(hidden),/JSON/);
  let reads=0;const accessor=draft();Object.defineProperty(accessor,'content',{enumerable:true,get(){reads++;throw Error('must not run');}});
  assert.throws(()=>Drafts.validate(accessor),/JSON/);assert.equal(reads,0);
  const inherited=draft();delete inherited.content;Object.setPrototypeOf(inherited,{content:'unsafe'});
  assert.throws(()=>Drafts.validate(inherited),/JSON/);
});

test('rejects inconsistent ids, schema versions, timestamps, reasons and nontext data',()=>{
  for(const id of [undefined,null,'', 'not JSON',JSON.stringify([scope(),'demo','x.py','page']),draft().id+' ']) {
    assert.throws(()=>Drafts.validate(draft({id})),/ID/);
  }
  for(const version of [undefined,null,0,2,'1'])assert.throws(()=>Drafts.validate(draft({version})),/版本/);
  for(const updatedAt of [undefined,null,0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'1790000000000']) {
    assert.throws(()=>Drafts.validate(draft({updatedAt})),/时间戳/);
  }
  for(const reason of [undefined,null,'saved','restore','EDITING'])assert.throws(()=>Drafts.validate(draft({reason})),/来源/);
  for(const field of ['content','base'])for(const value of [undefined,null,0,{},[],new String('text')]) {
    assert.throws(()=>Drafts.validate(draft({[field]:value})),/文本/);
  }
  assert.equal(Drafts.validate(draft({updatedAt:1})).updatedAt,1);
  assert.equal(Drafts.validate(draft({updatedAt:Number.MAX_SAFE_INTEGER})).updatedAt,Number.MAX_SAFE_INTEGER);
});

test('bounds base plus content by UTF-8 bytes, allowing exactly 1 MiB',()=>{
  const max=Drafts.LIMITS.MAX_TEXT_BYTES;
  const ascii=draft({content:'a'.repeat(max/2),base:'b'.repeat(max/2)});
  assert.equal(Drafts.validate(ascii).content.length,max/2);
  assert.throws(()=>Drafts.validate({...ascii,base:ascii.base+'x'}),/1 MiB/);
  const emoji=draft({content:'😀'.repeat(max/4),base:''});
  assert.equal(Drafts.validate(emoji).content,emoji.content);
  assert.throws(()=>Drafts.validate({...emoji,base:'x'}),/1 MiB/);
  const chinese=draft({content:'中'.repeat(Math.floor(max/3)),base:'x'.repeat(max%3)});
  assert.equal(Drafts.validate(chinese).base,chinese.base);
  assert.throws(()=>Drafts.validate({...chinese,base:chinese.base+'x'}),/1 MiB/);
});

test('JSON overhead and escaped metadata count toward the record storage budget',()=>{
  const writer='"'.repeat(Drafts.LIMITS.MAX_BYTES/4);
  const value=draft({writer,content:'',base:''});
  assert.throws(()=>Drafts.validate(value),/16 MiB/);
});

test('storage is optional and unavailable or denied open calls reject in Chinese without a fallback',async()=>{
  for(const indexedDB of [undefined,null,{}, {open(){throw Object.assign(Error('denied'),{name:'SecurityError'});}}]) {
    await assert.rejects(Drafts.openStore({indexedDB}),/草稿库不可用/);
  }
  await assert.rejects(Drafts.openStore({indexedDB:{open(){throw Object.assign(Error('future'),{name:'VersionError'});}}}),/较新版本/);
  let calls=0;
  await assert.rejects(Drafts.openStore({name:'',indexedDB:{open(){calls++;}}}),/草稿库/);
  assert.equal(calls,0);
});

test('blocked database open rejects, then closes a late successful connection',async()=>{
  const request={},factory={open(){return request;}};
  const promise=Drafts.openStore({indexedDB:factory,name:'blocked-test'});
  request.onblocked();await assert.rejects(promise,/其他页面/);
  let closed=0;request.result={close(){closed++;}};request.onsuccess();assert.equal(closed,1);
});

test('database future-version and quota errors keep actionable Chinese messages',async()=>{
  for(const [name,message] of [['VersionError',/较新版本/],['QuotaExceededError',/空间不足/],['UnknownError',/存储权限/]]) {
    const request={},promise=Drafts.openStore({indexedDB:{open(){return request;}}});
    request.error={name};request.onerror();await assert.rejects(promise,message);
  }
});
