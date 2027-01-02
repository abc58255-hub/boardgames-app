// ==========================================================================
// Shared State, Formatters, IndexedDB Cache, Theme & History Overlay Stack
// ==========================================================================

export const REPO = "abc58255-hub/boardgames";
export const TODAY = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD (local)
export const BOT = "오토마";

export const DECISIONS = ["미분류", "구매예정", "구매완료", "보류", "보유", "방출", "미구매", "해본 게임"];
export const OWNED = ["보유", "구매완료"];
export const DCLASS = {
  "구매예정": "d-buy",
  "구매완료": "d-done",
  "보류": "d-hold",
  "미구매": "d-no",
  "보유": "d-own",
  "방출": "d-sold"
};
// 모임에서 해보기만 한 게임: 기본 정보만 있고 관심·보유 목록에는 안 나온다
export const PLAYED = "해본 게임";
export const DOW = "일월화수목금토";

export const APP = {
  games: [],
  plays: [],
  coll: null,
  reqs: [],
  selected: null,
  drawerOpen: false,
  iscope: "interest",
  lens: null,          // null = auto ("own" for owned, "buy" otherwise), or explicit "buy" | "own"
  hooks: {
    route: () => {},
    renderDrawer: () => {},
    renderInterestBody: () => {},
    renderPlays: () => {},
    openGame: () => {},
    openPlayForm: () => {}
  }
};

export const store = {
  get(k, d = null) {
    try { return localStorage.getItem(k) ?? d; } catch { return d; }
  },
  set(k, v) {
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {}
  }
};

export const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
}[c]));

export const won = n => n == null || Number.isNaN(Number(n)) ? "—" : Number(n).toLocaleString("ko-KR") + "원";
export const days = d => Math.round((new Date(d) - new Date(TODAY)) / 864e5);
export const pill = d => `<span class="pill ${DCLASS[d] || "d-none"}">${esc(d || "미정")}</span>`;
export const shortDate = d => {
  if (!d) return "—";
  const t = new Date(d + "T00:00:00");
  if (Number.isNaN(t.getTime())) return d;
  return `${t.getMonth() + 1}월 ${t.getDate()}일 (${DOW[t.getDay()]})`;
};
export const nz = t => String(t ?? "").toLowerCase().replace(/\s+/g, "");

// ---- BG Stats Collection Helpers ----
export const sameGame = (a, c) =>
  c.name === a.name_ko || a.name_ko.startsWith(c.name + " ") || (a.name_en && c.name_en === a.name_en);
export const collOf = g => APP.coll?.games?.find(c => sameGame(g, c)) ?? null;
export const imgOf = g => g?.image ?? collOf(g)?.image ?? null;
export const thumb = (g, cls) => {
  const src = imgOf(g);
  return src && src.startsWith("https://")
    ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy">`
    : `<span class="${cls} noimg">${esc((g?.name_ko || "?").slice(0, 1))}</span>`;
};

// ---- Robust Game <-> Play Matching (ID first, Korean name fallback) ----
export const matchPlay = (p, g) => {
  if (!p || !g) return false;
  if (p.game_id && g.id) return p.game_id === g.id;
  return nz(p.game) === nz(g.name_ko); // 띄어쓰기가 달라도 같은 게임
};

export const playsForGame = g =>
  APP.plays.filter(p => matchPlay(p, g)).sort((a, b) => (a.date + (a.created ?? "")).localeCompare(b.date + (b.created ?? "")));

// Merges modern PLAYS (plays.json) with any legacy g.plays entries not already in PLAYS
export function mergedPlaysForGame(g) {
  const modern = playsForGame(g);
  const legacy = Array.isArray(g?.plays) ? g.plays : [];
  if (!legacy.length) return modern;
  const seenDates = new Set(modern.map(p => `${p.date}|${p.minutes ?? ""}`));
  const extra = legacy
    .filter(lp => !seenDates.has(`${lp.date}|${lp.minutes ?? ""}`))
    .map((lp, idx) => ({
      id: `legacy-${g.id}-${idx}`,
      date: lp.date,
      game: g.name_ko,
      game_id: g.id,
      minutes: lp.minutes ?? null,
      result: lp.result ?? null,
      oneline: lp.memo ?? null,
      players: lp.score != null ? [{ name: "나", score: lp.score }] : [],
      _legacy: true
    }));
  return [...modern, ...extra].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
}

export const modeOf = p =>
  p.mode ?? (p.result ? "coop" : (p.players || []).length <= 1 ? "solo" : "compete");

export function winners(p) {
  const ps = p.players || [];
  if (ps.some(x => x.rank)) return new Set(ps.filter(x => x.rank === 1).map(x => x.name));
  const sc = ps.filter(x => typeof x.score === "number");
  if (sc.length < 2) return new Set();
  const m = Math.max(...sc.map(x => x.score));
  return new Set(sc.filter(x => x.score === m).map(x => x.name));
}

// ---- Player Count & Playtime Parsers (for Curation Filter) ----
export function parsePlayerRange(str) {
  if (!str) return null;
  const nums = String(str).match(/\d+/g)?.map(Number);
  if (!nums?.length) return null;
  return { min: Math.min(...nums), max: Math.max(...nums) };
}

export function supportsPlayers(g, target) {
  if (!target || target === "all") return true;
  const n = Number(target);
  if (n === 1) {
    if (g.solo?.supported === true) return true;
    if (g.solo?.supported === false) return false;
  }
  const r = parsePlayerRange(g.basic?.players);
  if (!r) return n === 1 ? !!g.solo?.supported : false;
  if (target === "4+") return r.max >= 4;
  return n >= r.min && n <= r.max;
}

export function isBestPlayers(g, target) {
  if (!target || target === "all" || !g.basic?.best_players) return false;
  const nums = String(g.basic.best_players).match(/\d+/g)?.map(Number) || [];
  if (!nums.length) return false;
  if (target === "4+") return nums.some(x => x >= 4);
  const n = Number(target);
  if (nums.length === 2 && /\d+\s*[-~–]\s*\d+/.test(g.basic.best_players)) {
    return n >= nums[0] && n <= nums[1];
  }
  return nums.includes(n);
}

export function parseMaxMinutes(g) {
  const n = String(g?.basic?.time_min ?? "").match(/\d+/g);
  return n ? Math.max(...n.map(Number)) : null;
}

// ---- Toast & Inline Status ----
let toastTimer = null;
export function say(msg, openId) {
  const el = document.getElementById("status");
  if (el) el.textContent = msg;
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.hidden = false;
  if (openId) {
    t.insertAdjacentHTML("beforeend", ` <button type="button" class="toastbtn" data-open="${esc(openId)}">보기</button>`);
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, openId ? 20000 : 6500);
}

// ---- Theme Manager (auto -> light -> dark) ----
const THEMES = ["auto", "light", "dark"];
const THEME_ICONS = { auto: "◐", light: "☀", dark: "☾" };
const THEME_LABELS = { auto: "테마: 시스템 자동", light: "테마: 라이트 모드", dark: "테마: 다크 모드" };

export function applyTheme(mode = store.get("bg-theme", "auto")) {
  if (!THEMES.includes(mode)) mode = "auto";
  const root = document.documentElement;
  if (mode === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", mode);
  const btn = document.getElementById("theme-btn");
  if (btn) {
    btn.textContent = THEME_ICONS[mode];
    btn.title = THEME_LABELS[mode];
    btn.setAttribute("aria-label", THEME_LABELS[mode]);
  }
}

export function cycleTheme() {
  const cur = store.get("bg-theme", "auto");
  const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
  store.set("bg-theme", next);
  applyTheme(next);
  say(THEME_LABELS[next]);
}

// ---- IndexedDB Snapshot Cache (Stale-While-Revalidate without 5MB localStorage limit) ----
const DB_NAME = "bg-archive-cache";
const STORE_NAME = "snapshots";

function openCacheDB() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("no-idb"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadSnapshot() {
  try {
    const db = await openCacheDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const r = tx.objectStore(STORE_NAME).get("main");
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  } catch {
    return null;
  }
}

export async function saveSnapshot(payload) {
  try {
    const db = await openCacheDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ ...payload, savedAt: Date.now() }, "main");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

// ---- Modal / Drawer Stack with Hardware Back Button & Escape Support ----
const overlayStack = [];
let pushedDepth = 0;
let ignorePop = 0;
let syncQueued = false;

function scheduleHistorySync() {
  if (syncQueued) return;
  syncQueued = true;
  queueMicrotask(() => {
    syncQueued = false;
    const diff = pushedDepth - overlayStack.length;
    if (diff > 0) {
      ignorePop += diff;
      pushedDepth -= diff;
      history.go(-diff);
    }
    syncBodyScroll();
  });
}

export function syncBodyScroll() {
  document.body.classList.toggle("noscroll", overlayStack.length > 0);
}

export function pushOverlay(key, closeFn) {
  const existing = overlayStack.findIndex(x => x.key === key);
  if (existing >= 0) overlayStack.splice(existing, 1);
  overlayStack.push({ key, closeFn });
  if (pushedDepth < overlayStack.length) {
    history.pushState({ bgOverlay: key }, "");
    pushedDepth++;
  } else {
    history.replaceState({ bgOverlay: key }, "");
  }
  syncBodyScroll();
}

export function removeOverlay(key) {
  const idx = overlayStack.findIndex(x => x.key === key);
  if (idx >= 0) {
    overlayStack.splice(idx, 1);
    scheduleHistorySync();
  } else {
    syncBodyScroll();
  }
}

export function hasActiveOverlays() {
  return overlayStack.length > 0;
}

export function closeTopOverlay() {
  if (!overlayStack.length) return false;
  const top = overlayStack.pop();
  top.closeFn();
  scheduleHistorySync();
  return true;
}

export function initOverlayListeners() {
  window.addEventListener("popstate", () => {
    if (ignorePop > 0) {
      ignorePop--;
      return;
    }
    if (overlayStack.length > 0) {
      pushedDepth = Math.max(0, pushedDepth - 1);
      const top = overlayStack.pop();
      top.closeFn();
      syncBodyScroll();
    }
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && overlayStack.length > 0) {
      e.preventDefault();
      closeTopOverlay();
    }
  });
}

// ---- 별점 (0.5 단위) ----
export const starHtml = r => r ? `${"★".repeat(Math.floor(r))}${r % 1 ? `<span class="hstar">★</span>` : ""}` : "";

// ---- 플레이 기록으로 본 성향: AI 없이, 게임별 평균 별점을 그 게임의 메커니즘·웨이트·시간에 나눠 담아 평균 ----
// 같은 메커니즘을 다르게 적은 이름 (띄어쓰기 제거 후 비교)
const MECH_SAME = { 셋컬렉션: "세트컬렉션", 일꾼배치: "일꾼놓기", 오픈드래프팅: "오픈드래프트", 타일놓기: "타일배치", 행동포인트: "액션포인트", 다양한플레이어능력: "플레이어별특수능력", 가변플레이어능력: "플레이어별특수능력", 가변셋업: "변화하는게임세팅" };
const MECH_SKIP = new Set(["솔로", "솔로게임"]); // 혼자/여럿이는 따로 본다
const avgOf = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : null;
const gameOfPlay = p => APP.games.find(g => g.id === p.game_id) || APP.games.find(g => nz(g.name_ko) === nz(p.game));
const timeBand = t => {
  const ns = String(t ?? "").match(/\d+/g)?.map(Number);
  if (!ns?.length) return null;
  const m = ns.reduce((a, b) => a + b, 0) / ns.length;
  return m <= 45 ? [1, "45분 이하"] : m <= 90 ? [2, "1시간 반 이하"] : m <= 150 ? [3, "2시간 반 이하"] : [4, "그보다 김"];
};
const weightBand = w => w == null ? null : w < 2.5 ? [1, "가벼움 (2.5 미만)"] : w < 3.5 ? [2, "중간 (2.5~3.5)"] : [3, "무거움 (3.5 이상)"];

export function tasteProfile(excludeId) {
  const byGame = new Map();
  for (const p of APP.plays) {
    const g = gameOfPlay(p);
    if (excludeId && g?.id === excludeId) continue;
    const k = g?.id ?? nz(p.game);
    const cur = byGame.get(k) ?? { name: g?.name_ko ?? p.game, g, r: [], n: 0, solo: [], multi: [] };
    cur.n++;
    if (p.rating) {
      cur.r.push(p.rating);
      (modeOf(p) === "solo" ? cur.solo : cur.multi).push(p.rating);
    }
    byGame.set(k, cur);
  }
  const all = [...byGame.values()].map(x => ({ ...x, avg: avgOf(x.r) }));
  const rated = all.filter(x => x.avg != null);
  const bucket = keysOf => {
    const m = new Map();
    for (const x of rated) for (const [k, label] of keysOf(x)) {
      const b = m.get(k) ?? { k, label, r: [], names: [] };
      b.r.push(x.avg);
      b.names.push(x.name);
      m.set(k, b);
    }
    return [...m.values()].map(b => ({ ...b, avg: avgOf(b.r), n: b.r.length }));
  };
  const mechs = bucket(x => [...new Map((x.g?.basic?.mechanics || []).map(m => {
    const k = MECH_SAME[nz(m)] ?? nz(m);
    return [k, m];
  })).entries()].filter(([k]) => !MECH_SKIP.has(k))).filter(b => b.n >= 2).sort((a, b) => b.avg - a.avg || b.n - a.n);
  const byBand = f => bucket(x => { const v = f(x.g?.basic); return v ? [v] : []; }).sort((a, b) => a.k - b.k);
  return {
    games: rated.length,
    avg: avgOf(rated.map(x => x.avg)),
    liked: mechs.filter(b => b.avg >= 4).slice(0, 5),
    disliked: mechs.filter(b => b.avg <= 3).reverse().slice(0, 4),
    weight: byBand(b => weightBand(b?.weight)),
    time: byBand(b => timeBand(b?.time_min)),
    solo: { avg: avgOf(rated.flatMap(x => x.solo)), n: rated.flatMap(x => x.solo).length },
    multi: { avg: avgOf(rated.flatMap(x => x.multi)), n: rated.flatMap(x => x.multi).length },
    loved: rated.filter(x => x.avg >= 4).sort((a, b) => b.avg - a.avg || b.n - a.n).slice(0, 8),
    hated: rated.filter(x => x.avg <= 2.5).sort((a, b) => a.avg - b.avg).slice(0, 6),
    many: all.filter(x => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 5)
  };
}

// AI 질문에 넣는 글 (페이지 붙여 넣기 질문과 맥미니 taste.txt가 같은 글을 쓴다)
export function tasteText(excludeId) {
  const t = tasteProfile(excludeId);
  if (!t.games) return "";
  const st = b => `${b.label} ★${b.avg}(${b.n}개)`;
  const gm = x => `${x.name}(★${x.avg})`;
  return [
    `[플레이 기록으로 본 성향] 내가 별점을 준 게임 ${t.games}개로 계산한 값이다 (평균 ★${t.avg}). 게임 수가 적은 항목은 참고만 한다.`,
    t.liked.length && `잘 맞는 메커니즘: ${t.liked.map(st).join(", ")}`,
    t.disliked.length && `안 맞는 메커니즘: ${t.disliked.map(st).join(", ")}`,
    t.weight.length && `웨이트별: ${t.weight.map(st).join(", ")}`,
    t.time.length && `게임 시간별: ${t.time.map(st).join(", ")}`,
    (t.solo.n || t.multi.n) && `혼자 할 때 ★${t.solo.avg ?? "-"}(${t.solo.n}판), 여럿이 할 때 ★${t.multi.avg ?? "-"}(${t.multi.n}판)`,
    t.loved.length && `높게 준 게임: ${t.loved.map(gm).join(", ")}`,
    t.hated.length && `안 맞았던 게임: ${t.hated.map(gm).join(", ")}`,
    t.many.length && `많이 한 게임: ${t.many.map(x => `${x.name} ${x.n}판`).join(", ")}`
  ].filter(Boolean).join("\n");
}
