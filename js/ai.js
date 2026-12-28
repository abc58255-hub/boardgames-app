// ==========================================================================
// Dual-Lens AI Evaluation (구매 고민 vs 보유·취향) & Token-Saving Prompt/Paste Studio
// ==========================================================================

import {
  APP, OWNED, TODAY, store, esc, won, days, say,
  mergedPlaysForGame, pushOverlay, removeOverlay, nz
} from "./state.js";
import { withToken, saveGameChange, requestUpdate, requestPrice } from "./github.js";
import { shownPrice } from "./money.js";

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
  const aiBuyLevel = g.analysis?.rec?.level || g.analysis_gemini?.rec?.level;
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
      ${aiBuyLevel ? `<span class="small">AI 게임 전체 의견: ${recBadge(aiBuyLevel)}</span>` : ""}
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
      body = `<div class="ai-head" style="margin-bottom:8px"><h4>${who}의 구매 판단</h4><span class="small">다른 AI 의견은 [✨ AI 평가 입력]에서 웹 채팅 답을 붙여 넣어 추가할 수 있어요</span></div>${singleBuyHtml(c || m, g)}`;
    } else if (g.reasons?.length) {
      body = legacyReasonsHtml(g) + shelfOverlapHtml(g);
    } else {
      body = `<div class="empty-eval">
        <p>아직 구매 고민 평가가 없어요. [정보 업데이트]로 맥미니에 맡기거나, 프롬프트를 복사해 Claude·Gemini 웹 채팅에 붙여 넣고 답을 다시 붙여 넣으면 채워져요.</p>
        <button type="button" class="chip primary fchip" data-aistudio="${esc(g.id)}" data-studiolens="buy">✨ 구매 고민 프롬프트 복사하기</button>
      </div>${shelfOverlapHtml(g)}`;
    }
    return `<section>${header}${body}</section>`;
  }

  // Owned / Taste & Table Lens
  const oc = g.own_analysis, om = g.own_analysis_gemini;
  let ownBody = tasteRealityHtml(g);
  // 맥미니 업데이트가 쓰는 analysis.rec = 확장까지 포함한 게임 전체 의견 → 보유 관점에서 항상 보인다
  const whole = [[g.analysis?.rec, "Claude"], [g.analysis_gemini?.rec, "Gemini"]].filter(([r]) => r?.level);
  if (whole.length) ownBody += `<div class="ai-head" style="margin:4px 0 6px"><h4>AI 게임 전체 의견 (확장 포함)</h4></div>${whole.map(([r, who]) => `<div class="reclab">${who}</div>${recBoxHtml(r)}`).join("")}`;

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
      <p><strong>보유 게임 활용 평가</strong>(소장 등급 · 꺼내기 좋은 상황 · 오랜만에 할 때 룰 포인트 · 확장 넣는 시점)는 아직 없어요. 내 플레이 기록을 넣은 프롬프트를 웹 채팅에 붙여 넣어 만들 수 있어요.</p>
      <button type="button" class="chip primary fchip" data-aistudio="${esc(g.id)}" data-studiolens="own">✨ 보유 활용 평가 만들기</button>
    </div>`;
    if (g.analysis || g.analysis_gemini) {
      ownBody += `<details class="foldsec" style="margin-top:8px"><summary>AI 분석 자세히 (장단점 · 항목별 점수)</summary>${singleBuyHtml(g.analysis || g.analysis_gemini, g)}</details>`;
    }
  }
  return `<section>${header}${ownBody}</section>`;
}

// ==========================================================================
// AI 평가 도우미: 프롬프트를 한 번 복사해 Claude·Gemini 웹 채팅에 붙여 넣고, 받은 답을 다시 붙여 넣는다.
// 맥미니 [정보 업데이트]와 같은 칸(의견 analysis·analysis_gemini, 대조 compare, 가격)을 채운다.
// 다른 점은 사람이 옮기느냐, 맥미니가 자동으로 하느냐뿐.
// ==========================================================================

const studio = { gameId: null, provider: "claude" };
// 확장 decision을 AI가 오해하지 않게 말로 풀어 쓴다
const EXP_SAY = { "보유": "가지고 있음", "구매완료": "주문함·배송 대기", "구매예정": "사려는 중", "보류": "살지 고민 중", "미구매": "안 사기로 함", "방출": "팔았음", "미분류": "아직 안 정함 (가졌는지도 모름)" };
const FUND_ST = ["예정", "진행중", "레이트플레지", "종료", "배송중", "완료"];
const isDate = d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
const REC_LV = "강력 추천|추천|조건부 추천|보류|비추천 중 하나";
const KEEP_LV = "평생 소장|주력 로테이션|가끔 별미|보류·관망|방출 고려 중 하나";
const DEF_AXES = ["솔로", "난이도", "플레이 시간", "게임 평가", "구하기 쉬움"]; // 맥미니 제미나이 조사와 같은 축
const OPINION_KEYS = ["rec", "exp_rec", "summary", "fit", "pros", "cons", "similar", "buy_tip"];
const OWN_KEYS = ["keep", "best_with", "rule_tip", "exp_tip"];
const whoName = p => p === "gemini" ? "Gemini" : "Claude";

function buildTasteContext(excludeId) {
  // 띄어쓰기만 다른 이름은 같은 게임으로 센다 (맥미니 scripts/taste.jq와 같은 기준)
  const byGame = new Map();
  for (const p of APP.plays) {
    const k = nz(p.game), cur = byGame.get(k) || { name: p.game, sum: 0, r: 0, n: 0 };
    cur.n++;
    if (p.rating) { cur.sum += p.rating; cur.r++; }
    byGame.set(k, cur);
  }
  const all = [...byGame.values()].map(v => ({ ...v, avg: v.r ? Math.round(v.sum / v.r * 10) / 10 : null }));
  const fmt = list => list.map(x => `${x.name}(★${x.avg})`).join(", ");
  const loved = fmt(all.filter(x => x.avg >= 4).sort((a, b) => b.avg - a.avg || b.n - a.n).slice(0, 8));
  const disliked = fmt(all.filter(x => x.avg != null && x.avg <= 2.5).sort((a, b) => a.avg - b.avg).slice(0, 6));
  const many = all.filter(x => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 5).map(x => `${x.name} ${x.n}판`).join(", ");
  const ownedNames = APP.games.filter(g => g.id !== excludeId && g.decision === "보유").slice(0, 22).map(g => g.name_ko);
  return [
    // shortcut: profile.json 내용을 옮겨 적음, profile.json이 바뀌면 여기도 고친다
    "솔로(1인) 위주, 중간~고난도 유로(BGG 웨이트 약 2.8 이상), 한국어 정발판 필수. 수집가라 컴포넌트 품질·디럭스판·킥스타터 한정판·확장 구성에 관심이 많고, 비탈 라세르다 게임은 플레이와 관계없이 모은다.",
    loved && `내가 높게 평가한 게임: ${loved}`,
    disliked && `나랑 안 맞았던 게임: ${disliked}`,
    many && `많이 한 게임: ${many}`,
    ownedNames.length ? `내가 가진 게임: ${ownedNames.join(", ")}` : ""
  ].filter(Boolean).join("\n");
}

// 게임 상태로 평가 주제를 정한다: 안 산 게임 / 가진 게임 / 확장 고민
export function topicOf(g) {
  const owned = OWNED.includes(g.decision);
  const targets = (g.expansions || []).filter(x => x.decision === "보류" || x.decision === "구매예정").map(x => x.name);
  const label = targets.length ? `확장 구매 판단 (${targets.join(", ")}) + 확장 포함 게임 전체 평가${owned ? " + 보유 활용" : ""}`
    : owned ? "확장 포함 게임 전체 평가 + 보유 활용" : "구매 판단";
  return { owned, targets, label };
}

const otherOf = (g, provider) => provider === "gemini" ? g.analysis : g.analysis_gemini;

export function buildAiPrompt(g, provider = studio.provider) {
  const b = g.basic || {}, s = g.solo || {};
  const { owned, targets } = topicOf(g);
  const other = otherOf(g, provider), otherName = whoName(provider === "gemini" ? "claude" : "gemini");
  const axes = (other?.fit || []).map(f => f.axis).filter(Boolean);
  const AX = axes.length >= 3 ? axes : DEF_AXES;
  const ps = mergedPlaysForGame(g), rated = ps.map(p => p.rating).filter(Boolean);
  const avg = rated.length ? Math.round(rated.reduce((a, x) => a + x, 0) / rated.length * 10) / 10 : null;
  const quotes = ps.map(p => p.oneline).filter(Boolean).slice(-3);
  const priceLines = [
    ...(owned ? [] : (g.editions || []).map(e => `- 판본 「${e.name}」: ${e.price_krw != null ? won(e.price_krw) : "가격 모름"}${e.availability ? ` · ${e.availability}` : ""}${e.checked ? ` (${e.checked} 기록)` : ""}`)),
    ...(g.expansions || []).map(x => `- 확장 「${x.name}」 [${EXP_SAY[x.decision] || EXP_SAY["미분류"]}]: ${x.price_krw != null ? won(x.price_krw) : "가격 모름"}${x.availability ? ` · ${x.availability}` : ""}`)
  ];
  const ownedEds = owned ? (g.editions || []).map(e => e.name).filter(Boolean) : [];
  const funds = (g.fundings || []).filter(f => f.korean).map(f => `- ${f.platform || "펀딩"}: ${f.status || "?"} (${f.start || "?"}~${f.end || "?"})`).join("\n");
  const ask = targets.length
    ? `본판${owned ? "은 이미 가지고 있고" : "도 아직 없고"}, 확장 「${targets.join("」, 「")}」 구매를 고민 중이야. exp_rec에는 확장 구매 의견을, rec에는 확장까지 포함한 게임 전체 평가를 써줘.`
    : owned ? "이미 가지고 있는 게임이야. rec에는 확장까지 포함한 게임 전체 평가를 써줘."
    : "아직 안 산 게임이야. rec에는 지금 살지 말지 구매 판단을 써줘.";
  const otherBrief = other ? JSON.stringify({
    rec: other.rec?.level, exp_rec: other.exp_rec?.level, summary: other.summary,
    fit: (other.fit || []).map(f => `${f.axis} ${f.score}`),
    pros: (other.pros || []).map(p => normReasonItem(p)?.title), cons: (other.cons || []).map(p => normReasonItem(p)?.title)
  }) : "";
  const q = t => `"${t}"`;
  const lines = [
    `"game": ${q(g.name_ko)}`,
    `"rec": { "level": ${q(REC_LV)}, "why": "한 줄 이유", "when": "추천으로 바뀌는 조건, 없으면 null" }`,
    targets.length && `"exp_rec": { "level": ${q(REC_LV)}, "target": ${q(targets.join(", "))}, "why": "확장 구매 한 줄 이유", "when": "사야 할 조건, 없으면 null" }`,
    owned && `"keep": { "level": ${q(KEEP_LV)}, "why": "소장 판단 이유", "when": "더 자주 꺼내거나 정리할 조건" }`,
    `"summary": "핵심 판단 2~3문장"`,
    `"fit": [ ${AX.map(a => `{ "axis": ${q(a)}, "score": 3, "note": "1~5점 이유" }`).join(", ")} ]`,
    `"pros": [ { "title": "장점 제목", "detail": "근거 한두 문장" } ]`,
    `"cons": [ { "title": "단점 제목", "detail": "근거 한두 문장" } ]`,
    `"similar": ["내 보유 게임이나 비슷한 게임과 비교 한 줄"]`,
    `"buy_tip": ${q(owned && !targets.length ? "확장·업그레이드 구매 팁, 없으면 null" : "어디서 언제 얼마에 사면 좋은지")}`,
    owned && `"best_with": "꺼내기 좋은 상황·인원"`,
    owned && `"rule_tip": "오랜만에 할 때 헷갈리기 쉬운 규칙·세팅"`,
    owned && `"exp_tip": "확장을 언제 넣으면 좋은지"`,
    `"prices": [ { "name": "위 가격 목록의 이름 그대로", "price_krw": 숫자 또는 null, "availability": "판매 중|품절|선주문|펀딩 중|절판 등", "source_url": "출처 주소" } ]`,
    `"new_items": [ { "name": "한국어 이름 (영어 이름)", "kind": "확장|프로모|판본", "korean": "한국어판 있음|없음|확인 못함", "price_krw": 숫자 또는 null, "availability": "판매 중|선주문|해외만 출시|출시 예정 등", "source_url": "출처 주소" } ]`,
    `"fundings": [ { "platform": "텀블벅|와디즈 등", "status": "예정|진행중|레이트플레지|종료|배송중|완료 중 하나", "start": "YYYY-MM-DD 또는 null", "end": "YYYY-MM-DD 또는 null", "source_url": "출처 주소" } ]`,
    `"news": ["최근 소식 한 줄 (YYYY-MM-DD)"]`,
    other && `"agree": [${q(otherName + " 의견과 같은 점")}]`,
    other && `"disputes": [ { "topic": "다른 점", "other": ${q(otherName + " 의견")}, "mine": "너의 의견", "note": "왜 다르게 보는지" } ]`
  ].filter(Boolean);

  return `보드게임 「${g.name_ko}」을 웹에서 조사하고 내 취향 기준으로 평가해줘.
- 최신 가격·재고·평판은 웹에서 직접 확인하고, 확인 못 한 건 추측하지 말고 null이나 "확인 못함"으로 써줘.
- 답은 맨 아래 형식의 JSON 코드블록 하나만 쓰고, 그 밖에는 아무 말도 쓰지 마. 문장은 한국어 해요체로 짧게. pros·cons는 각 3개.
- prices에는 아래 가격 목록에 있는 것만 써줘. 목록에 없는 확장·프로모·새 판본(해외에만 나온 것 포함)은 new_items에, 없으면 []로.
- fundings에는 한국어판 펀딩·선주문만 지금 상태로 써줘 (아래 기록이 틀렸으면 바로잡아줘). 없으면 [].
- news는 날짜를 확인한 소식만 써줘. 날짜를 모르면 그 소식은 빼줘.${owned ? `
- 본판은 이미 가지고 있으니 본판 가격은 찾지 마. 점수 '구하기 쉬움'은 확장·추가 구성물 기준으로 매겨줘.` : ""}

[평가 주제] ${ask}

[게임 정보 (내 정리함 기록)]
${g.name_ko} (${g.name_en || ""}) · ${b.players || "?"}명${b.best_players ? `(베스트 ${b.best_players})` : ""} · ${b.time_min || "?"}분 · 웨이트 ${b.weight ?? "?"} · BGG ${b.bgg_rating ?? "?"}${b.bgg_rank ? ` (${b.bgg_rank}위)` : ""}
솔로: ${s.supported ? s.mode || "지원" : "미지원"}${s.notes ? ` · ${s.notes}` : ""}
메커니즘: ${(b.mechanics || []).join(", ") || "모름"}${ownedEds.length ? `\n가진 판본: ${ownedEds.join(", ")}` : ""}
한국어판 펀딩 기록:
${funds || "- 기록 없음"}
가격 목록:
${priceLines.join("\n") || "- 기록 없음"}

[내 취향]
${buildTasteContext(g.id)}
${ps.length || owned ? `\n[내 플레이 기록]\n${ps.length ? `${ps.length}회, 평균 별점 ${avg ? `★${avg}/5` : "없음"}${quotes.length ? `, 한줄평: "${quotes.join(" / ")}"` : ""}` : "아직 0회"}\n` : ""}${other ? `\n[${otherName}의 기존 의견] 이걸 참고해서 같은 점(agree)과 다른 점(disputes)도 알려줘. 점수 항목은 같은 이름을 써줘.\n${otherBrief}\n` : ""}
[답 형식]
\`\`\`json
{
  ${lines.join(",\n  ")}
}
\`\`\``;
}

// 붙여 넣은 답에서 JSON을 꺼낸다 (코드블록 기호, 앞뒤 잡담, 끝 쉼표 허용)
export function parseAiPaste(raw) {
  const txt = String(raw ?? "").trim();
  if (!txt) throw new Error("붙여 넣은 내용이 없어요.");
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  let body = fenced ? fenced[1].trim() : txt;
  const first = body.indexOf("{"), last = body.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("JSON 중괄호({ ... })를 찾지 못했어요. AI 답 전체를 그대로 붙여 넣어 주세요.");
  body = body.slice(first, last + 1).replace(/,\s*([}\]])/g, "$1");
  let obj;
  try { obj = JSON.parse(body); } catch (e) { throw new Error(`JSON 형식이 조금 깨져 있어요 (${e.message}). 코드블록 전체를 다시 복사해 주세요.`); }
  if (Array.isArray(obj.pros)) obj.pros = obj.pros.map(normReasonItem).filter(Boolean);
  if (Array.isArray(obj.cons)) obj.cons = obj.cons.map(normReasonItem).filter(Boolean);
  return obj;
}

// 답을 게임 카드에 반영한다. 맥미니 업데이트와 같은 칸, 같은 규칙. 반환: 타임라인 문구
export function applyAiAnswer(g, ans, provider) {
  const gm = provider === "gemini", who = whoName(provider), { owned, targets } = topicOf(g);
  const nm = s => String(s ?? "").replace(/[\s:·()（）「」]/g, "").toLowerCase();
  if (ans.game && ![g.name_ko, g.name_en].some(n => n && (nm(n).includes(nm(ans.game)) || nm(ans.game).includes(nm(n)))))
    throw new Error(`붙여 넣은 답은 '${ans.game}' 평가예요. 지금 열린 게임은 '${g.name_ko}'라 저장하지 않았어요.`);
  if (!ans.rec?.level) throw new Error("답에 추천 정도(rec)가 없어요. 프롬프트를 다시 복사해서 물어봐 주세요.");
  const stamp = { checked: TODAY, model: "웹 채팅 붙여 넣기" };
  const pick = keys => Object.fromEntries(keys.filter(k => ans[k] != null).map(k => [k, ans[k]]));
  // 1) 의견: 그 AI의 칸을 통째로 새로 쓴다 (예전 의견이 섞여 남지 않게)
  const op = pick(OPINION_KEYS);
  if (!targets.length) delete op.exp_rec;
  g[gm ? "analysis_gemini" : "analysis"] = { ...op, ...stamp };
  // 2) 보유 활용: 가진 게임만
  if (owned && ans.keep?.level) g[gm ? "own_analysis_gemini" : "own_analysis"] = { ...pick(OWN_KEYS), ...stamp };
  delete g.own_compare;
  // 3) 가격: 목록에 있는 이름만, 값이 있는 것만 바꾼다 (맥미니 '가격만 확인'과 같은 규칙)
  const items = [...(g.editions || []), ...(g.expansions || [])], notes = [];
  let changed = 0;
  for (const p of Array.isArray(ans.prices) ? ans.prices : []) {
    if (!p?.name) continue;
    const it = items.find(x => nm(x.name) === nm(p.name)) ?? items.find(x => nm(x.name).includes(nm(p.name)) || nm(p.name).includes(nm(x.name)));
    const price = typeof p.price_krw === "number" && p.price_krw > 0 ? Math.round(p.price_krw) : null;
    if (!it) { if (price != null) notes.push(`목록에 없는 상품: ${p.name} ${won(price)}${p.availability ? ` · ${p.availability}` : ""}`); continue; }
    if (price == null) continue; // 값을 못 찾은 칸은 기존 기록을 지우지 않는다
    if (it.price_krw !== price || (p.availability && it.availability !== p.availability)) changed++;
    it.price_krw = price;
    if (p.availability && p.availability !== "확인 못함") it.availability = p.availability;
    it.checked = TODAY; it.checked_by = `${who} 웹`;
  }
  // 3-1) 새 확장·프로모: 미분류로 추가 (맥미니 업데이트와 같은 규칙). 새 판본은 칸이 많아 메모로만
  let added = 0;
  for (const n of Array.isArray(ans.new_items) ? ans.new_items : []) {
    const name = String(n?.name ?? "").trim();
    if (!name || items.some(x => nm(x.name) === nm(name) || nm(x.name).includes(nm(name)) || nm(name).includes(nm(x.name)))) continue;
    const price = typeof n.price_krw === "number" && n.price_krw > 0 ? Math.round(n.price_krw) : null;
    const avail = [n.korean && `한국어판 ${String(n.korean).replace(/^한국어판\s*/, "")}`, n.availability !== "확인 못함" && n.availability].filter(Boolean).join(" · ") || null;
    if (n.kind === "판본") { notes.push(`새 판본: ${name}${price != null ? ` ${won(price)}` : ""}${avail ? ` · ${avail}` : ""}`); continue; }
    const it = { name, decision: "미분류", price_krw: price, availability: avail, solo_value: null, checked: TODAY, checked_by: `${who} 웹` };
    (g.expansions ||= []).push(it); items.push(it); added++;
  }
  // 3-2) 한국어판 펀딩: 같은 플랫폼(여러 개면 시작일까지 같은 것)의 상태·기간을 고친다. 새 펀딩은 아직 안 끝난 것만 추가
  let funded = 0;
  for (const f of Array.isArray(ans.fundings) ? ans.fundings : []) {
    if (!f?.platform || !FUND_ST.includes(f.status)) continue;
    const mine = (g.fundings || []).filter(x => x.korean && (nm(x.platform).includes(nm(f.platform)) || nm(f.platform).includes(nm(x.platform))));
    const hit = mine.find(x => isDate(f.start) && x.start === f.start) ?? (mine.length === 1 && !(isDate(f.start) && mine[0].start && mine[0].start !== f.start) ? mine[0] : null);
    if (hit) {
      const before = `${hit.status}|${hit.start}|${hit.end}`;
      hit.status = f.status;
      if (isDate(f.start)) hit.start = f.start;
      if (isDate(f.end)) hit.end = f.end;
      if (f.source_url?.startsWith?.("https://") && !hit.url) hit.url = f.source_url;
      if (before !== `${hit.status}|${hit.start}|${hit.end}`) funded++;
    } else if (["예정", "진행중", "레이트플레지"].includes(f.status)) {
      (g.fundings ||= []).push({ korean: true, platform: String(f.platform), url: f.source_url?.startsWith?.("https://") ? f.source_url : null, status: f.status,
        start: isDate(f.start) ? f.start : null, end: isDate(f.end) ? f.end : null, fx: null, tiers: [], estimated_delivery: null, pay_date: null, note: `${who} 웹 답에서 추가` });
      funded++;
    }
  }
  const sp = shownPrice(g), h = g.price_history || [];
  if (sp != null && h.at(-1)?.price !== sp) g.price_history = [...h, { date: TODAY, price: sp }];
  // 4) 대조: 바뀐 의견 기준으로 새로 쓴다 (예전 대조는 예전 의견에 대한 것이라 버린다)
  const other = otherOf(g, provider);
  const info = [...(Array.isArray(ans.news) ? ans.news : []), ...notes].filter(Boolean).map(text => ({ from: provider, text: String(text), verified: false }));
  if (other) {
    g.compare = {
      checked: TODAY,
      agree: Array.isArray(ans.agree) ? ans.agree.map(String) : [],
      disputes: (Array.isArray(ans.disputes) ? ans.disputes : []).map(d => ({ topic: d.topic, claude: gm ? d.other : d.mine, gemini: gm ? d.mine : d.other, note: d.note })),
      new_info: info
    };
  } else if (info.length) g.compare = { checked: TODAY, agree: [], disputes: [], new_info: info };
  else delete g.compare;
  return `${who} 웹 답 반영: ${targets.length ? "확장·" : ""}의견${owned && ans.keep?.level ? "·보유 활용" : ""}${changed ? ` · 가격 ${changed}건` : ""}${added ? ` · 새 확장 ${added}개` : ""}${funded ? ` · 펀딩 ${funded}건` : ""}`;
}

export function openAiStudio(gameId) {
  const g = APP.games.find(x => x.id === gameId);
  if (!g) return;
  studio.gameId = gameId;
  // Claude 의견은 맥미니가 쓰니, 있으면 보통 제미나이만 붙여 넣는다
  studio.provider = g.analysis?.rec ? "gemini" : "claude";
  renderAiStudio();
  document.getElementById("ai-modal").hidden = false;
  pushOverlay("ai-modal", () => { document.getElementById("ai-modal").hidden = true; });
}

export function closeAiStudio() {
  document.getElementById("ai-modal").hidden = true;
  removeOverlay("ai-modal");
}

function renderAiStudio() {
  const g = APP.games.find(x => x.id === studio.gameId);
  const box = document.getElementById("ai-studio-body");
  if (!g || !box) return;
  const who = whoName(studio.provider), other = otherOf(g, studio.provider), t = topicOf(g);
  const promptText = buildAiPrompt(g, studio.provider);
  box.innerHTML = `<div class="ai-studio">
    <h2>✨ AI 평가 도우미 · ${esc(g.name_ko)}</h2>
    <p class="small" style="margin:0">${g.analysis?.rec ? "Claude 의견은 맥미니가 게임 추가·정보 업데이트 때 자동으로 써요. 보통은 <b>Gemini만</b> 붙여 넣으면 돼요." : "아직 Claude 의견이 없어요. Claude도 여기서 붙여 넣거나 [정보 업데이트]로 맥미니에 맡겨 주세요."}<br>평가 주제: <b>${esc(t.label)}</b></p>
    <div class="studio-box">
      <div class="studio-row">
        <span class="studio-lbl">1. 어느 AI에 물어볼까요?</span>
        <div class="mseg">
          <button type="button" data-aiprov="claude" aria-pressed="${studio.provider === "claude"}">Claude</button>
          <button type="button" data-aiprov="gemini" aria-pressed="${studio.provider === "gemini"}">Gemini</button>
        </div>
      </div>
      <div class="studio-row">
        <button type="button" class="chip primary" data-aicopy>2. 📋 프롬프트 복사</button>
        <span class="small">${who} 웹 채팅에 붙여 넣으세요.${other ? ` 기존 ${whoName(studio.provider === "gemini" ? "claude" : "gemini")} 의견과 대조도 같이 받아요.` : ""}</span>
      </div>
      <details><summary class="small">프롬프트 미리보기 (${promptText.length.toLocaleString()}자)</summary><pre class="prompt-pre">${esc(promptText)}</pre></details>
    </div>
    <div class="studio-box">
      <span class="studio-lbl">3. ${who}의 답을 통째로 붙여 넣기</span>
      <textarea id="ai-paste-in" class="ai-paste" placeholder="웹 채팅에서 받은 답 전체를 붙여 넣어 주세요. 코드블록 기호나 앞뒤 인사말이 섞여 있어도 괜찮아요."></textarea>
      <p class="small" style="margin:0">저장하면 ${who} 의견${t.owned ? "·보유 활용 평가" : ""}·두 AI 대조를 새로 쓰고, 답에 나온 가격을 반영해요. 맥미니 정보 업데이트(Claude만)는 Claude 쪽만 새로 쓰고, 붙여 넣은 제미나이 의견은 그대로 둬요.</p>
      <div class="studio-row" style="justify-content:flex-end">
        <button type="button" class="chip" data-aiclose>취소</button>
        <button type="button" class="chip primary" data-aisave>정리함에 저장</button>
      </div>
    </div>
    <div class="studio-box">
      <strong>맥미니에 맡기기</strong>
      <p class="small" style="margin:0">맥미니가 웹 검색으로 카드 전체(가격·펀딩·새 확장 포함)를 고쳐 써요. 5~10분 걸려요.<br><b>정보 업데이트</b>는 Claude만 조사해요. 제미나이 의견은 지금 의견을 그대로 두니, 새로 받고 싶으면 위처럼 붙여 넣어 주세요.<br><b>자동 업데이트</b>는 제미나이까지 맥미니가 불러요. 사용량이 더 들고, 제미나이 한도가 바닥나면 기다려요.</p>
      <div class="studio-row">
        <button type="button" class="chip" data-aiworker="update">🔄 정보 업데이트 (Claude만)</button>
        <button type="button" class="chip" data-aiworker="auto">⚡ 자동 업데이트 (Claude + 제미나이)</button>
        ${g.editions?.length ? `<button type="button" class="chip" data-aiworker="price">💰 가격만 확인 (제미나이만)</button>` : ""}
      </div>
    </div>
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
    if (lensBtn) { APP.lens = lensBtn.dataset.lens; APP.hooks.renderDrawer(); return; }
    const openBtn = e.target.closest("[data-aistudio]");
    if (openBtn) { openAiStudio(openBtn.dataset.aistudio); return; }
    if (e.target.closest("[data-aiclose]")) { closeAiStudio(); return; }
    const sprov = e.target.closest("[data-aiprov]");
    if (sprov) { studio.provider = sprov.dataset.aiprov; renderAiStudio(); return; }

    if (e.target.closest("[data-aicopy]")) {
      const g = APP.games.find(x => x.id === studio.gameId);
      if (!g) return;
      try {
        await navigator.clipboard.writeText(buildAiPrompt(g, studio.provider));
        say(`프롬프트를 복사했어요. ${whoName(studio.provider)} 웹 채팅에 붙여 넣어 보세요.`);
      } catch {
        const pre = document.querySelector("#ai-studio-body .prompt-pre");
        if (pre) {
          pre.closest("details").open = true;
          const range = document.createRange(); range.selectNodeContents(pre);
          const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
        }
        say("자동 복사가 막혀 있어요. 미리보기 글을 길게 눌러 복사해 주세요.");
      }
      return;
    }

    const workerBtn = e.target.closest("[data-aiworker]");
    if (workerBtn) {
      const id = studio.gameId;
      closeAiStudio();
      if (workerBtn.dataset.aiworker === "price") withToken(() => requestPrice(id)); else withToken(() => requestUpdate(id, workerBtn.dataset.aiworker === "auto"));
      return;
    }

    if (e.target.closest("[data-aisave]")) {
      let ans;
      try { ans = parseAiPaste(document.getElementById("ai-paste-in")?.value); } catch (err) { say(err.message); return; }
      const id = studio.gameId, provider = studio.provider;
      // 저장 전에 지금 화면의 카드로 먼저 확인해서, 다른 게임 답이면 저장소를 건드리지 않는다
      try { applyAiAnswer(structuredClone(APP.games.find(x => x.id === id)), structuredClone(ans), provider); } catch (err) { say(err.message); return; }
      withToken(async () => {
        const ok = await saveGameChange(id, g => applyAiAnswer(g, structuredClone(ans), provider));
        if (ok) { APP.lens = null; closeAiStudio(); APP.hooks.renderDrawer(); }
      });
    }
  });
}
