#!/usr/bin/env node
/**
 * zipfree 추억의 만화방 — 유튜브 자동 연동
 *
 * 유튜브 공식 공개 RSS 피드(API 키 불필요)를 읽어 새 영상을 찾고,
 * data/episodes.json 에 반영한 뒤 사이트가 읽는 data/episodes.js 를 다시 만든다.
 *
 *   node scripts/sync-youtube.mjs            # RSS 확인 → 새 영상 반영 (Actions용)
 *   node scripts/sync-youtube.mjs --build    # JSON만 보고 episodes.js 재생성
 *   node scripts/sync-youtube.mjs --dry-run  # 파일을 쓰지 않고 결과만 확인
 *
 * 원칙
 *  - 손으로 쓴 항목(source: "manual")의 제목·설명·번호·카테고리는 절대 덮어쓰지 않는다.
 *  - data에는 유튜브에 실제 공개된 영상(yt가 있는 live 항목)만 남긴다.
 *    공개 예정(soon)·제작 중(making) 카드는 쓰지 않는다.
 *  - 긴 영상·성인 연재·쇼츠 모두 최신 공개일 내림차순(가장 최근 공개가 맨 앞)으로 정렬해 저장한다.
 *  - 이미 아는 영상은 다시 넣지 않는다(멱등).
 *  - RSS는 채널 최신 15편만 주므로, 재생목록 피드 5개(주제가·해설·쇼츠·성인 만화방(시리즈)·(단편))를
 *    함께 읽어 카테고리를 가른다.
 *
 * 분류는 **재생목록이 정한다**(2026-12-15 개편). 제목에 '303호'가 들어갔는지 같은 추측 대신,
 * 영상이 어느 재생목록에 들어 있는지를 그대로 따른다. 그래서 사용자가 스튜디오에서
 * 재생목록만 옮기면 다음 동기화에서 홈페이지도 같은 자리로 따라간다.
 *   ① 성인 만화방(단편) → 성인관 · 단편
 *   ② 성인 만화방(시리즈) → 성인관 · 시리즈(연재명·화수 유지)
 *   ③ 희귀만화 시대 해설 → 해설
 *   ④ 립싱크 쇼츠 → 쇼츠
 *   ⑤ 7080 만화 주제가 → 주제가
 *   ⑥ 어느 재생목록에도 없는 영상 → 쇼츠 표시(/shorts/·#shorts)면 쇼츠, 아니면 주제가
 * ①·②에 든 영상은 3분 미만 세로 영상이어도 쇼츠로 보내지 않는다.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JSON_PATH = path.join(ROOT, 'data', 'episodes.json');
const JS_PATH = path.join(ROOT, 'data', 'episodes.js');

const CHANNEL_ID = 'UCzeNqnL3yfcC_aLL22JwQkw';
/* 재생목록 ID — 스튜디오에서 이름을 바꿔도 ID는 그대로다(2026-12-15 확인). */
const PLAYLISTS = {
  song: { id: 'PLfmESz-vyNE4', label: '7080 만화 주제가' },
  explain: { id: 'PLeDBJYcfOM8E', label: '희귀만화 시대 해설' },
  shorts: { id: 'PLaZfE3ETOxh0', label: '립싱크 쇼츠' },
  adultSeries: { id: 'PLNiajIw6McYk', label: '성인 만화방(시리즈)' },
  adultOne: { id: 'PLBoMqYvq2wek', label: '성인 만화방(단편)' },
};
const SONG = '7080 만화 주제가';
const EXP = '희귀만화 시대 해설';
const ADULT_LABEL = { series: '성인 만화방(시리즈)', one: '성인 만화방(단편)' };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

const args = new Set(process.argv.slice(2));
const BUILD_ONLY = args.has('--build');
const DRY = args.has('--dry-run');

const log = (...a) => console.log(...a);

/* ------------------------------------------------------------------ helpers */
const KST = 9 * 60 * 60 * 1000;

function kstDate(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t + KST);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;
}

function decodeEnt(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d)+;/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

const stripTags = (t = '') => {
  let s = t.replace(/#Shorts|#shorts/g, '').split(/\s+/).filter(w => !w.startsWith('#')).join(' ').trim();
  if (s.length > 1 && (s[0] === "'" || s[0] === '"') && s[s.length - 1] === s[0]) s = s.slice(1, -1).trim();
  return s;
};

/** "'만화방 창가에서' | 윤보라 · 강철호 | 봄비 내리던 창가의 첫사랑 · 7080 만화 주제가" → 조각들 */
function splitTitle(title) {
  const segs = String(title || '').split('|').map(s => s.trim());
  const raw = (segs[0] || '').replace(/\s*\d+화\s*$/, ''); // "'얇은 벽 303호' 2화" → "'얇은 벽 303호'"
  const name = stripTags(raw);
  return { name, singer: segs[1] || '', tagline: segs[2] || '', segs };
}

const firstParagraph = (desc = '') => {
  const line = String(desc).split(/\n\s*\n/)[0].replace(/\s*\n\s*/g, ' ').trim();
  return line.length > 240 ? line.slice(0, 237).trimEnd() + '…' : line;
};

async function get(url, timeout = 25000) {
  /* 유튜브 RSS는 한 IP에서 연속으로 여러 번 받으면 잠간 503을 돌려준다.
     재생목록이 5개로 늘어 요청이 6번이 되었으니, 횟수와 간격을 넉넉히 잡는다. */
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.6' },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (i === 4) throw err;
      await new Promise(r => setTimeout(r, 2000 * (i + 1)));
    }
  }
}

/* ------------------------------------------------------------------ feeds */
async function readFeed(url) {
  const xml = await get(url);
  const out = [];
  const chunks = xml.split('<entry>').slice(1);
  for (const c of chunks) {
    const body = c.split('</entry>')[0];
    const pick = re => {
      const m = body.match(re);
      return m ? decodeEnt(m[1]) : '';
    };
    const id = pick(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    if (!id) continue;
    out.push({
      id,
      title: pick(/<media:title>([\s\S]*?)<\/media:title>/) || pick(/<title>([\s\S]*?)<\/title>/),
      published: pick(/<published>([^<]+)<\/published>/),
      link: pick(/<link rel="alternate" href="([^"]+)"/),
      desc: pick(/<media:description>([\s\S]*?)<\/media:description>/),
    });
  }
  return out;
}

async function collectVideos() {
  const channel = await readFeed(`https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`);
  const byId = new Map();
  const put = (v, flag) => {
    const cur = byId.get(v.id) || { ...v };
    if (flag) cur[flag] = true;
    if (v.desc && v.desc.length > (cur.desc || '').length) cur.desc = v.desc;
    if (v.title && v.title.length > (cur.title || '').length) cur.title = v.title;
    byId.set(v.id, cur);
  };
  channel.forEach(v => put(v));
  /* 재생목록 피드 하나가 죽어도(유튜브 503) 전체를 버리지 않는다. 그 재생목록이 정할 자리는
     이번 실행에서 판단하지 않고 미룬다 — 잘못된 자리에 넣는 것보다 낫다. */
  const missing = new Set();
  for (const [key, pl] of Object.entries(PLAYLISTS)) {
    let list;
    try {
      list = await readFeed(`https://www.youtube.com/feeds/videos.xml?playlist_id=${pl.id}`);
    } catch (err) {
      missing.add(key);
      log(`! ${pl.label}(${pl.id}) 피드 실패(${err.message}) — 이번 실행은 이 재생목록 판단을 미룹니다`);
      continue;
    }
    list.forEach(v => put(v, `in_${key}`));
    log(`· ${pl.label}(${pl.id}) ${list.length}편`);
    await new Promise(r => setTimeout(r, 2000)); // 연속 호출로 503이 붙지 않게 간격을 둔다
  }
  log(`· 채널 피드 ${channel.length}편 · 합계 ${byId.size}편${missing.size ? ` · 못 읽은 재생목록 ${[...missing].map(k => PLAYLISTS[k].label).join('·')}` : ''}`);
  return { videos: byId, missing };
}

/** 채널 /videos 페이지에서 영상 길이(배지)만 가져온다. 실패해도 치명적이지 않다. */
async function durationsFromChannel() {
  const map = new Map();
  try {
    const html = await get(`https://www.youtube.com/channel/${CHANNEL_ID}/videos`);
    const start = html.indexOf('var ytInitialData = ');
    if (start < 0) return map;
    const from = start + 'var ytInitialData = '.length;
    let depth = 0, i = from;
    for (; i < html.length; i++) {
      const c = html[i];
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    const data = JSON.parse(html.slice(from, i + 1));
    const walk = o => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) return o.forEach(walk);
      if (o.lockupViewModel) {
        const L = o.lockupViewModel;
        let dur = '';
        const badge = obj => {
          if (!obj || typeof obj !== 'object') return;
          if (Array.isArray(obj)) return obj.forEach(badge);
          if (obj.thumbnailBadgeViewModel && obj.thumbnailBadgeViewModel.text) dur = obj.thumbnailBadgeViewModel.text;
          Object.values(obj).forEach(badge);
        };
        badge(L.contentImage || {});
        if (L.contentId && dur) map.set(L.contentId, dur);
      }
      Object.values(o).forEach(walk);
    };
    walk(data);
  } catch (err) {
    log(`· 길이 조회 건너뜀 (${err.message})`);
  }
  return map;
}

/* ------------------------------------------------------------------ classify */
/* 쇼츠 표시 — 재생목록에 없는 영상만 이걸로 가른다. */
const isShortsLike = v =>
  Boolean(/\/shorts\//.test(v.link || '') || /#shorts/i.test(v.title || ''));

/* 재생목록이 분류를 정한다. 위에서부터 먼저 걸리는 재생목록이 이긴다.
   성인 만화방(단편)·(시리즈)에 든 영상은 3분 미만 세로 영상이어도 쇼츠로 가지 않는다. */
function classify(v) {
  if (v.in_adultOne) return 'adultOne';
  if (v.in_adultSeries) return 'adultSeries';
  if (v.in_explain) return 'explain';
  if (v.in_shorts) return 'shorts';
  if (v.in_song) return 'song';
  return isShortsLike(v) ? 'shorts' : 'song'; // 어느 재생목록에도 없는 영상
}

const isAdultKind = kind => kind === 'adultOne' || kind === 'adultSeries';

/* 분류 우선순위 — 앞에 있는 재생목록이 이긴다. */
const KIND_RANK = { adultOne: 0, adultSeries: 1, explain: 2, shorts: 3, song: 4 };

/* 못 읽은 재생목록이 이 영상의 분류보다 위에 있으면, 이번 실행에서는 자리를 정하지 않는다. */
const undecided = (kind, missing) =>
  [...missing].some(key => KIND_RANK[key] < KIND_RANK[kind]);

const ytMax = id => `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;

/* 성인관은 재생목록이 단편·시리즈 둘로 나뉴다. 시리즈는 연재명과 화수를 그대로 쓰고,
   단편은 한 편으로 끝나므로 공개 순서대로 제1편·제2편으로 번호를 매긴다. */
const ADULT_SERIES_HINT = [
  { re: /희망\s*극장/, series: '희망극장 심야 상영', mark: '극장', markSub: '심야' },
  { re: /(303\s*호|얇은\s*벽|고시방)/, series: '얇은 벽 303호', mark: '303', markSub: '새 화' },
];

function adultMeta(v, type) {
  if (type === 'one') return { series: ADULT_LABEL.one, mark: '단편', markSub: '한 편' };
  const text = `${v.title || ''}\n${v.desc || ''}`;
  const hit = ADULT_SERIES_HINT.find(s => s.re.test(text));
  if (hit) return hit;
  const first = stripTags(String(v.title || '').split('|')[0].replace(/\s*\d+\s*화\s*$/, ''));
  return { series: first || ADULT_LABEL.series, mark: (first || '성인').slice(0, 3), markSub: '연재' };
}

/* "'얇은 벽 303호' 2화 | …" → 2. 화 번호가 없으면 null. */
function adultEpNum(v) {
  const m = String(v.title || '').match(/(\d+)\s*화/);
  return m ? Number(m[1]) : null;
}

/* 연재물은 화 부제를 제목으로 쓴다("'희망극장 심야 상영' 1화 | 동시상영 두 편, 오백 원 | …"
   → 「동시상영 두 편, 오백 원」). 화 표시가 없는 제목은 앞 조각을 그대로 쓴다. */
function adultTitle(v) {
  const segs = String(v.title || '').split('|').map(s => s.trim());
  if (/\d+\s*화/.test(segs[0] || '') && segs[1]) return stripTags(segs[1]);
  return splitTitle(v.title).name || stripTags(v.title);
}

/* 단편·시리즈 공통 번호 정리 — 몇 번 돌려도 같은 결과가 나온다(멱등). */
function numberAdult(list) {
  const asc = (a, b) => String(a.published || a.release || '').localeCompare(String(b.published || b.release || ''));
  list.filter(e => e.adultType === 'one').sort(asc).forEach((e, i) => { e.no = `제${i + 1}편`; });
  const groups = new Map();
  list.filter(e => e.adultType !== 'one').forEach(e => {
    const key = e.series || ADULT_LABEL.series;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  });
  for (const arr of groups.values()) {
    arr.sort(asc);
    let max = 0;
    arr.forEach(e => { if (Number.isFinite(e.epNum) && e.epNum > max) max = e.epNum; });
    arr.forEach(e => {
      if (!Number.isFinite(e.epNum) || e.epNum <= 0) e.epNum = ++max;
      e.no = `제${e.epNum}화`;
    });
  }
}

function makeLongEntry(v, kind, dur) {
  const { name, singer, tagline } = splitTitle(v.title);
  const release = kstDate(v.published);
  const adultType = kind === 'adultOne' ? 'one' : kind === 'adultSeries' ? 'series' : null;
  const meta = adultType ? adultMeta(v, adultType) : null;
  const entry = {
    no: '',
    cat: adultType ? 'adult' : kind,
    series: adultType ? meta.series : kind === 'explain' ? EXP : SONG,
    title: adultType ? adultTitle(v) : name || stripTags(v.title),
    singer: adultType ? '만 19세 이상' : singer,
    status: 'live',
    st: '공개 중',
    img: null,
    thumb: ytMax(v.id),
    yt: v.id,
    dur: dur || null,
    release: release || '',
    published: v.published,
    note: adultType ? '만화 컷 · 대사 보이스 · 효과음' : (tagline || v.desc.split('\n')[0] || '').slice(0, 80),
    src: adultType
      ? `${adultType === 'one' ? ADULT_LABEL.one : `${ADULT_LABEL.series} · ${meta.series}`} — ${release || ''}`
      : `유튜브 공개 영상 — ${release || ''}`,
    desc: firstParagraph(v.desc) || tagline || '',
    lyrics: adultType ? '만화 컷 · 대사 보이스 · 효과음' : '',
    source: 'youtube',
  };
  if (adultType) {
    entry.adult = true;
    entry.adultType = adultType;
    entry.mark = meta.mark;
    entry.markSub = meta.markSub;
    entry.epNum = adultType === 'series' ? adultEpNum(v) : null;
  }
  return entry;
}

function makeShortEntry(v) {
  const segs = String(v.title || '').split('|').map(s => s.trim());
  let work, hook;
  if (segs.length >= 3) [work, hook] = [stripTags(segs[0]), stripTags(segs[2])];
  else if (segs.length === 2) [work, hook] = [stripTags(segs[1]), stripTags(segs[0])];
  else [work, hook] = [stripTags(segs[0]), ''];
  return { id: v.id, work: work || stripTags(v.title), hook, title: v.title, published: v.published };
}

/* ------------------------------------------------------------------ merge */
function merge(data, videos, durations, missing = new Set()) {
  const changes = [];

  // 0) 공개 예정·제작 중 카드는 두지 않는다 — 유튜브에 실제 공개된(yt가 있는) 항목만 남긴다.
  const before = data.eps.length + data.adultEps.length;
  data.eps = data.eps.filter(e => e.status === 'live' && e.yt);
  data.adultEps = data.adultEps.filter(e => e.status === 'live' && e.yt);
  const pruned = before - (data.eps.length + data.adultEps.length);
  if (pruned) changes.push(`정리: 공개 예정·제작 중 카드 ${pruned}건 제거`);

  const known = new Set();
  [...data.eps, ...data.adultEps].forEach(e => e.yt && known.add(e.yt));
  data.shorts.forEach(s => known.add(s.id));

  const out = { eps: [], adultEps: [], shorts: [] };
  const movedEntry = (v, old, kind) => {
    const entry = makeLongEntry(v, kind, durations.get(v.id));
    if (old && old.img) entry.img = old.img;      // 손으로 붙인 스틸컷은 그대로 살린다
    return entry;
  };
  const typeOf = kind => (kind === 'adultOne' ? 'one' : 'series');
  const srcOf = (type, series, release) => type === 'one'
    ? `${ADULT_LABEL.one} — ${release || ''}`
    : `${ADULT_LABEL.series} · ${series} — ${release || ''}`;
  /* 연재명이 일반명일 때만 새 연재명으로 바꾼다 — 손으로 쓴 연재명은 그대로 둔다. */
  const GENERIC_SERIES = new Set(['', SONG, EXP, 'B급 성인 연재', ADULT_LABEL.series, ADULT_LABEL.one]);

  /* 1) 주제가·해설로 들어 있던 편 — 재생목록이 성인관을 가리키면 그리로, 아니면 제자리. */
  for (const e of data.eps) {
    const v = videos.get(e.yt);
    const want = v ? classify(v) : null;
    if (want && undecided(want, missing)) { out.eps.push(e); continue; }
    if (want === 'adultOne' || want === 'adultSeries') {
      const type = typeOf(want);
      const meta = adultMeta(v, type);
      const entry = { ...e, cat: 'adult', adult: true, adultType: type, singer: '만 19세 이상' };
      if (GENERIC_SERIES.has(entry.series)) entry.series = meta.series;
      entry.mark = meta.mark;
      entry.markSub = meta.markSub;
      entry.epNum = type === 'series' ? (adultEpNum(v) ?? null) : null;
      entry.src = srcOf(type, entry.series, entry.release);
      out.adultEps.push(entry);
      changes.push(`성인 만화방(${type === 'one' ? '단편' : '시리즈'})으로 이동: ${e.yt} 「${e.title}」`);
      continue;
    }
    if (e.source === 'manual') { out.eps.push(e); continue; }
    if (want === 'shorts') {
      out.shorts.push(makeShortEntry(v));
      changes.push(`쇼츠로 이동: ${e.yt} 「${e.title}」`);
      continue;
    }
    if (want === 'explain' && e.cat !== 'explain') {
      e.cat = 'explain'; e.series = EXP;
      changes.push(`해설로 바로잡음: ${e.yt} 「${e.title}」`);
    } else if (want === 'song' && e.cat !== 'song') {
      e.cat = 'song'; e.series = SONG;
      changes.push(`주제가로 바로잡음: ${e.yt} 「${e.title}」`);
    }
    out.eps.push(e);
  }

  /* 2) 성인관에 있던 편 — 단편·시리즈 구분을 재생목록에 맞추고, 아니면 성인관에서 내린다. */
  for (const e of data.adultEps) {
    const v = videos.get(e.yt);
    const want = v ? classify(v) : null;
    if (want && undecided(want, missing)) { out.adultEps.push(e); continue; }
    const wantType = want === 'adultOne' ? 'one' : want === 'adultSeries' ? 'series' : null;
    if (wantType) {
      const meta = adultMeta(v, wantType);
      if (e.adultType !== wantType) {
        e.adultType = wantType;
        changes.push(`성인 만화방 구분 변경(${wantType === 'one' ? '단편' : '시리즈'}): ${e.yt} 「${e.title}」`);
      }
      if (GENERIC_SERIES.has(e.series)) e.series = meta.series;
      e.mark = meta.mark;
      e.markSub = meta.markSub;
      if (wantType === 'one') e.epNum = null;
      else if (!Number.isFinite(e.epNum)) e.epNum = adultEpNum(v);
      e.src = srcOf(wantType, e.series, e.release);
      out.adultEps.push(e);
      continue;
    }
    if (want === 'explain' || want === 'song') {
      const entry = { ...e };
      ['adult', 'adultType', 'mark', 'markSub', 'epNum'].forEach(k => delete entry[k]);
      entry.cat = want;
      entry.series = want === 'explain' ? EXP : SONG;
      entry.singer = splitTitle(v.title).singer || '';
      out.eps.push(entry);
      changes.push(`${want === 'explain' ? '해설' : '주제가'}로 되돌림: ${e.yt} 「${e.title}」`);
      continue;
    }
    if (want === 'shorts') {
      out.shorts.push(makeShortEntry(v));
      changes.push(`쇼츠로 되돌림: ${e.yt} 「${e.title}」`);
      continue;
    }
    out.adultEps.push(e); // 재생목록 피드에 아직 안 잡히는 편은 그대로 둔다
  }

  /* 3) 쇼츠로 들어 있던 편 — 성인관 재생목록에 들어갔으면 본편으로 올린다. */
  for (const s of data.shorts) {
    const v = videos.get(s.id);
    const want = v ? classify(v) : null;
    if (want === 'adultOne' || want === 'adultSeries') {
      const entry = movedEntry(v, null, want);
      out.adultEps.push(entry);
      changes.push(`성인 만화방(${typeOf(want) === 'one' ? '단편' : '시리즈'})으로 이동(쇼츠에서): ${s.id} 「${entry.title}」`);
      continue;
    }
    out.shorts.push(s);
  }

  /* 4) 처음 보는 영상 — 재생목록이 말하는 자리에 넣는다. */
  const fresh = [...videos.values()].filter(v => !known.has(v.id));
  const added = { song: 0, explain: 0, adultOne: 0, adultSeries: 0, shorts: 0 };
  let deferred = 0;
  for (const v of fresh) {
    const kind = classify(v);
    if (undecided(kind, missing)) { deferred++; continue; } // 못 읽은 재생목록이 위에 있으면 다음 실행으로 미룬다
    if (kind === 'shorts') {
      out.shorts.push(makeShortEntry(v));
      added.shorts++;
      changes.push(`쇼츠: ${v.id} 「${stripTags(v.title)}」`);
      continue;
    }
    const entry = makeLongEntry(v, kind, durations.get(v.id));
    added[kind]++;
    if (isAdultKind(kind)) out.adultEps.push(entry);
    else out.eps.push(entry);
    const label = kind === 'explain' ? '해설'
      : kind === 'adultOne' ? '성인(단편)'
      : kind === 'adultSeries' ? '성인(시리즈)'
      : '주제가';
    changes.push(`${label}: ${v.id} 「${entry.title}」 ${entry.dur || ''}`);
  }

  data.eps = out.eps;
  data.adultEps = out.adultEps;
  data.shorts = out.shorts;

  // 5) 성인관 화수·편수 정리, 모든 목록을 최신 공개일 내림차순으로.
  numberAdult(data.adultEps);
  const byLatest = (a, b) => String(b.published || b.release || '').localeCompare(String(a.published || a.release || ''));
  data.eps.sort(byLatest);
  data.adultEps.sort(byLatest);
  data.shorts.sort(byLatest);
  // 쇼츠는 60편까지만 사이트에 남긴다(무한 증식 방지). data/shorts-archive.json 은 만들지 않는다.
  if (data.shorts.length > 60) data.shorts.length = 60;

  return { changes, added, checked: videos.size, deferred };
}

/* ------------------------------------------------------------------ write */
const jsFor = data => `/* 자동 생성 파일 — 직접 고치지 마세요.
   원본: data/episodes.json  ·  재생성: node scripts/sync-youtube.mjs --build
   이 파일은 GitHub Actions(sync-youtube)가 유튜브 RSS를 확인해 갱신합니다. */
window.MH_DATA = ${JSON.stringify(data, null, 2)};
`;

async function loadData() {
  return JSON.parse(await readFile(JSON_PATH, 'utf8'));
}

async function writeData(data, stamp = true) {
  if (stamp) data.updated = new Date().toISOString();
  data.playlists = Object.fromEntries(Object.entries(PLAYLISTS).map(([key, pl]) => [key, pl.id]));
  const json = JSON.stringify(data, null, 2) + '\n';
  const js = jsFor(data);
  if (DRY) {
    log('· --dry-run: 파일을 쓰지 않습니다');
    return { jsonChanged: false, jsChanged: false };
  }
  const prevJson = await readFile(JSON_PATH, 'utf8').catch(() => '');
  const prevJs = await readFile(JS_PATH, 'utf8').catch(() => '');
  if (prevJson !== json) await writeFile(JSON_PATH, json, 'utf8');
  if (prevJs !== js) await writeFile(JS_PATH, js, 'utf8');
  return { jsonChanged: prevJson !== json, jsChanged: prevJs !== js };
}

/* ------------------------------------------------------------------ main */
async function main() {
  const data = await loadData();
  if (BUILD_ONLY) {
    const r = await writeData(data, false);
    log(`data/episodes.js 재생성 — json:${r.jsonChanged ? 'o' : '='} js:${r.jsChanged ? 'o' : '='}`);
    return;
  }

  log('유튜브 피드 확인 중…');
  let feed;
  try {
    feed = await collectVideos();
  } catch (err) {
    /* 채널 피드가 통째로 실패하면 유튜브가 잠간 503을 주는 경우가 있다 — 20초 뒤 한 번 더. */
    log(`! 피드 조회 실패: ${err.message} — 20초 뒤 한 번 더 시도합니다`);
    await new Promise(r => setTimeout(r, 20000));
    try {
      feed = await collectVideos();
    } catch (err2) {
      log(`! 피드 조회 실패: ${err2.message} — 이번 실행은 건너뜁니다`);
      process.exit(0);
    }
  }
  const durations = await durationsFromChannel();
  const { changes, added, checked, deferred } = merge(data, feed.videos, durations, feed.missing);

  log(`확인 ${checked}편 · 신규 주제가 ${added.song} / 해설 ${added.explain} / 성인(시리즈) ${added.adultSeries} / 성인(단편) ${added.adultOne} / 쇼츠 ${added.shorts}${deferred ? ` · 재생목록 확인 전이라 미룬 영상 ${deferred}편` : ''}`);
  changes.forEach(c => log('  + ' + c));

  const r = await writeData(data, changes.length > 0);
  if (!changes.length) log('새 영상 없음 — 변경 없음');
  log(`json:${r.jsonChanged ? '갱신' : '그대로'} js:${r.jsChanged ? '갱신' : '그대로'}`);
  log(`CHANGED=${r.jsonChanged || r.jsChanged ? 1 : 0}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
