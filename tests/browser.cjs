const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const root = path.resolve(__dirname,'..');
const out = process.env.RIKA_SCREENSHOT_DIR || path.join(os.tmpdir(),'rika-quest-qa');
fs.mkdirSync(out,{recursive:true});

// Use the question key only to choose an answer. All progress comes from UI actions.
async function freshPlaythrough(page) {
  const basic=page.locator('[data-start-tier="basic"]:not([data-context])');
  const boss=page.locator('[data-start-tier="boss"]');
  const next=page.locator('[data-next-question]');
  const answerKey=()=>page.evaluate(()=>{
    const b=window.RikaBattle.getBattle(),q=b.questions[b.index];
    return {id:q.id,answer:q.answer,count:q.choices.length};
  });
  const choice=i=>page.locator('[data-choice="'+i+'"]');
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  await page.locator('[data-home-map]').waitFor();
  assert.equal(await page.locator('[data-resume]').count(),0);
  const pick = id => page.locator('button[data-hero-id="'+id+'"]');
  const shownHero = container => page.locator(container+' svg[data-hero-id]').getAttribute('data-hero-id');
  assert.equal(await shownHero('.home-hero'),'aoi');
  assert.equal(await pick('aoi').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('button[data-hero-id]').count(),6);
  for (const id of ['mio','ritsu','nagi']) {
    await pick(id).click();
    assert.equal(await shownHero('.home-hero'),id);
    await page.reload();
    assert.equal(await pick(id).getAttribute('aria-pressed'),'true');
    await page.locator('[data-home-inventory]').click();
    assert.equal(await shownHero('.equipment-preview'),id);
    await page.locator('[data-route="home"]').click();
  }
  await pick('jin').focus();
  await page.keyboard.press('Enter');
  assert.equal(await shownHero('.home-hero'),'jin');
  await page.locator('[data-home-inventory]').click();
  assert.equal(await shownHero('.equipment-preview'),'jin');
  await page.locator('[data-route="home"]').click();
  await page.locator('[data-home-map]').click();
  assert.equal(await page.locator('#grade-tab-3').getAttribute('aria-selected'),'true');
  const second=page.locator('[data-unit-id="g3_u02"]');
  assert.ok(await second.isDisabled(),'next unit should start locked');
  assert.equal(await page.locator('[data-card-unit]').getAttribute('data-card-unit'),'g3_u01');
  const total=await page.evaluate(()=>window.QUESTION_BANK.g3_u01.basic.length);
  const seen=new Set();
  let reviewed=false;
  while(seen.size<total){
    assert.ok(await boss.isDisabled(),'short courses must not unlock the castle early');
    await page.locator('[data-course-limit]').selectOption('5');
    await basic.click();
    assert.equal(await shownHero('.battle-hero'),reviewed ? 'nagi' : 'jin');
    const batch=Math.min(5,total-seen.size);
    let missed;
    for(let i=0;i<batch;i++){
      const q=await answerKey();
      assert.ok(!seen.has(q.id),'short courses repeated '+q.id+' before exhausting the bank');
      seen.add(q.id);
      if(!reviewed && !missed && q.count===4){
        await page.locator('[data-use-item="hint_scroll"]').click();
        assert.equal(await page.locator('[data-choice]:disabled').count(),2);
        await page.locator('[data-choice]:enabled:not([data-choice="'+q.answer+'"])').click();
        missed=q.id;
        const stem=await page.locator('.question-stem').innerText();
        await page.locator('[data-battle-exit]').click();
        await basic.click();
        await page.getByRole('dialog').getByRole('button',{name:'キャンセル'}).click();
        await page.locator('[data-route="home"]').click();
        const readSave = () => page.evaluate(()=>JSON.parse(localStorage.getItem(window.RikaState.KEY)));
        const beforeSwitch = await readSave();
        await pick('nagi').click();
        const expected = {...beforeSwitch,player:{...beforeSwitch.player,heroId:'nagi'}};
        assert.deepEqual(await readSave(),expected,'switching portraits must keep the complete saved adventure');
        await page.reload();
        assert.equal(await pick('nagi').getAttribute('aria-pressed'),'true');
        await page.locator('[data-resume]').click();
        assert.equal(await shownHero('.battle-hero'),'nagi');
        assert.equal(await page.locator('.question-stem').innerText(),stem);
        assert.equal(await page.locator('[data-choice]:disabled').count(),4);
        assert.match(await page.locator('#feedback').innerText(),/✗/);
      }else await choice(q.answer).click();
      await next.click();
    }
    if(missed){
      const retry=await answerKey();
      assert.equal(retry.id,missed);
      assert.equal(await page.locator('[data-choice]:enabled').count(),4,'first-pass hint leaked into the retry');
      await choice(retry.answer).click();
      await next.click();
      reviewed=true;
    }
    await page.getByRole('heading',{name:'クエストクリア！'}).waitFor();
    assert.ok((await page.locator('#app').innerText()).includes('はじめの回答：'+(batch-(missed?1:0))+' / '+batch+'問'));
    await page.locator('[data-result-map]').click();
  }
  assert.ok(reviewed,'expected at least one four-choice question');
  assert.ok(await boss.isEnabled());
  await second.click();
  assert.equal(await page.locator('[data-card-unit]').getAttribute('data-card-unit'),'g3_u02');
  await page.locator('[data-unit-id="g3_u01"]').click();
  await boss.click();
  const lives=await page.locator('.heart:not(.is-empty)').count();
  assert.ok(lives>0);
  for(let i=0;i<lives;i++){
    const q=await answerKey();
    await choice((q.answer+1)%q.count).click();
    await next.click();
  }
  await page.getByRole('heading',{name:'もう一度ちょうせん'}).waitFor();
  await page.locator('[data-result-retry]').click();
  for(let i=0;i<10;i++){
    const q=await answerKey();
    await choice(q.answer).click();
    await next.click();
  }
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-result-map]').click();
  await page.reload();
  await page.locator('[data-home-map]').waitFor();
  assert.equal(await page.locator('[data-resume]').count(),0);
  assert.match(await page.locator('.info-list').innerText(),/ボスとうばつ：1 \/ /);
  await page.locator('[data-mu-open]').click();
  await page.locator('[data-mu-map]').click();
  assert.ok(await boss.isEnabled(),'cleared cave must remain unlocked after reload');
}

async function run() {
  const server=http.createServer((req,res)=>{
    const file=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname === '/' ? '/index.html' : new URL(req.url,'http://localhost').pathname));
    if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
    fs.readFile(file,(error,body)=>{if(error){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',({'.html':'text/html','.css':'text/css','.js':'text/javascript'}[path.extname(file)] || 'application/octet-stream')+'; charset=utf-8');res.end(body);});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined);
  let browser;
  try {
    browser=await chromium.launch({headless:true,executablePath});
    const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const external=[];page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith('http://127.0.0.1:'))external.push(r.url());});
    const local=await browser.newPage({reducedMotion:'reduce'});
    local.on('pageerror',e=>errors.push(e.message));
    local.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url());});
    await local.addInitScript(() => {
      Object.defineProperty(navigator, 'share', {value: undefined, configurable: true});
      Object.defineProperty(navigator, 'clipboard', {
        value: {async writeText(text) { window.copiedGameLink = text; }}, configurable: true
      });
    });
    await freshPlaythrough(local);
    const gameSave = await local.evaluate(() => localStorage.getItem('rika_quest_save_v1'));
    const share = local.getByRole('button', {name: 'リンクをコピー（リカ・クエスト）'});
    await share.focus();
    await share.press('Enter');
    await local.waitForFunction(() => window.copiedGameLink !== undefined);
    assert.equal(await local.evaluate(() => window.copiedGameLink), 'https://manabitane.jp/science-RPG/');
    assert.equal(await local.evaluate(() => localStorage.getItem('rika_quest_save_v1')), gameSave);
    await local.close();
    console.log('PASS fresh UI playthrough: short courses, resume, mastery, boss defeat/retry and reward');
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    await page.locator('[data-home-map]').waitFor();
    await page.screenshot({path:path.join(out,'home-desktop.png'),fullPage:true});
    await page.locator('[data-home-map]').click();
    await page.locator('#grade-tab-3').focus();await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#grade-tab-4').getAttribute('aria-selected'),'true');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'grade-tab-4');
    for(const grade of [3,4,5,6]){
      await page.locator('#grade-tab-'+grade).click();
      assert.equal(await page.locator('[data-grade]').count(),4);
      await page.screenshot({path:path.join(out,'map-grade'+grade+'.png'),fullPage:true});
    }
    await page.evaluate(()=>{window.RikaState.progress('g5_u07').unlocked=true;window.RikaState.get().settings.sound=false;window.RikaBattle.start('g5_u07','basic',{replace:true});});
    assert.equal(await page.evaluate(()=>window.RikaBattle.getBattle().initialCount),23);
    await page.locator('[data-choice]').first().waitFor();
    const first=await page.evaluate(()=>{const q=window.RikaBattle.getBattle().questions[0];return {answer:q.answer,id:q.id,length:q.choices.length};});
    await page.locator('[data-choice="'+((first.answer+1)%first.length)+'"]').click();
    assert.match(await page.locator('#feedback').innerText(),/✗/);
    await page.reload();await page.locator('[data-resume]').click();
    assert.equal(await page.locator('[data-choice]:disabled').count(),first.length);
    assert.equal(await page.evaluate(id=>window.RikaState.get().questionStats[id].seen,first.id),1);
    await page.locator('[data-next-question]').click();
    let attempts=0;
    while(await page.evaluate(()=>!!window.RikaState.get().activeSession)){
      assert.ok(++attempts<50);
      const answer=await page.evaluate(()=>{const b=window.RikaBattle.getBattle();return b.questions[b.index].answer;});
      await page.locator('[data-choice="'+answer+'"]').click();
      await page.locator('[data-next-question]').click();
    }
    assert.equal(await page.evaluate(()=>window.RikaState.progress('g5_u07').basicCleared),true);
    for(const tier of ['boss','bonus']){
      await page.evaluate(t=>window.RikaBattle.start('g5_u07',t,{replace:true}),tier);
      while(await page.evaluate(()=>!!window.RikaState.get().activeSession)){
        const answer=await page.evaluate(()=>{const b=window.RikaBattle.getBattle();return b.questions[b.index].answer;});
        await page.locator('[data-choice="'+answer+'"]').click();await page.locator('[data-next-question]').click();
      }
      await page.locator('[role="dialog"]').waitFor();
      await page.screenshot({path:path.join(out,tier+'-reward.png'),fullPage:true});
      await page.keyboard.press('Escape');assert.equal(await page.locator('[role="dialog"]').count(),0);
    }
    await page.reload();assert.equal(await page.evaluate(()=>window.RikaState.progress('g5_u07').bonusPerfected),true);
    for(const viewport of [{width:1280,height:900},{width:768,height:1024},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      for(const monsterId of ['soltin','myoubaroo','tokerun','rokagaeru','johatsubat']){
        await page.evaluate(id=>window.RikaBattle.start('g5_u07','basic',{replace:true,monsterId:id,limit:5}),monsterId);
        const geometry=await page.evaluate(()=>{const enemy=document.querySelector('[data-enemy-art] svg').getBoundingClientRect(),stage=document.querySelector('[data-battle-stage]').getBoundingClientRect();return {w:enemy.width,h:enemy.height,x:enemy.x,y:enemy.y,stage:{x:stage.x,y:stage.y,w:stage.width,h:stage.height}};});
        assert.ok(geometry.w>=100&&geometry.h>=80,monsterId);
        assert.ok(geometry.y>=geometry.stage.y&&geometry.y+geometry.h<=geometry.stage.y+geometry.stage.h,monsterId);
        const pixels=await page.evaluate(async()=>{const svg=document.querySelector('[data-enemy-art] svg');const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));await img.decode();const c=document.createElement('canvas');c.width=220;c.height=180;const x=c.getContext('2d');x.drawImage(img,0,0,220,180);const p=x.getImageData(0,0,220,180).data;let n=0;for(let i=3;i<p.length;i+=4)if(p[i]>20)n++;return n;});
        assert.ok(pixels>1000,monsterId+' must have visible SVG pixels');
        await page.screenshot({path:path.join(out,monsterId+'-'+viewport.width+'.png'),fullPage:true});
      }
      for(const tier of ['boss','bonus']){
        await page.evaluate(t=>window.RikaBattle.start('g5_u07',t,{replace:true}),tier);
        assert.ok(await page.locator('.battle-topbar').evaluate(e=>[...e.children].every(child=>child.getBoundingClientRect().right<=e.getBoundingClientRect().right+1)),'battle label overflow');
        await page.screenshot({path:path.join(out,tier+'-'+viewport.width+'.png'),fullPage:true});
      }
      for(const tab of ['equipment','companions','monsters','notebook']){
        await page.evaluate(t=>window.RikaApp.showInventory(t),tab);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tab+' overflow');
        await page.screenshot({path:path.join(out,tab+'-'+viewport.width+'.png'),fullPage:true});
      }
      await page.evaluate(()=>window.RikaApp.showMap(4));
      await page.screenshot({path:path.join(out,'map4-'+viewport.width+'.png'),fullPage:true});
      const mapOverflow=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,items:[...document.querySelectorAll('body *')].filter(e=>!e.closest('.map-shell') && e.getBoundingClientRect().right>innerWidth+1).slice(0,12).map(e=>[e.tagName,e.className,e.getBoundingClientRect().width])}));
      assert.ok(mapOverflow.scroll<=mapOverflow.width+1,'map overflow '+JSON.stringify(mapOverflow));
    }
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>{window.RikaBattle.start('g5_u07','basic',{replace:true});const b=window.RikaBattle.getBattle(),q=window.QUESTION_BANK.g5_u07.basic.find(q=>q.diagramKey);b.questions[0]=window.RikaBattle.prepareQuestion(q);window.RikaState.get().activeSession=JSON.parse(JSON.stringify(b));window.RikaBattle.resume();});
    assert.equal(await page.locator('.question-diagram svg').count(),1);await page.screenshot({path:path.join(out,'meniscus-mobile.png'),fullPage:true});
    const beforeHint=await page.locator('[data-choice]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().width));
    await page.locator('[data-use-item="hint_scroll"]').click();
    assert.equal(await page.locator('[data-choice]:disabled').count(),2);
    assert.deepEqual(await page.locator('[data-choice]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().width)),beforeHint);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(()=>{window.RikaState.get().settings.motion=true;window.RikaState.save();});
    const oldStage=await page.locator('[data-battle-stage]').elementHandle();
    const answer=await page.evaluate(()=>window.RikaBattle.getBattle().questions[0].answer);
    await page.locator('[data-choice="'+answer+'"]').click();
    assert.equal(await page.locator('.enemy-bar [role="progressbar"]').getAttribute('aria-valuenow'),'4');
    assert.equal(await page.locator('.enemy-bar [role="progressbar"]').getAttribute('aria-valuemax'),'5');
    assert.equal(await page.locator('.enemy-bar [role="progressbar"]').evaluate(e=>e.style.getPropertyValue('--value')),'80%');
    assert.equal(await page.locator('.spark').count()>0,true);
    await page.locator('[data-next-question]').click();assert.ok(await oldStage.evaluate(e=>e.isConnected));
    const ruby=await page.evaluate(()=>{const text=window.RikaUI.renderFurigana('子{葉|は} 体温');window.RikaState.get().settings.furigana=false;return {text,off:window.RikaUI.renderFurigana('子葉')};});
    assert.match(ruby.text,/<ruby>子葉<rt>しよう/);assert.equal(ruby.off,'子葉');
    await page.evaluate(()=>{window.RikaState.get().settings.furigana=true;window.RikaApp.showHome();});
    await page.locator('[data-mu-open]').click();
    assert.equal(await page.locator('[data-mu-start]').count(),0);
    await page.screenshot({path:path.join(out,'mu-locked.png'),fullPage:true});
    // Seed only the all-caves prerequisite for the twelve endgame quests.
    await page.evaluate(()=>{for(const u of window.CURRICULUM)window.RikaState.progress(u.unitId).basicCleared=true;window.RikaState.save();});
    await page.reload();
    await page.locator('[data-mu-open]').click();
    assert.equal(await page.locator('[data-mu-start]').count(),12);
    assert.equal(await page.locator('[data-mu-start]:disabled').count(),4);
    await page.locator('[data-mu-domain="energy"]').focus();await page.keyboard.press('Enter');
    assert.equal(await page.locator('[data-mu-quest]').count(),3);
    assert.equal(await page.locator('[data-mu-domain="energy"]').getAttribute('aria-pressed'),'true');
    await page.locator('[data-mu-domain="all"]').click();
    await page.evaluate(()=>window.RikaMu.start('salt_lab',true));assert.equal(await page.evaluate(()=>window.RikaMu.getSession()),null);
    async function answerMu(wrong=false){
      const q=await page.evaluate(()=>{const q=window.RikaMu.getStep();return {type:q.type,answer:q.answer};});
      if(q.type==='number')await page.locator('[data-mu-number]').fill(String(q.answer+(wrong?1:0)));
      if(q.type==='evidence')for(const id of q.answer)await page.locator('[data-mu-evidence="'+id+'"]').check();
      if(q.type==='classify')for(const [id,value] of Object.entries(q.answer))await page.locator('[data-mu-field="'+id+'"][value="'+value+'"]').check();
      if(q.type==='order')for(let target=0;target<q.answer.length;target++){
        let from=await page.evaluate(id=>window.RikaMu.getSession().draft.order.indexOf(id),q.answer[target]);
        while(from>target){await page.locator('[data-mu-move="'+from+'"][data-direction="-1"]').click();from--;}
      }
      await page.locator('[data-mu-form] button[type="submit"]').click();
      assert.match(await page.locator('[data-mu-feedback]').innerText(),wrong?/✗/:/✓/);
      assert.equal(await page.locator('[data-mu-form] button[type="submit"]').isDisabled(),true);
    }
    for(const viewport of [{width:1280,height:900},{width:768,height:1024},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      assert.equal(await page.evaluate(()=>scrollY),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Mu menu overflow');
      await page.screenshot({path:path.join(out,'mu-map-'+viewport.width+'.png'),fullPage:true});
      const questIds=await page.evaluate(()=>window.RikaMuData.quests.map(q=>q.id));
      for(const id of questIds){
        await page.locator('[data-mu-start="'+id+'"]').click();
        const middle=await page.evaluate(id=>window.RikaMuData.quests.find(q=>q.id===id).level==='middle',id);
        assert.equal(await page.locator('[data-mu-primer]').count(),middle?1:0);
        let count=0;
        while(await page.evaluate(()=>window.RikaMu.getSession().phase!=='result')){
          assert.ok(++count<15);
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Mu workspace overflow: '+id);
          const stage=await page.evaluate(()=>window.RikaMu.getSession().index);
          await page.screenshot({path:path.join(out,'mu-'+id+'-'+viewport.width+'-'+stage+'.png'),fullPage:true});
          const wrong=id==='crystal_gate'&&viewport.width===1280&&count===1;
          if(count===1)await page.locator('[data-mu-note]').fill('水の量と温度を分けて考える。');
          await answerMu(wrong);
          if(wrong){
            const seed=await page.evaluate(()=>window.RikaMu.getSession().seed);
            await page.reload();await page.locator('[data-mu-resume]').click();
            assert.equal(await page.evaluate(()=>window.RikaMu.getSession().seed),seed);
            assert.match(await page.locator('[data-mu-feedback]').innerText(),/✗/);
            assert.equal(await page.locator('[data-mu-note]').inputValue(),'水の量と温度を分けて考える。');
          }
          await page.locator('[data-mu-next]').click();
        }
        assert.equal(await page.evaluate(id=>window.RikaState.get().mu.progress[id].cleared,id),true);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Mu result overflow');
        await page.screenshot({path:path.join(out,'mu-result-'+id+'-'+viewport.width+'.png'),fullPage:true});
        await page.locator('[data-mu-menu]').click();
      }
    }
    await page.reload();await page.locator('[data-mu-open]').click();
    assert.equal(await page.locator('[data-mu-badge]').count(),12);
    assert.equal(await page.evaluate(()=>Object.values(RikaState.get().mu.progress).every(p=>p.badged)),true);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('PASS browser UI, responsive SVG pixel checks, resume, rewards, ruby, Mu inquiry workflows, file:// and offline requests');
    console.log('Screenshots: '+out);
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
