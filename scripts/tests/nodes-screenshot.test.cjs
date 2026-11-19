/* Real browser + local mock: screenshots must decode and use the frozen tree's pixel coordinates. */
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const cdp=require('./cdp.cjs'),CHROME=cdp.find();

function startMock(){
  const child=spawn(process.env.PYTHON||'python3',['-u','-c','import sys,threading;sys.path.insert(0,"scripts");from mock_device import serve;s=serve();print(s.server_address[1],flush=True);threading.Event().wait()'],{cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
  const port=new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('mock timeout '+err)),5000);child.stderr.on('data',b=>{err+=b;});child.once('exit',code=>{clearTimeout(timer);reject(Error('mock exit '+code+err));});child.stdout.on('data',b=>{out+=b;if(out.includes('\n')){clearTimeout(timer);resolve(Number(out.trim()));}});});
  return {child,port};
}

test('node screenshots reject corrupt and rotated frames and release obsolete image loads',{skip:!CHROME,timeout:90000+cdp.LAUNCH_BUDGET_MS},async t=>{
  const mock=startMock();let b;
  try{
    b=await cdp.launch(CHROME);
    await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.__createdURLs=[];window.__revokedURLs=[];
      const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
      URL.createObjectURL=blob=>{const url=create(blob);__createdURLs.push(url);return url;};
      URL.revokeObjectURL=url=>{__revokedURLs.push(url);return revoke(url);};
    `});
    await b.goto('http://127.0.0.1:'+await mock.port+'/tools/ui/nodes.html');
    const click=id=>b.eval(id=>document.getElementById(id).click(),id);
    const waitTree=()=>b.waitFor(()=>document.querySelectorAll('#node-tree .node-row').length>0&&!document.getElementById('node-take').disabled);
    const waitShot=()=>b.waitFor(()=>!document.getElementById('node-shot').hidden&&document.getElementById('node-shot').complete&&/节点截图/.test(document.getElementById('node-shot-state').textContent));
    await waitTree();await waitShot();
    await b.eval(()=>{
      window.__nativeFetch=window.fetch;window.__screenKind='native';
      window.__makeScreen=async(width,height,color)=>{const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;canvas.getContext('2d').fillStyle=color;canvas.getContext('2d').fillRect(0,0,width,height);return new Promise(resolve=>canvas.toBlob(resolve,'image/png'));};
      window.fetch=async(url,options)=>{
        if(String(url).startsWith('/screen?')&&__screenKind!=='native'){
          const blob=__screenKind==='broken'?new Blob(['invalid PNG'],{type:'image/png'}):await __makeScreen(__screenKind==='rotated'?2400:1080,__screenKind==='rotated'?1080:2400,__screenKind==='blue'?'#1234ff':'#ff4321');
          return new Response(blob,{headers:{'Content-Type':'image/png'}});
        }
        if(String(url)==='/eval')return new Response(JSON.stringify({ok:true,result:'[["1/0/3",80,980,1000,1110,"","登录","","android.widget.Button"]]'}),{headers:{'Content-Type':'application/json'}});
        return __nativeFetch(url,options);
      };
      document.querySelector('#node-tree [data-path="1/0/3"]').click();
    });
    await t.test('a decoded full-size frame remains selectable and has a correctly placed node box',async()=>{
      assert.deepEqual(await b.eval(()=>{const e=document.getElementById('node-shot');return [e.naturalWidth,e.naturalHeight];}),[1080,2400]);
      assert.equal(await b.eval(()=>document.getElementById('node-box').hidden),false);
      await b.eval(()=>{const img=document.getElementById('node-shot'),r=img.getBoundingClientRect();img.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height*700/2400}));});
      assert.match(await b.eval(()=>document.getElementById('node-code').value),/com.demo.app:id\/user/);
    });
    for(const kind of ['broken','rotated'])await t.test(kind+' tree frame disables point picking while preserving the tree and conditions',async()=>{
      const before=await b.eval(()=>document.getElementById('node-code').value);
      await b.eval(kind=>{__screenKind=kind;document.getElementById('node-take').click();},kind);await waitTree();
      await b.waitFor(()=>/无法解码|尺寸.*不一致/.test(document.getElementById('node-shot-state').textContent));
      assert.equal(await b.eval(()=>document.getElementById('node-shot').hidden),true);
      assert.equal(await b.eval(()=>document.getElementById('node-box').hidden),true);
      assert.equal(await b.eval(()=>document.getElementById('node-pick-panel').hidden),true);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-tree .node-row').length),7);
      assert.equal(await b.eval(()=>document.getElementById('node-code').value),before);
      assert.equal(await b.eval(()=>__revokedURLs.includes(__createdURLs.at(-1))),true,'rejected image URL released');
    });
    for(const kind of ['broken','rotated'])await t.test(kind+' online frame keeps read-only query results without drawing old coordinates',async()=>{
      await b.eval(kind=>{__screenKind=kind;},kind);
      await click('node-try');await b.waitFor(()=>/找到 1 个|匹配 1 个/.test(document.getElementById('node-try-result').textContent));
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-matches button').length),1);
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-hits .node-hit').length),0);
      assert.match(await b.eval(()=>document.getElementById('node-try-result').textContent),kind==='broken'?/无法解码/:/尺寸.*不一致/);
      assert.doesNotMatch(await b.eval(()=>document.getElementById('node-try-result').textContent),/截图已刷新/);
      assert.equal(await b.eval(()=>document.getElementById('node-box').hidden),true);
      if(kind==='rotated'&&process.env.XS_NODE_SCREENSHOT_SHOT){
        for(const [name,width,height] of [['light',1440,960],['dark',1280,900],['narrow',390,844]]){
          await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
          await b.eval(dark=>{localStorage.setItem('xs-theme',dark?'dark':'light');XS.theme.apply();},name==='dark');
          assert.equal(await b.eval(()=>document.documentElement.scrollWidth<=innerWidth+1),true,name+' error state has no horizontal overflow');
          for(const id of ['node-tree','node-take','node-try']){
            await b.eval(id=>document.getElementById(id).scrollIntoView({block:'center',inline:'nearest'}),id);
            assert.equal(await b.eval(id=>{const e=document.getElementById(id),r=e.getBoundingClientRect();return !e.disabled&&r.width>0&&r.height>0&&r.top<innerHeight&&r.bottom>0&&e.contains(document.elementFromPoint(r.left+r.width/2,Math.max(0,Math.min(innerHeight-1,r.top+r.height/2))));},id),true,name+' '+id+' remains accessible');
          }
          await b.eval(()=>window.scrollTo(0,0));
          const shot=await b.cmd('Page.captureScreenshot',{format:'png'});
          fs.writeFileSync(process.env.XS_NODE_SCREENSHOT_SHOT.replace(/\.png$/,'-'+name+'.png'),Buffer.from(shot.data,'base64'));
          if(name==='narrow'){
            await b.eval(()=>document.getElementById('node-try-result').scrollIntoView({block:'center'}));
            const detail=await b.cmd('Page.captureScreenshot',{format:'png'});
            fs.writeFileSync(process.env.XS_NODE_SCREENSHOT_SHOT.replace(/\.png$/,'-'+name+'-detail.png'),Buffer.from(detail.data,'base64'));
          }
        }
        await b.cmd('Emulation.clearDeviceMetricsOverride',{});await b.eval(()=>window.scrollTo(0,0));
      }
    });
    await t.test('a delayed old decode cannot replace a newer frame and all abandoned URLs are released',async()=>{
      await b.eval(()=>{
        window.__decode=HTMLImageElement.prototype.decode;window.__defer=true;
        HTMLImageElement.prototype.decode=function(){const decoded=__decode.call(this);if(__defer&&this.src.startsWith('blob:')){__defer=false;window.__delayedURL=this.src;return new Promise((resolve,reject)=>{window.__releaseOld=()=>decoded.then(resolve,reject);});}return decoded;};
        __screenKind='red';document.getElementById('node-take').click();
      });
      await b.waitFor(()=>typeof __releaseOld==='function');
      await b.eval(()=>{__screenKind='blue';document.getElementById('node-take').click();});await waitTree();await waitShot();
      const current=await b.eval(()=>document.getElementById('node-shot').src);
      await b.eval(async()=>{__releaseOld();await new Promise(resolve=>setTimeout(resolve,50));HTMLImageElement.prototype.decode=__decode;});
      assert.equal(await b.eval(()=>document.getElementById('node-shot').src),current);
      assert.equal(await b.eval(()=>__revokedURLs.includes(__delayedURL)),true);
      assert.equal(await b.eval(()=>__createdURLs.filter(url=>!__revokedURLs.includes(url)).length),1,'only displayed image owns a live URL');
    });
    await t.test('an aborted old screen response cannot allocate or display an image after the next capture',async()=>{
      await b.eval(async()=>{
        const original=window.fetch,blob=await __makeScreen(1080,2400,'#22ff44');
        let held=false;
        window.fetch=(url,options)=>{if(String(url).startsWith('/screen?')&&!held){held=true;return new Promise(resolve=>{window.__releaseScreen=()=>resolve(new Response(blob));});}return original(url,options);};
        window.__restoreFetch=()=>{window.fetch=original;};
        document.getElementById('node-take').click();
      });
      await b.waitFor(()=>typeof __releaseScreen==='function');
      await click('node-take');await waitTree();await waitShot();
      const state=await b.eval(()=>[document.getElementById('node-shot').src,__createdURLs.length]);
      await b.eval(async()=>{__releaseScreen();await new Promise(resolve=>setTimeout(resolve,50));__restoreFetch();});
      assert.deepEqual(await b.eval(()=>[document.getElementById('node-shot').src,__createdURLs.length]),state);
    });
    await t.test('editing conditions cancels a pending online decode and its late result stays cleared',async()=>{
      await b.eval(()=>{
        window.__decode=HTMLImageElement.prototype.decode;window.__defer=true;
        HTMLImageElement.prototype.decode=function(){const decoded=__decode.call(this);if(__defer&&this.src.startsWith('blob:')){__defer=false;window.__cancelledURL=this.src;return new Promise((resolve,reject)=>{window.__releaseTest=()=>decoded.then(resolve,reject);});}return decoded;};
        document.getElementById('node-try').click();
      });
      await b.waitFor(()=>typeof __releaseTest==='function');
      await b.eval(()=>{
        const input=document.querySelector('.node-condition[data-field="id"] > input');input.value='changed';input.dispatchEvent(new Event('input'));
      });
      await b.waitFor(()=>__revokedURLs.includes(__cancelledURL));
      await b.eval(async()=>{__releaseTest();await new Promise(resolve=>setTimeout(resolve,50));HTMLImageElement.prototype.decode=__decode;});
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-matches button,#node-hits .node-hit').length),0);
      assert.equal(await b.eval(()=>document.getElementById('node-try').disabled),false);
      assert.match(await b.eval(()=>document.getElementById('node-code').value),/id\('changed'\)/);
      await click('node-reset');
    });
    for(const action of ['node-cancel','node-reset'])await t.test(action+' releases a pending online image and ignores its eventual decode',async()=>{
      const before=await b.eval(()=>document.getElementById('node-code').value);
      await b.eval(()=>{
        window.__decode=HTMLImageElement.prototype.decode;window.__defer=true;
        HTMLImageElement.prototype.decode=function(){const decoded=__decode.call(this);if(__defer&&this.src.startsWith('blob:')){__defer=false;window.__cancelledURL=this.src;return new Promise((resolve,reject)=>{window.__releaseTest=()=>decoded.then(resolve,reject);});}return decoded;};
        window.__releaseTest=null;document.getElementById('node-try').click();
      });
      await b.waitFor(()=>typeof __releaseTest==='function');await click(action);
      await b.waitFor(()=>__revokedURLs.includes(__cancelledURL));
      await b.eval(async()=>{__releaseTest();await new Promise(resolve=>setTimeout(resolve,50));HTMLImageElement.prototype.decode=__decode;});
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-matches button,#node-hits .node-hit').length),0);
      assert.equal(await b.eval(()=>document.getElementById('node-try').disabled),false);
      assert.equal(await b.eval(()=>document.getElementById('node-code').value),before);
      assert.match(await b.eval(()=>document.getElementById('node-try-result').textContent),action==='node-cancel'?/已停止等待/:/已重置测试/);
    });
    await t.test('a matching online frame draws query boxes and replaces the previous image URL',async()=>{
      const old=await b.eval(()=>document.getElementById('node-shot').src);
      await click('node-try');await b.waitFor(()=>/截图已刷新/.test(document.getElementById('node-try-result').textContent));
      assert.equal(await b.eval(()=>document.querySelectorAll('#node-hits .node-hit').length),1);
      assert.equal(await b.eval(old=>__revokedURLs.includes(old),old),true);
      assert.equal(await b.eval(()=>__createdURLs.filter(url=>!__revokedURLs.includes(url)).length),1);
    });
    assert.deepEqual(b.errors,[]);
  }finally{if(b)await b.close();mock.child.kill();}
});
