/* Source UI and real browser file decoding; mock HTTP is used only for the existing page status. */
const {test}=require('node:test'), assert=require('node:assert/strict');
const {spawn}=require('node:child_process'), path=require('node:path'), fs=require('node:fs');
const cdp=require('./cdp.cjs'), CHROME=cdp.find();
function startMock(){
  const child=spawn(process.env.PYTHON||'python3',['-u','-c','import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'],{cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
  const port=new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('mock timeout '+err)),5000);child.stderr.on('data',b=>{err+=b;});child.once('exit',code=>{clearTimeout(timer);reject(Error('mock exit '+code+err));});child.stdout.on('data',b=>{out+=b;if(out.includes('\n')){clearTimeout(timer);resolve(Number(out.trim()));}});});
  return {child,port};
}
test('cross-screenshot calibration previews, applies and undoes locally', {skip:!CHROME,timeout:90000+cdp.LAUNCH_BUDGET_MS},async t=>{
  const mock=startMock();let b;
  try{
    const base='http://127.0.0.1:'+await mock.port;b=await cdp.launch(CHROME);
    const click=s=>b.eval(s=>{const e=document.querySelector(s);if(!e)throw Error('missing '+s);e.focus();e.click();},s);
    const change=(s,value,type='input')=>b.eval((s,value,type)=>{const e=document.querySelector(s);e.type==='checkbox'?e.checked=value:e.value=value;e.dispatchEvent(new Event(type));},s,value,type);
    const modal=()=>b.waitFor(()=>host.calibration.isOpen());
    const close=async()=>{await click('.calibration-panel [data-a="close"]');await b.waitFor(()=>!host.calibration.isOpen());};
    const dialog=async(ok=true)=>{await b.waitFor(()=>!!document.querySelector('.xs-dialog-backdrop'));await click('.xs-dialog [data-a="'+(ok?'ok':'cancel')+'"]');};
    const load=async(side,options={})=>{
      await b.eval(async(side,options)=>{const file=await window.makePNG(options);const dt=new DataTransfer();dt.items.add(file);const input=document.querySelectorAll('.calibration-source input[type=file]')[side];input.files=dt.files;input.dispatchEvent(new Event('change'));},side,options);
      await b.waitFor(()=>!document.querySelector('.calibration-panel [data-a="preview"]').disabled);
    };
    const open=async()=>{await click('#btn-calibration');await modal();};
    const preview=()=>click('.calibration-panel [data-a="preview"]');
    await b.goto(base+'/tools/ui/color.html?plug=FindColors');await b.waitFor(()=>typeof host!=='undefined'&&!!host.calibration);
    await b.eval(()=>{
      const original=window.fetch;window.__calls=[];window.fetch=(url,opts={})=>{__calls.push([String(url),opts.method||'GET']);return original(url,opts);};
      window.makePNG=async({width=8,height=6,color='#102030',alpha=1,name='source.png'}={})=>{const c=document.createElement('canvas');c.width=width;c.height=height;const x=c.getContext('2d');x.globalAlpha=alpha;x.fillStyle=color;x.fillRect(0,0,width,height);return new File([await new Promise(r=>c.toBlob(r,'image/png'))],name,{type:'image/png'});};
      window.configure=()=>{const slots=Array(9).fill(null);slots[0]={x:1,y:2,color:'#000000',diff:null};slots[3]={x:3,y:1,color:'#FFEEDD',diff:'#123456'};host.plugin.loadState({slots,rect:[0,0,8,6],diff:.99,ori:7,space:3,all:false});host.plugin.render();};
      configure();
    });
    const original=await b.eval(()=>host.plugin.saveState());
    await t.test('local PNG preview samples original sparse indices and sends no device request',async()=>{
      await open();assert.equal(await b.eval(()=>document.querySelector('.app').inert),true);
      await load(0,{name:'base <script>.png'});await load(1,{color:'#12282F',name:'comparison.png'});
      await change('.calibration-panel [data-part="margin"]','2');await preview();
      assert.deepEqual(await b.eval(()=>Array.from(document.querySelectorAll('.calibration-row label')).map(e=>e.textContent)),[' 槽位 1 · (1, 2)',' 槽位 4 · (3, 1)']);
      assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="status"]').textContent),/2\/2.*不是识别命中率/);
      const values=await b.eval(()=>Array.from(document.querySelectorAll('.calibration-row:first-child dd')).map(e=>e.textContent));
      assert.deepEqual(values,['#000000','全局相似度','#102030','#12282F','#020801','#040A03']);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),original);
      assert.equal(await b.eval(()=>__calls.filter(c=>!c[0].startsWith('/status')).length),0);
      assert.equal(await b.eval(()=>!!document.querySelector('.calibration-source p script')),false);
    });
    await t.test('partial apply requires confirmation, preserves other settings and supports single undo',async()=>{
      await change('.calibration-row:nth-child(2) input',false,'change');
      await click('.calibration-panel [data-a="apply"]');await dialog(false);assert.deepEqual(await b.eval(()=>host.plugin.saveState()),original);
      await click('.calibration-panel [data-a="apply"]');await dialog();
      const applied=await b.eval(()=>host.plugin.saveState());assert.deepEqual(applied,{...original,slots:original.slots.map((s,i)=>i===0?{...s,color:'#102030',diff:'#040A03'}:s)});
      assert.match(await b.eval(()=>host.plugin.code('xscript')),/1,2,#102030-#040A03/);
      assert.match(await b.eval(()=>host.plugin.code('ascript')),/1,2,#102030-#040A03/);
      await click('.calibration-panel [data-a="undo"]');assert.deepEqual(await b.eval(()=>host.plugin.saveState()),original);
      assert.equal(await b.eval(()=>document.querySelector('.calibration-panel [data-a="undo"]').disabled),true);
    });
    await t.test('invalid images, sizes, coordinates and margin cannot mutate slots or discard a valid source',async()=>{
      await load(1,{width:6,height:8});await preview();assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="error"]').textContent),/尺寸|方向/);
      await load(1,{alpha:.5});await preview();assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="error"]').textContent),/透明/);
      await load(1,{color:'#12282F'});
      await change('.calibration-panel [data-part="margin"]','1.5');await preview();assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="error"]').textContent),/余量/);
      await change('.calibration-panel [data-part="margin"]','');await preview();assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="error"]').textContent),/整数/);
      await b.eval(()=>{const input=document.querySelectorAll('.calibration-source input[type=file]')[1],dt=new DataTransfer();dt.items.add(new File(['broken'],'fake.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change'));});
      await b.waitFor(()=>!document.querySelector('.calibration-panel [data-a="preview"]').disabled);
      assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="error"]').textContent),/PNG/);
      assert.match(await b.eval(()=>document.querySelectorAll('.calibration-source [data-part="name"]')[1].textContent),/source.png/);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),original);
      await close();
      await b.eval(()=>{const s=host.plugin.saveState();s.slots[0].x=8;host.plugin.loadState(s);host.plugin.render();});await open();await load(0);await load(1);await preview();
      assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="error"]').textContent),/越界|范围/);await close();await b.eval(()=>configure());
    });
    await t.test('an older file read cannot overwrite a newer image; closing cancels pending use',async()=>{
      await open();
      await b.eval(async()=>{const file=await makePNG({color:'#AA0000',name:'old.png'});const original=Blob.prototype.arrayBuffer;let first=true;Blob.prototype.arrayBuffer=function(){if(!first)return original.call(this);first=false;return new Promise(r=>{window.__finishRead=()=>original.call(this).then(r);});};window.__restoreRead=()=>Blob.prototype.arrayBuffer=original;const dt=new DataTransfer();dt.items.add(file);const input=document.querySelector('.calibration-source input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change'));});
      await load(0,{name:'new.png'});await b.eval(()=>{__finishRead();__restoreRead();});await b.eval(()=>new Promise(r=>setTimeout(r,50)));
      assert.match(await b.eval(()=>document.querySelector('.calibration-source [data-part="name"]').textContent),/new.png/);
      await close();assert.equal(await b.eval(()=>document.querySelector('.app').inert),false);assert.equal(await b.eval(()=>document.activeElement.id),'btn-calibration');
    });
    await t.test('configuration or picture changes during confirmation reject stale updates and undo never overwrites later edits',async()=>{
      await open();await load(0);await load(1,{color:'#12282F'});await preview();await click('.calibration-panel [data-a="apply"]');
      await b.eval(()=>{const input=document.querySelector('.calibration-panel [data-part="margin"]');input.value='5';input.dispatchEvent(new Event('input'));});await dialog();
      assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="error"]').textContent),/变化/);assert.deepEqual(await b.eval(()=>host.plugin.saveState()),original);
      await preview();await click('.calibration-panel [data-a="apply"]');await b.eval(()=>{const s=host.plugin.saveState();s.slots[0].color='#ABCDEF';host.plugin.loadState(s);});await dialog();
      assert.equal(await b.eval(()=>host.plugin.saveState().slots[0].color),'#ABCDEF');await close();await b.eval(()=>configure());
      await open();await load(0);await load(1,{color:'#12282F'});await preview();await click('.calibration-panel [data-a="apply"]');await dialog();await close();
      await b.eval(()=>{const s=host.plugin.saveState();s.slots[0].color='#FEDCBA';host.plugin.loadState(s);host.plugin.render();});await open();
      assert.equal(await b.eval(()=>document.querySelector('.calibration-panel [data-a="undo"]').disabled),true);assert.equal(await b.eval(()=>host.plugin.saveState().slots[0].color),'#FEDCBA');await close();
    });
    await t.test('existing frozen tabs work offline; only the original active comparison group is changed',async()=>{
      await b.eval(async()=>{
        const files=await Promise.all([makePNG({name:'tab-a.png'}),makePNG({color:'#12282F',name:'tab-b.png'})]);
        for(const file of files){const url=URL.createObjectURL(file);await openSnap({id:file.name,url},file.name);URL.revokeObjectURL(url);}
        activateTab(0);selectPlugin('CompareColors');const slots=Array(9).fill(null);slots[2]={x:1,y:2,color:'#000000',diff:null};
        host.plugin.loadState({groups:[Array(9).fill(null),slots],active:1,diff:.97,sim:.6});host.plugin.render();
        __calls=[];
      });
      await open();assert.match(await b.eval(()=>document.querySelector('.calibration-panel [data-part="context"]').textContent),/第2组/);await preview();
      await click('.calibration-panel [data-a="apply"]');await dialog();
      const state=await b.eval(()=>host.plugin.saveState());assert.deepEqual(state.groups[0],Array(9).fill(null));assert.deepEqual(state.groups[1][2],{x:1,y:2,color:'#102030',diff:'#020801'});assert.equal(state.active,1);assert.equal(state.sim,.6);assert.equal(state.diff,.97);
      assert.equal(await b.eval(()=>__calls.filter(c=>!c[0].startsWith('/status')).length),0);
    });
    await t.test('modal isolates paste, drop and shortcuts; layouts keep controls accessible',async()=>{
      await b.eval(()=>{const dt=new DataTransfer();dt.items.add(new File(['x'],'paste.png',{type:'image/png'}));document.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:dt}));document.getElementById('stage').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt}));window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true}));});
      assert.equal(await b.eval(()=>__calls.some(c=>c[1]==='POST')),false);
      await preview();
      for(const [name,width,height] of [['light',1440,960],['dark',1280,900],['narrow',390,844]]){
        await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
        await b.eval(dark=>{localStorage.setItem('xs-theme',dark?'dark':'light');XS.theme.apply();document.querySelector('.calibration-panel').scrollTop=0;},name==='dark');
        assert.equal(await b.eval(()=>document.documentElement.scrollWidth<=innerWidth+1),true,name+' page overflow');
        assert.equal(await b.eval(()=>{const e=document.querySelector('.calibration-panel');return e.scrollWidth<=e.clientWidth+1;}),true,name+' modal overflow');
        assert.equal(await b.eval(()=>{const e=document.querySelector('.calibration-panel [data-a="close"]'),r=e.getBoundingClientRect();return r.top>=0&&r.right<=innerWidth&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}),true,name+' close accessible');
        if(process.env.XS_CALIBRATION_SHOT){const shot=await b.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.XS_CALIBRATION_SHOT.replace(/\.png$/,'-'+name+'.png'),Buffer.from(shot.data,'base64'));}
      }
      await b.eval(()=>document.querySelector('.calibration-panel [data-a="close"]').focus());await b.key('Tab','Tab',9);assert.equal(await b.eval(()=>document.querySelector('.calibration-panel').contains(document.activeElement)),true);
      await b.key('Escape','Escape',27);assert.equal(await b.eval(()=>host.calibration.isOpen()),false);await b.cmd('Emulation.clearDeviceMetricsOverride',{});
    });
    assert.deepEqual(b.errors,[]);
  }finally{if(b)await b.close();mock.child.kill();}
});
