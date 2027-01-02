// ==========================================================================
// GitHub Storage Engine: Auth, Cache-Storage Photos, >1MB & Atomic Commits, Requests Queue
// ==========================================================================

import { APP, REPO, TODAY, store, esc, nz, say, saveSnapshot } from "./state.js";

export const getToken = () => {
  try { return localStorage.getItem("bg-token"); } catch { return null; }
};

export const setToken = t => {
  try {
    if (t) localStorage.setItem("bg-token", t);
    else localStorage.removeItem("bg-token");
  } catch {}
};

// Migrate legacy shared 'gh-token' if valid for boardgames repo (without deleting travel-app's token)
export async function adoptOldToken() {
  let old = null;
  try { old = localStorage.getItem("gh-token"); } catch {}
  if (!old || getToken()) return;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}`, {
      headers: { Authorization: `Bearer ${old}`, Accept: "application/vnd.github+json" }
    });
    if (r.ok) setToken(old);
  } catch {}
}

let pendingAction = null;
export function setPendingAction(fn) {
  pendingAction = fn;
}

export function withToken(action) {
  if (getToken()) return action();
  pendingAction = action;
  const box = document.getElementById("tokenbox");
  if (box) {
    box.hidden = false;
    document.getElementById("tok")?.focus();
  }
}

export function initTokenForm() {
  document.addEventListener("submit", e => {
    if (e.target.id !== "tokenform") return;
    e.preventDefault();
    const val = document.getElementById("tok").value.trim();
    if (!val) return;
    setToken(val);
    document.getElementById("tokenbox").hidden = true;
    if (pendingAction) {
      const a = pendingAction;
      pendingAction = null;
      a();
    }
  });
}

export const b64decode = b =>
  new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s+/g, "")), c => c.charCodeAt(0)));

export const b64encode = t => {
  const bytes = new TextEncoder().encode(t);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
};

export const ghHeaders = (accept = "application/vnd.github+json") => ({
  Authorization: `Bearer ${getToken()}`,
  Accept: accept
});

export const ghRaw = path =>
  fetch(`https://api.github.com/repos/${REPO}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, {
    headers: ghHeaders("application/vnd.github.raw+json"),
    cache: "no-store"
  });

export async function ghCheck(r, what) {
  if (r.status === 401) {
    setToken(null);
    throw new Error("토큰이 맞지 않아요. 다시 시도해 토큰을 새로 입력해 주세요.");
  }
  if (r.status === 403) {
    setToken(null);
    throw new Error("이 토큰에는 저장소 쓰기 권한이 없어요. 권한을 확인해 주세요.");
  }
  if (r.status === 409 || r.status === 422) {
    throw new Error("다른 기기에서 먼저 수정됐어요. 새로고침한 뒤 다시 시도해 주세요.");
  }
  if (!r.ok) throw new Error(`${what}에 실패했어요 (${r.status}).`);
  return r;
}

// ---- Git Data API Atomic Multi-File & Large-File (>1MB) Commit ----
let cachedBranch = null;
async function getDefaultBranch() {
  if (cachedBranch) return cachedBranch;
  const r = await fetch(`https://api.github.com/repos/${REPO}`, { headers: ghHeaders() });
  if (r.ok) {
    const info = await r.json();
    cachedBranch = info.default_branch || "main";
  }
  return cachedBranch || "main";
}

/**
 * Atomically commits one or more file writes/deletes in a SINGLE Git commit.
 * files: Array<{ path: string, content?: string, encoding?: "utf-8"|"base64", delete?: boolean }>
 */
export async function commitAtomic(files, message, onStep) {
  const branch = await getDefaultBranch();
  const base = `https://api.github.com/repos/${REPO}/git`;

  const refRes = await ghCheck(await fetch(`${base}/ref/heads/${encodeURIComponent(branch)}`, {
    headers: ghHeaders(),
    cache: "no-store"
  }), "브랜치 확인");
  const refData = await refRes.json();
  const headSha = refData.object.sha;

  const commitRes = await ghCheck(await fetch(`${base}/commits/${headSha}`, {
    headers: ghHeaders(),
    cache: "no-store"
  }), "최신 커밋 확인");
  const commitData = await commitRes.json();
  const baseTreeSha = commitData.tree.sha;

  const treeEntries = [];
  let idx = 0;
  for (const f of files) {
    if (f.delete) {
      // Verify file exists before sending sha:null to avoid 422 on already-deleted paths
      const check = await fetch(`https://api.github.com/repos/${REPO}/contents/${f.path.split("/").map(encodeURIComponent).join("/")}`, {
        headers: ghHeaders(),
        cache: "no-store"
      });
      if (check.ok) {
        treeEntries.push({ path: f.path, mode: "100644", type: "blob", sha: null });
      }
      idx++;
      onStep?.(idx, files.length);
      continue;
    }
    const blobRes = await ghCheck(await fetch(`${base}/blobs`, {
      method: "POST",
      headers: { ...ghHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ content: f.content, encoding: f.encoding || "utf-8" })
    }), "데이터 업로드");
    const blob = await blobRes.json();
    treeEntries.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
    idx++;
    onStep?.(idx, files.length);
  }

  if (!treeEntries.length) return;

  const treeRes = await ghCheck(await fetch(`${base}/trees`, {
    method: "POST",
    headers: { ...ghHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries })
  }), "트리 생성");
  const newTree = await treeRes.json();

  const newCommitRes = await ghCheck(await fetch(`${base}/commits`, {
    method: "POST",
    headers: { ...ghHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ message, tree: newTree.sha, parents: [headSha] })
  }), "커밋 생성");
  const newCommit = await newCommitRes.json();

  await ghCheck(await fetch(`${base}/refs/heads/${encodeURIComponent(branch)}`, {
    method: "PATCH",
    headers: { ...ghHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ sha: newCommit.sha, force: false })
  }), "저장소 반영");
}

/**
 * Reads a JSON file from GitHub (safely supporting files >1MB!) and returns { data, sha, large }.
 */
export async function readRepoJson(path, fallback = []) {
  const api = `https://api.github.com/repos/${REPO}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
  const r = await fetch(api, { headers: ghHeaders(), cache: "no-store" });
  if (r.status === 404) return { data: structuredClone(fallback), sha: null, large: false };
  await ghCheck(r, `${path} 읽기`);
  const meta = await r.json();
  if (meta.content && meta.size < 950000) {
    return { data: JSON.parse(b64decode(meta.content)), sha: meta.sha, large: false };
  }
  // >1MB safe fallback using raw media type
  const rawRes = await ghCheck(await ghRaw(path), `${path} 원본 읽기`);
  return { data: await rawRes.json(), sha: meta.sha, large: true };
}

export async function writeRepoJson(path, data, sha, message, forceAtomic = false) {
  const jsonText = JSON.stringify(data, null, 2) + "\n";
  // Use Git Data API if >900KB or explicitly requested
  if (forceAtomic || jsonText.length > 900000) {
    await commitAtomic([{ path, content: jsonText, encoding: "utf-8" }], message);
    return;
  }
  const api = `https://api.github.com/repos/${REPO}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
  const put = await fetch(api, {
    method: "PUT",
    headers: { ...ghHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      content: b64encode(jsonText),
      ...(sha ? { sha } : {})
    })
  });
  await ghCheck(put, `${path} 저장`);
}

// Persist current APP state to IndexedDB snapshot after mutations
export function persistLocalSnapshot() {
  saveSnapshot({
    games: APP.games,
    plays: APP.plays,
    coll: APP.coll,
    reqs: APP.reqs
  });
}

// ---- Mutate a Single Game in games.json ----
export let focusPaid = false;
export function setFocusPaid(v) { focusPaid = v; }

export async function saveGameChange(id, apply, opts = {}) {
  focusPaid = false;
  say("저장하는 중…");
  try {
    const { data, sha, large } = await readRepoJson("games.json", []);
    const g = data.find(x => x.id === id);
    if (!g) throw new Error("저장소에서 이 게임을 찾지 못했어요.");
    const event = apply(g);
    if (!event) {
      APP.games = data;
      persistLocalSnapshot();
      APP.hooks.route();
      say("이미 그렇게 저장돼 있어요.");
      return false;
    }
    g.updated = TODAY;
    if (!opts.skipTimeline) {
      (g.timeline ??= []).unshift({ date: TODAY, event });
    }
    await writeRepoJson("games.json", data, sha, `${g.name_ko}: ${event}`, large);
    APP.games = data;
    persistLocalSnapshot();
    APP.hooks.route();
    say(`저장했어요: ${event}${focusPaid ? " · 실제 결제 금액을 입력하고 '저장'을 눌러 주세요." : ""}`);
    if (focusPaid) {
      const ins = [...document.querySelectorAll('[data-of="paid_krw"]')];
      const inp = ins.find(i => !i.value) ?? ins[0];
      inp?.closest(".orow")?.classList.add("flash");
      inp?.scrollIntoView({ block: "center" });
      inp?.focus({ preventScroll: true });
    }
    return true;
  } catch (err) {
    APP.hooks.route();
    say(err.message);
    return false;
  }
}

// ---- Persistent Photo Cache (Memory Map + Browser Cache Storage) ----
const PHOTO_CACHE_NAME = "bg-photos-v1";
const memPhotoCache = new Map();

export function photoURL(path) {
  if (!path) return Promise.resolve(null);
  if (memPhotoCache.has(path)) return memPhotoCache.get(path);

  const p = (async () => {
    const cacheKey = `https://bg-photo.local/${encodeURI(path)}`;
    try {
      if ("caches" in window) {
        const cache = await caches.open(PHOTO_CACHE_NAME);
        const hit = await cache.match(cacheKey);
        if (hit) {
          const blob = await hit.blob();
          if (blob.size > 0) return URL.createObjectURL(blob);
        }
      }
    } catch {}

    try {
      if (!getToken()) return null;
      const r = await ghRaw(path);
      if (!r.ok) return null;
      const blob = await r.blob();
      try {
        if ("caches" in window && blob.size > 0) {
          const cache = await caches.open(PHOTO_CACHE_NAME);
          await cache.put(cacheKey, new Response(blob, { headers: { "Content-Type": blob.type || "image/jpeg" } }));
        }
      } catch {}
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  })();

  memPhotoCache.set(path, p);
  return p;
}

export async function evictPhotoCache(path) {
  memPhotoCache.delete(path);
  try {
    if ("caches" in window) {
      const cache = await caches.open(PHOTO_CACHE_NAME);
      await cache.delete(`https://bg-photo.local/${encodeURI(path)}`);
    }
  } catch {}
}

export function hydratePhotos(root) {
  if (!root) return;
  root.querySelectorAll("img[data-ghimg]").forEach(async img => {
    const key = img.dataset.ghimg;
    const u = await photoURL(key);
    if (u && img.dataset.ghimg === key) img.src = u;
  });
}

// ---- Requests Queue (Mac Mini Worker Integration + Unseen Update Dots) ----
export const seenMap = () => {
  try { return JSON.parse(store.get("seen", "{}")); } catch { return {}; }
};

export const lastUpd = id =>
  APP.reqs
    .filter(r => r.game_id === id && r.status === "완료")
    .map(r => ({ at: r.finished_at || r.started_at || "", note: r.note || "" }))
    .sort((a, b) => a.at.localeCompare(b.at))
    .pop();

export const isNew = g => {
  const u = lastUpd(g.id);
  return !!u && !/^변화 없음/.test(u.note) && u.at > (seenMap()[g.id] || "");
};

export const newDot = g => isNew(g) ? `<span class="newdot" role="img" aria-label="새 업데이트"></span>` : "";

export const updNote = g => {
  const u = lastUpd(g.id);
  if (!u?.at) return "";
  const d = new Date(u.at);
  return `<p class="small updnote">${isNew(g) ? "<b>새 소식</b> · " : ""}${d.getMonth() + 1}/${d.getDate()} 업데이트${u.note ? `: ${esc(u.note)}` : ""}</p>`;
};

export function markSeen(id) {
  if (isNew({ id })) {
    store.set("seen", JSON.stringify({ ...seenMap(), [id]: new Date().toISOString() }));
    APP.hooks.renderInterestBody();
  }
}

export const hiddenReqs = () => {
  try { return new Set(JSON.parse(store.get("req-hide", "[]"))); } catch { return new Set(); }
};

const reqName = r =>
  r.type === "update" || r.type === "price"
    ? APP.games.find(g => g.id === r.game_id)?.name_ko ?? r.game_id
    : r.name;

const minsAgo = t => Math.max(0, Math.floor((Date.now() - Date.parse(t)) / 60e3));

export function pendingHtml() {
  const hide = hiddenReqs();
  const list = APP.reqs.filter(r => r.status !== "완료" && !hide.has(r.id));
  if (!list.length) return "";
  return `<section class="stage stage-adding"><h2 class="stage-h"><span class="stage-t">조사 중</span><span class="small">${list.length}개</span></h2><div class="clist">${list.map(r => {
    const fail = r.status === "실패", busy = r.status === "조사 중";
    const what = r.type === "price" ? "가격 확인" : r.type === "update" ? "정보 업데이트" : r.type === "played" ? "해본 게임 정보" : r.owned ? "보유로 추가" : "추가";
    const line = fail
      ? `실패 · ${r.note ?? ""}`
      : busy
        ? `${r.type === "price" ? "Gemini가 확인" : "Claude가 조사"} 중 · ${minsAgo(r.started_at ?? r.requested_at)}분째`
        : `${minsAgo(r.requested_at)}분 전 요청 · 곧 시작`;
    return `<div class="crow addp"><span class="cthumb addspin${fail ? " late" : busy ? "" : " wait"}" aria-hidden="true"></span><span class="cmain"><span class="cname">${esc(reqName(r))}</span><span class="small">${what} · ${esc(line)}</span></span><button type="button" class="chip" data-reqhide="${esc(r.id)}" aria-label="${esc(reqName(r))} 목록에서 빼기">✕</button></div>`;
  }).join("")}</div></section>`;
}

async function editRequests(mutate, message) {
  const { data, sha, large } = await readRepoJson("requests.json", []);
  const err = mutate(data);
  if (err) throw new Error(err);
  await writeRepoJson("requests.json", data, sha, message, large);
  APP.reqs = data;
  persistLocalSnapshot();
}

async function sendRequest(req, dupe, okMsg) { // okMsg가 없으면 조용히 보낸다
  if (okMsg) say("요청 보내는 중…");
  try {
    await editRequests(d => {
      if (d.some(x => x.status !== "완료" && x.status !== "실패" && dupe(x))) return "이미 요청해 둔 게임이에요.";
      d.push(req);
    }, `요청: ${req.type} ${req.name ?? req.game_id}`);
    APP.hooks.route();
    if (okMsg) say(okMsg);
    watchReqs();
  } catch (err) {
    if (okMsg) say(err.message);
  }
}

let reqTimer = null;
const reqBusy = () => APP.reqs.some(r => r.status === "대기" || r.status === "조사 중");

export function watchReqs() {
  clearTimeout(reqTimer);
  if (reqBusy() && !document.hidden && getToken()) {
    reqTimer = setTimeout(pollReqs, 20000);
  }
}

export async function pollReqs() {
  clearTimeout(reqTimer);
  try {
    const r = await ghRaw("requests.json");
    if (!r.ok) return;
    const next = await r.json();
    const prev = new Map(APP.reqs.map(x => [x.id, x.status]));
    const ended = next.filter(x => prev.has(x.id) && prev.get(x.id) !== x.status && (x.status === "완료" || x.status === "실패"));
    APP.reqs = next;
    if (ended.some(x => x.status === "완료")) {
      const g = await ghRaw("games.json");
      if (g.ok) APP.games = await g.json();
    }
    if (ended.some(x => x.status === "완료" && x.type === "played")) { // 기록의 게임 이름이 정식 이름으로 바뀌었을 수 있다
      const p = await ghRaw("plays.json");
      if (p.ok) APP.plays = await p.json();
      if (!document.getElementById("plays").hidden) APP.hooks.route();
    }
    persistLocalSnapshot();
    if (!document.getElementById("interest").hidden) APP.hooks.renderInterestBody();
    if (APP.drawerOpen && ended.some(x => x.status === "완료" && x.game_id === APP.selected)) {
      APP.hooks.renderDrawer();
    }
    for (const x of ended) {
      const n = reqName(x);
      const gname = APP.games.find(g => g.id === x.game_id)?.name_ko ?? n;
      if (x.status === "실패") say(`'${n}' ${x.type === "price" ? "가격 확인" : x.type === "update" ? "정보 업데이트" : x.type === "played" ? "해본 게임 정보" : "추가"} 실패: ${x.note ?? ""}`);
      else if (x.type === "price") say(`'${gname}' 가격 확인: ${x.note ?? ""}`, x.game_id);
      else if (x.type === "played") say(`'${gname}' 기본 정보를 채웠어요. 성향 분석에도 들어가요.`, x.game_id);
      else if (x.type === "update") say(`'${gname}' 정보 업데이트 완료: ${x.note ?? ""}`, x.game_id);
      else say(x.note === "이미 있음" ? `'${gname}'은 이미 정리함에 있어요.` : `'${gname}' 추가됐어요.`, x.game_id);
    }
  } catch {} finally {
    watchReqs();
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && reqBusy()) pollReqs();
});

const newReq = o => ({ id: Date.now().toString(36), status: "대기", requested_at: new Date().toISOString(), ...o });

// auto: 제미나이 조사까지 맥미니가 자동으로. 아니면 Claude만 (제미나이 의견은 AI 평가 도우미로 붙여 넣기)
export function requestAdd(name, owned, auto = false) {
  return sendRequest(
    newReq({ type: "add", name, owned, ...(auto ? {} : { gemini: false }) }),
    x => x.type === "add" && nz(x.name) === nz(name),
    `'${name}' 추가를 요청했어요. 맥미니가 조사해 5~10분 안에 카드가 생겨요.`
  );
}

// auto: 제미나이 조사까지 맥미니가 자동으로. 아니면 Claude만 (기존 제미나이 의견은 그대로)
export function requestUpdate(id, auto = false) {
  return sendRequest(
    newReq({ type: "update", game_id: id, ...(auto ? {} : { gemini: false }) }),
    x => x.type === "update" && x.game_id === id,
    `${auto ? "자동 업데이트(Claude + 제미나이)" : "정보 업데이트(Claude만)"}를 요청했어요. 끝나면 알려드릴게요 (약 5~10분).`
  );
}

// 플레이 기록에만 있는 게임: 이름·사진·인원·시간·웨이트·메커니즘만 채운 "해본 게임" 카드 (제미나이·구매 판단 없음)
export function requestPlayed(name) {
  return sendRequest(newReq({ type: "played", name, gemini: false }), x => x.type === "played" && nz(x.name) === nz(name), null);
}

export function requestPrice(id) {
  return sendRequest(
    newReq({ type: "price", game_id: id }),
    x => x.type === "price" && x.game_id === id,
    "가격 확인을 요청했어요. Gemini가 확인하면 알려드릴게요 (3~5분)."
  );
}
