// ==========================================================================
// Shared State, Formatters, IndexedDB Cache, Theme & History Overlay Stack
// ==========================================================================

export const REPO = "abc58255-hub/boardgames";
export const TODAY = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD (local)
export const BOT = "오토마";

export const DECISIONS = ["미분류", "구매예정", "구매완료", "보류", "보유", "방출", "미구매"];
export const OWNED = ["보유", "구매완료"];
export const DCLASS = {
  "구매예정": "d-buy",
  "구매완료": "d-done",
  "보류": "d-hold",
  "미구매": "d-no",
  "보유": "d-own",
  "방출": "d-sold"
};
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
