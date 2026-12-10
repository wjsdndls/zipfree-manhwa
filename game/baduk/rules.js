/* 만화방 바둑 — 규칙 엔진
 * 브라우저와 Cloudflare Worker(서버)가 같은 파일을 씁니다.
 *   브라우저: <script src="rules.js"> → window.BadukRules
 *   Worker  : baduk.js 앞에 그대로 붙여 넣고 globalThis.BadukRules 로 읽습니다.
 *
 * 좌표: idx = row * size + col, row 0 이 맨 아래. 화면은 row 0 을 아래에 그립니다.
 * 색: 0 빈칸, 1 흑, 2 백
 */
(function (global) {
  'use strict';

  var LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';   // I 를 뺀 바둑 좌표

  function newBoard(size) {
    return new Uint8Array(size * size);
  }

  function starPoints(size) {
    var mid = (size - 1) / 2;
    var lo, hi;
    if (size >= 19) { lo = 3; hi = size - 4; }
    else if (size >= 13) { lo = 3; hi = size - 4; }
    else { lo = 2; hi = size - 3; }
    return { lo: lo, hi: hi, mid: mid };
  }

  function handicapStones(size, count) {
    var s = starPoints(size);
    var lo = s.lo, hi = s.hi, mid = s.mid;
    var corners = [[lo, hi], [hi, lo], [lo, lo], [hi, hi]];
    var sides = [[lo, mid], [hi, mid], [mid, lo], [mid, hi]];
    var center = [[mid, mid]];
    var list;
    switch (count) {
      case 0: return [];
      case 1: return [];
      case 2: list = [corners[0], corners[1]]; break;
      case 3: list = [corners[0], corners[1], corners[2]]; break;
      case 4: list = corners.slice(0, 4); break;
      case 5: list = corners.slice(0, 4).concat(center); break;
      case 6: list = corners.slice(0, 4).concat([sides[0], sides[1]]); break;
      case 7: list = corners.slice(0, 4).concat([sides[0], sides[1]], center); break;
      case 8: list = corners.slice(0, 4).concat(sides); break;
      default: list = corners.slice(0, 4).concat(sides, center); break;
    }
    return list.map(function (p) { return p[1] * size + p[0]; });
  }

  function newGame(opts) {
    opts = opts || {};
    var size = opts.size === 9 || opts.size === 13 ? opts.size : 19;
    var handicap = Math.max(0, Math.min(9, opts.handicap | 0));
    var komi = typeof opts.komi === 'number' ? opts.komi : (handicap > 0 ? 0.5 : 6.5);
    var board = newBoard(size);
    var stones = handicapStones(size, handicap);
    for (var i = 0; i < stones.length; i++) board[stones[i]] = 1;
    return {
      size: size,
      komi: komi,
      handicap: handicap,
      board: board,
      toPlay: handicap > 0 ? 2 : 1,
      captures: [0, 0, 0],       // captures[색] = 그 색이 잡은 돌 수
      ko: -1,
      passes: 0,
      moves: [],                 // {c:1|2, p:idx} 또는 {c, pass:true}
      moveNumber: 0,
      last: -1
    };
  }

  function clone(state) {
    return {
      size: state.size,
      komi: state.komi,
      handicap: state.handicap,
      board: new Uint8Array(state.board),
      toPlay: state.toPlay,
      captures: [state.captures[0], state.captures[1], state.captures[2]],
      ko: state.ko,
      passes: state.passes,
      moves: state.moves.slice(),
      moveNumber: state.moveNumber,
      last: state.last
    };
  }

  function neighbors(idx, size) {
    var r = (idx / size) | 0, c = idx % size;
    var out = [];
    if (r > 0) out.push(idx - size);
    if (r < size - 1) out.push(idx + size);
    if (c > 0) out.push(idx - 1);
    if (c < size - 1) out.push(idx + 1);
    return out;
  }

  function collectGroup(board, idx, size) {
    var color = board[idx];
    var seen = new Uint8Array(board.length);
    var stack = [idx];
    var stones = [];
    var liberties = 0;
    var libSeen = new Uint8Array(board.length);
    seen[idx] = 1;
    while (stack.length) {
      var cur = stack.pop();
      stones.push(cur);
      var nbs = neighbors(cur, size);
      for (var i = 0; i < nbs.length; i++) {
        var n = nbs[i];
        if (board[n] === 0) {
          if (!libSeen[n]) { libSeen[n] = 1; liberties++; }
        } else if (board[n] === color && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    return { stones: stones, liberties: liberties, color: color };
  }

  function libertiesOf(board, idx, size) {
    if (board[idx] === 0) return 0;
    return collectGroup(board, idx, size).liberties;
  }

  /* 합법 여부와 결과를 함께 돌려줍니다. state 는 바꾸지 않습니다. */
  function tryMove(state, idx) {
    var size = state.size;
    if (!(idx >= 0 && idx < size * size)) return { ok: false, reason: 'outside' };
    if (state.board[idx] !== 0) return { ok: false, reason: 'occupied' };
    if (state.ko === idx) return { ok: false, reason: 'ko' };

    var next = clone(state);
    var color = state.toPlay;
    var other = color === 1 ? 2 : 1;
    next.board[idx] = color;

    var captured = [];
    var nbs = neighbors(idx, size);
    for (var i = 0; i < nbs.length; i++) {
      var n = nbs[i];
      if (next.board[n] !== other) continue;
      var g = collectGroup(next.board, n, size);
      if (g.liberties === 0) {
        for (var k = 0; k < g.stones.length; k++) {
          next.board[g.stones[k]] = 0;
          captured.push(g.stones[k]);
        }
      }
    }

    if (captured.length === 0) {
      var own = collectGroup(next.board, idx, size);
      if (own.liberties === 0) return { ok: false, reason: 'suicide' };
    }

    // 단순 패: 한 점을 잡았고, 놓은 돌이 한 점짜리이며 활로가 하나뿐일 때 그 자리를 금지
    next.ko = -1;
    if (captured.length === 1) {
      var mine = collectGroup(next.board, idx, size);
      if (mine.stones.length === 1 && mine.liberties === 1) next.ko = captured[0];
    }

    next.captures[color] += captured.length;
    next.toPlay = other;
    next.passes = 0;
    next.moves.push({ c: color, p: idx });
    next.moveNumber = state.moveNumber + 1;
    next.last = idx;
    return { ok: true, state: next, captured: captured };
  }

  function tryPass(state) {
    var next = clone(state);
    var color = state.toPlay;
    next.toPlay = color === 1 ? 2 : 1;
    next.passes = state.passes + 1;
    next.ko = -1;
    next.moves.push({ c: color, pass: true });
    next.moveNumber = state.moveNumber + 1;
    next.last = -1;
    return { ok: true, state: next };
  }

  /* ---------- 계가 (중국식 집+돌, 사석은 dead 로 표시) ---------- */
  function score(state, dead) {
    var size = state.size;
    var board = new Uint8Array(state.board);
    if (dead) {
      for (var i = 0; i < dead.length; i++) {
        var d = typeof dead[i] === 'number' ? dead[i] : dead[i].p;
        if (board[d]) board[d] = 0;
      }
    }
    var seen = new Uint8Array(size * size);
    var blackStones = 0, whiteStones = 0, blackTerr = 0, whiteTerr = 0, dame = 0;
    for (var p = 0; p < size * size; p++) {
      if (board[p] === 1) blackStones++;
      else if (board[p] === 2) whiteStones++;
      if (board[p] !== 0 || seen[p]) continue;
      // 빈 영역 탐색
      var stack = [p], region = [], borders = {};
      seen[p] = 1;
      while (stack.length) {
        var cur = stack.pop();
        region.push(cur);
        var nb = neighbors(cur, size);
        for (var j = 0; j < nb.length; j++) {
          var n = nb[j];
          if (board[n] === 0) {
            if (!seen[n]) { seen[n] = 1; stack.push(n); }
          } else {
            borders[board[n]] = 1;
          }
        }
      }
      if (borders[1] && !borders[2]) blackTerr += region.length;
      else if (borders[2] && !borders[1]) whiteTerr += region.length;
      else dame += region.length;
    }
    var black = blackStones + blackTerr;
    var white = whiteStones + whiteTerr + state.komi;
    var diff = black - white;
    return {
      blackStones: blackStones, whiteStones: whiteStones,
      blackTerr: blackTerr, whiteTerr: whiteTerr, dame: dame,
      black: black, white: white, komi: state.komi,
      winner: diff > 0 ? 1 : (diff < 0 ? 2 : 0),
      margin: Math.abs(diff)
    };
  }

  /* ---------- 좌표 변환 ---------- */
  function coordOf(idx, size) {
    if (idx == null || idx < 0) return 'pass';
    var r = (idx / size) | 0, c = idx % size;
    return LETTERS[c] + (r + 1);
  }

  function pointOf(coord, size) {
    if (!coord || coord === 'pass' || coord === 'PASS') return -1;
    var letter = String(coord).charAt(0).toUpperCase();
    var col = LETTERS.indexOf(letter);
    if (col < 0 || col >= size) return -1;
    var row = parseInt(String(coord).slice(1), 10) - 1;
    if (!(row >= 0 && row < size)) return -1;
    return row * size + col;
  }

  function gtpMoves(state) {
    var out = [];
    for (var i = 0; i < state.moves.length; i++) {
      var m = state.moves[i];
      out.push({ c: m.c === 1 ? 'B' : 'W', p: m.pass ? 'pass' : coordOf(m.p, state.size) });
    }
    return out;
  }

  var API = {
    LETTERS: LETTERS,
    newGame: newGame,
    clone: clone,
    tryMove: tryMove,
    tryPass: tryPass,
    group: collectGroup,
    liberties: libertiesOf,
    neighbors: neighbors,
    score: score,
    coordOf: coordOf,
    pointOf: pointOf,
    handicapStones: handicapStones,
    starPoints: starPoints,
    gtpMoves: gtpMoves
  };

  global.BadukRules = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
