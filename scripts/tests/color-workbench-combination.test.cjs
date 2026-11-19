/* Real browser, local PNGs and IndexedDB: point edits + calibration + portable assets. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const cdp=require('./cdp.cjs'),CHROME=cdp.find();

function startMock(){
  const child=spawn(process.env.PYTHON||'python3',['-u','-c','import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'],{cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
  const port=new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('mock timeout '+err)),5000);child.stderr.on('data',b=>{err+=b;});child.once('exit',code=>{clearTimeout(timer);reject(Error('mock exit '+code+err));});child.stdout.on('data',b=>{out+=b;if(out.includes('\n')){clearTimeout(timer);resolve(Number(out.trim()));}});});
  return {child,port};
}

test('point editor, anchor, calibration and asset library compose without device writes',{skip:!CHROME,timeout:90000+cdp.LAUNCH_BUDGET_MS},async t=>{
  const mock=startMock();let b;
  try{
    b=await cdp.launch(CHROME);await b.goto('http://127.0.0.1:'+await mock.port+'/tools/ui/color.html?plug=FindColors');
    await b.waitFor(()=>typeof host!=='undefined'&&host.assets&&host.calibration);
    const click=s=>b.eval(s=>{const e=document.querySelector(s);if(!e||e.disabled)throw Error('missing or disabled '+s);e.focus();e.click();},s);
    const dialog=async(ok=true,value)=>{
      await b.waitFor(()=>!!document.querySelector('.xs-dialog-backdrop'));
      if(value!==undefined)await b.eval(v=>{document.querySelector('.xs-dialog input').value=v;},value);
      await click('.xs-dialog [data-a="'+(ok?'ok':'cancel')+'"]');
      await b.waitFor(()=>!document.querySelector('.xs-dialog-backdrop'));
    };
    await b.eval(async()=>{
      const original=window.fetch;window.__calls=[];
      window.fetch=(url,opts={})=>{__calls.push([String(url),opts.method||'GET']);return original(url,opts);};
      const png=(base,button)=>{const c=document.createElement('canvas');c.width=160;c.height=120;const x=c.getContext('2d');x.fillStyle=base;x.fillRect(0,0,160,120);x.fillStyle=button;x.fillRect(95,75,20,20);return c.toDataURL('image/png');};
      const slots=Array(9).fill(null);slots[1]={x:10,y:10,color:'#102030',diff:null};slots[3]={x:100,y:80,color:'#405060',diff:'#112233'};
      await host.applyAsset({format:'xscript-vision-asset',version:1,id:'combined-fixture',name:'离线采样示例',createdAt:1794300000000,updatedAt:1794300000000,
        plugin:'FindColors',codeStyle:'xscript',source:{image:'base',label:'synthetic fixture PNG',capturedAt:null},selection:null,
        images:[{key:'base',width:160,height:120,png:png('#102030','#405060')},{key:'other',width:160,height:120,png:png('#122531','#425561')}],
        config:{slots,rect:[0,0,160,120],diff:.9876,ori:7,space:3,all:true}});
    });
    const initial=await b.eval(()=>host.plugin.saveState());
    await t.test('coordinate editing samples the frozen PNG, retains tolerance and updates anchor offsets',async()=>{
      assert.match(await b.eval(()=>document.querySelector('.slot[data-k="3"] .point-label').textContent),/\(90, 70\)/);
      await click('.slot[data-k="3"] [data-a="anchor"]');
      await b.waitFor(()=>/基准点/.test(document.querySelector('.slot[data-k="1"] .point-label').textContent));
      await click('.slot[data-k="1"] [data-a="edit"]');await dialog(true,'102,82');
      await b.waitFor(()=>host.plugin.saveState().slots[1].x===102);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState().slots[1]),{x:102,y:82,color:'#405060',diff:'#112233'});
      assert.match(await b.eval(()=>document.querySelector('.slot[data-k="3"] .point-label').textContent),/\(-92, -72\)/);
      assert.match(await b.eval(()=>host.plugin.code('xscript')),/102,82,#405060-#112233\|10,10,#102030/);
      assert.match(await b.eval(()=>host.plugin.code('ascript')),/102,82,#405060-#112233\|10,10,#102030/);
    });
    await t.test('cancel and invalid edits keep the configuration and all nine slots',async()=>{
      const before=await b.eval(()=>host.plugin.saveState());
      await click('.slot[data-k="1"] [data-a="edit"]');await dialog(false);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),before);
      await click('.slot[data-k="1"] [data-a="edit"]');await dialog(true,'160,2');
      await b.waitFor(()=>document.querySelector('#xs-toast')?.textContent.includes('非负整数'));
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),before);
      assert.equal(await b.eval(()=>document.querySelectorAll('[data-part="slots"] .slot').length),9);
    });
    await t.test('calibration samples both asset images; partial cancellation is nonmutating',async()=>{
      const before=await b.eval(()=>host.plugin.saveState());
      await click('#btn-calibration');await b.waitFor(()=>host.calibration.isOpen());
      await click('.calibration-panel [data-a="preview"]');
      await b.waitFor(()=>document.querySelectorAll('.calibration-row').length===2);
      await click('.calibration-panel [data-a="apply"]');await dialog(false);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),before);
      await click('.calibration-panel [data-a="apply"]');await dialog();
      await b.waitFor(()=>!document.querySelector('.calibration-panel [data-a="undo"]').disabled);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState().slots.filter(Boolean).map(s=>s.diff)),['#020501','#020501']);
      await click('.calibration-panel [data-a="close"]');
    });
    let saved;
    await t.test('saving and reopening a calibrated asset preserves point order, colour, diff and settings',async()=>{
      saved=await b.eval(()=>host.plugin.saveState());
      await click('#btn-assets');await b.waitFor(()=>host.assets.isOpen()&&!document.querySelector('.vision-assets [data-a="close"]').disabled);
      await click('.vision-assets [data-a="save-current"]');await dialog(true,'校准后点组');
      await b.waitFor(()=>document.querySelector('.vision-assets [data-part="status"]').textContent.includes('已保存资产'));
      const stored=await b.eval(async()=>{const library=await XS_VISION_ASSETS.openLibrary();return await library.list();});
      assert.equal(stored.length,1);assert.deepEqual(stored[0].config,saved);
      const beforeCancel=await b.eval(()=>host.plugin.saveState());
      await click('.asset-list .asset-card button');await dialog(false);
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),beforeCancel);
      await click('.asset-list .asset-card button');await dialog();await b.waitFor(()=>!host.assets.isOpen());
      assert.deepEqual(await b.eval(()=>host.plugin.saveState()),saved);
      assert.equal(await b.eval(()=>host.tab.local),true);
      assert.equal(await b.eval(()=>host.tab.sourceMetadata.label),'synthetic fixture PNG');
      await click('#btn-calibration');await b.waitFor(()=>host.calibration.isOpen());
      assert.equal(await b.eval(()=>document.querySelector('.calibration-panel [data-a="undo"]').disabled),true,'old undo cannot overwrite a reopened asset');
      await click('.calibration-panel [data-a="close"]');
      assert.deepEqual(saved.rect,initial.rect);assert.equal(saved.ori,initial.ori);assert.equal(saved.diff,initial.diff);
      assert.equal(await b.eval(()=>__calls.filter(c=>!c[0].startsWith('/status')).length),0,'editing, calibration and persistence are entirely local');
    });
    await t.test('changing recognition parameters clears completed results and late replies without replacing focused controls',async()=>{
      const results=await b.eval(async()=>{
        const source=await host.buildAsset('result regression');
        const originalVision=host.vision;const scenarios=[];
        const response=op=>op==='find_colors'?{points:[[102,82]],ms:1}:op==='compare_colors'?{match:true,hits:2,need:2,details:[{x:102,y:82,expected:'#405060',actual:'#405060',ok:true}],ms:1}
          :op==='ocr'?{lines:[{text:'fixture',rect:[1,1,9,9],confidence:.9}],ms:1}:{hits:[{rect:[0,0,4,4],center_x:2,center_y:2,confidence:.99}],ms:1};
        const fixture=(id)=>({...source,id:'regression-'+id,plugin:id,config:id==='FindColors'?source.config
          :id==='CompareColors'?{groups:[source.config.slots],active:0,diff:.98,sim:1}
          :id==='FindImages'?{tpls:[{image:source.source.image,rect:[0,0,4,4],name:'fixture.png'}],rect:[0,0,160,120],confidence:.9,rgb:false,ori:2,all:false,scale:false,scaleMin:.5,scaleMax:2}
          :{rect:[0,0,160,120],engine:'mlkit',pattern:'',confidence:0,binary:false,threshold:128}});
        const controls={FindColors:[['#fc-diff','.8','input'],['#fc-ori','2','change'],['#fc-space','2','input'],['#fc-all','0','change']],
          CompareColors:[['#cc-diff','.8','input'],['#cc-sim','.7','input']],
          FindImages:[['#fi-conf','.8','input'],['#fi-rgb','1','change'],['#fi-ori','7','change'],['#fi-all','1','change'],['#fi-scale','1','change'],['#fi-smin','.75','input'],['#fi-smax','1.5','input']],
          Ocr:[['#oc-pattern','fixture','input'],['#oc-conf','.6','input'],['#oc-bin','1','change'],['#oc-th','130','input']]};
        const hasResult=()=>!!document.querySelector('#plug-panel .res-summary:not([hidden])');
        try{
          for(const id of Object.keys(controls)){
            await host.applyAsset(fixture(id));const p=host.plugin;
            for(const [selector,value,type] of controls[id]){
              host.vision=async req=>response(req.op);await p.test();
              if(!hasResult())throw Error(id+' missing completed result');
              const field=document.querySelector(selector);field.focus();field.value=value;field.dispatchEvent(new Event(type));
              if(!field.isConnected||document.activeElement!==field)throw Error(id+' lost focused control '+selector);
              if(hasResult())throw Error(id+' kept old result '+selector);
              if(document.querySelector('.slot.pass,.group-tab .dot.ok'))throw Error(id+' kept old green marker');
              scenarios.push(id+selector);
            }
            let finish;host.vision=req=>new Promise(resolve=>{finish=()=>resolve(response(req.op));});
            const running=p.test();await new Promise(resolve=>setTimeout(resolve,0));
            const [selector,,type]=controls[id][0],field=document.querySelector(selector),old=field.value;
            field.value=id==='Ocr'?'changed':'.55';field.dispatchEvent(new Event(type));
            field.value=old;field.dispatchEvent(new Event(type));finish();await running;
            if(hasResult())throw Error(id+' revived stale result after settings changed back');
          }
        }finally{host.vision=originalVision;await host.applyAsset(source);}
        return scenarios;
      });
      assert.equal(results.length,17);
    });
    await t.test('new point controls remain visible in desktop themes and a 390px viewport',async()=>{
      for(const [width,height,theme] of [[1440,960,'light'],[1440,960,'dark'],[390,844,'light']]){
        await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
        await b.eval(theme=>{localStorage.setItem('xs-theme',theme);XS.theme.apply();document.querySelector('.slot[data-k="1"]').scrollIntoView({block:'center'});},theme);
        assert.equal(await b.eval(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
        assert.equal(await b.eval(()=>{const el=document.querySelector('.slot[data-k="1"]'),r=el.getBoundingClientRect();return el.scrollWidth<=el.clientWidth+1&&r.left>=0&&r.right<=innerWidth;}),true);
        if(process.env.XS_COLOR_SHOT){const shot=await b.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.XS_COLOR_SHOT.replace(/\.png$/,'-'+(width===390?'mobile':theme)+'.png'),Buffer.from(shot.data,'base64'));}
      }
    });
    assert.deepEqual(b.errors,[]);
  }finally{if(b)await b.close();mock.child.kill();}
});
