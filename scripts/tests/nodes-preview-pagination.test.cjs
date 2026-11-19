/* Real browser + synthetic tree: inspect every snapshot match without changing the query. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const cdp=require('./cdp.cjs'),CHROME=cdp.find();

function startMock(){
  const child=spawn(process.env.PYTHON||'python3',['-u','-c','import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'],{cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
  const port=new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('mock timeout '+err)),5000);child.stderr.on('data',b=>{err+=b;});child.once('exit',code=>{clearTimeout(timer);reject(Error('mock exit '+code+err));});child.stdout.on('data',b=>{out+=b;if(out.includes('\n')){clearTimeout(timer);resolve(Number(out.trim()));}});});
  return {child,port};
}

test('snapshot match pages and large-tree location keep query state intact',{skip:!CHROME,timeout:90000+cdp.LAUNCH_BUDGET_MS},async t=>{
  const mock=startMock();let b;
  try{
    b=await cdp.launch(CHROME);
    await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.__nodeRequests=[];window.__fixtureSize=45;
      const original=fetch.bind(window);window.fetch=(url,options={})=>{
        __nodeRequests.push({url:String(url),method:options.method||'GET',body:options.body});
        if(String(url).startsWith('/ui-tree')){
          const children=Array.from({length:__fixtureSize},(_,i)=>({path:'0/'+i,text:'Node '+i,type:'android.widget.TextView',rect:{l:10,t:10,r:100,b:100},children:[]}));
          return Promise.resolve(new Response(JSON.stringify({width:1080,height:2400,roots:[{path:'0',type:'android.widget.FrameLayout',rect:{l:0,t:0,r:1080,b:2400},children}]}),{headers:{'Content-Type':'application/json'}}));
        }
        if(String(url)==='/eval'){
          if(window.__evalMode==='hold')return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));
          if(window.__evalMode==='fail')return Promise.resolve(new Response(JSON.stringify({ok:false,error:'合成查询失败'}),{status:503,headers:{'Content-Type':'application/json'}}));
          return Promise.resolve(new Response(JSON.stringify({ok:true,result:JSON.stringify([['0/10',10,10,100,100,'','Node 10','','android.widget.TextView']])}),{headers:{'Content-Type':'application/json'}}));
        }
        return original(url,options);
      };
    `});
    await b.goto('http://127.0.0.1:'+await mock.port+'/tools/ui/nodes.html');
    const click=id=>b.eval(id=>{const e=document.getElementById(id);if(!e)throw Error('Missing '+id);e.click();},id);
    const text=id=>b.eval(id=>document.getElementById(id)?.textContent,id);
    const code=()=>b.eval(()=>document.getElementById('node-code').value);
    const waitTree=()=>b.waitFor(()=>document.querySelectorAll('#node-tree .node-row').length>0&&!document.getElementById('node-take').disabled);
    const condition=(field,part,value)=>b.eval((field,part,value)=>{const row=document.querySelector('.node-condition[data-field="'+field+'"]'),e=row.querySelector(part==='enabled'?'input[type=checkbox]':':scope > input');if(part==='enabled')e.checked=value;else e.value=value;e.dispatchEvent(new Event(part==='enabled'?'change':'input'));},field,part,value);
    const allTextViews=()=>b.eval(()=>{
      for(const row of document.querySelectorAll('.node-condition')){
        const e=row.querySelector('input[type=checkbox]');e.checked=row.dataset.field==='type';e.dispatchEvent(new Event('change'));
      }
    });
    const prepare=async()=>{await click('node-reset');await allTextViews();};
    await waitTree();await b.eval(()=>document.querySelector('#node-tree [data-path="0/0"]').click());
    await t.test('all 45 matches can be inspected across bounded result pages',async()=>{
      await prepare();const original=await code(),requests=await b.eval(()=>__nodeRequests.length);
      assert.match(await text('node-preview-summary'),/45 个节点/);
      assert.match(await text('node-preview-range'),/1[–-]20.*45/);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-preview-list button').length),20);
      assert.equal(await b.eval(()=>document.getElementById('node-preview-previous').disabled),true);
      await b.eval(()=>document.getElementById('node-preview-next').focus());
      assert.equal(await b.eval(()=>document.activeElement?.id),'node-preview-next');
      await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13});
      await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      await b.waitFor(()=>/21[–-]40/.test(document.getElementById('node-preview-range').textContent));
      assert.match(await text('node-preview-range'),/21[–-]40.*45/);
      assert.match(await b.eval(()=>document.querySelector('#node-preview-list button').textContent),/Node 20/);
      await b.eval(()=>document.querySelector('#node-preview-list button').click());
      assert.equal(await b.eval(()=>document.querySelector('#node-tree .located').dataset.path),'0/20');
      assert.equal(await code(),original,'locating a result does not replace the selected query');
      await click('node-preview-next');assert.match(await text('node-preview-range'),/41[–-]45.*45/);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-preview-list button').length),5);
      assert.equal(await b.eval(()=>document.getElementById('node-preview-next').disabled),true);
      await click('node-preview-previous');assert.match(await text('node-preview-range'),/21[–-]40/);
      assert.equal(await b.eval(()=>__nodeRequests.length),requests,'paging and locating never request the device');
    });
    await t.test('changed conditions, zero matches and unsupported filters reset page controls',async()=>{
      await prepare();await click('node-preview-next');
      await condition('text','enabled',true);await condition('text','value','Node 44');
      assert.match(await text('node-preview-range'),/1[–-]1.*1/);
      assert.equal(await b.eval(()=>document.getElementById('node-preview-pager').hidden),true);
      await condition('text','value','Missing node');assert.match(await text('node-preview-summary'),/0 个节点/);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-preview-list button').length),0);
      assert.equal(await b.eval(()=>document.getElementById('node-preview-pager').hidden),true);
      await b.eval(()=>{const e=document.getElementById('node-relation');e.value='parent';e.dispatchEvent(new Event('change'));});
      assert.match(await text('node-preview-summary'),/未计算/);
      assert.equal(await b.eval(()=>document.getElementById('node-preview-pager').hidden),true);
    });
    await t.test('large-tree match location exposes a temporary path and an explicit return to all nodes',async()=>{
      await click('node-reset');await b.eval(()=>{__fixtureSize=2105;document.getElementById('node-take').click();});await waitTree();
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-tree .node-row').length),2000);
      await condition('text','value','Node 2104');
      const original=await code(),requests=await b.eval(()=>__nodeRequests.length);
      assert.match(await text('node-preview-summary'),/1 个节点/);
      await b.eval(()=>document.querySelector('#node-preview-list button').click());
      assert.equal(await b.eval(()=>document.querySelector('#node-tree .located')?.dataset.path),'0/2104');
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-tree .node-row').length),2);
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),false);
      assert.match(await text('node-tree-count'),/2 \/ 2106/);
      assert.equal(await code(),original);
      if(process.env.XS_NODE_PREVIEW_SHOT){const shot=await b.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.XS_NODE_PREVIEW_SHOT.replace(/\.png$/,'-location.png'),Buffer.from(shot.data,'base64'));}
      await click('node-location-clear');
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),true);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-tree .node-row').length),2000);
      assert.equal(await code(),original);
      assert.equal(await b.eval(()=>__nodeRequests.length),requests);
    });
    await t.test('temporary location range clears on search, selection and snapshot refresh',async()=>{
      const locate=()=>b.eval(()=>document.querySelector('#node-preview-list button').click());
      await locate();await b.eval(()=>{const e=document.getElementById('node-filter');e.value='Node 15';e.dispatchEvent(new Event('input'));});
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),true);
      await locate();await b.eval(()=>document.querySelector('#node-tree [data-path="0"]').click());
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),true);
      await b.eval(()=>{const e=document.getElementById('node-filter');e.value='Node 0';e.dispatchEvent(new Event('input'));document.querySelector('#node-tree [data-path="0/0"]').click();});
      await condition('text','value','Node 2104');await locate();await click('node-take');await waitTree();
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),true);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-tree .node-row').length),2000);
    });
    const locateLast=async()=>{
      await click('node-reset');await condition('text','value','Node 2104');
      await b.eval(()=>document.querySelector('#node-preview-list button').click());
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),false);
    };
    await t.test('online query exits temporary location and shows the current match paths',async()=>{
      await locateLast();await b.eval(()=>{__evalMode='success';});await click('node-try');
      await b.waitFor(()=>document.querySelectorAll('#node-matches button').length===1&&!document.getElementById('node-try').disabled);
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),true);
      assert.equal(await b.eval(()=>document.getElementById('node-only-matches').checked),true);
      assert.equal(await b.eval(()=>document.querySelector('#node-tree [data-path="0/10"]')!==null),true);
      assert.equal(await b.eval(()=>document.querySelector('#node-tree [data-path="0/2104"]')!==null),false);
      assert.match(await code(),/text\('Node 2104'\)/,'online result does not overwrite the query');
    });
    await t.test('failed online query also exits temporary location and preserves the query',async()=>{
      await locateLast();await b.eval(()=>{__evalMode='fail';});await click('node-try');
      await b.waitFor(()=>document.getElementById('node-try-result').classList.contains('error'));
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),true);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-tree .node-row').length),2000);
      assert.match(await code(),/text\('Node 2104'\)/);
    });
    await t.test('stopping an online query cannot restore the old temporary location range',async()=>{
      await locateLast();await b.eval(()=>{__evalMode='hold';});await click('node-try');await click('node-cancel');
      assert.equal(await b.eval(()=>document.getElementById('node-location-filter').hidden),true);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-tree .node-row').length),2000);
      assert.match(await code(),/text\('Node 2104'\)/);
    });
    await t.test('mobile and dark layouts keep result paging and return control accessible',async()=>{
      await b.eval(()=>{__fixtureSize=45;document.getElementById('node-take').click();});await waitTree();
      await b.eval(()=>document.querySelector('#node-tree [data-path="0/0"]').click());await prepare();
      for(const [name,width,height] of [['light',1440,960],['dark',1280,900],['narrow',390,844]]){
        await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
        await b.eval(dark=>{localStorage.setItem('xs-theme',dark?'dark':'light');XS.theme.apply();document.getElementById('node-preview').scrollIntoView({block:'center'});},name==='dark');
        assert.equal(await b.eval(()=>document.documentElement.scrollWidth<=innerWidth+1),true,name+' no page overflow');
        assert.equal(await b.eval(()=>{const r=document.getElementById('node-preview-next').getBoundingClientRect();return r.width>0&&r.right<=innerWidth&&r.left>=0;}),true,name+' paging visible');
        if(process.env.XS_NODE_PREVIEW_SHOT){const shot=await b.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.XS_NODE_PREVIEW_SHOT.replace(/\.png$/,'-'+name+'.png'),Buffer.from(shot.data,'base64'));}
      }
    });
    const writes=await b.eval(()=>__nodeRequests.filter(r=>r.method!=='GET'));
    assert.equal(writes.length,3,'only the three explicit synthetic online tests use POST');
    assert.equal(writes.every(r=>r.url==='/eval'&&JSON.parse(r.body).code.includes('find_all')&&!/\.click\(|\.long_click\(/.test(JSON.parse(r.body).code)),true,'all synthetic eval calls are read-only queries');
    assert.deepEqual(b.errors,[]);
  }finally{if(b)await b.close();mock.child.kill();}
});
