(function(){
  'use strict';
  const $=id=>document.getElementById(id), KEY='rea-gostop-v1';
  const NAMES=['나','다솜','마루'], TYPES={gwang:'광',animal:'열끗',ribbon:'띠',pi:'피'};
  const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let settings={speed:850,difficulty:'normal',sound:true,hints:true};
  let stats={played:0,wins:0,points:0,round:1,nextStarter:0,carryMultiplier:1}, game, accounted=false;
  let aiTimer=null, toastTimer=null, modalKind='',resultShown=false, recommended=null, audio=null;
  let onlineMode=false;
  let restored=false, storageAvailable=true;
  let dealShown=false, dealState=null, dealGeneration=0;
  const dealTimers=new Set(), dealFlights=new Set();
  let aiScene=null,lastReplay=null,sceneGeneration=0,aiWatchPaused=false;
  const turnFlights=new Set();
  try{
    const data=JSON.parse(localStorage.getItem(KEY)||'null');
    if(data){loadData(data);restored=true;}
  }catch(e){console.warn('저장 복구:',e.message);}
  if(!game)game=new GoStop.Game({players:3,difficulty:settings.difficulty});

  function loadData(data){
    if(data.version!==1)throw Error('지원하지 않는 저장 형식입니다.');
    const candidate=GoStop.Game.from(data.game);
    const st=data.stats;
    if(!st||['played','wins','points','round'].some(k=>!Number.isSafeInteger(st[k]))||st.played<0||st.wins<0||st.wins>st.played||st.round<1)throw Error('기록 형식이 올바르지 않습니다.');
    game=candidate;stats={played:st.played,wins:st.wins,points:st.points,round:st.round,nextStarter:Number.isInteger(st.nextStarter)&&st.nextStarter>=0&&st.nextStarter<candidate.players?st.nextStarter:(candidate.result?.nextStarter??candidate.starter??0),carryMultiplier:st.carryMultiplier===2||st.carryMultiplier===undefined&&candidate.nextCarryMultiplier===2?2:1};
    const cfg=data.settings||{};
    settings={speed:[400,850,1500].includes(cfg.speed)?cfg.speed:850,difficulty:['easy','normal'].includes(cfg.difficulty)?cfg.difficulty:'normal',sound:cfg.sound===true,hints:cfg.hints!==false};
    accounted=data.accounted===true;
    dealShown=data.dealShown!==false;
  }
  function packageData(){return {version:1,game:game.snapshot(),stats,settings,accounted,dealShown};}
  function save(){if(onlineMode)return;try{localStorage.setItem(KEY,JSON.stringify(packageData()));storageAvailable=true;}catch(e){if(storageAvailable)toast('브라우저 저장 공간을 사용할 수 없습니다. 설정에서 게임 저장 파일을 내려받으세요.');storageAvailable=false;}}
  function toast(message){$('toast').textContent=message;$('toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),3000);}
  function sound(event='play'){
    if(!settings.sound)return;
    try{
      audio=audio||new (window.AudioContext||window.webkitAudioContext)();audio.resume();
      if(event==='deal'){
        const buffer=audio.createBuffer(1,Math.floor(audio.sampleRate*.045),audio.sampleRate),data=buffer.getChannelData(0);
        for(let i=0;i<data.length;i++)data[i]=(Math.random()*2-1)*(1-i/data.length)**3;
        const noise=audio.createBufferSource(),filter=audio.createBiquadFilter(),gain=audio.createGain();
        noise.buffer=buffer;filter.type='highpass';filter.frequency.value=1100;gain.gain.value=.22;
        noise.connect(filter);filter.connect(gain);gain.connect(audio.destination);noise.start();return;
      }
      const o=audio.createOscillator(),g=audio.createGain();o.connect(g);g.connect(audio.destination);o.type='sine';o.frequency.setValueAtTime(event==='win'?660:330,audio.currentTime);o.frequency.exponentialRampToValueAtTime(event==='win'?990:180,audio.currentTime+.11);g.gain.setValueAtTime(.045,audio.currentTime);g.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.15);o.start();o.stop(audio.currentTime+.17);
    }catch(e){/* Audio is optional. */}
  }
  function card(c,{disabled=true,action='',extra='',monthLabel=false}={}){
    return `<button type="button" class="card ${extra}" data-card="${c.id}" ${action?`data-action="${action}"`:''} ${disabled?'disabled':''} title="${escape(c.name)}" aria-label="${escape(c.name)}"><img src="assets/cards/${c.id}.svg?v=hwatu-20261210b" alt="${escape(c.name)}" draggable="false">${monthLabel?`<span class="hand-month" aria-hidden="true">${c.bonus?'보너스':c.m+'월'}</span>`:''}</button>`;
  }
  function orderedHand(){return [...game.hands[0]].sort((a,b)=>(a.m||99)-(b.m||99)||a.id.localeCompare(b.id));}
  function counts(p){return game.getScore?game.getScore(p):GoStop.score(game.captured[p]);}
  function remaining(p){return game.hands[p].length+(game.blanks?.[p]||0);}
  function effectiveKind(c,p){return c.id==='9-0'&&game.sakeAsPi?.[p]?'pi':c.t;}
  function capturedPiles(p){
    const s=counts(p),owner=p===0?'내가':`${NAMES[p]}${p===1?'이':'가'}`;
    const groups=Object.keys(TYPES).map(t=>{
      const cs=game.captured[p].filter(c=>effectiveKind(c,p)===t);
      const faces=cs.map(c=>`<img class="pile-face" data-card="${c.id}" src="assets/cards/${c.id}.svg?v=hwatu-20261210b" alt="${escape(c.name)}" title="${escape(c.name)}" draggable="false">`).join('');
      return `<span class="cap-group${cs.length?'':' empty'}" data-type="${t}" aria-label="${owner} 먹은 ${TYPES[t]} ${cs.length}장"><span class="cap-tag"><i></i>${TYPES[t]}<b>${s.counts[t]}</b></span><span class="cap-strip">${faces}</span></span>`;
    }).join('');
    return `<div class="capture-bar" data-player="${p}" role="button" tabindex="0" title="${owner} 먹은 패 ${game.captured[p].length}장 · 눌러서 크게 보기" aria-label="${owner} 먹은 패 ${game.captured[p].length}장 · 누르면 크게 봅니다"><div class="cap-head"><span class="bar-title">${owner} 먹은 패<b class="bar-total">${game.captured[p].length}장</b></span><button type="button" class="bar-zoom" data-player="${p}" aria-label="${owner} 먹은 패 크게 보기">크게 보기</button></div><div class="cap-groups">${groups}</div></div>`;
  }
  function fitCaptureBars(){
    if(window.innerWidth<700)return;
    document.querySelectorAll('.capture-bar .cap-groups').forEach(groups=>{
      const items=[...groups.children].filter(n=>n.classList.contains('cap-group'));
      if(items.length<2)return;
      groups.style.removeProperty('--pile-overlap');
      const card=groups.querySelector('.cap-strip .pile-face');
      const cardW=card?card.getBoundingClientRect().width:20;
      const maxOverlap=Math.max(6,Math.round(cardW-6));
      const rows=()=>new Set(items.map(n=>Math.round(n.getBoundingClientRect().top))).size;
      let guard=0;
      while(rows()>1&&guard<10){
        const current=parseFloat(getComputedStyle(groups).getPropertyValue('--pile-overlap'))||10;
        if(current>=maxOverlap)break;
        groups.style.setProperty('--pile-overlap',Math.min(maxOverlap,current+2)+'px');
        guard++;
      }
    });
  }
  function prepareDeal(){
    if(dealShown)return;
    const untouched=game.turnCount===0&&!game.lastPlayed&&!game.pending&&!game.shakes.some(Boolean);
    if(!untouched){dealShown=true;return;}
    dealState={phase:'ready',progress:0,total:0,seats:Array(game.players).fill(0),field:0,
      initialDeck:game.deck.length+game.hands.flat().length+game.table.length+game.captured.flat().length};
  }
  function compactCard(c){
    if(!c)return '';
    if(c.id==='bomb')return '폭탄패';
    if(c.bonus)return `보너스 ${c.pi}피`;
    const tag={hongdan:'홍단',cheongdan:'청단',chodan:'초단',godori:'열끗'};
    return `${c.m}월 ${tag[c.tag]||TYPES[c.t]||''}`;
  }
  function cancelAITurn(clearRecord=true){
    clearTimeout(aiTimer);sceneGeneration++;
    for(const flight of turnFlights){flight.animation.cancel();flight.node.remove();}turnFlights.clear();
    document.querySelectorAll('.capture-arriving').forEach(n=>n.classList.remove('capture-arriving'));
    aiScene=null;if(clearRecord)lastReplay=null;
  }
  function recordOrigins(trace){
    const origins=new Map();
    document.querySelectorAll('#field .card,.pile-face,#drawnCard img[data-card]').forEach(n=>{
      const r=n.getBoundingClientRect();if(r.width&&r.height)origins.set(n.dataset.card,{left:r.left,top:r.top,width:r.width,height:r.height});
    });
    return origins;
  }
  function flyTurnCard(c,origin,target,token){
    if(!origin||!target||token!==sceneGeneration)return;
    const end=target.getBoundingClientRect();if(!end.width||!end.height)return;
    const node=document.createElement('div');node.className='turn-flight';node.setAttribute('aria-hidden','true');
    node.style.width=end.width+'px';node.style.height=end.height+'px';
    const img=document.createElement('img');img.src=`assets/cards/${c.id}.svg?v=hwatu-20261210b`;img.alt='';node.append(img);document.body.append(node);
    target.classList.add('capture-arriving');
    const finish=`translate(${end.left}px,${end.top}px) scale(1,1)`;
    const begin=`translate(${origin.left}px,${origin.top}px) scale(${origin.width/end.width},${origin.height/end.height})`;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animation=node.animate([{transform:reduced?finish:begin,opacity:.5},{transform:finish,opacity:1}],{duration:reduced?140:350,easing:'cubic-bezier(.18,.7,.3,1)',fill:'forwards'});
    const flight={node,animation};turnFlights.add(flight);
    animation.finished.then(()=>{if(token===sceneGeneration){target.classList.remove('capture-arriving');sound('deal');}}).catch(()=>{}).finally(()=>{node.remove();turnFlights.delete(flight);});
  }
  function renderTurnReplay(){
    const trace=aiScene?.trace||lastReplay,stage=aiScene?.stages[aiScene.index];
    $('gameTable').classList.toggle('showing-ai',!!aiScene);
    $('aiWatchControls').hidden=!aiScene;
    document.querySelectorAll('.opponent').forEach((n,i)=>n.classList.toggle('ai-active',!!aiScene&&i+1===aiScene.trace.player));
    const played=stage?.playedCards||trace?.playedCards||[],drawn=stage?stage.drawn:trace?.drawn;
    const extra=stage?.extras||(trace?[...(trace.bonuses||[]),...played.slice(1)]:[]);
    const face=(c,id)=>`<div class="replay-face" id="${id}">${c?`<img data-card="${c.id}" src="assets/cards/${c.id}.svg?v=hwatu-20261210b" alt="${escape(c.name)}">`:'<span class="replay-placeholder">아직<br>공개되지 않음</span>'}</div>`;
    const summary=stage?.text||(trace?(trace.after.phase==='choose'?'가져갈 바닥패를 고르는 중입니다.':trace.action==='shake'?'같은 월 세 장을 공개했습니다.':`${trace.gained.length}장 가져옴${trace.left.length?' · 바닥에 남은 패 있음':''}`):'상대가 내고 뒤집는 패를 여기서 확인하세요.');
    $('drawnCard').innerHTML=`<div class="replay-header">${trace?(aiScene?'지금: ':'방금: ')+NAMES[trace.player]:'진행하는 패'}</div><div class="replay-pair"><div class="replay-slot"><strong>${stage?.playedLabel||'낸 패'}</strong>${face(played[0],'replayPlayed')}<div class="replay-name">${escape(compactCard(played[0]))}</div></div><div class="replay-slot"><strong>뒤집은 패</strong>${face(drawn,'replayDraw')}<div class="replay-name">${escape(compactCard(drawn))}</div></div></div><div class="replay-extra">${[...new Map(extra.filter(c=>c.id!==played[0]?.id&&c.id!==drawn?.id).map(c=>[c.id,c])).values()].map(c=>`<img data-card="${c.id}" src="assets/cards/${c.id}.svg?v=hwatu-20261210b" alt="${escape(c.name)}" title="${escape(c.name)}">`).join('')}</div><div class="replay-summary">${escape(summary)}</div>`;
    if(dealState)return;
    if(aiScene){
      $('turnBanner').textContent=stage.text;$('myTurn').hidden=true;
      $('aiWatchStep').textContent=`${NAMES[trace.player]} · ${aiScene.index+1}/${aiScene.stages.length}${aiWatchPaused?' · 멈춤':''}`;
      $('aiWatchPause').textContent=aiWatchPaused?'계속':'일시정지';
      for(const id of ['newButton','threeMode','twoMode','hintButton','sortButton'])$(id).disabled=true;
      document.querySelectorAll('.capture-pile,.pile-zoom').forEach(n=>n.disabled=true);
      $('bombButton').hidden=true;$('shakeButton').hidden=true;
      for(const id of stage.matches||[])$('field').querySelector(`[data-card="${id}"]`)?.classList.add('ai-match');
      $('fieldHint').textContent=stage.kind==='result'?'먹은 패가 상대의 칸으로 이동합니다':'노란 테두리: 같은 월의 바닥패';
      if(stage.consumed)$('deckCount').textContent=trace.before.deck.length-stage.consumed;
      if(stage.kind==='played')$('replayPlayed').classList.add('is-revealing');
      if(stage.kind==='draw')$('replayDraw').classList.add('is-revealing');
    }
    if(trace&&(!aiScene||stage.kind==='result'))for(const c of trace.gained){
      const root=trace.player===0?$('myCaptured'):$('opponents').children[trace.player-1];
      root?.querySelector(`.pile-face[data-card="${c.id}"]`)?.classList.add('recent-capture');
    }
  }
  function scheduleAIStage(){
    clearTimeout(aiTimer);if(!aiScene||aiWatchPaused||$('modal').open)return;
    const stage=aiScene.stages[aiScene.index],base=Math.max(360,Math.round(settings.speed*.9));
    const duration=stage.kind==='result'?Math.max(base,500):base;
    aiTimer=setTimeout(nextAIStage,duration);
  }
  function showAIStage(index){
    if(!aiScene)return;
    const origins=recordOrigins(aiScene.trace);aiScene.index=index;
    const stage=aiScene.stages[index];aiScene.showAfter=stage.kind==='result';render();
    const trace=aiScene.trace,token=sceneGeneration;
    if(stage.kind==='played'){
      const actor=$('opponents').children[trace.player-1];
      const source=actor?.querySelector('.mini-back')?.getBoundingClientRect();
      const origin=source?.width?source:actor?.querySelector('.avatar')?.getBoundingClientRect();
      if(stage.playedCards[0])flyTurnCard(stage.playedCards[0],origin,$('replayPlayed').querySelector('img'),token);
    }else if(stage.kind==='draw'){
      flyTurnCard(stage.drawn,$('gameTable').querySelector('.card-back').getBoundingClientRect(),$('replayDraw').querySelector('img'),token);
    }else if(stage.kind==='result'){
      for(const c of trace.gained){
        const root=trace.player===0?$('myCaptured'):$('opponents').children[trace.player-1];
        const target=root?.querySelector(`.pile-face[data-card="${c.id}"]`);
        flyTurnCard(c,origins.get(c.id)||origins.get(trace.drawn?.id)||$('replayPlayed').getBoundingClientRect(),target,token);
      }
      for(const c of trace.left){const target=$('field').querySelector(`[data-card="${c.id}"]`);flyTurnCard(c,origins.get(c.id)||$('replayDraw').getBoundingClientRect(),target,token);}
    }
    scheduleAIStage();
  }
  function nextAIStage(){
    clearTimeout(aiTimer);if(!aiScene)return;
    if(aiScene.index+1<aiScene.stages.length)showAIStage(aiScene.index+1);else finishAITurn();
  }
  function finishAITurn(){
    if(!aiScene)return;const after=aiScene.afterGame,trace=aiScene.trace;
    cancelAITurn(false);game=after;lastReplay=trace;settle();
  }
  function beginAITurn(){
    if(aiScene||dealState||$('modal').open||game.turn===0)return;
    try{
      const preview=GoStop.Game.from(game.snapshot());
      const trace=GoStopReplay.observe(preview,()=>preview.aiMove());
      sceneGeneration++;aiScene={trace,afterGame:preview,stages:GoStopReplay.stages(trace),index:0,showAfter:false};
      showAIStage(0);
    }catch(e){toast(e.message);}
  }
  function prepareLaunch(){
    if(restored&&dealShown){
      dealState={phase:'launch',progress:0,total:0,seats:Array(game.players).fill(0),field:0,
        initialDeck:game.players===3?51:50};
    }else prepareDeal();
  }
  function cancelDeal(){
    dealGeneration++;for(const t of dealTimers)clearTimeout(t);dealTimers.clear();
    for(const f of dealFlights){f.animation.cancel();f.node.remove();}dealFlights.clear();dealState=null;
    $('gameTable').classList.remove('is-dealing');$('dealPanel').classList.remove('dealing','launch');$('dealPanel').hidden=true;const dOn=$('dealOnline');if(dOn){dOn.hidden=false;dOn.disabled=false;}
  }
  function renderDeal(){
    const running=dealState?.phase==='running';
    $('dealPanel').hidden=!dealState;
    for(const id of ['newButton','threeMode','twoMode','settingsButton','rulesButton','allCardsButton'])$(id).disabled=running;
    if(!dealState)return;
    const launch=dealState.phase==='launch';
    $('dealPanel').classList.toggle('launch',launch);
    $('dealPanel').classList.toggle('dealing',running);
    $('dealTitle').textContent=running?`패 나누는 중 · ${dealState.progress}/${dealState.total}`:launch?'새 판을 나눠볼까요?':'패부터 나눠볼까요?';
    $('dealCopy').textContent=launch?'새 판은 패를 나누는 장면부터 시작합니다. 저장된 이전 판을 이어할 수도 있습니다.':'빈 판에서 손패와 바닥패를 차례로 나눕니다.';
    $('dealStart').textContent=launch?'새 판 패 나누기':'패 나누기';
    $('dealResume').hidden=!launch;$('dealResume').textContent=game.phase==='ended'?'이전 결과 보기':'이전 판 이어하기';
    $('dealStart').hidden=running;$('dealSkip').hidden=!running;$('dealSound').checked=settings.sound;
    const dealOnline=$('dealOnline');if(dealOnline){dealOnline.hidden=running;dealOnline.disabled=running;}
    $('hintButton').disabled=true;$('sortButton').disabled=true;$('bombButton').hidden=true;$('shakeButton').hidden=true;
    $('myScore').textContent='0';$('myGo').textContent='';$('myTurn').hidden=true;
    document.querySelectorAll('.opponent .score strong').forEach(n=>n.textContent='0');
    $('myCount').textContent=`손패 ${dealState.seats[0]}장`;
    document.querySelectorAll('.opponent .player-head small').forEach((n,i)=>n.textContent=`AI · ${dealState.seats[i+1]}장`);
    $('fieldHint').textContent=running?'바닥패를 차례로 펼칩니다':'패 나누기를 눌러 시작하세요';
    $('turnBanner').textContent=running?'착, 착, 착… 패를 나누고 있습니다':'준비되면 패를 나눠 한 판을 시작하세요';
    $('deckCount').textContent=dealState.initialDeck-dealState.progress;
    document.querySelectorAll('#myHand .card,#field .card').forEach(n=>{n.disabled=true;n.setAttribute('aria-hidden','true');});
  }
  function dealItems(){
    const items=[],n=Math.max(...game.hands.map(h=>h.length));
    for(let i=0;i<n;i++)for(let off=0;off<game.players;off++){
      const seat=(game.starter+off)%game.players,c=(seat===0?orderedHand():game.hands[seat])[i];if(!c)continue;
      const target=seat===0?$(`myHand`).querySelector(`[data-card="${c.id}"]`):$('opponents').children[seat-1]?.querySelectorAll('.mini-back')[i];
      if(target)items.push({target,c,seat,back:seat!==0});
    }
    for(const c of game.table){const target=$('field').querySelector(`[data-card="${c.id}"]`);if(target)items.push({target,c,field:true});}
    for(let seat=0;seat<game.players;seat++)for(const c of game.captured[seat]){
      const target=seat===0?$('myCaptured').querySelector('.capture-bar'):$('opponents').children[seat-1]?.querySelector('.capture-bar');
      if(target)items.push({target,c,seat,capture:true});
    }
    return items;
  }
  function flyDealCard(item,token){
    if(token!==dealGeneration||dealState?.phase!=='running')return;
    const origin=$('gameTable').querySelector('.card-back').getBoundingClientRect();
    let target=item.target.getBoundingClientRect();
    if(!target.width||!target.height){
      const avatar=$('opponents').children[item.seat-1]?.querySelector('.avatar').getBoundingClientRect();
      if(!avatar)return;target={left:avatar.left+avatar.width/2-7,top:avatar.top+avatar.height/2-11,width:14,height:22};
    }
    if(item.capture)target={left:target.left+target.width/2-18,top:target.top-14,width:36,height:54};
    const node=document.createElement('div');node.className=`deal-flight${item.back?' deal-back':''}`;
    node.setAttribute('aria-hidden','true');node.style.width=target.width+'px';node.style.height=target.height+'px';
    if(!item.back){const img=document.createElement('img');img.src=`assets/cards/${item.c.id}.svg?v=hwatu-20261210b`;img.alt='';node.append(img);}
    document.body.append(node);
    const end=`translate(${target.left}px,${target.top}px) rotate(0deg) scale(1,1)`;
    const start=`translate(${origin.left}px,${origin.top}px) rotate(-12deg) scale(${origin.width/target.width},${origin.height/target.height})`;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animation=node.animate([{transform:reduced?end:start,opacity:.3},{transform:end,opacity:1}],{duration:reduced?120:220,easing:'cubic-bezier(.18,.7,.3,1)',fill:'forwards'});
    const flight={node,animation};dealFlights.add(flight);
    animation.finished.then(()=>{
      if(token!==dealGeneration||!dealState)return;
      item.target.classList.add('deal-arrived','deal-landing');item.target.removeAttribute('aria-hidden');
      dealState.progress++;if(item.field)dealState.field++;else if(!item.capture)dealState.seats[item.seat]++;
      sound('deal');renderDeal();
    }).catch(()=>{}).finally(()=>{node.remove();dealFlights.delete(flight);});
  }
  function beginDeal(){
    if(dealState?.phase!=='ready'||$('modal').open)return;
    settings.sound=$('dealSound').checked;
    if(settings.sound)try{audio=audio||new (window.AudioContext||window.webkitAudioContext)();audio.resume();}catch(e){}
    const items=dealItems(),token=++dealGeneration;dealState.phase='running';dealState.total=items.length;
    clearTimeout(aiTimer);renderDeal();save();
    const schedule=(callback,delay)=>{const t=setTimeout(()=>{dealTimers.delete(t);callback();},delay);dealTimers.add(t);};
    items.forEach((item,i)=>schedule(()=>flyDealCard(item,token),180+i*115));
    schedule(()=>{if(token===dealGeneration)finishDeal();},180+Math.max(0,items.length-1)*115+500);
  }
  function finishDeal(){
    if(!dealState)return;cancelDeal();dealShown=true;settle();
  }
  function render(){
    const logicalGame=game;if(aiScene?.showAfter)game=aiScene.afterGame;
    try{
    $('gameTable').classList.toggle('is-dealing',!!dealState);
    $('threeMode').classList.toggle('active',game.players===3);$('twoMode').classList.toggle('active',game.players===2);
    $('threeMode').setAttribute('aria-pressed',game.players===3);$('twoMode').setAttribute('aria-pressed',game.players===2);
    $('thresholdLabel').innerHTML=`${game.players===3?3:7}점부터 <b>고!</b> 또는 <b>스톱!</b>`;
    $('opponents').innerHTML=Array.from({length:game.players-1},(_,i)=>i+1).map(p=>`<div class="opponent ${game.players===2?'single':''}"><div class="player-head"><span class="avatar ai${p}">${p===1?'솜':'루'}</span><div><b>${NAMES[p]}</b>${game.turn===p&&game.phase!=='ended'?'<span class="turn-tag">차례</span>':''}<small>AI · ${remaining(p)}장 <span class="go-tag">${[game.gos[p]?game.gos[p]+'고':'',game.shakes[p]?game.shakes[p]+'흔들':'',game.bombs?.[p]?game.bombs[p]+'폭탄':''].filter(Boolean).join(' · ')}</span></small></div><div class="back-hand" aria-hidden="true">${game.hands[p].map(()=>'<i class="mini-back"></i>').join('')}</div><div class="score"><strong>${counts(p).total}</strong>점</div></div>${capturedPiles(p)}</div>`).join('');
    const groups={},lockedBonuses=new Map(Object.entries(game.ppukBonusGroups||{}).flatMap(([m,ids])=>ids.map(id=>[id,Number(m)])));
    game.table.forEach(c=>{const month=lockedBonuses.get(c.id)||c.m;(groups[month]||(groups[month]=[])).push(c);});
    $('field').innerHTML=Object.values(groups).map(cs=>`<div class="month-stack">${cs.map(c=>card(c,{disabled:!(game.turn===0&&game.phase==='choose'&&game.choice.options.some(x=>x.id===c.id)),action:'choose',extra:game.turn===0&&game.choice?.options.some(x=>x.id===c.id)?'selectable':''})).join('')}</div>`).join('')||'<span class="draw-label">바닥이 비었습니다</span>';
    $('fieldHint').textContent=game.phase==='choose'&&game.turn===0?'가져올 바닥패를 선택하세요':'같은 월의 패를 모아보세요';
    $('deckCount').textContent=game.deck.length;
    $('myScore').textContent=counts(0).total;$('myCount').textContent=`손패 ${game.hands[0].length}장${game.blanks?.[0]?` · 폭탄패 ${game.blanks[0]}장`:''}`;
    $('myTurn').hidden=!(game.turn===0&&game.phase!=='ended');$('myGo').textContent=[game.gos[0]?`${game.gos[0]}고`:'',game.shakes[0]?`${game.shakes[0]}흔들`:'',game.bombs?.[0]?`${game.bombs[0]}폭탄`:''].filter(Boolean).join(' · ');
    const myTurn=game.turn===0&&game.phase==='play'&&!dealState&&!aiScene;
    $('myHand').classList.toggle('seven',game.players===3);
    $('myHand').innerHTML=orderedHand().map(c=>card(c,{disabled:!myTurn,action:'play',monthLabel:true,extra:[recommended===c.id?'recommended':'',settings.hints&&c.m>0&&game.table.some(t=>t.m===c.m)?'matchable':''].join(' ')})).join('')+Array.from({length:game.blanks?.[0]||0},()=>card({id:'bomb',name:'폭탄패 · 손패 없이 더미 한 장 뒤집기'},{disabled:!myTurn,action:'blank'})).join('')||'<span class="empty-hand">손패를 모두 냈습니다</span>';
    $('myCaptured').innerHTML=capturedPiles(0)+(game.captured[0].some(c=>c.id==='9-0')?`<button class="sake-toggle" data-action="sake" ${game.turn!==0||!['play','decision'].includes(game.phase)?'disabled':''}>국진: ${game.sakeAsPi?.[0]?'쌍피':'열끗'} ↔</button>`:'');
    $('turnBanner').textContent=game.phase==='ended'?(game.result.winner===null?game.result.reason:`${NAMES[game.result.winner]} 승리! · 연습 점수 ${game.result.received??game.result.total}점`):game.phase==='choose'?(game.turn===0?'가져올 같은 월의 바닥패를 선택하세요':`${NAMES[game.turn]}: 바닥패를 고르고 있습니다`):game.phase==='decision'?(game.turn===0?'고 또는 스톱을 선택하세요':`${NAMES[game.turn]}: 고·스톱을 고민하고 있습니다`):game.phase==='chongtong'?`${NAMES[game.turn]}: 총통 선택`:myTurn?'내 차례입니다 · 손패 한 장을 선택하세요':`${NAMES[game.turn]}의 차례입니다`;
    $('roundLabel').textContent=`${stats.round}번째 판 · ${game.players===3?'한게임 PC 고스톱 규칙':'한게임 신맞고 규칙'}${game.carryMultiplier===2?' · 나가리 ×2':''}`;
    const liveSpecial=game.phase!=='ended'?(game.sidePayments||[]).reduce((n,p)=>n+(p.to===0?p.points:0)-(p.from===0?p.points:0),0):0;
    $('wins').textContent=stats.wins;$('played').textContent=stats.played;$('points').textContent=(stats.points+liveSpecial).toLocaleString('ko-KR');
    $('hintButton').disabled=!myTurn||!game.hands[0].length;$('sortButton').disabled=!game.hands[0].length;
    $('shakeButton').hidden=!(myTurn&&game.shakeOptions().length);
    $('bombButton').hidden=!(myTurn&&game.bombOptions?.().length);
    $('newButton').textContent=game.phase==='ended'?'다음 판 시작':'새 판 시작';
    $('gameLog').innerHTML=game.logs.slice(-12).reverse().map(s=>`<li>${escape(s)}</li>`).join('');
    renderDeal();
    renderTurnReplay();
    fitCaptureBars();
    }finally{game=logicalGame;}
  }
  function settle(){
    if(game.phase==='ended'&&!accounted&&!dealState){
      stats.played++;const r=game.result;if(r.winner===0)stats.wins++;
      stats.points+=r.net?.[0]??(r.winner===0?r.total:-(r.payments.find(p=>p.player===0)?.points||0));
      stats.nextStarter=r.winner??game.starter??0;stats.carryMultiplier=game.nextCarryMultiplier===2?2:1;accounted=true;
    }
    save();render();drive();
  }
  function act(f){
    if(onlineMode)return;
    clearTimeout(aiTimer);recommended=null;
    if(aiScene)return;
    try{const trace=GoStopReplay.observe(game,f);if(trace.action)lastReplay=trace;sound();settle();
      if(trace.action==='bonus'&&trace.player===0){
        const bonus=trace.playedCards[0],next=game.phase==='play'?' 이어서 패 한 장을 내세요.':game.phase==='chongtong'?' 총통을 고르세요.':game.phase==='decision'?' 고·스톱을 고르세요.':'';
        toast(`보너스 ${bonus?.pi??''}피를 먹었습니다. ${trace.drawn?`더미에서 ${trace.drawn.name} 한 장을 받아 손패 ${game.hands[0].length}장입니다.`:'더미가 비어 보충할 패가 없습니다.'}${next}`);
      }
    }catch(e){toast(e.message);drive();}
  }
  function drive(){
    if(onlineMode)return;
    clearTimeout(aiTimer);
    if(dealState)return;
    if($('modal').open)return;
    if(aiScene){scheduleAIStage();return;}
    if(game.phase==='ended'){if(!resultShown){resultShown=true;showResult();}return;}
    if(game.turn===0){if(game.phase==='decision')showDecision();else if(game.phase==='choose')showChoice();else if(game.phase==='chongtong')showChongtong();return;}
    aiTimer=setTimeout(beginAITurn,settings.speed);
  }
  function openModal(title,content,kind='info',closable=true){
    clearTimeout(aiTimer);modalKind=kind;
    $('modalContent').innerHTML=`<div class="modal-inner"><div class="modal-top"><span class="eyebrow">REA GOSTOP</span>${closable?'<button class="close-modal" data-action="close" aria-label="닫기">×</button>':''}</div><h2>${title}</h2>${content}</div>`;
    if(!$('modal').open)$('modal').showModal();
  }
  function closeModal(){modalKind='';$('modal').close();}
  $('modal').addEventListener('close',()=>{if(!$('modal').open){modalKind='';drive();}});
  $('modal').addEventListener('cancel',e=>{if(['decision','choice','chongtong'].includes(modalKind))e.preventDefault();});
  function showChoice(){
    openModal('어느 패를 가져올까요?',`<p>같은 월의 바닥패가 두 장입니다. 가져갈 패 한 장을 선택하세요.</p><div class="choice-cards">${game.choice.options.map(c=>card(c,{disabled:false,action:'choose'})).join('')}</div><div class="notice">${game.choice.stage==='draw'?'더미에서 뒤집은 패':'방금 낸 손패'}와 함께 가져갑니다.</div>`,'choice',false);
  }
  function showDecision(){
    const s=counts(0),last=!remaining(0);
    openModal('고, 아니면 스톱?',`<div class="decision-points">${s.total}<span style="font-size:22px">점</span></div><p class="decision-caption">${s.details.map(escape).join(' · ')}</p>${game.captured[0].some(c=>c.id==='9-0')?`<div style="text-align:center"><button data-action="sake">국진: ${game.sakeAsPi[0]?'쌍피':'열끗'} ↔</button></div>`:''}<div class="decision-buttons"><button data-action="go" class="primary" ${last?'disabled':''}>고!<small>한 번 더 도전 · ${game.gos[0]+1}고</small></button><button data-action="stop" class="stop-button">스톱!<small>이 점수로 승리하기</small></button></div><div class="notice">${last?'마지막 손패입니다. 스톱을 선택해 판을 마치세요.':'고 이후에는 현재 족보 점수보다 점수가 올라야 다시 고·스톱을 선택할 수 있습니다. 상대가 먼저 스톱하면 고박이 적용됩니다.'}</div>`,'decision',false);
  }
  function showResult(){
    const r=game.result,w=r.winner;
    if(w===0)sound('win');
    const sides=r.sidePayments||[];
    const net=r.net||Array.from({length:game.players},(_,p)=>p===w?r.total:-(r.payments.find(x=>x.player===p)?.points||0));
    const title=w===null?(game.nextCarryMultiplier===2?'나가리 · 다음 판 두 배':'바닥 총통 · 판 종료'):w===0?'이번 판, 내가 이겼어요!':`${NAMES[w]}의 승리`;
    openModal(title,`${w===null?`<p>${escape(r.reason)}</p>`:`<div class="decision-points">${r.received??r.total}<span style="font-size:22px">점</span></div><p class="decision-caption">${escape(r.reason)} · 기본 ${r.base}점${sides.length?' · 특별 점수 포함':''}</p><div class="result-reason">${counts(w).details.map(escape).join(' · ')}<br>${r.payments.map(p=>`${NAMES[p.player]}: ${p.points} 연습 점수 ${p.reasons.length?'('+p.reasons.map(escape).join(', ')+')':''}`).join('<br>')}</div>`}${sides.length?`<h3>대국 중 특별 점수</h3><div class="side-payment">${sides.map(x=>`${NAMES[x.from]} → ${NAMES[x.to]}: ${x.points}점 · ${escape(x.reason)}`).join('<br>')}</div>`:''}<table><tr><th>이번 판 최종 증감</th><th>연습 점수</th></tr>${net.map((n,p)=>`<tr><td>${NAMES[p]}</td><td class="result-net">${n>0?'+':''}${n}</td></tr>`).join('')}</table><div class="notice">연습 점수는 게임 기록용입니다. 실제 돈이나 교환 가치는 없습니다.${game.nextCarryMultiplier===2?'<br>다음 판에는 나가리 배수 ×2가 적용됩니다.':''}</div><div class="modal-actions"><button data-action="review">획득한 패 보기</button><button data-action="next" class="primary">다음 판 시작</button></div>`,'result');
  }
  function showCollection(p=0,filter=''){
    const s=counts(p);openModal(`${NAMES[p]}의 획득패`, `<p>현재 ${s.total}점${game.gos[p]?` · ${game.gos[p]}고`:''} ${s.details.length?' / '+s.details.map(escape).join(' · '):''}</p>${Object.keys(TYPES).filter(t=>!filter||t===filter).map(t=>`<section class="collection-group"><h3>${TYPES[t]} · ${s.counts[t]}${t==='pi'?'피':'장'}</h3><div class="collection-cards">${game.captured[p].filter(c=>effectiveKind(c,p)===t).map(c=>card(c)).join('')||'<p>아직 획득한 패가 없습니다.</p>'}</div></section>`).join('')}`,'collection');
  }
  function showRules(){
    openModal('한게임 기준으로 즐기는 고스톱',`<a class="manual-link" href="manual/REA고스톱_그림설명서.html" target="_blank" rel="noopener">그림으로 보는 쉬운 설명서 열기 ↗</a><p class="rule-profile">3인: 한게임 PC 고스톱 공개 게임 방법 · 2인: 한게임 신맞고 공개 가이드</p>
    <p>같은 월의 무늬끼리 맞춰 패를 모읍니다. 원본 화투 그림 위에 마우스를 올리면 월과 종류가 표시됩니다.</p>
    <h3>두 모드의 기본</h3><table><tr><th>항목</th><th>3인 고스톱</th><th>2인 맞고</th></tr><tr><td>전체 / 손패 / 바닥</td><td>51장 / 7장 / 6장</td><td>50장 / 10장 / 8장</td></tr><tr><td>고·스톱 시작</td><td>3점</td><td>7점</td></tr><tr><td>보너스패</td><td>2·2·3피, 피 뺏기 없음</td><td>2·3피, 상대 피 가져오기</td></tr><tr><td>총통</td><td>5점 즉시 승리</td><td>10점 즉시 승리</td></tr><tr><td>첫뻑 / 연속 첫 세 번</td><td>3 / 6 / 9점</td><td>7 / 14 / 21점</td></tr><tr><td>3뻑 승리</td><td>3점 (첫 세 번 연속이면 합계 21점)</td><td>7점 (첫 세 번 연속이면 합계 49점)</td></tr></table>
    <h3>한 차례는 이렇게</h3><ol><li>손패 한 장을 클릭합니다. 같은 월의 바닥패와 함께 가져갑니다.</li><li>더미 한 장을 뒤집어 같은 월의 바닥패와 맞춥니다. 바닥 두 장 중 한 장을 가져와야 하면 선택 창이 나옵니다.</li><li>보너스패는 내려놓으면 바로 먹은 피가 되고, 더미에서 한 장을 손패로 보충해 같은 차례에 이어서 냅니다. 보충한 패가 또 보너스패면 그것도 먹고 한 장 더 받습니다. 바닥에 처음 깔린 보너스는 선이 가져갑니다.</li><li>폭탄 버튼으로 같은 월 세 장을 한꺼번에 낼 수 있습니다. 이후 생성된 폭탄패를 누르면 손패 없이 뒤집습니다. 수류탄(두 장 폭탄)은 2인에서만 가능합니다.</li><li>다음 판은 승자가 선입니다. 나가리 뒤의 다음 판은 정산 배수가 두 배가 됩니다.</li></ol>
    <h3>상대가 치는 모습 보기</h3><p>상대의 낸 패 → 뒤집은 패 → 먹은 패 이동을 차례로 보여 줍니다. 왼쪽 더미 아래의 두 칸에서 낸 패와 뒤집은 패를 확인하고, 노란 테두리의 바닥패를 따라 보세요. 일시정지는 현재 단계에서 멈추고, 다음은 한 단계씩 진행합니다. 계속으로 자동 진행을 재개하고, 바로 결과는 현재 행동을 끝까지 처리합니다. 멈춤은 다음 상대 차례에도 유지됩니다.</p>
    <h3>족보와 고</h3><table><tr><th>족보</th><th>점수</th></tr><tr><td>광</td><td>3광 3점 (비광 포함 2점), 4광 4점, 5광 15점</td></tr><tr><td>열끗 / 띠 / 피</td><td>열끗 5장 / 띠 5장 / 피 10피부터 1점, 이후 한 장 또는 한 피당 +1점</td></tr><tr><td>고도리</td><td>2·4·8월 새 세 장 = 5점</td></tr><tr><td>홍단 / 청단 / 초단</td><td>1·2·3월 / 6·9·10월 / 4·5·7월 띠, 각 3점</td></tr><tr><td>3인 고</td><td>1고 +1점, 2고 +2점, 3고부터 획득 점수 ×2, ×4, ×8…</td></tr><tr><td>2인 고</td><td>고 횟수만큼 +1점. 3고부터 ×2, ×4, ×8…</td></tr></table>
    <h3>특수 상황과 배수</h3><p>뻑·자뻑·쪽·따닥·판쓸이·흔들기·폭탄·총통을 적용합니다. 마지막 패에서는 뻑과 쪽의 추가 피 뺏기를 적용하지 않습니다. 흔들기와 세 장 폭탄은 각각 정산 ×2, 수류탄은 피 뺏기만 적용합니다. 자뻑의 피 뺏기는 3인 1장, 2인 2장입니다.</p>
    <p>피 점수로 승리하면 상대 피가 3인 5피 이하, 2인 7피 이하일 때 피박 ×2입니다. 광 점수로 승리하고 상대 광이 없으면 광박 ×2, 열끗 7장 이상이면 멍따 ×2입니다. 마지막 고 선언자가 지면 3인은 나머지 패자의 몫까지 부담하고, 2인은 독박 ×2입니다. 3인에서 연속 다섯 번 아무 패도 먹지 못하면 허당 3점으로 승리합니다.</p>
    <p>국진을 먹으면 유리한 종류로 자동 계산하며, 내 차례에는 '국진: 열끗/쌍피' 버튼으로 직접 바꿀 수 있습니다. 첫뻑과 첫따닥 등의 특별 점수도 대국 기록과 최종 정산에 반영됩니다.</p>
    <div class="notice">한게임 공식 안내에 공개된 일반 대국 규칙을 로컬로 구현했습니다. 이벤트·아이템·경기장별 과금과 한도는 적용하지 않습니다. 화투 그림은 위키미디어 공용 Hwatu SVG(CC BY-SA 4.0), 보너스·폭탄 그림은 직접 그린 자체 제작(CC0)이며, 프로그램과 AI는 독립 구현입니다.<br>키보드: 손패 1~9와 0 · 선택 창 1/2 · 폭탄패 뒤집기 Space · 창 닫기 Esc.</div>`);
  }
  function showCatalog(){openModal('열두 달, 마흔여덟 장',`<p>위키미디어 공용 화투 그림(CC BY-SA 4.0)입니다. 같은 월의 무늬끼리 짝을 맞추세요.<br>패 위에 마우스를 올리면 월과 종류를 확인할 수 있습니다.</p><div class="card-catalog">${GoStop.MONTHS.map((m,i)=>`<div class="catalog-row"><b>${i+1}월 · ${m}</b><div class="catalog-cards">${GoStop.CARDS.filter(c=>c.m===i+1).map(c=>card(c)).join('')}</div></div>`).join('')}</div><section class=\"collection-group\"><h3>보너스패와 폭탄패</h3><div class=\"collection-cards\">${(GoStop.BONUS_CARDS||[]).map(c=>card(c)).join('')}${card({id:'bomb',name:'폭탄패'})}</div></section>`);}
  function showSettings(){openModal('나에게 맞는 속도로',`<div class="settings-row"><div>AI 난이도<small>다음 판부터 적용됩니다</small></div><select id="difficulty"><option value="easy" ${settings.difficulty==='easy'?'selected':''}>가볍게</option><option value="normal" ${settings.difficulty==='normal'?'selected':''}>보통</option></select></div><div class="settings-row"><div>진행 속도</div><select id="speed">${[[400,'빠르게'],[850,'보통'],[1500,'천천히']].map(([v,t])=>`<option value="${v}" ${settings.speed===v?'selected':''}>${t}</option>`).join('')}</select></div><label class="settings-row"><div>효과음<small>기기에서 합성하는 가벼운 소리</small></div><input id="sound" type="checkbox" ${settings.sound?'checked':''}></label><label class="settings-row"><div>맞는 패 표시<small>바닥과 같은 월의 손패에 노란 점</small></div><input id="hints" type="checkbox" ${settings.hints?'checked':''}></label><div class="settings-row"><div>게임 백업<small>현재 대국과 기록을 파일에 저장합니다</small></div><button data-action="export">저장 파일 받기</button></div><div class="settings-row"><div>백업 불러오기</div><button data-action="import">파일 선택</button><input type="file" id="importFile" accept=".json" hidden></div><div class="notice">${storageAvailable?'현재 대국은 자동 저장됩니다.':'브라우저 저장을 사용할 수 없습니다. 백업 파일을 이용하세요.'} 브라우저 데이터를 삭제하면 기록이 지워집니다. 다른 브라우저나 파일 위치에서는 저장이 분리될 수 있습니다.</div><div class="modal-actions"><button data-action="resetStats">기록 초기화</button><button data-action="settingsSave" class="primary">설정 저장</button></div>`,'settings');}
  function start(players=game.players){
    cancelAITurn();aiWatchPaused=false;cancelDeal();if($('modal').open)closeModal();
    const sameMode=players===game.players;
    if(!sameMode){stats.nextStarter=0;stats.carryMultiplier=1;}
    game=new GoStop.Game({players,difficulty:settings.difficulty,starter:sameMode?stats.nextStarter:0,carryMultiplier:sameMode?stats.carryMultiplier:1});accounted=false;resultShown=false;recommended=null;dealShown=false;stats.round++;prepareDeal();settle();
  }
  function requestNew(players=game.players){
    if(game.turnCount===0||game.phase==='ended')return start(players);
    openModal('새 판을 시작할까요?',`<p>진행 중인 판을 끝내고 새 패를 나눕니다. 완료한 판의 기록은 유지됩니다.</p><div class="modal-actions"><button data-action="close">계속 두기</button><button data-action="confirmNew" data-mode="${players}" class="primary">새 판 시작</button></div>`,'confirm');
  }
  function exportGame(){const blob=new Blob([JSON.stringify(packageData(),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='REA고스톱_저장.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);toast('저장 파일을 내려받았습니다.');}
  document.addEventListener('click',e=>{
    const btn=e.target.closest('button,[data-player]');if(!btn)return;
    if(aiScene&&btn.dataset.player!==undefined)return;
    if(btn.dataset.player!==undefined){showCollection(Number(btn.dataset.player),btn.dataset.type||'');return;}
    const a=btn.dataset.action;
    if(dealState&&['play','choose','blank','bomb','chongtong','continue','sake','shake'].includes(a))return;
    if(a==='close'){closeModal();return;}
    if(a==='play'){if(game.turn===0&&game.phase==='play')act(()=>game.play(btn.dataset.card));return;}
    if(a==='blank'){if(game.turn===0&&game.phase==='play')act(()=>game.playBlank());return;}
    if(a==='bomb'){closeModal();act(()=>game.bomb(Number(btn.dataset.month)));return;}
    if(a==='chongtong'||a==='continue'){closeModal();act(()=>game.decide(a));return;}
    if(a==='sake'){if(game.turn===0&&['play','decision'].includes(game.phase)){if($('modal').open)closeModal();act(()=>game.setSakeAsPi(0,!game.sakeAsPi[0]));}return;}
    if(a==='choose'){if(game.turn===0&&game.phase==='choose'){closeModal();act(()=>game.choose(btn.dataset.card));}return;}
    if(a==='go'||a==='stop'){closeModal();act(()=>game.decide(a));return;}
    if(a==='shake'){closeModal();act(()=>game.shake(Number(btn.dataset.month)));return;}
    if(a==='next'){start();return;}
    if(a==='review'){showCollection(game.result.winner??0);return;}
    if(a==='confirmNew'){start(Number(btn.dataset.mode));return;}
    if(a==='settingsSave'){settings={speed:Number($('speed').value),difficulty:$('difficulty').value,sound:$('sound').checked,hints:$('hints').checked};save();closeModal();render();sound();return;}
    if(a==='export'){exportGame();return;}
    if(a==='import'){$('importFile').click();return;}
    if(a==='resetStats'){openModal('기록을 초기화할까요?',`<p>이긴 판, 완료한 판, 연습 점수를 0으로 되돌립니다. 진행 중인 대국은 유지합니다.</p><div class="modal-actions"><button data-action="close">취소</button><button data-action="confirmReset">기록 초기화</button></div>`,'confirm');return;}
    if(a==='confirmReset'){stats={...stats,played:0,wins:0,points:0,round:1};save();render();closeModal();toast('기록을 초기화했습니다.');}
  });
  document.addEventListener('change',async e=>{
    if(e.target.id!=='importFile'||!e.target.files[0])return;
    const file=e.target.files[0];try{if(file.size>1024*1024)throw Error('저장 파일이 너무 큽니다.');const data=JSON.parse(await file.text());loadData(data);cancelAITurn();aiWatchPaused=false;cancelDeal();prepareDeal();resultShown=false;closeModal();settle();toast('저장한 대국을 불러왔습니다.');}catch(err){toast('불러오기 실패: '+err.message);}
  });
  document.addEventListener('keydown',e=>{
    if(dealState||aiScene)return;
    const el=e.target.closest('[data-player]');if(el&&(e.key==='Enter'||e.key===' ')){e.preventDefault();showCollection(Number(el.dataset.player));return;}
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    if($('modal').open){
      if(game.turn===0&&/^[12]$/.test(e.key)){
        if(modalKind==='choice'){e.preventDefault();const option=game.choice.options[Number(e.key)-1];closeModal();act(()=>game.choose(option.id));}
        else if(modalKind==='decision'){e.preventDefault();const action=e.key==='1'?'go':'stop';if(action==='stop'||remaining(0)){closeModal();act(()=>game.decide(action));}}
      }
      return;
    }
    if(e.key===' '&&game.turn===0&&game.phase==='play'&&game.blanks?.[0]){e.preventDefault();act(()=>game.playBlank());return;}
    if(/^[0-9]$/.test(e.key)&&game.turn===0&&game.phase==='play'){const i=e.key==='0'?9:Number(e.key)-1,c=orderedHand()[i];if(c){e.preventDefault();act(()=>game.play(c.id));}}
  });
  const landscapeQuery=matchMedia('(orientation: landscape) and (max-height: 560px)');
  const modeSwitch=$('modeSwitch'),modeSwitchHome=modeSwitch.parentElement,modeSwitchNext=modeSwitch.nextSibling;
  function applyViewportLayout(){
    if(landscapeQuery.matches){
      const bar=document.querySelector('.topbar'),nav=bar.querySelector('nav');
      if(modeSwitch.parentElement!==bar)bar.insertBefore(modeSwitch,nav);
    }else if(modeSwitch.parentElement!==modeSwitchHome){
      modeSwitchHome.insertBefore(modeSwitch,modeSwitchNext);
    }
  }
  if(landscapeQuery.addEventListener)landscapeQuery.addEventListener('change',applyViewportLayout);
  window.addEventListener('orientationchange',()=>setTimeout(applyViewportLayout,150));
  window.addEventListener('resize',applyViewportLayout);
  applyViewportLayout();
  const landscapeButton=$('landscapeButton');
  function syncOrientationButton(){
    const full=!!document.fullscreenElement;
    landscapeButton.textContent=full?'⛶ 세로 화면':'⛶ 가로 화면';
    landscapeButton.setAttribute('aria-label',full?'세로 화면으로 돌아가기':'가로 전체화면으로 보기');
    landscapeButton.title=full?'세로 화면으로 돌아가기':'가로 전체화면으로 보기';
  }
  function unlockOrientation(){try{if(screen.orientation&&typeof screen.orientation.unlock==='function')screen.orientation.unlock();}catch(err){}}
  function handleFullscreenChange(){if(!document.fullscreenElement)unlockOrientation();syncOrientationButton();}
  document.addEventListener('fullscreenchange',handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange',handleFullscreenChange);
  syncOrientationButton();
  landscapeButton.onclick=async()=>{
    try{
      if(document.fullscreenElement){
        unlockOrientation();
        if(document.exitFullscreen)await document.exitFullscreen();
        syncOrientationButton();toast('세로 화면으로 돌아왔습니다. 다시 누르면 가로 화면으로 봅니다.');
        return;
      }
      if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen({navigationUI:'hide'});
      syncOrientationButton();
      if(screen.orientation&&screen.orientation.lock){
        try{await screen.orientation.lock('landscape');toast('가로 화면으로 고정했습니다. 다시 누르면 세로 화면으로 돌아옵니다.');}
        catch(err){toast('이 브라우저는 화면 방향 고정을 막습니다. 휴대폰을 가로로 돌려 주세요.');}
      }else{toast('휴대폰을 옆으로 돌려 주세요. 가로 화면에 맞춰 다시 배치됩니다.');}
    }catch(err){toast('전체화면을 열 수 없는 브라우저입니다. 휴대폰을 가로로 돌려 주세요.');}
  };
  $('rulesButton').onclick=showRules;$('settingsButton').onclick=showSettings;$('allCardsButton').onclick=showCatalog;
  $('dealStart').onclick=()=>{if(dealState?.phase==='launch'){settings.sound=$('dealSound').checked;start();}beginDeal();};
  $('dealResume').onclick=()=>{if(dealState?.phase==='launch'){cancelDeal();settle();}};
  $('dealSkip').onclick=finishDeal;
  $('aiWatchPause').onclick=()=>{if(!aiScene)return;aiWatchPaused=!aiWatchPaused;clearTimeout(aiTimer);renderTurnReplay();scheduleAIStage();};
  $('aiWatchNext').onclick=()=>{if(!aiScene)return;aiWatchPaused=true;nextAIStage();};
  $('aiWatchSkip').onclick=finishAITurn;
  $('threeMode').onclick=()=>{if(game.players!==3)requestNew(3);};$('twoMode').onclick=()=>{if(game.players!==2)requestNew(2);};
  $('newButton').onclick=()=>requestNew();
  $('hintButton').onclick=()=>{if(game.turn===0&&game.phase==='play'){recommended=game.recommend();render();toast('위로 올라온 손패가 추천 패입니다. 직접 눌러 내세요.');}};
  $('sortButton').onclick=()=>{render();toast('내 손패는 1월부터 12월 순서로 자동 정렬됩니다. 보너스는 맨 오른쪽입니다.');};
  $('shakeButton').onclick=()=>{if(game.turn!==0||game.phase!=='play')return;const options=game.shakeOptions();openModal('흔들기를 선언할까요?',`<p>같은 월의 손패 세 장을 공개 선언합니다. 이 판에서 내가 승리하면 흔들기 1회당 연습 점수가 두 배가 됩니다.</p><div class="modal-actions"><button data-action="close">취소</button>${options.map(m=>`<button data-action="shake" data-month="${m}" class="primary">${m}월 흔들기</button>`).join('')}</div>`,'shake');};
  $('bombButton').onclick=()=>{if(game.turn!==0||game.phase!=='play')return;const options=game.bombOptions();openModal('폭탄으로 한 번에 가져오기',`<p>같은 월의 패를 한꺼번에 내어 바닥패를 가져옵니다. 미리 낸 패 수만큼 폭탄패가 생겨, 나중에 손패 없이 더미를 뒤집을 수 있습니다.</p><div class="modal-actions"><button data-action="close">취소</button>${options.map(o=>`<button data-action="bomb" data-month="${o.month}" class="primary">${o.month}월 ${o.count===3?'폭탄 · ×2':'수류탄'}</button>`).join('')}</div>`,'bomb');};
  function showChongtong(){openModal('총통! 지금 승리할까요?',`<p>보너스패를 내고 받은 패로 같은 월 네 장이 모였습니다. 총통으로 즉시 승리하거나 들고치기를 선택할 수 있습니다.</p><div class="decision-buttons"><button data-action="continue">들고치기<small>네 장을 들고 계속 진행</small></button><button data-action="chongtong" class="primary">총통 승리<small>${game.players===3?5:10}점으로 즉시 종료</small></button></div>`,'chongtong',false);}
  window.REA={get game(){return game;},set game(g){game=g;},render:render,cancelDeal:cancelDeal,openModal:openModal,closeModal:closeModal,showDecision:showDecision,showChoice:showChoice,showChongtong:showChongtong,showResult:showResult,toast:toast,sound:sound,get modalOpen(){return $('modal').open;},get modalKind(){return modalKind;},setNames:function(list){for(var i=0;i<NAMES.length;i++)if(list[i])NAMES[i]=list[i];},setOnline:function(v){onlineMode=!!v;},get online(){return onlineMode;}};
  window.addEventListener('beforeunload',save);
  prepareLaunch();settle();
})();
