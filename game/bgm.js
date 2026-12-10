/* 만화방 게임방 — 주제가 미니 플레이어 (공용)
   ─────────────────────────────────────────────────────────────
   쓰는 법: 게임 페이지에서 <script src="../bgm.js" defer></script> 한 줄.
   · 상단바에 작은 `♪ 노래` 버튼 하나가 생기고, 누르면 작은 플레이어 창이 열립니다.
   · 창을 닫아도 노래는 그대로 이어집니다(YouTube IFrame API, 페이지 안에서 재생).
   · 곡 목록은 data/episodes.js(유튜브 자동 동기화 파일)의 '7080 만화 주제가'를 그대로 읽습니다.
     → sync-youtube 워크플로가 새 주제가를 올리면 목록도 저절로 늘어납니다.
   · 소리는 사용자가 `재생`을 누를 때만 시작합니다(모바일 자동재생 정책).
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';
  if (window.__mhBgm) return;
  window.__mhBgm = true;

  /* ── 곡 목록을 못 읽어도 노래가 나오도록 하는 최소 목록 ── */
  var FALLBACK = [
    { id: 'rKSL8HexAaI', t: '별똥별 원정대', s: '강철호 & 윤보라' },
    { id: 'G3CNIYZox-0', t: '교실 소동 대작전', s: '강철호 & 윤보라' },
    { id: 'lTCCEATxwyA', t: '바람을 가르는 검', s: '강철호 & 윤보라' },
    { id: 'EQgmrmGBb-o', t: '만화방 창가에서', s: '강철호 & 윤보라' },
    { id: 'OjfX_XSBDPY', t: '딱지대장 나가신다', s: '강철호 & 윤보라' },
    { id: 'T3rUinap8EM', t: '꼴찌여 달려라', s: '강철호 & 윤보라' },
    { id: 'nC6B82F_KFQ', t: '철호, 눈사람 되다', s: '강철호 & 윤보라' },
    { id: '23Uws2i7YUE', t: '9회말 투 아웃', s: '강철호 & 윤보라' }
  ];

  var scriptSrc = (document.currentScript && document.currentScript.src) || '';
  var DATA_SRC = './data/episodes.js';
  try { if (scriptSrc) DATA_SRC = new URL('../data/episodes.js', scriptSrc).href; } catch (e) {}

  var LS_IDX = 'mhbgm_idx';
  var songs = [], idx = 0;
  var player = null, playerReady = false, pending = false;
  var apiLoading = false, apiCbs = [];
  var playing = false, booted = false, ticker = null;
  var panelOpen = false, mounted = false;
  var errSkips = 0, lastMsg = '';
  var lastFit = 'none', fitWhy = '';

  var btn = null, panel = null, listEl = null, titleEl = null, singerEl = null,
      progEl = null, toggleEl = null, host = null, inner = null;

  /* ══════════ 스타일 ══════════ */
  var CSS = [
    '#mhBgmHost{position:fixed;left:0;bottom:0;width:200px;height:120px;opacity:0;pointer-events:none;overflow:hidden;z-index:0}',
    '#mhBgmYt{width:200px;height:120px}',
    '.mh-bgm-btn{font-family:"Noto Sans KR",system-ui,-apple-system,"Malgun Gothic",sans-serif;font-size:12.5px;font-weight:700;line-height:1;padding:7px 9px;border-radius:9px;border:1px solid #3a3f4d;background:#14161d;color:#f3f4f7;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:3px;flex:0 0 auto;min-height:0;margin:0;vertical-align:middle;-webkit-tap-highlight-color:transparent;touch-action:manipulation}',
    '.mh-bgm-btn .mh-note{font-size:13px;line-height:1;color:#f5a524}',
    '.mh-bgm-btn:hover{border-color:#4d5566}',
    '.mh-bgm-btn.on{border-color:#f5a524;color:#ffd27a;background:#241a08}',
    '.mh-bgm-btn.mh-float{position:fixed;z-index:46;box-shadow:0 6px 18px rgba(0,0,0,.45);opacity:.96}',
    '.mh-bgm-btn.mh-ico{padding:6px 8px}',
    '.mh-bgm-btn.mh-ico .mh-lab{display:none}',
    '.mh-bgm-btn.mh-ico .mh-note{font-size:15px}',
    /* 밝은 화면(고스톱)용 */
    '.mh-light.mh-bgm-btn{border-color:#dde3d9;background:#fff;color:#326a50}',
    '.mh-light.mh-bgm-btn .mh-note{color:#b08a2e}',
    '.mh-light.mh-bgm-btn:hover{border-color:#a8bda9;background:#f3f6f0}',
    '.mh-light.mh-bgm-btn.on{border-color:#326a50;background:#326a50;color:#fff}',
    '.mh-light.mh-bgm-btn.on .mh-note{color:#f0d68a}',
    /* ── 미니 창 ── */
    '.mh-panel{position:fixed;z-index:70;width:min(calc(100vw - 16px),300px);box-sizing:border-box;display:none;padding:10px 10px 8px;border:1px solid #3a3f4d;border-radius:14px;background:#14161d;color:#f3f4f7;box-shadow:0 18px 44px rgba(0,0,0,.55);font-family:"Noto Sans KR",system-ui,-apple-system,"Malgun Gothic",sans-serif;font-size:13px;line-height:1.4}',
    '.mh-panel.open{display:block}',
    '.mh-panel.mh-light{border-color:#d8dfd3;background:#fbfcf7;color:#233b33;box-shadow:0 18px 44px rgba(20,50,30,.28)}',
    '.mh-panel .mh-top{display:flex;align-items:center;gap:8px;margin-bottom:8px}',
    '.mh-panel .mh-top b{font-size:14px;letter-spacing:-.2px;color:#f5a524}',
    '.mh-panel.mh-light .mh-top b{color:#326a50}',
    '.mh-panel .mh-top .sp{flex:1}',
    '.mh-panel .mh-x{font:inherit;font-size:11px;font-weight:700;padding:4px 8px;border-radius:8px;border:1px solid #3a3f4d;background:transparent;color:#9ba2b2;cursor:pointer;min-height:0}',
    '.mh-panel.mh-light .mh-x{border-color:#dde3d9;color:#718178}',
    '.mh-panel .mh-now{padding:7px 9px;border-radius:10px;background:rgba(255,255,255,.04);margin-bottom:8px}',
    '.mh-panel.mh-light .mh-now{background:#eef2e8}',
    '.mh-panel .mh-tt{font-size:14.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.mh-panel .mh-ss{font-size:11px;color:#9ba2b2;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.mh-panel.mh-light .mh-ss{color:#718178}',
    '.mh-panel .mh-bar{height:3px;border-radius:2px;background:rgba(255,255,255,.12);margin-top:7px;overflow:hidden}',
    '.mh-panel.mh-light .mh-bar{background:#dde3d9}',
    '.mh-panel .mh-bar i{display:block;height:100%;width:0;background:#f5a524;border-radius:2px;transition:width .4s linear}',
    '.mh-panel.mh-light .mh-bar i{background:#326a50}',
    '.mh-panel .mh-ctl{display:flex;gap:6px;margin-bottom:8px}',
    '.mh-panel .mh-ctl button{flex:1;font:inherit;font-size:13px;font-weight:700;padding:9px 4px;border-radius:9px;border:1px solid #3a3f4d;background:#1a1d26;color:#f3f4f7;cursor:pointer;white-space:nowrap;min-height:0}',
    '.mh-panel .mh-ctl button.mh-main{flex:1.35;border-color:#f5a524;background:#f5a524;color:#1a1200}',
    '.mh-panel.mh-light .mh-ctl button{border-color:#dde3d9;background:#fff;color:#326a50}',
    '.mh-panel.mh-light .mh-ctl button.mh-main{border-color:#326a50;background:#326a50;color:#fff}',
    '.mh-panel .mh-list{list-style:none;margin:0;padding:0 2px 0 0;max-height:180px;overflow:auto;-webkit-overflow-scrolling:touch;scrollbar-width:thin;scrollbar-color:#4a5568 transparent}',
    '.mh-panel .mh-list::-webkit-scrollbar{width:6px}',
    '.mh-panel .mh-list::-webkit-scrollbar-thumb{background:#4a5568;border-radius:3px}',
    '.mh-panel .mh-list::-webkit-scrollbar-track{background:transparent}',
    '.mh-panel.mh-light .mh-list{scrollbar-color:#c3cdbd transparent}',
    '.mh-panel.mh-light .mh-list::-webkit-scrollbar-thumb{background:#c3cdbd}',
    '.mh-panel .mh-list button{display:flex;gap:6px;align-items:center;width:100%;height:30px;box-sizing:border-box;text-align:left;font:inherit;font-size:13px;padding:0 8px;border-radius:8px;border:1px solid transparent;background:transparent;color:inherit;cursor:pointer;min-height:0}',
    '.mh-panel .mh-list button b{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto}',
    '.mh-panel .mh-list button span{color:#9ba2b2;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto}',
    '.mh-panel.mh-light .mh-list button span{color:#8b9782}',
    '.mh-panel .mh-list button.cur{background:rgba(245,165,36,.14);border-color:rgba(245,165,36,.5)}',
    '.mh-panel.mh-light .mh-list button.cur{background:#eef2e8;border-color:#c7d6c2}',
    '.mh-panel .mh-list button.cur b:before{content:"♪ ";color:#f5a524}',
    '.mh-panel.mh-light .mh-list button.cur b:before{color:#b08a2e}',
    '.mh-panel .mh-note{font-size:11px;color:#8b93a3;text-align:center;margin-top:8px}',
    '.mh-panel.mh-light .mh-note{color:#8b9782}'
  ].join('');

  /* ══════════ 작은 도우미 ══════════ */
  function el(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }
  function getLS(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function setLS(k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function isLightPage() {
    try {
      return !!getComputedStyle(document.documentElement).getPropertyValue('--cream').trim();
    } catch (e) { return false; }
  }

  /* ══════════ 곡 목록 ══════════ */
  function fromData(d) {
    if (!d || !Array.isArray(d.eps)) return null;
    var out = [];
    for (var i = 0; i < d.eps.length; i++) {
      var e = d.eps[i];
      if (!e || e.cat !== 'song' || !e.yt) continue;
      if (e.status && e.status !== 'live') continue;
      out.push({ id: e.yt, t: e.title || '주제가', s: e.singer || '', dur: e.dur || '' });
    }
    return out.length ? out : null;
  }

  function loadSongs(done) {
    var local = fromData(window.MH_DATA);
    if (local) { songs = local; return done(); }
    var s = document.createElement('script');
    s.src = DATA_SRC;
    s.onload = function () {
      songs = fromData(window.MH_DATA) || FALLBACK.slice();
      done();
    };
    s.onerror = function () { songs = FALLBACK.slice(); done(); };
    document.head.appendChild(s);
  }

  /* ══════════ YouTube IFrame API ══════════ */
  function loadApi(cb) {
    if (window.YT && window.YT.Player) return cb();
    apiCbs.push(cb);
    if (apiLoading) return;
    apiLoading = true;
    var prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function () {
      try { if (typeof prev === 'function') prev(); } catch (e) {}
      var cbs = apiCbs.splice(0);
      for (var i = 0; i < cbs.length; i++) { try { cbs[i](); } catch (e) {} }
    };
    var s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = function () {
      apiCbs.splice(0);
      say('노래를 준비하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    };
    document.head.appendChild(s);
  }

  function ensurePlayer(cb) {
    if (player) { if (cb) cb(); return; }
    loadApi(function () {
      if (player || !window.YT || !window.YT.Player) return;
      inner = el('div');
      inner.id = 'mhBgmYt';
      host.appendChild(inner);
      player = new window.YT.Player(inner, {
        width: 200, height: 120,
        videoId: songs[idx] ? songs[idx].id : '',
        playerVars: {
          autoplay: 0, controls: 0, disablekb: 1, modestbranding: 1, rel: 0,
          playsinline: 1, fs: 0, iv_load_policy: 3,
          origin: (location.protocol === 'file:') ? '' : location.origin
        },
        events: {
          onReady: function () {
            playerReady = true;
            try { player.setVolume(70); } catch (e) {}
            if (pending) { pending = false; start(); }
            if (cb) cb();
          },
          onStateChange: function (ev) {
            var st = ev && ev.data;
            if (st === 1) { playing = true; errSkips = 0; paint(); }
            else if (st === 2) { playing = false; paint(); }
            else if (st === 0) { playing = false; next(true); }
          },
          onError: function () { onError(); }
        }
      });
    });
  }

  function onError() {
    playing = false; paint();
    if (errSkips < songs.length - 1) { errSkips++; next(true); return; }
    errSkips = 0;
    say('이 곡은 바로 재생할 수 없어요. 다른 곡을 골라 주세요.');
  }

  function start() {
    if (!player || !playerReady) { pending = true; ensurePlayer(); return; }
    try { player.playVideo(); } catch (e) {}
    playing = true; paint(); startTick();
  }
  function pause() {
    if (player && playerReady) { try { player.pauseVideo(); } catch (e) {} }
    playing = false; paint();
  }
  function toggle() { if (playing) pause(); else start(); }

  function select(i, play) {
    if (!songs.length) return;
    idx = ((i % songs.length) + songs.length) % songs.length;
    setLS(LS_IDX, songs[idx].id || String(idx));
    paint();
    if (!player || !playerReady) {
      pending = !!play;
      ensurePlayer(function () {
        if (!play) { try { player.cueVideoById(songs[idx].id); } catch (e) {} }
      });
      if (!play) pending = false;
      return;
    }
    try {
      if (play) { player.loadVideoById(songs[idx].id); playing = true; startTick(); }
      else { player.cueVideoById(songs[idx].id); playing = false; }
    } catch (e) {}
    paint();
  }
  function next(play) { select(idx + 1, play !== false); }
  function prev() { errSkips = 0; select(idx - 1, true); }

  /* ══════════ 화면 ══════════ */
  function paint() {
    if (!btn) return;
    btn.classList.toggle('on', playing);
    btn.setAttribute('aria-label', playing ? '만화방 주제가 재생 중 — 누르면 플레이어가 열립니다' : '만화방 주제가 — 누르면 플레이어가 열립니다');
    var lab = btn.querySelector('.mh-lab');
    if (lab) lab.textContent = '노래';
    if (titleEl) titleEl.textContent = songs[idx] ? songs[idx].t : '주제가';
    if (singerEl) singerEl.textContent = songs[idx] ? (songs[idx].s || '') : '';
    if (toggleEl) toggleEl.textContent = playing ? '❚❚ 멈춤' : '▶ 재생';
    if (listEl) {
      var kids = listEl.children;
      for (var i = 0; i < kids.length; i++) kids[i].firstChild.className = (i === idx ? 'cur' : '');
    }
  }

  function say(msg) {
    if (!panel) return;
    if (lastMsg === msg) return;
    lastMsg = msg;
    var n = panel.querySelector('.mh-note');
    if (n) { n.textContent = msg; n.style.color = '#ff9f9f'; }
  }

  function startTick() {
    stopTick();
    ticker = setInterval(function () {
      if (!player || !playerReady || !progEl) return;
      var d = 0, c = 0;
      try { d = player.getDuration() || 0; c = player.getCurrentTime() || 0; } catch (e) { progEl.style.width = '0%'; return; }
      progEl.style.width = d > 0 ? Math.min(100, (c / d) * 100).toFixed(1) + '%' : '0%';
    }, 700);
  }
  function stopTick() { if (ticker) { clearInterval(ticker); ticker = null; } }

  /* ══════════ 창 열고 닫기 ══════════ */
  function buildPanel() {
    panel = el('div', 'mh-panel' + (isLightPage() ? ' mh-light' : ''));
    panel.id = 'mhBgmPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '만화방 주제가 플레이어');

    var top = el('div', 'mh-top');
    top.appendChild(el('b', null, '♪ 만화방 주제가'));
    top.appendChild(el('span', 'sp'));
    var x = el('button', 'mh-x', '닫기');
    x.type = 'button';
    x.addEventListener('click', closePanel);
    top.appendChild(x);
    panel.appendChild(top);

    var now = el('div', 'mh-now');
    titleEl = el('div', 'mh-tt', '주제가');
    singerEl = el('div', 'mh-ss', '');
    var bar = el('div', 'mh-bar');
    progEl = el('i');
    bar.appendChild(progEl);
    now.appendChild(titleEl);
    now.appendChild(singerEl);
    now.appendChild(bar);
    panel.appendChild(now);

    var ctl = el('div', 'mh-ctl');
    var pb = el('button', null, '◀ 이전');
    pb.type = 'button';
    pb.addEventListener('click', prev);
    toggleEl = el('button', 'mh-main', '▶ 재생');
    toggleEl.type = 'button';
    toggleEl.addEventListener('click', function () { errSkips = 0; toggle(); });
    var nb = el('button', null, '다음 ▶');
    nb.type = 'button';
    nb.addEventListener('click', function () { errSkips = 0; next(true); });
    ctl.appendChild(pb); ctl.appendChild(toggleEl); ctl.appendChild(nb);
    panel.appendChild(ctl);

    listEl = el('ol', 'mh-list');
    for (var i = 0; i < songs.length; i++) {
      (function (i) {
        var li = el('li');
        var b = el('button', null);
        b.type = 'button';
        b.appendChild(el('b', null, songs[i].t));
        if (songs[i].s) b.appendChild(el('span', null, songs[i].s));
        b.addEventListener('click', function () { errSkips = 0; select(i, true); });
        li.appendChild(b);
        listEl.appendChild(li);
      })(i);
    }
    panel.appendChild(listEl);
    panel.appendChild(el('div', 'mh-note', '창을 닫아도 노래는 계속 나와요'));

    panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePanel(); });
    document.body.appendChild(panel);
  }

  function openPanel() {
    if (!panel) buildPanel();
    if (!listEl && songs.length) buildPanel();
    panelOpen = true;
    panel.classList.add('open');
    lastMsg = '';
    var n = panel.querySelector('.mh-note');
    if (n) { n.textContent = '창을 닫아도 노래는 계속 나와요'; n.style.color = ''; }
    paint();
    place();
    scrollToCur();
    startTick();
  }
  /* 지금 곡이 목록 안에 보이게 */
  function scrollToCur() {
    if (!listEl) return;
    var cur = listEl.querySelector('button.cur');
    if (!cur) { listEl.scrollTop = 0; return; }
    var li = cur.parentNode;
    var top = li.offsetTop - listEl.offsetTop;
    if (top < listEl.scrollTop) listEl.scrollTop = top;
    else if (top + li.offsetHeight > listEl.scrollTop + listEl.clientHeight)
      listEl.scrollTop = top + li.offsetHeight - listEl.clientHeight;
  }

  function closePanel() {
    panelOpen = false;
    if (panel) panel.classList.remove('open');
    stopTick();
  }
  function place() {
    if (!panelOpen || !panel || !btn) return;
    var r = btn.getBoundingClientRect();
    var pw = panel.offsetWidth || 300;
    var ph = panel.offsetHeight || 300;
    var vw = document.documentElement.clientWidth;
    var vh = document.documentElement.clientHeight;
    var left = clamp(r.right - pw, 8, Math.max(8, vw - pw - 8));
    var top = r.bottom + 6;
    if (top + ph > vh - 8) top = Math.max(8, r.top - ph - 6);
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
  }

  /* ══════════ 버튼 붙이기 ══════════ */
  function makeBtn() {
    btn = el('button', 'mh-bgm-btn' + (isLightPage() ? ' mh-light' : ''));
    btn.type = 'button';
    btn.id = 'mhBgmBtn';
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.appendChild(el('span', 'mh-note', '♪'));
    btn.appendChild(el('span', 'mh-lab', '노래'));
    btn.addEventListener('click', function () {
      if (panelOpen) closePanel(); else openPanel();
      paint();
    });
    return btn;
  }

  /* 넘침·찌그러짐 검사: 상단바에 넣어 보고, 자리가 없으면 화면 위쪽에 띄운다.
     다른 요소가 1px이라도 좁아지거나 줄이 넘치면 그 자리에는 자리가 없다고 본다. */
  function snapshotWidths(bar) {
    var els = bar.querySelectorAll('*'), out = [];
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      var cs = getComputedStyle(e);
      out.push({
        el: e,
        w: e.getBoundingClientRect().width,
        keep: cs.display !== 'none' && cs.visibility !== 'hidden' && (e.textContent || '').trim() !== ''
      });
    }
    /* 페이지가 원래 조금 넘치는 경우도 있으니 '늘어난 폭'만 본다 */
    return { items: out, docW: document.documentElement.scrollWidth, barSW: bar.scrollWidth };
  }
  function looksFine(bar, snap) {
    if (!bar) return true;
    if (document.documentElement.scrollWidth > snap.docW + 1) { fitWhy = 'doc:' + snap.docW + '>' + document.documentElement.scrollWidth; return false; }
    if (bar.scrollWidth > snap.barSW + 1) { fitWhy = 'bar:' + snap.barSW + '>' + bar.scrollWidth; return false; }
    for (var i = 0; i < snap.items.length; i++) {
      var s = snap.items[i];
      if (!s.keep || s.el === btn || btn.contains(s.el)) continue;
      if (!s.el.isConnected) continue;
      if (s.w - s.el.getBoundingClientRect().width > 1) { fitWhy = 'squeeze:' + (s.el.className || s.el.tagName) + ' ' + Math.round(s.w) + '>' + Math.round(s.el.getBoundingClientRect().width); return false; }
    }
    return true;
  }

  /* 한 곳에 넣어 보고, 안 되면 되돌린다 */
  function tryInto(host, measure, ref, extraClass) {
    var snap = snapshotWidths(measure);
    if (extraClass) btn.classList.add(extraClass);
    if (ref) host.insertBefore(btn, ref); else host.appendChild(btn);
    if (looksFine(measure, snap)) return true;
    host.removeChild(btn);
    if (extraClass) btn.classList.remove(extraClass);
    return false;
  }

  /* 버튼을 붙일 자리를 다시 고른다(페이지가 다 그려진 뒤 한 번 더 확인) */
  function detach() {
    if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
    if (!btn) return;
    btn.classList.remove('mh-float', 'mh-ico', 'mh-inrow');
    btn.removeAttribute('style');
  }

  function mount() {
    if (!btn) makeBtn();
    detach();
    mounted = true;

    var header = document.querySelector('header.top') || document.querySelector('header.topbar');
    var barHost = null;
    if (header) {
      if (header.classList.contains('top')) barHost = header;                 /* 테트리스 */
      else if (header.querySelector('.top-actions')) barHost = header.querySelector('.top-actions');  /* 바둑 */
      else if (header.querySelector('nav')) barHost = header.querySelector('nav');                    /* 고스톱 */
    }

    /* 1) 상단바에 그대로 → 2) 상단바에 ♪ 만 → 3) 페이지 자체 조작줄 → 4) 화면 위쪽에 띄우기 */
    if (barHost && tryInto(barHost, header, null)) { lastFit = 'bar'; paint(); return; }
    if (barHost && tryInto(barHost, header, null, 'mh-ico')) { lastFit = 'bar-ico'; paint(); return; }

    var row = null, rowRef = null;
    if (document.querySelector('.room-bar .mode-switch')) {           /* 고스톱: 제목줄 오른쪽 */
      row = document.querySelector('.room-bar');
      rowRef = row.querySelector('.mode-switch');
    } else if (document.querySelector('.board-foot')) {               /* 바둑: 판 아래 버튼줄 오른쪽 */
      row = document.querySelector('.board-foot');
      rowRef = null;
    }
    if (row) {
      btn.classList.add('mh-inrow');
      if (rowRef) {
        var snap2 = snapshotWidths(row);
        btn.style.marginLeft = 'auto';
        row.insertBefore(btn, rowRef);
        if (looksFine(row, snap2)) { lastFit = 'row'; paint(); return; }
        row.removeChild(btn);
        btn.style.marginLeft = '';
      } else if (tryInto(row, row, null)) { lastFit = 'row'; paint(); return; }
      btn.classList.remove('mh-inrow');
    }

    /* 마지막: 화면 위쪽 오른쪽에 작은 버튼 하나만 띄운다 */
    lastFit = 'float';
    btn.classList.add('mh-float');
    document.body.appendChild(btn);
    var hb = header ? header.getBoundingClientRect() : null;
    var top = Math.round((hb ? hb.bottom : 8) + 6);
    btn.style.top = top + 'px';
    btn.style.right = '8px';
    btn.style.left = 'auto';
    paint();
  }

  /* ══════════ 시작 ══════════ */
  function init() {
    if (booted) return;
    booted = true;
    var st = document.createElement('style');
    st.id = 'mhBgmStyle';
    st.textContent = CSS;
    document.head.appendChild(st);

    var saved = getLS(LS_IDX), found = -1;
    if (saved) {
      for (var k = 0; k < songs.length; k++) { if (songs[k].id === saved) { found = k; break; } }
      if (found < 0) { var n2 = parseInt(saved, 10); if (!isNaN(n2) && n2 >= 0 && n2 < songs.length) found = n2; }
    }
    idx = found < 0 ? 0 : found;

    host = el('div');
    host.id = 'mhBgmHost';
    host.setAttribute('aria-hidden', 'true');
    document.body.appendChild(host);

    mount();
    paint();

    /* 페이지가 다 그려진 뒤 한 번 더 자리를 확인한다(폰트·목록 로딩으로 폭이 달라지는 경우) */
    var remount = function () { try { mount(); if (panelOpen) place(); } catch (e) {} };
    if (document.readyState === 'complete') setTimeout(remount, 400);
    else window.addEventListener('load', function () { setTimeout(remount, 400); });
    setTimeout(remount, 2500);

    window.addEventListener('resize', place);
    window.addEventListener('orientationchange', function () { setTimeout(place, 250); });
    window.addEventListener('scroll', function () { if (panelOpen) place(); }, { passive: true });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && panelOpen) closePanel(); });

    /* API는 미리 받아 둔다(첫 탭에서 바로 재생되도록) */
    setTimeout(function () { loadApi(function () {}); }, 2500);
  }

  function boot() {
    loadSongs(function () { init(); });
  }

  /* 상태 읽기(점검용) — 화면 동작에는 쓰이지 않습니다. */
  window.mhBgm = {
    state: function () {
      var st = null;
      try { st = (player && playerReady) ? player.getPlayerState() : null; } catch (e) {}
      return { songs: songs.length, idx: idx, title: songs[idx] ? songs[idx].t : '', playing: playing,
               ready: playerReady, yt: st, open: panelOpen, mounted: mounted, fit: lastFit, why: fitWhy };
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
