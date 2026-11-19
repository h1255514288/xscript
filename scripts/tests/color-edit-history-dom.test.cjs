/* Real Edge/Chrome, synthetic PNGs: recover edits through the actual colour toolbar. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const cdp=require('./cdp.cjs'),CHROME=cdp.find();
function startMock(){
  const child=spawn(process.env.PYTHON||'python3',['-u','-c','import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'],{cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
  const port=new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('mock timeout '+err)),5000);child.stderr.on('data',b=>err+=b);child.once('exit',code=>{clearTimeout(timer);reject(Error('mock exit '+code+err));});child.stdout.on('data',b=>{out+=b;if(out.includes('\n')){clearTimeout(timer);resolve(Number(out.trim()));}});});
  return {child,port};
}
test('colour edit history restores real PNG samples, protects sources and fits narrow viewports',{skip:!CHROME,timeout:60000+cdp.LAUNCH_BUDGET_MS},async t=>{
  const mock=startMock();let b;
  try{
    b=await cdp.launch(CHROME);await b.goto('http://127.0.0.1:'+await mock.port+'/tools/ui/color.html?plug=FindColors');
    await b.waitFor(()=>typeof host!=='undefined'&&host.assets&&host.calibration);
    const click=selector=>b.eval(selector=>{const e=document.querySelector(selector);if(!e||e.disabled)throw Error('Unavailable '+selector);e.focus();e.click();},selector);
    const dialog=async value=>{await b.waitFor(()=>!!document.querySelector('.xs-dialog-backdrop'));await b.eval(value=>document.querySelector('.xs-dialog input').value=value,value);await click('.xs-dialog [data-a="ok"]');await b.waitFor(()=>!document.querySelector('.xs-dialog-backdrop'));};
    await b.eval(async()=>{
      const original=fetch;window.__calls=[];window.fetch=(input,options={})=>{const url=new URL(typeof input==='string'?input:input.url,location.href),method=options.method||'GET';__calls.push({url:url.href,method});if(url.origin!==location.origin||method!=='GET')throw Error('Unexpected request');return original(input,options);};
      if(!(await fetch('/status')).ok)throw Error('Local mock status unavailable');
      const canvas=document.createElement('canvas');canvas.width=160;canvas.height=120;const ctx=canvas.getContext('2d');ctx.fillStyle='#102030';ctx.fillRect(0,0,160,120);ctx.fillStyle='#405060';ctx.fillRect(95,75,20,20);
      const slots=Array(9).fill(null);slots[0]={x:10,y:10,color:'#102030',diff:'#010203'};slots[3]={x:100,y:80,color:'#405060',diff:'#112233'};
      window.__asset={format:'xscript-vision-asset',version:1,id:'history-fixture',name:'颜色编辑示例',createdAt:1794300000000,updatedAt:1794300000000,plugin:'FindColors',codeStyle:'xscript',
        source:{image:'source',label:'synthetic PNG',capturedAt:null},selection:null,images:[{key:'source',width:160,height:120,png:canvas.toDataURL('image/png')}],config:{slots,rect:[0,0,160,120],diff:.98,ori:7,space:3,all:true}};
      await host.applyAsset(__asset);
    });
    const baseline=await b.eval(()=>host.plugin.saveState());
    await t.test('actual toolbar reverses pixel resampling and clear without restoring results or similarity',async()=>{
      assert.equal(await b.eval(()=>document.querySelector('[data-a="undo-edit"]').disabled&&document.querySelector('[data-a="redo-edit"]').disabled),true);
      await click('.slot[data-k="0"] [data-a="edit"]');await dialog('100,80');
      await b.waitFor(()=>host.plugin.saveState().slots[0].x===100);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState().slots[0]),{x:100,y:80,color:'#405060',diff:'#010203'});
      await click('[data-a="undo-edit"]');assert.deepEqual(await b.eval(()=>host.plugin.saveState()),baseline);
      await click('[data-a="redo-edit"]');assert.equal(await b.eval(()=>host.plugin.saveState().slots[0].x),100);
      await click('[data-a="reset"]');assert.equal(await b.eval(()=>host.plugin.saveState().slots.filter(Boolean).length),0);
      await click('[data-a="undo-edit"]');assert.equal(await b.eval(()=>host.plugin.saveState().slots[0].x),100);
      await b.eval(async()=>{host.vision=async()=>({points:[[100,80]],truncated:false,ms:1});await host.plugin.test();});
      assert.equal(await b.eval(()=>!document.querySelector('[data-part="summary"]').hidden),true);
      await click('[data-a="undo-edit"]');assert.equal(await b.eval(()=>document.querySelector('[data-part="summary"]').hidden),true);
      await b.eval(()=>{const el=document.querySelector('#fc-diff');el.value='.73';el.dispatchEvent(new Event('input'));});
      await click('[data-a="redo-edit"]');assert.equal(await b.eval(()=>host.plugin.saveState().diff),.73);
      assert.equal(await b.eval(()=>document.querySelector('[data-part="summary"]').hidden),true);
    });
    await t.test('desktop themes and 320/390px toolbar controls stay visible and keyboard focus is clear',async()=>{
      for(const[width,theme]of[[1440,'light'],[1440,'dark'],[390,'light'],[320,'dark']]){
        await b.cmd('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:1000,deviceScaleFactor:1,mobile:false});
        const measured=await b.eval(theme=>{localStorage.setItem('xs-theme',theme);XS.theme.apply();const el=document.querySelector('.color-edit-history');el.scrollIntoView({block:'center'});el.querySelector('button:not(:disabled)').focus();const r=el.getBoundingClientRect();return {width:innerWidth,scroll:document.documentElement.scrollWidth,left:r.left,right:r.right,controls:[...el.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height};})};},theme);
        assert.ok(measured.scroll<=width+1&&measured.left>=0&&measured.right<=width);
        assert.ok(measured.controls.every(r=>r.left>=0&&r.right<=width&&r.height>=28));
        if(process.env.XS_COLOR_HISTORY_SHOT){const shot=await b.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.XS_COLOR_HISTORY_SHOT.replace(/\.png$/,'-'+width+'-'+theme+'.png'),Buffer.from(shot.data,'base64'));}
      }
    });
    await t.test('compare group deletion can be recovered, asset reload clears both histories',async()=>{
      await b.eval(async()=>{const groups=[__asset.config.slots,Array(9).fill(null)];groups[1][2]={x:3,y:4,color:'#ABCDEF',diff:'#000000'};await host.applyAsset({...__asset,id:'history-compare',plugin:'CompareColors',config:{groups,active:1,diff:.9,sim:.75}});});
      const before=await b.eval(()=>host.plugin.saveState());
      await click('.group-tab [data-a="del"]');assert.equal(await b.eval(()=>host.plugin.saveState().groups.length),1);
      await click('[data-a="undo-edit"]');assert.deepEqual(await b.eval(()=>host.plugin.saveState()),before);
      await click('[data-a="redo-edit"]');assert.equal(await b.eval(()=>host.plugin.saveState().groups.length),1);
      await b.eval(async()=>host.applyAsset(__asset));
      assert.equal(await b.eval(()=>document.querySelector('[data-a="undo-edit"]').disabled&&document.querySelector('[data-a="redo-edit"]').disabled),true);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),baseline);
      const network=await b.eval(()=>({calls:__calls,origin:location.origin}));assert.ok(network.calls.length>0);assert.ok(network.calls.every(c=>c.method==='GET'&&new URL(c.url).origin===network.origin));
    });
    assert.deepEqual(b.errors,[]);
  }finally{if(b)await b.close();mock.child.kill();}
});
