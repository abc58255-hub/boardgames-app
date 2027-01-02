// ==========================================================================
// Play Logs: List, Calendar, Per-Game Charts, Photo Gallery, H-Index Review & Atomic Editor
// ==========================================================================

import {
  APP, BOT, PLAYED, TODAY, DOW, store, esc, won, shortDate, say, nz,
  matchPlay, modeOf, winners, pushOverlay, removeOverlay, starHtml, tasteProfile, tasteText
} from "./state.js";
import {
  withToken, commitAtomic, readRepoJson, persistLocalSnapshot,
  photoURL, evictPhotoCache, hydratePhotos, requestAdd, requestPlayed
} from "./github.js";
import { sumPaid } from "./money.js";
import { playStatsFor } from "./interest.js";

export const pstate = {
  open: new Set(),
  view: store.get("p-view", "list"),
  sort: store.get("p-sort", "new"),
  scope: store.get("p-scope", "all"),
  q: "",
  year: Number(TODAY.slice(0, 4)),
  yearAll: false,
  month: TODAY.slice(0, 7),
  day: null,
  del: null,
  swiped: null
};

const stamp = p => (p.date || "") + (p.created ?? "");
const PSORTS = {
  new: ["최신순", (a, b) => stamp(b).localeCompare(stamp(a))],
  old: ["오래된순", (a, b) => stamp(a).localeCompare(stamp(b))],
  game: ["게임 이름순", (a, b) => (a.game || "").localeCompare(b.game || "", "ko") || stamp(b).localeCompare(stamp(a))],
  rating: ["별점 높은순", (a, b) => (b.rating || 0) - (a.rating || 0) || stamp(b).localeCompare(stamp(a))],
  time: ["오래 한 순", (a, b) => (b.minutes || 0) - (a.minutes || 0) || stamp(b).localeCompare(stamp(a))]
};

let pform = null;

export const photosOf = p =>
  p.photos?.length ? p.photos : p.photo ? [{ path: p.photo, w: 2, h: 2 }] : [];

const LAYOUTS = {
  hero: {
    label: "큰 사진 강조",
    size: (i, n) => n === 1 ? [4, 2] : n === 2 ? [2, 2] : n === 3 ? (i ? [2, 1] : [2, 2]) : n === 4 ? [[2, 2], [2, 1], [1, 1], [1, 1]][i] : i ? [1, 1] : [2, 2]
  },
  grid: { label: "2열 격자", size: (i, n) => n % 2 && i === n - 1 ? [4, 2] : [2, 2] },
  band: { label: "가로 띠", size: () => [4, 1] },
  mosaic: { label: "모자이크", size: i => [[2, 2], [2, 1], [1, 1], [1, 1], [2, 1], [1, 2]][i % 6] }
};

const cropStyle = c =>
  c ? `object-position:${c.x}% ${c.y}%;transform:scale(${c.z});transform-origin:${c.x}% ${c.y}%` : "";

const gameNames = () =>
  [...new Set([...APP.games.map(g => g.name_ko), ...(APP.coll?.games || []).map(g => g.name)])]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "ko"));

const findGameByNameOrId = (name, gameId) =>
  (gameId && APP.games.find(g => g.id === gameId)) || APP.games.find(g => nz(g.name_ko) === nz(name)) || null;

const gameImage = (name, gameId) =>
  findGameByNameOrId(name, gameId)?.image ?? (APP.coll?.games || []).find(g => g.name === name)?.image ?? null;

// 모임 게임 = 내 게임(보유·구매완료·방출)이 아닌 게임. 나중에 사면 저절로 내 게임으로 넘어간다
const MINE = ["보유", "구매완료", "방출"];
const isMeetName = (name, gameId) => !MINE.includes(findGameByNameOrId(name, gameId)?.decision);
const isMeet = p => isMeetName(p.game, p.game_id);
const PSCOPES = [["all", "전체"], ["mine", "내 게임"], ["meet", "모임 게임"]];
const scoped = () => pstate.scope === "all" ? APP.plays : APP.plays.filter(p => isMeet(p) === (pstate.scope === "meet"));
// 띄어쓰기만 다른 이름은 정리함이나 예전 기록의 표기로 맞춘다
const canonName = name =>
  APP.games.find(g => nz(g.name_ko) === nz(name))?.name_ko ?? APP.plays.find(p => nz(p.game) === nz(name))?.game ?? name;
// 내 게임이 된 뒤에도 남의 게임으로 한 판이면 주인 꼬리표는 남긴다
const meetTag = (owner, meet = true) => `<span class="mtag">${[meet && "모임", owner && `${esc(owner)} 게임`].filter(Boolean).join(" · ")}</span>`;
const canWant = name => { const g = findGameByNameOrId(name); return !g || g.decision === PLAYED; }; // 아직 관심·보유가 아닌 게임

const remembered = k => {
  try { return JSON.parse(store.get(k, "[]")); } catch { return []; }
};
const remember = (k, v) => {
  v = (v ?? "").trim();
  if (!v || v === "나" || v === BOT) return;
  store.set(k, JSON.stringify([v, ...remembered(k).filter(x => x !== v)].slice(0, 30)));
};

const recentPlayers = () => {
  const n = {};
  for (const p of APP.plays) {
    for (const x of p.players || []) {
      if (x.name !== "나" && x.name !== BOT) n[x.name] = (n[x.name] || 0) + 1;
    }
  }
  return [...new Set([...Object.entries(n).sort((a, b) => b[1] - a[1]).map(([k]) => k), ...remembered("p-people")])].slice(0, 20);
};

const firstImg = p => {
  const ph = photosOf(p)[0];
  return ph ? { gh: ph.path } : gameImage(p.game, p.game_id);
};

const imgTag = (src, attrs) =>
  src?.gh
    ? `<img ${attrs} data-ghimg="${esc(src.gh)}" alt="">`
    : src && src.startsWith("https://")
      ? `<img ${attrs} src="${esc(src)}" alt="" loading="lazy">`
      : "";

const collage = (list, layout, pid) =>
  `<div class="collage"${pid ? ` data-lbp="${esc(pid)}"` : ""}>${list.map((ph, i) => {
    const [w, h] = LAYOUTS[layout ?? "hero"]?.size(i, list.length) ?? [ph.w, ph.h];
    return `<button type="button" class="cell w${w} h${h}" data-lbi="${i}" aria-label="사진 ${i + 1} 크게 보기"><img data-ghimg="${esc(ph.path)}" alt="" style="${cropStyle(ph.crop)}"></button>`;
  }).join("")}</div>`;

const isFirstPlay = p =>
  !APP.plays.some(q => (p.game_id && q.game_id ? q.game_id === p.game_id : nz(q.game) === nz(p.game)) && q.id !== p.id && stamp(q) < stamp(p));

const resultTag = p => {
  const m = modeOf(p), ps = p.players || [], me = ps.find(x => x.name === "나");
  if (m === "compete") {
    const r = me?.rank ?? (winners(p).has("나") ? 1 : null);
    return r ? { t: `${r}위 / ${ps.length}명`, good: r === 1 } : null;
  }
  return p.result
    ? { t: `${m === "solo" ? "솔플" : "협력"} ${p.result}`, good: ["성공", "승리"].includes(p.result) }
    : m === "solo" ? { t: "솔플", good: null } : null;
};

// 같은 날 같은 게임 = 한 묶음. 첫 판(대표)이 묶음 전체의 별점·긴 소감을 갖고, 판마다 점수·결과·한 줄 소감
const setKey = p => `${p.date}|${nz(p.game)}`;
const roundsOf = (date, game) =>
  APP.plays.filter(q => q.date === date && nz(q.game) === nz(game)).sort((a, b) => stamp(a).localeCompare(stamp(b)));
// 이 판이 묶음의 첫 판이 아니면 대표 판을 돌려준다 (selfId: 수정 중인 판, 새 판이면 null)
const setRepFor = (date, game, selfId) => {
  const first = roundsOf(date, game).find(q => q.id !== selfId);
  if (!first) return null;
  const self = selfId && APP.plays.find(q => q.id === selfId);
  return self && (self.created ?? "") < (first.created ?? "") ? null : first;
};
const groupCards = list => {
  const m = new Map();
  for (const p of list) if (!m.has(setKey(p))) m.set(setKey(p), p);
  return [...m.values()].map(p => {
    const rs = roundsOf(p.date, p.game);
    return rs.length > 1 ? setCard(rs) : playCard(p);
  }).join("");
};

const roundLine = p => {
  const ps = p.players || [], w = winners(p);
  const sc = [...ps].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || (b.score ?? -1e9) - (a.score ?? -1e9))
    .filter(x => typeof x.score === "number" || ps.length > 1)
    .map(x => `<span class="${w.has(x.name) ? "win" : ""}">${x.name === BOT ? "🤖" : esc(x.name)}${typeof x.score === "number" ? ` ${x.score}` : ""}</span>`);
  const rt = modeOf(p) === "compete" ? null : resultTag(p);
  return [rt && `<span class="${rt.good ? "win" : ""}">${esc(rt.t)}</span>`, ...sc].filter(Boolean).join(`<span class="dot">·</span>`);
};

function setCard(rs) {
  const rep = rs[0], key = `set:${setKey(rep)}`, meet = isMeet(rep);
  const rating = rs.find(p => p.rating)?.rating; // 묶음 기능 전 기록은 별점이 뒷판에 있을 수 있다
  const wins = {};
  for (const p of rs) for (const n of winners(p)) wins[n] = (wins[n] || 0) + 1;
  const winTxt = Object.entries(wins).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n === BOT ? "🤖" : esc(n)} ${c}승`).join(" · ");
  const others = [...new Set(rs.flatMap(p => (p.players || []).map(x => x.name)))].filter(n => n !== "나" && n !== BOT);
  const line = [
    (meet || rep.owner) && meetTag(rep.owner, meet),
    rating ? `<span class="pst" aria-label="별점 ${rating}점">${starHtml(rating)}</span>` : "",
    rep.place && `📍 ${esc(rep.place)}`,
    others.length && `👥 ${others.map(esc).join(", ")}`
  ].filter(Boolean).join(`<span class="dot">·</span>`);
  const ph0 = rs.map(p => photosOf(p)[0]).find(Boolean);
  const thumbHtml = ph0
    ? `<span class="pthumb pthumbc"><img data-ghimg="${esc(ph0.path)}" alt="" style="${cropStyle(ph0.crop)}"></span>`
    : imgTag(gameImage(rep.game, rep.game_id), 'class="pthumb"') || `<span class="pthumb noimg">${esc((rep.game || "?").slice(0, 1))}</span>`;
  const mins = rs.reduce((a, p) => a + (p.minutes || 0), 0);
  const matchedG = findGameByNameOrId(rep.game, rep.game_id);
  const open = pstate.open.has(key) || rs.some(p => pstate.open.has(p.id));

  return `<article class="pcard2 pset">
    <details${open ? " open" : ""} data-pid="${esc(key)}">
      <summary>
        ${thumbHtml}
        <span class="pc-main">
          <span class="pc-top"><b>${esc(rep.game)}</b><span class="pdate">${shortDate(rep.date)}</span></span>
          ${line ? `<span class="pc-line">${line}</span>` : ""}
          ${winTxt ? `<span class="pc-one">${winTxt}</span>` : ""}
        </span>
        <span class="pc-side"><span class="pill d-none">${rs.length}판</span>${isFirstPlay(rep) ? `<span class="pill d-done">첫 플레이</span>` : ""}${meet && rating >= 4 && canWant(rep.game) ? `<span class="pill d-buy">사볼까?</span>` : ""}</span>
      </summary>
      <div class="pc-more">
        <ol class="rounds">${rs.map((p, i) => {
          const del = pstate.del === p.id, ph = photosOf(p);
          return `<li data-pid="${esc(p.id)}">
            <div class="rhead"><b class="rno">${i + 1}판</b><span class="rsc">${roundLine(p)}</span>
              <span class="racts"><button type="button" class="linkbtn" data-pedit="${esc(p.id)}">수정</button><button type="button" class="linkbtn pdel" data-pdel="${esc(p.id)}">${del ? "한 번 더 누르면 삭제" : "삭제"}</button></span></div>
            ${p.oneline ? `<p class="rone">${esc(p.oneline)}</p>` : ""}
            ${i && p.review ? `<p class="preview">${esc(p.review)}</p>` : ""}
            ${i && ph.length ? collage(ph, p.layout, p.id) : ""}
          </li>`;
        }).join("")}</ol>
        ${rating || rep.review ? `<div class="setsum"><h4>오늘 전체 소감 ${rating ? `<span class="pst">${starHtml(rating)}</span>` : ""}</h4>${rep.review ? `<p class="preview">${esc(rep.review)}</p>` : ""}</div>` : ""}
        ${photosOf(rep).length ? collage(photosOf(rep), rep.layout, rep.id) : ""}
        ${[mins && `⏱ 총 ${mins}분`, rep.expansions?.length && `🧩 ${rep.expansions.map(esc).join(", ")}`].filter(Boolean).length ? `<p class="pmeta">${[mins && `⏱ 총 ${mins}분`, rep.expansions?.length && `🧩 ${rep.expansions.map(esc).join(", ")}`].filter(Boolean).join(`<span class="dot">·</span>`)}</p>` : ""}
        <div class="pacts">
          <button type="button" class="linkbtn" data-pround="${esc(rs.at(-1).id)}">+ 한 판 추가</button>
          ${matchedG ? `<button type="button" class="linkbtn" data-open="${esc(matchedG.id)}">게임 상세</button>` : meet ? `<button type="button" class="linkbtn" data-meetadd="${esc(rep.game)}">관심 게임에 추가</button>` : ""}
        </div>
      </div>
    </details>
  </article>`;
}

function playCard(p) {
  const w = winners(p), ph = photosOf(p), m = modeOf(p), ps = p.players || [];
  const others = ps.filter(x => x.name !== "나" && x.name !== BOT).map(x => x.name);
  const meet = isMeet(p);
  const line = [
    (meet || p.owner) && meetTag(p.owner, meet),
    p.rating ? `<span class="pst" aria-label="별점 ${p.rating}점">${starHtml(p.rating)}</span>` : "",
    p.place && `📍 ${esc(p.place)}`,
    p.scenario && `🎭 ${esc(p.scenario)}`,
    others.length && `👥 ${others.map(esc).join(", ")}`
  ].filter(Boolean).join(`<span class="dot">·</span>`);

  const rt = resultTag(p);
  const thumbHtml = ph[0]
    ? `<span class="pthumb pthumbc"><img data-ghimg="${esc(ph[0].path)}" alt="" style="${cropStyle(ph[0].crop)}"></span>`
    : imgTag(gameImage(p.game, p.game_id), 'class="pthumb"') || `<span class="pthumb noimg">${esc((p.game || "?").slice(0, 1))}</span>`;

  const bot = ps.find(x => x.name === BOT);
  const hasBoardInfo = (ps.length > 1 && ps.some(x => x.rank || typeof x.score === "number" || x.role)) || (ps.length === 1 && ps[0]?.role);
  const board = hasBoardInfo
    ? `<ol class="pboard">${[...ps].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || (b.score ?? -1e9) - (a.score ?? -1e9)).map(x => `<li class="${w.has(x.name) ? "win" : ""}"><span class="pr">${x.rank ?? ""}</span><span class="pn">${x.name === BOT ? "🤖 " : ""}${esc(x.name)}${x.role ? `<span class="prole">${esc(x.role)}</span>` : ""}</span><span class="psc">${typeof x.score === "number" ? x.score : ""}</span></li>`).join("")}</ol>`
    : "";

  const meta = [
    p.minutes && `⏱ ${p.minutes}분`,
    p.scenario && `🎭 ${esc(p.scenario)}`,
    p.expansions?.length && `🧩 ${p.expansions.map(esc).join(", ")}`,
    m === "solo" && !bot && typeof ps[0]?.score === "number" && `내 점수 ${ps[0].score}점`
  ].filter(Boolean).join(`<span class="dot">·</span>`);

  const del = pstate.del === p.id;
  const matchedG = findGameByNameOrId(p.game, p.game_id);

  return `<article class="pcard2${pstate.swiped === p.id ? " swiped" : ""}" data-swipe="${esc(p.id)}">
    <div class="pswipe"${pstate.swiped === p.id ? "" : " inert"}>
      <button type="button" class="sw-edit" data-pedit="${esc(p.id)}">수정</button>
      <button type="button" class="sw-del${del ? " confirm" : ""}" data-pdel="${esc(p.id)}">${del ? "한 번 더<br>누르면 삭제" : "삭제"}</button>
    </div>
    <details${pstate.open.has(p.id) ? " open" : ""} data-pid="${esc(p.id)}">
      <summary>
        ${thumbHtml}
        <span class="pc-main">
          <span class="pc-top"><b>${esc(p.game)}</b><span class="pdate">${shortDate(p.date)}</span></span>
          ${line ? `<span class="pc-line">${line}</span>` : ""}
          ${p.oneline ? `<span class="pc-one">${esc(p.oneline)}</span>` : ""}
        </span>
        <span class="pc-side">${rt ? `<span class="pill ${rt.good === true ? "d-buy" : rt.good === false ? "d-no" : "d-none"}">${esc(rt.t)}</span>` : ""}${isFirstPlay(p) ? `<span class="pill d-done">첫 플레이</span>` : ""}${meet && p.rating >= 4 && canWant(p.game) ? `<span class="pill d-buy">사볼까?</span>` : ""}</span>
      </summary>
      <div class="pc-more">
        ${ph.length ? collage(ph, p.layout, p.id) : ""}
        ${board}
        ${meta ? `<p class="pmeta">${meta}</p>` : ""}
        ${p.review ? `<p class="preview">${esc(p.review)}</p>` : ""}
        <div class="pacts">
          <button type="button" class="linkbtn" data-pedit="${esc(p.id)}">수정</button>
          ${matchedG ? `<button type="button" class="linkbtn" data-open="${esc(matchedG.id)}">게임 상세</button>` : meet ? `<button type="button" class="linkbtn" data-meetadd="${esc(p.game)}">관심 게임에 추가</button>` : ""}
          <button type="button" class="linkbtn pdel" data-pdel="${esc(p.id)}">${del ? "한 번 더 누르면 삭제돼요" : "삭제"}</button>
        </div>
      </div>
    </details>
  </article>`;
}

// ---- Render Plays Main Views ----
export function renderPlays() {
  const monthCount = APP.plays.filter(p => p.date?.startsWith(TODAY.slice(0, 7))).length;
  document.getElementById("plays").innerHTML = `
    <div class="ctools">
      <button type="button" class="chip primary" data-pnew>+ 플레이 기록하기</button>
      <button type="button" id="p-timerbar" class="chip tbar" data-pnew hidden>⏱ <span class="tlive">0:00</span> 진행 중 · 기록하기</button>
      <div class="seg pviews" role="group" aria-label="보기 방식">${[["list", "목록"], ["cal", "달력"], ["game", "게임별"], ["photo", "사진"], ["year", "결산"], ["taste", "성향"]].map(([v, t]) => `<button type="button" class="chip" data-pview="${v}" aria-pressed="${pstate.view === v}">${t}</button>`).join("")}</div>
      ${pstate.scope !== "all" || APP.plays.some(isMeet) ? `<div class="seg pviews" role="group" aria-label="어떤 게임">${PSCOPES.map(([v, t]) => `<button type="button" class="chip" data-pscope="${v}" aria-pressed="${pstate.scope === v}">${t}</button>`).join("")}</div>` : ""}
      ${pstate.view === "list" ? `<select class="psort" data-psort aria-label="정렬">${Object.entries(PSORTS).map(([k, [t]]) => `<option value="${k}"${pstate.sort === k ? " selected" : ""}>${t}</option>`).join("")}</select><input id="p-q" class="pq" type="search" placeholder="게임·사람·장소·시나리오·소감 검색" value="${esc(pstate.q)}" aria-label="기록 검색">` : ""}
      <span class="small">총 ${APP.plays.length}회 · 이번 달 ${monthCount}회</span>
    </div>
    <div id="p-body"></div>`;
  renderPlaysBody();
  renderTimer();
}

const lazyIO = new IntersectionObserver(es => {
  es.forEach(e => {
    if (!e.isIntersecting) return;
    lazyIO.unobserve(e.target);
    photoURL(e.target.dataset.lazyimg).then(u => { if (u) e.target.src = u; });
  });
}, { rootMargin: "400px" });

export function renderPlaysBody() {
  const el = document.getElementById("p-body");
  if (!el) return;
  const q = pstate.q.trim().toLowerCase();
  const hit = p => !q || [
    p.game, p.place, p.scenario, p.oneline, p.review,
    ...(p.players || []).flatMap(x => [x.name, x.role]),
    ...(p.expansions || [])
  ].filter(Boolean).join(" ").toLowerCase().includes(q);
  const sorted = scoped().filter(hit).sort((PSORTS[pstate.sort] ?? PSORTS.new)[1]);

  if (pstate.view === "game") {
    el.innerHTML = gameView();
    return hydratePhotos(el);
  }
  if (pstate.view === "photo") {
    el.innerHTML = photoView();
    el.querySelectorAll("[data-lazyimg]").forEach(i => lazyIO.observe(i));
    return;
  }
  if (pstate.view === "year") {
    el.innerHTML = yearView();
    return;
  }
  if (pstate.view === "taste") {
    el.innerHTML = tasteView();
    return;
  }
  if (pstate.view === "list") {
    el.innerHTML = sorted.length
      ? `<div class="plist">${groupCards(sorted)}</div>`
      : APP.plays.length
        ? `<p class="none">${q ? `'${esc(pstate.q.trim())}'에 맞는 기록이 없어요.` : "이 보기에 맞는 기록이 없어요."}</p>`
        : `<p class="none">아직 기록이 없어요. [+ 플레이 기록하기]로 첫 판을 남겨 보세요.</p>`;
    return hydratePhotos(el);
  }

  // Calendar View
  const [y, m] = pstate.month.split("-").map(Number);
  const daysIn = new Date(y, m, 0).getDate(), lead = new Date(y, m - 1, 1).getDay();
  const byDay = {};
  for (const p of scoped()) if (p.date?.startsWith(pstate.month)) (byDay[p.date] ??= []).push(p);
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(`<span class="cday empty"></span>`);
  for (let d = 1; d <= daysIn; d++) {
    const key = `${pstate.month}-${String(d).padStart(2, "0")}`, list = byDay[key] || [];
    cells.push(`<button type="button" class="cday${list.length ? " has" : ""}${list.some(isMeet) ? " meet" : ""}${key === TODAY ? " today" : ""}${key === pstate.day ? " sel" : ""}" data-pday="${key}" aria-label="${m}월 ${d}일${list.length ? `, ${list.length}판` : ""}">
      ${list.length ? imgTag(firstImg(list[0]), "") : ""}
      <span class="dnum">${d}</span>${list.length > 1 ? `<span class="dcount">${list.length}</span>` : ""}
    </button>`);
  }
  const dayList = pstate.day && byDay[pstate.day] ? byDay[pstate.day] : [];
  el.innerHTML = `
    <div class="calhead"><button type="button" class="chip" data-pmonth="-1" aria-label="이전 달">‹</button><strong>${y}년 ${m}월</strong><button type="button" class="chip" data-pmonth="1" aria-label="다음 달">›</button><span class="small">${Object.values(byDay).flat().length}판</span></div>
    <div class="calgrid">${["일", "월", "화", "수", "목", "금", "토"].map(w => `<span class="cw">${w}</span>`).join("")}${cells.join("")}</div>
    ${pstate.day ? `<h3 class="sec-title">${esc(pstate.day)}</h3>${dayList.length ? `<div class="plist">${groupCards(dayList)}</div>` : `<p class="none">이날 기록이 없어요.</p>`}` : ""}`;
  hydratePhotos(el);
}

// ---- Per-Game Stats & SVG Score Chart ----
const myScore = p => {
  const v = (p.players || []).find(x => x.name === "나")?.score;
  return typeof v === "number" ? v : null;
};

function scoreChart(ps) {
  const pts = ps.filter(p => myScore(p) != null);
  if (pts.length < 2) return "";
  const W = 320, H = 110, L = 34, R = 10, T = 10, B = 22, v = pts.map(myScore);
  let lo = Math.min(...v), hi = Math.max(...v);
  if (lo === hi) { lo -= 1; hi += 1; }
  const X = i => L + (W - L - R) * i / (pts.length - 1);
  const Y = s => T + (H - T - B) * (1 - (s - lo) / (hi - lo));
  const fmt = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  return `<div class="schart"><span class="small">내 점수 변화</span><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="내 점수 ${v.join(", ")}">
    ${[hi, lo].map(s => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(s)}" y2="${Y(s)}"/><text class="ax" x="${L - 6}" y="${Y(s) + 4}" text-anchor="end">${Math.round(s)}</text>`).join("")}
    <polyline class="ln" points="${pts.map((p, i) => `${X(i)},${Y(myScore(p))}`).join(" ")}"/>
    ${pts.map((p, i) => `<g><title>${p.date} · ${myScore(p)}점</title><circle class="hit" cx="${X(i)}" cy="${Y(myScore(p))}" r="12"/><circle class="pt" cx="${X(i)}" cy="${Y(myScore(p))}" r="4.5"/></g>`).join("")}
    <text class="ax" x="${L}" y="${H - 4}">${fmt(pts[0].date)}</text><text class="ax" x="${W - R}" y="${H - 4}" text-anchor="end">${fmt(pts.at(-1).date)}</text>
  </svg></div>`;
}

function gameView() {
  const list = scoped();
  if (!list.length) return `<p class="none">${APP.plays.length ? "이 보기에 맞는 기록이 없어요." : "아직 기록이 없어요."}</p>`;
  const names = [...new Map(list.map(p => [nz(p.game), p.game])).values()]; // 띄어쓰기만 다른 이름은 한 게임으로
  const rows = names.map(n => {
    const g = findGameByNameOrId(n);
    const st = playStatsFor(g || n);
    const ps = APP.plays.filter(p => (g ? matchPlay(p, g) : nz(p.game) === nz(n))).sort((a, b) => stamp(a).localeCompare(stamp(b)));
    const avg = ps.filter(p => p.rating).map(p => p.rating);
    return { n, g, st, ps, meet: isMeetName(n, g?.id), owner: ps.findLast(p => p.owner)?.owner, avg: avg.length ? avg.reduce((a, b) => a + b, 0) / avg.length : 0 };
  }).sort((a, b) => b.st.n - a.st.n || a.n.localeCompare(b.n, "ko"));

  const card = ({ n, g, st, ps, meet, owner, avg }) => {
    const t = Object.fromEntries(st.tiles), win = t["승률"] ?? t["협력 성공률"];
    return `<article class="pcard2"><details>
      <summary>${imgTag(gameImage(n, g?.id), 'class="pthumb"') || `<span class="pthumb noimg">${esc(n.slice(0, 1))}</span>`}
        <span class="pc-main"><span class="pc-top"><b>${esc(n)}</b></span><span class="pc-line">${meet ? meetTag(owner) + `<span class="dot">·</span>` : ""}${st.n}회<span class="dot">·</span>마지막 ${esc(t["마지막 플레이"])}${t["최고 점수"] !== "—" ? `<span class="dot">·</span>최고 ${esc(t["최고 점수"])}` : ""}</span></span>
        <span class="pc-side">${win && win !== "—" ? `<span class="pill d-none">${t["승률"] ? "승률" : "성공률"} ${esc(win)}</span>` : ""}${meet && avg >= 4 && canWant(n) ? `<span class="pill d-buy">사볼까?</span>` : ""}</span>
      </summary>
      <div class="pc-more">
        <div class="stiles">${st.tiles.map(([k, v]) => `<div class="stile"><span class="k">${k}</span><b>${esc(v)}</b></div>`).join("")}</div>
        ${scoreChart(ps)}
        <div class="pacts">${g ? `<button type="button" class="linkbtn" data-open="${esc(g.id)}">게임 상세 보기</button>` : `<button type="button" class="linkbtn" data-meetadd="${esc(n)}">관심 게임에 추가</button>`}<button type="button" class="linkbtn" data-pnew="${esc(n)}">+ 기록 추가</button></div>
      </div>
    </details></article>`;
  };
  const mine = rows.filter(r => !r.meet), meet = rows.filter(r => r.meet);
  const group = (title, rs) => `<h3 class="sec-title">${title} <span class="small">${rs.length}종</span></h3><div class="plist">${rs.map(card).join("")}</div>`;
  return pstate.scope === "all" && mine.length && meet.length
    ? group("내 게임", mine) + group("모임에서 해본 게임", meet)
    : `<div class="plist">${rows.map(card).join("")}</div>`;
}

function photoView() {
  const all = [...scoped()].sort(PSORTS.new[1]).flatMap(p => photosOf(p).map(ph => ({ p, ph })));
  return all.length
    ? `<div class="pgrid">${all.map(({ p, ph }) => `<button type="button" class="pgcell" data-pgo="${esc(p.id)}" aria-label="${esc(p.game)} ${shortDate(p.date)} 기록 보기"><img data-lazyimg="${esc(ph.path)}" alt="" style="${cropStyle(ph.crop)}"></button>`).join("")}</div>`
    : `<p class="none">아직 올린 사진이 없어요.</p>`;
}

// ---- Year & All-Time Review + H-Index & Companion Win-Rate ----
const countBy = list =>
  Object.entries(list.reduce((m, k) => (m[k] = (m[k] || 0) + 1, m), {}))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"));

function calcHIndex(gameCounts) {
  let h = 0;
  for (let i = 0; i < gameCounts.length; i++) {
    if (gameCounts[i][1] >= i + 1) h = i + 1;
    else break;
  }
  const nextCandidate = gameCounts.find(([, c]) => c < h + 1);
  return { h, next: nextCandidate ? `${nextCandidate[0]} (${h + 1 - nextCandidate[1]}판 남음)` : null };
}

const rankList = (rows, unit, extraFn) => {
  const top = rows[0]?.[1] || 1;
  return `<ol class="rk">${rows.slice(0, 6).map(([k, c]) => `<li><span class="rn">${esc(k)}</span><span class="rb"><i style="width:${c / top * 100}%"></i></span><span class="rc">${c}${unit}${extraFn ? extraFn(k, c) : ""}</span></li>`).join("")}</ol>`;
};

function tasteView() {
  const t = tasteProfile();
  if (!t.games) return `<p class="none">별점을 남긴 기록이 생기면 내 성향을 계산해 드려요.</p>`;
  const row = b => `<li><span class="yg">${esc(b.label ?? b.name)}</span><span class="tbar" aria-hidden="true"><i style="width:${b.avg / 5 * 100}%"></i></span><b class="nowrap">★${b.avg}</b><span class="small nowrap">${b.n}${b.label ? "개" : "판"}</span></li>`;
  const sec = (title, list, note) => list.length ? `<section><h3>${title}</h3>${note ? `<p class="small">${note}</p>` : ""}<ul class="ytop taste">${list.map(row).join("")}</ul></section>` : "";
  const modes = [t.solo.n && { label: "혼자", avg: t.solo.avg, n: t.solo.n }, t.multi.n && { label: "여럿이", avg: t.multi.avg, n: t.multi.n }].filter(Boolean);
  return `<div class="ysum">
    <div class="stiles">
      <div class="stile"><span class="k">별점 준 게임</span><b>${t.games}개</b></div>
      <div class="stile"><span class="k">평균 별점</span><b>★${t.avg}</b></div>
    </div>
    <p class="small" style="margin:-6px 0 0">게임마다 내 평균 별점을 그 게임의 메커니즘·웨이트·시간에 나눠 담아 계산해요. AI가 새 게임을 평가할 때 이 내용을 같이 봐요.${t.games < 8 ? " 아직 게임 수가 적어서 참고 정도예요." : ""}</p>
    ${sec("잘 맞는 메커니즘", t.liked, "2개 이상 게임에 나온 메커니즘 중 평균 ★4 이상")}
    ${sec("안 맞는 메커니즘", t.disliked, "평균 ★3 이하")}
    ${!t.liked.length && !t.disliked.length ? `<section><h3>메커니즘</h3><p class="small">같은 메커니즘이 나온 게임이 2개 이상 쌓이면 보여요.</p></section>` : ""}
    ${sec("웨이트별", t.weight)}
    ${sec("게임 시간별", t.time)}
    ${modes.length ? `<section><h3>혼자 vs 여럿이</h3><ul class="ytop taste">${modes.map(m => `<li><span class="yg">${m.label}</span><span class="tbar" aria-hidden="true"><i style="width:${(m.avg ?? 0) / 5 * 100}%"></i></span><b class="nowrap">★${m.avg ?? "-"}</b><span class="small nowrap">${m.n}판</span></li>`).join("")}</ul></section>` : ""}
    <details class="tsrc"><summary>AI에게 이렇게 전달돼요</summary><pre>${esc(tasteText())}</pre></details>
  </div>`;
}

function yearView() {
  const y = String(pstate.year);
  const ps = pstate.yearAll ? scoped() : scoped().filter(p => p.date?.startsWith(y));
  const head = `<div class="calhead">
    <div class="mseg">
      <button type="button" data-pymode="year" aria-pressed="${!pstate.yearAll}">연도별</button>
      <button type="button" data-pymode="all" aria-pressed="${pstate.yearAll}">전체 누적</button>
    </div>
    ${!pstate.yearAll ? `<button type="button" class="chip" data-pyear="-1" aria-label="이전 해">‹</button><strong>${y}년 결산</strong><button type="button" class="chip" data-pyear="1" aria-label="다음 해"${pstate.year >= Number(TODAY.slice(0, 4)) ? " disabled" : ""}>›</button>` : `<strong>전체 누적 결산</strong>`}
  </div>`;

  if (!ps.length) return `<div class="ysum">${head}<p class="none">이 기간에는 플레이 기록이 없어요.</p></div>`;

  const mins = ps.reduce((a, p) => a + (p.minutes || 0), 0);
  const rated = ps.map(p => p.rating).filter(Boolean);
  const spent = APP.games.flatMap(g => g.orders || []).filter(o => pstate.yearAll ? true : o.date?.startsWith(y));
  const gameCounts = countBy(ps.map(p => canonName(p.game)));
  const { h, next } = calcHIndex(gameCounts);

  const tiles = [
    ["플레이", `${ps.length}판`],
    ["총 시간", mins ? `${Math.floor(mins / 60)}시간 ${mins % 60}분` : "—"],
    ["즐긴 게임", `${gameCounts.length}종`],
    ["H-Index", `${h}${next ? ` (${h + 1}단계 도전)` : ""}`],
    ["평균 별점", rated.length ? `★ ${Math.round(rated.reduce((a, b) => a + b, 0) / rated.length * 10) / 10}` : "—"],
    [pstate.yearAll ? "누적 지출" : "올해 지출", spent.length ? won(sumPaid(spent)) : "—"]
  ];

  const months = !pstate.yearAll
    ? Array.from({ length: 12 }, (_, i) => [i + 1, ps.filter(p => Number(p.date.slice(5, 7)) === i + 1).length])
    : null;
  const topMonth = months ? Math.max(1, ...months.map(m => m[1])) : 1;

  const people = countBy(ps.flatMap(p => (p.players || []).map(x => x.name).filter(n => n !== "나" && n !== BOT)));
  const personWinNote = name => {
    const together = ps.filter(p => (p.players || []).some(x => x.name === name));
    const comp = together.filter(p => modeOf(p) === "compete" && winners(p).size > 0);
    if (!comp.length) return "";
    const wins = comp.filter(p => winners(p).has(name)).length;
    return ` · 승률 ${Math.round(wins / comp.length * 100)}%`;
  };

  const placesY = countBy(ps.map(p => p.place).filter(Boolean));
  // 모임 게임 요약: 처음 해본 게임 수, 별점이 가장 높은 모임 게임
  const meetPs = pstate.scope === "mine" ? [] : ps.filter(isMeet);
  const meetFirst = new Set(meetPs.filter(isFirstPlay).map(p => nz(p.game))).size;
  const meetBest = Object.values(meetPs.filter(p => p.rating).reduce((m, p) => ((m[nz(p.game)] ??= { n: p.game, r: [] }).r.push(p.rating), m), {}))
    .map(x => ({ n: x.n, avg: x.r.reduce((a, b) => a + b, 0) / x.r.length })).sort((a, b) => b.avg - a.avg)[0];
  const best = [...ps].filter(p => p.rating).sort((a, b) => b.rating - a.rating || stamp(b).localeCompare(stamp(a))).slice(0, 4);

  return `<div class="ysum">${head}
    <div class="stiles">${tiles.map(([k, v]) => `<div class="stile"><span class="k">${k}</span><b>${esc(v)}</b></div>`).join("")}</div>
    ${next ? `<p class="small" style="margin:-8px 0 0">💡 H-Index <b>${h}</b> (${h}판 이상 플레이한 게임 ${h}종) · 다음 후보: ${esc(next)}</p>` : ""}
    ${months ? `<section><h3>월별 추이</h3><div class="sbars" role="img" aria-label="${y}년 월별 플레이 횟수">${months.map(([m, c]) => `<div class="sbar" title="${m}월: ${c}판"><i style="height:${c / topMonth * 100}%"></i><span>${m}</span></div>`).join("")}</div></section>` : ""}
    <section><h3>많이 한 게임</h3>${rankList(gameCounts, "판")}</section>
    ${meetPs.length ? `<section><h3>모임 게임</h3><ul class="ytop meetsum">
      <li><span>모임에서 한 판</span><b class="nowrap">${meetPs.length}판${pstate.scope === "all" ? ` / 전체 ${ps.length}판` : ""}</b></li>
      <li><span>모임에서 처음 해본 게임</span><b class="nowrap">${meetFirst}개</b></li>
      ${meetBest ? `<li><span>가장 좋았던 모임 게임</span><b>${esc(meetBest.n)} <span class="pst">★${Math.round(meetBest.avg * 10) / 10}</span></b></li>` : ""}
    </ul></section>` : ""}
    ${people.length ? `<section><h3>함께한 사람</h3>${rankList(people, "판", personWinNote)}</section>` : ""}
    ${placesY.length ? `<section><h3>자주 간 장소</h3>${rankList(placesY, "판")}</section>` : ""}
    ${best.length ? `<section><h3>별점 높은 판</h3><ul class="ytop">${best.map(p => `<li><span class="pst">${starHtml(p.rating)}</span><b class="yg">${esc(p.game)}</b><span class="small nowrap">${shortDate(p.date)}</span></li>`).join("")}</ul></section>` : ""}
  </div>`;
}

// ==========================================================================
// Play Form Editor: Bug-Free Live Timer vs Manual Input, Roles, Collage & Crop
// ==========================================================================

const automaMap = () => { try { return JSON.parse(store.get("p-automa", "{}")); } catch { return {}; } };
const hasBot = () => pform?.players.some(p => p.name === BOT);
const numScore = p => p.score === "" || p.score == null || Number.isNaN(Number(p.score)) ? null : Number(p.score);
const autoRanks = ps =>
  ps.length >= 2 && ps.every(p => numScore(p) != null)
    ? ps.map(p => 1 + ps.filter(q => numScore(q) > numScore(p)).length)
    : null;

const SOLO_KIND = { win: ["승리", "패배"], pass: ["성공", "실패"] };
const soloKindOf = (game, result) =>
  ["성공", "실패"].includes(result) ? "pass"
  : ["승리", "패배"].includes(result) ? "win"
  : (() => { try { return JSON.parse(store.get("p-solokind", "{}"))[game] ?? "win"; } catch { return "win"; } })();

const autoSolo = () => {
  if (!pform || pform.mode !== "solo" || !hasBot()) return;
  const me = numScore(pform.players.find(p => p.name === "나") ?? {});
  const bot = numScore(pform.players.find(p => p.name === BOT) ?? {});
  if (me == null || bot == null || me === bot) return;
  pform.soloKind = "win";
  pform.result = me > bot ? "승리" : "패배";
};

// ---- Live Stopwatch Timer (Strictly isolated from edit-form minutes!) ----
const tGet = () => {
  try { return JSON.parse(store.get("p-timer", "null")) ?? { start: null, acc: 0 }; }
  catch { return { start: null, acc: 0 }; }
};
const tSet = t => store.set("p-timer", JSON.stringify(t));
const tElapsed = (t = tGet()) => t.acc + (t.start ? Date.now() - t.start : 0);
const tFmt = ms => {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
};

export function renderTimer() {
  const t = tGet();
  const elapsed = tElapsed(t);
  const timerActive = !!(t.start || t.acc);
  document.querySelectorAll(".tlive").forEach(el => { el.textContent = tFmt(elapsed); });

  const go = document.getElementById("pf-tgo");
  if (go) {
    go.textContent = t.start ? "⏸" : "▶";
    go.setAttribute("aria-label", t.start ? "타이머 일시정지" : "타이머 시작");
  }
  const sec = document.getElementById("pf-tmr");
  if (sec) sec.hidden = !timerActive;

  // Only sync #pf-tmin from live timer when this form session is actively using the live timer!
  const mi = document.getElementById("pf-tmin");
  if (mi && pform?.usingLiveTimer && timerActive && document.activeElement !== mi) {
    mi.value = Math.floor(elapsed / 60000) || "";
  }

  const bar = document.getElementById("p-timerbar");
  if (bar) bar.hidden = !timerActive;
}
setInterval(() => { if (tGet().start) renderTimer(); }, 1000);

const recentGames = () =>
  [...new Set([...APP.plays].sort((a, b) => (b.date || "").localeCompare(a.date || "")).map(p => p.game))].slice(0, 8);

const ownedExpansions = name => {
  const c = (APP.coll?.games || []).find(g => g.name === name);
  const a = APP.games.find(g => g.name_ko === name);
  return [...new Set([
    ...(c?.expansions || []).map(x => x.name),
    ...(a?.expansions || []).filter(x => x.decision === "보유").map(x => x.name)
  ])];
};

const knownRolesForGame = name => {
  const g = APP.games.find(x => x.name_ko === name);
  const inv = (g?.investigators || []).map(i => i.name);
  const fromPlays = APP.plays
    .filter(p => (g ? matchPlay(p, g) : p.game === name))
    .flatMap(p => (p.players || []).map(x => x.role))
    .filter(Boolean);
  return [...new Set([...inv, ...fromPlays])];
};

const places = () =>
  [...new Set([...remembered("p-places"), ...APP.plays.map(p => p.place).filter(Boolean)])].slice(0, 12);

// Scoped strictly to [data-pfday] inside #pform (never touches calendar [data-pday]!)
const renderQuickDays = () => {
  const v = document.getElementById("pf-date")?.value;
  renderSetBits();
  document.querySelectorAll("#pform [data-pfday]").forEach(b => {
    const t = new Date(TODAY + "T00:00:00");
    t.setDate(t.getDate() + Number(b.dataset.pfday));
    b.setAttribute("aria-pressed", t.toLocaleDateString("sv-SE") === v);
  });
};

const renderOwner = () => {
  const row = document.getElementById("pf-ownrow");
  if (!row || !pform) return;
  const name = document.getElementById("pf-game").value.trim();
  row.hidden = !name || !isMeetName(name);
  const cur = document.getElementById("pf-owner").value.trim();
  const cands = [...new Set([...pform.players.map(p => p.name).filter(n => n !== "나" && n !== BOT), ...remembered("p-owners"), ...APP.plays.map(p => p.owner).filter(Boolean)])].slice(0, 8);
  document.getElementById("pf-ownq").innerHTML = cands
    .map(n => `<button type="button" class="chip fchip" data-powner="${esc(n)}" aria-pressed="${n === cur}">${esc(n)}</button>`).join("");
};

const renderPlaces = () => {
  const cur = document.getElementById("pf-place")?.value.trim();
  const box = document.getElementById("pf-placeq");
  if (box) {
    box.innerHTML = places().map(n => `<button type="button" class="chip fchip" data-pplace="${esc(n)}" aria-pressed="${n === cur}">${esc(n)}</button>`).join("");
  }
};

function renderPlayerRows() {
  if (!pform) return;
  const m = pform.mode;
  const game = document.getElementById("pf-game")?.value.trim() || "";
  const ar = m === "compete" ? autoRanks(pform.players) : null;
  const roles = knownRolesForGame(game);
  const rolesEl = document.getElementById("pf-roles");
  if (rolesEl) rolesEl.innerHTML = roles.map(r => `<option value="${esc(r)}"></option>`).join("");

  const best = n => {
    const sc = APP.plays.filter(x => nz(x.game) === nz(game)).map(x => x.players?.find(y => y.name === n)?.score).filter(v => typeof v === "number");
    return sc.length ? Math.max(...sc) : null;
  };

  document.getElementById("pf-players").innerHTML = pform.players.map((p, i) => `<div class="pfrow${m === "compete" ? " ranked" : ""}">
    ${m === "compete" ? (ar ? `<span class="prank auto">${ar[i]}위</span>` : `<button type="button" class="prank" data-prank="${i}" aria-label="${esc(p.name)} 순위">${p.rank ? p.rank + "위" : "순위"}</button>`) : ""}
    <span class="pfwho">
      <span class="pfav" aria-hidden="true">${p.name === BOT ? "🤖" : esc(p.name.slice(0, 1))}</span>
      <span class="pfwho-txt">
        <span class="pfname">${esc(p.name)}${best(p.name) != null ? ` <span class="pfbest">최고 ${best(p.name)}</span>` : ""}</span>
        ${p.name !== BOT ? `<input class="prole-in" type="text" list="pf-roles" placeholder="캐릭터·진영 (선택)" value="${esc(p.role || "")}" data-prole="${i}" aria-label="${esc(p.name)} 캐릭터 또는 진영">` : ""}
      </span>
    </span>
    ${m === "coop" ? "<span></span>" : `<span class="pscorebox"><input class="pscore" type="number" inputmode="decimal" placeholder="점수" value="${esc(p.score)}" data-pscore="${i}" aria-label="${esc(p.name)} 점수"></span>`}
    ${p.name === "나" ? "<span></span>" : `<button type="button" class="pfx" data-prem="${i}" aria-label="${esc(p.name)} 빼기">×</button>`}
  </div>`).join("");

  const have = new Set(pform.players.map(p => p.name));
  document.getElementById("pf-addwrap").hidden = m === "solo";
  document.getElementById("pf-botadd").hidden = m !== "solo" || hasBot();
  document.getElementById("pf-recent").innerHTML = recentPlayers()
    .filter(n => !have.has(n))
    .map(n => `<button type="button" class="chip fchip" data-padd="${esc(n)}">+ ${esc(n)}</button>`)
    .join("");
  renderOwner();
}

function renderStars() {
  document.getElementById("pf-stars").innerHTML = [1, 2, 3, 4, 5]
    .map(n => `<button type="button" class="star${n <= pform.rating ? " on" : n - 0.5 === pform.rating ? " half" : ""}" data-star="${n}" aria-label="별점 ${n}점" aria-pressed="${n === pform.rating}">★</button>`)
    .join("") + `<span class="starval">${pform.rating ? `${pform.rating}점` : "별 왼쪽을 누르면 0.5점"}</span>`;
}

function renderResult() {
  autoSolo();
  const opts = pform.mode === "coop" ? ["성공", "실패"] : pform.mode === "solo" ? SOLO_KIND[pform.soloKind] : null;
  document.getElementById("pf-result").innerHTML = opts
    ? `${pform.mode === "solo" ? `<div class="mseg kind" role="group" aria-label="결과 종류"><button type="button" data-pkind="win" aria-pressed="${pform.soloKind === "win"}">승리 / 패배</button><button type="button" data-pkind="pass" aria-pressed="${pform.soloKind === "pass"}">성공 / 실패</button></div>` : ""}<div class="pfcoop">${opts.map((r, k) => `<button type="button" class="${k ? "lose" : "win"}" data-presult="${r}" aria-pressed="${pform.result === r}">${r}</button>`).join("")}</div>`
    : "";
}

function renderMode() {
  document.querySelectorAll("[data-pmode]").forEach(b => b.setAttribute("aria-pressed", b.dataset.pmode === pform.mode));
  renderResult();
  renderPlayerRows();
}

// 묶음의 2판째부터: 별점·긴 소감 칸은 '오늘 전체 소감'(대표 판 것)을 고친다
function renderSetBits() {
  if (!pform) return;
  const game = document.getElementById("pf-game").value.trim(), date = document.getElementById("pf-date").value;
  const rep = game && date ? setRepFor(date, game, pform.editId) : null;
  const rs = rep ? roundsOf(date, game).filter(q => q.id !== pform.editId) : [];
  const self = pform.editId && APP.plays.find(q => q.id === pform.editId);
  const n = rs.length + 1, no = self ? rs.filter(q => (q.created ?? "") < (self.created ?? "")).length + 1 : n;
  // 묶음의 첫 판을 고칠 때도 같은 안내 (그 판의 별점·긴 소감이 곧 전체 소감)
  const all = game && date ? roundsOf(date, game) : [];
  const lead = !rep && self && all.length > 1 && all[0].id === self.id;
  const inSet = rep || lead;
  const lab = document.getElementById("pf-setlab");
  lab.hidden = !inSet;
  lab.textContent = inSet ? `오늘 전체 소감 · ${lead ? all.length : n}판 묶음 (아무 판에서 고쳐도 같아요)` : "";
  document.getElementById("pf-oneline").placeholder = inSet ? "이번 판 한 줄 소감" : "한 줄 소감 (목록과 취향 분석에 반영돼요)";
  document.getElementById("pf-review").placeholder = inSet ? "오늘 이 게임 전체 소감" : "기억하고 싶은 장면, 전략, 에러플 메모, 아쉬운 점";
  document.getElementById("pform-title").textContent = inSet ? `${lead ? 1 : no}판째${self ? " 수정" : ""}` : self ? "플레이 수정" : "새로운 플레이";
  if ((rep?.id ?? null) === pform.repId) return;
  pform.repId = rep?.id ?? null;
  const rv = document.getElementById("pf-review");
  // 직접 고친 내용은 건드리지 않는다
  if (rv.value !== pform.setPre.review || pform.rating !== pform.setPre.rating) return;
  const o = pform.own;
  const next = rep ? { review: [rep.review, o.review].filter(Boolean).join("\n\n"), rating: rep.rating || o.rating || 0 } : { ...o };
  rv.value = next.review;
  pform.rating = next.rating;
  pform.setPre = next;
  renderStars();
}

function renderGameBits() {
  const name = document.getElementById("pf-game").value.trim();
  renderSetBits();
  const rg = document.getElementById("pf-recentgames");
  rg.hidden = !!name;
  rg.innerHTML = recentGames()
    .map(n => `<button type="button" class="gtile" data-pgame="${esc(n)}" aria-pressed="${n === name}">${imgTag(gameImage(n), "") || `<span class="noimg">${esc(n.slice(0, 1))}</span>`}<span>${esc(n)}</span></button>`)
    .join("");

  const exps = ownedExpansions(name);
  pform.exps = pform.exps.filter(x => exps.includes(x));
  document.getElementById("pf-expsec").hidden = !exps.length;
  document.getElementById("pf-gthumb").innerHTML = imgTag(gameImage(name), "") || `<span class="noimg">${esc(name.slice(0, 1) || "?")}</span>`;
  renderOwner();

  const ps = APP.plays.filter(p => nz(p.game) === nz(name) && p.id !== pform.editId);
  const all = ps.flatMap(p => (p.players || []).map(x => x.score)).filter(v => typeof v === "number");
  const winSc = ps.flatMap(p => {
    const w = winners(p);
    return (p.players || []).filter(x => w.has(x.name)).map(x => x.score);
  });
  document.getElementById("pf-gstats").innerHTML = name
    ? [
        ["플레이", `${ps.length}회`],
        ["역대 최고 점수", all.length ? Math.max(...all) : "없음"],
        ["평균 점수", all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length * 10) / 10 : "없음"],
        ["최저 승리 점수", winSc.length ? Math.min(...winSc) : "없음"]
      ].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join("")
    : "";

  document.getElementById("pf-exps").innerHTML = exps
    .map(x => `<button type="button" class="chip fchip" data-pexp="${esc(x)}" aria-pressed="${pform.exps.includes(x)}">${esc(x)}</button>`)
    .join("");

  hydratePhotos(rg);
  hydratePhotos(document.getElementById("pf-gthumb"));
  renderPlayerRows();
}

const applyLayout = () => {
  pform.photos.forEach((ph, i) => {
    [ph.w, ph.h] = LAYOUTS[pform.layout].size(i, pform.photos.length);
  });
};

// ---- Photo Collage, FLIP Reorder, Cropper, Rotate & Lightbox ----
let pkSeq = 0;
const pk = ph => ph._k ??= ++pkSeq;
let pdrag = null, ppress = null, psel = null;
const cellsOf = () => [...document.querySelectorAll("#pf-collage [data-k]")];
const rects = () => new Map(cellsOf().map(c => [c.dataset.k, c.getBoundingClientRect()]));

function flip(el, before) {
  el.querySelectorAll("[data-k]").forEach(c => {
    const b = before.get(c.dataset.k);
    if (!b) return;
    const a = c.getBoundingClientRect();
    if (!a.width) return;
    const dx = b.left - a.left, dy = b.top - a.top, sx = b.width / a.width, sy = b.height / a.height;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < .01 && Math.abs(sy - 1) < .01) return;
    c.style.transition = "none";
    c.style.transformOrigin = "0 0";
    c.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
    c.getBoundingClientRect();
    c.style.transition = "transform .24s cubic-bezier(.2,.8,.2,1)";
    c.style.transform = "";
  });
}

function relayoutCells(before) {
  const box = document.querySelector("#pf-collage .collage");
  if (!box) return;
  const byK = new Map(cellsOf().map(c => [c.dataset.k, c]));
  pform.photos.forEach((ph, i) => {
    const c = byK.get(String(pk(ph)));
    if (!c) return;
    const [w, h] = pdrag ? [1, 1] : LAYOUTS[pform.layout].size(i, pform.photos.length);
    if (!pdrag) { ph.w = w; ph.h = h; }
    c.classList.remove("w1", "w2", "w4", "h1", "h2");
    c.classList.add("w" + w, "h" + h);
    c.dataset.pcell = i;
    box.appendChild(c);
  });
  flip(document.getElementById("pf-collage"), before);
}

function renderPhActs() {
  const i = pform ? pform.photos.findIndex(ph => String(pk(ph)) === psel) : -1;
  const box = document.getElementById("pf-phacts");
  cellsOf().forEach(c => c.classList.toggle("selected", c.dataset.k === psel));
  if (!box) return;
  box.hidden = i < 0;
  box.innerHTML = i < 0 ? "" : `${i ? `<button type="button" class="mchip" data-pphcover data-i="${i}">대표로</button>` : `<span class="small">대표 사진</span>`}<button type="button" class="mchip" data-pphcrop data-i="${i}">자르기</button><button type="button" class="mchip" data-pphrot data-i="${i}" aria-label="오른쪽으로 90도 돌리기">회전 ↻</button><button type="button" class="mchip danger" data-pphdel data-i="${i}">빼기</button>`;
}

function renderCollageEditor() {
  document.getElementById("pf-layouts").innerHTML = pform.photos.length > 1
    ? Object.entries(LAYOUTS).map(([k, v]) => `<button type="button" class="chip fchip" data-playout="${k}" aria-pressed="${pform.layout === k}">${v.label}</button>`).join("")
    : "";
  const el = document.getElementById("pf-collage");
  const before = new Map([...el.querySelectorAll("[data-k]")].map(c => [c.dataset.k, c.getBoundingClientRect()]));
  el.innerHTML = pform.photos.length
    ? `<div class="collage edit">${pform.photos.map((ph, i) => `<div class="cell w${ph.w} h${ph.h}${pdrag?.k === String(pk(ph)) ? " dragging" : ""}${psel === String(pk(ph)) ? " selected" : ""}" data-pcell="${i}" data-k="${pk(ph)}">
        ${ph.url || ph.view ? `<img src="${esc(ph.url || ph.view)}" alt="" draggable="false" style="${cropStyle(ph.crop)}">` : `<img data-ghimg="${esc(ph.path)}" alt="" draggable="false" style="${cropStyle(ph.crop)}">`}
        ${i === 0 ? `<span class="coverbadge">대표</span>` : ""}
      </div>`).join("")}</div>`
    : "";
  hydratePhotos(el);
  flip(el, before);
  renderPhActs();
  for (const ph of pform.photos) {
    if (!ph.url && !ph.view && ph.path) photoURL(ph.path).then(u => { if (u) ph.view = u; });
  }
}

export function openPlayForm(id, presetGame) {
  const p = id ? APP.plays.find(x => x.id === id) : null;
  const liveHasElapsed = !p && tElapsed() > 0;
  psel = null;
  pform = {
    editId: p?.id ?? null,
    players: p ? (p.players || []).map(x => ({ name: x.name, score: x.score ?? "", rank: x.rank ?? null, role: x.role ?? "" })) : [{ name: "나", score: "", role: "" }],
    rating: p?.rating ?? 0,
    mode: p ? modeOf(p) : "solo",
    soloKind: soloKindOf(p?.game ?? presetGame ?? "", p?.result),
    result: p?.result ?? null,
    exps: [...(p?.expansions || [])],
    layout: p?.layout ?? "hero",
    photos: p ? photosOf(p).map(x => ({ ...x })) : [],
    removed: [],
    usingLiveTimer: liveHasElapsed,
    own: { review: p?.review ?? "", rating: p?.rating ?? 0 },
    repId: null
  };
  pform.setPre = pform.own;

  document.getElementById("playform").reset();
  document.getElementById("pform-title").textContent = p ? "플레이 수정" : "새로운 플레이";
  document.getElementById("pf-again").hidden = !!p;
  document.getElementById("pf-date").value = p?.date ?? TODAY;
  document.getElementById("pf-game").value = p?.game ?? presetGame ?? "";
  // Strictly set input value without polluting persistent live timer!
  document.getElementById("pf-tmin").value = p
    ? (p.minutes ?? "")
    : liveHasElapsed ? (Math.floor(tElapsed() / 60000) || "") : "";
  document.getElementById("pf-scenario").value = p?.scenario ?? "";
  document.getElementById("pf-oneline").value = p?.oneline ?? "";
  document.getElementById("pf-review").value = p?.review ?? "";
  document.getElementById("pf-place").value = p?.place ?? "";
  document.getElementById("pf-owner").value = p?.owner ?? "";
  document.getElementById("pf-games").innerHTML = gameNames().map(n => `<option value="${esc(n)}"></option>`).join("");

  renderPlaces();
  renderQuickDays();
  if (!p && pform.mode === "solo" && automaMap()[presetGame ?? ""]) {
    pform.players.push({ name: BOT, score: "", role: "" });
  }
  renderMode();
  renderStars();
  renderGameBits();
  renderCollageEditor();
  renderTimer();

  document.getElementById("pform").hidden = false;
  pushOverlay("pform", () => {
    for (const ph of pform?.photos || []) if (ph.url) URL.revokeObjectURL(ph.url);
    document.getElementById("pform").hidden = true;
  });
  if (!p && !presetGame) document.getElementById("pf-game").focus();
}

export function closePlayForm() {
  for (const ph of pform?.photos || []) if (ph.url) URL.revokeObjectURL(ph.url);
  document.getElementById("pform").hidden = true;
  removeOverlay("pform");
}

// ---- Photo Rotate & Compress ----
async function rotatePhoto(ph, btn) {
  if (!ph || btn.disabled) return;
  btn.disabled = true;
  try {
    const src = ph.url || ph.view || await photoURL(ph.path);
    if (!src) throw new Error("사진을 불러오지 못했어요.");
    const img = new Image();
    img.src = src;
    await img.decode();
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const w = Math.round(img.width * k), h = Math.round(img.height * k);
    const c = document.createElement("canvas");
    c.width = h;
    c.height = w;
    const x = c.getContext("2d");
    x.translate(h, 0);
    x.rotate(Math.PI / 2);
    x.drawImage(img, 0, 0, w, h);
    const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.9));
    if (ph.path) {
      pform.removed.push(ph.path);
      delete ph.path;
      delete ph.view;
    }
    if (ph.url) URL.revokeObjectURL(ph.url);
    ph.file = blob;
    ph.url = URL.createObjectURL(blob);
    delete ph.crop;
    renderCollageEditor();
  } catch (err) {
    say(err.message);
    btn.disabled = false;
  }
}

function shrinkPhoto(file) {
  return new Promise((ok, fail) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      ok(c.toDataURL("image/jpeg", 0.82).split(",")[1]);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      fail(new Error("사진을 읽지 못했어요. 다른 사진으로 시도해 주세요."));
    };
    img.src = url;
  });
}

// ---- Progress Overlay & Atomic Single-Commit Save / Delete ----
let lastSave = null;
function prog(state, title, frac, sub) {
  const el = document.getElementById("pf-prog");
  el.hidden = state === "off";
  if (state === "off") return;
  const icon = document.getElementById("pfp-icon");
  icon.className = "pfp-icon " + (state === "busy" ? "spin" : state);
  icon.textContent = state === "done" ? "✓" : state === "fail" ? "!" : "";
  document.getElementById("pfp-t").textContent = title;
  document.getElementById("pfp-bar").style.width = `${Math.round((frac ?? 0) * 100)}%`;
  document.getElementById("pfp-s").textContent = sub ?? "";
  document.getElementById("pfp-acts").hidden = state !== "fail";
  for (const b of document.querySelectorAll("#pf-save, #pf-again")) b.disabled = state === "busy";
}

// 같은 게임 다음 판: 날짜·사람·장소·확장은 그대로, 점수·결과·소감·사진은 비움
function nextRound(e) {
  openPlayForm(null, e.game);
  document.getElementById("pf-date").value = e.date;
  document.getElementById("pf-place").value = e.place ?? "";
  document.getElementById("pf-owner").value = e.owner ?? "";
  Object.assign(pform, {
    mode: e.mode,
    exps: [...(e.expansions || [])],
    players: e.players.map(x => ({ name: x.name, score: "", role: x.role ?? "" }))
  });
  renderPlaces();
  renderQuickDays();
  renderMode();
  renderGameBits();
}

// 맥미니가 AI 질문에 붙이는 성향 글. 기록을 저장할 때마다 같은 커밋으로 새로 쓴다
// shortcut: 게임 정보(메커니즘 등)만 바뀌면 다음 기록 저장 때 반영된다
function tasteFile(playsData) {
  const keep = APP.plays;
  APP.plays = playsData;
  try { return { path: "taste.txt", content: tasteText() + "\n", encoding: "utf-8" }; }
  finally { APP.plays = keep; }
}

async function savePlay(entry, photos, removed, editId, resetLiveTimer, again = false, set = null) {
  lastSave = [entry, photos, removed, editId, resetLiveTimer, again, set];
  const newCount = photos.filter(ph => ph.file).length;
  prog("busy", newCount ? "사진 준비하는 중" : "기록 저장하는 중", 0.08, newCount ? `${newCount}장 압축 중` : "");

  try {
    const commitFiles = [];
    const savedPhotos = [];

    for (const [n, ph] of photos.entries()) {
      if (ph.file) {
        const path = ph.pendingPath || `photos/${entry.id}-${Date.now().toString(36)}${n}.jpg`;
        const b64 = ph.pendingB64 || await shrinkPhoto(ph.file);
        ph.pendingPath = path;
        ph.pendingB64 = b64;
        commitFiles.push({ path, content: b64, encoding: "base64" });
        savedPhotos.push({ path, w: ph.w, h: ph.h, ...(ph.crop ? { crop: ph.crop } : {}) });
      } else {
        savedPhotos.push({ path: ph.path, w: ph.w, h: ph.h, ...(ph.crop ? { crop: ph.crop } : {}) });
      }
    }

    entry.photos = savedPhotos;
    entry.layout = pform?.layout || "hero";
    delete entry.photo;

    prog("busy", "최신 기록 확인 중", 0.25, "");
    const { data: playsData } = await readRepoJson("plays.json", []);
    const idx = editId ? playsData.findIndex(x => x.id === editId) : -1;
    if (idx >= 0) playsData[idx] = { ...playsData[idx], ...entry };
    else playsData.push(entry);
    const setRep = set && playsData.find(x => x.id === set.id);
    if (setRep) Object.assign(setRep, { rating: set.rating, review: set.review });

    commitFiles.push({
      path: "plays.json",
      content: JSON.stringify(playsData, null, 2) + "\n",
      encoding: "utf-8"
    }, tasteFile(playsData));
    for (const delPath of removed) {
      commitFiles.push({ path: delPath, delete: true });
    }

    const msg = `${editId ? "플레이 기록 수정" : "플레이 기록"}: ${entry.game} ${entry.date}`;
    await commitAtomic(commitFiles, msg, (done, total) => {
      prog("busy", "한 번에 저장하는 중", 0.3 + 0.65 * (done / total), `${done} / ${total} 항목 처리`);
    });

    for (const ph of photos) {
      if (ph.pendingPath) {
        ph.path = ph.pendingPath;
        delete ph.file;
        delete ph.pendingPath;
        delete ph.pendingB64;
      }
    }
    for (const delPath of removed) await evictPhotoCache(delPath);

    APP.plays = playsData;
    persistLocalSnapshot();

    prog("done", editId ? "수정했어요" : "기록했어요", 1, `${entry.game} · ${shortDate(entry.date)}`);
    await new Promise(r => setTimeout(r, 850));
    prog("off");
    closePlayForm();
    pstate.month = entry.date.slice(0, 7);
    pstate.day = entry.date;
    if (!document.getElementById("plays").hidden) renderPlays();
    else APP.hooks.route();

    if (resetLiveTimer) {
      tSet({ start: null, acc: 0 });
      renderTimer();
    }
    if (again) nextRound(entry);
    say(again ? "저장했어요. 다음 판 점수만 넣어 주세요." : editId ? "플레이 기록을 수정했어요." : "플레이 기록을 저장했어요.");
    // 정리함에 없는 게임이면 맥미니에 기본 정보를 조용히 부탁한다 (한 번 실패한 이름은 다시 안 보냄)
    if (!findGameByNameOrId(entry.game, entry.game_id) && !APP.reqs.some(r => (r.type === "played" || r.type === "add") && nz(r.name) === nz(entry.game))) requestPlayed(entry.game);
  } catch (err) {
    prog("fail", "저장하지 못했어요", 0.4, err.message);
  }
}

async function deletePlay(id) {
  say("삭제하는 중…");
  try {
    const p = APP.plays.find(x => x.id === id);
    const { data: playsData } = await readRepoJson("plays.json", []);
    const i = playsData.findIndex(x => x.id === id);
    if (i >= 0) {
      const [gone] = playsData.splice(i, 1);
      // 묶음의 대표 판을 지우면 전체 소감·별점은 다음 판으로 넘긴다
      const next = playsData.filter(x => x.date === gone.date && nz(x.game) === nz(gone.game)).sort((a, b) => stamp(a).localeCompare(stamp(b)))[0];
      if (next && stamp(gone) < stamp(next) && (gone.review || gone.rating)) {
        next.rating = next.rating || gone.rating || null;
        next.review = [gone.review, next.review].filter(Boolean).join("\n\n") || null;
      }
    }

    const files = [
      { path: "plays.json", content: JSON.stringify(playsData, null, 2) + "\n", encoding: "utf-8" },
      tasteFile(playsData),
      ...(p ? photosOf(p).map(ph => ({ path: ph.path, delete: true })) : [])
    ];
    await commitAtomic(files, `플레이 기록 삭제: ${p?.game ?? id}`);
    for (const ph of p ? photosOf(p) : []) await evictPhotoCache(ph.path);

    APP.plays = playsData;
    persistLocalSnapshot();
    pstate.del = null;
    pstate.swiped = null;
    renderPlaysBody();
    say("삭제했어요.");
  } catch (err) {
    say(err.message);
  }
}

// ==========================================================================
// Event Listeners (Swipe, Cropper, Lightbox, Collage Drag & Form Submission)
// ==========================================================================

export function initPlaysEvents() {
  // Swipe left on play card summary to reveal Edit/Delete
  let sw = null;
  const setSwiped = id => {
    pstate.swiped = id;
    if (!id) pstate.del = null;
    document.querySelectorAll("[data-swipe]").forEach(c => {
      const on = c.dataset.swipe === id;
      c.classList.toggle("swiped", on);
      const bar = c.querySelector(".pswipe");
      if (bar) bar.inert = !on;
    });
  };

  document.addEventListener("pointerdown", e => {
    const card = e.target.closest("[data-swipe]");
    if (pstate.swiped && (!card || card.dataset.swipe !== pstate.swiped)) setSwiped(null);
    if (!card || !e.target.closest("summary") || e.button > 0) return;
    sw = { card, x: e.clientX, y: e.clientY, base: card.classList.contains("swiped") ? -148 : 0, on: false };
  });

  document.addEventListener("pointermove", e => {
    if (!sw) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; }
      if (Math.abs(dx) < 10) return;
      sw.on = true;
      sw.card.classList.add("dragging");
    }
    sw.dx = Math.max(-170, Math.min(0, sw.base + dx));
    sw.card.querySelector("details").style.transform = `translateX(${sw.dx}px)`;
  });

  const swEnd = () => {
    if (!sw) return;
    const { card, on, dx } = sw;
    sw = null;
    if (!on) return;
    card.classList.remove("dragging");
    card.querySelector("details").style.transform = "";
    setSwiped(dx < -60 ? card.dataset.swipe : null);
    card.dataset.justswiped = "1";
    setTimeout(() => delete card.dataset.justswiped, 0);
  };
  document.addEventListener("pointerup", swEnd);
  document.addEventListener("pointercancel", swEnd);

  document.addEventListener("click", e => {
    const card = e.target.closest("[data-swipe]");
    if (!card || !e.target.closest("summary")) return;
    if (card.dataset.justswiped || card.classList.contains("swiped")) {
      e.preventDefault();
      e.stopPropagation();
      setSwiped(null);
    }
  }, true);

  document.addEventListener("toggle", e => {
    const id = e.target.dataset?.pid;
    if (id == null) return;
    e.target.open ? pstate.open.add(id) : pstate.open.delete(id);
    if (e.target.open) hydratePhotos(e.target);
  }, true);

  // Cropper Modal
  let cropping = null;
  let cropDrag = null;
  const applyCrop = () => {
    if (cropping) document.getElementById("crop-img").style.cssText = cropStyle(cropping.c);
  };
  const closeCropModal = () => {
    cropping = null;
    document.getElementById("pf-crop").hidden = true;
    removeOverlay("pf-crop");
  };
  function openCrop(i) {
    const ph = pform.photos[i], cell = document.querySelector(`#pf-collage [data-pcell="${i}"]`);
    const r = cell?.getBoundingClientRect(), ratio = r && r.height ? r.width / r.height : 1;
    cropping = { i, c: { ...(ph.crop ?? { x: 50, y: 50, z: 1 }) } };
    const frame = document.getElementById("crop-frame"), img = document.getElementById("crop-img");
    frame.style.aspectRatio = String(ratio);
    img.removeAttribute("src");
    delete img.dataset.ghimg;
    if (ph.url) img.src = ph.url;
    else { img.dataset.ghimg = ph.path; hydratePhotos(frame); }
    document.getElementById("crop-z").value = cropping.c.z;
    applyCrop();
    document.getElementById("pf-crop").hidden = false;
    pushOverlay("pf-crop", () => {
      cropping = null;
      document.getElementById("pf-crop").hidden = true;
    });
  }

  document.addEventListener("pointerdown", e => {
    if (!cropping || !e.target.closest("#crop-frame")) return;
    e.preventDefault();
    cropDrag = { x: e.clientX, y: e.clientY, c: { ...cropping.c } };
    e.target.setPointerCapture?.(e.pointerId);
  });
  document.addEventListener("pointermove", e => {
    if (!cropDrag || !cropping) return;
    const f = document.getElementById("crop-frame").getBoundingClientRect(), k = 100 / cropping.c.z;
    cropping.c.x = Math.min(100, Math.max(0, cropDrag.c.x - (e.clientX - cropDrag.x) / f.width * k));
    cropping.c.y = Math.min(100, Math.max(0, cropDrag.c.y - (e.clientY - cropDrag.y) / f.height * k));
    applyCrop();
  });
  document.addEventListener("pointerup", () => { cropDrag = null; });
  document.addEventListener("input", e => {
    if (e.target.id === "crop-z" && cropping) {
      cropping.c.z = Number(e.target.value);
      applyCrop();
    }
  });
  document.addEventListener("click", e => {
    if (!cropping) return;
    if (e.target.closest("[data-cropcancel]")) return closeCropModal();
    if (e.target.closest("[data-cropreset]")) {
      cropping.c = { x: 50, y: 50, z: 1 };
      document.getElementById("crop-z").value = 1;
      return applyCrop();
    }
    if (e.target.closest("[data-cropok]")) {
      const c = cropping.c;
      pform.photos[cropping.i].crop = c.z === 1 && c.x === 50 && c.y === 50 ? undefined : c;
      closeCropModal();
      return renderCollageEditor();
    }
  });

  // Lightbox Modal
  let lb = null;
  let lbSwipe = null;
  async function showLb() {
    if (!lb) return;
    const ph = lb.list[lb.i], img = document.getElementById("lb-img");
    img.removeAttribute("src");
    img.src = await photoURL(ph.path) ?? "";
    document.getElementById("lb-count").textContent = lb.list.length > 1 ? `${lb.i + 1} / ${lb.list.length}` : "";
    document.querySelectorAll("[data-lbstep]").forEach(b => { b.hidden = lb.list.length < 2; });
  }
  const lbStep = d => {
    if (!lb) return;
    lb.i = (lb.i + d + lb.list.length) % lb.list.length;
    showLb();
  };
  const lbClose = () => {
    lb = null;
    document.getElementById("lightbox").hidden = true;
    removeOverlay("lightbox");
  };

  document.addEventListener("click", e => {
    const c = e.target.closest("[data-lbp] [data-lbi]");
    if (c) {
      const p = APP.plays.find(x => x.id === c.closest("[data-lbp]").dataset.lbp);
      if (!p) return;
      lb = { list: photosOf(p), i: Number(c.dataset.lbi) };
      document.getElementById("lightbox").hidden = false;
      pushOverlay("lightbox", () => {
        lb = null;
        document.getElementById("lightbox").hidden = true;
      });
      return showLb();
    }
    if (!lb) return;
    const st = e.target.closest("[data-lbstep]");
    if (st) return lbStep(Number(st.dataset.lbstep));
    if (e.target.closest("[data-lbclose]") || e.target.id === "lightbox") lbClose();
  });
  document.addEventListener("keydown", e => {
    if (!lb) return;
    if (e.key === "ArrowLeft") lbStep(-1);
    if (e.key === "ArrowRight") lbStep(1);
  });
  document.addEventListener("pointerdown", e => { if (lb && e.target.id === "lb-img") lbSwipe = e.clientX; });
  document.addEventListener("pointerup", e => {
    if (lbSwipe == null) return;
    const dx = e.clientX - lbSwipe;
    lbSwipe = null;
    if (Math.abs(dx) > 50) lbStep(dx < 0 ? 1 : -1);
  });

  // Progress Modal Retry/Close
  document.addEventListener("click", e => {
    if (e.target.closest("[data-pfpclose]")) prog("off");
    if (e.target.closest("[data-pfpretry]") && lastSave) withToken(() => savePlay(...lastSave));
  });

  // Collage Long-Press Drag Reordering
  const restRect = c => {
    const t = c.style.transform;
    c.style.transition = "none";
    c.style.transform = "none";
    const r = c.getBoundingClientRect();
    c.style.transform = t;
    return r;
  };
  function pickUp(cell, x, y) {
    const r = cell.getBoundingClientRect();
    const ghost = cell.cloneNode(true);
    ghost.querySelector(".coverbadge")?.remove();
    ghost.className = "cell dragghost";
    ghost.removeAttribute("data-k");
    Object.assign(ghost.style, { left: 0, top: 0, width: r.width + "px", height: r.height + "px", transform: `translate3d(${r.left}px, ${r.top}px, 0) scale(1.05)` });
    document.body.appendChild(ghost);
    pdrag = { k: cell.dataset.k, ghost, dx: x - r.left, dy: y - r.top, x, y, lock: 0 };
    cell.classList.add("dragging");
    psel = null;
    renderPhActs();
    document.querySelector("#pf-collage .collage")?.classList.add("dragmode");
    relayoutCells(new Map(cellsOf().map(c => [c.dataset.k, c.getBoundingClientRect()])));
    const nr = restRect(cell), fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
    pdrag.dx = fx * nr.width;
    pdrag.dy = fy * nr.height;
    Object.assign(ghost.style, { transition: "width .2s ease, height .2s ease", width: nr.width + "px", height: nr.height + "px" });
    navigator.vibrate?.(12);
  }

  document.addEventListener("pointerdown", e => {
    const cell = e.target.closest("#pf-collage .cell");
    if (!cell || e.button > 0) return;
    ppress = {
      cell, x: e.clientX, y: e.clientY, id: e.pointerId,
      timer: setTimeout(() => {
        if (ppress) {
          pickUp(ppress.cell, ppress.x, ppress.y);
          document.getElementById("pf-collage").setPointerCapture?.(ppress.id);
          ppress = null;
        }
      }, 280)
    };
  });

  let raf = 0;
  document.addEventListener("pointermove", e => {
    if (ppress && Math.hypot(e.clientX - ppress.x, e.clientY - ppress.y) > 8) {
      clearTimeout(ppress.timer);
      ppress = null;
    }
    if (!pdrag) return;
    pdrag.x = e.clientX;
    pdrag.y = e.clientY;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!pdrag) return;
      pdrag.ghost.style.transform = `translate3d(${pdrag.x - pdrag.dx}px, ${pdrag.y - pdrag.dy}px, 0) scale(1.05)`;
      if (performance.now() < pdrag.lock) return;
      const to = document.elementFromPoint(pdrag.x, pdrag.y)?.closest("#pf-collage [data-k]");
      if (!to || to.dataset.k === pdrag.k) return;
      const tr = restRect(to), mx = tr.width * .2, my = tr.height * .2;
      if (pdrag.x < tr.left + mx || pdrag.x > tr.right - mx || pdrag.y < tr.top + my || pdrag.y > tr.bottom - my) return;
      pdrag.lock = performance.now() + 200;
      const before = rects(), from = pform.photos.findIndex(ph => String(pk(ph)) === pdrag.k), ti = Number(to.dataset.pcell);
      const [ph] = pform.photos.splice(from, 1);
      pform.photos.splice(ti, 0, ph);
      relayoutCells(before);
    });
  });

  document.addEventListener("touchmove", e => { if (pdrag) e.preventDefault(); }, { passive: false });
  document.addEventListener("contextmenu", e => { if (e.target.closest("#pf-collage .cell")) e.preventDefault(); });

  const endPress = e => {
    if (ppress) {
      clearTimeout(ppress.timer);
      if (e.type === "pointerup") {
        const k = ppress.cell.dataset.k;
        psel = psel === k ? null : k;
        renderPhActs();
      }
      ppress = null;
    }
    if (!pdrag) return;
    const { ghost, k } = pdrag;
    pdrag = null;
    const before = new Map(cellsOf().map(c => [c.dataset.k, c.getBoundingClientRect()]));
    document.querySelector("#pf-collage .collage")?.classList.remove("dragmode");
    relayoutCells(before);
    const cell = document.querySelector(`#pf-collage [data-k="${k}"]`), r = cell && restRect(cell);
    if (cell) cell.style.opacity = "0";
    if (r) {
      ghost.style.transition = "transform .18s ease, width .18s ease, height .18s ease";
      ghost.style.width = r.width + "px";
      ghost.style.height = r.height + "px";
      ghost.style.transform = `translate3d(${r.left}px, ${r.top}px, 0)`;
    }
    setTimeout(() => {
      ghost.remove();
      if (cell) cell.style.opacity = "";
      cell?.classList.remove("dragging");
      document.querySelectorAll("#pf-collage .coverbadge").forEach(b => b.remove());
      cellsOf()[0]?.insertAdjacentHTML("beforeend", `<span class="coverbadge">대표</span>`);
    }, 190);
  };
  document.addEventListener("pointerup", endPress);
  document.addEventListener("pointercancel", endPress);

  // Global "+ 플레이 기록" trigger
  document.addEventListener("click", e => {
    const pn = e.target.closest("[data-pnew]");
    if (pn) {
      if (APP.drawerOpen) APP.hooks.closeDrawer?.();
      openPlayForm(null, pn.dataset.pnew || undefined);
    }
    const pr = e.target.closest("[data-pround]");
    const last = pr && APP.plays.find(p => p.id === pr.dataset.pround);
    if (last) nextRound(last);
  });

  // #plays View Controls
  const playsEl = document.getElementById("plays");
  playsEl.addEventListener("input", e => {
    if (e.target.id === "p-q") {
      pstate.q = e.target.value;
      pstate.swiped = null;
      renderPlaysBody();
    }
  });
  playsEl.addEventListener("change", e => {
    if (e.target.matches("[data-psort]")) {
      pstate.sort = e.target.value;
      store.set("p-sort", pstate.sort);
      pstate.swiped = null;
      renderPlaysBody();
    }
  });
  playsEl.addEventListener("click", e => {
    const ed = e.target.closest("[data-pedit]");
    if (ed) { setSwiped(null); return openPlayForm(ed.dataset.pedit); }
    const v = e.target.closest("[data-pview]");
    if (v) { pstate.view = v.dataset.pview; store.set("p-view", pstate.view); return renderPlays(); }
    const sc = e.target.closest("[data-pscope]");
    if (sc) { pstate.scope = sc.dataset.pscope; store.set("p-scope", pstate.scope); pstate.day = null; return renderPlays(); }
    const ma = e.target.closest("[data-meetadd]");
    if (ma) return withToken(() => requestAdd(ma.dataset.meetadd, false));
    const mo = e.target.closest("[data-pmonth]");
    if (mo) {
      const [y, m] = pstate.month.split("-").map(Number);
      const d = new Date(y, m - 1 + Number(mo.dataset.pmonth), 1);
      pstate.month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      pstate.day = null;
      return renderPlaysBody();
    }
    const ym = e.target.closest("[data-pymode]");
    if (ym) { pstate.yearAll = ym.dataset.pymode === "all"; return renderPlaysBody(); }
    const yr = e.target.closest("[data-pyear]");
    if (yr) { pstate.year += Number(yr.dataset.pyear); return renderPlaysBody(); }
    const go = e.target.closest("[data-pgo]");
    if (go) {
      const id = go.dataset.pgo;
      pstate.view = "list";
      store.set("p-view", "list");
      pstate.q = "";
      pstate.open.add(id);
      renderPlays();
      document.querySelector(`[data-pid="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    const dy = e.target.closest("[data-pday]");
    if (dy) { pstate.day = pstate.day === dy.dataset.pday ? null : dy.dataset.pday; return renderPlaysBody(); }
    const dl = e.target.closest("[data-pdel]");
    if (dl) {
      const id = dl.dataset.pdel;
      if (pstate.del !== id) { pstate.del = id; return renderPlaysBody(); }
      return withToken(() => deletePlay(id));
    }
  });

  // #pform Form Controls
  const pformEl = document.getElementById("pform");
  const addPhotoFiles = files => {
    for (const f of files) {
      if (f.type.startsWith("image/")) pform.photos.push({ file: f, url: URL.createObjectURL(f), w: 1, h: 1 });
    }
    applyLayout();
    renderCollageEditor();
  };

  pformEl.addEventListener("click", e => {
    if (e.target.closest("[data-pclose]")) return closePlayForm();
    const a = e.target.closest("[data-padd]");
    if (a) {
      pform.players.push({ name: a.dataset.padd, score: "", role: "" });
      if (pform.mode === "solo") pform.mode = "compete";
      return renderMode();
    }
    if (e.target.closest("[data-paddp]")) {
      const inp = document.getElementById("pf-newname");
      const n = inp.value.trim();
      if (n) {
        remember("p-people", n);
        if (!pform.players.some(p => p.name === n)) pform.players.push({ name: n, score: "", role: "" });
      }
      inp.value = "";
      if (pform.mode === "solo" && pform.players.some(p => p.name !== "나" && p.name !== BOT)) pform.mode = "compete";
      return renderMode();
    }
    const rm = e.target.closest("[data-prem]");
    if (rm) { pform.players.splice(Number(rm.dataset.prem), 1); return renderPlayerRows(); }
    const st = e.target.closest("[data-star]");
    if (st) {
      // 별의 왼쪽 절반을 누르면 0.5점 (키보드로 누르면 clientX가 0이라 정수)
      const n = Number(st.dataset.star), box = st.getBoundingClientRect();
      const v = e.clientX && e.clientX < box.left + box.width / 2 ? n - 0.5 : n;
      pform.rating = pform.rating === v ? 0 : v;
      return renderStars();
    }
    const gm = e.target.closest("[data-pgame]");
    if (gm) { document.getElementById("pf-game").value = gm.dataset.pgame; return renderGameBits(); }
    const dy = e.target.closest("[data-pfday]");
    if (dy) {
      const t = new Date(TODAY + "T00:00:00");
      t.setDate(t.getDate() + Number(dy.dataset.pfday));
      document.getElementById("pf-date").value = t.toLocaleDateString("sv-SE");
      return renderQuickDays();
    }
    const pm = e.target.closest("[data-pfmin]");
    if (pm) {
      const el = document.getElementById("pf-tmin");
      const next = Math.max(0, (Number(el.value) || 0) + Number(pm.dataset.pfmin));
      el.value = next || "";
      if (pform.usingLiveTimer) {
        const t = tGet();
        tSet(t.start ? { start: Date.now(), acc: next * 60000 } : { start: null, acc: next * 60000 });
        renderTimer();
      }
      return;
    }
    const ow = e.target.closest("[data-powner]");
    if (ow) {
      const el = document.getElementById("pf-owner");
      el.value = el.value === ow.dataset.powner ? "" : ow.dataset.powner;
      return renderOwner();
    }
    const pl = e.target.closest("[data-pplace]");
    if (pl) {
      const el = document.getElementById("pf-place");
      el.value = el.value === pl.dataset.pplace ? "" : pl.dataset.pplace;
      return renderPlaces();
    }
    const md = e.target.closest("[data-pmode]");
    if (md) {
      pform.mode = md.dataset.pmode;
      pform.result = null;
      if (pform.mode === "solo") {
        pform.players = [
          pform.players.find(p => p.name === "나") ?? { name: "나", score: "", role: "" },
          ...pform.players.filter(p => p.name === BOT)
        ];
      }
      return renderMode();
    }
    if (e.target.closest("[data-pbot]")) {
      pform.players.push({ name: BOT, score: "", role: "" });
      pform.soloKind = "win";
      return renderMode();
    }
    const kd = e.target.closest("[data-pkind]");
    if (kd) { pform.soloKind = kd.dataset.pkind; pform.result = null; return renderMode(); }
    const rk = e.target.closest("[data-prank]");
    if (rk) {
      const p = pform.players[Number(rk.dataset.prank)];
      p.rank = (p.rank ?? 0) >= pform.players.length ? null : (p.rank ?? 0) + 1;
      return renderPlayerRows();
    }
    const tm = e.target.closest("[data-ptimer]");
    if (tm) {
      const t = tGet();
      if (tm.dataset.ptimer === "reset") {
        tSet({ start: null, acc: 0 });
        pform.usingLiveTimer = false;
        document.getElementById("pf-tmin").value = "";
      } else {
        pform.usingLiveTimer = true;
        const baseAcc = t.start || t.acc ? tElapsed(t) : (Math.max(0, Number(document.getElementById("pf-tmin").value) || 0) * 60000);
        tSet(t.start ? { start: null, acc: tElapsed(t) } : { start: Date.now(), acc: baseAcc });
      }
      return renderTimer();
    }
    const rs = e.target.closest("[data-presult]");
    if (rs) { pform.result = pform.result === rs.dataset.presult ? null : rs.dataset.presult; return renderMode(); }
    const ex = e.target.closest("[data-pexp]");
    if (ex) {
      const n = ex.dataset.pexp;
      pform.exps = pform.exps.includes(n) ? pform.exps.filter(x => x !== n) : [...pform.exps, n];
      return renderGameBits();
    }
    const ly = e.target.closest("[data-playout]");
    if (ly) { pform.layout = ly.dataset.playout; applyLayout(); return renderCollageEditor(); }
    const cv = e.target.closest("[data-pphcover]");
    if (cv) {
      const before = rects();
      const [ph] = pform.photos.splice(Number(cv.dataset.i), 1);
      pform.photos.unshift(ph);
      relayoutCells(before);
      document.querySelectorAll("#pf-collage .coverbadge").forEach(b => b.remove());
      cellsOf()[0]?.insertAdjacentHTML("beforeend", `<span class="coverbadge">대표</span>`);
      return renderPhActs();
    }
    const cr = e.target.closest("[data-pphcrop]");
    if (cr) return openCrop(Number(cr.dataset.i));
    const ro = e.target.closest("[data-pphrot]");
    if (ro) return rotatePhoto(pform.photos[Number(ro.dataset.i)], ro);
    const dp = e.target.closest("[data-pphdel]");
    if (dp) {
      psel = null;
      const [ph] = pform.photos.splice(Number(dp.dataset.i), 1);
      if (ph.path) pform.removed.push(ph.path);
      if (ph.url) URL.revokeObjectURL(ph.url);
      applyLayout();
      return renderCollageEditor();
    }
  });

  pformEl.addEventListener("change", e => {
    if (e.target.dataset.pscore != null) {
      pform.players[Number(e.target.dataset.pscore)].score = e.target.value;
      if (pform.mode === "compete") renderPlayerRows();
      if (pform.mode === "solo") renderResult();
    }
  });

  pformEl.addEventListener("input", e => {
    if (e.target.dataset.pscore != null) {
      pform.players[Number(e.target.dataset.pscore)].score = e.target.value;
      if (pform.mode === "solo") renderResult();
    }
    if (e.target.dataset.prole != null) {
      pform.players[Number(e.target.dataset.prole)].role = e.target.value;
    }
    if (e.target.id === "pf-game") renderGameBits();
    if (e.target.id === "pf-place") renderPlaces();
    if (e.target.id === "pf-owner") renderOwner();
    if (e.target.id === "pf-tmin" && pform.usingLiveTimer) {
      const v = Math.max(0, Number(e.target.value) || 0) * 60000, t = tGet();
      tSet(t.start ? { start: Date.now(), acc: v } : { start: null, acc: v });
      renderTimer();
    }
    if (e.target.id === "pf-date") renderQuickDays();
    if (e.target.id === "pf-photo") {
      addPhotoFiles([...(e.target.files || [])]);
      e.target.value = "";
    }
  });

  // Desktop File Drag & Drop into Photo Section
  const photoSec = () => document.getElementById("pf-collage")?.closest(".pfsec");
  pformEl.addEventListener("dragover", e => {
    if (!e.target.closest?.(".pfsec") || e.target.closest(".pfsec") !== photoSec()) return;
    e.preventDefault();
    photoSec().classList.add("dragover");
  });
  pformEl.addEventListener("dragleave", e => {
    if (e.target === photoSec()) photoSec().classList.remove("dragover");
  });
  pformEl.addEventListener("drop", e => {
    const sec = photoSec();
    if (e.target.closest?.(".pfsec") !== sec) return;
    e.preventDefault();
    sec.classList.remove("dragover");
    if (e.dataTransfer.files?.length) addPhotoFiles(e.dataTransfer.files);
  });

  document.getElementById("playform").addEventListener("keydown", e => {
    if (e.key !== "Enter" || e.target.tagName === "TEXTAREA" || e.isComposing) return;
    e.preventDefault();
    if (e.target.id === "pf-newname") document.querySelector("[data-paddp]")?.click();
  });

  document.getElementById("playform").addEventListener("submit", e => {
    e.preventDefault();
    if (e.submitter?.id !== "pf-save" && e.submitter?.id !== "pf-again") return;
    const again = e.submitter.id === "pf-again";
    document.querySelectorAll("#pf-players [data-pscore]").forEach(inp => {
      pform.players[Number(inp.dataset.pscore)].score = inp.value;
    });
    document.querySelectorAll("#pf-players [data-prole]").forEach(inp => {
      pform.players[Number(inp.dataset.prole)].role = inp.value.trim();
    });
    autoSolo();

    const game = canonName(document.getElementById("pf-game").value.trim());
    const date = document.getElementById("pf-date").value;
    if (!game || !date) return say("날짜와 게임을 입력해 주세요.");
    const ownerVal = isMeetName(game) ? document.getElementById("pf-owner").value.trim() || null : null;
    remember("p-owners", ownerVal);

    const old = pform.editId ? APP.plays.find(x => x.id === pform.editId) : null;
    const matchedGame = findGameByNameOrId(game);
    const rawMin = document.getElementById("pf-tmin").value.trim();
    const minutes = pform.usingLiveTimer && tElapsed() > 0
      ? Math.max(1, Math.round(tElapsed() / 60000))
      : rawMin !== "" ? (Math.max(0, Math.round(Number(rawMin))) || null) : null;

    const ar = pform.mode === "compete" ? autoRanks(pform.players) : null;
    const placeVal = document.getElementById("pf-place").value.trim() || null;
    const scenarioVal = document.getElementById("pf-scenario").value.trim() || null;
    remember("p-places", placeVal);
    pform.players.forEach(p => remember("p-people", p.name));

    const entry = {
      id: old?.id ?? `${date}-${Math.random().toString(36).slice(2, 8)}`,
      date,
      game,
      ...(matchedGame ? { game_id: matchedGame.id } : old?.game_id ? { game_id: old.game_id } : {}),
      mode: pform.mode,
      players: pform.players.map((p, i) => ({
        name: p.name,
        score: pform.mode === "coop" ? null : numScore(p),
        ...(pform.mode === "compete" && (ar?.[i] ?? p.rank) ? { rank: ar?.[i] ?? p.rank } : {}),
        ...(p.role ? { role: p.role } : {})
      })),
      minutes,
      rating: pform.rating || null,
      result: pform.mode === "compete" ? null : pform.result,
      expansions: pform.exps,
      ...(scenarioVal ? { scenario: scenarioVal } : {}),
      oneline: document.getElementById("pf-oneline").value.trim() || null,
      review: document.getElementById("pf-review").value.trim() || null,
      place: placeVal,
      ...(ownerVal || old?.owner ? { owner: ownerVal ?? old.owner } : {}),
      created: old?.created ?? new Date().toISOString(),
      ...(old ? { edited: new Date().toISOString() } : {})
    };

    if (pform.mode === "solo" && game) {
      try {
        const k = JSON.parse(store.get("p-solokind", "{}"));
        k[game] = pform.soloKind;
        store.set("p-solokind", JSON.stringify(k));
        const a = automaMap();
        a[game] = hasBot();
        store.set("p-automa", JSON.stringify(a));
      } catch {}
    }

    const setRep = setRepFor(date, game, pform.editId);
    const set = setRep ? { id: setRep.id, rating: entry.rating, review: entry.review } : null;
    if (set) { entry.rating = null; entry.review = null; }

    const { photos, removed, editId, usingLiveTimer } = pform;
    withToken(() => savePlay(entry, photos, removed, editId, usingLiveTimer, again, set));
  });
}
