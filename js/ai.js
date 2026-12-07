// ==========================================================================
// Dual-Lens AI Evaluation (구매 고민 vs 보유·취향) & Token-Saving Prompt/Paste Studio
// ==========================================================================

import {
  APP, OWNED, TODAY, store, esc, won, days, say,
  mergedPlaysForGame, pushOverlay, removeOverlay
} from "./state.js";
import { withToken, saveGameChange, requestUpdate, requestPrice } from "./github.js";

export const REC_CLASS = {
  "강력 추천": "r5", "추천": "r4", "조건부 추천": "r3", "보류": "r2", "비추천": "r1",
  "평생 소장": "r5", "주력 로테이션": "r4", "가끔 별미": "r3", "보류·관망": "r2", "방출 고려": "r1"
};
export const REC_ORDER = ["강력 추천", "추천", "조건부 추천", "보류", "비추천"];
export const KEEP_ORDER = ["평생 소장", "주력 로테이션", "가끔 별미", "보류·관망", "방출 고려"];

export const recBadge = r => {
  const lv = typeof r === "string" ? r : r?.level;
  return lv ? `<span class="rec ${REC_CLASS[lv] || "r2"}">${esc(lv)}</span>` : "";
};

// In Interest tab, if a game has expansion-specific recommendation, prioritize exp_rec
export const recPick = (a, ref = a) =>
  APP.iscope !== "owned" && ref?.exp_rec?.level ? a?.exp_rec : a?.rec;

export const keepPick = a => a?.keep?.level ? a.keep : a?.rec;

const recBoxHtml = r => r?.level
  ? `<div class="recbox">${recBadge(r)}${r.why ? `<span>${esc(r.why)}</span>` : ""}${r.when ? `<span class="recwhen"><b>조건</b> ${esc(r.when)}</span>` : ""}</div>`
  : "";

const buyRecsHtml = a => {
  if (!a?.exp_rec?.level) return recBoxHtml(a?.rec);
  const x = `<div class="reclab">확장 구매${a.exp_rec.target ? ` · ${esc(a.exp_rec.target)}` : ""}</div>${recBoxHtml(a.exp_rec)}`;
  const w = a.rec?.level ? `<div class="reclab">게임 전체 (확장 포함)</div>${recBoxHtml(a.rec)}` : "";
  return APP.iscope === "owned" ? w + x : x + w;
};

// Normalize pros/cons item: supports { title, detail } or compact "제목: 설명" / "한 줄 문장"
export function normReasonItem(x) {
  if (!x) return null;
  if (typeof x === "string") {
    const idx = x.indexOf(":");
    if (idx > 0 && idx <= 22) {
      return { title: x.slice(0, idx).trim(), detail: x.slice(idx + 1).trim() };
    }
    return { title: x.trim(), detail: "" };
  }
  return { title: x.title || x.text || "", detail: x.detail || "" };
}

function renderProsCons(pros, cons, goodLabel = "장점", badLabel = "단점") {
  const pList = (pros || []).map(normReasonItem).filter(Boolean);
  const cList = (cons || []).map(normReasonItem).filter(Boolean);
  if (!pList.length && !cList.length) return "";
  const item = (cls, mark) => x =>
    `<li><span class="mk ${cls}" aria-hidden="true">${mark}</span><span><strong>${esc(x.title)}</strong>${x.detail ? `<span class="xdetail">${esc(x.detail)}</span>` : ""}</span></li>`;
  return `<div class="proscons">
    <div class="pc pc-g"><h4>${esc(goodLabel)}</h4>${pList.length ? `<ul class="reasons detailed">${pList.map(item("g", "+")).join("")}</ul>` : `<p class="none">없음</p>`}</div>
    <div class="pc pc-b"><h4>${esc(badLabel)}</h4>${cList.length ? `<ul class="reasons detailed">${cList.map(item("b", "−")).join("")}</ul>` : `<p class="none">없음</p>`}</div>
  </div>`;
}

function renderFitAxes(fit) {
  if (!fit?.length) return "";
  return `<div class="fitgrid">${fit.map(f => `<div class="fitrow">
    <span class="fk">${esc(f.axis)}</span>
    <span class="fbar" role="img" aria-label="${esc(f.axis)} ${f.score}점 / 5점">${[1, 2, 3, 4, 5].map(n => `<i class="${n <= f.score ? "on s" + f.score : ""}"></i>`).join("")}</span>
    <span class="fs">${f.score}/5</span>
    ${f.note ? `<p class="small fnote">${esc(f.note)}</p>` : ""}
  </div>`).join("")}</div>`;
}

// ---- Automatic Shelf Overlap Hint (Zero-token duplicate position check for Buy Lens) ----
function shelfOverlapHtml(g) {
  if (g.decision === "보유") return "";
  const mechs = new Set(g.basic?.mechanics || []);
  if (!mechs.size) return "";
  const w = g.basic?.weight;
  const overlaps = APP.games
    .filter(x => x.id !== g.id && x.decision === "보유")
    .map(x => {
      const shared = (x.basic?.mechanics || []).filter(m => mechs.has(m));
      const wDiff = w != null && x.basic?.weight != null ? Math.abs(w - x.basic.weight) : 0.5;
      return { x, shared, score: shared.length - (wDiff <= 0.5 ? 0 : 0.4) };
    })
    .filter(o => o.shared.length >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (!overlaps.length) return "";
  return `<div class="tip"><strong>내 책장 중복 체크</strong> 보유 중인 ${overlaps.map(o => `<b>${esc(o.x.name_ko)}</b>(${esc(o.shared.slice(0, 2).join("·"))})`).join(", ")}와 메커니즘이 겹쳐요. 포지션이 다른지 확인해 보세요.</div>`;
}

// ---- Single AI Analysis Renderer (Buy or Own Lens) ----
function singleBuyHtml(a, g) {
  if (!a) return `<p class="none">아직 등록된 평가가 없어요.</p>`;
  return `
    ${buyRecsHtml(a)}
    ${a.summary ? `<p class="fit-sum">${esc(a.summary)}</p>` : ""}
    ${renderFitAxes(a.fit)}
    ${renderProsCons(a.pros, a.cons, "살 만한 이유 (장점)", "망설여지는 점 (단점)")}
    ${a.similar?.length ? `<ul class="similar">${a.similar.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    ${shelfOverlapHtml(g)}
    ${a.buy_tip ? `<p class="tip"><strong>구매 팁</strong> ${esc(a.buy_tip)}</p>` : ""}`;
}

function singleOwnHtml(a) {
  if (!a) return `<p class="none">아직 등록된 보유·취향 평가가 없어요.</p>`;
  const kp = keepPick(a);
  return `
    ${recBoxHtml(kp)}
    ${a.summary ? `<p class="fit-sum">${esc(a.summary)}</p>` : ""}
    ${renderFitAxes(a.fit)}
    ${a.best_with || a.rule_tip || a.exp_tip ? `<div class="own-tips">
      ${a.best_with ? `<div class="own-tip-card"><b>🎯 꺼내기 좋은 상황 · 인원</b>${esc(a.best_with)}</div>` : ""}
      ${a.rule_tip ? `<div class="own-tip-card"><b>📖 오랜만에 꺼낼 때 룰 · 세팅 포인트</b>${esc(a.rule_tip)}</div>` : ""}
      ${a.exp_tip ? `<div class="own-tip-card"><b>🧩 확장 · 모듈 활용 가이드</b>${esc(a.exp_tip)}</div>` : ""}
    </div>` : ""}
    ${renderProsCons(a.pros, a.cons, "내 취향 저격 포인트", "테이블에서 아쉬운 점")}`;
}

// ---- Automatic Client-Side Claude vs Gemini Comparison (No 3rd LLM pass required!) ----
const AIV = [["cmp", "비교"], ["claude", "Claude"], ["gemini", "Gemini"]];
const aiTag = w =>
  w === "gemini" ? `<span class="aitag gm">G</span>`
  : w === "both" ? `<span class="aitag both">둘 다</span>`
  : `<span class="aitag cl">C</span>`;

export const miniBar = (s, who) =>
  `<span class="mbar ${who}" role="img" aria-label="${who === "gm" ? "Gemini" : "Claude"} ${s ?? "없음"}점">${[1, 2, 3, 4, 5].map(n => `<i class="${s && n <= s ? "on" : ""}"></i>`).join("")}</span><span class="fs">${s ?? "–"}</span>`;

function compareModelsHtml(c, m, x = {}, lens = "buy") {
  const pickC = lens === "own" ? keepPick(c) : recPick(c);
  const pickM = lens === "own" ? keepPick(m) : recPick(m, c);
  const fc = new Map((c?.fit || []).map(f => [f.axis, f]));
  const fm = new Map((m?.fit || []).map(f => [f.axis, f]));
  const axes = [...new Set([...fc.keys(), ...fm.keys()])];
  const titles = list => {
    const items = (list || []).map(normReasonItem).filter(Boolean);
    return `<ul class="tlist">${items.map(p => `<li>${esc(p.title)}</li>`).join("") || "<li class='none'>없음</li>"}</ul>`;
  };

  return `
  <div class="vs">
    <div class="vcard cl"><b>Claude</b>${pickC?.level ? recBadge(pickC) : c?.verdict ? `<span class="pill">${esc(c.verdict)}</span>` : `<span class="small">등급 없음</span>`}${pickC?.when ? `<span class="recwhen"><b>조건</b> ${esc(pickC.when)}</span>` : ""}<p>${esc(c?.summary || pickC?.why || "—")}</p></div>
    <div class="vcard gm"><b>Gemini</b>${pickM?.level ? recBadge(pickM) : m?.verdict ? `<span class="pill">${esc(m.verdict)}</span>` : `<span class="small">등급 없음</span>`}${pickM?.when ? `<span class="recwhen"><b>조건</b> ${esc(pickM.when)}</span>` : ""}<p>${esc(m?.summary || pickM?.why || "요약 없음")}</p></div>
  </div>
  ${axes.length && (fc.size && fm.size) ? `<h4 class="aih">항목별 점수 대조</h4><div class="cfit">${axes.map(a => {
    const p = fc.get(a), q = fm.get(a), split = p && q && Math.abs(p.score - q.score) >= 2;
    return `<div class="afrow${split ? " split" : ""}"><span class="fk">${esc(a)}${split ? ` <span class="splitb">의견 갈림</span>` : ""}</span>
      <span class="cbars">${miniBar(p?.score, "cl")}${miniBar(q?.score, "gm")}</span>
      ${split && (p?.note || q?.note) ? `<p class="small cnote">${p?.note ? `${aiTag("claude")} ${esc(p.note)}` : ""}${p?.note && q?.note ? "<br>" : ""}${q?.note ? `${aiTag("gemini")} ${esc(q.note)}` : ""}</p>` : ""}</div>`;
  }).join("")}</div>` : ""}
  ${x?.disputes?.length ? `<h4 class="aih">핵심 쟁점 (교차 검증)</h4><div class="dlist">${x.disputes.map(d => `<div class="dcard"><b>${esc(d.topic)}</b>
    ${d.claude ? `<p>${aiTag("claude")} ${esc(d.claude)}</p>` : ""}${d.gemini ? `<p>${aiTag("gemini")} ${esc(d.gemini)}</p>` : ""}${d.note ? `<p class="small dnote">정리: ${esc(d.note)}</p>` : ""}</div>`).join("")}</div>` : ""}
  ${x?.agree?.length ? `<h4 class="aih">공통 의견</h4><ul class="tlist">${x.agree.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
  ${x?.new_info?.length ? `<h4 class="aih">추가 확인된 정보</h4><ul class="ilist">${x.new_info.map(i => `<li>${aiTag(i.from)}<span>${esc(i.text)}</span><span class="vf ${i.verified ? "ok" : ""}">${i.verified ? "확인됨" : "참고"}</span></li>`).join("")}</ul>` : ""}
  ${(c?.pros?.length || m?.pros?.length) ? `<h4 class="aih">장점 · 단점 한눈에</h4>
  <div class="pcmp">
    <div><span class="pch">${aiTag("claude")} 장점</span>${titles(c?.pros)}</div><div><span class="pch">${aiTag("gemini")} 장점</span>${titles(m?.pros)}</div>
    <div><span class="pch">${aiTag("claude")} 단점</span>${titles(c?.cons)}</div><div><span class="pch">${aiTag("gemini")} 단점</span>${titles(m?.cons)}</div>
  </div>` : ""}`;
}

// ---- Actual Play Experience vs AI Expectation Card (Zero-Token Owned Lens Header) ----
function tasteRealityHtml(g) {
  const ps = mergedPlaysForGame(g);
  const rated = ps.map(p => p.rating).filter(Boolean);
  const avgRating = rated.length
    ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10
    : g.my_rating ? Math.round((g.my_rating / 2) * 10) / 10 : null;
  const totalMin = ps.reduce((a, p) => a + (p.minutes || 0), 0);
  const paid = (g.orders || []).reduce((a, o) => a + (o.paid_krw || 0), 0);
  const costPerPlay = ps.length && paid ? Math.round(paid / ps.length) : null;
  const costPerHour = totalMin >= 30 && paid ? Math.round(paid / (totalMin / 60)) : null;
  const lastDate = ps.at(-1)?.date;
  const aiBuyLevel = g.analysis?.rec?.level || g.analysis_gemini?.rec?.level || g.suggestion;
  const quotes = [...ps].reverse().map(p => p.oneline).filter(Boolean).slice(0, 3);

  let verdictNote = "";
  if (!ps.length) {
    verdictNote = "아직 플레이 기록이 없어요. 첫 판을 돌리고 별점과 한줄평을 남기면 내 실제 취향과 AI 예상을 비교해 드려요.";
  } else if (avgRating != null) {
    verdictNote = avgRating >= 4.5 ? "내 취향 대성공! 책장 핵심 주력작이에요."
      : avgRating >= 3.8 ? "만족스러운 플레이 경험을 주고 있어요."
      : avgRating >= 3.0 ? "무난하지만 상황에 따라 호불호가 있어요."
      : "기대보다 아쉬웠어요. 다른 인원·모듈로 해 보거나 방출을 고민해 볼 만해요.";
  }

  return `<div class="taste-reality">
    <div class="tr-head">
      <strong>📊 내 실제 체감 & 가성비</strong>
      ${aiBuyLevel ? `<span class="small">구매 전 AI 예상: ${recBadge(aiBuyLevel)}</span>` : ""}
    </div>
    <div class="stiles">
      <div class="stile"><span class="k">내 평균 별점</span><b>${avgRating != null ? `★ ${avgRating} / 5` : "미평가"}</b></div>
      <div class="stile"><span class="k">누적 플레이</span><b>${ps.length}회${totalMin ? ` · ${Math.round(totalMin / 60 * 10) / 10}시간` : ""}</b></div>
      <div class="stile"><span class="k">마지막 플레이</span><b>${lastDate ? (days(lastDate) === 0 ? "오늘" : `${-days(lastDate)}일 전`) : "첫 플레이 전"}</b></div>
      <div class="stile"><span class="k">1회당 비용</span><b>${costPerPlay != null ? won(costPerPlay) : "—"}</b></div>
      <div class="stile"><span class="k">1시간당 비용</span><b>${costPerHour != null ? won(costPerHour) : "—"}</b></div>
      <div class="stile"><span class="k">체감 진단</span><b>${!ps.length ? "미플레이" : avgRating >= 4.2 ? "취향 적중" : avgRating >= 3.2 ? "양호" : avgRating != null ? "재검토" : "기록 중"}</b></div>
    </div>
    ${verdictNote ? `<p class="small" style="margin:0">${esc(verdictNote)}</p>` : ""}
    ${quotes.length ? `<ul class="tr-quotes">${quotes.map(q => `<li>“${esc(q)}”</li>`).join("")}</ul>` : ""}
  </div>`;
}

// ---- Default Lens Selection: Buy vs Own ----
export function activeLensFor(g) {
  if (APP.lens === "buy" || APP.lens === "own") return APP.lens;
  const shoppingExp = (g.expansions || []).some(x => x.decision === "구매예정" || x.decision === "보류");
  if (g.decision === "보유" && (APP.iscope === "owned" || !shoppingExp)) return "own";
  return "buy";
}

function legacyReasonsHtml(g) {
  if (!g.reasons?.length) return "";
  const col = (title, cls, mark, list) =>
    `<div class="pc pc-${cls}"><h4>${title}</h4>${list.length
      ? `<ul class="reasons">${list.map(r => `<li><span class="mk ${cls}" aria-hidden="true">${mark}</span><span>${r.scope ? `<span class="scope">${esc(r.scope)}</span>` : ""}${esc(r.text)}</span></li>`).join("")}</ul>`
      : `<p class="none">없음</p>`}</div>`;
  return `<div class="proscons">
    ${col("추천 이유", "g", "+", g.reasons.filter(r => r.good))}
    ${col("비추 이유", "b", "−", g.reasons.filter(r => !r.good))}
  </div>`;
}

// ---- Main Evaluation Section in Game Detail ----
export function evaluationSectionHtml(g) {
  const lens = activeLensFor(g);
  const v = store.get("ai-view", "cmp");

  const header = `<div class="lens-bar">
    <div class="lens-tabs" role="group" aria-label="평가 관점">
      <button type="button" data-lens="buy" aria-pressed="${lens === "buy"}">🛒 구매 고민 평가</button>
      <button type="button" data-lens="own" aria-pressed="${lens === "own"}">🎲 보유 · 내 취향</button>
    </div>
    <button type="button" class="chip ai-btn fchip" data-aistudio="${esc(g.id)}" data-studiolens="${lens}">✨ AI 평가 입력 · 프롬프트</button>
  </div>`;

  if (lens === "buy") {
    const c = g.analysis, m = g.analysis_gemini;
    let body = "";
    if (c && m) {
      body = `<div class="ai" data-v="${v}">
        <div class="ai-head"><h4>Claude · Gemini 구매 의견</h4><div class="mseg" role="group" aria-label="AI 선택">${AIV.map(([k, t]) => `<button type="button" data-aiv="${k}" aria-pressed="${k === v}">${t}</button>`).join("")}</div></div>
        <div class="ai-cmp">${compareModelsHtml({ ...c, verdict: c.verdict || g.suggestion }, m, g.compare || {}, "buy")}${shelfOverlapHtml(g)}${c.buy_tip || m.buy_tip ? `<p class="tip"><strong>구매 팁</strong> ${esc(c.buy_tip || m.buy_tip)}</p>` : ""}</div>
        <div class="ai-claude">${singleBuyHtml(c, g)}</div>
        <div class="ai-gemini">${singleBuyHtml(m, g)}</div>
      </div>`;
    } else if (c || m) {
      const who = c ? "Claude" : "Gemini";
      body = `<div class="ai-head" style="margin-bottom:8px"><h4>${who}의 구매 판단</h4><span class="small">다른 AI 교차검증은 [✨ AI 평가 입력]으로 토큰 없이 추가할 수 있어요</span></div>${singleBuyHtml(c || m, g)}`;
    } else if (g.reasons?.length) {
      body = legacyReasonsHtml(g) + shelfOverlapHtml(g);
    } else {
      body = `<div class="empty-eval">
        <p>아직 구매 고민 평가가 없어요. 프롬프트를 복사해 Claude·Gemini 웹에 붙여넣으면 API 토큰 소모 없이 30초 만에 채울 수 있어요.</p>
        <button type="button" class="chip primary fchip" data-aistudio="${esc(g.id)}" data-studiolens="buy">✨ 구매 고민 프롬프트 복사하기</button>
      </div>${shelfOverlapHtml(g)}`;
    }
    return `<section>${header}${body}</section>`;
  }

  // Owned / Taste & Table Lens
  const oc = g.own_analysis, om = g.own_analysis_gemini;
  let ownBody = tasteRealityHtml(g);

  if (oc && om) {
    ownBody += `<div class="ai" data-v="${v}">
      <div class="ai-head"><h4>보유 · 취향 AI 분석</h4><div class="mseg" role="group" aria-label="AI 선택">${AIV.map(([k, t]) => `<button type="button" data-aiv="${k}" aria-pressed="${k === v}">${t}</button>`).join("")}</div></div>
      <div class="ai-cmp">${compareModelsHtml(oc, om, g.own_compare || {}, "own")}</div>
      <div class="ai-claude">${singleOwnHtml(oc)}</div>
      <div class="ai-gemini">${singleOwnHtml(om)}</div>
    </div>`;
  } else if (oc || om) {
    const who = oc ? "Claude" : "Gemini";
    ownBody += `<div class="ai-head" style="margin-bottom:8px"><h4>${who}의 보유 · 취향 가이드</h4></div>${singleOwnHtml(oc || om)}`;
  } else {
    ownBody += `<div class="empty-eval">
      <p><strong>보유 게임 전용 평가</strong>(소장 가치 · 꺼내기 좋은 상황 · 오랜만에 할 때 룰 포인트 · 확장 투입 가이드)가 아직 없어요. 내 플레이 기록을 반영한 초경량 프롬프트로 바로 만들어 보세요!</p>
      <button type="button" class="chip primary fchip" data-aistudio="${esc(g.id)}" data-studiolens="own">✨ 내 취향·활용 평가 만들기 (토큰 절약)</button>
    </div>`;
    if (g.analysis || g.analysis_gemini) {
      ownBody += `<details class="foldsec" style="margin-top:8px"><summary>구매 당시에 받았던 AI 분석 참고하기</summary>${singleBuyHtml(g.analysis || g.analysis_gemini, g)}</details>`;
    }
  }
  return `<section>${header}${ownBody}</section>`;
}

// ==========================================================================
// Token-Saving AI Prompt Generator & Paste-JSON Importer Studio (#ai-modal)
// ==========================================================================

const studioState = {
  gameId: null,
  tab: "paste",         // "paste" | "guide"
  lens: "buy",          // "buy" | "own" | "exp"
  style: "compact",     // "compact" (75% token save) | "delta" (80% save 2nd AI) | "full"
  provider: "claude"    // "claude" | "gemini"
};

function buildTasteContext(excludeId) {
  // Summarize user's top-rated played games & owned shelf in ~120 tokens instead of sending whole games.json!
  const byGame = new Map();
  for (const p of APP.plays) {
    if (!p.rating) continue;
    const cur = byGame.get(p.game) || { sum: 0, n: 0 };
    cur.sum += p.rating;
    cur.n++;
    byGame.set(p.game, cur);
  }
  const loved = [...byGame.entries()]
    .map(([name, v]) => ({ name, avg: Math.round(v.sum / v.n * 10) / 10, n: v.n }))
    .filter(x => x.avg >= 4)
    .sort((a, b) => b.avg - a.avg || b.n - a.n)
    .slice(0, 6)
    .map(x => `${x.name}(★${x.avg})`);

  const ownedNames = APP.games
    .filter(g => g.id !== excludeId && g.decision === "보유")
    .slice(0, 22)
    .map(g => g.name_ko);

  return [
    "내 기본 선호: 솔로(1인) 완성도 중시, 중간~고난도(웨이트 2.5~4.2) 전략/테마 선호, 한국어 정발판 기준.",
    loved.length ? `내 고평점 플레이작: ${loved.join(", ")}` : "",
    ownedNames.length ? `현재 보유 게임: ${ownedNames.join(", ")}` : ""
  ].filter(Boolean).join("\n");
}

export function buildAiPrompt(g, lens = studioState.lens, style = studioState.style) {
  const b = g.basic || {};
  const ed = (g.editions || []).map(e => `${e.name}(${e.price_krw ? won(e.price_krw) : "가격미정"}${e.availability ? ", " + e.availability : ""})`).join(", ") || "정발 정보 없음";
  const exps = (g.expansions || []).map(x => `${x.name}[${x.decision || "미분류"}${x.price_krw ? ", " + won(x.price_krw) : ""}]`).join(", ") || "없음";
  const funds = (g.fundings || []).filter(f => f.korean).map(f => `${f.platform} ${f.status}(${f.start || "?"}~${f.end || "?"})`).join(", ");
  const ps = mergedPlaysForGame(g);
  const rated = ps.map(p => p.rating).filter(Boolean);
  const avg = rated.length ? Math.round(rated.reduce((a, x) => a + x, 0) / rated.length * 10) / 10 : null;
  const quotes = ps.map(p => p.oneline).filter(Boolean).slice(-3);

  const gameBrief = [
    `게임: ${g.name_ko} (${g.name_en || ""})`,
    `기본: 인원 ${b.players || "?"}명(베스트 ${b.best_players || "?"}), ${b.time_min || "?"}분, 웨이트 ${b.weight ?? "?"}/5, BGG ${b.bgg_rating ?? "?"}(${b.bgg_rank ? b.bgg_rank + "위" : "순위없음"})`,
    `솔로: ${g.solo?.supported ? (g.solo.mode || "지원") : "미지원"} ${g.solo?.notes ? "· " + g.solo.notes : ""}`,
    `메커니즘: ${(b.mechanics || []).join(", ") || "미상"}`,
    `한국어판: ${ed}${funds ? ` / 펀딩: ${funds}` : ""}`,
    `확장: ${exps}`
  ].join("\n");

  const taste = buildTasteContext(g.id);

  // Mode 3: Ultra-low-token 2nd-AI Delta verification prompt
  if (style === "delta") {
    const baseObj = lens === "own" ? (g.own_analysis || g.analysis) : (g.analysis || g.analysis_gemini);
    const baseCompact = baseObj ? JSON.stringify({
      rec: baseObj.keep || baseObj.exp_rec || baseObj.rec,
      summary: baseObj.summary,
      fit: (baseObj.fit || []).map(f => `${f.axis}:${f.score}`),
      pros: (baseObj.pros || []).map(p => normReasonItem(p)?.title),
      cons: (baseObj.cons || []).map(p => normReasonItem(p)?.title)
    }) : "(아직 1차 평가 없음)";
    return `[역할] 보드게임 교차검증 리뷰어 (토큰 절약 Delta 모드)
아래 게임 정보와 1차 AI 평가를 보고, 처음부터 길게 다시 쓰지 말고 내 취향 기준으로 **독립 점수 + 의견이 다른 쟁점**만 압축 JSON 코드블록 하나로 답해줘. 설명 문장 금지, 오직 JSON만 출력.

${gameBrief}
${taste}
1차 평가 요약: ${baseCompact}

출력 JSON 스키마 (각 문자열은 45자 이내로 핵심만!):
\`\`\`json
{
  "${lens === "own" ? "keep" : "rec"}": { "level": "${lens === "own" ? "평생 소장|주력 로테이션|가끔 별미|보류·관망|방출 고려" : "강력 추천|추천|조건부 추천|보류|비추천"}", "why": "한 줄 결론", "when": "조건 한 줄" },
  "summary": "1차 평가와 비교한 내 관점 핵심 요약 (70자 이내)",
  "fit": [
    ${lens === "own"
      ? `{ "axis": "취향 적중", "score": 4, "note": "짧은 이유" }, { "axis": "세팅·룰 편의", "score": 3, "note": "" }, { "axis": "솔로 손맛", "score": 5, "note": "" }, { "axis": "리플레이성", "score": 4, "note": "" }, { "axis": "확장 체감", "score": 4, "note": "" }`
      : `{ "axis": "솔로 완성도", "score": 4, "note": "짧은 이유" }, { "axis": "전략·깊이", "score": 4, "note": "" }, { "axis": "가성비·구성", "score": 3, "note": "" }, { "axis": "리플레이성", "score": 4, "note": "" }, { "axis": "대체 불가성", "score": 4, "note": "" }`}
  ],
  "pros": ["핵심장점1: 이유", "핵심장점2: 이유"],
  "cons": ["핵심단점1: 이유", "핵심단점2: 이유"],
  "disputes": [{ "topic": "1차 평가와 다른 점", "gemini": "내 의견", "note": "판단 기준" }]
}
\`\`\``;
  }

  // Owned / Taste & Table Lens Prompt
  if (lens === "own") {
    const playCtx = ps.length
      ? `내 실제 플레이: ${ps.length}회, 평균 별점 ${avg ? "★" + avg + "/5" : "미입력"}${quotes.length ? `, 내 한줄평: "${quotes.join(" / ")}"` : ""}`
      : "내 실제 플레이: 아직 0회 (보유 중, 첫 플레이 전)";
    const lenRule = style === "compact"
      ? "토큰 절약을 위해 모든 문자열은 간결한 단문(summary 80자, note 35자, 장단점 각 3개 이내)으로 작성하고 JSON 외 다른 말은 절대 쓰지 마."
      : "내 취향과 실제 테이블 활용에 실질적인 도움이 되게 구체적으로 작성하고 JSON 코드블록 하나만 출력해.";
    return `[역할] 이미 보유 중인 보드게임의 '내 취향 궁합 & 테이블 활용·소장 가치' 분석가
구매 여부가 아니라 **이미 내 책장에 있는 게임**으로서 내 취향 적합도, 꺼내기 좋은 상황, 오랜만에 할 때 룰/세팅 포인트, 확장 투입 타이밍, 소장 vs 방출 등급을 평가해줘.
${lenRule}

${gameBrief}
${playCtx}
${taste}

출력 JSON 스키마:
\`\`\`json
{
  "keep": { "level": "평생 소장|주력 로테이션|가끔 별미|보류·관망|방출 고려 중 택1", "why": "소장 판단 핵심 이유", "when": "방출하거나 더 자주 꺼낼 조건" },
  "summary": "내 취향과의 궁합 총평",
  "fit": [
    { "axis": "취향 적중", "score": 4, "note": "이유" },
    { "axis": "세팅·룰 편의", "score": 3, "note": "이유" },
    { "axis": "솔로 손맛", "score": 4, "note": "이유" },
    { "axis": "리플레이성", "score": 4, "note": "이유" },
    { "axis": "확장 체감", "score": 3, "note": "이유" }
  ],
  "best_with": "추천 인원·상황 (예: 평일 밤 1인 솔플, 전략 좋아하는 2~3인 등)",
  "rule_tip": "오랜만에 꺼낼 때 헷갈리기 쉬운 핵심 에러플·세팅 포인트",
  "exp_tip": "보유/출시 확장을 첫 판부터 넣을지, 숙련 후 넣을지 가이드",
  "pros": ["매력1: 설명", "매력2: 설명", "매력3: 설명"],
  "cons": ["아쉬운점1: 설명", "아쉬운점2: 설명"]
}
\`\`\``;
  }

  // Buy / Expansion Shopping Lens Prompt
  const isExp = lens === "exp";
  const lenRule = style === "compact"
    ? "토큰 절약을 위해 JSON 외 인사말을 일절 쓰지 말고, summary 80자 이내, 각 note 35자 이내, pros/cons 각 3개(" + '"제목: 핵심설명"' + " 형식)로 압축해 출력해."
    : "내 보유 게임과의 중복 여부, 가격·정발 타이밍을 꼼꼼히 짚어 JSON 코드블록 하나만 출력해.";

  return `[역할] 보드게임 ${isExp ? "확장팩 추가 구매" : "신규 구매"} 의사결정 어드바이저
내 취향과 현재 보유 게임 목록을 고려해 **지금 돈을 주고 살 가치가 있는지(구매 판단)** 평가해줘.
${lenRule}

${gameBrief}
${taste}

출력 JSON 스키마:
\`\`\`json
{
  ${isExp ? `"exp_rec": { "level": "강력 추천|추천|조건부 추천|보류|비추천 중 택1", "target": "평가 대상 확장명", "why": "확장 구매 결론", "when": "사야 할 조건" },` : ""}
  "rec": { "level": "강력 추천|추천|조건부 추천|보류|비추천 중 택1", "why": "한 줄 구매 결론", "when": "구매 추천 조건 (가격·인원·판본 등)" },
  "summary": "구매 관점 핵심 요약",
  "fit": [
    { "axis": "솔로 완성도", "score": 4, "note": "이유" },
    { "axis": "전략·깊이", "score": 4, "note": "이유" },
    { "axis": "가성비·구성", "score": 3, "note": "이유" },
    { "axis": "리플레이성", "score": 4, "note": "이유" },
    { "axis": "대체 불가성", "score": 4, "note": "내 보유작 대비 차별점" }
  ],
  "pros": ["살 이유1: 핵심 설명", "살 이유2: 핵심 설명", "살 이유3: 핵심 설명"],
  "cons": ["망설일 점1: 핵심 설명", "망설일 점2: 핵심 설명"],
  "similar": ["내 보유작 또는 유사작과의 포지션 비교 한 줄"],
  "buy_tip": "펀딩 vs 리테일, 필수 확장, 적정 매수가 등 구매 팁"
}
\`\`\``;
}

// Parse pasted AI text (tolerates markdown ```json fences, surrounding prose, trailing commas)
export function parseAiPaste(raw) {
  const txt = String(raw ?? "").trim();
  if (!txt) throw new Error("붙여넣은 내용이 없어요.");
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  let body = fenced ? fenced[1].trim() : txt;
  const first = body.indexOf("{"), last = body.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("JSON 중괄호({ ... })를 찾지 못했어요. AI 답변 전체를 그대로 붙여넣어 주세요.");
  body = body.slice(first, last + 1).replace(/,\s*([}\]])/g, "$1");
  let obj;
  try {
    obj = JSON.parse(body);
  } catch (e) {
    throw new Error(`JSON 형식이 조금 깨져 있어요 (${e.message}). 코드블록 전체를 다시 복사해 주세요.`);
  }
  if (Array.isArray(obj.pros)) obj.pros = obj.pros.map(normReasonItem).filter(Boolean);
  if (Array.isArray(obj.cons)) obj.cons = obj.cons.map(normReasonItem).filter(Boolean);
  obj.checked = TODAY;
  return obj;
}

export function openAiStudio(gameId, initialLens) {
  const g = APP.games.find(x => x.id === gameId);
  if (!g) return;
  studioState.gameId = gameId;
  studioState.lens = initialLens || activeLensFor(g);
  // If 1st AI already exists for this lens and 2nd doesn't, preselect Gemini + delta!
  const hasCl = studioState.lens === "own" ? !!g.own_analysis : !!g.analysis;
  const hasGm = studioState.lens === "own" ? !!g.own_analysis_gemini : !!g.analysis_gemini;
  if (hasCl && !hasGm) {
    studioState.provider = "gemini";
    studioState.style = "delta";
  } else {
    studioState.provider = "claude";
    studioState.style = "compact";
  }
  renderAiStudio();
  document.getElementById("ai-modal").hidden = false;
  pushOverlay("ai-modal", () => {
    document.getElementById("ai-modal").hidden = true;
  });
}

export function closeAiStudio() {
  document.getElementById("ai-modal").hidden = true;
  removeOverlay("ai-modal");
}

function renderAiStudio() {
  const g = APP.games.find(x => x.id === studioState.gameId);
  const box = document.getElementById("ai-studio-body");
  if (!g || !box) return;
  const promptText = buildAiPrompt(g, studioState.lens, studioState.style);

  box.innerHTML = `<div class="ai-studio">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <h2>✨ AI 평가 도우미 · ${esc(g.name_ko)}</h2>
    </div>
    <div class="mseg" role="group" aria-label="방식 선택" style="justify-self:start">
      <button type="button" data-aitab="paste" aria-pressed="${studioState.tab === "paste"}">📋 복붙으로 채우기 (API 토큰 0)</button>
      <button type="button" data-aitab="guide" aria-pressed="${studioState.tab === "guide"}">⚡ 맥미니 · 토큰 절약 설정</button>
    </div>

    ${studioState.tab === "paste" ? `
      <div class="studio-box">
        <div class="studio-row">
          <span class="studio-lbl">1. 평가 목적</span>
          <div class="mseg">
            <button type="button" data-ailens="buy" aria-pressed="${studioState.lens === "buy"}">🛒 구매 고민</button>
            <button type="button" data-ailens="own" aria-pressed="${studioState.lens === "own"}">🎲 보유 · 내 취향</button>
            ${g.expansions?.length ? `<button type="button" data-ailens="exp" aria-pressed="${studioState.lens === "exp"}">🧩 확장 구매</button>` : ""}
          </div>
        </div>
        <div class="studio-row">
          <span class="studio-lbl">2. 프롬프트</span>
          <div class="mseg">
            <button type="button" data-aistyle="compact" aria-pressed="${studioState.style === "compact"}">⚡ 초경량 (토큰 75%↓)</button>
            <button type="button" data-aistyle="delta" aria-pressed="${studioState.style === "delta"}">⚖️ 2차 교차검증 (Delta)</button>
            <button type="button" data-aistyle="full" aria-pressed="${studioState.style === "full"}">🔍 상세</button>
          </div>
        </div>
        <div class="studio-row">
          <button type="button" class="chip primary" data-aicopy>📋 맞춤 프롬프트 복사하기</button>
          <span class="small">내 보유작·선호도·이 게임 가격만 딱 압축(${promptText.length.toLocaleString()}자)했어요.</span>
        </div>
        <details>
          <summary class="small">생성된 프롬프트 미리보기</summary>
          <pre class="prompt-pre">${esc(promptText)}</pre>
        </details>
      </div>

      <div class="studio-box">
        <div class="studio-row">
          <span class="studio-lbl">3. 저장 위치</span>
          <div class="mseg">
            <button type="button" data-aiprov="claude" aria-pressed="${studioState.provider === "claude"}">Claude 의견으로 저장</button>
            <button type="button" data-aiprov="gemini" aria-pressed="${studioState.provider === "gemini"}">Gemini 의견으로 저장</button>
          </div>
        </div>
        <textarea id="ai-paste-in" class="ai-paste" placeholder="Claude 웹 또는 Gemini 웹에 프롬프트를 붙여넣고 받은 JSON 응답을 통째로 여기에 붙여넣어 주세요. (코드블록 기호가 섞여 있어도 자동으로 인식해요)"></textarea>
        <div class="studio-row" style="justify-content:flex-end">
          <button type="button" class="chip" data-aiclose>취소</button>
          <button type="button" class="chip primary" data-aisave>정리함에 바로 저장</button>
        </div>
      </div>
    ` : `
      <div class="studio-box">
        <strong>맥미니 자동 요청 보내기</strong>
        <p class="small" style="margin:0">맥미니 워커가 켜져 있다면 아래 버튼으로 백그라운드 조사를 요청할 수 있어요.</p>
        <div class="studio-row">
          <button type="button" class="chip" data-aiworker="update">🔄 전체 정보 업데이트 요청</button>
          ${g.editions?.length ? `<button type="button" class="chip" data-aiworker="price">💰 가격만 확인 (Gemini 저토큰)</button>` : ""}
        </div>
      </div>
      <div class="studio-box">
        <strong>💡 토큰을 80% 이상 아끼는 운영 팁</strong>
        <ol class="guide-list">
          <li><b>평소엔 '복붙 탭' 활용 (추가 비용 0원)</b>: Claude Pro / Gemini 웹 채팅에 [⚡ 초경량 프롬프트]를 붙여넣으면 API 토큰을 전혀 쓰지 않고도 내 보유작 중복 체크까지 반영된 깔끔한 카드가 만들어져요.</li>
          <li><b>두 번째 AI는 'Delta 교차검증'으로</b>: 두 AI에게 똑같은 장문 조사를 시키지 말고, 1차는 Claude로 만든 뒤 2차 Gemini에는 [⚖️ 2차 교차검증] 프롬프트를 쓰면 다른 의견만 짧게 답해 토큰이 1/5로 줄어요.</li>
          <li><b>3번째 대조(compare) 호출 생략 가능</b>: 이제 앱 화면이 Claude와 Gemini의 점수 차이(2점 이상 갈림)와 장단점을 브라우저에서 자동으로 비교해 주므로, 맥미니 스크립트에서 3번째 대조용 LLM 호출을 꺼도 비교 탭이 그대로 작동해요.</li>
          <li><b>맥미니 스크립트 최적화 포인트</b>: 워커에 <code>games.json</code> 전체를 넣지 말고 대상 게임 1개 객체 + 보유 게임 이름 배열만 전달하고, 요청에 추가된 <code>"compact": true</code>와 <code>"lens": "buy"|"own"</code> 필드를 읽도록 분기하면 API 토큰이 70% 이상 절약됩니다.</li>
        </ol>
      </div>
    `}
  </div>`;
}

export function initAiEvents() {
  document.addEventListener("click", async e => {
    const aiv = e.target.closest("[data-aiv]");
    if (aiv) {
      const box = aiv.closest(".ai");
      box.dataset.v = aiv.dataset.aiv;
      store.set("ai-view", aiv.dataset.aiv);
      box.querySelectorAll("[data-aiv]").forEach(x => x.setAttribute("aria-pressed", x === aiv));
      return;
    }

    const lensBtn = e.target.closest("[data-lens]");
    if (lensBtn) {
      APP.lens = lensBtn.dataset.lens;
      APP.hooks.renderDrawer();
      return;
    }

    const openBtn = e.target.closest("[data-aistudio]");
    if (openBtn) {
      openAiStudio(openBtn.dataset.aistudio, openBtn.dataset.studiolens);
      return;
    }

    if (e.target.closest("[data-aiclose]")) {
      closeAiStudio();
      return;
    }

    const tabBtn = e.target.closest("[data-aitab]");
    if (tabBtn) {
      studioState.tab = tabBtn.dataset.aitab;
      renderAiStudio();
      return;
    }

    const slens = e.target.closest("[data-ailens]");
    if (slens) {
      studioState.lens = slens.dataset.ailens;
      renderAiStudio();
      return;
    }

    const sstyle = e.target.closest("[data-aistyle]");
    if (sstyle) {
      studioState.style = sstyle.dataset.aistyle;
      renderAiStudio();
      return;
    }

    const sprov = e.target.closest("[data-aiprov]");
    if (sprov) {
      studioState.provider = sprov.dataset.aiprov;
      renderAiStudio();
      return;
    }

    if (e.target.closest("[data-aicopy]")) {
      const g = APP.games.find(x => x.id === studioState.gameId);
      if (!g) return;
      const text = buildAiPrompt(g, studioState.lens, studioState.style);
      try {
        await navigator.clipboard.writeText(text);
        say("프롬프트를 복사했어요! Claude나 Gemini 채팅창에 붙여넣어 보세요.");
      } catch {
        const pre = document.querySelector("#ai-studio-body .prompt-pre");
        if (pre) {
          pre.closest("details").open = true;
          const range = document.createRange();
          range.selectNodeContents(pre);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
        say("아래 미리보기 상자의 텍스트를 복사해 주세요.");
      }
      return;
    }

    const workerBtn = e.target.closest("[data-aiworker]");
    if (workerBtn) {
      const id = studioState.gameId;
      const kind = workerBtn.dataset.aiworker;
      closeAiStudio();
      if (kind === "price") withToken(() => requestPrice(id));
      else withToken(() => requestUpdate(id, studioState.lens === "own" ? "own" : "buy"));
      return;
    }

    if (e.target.closest("[data-aisave]")) {
      const raw = document.getElementById("ai-paste-in")?.value;
      let parsed;
      try {
        parsed = parseAiPaste(raw);
      } catch (err) {
        say(err.message);
        return;
      }
      const id = studioState.gameId;
      const isOwn = studioState.lens === "own";
      const isGm = studioState.provider === "gemini";
      const disputes = parsed.disputes;
      delete parsed.disputes;

      withToken(async () => {
        const ok = await saveGameChange(id, g => {
          if (isOwn) {
            const field = isGm ? "own_analysis_gemini" : "own_analysis";
            g[field] = { ...(g[field] || {}), ...parsed };
            if (Array.isArray(disputes) && disputes.length) {
              g.own_compare = { ...(g.own_compare || {}), disputes, checked: TODAY };
            }
            return `${isGm ? "Gemini" : "Claude"} 보유·취향 평가 업데이트`;
          } else {
            const field = isGm ? "analysis_gemini" : "analysis";
            g[field] = { ...(g[field] || {}), ...parsed };
            if (Array.isArray(disputes) && disputes.length) {
              g.compare = { ...(g.compare || {}), disputes, checked: TODAY };
            }
            return `${isGm ? "Gemini" : "Claude"} ${studioState.lens === "exp" ? "확장 " : ""}구매 평가 업데이트`;
          }
        });
        if (ok) {
          APP.lens = isOwn ? "own" : "buy";
          closeAiStudio();
          APP.hooks.renderDrawer();
        }
      });
    }
  });
}
