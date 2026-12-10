/* 만화방 바둑 — 화면과 대국 진행
 *  · AI 고수(PC KataGo): Worker(/api/baduk/ai-move)를 거쳐 PC 브리지가 응수
 *  · 연습 AI: 브라우저 안에서 도는 가벼운 AI
 *  · 친구와 대전: Worker 방(4자리 코드) · WebSocket + HTTP 폴백
 */
(function () {
  'use strict';
  var R = window.BadukRules;
  var API = 'https://manhwa-visitor-counter.wooinzip.workers.dev';
  var $ = function (id) { return document.getElementById(id); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('baduk:' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('baduk:' + k, JSON.stringify(v)); } catch (e) {} }
  };

  var S = {
    mode: '',            // 'pc' | 'local' | 'online'
    size: 19,
    handicap: 0,
    komi: 6.5,
    myColor: 1,
    colorPick: 'black',
    level: 'pro',
    passcode: '',
    nickname: store.get('nick', ''),
    previewMode: store.get('preview', matchMedia('(pointer:coarse)').matches),
    sound: store.get('sound', true),
    game: null,          // 로컬 대국 상태
    moves: [],           // 로컬 대국 기보 [{c,p}]
    preview: -1,
    hintBase: '',
    inviteCode: '',
    hover: -1,
    busy: false,
    thinking: false,
    dead: {},            // 계가에서 죽은 돌 {idx:true}
    room: null,          // {code, token, myColor, ws, view}
    pollTimer: null,
    wsTimer: null,
    sessionId: '',       // AI 고수(PC) 동시 대국 자리 — ai-verify 가 발급
    sessionTimer: null,
    resultShown: false
  };

  /* ------------------------------------------------------------- 소리 */
  var actx = null;
  function beep(kind) {
    if (!S.sound) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      var t = actx.currentTime;
      var o = actx.createOscillator();
      var g = actx.createGain();
      o.type = kind === 'capture' ? 'triangle' : 'sine';
      o.frequency.setValueAtTime(kind === 'capture' ? 420 : 620, t);
      o.frequency.exponentialRampToValueAtTime(kind === 'capture' ? 240 : 380, t + 0.09);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + 0.15);
    } catch (e) {}
  }

  /* ------------------------------------------------------------- 통신 */
  function api(path, data, opts) {
    opts = opts || {};
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, opts.timeout || 15000);
    var init = { method: data ? 'POST' : 'GET', headers: {}, signal: ctrl.signal };
    if (data) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(data); }
    return fetch(API + path, init).then(function (res) {
      clearTimeout(timer);
      return res.json().catch(function () { return {}; }).then(function (body) {
        body._status = res.status;
        return body;
      });
    }).catch(function (e) {
      clearTimeout(timer);
      return { ok: false, error: 'network', message: String(e && e.message || e) };
    });
  }

  /* ------------------------------------------------------------- 화면 */
  var canvas = $('board');
  var ctx = canvas.getContext('2d');
  var geo = { s: 0, pad: 0, cell: 0, n: 19, dpr: 1 };

  function boardState() {
    if (S.mode === 'online' && S.room && S.room.view) return viewState(S.room.view);
    return S.game;
  }

  function viewState(view) {
    var n = view.size;
    return {
      size: n,
      komi: view.komi,
      handicap: view.handicap,
      board: new Uint8Array(view.board || new Array(n * n).fill(0)),
      toPlay: view.toPlay || 1,
      captures: view.captures || [0, 0, 0],
      ko: view.ko == null ? -1 : view.ko,
      passes: view.passes || 0,
      last: view.last == null ? -1 : view.last,
      moveNumber: view.moveNumber || 0,
      moves: []
    };
  }

  function resize() {
    var wrap = $('boardWrap');
    var w = wrap.clientWidth;
    // 판은 창 높이 안에 반드시 들어오게 — 창을 줄여도 아래 버튼이 화면 밖으로 밀리지 않습니다
    var footEl = document.querySelector('.board-foot');
    var hintEl = $('hintBar');
    var reserve = 18;
    if (footEl) reserve += footEl.offsetHeight + 8;
    if (hintEl) reserve += hintEl.offsetHeight + 8;
    var top = wrap.getBoundingClientRect().top + (window.scrollY || 0);
    var availH = (window.innerHeight || document.documentElement.clientHeight) - top - reserve;
    var s = Math.max(180, Math.floor(Math.min(w, availH)));
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var px = Math.round(s * dpr);
    // 같은 크기면 캔버스를 다시 잡지 않는다 (ResizeObserver 되부름 방지)
    if (canvas.width !== px || canvas.height !== px) {
      canvas.style.width = s + 'px';
      canvas.style.height = s + 'px';
      canvas.width = px;
      canvas.height = px;
    }
    var st = boardState();
    var n = st ? st.size : S.size;
    geo.n = n;
    geo.cell = (s - s * 0.16) / (n - 1);
    geo.pad = s * 0.08;
    geo.s = s; geo.dpr = dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function stoneRadius() { return geo.cell * 0.46; }

  function draw() {
    var st = boardState();
    var n = geo.n, cell = geo.cell, pad = geo.pad, s = geo.s;
    ctx.clearRect(0, 0, s, s);

    /* 나무판 */
    var g = ctx.createLinearGradient(0, 0, s, s);
    g.addColorStop(0, '#e9c491'); g.addColorStop(.5, '#e0b071'); g.addColorStop(1, '#cf9557');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    ctx.save();
    ctx.globalAlpha = .05; ctx.strokeStyle = '#5a3a18'; ctx.lineWidth = 1;
    for (var i = 0; i < 40; i++) {
      var y = (i * 97 % s);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(s * .3, y + 4, s * .6, y - 4, s, y + 2);
      ctx.stroke();
    }
    ctx.restore();

    /* 격자 */
    ctx.strokeStyle = 'rgba(80,50,20,.85)';
    ctx.lineWidth = Math.max(1, s / 640);
    for (var k = 0; k < n; k++) {
      var p = pad + k * cell;
      ctx.beginPath(); ctx.moveTo(pad, p); ctx.lineTo(pad + cell * (n - 1), p); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p, pad); ctx.lineTo(p, pad + cell * (n - 1)); ctx.stroke();
    }
    ctx.lineWidth = Math.max(1.6, s / 420);
    ctx.strokeRect(pad - .5, pad - .5, cell * (n - 1) + 1, cell * (n - 1) + 1);

    /* 화점 */
    var stars = starIdx(n);
    ctx.fillStyle = 'rgba(60,36,12,.9)';
    for (var j = 0; j < stars.length; j++) {
      var sc = stars[j] % n, sr = Math.floor(stars[j] / n);
      ctx.beginPath();
      ctx.arc(pad + sc * cell, pad + sr * cell, Math.max(2, cell * 0.07), 0, Math.PI * 2);
      ctx.fill();
    }

    /* 좌표 */
    if (cell > 13) {
      ctx.fillStyle = 'rgba(70,45,20,.75)';
      ctx.font = Math.round(Math.max(9, cell * 0.38)) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (var c = 0; c < n; c++) {
        ctx.fillText(R.LETTERS[c], pad + c * cell, s - pad * 0.45);
        ctx.fillText(String(c + 1), pad * 0.45, pad + (n - 1 - c) * cell);
      }
    }

    if (!st) return;

    /* 돌 */
    for (var idx = 0; idx < n * n; idx++) {
      var col = st.board[idx];
      if (!col) continue;
      var cx = pad + (idx % n) * cell;
      var cy = pad + (n - 1 - Math.floor(idx / n)) * cell;
      drawStone(cx, cy, col, stoneRadius(), S.dead[idx] ? 0.35 : 1);
      if (S.dead[idx]) {
        ctx.strokeStyle = 'rgba(220,60,60,.9)';
        ctx.lineWidth = Math.max(2, cell * 0.09);
        var r = stoneRadius() * 0.6;
        ctx.beginPath();
        ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
        ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r);
        ctx.stroke();
      }
    }

    /* 마지막 수 */
    if (st.last >= 0 && st.board[st.last]) {
      var lx = pad + (st.last % n) * cell;
      var ly = pad + (n - 1 - Math.floor(st.last / n)) * cell;
      ctx.beginPath();
      ctx.arc(lx, ly, stoneRadius() * 0.42, 0, Math.PI * 2);
      ctx.strokeStyle = st.board[st.last] === 1 ? '#ff6b6b' : '#e11d48';
      ctx.lineWidth = Math.max(2, cell * 0.07);
      ctx.stroke();
    }

    /* 미리보기 */
    if (S.preview >= 0 && !st.board[S.preview]) {
      var px = pad + (S.preview % n) * cell;
      var py = pad + (n - 1 - Math.floor(S.preview / n)) * cell;
      drawStone(px, py, myStoneColor(), stoneRadius(), 0.55);
      ctx.beginPath();
      ctx.arc(px, py, stoneRadius() * 1.05, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(245,165,36,.95)';
      ctx.lineWidth = Math.max(2, cell * 0.06);
      ctx.stroke();
    } else if (S.hover >= 0 && !st.board[S.hover] && canIPlayNow()) {
      var hx = pad + (S.hover % n) * cell;
      var hy = pad + (n - 1 - Math.floor(S.hover / n)) * cell;
      ctx.beginPath();
      ctx.arc(hx, hy, stoneRadius() * 0.9, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,.12)';
      ctx.fill();
    }
  }

  /* 안내줄: 미리보기 중에는 확정 버튼이 같이 뜨고, 아니면 마지막 안내를 보여줍니다 */
  function setHint(t) {
    S.hintBase = t || '';
    if (S.preview < 0) {
      var h = $('hintLine');
      if (h) h.textContent = S.hintBase;
    }
  }

  function drawStone(cx, cy, color, r, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.beginPath();
    ctx.arc(cx + r * 0.12, cy + r * 0.16, r * 1.02, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.fill();
    var g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.15, cx, cy, r * 1.05);
    if (color === 1) {
      g.addColorStop(0, '#5b6270'); g.addColorStop(.45, '#262a33'); g.addColorStop(1, '#08090c');
    } else {
      g.addColorStop(0, '#ffffff'); g.addColorStop(.6, '#f2eee6'); g.addColorStop(1, '#c9c2b4');
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = color === 1 ? 'rgba(255,255,255,.06)' : 'rgba(120,110,95,.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  function starIdx(n) {
    var pts = n >= 19 ? [3, 9, 15] : (n >= 13 ? [3, 6, 9] : [2, 4, 6]);
    var out = [];
    for (var a = 0; a < pts.length; a++) for (var b = 0; b < pts.length; b++) {
      if (n >= 13 && ((a === 1) !== (b === 1))) continue;     // 13·19줄은 모서리·중앙만
      out.push(pts[b] * n + pts[a]);
    }
    return out;
  }

  /* ------------------------------------------------------- 좌표 → 칸 */
  function pointAt(ev) {
    var rect = canvas.getBoundingClientRect();
    var x = (ev.clientX - rect.left);
    var y = (ev.clientY - rect.top);
    var c = Math.round((x - geo.pad) / geo.cell);
    var rTop = Math.round((y - geo.pad) / geo.cell);
    var n = geo.n;
    if (c < 0 || rTop < 0 || c >= n || rTop >= n) return -1;
    var dx = x - (geo.pad + c * geo.cell);
    var dy = y - (geo.pad + rTop * geo.cell);
    if (Math.sqrt(dx * dx + dy * dy) > geo.cell * 0.62) return -1;
    return (n - 1 - rTop) * n + c;
  }

  /* ------------------------------------------------------- 대국 상태 */
  function myStoneColor() {
    if (S.mode === 'online') return S.room ? S.room.myColor : 1;
    return S.myColor;
  }

  function canIPlayNow() {
    var st = boardState();
    if (!st) return false;
    if (S.busy || S.thinking) return false;
    if (S.mode === 'online') {
      if (!S.room || !S.room.view) return false;
      return S.room.view.status === 'playing' && st.toPlay === S.room.myColor;
    }
    if (S.game && S.game.finished) return false;
    return st.toPlay === S.myColor;
  }

  function updateHud() {
    var st = boardState();
    var n = st ? st.size : S.size;
    $('infoSize').textContent = n + '줄';
    $('infoKomi').textContent = (st ? st.komi : S.komi) + '집';
    $('infoHandicap').textContent = (st && st.handicap) ? st.handicap + '점' : '없음';
    $('infoMoves').textContent = (st ? st.moveNumber : 0) + '수';

    var names = playerNames();
    $('pBlack').querySelector('.pname').textContent = names.black;
    $('pWhite').querySelector('.pname').textContent = names.white;
    if (st) {
      $('pBlack').querySelector('.pcap').textContent = '잡은 돌 ' + st.captures[1];
      $('pWhite').querySelector('.pcap').textContent = '잡은 돌 ' + st.captures[2];
    }
    var turnTxt = st ? '' : '대국을 시작하세요';
    var myC = myStoneColor();
    if (S.mode === 'online' && S.room && S.room.view) {
      var v = S.room.view;
      if (v.status === 'waiting') turnTxt = '친구를 기다리는 중';
      else if (v.status === 'playing') turnTxt = st.toPlay === v.myColor ? '내 차례' : (st.toPlay === 1 ? '흑 차례' : '백 차례');
      else if (v.status === 'scoring') turnTxt = '계가 중';
      else turnTxt = '대국 끝';
      $('pBlack').classList.toggle('right', false);
    } else if (st) {
      var aiC = myC === 1 ? 2 : 1;
      if (st.toPlay === myC) turnTxt = '내 차례';
      else turnTxt = S.thinking ? 'AI 생각 중…' : 'AI 차례';
    }
    $('turnLabel').textContent = turnTxt;
    var blackTurn = st && st.toPlay === 1;
    $('pBlack').classList.toggle('turn', !!blackTurn && !(S.game && S.game.finished));
    $('pWhite').classList.toggle('turn', !!st && st.toPlay === 2 && !(S.game && S.game.finished));
    var pv = S.preview >= 0;
    $('hintBar').classList.toggle('preview', pv);
    $('pvActions').hidden = !pv;
    if (pv) {
      var pn = st ? st.size : S.size;
      $('hintLine').textContent = '미리보기 ' + R.coordOf(S.preview, pn) + ' — 같은 자리를 한 번 더 누르거나 [여기에 착수]를 누르세요.';
    } else {
      $('hintLine').textContent = S.hintBase || '바둑판을 눌러 돌을 놓으세요.';
    }
    $('thinking').hidden = !S.thinking;
    if (S.thinking) $('thinkingText').textContent = S.thinkingText || '생각 중…';
    renderMoveList();
  }

  function playerNames() {
    var st0 = boardState();
    if (!st0) return { black: '흑', white: '백' };          // 아직 시작 전
    if (S.mode === 'online' && S.room && S.room.view) {
      var v = S.room.view;
      var meName = (S.nickname || '나');
      return {
        black: v.players && v.players.black ? (v.myColor === 1 ? meName : v.players.black.name) : '기다리는 중',
        white: v.players && v.players.white ? (v.myColor === 2 ? meName : v.players.white.name) : '기다리는 중'
      };
    }
    return { black: S.myColor === 1 ? '나(흑)' : 'AI(흑)', white: S.myColor === 2 ? '나(백)' : 'AI(백)' };
  }

  function renderMoveList() {
    var list = $('moveList');
    var items = [];
    if (S.mode === 'online' && S.room && S.room.view) {
      items = S.room.moveLog || [];
    } else if (S.moves && S.moves.length) {
      S.moves.forEach(function (m, i) {
        var n = Math.floor(i / 2) + 1;
        items.push({ n: n, c: m.c, text: m.pass ? '패스' : R.coordOf(m.p, S.game.size), idx: i });
      });
    }
    var html = '';
    var start = Math.max(0, items.length - 30);
    for (var i = start; i < items.length; i++) {
      var it = items[i];
      var label = it.text != null ? it.text : (it.pass ? '패스' : R.coordOf(it.p, S.game ? S.game.size : 19));
      html += '<li><span class="n">' + (it.n || '') + '</span><span>' + (it.c === 1 ? '●' : '○') + ' ' + esc(label) + '</span></li>';
    }
    list.innerHTML = html || '<li><span class="n">—</span><span>아직 둔 돌이 없습니다</span></li>';
    list.scrollTop = list.scrollHeight;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ------------------------------------------------------- 로컬 대국 */
  function startLocalGame() {
    var nick = ($('nickInput').value || '').replace(/\s+/g, ' ').trim().slice(0, 12);
    if (nick) { S.nickname = nick; store.set('nick', nick); }
    var g = R.newGame({ size: S.size, komi: S.komi, handicap: S.handicap });
    S.game = g;
    S.moves = [];
    S.dead = {};
    S.preview = -1;
    S.resultShown = false;
    S.myColor = S.colorPick === 'random' ? (Math.random() < 0.5 ? 1 : 2) : (S.colorPick === 'white' ? 2 : 1);
    if (S.handicap > 0) S.myColor = 1;                 // 접바둑은 도전자(나)가 흑, 백(AI)이 먼저 둡니다
    closeAll();
    setMsg('');
    resize();
    updateHud();
    updateNetBadge();
    draw();
    setHint((S.previewMode
      ? '바둑판을 누르면 미리보기가 뜹니다. 같은 자리를 한 번 더 누르거나 [여기에 착수]로 확정하세요. 내 돌은 '
      : '바둑판을 눌러 돌을 놓으세요. 내 돌은 ') + (S.myColor === 1 ? '흑' : '백') + '입니다.');
    if (S.game.toPlay !== S.myColor) aiTurn();
  }

  function finishLocal(winner, reason, detail) {
    S.game.finished = true;
    saveLocalRecord(winner, reason, detail);
    if (S.mode === 'pc') leaveSession();
    beep('capture');
    showResult(winner, reason, detail);
  }

  function showResult(winner, reason, detail) {
    var myC = myStoneColor();
    var title, line;
    if (winner === 0) title = '무승부입니다';
    else title = (winner === myC ? '🎉 이겼습니다!' : '아쉽게 졌습니다');
    if (winner === 0) line = '두 사람의 집이 같습니다.';
    else line = (winner === 1 ? '흑' : '백') + ' 승';
    if (reason === 'resign') line += ' · ' + (winner === myC ? '상대 기권' : '내 기권');
    else if (detail) line += ' · ' + (winner === 0 ? '' : (winner === 1 ? '흑' : '백') + ' ' + detail.margin.toFixed(1) + '집 앞');
    $('resultTitle').textContent = title;
    $('resultLine').textContent = line;
    var d = '';
    if (detail) {
      d = '흑 ' + detail.black.toFixed(1) + '집 · 백 ' + detail.white.toFixed(1) + '집 (덤 ' + detail.komi + ')';
      d += ' · 흑 돌 ' + detail.blackStones + ' + 집 ' + detail.blackTerr + ' / 백 돌 ' + detail.whiteStones + ' + 집 ' + detail.whiteTerr;
    }
    $('resultDetail').textContent = d;
    $('resultRematch').hidden = S.mode === 'online' ? false : false;
    openDialog('resultDialog');
  }

  /* --------------------------------------------------------- 대국 기록 */
  function levelLabelOf() {
    return ({ pro: '프로 9단', mid: '프로 5단', easy: '프로 1단' })[S.level] || '프로 9단';
  }

  function postRecord(body) {
    api('/api/baduk/records', body, { timeout: 8000 }).then(function (res) {
      if (res && res.ok === false && res.error && res.error !== 'limited') {
        setMsg('대국 기록을 저장하지 못했어요. (연결 확인)', true);
      }
    });
  }

  function saveLocalRecord(winner, reason, detail) {
    if (S.mode !== 'pc' && S.mode !== 'local') return;
    if (!S.game) return;
    postRecord({
      player: S.nickname || '손님',
      opponent: S.mode === 'pc' ? ('AI 고수 · ' + levelLabelOf()) : '연습 AI',
      mode: S.mode,
      level: S.mode === 'pc' ? S.level : '',
      size: S.game.size,
      handicap: S.game.handicap,
      myColor: S.myColor === 1 ? 'black' : 'white',
      winner: winner,
      reason: reason,
      margin: detail && detail.margin != null ? detail.margin : 0,
      moves: S.game.moveNumber || S.moves.length
    });
  }

  function saveOnlineRecord(v) {
    if (!S.room || !v || !v.result) return;
    var myC = v.myColor === 2 ? 2 : 1;
    var other = v.players ? (v.players[myC === 1 ? 'white' : 'black'] || {}).name : '';
    var body = {
      player: S.nickname || '손님',
      opponent: other || '상대',
      mode: 'online',
      size: v.size,
      handicap: v.handicap,
      myColor: myC === 1 ? 'black' : 'white',
      winner: v.result.winner,
      reason: v.result.reason,
      margin: v.result.margin || 0,
      moves: v.moveNumber || 0,
      dedupeKey: 'r' + S.room.code + '-' + (v.round || 1) + '-' + new Date().toISOString().slice(0, 10)
    };
    // 방을 연 쪽(호스트)이 먼저 남긴다 — 손님은 잠시 미루어 한 판에 한 건, 호스트 기준으로
    if (S.room.isHost) postRecord(body);
    else setTimeout(function () { postRecord(body); }, 2500);
  }

  /* --------------------------------------------- AI 고수 동시 대국 자리 */
  function startSessionTimer() {
    if (S.sessionTimer) clearInterval(S.sessionTimer);
    S.sessionTimer = setInterval(function () {
      if (S.mode !== 'pc' || !S.sessionId) { clearInterval(S.sessionTimer); S.sessionTimer = null; return; }
      api('/api/baduk/ai-verify', { passcode: S.passcode, name: S.nickname || '손님', sessionId: S.sessionId }, { timeout: 8000 })
        .then(function (r) { if (r && r.ok && r.sessionId) S.sessionId = r.sessionId; });
    }, 120000);
  }

  function leaveSession() {
    if (S.sessionTimer) { clearInterval(S.sessionTimer); S.sessionTimer = null; }
    var sid = S.sessionId;
    S.sessionId = '';
    if (!sid) return;
    api('/api/baduk/ai-leave', { sessionId: sid }, { timeout: 6000 });
  }

  function openRecords() {
    openDialog('recordsDialog');
    loadRecords();
  }

  var recordFilter = 'all';
  var recordCache = [];

  function renderRecords() {
    var note = $('recordsNote'), list = $('recordList');
    if (!note || !list) return;
    var items = recordCache.filter(function (it) {
      if (recordFilter === 'pc') return it.mode === 'pc';
      if (recordFilter === 'normal') return it.mode !== 'pc';
      return true;
    });
    var label = recordFilter === 'pc' ? 'AI 고수' : (recordFilter === 'normal' ? '일반 대국' : '전체');
    if (!items.length) {
      list.innerHTML = '';
      note.textContent = recordCache.length
        ? (label + ' 기록이 아직 없습니다.')
        : '아직 저장된 대국 기록이 없습니다. 한 판 두면 여기에 차곡차곡 쌓입니다.';
      return;
    }
    note.textContent = label + ' ' + items.length + '국 · 최신순';
    var html = '';
    items.forEach(function (it) {
      var rt = String(it.resultText || '');
      var at = rt.indexOf(' · ');
      var head = at >= 0 ? rt.slice(0, at) : rt;
      var detail = at >= 0 ? rt.slice(at + 3) : '';
      var cls = head === '승' ? 'win' : (head === '패' ? 'lose' : 'draw');
      var meta = [
        (it.size || 19) + '줄',
        it.handicap ? it.handicap + '점' : '접바둑 없음',
        it.myColor === 'white' ? '백' : '흑',
        (it.moves || 0) + '수'
      ].join(' · ');
      html += '<li class="rec">' +
        '<span class="rec-res ' + cls + '">' + esc(head) + '</span>' +
        '<div class="rec-main">' +
          '<div class="rec-top"><b>' + esc(it.player || '손님') + '</b><span class="rec-vs">vs</span><span class="rec-opp">' + esc(it.opponent || '상대') + '</span></div>' +
          '<div class="rec-meta">' + esc(meta) + '</div>' +
        '</div>' +
        '<div class="rec-right"><span class="rec-score">' + esc(detail) + '</span><span class="rec-at">' + esc(fmtAt(it.at)) + '</span></div>' +
      '</li>';
    });
    list.innerHTML = html;
  }

  function loadRecords() {
    var note = $('recordsNote'), list = $('recordList');
    if (!note || !list) return;
    note.textContent = '불러오는 중…';
    note.className = 'sheet-note';
    list.innerHTML = '';
    api('/api/baduk/records', null, { timeout: 10000 }).then(function (res) {
      if (!res || !res.ok || !Array.isArray(res.items)) {
        note.textContent = '기록을 불러오지 못했어요. 잠시 뒤 새로고침을 눌러 주세요.';
        note.className = 'sheet-note bad';
        return;
      }
      recordCache = res.items;
      renderRecords();
    });
  }

  function fmtAt(ms) {
    var d = new Date(ms || 0);
    if (isNaN(d.getTime())) return '';
    try {
      var parts = new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(d);
      var o = {};
      parts.forEach(function (p) { o[p.type] = p.value; });
      return (o.month || '') + '/' + (o.day || '') + ' ' + (o.hour || '') + ':' + (o.minute || '');
    } catch (e) {
      return ('0' + (d.getMonth() + 1)).slice(-2) + '/' + ('0' + d.getDate()).slice(-2) + ' ' +
        ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    }
  }

  /* --------------------------------------------------------- 수 두기 */
  function tryPlace(idx) {
    if (!canIPlayNow()) {
      if (S.mode === 'online' && S.room && S.room.view && S.room.view.status !== 'playing') {
        setMsg('지금은 둘 수 없습니다.');
      } else if (S.thinking) {
        setMsg('AI가 생각하고 있어요. 잠시만요.');
      } else {
        setMsg('내 차례가 아닙니다.');
      }
      S.preview = -1; draw(); updateHud();
      return;
    }
    var st = boardState();
    var check = R.tryMove(st, idx);
    if (!check.ok) {
      setMsg(check.reason === 'ko' ? '패 자리에는 바로 둘 수 없어요.' :
        check.reason === 'suicide' ? '자기 돌이 잡히는 자리에는 둘 수 없어요.' :
          check.reason === 'occupied' ? '이미 돌이 있는 자리예요.' : '여기에는 둘 수 없어요.', true);
      S.preview = -1;
      draw();
      updateHud();
      return;
    }
    setMsg('');
    S.preview = -1;
    if (S.mode === 'online') {
      sendAction({ type: 'move', p: idx });
      return;
    }
    applyLocalMove(idx);
  }

  function applyLocalMove(idx) {
    var res = R.tryMove(S.game, idx);
    if (!res.ok) return;
    var color = S.game.toPlay;
    S.game = res.state;
    S.moves.push({ c: color, p: idx });
    beep(res.captured.length ? 'capture' : 'place');
    S.preview = -1;
    draw(); updateHud();
    if (S.game.passes >= 2) { openScoring(); return; }
    if (S.game.toPlay !== S.myColor) aiTurn();
  }

  function localPass() {
    if (!canIPlayNow()) { setMsg('내 차례가 아닙니다.', true); return; }
    if (S.mode === 'online') { sendAction({ type: 'pass' }); return; }
    var color = S.game.toPlay;
    S.game = R.tryPass(S.game).state;
    S.moves.push({ c: color, pass: true });
    S.preview = -1;
    beep('place');
    updateHud(); draw();
    if (S.game.passes >= 2) { openScoring(); return; }
    if (S.game.toPlay !== S.myColor) aiTurn();
  }

  /* ---------------------------------------------------------- AI 두기 */
  function aiTurn() {
    if (S.mode === 'online') return;
    if (!S.game || S.game.finished) return;
    if (S.game.toPlay === S.myColor) return;
    S.thinking = true; S.thinkingText = S.mode === 'pc' ? 'AI 고수가 생각 중…' : 'AI가 생각 중…';
    updateHud();
    var started = Date.now();
    if (S.mode === 'pc') {
      requestPcMove().then(function (mv) {
        // 응수를 받지 못한 경우(null)에는 패스로 처리하지 않고 안내만 남깁니다
        if (mv == null) { S.thinking = false; updateHud(); draw(); return; }
        var wait = Math.max(0, 550 - (Date.now() - started));
        setTimeout(function () { applyAiMove(mv); }, wait);
      });
    } else {
      setTimeout(function () {
        var mv = localAiMove(S.game, S.level);
        applyAiMove(mv);
      }, 350 + Math.random() * 350);
    }
  }

  function applyAiMove(mv) {
    S.thinking = false;
    if (!S.game || S.game.finished) { updateHud(); return; }
    if (mv == null) {
      // 응수를 받지 못한 경우(잠금·오프라인·네트워크 오류) — AI가 둔 것이 아니라 패스가 아니다
      updateHud(); draw();
      return;
    }
    if (mv === 'pass') {
      var color = S.game.toPlay;
      S.game = R.tryPass(S.game).state;
      S.moves.push({ c: color, pass: true });
      beep('place');
      setHint('AI가 둘 곳이 없어 패스했어요. 이어서 두세요.');
      updateHud(); draw();
      if (S.game.passes >= 2) openScoring();
      return;
    }
    var idx = typeof mv === 'number' ? mv : R.pointOf(mv, S.game.size);
    if (idx < 0) { localPass(); return; }
    var res = R.tryMove(S.game, idx);
    if (!res.ok) {
      // AI가 둘 수 없는 자리를 골랐다면 다른 곳을 찾는다
      var alt = localAiMove(S.game, 'easy');
      var idx2 = alt && alt !== 'pass' ? R.pointOf(alt, S.game.size) : -1;
      var res2 = idx2 >= 0 ? R.tryMove(S.game, idx2) : { ok: false };
      if (!res2.ok) { localPass(); return; }
      var c2 = S.game.toPlay;
      S.game = res2.state;
      S.moves.push({ c: c2, p: idx2 });
      beep(res2.captured.length ? 'capture' : 'place');
      updateHud(); draw();
      if (S.game.passes >= 2) openScoring();
      return;
    }
    var color = S.game.toPlay;
    S.game = res.state;
    S.moves.push({ c: color, p: idx });
    beep(res.captured.length ? 'capture' : 'place');
    updateHud(); draw();
    if (S.game.passes >= 2) openScoring();
  }

  function requestPcMove(tries) {
    tries = tries || 0;
    var moves = R.gtpMoves(S.game);
    var body = { size: S.size, komi: S.komi, handicap: S.handicap, moves: moves, level: S.level, passcode: S.passcode,
                 sessionId: S.sessionId || '', name: S.nickname || '손님' };
    return api('/api/baduk/ai-move', body, { timeout: 14000 }).then(function (res) {
      if (res.ok && res.move) return res.move;
      // 다른 사람이 먼저 두고 있으면(busy) 1.5초 간격으로 최대 5회 다시 물어본다 → 여러 명이 동시에 둬도 차례대로 응수
      if (res.busy && tries < 5) {
        var wait = 1 + tries;
        S.thinkingText = 'AI가 다른 대국을 두는 중… 잠시 기다리는 중 (' + wait + '/5)';
        updateHud();
        return new Promise(function (resolve) {
          setTimeout(function () { resolve(requestPcMove(tries + 1)); }, 1500);
        });
      }
      if (res.locked) {
        setMsg('현재 PC AI 고수는 호스트 승인 대기 중입니다 (잠금 상태)', true);
        S.thinking = false; updateHud(); draw();
        openMenu();
        return null;
      }
      if (res.error === 'bad_passcode') {
        setMsg('초대 코드가 맞지 않아요. 다시 확인해 주세요.', true);
        S.thinking = false; openSetup('pc'); return null;
      }
      if (res.error === 'capacity_full') {
        setMsg('지금 ' + (res.max || 3) + '명이 대국 중입니다. 추가 입장은 zipfree 승인 후 가능합니다.', true);
        S.thinking = false; updateHud(); draw();
        return null;
      }
      if (res.offline) {
        setMsg('지금은 AI 고수(PC)가 쉬고 있어요 · 친구와 대국이나 연습 AI를 이용해 주세요', true);
        S.thinking = false; updateHud(); draw();
        return null;
      }
      if (res.busy || res.limited) {
        setMsg('지금 다른 분이 AI 고수와 두고 있어요. 잠시 뒤 다시 눌러 주세요.', true);
        S.thinking = false; updateHud(); draw();
        return null;
      }
      setMsg('AI 응수를 받지 못했어요. 잠시 뒤 다시 시도해 주세요.', true);
      S.thinking = false; updateHud(); draw();
      return null;
    });
  }

  /* ------------------------------------------------ 브라우저 연습 AI */
  function localAiMove(state, level) {
    var n = state.size;
    var myColor = state.toPlay;
    var opp = myColor === 1 ? 2 : 1;
    var cands = [];
    var board = state.board;

    function groupLibs(idx) { return R.group(board, idx, n).liberties; }
    function isEye(idx, color) {
      // 사방이 모두 내 돌이면 자기 집(눈) → 두지 않는다
      var nb = R.neighbors(idx, n);
      if (!nb.length) return false;
      for (var i = 0; i < nb.length; i++) if (board[nb[i]] !== color) return false;
      return true;
    }
    function nearStone(idx) {
      var nb = R.neighbors(idx, n);
      for (var i = 0; i < nb.length; i++) if (board[nb[i]]) return true;
      return false;
    }
    function emptyBoard() {
      for (var i = 0; i < board.length; i++) if (board[i]) return false;
      return true;
    }

    if (emptyBoard()) {
      var mid = Math.floor(n / 2);
      var star = n >= 19 ? 3 : (n >= 13 ? 3 : 2);
      var opts = [star * n + star, (n - 1 - star) * n + (n - 1 - star), (n - 1 - star) * n + star, star * n + (n - 1 - star), mid * n + mid];
      return R.coordOf(opts[Math.floor(Math.random() * opts.length)], n);
    }

    for (var idx = 0; idx < n * n; idx++) {
      if (board[idx]) continue;
      if (isEye(idx, myColor)) continue;
      if (!nearStone(idx)) continue;
      var res = R.tryMove(state, idx);
      if (!res.ok) continue;
      var score = 0;
      score += res.captured.length * 120;
      // 내 돌 안전
      var mine = R.group(res.state.board, idx, n);
      if (mine.liberties === 1) score -= 60;
      else if (mine.liberties === 2) score -= 12;
      // 상대 약한 돌 옆
      var nb = R.neighbors(idx, n);
      for (var q = 0; q < nb.length; q++) {
        if (res.state.board[nb[q]] === opp) {
          var og = R.group(res.state.board, nb[q], n);
          if (og.liberties === 1) score += 55;
          else if (og.liberties === 2) score += 18;
        }
        if (board[nb[q]] === 0) score += 1;
      }
      // 중앙/변 선호 (약하게)
      var c = idx % n, r = Math.floor(idx / n);
      var edge = Math.min(c, r, n - 1 - c, n - 1 - r);
      if (edge === 0) score -= 14; else if (edge === 1) score -= 5;
      if (edge === 2 || edge === 3) score += 6;
      score += Math.random() * 8;
      cands.push({ idx: idx, score: score, coord: R.coordOf(idx, n) });
    }

    if (!cands.length) return 'pass';
    cands.sort(function (a, b) { return b.score - a.score; });
    var pool = level === 'easy' ? Math.min(10, cands.length) : (level === 'mid' ? Math.min(4, cands.length) : 2);
    var pick = cands[Math.floor(Math.random() * pool)];
    if (level !== 'easy' && pick.score < 0) return 'pass';
    // 판이 다 메워졌으면 패스
    if (cands.length < 3 && cands[0].score < 6) return 'pass';
    return pick.coord;
  }

  /* --------------------------------------------------------- 계가 */
  function openScoring() {
    S.preview = -1;
    if (S.mode === 'online') { /* 서버가 열어 줌 */ return; }
    S.dead = {};
    renderScore();
    openDialog('scoreDialog');
  }

  function renderScore() {
    var st = boardState();
    if (!st) return;
    var dead = Object.keys(S.dead).map(Number);
    var sc = R.score(st, dead);
    var lead = sc.winner === 0 ? '무승부' : (sc.winner === 1 ? '흑' : '백') + ' ' + sc.margin.toFixed(1) + '집 앞';
    $('scoreLine').textContent = '흑 ' + sc.black.toFixed(1) + '집 · 백 ' + sc.white.toFixed(1) + '집 → ' + lead;
    draw();
  }

  function toggleDead(idx) {
    var st = boardState();
    if (!st || !st.board[idx]) return;
    if (S.mode === 'online') {
      var v = S.room.view;
      if (v.status !== 'scoring') return;
      var color = v.myColor;
      var mine = ((v.deadBy || {})[color] || []).slice();
      var at = mine.indexOf(idx);
      if (at >= 0) mine.splice(at, 1); else mine.push(idx);
      sendAction({ type: 'dead', list: mine });
      return;
    }
    if (S.dead[idx]) delete S.dead[idx]; else S.dead[idx] = true;
    renderScore();
  }

  function confirmScore() {
    if (S.mode === 'online') { sendAction({ type: 'count' }); return; }
    var st = boardState();
    var dead = Object.keys(S.dead).map(Number);
    var sc = R.score(st, dead);
    closeAll();
    finishLocal(sc.winner, 'score', sc);
  }

  /* --------------------------------------------------- 온라인 대전 */
  function connectRoomWs() {
    if (!S.room || !S.room.token) return;
    if (S.wsTimer) clearTimeout(S.wsTimer);
    var url = API.replace('https://', 'wss://') + '/api/baduk/room-ws?code=' + S.room.code + '&token=' + S.room.token;
    try {
      var ws = new WebSocket(url);
      S.room.ws = ws;
      ws.onopen = function () { stopPolling(); };
      ws.onmessage = function (ev) {
        try { handleView(JSON.parse(ev.data)); } catch (e) {}
      };
      ws.onclose = function () {
        S.room.ws = null;
        if (S.room) { startPolling(); S.wsTimer = setTimeout(connectRoomWs, 4000); }
      };
      ws.onerror = function () { try { ws.close(); } catch (e) {} };
    } catch (e) {
      startPolling();
    }
  }

  function startPolling() {
    stopPolling();
    S.pollTimer = setInterval(function () {
      if (!S.room) return stopPolling();
      api('/api/baduk/state?code=' + S.room.code + '&token=' + S.room.token, null, { timeout: 8000 })
        .then(function (v) { if (v && v.ok) handleView(v); });
    }, 2200);
  }

  function stopPolling() {
    if (S.pollTimer) { clearInterval(S.pollTimer); S.pollTimer = null; }
  }

  function handleView(v) {
    if (!v || !v.ok || !S.room) return;
    if (v.code && String(v.code) !== String(S.room.code)) return;
    S.room.view = v;
    S.room.myColor = v.myColor || S.room.myColor;
    S.dead = {};
    var deadBy = v.deadBy || {};
    [1, 2].forEach(function (c) {
      (deadBy[c] || []).forEach(function (idx) { S.dead[idx] = true; });
    });
    if (v.moves) S.room.moveLog = v.moves;
    updateHud();
    resize();
    draw();

    if (v.status === 'playing') {
      if ($('waitDialog').open) closeAll();
      if (S.resultShown) { S.resultShown = false; if ($('resultDialog').open) $('resultDialog').close(); }
      setHint(v.toPlay === v.myColor ? '내 차례입니다. 바둑판을 눌러 주세요.' : '상대가 두는 중…');
      if ($('scoreDialog').open) $('scoreDialog').close();
    } else if (v.status === 'scoring') {
      if (!$('scoreDialog').open) { renderScore(); openDialog('scoreDialog'); }
      renderScore();
      var ready = v.ready || {};
      $('scoreMsg').textContent = (ready[v.myColor] ? '확정을 눌렀습니다. 상대를 기다리는 중…' : '');
      $('scoreConfirm').disabled = !!ready[v.myColor];
    } else if (v.status === 'ended') {
      if ($('scoreDialog').open) $('scoreDialog').close();
      if (!S.resultShown && v.result) {
        S.resultShown = true;
        saveOnlineRecord(v);
        showResult(v.result.winner, v.result.reason, v.result.detail || {
          black: v.result.black, white: v.result.white, margin: v.result.margin, komi: v.komi,
          blackStones: 0, blackTerr: 0, whiteStones: 0, whiteTerr: 0
        });
      }
    } else if (v.status === 'waiting') {
      setHint('친구가 들어오기를 기다리는 중입니다.');
    }
  }

  function sendAction(payload) {
    if (!S.room) return;
    var body = Object.assign({ code: S.room.code, token: S.room.token }, payload);
    if (S.room.ws && S.room.ws.readyState === 1) {
      S.room.ws.send(JSON.stringify(payload));
      return;
    }
    api('/api/baduk/action', body, { timeout: 10000 }).then(function (res) {
      if (!res.ok && res.error) {
        if (res.error === 'not_your_turn') setMsg('내 차례가 아닙니다.', true);
        else if (res.error === 'ko') setMsg('패 자리에는 바로 둘 수 없어요.', true);
        else setMsg('잠시 뒤 다시 시도해 주세요. (' + res.error + ')', true);
      }
    });
  }

  function createRoom() {
    var nick = ($('nickInput').value || '').trim() || '손님';
    S.nickname = nick; store.set('nick', nick);
    setSetupMsg('방을 만드는 중…');
    api('/api/baduk/create', {
      name: nick, size: S.size, komi: S.komi, handicap: S.handicap,
      color: S.colorPick === 'random' ? 'random' : S.colorPick
    }, { timeout: 15000 }).then(function (res) {
      if (!res.ok || !res.token) {
        setSetupMsg('방을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.', true);
        return;
      }
      S.room = { code: String(res.code), token: res.token, myColor: res.myColor, view: res, moveLog: [], isHost: true };
      S.inviteCode = '';
      S.resultShown = false;
      closeAll();
      $('roomCode').textContent = S.room.code;
      var link = location.origin + location.pathname + '?room=' + S.room.code;
      $('shareLink').value = link;
      $('waitState').innerHTML = '<span class="spinner"></span> 친구가 들어오기를 기다리는 중…';
      openDialog('waitDialog');
      handleView(res);
      connectRoomWs();
      updateNetBadge();
    });
  }

  function joinRoom(code) {
    var nick = ($('nickInput').value || '').trim() || '손님';
    S.nickname = nick; store.set('nick', nick);
    setSetupMsg('방에 들어가는 중…');
    api('/api/baduk/join', { code: code, name: nick }, { timeout: 15000 }).then(function (res) {
      if (!res.ok) {
        var why = res.error === 'no_room' ? '그런 방이 없어요. 코드를 확인해 주세요.' :
          res.error === 'full' ? '방이 이미 가득 찼어요.' :
            res.error === 'finished' ? '이미 끝난 방이에요. 새 방을 만들어 보세요.' : '들어가지 못했어요. (' + (res.error || '오류') + ')';
        setSetupMsg(why, true);
        if (res.error === 'no_room' || res.error === 'finished') {
          // 초대가 만료된 방이면 새 방을 만들 수 있게 설정을 되살립니다
          S.inviteCode = '';
          applyInviteUI();
          setSetupMsg(why, true);
        }
        return;
      }
      S.room = { code: String(res.code || code), token: res.token, myColor: res.myColor, view: res, moveLog: [], isHost: false };
      S.inviteCode = '';
      S.resultShown = false;
      S.size = res.size; S.handicap = res.handicap; S.komi = res.komi;
      closeAll();
      handleView(res);
      connectRoomWs();
      updateNetBadge();
      if (res.status === 'waiting') {
        $('roomCode').textContent = S.room.code;
        $('shareLink').value = location.origin + location.pathname + '?room=' + S.room.code;
        openDialog('waitDialog');
      }
    });
  }

  function updateNetBadge() {
    var b = $('netBadge');
    if (S.mode === 'pc') {
      api('/api/baduk/ai-status', null, { timeout: 8000 }).then(function (r) {
        if (r.locked) { b.textContent = 'AI 고수 · 잠금'; b.className = 'badge off'; $('sideNote').textContent = 'PC AI 고수는 호스트 승인 대기 중입니다 (잠금 상태)'; }
        else if (r.online) { b.textContent = 'AI 고수 · 연결됨'; b.className = 'badge on'; }
        else { b.textContent = 'AI 고수 · PC 꺼짐'; b.className = 'badge off'; }
      });
    } else if (S.mode === 'online') {
      b.textContent = S.room ? ('방 ' + S.room.code) : '온라인';
      b.className = 'badge on';
    } else {
      b.textContent = '연습 대국';
      b.className = 'badge';
    }
  }

  /* --------------------------------------------------------- 대화상자 */
  function openDialog(id) {
    var d = $(id);
    if (!d) return;
    if (!d.open) {
      try { d.showModal(); } catch (e) { d.setAttribute('open', ''); }
    }
  }
  function closeAll() {
    ['menuDialog', 'setupDialog', 'waitDialog', 'scoreDialog', 'resultDialog', 'helpDialog', 'recordsDialog'].forEach(function (id) {
      var d = $(id);
      if (d && d.open) d.close();
    });
  }
  function setMsg(text, bad) {
    var m = $('setupMsg');
    if (m) { m.textContent = text || ''; m.className = 'msg' + (bad ? ' bad' : ''); }
    if (text && bad) setHint(text);
  }
  function setSetupMsg(text, bad) {
    var m = $('setupMsg');
    m.textContent = text || '';
    m.className = 'msg' + (bad ? ' bad' : '');
  }

  /* ------------------------------------------------------------ 메뉴 */
  function openMenu() {
    closeAll();
    leaveSession();
    S.thinking = false;
    S.preview = -1;
    updateHud();
    // PC AI 상태 미리 확인
    api('/api/baduk/ai-status', null, { timeout: 7000 }).then(function (r) {
      var st = $('pcState');
      var card = $('modePc');
      if (r.locked) {
        st.textContent = '호스트 승인 대기 중 (잠금 상태)';
        card.classList.add('locked');
      } else if (r.online) {
        st.textContent = r.capacityFull
          ? ('지금 ' + (r.max || 3) + '명이 대국 중 · 추가 입장은 zipfree 승인 후')
          : ('zipfree PC의 KataGo · 지금 연결됨' + (r.max ? ' (' + (r.active || 0) + '/' + r.max + ')' : ''));
        card.classList.remove('locked');
      } else {
        st.textContent = 'PC가 쉬고 있어요 · 잠시 뒤 다시';
        card.classList.remove('locked');
      }
    }).catch(function () {});
    openDialog('menuDialog');
  }

  function openSetup(mode) {
    S.mode = mode;
    closeAll();
    $('setupMode').textContent = mode === 'pc' ? 'AI 고수 (PC)' : mode === 'local' ? '연습 AI' : '친구와 대전';
    $('setupTitle').textContent = mode === 'online' ? '방을 만들거나 들어가세요' : '판을 골라 주세요';
    $('passcodeField').hidden = mode !== 'pc';
    $('nickField').hidden = false;
    $('roomField').hidden = mode !== 'online';
    $('levelField').hidden = mode === 'online';
    var lv = $('levelSeg').querySelectorAll('button');
    lv[0].textContent = mode === 'pc' ? '프로 9단' : '어려움';
    lv[1].textContent = mode === 'pc' ? '프로 5단' : '보통';
    lv[2].textContent = mode === 'pc' ? '프로 1단' : '입문';
    $('handicapField').hidden = mode !== 'online' ? false : false;
    $('startBtn').textContent = mode === 'online' ? '방 만들기' : '시작하기';
    if (mode === 'pc') {
      api('/api/baduk/ai-config', null, { timeout: 8000 }).then(function (r) {
        var pf = $('passcodeField');
        var inp = $('passcodeInput');
        if (r.passcodeSet) {
          pf.hidden = false;
          inp.placeholder = '호스트에게 받은 초대 코드';
          inp.value = S.passcode || '';
        } else {
          pf.hidden = true;
        }
        if (r.locked) setSetupMsg('지금은 잠금 상태입니다. 호스트 승인 후 이용할 수 있어요.', true);
        else setSetupMsg('');
      });
    }
    $('nickInput').value = S.nickname || '';
    setSetupMsg('');
    if (mode === 'online') applyInviteUI();
    openDialog('setupDialog');
  }

  /* 초대 링크로 들어온 경우 — 새 방을 만드는 설정 대신 '이 방에 들어가기'만 보여 줍니다 */
  function applyInviteUI() {
    var inv = S.mode === 'online' && !!S.inviteCode;
    if (S.mode !== 'online') return;
    var sum = inv ? ('초대받은 방 ' + S.inviteCode) : '방을 만들거나 들어가세요';
    $('setupTitle').textContent = sum;
    $('sizeField').hidden = inv;
    $('colorField').hidden = inv;
    $('handicapField').hidden = inv;
    $('roomField').hidden = inv;
    $('startBtn').textContent = inv ? '이 방에 들어가기' : '방 만들기';
    if (inv) {
      setSetupMsg('초대받은 방 ' + S.inviteCode + ' · 닉네임을 넣고 아래 [이 방에 들어가기]를 누르세요.');
    }
  }

  /* --------------------------------------------------------- 이벤트 */
  canvas.addEventListener('pointerdown', function (ev) {
    ev.preventDefault();
    if (!boardState()) return;
    var idx = pointAt(ev);
    if (idx < 0) return;
    var st = boardState();
    if (S.mode === 'online' && S.room && S.room.view && S.room.view.status === 'scoring') { toggleDead(idx); return; }
    if ($('scoreDialog').open && S.mode !== 'online') { toggleDead(idx); return; }
    if (st.board[idx]) {
      setMsg('이미 돌이 있는 자리예요.', true);
      return;
    }
    if (S.previewMode) {
      // 내 차례일 때만 미리보기를 띄운다 (AI 차례에 누르면 안내만)
      if (!canIPlayNow()) {
        setMsg(S.thinking ? 'AI가 생각하고 있어요. 잠시만요.' : '내 차례가 아닙니다.', true);
        S.preview = -1; draw(); updateHud();
        return;
      }
      if (S.preview === idx) { tryPlace(idx); }
      else { S.preview = idx; setMsg(''); draw(); updateHud(); }
    } else {
      tryPlace(idx);
    }
  });

  canvas.addEventListener('pointermove', function (ev) {
    if (matchMedia('(pointer:coarse)').matches) return;
    var idx = pointAt(ev);
    if (idx !== S.hover) { S.hover = idx; draw(); }
  });
  canvas.addEventListener('pointerleave', function () { S.hover = -1; draw(); });

  $('pvConfirm').addEventListener('click', function () { if (S.preview >= 0) tryPlace(S.preview); });
  $('pvCancel').addEventListener('click', function () {
    S.preview = -1; setMsg(''); draw(); updateHud();
  });
  $('passBtn').addEventListener('click', function () { localPass(); });
  $('resignBtn').addEventListener('click', function () {
    if (S.mode === 'online') {
      if (!S.room || !S.room.view || S.room.view.status !== 'playing') { setMsg('지금은 기권할 수 없어요.', true); return; }
      if (window.confirm('기권하면 상대가 이깁니다. 기권할까요?')) sendAction({ type: 'resign' });
      return;
    }
    if (!S.game || S.game.finished) return;
    if (window.confirm('기권하면 상대가 이깁니다. 기권할까요?')) {
      finishLocal(S.myColor === 1 ? 2 : 1, 'resign', null);
    }
  });
  $('newBtn').addEventListener('click', function () { openMenu(); });
  $('helpBtn').addEventListener('click', function () { openDialog('helpDialog'); });
  $('recordsBtn').addEventListener('click', function () { openRecords(); });
  if ($('menuRecordsBtn')) $('menuRecordsBtn').addEventListener('click', function () { openRecords(); });
  $('recordsRefresh').addEventListener('click', function () { loadRecords(); });
  $('recordFilterSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    recordFilter = b.dataset.rf || 'all';
    [].forEach.call(this.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
    renderRecords();
  });
  $('soundBtn').addEventListener('click', function () {
    S.sound = !S.sound; store.set('sound', S.sound);
    this.textContent = S.sound ? '소리' : '무음';
    this.setAttribute('aria-pressed', String(S.sound));
  });

  $('modePc').addEventListener('click', function () {
    api('/api/baduk/ai-status', null, { timeout: 7000 }).then(function (r) {
      if (r.locked) {
        $('menuNote').textContent = '현재 PC AI 고수는 호스트 승인 대기 중입니다 (잠금 상태). zipfree 승인 후 이용할 수 있어요.';
        $('menuNote').className = 'sheet-note bad';
        return;
      }
      if (r.capacityFull) {
        $('menuNote').textContent = '지금 ' + (r.max || 3) + '명이 대국 중입니다. 추가 입장은 zipfree 승인 후 가능합니다.';
        $('menuNote').className = 'sheet-note bad';
      } else {
        $('menuNote').textContent = 'AI 고수는 zipfree 승인 후 열립니다.';
        $('menuNote').className = 'sheet-note';
      }
      openSetup('pc');
    });
  });
  $('modeLocal').addEventListener('click', function () { openSetup('local'); });
  $('modeOnline').addEventListener('click', function () { S.inviteCode = ''; openSetup('online'); });

  $('sizeSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    [].forEach.call(this.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
    S.size = parseInt(b.dataset.size, 10);
  });
  $('colorSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    [].forEach.call(this.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
    S.colorPick = b.dataset.color;
  });
  $('handicapSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    [].forEach.call(this.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
    S.handicap = parseInt(b.dataset.h, 10);
    S.komi = S.handicap > 0 ? 0.5 : 6.5;
    // 접바둑이면 흑 고정
    if (S.handicap > 0) {
      [].forEach.call($('colorSeg').querySelectorAll('button'), function (x) {
        x.classList.toggle('on', x.dataset.color === 'black');
        x.disabled = x.dataset.color !== 'black';
      });
      S.colorPick = 'black';
    } else {
      [].forEach.call($('colorSeg').querySelectorAll('button'), function (x) { x.disabled = false; });
    }
  });
  $('levelSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    [].forEach.call(this.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
    S.level = b.dataset.level;
  });
  $('previewChk').addEventListener('change', function () {
    S.previewMode = this.checked; store.set('preview', S.previewMode);
  });

  $('startBtn').addEventListener('click', function () {
    if (S.mode === 'online') {
      if (S.inviteCode) {
        var c = ($('roomCodeInput').value || S.inviteCode).replace(/\D/g, '').slice(0, 4);
        if (c.length === 4) { joinRoom(c); return; }
      }
      createRoom(); return;
    }
    if (S.mode === 'pc') {
      var code = ($('passcodeInput').value || '').trim();
      if (!$('passcodeField').hidden && !code) {
        setSetupMsg('초대 코드를 입력해 주세요.', true);
        $('passcodeInput').focus();
        return;
      }
      S.passcode = code;
      setSetupMsg('초대 코드와 AI 고수 연결을 확인하는 중…');
      api('/api/baduk/ai-verify', { passcode: code, name: S.nickname || '손님', sessionId: S.sessionId || '' }, { timeout: 8000 }).then(function (r) {
        if (r.locked) { setSetupMsg('현재 PC AI 고수는 호스트 승인 대기 중입니다 (잠금 상태)', true); return; }
        if (r.error === 'bad_passcode') { setSetupMsg('초대 코드가 맞지 않아요. 다시 확인해 주세요.', true); $('passcodeInput').focus(); return; }
        if (r.error === 'capacity_full') {
          setSetupMsg('지금 ' + (r.max || 3) + '명이 대국 중입니다. 추가 입장은 zipfree 승인 후 가능합니다.', true);
          return;
        }
        if (!r.ok) { setSetupMsg('지금은 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.', true); return; }
        if (!r.online) { setSetupMsg('지금은 AI 고수(PC)가 쉬고 있어요 · 친구와 대국이나 연습 AI를 이용해 주세요', true); return; }
        S.sessionId = r.sessionId || '';
        startSessionTimer();
        startLocalGame();
      });
      return;
    }
    startLocalGame();
  });

  $('joinBtn').addEventListener('click', function () {
    var code = ($('roomCodeInput').value || '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) { setSetupMsg('방 코드 4자리를 넣어 주세요.', true); return; }
    joinRoom(code);
  });

  $('copyBtn').addEventListener('click', function () {
    var inp = $('shareLink');
    inp.select();
    try {
      if (navigator.clipboard) navigator.clipboard.writeText(inp.value);
      else document.execCommand('copy');
      this.textContent = '복사됨';
      var self = this;
      setTimeout(function () { self.textContent = '복사'; }, 1500);
    } catch (e) {}
  });

  $('scoreConfirm').addEventListener('click', function () { confirmScore(); });
  $('resultRematch').addEventListener('click', function () {
    if (S.mode === 'online') { sendAction({ type: 'rematch' }); closeAll(); return; }
    if (S.mode === 'pc') {
      // 기권·계가로 자리를 반환했으니 재대국 전에 다시 확인한다 (정원이 차면 메뉴로)
      api('/api/baduk/ai-verify', { passcode: S.passcode, name: S.nickname || '손님', sessionId: '' }, { timeout: 8000 }).then(function (r) {
        if (r && r.ok && r.sessionId) {
          S.sessionId = r.sessionId;
          startSessionTimer();
          closeAll();
          startLocalGame();
        } else {
          closeAll();
          openMenu();
        }
      });
      return;
    }
    closeAll();
    startLocalGame();
  });
  $('resultNew').addEventListener('click', function () { closeAll(); openMenu(); });

  [].forEach.call(document.querySelectorAll('[data-close]'), function (b) {
    b.addEventListener('click', function () {
      var d = b.closest('dialog');
      if (d && d.open) d.close();
      if (d && d.id === 'menuDialog' && !S.game && !S.room) {
        location.href = '../';
        return;
      }
      if (d && d.id === 'setupDialog' && !S.game && !S.room) {
        openMenu();
        return;
      }
      if (d && d.id === 'waitDialog' && S.room) {
        // 대기실만 닫고 방은 유지 (들어오면 시작)
        setHint('친구가 들어오면 시작합니다. 방 코드 ' + S.room.code);
      }
    });
  });
  $('menuDialog').addEventListener('cancel', function (e) {
    if (!S.game && !S.room) {
      e.preventDefault();
      location.href = '../';
    }
  });
  $('setupDialog').addEventListener('cancel', function (e) {
    if (!S.game && !S.room) {
      e.preventDefault();
      openMenu();
    }
  });

  window.addEventListener('resize', function () { resize(); });
  if (window.ResizeObserver) new ResizeObserver(function () { resize(); }).observe($('boardWrap'));

  /* --------------------------------------------------------- 시작 */
  function boot() {
    var params = new URLSearchParams(location.search);
    $('soundBtn').textContent = S.sound ? '소리' : '무음';
    $('previewChk').checked = !!S.previewMode;
    resize();
    updateHud();
    draw();

    var roomCode = (params.get('room') || '').replace(/\D/g, '').slice(0, 4);
    if (roomCode && roomCode.length === 4) {
      S.mode = 'online';
      S.inviteCode = roomCode;
      openSetup('online');
      $('roomCodeInput').value = roomCode;
      $('nickInput').value = S.nickname || '';
    } else {
      openMenu();
    }

    // 지난 친구 대전은 '이어하기' 버튼으로만 복원합니다 (저절로 열지 않음)
    var saved = null;
    try { saved = JSON.parse(sessionStorage.getItem('baduk:room') || 'null'); } catch (e) { saved = null; }
    if (saved && saved.code && saved.token && !roomCode) {
      S.savedRoom = saved;
      $('resumeRow').hidden = false;
      $('resumeCode').textContent = '방 ' + saved.code;
      $('resumeBtn').addEventListener('click', function () { resumeRoom(saved); });
    } else {
      $('resumeRow').hidden = true;
    }
  }

  function resumeRoom(saved) {
    S.room = { code: saved.code, token: saved.token, myColor: saved.myColor || 1, view: null, moveLog: [], isHost: true };
    S.mode = 'online';
    S.nickname = saved.name || S.nickname;
    api('/api/baduk/state?code=' + saved.code + '&token=' + saved.token, null, { timeout: 8000 }).then(function (v) {
      if (v && v.ok) {
        closeAll();
        handleView(v);
        connectRoomWs();
        updateNetBadge();
      } else {
        S.room = null;
        $('resumeRow').hidden = true;
        try { sessionStorage.removeItem('baduk:room'); } catch (e) {}
        setSetupMsg('지난 방은 이미 끝났어요. 새로 시작해 주세요.', true);
      }
    });
  }

  function saveRoom() {
    try {
      if (S.room) sessionStorage.setItem('baduk:room', JSON.stringify({ code: S.room.code, token: S.room.token, myColor: S.room.myColor, name: S.nickname }));
      else sessionStorage.removeItem('baduk:room');
    } catch (e) {}
  }

  // 방 정보가 바뀔 때마다 저장
  setInterval(saveRoom, 3000);

  window.addEventListener('pageshow', function (ev) {
    if (ev.persisted) { try { location.reload(); } catch (e) {} }
  });

  window.addEventListener('pagehide', function () {
    if (S.mode !== 'pc' || !S.sessionId) return;
    try {
      fetch(API + '/api/baduk/ai-leave', {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: S.sessionId })
      });
    } catch (e) {}
  });

  window.addEventListener('load', boot);
})();
