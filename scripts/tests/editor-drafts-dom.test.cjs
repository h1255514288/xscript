/* Browser IndexedDB + source Web IDE + mock device. These tests never use real device projects. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const cdp=require('./cdp.cjs'),CHROME=cdp.find();
function mockDevice(){
 const child=spawn(process.env.PYTHON||'python3',['-u','-c','import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'],{cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
 const port=new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error(err||'mock timeout')),5000);child.stderr.on('data',b=>err+=b);child.once('exit',code=>{clearTimeout(timer);reject(Error('mock exit '+code+err));});child.stdout.on('data',b=>{out+=b;if(out.includes('\n')){clearTimeout(timer);resolve(+out.trim());}});});return {child,port};
}
test('Web IDE local drafts survive refresh and restore without device writes',{skip:!CHROME,timeout:120000+cdp.LAUNCH_BUDGET_MS},async t=>{
 const mock=mockDevice();let b;
 try{
  const base='http://127.0.0.1:'+await mock.port;
  const api=async(method,url,body)=>{const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.ok,true,JSON.stringify(d));return d;};
  await api('POST','/projects/drafts',{});await api('PUT','/projects/drafts/files',{files:[{path:'__init__.py',content:'A = 1\n'},{path:'other.py',content:'B = 2\n'}]});
  await api('POST','/projects/second',{});
  b=await cdp.launch(CHROME);
  const click=s=>b.eval(s=>{const e=document.querySelector(s);if(!e)throw Error('missing '+s);e.focus();e.click();},s);
  const text=()=>b.eval(()=>document.getElementById('editor').value);
  const type=content=>b.eval(content=>{const e=document.getElementById('editor');e.value=content;e.dispatchEvent(new Event('input'));},content);
  const ready=()=>b.waitFor(()=>!document.getElementById('editor').disabled&&!/等待设备身份/.test(document.getElementById('draft-status').textContent));
  const setup=async()=>{
   await ready();await b.eval(()=>{window.__scope=JSON.stringify([location.origin,'mock0000device01','com.xscript.app.mock']);window.__calls=[];const original=fetch;window.fetch=(url,opts={})=>{__calls.push({url:String(url),method:opts.method||'GET'});return original(url,opts);};});
  };
  const records=()=>b.eval(async()=> (await EditorDrafts.openStore()).list(__scope,'drafts'));
  const backed=()=>b.waitFor(()=>/本机已备份/.test(document.getElementById('draft-status').textContent));
  const open=async()=>{await click('#drafts');await b.waitFor(()=>!document.querySelector('.drafts-backdrop').hidden&&!document.querySelector('.drafts-panel [data-a="close"]').disabled);};
  const close=()=>click('.drafts-panel [data-a="close"]');
  const dialog=async(ok=true)=>{await b.waitFor(()=>!!document.querySelector('.xs-dialog-backdrop'));await click('.xs-dialog [data-a="'+(ok?'ok':'cancel')+'"]');await b.waitFor(()=>!document.querySelector('.xs-dialog-backdrop')&&!document.querySelector('.drafts-panel [data-a="close"]').disabled);};
  const preview=async content=>{await b.eval(async content=>{const db=await EditorDrafts.openStore();try{const cards=Array.from(document.querySelectorAll('.drafts-card'));let target;for(const c of cards){if((await db.get(c.dataset.id))?.content===content){target=c;break;}}if(!target)throw Error('no record '+content);target.querySelector('button').click();}finally{db.close();}},content);await b.waitFor(()=>!document.querySelector('.drafts-panel [data-a="close"]').disabled);};
  const reload=async project=>{await b.eval(()=>XS._leaving=true);await b.goto(base+'/tools/ui/editor.html?project='+(project||'drafts'));await setup();};
  await b.goto(base+'/tools/ui/editor.html?project=drafts');await setup();
  await t.test('typing backs up locally, refresh offers recovery and cancel does not replace current text',async()=>{
   await type('A = 5\n');await backed();assert.equal((await records()).length,1);assert.equal((await api('GET','/projects/drafts/file?path=__init__.py')).content,'A = 1\n');
   await reload();assert.equal(await text(),'A = 1\n');await open();await preview('A = 5\n');
   assert.match(await b.eval(()=>document.querySelector('[data-part="comparison"]').textContent),/基线一致/);
   await click('[data-a="restore"]');await dialog(false);assert.equal(await text(),'A = 1\n');
   await click('[data-a="restore"]');await dialog();assert.equal(await text(),'A = 5\n');
   assert.equal(await b.eval(()=>document.getElementById('save').disabled),false);
   assert.equal((await records()).some(r=>r.reason==='before-restore'&&r.content==='A = 1\n'),true);
   assert.equal(await b.eval(()=>__calls.some(c=>c.method==='PUT'||c.url.endsWith('/run'))),false);await close();
  });
  await t.test('cached baseline conflicts restore as dirty and preserve the current buffer',async()=>{
   await api('PUT','/projects/drafts/files',{path:'__init__.py',content:'A = 8\n'});
   await open();await preview('A = 5\n');assert.match(await b.eval(()=>document.querySelector('[data-part="comparison"]').textContent),/冲突/);
   await click('[data-a="restore"]');await dialog();assert.equal(await text(),'A = 5\n');assert.equal(await b.eval(()=>document.getElementById('save').disabled),false);
   assert.equal((await api('GET','/projects/drafts/file?path=__init__.py')).content,'A = 8\n');await close();
  });
  await t.test('device changes during confirmation reject stale restore; failed protection keeps editor intact',async()=>{
   await open();await preview('A = 1\n');await click('[data-a="restore"]');await b.waitFor(()=>!!document.querySelector('.xs-dialog-backdrop'));
   await api('PUT','/projects/drafts/files',{path:'__init__.py',content:'A = 9\n'});await dialog();
   assert.match(await b.eval(()=>document.querySelector('[data-part="error"]').textContent),/变化/);assert.equal(await text(),'A = 5\n');
   await preview('A = 1\n');
   // The already-open store stays usable. Abort only the next protection transaction, after its native writes are queued.
   await b.eval(()=>{const original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,...args){if(this.name==='drafts'&&value.reason==='before-restore'){const tx=this.transaction;queueMicrotask(()=>tx.abort());}return original.call(this,value,...args);};window.__restorePut=()=>IDBObjectStore.prototype.put=original;});
   await click('[data-a="restore"]');await dialog();assert.equal(await text(),'A = 5\n');assert.equal(await b.eval(()=>document.querySelector('[data-part="error"]').hidden),false);
   await b.eval(()=>__restorePut());await close();
  });
  await t.test('saving during further typing preserves the newer draft; failed save retains backup',async()=>{
   await b.eval(()=>{const original=fetch;window.fetch=(url,opts={})=>String(url)==='/projects/drafts/files'&&opts.method==='PUT'?new Promise(resolve=>{window.__finishSave=()=>original(url,opts).then(resolve);}):original(url,opts);window.__restoreFetch=()=>window.fetch=original;});
   await type('A = 10\n');await click('#save');await b.waitFor(()=>typeof __finishSave==='function');await type('A = 11\n');await b.eval(()=>__finishSave());await b.waitFor(()=>!document.getElementById('new-file').disabled);await backed();
   assert.equal((await records()).some(r=>r.content==='A = 11\n'),true);assert.equal((await api('GET','/projects/drafts/file?path=__init__.py')).content,'A = 10\n');
   await b.eval(()=>{__restoreFetch();const original=fetch;window.fetch=(url,opts={})=>String(url)==='/projects/drafts/files'&&opts.method==='PUT'?Promise.resolve(new Response(JSON.stringify({error:'injected save failure'}),{status:500})):original(url,opts);window.__restoreFailure=()=>window.fetch=original;});
   await click('#save');await b.waitFor(()=>!document.getElementById('new-file').disabled);assert.equal((await records()).some(r=>r.content==='A = 11\n'),true);await b.eval(()=>__restoreFailure());
  });
  await t.test('two pages keep separate writers; project scope stays isolated and discarded pending edits do not return',async()=>{
   const before=(await records()).length;await reload();await type('A = 12\n');await backed();assert.equal((await records()).length>before,true);
   await type('not to keep');await b.eval(()=>window.confirm=()=>true);await click('#tabs .tab-close');await b.waitFor(()=>document.getElementById('editor').disabled);
   await b.eval(()=>new Promise(r=>setTimeout(r,900)));assert.equal((await records()).some(r=>r.content==='not to keep'),false);
   await reload('second');await open();assert.equal(await b.eval(()=>document.querySelectorAll('.drafts-card').length),0);await close();await reload();
  });
  await t.test('missing files remain exportable; modal keyboard cannot save/run and layouts fit narrow screens',async()=>{
   await b.eval(async()=>{const s=await EditorDrafts.openStore();await s.put({version:1,id:EditorDrafts.key(__scope,'drafts','gone.py','fixture'),scope:__scope,project:'drafts',path:'gone.py',writer:'fixture',content:'GONE = 1\n',base:'',updatedAt:Date.now(),reason:'editing'});});
   await open();await preview('GONE = 1\n');assert.equal(await b.eval(()=>document.querySelector('[data-a="restore"]').disabled),true);assert.match(await b.eval(()=>document.querySelector('[data-part="comparison"]').textContent),/无法读取/);
   await preview('A = 5\n');await b.eval(()=>{__calls=[];window.__savePrevented=false;window.addEventListener('keydown',e=>{if(e.ctrlKey&&e.key==='s')__savePrevented=e.defaultPrevented;});});
   for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{type,key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});
   await b.key('F6','F6',117);assert.equal(await b.eval(()=>__savePrevented),true);assert.equal(await b.eval(()=>__calls.some(c=>c.method==='POST'||c.method==='PUT')),false);
   for(const [name,width,height]of [['light',1440,960],['dark',1280,900],['narrow',390,844]]){
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});await b.eval(d=>{localStorage.setItem('xs-theme',d?'dark':'light');XS.theme.apply();document.querySelector('.drafts-panel').scrollTop=0;},name==='dark');
    assert.equal(await b.eval(()=>document.documentElement.scrollWidth<=innerWidth+1),true,name+' page overflow');assert.equal(await b.eval(()=>{const p=document.querySelector('.drafts-panel');return p.scrollWidth<=p.clientWidth+1;}),true,name+' modal overflow');
    assert.equal(await b.eval(()=>{const e=document.querySelector('.drafts-panel [data-a="close"]'),r=e.getBoundingClientRect();return r.top>=0&&r.right<=innerWidth&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}),true,name+' close usable');
    if(process.env.XS_DRAFT_SHOT){const shot=await b.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.XS_DRAFT_SHOT.replace(/\.png$/,'-'+name+'.png'),Buffer.from(shot.data,'base64'));}
   }
   await b.eval(()=>document.querySelector('.drafts-panel [data-a="close"]').focus());await b.key('Escape','Escape',27);assert.equal(await b.eval(()=>document.querySelector('.drafts-backdrop').hidden),true);await b.cmd('Emulation.clearDeviceMetricsOverride',{});
  });
  await t.test('device identity changes pause drafts even when the log request fails',async()=>{
   for(const identity of [{device_id:'different-device',app_id:'com.xscript.app.mock'},{app_id:'com.xscript.app.mock'}]){
    await reload();await type('BEFORE_IDENTITY_CHANGE = 1\n');await backed();
    const before=await records();
    await b.eval(identity=>{
     const original=fetch;window.__identitySeen=false;window.__logsFailed=false;
     window.fetch=(url,opts={})=>{
      if(String(url)==='/status')return new Promise(resolve=>setTimeout(()=>{window.__identitySeen=true;resolve(new Response(JSON.stringify(identity),{status:200}));},75));
      if(String(url).startsWith('/logs?')){window.__logsFailed=true;return Promise.resolve(new Response(JSON.stringify({error:'injected log failure'}),{status:500}));}
      return original(url,opts);
     };
     document.dispatchEvent(new Event('visibilitychange'));
    },identity);
    await b.waitFor(()=>window.__identitySeen&&window.__logsFailed);
    await b.waitFor(()=>/身份.*暂停/.test(document.getElementById('draft-status').textContent));
    await type('AFTER_IDENTITY_CHANGE = 2\n');
    await b.eval(()=>new Promise(resolve=>setTimeout(resolve,900)));
    assert.deepEqual(await records(),before,'new text cannot be backed up under the previous device identity');
    assert.equal(await text(),'AFTER_IDENTITY_CHANGE = 2\n','editing remains available while backups are paused');
   }
  });
  assert.deepEqual(b.errors,[]);
 }finally{if(b)await b.close();mock.child.kill();}
});
