/* Full source workbench with fixture PNGs and mock HTTP; real-device evidence is recorded separately. */
const {test} = require('node:test'), assert = require('node:assert/strict');
const {spawn,spawnSync} = require('node:child_process'), path = require('node:path'), fs = require('node:fs');
const cdp = require('./cdp.cjs'), CHROME = cdp.find();
function startMock() {
  const child = spawn(process.env.PYTHON || 'python3', ['-u', '-c', 'import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'], {cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
  const port = new Promise((resolve,reject) => {
    let out='',err=''; const timer=setTimeout(()=>reject(Error('mock timeout '+err)),5000);
    child.stderr.on('data',b=>{err+=b;});child.once('exit',code=>{clearTimeout(timer);reject(Error('mock exit '+code+err));});
    child.stdout.on('data',b=>{out+=b;if(out.includes('\n')){clearTimeout(timer);resolve(Number(out.trim()));}});
  });
  return {child,port};
}
test('vision assets import, persist, reopen and execute only after confirmation', {skip:!CHROME, timeout:90000+cdp.LAUNCH_BUDGET_MS}, async t=>{
  const mock=startMock();let b;
  try {
    const base='http://127.0.0.1:'+await mock.port;b=await cdp.launch(CHROME);
    const click=selector=>b.eval(s=>{const e=document.querySelector(s);if(!e)throw Error('missing '+s);e.focus();e.click();},selector);
    const ready=()=>b.waitFor(()=>document.querySelector('.vision-assets-backdrop:not([hidden])')&&!document.querySelector('[data-a="close"]').disabled);
    const dialog=async(ok=true,value)=>{
      await b.waitFor(()=>!!document.querySelector('.xs-dialog-backdrop'));
      if(value!==undefined)await b.eval(v=>{document.querySelector('.xs-dialog input').value=v;},value);
      await click('.xs-dialog [data-a="'+(ok?'ok':'cancel')+'"]');
    };
    const preview=()=>b.waitFor(()=>!document.querySelector('[data-part="preview"]').hidden&&!document.querySelector('[data-a="close"]').disabled);
    const importAsset=async value=>{
      await b.eval(value=>{
        const file=new File([typeof value==='string'?value:JSON.stringify(value)],'sample.xscript-vision.json',{type:'application/json'});
        const dt=new DataTransfer();dt.items.add(file);const input=document.querySelector('[data-part="file"]');input.files=dt.files;input.dispatchEvent(new Event('change'));
      },value);await b.waitFor(()=>!document.querySelector('[data-a="close"]').disabled);
    };
    const setup=async()=>{
      await b.waitFor(()=>typeof host!=='undefined'&&!!host.assets);
      await b.eval(()=>{
        window.__calls=[];const original=window.fetch;
        window.fetch=(url,opts={})=>{__calls.push({url:String(url),method:opts.method||'GET',body:typeof opts.body==='string'?opts.body:null});return original(url,opts);};
        const png=color=>{const c=document.createElement('canvas');c.width=80;c.height=60;const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,80,60);return c.toDataURL('image/png');};
        const slots=()=>[{x:4,y:6,color:'#336699',diff:null},...Array(8).fill(null)];
        window.makeAsset=plugin=>{
          const a={format:'xscript-vision-asset',version:1,id:'sample-'+plugin,name:'识别示例 <b>😀</b>',createdAt:1794300000000,updatedAt:1794300000100,plugin,codeStyle:'xscript',source:{image:'source',label:'fixture PNG',capturedAt:1794200000000},selection:[5,5,20,20],images:[{key:'source',width:80,height:60,png:png('#336699')}],config:null};
          if(plugin==='FindColors')a.config={slots:slots(),rect:[0,0,70,50],diff:.5004,ori:7,space:3,all:true};
          if(plugin==='CompareColors')a.config={groups:[Array(9).fill(null),slots()],active:1,diff:.9876,sim:.501};
          if(plugin==='Ocr')a.config={rect:[0,0,70,50],pattern:'[a-z]+',confidence:.7567,binary:true,threshold:130,engine:'mlkit'};
          if(plugin==='FindImages'){
            a.images.push({key:'other',width:80,height:60,png:png('#997755')});
            a.config={tpls:[{image:'other',rect:[2,3,13,14],name:'button.png'},{image:'source',rect:[0,0,5,5],name:'second.png'}],rect:[0,0,70,50],confidence:.9001,rgb:true,ori:7,all:true,scale:true,scaleMin:.6667,scaleMax:1.23456};
          }return a;
        };
      });
    };
    await b.goto(base+'/tools/ui/color.html?plug=FindColors');await setup();
    const fixture=await b.eval(()=>makeAsset('FindColors'));
    await t.test('import previews safely; cancel preserves workspace; opening is local and preserves search region',async()=>{
      await click('#btn-assets');await ready();
      assert.equal(await b.eval(()=>document.querySelector('.vision-assets').contains(document.activeElement)),true,'modal owns initial focus');
      await b.eval(()=>{const original=File.prototype.text;File.prototype.text=function(){window.__releaseRead=()=>{File.prototype.text=original;window.__resolveRead(JSON.stringify(makeAsset('FindColors')));};return new Promise(r=>{window.__resolveRead=r;});};const dt=new DataTransfer();dt.items.add(new File(['{}'],'slow.json'));const input=document.querySelector('[data-part="file"]');input.files=dt.files;input.dispatchEvent(new Event('change'));});
      await b.key('Tab','Tab',9);assert.equal(await b.eval(()=>document.activeElement.classList.contains('vision-assets')),true,'busy modal keeps keyboard focus');
      await b.eval(()=>__releaseRead());await ready();
      await importAsset(fixture);await preview();
      assert.equal(await b.eval(()=>host.tabs.length),0);
      assert.equal(await b.eval(()=>document.querySelector('[data-part="staged"] h4').textContent),fixture.name);
      assert.equal(await b.eval(()=>!!document.querySelector('[data-part="staged"] h4 b')),false);
      await b.eval(()=>{const file=new File([new Uint8Array([1])],'pasted.png',{type:'image/png'}),dt=new DataTransfer();dt.items.add(file);document.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:dt}));document.getElementById('stage').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt}));});
      assert.equal(await b.eval(()=>__calls.some(c=>c.method==='POST')),false,'modal cannot trigger background paste or drop uploads');
      await click('[data-part="staged"] button');await dialog(false);await ready();
      assert.equal(await b.eval(()=>host.tabs.length),0);
      await click('[data-part="staged"] button');await dialog();await b.waitFor(()=>!host.assets.isOpen());
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),fixture.config);
      assert.deepEqual(await b.eval(()=>host.rect),fixture.selection);
      assert.equal(await b.eval(()=>__calls.some(c=>c.method==='POST'||c.method==='PUT'||c.url==='/projects')),false);
    });
    await t.test('save through name dialog; refresh drops local IDs; library persists and reopens without device writes',async()=>{
      await click('#btn-assets');await ready();await click('[data-a="save-current"]');await dialog(true,'已保存找色');
      await b.waitFor(()=>document.querySelectorAll('[data-part="list"] .asset-card').length===1&&!document.querySelector('[data-a="close"]').disabled);
      assert.equal(await b.eval(()=>JSON.stringify(JSON.parse(sessionStorage.getItem('xs-color-session'))).includes('local-')),false);
      await b.goto(base+'/tools/ui/color.html');await setup();assert.equal(await b.eval(()=>host.tabs.length),0);
      await click('#btn-assets');await ready();assert.equal(await b.eval(()=>document.querySelectorAll('[data-part="list"] .asset-card').length),1);
      await click('[data-part="list"] .asset-card button');await dialog();await b.waitFor(()=>!host.assets.isOpen());
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),fixture.config);
      assert.equal(await b.eval(()=>__calls.some(c=>c.method==='POST'||c.method==='PUT')),false);
    });
    await t.test('duplicate import requires a new named copy; cancel and invalid files preserve current state',async()=>{
      await click('#btn-assets');await ready();
      const existing=await b.eval(async()=> (await (await XS_VISION_ASSETS.openLibrary()).list())[0]);
      await importAsset(existing);await preview();await click('[data-part="staged"] button:nth-child(3)');await dialog(false);await ready();
      assert.equal(await b.eval(()=>document.querySelectorAll('[data-part="list"] .asset-card').length),1);
      await click('[data-part="staged"] button:nth-child(3)');await dialog(true,'副本');await ready();
      assert.equal(await b.eval(()=>document.querySelectorAll('[data-part="list"] .asset-card').length),2);
      const before=await b.eval(()=>JSON.stringify(host.plugin.saveState()));
      await importAsset({...existing,version:9});assert.match(await b.eval(()=>document.querySelector('[data-part="error"]').textContent),/版本/);
      const broken=structuredClone(existing);broken.images[0].png='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,80,0,0,0,60,8,6,0,0,0,0,0,0,0]).toString('base64');
      await importAsset(broken);assert.equal(await b.eval(()=>document.querySelector('[data-part="error"]').hidden),false);
      await importAsset(' '.repeat(12*1024*1024+1));assert.match(await b.eval(()=>document.querySelector('[data-part="error"]').textContent),/12 MiB/);
      assert.equal(await b.eval(()=>JSON.stringify(host.plugin.saveState())),before);
      assert.equal(await b.eval(()=>document.querySelector('[data-part="staged"] h4').textContent),'副本');
      await click('[data-a="close"]');
    });
    await t.test('four plugin configurations and all template sources round-trip without uploads',async()=>{
      for(const plugin of ['FindColors','CompareColors','FindImages','Ocr']){
        const result=await b.eval(async plugin=>{
          const original=makeAsset(plugin);await host.applyAsset(original);const restored=await host.buildAsset('roundtrip');
          // Portable keys are assigned in source-first order; compare image content and references, not temporary IDs.
          if(plugin==='FindImages')for(const item of original.config.tpls)item.image='image-'+original.images.findIndex(i=>i.key===item.image);
          return {expected:original.config,actual:restored.config,source:restored.source,expectedSource:{...original.source,image:'image-0'},pngs:restored.images.map(i=>i.png),expectedPngs:original.images.map(i=>i.png),selection:host.rect,local:host.tab.local,style:host.codeStyle};
        },plugin);
        assert.deepEqual(result.actual,result.expected,plugin+' config');assert.deepEqual(result.pngs,result.expectedPngs,plugin+' images');
        assert.deepEqual(result.source,result.expectedSource,plugin+' source provenance');
        assert.deepEqual(result.selection,[5,5,20,20]);assert.equal(result.local,true);assert.equal(result.style,'xscript');
      }
      assert.equal(await b.eval(()=>__calls.some(c=>c.method==='POST'||c.method==='PUT'||c.url==='/projects')),false);
    });
    await t.test('full preference storage does not interrupt opening or lose imported code style',async()=>{
      await b.eval(async()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('injected full','QuotaExceededError');};try{const a=makeAsset('FindColors');a.codeStyle='ascript';await host.applyAsset(a);}finally{Storage.prototype.setItem=original;}});
      assert.equal(await b.eval(()=>host.plugin.id),'FindColors');assert.equal(await b.eval(()=>host.codeStyle),'ascript');assert.equal(await b.eval(()=>host.tab.local),true);
    });
    await t.test('cancel test sends nothing; confirmed test uploads cache and sends exact settings; expired cache can retry',async()=>{
      await b.eval(async()=>{await host.applyAsset(makeAsset('FindColors'));__calls=[];});
      await click('#plug-panel [data-a="test"]');await dialog(false);await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      assert.equal(await b.eval(()=>__calls.length),0);
      await click('#plug-panel [data-a="test"]');await dialog();await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      let calls=await b.eval(()=>__calls);assert.equal(calls.filter(c=>c.url==='/tools/snapshots'&&c.method==='POST').length,1);
      const req=JSON.parse(calls.find(c=>c.url==='/tools/vision').body);assert.equal(req.sim,.5004);assert.equal(req.ori,7);assert.deepEqual(req.rect,[0,0,70,50]);
      assert.equal(calls.some(c=>/projects|crop/.test(c.url)),false);
      await fetch(base+'/tools/snapshots',{method:'DELETE'});
      await click('#plug-panel [data-a="test"]');await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      assert.equal(await b.eval(()=>host.tab.deviceSnapId),null,'expired mapping invalidated');
      await click('#plug-panel [data-a="test"]');await dialog();await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      assert.equal(await b.eval(()=>__calls.filter(c=>c.url==='/tools/snapshots'&&c.method==='POST').length),2);
    });
    await t.test('late test results do not survive parameter changes',async()=>{
      await b.eval(()=>{const original=window.fetch;window.fetch=(url,opts)=>String(url)==='/tools/vision'?new Promise(resolve=>{window.__finish=()=>resolve(new Response(JSON.stringify({op:'find_colors',points:[[10,10]],ms:1})));}):original(url,opts);window.__restoreFetch=()=>window.fetch=original;});
      await click('#plug-panel [data-a="test"]');await b.waitFor(()=>typeof window.__finish==='function');
      await b.eval(()=>{const e=document.getElementById('fc-diff');e.value='0.8';e.dispatchEvent(new Event('input'));__finish();__restoreFetch();});
      await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      assert.equal(await b.eval(()=>document.querySelectorAll('#plug-panel .res-item').length),0);
    });
    await t.test('missing template cache invalidates only that source and can be uploaded again',async()=>{
      await b.eval(async()=>{await host.applyAsset(makeAsset('FindImages'));window.__savedFetch=window.fetch;window.fetch=(url,opts)=>String(url)==='/tools/vision'&&window.__missingTemplate?Promise.resolve(new Response(JSON.stringify({error:'missing template snapshot'}),{status:404})):__savedFetch(url,opts);});
      await click('#plug-panel [data-a="test"]');await dialog();await dialog();await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      await b.eval(()=>{window.__missingTemplate=true;});await click('#plug-panel [data-a="test"]');await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      assert.deepEqual(await b.eval(()=>host.tabs.slice(-2).map(t=>!!t.deviceSnapId)),[true,false]);
      await b.eval(()=>{window.__missingTemplate=false;});await click('#plug-panel [data-a="test"]');await dialog();await b.waitFor(()=>!document.querySelector('#plug-panel [data-a="test"]').disabled);
      assert.deepEqual(await b.eval(()=>host.tabs.slice(-2).map(t=>!!t.deviceSnapId)),[true,true]);
      await b.eval(()=>{window.fetch=__savedFetch;});
    });
    await t.test('OCR code and Python literals compile with backslashes, CR and multiline imported patterns',async()=>{
      const patterns=['\\d+\r','\\d+\n[abc]','\\d+\\','regex "quoted" \\d+'];
      const cases=await b.eval(async patterns=>{
        const out=[];
        for(const pattern of patterns){const a=makeAsset('Ocr');a.config.pattern=pattern;await host.applyAsset(a);
          for(const style of ['xscript','ascript'])out.push({code:host.plugin.code(style),literal:XS.pyStr(pattern),pattern});
        }return out;
      },patterns);
      const result=spawnSync(process.env.PYTHON||'python3',['-c','import ast,json,sys\nfor item in json.load(sys.stdin):\n compile(item["code"],"generated-ocr","exec")\n assert ast.literal_eval(item["literal"]) == item["pattern"]\n'],{input:JSON.stringify(cases),encoding:'utf8',timeout:10000});
      assert.equal(result.status,0,result.stderr);
    });
    await t.test('library and workbench remain accessible in light, dark and narrow layouts',async()=>{
      await click('#btn-assets');await ready();
      for(const [name,width,height]of [['light',1440,960],['dark',1280,900],['narrow',390,844]]){
        await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
        await b.eval(dark=>{localStorage.setItem('xs-theme',dark?'dark':'light');XS.theme.apply();},name==='dark');
        assert.equal(await b.eval(()=>document.documentElement.scrollWidth<=innerWidth+1),true,name+' page overflow');
        assert.equal(await b.eval(()=>{const p=document.querySelector('.vision-assets');return p.scrollWidth<=p.clientWidth+1;}),true,name+' panel overflow');
        assert.equal(await b.eval(()=>{const e=document.querySelector('[data-a="close"]'),r=e.getBoundingClientRect();return r.top>=0&&r.right<=innerWidth&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}),true,name+' close usable');
        if(process.env.XS_VISION_SHOT){const shot=await b.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.XS_VISION_SHOT.replace(/\.png$/,'-'+name+'.png'),Buffer.from(shot.data,'base64'));}
      }
      await b.key('Escape','Escape',27);assert.equal(await b.eval(()=>host.assets.isOpen()),false);
      assert.equal(await b.eval(()=>document.activeElement.id),'btn-assets');
      await b.cmd('Emulation.clearDeviceMetricsOverride',{});
    });
    await t.test('unavailable IndexedDB still permits validated import, export and local opening',async()=>{
      await b.goto(base+'/tools/ui/color.html');await setup();
      await b.eval(()=>{window.__open=XS_VISION_ASSETS.openLibrary;window.XS_VISION_ASSETS={...XS_VISION_ASSETS,openLibrary:async()=>{throw Error('injected storage failure');}};});
      await click('#btn-assets');await ready();assert.match(await b.eval(()=>document.querySelector('[data-part="status"]').textContent),/无法保存/);
      await importAsset(fixture);await preview();
      await b.eval(()=>{host.download=async(url,name)=>{window.__export={name,asset:JSON.parse(await(await fetch(url)).text())};};});
      await click('[data-part="staged"] button:nth-child(2)');await b.waitFor(()=>!!window.__export);
      assert.deepEqual(await b.eval(()=>__export.asset),fixture);assert.match(await b.eval(()=>__export.name),/\.xscript-vision\.json$/);
      await click('[data-part="staged"] button');await dialog();await b.waitFor(()=>!host.assets.isOpen());assert.equal(await b.eval(()=>host.tab.local),true);
    });
    assert.deepEqual(b.errors,[]);
  } finally {if(b)await b.close();mock.child.kill();}
});
