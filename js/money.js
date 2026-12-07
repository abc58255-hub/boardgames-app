// ==========================================================================
// Pricing Helpers, Card Installment Billing, Resale Net Spend & Value Insights
// ==========================================================================

import { APP, OWNED, TODAY, store, esc, won, days, mergedPlaysForGame } from "./state.js";

export const sumPaid = list => (list || []).reduce((a, o) => a + (o.paid_krw || 0), 0);
export const instLabel = o =>
  o.installment === 0 ? "카드 아님" : (o.installment ?? 1) > 1 ? `${o.installment}개월 할부` : "일시불";

// Priority: planned edition price -> lowest available edition price
export function shownPrice(g) {
  const eds = g.editions || [];
  const t = eds.find(e => e.decision === "구매예정" && e.price_krw != null);
  if (t) return t.price_krw;
  const p = eds.map(e => e.price_krw).filter(n => n != null);
  return p.length ? Math.min(...p) : null;
}

// Count bundle expansion price only once per bundle name
export function planItems(g) {
  const out = [], seen = new Set();
  for (const x of (g.expansions || []).filter(x => x.decision === "구매예정")) {
    if (!x.bundle) {
      out.push({ name: x.name, price: x.price_krw });
      continue;
    }
    if (seen.has(x.bundle)) continue;
    seen.add(x.bundle);
    const bundlePrice = (g.fundings || []).flatMap(f => f.tiers || []).find(t => t.name === x.bundle)?.price_krw ?? null;
    out.push({ name: x.bundle, price: bundlePrice });
  }
  return out;
}

export function focusPrice(g) {
  if (!OWNED.includes(g.decision)) return { price: shownPrice(g), label: "한국어판" };
  const xs = (g.expansions || []).filter(x => x.price_krw != null);
  const plan = planItems(g);
  if (plan.length) {
    return {
      price: plan.some(p => p.price == null) ? null : plan.reduce((a, p) => a + p.price, 0),
      label: "확장 구매예정 합계"
    };
  }
  return { price: xs.length ? Math.min(...xs.map(x => x.price_krw)) : null, label: "확장 최저" };
}

export const priceValue = g => {
  const { price } = focusPrice(g);
  return price != null ? won(price) : ((g.editions || []).length || OWNED.includes(g.decision)) ? "가격 미정" : "정발 없음";
};

export const priceText = g => (OWNED.includes(g.decision) ? "확장 " : "") + priceValue(g);

export function priceDrop(g) {
  const h = g.price_history || [];
  if (OWNED.includes(g.decision) || h.length < 2) return null;
  const a = h.at(-2), b = h.at(-1);
  return b.price < a.price && -days(b.date) <= 30 ? { from: a.price, to: b.price } : null;
}

export const dropPill = g => {
  const d = priceDrop(g);
  return d ? `<span class="pill pdown" title="${won(d.from)} → ${won(d.to)}">가격↓</span>` : "";
};

export function priceHist(g) {
  const h = g.price_history || [];
  if (OWNED.includes(g.decision) || h.length < 2) return "";
  const lo = h.reduce((m, x) => x.price < m.price ? x : m);
  return `<details class="phist"><summary>가격 기록 ${h.length}번 · 최저 ${won(lo.price)} (${esc(lo.date.slice(5).replace("-", "/"))})</summary><ul>${h.slice().reverse().map(x => `<li><span>${esc(x.date)}</span><span>${won(x.price)}</span></li>`).join("")}</ul></details>`;
}

// ---- Card Billing Cycle (Customizable Settlement Day 1..28, default 5) ----
export const getCardDay = () => {
  const n = Number(store.get("card-day", "5"));
  return n >= 1 && n <= 28 ? n : 5;
};

const billDate = (d, cardDay) => {
  const [y, m, dd] = d.split("-").map(Number);
  const t = new Date(y, m - 1 + (dd <= cardDay ? 0 : 1), cardDay);
  return t.toLocaleDateString("sv-SE");
};

const addMonths = (d, n, cardDay) => {
  const [y, m] = d.split("-").map(Number);
  return new Date(y, m - 1 + n, cardDay).toLocaleDateString("sv-SE");
};

function cardBills(orders, cardDay) {
  const bills = {};
  for (const o of orders) {
    if (!o.date || o.paid_krw == null || o.installment === 0) continue;
    const n = Math.max(1, o.installment ?? 1);
    const part = Math.floor(o.paid_krw / n);
    const first = billDate(o.date, cardDay);
    for (let k = 0; k < n; k++) {
      (bills[addMonths(first, k, cardDay)] ??= []).push({
        o,
        amt: k ? part : o.paid_krw - part * (n - 1),
        k: k + 1,
        n
      });
    }
  }
  return bills;
}

// ---- Value-for-Money & Unplayed Shelf Insights ----
function valueInsightsHtml() {
  const ownedGames = APP.games.filter(g => g.decision === "보유");
  if (!ownedGames.length) return "";

  const stats = ownedGames.map(g => {
    const paid = sumPaid(g.orders || []);
    const ps = mergedPlaysForGame(g);
    const mins = ps.reduce((a, p) => a + (p.minutes || 0), 0);
    const perPlay = ps.length && paid > 0 ? Math.round(paid / ps.length) : null;
    const perHour = mins >= 30 && paid > 0 ? Math.round(paid / (mins / 60)) : null;
    return { g, paid, plays: ps.length, mins, perPlay, perHour };
  });

  const bestValue = stats
    .filter(s => s.plays > 0 && s.paid > 0)
    .sort((a, b) => (a.perHour ?? a.perPlay * 1.5) - (b.perHour ?? b.perPlay * 1.5))
    .slice(0, 5);

  const unplayed = stats
    .filter(s => s.plays === 0)
    .sort((a, b) => b.paid - a.paid);

  if (!bestValue.length && !unplayed.length) return "";

  const maxMetric = Math.max(1, ...bestValue.map(s => s.plays));
  const unplayedSum = unplayed.reduce((a, s) => a + s.paid, 0);

  return `<section>
    <h3>가성비 · 책장 인사이트</h3>
    <div class="value-grid">
      <div class="value-card">
        <h4>🏆 본전 뽑은 효자 게임 TOP 5</h4>
        ${bestValue.length ? `<ol class="rk">${bestValue.map(s => `<li>
          <span class="rn"><a href="#" data-goto="${esc(s.g.id)}">${esc(s.g.name_ko)}</a></span>
          <span class="rb"><i style="width:${Math.min(100, Math.round(s.plays / maxMetric * 100))}%"></i></span>
          <span class="rc">${s.perHour != null ? `시간당 ${won(s.perHour)}` : `판당 ${won(s.perPlay)}`} (${s.plays}회)</span>
        </li>`).join("")}</ol>` : `<p class="small" style="margin:0">구매 금액과 플레이 기록이 함께 있는 보유 게임이 생기면 여기에 가성비 순위가 표시돼요.</p>`}
      </div>
      <div class="value-card">
        <h4>📦 첫 플레이 대기 중 (${unplayed.length}종${unplayedSum ? ` · ${won(unplayedSum)}` : ""})</h4>
        ${unplayed.length ? `<div class="mchips">${unplayed.slice(0, 12).map(s => `<button type="button" class="mchip" data-goto="${esc(s.g.id)}">${esc(s.g.name_ko)}${s.paid ? ` · ${won(s.paid)}` : ""}</button>`).join("")}${unplayed.length > 12 ? `<span class="small">외 ${unplayed.length - 12}종</span>` : ""}</div>` : `<p class="small" style="margin:0">보유 중인 모든 게임을 최소 1번 이상 플레이했어요! 🎉</p>`}
      </div>
    </div>
  </section>`;
}

export function renderMoney() {
  const cardDay = getCardDay();
  const orders = APP.games
    .flatMap(g => (g.orders || []).map(o => ({ ...o, game: g })))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const waiting = orders.filter(o => !o.received);

  const soldGames = APP.games.filter(g => g.decision === "방출" || g.sold?.price_krw != null);
  const soldSum = soldGames.reduce((a, g) => a + (g.sold?.price_krw || 0), 0);
  const totalSpent = sumPaid(orders);
  const netSpent = totalSpent - soldSum;

  const planned = [];
  for (const g of APP.games) {
    if (g.decision === "구매예정") planned.push({ g, type: "본판", name: g.name_ko, price: shownPrice(g) });
    for (const p of planItems(g)) planned.push({ g, type: "확장", name: `${g.name_ko} · ${p.name}`, price: p.price });
  }
  const plannedSum = planned.reduce((a, p) => a + (p.price || 0), 0);
  const plannedUnknown = planned.filter(p => p.price == null).length;

  const byMonth = {};
  for (const o of orders) (byMonth[o.date ? o.date.slice(0, 7) : "날짜 미상"] ??= []).push(o);
  const monthLabel = k => /^\d{4}-\d{2}$/.test(k) ? `${k.slice(0, 4)}년 ${Number(k.slice(5))}월` : k;
  const unknownNote = n => n ? ` <span class="small">+ 금액 미확인 ${n}건</span>` : "";

  const yearStr = TODAY.slice(0, 4);
  const thisYear = orders.filter(o => o.date?.startsWith(yearStr));
  const thisYearSold = soldGames.filter(g => g.sold?.date?.startsWith(yearStr)).reduce((a, g) => a + (g.sold?.price_krw || 0), 0);

  const bills = cardBills(orders, cardDay);
  const cur = billDate(TODAY, cardDay);
  const nxt = addMonths(cur, 1, cardDay);
  const mon = d => Number(d.slice(5, 7));
  const prevMon = d => (mon(d) + 10) % 12 + 1;
  const bills2 = [
    [cur, `${prevMon(cur)}월분 · ${mon(cur)}/${cardDay} 확정`, bills[cur] || []],
    [nxt, `${prevMon(nxt)}월분 · ${mon(nxt)}/${cardDay} 확정 예정`, bills[nxt] || []]
  ];
  const laterSum = Object.entries(bills)
    .filter(([d]) => d > nxt)
    .reduce((a, [, l]) => a + l.reduce((b, x) => b + x.amt, 0), 0);

  const unknownTotal = orders.filter(o => o.paid_krw == null).length;

  document.getElementById("money").innerHTML = `
  <section>
    <div class="scores">
      ${bills2.map(([, label, list]) => `<div class="score"><span class="k">${label}</span><span class="v">${won(list.reduce((a, x) => a + x.amt, 0))}</span><span class="small">${list.length}건</span></div>`).join("")}
      <div class="score"><span class="k">올해 지출</span><span class="v">${won(sumPaid(thisYear) - thisYearSold)}</span><span class="small">${yearStr}년 구매 ${thisYear.length}건${thisYearSold ? ` · 방출 -${won(thisYearSold)}` : ""}</span></div>
      <div class="score"><span class="k">${soldSum ? "순지출 (방출 차감)" : "총 지출"}</span><span class="v">${won(netSpent)}</span><span class="small">${soldSum ? `구매 ${won(totalSpent)} − 회수 ${won(soldSum)}` : `주문 ${orders.length}건`}${unknownTotal ? ` · 미입력 ${unknownTotal}건` : ""}</span></div>
      <div class="score"><span class="k">배송 기다리는 중</span><span class="v">${won(sumPaid(waiting))}</span><span class="small">${waiting.length}건</span></div>
      <div class="score"><span class="k">구매예정 예상액</span><span class="v">${won(plannedSum)}</span><span class="small">${planned.length}개${plannedUnknown ? ` · 가격 미정 ${plannedUnknown}개` : ""}</span></div>
    </div>
  </section>

  ${valueInsightsHtml()}

  <section>
    <h3>
      <span>카드값 <span class="small">할부는 개월 수로 분할 계산</span></span>
      <label class="small" style="font-weight:400">결제 마감일: 매달
        <select id="card-day-sel" aria-label="카드 결제 마감일" style="padding:2px 6px;font-size:.8rem">
          ${Array.from({ length: 28 }, (_, i) => i + 1).map(d => `<option value="${d}"${d === cardDay ? " selected" : ""}>${d}일</option>`).join("")}
        </select>
      </label>
    </h3>
    ${bills2.map(([, label, list]) => `<details class="bill" open>
      <summary><span>${label}</span><b class="nowrap">${won(list.reduce((a, x) => a + x.amt, 0))}</b></summary>
      ${list.length ? `<ul class="billlist">${list.map(x => `<li><a href="#" data-goto="${esc(x.o.game.id)}">${esc(x.o.game.name_ko)}</a><span class="small">${esc(x.o.date)} 결제 · ${x.n > 1 ? `${x.n}개월 할부 ${x.k}/${x.n}` : "일시불"}</span><b class="nowrap">${won(x.amt)}</b></li>`).join("")}</ul>` : `<p class="small">보드게임 결제 없음</p>`}
    </details>`).join("")}
    ${laterSum ? `<p class="small">이후 달에 남은 할부 잔액: ${won(laterSum)}</p>` : ""}
    <p class="small">할부·현금(카드 아님) 여부는 각 게임 상세의 구매 기록에서 바꿀 수 있어요.</p>
  </section>

  <section>
    <h3>구매 내역</h3>
    ${orders.length ? `<div class="tablebox"><table class="otable">
      <thead><tr><th>결제일</th><th>게임</th><th>구분</th><th>패키지</th><th>금액</th><th>배송</th></tr></thead>
      ${Object.entries(byMonth).map(([y, list]) => `<tbody>
        <tr class="group"><th colspan="4">${esc(monthLabel(y))} · ${list.length}건</th><th class="num">${won(sumPaid(list))}${unknownNote(list.filter(o => o.paid_krw == null).length)}</th><th></th></tr>
        ${list.map(o => `<tr>
          <td class="num m-date">${esc(o.date ?? "—")}</td>
          <td class="m-game"><a href="#" data-goto="${esc(o.game.id)}">${esc(o.game.name_ko)}</a></td>
          <td class="m-type">${esc(o.type ?? "—")}</td>
          <td class="m-pkg">${esc(o.package ?? "—")}</td>
          <td class="num m-amt">${won(o.paid_krw)}${o.installment > 1 || o.installment === 0 ? `<div class="small">${instLabel(o)}</div>` : ""}</td>
          <td class="m-del">${o.received ? "받음" : `대기${o.delivery ? ` · ${esc(o.delivery)}` : ""}`}</td>
        </tr>`).join("")}
      </tbody>`).join("")}
    </table></div>` : `<p class="none">아직 기록된 구매가 없어요. 게임을 '구매완료'나 '보유'로 바꾸면 구매 기록이 자동 생성돼요.</p>`}
  </section>

  ${soldGames.length ? `<section>
    <h3>방출 · 중고 판매 내역 <span class="small">총 ${won(soldSum)} 회수</span></h3>
    <div class="tablebox"><table>
      <thead><tr><th>판매일</th><th>게임</th><th>구매가</th><th>판매가</th><th>메모</th></tr></thead>
      <tbody>${soldGames.map(g => `<tr>
        <td class="num">${esc(g.sold?.date || "—")}</td>
        <td><a href="#" data-goto="${esc(g.id)}">${esc(g.name_ko)}</a></td>
        <td class="num">${won(sumPaid(g.orders || []))}</td>
        <td class="num">${won(g.sold?.price_krw)}</td>
        <td class="small">${esc(g.sold?.note || "")}</td>
      </tr>`).join("")}</tbody>
    </table></div>
  </section>` : ""}

  <section>
    <h3>구매예정</h3>
    ${planned.length ? `<div class="tablebox"><table>
      <thead><tr><th>항목</th><th>구분</th><th>예상 금액</th></tr></thead>
      <tbody>${planned.map(p => `<tr><td><a href="#" data-goto="${esc(p.g.id)}">${esc(p.name)}</a></td><td>${esc(p.type)}</td><td class="num">${p.price == null ? "가격 미정" : won(p.price)}</td></tr>`).join("")}
        <tr class="group"><th colspan="2">합계</th><th class="num">${won(plannedSum)}</th></tr></tbody>
    </table></div>` : `<p class="none">구매예정인 게임이나 확장이 없어요.</p>`}
  </section>`;
}

export function initMoneyEvents() {
  document.getElementById("money")?.addEventListener("change", e => {
    if (e.target.id === "card-day-sel") {
      store.set("card-day", e.target.value);
      renderMoney();
    }
  });
}
