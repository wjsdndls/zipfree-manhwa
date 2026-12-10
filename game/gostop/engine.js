/* Offline reconstruction of published Hangame PC3 / Sinmatgo2 rules. */
(function(root){
  'use strict';
  const MONTHS=['송학','매조','벚꽃','등꽃','난초','모란','홍싸리','공산','국화','단풍','오동','비'];
  const layout=[['gwang','ribbon:hongdan','pi','pi'],['animal:godori','ribbon:hongdan','pi','pi'],['gwang','ribbon:hongdan','pi','pi'],['animal:godori','ribbon:chodan','pi','pi'],['animal','ribbon:chodan','pi','pi'],['animal','ribbon:cheongdan','pi','pi'],['animal','ribbon:chodan','pi','pi'],['gwang','animal:godori','pi','pi'],['animal','ribbon:cheongdan','pi','pi'],['animal','ribbon:cheongdan','pi','pi'],['gwang','pi:double','pi','pi'],['gwang:rain','animal','ribbon','pi:double']];
  const KINDS={gwang:'광',animal:'열끗',ribbon:'띠',pi:'피'};
  const CARDS=Object.freeze(layout.flatMap((row,mi)=>row.map((kind,i)=>{
    const [t,tag]=kind.split(':');return Object.freeze({id:`${mi+1}-${i}`,m:mi+1,t,pi:t==='pi'?(tag==='double'?2:1):0,...(tag&&!['double','rain'].includes(tag)?{tag}:{}),...(tag==='rain'?{rain:true}:{}),name:`${mi+1}월 ${MONTHS[mi]} ${tag==='double'?'쌍피':KINDS[t]}${tag==='godori'?' · 고도리':''}`});
  })));
  const BONUS_CARDS=Object.freeze([['bonus-2',2],['bonus-3',3],['bonus-2b',2]].map(([id,pi])=>Object.freeze({id,m:0,t:'pi',pi,bonus:true,name:`보너스 ${pi}피`})));
  const ALL_CARDS=Object.freeze([...CARDS,...BONUS_CARDS]);
  const BY_ID=Object.fromEntries(ALL_CARDS.map(c=>[c.id,c]));
  const makeDeck=players=>[...CARDS,...BONUS_CARDS.slice(0,players===2?2:3)];
  function score(cards,options={}){
    const sakeAsPi=options===true||options.sakeAsPi===true;
    const counts={gwang:0,animal:0,ribbon:0,pi:0};
    for(const c of cards)if(c.id==='9-0'&&sakeAsPi)counts.pi+=2;else if(c.t==='pi')counts.pi+=c.pi;else counts[c.t]++;
    const details=[],rain=cards.some(c=>c.rain);
    const gwang=counts.gwang===5?15:counts.gwang===4?4:counts.gwang===3?(rain?2:3):0;
    const animal=Math.max(0,counts.animal-4),ribbon=Math.max(0,counts.ribbon-4),pi=Math.max(0,counts.pi-9);let total=gwang+animal+ribbon+pi;
    if(gwang)details.push(`${counts.gwang}광${rain&&counts.gwang===3?' (비광 포함)':''} ${gwang}점`);
    if(animal)details.push(`열끗 ${counts.animal}장 ${animal}점`);if(ribbon)details.push(`띠 ${counts.ribbon}장 ${ribbon}점`);if(pi)details.push(`피 ${counts.pi}장 ${pi}점`);
    for(const [tag,label,value] of [['godori','고도리',5],['hongdan','홍단',3],['cheongdan','청단',3],['chodan','초단',3]])if(cards.filter(c=>c.tag===tag).length===3){total+=value;details.push(`${label} ${value}점`);}
    if(sakeAsPi&&cards.some(c=>c.id==='9-0'))details.push('국진: 쌍피로 사용');
    return {total,gwang,animal,ribbon,pi,details,counts};
  }
  function seedNumber(value){if(typeof value==='number'&&Number.isFinite(value))return value>>>0;let n=2166136261;for(const ch of String(value??Date.now()))n=Math.imul(n^ch.charCodeAt(0),16777619);return n>>>0;}
  const names=['나','다솜','마루'];
  const FIELDS=['players','difficulty','seed','rng','rulesProfile','deckMode','starter','carryMultiplier','nextCarryMultiplier','turn','phase','hands','captured','table','deck','gos','goScores','lastGo','result','shakes','shakenMonths','bombs','blanks','sakeAsPi','sakeChoiceMade','ppukOwners','ppukBonusGroups','ppukCounts','earlyPpuk','playerTurns','misses','turnHadCapture','sidePayments','choice','pending','logs','lastEvent','lastPlayed','turnCount','chongtongMonth'];
  class Game{
    constructor(options={}){
      this.players=options.players===2?2:3;this.difficulty=['easy','normal','hard'].includes(options.difficulty)?options.difficulty:'normal';
      this.seed=seedNumber(options.seed);this.rng=this.seed;this.rulesProfile=this.players===3?'hangame-pc3':'hangame-sinmatgo2';this.deckMode='hangame';
      this.starter=Number.isInteger(options.starter)&&options.starter>=0&&options.starter<this.players?options.starter:0;this.turn=this.starter;
      this.carryMultiplier=options.carryMultiplier===2?2:1;this.nextCarryMultiplier=1;this.phase='play';this.choice=null;this.pending=null;this.chongtongMonth=null;
      for(const key of ['gos','goScores','shakes','bombs','blanks','ppukCounts','playerTurns','misses'])this[key]=Array(this.players).fill(0);
      this.earlyPpuk=Array(this.players).fill(0);this.shakenMonths=Array.from({length:this.players},()=>[]);
      this.sakeAsPi=Array(this.players).fill(false);this.sakeChoiceMade=Array(this.players).fill(false);this.turnHadCapture=Array(this.players).fill(false);
      this.ppukOwners={};this.ppukBonusGroups={};this.sidePayments=[];this.lastGo=null;this.result=null;this.logs=[];this.lastEvent='패를 나눴습니다.';this.lastPlayed=null;this.turnCount=0;
      this._deal();this._log(this.players===3?'한게임 PC 고스톱 규칙 · 51장 · 3점부터 고/스톱':'한게임 신맞고 규칙 · 50장 · 7점부터 고/스톱');this._initialTotals();
    }
    _random(){this.rng=(this.rng+0x6D2B79F5)>>>0;let t=this.rng;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;}
    _deal(){
      const deck=makeDeck(this.players);for(let i=deck.length-1;i>0;i--){const j=Math.floor(this._random()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]];}
      const n=this.players===3?7:10,field=this.players===3?6:8;this.hands=Array.from({length:this.players},()=>[]);
      for(let k=0;k<n;k++)for(let off=0;off<this.players;off++)this.hands[(this.starter+off)%this.players].push(deck.pop());
      this.table=deck.splice(-field);this.deck=deck;this.captured=Array.from({length:this.players},()=>[]);
      // Initial field bonuses belong to the starter and are replaced until the field has its normal size.
      while(this.table.some(c=>c.bonus)){
        const i=this.table.findIndex(c=>c.bonus),bonus=this.table.splice(i,1)[0];this.captured[this.starter].push(bonus);
        const replacement=this.deck.pop();if(replacement)this.table.push(replacement);
      }
    }
    _fullMonth(cards){for(let m=1;m<=12;m++)if(cards.filter(c=>c.m===m).length===4)return m;return null;}
    _initialTotals(){
      if(this._fullMonth(this.table)){this._finish(null,'바닥 총통 · 판 종료',{nagari:false});return;}
      for(let off=0;off<this.players;off++){const p=(this.starter+off)%this.players;if(this._fullMonth(this.hands[p])){this._finish(p,'총통',{fixed:this.players===3?5:10});return;}}
    }
    _log(text){this.logs.push(text);if(this.logs.length>120)this.logs.shift();this.lastEvent=text;}
    _matches(m){return m?this.table.filter(c=>c.m===m):[];}
    _remaining(p){return this.hands[p].length+this.blanks[p];}
    getScore(player){return score(this.captured[player],{sakeAsPi:this.sakeAsPi[player]});}
    setSakeAsPi(player,value){
      if(player!==this.turn||!['play','decision'].includes(this.phase)||typeof value!=='boolean'||!this.captured[player].some(c=>c.id==='9-0'))throw new Error('내 차례에 획득한 국진을 열끗 또는 쌍피로 정할 수 있습니다.');
      this.sakeAsPi[player]=value;this.sakeChoiceMade[player]=true;this._log(`${names[player]}: 국진을 ${value?'쌍피':'열끗'}로 사용`);
      if(this.phase==='decision'&&!this._eligible(player))this._advance();
    }
    _autoSake(player){if(!this.sakeChoiceMade[player]&&this.captured[player].some(c=>c.id==='9-0'))this.sakeAsPi[player]=score(this.captured[player],{sakeAsPi:true}).total>score(this.captured[player]).total;}
    shakeOptions(){if(this.phase!=='play')return [];return Array.from({length:12},(_,i)=>i+1).filter(m=>this.hands[this.turn].filter(c=>c.m===m).length===3&&!this._matches(m).length&&!this.shakenMonths[this.turn].includes(m));}
    shake(month){if(!this.shakeOptions().includes(month))throw new Error('흔들 수 없는 패입니다.');this.shakenMonths[this.turn].push(month);this.shakes[this.turn]++;this._log(`${names[this.turn]}: ${month}월 ${MONTHS[month-1]} 3장 흔들기!`);}
    bombOptions(){
      if(this.phase!=='play')return [];const out=[];
      for(let month=1;month<=12;month++){const n=this.hands[this.turn].filter(c=>c.m===month).length,f=this._matches(month).length;
        if(n===3&&f===1)out.push({month,count:3});else if(this.players===2&&n===2&&f===2)out.push({month,count:2});}
      return out;
    }
    bomb(month){
      const option=this.bombOptions().find(o=>o.month===month);if(!option)throw new Error('폭탄을 낼 수 없는 월입니다.');
      const cards=this.hands[this.turn].filter(c=>c.m===month);this.hands[this.turn]=this.hands[this.turn].filter(c=>c.m!==month);
      this._take([...cards,...this._matches(month)]);this._steal();this.blanks[this.turn]+=option.count-1;if(option.count===3)this.bombs[this.turn]++;
      this.lastPlayed=cards[0];this._log(`${names[this.turn]}: ${month}월 ${option.count===3?'폭탄 ×2':'수류탄'}! 뒤집기 패 ${option.count-1}장 생성`);
      this.pending=this._newPending(null,'bomb');this._drawStage();
    }
    playBlank(){
      if(this.phase!=='play'||this.blanks[this.turn]<1)throw new Error('사용할 폭탄 뒤집기 패가 없습니다.');
      this.blanks[this.turn]--;this.lastPlayed=null;this._log(`${names[this.turn]}: 폭탄 패로 뒤집기`);this.pending=this._newPending(null,'blank');this._drawStage();
    }
    _newPending(played,kind='normal'){return {player:this.turn,played,draw:null,bonuses:[],handTarget:null,drawTarget:null,kind};}
    play(cardId){
      if(this.phase!=='play')throw new Error('지금은 패를 낼 차례가 아닙니다.');const hand=this.hands[this.turn],i=hand.findIndex(c=>c.id===cardId);if(i<0)throw new Error('손에 없는 패입니다.');
      const played=hand.splice(i,1)[0];this.lastPlayed=played;this._log(`${names[this.turn]}: ${played.name}`);
      if(played.bonus){
        // 보너스 패: 낸 패는 바로 먹은 패로 들어가고, 더미에서 1장을 손패로 보충한 뒤 같은 차례에 이어서 낸다.
        this.captured[this.turn].push(played);this.turnHadCapture[this.turn]=true;if(this.players===2)this._steal();
        const extraBonuses=[];let replacement=null;
        for(;;){
          const next=this.deck.pop()||null;if(!next)break;
          if(next.bonus){this.captured[this.turn].push(next);extraBonuses.push(next);if(this.players===2)this._steal();continue;}
          replacement=next;break;
        }
        if(replacement)hand.push(replacement);
        this._log(`${names[this.turn]}: 보너스 ${played.pi}피 획득${this.players===2?' · 피 가져오기':''} · ${replacement?`손패 보충 (${replacement.name})`:'더미가 비어 보충 없음'}${extraBonuses.length?` · 보너스 ${extraBonuses.length}장 더`:''}`);
        this._autoSake(this.turn);
        const month=this._fullMonth(hand);if(month){if(this.players===3)this._finish(this.turn,'보너스 보충 총통',{fixed:5});else{this.phase='chongtong';this.chongtongMonth=month;}}
        else if(!this._remaining(this.turn)){if(this._eligible(this.turn))this.phase='decision';else this._advance();}
        return;
      }
      this.pending=this._newPending(played);const matches=this._matches(played.m);
      if(matches.length===2){this.phase='choose';this.choice={options:matches,stage:'hand'};return;}this._drawStage();
    }
    choose(cardId){
      if(this.phase!=='choose'||!this.choice)throw new Error('선택할 바닥 패가 없습니다.');const selected=this.choice.options.find(c=>c.id===cardId);if(!selected)throw new Error('선택할 수 없는 바닥 패입니다.');
      if(this.choice.stage==='hand'){this.pending.handTarget=selected.id;this.choice=null;this._drawStage();}else{this.pending.drawTarget=selected.id;this.choice=null;this._resolve();}
    }
    _drawStage(){
      const p=this.pending;let card=this.deck.pop()||null;
      while(card?.bonus){p.bonuses.push(card);card=this.deck.pop()||null;}p.draw=card;
      if(card&&(!p.played||card.m!==p.played.m)){const matches=this._matches(card.m);if(matches.length===2){this.phase='choose';this.choice={options:matches,stage:'draw'};return;}}
      this._resolve();
    }
    _take(cards){
      const unique=[...new Map(cards.map(c=>[c.id,c])).values()],ids=new Set(unique.map(c=>c.id));this.table=this.table.filter(c=>!ids.has(c.id));this.captured[this.turn].push(...unique);if(unique.length)this.turnHadCapture[this.turn]=true;
    }
    _takeStack(card,matches,events){
      const owner=this.ppukOwners[card.m],bonusIds=this.ppukBonusGroups[card.m]||[],bonuses=bonusIds.map(id=>this.table.find(c=>c.id===id)).filter(Boolean);
      this._take([...matches,...bonuses,card]);delete this.ppukOwners[card.m];delete this.ppukBonusGroups[card.m];
      const count=owner===this.turn&&this.players===2?2:1;this._steal(count);events.push(owner===this.turn?'자뻑 획득':'뻑 패 획득');
    }
    _specialPayment(points,reason){points*=this.carryMultiplier;for(let p=0;p<this.players;p++)if(p!==this.turn)this.sidePayments.push({from:p,to:this.turn,points,reason});this._log(`${names[this.turn]}: ${reason} · 상대마다 ${points}점`);}
    _resolve(){
      const {played,draw,handTarget,drawTarget,bonuses}=this.pending;const events=[];let steals=0,isPpuk=false;
      const last=this._remaining(this.turn)===0,handMatches=played?this._matches(played.m):[];
      if(played&&draw&&draw.m===played.m){
        if(handMatches.length===0){this._take([played,draw]);if(!last){events.push('쪽');steals++;}else events.push('마지막 패 같은 월 획득');}
        else if(handMatches.length===1&&!last){
          this.table.push(played,draw,...bonuses);this.ppukOwners[played.m]=this.turn;this.ppukBonusGroups[played.m]=bonuses.map(c=>c.id);this.ppukCounts[this.turn]++;isPpuk=true;events.push('뻑!');
          if(this.playerTurns[this.turn]===this.earlyPpuk[this.turn]&&this.earlyPpuk[this.turn]<3){this.earlyPpuk[this.turn]++;this._specialPayment((this.players===3?3:7)*this.earlyPpuk[this.turn],`${this.earlyPpuk[this.turn]}연뻑`);}
        }else if(handMatches.length===1){this._take([...handMatches,played,draw]);events.push('마지막 패 뻑 제외 · 3장 획득');}
        else{this._take([...handMatches,played,draw]);events.push('따닥');steals++;if(this.playerTurns[this.turn]===0)this._specialPayment(this.players===3?3:7,'첫 따닥');}
      }else{
        const apply=(card,matches,target)=>{if(!card)return;if(!matches.length)this.table.push(card);else if(matches.length===3)this._takeStack(card,matches,events);else{const selected=matches.length===1?matches[0]:matches.find(c=>c.id===target);if(!selected)throw new Error('바닥 패 선택이 필요합니다.');this._take([selected,card]);}};
        if(played)apply(played,handMatches,handTarget);if(draw)apply(draw,this._matches(draw.m),drawTarget);
      }
      if(!isPpuk){
        this._take(bonuses);if(this.players===2)steals+=bonuses.length;
        if(this.earlyPpuk[this.turn]===this.playerTurns[this.turn])this.earlyPpuk[this.turn]=-1;
      }
      const hasMore=this.hands.some((h,p)=>h.length+this.blanks[p]>0);if(!this.table.length&&hasMore){events.push('쓸');steals++;}
      for(let n=0;n<steals;n++)this._steal();
      this.playerTurns[this.turn]++;this.turnCount++;this.misses[this.turn]=this.turnHadCapture[this.turn]?0:this.misses[this.turn]+1;
      this.pending=null;this.choice=null;this._autoSake(this.turn);this._log(`${names[this.turn]}: ${events.join(' · ')||'패 처리 완료'}${draw?` / 뒤집은 패 ${draw.name}`:''}${bonuses.length?` / 보너스 ${bonuses.length}장${isPpuk?' 뻑에 묶임':' 획득'}`:''}`);
      if(this.ppukCounts[this.turn]>=3){this._finish(this.turn,'3뻑 승리',{fixed:this.players===3?3:7});return;}
      if(this.players===3&&this.misses[this.turn]>=5){this._finish(this.turn,'허당 · 5회 연속 아무 패도 획득하지 못함',{fixed:3});return;}
      if(this._eligible(this.turn)){this.phase='decision';return;}this._advance();
    }
    _piValue(card,player){return card.id==='9-0'&&this.sakeAsPi[player]?2:card.t==='pi'?card.pi:0;}
    _steal(units=1){
      for(let p=0;p<this.players;p++)if(p!==this.turn){const pile=this.captured[p];let remaining=units;
        while(remaining>0){let i=pile.findIndex(c=>this._piValue(c,p)===1);if(i<0)i=pile.findIndex(c=>this._piValue(c,p)>0);if(i<0)break;
          const card=pile.splice(i,1)[0];remaining-=this._piValue(card,p);this.captured[this.turn].push(card);this.turnHadCapture[this.turn]=true;if(card.id==='9-0'){this.sakeAsPi[this.turn]=true;this.sakeChoiceMade[this.turn]=false;}}
      }
    }
    _eligible(player){const points=this.getScore(player).total;return points>=(this.players===3?3:7)&&(!this.gos[player]||points>this.goScores[player]);}
    decide(action){
      if(this.phase==='chongtong'){if(action==='chongtong'){this._finish(this.turn,'보너스 보충 총통',{fixed:10});return;}if(action==='continue'){this.phase='play';this.chongtongMonth=null;this._log(`${names[this.turn]}: 총통 들고치기`);return;}throw new Error('총통 또는 들고치기를 선택하세요.');}
      if(this.phase!=='decision'||!this._eligible(this.turn))throw new Error('고/스톱을 선택할 차례가 아닙니다.');if(!['go','stop'].includes(action))throw new Error('go 또는 stop을 선택하세요.');
      if(action==='stop'||this._remaining(this.turn)===0){this._finish(this.turn,action==='stop'?'스톱':'마지막 패 자동 스톱');return;}
      this.gos[this.turn]++;this.goScores[this.turn]=this.getScore(this.turn).total;this.lastGo=this.turn;this._log(`${names[this.turn]}: ${this.gos[this.turn]}고!`);this._advance();
    }
    _advance(){
      if(this.hands.every((h,p)=>h.length+this.blanks[p]===0)){this._finish(null,'나가리 · 다음 판 ×2',{nagari:true});return;}
      for(let n=0;n<this.players;n++){this.turn=(this.turn+1)%this.players;if(this._remaining(this.turn))break;}this.turnHadCapture[this.turn]=false;this.phase='play';
    }
    _finish(winner,reason,options={}){
      this.phase='ended';this.choice=null;this.pending=null;this.chongtongMonth=null;this.nextCarryMultiplier=winner===null&&options.nagari!==false?2:1;
      const net=Array(this.players).fill(0);for(const x of this.sidePayments){net[x.from]-=x.points;net[x.to]+=x.points;}
      if(winner===null){this.result={winner:null,reason,base:0,total:0,payments:[],sidePayments:[...this.sidePayments],net,received:0,nextStarter:this.starter,nextCarryMultiplier:this.nextCarryMultiplier};this._log(reason);return;}
      const s=this.getScore(winner),go=this.gos[winner],fixed=options.fixed;
      // PC3's archived guide adds only +1/+2; 3+ go uses multiplication of won points.
      const goBonus=this.players===3&&go>=3?0:go;const base=fixed??(s.total+goBonus),goMultiplier=go>=3?2**(go-2):1,payments=[];
      for(let p=0;p<this.players;p++)if(p!==winner){const other=this.getScore(p),reasons=[];let mult=1;
        if(fixed===undefined){mult=goMultiplier;if(go)reasons.push(`${go}고${goBonus?` +${goBonus}점`:''}${go>=3?` ×${goMultiplier}`:''}`);
          if(this.shakes[winner]){mult*=2**this.shakes[winner];reasons.push(`흔들기 ${this.shakes[winner]}회 ×${2**this.shakes[winner]}`);}
          if(this.bombs[winner]){mult*=2**this.bombs[winner];reasons.push(`폭탄 ${this.bombs[winner]}회 ×${2**this.bombs[winner]}`);}
          if(s.pi>0&&other.counts.pi<=(this.players===2?7:5)){mult*=2;reasons.push('피박 ×2');}
          if(s.gwang>0&&!other.counts.gwang){mult*=2;reasons.push('광박 ×2');}if(s.counts.animal>=7){mult*=2;reasons.push('멍따 ×2');}
        }else reasons.push('특수 승리 고정 점수');
        if(this.carryMultiplier===2){mult*=2;reasons.push('나가리 이월 ×2');}
        payments.push({player:p,points:base*mult,reasons});
      }
      if(fixed===undefined&&this.lastGo!==null&&this.lastGo!==winner){if(this.players===3){const payer=payments.find(p=>p.player===this.lastGo),other=payments.find(p=>p.player!==this.lastGo);payer.points+=other.points;payer.reasons.push(`고박: ${names[other.player]} 점수도 부담`);other.points=0;other.reasons.push('고박 면제');}else{payments[0].points*=2;payments[0].reasons.push('독박 ×2');}}
      for(const p of payments){net[p.player]-=p.points;net[winner]+=p.points;}const total=payments.reduce((n,p)=>n+p.points,0),sideReceived=this.sidePayments.filter(x=>x.to===winner).reduce((n,x)=>n+x.points,0);
      this.result={winner,reason,base,total,payments,sidePayments:[...this.sidePayments],net,received:total+sideReceived,nextStarter:winner,nextCarryMultiplier:1};this._log(`${names[winner]} 승리 · ${reason} · 연습 점수 ${total}점${sideReceived?` + 특별점수 ${sideReceived}점`:''}`);
    }
    recommend(){
      const hand=this.hands[this.turn];if(!hand.length)return null;const bonus=hand.find(c=>c.bonus);if(bonus)return bonus.id;const pile=this.captured[this.turn];
      const cardValue=c=>{let v=c.t==='gwang'?12:c.t==='animal'?6:c.t==='ribbon'?4:c.pi*2;if(c.tag)v+=pile.filter(x=>x.tag===c.tag).length*5;if(c.t==='pi')v+=Math.min(5,this.getScore(this.turn).counts.pi/2);return v;};
      return [...hand].sort((a,b)=>{const value=c=>{const matches=this._matches(c.m);return matches.length?cardValue(c)+Math.max(...matches.map(cardValue))+(matches.length===3?15:0):-cardValue(c)*.15;};return value(b)-value(a)||a.id.localeCompare(b.id);})[0].id;
    }
    aiMove(){
      if(this.phase==='ended')return;if(this.phase==='chongtong'){this.decide('chongtong');return;}
      if(this.phase==='play'){
        const bonus=this.hands[this.turn].find(c=>c.bonus);if(bonus){this.play(bonus.id);return;}const bombs=this.bombOptions();if(bombs.length){this.bomb(bombs[0].month);return;}
        const shakes=this.shakeOptions();if(shakes.length){this.shake(shakes[0]);return;}if(!this.hands[this.turn].length&&this.blanks[this.turn]){this.playBlank();return;}
        const hand=this.hands[this.turn],id=this.difficulty==='easy'&&this._random()<.5?hand[Math.floor(this._random()*hand.length)].id:this.recommend();this.play(id);
      }else if(this.phase==='choose'){const priority=c=>(c.t==='gwang'?20:c.t==='animal'?8:c.t==='ribbon'?5:c.pi*3)+(c.tag?this.captured[this.turn].filter(x=>x.tag===c.tag).length*6:0);this.choose([...this.choice.options].sort((a,b)=>priority(b)-priority(a))[0].id);}
      else if(this.phase==='decision'){const remaining=this._remaining(this.turn),points=this.getScore(this.turn).total,danger=this.captured.some((_,p)=>p!==this.turn&&this.getScore(p).total>=(this.players===3?2:5));this.decide(remaining>=3&&!danger&&this.gos[this.turn]<1&&points<(this.players===3?6:10)&&this.difficulty!=='easy'?'go':'stop');}
    }
    snapshot(){const out={version:2};for(const key of FIELDS)out[key]=this[key];return JSON.parse(JSON.stringify(out));}
    static from(snapshot){
      const invalid=()=>{throw new Error('저장된 게임이 손상되었거나 호환되지 않습니다. 새 게임을 시작하세요.');};let s;try{s=JSON.parse(JSON.stringify(snapshot));}catch{invalid();}
      if(!s||![1,2].includes(s.version)||![2,3].includes(s.players))invalid();const legacy=s.version===1;
      if(legacy){s.deckMode='legacy48';s.rulesProfile=s.players===3?'hangame-pc3':'hangame-sinmatgo2';s.starter=0;s.carryMultiplier=1;s.nextCarryMultiplier=1;
        for(const k of ['bombs','blanks','ppukCounts','playerTurns','misses'])s[k]=Array(s.players).fill(0);s.earlyPpuk=Array(s.players).fill(-1);
        for(const k of ['sakeAsPi','sakeChoiceMade','turnHadCapture'])s[k]=Array(s.players).fill(false);s.ppukOwners={};s.ppukBonusGroups={};s.sidePayments=[];s.chongtongMonth=null;
        if(s.pending){s.pending.bonuses=[];s.pending.kind='normal';}if(s.shakes===undefined&&s.shakenMonths===undefined){s.shakes=Array(s.players).fill(0);s.shakenMonths=Array.from({length:s.players},()=>[]);}
        if(s.result){s.result.sidePayments=[];s.result.net=Array(s.players).fill(0);for(const p of s.result.payments||[]){s.result.net[p.player]-=p.points;if(s.result.winner!==null)s.result.net[s.result.winner]+=p.points;}s.result.received=s.result.total;s.result.nextStarter=s.result.winner??0;s.result.nextCarryMultiplier=s.result.winner===null?2:1;s.nextCarryMultiplier=s.result.nextCarryMultiplier;}
      }
      const uint=n=>Number.isInteger(n)&&n>=0&&n<=4294967295,player=p=>Number.isInteger(p)&&p>=0&&p<s.players,int=(n,max=100)=>Number.isInteger(n)&&n>=0&&n<=max;
      if(!['easy','normal','hard'].includes(s.difficulty)||!uint(s.seed)||!uint(s.rng)||!int(s.turnCount,40)||!player(s.turn)||!player(s.starter)||!['play','choose','decision','chongtong','ended'].includes(s.phase))invalid();
      if(!['hangame','legacy48'].includes(s.deckMode)||s.rulesProfile!==(s.players===3?'hangame-pc3':'hangame-sinmatgo2')||![1,2].includes(s.carryMultiplier)||![1,2].includes(s.nextCarryMultiplier))invalid();
      for(const key of ['hands','captured'])if(!Array.isArray(s[key])||s[key].length!==s.players||s[key].some(a=>!Array.isArray(a)))invalid();
      if(!Array.isArray(s.table)||!Array.isArray(s.deck)||!Array.isArray(s.logs)||s.logs.length>120||s.logs.some(x=>typeof x!=='string'||x.length>1000)||typeof s.lastEvent!=='string'||s.lastEvent.length>1000)invalid();
      for(const key of ['gos','goScores','shakes','bombs','blanks','ppukCounts','playerTurns','misses'])if(!Array.isArray(s[key])||s[key].length!==s.players||s[key].some(x=>!int(x)))invalid();
      if(!Array.isArray(s.earlyPpuk)||s.earlyPpuk.length!==s.players||s.earlyPpuk.some(x=>!Number.isInteger(x)||x< -1||x>3))invalid();
      for(const key of ['sakeAsPi','sakeChoiceMade','turnHadCapture'])if(!Array.isArray(s[key])||s[key].length!==s.players||s[key].some(x=>typeof x!=='boolean'))invalid();
      if(!Array.isArray(s.shakenMonths)||s.shakenMonths.length!==s.players||s.shakenMonths.some((a,p)=>!Array.isArray(a)||a.length!==s.shakes[p]||new Set(a).size!==a.length||a.some(m=>!int(m,12)||m<1)))invalid();
      if(s.lastGo!==null&&!player(s.lastGo))invalid();
      const all=[...s.hands.flat(),...s.captured.flat(),...s.table,...s.deck];
      if(s.pending){const p=s.pending;if(s.phase!=='choose'||p.player!==s.turn||!['normal','bomb','blank'].includes(p.kind)||!Array.isArray(p.bonuses))invalid();if(p.played)all.push(p.played);if(p.draw)all.push(p.draw);all.push(...p.bonuses);}
      const expected=s.deckMode==='legacy48'?CARDS:makeDeck(s.players),expectedIds=new Set(expected.map(c=>c.id));
      if(all.length!==expected.length||new Set(all.map(c=>c?.id)).size!==expected.length||all.some(c=>!expectedIds.has(c?.id)))invalid();
      const canonical=a=>a.map(c=>BY_ID[c.id]);s.hands=s.hands.map(canonical);s.captured=s.captured.map(canonical);s.table=canonical(s.table);s.deck=canonical(s.deck);
      if(s.pending){const p=s.pending;p.played=p.played?BY_ID[p.played.id]:null;p.draw=p.draw?BY_ID[p.draw.id]:null;p.bonuses=canonical(p.bonuses);if(p.played?.bonus||p.draw?.bonus||p.bonuses.some(c=>!c.bonus))invalid();if((p.kind==='normal')!==!!p.played)invalid();}
      if(s.phase==='choose'){
        if(!s.pending||!s.choice||!['hand','draw'].includes(s.choice.stage)||!Array.isArray(s.choice.options)||s.choice.options.length!==2)invalid();const p=s.pending,m=s.choice.stage==='hand'?p.played?.m:p.draw?.m,actual=s.table.filter(c=>m&&c.m===m);
        if(actual.length!==2||new Set(s.choice.options.map(c=>c?.id)).size!==2||s.choice.options.some(c=>!actual.some(x=>x.id===c?.id)))invalid();s.choice.options=actual;
        if(s.choice.stage==='hand'&&(!p.played||p.draw||p.bonuses.length||p.handTarget!==null||p.drawTarget!==null))invalid();
        if(s.choice.stage==='draw'){if(!p.draw||p.draw.m===p.played?.m||p.drawTarget!==null)invalid();const matches=p.played?s.table.filter(c=>c.m===p.played.m):[];if(matches.length===2&&!matches.some(c=>c.id===p.handTarget)||matches.length!==2&&p.handTarget!==null)invalid();}
      }else if(s.pending||s.choice)invalid();
      if(s.phase==='chongtong'){if(s.players!==2||!int(s.chongtongMonth,12)||s.chongtongMonth<1||s.hands[s.turn].filter(c=>c.m===s.chongtongMonth).length!==4)invalid();}else if(s.chongtongMonth!==null)invalid();
      if(s.phase==='play'&&s.hands[s.turn].length+s.blanks[s.turn]===0)invalid();
      if(!s.ppukOwners||typeof s.ppukOwners!=='object'||Array.isArray(s.ppukOwners)||!s.ppukBonusGroups||typeof s.ppukBonusGroups!=='object'||Array.isArray(s.ppukBonusGroups))invalid();
      for(const [m,p]of Object.entries(s.ppukOwners))if(!/^(?:[1-9]|1[0-2])$/.test(m)||!player(p)||s.table.filter(c=>c.m===Number(m)).length!==3)invalid();
      const attached=[];for(const [m,ids]of Object.entries(s.ppukBonusGroups)){if(!Object.hasOwn(s.ppukOwners,m)||!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(id=>!s.table.some(c=>c.id===id&&c.bonus)))invalid();attached.push(...ids);}if(new Set(attached).size!==attached.length||s.table.filter(c=>c.bonus).some(c=>!attached.includes(c.id)))invalid();
      if(!Array.isArray(s.sidePayments)||s.sidePayments.length>60||s.sidePayments.some(x=>!x||!player(x.from)||!player(x.to)||x.from===x.to||!int(x.points,100)||typeof x.reason!=='string'||x.reason.length>300))invalid();
      if((s.phase==='ended')!==!!s.result)invalid();if(s.result){const r=s.result;if(!(r.winner===null||player(r.winner))||typeof r.reason!=='string'||!r.reason.length||r.reason.length>500||!int(r.base,1e9)||!int(r.total,1e9)||!Array.isArray(r.payments))invalid();
        if(r.winner===null){if(r.base||r.total||r.payments.length)invalid();}else{if(r.payments.length!==s.players-1||new Set(r.payments.map(p=>p?.player)).size!==s.players-1||r.payments.some(p=>!p||!player(p.player)||p.player===r.winner||!int(p.points,1e9)||!Array.isArray(p.reasons)||p.reasons.length>20||p.reasons.some(x=>typeof x!=='string'||x.length>500))||r.payments.reduce((n,p)=>n+p.points,0)!==r.total)invalid();}
        if(!Array.isArray(r.net)||r.net.length!==s.players||r.net.some(x=>!Number.isSafeInteger(x)||Math.abs(x)>1e9)||r.net.reduce((n,x)=>n+x,0)!==0||!int(r.received,1e9)||!player(r.nextStarter)||![1,2].includes(r.nextCarryMultiplier))invalid();
        const net=Array(s.players).fill(0);for(const x of s.sidePayments){net[x.from]-=x.points;net[x.to]+=x.points;}for(const p of r.payments){net[p.player]-=p.points;if(r.winner!==null)net[r.winner]+=p.points;}if(net.some((x,p)=>x!==r.net[p]))invalid();r.sidePayments=JSON.parse(JSON.stringify(s.sidePayments));
      }
      if(s.lastPlayed&&!expectedIds.has(s.lastPlayed.id))invalid();if(s.lastPlayed)s.lastPlayed=BY_ID[s.lastPlayed.id];
      const restored=Object.create(Game.prototype);for(const key of FIELDS)restored[key]=s[key];return restored;
    }
  }
  const api={CARDS,BONUS_CARDS,ALL_CARDS,MONTHS,score,makeDeck,Game};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.GoStop=api;
})(typeof globalThis!=='undefined'?globalThis:this);
