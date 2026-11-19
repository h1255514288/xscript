/* Device cache cleanup must preserve local recognition work and never revive deleted upload IDs. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),path=require('node:path');
const cdp=require('./cdp.cjs'),CHROME=cdp.find();

function startMock(){
  const child=spawn(process.env.PYTHON||'python3',['-u','-c','import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'],{cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
  const port=new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('mock timeout '+err)),5000);child.stderr.on('data',b=>{err+=b;});child.once('exit',code=>{clearTimeout(timer);reject(Error('mock exit '+code+err));});child.stdout.on('data',b=>{out+=b;if(out.includes('\n')){clearTimeout(timer);resolve(Number(out.trim()));}});});
  return {child,port};
}

test('device cache lifecycle preserves local assets and rejects stale uploads',{skip:!CHROME,timeout:90000+cdp.LAUNCH_BUDGET_MS},async t=>{
  const mock=startMock();let b;
  try{
    const base='http://127.0.0.1:'+await mock.port;b=await cdp.launch(CHROME);
    const click=s=>b.eval(s=>{const e=document.querySelector(s);if(!e||e.disabled)throw Error('missing or disabled '+s);e.click();},s);
    const dialog=async(ok=true)=>{await b.waitFor(()=>!!document.querySelector('.xs-dialog-backdrop'));await click('.xs-dialog [data-a="'+(ok?'ok':'cancel')+'"]');await b.waitFor(()=>!document.querySelector('.xs-dialog-backdrop'));};
    const setup=async()=>{
      await b.goto(base+'/tools/ui/color.html?plug=FindColors');await b.waitFor(()=>typeof host!=='undefined'&&!!host.assets);
      await b.eval(async()=>{await tabsReady;await XS.api('DELETE','/tools/snapshots');localStorage.clear();sessionStorage.clear();});
      await b.goto(base+'/tools/ui/color.html?plug=FindColors');await b.waitFor(()=>typeof host!=='undefined'&&!!host.assets);
      await b.eval(async()=>{
        const remote=await XS.api('POST','/tools/snapshots');await openSnap(remote);
        const c=document.createElement('canvas');c.width=80;c.height=60;const x=c.getContext('2d');x.fillStyle='#336699';x.fillRect(0,0,80,60);
        const image={width:80,height:60,png:c.toDataURL('image/png')};
        window.__asset={format:'xscript-vision-asset',version:1,id:'cache-fixture',name:'本地缓存回归',createdAt:1794300000000,updatedAt:1794300000000,
          plugin:'FindColors',codeStyle:'xscript',source:{image:'source',label:'synthetic PNG',capturedAt:null},selection:[5,5,20,20],
          images:[{key:'source',...image},{key:'other',...image}],
          config:{slots:[{x:4,y:6,color:'#336699',diff:'#010203'},...Array(8).fill(null)],rect:[0,0,70,50],diff:.9876,ori:7,space:3,all:true}};
        await host.applyAsset(__asset);window.__local=host.tab;window.__locals=host.tabs.filter(t=>t.local);
        const originalConfirm=XS.confirm;XS.confirm=async()=>true;
        try{for(const tab of __locals)await host.ensureSnapshot(tab);}finally{XS.confirm=originalConfirm;}
        const originalFetch=window.fetch;window.__requests=[];
        window.fetch=(url,opts={})=>{__requests.push([String(url),opts.method||'GET']);return originalFetch(url,opts);};
      });
    };
    const clear=async(ok=true)=>{await click('#btn-gallery');await b.waitFor(()=>!document.querySelector('#gallery-clear').disabled);await click('#gallery-clear');await dialog(ok);};

    await t.test('cancel leaves all open tabs, settings and cache mappings intact',async()=>{
      await setup();const before=await b.eval(()=>({ids:host.tabs.map(t=>t.snap.id),config:host.plugin.saveState(),maps:__locals.map(t=>t.deviceSnapId)}));
      await clear(false);
      assert.deepEqual(await b.eval(()=>({ids:host.tabs.map(t=>t.snap.id),config:host.plugin.saveState(),maps:__locals.map(t=>t.deviceSnapId)})),before);
      assert.equal(await b.eval(()=>__requests.some(r=>r[1]==='DELETE')),false);
    });
    await t.test('failed clear leaves the active local image, settings and mappings intact',async()=>{
      await setup();const before=await b.eval(()=>({ids:host.tabs.map(t=>t.snap.id),config:host.plugin.saveState(),maps:__locals.map(t=>t.deviceSnapId)}));
      await b.eval(()=>{const original=window.fetch;window.fetch=(url,opts={})=>String(url)==='/tools/snapshots'&&opts.method==='DELETE'?Promise.resolve(new Response(JSON.stringify({error:'injected cache failure'}),{status:500})):original(url,opts);});
      await clear();await b.waitFor(()=>document.querySelector('#xs-toast')?.textContent.includes('清空失败'));
      assert.deepEqual(await b.eval(()=>({ids:host.tabs.map(t=>t.snap.id),config:host.plugin.saveState(),maps:__locals.map(t=>t.deviceSnapId)})),before);
      assert.equal(await b.eval(()=>host.tab===__local),true);
    });
    await t.test('successful clear preserves local labels, selection, parameters and active tab; next test reuploads immediately',async()=>{
      await setup();const expected=await b.eval(()=>({ids:__locals.map(t=>t.snap.id),names:__locals.map(t=>t.name),config:host.plugin.saveState(),rect:host.rect}));
      await clear();await b.waitFor(()=>document.querySelector('#xs-toast')?.textContent.includes('已删除'));
      assert.deepEqual(await b.eval(()=>({ids:host.tabs.map(t=>t.snap.id),names:host.tabs.map(t=>t.name),config:host.plugin.saveState(),rect:host.rect})),expected);
      assert.equal(await b.eval(()=>host.tab===__local),true);
      assert.deepEqual(await b.eval(()=>__locals.map(t=>t.deviceSnapId)),[null,null]);
      await click('#gallery-close');await click('#plug-panel [data-a="test"]');await dialog();await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      assert.equal(await b.eval(()=>__requests.filter(r=>r[0]==='/tools/snapshots'&&r[1]==='POST').length),1);
      assert.equal(await b.eval(()=>document.querySelector('#plug-panel .res-summary').hidden),false);
    });
    await t.test('deleting one uploaded image invalidates only its mapping and keeps the local source',async()=>{
      await setup();const before=await b.eval(()=>__locals.map(t=>t.deviceSnapId));
      await click('#btn-gallery');await b.waitFor(()=>document.querySelectorAll('#gallery-grid .g-item').length===3);
      await b.eval(()=>{const item=Array.from(document.querySelectorAll('#gallery-grid .g-item')).find(e=>e.querySelector('img').getAttribute('src')==='/tools/snapshots/'+__local.deviceSnapId+'.png');item.querySelector('.del').click();});
      await b.waitFor(()=>document.querySelectorAll('#gallery-grid .g-item').length===2);
      assert.deepEqual(await b.eval(()=>__locals.map(t=>t.deviceSnapId)),[null,before[1]]);
      assert.equal(await b.eval(()=>host.tab===__local),true);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),await b.eval(()=>__asset.config));
    });
    await t.test('deleting an inactive device tab preserves the active local search region',async()=>{
      await setup();const before=await b.eval(()=>host.plugin.saveState());
      await click('#btn-gallery');await b.waitFor(()=>document.querySelectorAll('#gallery-grid .g-item').length===3);
      await b.eval(()=>{const id=host.tabs.find(t=>!t.local).snap.id;const item=Array.from(document.querySelectorAll('#gallery-grid .g-item')).find(e=>e.querySelector('img').getAttribute('src')==='/tools/snapshots/'+id+'.png');item.querySelector('.del').click();});
      await b.waitFor(()=>host.tabs.length===2);
      assert.equal(await b.eval(()=>host.tab===__local),true);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),before);
      assert.deepEqual(await b.eval(()=>host.rect),[5,5,20,20]);
    });
    await t.test('closed local template sources retain pixels but lose deleted device mappings',async()=>{
      await setup();await b.eval(async()=>{
        const asset={...__asset,plugin:'FindImages',config:{tpls:[{image:'other',rect:[0,0,4,4],name:'template.png'}],rect:[0,0,70,50],confidence:.9,rgb:false,ori:2,all:false,scale:false,scaleMin:.5,scaleMax:2}};
        await host.applyAsset(asset);window.__closedTemplate=host.tabs[host.tabs.length-1];
        const original=XS.confirm;XS.confirm=async()=>true;
        try{await host.ensureSnapshot(__closedTemplate);}finally{XS.confirm=original;}
        const index=host.tabs.indexOf(__closedTemplate);document.querySelector('#tabs').children[index].querySelector('.close').click();
      });
      assert.equal(await b.eval(()=>host.tabs.includes(__closedTemplate)),false);
      const before=await b.eval(()=>host.plugin.saveState());
      await clear();await b.waitFor(()=>document.querySelector('#xs-toast')?.textContent.includes('已删除'));
      assert.equal(await b.eval(()=>__closedTemplate.deviceSnapId),null);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),before);
      const built=await b.eval(()=>host.buildAsset('closed template preserved'));
      assert.equal(built.images.length,2);assert.equal(built.config.tpls[0].name,'template.png');
      await click('#gallery-close');await b.eval(()=>{window.__mappedTemplate=null;host.templateSnapshot(__closedTemplate.snap.id).then(id=>{window.__mappedTemplate=id;});});
      await dialog();await b.waitFor(()=>!!__mappedTemplate);
      assert.equal(await b.eval(()=>__mappedTemplate===__closedTemplate.deviceSnapId),true);
    });
    await t.test('a delayed upload reply after clear cannot revive a removed cache ID',async()=>{
      await setup();await b.eval(()=>{
        __local.deviceSnapId=null;const original=window.fetch;
        window.fetch=async(url,opts={})=>{const response=await original(url,opts);if(String(url)==='/tools/snapshots'&&opts.method==='POST'){window.__releaseUpload=()=>window.__resolveUpload(response);return new Promise(resolve=>{window.__resolveUpload=resolve;});}return response;};
        window.__uploadOutcome=null;host.ensureSnapshot(__local).then(id=>{__uploadOutcome={id};},error=>{__uploadOutcome={error:error.message};});
      });
      await dialog();await b.waitFor(()=>typeof __releaseUpload==='function');
      await clear();await b.waitFor(()=>document.querySelector('#xs-toast')?.textContent.includes('已删除'));
      await b.eval(()=>__releaseUpload());await b.waitFor(()=>!!__uploadOutcome);
      assert.match(await b.eval(()=>__uploadOutcome.error||''),/缓存.*变化/);
      assert.equal(await b.eval(()=>__local.deviceSnapId),null);
      assert.equal(await b.eval(()=>host.tabs.includes(__local)),true);
      assert.equal(await b.eval(()=>__local.uploading),null);
    });
    await t.test('clearing a cache cancels a vision response already in flight',async()=>{
      await setup();await b.eval(()=>{const original=window.fetch;window.fetch=async(url,opts={})=>{const response=await original(url,opts);if(String(url)==='/tools/vision'){window.__releaseVision=()=>window.__resolveVision(new Response(JSON.stringify({points:[[4,6]],ms:1})));return new Promise(resolve=>{window.__resolveVision=resolve;});}return response;};window.__testDone=false;host.plugin.test().finally(()=>{window.__testDone=true;});});
      await b.waitFor(()=>typeof __releaseVision==='function');await clear();await b.waitFor(()=>document.querySelector('#xs-toast')?.textContent.includes('已删除'));
      await b.eval(()=>__releaseVision());await b.waitFor(()=>__testDone);
      assert.equal(await b.eval(()=>document.querySelector('#plug-panel .res-summary').hidden),true);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),await b.eval(()=>__asset.config));
    });
    await t.test('all 32 retained local sources can be explicitly released after individual tab closes',async()=>{
      await setup();await click('#btn-close-tabs');
      await b.eval(async()=>{
        window.__singleAsset={...__asset,images:[__asset.images[0]]};
        for(let i=0;i<32;i++){
          await host.applyAsset({...__singleAsset,id:'retained-'+i});
          document.querySelector('#tabs .close').click();
        }
      });
      assert.equal(await b.eval(()=>host.tabs.length),0);
      assert.equal(await b.eval(()=>assetImageTabs.size),32);
      assert.equal(await b.eval(()=>document.getElementById('btn-close-tabs').hidden),false);
      assert.match(await b.eval(()=>document.getElementById('btn-close-tabs').getAttribute('aria-label')),/清理已关闭/);
      assert.match(await b.eval(async()=>{try{await host.applyAsset(__singleAsset);return '';}catch(error){return error.message;}}),/32/);
      await click('#btn-close-tabs');
      assert.equal(await b.eval(()=>assetImageTabs.size),0);
      assert.equal(await b.eval(()=>document.getElementById('btn-close-tabs').hidden),true);
      await b.eval(()=>host.applyAsset(__singleAsset));
      assert.equal(await b.eval(()=>host.tabs.length),1);
      assert.equal(await b.eval(()=>document.getElementById('btn-close-tabs').hidden),false);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),await b.eval(()=>__singleAsset.config));
    });
    assert.deepEqual(b.errors,[]);
  }finally{if(b)await b.close();mock.child.kill();}
});
