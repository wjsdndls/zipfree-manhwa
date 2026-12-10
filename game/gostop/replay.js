/* UI-only observation of a rules action. The engine algorithm is unchanged. */
(function(root){
 'use strict';
 const names=['나','다솜','마루'];
 function observe(target,action){
  const before=target.snapshot(),player=target.turn;
  const trace={player,action:null,playedCards:[],drawn:null,bonuses:[],choiceId:null,choiceStage:null};
  const hooks={
   play(args){const c=target.hands[player].find(c=>c.id===args[0]);trace.action=c?.bonus?'bonus':'play';trace.playedCards=c?[c]:[];},
   bomb(args){trace.action='bomb';trace.playedCards=target.hands[player].filter(c=>c.m===args[0]);},
   playBlank(){trace.action='blank';trace.playedCards=[{id:'bomb',m:0,t:'pi',pi:0,name:'폭탄패 뒤집기'}];},
   shake(args){trace.action='shake';trace.playedCards=target.hands[player].filter(c=>c.m===args[0]);},
   choose(args){trace.action='choose';trace.choiceId=args[0];trace.choiceStage=target.choice?.stage;if(target.pending?.played)trace.playedCards=[target.pending.played];if(target.pending?.draw)trace.drawn=target.pending.draw;trace.bonuses=[...(target.pending?.bonuses||[])];},
   decide(args){trace.action=args[0];}
  };
  const originals=new Map();
  for(const [method,hook] of Object.entries(hooks)){
   const original=target[method];originals.set(method,{original,own:Object.hasOwn(target,method)});
   target[method]=function(...args){hook(args);return original.apply(this,args);};
  }
  for(const method of ['_drawStage','_resolve']){
   const original=target[method];originals.set(method,{original,own:Object.hasOwn(target,method)});
   target[method]=function(...args){const pending=this.pending;try{return original.apply(this,args);}finally{if(pending){trace.drawn=pending.draw;trace.bonuses=[...(pending.bonuses||[])];}}};
  }
  try{action();}finally{for(const [method,{original,own}] of originals)if(own)target[method]=original;else delete target[method];}
  const after=target.snapshot(),oldIds=new Set(before.captured[player].map(c=>c.id));
  trace.gained=after.captured[player].filter(c=>!oldIds.has(c.id));
  trace.stolen=trace.gained.filter(c=>before.captured.some((pile,p)=>p!==player&&pile.some(x=>x.id===c.id)));
  trace.left=after.table.filter(c=>!before.table.some(x=>x.id===c.id));
  if(trace.action==='bonus'){
    // 보너스 패를 낸 뒤 더미에서 보충한 패(내 차례일 때만 화면에 보여 준다)와, 이어서 뒤집힌 보너스 패.
    if(player===0){
      const added=after.hands[player].find(c=>!before.hands[player].some(x=>x.id===c.id));
      if(added)trace.drawn=added;
    }
    trace.bonuses=trace.gained.filter(c=>c.bonus&&c.id!==trace.playedCards[0]?.id);
  }
  trace.before=before;trace.after=after;
  return trace;
 }
 function stages(trace){
  const {before,after,player}=trace,name=names[player],out=[];
  let played=trace.playedCards,drawn=trace.action==='choose'&&trace.choiceStage==='draw'?before.pending?.draw:null;
  let extras=trace.action==='choose'?[...(before.pending?.bonuses||[])]:[];
  const add=(kind,text,more={})=>out.push({kind,text,playedCards:[...played],drawn,extras:[...extras,...played.slice(1)],matches:[],...more});
  if(trace.action==='choose')add('choose',`${name}: 가져갈 바닥패를 고릅니다.`,{matches:[trace.choiceId]});
  else if(played.length){
   const month=played[0].m;
   const text=trace.action==='shake'?`${name}: ${month}월 세 장을 공개하고 흔듭니다.`:trace.action==='bomb'?`${name}: ${month}월 ${played.length===3?'폭탄':'수류탄'}을 냅니다.`:trace.action==='blank'?`${name}: 폭탄패로 손패 없이 뒤집습니다.`:trace.action==='bonus'?`${name}: 보너스패를 내고 손패를 보충합니다.`:`${name}: ${played[0].name}을 냅니다.`;
   add('played',text,{matches:month?before.table.filter(c=>c.m===month).map(c=>c.id):[],playedLabel:trace.action==='shake'?'공개한 패':'낸 패'});
  }
  const alreadyRevealed=new Set(trace.action==='choose'?(before.pending?.bonuses||[]).map(c=>c.id):[]);
  for(const bonus of trace.bonuses)if(!alreadyRevealed.has(bonus.id)){
   drawn=bonus;add('draw',`${name}: 보너스 ${bonus.pi}피를 뒤집었습니다. 한 장 더 뒤집습니다.`,{consumed:extras.length+1});extras.push(bonus);
  }
  if(trace.drawn&&!(trace.action==='choose'&&trace.choiceStage==='draw')){
   drawn=trace.drawn;add('draw',`${name}: 더미에서 ${drawn.name}을 뒤집습니다.`,{consumed:trace.bonuses.length+1,matches:before.table.filter(c=>c.m===drawn.m).map(c=>c.id)});
  }
  if(['go','stop','chongtong','continue'].includes(trace.action)){
   if(!played.length&&before.lastPlayed)played=[before.lastPlayed];
   add('announce',`${name}: ${trace.action==='go'?after.gos[player]+'고!':trace.action==='stop'?'스톱!':trace.action==='chongtong'?'총통 승리!':'총통 들고치기'}`);
  }
  if(after.phase!=='choose'&&trace.action!=='shake'&&!['go','stop','chongtong','continue'].includes(trace.action)){
   drawn=trace.drawn||drawn;
   const ppuk=after.lastEvent.includes('뻑!');
   const refilled=after.hands[player].length>=before.hands[player].length;
   const text=trace.action==='bonus'?`${name}: 보너스 ${played[0]?.pi??''}피를 먹고 ${refilled?'손패 한 장을 보충해 이어서 냅니다.':'더미가 비어 보충할 패 없이 차례를 마칩니다.'}`:ppuk?`${name}: 뻑! 패를 먹지 못하고 바닥에 남깁니다.`:trace.gained.length?`${name}: ${trace.gained.length}장을 가져갑니다.${trace.stolen.length?' 상대 피도 가져옵니다.':''}${trace.left.length?' 맞지 않은 패는 바닥에 남습니다.':''}`:`${name}: 맞는 패가 없어 바닥에 놓습니다.`;
   add('result',text);
  }
  if(!out.length)add('announce',after.lastEvent||`${name}의 차례`);
  return out;
 }
 root.GoStopReplay={observe,stages};
 if(typeof module!=='undefined'&&module.exports)module.exports=root.GoStopReplay;
})(typeof globalThis!=='undefined'?globalThis:this);
