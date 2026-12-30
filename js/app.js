// ==========================================================================
// Main Application Bootstrap, Router, Stale-While-Revalidate Sync & Gestures
// ==========================================================================

import {
  APP, esc, say, applyTheme, cycleTheme,
  loadSnapshot, initOverlayListeners, hasActiveOverlays
} from "./state.js";
import {
  getToken, setToken, adoptOldToken, setPendingAction,
  initTokenForm, ghRaw, persistLocalSnapshot, watchReqs, photoURL
} from "./github.js";
import { initAiEvents } from "./ai.js";
import {
  renderInterest, renderInterestBody, renderDrawer,
  openGame, closeDrawer, renderCmpBar, initInterestEvents
} from "./interest.js";
import {
  renderPlays, renderPlaysBody, openPlayForm, initPlaysEvents
} from "./plays.js";
import { renderMoney, initMoneyEvents } from "./money.js";

const VIEWS = {
  "": [["interest"], () => { APP.iscope = "interest"; renderInterest(); }],
  "#owned": [["interest"], () => { APP.iscope = "owned"; renderInterest(); }],
  "#plays": [["plays"], () => renderPlays()],
  "#money": [["money"], () => renderMoney()]
};

export function route() {
  if (!getToken() && !APP.games.length) return showGate();
  const key = VIEWS[location.hash] ? location.hash : "";
  const show = VIEWS[key][0];
  for (const id of ["interest", "plays", "money"]) {
    const el = document.getElementById(id);
    if (el) el.hidden = !show.includes(id);
  }
  document.querySelectorAll(".tabs a").forEach(a => {
    const href = a.getAttribute("href") === "#" ? "" : a.getAttribute("href");
    a.setAttribute("aria-current", href === key ? "page" : "false");
  });

  // Preserve active search input focus if background sync completes while typing
  const activeId = document.activeElement?.id;
  if (activeId === "i-q" && show.includes("interest") && document.getElementById("i-body")) {
    renderInterestBody();
  } else if (activeId === "p-q" && show.includes("plays") && document.getElementById("p-body")) {
    renderPlaysBody();
  } else {
    VIEWS[key][1]();
  }
  if (APP.drawerOpen) renderDrawer();
}

function setSyncBadge(text, busy = false) {
  const el = document.getElementById("sync-badge");
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.classList.remove("busy");
    return;
  }
  el.textContent = text;
  el.classList.toggle("busy", busy);
  el.hidden = false;
}

function showGate(msg) {
  setSyncBadge("");
  const el = document.getElementById("interest");
  el.hidden = false;
  for (const id of ["plays", "money"]) document.getElementById(id).hidden = true;
  el.innerHTML = `<div class="gate"><h2>비공개 정리함</h2><p>${esc(msg || "이 정리함은 비공개예요. GitHub 토큰을 입력하면 열려요.")}</p></div>`;
  setPendingAction(() => loadAll(false));
  document.getElementById("tokenbox").hidden = false;
}

export async function loadAll(isManualRefresh = false) {
  await adoptOldToken();
  if (!getToken()) return showGate();

  let renderedFromCache = false;
  if (!isManualRefresh && !APP.games.length) {
    const snap = await loadSnapshot();
    if (snap?.games?.length) {
      APP.games = snap.games;
      APP.plays = Array.isArray(snap.plays) ? snap.plays : [];
      APP.coll = snap.coll || null;
      APP.reqs = Array.isArray(snap.reqs) ? snap.reqs : [];
      APP.selected = APP.games[0]?.id ?? null;
      renderCmpBar();
      route();
      renderedFromCache = true;
    }
  }

  setSyncBadge("동기화 중…", true);
  try {
    // Fetch all 4 data files concurrently instead of waiting sequentially on games.json
    const [gRes, cRes, pRes, qRes] = await Promise.all(
      ["games.json", "collection.json", "plays.json", "requests.json"].map(f =>
        ghRaw(f).catch(err => ({ ok: false, status: 0, error: err }))
      )
    );

    if (gRes.status === 401 || gRes.status === 403 || gRes.status === 404) {
      setToken(null);
      return showGate("토큰이 맞지 않거나 이 저장소를 읽을 권한이 없어요. 다시 입력해 주세요.");
    }
    if (!gRes.ok) {
      if (renderedFromCache || APP.games.length) {
        setSyncBadge("오프라인 캐시");
        say("네트워크 연결이 불안정해 기기에 저장된 최근 데이터를 보여드려요.");
        return;
      }
      throw new Error(gRes.status || "네트워크 오류");
    }

    const [games, coll, plays, reqs] = await Promise.all([
      gRes.json(),
      cRes.ok ? cRes.json().catch(() => null) : null,
      pRes.ok ? pRes.json().catch(() => []) : [],
      qRes.ok ? qRes.json().catch(() => []) : []
    ]);

    APP.games = Array.isArray(games) ? games : [];
    APP.coll = coll;
    APP.plays = Array.isArray(plays) ? plays : [];
    APP.reqs = Array.isArray(reqs) ? reqs : [];
    if (!APP.selected) APP.selected = APP.games[0]?.id ?? null;

    persistLocalSnapshot();
    watchReqs();
    renderCmpBar();
    route();
    setSyncBadge("");
    if (isManualRefresh) say("최신 데이터로 새로고침했어요.");
  } catch (err) {
    setSyncBadge("");
    if (!renderedFromCache && !APP.games.length) {
      showGate(`데이터를 불러오지 못했어요 (${err.message}). 잠시 뒤 다시 시도해 주세요.`);
    } else {
      say(`동기화에 실패했어요 (${err.message}).`);
    }
  }
}

async function refreshData(hardReload = false) {
  const b = document.getElementById("refresh");
  const ptr = document.getElementById("ptr");
  if (b?.getAttribute("aria-busy") === "true") return;
  if (hardReload) {
    b?.setAttribute("aria-busy", "true");
    ptr.textContent = "앱 화면 새로 받는 중…";
    ptr.classList.add("show");
    // 아이폰 홈 화면 앱은 js 파일을 오래 들고 있어서, 먼저 새로 받아 캐시를 바꾼 뒤 다시 연다
    const own = [...document.querySelectorAll('link[rel="stylesheet"][href^="styles"], script[src^="js/"]')].map(e => e.getAttribute("href") || e.getAttribute("src"));
    const mods = ["state", "github", "interest", "ai", "money", "plays"].map(m => `js/${m}.js`);
    await Promise.all(["./", ...own, ...mods].map(f => fetch(f, { cache: "reload" }).catch(() => null)));
    location.replace(location.pathname + "?v=" + Date.now() + location.hash);
    return;
  }
  b?.setAttribute("aria-busy", "true");
  await loadAll(true);
  b?.removeAttribute("aria-busy");
  ptr?.classList.remove("show");
}

function initHeaderAndPullToRefresh() {
  document.getElementById("theme-btn")?.addEventListener("click", cycleTheme);

  const refBtn = document.getElementById("refresh");
  let holdTimer = null;
  let held = false;
  refBtn?.addEventListener("pointerdown", () => {
    held = false;
    holdTimer = setTimeout(() => {
      held = true;
      refreshData(true);
    }, 650);
  });
  const clearHold = () => clearTimeout(holdTimer);
  refBtn?.addEventListener("pointerup", clearHold);
  refBtn?.addEventListener("pointercancel", clearHold);
  refBtn?.addEventListener("pointerleave", clearHold);
  refBtn?.addEventListener("click", e => {
    if (held) return;
    refreshData(e.shiftKey);
  });

  // Horizontal-safe Pull-to-Refresh
  let pullStart = null;
  window.addEventListener("touchstart", e => {
    if (window.scrollY <= 0 && !hasActiveOverlays() && e.touches.length === 1) {
      pullStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: false };
    } else {
      pullStart = null;
    }
  }, { passive: true });

  window.addEventListener("touchmove", e => {
    if (!pullStart) return;
    const dx = e.touches[0].clientX - pullStart.x;
    const dy = e.touches[0].clientY - pullStart.y;
    if (!pullStart.active) {
      if (Math.abs(dx) > 12 && Math.abs(dx) >= Math.abs(dy)) {
        pullStart = null;
        return;
      }
      if (dy > 18) pullStart.active = true;
    }
    if (!pullStart?.active) return;
    const ptr = document.getElementById("ptr");
    ptr.textContent = dy > 84 ? "놓으면 새로고침" : "아래로 당기면 새로고침";
    ptr.classList.toggle("show", dy > 32);
  }, { passive: true });

  window.addEventListener("touchend", e => {
    if (!pullStart) return;
    const dy = e.changedTouches[0].clientY - pullStart.y;
    const wasActive = pullStart.active;
    pullStart = null;
    if (wasActive && dy > 84) refreshData(false);
    else document.getElementById("ptr")?.classList.remove("show");
  });
}

// ---- Wire Cross-Module Hooks & Start ----
APP.hooks.route = route;
APP.hooks.renderDrawer = renderDrawer;
APP.hooks.renderInterestBody = renderInterestBody;
APP.hooks.renderPlays = renderPlays;
APP.hooks.openGame = openGame;
APP.hooks.openPlayForm = openPlayForm;
APP.hooks.closeDrawer = closeDrawer;

applyTheme();
initOverlayListeners();
initTokenForm();
initAiEvents();
initInterestEvents();
initPlaysEvents();
initMoneyEvents();
initHeaderAndPullToRefresh();

window.addEventListener("hashchange", route);
// 보드라이프 사진이 막히면 맥미니가 받아 둔 사본(box/<id>.jpg)으로, 그것도 없으면 글자 칸으로 바꾼다
const noImg = img => {
  const s = document.createElement("span");
  s.className = `${img.className} noimg`;
  s.textContent = (img.closest("[data-open]")?.querySelector(".cname")?.textContent || "?").slice(0, 1);
  img.replaceWith(s);
};
document.addEventListener("error", e => {
  const img = e.target;
  if (img.tagName !== "IMG" || img.dataset.ghimg !== undefined) return;
  const g = !img.dataset.box && APP.games.find(x => x.image && x.image === img.getAttribute("src"));
  if (!g) return noImg(img);
  img.dataset.box = "1";
  photoURL(`box/${g.id}.jpg`).then(u => u ? (img.src = u) : noImg(img));
}, true);
loadAll(false);
