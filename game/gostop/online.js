/* 사람과 대전 — 온라인 2인 맞고 / 3인 고스톱 (manhwa-visitor-counter Worker) */
(function () {
  'use strict';
  var API = 'https://manhwa-visitor-counter.wooinzip.workers.dev/api/gostop';
  var SESSION_KEY = 'rea-gostop-online-session';
  var NICK_KEY = 'rea-gostop-nick';
  var POLL_MS = 1500;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var session = null;
  var state = null;
  var seq = -1;
  var pollTimer = null;
  var online = false;
  var prevGame = null;
  var busy = false;
  var netErrors = 0;
  var shownResultSeq = -1;
  var countedResultRound = -1;
  var myWins = 0;
  var myNet = 0;
  var chosenPlayers = 3;
  var pendingForce = false;
  var lobbyDismissed = false;

  function toast(msg) { if (window.REA) REA.toast(msg); }

  function savedNick() {
    try { return localStorage.getItem(NICK_KEY) || ''; } catch (e) { return ''; }
  }
  function rememberNick(name) {
    try { localStorage.setItem(NICK_KEY, name); } catch (e) { /* storage may be off */ }
  }
  function loadSession() {
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function storeSession() {
    try {
      if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (e) { /* ignore */ }
  }
  function roomParam() {
    var m = location.search.match(/[?&]room=(\d{4})/);
    return m ? m[1] : '';
  }
  function inviteLink(code) {
    return location.origin + location.pathname + '?room=' + code;
  }
  function setMsg(text, ok) {
    var el = $('onlineMsg');
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
  }

  /* ---------------- 로비 ---------------- */
  function openLobby(code) {
    lobbyDismissed = false;
    var dialog = $('onlineDialog');
    if (code) $('onlineCode').value = code;
    var nick = $('onlineNick');
    if (!nick.value) nick.value = savedNick();
    if (dialog.showModal && !dialog.open) dialog.showModal();
    setTimeout(function () { (nick.value ? $('onlineCode') : nick).focus(); }, 60);
  }
  function closeLobby() {
    var dialog = $('onlineDialog');
    if (dialog.open) dialog.close();
  }
  function dismissLobby() {
    lobbyDismissed = true;
    closeLobby();
  }
  function showSetup() {
    $('onlineSetup').hidden = false;
    $('onlineWait').hidden = true;
    setMsg('');
  }
  function showWaiting(v) {
    if (!lobbyDismissed && !$('onlineDialog').open) openLobby(v.code);
    $('onlineSetup').hidden = true;
    $('onlineWait').hidden = false;
    $('waitCode').textContent = v.code;
    $('waitCount').textContent = v.joined + '/' + v.slots + '명';
    $('waitPlayers').innerHTML = v.players.map(function (p) {
      return '<li><span class="dot"></span>' + esc(p.name) + (p.host ? '<span class="host">방장</span>' : '') + '</li>';
    }).join('') + Array.from({ length: Math.max(0, v.slots - v.joined) }, function () {
      return '<li class="empty">기다리는 중…</li>';
    }).join('');
    $('waitNote').textContent = v.joined < v.slots
      ? (v.slots - v.joined) + '명 더 들어오면 바로 시작합니다.'
      : '모두 모였습니다. 곧 시작합니다…';
    $('waitLink').value = inviteLink(v.code);
    $('waitTitle').textContent = v.maxPlayers === 3 ? '3인 고스톱 방' : '2인 맞고 방';
  }
  function badge(text, cls, short) {
    var el = $('onlineBadge');
    el.innerHTML = '<i></i><span class="ob-full">' + esc(text) + '</span><span class="ob-mini">' + esc(short || text) + '</span>';
    el.className = 'online-badge show' + (cls ? ' ' + cls : '');
  }
  function hideBadge() { $('onlineBadge').className = 'online-badge'; }

  async function api(path, options) {
    var out = null;
    for (var attempt = 1; attempt <= 3; attempt++) {
      var res = await fetch(API + path, Object.assign({
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }
      }, options || {}));
      var data;
      try { data = await res.json(); } catch (e) { data = { ok: false, message: '서버 응답을 읽지 못했습니다.' }; }
      out = { status: res.status, data: data };
      var busy = res.status >= 500 && data && /잠시/.test(data.message || '');
      if (!busy || attempt === 3) return out;
      await new Promise(function (resolve) { setTimeout(resolve, 900 * attempt); });
    }
    return out;
  }

  async function createRoom() {
    if (busy) return;
    var name = $('onlineNick').value.trim();
    if (!name) { setMsg('닉네임을 적어 주세요.'); $('onlineNick').focus(); return; }
    busy = true; $('onlineCreate').disabled = true; setMsg('방을 만드는 중…', true);
    try {
      var r = await api('/create', { method: 'POST', body: JSON.stringify({ name: name, players: chosenPlayers }) });
      if (!r.data.ok) { setMsg(r.data.message || '방을 만들지 못했습니다.'); return; }
      enter(r.data);
    } catch (e) {
      setMsg('서버에 연결하지 못했습니다. 잠시 뒤 다시 해 주세요.');
    } finally {
      busy = false; $('onlineCreate').disabled = false;
    }
  }

  async function joinRoom() {
    if (busy) return;
    var code = ($('onlineCode').value || '').replace(/\D/g, '');
    if (code.length !== 4) { setMsg('방 코드 4자리를 적어 주세요.'); $('onlineCode').focus(); return; }
    var name = $('onlineNick').value.trim();
    if (!name) { setMsg('닉네임을 적어 주세요.'); $('onlineNick').focus(); return; }
    busy = true; $('onlineJoin').disabled = true; setMsg('방에 들어가는 중…', true);
    try {
      var r = await api('/join', { method: 'POST', body: JSON.stringify({ code: code, name: name }) });
      if (!r.data.ok) { setMsg(r.data.message || '들어가지 못했습니다.'); return; }
      enter(r.data);
    } catch (e) {
      setMsg('서버에 연결하지 못했습니다. 잠시 뒤 다시 해 주세요.');
    } finally {
      busy = false; $('onlineJoin').disabled = false;
    }
  }

  async function tryRejoin() {
    var s = loadSession();
    if (!s || !s.code || !s.token) return false;
    if (roomParam() && roomParam() !== s.code) return false;
    try {
      var r = await api('/state?code=' + s.code + '&token=' + encodeURIComponent(s.token) + '&since=-1');
      if (!r.data.ok) { clearSession(); return false; }
      session = s;
      applyView(r.data);
      startPolling();
      return true;
    } catch (e) { return false; }
  }

  function enter(data) {
    myWins = 0; myNet = 0; countedResultRound = -1; shownResultSeq = -1;
    session = { code: data.code, token: data.token, seat: data.seat, name: data.youName, maxPlayers: data.maxPlayers };
    seq = data.seq;
    storeSession();
    rememberNick(data.youName || $('onlineNick').value.trim());
    setMsg('');
    applyView(data);
    startPolling();
  }

  function clearSession() {
    session = null; state = null; seq = -1; shownResultSeq = -1; countedResultRound = -1; myWins = 0; myNet = 0;
    storeSession();
    stopPolling();
    hideBadge();
  }

  async function leaveRoom(silent) {
    if (session) {
      try { await api('/leave', { method: 'POST', body: JSON.stringify({ code: session.code, token: session.token }) }); } catch (e) { /* leaving anyway */ }
    }
    clearSession();
    if (window.REA) {
      REA.setOnline(false); online = false;
      if (prevGame) REA.game = prevGame;
      ['threeMode', 'twoMode', 'settingsButton'].forEach(function (id) { var el = $(id); if (el) el.disabled = false; });
      var draw = $('drawnCard'); if (draw) draw.classList.remove('online-draw');
      REA.render();
    }
    closeLobby();
    if (!silent) {
      var url = location.pathname;
      history.replaceState(null, '', url);
      toast('방에서 나왔습니다.');
    }
  }

  /* ---------------- 상태 반영 ---------------- */
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () { fetchState(false); }, POLL_MS);
    fetchState(false);
  }
  function stopPolling() { clearInterval(pollTimer); pollTimer = null; }

  async function fetchState(force) {
    if (!session) return;
    try {
      var r = await api('/state?code=' + session.code + '&token=' + encodeURIComponent(session.token) + '&since=' + (force ? -1 : seq));
      if (!r.data.ok) {
        if (r.status === 404 || r.status === 403) {
          clearSession();
          openLobby();
          showSetup();
          setMsg(r.data.message || '방이 사라졌습니다. 새로 만들어 주세요.');
        }
        return;
      }
      netErrors = 0;
      if (r.data.unchanged) return;
      applyView(r.data);
    } catch (e) {
      netErrors++;
      if (netErrors === 4) toast('서버와 연결이 느립니다. 잠시 기다려 주세요.');
    }
  }

  function applyView(v) {
    // 늦게 도착한 옛 응답이 최신 상태를 덮어쓰지 않게 한다.
    if (state && Number.isFinite(v.seq) && Number.isFinite(seq) && v.seq < seq) return;
    state = v;
    seq = v.seq;
    if (v.status === 'waiting') {
      showWaiting(v);
      badge('방 ' + v.code + ' · ' + v.joined + '/' + v.slots + ' 대기', 'wait');
      return;
    }
    if (v.status === 'closed') {
      stopPolling();
      if (online) renderGame(v);
      badge('방 ' + v.code + ' · 닫힘');
      if (window.REA) REA.openModal('방이 닫혔습니다', '<p>상대가 방에서 나갔습니다. 새 방을 만들어 다시 시작해 주세요.</p><div class="modal-actions"><button data-online="lobby">새 방 만들기</button><button data-online="exit" class="primary">게임방으로</button></div>', 'onlineClosed');
      return;
    }
    closeLobby();
    renderGame(v);
  }

  function shadowGame(v) {
    var g = Object.create(shadowProto);
    Object.assign(g, JSON.parse(JSON.stringify(v.game)));
    return g;
  }

  var shadowProto = {
    getScore: function (p) {
      return GoStop.score(this.captured[p], { sakeAsPi: this.sakeAsPi[p] });
    },
    shakeOptions: function () {
      if (this.phase !== 'play' || this.turn !== 0) return [];
      var months = [], hand = this.hands[0], table = this.table, shaken = this.shakesMonths[0] || [];
      for (var m = 1; m <= 12; m++) {
        if (hand.filter(function (c) { return c.m === m; }).length === 3 &&
          !table.some(function (c) { return c.m === m; }) && shaken.indexOf(m) < 0) months.push(m);
      }
      return months;
    },
    bombOptions: function () {
      if (this.phase !== 'play' || this.turn !== 0) return [];
      var out = [], hand = this.hands[0], table = this.table, players = this.players;
      for (var m = 1; m <= 12; m++) {
        var n = hand.filter(function (c) { return c.m === m; }).length;
        var f = table.filter(function (c) { return c.m === m; }).length;
        if (n === 3 && f === 1) out.push({ month: m, count: 3 });
        else if (players === 2 && n === 2 && f === 2) out.push({ month: m, count: 2 });
      }
      return out;
    },
    recommend: function () { return null; }
  };

  function renderGame(v) {
    if (!window.REA) return;
    if (!online) {
      prevGame = REA.game;
      online = true;
      REA.setOnline(true);
    }
    REA.setNames(v.players.map(function (p) { return p.name; }));
    if (REA.cancelDeal) REA.cancelDeal();
    REA.game = shadowGame(v);
    REA.render();
    syncLabels(v);
    updateScoreNote(v);
    maybeModal(v);
  }

  function syncLabels(v) {
    if (!v.game) return;
    $('modeTitle').textContent = '온라인 ' + v.maxPlayers + '인 · 방 ' + v.code;
    var off = document.querySelector('.offline');
    if (off) off.innerHTML = '<i></i> 온라인 대전';
    $('roundLabel').textContent = v.round + '번째 판 · 온라인 ' + (v.maxPlayers === 3 ? '3인 고스톱' : '2인 맞고');
    $('newButton').textContent = '방 나가기';
    var nodes = document.querySelectorAll('#opponents .opponent');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i], idx = i + 1, p = v.players[idx];
      if (!p) continue;
      var small = node.querySelector('.player-head small');
      if (small) {
        var go = small.querySelector('.go-tag');
        small.textContent = '';
        small.appendChild(document.createTextNode((p.left ? '나감 · ' : '사람 · ') + v.game.handCounts[idx] + '장 '));
        if (go) small.appendChild(go);
      }
      var b = node.querySelector('.player-head b');
      if (b) {
        var tag = b.querySelector('.turn-tag');
        b.textContent = p.name;
        if (tag) b.appendChild(tag);
      }
      var av = node.querySelector('.avatar');
      if (av) av.textContent = (p.name || '?').slice(0, 1);
      node.classList.toggle('is-turn', v.game.turn === idx && v.game.phase !== 'ended');
      node.classList.toggle('is-out', !!p.left);
    }
    var draw = $('drawnCard');
    var text = v.game.lastEvent || '';
    var last = v.game.lastPlayed;
    draw.classList.add('online-draw');
    var who = /^([^:]{1,12}): /.exec(text);
    var brief = last ? (who ? who[1] + ' · ' : '') + last.m + '월' : '';
    draw.innerHTML = last
      ? '<div class="online-recent"><img src="assets/cards/' + esc(last.id) + '.svg?v=hwatu-20261210b" alt="' + esc(last.name) + '" title="' + esc(last.name) + '"><div class="online-recent-text">' + esc(brief) + '</div></div>'
      : '';
    var myTurn = v.game.phase !== 'ended' && v.game.turn === 0;
    badge('방 ' + v.code + ' · ' + v.players.map(function (p) { return p.left ? '나감' : p.name; }).join(' / '), myTurn ? 'turn' : '', '방 ' + v.code);
    $('threeMode').disabled = true;
    $('twoMode').disabled = true;
    $('settingsButton').disabled = true;
    $('threeMode').classList.toggle('active', v.maxPlayers === 3);
    $('twoMode').classList.toggle('active', v.maxPlayers === 2);
    var isMyTurn = v.game.turn === 0 && v.game.phase !== 'ended';
    var other = v.players[v.game.turn] ? v.players[v.game.turn].name : '';
    $('turnBanner').textContent = isMyTurn
      ? (v.game.phase === 'play' ? '내 차례입니다 · 손패 한 장을 선택하세요'
        : v.game.phase === 'decision' ? '고 또는 스톱을 선택하세요'
        : v.game.phase === 'choose' ? '가져올 바닥패를 선택하세요'
        : v.game.phase === 'chongtong' ? '총통을 고르세요' : '내 차례입니다')
      : (v.game.phase === 'ended' ? v.game.lastEvent
        : v.game.phase === 'decision' ? other + ' 님이 고·스톱을 고민 중입니다'
        : v.game.phase === 'choose' ? other + ' 님이 가져갈 바닥패를 고르는 중입니다'
        : other + ' 님의 차례를 기다리는 중');
  }

  function updateScoreNote(v) {
    var g = v.game;
    if (!g) return;
    if (g.phase === 'ended' && g.result && countedResultRound !== v.round) {
      countedResultRound = v.round;
      var net = g.result.net[0] || 0;
      myNet += net;
      if (g.result.winner === 0) myWins++;
    }
    var foot = document.querySelector('.record-foot');
    if (foot) foot.textContent = '이 방에서의 기록입니다';
    $('wins').textContent = myWins;
    $('played').textContent = Math.max(0, v.round - (g.phase === 'ended' ? 0 : 1));
    $('points').textContent = myNet.toLocaleString('ko-KR');
  }

  function maybeModal(v, force) {
    if (!window.REA) return;
    var g = v.game;
    if (!g) return;
    if (g.phase === 'ended') {
      if (shownResultSeq !== v.seq) { shownResultSeq = v.seq; REA.showResult(); }
      return;
    }
    var mine = g.turn === 0;
    var need = mine ? (g.phase === 'decision' ? 'decision' : g.phase === 'choose' ? 'choice' : g.phase === 'chongtong' ? 'chongtong' : '') : '';
    var openKind = REA.modalOpen ? REA.modalKind : '';
    if (need) {
      if (openKind !== need || force) {
        if (REA.modalOpen) REA.closeModal();
        if (need === 'decision') REA.showDecision();
        else if (need === 'choice') REA.showChoice();
        else REA.showChongtong();
      }
    } else if (openKind === 'decision' || openKind === 'choice' || openKind === 'chongtong' || openKind === 'result') {
      REA.closeModal();
    }
  }

  /* ---------------- 행동 ---------------- */
  async function act(body) {
    if (!session || busy) return;
    busy = true;
    try {
      var r = await api('/action', { method: 'POST', body: JSON.stringify(Object.assign({ code: session.code, token: session.token }, body)) });
      if (!r.data.ok) {
        toast(r.data.message || '지금은 할 수 없습니다.');
        if (['not_your_turn', 'game_over', 'invalid_action'].indexOf(r.data.error) >= 0) fetchState(true);
        return;
      }
      applyView(r.data);
      if (body.type === 'sake') maybeModal(state, true);
    } catch (e) {
      toast('연결이 끊겼습니다. 다시 시도해 주세요.');
    } finally {
      busy = false;
    }
  }

  document.addEventListener('click', function (e) {
    var onlineBtn = e.target.closest('[data-online]');
    if (onlineBtn) {
      e.preventDefault(); e.stopPropagation();
      var act2 = onlineBtn.getAttribute('data-online');
      if (act2 === 'leave') leaveRoom(false);
      else if (act2 === 'stay' || act2 === 'close') { if (window.REA) REA.closeModal(); }
      else if (act2 === 'lobby') { leaveRoom(true); openLobby(); showSetup(); }
      else if (act2 === 'exit') { leaveRoom(false); location.href = '../'; }
      return;
    }
    if (!online) return;
    var newBtn = e.target.closest('#newButton');
    if (newBtn) {
      e.preventDefault(); e.stopPropagation();
      if (window.REA) REA.openModal('방에서 나갈까요?', '<p>지금 대국을 그만두고 방에서 나갑니다. 방이 닫히면 다시 들어올 수 없습니다.</p><div class="modal-actions"><button data-online="stay">계속 두기</button><button data-online="leave" class="primary">나가기</button></div>', 'onlineLeave');
      return;
    }
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var a = btn.getAttribute('data-action');
    if (a === 'close' || a === 'review') return;
    if (a === 'next') { e.preventDefault(); e.stopPropagation(); act({ type: 'rematch' }); return; }
    if (['play', 'choose', 'blank', 'sake', 'shake', 'bomb', 'go', 'stop', 'chongtong', 'continue'].indexOf(a) < 0) return;
    if (!state || !state.game) return;
    e.preventDefault(); e.stopPropagation();
    if (a === 'play' || a === 'choose') act({ type: a, card: btn.getAttribute('data-card') });
    else if (a === 'blank') act({ type: 'blank' });
    else if (a === 'sake') act({ type: 'sake', value: !state.game.sakeAsPi[0] });
    else if (a === 'shake' || a === 'bomb') act({ type: a, month: Number(btn.getAttribute('data-month')) });
    else act({ type: 'decide', choice: a });
  }, true);

  /* ---------------- 로비 조작 ---------------- */
  $('onlineCreate').addEventListener('click', createRoom);
  $('onlineJoin').addEventListener('click', joinRoom);
  $('onlineNick').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('onlineCode').focus(); });
  $('onlineCode').addEventListener('keydown', function (e) { if (e.key === 'Enter') joinRoom(); });
  $('onlineCode').addEventListener('input', function () {
    this.value = this.value.replace(/\D/g, '').slice(0, 4);
  });
  document.querySelectorAll('.online-modes button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      chosenPlayers = Number(btn.getAttribute('data-players')) === 2 ? 2 : 3;
      document.querySelectorAll('.online-modes button').forEach(function (b) { b.classList.toggle('active', b === btn); });
    });
  });
  $('waitCopy').addEventListener('click', async function () {
    var link = $('waitLink').value;
    try {
      await navigator.clipboard.writeText(link);
      $('waitCopy').textContent = '복사됨!';
      setTimeout(function () { $('waitCopy').textContent = '링크 복사'; }, 1600);
    } catch (e) {
      $('waitLink').select();
      toast('링크를 길게 눌러 복사해 주세요.');
    }
  });
  $('waitLeave').addEventListener('click', function () { leaveRoom(false); });
  $('onlineClose').addEventListener('click', function () { dismissLobby(); });
  $('onlineBadge').addEventListener('click', function () {
    if (state && state.status === 'waiting') { openLobby(state.code); return; }
    if (state) { openLobby(state.code); }
  });
  var onlineNav = $('onlineMode');
  if (onlineNav) onlineNav.addEventListener('click', function () { openLobby(roomParam()); });
  // 대국 시작 전 '패 나누기' 옆 버튼도 같은 로비를 연다.
  var dealOnlineBtn = $('dealOnline');
  if (dealOnlineBtn) dealOnlineBtn.addEventListener('click', function () { openLobby(roomParam()); });

  window.addEventListener('beforeunload', function () { storeSession(); });

  /* ---------------- 시작 ---------------- */
  (async function boot() {
    var code = roomParam();
    if (code) $('onlineCode').value = code;
    var resumed = await tryRejoin();
    if (resumed) return;
    if (code) {
      // 초대 링크로 들어옴: 닉네임이 저장돼 있으면 바로 입장, 아니면 로비에서 코드만 채워 둔다.
      if (savedNick()) {
        $('onlineNick').value = savedNick();
        openLobby(code);
        await joinRoom();
      } else {
        openLobby(code);
      }
    }
  })();
})();
