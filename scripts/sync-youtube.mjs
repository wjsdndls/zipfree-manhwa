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
 *    공개 전(soon) 항목에 해당 영상이 나타나면 yt·공개일만 채워 '공개 중'으로 바꾼다.
 *  - 이미 아는 영산은 다시 넣지 않는다(멱등).
 *  - RSS는 채널 최신 15편만 주므로, 재생목록 피드 3개(주제가·해설·쇼츠)를 함께 읽어
 *    카테고리를 정확히 가른다.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JSON_PATH = path.join(ROOT, 'data', 'episodes.json');
const JS_PATH = path.join(ROOT, 'data', 'episodes.js');

const CHANNEL_ID = 'UCzeNqnL3yfcC_aLL22JwQkw';
const PLAYLISTS = {
  song: 'PLfmESz-vyNE4',
  explain: 'PLeDBJYcfOM8E',
  shorts: 'PLaZfE3ETOxh0',
};
const SONG = '7080 만화 주제가';
const EXP = '희귀만화 시대 해설';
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

/** 제목 비교용 정규화 */
const norm = (t = '') => stripTags(String(t))
  .replace(/^['"「『]|['"」』]$/g, '')
  .replace(/\s*\d+화$/, '')
  .replace(/[^\p{L}\p{N}]/gu, '')
  .toLowerCase();

const firstParagraph = (desc = '') => {
  const line = String(desc).split(/\n\s*\n/)[0].replace(/\s*\n\s*/g, ' ').trim();
  return line.length > 240 ? line.slice(0, 237).trimEnd() + '…' : line;
};

async function get(url, timeout = 25000) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.6' },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (i === 2) throw err;
      await new Promise(r => setTimeout(r, 1500 * (i + 1)));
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
  for (const [name, pl] of Object.entries(PLAYLISTS)) {
    const flag = name === 'song' ? 'inSong' : name === 'explain' ? 'inExplain' : 'inShorts';
    const list = await readFeed(`https://www.youtube.com/feeds/videos.xml?playlist_id=${pl}`);
    list.forEach(v => put(v, flag));
    log(`· ${name} 재생목록 ${list.length}편`);
  }
  log(`· 채널 피드 ${channel.length}편 · 합계 ${byId.size}편`);
  return byId;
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
function classify(v) {
  const t = v.title || '';
  if (v.inShorts || /\/shorts\//.test(v.link || '') || /#shorts/i.test(t)) return 'shorts';
  if (/(303호|성인|고시방|얇은\s*벽)/.test(t)) return 'adult';
  if (v.inExplain) return 'explain';
  return 'song';
}

const ytMax = id => `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;

function makeLongEntry(v, kind, dur) {
  const { name, singer, tagline } = splitTitle(v.title);
  const release = kstDate(v.published);
  const cat = kind === 'adult' ? 'adult' : kind;
  return {
    no: '',
    cat,
    ...(cat === 'adult' ? { adult: true, mark: '303', markSub: '새 화', singer: '만 19세 이상' } : {}),
    series: cat === 'explain' ? EXP : cat === 'adult' ? 'B급 성인 연재' : SONG,
    title: name || stripTags(v.title),
    singer: cat === 'adult' ? '만 19세 이상' : singer,
    status: 'live',
    st: '공개 중',
    img: null,
    thumb: ytMax(v.id),
    yt: v.id,
    dur: dur || null,
    release: release || '',
    published: v.published,
    note: (cat === 'adult' ? '만화 컷 · 대사 보이스 · 효과음' : (tagline || v.desc.split('\n')[0] || '')).slice(0, 80),
    src: (cat === 'adult' ? 'B급 성인 연재 — ' : '유튜브 공개 영상 — ') + (release || ''),
    desc: firstParagraph(v.desc) || tagline || '',
    lyrics: cat === 'adult' ? '만화 컷 · 대사 보이스 · 효과음' : '',
    source: 'youtube',
  };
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
function merge(data, videos, durations) {
  const changes = [];
  const known = new Set();
  [...data.eps, ...data.adultEps].forEach(e => e.yt && known.add(e.yt));
  data.shorts.forEach(s => known.add(s.id));

  // 제목으로 '공개 예정' 카드와 실제 영상을 잇기 위한 색인 — 쇼츠는 같은 작품명을 쓰므로 제외한다
  const byNormTitle = new Map();
  videos.forEach(v => {
    if (classify(v) === 'shorts') return;
    const k = norm(splitTitle(v.title).name || v.title);
    if (k && !byNormTitle.has(k)) byNormTitle.set(k, v);
  });

  // 1) 공개 예정/제작 중 항목에 실제 영상이 생겼으면 연결 (손으로 쓴 내용은 그대로 둔다)
  for (const e of [...data.eps, ...data.adultEps]) {
    if (e.yt) continue;
    const v = byNormTitle.get(norm(e.title));
    if (!v) continue;
    if (classify(v) === 'shorts') continue;
    e.yt = v.id;
    e.published = v.published;
    e.release = kstDate(v.published) || e.release;
    if (!e.dur && durations.get(v.id)) e.dur = durations.get(v.id);
    if (!e.thumb && !e.img) e.thumb = ytMax(v.id);
    e.status = 'live';
    e.st = '공개 중';
    known.add(v.id);
    changes.push(`연결: 「${e.title}」 → ${v.id}`);
  }

  // 2) 처음 보는 영상 추가
  const fresh = [...videos.values()].filter(v => !known.has(v.id));
  const added = { song: 0, explain: 0, adult: 0, shorts: 0 };
  for (const v of fresh) {
    const kind = classify(v);
    if (kind === 'shorts') {
      data.shorts.unshift(makeShortEntry(v));
      added.shorts++;
      changes.push(`쇼츠: ${v.id} 「${stripTags(v.title)}」`);
      continue;
    }
    const entry = makeLongEntry(v, kind, durations.get(v.id));
    if (kind === 'adult') {
      entry.no = `제${data.adultEps.length + 1}화`;
      data.adultEps.push(entry);
      added.adult++;
    } else {
      // 공개된 새 편은 같은 카테고리의 '공개 예정·제작 중' 카드 앞에 넣는다
      const sameCat = data.eps.map((e, i) => [e, i]).filter(([e]) => e.cat === entry.cat);
      const upcoming = sameCat.find(([e]) => e.status !== 'live');
      const idx = upcoming ? upcoming[1]
        : sameCat.length ? sameCat[sameCat.length - 1][1] + 1
        : data.eps.length;
      data.eps.splice(idx, 0, entry);
      added[kind]++;
    }
    changes.push(`${kind === 'explain' ? '해설' : kind === 'adult' ? '성인' : '주제가'}: ${v.id} 「${entry.title}」 ${entry.dur || ''}`);
  }

  data.shorts.sort((a, b) => String(b.published).localeCompare(String(a.published)));
  // 쇼츠는 60편까지만 사이트에 남긴다(무한 증식 방지). data/shorts-archive.json 은 만들지 않는다.
  if (data.shorts.length > 60) data.shorts.length = 60;

  return { changes, added, checked: videos.size };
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
  let videos;
  try {
    videos = await collectVideos();
  } catch (err) {
    log(`! 피드 조회 실패: ${err.message} — 이번 실행은 건너뜁니다`);
    process.exit(0);
  }
  const durations = await durationsFromChannel();
  const { changes, added, checked } = merge(data, videos, durations);

  log(`확인 ${checked}편 · 신규 주제가 ${added.song} / 해설 ${added.explain} / 성인 ${added.adult} / 쇼츠 ${added.shorts}`);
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
