// ==========================================================================
// Interest & Owned Shelves, Curation Filter ("오늘 뭐 돌리지?"), Detail Drawer & Compare
// ==========================================================================

import {
  APP, DECISIONS, OWNED, DCLASS, PLAYED, TODAY, store, esc, won, days, pill, nz, say,
  collOf, imgOf, thumb, mergedPlaysForGame, modeOf, winners,
  supportsPlayers, isBestPlayers, parseMaxMinutes, pushOverlay, removeOverlay
} from "./state.js";
import {
  withToken, saveGameChange, setFocusPaid,
  newDot, updNote, markSeen, pendingHtml, hiddenReqs,
  requestAdd, requestUpdate, requestPrice
} from "./github.js";
import {
  REC_ORDER, KEEP_ORDER, recBadge, recPick, keepPick, miniBar, evaluationSectionHtml
} from "./ai.js";
import {
  sumPaid, instLabel, shownPrice, planItems, focusPrice,
  priceValue, priceText, dropPill, priceHist
} from "./money.js";

// ---- Stages & Shelf Status ----
const STAGES = [
  ["now", "지금 결정", "펀딩·선주문 진행 중, 아직 안 정함", false],
  ["buy", "살 것", "구매예정", false],
  ["think", "고민 중", "미분류 · 보류", false],
  ["ship", "배송 대기", "샀고 받기를 기다리는 중", false],
  ["got", "보유", "가지고 있는 게임", false],
  ["no", "안 살 게임", "미구매로 정한 게임", true]
];

const OSTAGES = [
  ["own", "보유", "내 책장에 있는 게임", false],
  ["sold", "방출한 게임", "중고 판매 · 정리한 게임", true]
];

export const liveFund = g =>
  // 마감일이 지난 진행중 펀딩은 데이터가 아직 안 고쳐졌어도 끝난 것으로 본다
  (g.fundings || []).find(f => f.korean && (f.status === "진행중" || f.status === "레이트플레지") && !(f.status === "진행중" && f.end && f.end < TODAY));

const fundKey = f => f.status === "예정" ? (f.start ?? "9999") : (f.end ?? "9999");
const thinkExp = g => (g.expansions || []).some(x => x.decision === "보류");

export function stageOf(g) {
  if (g.decision === "방출") return "sold";
  const wantsExp = (g.expansions || []).some(x => x.decision === "구매예정");
  if (g.decision === "구매완료" || (g.decision === "보유" && (g.expansions || []).some(x => x.decision === "구매완료"))) return "ship";
  if (g.decision === "미구매") return "no";
  if (g.decision === "보유") return wantsExp ? "buy" : liveFund(g) ? "now" : thinkExp(g) ? "think" : "got";
  if (g.decision === "구매예정") return "buy";
  if (g.decision === "미분류" && liveFund(g)) return "now";
  return "think";
}

function ownedLine(g) {
  const c = collOf(g);
  if (!c) return "";
  const base = g.decision === "보유" ? "보유" : g.decision === "구매완료" ? "예약" : c.status;
  const parts = [
    base === "보유" ? "본판 보유" : base === "예약" ? "본판 배송 대기" : null,
    c.expansions?.length ? `확장 ${c.expansions.length}개 보유` : null
  ].filter(Boolean);
  return parts.length ? `${parts.join(" · ")} (BG Stats)` : "";
}

const expCount = g => OWNED.includes(g.decision) ? {
  have: (g.expansions || []).filter(x => x.decision === "보유").length,
  coming: (g.expansions || []).filter(x => x.decision === "구매완료").length
} : null;

const expBadge = g => {
  const c = expCount(g);
  return c && c.have + c.coming
    ? `<span class="xbadge" title="확장 보유 ${c.have}개${c.coming ? `, 배송 대기 ${c.coming}개` : ""}">확장 ${c.have ? c.have : ""}${c.coming ? `<small>${c.have ? " " : ""}🚚${c.coming}</small>` : ""}</span>`
    : "";
};

const notBuyable = g => {
  const priced = g.decision === "보유"
    ? (g.expansions || []).some(x => x.decision === "구매예정" && x.price_krw != null)
    : (g.editions || []).some(e => e.price_krw != null && !/절판|품절|입고 예정/.test(e.availability ?? ""));
  return !priced || (g.fundings || []).some(f => f.korean && f.status === "예정");
};

function statusLine(g) {
  const st = stageOf(g), f = liveFund(g), parts = [];
  if (st === "sold") {
    return [g.sold?.date && `${g.sold.date} 방출`, g.sold?.price_krw != null && `${won(g.sold.price_krw)} 회수`].filter(Boolean).join(" · ") || "방출 완료";
  }
  if (st === "think" && g.decision === "보유") {
    const xs = (g.expansions || []).filter(x => x.decision === "보류");
    return `확장 ${xs.map(x => x.name.replace(/\s*\(.*\)$/, "") + (x.price_krw != null ? ` ${won(x.price_krw)}` : " · 가격 미정")).join(", ")}`;
  }
  if (st === "ship") {
    const open = (g.orders || []).filter(o => !o.received);
    const del = open.find(o => o.delivery)?.delivery ?? (g.fundings || []).find(x => x.korean)?.estimated_delivery;
    if (del) parts.push(`${del} 도착 예정`);
    const paid = sumPaid(open);
    if (paid) parts.push(won(paid));
    const xs = (g.expansions || []).filter(x => x.decision === "구매완료").length;
    if (xs) parts.push(`확장 ${xs}개`);
  } else if (f) {
    parts.push(`${f.platform.replace(/\s*\(.*\)$/, "")} ${f.end ? (days(f.end) <= 0 ? "오늘 마감" : `D-${days(f.end)} 마감`) : "진행 중"}`, priceText(g));
  } else if (st !== "no" && notBuyable(g)) {
    const soon = (g.fundings || []).find(x => x.korean && x.status === "예정");
    const restock = [...(g.editions || []), ...(g.expansions || [])].map(x => x.availability ?? "").find(t => /입고 예정/.test(t));
    const ended = (g.fundings || []).find(x => x.korean && x.status === "종료");
    parts.push(
      soon ? (soon.start ? `펀딩 시작 D-${days(soon.start)}` : "펀딩 예정 · 일정 미정")
      : restock ? restock
      : ended ? `한국어판 펀딩 종료(${ended.end?.slice(5).replace("-", "/") ?? ""}) · 추가 판매 미정`
      : (g.editions || []).length && g.editions.every(e => e.availability === "절판") ? "한국어판 절판"
      : (g.editions || []).length ? "한국어판 가격·일정 미정" : "한국어판 없음"
    );
  } else if (st !== "no") {
    parts.push(priceText(g));
  }
  if (st !== "got") {
    const o = ownedLine(g);
    if (o) parts.push(o.replace(" (BG Stats)", ""));
  }
  return parts.join(" · ");
}

const ddayPill = (g, cls = "") => {
  const f = liveFund(g);
  return f?.end ? `<span class="pill dday ${cls}">${days(f.end) <= 0 ? "D-DAY" : `D-${days(f.end)}`}</span>` : "";
};

// ---- Sorting, Grouping & Curation State ----
export const istate = {
  view: store.get("i-view", "list"),
  sort: store.get("i-sort", "deadline"),
  q: "",
  curateOpen: false,
  cPlayers: "all",   // "all" | "1" | "2" | "3" | "4+"
  cTime: "all",      // "all" | "45" | "90" | "90+"
  cWeight: "all",    // "all" | "light" | "mid" | "heavy"
  cShelf: "all",     // "all" | "unplayed" | "dusty" | "best"
  pickedId: null
};

const dateKey = g => {
  const f = liveFund(g) ?? (g.fundings || []).find(x => x.korean && x.status === "예정" && x.start);
  if (f) return fundKey(f);
  return (g.orders || []).filter(o => !o.received && o.delivery).map(o => o.delivery.slice(0, 10)).sort()[0] ?? "9999";
};

const sortPrice = g => focusPrice(g).price ?? (sumPaid(g.orders || []) || 1e12);
const ISORT = {
  deadline: (a, b) => dateKey(a).localeCompare(dateKey(b)) || ISORT.name(a, b),
  updated: (a, b) => (b.updated || "").localeCompare(a.updated || "") || ISORT.name(a, b),
  price: (a, b) => sortPrice(a) - sortPrice(b) || ISORT.name(a, b),
  priceDesc: (a, b) => (sortPrice(b) % 1e12) - (sortPrice(a) % 1e12) || ISORT.name(a, b),
  plays: (a, b) => mergedPlaysForGame(b).length - mergedPlaysForGame(a).length || ISORT.name(a, b),
  name: (a, b) => (a.name_ko || "").localeCompare(b.name_ko || "", "ko")
};

const IFIELDS = [
  ["status", "상태 줄"], ["pill", "분류"], ["dday", "D-day"], ["exp", "확장 개수"],
  ["weight", "웨이트"], ["players", "인원"], ["time", "시간"],
  ["plays", "플레이 횟수"], ["rating", "내 별점"], ["suggest", "AI 의견"]
];
const FIELD_DEFAULT = {
  list: ["status", "pill", "dday", "exp", "suggest"],
  card: ["status", "pill", "dday", "exp"],
  tile: ["dday", "exp"]
};
let ifields = new Set();
const fieldKey = () => `i-fields:${APP.iscope}:${istate.view}`;
const loadFields = () => {
  try {
    ifields = new Set(JSON.parse(store.get(fieldKey(), "null")) ?? FIELD_DEFAULT[istate.view] ?? FIELD_DEFAULT.list);
  } catch {
    ifields = new Set(FIELD_DEFAULT.list);
  }
};
const on = k => ifields.has(k);

const metaLine = g => {
  const b = g.basic || {};
  const ps = mergedPlaysForGame(g);
  const rs = ps.map(p => p.rating).filter(Boolean);
  return [
    on("weight") && b.weight && `웨이트 ${b.weight}`,
    on("players") && b.players && `${b.players}명`,
    on("time") && b.time_min && `${b.time_min}분`,
    on("plays") && `${ps.length}회 플레이`,
    on("rating") && (rs.length ? `★ ${Math.round(rs.reduce((a, x) => a + x, 0) / rs.length * 10) / 10}` : g.my_rating ? `★ ${g.my_rating}/10` : null)
  ].filter(Boolean).join(" · ");
};

const GROUPS = [
  ["none", "묶기"],
  ["keep", "소장등급별"],
  ["rec", "구매추천별"],
  ["month", "들인 달별"],
  ["rating", "내 별점별"],
  ["weight", "웨이트별"],
  ["mech", "메커니즘별"],
  ["designer", "디자이너별"],
  ["solo", "솔로별"],
  ["time", "시간별"],
  ["plays", "횟수별"],
  ["last", "최근 플레이별"],
  ["year", "연도별"]
];
const IGROUPS = [["none", "상태별"], ["rec", "추천별"], ["weight", "웨이트별"]];

const gRating = g => {
  const r = mergedPlaysForGame(g).map(p => p.rating).filter(Boolean);
  return r.length ? Math.round(r.reduce((a, b) => a + b, 0) / r.length) : null;
};

function groupKeys(g, by) {
  const b = g.basic || {};
  const ps = mergedPlaysForGame(g);
  switch (by) {
    case "keep": {
      const l = keepPick(g.own_analysis)?.level || keepPick(g.own_analysis_gemini)?.level;
      const i = KEEP_ORDER.indexOf(l);
      return i >= 0 ? [[l, String(i)]] : [["소장 등급 미입력", "8"]];
    }
    case "rec": {
      const l = recPick(g.analysis)?.level;
      const i = REC_ORDER.indexOf(l);
      return i >= 0 ? [[l, String(i)]] : [["추천 정도 없음", "8"]];
    }
    case "month": {
      const d = (g.orders || []).filter(o => o.type !== "확장").map(o => o.date).filter(Boolean).sort()[0] ?? g.added;
      return d ? [[`${d.slice(0, 4)}년 ${Number(d.slice(5, 7))}월`, String(999999 - Number(d.slice(0, 4) + d.slice(5, 7)))]] : [["날짜 모름", "~"]];
    }
    case "rating": {
      const r = gRating(g);
      return [[r ? "★".repeat(r) : "별점 없음", r ? String(9 - r) : "~"]];
    }
    case "weight": {
      const w = b.weight;
      return [w == null ? ["웨이트 모름", "~"] : w < 2.5 ? ["가벼움 (2.5 미만)", "3"] : w < 3.5 ? ["중간 (2.5~3.5)", "2"] : ["무거움 (3.5 이상)", "1"]];
    }
    case "mech": return (b.mechanics || []).length ? b.mechanics.map(m => [m, m]) : [["메커니즘 모름", "~"]];
    case "designer": return (b.designer || []).length ? b.designer.map(d => [d, d]) : [["디자이너 모름", "~"]];
    case "solo": return [g.solo?.supported ? ["솔로 가능", "1"] : ["솔로 불가", "2"]];
    case "time": {
      const t = parseMaxMinutes(g);
      return [t == null ? ["시간 모름", "~"] : t <= 45 ? ["짧음 (45분 이하)", "1"] : t <= 90 ? ["보통 (90분 이하)", "2"] : ["긺 (90분 초과)", "3"]];
    }
    case "plays": {
      const n = ps.length;
      return [n === 0 ? ["아직 안 함", "9"] : n < 3 ? ["1~2회", "5"] : n < 10 ? ["3~9회", "2"] : ["10회 이상", "1"]];
    }
    case "last": {
      const d = ps.map(p => p.date).sort().at(-1);
      if (!d) return [["한 번도 안 함", "~"]];
      const n = -days(d);
      return [n <= 30 ? ["최근 한 달", "1"] : n <= 180 ? ["반년 안", "2"] : ["반년 넘게 안 함", "3"]];
    }
    case "year": return b.year ? [[`${b.year}년`, String(9999 - b.year)]] : [["연도 모름", "~"]];
  }
  return [["보유", "0"]];
}

const ostateGroup = () => store.get(APP.iscope === "owned" ? "o-group" : "i-group", "none");

const inScope = g => {
  if (g.decision === PLAYED) return false;
  if (ostateGroup() === "rec") return g.decision !== "방출";
  if (APP.iscope === "owned") return g.decision === "보유" || (ostateGroup() === "none" && g.decision === "방출");
  if (g.decision === "방출") return false;
  return g.decision !== "보유" || !!liveFund(g) || thinkExp(g) || (g.expansions || []).some(x => x.decision === "구매예정" || x.decision === "구매완료");
};

const scopeStage = g => APP.iscope === "owned" ? (g.decision === "방출" ? "sold" : "own") : stageOf(g);

// ---- Curation Filter ("🎲 오늘 뭐 돌리지?") ----
const hasActiveCuration = () =>
  APP.iscope === "owned" && (istate.cPlayers !== "all" || istate.cTime !== "all" || istate.cWeight !== "all" || istate.cShelf !== "all");

function passesCuration(g) {
  if (APP.iscope !== "owned") return true;
  if (!hasActiveCuration()) return true;
  if (g.decision !== "보유") return false; // Exclude sold games when curating tonight's game

  if (istate.cPlayers !== "all") {
    if (!supportsPlayers(g, istate.cPlayers)) return false;
    if (istate.cShelf === "best" && !isBestPlayers(g, istate.cPlayers)) return false;
  }
  if (istate.cTime !== "all") {
    const t = parseMaxMinutes(g);
    if (t == null) return false;
    if (istate.cTime === "45" && t > 45) return false;
    if (istate.cTime === "90" && t > 90) return false;
    if (istate.cTime === "90+" && t <= 90) return false;
  }
  if (istate.cWeight !== "all") {
    const w = g.basic?.weight;
    if (w == null) return false;
    if (istate.cWeight === "light" && w >= 2.5) return false;
    if (istate.cWeight === "mid" && (w < 2.5 || w >= 3.5)) return false;
    if (istate.cWeight === "heavy" && w < 3.5) return false;
  }
  if (istate.cShelf === "unplayed" && mergedPlaysForGame(g).length > 0) return false;
  if (istate.cShelf === "dusty") {
    const last = mergedPlaysForGame(g).at(-1)?.date;
    if (last && -days(last) <= 180) return false;
  }
  return true;
}

function curationHtml() {
  if (APP.iscope !== "owned" || (!istate.curateOpen && !hasActiveCuration() && !istate.pickedId)) return "";
  const chipBtn = (group, val, label) =>
    `<button type="button" class="mchip" data-cfilter="${group}" data-cval="${val}" aria-pressed="${istate[group] === val}">${label}</button>`;
  const picked = istate.pickedId ? APP.games.find(x => x.id === istate.pickedId) : null;
  const pickedPlays = picked ? mergedPlaysForGame(picked) : [];
  const pickedLast = pickedPlays.at(-1)?.date;

  return `<div class="curate-box">
    <div class="curate-head">
      <span class="curate-title">🎲 오늘 뭐 돌리지? <span class="small" style="font-weight:400">인원·시간·상태로 책장에서 골라 보세요</span></span>
      <div class="studio-row">
        <button type="button" class="chip primary fchip" data-cpick>🎲 조건 맞춤 랜덤 추천</button>
        ${hasActiveCuration() || istate.pickedId ? `<button type="button" class="chip fchip" data-creset>초기화</button>` : ""}
      </div>
    </div>
    <div class="curate-rows">
      <div class="curate-row"><span class="curate-lbl">인원</span>${[["all", "전체"], ["1", "1인 솔플"], ["2", "2인"], ["3", "3인"], ["4+", "4인+"]].map(([v, t]) => chipBtn("cPlayers", v, t)).join("")}</div>
      <div class="curate-row"><span class="curate-lbl">시간</span>${[["all", "전체"], ["45", "45분 이하"], ["90", "90분 이하"], ["90+", "90분 초과"]].map(([v, t]) => chipBtn("cTime", v, t)).join("")}</div>
      <div class="curate-row"><span class="curate-lbl">난이도</span>${[["all", "전체"], ["light", "가벼움 (<2.5)"], ["mid", "중간 (2.5~3.5)"], ["heavy", "무거움 (3.5+)"]].map(([v, t]) => chipBtn("cWeight", v, t)).join("")}</div>
      <div class="curate-row"><span class="curate-lbl">책장</span>${[["all", "전체"], ["best", "선택 인원 베스트만"], ["unplayed", "첫 플레이 대기"], ["dusty", "반년 이상 휴면"]].map(([v, t]) => chipBtn("cShelf", v, t)).join("")}</div>
    </div>
    ${picked ? `<div class="pick-banner">
      <div>
        <span class="small">오늘의 추천 픽</span><br>
        <b>${esc(picked.name_ko)}</b>
        <span class="small"> · ${esc([
          picked.basic?.players && `${picked.basic.players}명${picked.basic.best_players ? `(베스트 ${picked.basic.best_players})` : ""}`,
          picked.basic?.time_min && `${picked.basic.time_min}분`,
          picked.basic?.weight && `웨이트 ${picked.basic.weight}`,
          pickedPlays.length ? `${pickedPlays.length}회 플레이 (${-days(pickedLast)}일 전)` : "아직 첫 플레이 전!"
        ].filter(Boolean).join(" · "))}</span>
      </div>
      <div class="studio-row">
        <button type="button" class="chip fchip" data-open="${esc(picked.id)}">상세 보기</button>
        <button type="button" class="chip primary fchip" data-pnew="${esc(picked.name_ko)}">+ 바로 기록</button>
      </div>
    </div>` : ""}
  </div>`;
}

export function renderInterest() {
  loadFields();
  const isOwn = APP.iscope === "owned";
  document.getElementById("interest").innerHTML = `
    <div class="ctools itools">
      <input id="i-q" type="search" placeholder="🔍 게임·확장·메커니즘 검색" value="${esc(istate.q)}" aria-label="게임 검색">
      ${isOwn ? `<button type="button" class="chip iconchip" data-ctoggle aria-pressed="${istate.curateOpen || hasActiveCuration()}" title="오늘 뭐 돌리지? 필터" aria-label="오늘 뭐 돌리지? 필터">🎲</button>` : ""}
      <div class="seg" role="group" aria-label="보기 방식">${[["list", "리스트", "☰"], ["card", "카드", "▤"], ["tile", "격자", "▦"]].map(([v, t, ic]) => `<button type="button" class="chip iconchip" data-iview="${v}" aria-pressed="${istate.view === v}" aria-label="${t} 보기" title="${t}">${ic}</button>`).join("")}</div>
      <button type="button" class="chip iconchip" data-ifset aria-expanded="false" aria-label="표시 정보 고르기" title="표시 정보">⚙</button>
      <select id="o-group" aria-label="묶기">${(isOwn ? GROUPS : IGROUPS).map(([v, t]) => `<option value="${v}"${ostateGroup() === v ? " selected" : ""}>${t}</option>`).join("")}</select>
      <select id="i-sort" aria-label="정렬">${[["deadline", "날짜순"], ["updated", "업데이트순"], ["price", "싼 순"], ["priceDesc", "비싼 순"], ["plays", "플레이순"], ["name", "이름순"]].map(([v, t]) => `<option value="${v}"${istate.sort === v ? " selected" : ""}>${t}</option>`).join("")}</select>
    </div>
    <div id="i-fields" class="ctools fieldset" hidden><span class="small fieldfor">${isOwn ? "보유" : "관심 게임"} · ${{ list: "리스트", card: "카드", tile: "격자" }[istate.view]} 보기에 적용</span>${IFIELDS.map(([k, t]) => `<button type="button" class="chip fchip" data-ifield="${k}" aria-pressed="${on(k)}">${t}</button>`).join("")}</div>
    <div id="i-curate"></div>
    <div id="i-body" class="stages"></div>`;
  renderInterestBody();
}

export function renderInterestBody() {
  const curateEl = document.getElementById("i-curate");
  if (curateEl) curateEl.innerHTML = curationHtml();

  const q = nz(istate.q);
  const items = APP.games
    .filter(inScope)
    .filter(passesCuration)
    .filter(g => !q || nz(g.name_ko).includes(q) || nz(g.name_en).includes(q) || (g.expansions || []).some(x => nz(x.name).includes(q)) || (g.basic?.mechanics || []).some(m => nz(m).includes(q)))
    .sort(ISORT[istate.sort] || ISORT.deadline);

  const sugg = g => {
    if (!on("suggest")) return "";
    if (APP.iscope === "owned" && g.decision === "보유") {
      const kp = keepPick(g.own_analysis)?.level || keepPick(g.own_analysis_gemini)?.level;
      return kp ? `<span class="small">소장 의견: ${esc(kp)}</span>` : "";
    }
    if ((g.decision === "미분류" || (g.decision === "보유" && thinkExp(g))) && (recPick(g.analysis)?.level || g.suggestion)) {
      return `<span class="small">${g.decision === "보유" && recPick(g.analysis) === g.analysis?.exp_rec ? "확장 · " : ""}Claude ${recPick(g.analysis)?.level ? esc(recPick(g.analysis).level) : `제안: ${esc(g.suggestion)}`}${recPick(g.analysis_gemini, g.analysis)?.level ? ` · Gemini ${esc(recPick(g.analysis_gemini, g.analysis).level)}` : ""}</span>`;
    }
    return "";
  };

  const ownLine = g => {
    const ps = mergedPlaysForGame(g);
    const bestMark = istate.cPlayers !== "all" && isBestPlayers(g, istate.cPlayers) ? `${istate.cPlayers}인 베스트 · ` : "";
    return bestMark + (ps.length ? `${ps.length}회 플레이 · 마지막 ${ps.at(-1).date}` : "아직 플레이 기록 없음");
  };

  const info = g =>
    `${on("status") ? `<span class="small cline">${esc(APP.iscope === "owned" && scopeStage(g) === "own" && !liveFund(g) ? ownLine(g) : statusLine(g))}</span>` : ""}${metaLine(g) ? `<span class="small">${esc(metaLine(g))}</span>` : ""}${sugg(g)}`;

  const xbuy = g =>
    g.decision === "보유" && (g.expansions || []).some(x => x.decision === "구매예정" || x.decision === "구매완료" || x.decision === "보류")
      ? `<span class="pill d-buy">확장 구매</span>` : "";

  const badges = g => `<span class="cpills">${on("dday") ? ddayPill(g) : ""}${xbuy(g)}${dropPill(g)}</span>${on("exp") ? expBadge(g) : ""}`;

  const row = g => istate.view === "tile"
    ? `<button type="button" class="ctile" data-open="${esc(g.id)}" aria-label="${esc(g.name_ko)}" title="${esc(g.name_ko)}">${thumb(g, "timg")}${badges(g)}${newDot(g)}</button>`
    : istate.view === "card"
      ? `<button type="button" class="ccard" data-open="${esc(g.id)}"><span class="cimgwrap">${thumb(g, "cimg")}${badges(g)}${newDot(g)}</span><span class="cname">${esc(g.name_ko)}</span>${info(g)}<span class="cb">${on("pill") ? pill(g.decision) : ""}</span></button>`
      : `<button type="button" class="crow" data-open="${esc(g.id)}"><span class="cimgwrap cthumbwrap">${thumb(g, "cthumb")}${on("exp") ? expBadge(g) : ""}${newDot(g)}</span><span class="cmain"><span class="cname">${esc(g.name_ko)}</span>${info(g)}</span><span class="cb">${on("dday") ? ddayPill(g) : ""}${xbuy(g)}${dropPill(g)}${on("pill") ? pill(g.decision) : ""}</span></button>`;

  const by = ostateGroup();
  const sections = by !== "none"
    ? (() => {
        const m = new Map();
        for (const g of items) {
          for (const [t, k] of groupKeys(g, by)) {
            if (!m.has(t)) m.set(t, { k, list: [] });
            m.get(t).list.push(g);
          }
        }
        return [...m].sort((a, b) => a[1].k.localeCompare(b[1].k, "ko")).map(([t, v]) => ["grp", t, "", false, v.list]);
      })()
    : (APP.iscope === "owned" ? OSTAGES : STAGES.filter(st => st[0] !== "got"));

  const html = sections.map(([key, title, desc, folded, glist]) => {
    const list = glist ?? items.filter(g => scopeStage(g) === key);
    if (!list.length) return "";
    const inner = `<div class="${{ card: "cgrid", tile: "tgrid" }[istate.view] ?? "clist"}">${list.map(row).join("")}</div>`;
    const head = `<span class="stage-t">${esc(title)}</span><span class="small">${list.length}개${desc ? ` · ${desc}` : ""}</span>`;
    return folded
      ? `<details class="stage stage-${key}"><summary class="stage-h">${head}</summary>${inner}</details>`
      : `<section class="stage stage-${key}"><h2 class="stage-h">${head}</h2>${inner}</section>`;
  }).join("");

  const raw = istate.q.trim();
  const exact = q && APP.games.some(g => nz(g.name_ko) === q || nz(g.name_en) === q);
  const addRow = raw && !exact
    ? `<div class="addrows"><button type="button" class="addrow" data-addgame="${esc(raw)}"><span class="addplus" aria-hidden="true">+</span><span class="cmain"><span class="cname"><q>${esc(raw)}</q> ${APP.iscope === "owned" ? "보유 게임으로 추가" : "조사해서 추가"}</span><span class="small">Claude만 조사 · 5~10분 · 제미나이는 붙여 넣기로</span></span></button>
      <button type="button" class="addrow addauto" data-addgame="${esc(raw)}" data-addauto="1"><span class="addplus" aria-hidden="true">⚡</span><span class="cmain"><span class="cname">자동 추가 (Claude + 제미나이)</span><span class="small">제미나이 의견까지 자동 · 사용량이 더 들어요</span></span></button></div>`
    : "";

  const bodyEl = document.getElementById("i-body");
  if (bodyEl) {
    bodyEl.innerHTML = addRow + (q ? "" : pendingHtml()) + html
      || `<p class="none">${q || hasActiveCuration() ? "조건에 맞는 게임이 없어요." : APP.iscope === "owned" ? "보유 게임이 없어요. 검색창에 게임 이름을 입력해 보유로 추가할 수 있어요." : "관심 게임이 없어요. 검색창에 게임 이름을 입력해 조사 요청을 보내 보세요."}</p>`;
  }
}

// ==========================================================================
// Game Detail Drawer, Memo Editor, Order Management & Side-by-Side Compare
// ==========================================================================

let editingMemoId = null;
let confirmOrderDelKey = null;

function fundBlock(f) {
  const dd = f.status === "예정"
    ? (f.start ? `시작 D-${days(f.start)}` : "예정 · 일정 미정")
    : ["진행중", "레이트플레지"].includes(f.status) && f.end ? `마감 D-${days(f.end)}` : f.status;
  return `<div class="fund">
    <div class="fund-head">
      ${f.korean ? `<span class="pill dday">${esc(dd)}</span>` : `<span class="pill ref">해외 원판 · 참고</span>`}
      <span>${esc(f.platform)} · ${esc(f.status)}</span>
      <span><b>${esc(f.start ?? "?")} ~ ${esc(f.end ?? "?")}</b></span>
      <span>예상 배송 <b>${esc(f.estimated_delivery ?? "—")}</b></span>
      ${f.note ? `<span class="small fund-note">${esc(f.note)}</span>` : ""}
    </div>
    ${!(f.tiers || []).length ? `<p class="none">구성과 가격은 아직 공지되지 않았습니다.</p>` : `<div class="tablebox"><table>
      <thead><tr><th>티어</th><th>가격</th><th>구성</th></tr></thead>
      <tbody>${f.tiers.map(t => `<tr><td>${esc(t.name)}</td>
        <td class="num">${won(t.price_krw)}${t.currency && t.currency !== "KRW" ? `<div class="small">${esc(t.price)} ${esc(t.currency)}</div>` : ""}</td>
        <td>${esc((t.includes || []).join(", "))}</td></tr>`).join("")}</tbody>
    </table></div>`}
    ${f.fx ? `<p class="small" style="margin:0">환율 1 ${esc(f.fx.currency)} = ${Number(f.fx.rate).toLocaleString("ko-KR")}원 (${esc(f.fx.date)} 기준)</p>` : ""}
  </div>`;
}

const XD = ["구매예정", "구매완료", "보류", "미구매", "보유"];
function expRow(g, x) {
  const cur = x.decision ?? "미분류";
  return `<div class="xrow">
    <div class="xinfo"><strong>${esc(x.name)}</strong>
      <span class="small"><span class="price">${x.price_krw == null ? "가격 미정" : won(x.price_krw)}</span>${x.availability ? ` · ${esc(x.availability)}` : ""}</span>
      ${x.solo_value ? `<span class="small">${esc(x.solo_value)}</span>` : ""}</div>
    <select class="statesel ${DCLASS[cur] || "d-none"}" data-xsel data-xg="${esc(g.id)}" data-xn="${esc(x.name)}" aria-label="${esc(x.name)} 상태">${["미분류", ...XD].map(d => `<option value="${d}"${cur === d ? " selected" : ""}>${d === "구매완료" ? "구매완료 (배송 대기)" : d}</option>${d === "구매완료" && x.bundle && cur !== "구매완료" ? `<option value="구매완료:묶음">구매완료 · 묶음 전체 (${esc(x.bundle)})</option>` : ""}`).join("")}</select>
  </div>`;
}

const XMARK = { "보유": ["✓", "보유"], "구매완료": ["🚚", "배송 대기"], "구매예정": ["☆", "사려고 함"] };
function mineSection(g) {
  if (!(g.expansions || []).length) return "";
  const c = expCount(g) ?? { have: 0, coming: 0 };
  const rest = g.expansions.filter(x => !["보유", "미구매", "방출"].includes(x.decision));
  const del = x => (g.orders || []).find(o => !o.received && (o.includes || []).some(n => n.includes(x.name.split(" (")[0])))?.delivery;
  return `<section>
    <h3><span>내 확장 <span class="small" style="font-weight:400">보유 ${c.have}${c.coming ? ` · 배송 대기 ${c.coming}` : ""} / 전체 ${g.expansions.length}</span></span></h3>
    <ul class="mylist">${g.expansions.map(x => {
      const m = XMARK[x.decision];
      return `<li class="${m ? "" : "xnone"}"><span class="xm" aria-hidden="true">${m ? m[0] : "·"}</span><span>${esc(x.name)}</span><span class="small nowrap">${m ? m[1] + (x.decision === "구매완료" && del(x) ? ` · ${esc(del(x))}` : "") : "없음"}</span></li>`;
    }).join("")}</ul>
    ${rest.length >= 2 ? `<button type="button" class="chip xallown" data-xallown="${esc(g.id)}">나머지 ${rest.length}개 모두 보유로</button>` : ""}
  </section>`;
}

function expSection(g) {
  if (!(g.expansions || []).length) return "";
  return `<section>
    <h3>구매 옵션 · 확장</h3>
    <div class="xlist">${g.expansions.map(x => expRow(g, x)).join("")}</div>
  </section>`;
}

export function playStatsFor(gOrName) {
  const g = typeof gOrName === "string"
    ? (APP.games.find(x => x.name_ko === gOrName) ?? { id: null, name_ko: gOrName, plays: [] })
    : gOrName;
  const ps = g.id ? mergedPlaysForGame(g) : APP.plays.filter(p => nz(p.game) === nz(g.name_ko)).sort((a, b) => a.date.localeCompare(b.date));
  const mins = ps.map(p => p.minutes).filter(Boolean);
  const mine = ps.map(p => p.players?.find(x => x.name === "나")?.score).filter(x => typeof x === "number");
  const scored = ps.filter(p => !p.result && (p.players || []).filter(x => typeof x.score === "number").length >= 2);
  const coop = ps.filter(p => modeOf(p) === "coop");
  const rated = ps.map(p => p.rating).filter(Boolean);
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const last = ps.at(-1)?.date;
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(TODAY.slice(0, 7) + "-01T00:00:00");
    d.setMonth(d.getMonth() - 11 + i);
    return d.toLocaleDateString("sv-SE").slice(0, 7);
  });

  return {
    n: ps.length,
    tiles: [
      ["플레이", ps.length ? `${ps.length}회` : "0회"],
      ["총 시간", mins.length ? `${Math.floor(mins.reduce((a, b) => a + b, 0) / 60)}시간 ${mins.reduce((a, b) => a + b, 0) % 60}분` : "—"],
      ["평균 시간", mins.length ? `${Math.round(avg(mins))}분` : "—"],
      [coop.length >= scored.length && coop.length ? "협력 성공률" : "승률",
        coop.length >= scored.length && coop.length
          ? `${Math.round(coop.filter(p => ["성공", "승리"].includes(p.result)).length / coop.length * 100)}%`
          : scored.length ? `${Math.round(scored.filter(p => winners(p).has("나")).length / scored.length * 100)}%` : "—"],
      ["최고 점수", mine.length ? `${Math.max(...mine)}점` : "—"],
      ["평균 점수", mine.length ? `${Math.round(avg(mine) * 10) / 10}점` : "—"],
      ["첫 플레이", ps[0]?.date ? `${ps[0].date.slice(0, 4) === TODAY.slice(0, 4) ? "" : ps[0].date.slice(2, 4) + "년 "}${Number(ps[0].date.slice(5, 7))}월 ${Number(ps[0].date.slice(8))}일` : "—"],
      ["마지막 플레이", last ? (days(last) === 0 ? "오늘" : `${-days(last)}일 전`) : "—"],
      ["평균 별점", rated.length ? `★ ${Math.round(avg(rated) * 10) / 10}` : "—"]
    ],
    months: months.map(m => [m, ps.filter(p => p.date?.startsWith(m)).length])
  };
}

function statsSection(g) {
  const st = playStatsFor(g);
  const top = Math.max(1, ...st.months.map(([, c]) => c));
  return `<section>
    <h3><span>플레이 통계 <span class="small" style="font-weight:400">${st.n ? `총 ${st.n}회` : "아직 기록 없음"}</span></span></h3>
    <div class="stiles">${st.tiles.map(([k, v]) => `<div class="stile"><span class="k">${k}</span><b>${esc(v)}</b></div>`).join("")}</div>
    <div class="sbars" role="img" aria-label="최근 12개월 플레이 횟수">${st.months.map(([m, c]) => `<div class="sbar" title="${m}: ${c}회"><i style="height:${c / top * 100}%"></i><span>${Number(m.slice(5))}</span></div>`).join("")}</div>
  </section>`;
}

function decisionBar(g) {
  const soldOpen = g.decision === "방출" || g.sold?.price_krw != null;
  return `<div class="decide">
      <select aria-label="본판 상태" id="dsel" class="statesel ${DCLASS[g.decision] || "d-none"}" data-decsel>
        ${DECISIONS.map(d => `<option value="${d}"${g.decision === d ? " selected" : ""}>${d}</option>`).join("")}
      </select>
      ${g.suggestion && g.decision === "미분류" ? `<span class="small">Claude 제안 ${esc(g.suggestion)}</span>` : ""}
      <span class="small dupd">업데이트 ${(g.updated || "").slice(5).replace("-", "/")}</span>
    </div>
    ${soldOpen ? `<div class="sold-box">
      <strong class="small" style="color:var(--sold)">📦 방출 · 중고 판매 기록</strong>
      <div class="orow-f">
        <label class="small">판매일 <input class="oin" type="date" id="sold-date" value="${esc(g.sold?.date ?? TODAY)}"></label>
        <label class="small">판매 금액 <input class="oin num" type="number" min="0" step="100" id="sold-price" value="${g.sold?.price_krw ?? ""}" placeholder="회수 원"></label>
        <label class="small" style="flex:1">메모 <input class="oin" type="text" id="sold-note" value="${esc(g.sold?.note ?? "")}" placeholder="거래처·이유 등"></label>
        <button type="button" class="chip osave" data-soldsave="${esc(g.id)}">판매 저장</button>
      </div>
    </div>` : ""}
    <p class="status" id="status" aria-live="polite"></p>`;
}

function memoSectionHtml(g) {
  const isEd = editingMemoId === g.id;
  if (isEd) {
    return `<section>
      <h3>메모</h3>
      <div class="memo-edit">
        <textarea id="memo-input" placeholder="하우스룰, 슬리브 규격, 구매 고민 메모 등을 자유롭게 적어 두세요.">${esc(g.memo || "")}</textarea>
        <div class="studio-row" style="justify-content:flex-end">
          <button type="button" class="chip fchip" data-memocancel>취소</button>
          <button type="button" class="chip primary fchip" data-memosave="${esc(g.id)}">메모 저장</button>
        </div>
      </div>
    </section>`;
  }
  return `<section>
    <h3><span>메모</span><button type="button" class="chip fchip" data-memoedit="${esc(g.id)}">${g.memo ? "편집" : "+ 메모 남기기"}</button></h3>
    ${g.memo ? `<p class="memo">${esc(g.memo)}</p>` : `<p class="none">남겨 둔 개인 메모가 없어요.</p>`}
  </section>`;
}

function ordersSectionHtml(g) {
  const orders = g.orders || [];
  const ps = mergedPlaysForGame(g);
  if (!orders.length && !ps.length && !OWNED.includes(g.decision)) return "";

  const paid = sumPaid(orders);
  const unknown = orders.filter(o => o.paid_krw == null).length;
  const totalMin = ps.reduce((a, x) => a + (x.minutes || 0), 0);
  const perPlay = ps.length && paid > 0 ? Math.round(paid / ps.length) : null;
  const perHour = totalMin >= 30 && paid > 0 ? Math.round(paid / (totalMin / 60)) : null;

  return `<section>
    <h3>
      <span>내 구매 · 가성비 기록</span>
      <button type="button" class="chip fchip" data-oadd="${esc(g.id)}">+ 구매 기록 추가</button>
    </h3>
    <div class="own">
      ${orders.length ? `<div class="orows">${orders.map((o, i) => {
        const key = `${g.id}:${o.id || i}`;
        const delAsk = confirmOrderDelKey === key;
        return `<div class="orow" data-oidx="${i}" data-oid="${esc(o.id || "")}">
          <div class="orow-h">
            <input class="oin" type="text" data-of="package" value="${esc(o.package ?? g.name_ko)}" aria-label="패키지명" style="font-weight:700;max-width:15em">
            <div class="studio-row">
              <button type="button" class="chip osave" data-orecv="${i}" title="수령 상태 전환">${o.received ? "✓ 받음" : `🚚 대기${o.delivery ? ` (${esc(o.delivery)})` : ""}`}</button>
              <button type="button" class="chip osave danger-chip" data-odel="${i}">${delAsk ? "한 번 더 누르면 삭제" : "삭제"}</button>
            </div>
          </div>
          ${o.includes?.length || o.where ? `<div class="small">${esc([o.where, o.includes?.join(", ")].filter(Boolean).join(" · "))}</div>` : ""}
          <div class="orow-f">
            <label class="small">구분 <select class="oin" data-of="type" style="min-width:5.2em">${["본판", "확장", "묶음", "액세서리"].map(t => `<option value="${t}"${(o.type || "본판") === t ? " selected" : ""}>${t}</option>`).join("")}</select></label>
            <label class="small">결제일 <input class="oin" type="date" value="${esc(o.date ?? "")}" data-of="date"></label>
            <label class="small">금액 <input class="oin num" type="number" inputmode="numeric" min="0" step="100" value="${o.paid_krw ?? ""}" placeholder="원" data-of="paid_krw"></label>
            <label class="small">결제 <select class="oin" data-of="installment">${[[1, "일시불"], ...[2, 3, 4, 5, 6, 10, 12].map(n => [n, n + "개월"]), [0, "카드 아님"]].map(([v, t]) => `<option value="${v}"${(o.installment ?? 1) === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
            <button type="button" class="chip primary osave" data-osave="${i}">저장</button>
          </div>
        </div>`;
      }).join("")}</div>` : `<p class="small" style="margin:0">등록된 구매 영수증이 없어요. [+ 구매 기록 추가]로 직접 넣을 수 있어요.</p>`}
      <dl class="grid">
        <div><dt>총 지출</dt><dd class="price">${won(paid)}${unknown ? ` <span class="small">+ 미입력 ${unknown}건</span>` : ""}</dd></div>
        <div><dt>누적 플레이</dt><dd>${ps.length}회 · ${totalMin ? `${Math.floor(totalMin / 60)}시간 ${totalMin % 60}분` : "0분"}</dd></div>
        <div><dt>1회당 비용</dt><dd class="price">${perPlay != null ? won(perPlay) : "—"}</dd></div>
        <div><dt>1시간당 비용</dt><dd class="price">${perHour != null ? won(perHour) : "—"}</dd></div>
      </dl>
    </div>
  </section>`;
}

export function detailHtml(g) {
  const own = g.decision === "보유" || g.decision === PLAYED;
  const b = g.basic || {};
  const s = g.solo || {};
  const facts = [
    b.players && `${b.players}명${b.best_players ? ` (베스트 ${b.best_players})` : ""}`,
    b.time_min && `${b.time_min}분`,
    b.age,
    b.language_dependence && `언어 의존도 ${b.language_dependence}`,
    b.korean_publisher ? `국내 ${b.korean_publisher}` : "미정발"
  ].filter(Boolean);

  return `
  <header class="d-head">
    <div class="d-top">
      ${imgOf(g)?.startsWith("https://") ? `<img class="dhero" src="${esc(imgOf(g))}" alt="">` : ""}
      <div class="d-id">
        <h2 id="drawer-title">${esc(g.name_ko)}</h2>
        <span class="en">${esc(g.name_en || "")}${b.year ? ` · ${b.year}` : ""}</span>
        <p class="facts dfacts">${facts.map(esc).join(" · ")}</p>
      </div>
    </div>
    <div class="d-acts">
      <button type="button" class="chip primary" data-pnew="${esc(g.name_ko)}">+ 플레이 기록</button>
      <button type="button" class="chip ai-btn" data-aistudio="${esc(g.id)}">✨ AI 평가</button>
      <button type="button" class="chip refresh" data-refresh="${esc(g.id)}" title="Claude만 조사 · 제미나이까지 자동은 ✨ AI 평가 안에서">정보 업데이트</button>
      ${!OWNED.includes(g.decision) && (g.editions || []).length ? `<button type="button" class="chip" data-price="${esc(g.id)}">가격만 확인</button>` : ""}
      <button type="button" class="chip" data-cmp="${esc(g.id)}" aria-pressed="${cmpIds().includes(g.id)}">${cmpIds().includes(g.id) ? "비교에서 빼기" : "비교에 담기"}</button>
    </div>
    ${updNote(g)}
    ${own ? "" : `<p class="price-line">${focusPrice(g).label} <strong>${priceValue(g)}</strong>${OWNED.includes(g.decision) ? "" : (() => {
      const e = (g.editions || []).find(e => e.price_krw === shownPrice(g) && e.price_krw != null);
      return e ? ` <span class="small">${esc(e.name)}${e.checked ? ` · ${esc(e.checked)} 확인${e.checked_by ? ` (${esc(e.checked_by)})` : ""}` : ""}</span>` : "";
    })()}</p>${priceHist(g)}`}
    ${(b.mechanics || []).length ? `<div class="tags">${b.mechanics.map(m => `<span class="tag">${esc(m)}</span>`).join("")}</div>` : ""}
    ${ownedLine(g) ? `<p class="small owned-line">${esc(ownedLine(g))}</p>` : ""}
    ${g.decision === PLAYED ? `<p class="small owned-line">모임에서 해본 게임이라 기본 정보만 있어요. 분류를 관심(미분류)으로 바꾸고 정보 업데이트를 누르면 구매 판단까지 조사해요.</p>` : ""}
    ${decisionBar(g)}
  </header>

  ${OWNED.includes(g.decision)
    ? mineSection(g) + (liveFund(g) ? expSection(g) : (g.expansions || []).length ? `<details class="foldsec"><summary>구매 옵션 · 확장 분류 바꾸기</summary>${expSection(g)}</details>` : "")
    : ""}

  ${evaluationSectionHtml(g)}

  ${own || mergedPlaysForGame(g).length ? statsSection(g) : ""}

  ${(!own || liveFund(g)) && (g.fundings || []).length ? `<section><h3>펀딩</h3>${g.fundings.map(fundBlock).join("")}</section>` : ""}

  ${memoSectionHtml(g)}

  <section>
    <h3>객관 지표 · 솔로</h3>
    <div class="scores">
      <div class="score"><span class="k">BGG 평점</span><span class="v">${b.bgg_rating ?? "—"}</span><span class="small">${b.bgg_rank ? `${b.bgg_rank}위` : "순위 없음"}</span></div>
      <div class="score"><span class="k">웨이트</span><span class="v">${b.weight ?? "—"}<small> / 5</small></span><span class="bar"><i style="width:${(b.weight || 0) / 5 * 100}%"></i></span></div>
      <div class="score score-wide"><span class="k">솔로</span><span class="v v-text">${s.supported ? esc(s.mode ?? "지원") : "미지원"}</span><span class="small">${esc([s.community, s.notes].filter(Boolean).join(" · ") || "—")}</span></div>
    </div>
  </section>

  ${own ? "" : `<section>
    <h3>본판 · 한국 정발판</h3>
    ${!(g.editions || []).length ? `<p class="none">한국 정발판이 없습니다.</p>` : `<div class="orows">${g.editions.map(e => `<div class="orow">
        <div class="orow-h"><b>${esc(e.name)}</b><span class="price nowrap">${won(e.price_krw)}</span></div>
        <div class="small">${e.decision ? pill(e.decision) + " " : ""}${esc([e.where, e.availability].filter(Boolean).join(" · "))}${e.checked ? ` · 확인 ${esc(e.checked)}` : ""}</div>
        ${(e.exclusive_contents || []).length ? `<div class="excl">한정: ${esc(e.exclusive_contents.join(", "))}</div>` : ""}
      </div>`).join("")}</div>`}
  </section>`}

  ${OWNED.includes(g.decision) ? "" : expSection(g) + ((g.expansions || []).some(x => XMARK[x.decision]) ? mineSection(g) : "")}

  ${ordersSectionHtml(g)}

  ${g.investigators?.length ? `<section>
    <h3>조사자 · 캐릭터</h3>
    <div class="tablebox"><table>
      <thead><tr><th>이름</th><th>클래스</th><th>수록</th><th>메모</th></tr></thead>
      <tbody>${g.investigators.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(i.class ?? "—")}</td><td>${esc(i.from ?? "—")}</td><td>${esc(i.note ?? "")}</td></tr>`).join("")}</tbody>
    </table></div>
  </section>` : ""}

  ${(g.timeline || []).length ? `<section>
    <h3>타임라인</h3>
    <ol class="timeline">${g.timeline.map(t => `<li><time>${esc(t.date)}</time>${esc(t.event)}</li>`).join("")}</ol>
  </section>` : ""}

  <section>
    <details>
      <summary>제작 정보 · 출처</summary>
      <p class="small">디자이너 ${esc((b.designer || []).join(", ") || "—")} · 퍼블리셔 ${esc((b.publisher || []).join(", ") || "—")} · 추가 ${esc(g.added || "—")}</p>
      <ul class="sources">${(g.sources || []).map(x => `<li>${x.url && x.url.startsWith("https://") ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>` : esc(x.title)} · 확인 ${esc(x.checked || "")}</li>`).join("")}</ul>
    </details>
  </section>`;
}

// ---- Mutations: Decision, Expansion, Order CRUD, Sold & Memo ----
const xcore = n => n.split(" (")[0].replace(/ 확장$/, "");
const coversX = (o, x) => o.package === x.name || (o.includes || []).some(n => n.includes(xcore(x.name)));
const payDate = f => {
  if (f?.pay_date) return f.pay_date;
  if (f?.end) {
    const d = new Date(f.end + "T00:00:00");
    d.setDate(d.getDate() + 1);
    return d.toLocaleDateString("sv-SE");
  }
  return TODAY;
};
const makeOrderId = () => `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const saveDecision = (id, d) => saveGameChange(id, g => {
  if (g.decision === d) return null;
  const prev = g.decision;
  g.decision = d;
  let note = "";
  if (d === "보유") {
    (g.orders || []).filter(o => o.type !== "확장" && !o.received).forEach(o => { o.received = true; });
    const openX = (g.orders || []).filter(o => o.type === "확장" && !o.received);
    const got = (g.expansions || []).filter(x => x.decision === "구매완료" && !openX.some(o => coversX(o, x)));
    got.forEach(x => { x.decision = "보유"; });
    if (got.length) note = ` · 같이 산 확장 ${got.length}개도 보유로`;
    if (prev !== "구매완료" && !(g.orders || []).some(o => o.type !== "확장")) {
      (g.orders ??= []).unshift({ id: makeOrderId(), date: TODAY, type: "본판", package: g.name_ko, includes: [], paid_krw: null, where: null, delivery: null, received: true });
      note += " · 구매 기록 추가";
      setFocusPaid(true);
    }
  }
  if (d === "구매완료" && !(g.orders || []).some(o => o.type !== "확장" && !o.received)) {
    const f = liveFund(g);
    (g.orders ??= []).unshift({ id: makeOrderId(), date: payDate(f), type: "본판", package: g.name_ko, includes: [], paid_krw: null, where: f?.platform ?? null, delivery: f?.estimated_delivery ?? null, received: false });
    note = ` · 결제일 ${payDate(f)} 기록`;
    setFocusPaid(true);
  }
  if (d === "방출" && !g.sold) {
    g.sold = { date: TODAY, price_krw: null, note: "" };
  }
  if ((d === "보유" || d === "구매완료") && (g.orders || []).some(o => o.type !== "확장" && o.paid_krw == null)) {
    setFocusPaid(true);
  }
  return `분류 변경: ${prev} → ${d}${note}`;
});

function applyExpansion(g, name, d) {
  const asBundle = d === "구매완료:묶음";
  if (asBundle) d = "구매완료";
  const x = (g.expansions || []).find(x => x.name === name);
  if (!x) throw new Error("저장소에서 이 확장을 찾지 못했어요.");
  const prev = x.decision ?? "미분류";
  if (prev === d) return null;
  x.decision = d;
  if (d === "보유") {
    for (const o of (g.orders || []).filter(o => o.type === "확장" && !o.received)) {
      const xs = (g.expansions || []).filter(e => coversX(o, e));
      if (xs.length ? xs.every(e => e.decision === "보유") : !(g.expansions || []).some(e => e.decision === "구매완료")) {
        o.received = true;
      }
    }
  }
  let note = "";
  if (d === "보유" && prev !== "구매완료" && !(g.orders || []).some(o => coversX(o, x))) {
    (g.orders ??= []).unshift({ id: makeOrderId(), date: TODAY, type: "확장", package: x.name, includes: [x.name], paid_krw: x.price_krw ?? null, where: null, delivery: null, received: true });
    note = " · 구매 기록 추가";
    setFocusPaid(true);
  }
  if (d === "구매완료" && !(g.orders || []).some(o => coversX(o, x))) {
    const f = liveFund(g);
    const tier = asBundle && x.bundle && (g.fundings || []).flatMap(f => f.tiers || []).find(t => t.name === x.bundle);
    const members = tier ? (g.expansions || []).filter(e => e.bundle === x.bundle) : [x];
    members.forEach(e => { e.decision = "구매완료"; });
    (g.orders ??= []).unshift({
      id: makeOrderId(),
      date: payDate(f),
      type: "확장",
      package: tier ? x.bundle : x.name,
      includes: members.map(e => e.name),
      paid_krw: tier ? tier.price_krw : x.price_krw ?? null,
      where: f?.platform ?? null,
      delivery: f?.estimated_delivery ?? null,
      received: false
    });
    note = ` · 결제일 ${payDate(f)} 기록${tier ? ` (묶음 '${x.bundle}' ${members.length}종)` : ""}`;
    setFocusPaid(true);
  }
  if ((d === "보유" || d === "구매완료") && (g.orders || []).some(o => coversX(o, x) && o.paid_krw == null)) {
    setFocusPaid(true);
  }
  return `확장 '${name}' 분류: ${prev} → ${d}${note}`;
}

// 확장 분류는 잠깐 모았다가 한 번에 저장한다 (하나 바꾸고 저장을 기다릴 필요 없게)
const xq = new Map(); // 게임 id → Map(확장 이름 → { d, prev })
let xTimer = null, xBusy = false;
const xOf = (id, name) => APP.games.find(g => g.id === id)?.expansions?.find(x => x.name === name);
const xPending = () => [...xq.values()].reduce((n, q) => n + q.size, 0);
function showPendingExpansions() { // 저장 전 화면을 다시 그려도 고른 값이 보이게
  for (const [id, q] of xq) for (const [name, v] of q) { const x = xOf(id, name); if (x) x.decision = v.d.split(":")[0]; }
}
function queueExpansion(id, name, d, sel) {
  const q = xq.get(id) ?? new Map();
  q.set(name, { d, prev: q.get(name)?.prev ?? xOf(id, name)?.decision ?? "미분류" });
  xq.set(id, q);
  showPendingExpansions();
  if (sel) sel.className = `statesel ${DCLASS[d.split(":")[0]] || "d-none"}`;
  say(`확장 ${xPending()}개 바꾸는 중… 다 고르면 한 번에 저장돼요.`);
  clearTimeout(xTimer);
  xTimer = setTimeout(flushExpansions, 1500);
}
async function flushExpansions() {
  if (xBusy) { xTimer = setTimeout(flushExpansions, 500); return; }
  xBusy = true;
  try {
    for (const [id, q] of [...xq]) {
      xq.delete(id);
      const list = [...q];
      const ok = await saveGameChange(id, g => {
        const ev = list.map(([n, v]) => applyExpansion(g, n, v.d)).filter(Boolean);
        return ev.length > 1 ? `확장 ${ev.length}개 분류: ${ev.map(e => e.replace(/^확장 '(.*?)' 분류: /, "$1 ")).join(" / ")}` : ev[0] ?? null;
      });
      if (!ok) { for (const [n, v] of list) { const x = xOf(id, n); if (x) x.decision = v.prev; } APP.hooks.route(); } // 실패하면 화면도 되돌린다
      if (xq.size) { showPendingExpansions(); APP.hooks.route(); } // 저장 중에 더 고른 것
    }
  } finally { xBusy = false; }
}

function findOrderIn(g, oid, fallbackIdx) {
  const list = g.orders || [];
  if (oid) {
    const idx = list.findIndex(o => o.id === oid);
    if (idx >= 0) return { o: list[idx], idx };
  }
  return { o: list[fallbackIdx], idx: fallbackIdx };
}

// ---- Side-by-Side Game Comparison ----
export const cmpIds = () => {
  try {
    const ids = JSON.parse(store.get("cmp", "[]"));
    return ids.filter(id => APP.games.some(g => g.id === id));
  } catch {
    return [];
  }
};

export function setCmp(ids) {
  store.set("cmp", JSON.stringify(ids));
  renderCmpBar();
}

export function renderCmpBar() {
  let bar = document.getElementById("cmpbar");
  if (!bar) {
    document.body.insertAdjacentHTML("beforeend", '<div id="cmpbar" class="cmpbar" hidden></div>');
    bar = document.getElementById("cmpbar");
  }
  const n = cmpIds().length;
  bar.hidden = !n;
  document.body.classList.toggle("hascmp", !!n);
  bar.innerHTML = n
    ? `<span class="small">비교 ${n}개</span><button type="button" class="chip primary" data-cmpopen>${n > 1 ? "나란히 보기" : "하나 더 담아 주세요"}</button><button type="button" class="chip" data-cmpclear aria-label="비교 비우기">✕</button>`
    : "";
}

function compareView() {
  const gs = cmpIds().map(id => APP.games.find(g => g.id === id)).filter(Boolean);
  const row = (g, v, best, cls = "") => `<div class="cmprow${best ? " best" : ""}"><span class="cmpn">${esc(g.name_ko)}</span><span class="cmpv ${cls}">${v}</span></div>`;
  const sec = (title, cells) => `<section class="cmpsec"><h3>${title}</h3>${cells}</section>`;
  const prices = gs.map(g => focusPrice(g).price);
  const validPrices = prices.filter(p => p != null);
  const lo = validPrices.length ? Math.min(...validPrices) : null;
  const axes = [...new Set(gs.flatMap(g => (g.analysis?.fit || []).map(f => f.axis)))];
  const score = (g, a) => g.analysis?.fit?.find(f => f.axis === a)?.score ?? null;

  return `<h2 id="drawer-title">나란히 비교</h2>
  <div class="cmphead">${gs.map(g => `<span class="cmpg">${thumb(g, "cthumb")}<button type="button" class="linkbtn" data-open="${esc(g.id)}">${esc(g.name_ko)}</button><button type="button" class="chip" data-cmprm="${esc(g.id)}" aria-label="${esc(g.name_ko)} 빼기">✕</button></span>`).join("")}</div>
  ${gs.length < 2 ? '<p class="small">게임 상세에서 "비교에 담기"로 하나 더 담으면 나란히 볼 수 있어요.</p>' : ""}
  ${sec("가격", gs.map((g, i) => row(g, `${esc(priceText(g))} ${dropPill(g)}`, gs.length > 1 && lo != null && prices[i] === lo)).join(""))}
  ${sec("추천", gs.map(g => row(g, `${recPick(g.analysis)?.level ? `<span class="cmpwho"><span class="small">Claude</span>${recBadge(recPick(g.analysis))}</span>` : ""}${recPick(g.analysis_gemini, g.analysis)?.level ? `<span class="cmpwho"><span class="small">Gemini</span>${recBadge(recPick(g.analysis_gemini, g.analysis))}</span>` : ""}` || "—")).join(""))}
  ${sec("웨이트 · 인원 · 시간", gs.map(g => row(g, esc([g.basic?.weight && `웨이트 ${g.basic.weight}`, g.basic?.players && `${g.basic.players}명`, g.basic?.time_min && `${g.basic.time_min}분`].filter(Boolean).join(" · ") || "—"))).join(""))}
  ${sec("솔로", gs.map(g => row(g, esc(g.solo?.supported === false ? "솔로 없음" : g.solo?.mode || "—"))).join(""))}
  ${axes.length ? sec('나와 맞는 정도 <span class="small">(Claude 기준)</span>', axes.map(a => {
    const sc = gs.map(g => score(g, a));
    const valid = sc.filter(x => x != null);
    const hi = valid.length ? Math.max(...valid) : null;
    return `<div class="cmpax">${esc(a)}</div>` + gs.map((g, i) => row(g, miniBar(sc[i], "cl"), gs.length > 1 && hi != null && sc[i] === hi, "bars")).join("");
  }).join("")) : ""}
  ${sec("한 줄 판단", gs.map(g => row(g, esc(recPick(g.analysis)?.why || g.analysis?.summary?.slice(0, 80) || "—"))).join(""))}`;
}

// ---- Drawer Open / Close / Render ----
const applyDrawerSize = () => {
  const big = store.get("d-big", "0") === "1";
  document.getElementById("drawer").classList.toggle("big", big);
  const b = document.querySelector(".drawer-size");
  if (b) {
    b.setAttribute("aria-pressed", big);
    b.textContent = big ? "옆으로 보기" : "크게 보기";
  }
};

let drawnId = null; // 지금 상세에 그려진 게임 (닫으면 비운다)
export function renderDrawer() {
  if (APP.selected === null && APP.drawerOpen) {
    document.getElementById("drawer-body").innerHTML = compareView();
    renderCmpBar();
    return;
  }
  const g = APP.games.find(x => x.id === APP.selected);
  if (!g) return closeDrawer();
  renderCmpBar();
  // 같은 게임을 다시 그릴 때(저장 직후 등) 펼쳐 둔 접힘과 스크롤 위치를 그대로 둔다
  const body = document.getElementById("drawer-body"), same = drawnId === g.id;
  const opened = same ? [...body.querySelectorAll("details[open] > summary")].map(s => s.textContent) : [];
  const sc = body.closest(".drawer-panel"), top = sc?.scrollTop ?? 0;
  body.innerHTML = detailHtml(g);
  drawnId = g.id;
  if (!same) return;
  body.querySelectorAll("details > summary").forEach(s => { if (opened.includes(s.textContent)) s.parentElement.open = true; });
  if (sc) sc.scrollTop = top;
}

export function openCompare() {
  applyDrawerSize();
  APP.selected = null;
  APP.drawerOpen = true;
  document.getElementById("drawer-body").innerHTML = compareView();
  document.getElementById("drawer").hidden = false;
  pushOverlay("drawer", () => {
    APP.drawerOpen = false;
    document.getElementById("drawer").hidden = true;
  });
  document.querySelector(".drawer-close")?.focus();
}

export function openGame(id) {
  applyDrawerSize();
  if (APP.selected !== id) {
    APP.lens = null; // Reset to smart default lens for the newly opened game
    editingMemoId = null;
    confirmOrderDelKey = null;
  }
  APP.selected = id;
  APP.drawerOpen = true;
  renderDrawer();
  markSeen(id);
  document.getElementById("drawer").hidden = false;
  pushOverlay("drawer", () => {
    APP.drawerOpen = false;
    document.getElementById("drawer").hidden = true;
  });
  document.querySelector(".drawer-close")?.focus();
}

export function closeDrawer() {
  APP.drawerOpen = false;
  drawnId = null;
  document.getElementById("drawer").hidden = true;
  removeOverlay("drawer");
}

// ---- Event Bindings ----
export function initInterestEvents() {
  const interestEl = document.getElementById("interest");
  interestEl.addEventListener("click", e => {
    if (e.target.closest("[data-ifset]")) {
      const p = document.getElementById("i-fields"), b = e.target.closest("[data-ifset]");
      p.hidden = !p.hidden;
      b.setAttribute("aria-expanded", !p.hidden);
      return;
    }
    const fb = e.target.closest("[data-ifield]");
    if (fb) {
      const k = fb.dataset.ifield;
      ifields.has(k) ? ifields.delete(k) : ifields.add(k);
      store.set(fieldKey(), JSON.stringify([...ifields]));
      fb.setAttribute("aria-pressed", ifields.has(k));
      return renderInterestBody();
    }
    const v = e.target.closest("[data-iview]");
    if (v) {
      istate.view = v.dataset.iview;
      store.set("i-view", istate.view);
      return renderInterest();
    }
    if (e.target.closest("[data-ctoggle]")) {
      istate.curateOpen = !istate.curateOpen;
      return renderInterest();
    }
    const cf = e.target.closest("[data-cfilter]");
    if (cf) {
      istate[cf.dataset.cfilter] = cf.dataset.cval;
      istate.pickedId = null;
      return renderInterestBody();
    }
    if (e.target.closest("[data-creset]")) {
      istate.cPlayers = "all";
      istate.cTime = "all";
      istate.cWeight = "all";
      istate.cShelf = "all";
      istate.pickedId = null;
      return renderInterestBody();
    }
    if (e.target.closest("[data-cpick]")) {
      const pool = APP.games.filter(g => g.decision === "보유").filter(passesCuration);
      if (!pool.length) return say("현재 조건에 맞는 보유 게임이 없어요.");
      const others = pool.length > 1 ? pool.filter(g => g.id !== istate.pickedId) : pool;
      const pick = others[Math.floor(Math.random() * others.length)];
      istate.pickedId = pick.id;
      return renderInterestBody();
    }
  });

  interestEl.addEventListener("change", e => {
    if (e.target.id === "o-group") {
      store.set(APP.iscope === "owned" ? "o-group" : "i-group", e.target.value);
      return renderInterestBody();
    }
    if (e.target.id === "i-sort") {
      istate.sort = e.target.value;
      store.set("i-sort", istate.sort);
      return renderInterestBody();
    }
  });

  interestEl.addEventListener("input", e => {
    if (e.target.id === "i-q") {
      istate.q = e.target.value;
      renderInterestBody();
    }
  });

  document.addEventListener("click", e => {
    const o = e.target.closest("[data-open], [data-goto]");
    if (o) {
      e.preventDefault();
      return openGame(o.dataset.open ?? o.dataset.goto);
    }
    if (e.target.closest("[data-dsize]")) {
      store.set("d-big", store.get("d-big", "0") === "1" ? "0" : "1");
      return applyDrawerSize();
    }
    if (e.target.closest("[data-dclose]")) return closeDrawer();

    const a = e.target.closest("[data-addgame]");
    if (a) {
      const name = a.dataset.addgame.trim().slice(0, 60);
      if (name) {
        istate.q = "";
        withToken(() => requestAdd(name, APP.iscope === "owned", a.dataset.addauto === "1"));
      }
      return;
    }
    const h = e.target.closest("[data-reqhide]");
    if (h) {
      store.set("req-hide", JSON.stringify([...hiddenReqs(), h.dataset.reqhide].slice(-50)));
      return renderInterestBody();
    }

    const xa = e.target.closest("[data-xallown]");
    // 나머지 확장 모두 보유로: 한 번에 저장하고, 구매 기록이 없는 것들은 기록 하나로 묶는다
    if (xa) return withToken(() => saveGameChange(xa.dataset.xallown, g => {
      const xs = (g.expansions || []).filter(x => !["보유", "미구매", "방출"].includes(x.decision));
      const bare = xs.filter(x => !(g.orders || []).some(o => coversX(o, x)));
      if (bare.length > 1) (g.orders ??= []).unshift({ id: makeOrderId(), date: TODAY, type: "확장", package: `확장 ${bare.length}종`, includes: bare.map(x => x.name),
        paid_krw: bare.every(x => x.price_krw != null) ? bare.reduce((a, x) => a + x.price_krw, 0) : null, where: null, delivery: null, received: true });
      const ev = xs.map(x => applyExpansion(g, x.name, "보유")).filter(Boolean);
      return ev.length ? `확장 ${ev.length}개 모두 보유로${bare.length > 1 ? ` · 구매 기록 1건(확장 ${bare.length}종)` : ""}` : null;
    }));
    const u = e.target.closest("[data-refresh]");
    if (u) return withToken(() => requestUpdate(u.dataset.refresh));
    const pr = e.target.closest("[data-price]");
    if (pr) return withToken(() => requestPrice(pr.dataset.price));

    const cm = e.target.closest("[data-cmp]");
    if (cm) {
      const id = cm.dataset.cmp, ids = cmpIds();
      setCmp(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id].slice(-4));
      return renderDrawer();
    }
    const cr = e.target.closest("[data-cmprm]");
    if (cr) {
      setCmp(cmpIds().filter(x => x !== cr.dataset.cmprm));
      if (cmpIds().length) openCompare(); else closeDrawer();
      return;
    }
    if (e.target.closest("[data-cmpopen]")) return openCompare();
    if (e.target.closest("[data-cmpclear]")) return setCmp([]);

    // Inline Memo Edit / Save
    const me = e.target.closest("[data-memoedit]");
    if (me) {
      editingMemoId = me.dataset.memoedit;
      renderDrawer();
      document.getElementById("memo-input")?.focus();
      return;
    }
    if (e.target.closest("[data-memocancel]")) {
      editingMemoId = null;
      return renderDrawer();
    }
    const ms = e.target.closest("[data-memosave]");
    if (ms) {
      const val = document.getElementById("memo-input")?.value.trim() || null;
      const id = ms.dataset.memosave;
      return withToken(async () => {
        await saveGameChange(id, g => {
          if ((g.memo || null) === val) return null;
          g.memo = val;
          return val ? "개인 메모 수정" : "개인 메모 삭제";
        }, { skipTimeline: true });
        editingMemoId = null;
        renderDrawer();
      });
    }

    // Sold / Resale Info Save
    const ss = e.target.closest("[data-soldsave]");
    if (ss) {
      const date = document.getElementById("sold-date")?.value || TODAY;
      const raw = document.getElementById("sold-price")?.value.trim() ?? "";
      const price_krw = raw === "" ? null : Math.round(Number(raw));
      if (price_krw != null && !(price_krw >= 0)) return say("판매 금액은 0 이상의 숫자로 입력해 주세요.");
      const note = document.getElementById("sold-note")?.value.trim() || "";
      return withToken(() => saveGameChange(ss.dataset.soldsave, g => {
        g.sold = { date, price_krw, note };
        return `방출 기록 저장 (${price_krw != null ? won(price_krw) : "금액 미입력"})`;
      }));
    }

    // Order Add / Toggle Received / Save / Delete
    const oadd = e.target.closest("[data-oadd]");
    if (oadd) {
      return withToken(() => saveGameChange(oadd.dataset.oadd, g => {
        (g.orders ??= []).unshift({
          id: makeOrderId(),
          date: TODAY,
          type: "본판",
          package: g.name_ko,
          includes: [],
          paid_krw: null,
          installment: 1,
          where: null,
          delivery: null,
          received: g.decision === "보유"
        });
        setFocusPaid(true);
        return "구매 기록 수동 추가";
      }));
    }

    const orecv = e.target.closest("[data-orecv]");
    if (orecv) {
      const rowEl = orecv.closest(".orow");
      const oid = rowEl?.dataset.oid || "";
      const idx = Number(orecv.dataset.orecv);
      return withToken(() => saveGameChange(APP.selected, g => {
        const { o } = findOrderIn(g, oid, idx);
        if (!o) throw new Error("이 구매 기록을 찾지 못했어요.");
        o.received = !o.received;
        return `구매 기록(${o.package ?? o.type}) 수령 상태: ${o.received ? "받음" : "배송 대기"}`;
      }));
    }

    const odel = e.target.closest("[data-odel]");
    if (odel) {
      const rowEl = odel.closest(".orow");
      const oid = rowEl?.dataset.oid || "";
      const idx = Number(odel.dataset.odel);
      const key = `${APP.selected}:${oid || idx}`;
      if (confirmOrderDelKey !== key) {
        confirmOrderDelKey = key;
        return renderDrawer();
      }
      confirmOrderDelKey = null;
      return withToken(() => saveGameChange(APP.selected, g => {
        const found = findOrderIn(g, oid, idx);
        if (!found.o) throw new Error("이 구매 기록을 찾지 못했어요.");
        const label = found.o.package || found.o.type || "항목";
        g.orders.splice(found.idx, 1);
        return `구매 기록 삭제(${label})`;
      }));
    }

    const os = e.target.closest("[data-osave]");
    if (os) {
      const tr = os.closest(".orow");
      const oid = tr.dataset.oid || "";
      const idx = Number(os.dataset.osave);
      const pkg = tr.querySelector('[data-of="package"]')?.value.trim() || "";
      const type = tr.querySelector('[data-of="type"]')?.value || "본판";
      const date = tr.querySelector('[data-of="date"]').value;
      const raw = tr.querySelector('[data-of="paid_krw"]').value.trim();
      const paid = raw === "" ? null : Math.round(Number(raw));
      if (paid != null && !(paid >= 0)) return say("금액은 0 이상의 숫자로 입력해 주세요.");
      const inst = Number(tr.querySelector('[data-of="installment"]').value);
      return withToken(() => saveGameChange(APP.selected, g => {
        const { o } = findOrderIn(g, oid, idx);
        if (!o) throw new Error("저장소에서 이 구매 기록을 찾지 못했어요.");
        o.id ||= makeOrderId();
        const changes = [];
        if (pkg && (o.package ?? "") !== pkg) { changes.push(`패키지 '${pkg}'`); o.package = pkg; }
        if ((o.type ?? "본판") !== type) { changes.push(`구분 ${type}`); o.type = type; }
        if ((o.date ?? "") !== date) { changes.push(`결제일 ${o.date ?? "없음"} → ${date || "없음"}`); o.date = date || null; }
        if ((o.installment ?? 1) !== inst) { changes.push(`결제 ${instLabel({ installment: inst })}`); o.installment = inst; }
        if ((o.paid_krw ?? null) !== paid) { changes.push(`금액 ${won(o.paid_krw)} → ${won(paid)}`); o.paid_krw = paid; }
        return changes.length ? `구매 기록 수정(${o.package ?? o.type}): ${changes.join(", ")}` : null;
      }));
    }
  });

  document.addEventListener("change", e => {
    const t = e.target;
    if (t.matches("[data-decsel]")) return withToken(() => saveDecision(APP.selected, t.value));
    if (t.matches("[data-xsel]")) return withToken(() => queueExpansion(t.dataset.xg, t.dataset.xn, t.value, t));
  });
}
