/* MME – Magyar mozieredmények. Statikus frontend, adat: data/*.json */
"use strict";

/** ha bármi elromlik, az oldal kiírja az okát, és nem marad csendben üres */
function showFatal(msg) {
  const el = document.getElementById("error"), ld = document.getElementById("loading");
  if (ld) ld.hidden = true;
  if (!el) return;
  el.hidden = false;
  el.textContent = `Hiba történt az oldal megjelenítésekor: ${msg}. Töltsd újra az oldalt (húzd le a képernyőt); ha marad a hiba, próbáld privát lapon.`;
}
window.addEventListener("error", e => showFatal(e.message || "ismeretlen hiba"));
window.addEventListener("unhandledrejection", e => showFatal((e.reason && e.reason.message) || String(e.reason)));

const S = {
  mode: "weekly",          // weekly | weekend
  period: null,            // index a periódusokban
  tab: "attekintes",
  films: [],               // [orig, hu, dist, release]
  M: {},                   // mode -> feldolgozott adatok
  releases: null, alltime: null, meta: null,
  charts: {},
  years: null,             // kiválasztott évek a Piac nézetben
  mktMetric: "rev",
  cmp: [],                 // összevetett filmek indexei (legfeljebb CMP_MAX)
  film: null,
  dist: "",                // globális forgalmazói szűrő ("" = mind)
  filmMetric: "rev",       // Filmek nézet: rev | adm
  filmView: "one",         // Filmek nézet: one | cmp
  cmpMode: "cum",          // összehasonlítás grafikon: cum | week | idx
  cmpSpan: "auto",         // időtáv: auto | 8 | 16 | all
  sel: { ov: "p", dist: "rytd", rec: "all" },   // időszak-választó állapota nézetenként
  custom: { from: "", to: "" },                 // egyéni időszak (ÉÉÉÉ-HH-NN)
  tl: null,                // az aktuális toplista adatai
};
const CMP_MAX = 8;         // a kategorikus paletta 8 színe miatt
const POSTER = (p, w = 154) => p ? `https://image.tmdb.org/t/p/w${w}${p}` : null;

/* ---------------------------------------------------------------- formázás */
const nf0 = new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const fmtInt = v => v == null ? "–" : nf0.format(v);
function fmtFt(v, short = true) {
  if (v == null || isNaN(v)) return "–";
  const a = Math.abs(v);
  if (!short) return nf0.format(v) + " Ft";
  if (a >= 1e9) return nf1.format(v / 1e9).replace(/,0$/, "") + " Mrd Ft";
  if (a >= 1e6) return nf1.format(v / 1e6).replace(/,0$/, "") + " M Ft";
  if (a >= 1e3) return nf0.format(v / 1e3) + " E Ft";
  return nf0.format(v) + " Ft";
}
function fmtNum(v) {
  if (v == null || isNaN(v)) return "–";
  const a = Math.abs(v);
  if (a >= 1e6) return nf1.format(v / 1e6).replace(/,0$/, "") + " millió";
  return nf0.format(v);
}
const pct = (v, digits = 0) => v == null || !isFinite(v) ? "–" :
  (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v * 100).toFixed(digits).replace(".", ",") + "%";
const share = v => v == null ? "–" : (v * 100).toFixed(1).replace(".", ",") + "%";
function delta(v, digits = 0) {
  if (v == null || !isFinite(v)) return '<span class="delta">–</span>';
  const c = v > 0.0005 ? "up" : v < -0.0005 ? "down" : "";
  return `<span class="delta ${c}">${pct(v, digits).replace(/^[+−]/, "")}</span>`;
}
const MONTHS = ["jan.", "febr.", "márc.", "ápr.", "máj.", "jún.", "júl.", "aug.", "szept.", "okt.", "nov.", "dec."];
function fmtDate(iso, withYear = true) {
  if (!iso) return "–";
  const [y, m, d] = iso.split("-").map(Number);
  return (withYear ? y + ". " : "") + MONTHS[m - 1] + " " + d + ".";
}
const fmtPeriod = p => p ? `${fmtDate(p[0])} – ${fmtDate(p[1], p[0].slice(0, 4) !== p[1].slice(0, 4))}` : "–";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = id => document.getElementById(id);
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const seriesColor = i => css(`--s${(i % 8) + 1}`);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const MQ = window.matchMedia("(max-width: 640px)");
const isM = () => MQ.matches;
/** mobilos listasor (táblázat helyett) */
function mrow({ f = null, rank, title, sub = "", line3 = "", val, chg = "", attrs = "" }) {
  return `<li class="mrow${attrs ? " click" : ""}${f != null ? " hasp" : ""}" ${attrs}><span class="mrank">${rank}</span>${f != null ? posterImg(f) : ""}
    <div class="mmain"><div class="mt">${title}</div>${sub ? `<div class="ms">${sub}</div>` : ""}${line3 ? `<div class="ms">${line3}</div>` : ""}</div>
    <div class="mval"><b>${val}</b>${chg ? `<div>${chg}</div>` : ""}</div></li>`;
}

/* ---------------------------------------------------------------- adatbetöltés */
async function getJSON(name) {
  const r = await fetch(`data/${name}.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${name}.json: HTTP ${r.status}`);
  return r.json();
}

function prepareMode(raw) {
  const periods = raw.periods;
  const byPeriod = periods.map(() => []);
  const byFilm = new Map();
  for (const a of raw.rows) {
    const r = { p: a[0], f: a[1], rank: a[2], screens: a[3], week: a[4], rev: a[5], adm: a[6], prev: a[7], cumRev: a[8], cumAdm: a[9] };
    byPeriod[r.p].push(r);
    if (!byFilm.has(r.f)) byFilm.set(r.f, []);
    byFilm.get(r.f).push(r);
  }
  byPeriod.forEach(l => l.sort((a, b) => b.rev - a.rev));
  for (const l of byFilm.values()) l.sort((a, b) => a.p - b.p);
  const totals = byPeriod.map(l => ({
    rev: l.reduce((s, r) => s + (r.rev || 0), 0),
    adm: l.reduce((s, r) => s + (r.adm || 0), 0),
    n: l.length,
  }));
  // előző időszaki bevétel: a forrás „előző” oszlopa, ha nincs, a saját előző sor (ha az közvetlenül előző periódus)
  for (const l of byFilm.values()) {
    let run = 0, runAdm = 0;
    l.forEach((r, i) => {
      // a forrás „összesen” oszlopa néha elírt (pl. egy nagyságrenddel kisebb): ilyenkor a saját összegzés a jobb becslés
      run += r.rev || 0; runAdm += r.adm || 0;
      if (r.cumRev == null || r.cumRev < run * 0.9) r.cumRev = run;
      if (r.cumAdm == null || r.cumAdm < runAdm * 0.9) r.cumAdm = runAdm;
      if (r.prev == null && i > 0 && l[i - 1].p === r.p - 1) r.prev = l[i - 1].rev;
      r.chg = r.prev ? r.rev / r.prev - 1 : null;
      // a forrás az előzetes vetítéseket 0. (vagy negatív) hétként jelöli: a nyitás az első valódi, 1. hét
      r.isNew = r.week === 1 || (i === 0 && r.week == null);
      r.preview = r.week != null && r.week <= 0;
    });
  }
  // időszak -> év, év-hét
  const meta = periods.map(p => {
    const y = +p[0].slice(0, 4);
    const doy = daysBetween(`${y}-01-01`, p[0]);
    return { year: y, wk: Math.floor(doy / 7) + 1 };
  });
  return { periods, byPeriod, byFilm, totals, meta };
}

/** Az egy évvel korábbi, legközelebbi időszak indexe (±4 nap), vagy -1. */
function yoyIndex(M, pi) {
  const target = Date.parse(M.periods[pi][0]) - 364 * 864e5;
  let best = -1, bd = 1e18;
  for (let i = pi - 1; i >= 0 && i > pi - 70; i--) {
    const d = Math.abs(Date.parse(M.periods[i][0]) - target);
    if (d < bd) { bd = d; best = i; }
  }
  return bd <= 4 * 864e5 ? best : -1;
}
/** Ugyanannyi idő év elejétől: összeg az év első periódusától pi-ig. */
function ytd(M, pi, key = "rev", T = M.totals) {
  const y = M.meta[pi].year; let s = 0;
  for (let i = pi; i >= 0 && M.meta[i].year === y; i--) s += T[i][key];
  return s;
}
function prevIndex(M, pi) { return pi > 0 ? pi - 1 : -1; }

const filmName = f => S.films[f][1] || S.films[f][0];
const filmDist = f => S.films[f][2];
const filmPoster = f => S.films[f][4] || null;
/** a globális forgalmazói szűrő */
const inDist = f => !S.dist || filmDist(f) === S.dist;
const fr = rows => S.dist ? rows.filter(r => filmDist(r.f) === S.dist) : rows;
/** időszakonkénti összesítés a szűrt forgalmazóra (vagy a teljes piacra) */
const _tcache = new Map();
function totalsOf(M) {
  if (!S.dist) return M.totals;
  const k = S.mode + "|" + S.dist;
  if (!_tcache.has(k)) _tcache.set(k, M.byPeriod.map(l => {
    const x = fr(l); return { rev: x.reduce((a, r) => a + r.rev, 0), adm: x.reduce((a, r) => a + (r.adm || 0), 0), n: x.length };
  }));
  return _tcache.get(k);
}
/** ha a plakát nem tölthető be, semleges helyőrzőre cseréljük (törött kép ikon helyett) */
window.posterFail = img => {
  const ph = document.createElement("span");
  ph.className = img.className + " none"; ph.setAttribute("aria-hidden", "true");
  img.replaceWith(ph);
};
const posterImg = (f, w = 92, cls = "pst") => {
  const p = filmPoster(f);
  return p ? `<img class="${cls}" src="${POSTER(p, w)}" alt="" loading="lazy" decoding="async" onerror="posterFail(this)">` : `<span class="${cls} none" aria-hidden="true"></span>`;
};
const NAME = {
  weekly: { one: "hét", many: "hetek", the: "a hét", prev: "előző hét", unit: "heti", to: "héthez", prevTo: "előző héthez", on: "héten", onThe: "a héten", inW: "hetében", gen: "hetének", poss: "hete" },
  weekend: { one: "hétvége", many: "hétvégék", the: "a hétvége", prev: "előző hétvége", unit: "hétvégi", to: "hétvégéhez", prevTo: "előző hétvégéhez", on: "hétvégén", onThe: "a hétvégén", inW: "hétvégéjében", gen: "hétvégéjének", poss: "hétvégéje" },
};

/* ---------------------------------------------------------------- Chart.js közös */
function chartDefaults() {
  if (!window.Chart) return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = isM() ? 11 : 12;
  Chart.defaults.scale.ticks.maxRotation = 0;
  Chart.defaults.scale.ticks.autoSkipPadding = isM() ? 10 : 6;
  Chart.defaults.plugins.legend.labels.font = { size: isM() ? 11 : 12 };
  Chart.defaults.color = css("--text-secondary");
  Chart.defaults.borderColor = css("--grid");
  Chart.defaults.plugins.legend.labels.boxWidth = 10;
  Chart.defaults.plugins.legend.labels.boxHeight = 10;
  Chart.defaults.plugins.legend.labels.color = css("--text-primary");
  Chart.defaults.plugins.tooltip.backgroundColor = css("--surface-1");
  Chart.defaults.plugins.tooltip.titleColor = css("--text-primary");
  Chart.defaults.plugins.tooltip.bodyColor = css("--text-primary");
  Chart.defaults.plugins.tooltip.borderColor = css("--border");
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.padding = 10;
  Chart.defaults.maintainAspectRatio = false;
  Chart.defaults.animation.duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350;
}
function mkChart(id, cfg) {
  if (!window.Chart) return null;
  if (S.charts[id]) S.charts[id].destroy();
  const el = $(id);
  if (!el) return null;
  S.charts[id] = new Chart(el, cfg);
  return S.charts[id];
}
// mobilon rövidebb tengelyfeliratok és kevesebb osztás (a getterek a grafikon létrehozásakor értékelődnek ki)
const axisFt = { ticks: { callback: v => isM() ? fmtFt(v).replace(" Ft", "") : fmtFt(v), get maxTicksLimit() { return isM() ? 5 : 8; } }, grid: { color: () => css("--grid") }, border: { display: false } };
const axisNum = { ticks: { callback: v => isM() ? fmtNum(v).replace(" millió", " M") : fmtNum(v), get maxTicksLimit() { return isM() ? 5 : 8; } }, grid: { color: () => css("--grid") }, border: { display: false } };
const axisPlain = { grid: { display: false }, border: { color: () => css("--border") } };

/* ---------------------------------------------------------------- időszak-választó (tartományok) */
const SCOPE_OF_TAB = { attekintes: "ov", forgalmazok: "dist", rekordok: "rec" };
const scopeOf = () => SCOPE_OF_TAB[S.tab] || "ov";
const periodStarts = M => M._byStart || (M._byStart = new Map(M.periods.map((p, i) => [p[0], i])));

/**
 * A kiválasztott időszak feloldása az adott nézetre (scope: ov | dist | rec).
 * S.sel[scope]: "p" egy hét/hétvége (S.period) · "rytd" idei év · "r4|r13|r52" utolsó N nap · "yÉÉÉÉ" teljes év · "custom" egyéni · "all" minden idők
 * Visszaad: { idx: [periódus-indexek], kind, label, year, single, v, warn }
 */
function resolveScope(M, scope) {
  const v = S.sel[scope], last = M.periods.length - 1, lastStart = M.periods[last][0];
  const all = M.periods.map((_, i) => i);
  let idx, kind = "range", year = null, warn = "";
  if (v === "p") { idx = [Math.min(Math.max(S.period ?? last, 0), last)]; kind = "single"; }
  else if (v === "all") { idx = all; kind = "all"; }
  else if (v === "rytd") { const y = M.meta[last].year; idx = all.filter(i => M.meta[i].year === y); year = y; }
  else if (/^r\d+$/.test(v)) { const days = { r4: 28, r13: 91, r52: 364 }[v] || 364; idx = all.filter(i => daysBetween(M.periods[i][0], lastStart) < days); }
  else if (/^y\d{4}$/.test(v)) { year = +v.slice(1); idx = all.filter(i => M.meta[i].year === year); kind = "year"; }
  else if (v === "custom") {
    const { from, to } = S.custom;
    idx = all.filter(i => (!from || M.periods[i][0] >= from) && (!to || M.periods[i][0] <= to));
    if (from && to && from > to) warn = "A kezdőnap későbbi, mint a záró nap.";
    else if (!idx.length) warn = "A megadott napok közé nem esik adat.";
    if (warn) { idx = [last]; kind = "single"; }
  } else idx = [last];
  if (!idx.length) idx = [last];
  const a = M.periods[idx[0]], b = M.periods[idx[idx.length - 1]];
  let label;
  if (kind === "single") label = fmtPeriod(a);
  else if (kind === "all") label = `${a[0].slice(0, 4)}–${b[1].slice(0, 4)} (minden adat)`;
  else if (kind === "year" && year) label = `${year}${idx.includes(last) ? ` (${fmtDate(b[1], false)}-ig)` : ""}`;
  else label = fmtPeriod([a[0], b[1]]);
  return { v, idx, kind, year, label, single: idx.length === 1, warn };
}
/** ugyanazok a periódusok N nappal korábban (csak ha legalább 60%-uk létezik) */
function shiftIdx(M, idx, days) {
  const bs = periodStarts(M), out = [];
  for (const i of idx) { const j = bs.get(addDays(M.periods[i][0], -days)); if (j != null) out.push(j); }
  return out.length >= Math.max(1, Math.ceil(idx.length * 0.6)) ? out : null;
}
const prevIdxOf = (M, sc) => shiftIdx(M, sc.idx, 7 * sc.idx.length);
const yoyIdxOf = (M, sc) => shiftIdx(M, sc.idx, 364);
const sumRange = (T, idx) => idx.reduce((a, i) => ({ rev: a.rev + T[i].rev, adm: a.adm + T[i].adm, n: a.n + T[i].n }), { rev: 0, adm: 0, n: 0 });
/** filmenkénti összesítés a tartományban (bevétel és néző összege, hetek száma, utolsó összesített érték) */
function aggRows(M, idx) {
  const m = new Map();
  for (const i of idx) for (const r of M.byPeriod[i]) {
    let o = m.get(r.f);
    if (!o) { o = { f: r.f, rev: 0, adm: 0, weeks: 0, isNew: false, cumRev: 0, cumAdm: 0, screens: null, best: 0 }; m.set(r.f, o); }
    o.rev += r.rev; o.adm += r.adm || 0; o.weeks++; o.cumRev = r.cumRev; o.cumAdm = r.cumAdm;
    if (r.isNew) o.isNew = true;
    if (r.screens) o.screens = Math.max(o.screens || 0, r.screens);
  }
  return [...m.values()].sort((a, b) => b.rev - a.rev);
}

/* ---------------------------------------------------------------- ÁTTEKINTÉS */
function renderOverview() {
  const M = S.M[S.mode], sc = resolveScope(M, "ov");
  if (sc.single) renderOverviewSingle(M, sc.idx[0]); else renderOverviewRange(M, sc);
}
const ratio = (a, b) => b ? a / b - 1 : null;
function renderOverviewSingle(M, pi) {
  const N = NAME[S.mode];
  const all = M.byPeriod[pi], Tm = M.totals[pi];
  const TT = totalsOf(M), rows = fr(all), T = TT[pi];
  const pp = prevIndex(M, pi), yy = yoyIndex(M, pi);
  const Tp = pp >= 0 ? TT[pp] : null, Ty = yy >= 0 ? TT[yy] : null;
  const y = M.meta[pi].year;
  const ytdNow = ytd(M, pi, "rev", TT);
  const ytdPrev = yy >= 0 ? ytd(M, yy, "rev", TT) : null;
  const avgTicket = T.adm ? T.rev / T.adm : null;
  const avgTicketY = Ty && Ty.adm ? Ty.rev / Ty.adm : null;
  const who = S.dist ? `${S.dist} – ` : "";

  $("kpis").innerHTML = [
    kpi(`${who}${N.unit} bevétel`, fmtFt(T.rev), `${delta(Tp ? ratio(T.rev, Tp.rev) : null)} az ${N.prevTo} · ${delta(Ty ? ratio(T.rev, Ty.rev) : null)} tavalyhoz`),
    S.dist
      ? kpi("Piaci részesedés", share(Tm.rev ? T.rev / Tm.rev : null), `${distRankIn(all, S.dist)}. a forgalmazók között`)
      : kpi("Látogatók", fmtInt(T.adm), `${delta(Tp ? ratio(T.adm, Tp.adm) : null)} · ${delta(Ty ? ratio(T.adm, Ty.adm) : null)} tavalyhoz`),
    kpi("Átlagos jegyár", avgTicket ? fmtInt(avgTicket) + " Ft" : "–", Ty && avgTicketY ? `tavaly: ${fmtInt(avgTicketY)} Ft (${delta(avgTicket / avgTicketY - 1)})` : "&nbsp;"),
    kpi(`${who}${y} eddig`, fmtFt(ytdNow), ytdPrev ? `${delta(ytdNow / ytdPrev - 1)} a tavalyi azonos időszakhoz` : "&nbsp;"),
    kpi("Filmek adattal", fmtInt(T.n), `${rows.filter(r => r.isNew).length} új bemutató`),
  ].join("");

  const ins = insights(M, pi);
  if (S.dist) ins.unshift(distInsight(M, pi));
  $("insights").innerHTML = ins.map(s => `<li>${s}</li>`).join("");
  $("toplistTitle").textContent = `Toplista – ${fmtPeriod(M.periods[pi])}${S.dist ? " – " + S.dist : ""}`;
  S.tl = { all, rows, T: Tm, agg: false };
  renderToplist();
  drawTop10(rows.slice(0, 10), Tm, false);
}

function renderOverviewRange(M, sc) {
  const N = NAME[S.mode], n = sc.idx.length;
  const TT = totalsOf(M), Tm = sumRange(M.totals, sc.idx), T = sumRange(TT, sc.idx);
  const all = aggRows(M, sc.idx), rows = S.dist ? all.filter(r => inDist(r.f)) : all;
  const pi = prevIdxOf(M, sc), yi = yoyIdxOf(M, sc);
  const Tp = pi ? sumRange(TT, pi) : null, Ty = yi ? sumRange(TT, yi) : null;
  const avgTicket = T.adm ? T.rev / T.adm : null, avgTicketY = Ty && Ty.adm ? Ty.rev / Ty.adm : null;
  const who = S.dist ? `${S.dist} – ` : "";

  $("kpis").innerHTML = [
    kpi(`${who}bevétel (${n} ${N.one})`, fmtFt(T.rev), `${delta(Tp ? ratio(T.rev, Tp.rev) : null)} az előző ${n} ${N.to} · ${delta(Ty ? ratio(T.rev, Ty.rev) : null)} tavalyhoz`),
    S.dist
      ? kpi("Piaci részesedés", share(Tm.rev ? T.rev / Tm.rev : null), `${distRankIn(all, S.dist)}. a forgalmazók között`)
      : kpi("Látogatók", fmtInt(T.adm), `${delta(Tp ? ratio(T.adm, Tp.adm) : null)} · ${delta(Ty ? ratio(T.adm, Ty.adm) : null)} tavalyhoz`),
    kpi("Átlagos jegyár", avgTicket ? fmtInt(avgTicket) + " Ft" : "–", Ty && avgTicketY ? `tavaly: ${fmtInt(avgTicketY)} Ft (${delta(avgTicket / avgTicketY - 1)})` : "&nbsp;"),
    kpi(`Egy ${N.one} átlaga`, fmtFt(T.rev / n), Tp && Tp.rev ? `${delta(ratio(T.rev, Tp.rev))} az előző időszakhoz` : "&nbsp;"),
    kpi("Filmek adattal", fmtInt(rows.length), `${rows.filter(r => r.isNew).length} új bemutató`),
  ].join("");

  const ins = rangeInsights(M, sc, rows, T, Tm, Tp, Ty);
  if (S.dist) ins.unshift(rangeDistInsight(M, sc, rows, all, T, Tm));
  $("insights").innerHTML = ins.map(s => `<li>${s}</li>`).join("");
  $("toplistTitle").textContent = `Toplista – ${sc.label} (összesítve)${S.dist ? " – " + S.dist : ""}`;
  S.tl = { all, rows, T: Tm, agg: true };
  renderToplist();
  drawTop10(rows.slice(0, 10), Tm, true);
}

function rangeInsights(M, sc, rows, T, Tm, Tp, Ty) {
  const N = NAME[S.mode], n = sc.idx.length, out = [], TT = totalsOf(M);
  if (!rows.length) return ["Ebben az időszakban nincs adat."];
  let s = `A(z) <b>${esc(sc.label)}</b> időszak (${n} ${N.one}) összbevétele <b>${fmtFt(T.rev)}</b> (${fmtInt(T.adm)} látogató), egy ${N.one} átlagosan ${fmtFt(T.rev / n)}`;
  const parts = [];
  if (Tp && Tp.rev) parts.push(`${pct(T.rev / Tp.rev - 1)} az előző azonos hosszú időszakhoz`);
  if (Ty && Ty.rev) parts.push(`${pct(T.rev / Ty.rev - 1)} a tavalyi azonos időszakhoz`);
  if (parts.length) s += `, ami ${parts.join(" és ")} képest`;
  out.push(s + ".");

  if (n >= 3) {
    const ranked = sc.idx.map(i => [i, TT[i].rev]).sort((a, b) => b[1] - a[1]);
    const [bi, bv] = ranked[0], [wi, wv] = ranked[ranked.length - 1];
    const bf = fr(M.byPeriod[bi])[0];
    out.push(`Legerősebb ${N.one}: <b>${fmtPeriod(M.periods[bi])}</b> (${fmtFt(bv)}${bf ? `, első: ${esc(filmName(bf.f))}` : ""}); leggyengébb: ${fmtPeriod(M.periods[wi])} (${fmtFt(wv)}).`);
  }
  const t = rows[0];
  out.push(`A legtöbbet hozó film a(z) <b>${esc(filmName(t.f))}</b> (${esc(filmDist(t.f))}): ${fmtFt(t.rev)}, a piac ${share(t.rev / Tm.rev)}-a; ${t.weeks} ${N.on} át szerepelt a listán az időszakban.`);

  const news = rows.filter(r => r.isNew);
  if (news.length) {
    const b = news[0];
    out.push(`${news.length} film nyitott az időszakban, együtt a bevétel ${share(news.reduce((a, r) => a + r.rev, 0) / Tm.rev)}-át hozták. A legerősebb közülük a(z) <b>${esc(filmName(b.f))}</b> (${fmtFt(b.rev)} az időszakban).`);
  } else out.push("Az időszakban nem nyitott új film a listán.");

  const top3 = rows.slice(0, 3).reduce((a, r) => a + r.rev, 0) / Tm.rev;
  const dist = new Map();
  rows.forEach(r => dist.set(filmDist(r.f), (dist.get(filmDist(r.f)) || 0) + r.rev));
  const dl = [...dist.entries()].sort((a, b) => b[1] - a[1]);
  out.push(`A top 3 film adja a bevétel ${share(top3)}-át. A forgalmazók közül a(z) <b>${esc(dl[0][0])}</b> vezet (${share(dl[0][1] / Tm.rev)})${dl[1] ? `, mögötte a(z) ${esc(dl[1][0])} (${share(dl[1][1] / Tm.rev)})` : ""}.`);
  return out;
}
function rangeDistInsight(M, sc, rows, all, T, Tm) {
  if (!rows.length) return `A(z) <b>${esc(S.dist)}</b> filmjeinek ebben az időszakban nincs adata a listán.`;
  const b = rows[0];
  return `A(z) <b>${esc(S.dist)}</b> ${rows.length} filmje ${fmtFt(T.rev)} bevételt hozott, ez a piac ${share(T.rev / Tm.rev)}-a ` +
    `(${distRankIn(all, S.dist)}. hely a forgalmazók között). Legjobb filmje a(z) <b>${esc(filmName(b.f))}</b> (${fmtFt(b.rev)}).`;
}

function drawTop10(top, Tm, agg) {
  const N = NAME[S.mode];
  mkChart("cTop10", {
    type: "bar",
    data: {
      labels: top.map(r => trunc(filmName(r.f), 28)),
      datasets: [{ data: top.map(r => r.rev), backgroundColor: S.dist ? distColor(S.dist) : css("--s1"), borderRadius: 4, borderSkipped: "start", barPercentage: .8, categoryPercentage: .9 }],
    },
    options: {
      indexAxis: "y",
      plugins: { legend: { display: false }, tooltip: { callbacks: {
        title: it => filmName(top[it[0].dataIndex].f),
        label: it => { const r = top[it.dataIndex]; return [`${fmtFt(r.rev, false)} (${share(r.rev / Tm.rev)} a piacból)`, `${fmtInt(r.adm)} látogató`, agg ? `${r.weeks} ${N.one} a listán · ${filmDist(r.f)}` : `${r.week ?? "?"}. ${N.one} · ${filmDist(r.f)}`]; },
      } } },
      scales: { x: axisFt, y: { ...axisPlain, ticks: { autoSkip: false } } },
      onClick: (e, els) => { if (els.length) openFilm(top[els[0].index].f); },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? "pointer" : "default"; },
    },
  });
  const mx = top.length ? top[0].rev : 1;
  $("top10M").innerHTML = top.map(r => `<li class="click" data-f="${r.f}"><div class="hb-top"><span class="hb-t">${esc(filmName(r.f))}</span><span class="hb-v">${fmtFt(r.rev)}</span></div>
    <div class="hb-bar"><span style="width:${Math.max(2, r.rev / mx * 100).toFixed(1)}%;background:${S.dist ? distColor(S.dist) : css("--s1")}"></span></div></li>`).join("");
}
function distRankIn(rows, d) {
  const m = new Map(); rows.forEach(r => m.set(filmDist(r.f), (m.get(filmDist(r.f)) || 0) + r.rev));
  return [...m.entries()].sort((a, b) => b[1] - a[1]).findIndex(e => e[0] === d) + 1 || "–";
}
function distInsight(M, pi) {
  const N = NAME[S.mode], rows = fr(M.byPeriod[pi]), Tm = M.totals[pi];
  if (!rows.length) return `A(z) <b>${esc(S.dist)}</b> filmjeinek ebben az időszakban nincs adata a listán.`;
  const sum = rows.reduce((a, r) => a + r.rev, 0), b = rows[0];
  return `A(z) <b>${esc(S.dist)}</b> ${rows.length} filmje ${fmtFt(sum)} bevételt hozott ${N.onThe}, ez a piac ${share(sum / Tm.rev)}-a ` +
    `(${distRankIn(M.byPeriod[pi], S.dist)}. hely a forgalmazók között). Legjobb filmje a(z) <b>${esc(filmName(b.f))}</b> ` +
    `(${M.byPeriod[pi].indexOf(b) + 1}. hely, ${fmtFt(b.rev)}).`;
}
const trunc = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
const kpi = (l, v, s) => `<div class="kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`;

function renderToplist() {
  const tl = S.tl, N = NAME[S.mode];
  if (!tl) return;
  const { all, rows, T, agg } = tl;
  const list = $("showAll").checked ? rows : rows.slice(0, 20);
  const empty = "Ennek a forgalmazónak ebben az időszakban nincs filmje a listán.";
  if (!agg) {
    $("toplist").innerHTML = `<thead><tr>
      <th class="n">#</th><th colspan="2">Film</th><th>Forgalmazó</th><th class="n">${N.one}</th><th class="n">Mozi</th>
      <th class="n">Bevétel</th><th class="n">Részes.</th><th class="n">Változás</th><th class="n">Látogató</th><th class="n">Jegyár</th><th class="n">Összesen</th></tr></thead><tbody>` +
      (list.map(r => `<tr class="click" data-f="${r.f}">
        <td class="n">${all.indexOf(r) + 1}</td>
        <td class="pcell">${posterImg(r.f)}</td>
        <td><div class="t1">${esc(filmName(r.f))}${r.isNew ? '<span class="badge">ÚJ</span>' : ""}</div><div class="t2">${esc(S.films[r.f][0])}</div></td>
        <td>${esc(filmDist(r.f))}</td>
        <td class="n">${r.week ?? "–"}</td>
        <td class="n">${r.screens ?? "–"}</td>
        <td class="n">${fmtFt(r.rev)}</td>
        <td class="n">${share(r.rev / T.rev)}</td>
        <td class="n">${r.isNew ? "–" : delta(r.chg)}</td>
        <td class="n">${fmtInt(r.adm)}</td>
        <td class="n">${r.adm ? fmtInt(r.rev / r.adm) : "–"}</td>
        <td class="n">${fmtFt(r.cumRev)}</td></tr>`).join("") || `<tr><td colspan="12" class="note">${empty}</td></tr>`) + "</tbody>";
    $("toplistM").innerHTML = list.map(r => mrow({
      f: r.f, rank: all.indexOf(r) + 1, attrs: `data-f="${r.f}"`,
      title: esc(filmName(r.f)) + (r.isNew ? '<span class="badge">ÚJ</span>' : ""),
      sub: `${esc(filmDist(r.f))} · ${r.week ?? "–"}. ${N.one}${r.screens ? ` · ${r.screens} mozi` : ""}`,
      line3: `${fmtInt(r.adm)} néző · ${r.adm ? fmtInt(r.rev / r.adm) + " Ft" : "–"} · össz. ${fmtFt(r.cumRev)}`,
      val: fmtFt(r.rev), chg: r.isNew ? '<span class="badge soft">nyitás</span>' : delta(r.chg),
    })).join("") || `<li class="note">${empty}</li>`;
  } else {
    $("toplist").innerHTML = `<thead><tr>
      <th class="n">#</th><th colspan="2">Film</th><th>Forgalmazó</th><th class="n">${cap(NAME[S.mode].many)} a listán</th>
      <th class="n">Bevétel az időszakban</th><th class="n">Részes.</th><th class="n">Látogató</th><th class="n">Jegyár</th><th class="n">Összesen (egész életút)</th></tr></thead><tbody>` +
      (list.map(r => `<tr class="click" data-f="${r.f}">
        <td class="n">${all.indexOf(r) + 1}</td>
        <td class="pcell">${posterImg(r.f)}</td>
        <td><div class="t1">${esc(filmName(r.f))}${r.isNew ? '<span class="badge">ÚJ</span>' : ""}</div><div class="t2">${esc(S.films[r.f][0])}</div></td>
        <td>${esc(filmDist(r.f))}</td>
        <td class="n">${r.weeks}</td>
        <td class="n">${fmtFt(r.rev)}</td>
        <td class="n">${share(r.rev / T.rev)}</td>
        <td class="n">${fmtInt(r.adm)}</td>
        <td class="n">${r.adm ? fmtInt(r.rev / r.adm) : "–"}</td>
        <td class="n">${fmtFt(r.cumRev)}</td></tr>`).join("") || `<tr><td colspan="10" class="note">${empty}</td></tr>`) + "</tbody>";
    $("toplistM").innerHTML = list.map(r => mrow({
      f: r.f, rank: all.indexOf(r) + 1, attrs: `data-f="${r.f}"`,
      title: esc(filmName(r.f)) + (r.isNew ? '<span class="badge">ÚJ</span>' : ""),
      sub: `${esc(filmDist(r.f))} · ${r.weeks} ${N.one} a listán`,
      line3: `${fmtInt(r.adm)} néző · ${r.adm ? fmtInt(r.rev / r.adm) + " Ft" : "–"} · össz. ${fmtFt(r.cumRev)}`,
      val: fmtFt(r.rev), chg: `<span class="ms">${share(r.rev / T.rev)}</span>`,
    })).join("") || `<li class="note">${empty}</li>`;
  }
}

/** Automatikus szöveges értelmezés az adott időszakhoz. */
function insights(M, pi) {
  const N = NAME[S.mode], rows = M.byPeriod[pi], T = M.totals[pi], out = [];
  if (!rows.length) return ["Ebben az időszakban nincs adat."];
  const pp = prevIndex(M, pi), yy = yoyIndex(M, pi);
  const Tp = pp >= 0 ? M.totals[pp] : null, Ty = yy >= 0 ? M.totals[yy] : null;

  // 1. piac összesen
  let s = `${cap(N.the)} összbevétele <b>${fmtFt(T.rev)}</b> (${fmtInt(T.adm)} látogató)`;
  const parts = [];
  if (Tp && Tp.rev) parts.push(`${pct(T.rev / Tp.rev - 1)} az ${N.prevTo}`);
  if (Ty && Ty.rev) parts.push(`${pct(T.rev / Ty.rev - 1)} a tavalyi azonos időszakhoz`);
  if (parts.length) s += `, ami ${parts.join(" és ")} képest`;
  out.push(s + ".");

  // 2. éllovas
  const t = rows[0];
  let lead = `Az élen a(z) <b>${esc(filmName(t.f))}</b> (${esc(filmDist(t.f))}) áll ${fmtFt(t.rev)} bevétellel, ez a piac ${share(t.rev / T.rev)}-a`;
  if (t.isNew) lead += "; ez a nyitó " + N.poss;
  else if (t.week) lead += `; a ${t.week}. ${N.inW} jár${t.chg != null ? `, bevétele ${pct(t.chg)}` : ""}`;
  const led = leaderStreak(M, pi, t.f);
  if (led > 1) lead += `. Zsinórban ${led}. alkalommal első`;
  out.push(lead + ".");

  // 3. új bemutatók
  const news = rows.filter(r => r.isNew);
  if (news.length) {
    const b = news[0];
    const rk = rows.indexOf(b) + 1;
    const newsShare = news.reduce((a, r) => a + r.rev, 0) / T.rev;
    let ns = `${news.length} új bemutató került a listára, együtt a bevétel ${share(newsShare)}-át hozták. A legerősebb a(z) <b>${esc(filmName(b.f))}</b> (${rk}. hely, ${fmtFt(b.rev)})`;
    const rankAll = openingRank(M, b);
    if (rankAll && rankAll <= 100) ns += `, ami a 2016 óta mért ${N.unit} nyitások között a ${rankAll}. legjobb`;
    out.push(ns + ".");
  } else out.push("Nem volt új bemutató adattal a listán.");

  // 4. visszatartó erő
  const hold = rows.filter(r => !r.isNew && r.chg != null && r.prev >= 3e6);
  if (hold.length >= 3) {
    const med = median(hold.map(r => r.chg));
    const best = [...hold].sort((a, b) => b.chg - a.chg)[0];
    const worst = [...hold].sort((a, b) => a.chg - b.chg)[0];
    let hs = `A már futó filmek bevétele mediánban ${pct(med)} értékben változott. ` +
      `Legjobban a(z) <b>${esc(filmName(best.f))}</b> tartotta magát (${pct(best.chg)})`;
    if (worst !== best) hs += `, legnagyobbat a(z) ${esc(filmName(worst.f))} esett (${pct(worst.chg)})`;
    hs += ".";
    if (med < -0.55) hs += " Ez erősebb a szokásosnál, ami jellemzően erős új konkurenciára vagy ünnep utáni visszaesésre utal.";
    else if (med > -0.2) hs += " Ez kifejezetten jó megtartás, gyakori iskolai szünetekben és ünnepi időszakokban.";
    out.push(hs);
  }

  // 5. koncentráció és forgalmazó
  const top3 = rows.slice(0, 3).reduce((a, r) => a + r.rev, 0) / T.rev;
  const dist = new Map();
  rows.forEach(r => dist.set(filmDist(r.f), (dist.get(filmDist(r.f)) || 0) + r.rev));
  const dl = [...dist.entries()].sort((a, b) => b[1] - a[1]);
  out.push(`A top 3 film adja a bevétel ${share(top3)}-át${top3 > 0.7 ? ", ami erősen koncentrált piacot jelez" : top3 < 0.45 ? ", vagyis a kereslet szokatlanul szétterült" : ""}. ` +
    `A forgalmazók közül a(z) <b>${esc(dl[0][0])}</b> vezet (${share(dl[0][1] / T.rev)})${dl[1] ? `, mögötte a(z) ${esc(dl[1][0])} (${share(dl[1][1] / T.rev)})` : ""}.`);

  // 6. mérföldkövek
  const ms = [];
  for (const r of rows) {
    if (r.cumRev == null) continue;
    for (const th of [1e9, 5e8, 1e8]) {
      if (r.cumRev >= th && r.cumRev - r.rev < th) { ms.push(`a(z) ${esc(filmName(r.f))} átlépte a ${fmtFt(th)}-ot (összesen ${fmtFt(r.cumRev)})`); break; }
    }
  }
  if (ms.length) out.push("Mérföldkő: " + ms.slice(0, 3).join("; ") + ".");

  // 7. év eleje óta
  if (yy >= 0) {
    const a = ytd(M, pi), b = ytd(M, yy);
    if (b) out.push(`${M.meta[pi].year} eleje óta a ${N.unit} toplisták összege ${fmtFt(a)}, ${pct(a / b - 1)} a tavalyi azonos időszakhoz képest.`);
  }
  return out;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
function leaderStreak(M, pi, f) {
  let n = 0;
  for (let i = pi; i >= 0; i--) { const r = M.byPeriod[i][0]; if (r && r.f === f) n++; else break; }
  return n;
}
let openingCache = {};
function openings(M) {
  if (openingCache[S.mode]) return openingCache[S.mode];
  const l = [];
  for (const [f, rs] of M.byFilm) { const r = rs.find(x => x.isNew) || null; if (r) l.push(r); }
  l.sort((a, b) => b.rev - a.rev);
  return (openingCache[S.mode] = l);
}
function openingRank(M, r) { const i = openings(M).indexOf(r); return i >= 0 ? i + 1 : null; }

/* ---------------------------------------------------------------- PIAC */
function yearColor(y, allYears) {
  const recent = allYears.slice(-8);
  const i = recent.indexOf(y);
  return i >= 0 ? seriesColor(7 - i) : css("--other");
}
function renderMarket() {
  const M = S.M[S.mode], key = S.mktMetric, TT = totalsOf(M);
  const years = [...new Set(M.meta.map(m => m.year))];
  if (!S.years) S.years = years.slice(-4);
  S.years = S.years.filter(y => years.includes(y));
  $("yearChips").innerHTML = years.map(y => `<button class="chip ${S.years.includes(y) ? "on" : ""}" data-y="${y}">
    <span class="sw" style="background:${S.years.includes(y) ? yearColor(y, years) : "transparent"};border:1px solid ${yearColor(y, years)}"></span>${y}</button>`).join("");

  const maxWk = 53;
  const labels = Array.from({ length: maxWk }, (_, i) => i + 1);
  const sets = [], cumSets = [];
  for (const y of [...S.years].sort()) {
    const data = Array(maxWk).fill(null), cum = Array(maxWk).fill(null), names = Array(maxWk).fill(null);
    let c = 0;
    M.meta.forEach((m, i) => { if (m.year === y && m.wk <= maxWk) { data[m.wk - 1] = TT[i][key]; names[m.wk - 1] = i; } });
    for (let w = 0; w < maxWk; w++) { if (data[w] != null) { c += data[w]; cum[w] = c; } }
    const col = yearColor(y, years);
    const common = { label: String(y), borderColor: col, backgroundColor: col, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: .25, spanGaps: false, _idx: names };
    sets.push({ ...common, data });
    cumSets.push({ ...common, data: cum.map((v, w) => (data[w] == null && w > lastIdx(data)) ? null : v) });
  }
  const axis = key === "rev" ? axisFt : axisNum;
  const fmtV = key === "rev" ? fmtFt : v => fmtInt(v) + " fő";
  const tip = {
    mode: "index", intersect: false,
    callbacks: {
      title: it => `${it[0].label}. ${NAME[S.mode].one} az évben`,
      label: it => {
        const pi = it.dataset._idx[it.dataIndex];
        const first = pi != null ? fr(M.byPeriod[pi])[0] : null;
        const extra = first ? ` · ${S.dist ? "legjobb" : "1."}: ${trunc(filmName(first.f), 26)}` : "";
        return `${it.dataset.label}: ${fmtV(it.raw)}${it.chart.canvas.id === "cYears" ? extra : ""}`;
      },
    },
  };
  mkChart("cYears", { type: "line", data: { labels, datasets: sets },
    options: { interaction: { mode: "index", intersect: false }, plugins: { tooltip: tip, legend: { position: "bottom" } },
      scales: { x: { ...axisPlain, title: { display: true, text: `${NAME[S.mode].one} sorszáma az éven belül` }, ticks: { maxTicksLimit: isM() ? 7 : 14 } }, y: { ...axis, beginAtZero: true } } } });
  mkChart("cCum", { type: "line", data: { labels, datasets: cumSets },
    options: { interaction: { mode: "index", intersect: false }, plugins: { tooltip: tip, legend: { position: "bottom" } },
      scales: { x: { ...axisPlain, ticks: { maxTicksLimit: isM() ? 7 : 14 } }, y: { ...axis, beginAtZero: true } } } });

  // halmozott megjegyzés: az aktuális év hol tart
  const last = M.periods.length - 1, ly = M.meta[last].year, yy = yoyIndex(M, last);
  $("cumNote").textContent = yy >= 0
    ? `${ly} az utolsó adatig (${fmtPeriod(M.periods[last])}): ${key === "rev" ? fmtFt(ytd(M, last, key, TT)) : fmtInt(ytd(M, last, key, TT)) + " látogató"}, ${pct(ytd(M, last, key, TT) / ytd(M, yy, key, TT) - 1)} a tavalyi azonos időszakhoz képest.`
    : "";

  // éves tábla
  const byY = new Map();
  M.meta.forEach((m, i) => {
    const o = byY.get(m.year) || { rev: 0, adm: 0, n: 0, films: new Set(), news: 0 };
    o.rev += TT[i].rev; o.adm += TT[i].adm; o.n++;
    fr(M.byPeriod[i]).forEach(r => { o.films.add(r.f); if (r.isNew) o.news++; });
    byY.set(m.year, o);
  });
  const ys = [...byY.keys()].sort((a, b) => b - a);
  $("yearTable").innerHTML = `<thead><tr><th>Év</th><th class="n lp">${cap(NAME[S.mode].many)}</th><th class="n">Bevétel</th><th class="n">vs. előző év</th><th class="n">Látogató</th><th class="n lp">vs. előző év</th><th class="n">Átl. jegyár</th><th class="n lp">Bemutatók</th><th class="lp">Év filmje</th></tr></thead><tbody>` +
    ys.map(y => {
      const o = byY.get(y), p = byY.get(y - 1);
      const top = topFilmOfYear(M, y);
      return `<tr><td class="t1">${y}</td><td class="n lp">${o.n}</td><td class="n">${fmtFt(o.rev)}</td><td class="n">${p && p.rev ? delta(o.rev / p.rev - 1) : "–"}</td>
        <td class="n">${fmtNum(o.adm)}</td><td class="n lp">${p && p.adm ? delta(o.adm / p.adm - 1) : "–"}</td><td class="n">${o.adm ? fmtInt(o.rev / o.adm) + " Ft" : "–"}</td>
        <td class="n lp">${o.news}</td><td class="lp">${top ? esc(filmName(top[0])) + ` <span class="t2">${fmtFt(top[1])}</span>` : "–"}</td></tr>`;
    }).join("") + "</tbody>";
}
const lastIdx = a => { for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return i; return -1; };
function topFilmOfYear(M, y) {
  const m = new Map();
  M.meta.forEach((x, i) => { if (x.year === y) fr(M.byPeriod[i]).forEach(r => m.set(r.f, (m.get(r.f) || 0) + r.rev)); });
  let best = null; for (const e of m) if (!best || e[1] > best[1]) best = e;
  return best;
}

/* ---------------------------------------------------------------- FILMEK */
function filmLabel(f) {
  const [o, h, , rel] = S.films[f];
  return `${h}${o && o !== h ? " / " + o : ""} (${rel ? rel.slice(0, 4) : "?"})`;
}
let filmIndex = null;
function buildFilmSearch() {
  const M = S.M.weekly;
  // csak a heti adatban szereplő filmek (a szűrt forgalmazóé), legutóbbiak elöl
  const last = new Map();
  for (const [f, rs] of M.byFilm) if (inDist(f)) last.set(f, rs[rs.length - 1].p);
  filmIndex = [...last.keys()].sort((a, b) => last.get(b) - last.get(a));
  $("filmList").innerHTML = filmIndex.map(f => `<option value="${esc(filmLabel(f))}">`).join("");
}
function onFilmSearch() {
  const inp = $("filmSearch"), v = inp.value.trim();
  const f = filmIndex.find(i => filmLabel(i) === v);
  if (f == null) return;
  if (S.filmView === "cmp") { addCmp(f); inp.value = ""; renderFilms(); }
  else location.hash = "#filmek/" + f;
}
function openFilm(f) { location.hash = "#filmek/" + f; }

/* --- összehasonlítási lista: minden filmnek állandó színhelye van (a szín a filmhez tartozik, nem a sorrendhez) */
const cmpSlot = f => S.cmpSlots.get(f);
S.cmpSlots = new Map();
function addCmp(f) {
  if (S.cmp.includes(f)) return true;
  if (S.cmp.length >= CMP_MAX) { S.cmpFull = true; return false; }
  const used = new Set(S.cmpSlots.values());
  let slot = 0; while (used.has(slot)) slot++;
  S.cmpSlots.set(f, slot); S.cmp.push(f); S.cmpFull = false;
  return true;
}
function rmCmp(f) { S.cmp = S.cmp.filter(x => x !== f); S.cmpSlots.delete(f); S.cmpFull = false; }
const cmpColor = f => seriesColor(cmpSlot(f) ?? 0);

const MET = {
  rev: { name: "bevétel", Name: "Bevétel", acc: "bevételét", toOpen: "bevételéhez", cum: "Összbevétel", fmt: v => fmtFt(v), axis: () => axisFt, val: r => r.rev, cumv: r => r.cumRev },
  adm: { name: "nézőszám", Name: "Nézőszám", acc: "nézőszámát", toOpen: "nézőszámához", cum: "Összes néző", fmt: v => fmtInt(v) + " fő", axis: () => axisNum, val: r => r.adm, cumv: r => r.cumAdm },
};
/** egy film összefoglaló mutatói az aktuális módban (heti/hétvégi) */
function filmStats(f) {
  const M = S.M[S.mode], rs = M.byFilm.get(f) || [];
  if (!rs.length) return null;
  const last = rs[rs.length - 1], open = rs.find(r => r.isNew) || rs[0];
  const second = rs.find(r => r.week === 2);
  return {
    f, rs, open, last,
    total: last.cumRev, totalAdm: last.cumAdm,
    mult: open.rev ? last.cumRev / open.rev : null,
    secondChg: second && second.chg != null ? second.chg : null,
    weeks: rs.length,
    peak: Math.min(...rs.map(r => M.byPeriod[r.p].indexOf(r) + 1)),
    avgTicket: last.cumAdm ? last.cumRev / last.cumAdm : null,
    drops: rs.filter(r => r.chg != null && !r.isNew && r.prev >= 1e6).map(r => r.chg),
  };
}

function renderFilms() {
  const M = S.M[S.mode];
  if (S.film == null) {
    const top = fr(M.byPeriod[M.periods.length - 1])[0] || M.byPeriod[M.periods.length - 1][0];
    S.film = top ? top.f : filmIndex[0];
  }
  const cmp = S.filmView === "cmp";
  $("filmOne").hidden = cmp; $("filmCmp").hidden = !cmp;
  $("filmView").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === S.filmView));
  $("cmpBadge").textContent = S.cmp.length; $("cmpBadge").hidden = !S.cmp.length;
  $("filmSearch").placeholder = cmp ? "Film hozzáadása az összehasonlításhoz…" : "Film keresése címre…";
  $("filmMetric").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.m === S.filmMetric));
  if (cmp) renderFilmCmp(); else renderFilmOne();
}

/* --- Egy film --- */
function renderFilmOne() {
  const M = S.M[S.mode], N = NAME[S.mode], X = MET[S.filmMetric];
  const f = S.film, st = filmStats(f);
  const [orig, hu, dist, rel, poster, tmdb] = S.films[f];
  const inCmp = S.cmp.includes(f);
  const pimg = poster
    ? `<img class="fo-poster" src="${POSTER(poster, 185)}" alt="${esc(hu)} plakátja" onerror="posterFail(this)">`
    : `<div class="fo-poster none" aria-hidden="true"></div>`;
  const head = `<div class="fo-top">${pimg}<div class="fo-title">
      <h2>${esc(hu)}</h2>
      <div class="fo-meta">${orig && orig !== hu ? esc(orig) + " · " : ""}${esc(dist)} · bemutató: ${fmtDate(rel)}${tmdb ? ` · <a href="https://www.themoviedb.org/movie/${tmdb}" target="_blank" rel="noopener">TMDb</a>` : ""}</div>
      <div class="fo-actions"><button class="btn ${inCmp ? "" : "primary"}" id="cmpToggle" data-f="${f}">${inCmp ? "✓ Az összehasonlításban – eltávolítás" : "+ Hozzáadás az összehasonlításhoz"}</button></div>
    </div></div>`;
  if (!st) {
    $("filmDetail").innerHTML = `<article class="card">${head}<p class="note">Ehhez a filmhez nincs ${N.unit} adat. Próbáld a másik nézetet (Heti/Hétvégi a jobb felső sarokban).</p></article>`;
    if (S.charts.cFilm) { S.charts.cFilm.destroy(); delete S.charts.cFilm; }
    return;
  }
  const { rs, open } = st;
  const openRank = openingRank(M, open);
  const openVal = S.filmMetric === "adm" ? `${fmtInt(open.adm)} néző` : fmtFt(open.rev);
  $("filmDetail").innerHTML = `<article class="card film-one">${head}
    <div class="stats">
      ${stat("Összbevétel", fmtFt(st.total), `${fmtInt(st.totalAdm)} néző`)}
      ${stat(`Nyitó ${N.one}`, openVal, openRank ? `${openRank}. legjobb nyitás 2016 óta` : "")}
      ${stat("Multiplikátor", st.mult ? nf1.format(st.mult) + "×" : "–", "összbevétel / nyitás")}
      ${stat(`2. ${N.one} változása`, st.secondChg != null ? pct(st.secondChg) : "–", st.drops.length ? `medián esés: ${pct(median(st.drops))}` : "")}
      ${stat("Legjobb helyezés", st.peak + ".", `${st.weeks} ${N.one} a listán`)}
      ${stat("Átlagos jegyár", st.avgTicket ? fmtInt(st.avgTicket) + " Ft" : "–", "")}
    </div>
    ${filmVerdict(st.mult, rs.find(r => r.week === 2), st.drops, N) ? `<p class="verdict">${filmVerdict(st.mult, rs.find(r => r.week === 2), st.drops, N)}</p>` : ""}
    <h3 class="sect">${cap(N.unit)} ${X.name} a bemutató óta</h3>
    <p class="how">Egy oszlop egy ${N.one}. Minél lassabban kisebbednek az oszlopok, annál jobban megtartotta a közönséget a film.</p>
    <div class="chart h220"><canvas id="cFilm"></canvas></div>
    <details class="tbl-more"><summary>Részletes táblázat (${rs.length} ${N.one})</summary>
      <div class="table-wrap"><table class="tbl sticky1"><thead><tr><th>Időszak</th><th class="n">${cap(N.one)}</th><th class="n">Hely</th><th class="n lp">Mozi</th><th class="n">Bevétel</th><th class="n">Változás</th><th class="n">Néző</th><th class="n lp">Összbevétel</th><th class="n lp">Összes néző</th></tr></thead><tbody>
      ${rs.map(r => `<tr><td>${fmtPeriod(M.periods[r.p])}</td><td class="n">${r.week ?? "–"}</td><td class="n">${M.byPeriod[r.p].indexOf(r) + 1}</td><td class="n lp">${r.screens ?? "–"}</td><td class="n">${fmtFt(r.rev)}</td><td class="n">${r.isNew ? "–" : delta(r.chg)}</td><td class="n">${fmtInt(r.adm)}</td><td class="n lp">${fmtFt(r.cumRev)}</td><td class="n lp">${fmtInt(r.cumAdm)}</td></tr>`).join("")}
      </tbody></table></div></details>
  </article>`;
  mkChart("cFilm", {
    type: "bar",
    data: { labels: rs.map(r => r.week != null ? (r.week <= 0 ? "elő." : `${r.week}.`) : fmtDate(M.periods[r.p][0], false)),
      datasets: [{ data: rs.map(X.val), backgroundColor: css("--s1"), borderRadius: 3, borderSkipped: "start", maxBarThickness: 32 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: {
      title: it => { const r = rs[it[0].dataIndex]; return `${r.preview ? "Előzetes vetítések" : (r.week ?? "?") + ". " + N.one}: ${fmtPeriod(M.periods[r.p])}`; },
      label: it => { const r = rs[it.dataIndex]; return [`Bevétel: ${fmtFt(r.rev, false)}`, `Néző: ${fmtInt(r.adm)}`, `Változás: ${r.isNew ? "nyitás" : pct(r.chg)}`, `Helyezés: ${M.byPeriod[r.p].indexOf(r) + 1}.`, `${X.cum}: ${X.fmt(X.cumv(r))}`]; } } } },
      scales: { x: { ...axisPlain, title: { display: true, text: `${N.one} a bemutató óta` } }, y: { ...X.axis(), beginAtZero: true } } },
  });
}
const stat = (l, v, s) => `<div class="stat"><div class="l">${l}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ""}</div>`;
function filmVerdict(mult, second, drops, N) {
  if (!mult) return "";
  const parts = [];
  if (S.mode === "weekly") {
    if (mult >= 5) parts.push("Kiemelkedően hosszú életű film: a nyitó hét az összbevétel kis része, a közönség hétről hétre visszajár vagy szájhagyomány viszi.");
    else if (mult >= 3) parts.push("Kiegyensúlyozott pálya: a nyitás után is érdemi bevételt termelt.");
    else if (mult < 2.2) parts.push("Nyitásra épülő film: a bevétel nagy része az első hetekben jött be, ami jellemző a rajongói érdeklődésre épülő bemutatókra.");
  }
  if (second && second.chg != null) {
    if (second.chg > -0.3) parts.push(`A második ${N.one} esése (${pct(second.chg)}) kifejezetten kicsi, ez erős szájhagyományt jelez.`);
    else if (second.chg < -0.6) parts.push(`A második ${N.one} esése (${pct(second.chg)}) erős, a kereslet gyorsan kifulladt.`);
  }
  return parts.join(" ");
}

/* --- Összehasonlítás --- */
const CMP_MODES = {
  cum: { title: (X, N) => `Halmozott ${X.name}`, how: (X, N) => `Minden vonal egy film összesített ${X.acc} mutatja a bemutató óta eltelt ${N.many} szerint. Amelyik vonal magasabbra ér, az hozott többet; ahol egy vonal ellaposodik, ott kifulladt a film.` },
  week: { title: (X, N) => `${cap(N.unit)} ${X.name}`, how: (X, N) => `A vonalak az egyes ${N.many} ${X.acc} mutatják a bemutató óta. A kezdőpont a nyitás nagysága, a lejtés pedig azt, milyen gyorsan fogy a közönség.` },
  idx: { title: (X, N) => `${X.Name} a nyitó ${N.one} %-ában`, how: (X, N) => `Minden film a saját nyitó ${N.gen} ${X.toOpen} van mérve (a kezdőpont mindig 100%). Így a különböző méretű filmek is összevethetők: amelyik vonal lassabban esik, az tartotta meg jobban a közönségét.` },
};
function cmpValue(r, open, mode, X) {
  if (mode === "cum") return X.cumv(r);
  if (mode === "week") return X.val(r);
  const o = X.val(open); return o ? X.val(r) / o * 100 : null;
}
function renderFilmCmp() {
  const M = S.M[S.mode], N = NAME[S.mode], X = MET[S.filmMetric], mode = S.cmpMode;
  // első belépéskor a jelenlegi top 3-mal töltjük fel, hogy legyen mit nézni
  if (!S.cmpInit) { S.cmpInit = true; if (!S.cmp.length) fr(M.byPeriod[M.periods.length - 1]).slice(0, 3).forEach(r => addCmp(r.f)); }
  $("cmpBadge").textContent = S.cmp.length; $("cmpBadge").hidden = !S.cmp.length;
  $("cmpMode").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.c === mode));
  $("cmpHint").textContent = `${S.cmp.length}/${CMP_MAX} film` + (S.cmpFull ? " – elérted a maximumot, előbb távolíts el egyet" : "");
  $("cmpHint").classList.toggle("warn", !!S.cmpFull);
  const sts = S.cmp.map(filmStats), has = sts.filter(Boolean);
  const empty = $("cmpEmpty");
  empty.hidden = S.cmp.length > 0;
  $("cmpBody").hidden = !S.cmp.length;
  if (!S.cmp.length) { if (S.charts.cCmp) { S.charts.cCmp.destroy(); delete S.charts.cCmp; } return; }

  // táblázat: soronként egy film, oszloponként egy mutató; a legjobb érték kiemelve
  const col = (fn, better) => { const vals = has.map(fn).filter(v => v != null && isFinite(v)); return vals.length > 1 ? (better === "max" ? Math.max(...vals) : Math.min(...vals)) : null; };
  const best = {
    open: col(s => X.val(s.open), "max"), total: col(s => X.cumv(s.last), "max"), mult: col(s => s.mult, "max"),
    second: col(s => s.secondChg, "max"), weeks: col(s => s.weeks, "max"), peak: col(s => s.peak, "min"),
  };
  const c = (v, b, txt) => `<td class="n${b != null && v === b ? " best" : ""}">${txt}</td>`;
  $("cmpTable").innerHTML = `<thead><tr><th>Film</th><th class="n">Nyitás<span class="u"> (${X.name})</span></th><th class="n">Összesen<span class="u"> (${X.name})</span></th><th class="n">Multiplikátor</th><th class="n">2. ${N.one} változása</th><th class="n lp">${cap(N.many)} a listán</th><th class="n lp">Legjobb hely</th><th class="n lp">Jegyár</th></tr></thead><tbody>` +
    S.cmp.map((f, i) => {
      const s = sts[i], [, hu, dist, rel] = S.films[f];
      const first = `<td><div class="cmp-film"><span class="sw" style="background:${cmpColor(f)}"></span>${posterImg(f, 92, "pst xs")}<div class="cf-t"><a href="#filmek/${f}" class="t1">${esc(hu)}</a><div class="t2">${esc(dist)} · ${rel ? rel.slice(0, 4) : "?"}</div></div><button class="x-btn" data-rm="${f}" title="Eltávolítás az összehasonlításból" aria-label="Eltávolítás">✕</button></div></td>`;
      if (!s) return `<tr>${first}<td colspan="7" class="note">Nincs ${N.unit} adat ehhez a filmhez</td></tr>`;
      return `<tr>${first}${c(X.val(s.open), best.open, X.fmt(X.val(s.open)))}${c(X.cumv(s.last), best.total, X.fmt(X.cumv(s.last)))}${c(s.mult, best.mult, s.mult ? nf1.format(s.mult) + "×" : "–")}${c(s.secondChg, best.second, s.secondChg != null ? pct(s.secondChg) : "–").replace('class="n', 'class="n')}` +
        `${c(s.weeks, best.weeks, s.weeks).replace('class="n', 'class="n lp')}${c(s.peak, best.peak, s.peak + ".").replace('class="n', 'class="n lp')}<td class="n lp">${s.avgTicket ? fmtInt(s.avgTicket) + " Ft" : "–"}</td></tr>`;
    }).join("") + "</tbody>";

  // grafikon
  $("cmpTitle").textContent = CMP_MODES[mode].title(X, N);
  $("cmpHow").textContent = CMP_MODES[mode].how(X, N);
  let maxW = 0;
  // a hosszan futó filmek ne húzzák szét a tengelyt: alapból a lényeg (az első hetek) látszik, a „Mind” az egész életutat
  const span = S.cmpSpan === "auto" ? (mode === "cum" ? "all" : "8") : S.cmpSpan;
  const raw = S.cmp.map(f => {
    const s = filmStats(f); if (!s) return null;
    const pts = s.rs.filter(r => !r.preview).map((r, k) => { const w = r.week ?? k + 1; maxW = Math.max(maxW, w); return { x: w, y: cmpValue(r, s.open, mode, X) }; });
    return { f, pts };
  }).filter(Boolean);
  const xmax = span === "all" ? Math.max(4, Math.min(maxW, 52)) : +span;
  const sets = raw.map(({ f, pts }) => ({ label: trunc(filmName(f), 26), data: pts.filter(p => p.x <= xmax), borderColor: cmpColor(f), backgroundColor: cmpColor(f), borderWidth: 2, pointRadius: 2.5, pointHoverRadius: 5, tension: .15 }));
  $("cmpSpan").querySelectorAll("button").forEach(b => { b.classList.toggle("on", b.dataset.s === span); b.textContent = b.dataset.s === "all" ? "Mind" : `Első ${b.dataset.s} ${N.one}`; });
  const step = (xmax <= 12 ? 1 : xmax <= 26 ? 2 : 4) * (isM() && xmax > 8 ? 2 : 1);
  const yAx = mode === "idx" ? { ticks: { callback: v => v + "%", get maxTicksLimit() { return isM() ? 5 : 8; } }, grid: { color: () => css("--grid") }, border: { display: false }, beginAtZero: true } : { ...X.axis(), beginAtZero: true };
  mkChart("cCmp", { type: "line", data: { datasets: sets },
    options: { interaction: { mode: "nearest", intersect: false },
      plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { title: it => `${it[0].raw.x}. ${N.one}`, label: it => `${it.dataset.label}: ${mode === "idx" ? nf0.format(it.raw.y) + "%" : X.fmt(it.raw.y)}` } } },
      scales: { x: { type: "linear", min: 1, max: xmax, ...axisPlain, ticks: { stepSize: step }, title: { display: true, text: `${N.one} a bemutató óta` } }, y: yAx } } });
}
function cmpQuick(kind) {
  const M = S.M[S.mode];
  let list = [];
  if (kind === "top") list = fr(M.byPeriod[M.periods.length - 1]).slice(0, 5).map(r => r.f);
  else if (kind === "open") list = openings(M).filter(r => inDist(r.f)).slice(0, 5).map(r => r.f);
  S.cmp = []; S.cmpSlots.clear(); S.cmpFull = false;
  list.forEach(addCmp);
  renderFilms();
}

/* ---------------------------------------------------------------- FORGALMAZÓK */
function distRanking() {
  // globális sorrend: teljes heti bevétel – ez rögzíti a színeket
  if (S._distRank) return S._distRank;
  const m = new Map();
  // az elmúlt ~3 év heti adatai alapján (a megszűnt forgalmazók ne foglaljanak színt)
  for (const l of S.M.weekly.byPeriod.slice(-156)) for (const r of l) m.set(filmDist(r.f), (m.get(filmDist(r.f)) || 0) + r.rev);
  S._distRank = [...m.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  return S._distRank;
}
function distColor(d) {
  const top = distRanking().slice(0, 7);
  const i = top.indexOf(d);
  return i >= 0 ? seriesColor(i) : css("--other");
}
function renderDistributors() {
  const M = S.M[S.mode];
  const sc = resolveScope(M, "dist"), idx = sc.idx, label = sc.label;
  const agg = new Map(); let tot = 0;
  for (const i of idx) for (const r of M.byPeriod[i]) {
    const d = filmDist(r.f);
    const o = agg.get(d) || { rev: 0, adm: 0, films: new Set(), best: null };
    o.rev += r.rev; o.adm += r.adm || 0; o.films.add(r.f); tot += r.rev;
    agg.set(d, o);
  }
  // legjobb film a tartományban
  for (const [d, o] of agg) {
    const fm = new Map();
    for (const i of idx) for (const r of M.byPeriod[i]) if (filmDist(r.f) === d) fm.set(r.f, (fm.get(r.f) || 0) + r.rev);
    o.best = [...fm.entries()].sort((a, b) => b[1] - a[1])[0];
  }
  // a tavalyi azonos időszak az összevetéshez
  const prevAgg = new Map(); let prevTot = 0;
  const yi = yoyIdxOf(M, sc);
  if (yi) for (const j of yi) for (const r of M.byPeriod[j]) { const d = filmDist(r.f); prevAgg.set(d, (prevAgg.get(d) || 0) + r.rev); prevTot += r.rev; }
  const list = [...agg.entries()].sort((a, b) => b[1].rev - a[1].rev);
  $("distShareTitle").textContent = `Piaci részesedés – ${label}`;
  const top = list.slice(0, 10);
  mkChart("cDist", { type: "bar",
    data: { labels: top.map(e => e[0]), datasets: [{ data: top.map(e => e[1].rev / tot), backgroundColor: top.map(e => distColor(e[0])), borderRadius: 4, borderSkipped: "start" }] },
    options: { indexAxis: "y", plugins: { legend: { display: false }, tooltip: { callbacks: { label: it => { const o = top[it.dataIndex][1]; return [`${share(o.rev / tot)} · ${fmtFt(o.rev)}`, `${o.films.size} film`]; } } } },
      scales: { x: { ticks: { callback: v => Math.round(v * 100) + "%" }, grid: { color: () => css("--grid") }, border: { display: false } }, y: { ...axisPlain, ticks: { autoSkip: false } } } } });
  $("distTable").innerHTML = `<thead><tr><th>Forgalmazó</th><th class="n">Részes.</th><th class="n">vs. tavaly</th><th class="n">Bevétel</th><th class="n lp">Filmek</th><th class="lp">Legjobb film</th></tr></thead><tbody>` +
    list.map(([d, o]) => {
      const ps = prevTot ? (prevAgg.get(d) || 0) / prevTot : null, cs = o.rev / tot;
      const dd = ps != null ? (cs - ps) * 100 : null;
      return `<tr class="${d === S.dist ? "sel" : ""}"><td class="t1"><span class="sw" style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${distColor(d)};margin-right:6px"></span>${esc(d)}</td>
      <td class="n">${share(cs)}</td><td class="n">${dd == null ? "–" : `<span class="delta ${dd > 0.05 ? "up" : dd < -0.05 ? "down" : ""}">${Math.abs(dd).toFixed(1).replace(".", ",")} pp</span>`}</td>
      <td class="n">${fmtFt(o.rev)}</td><td class="n lp">${o.films.size}</td><td class="lp">${o.best ? esc(trunc(filmName(o.best[0]), 30)) : "–"}</td></tr>`;
    }).join("") + "</tbody>";

  renderDistYears(M);

  // havi trend (utolsó 36 hónap)
  const W = S.M[S.mode];
  const months = new Map();
  W.periods.forEach((p, i) => {
    const k = p[0].slice(0, 7);
    const o = months.get(k) || new Map();
    for (const r of W.byPeriod[i]) { const d = filmDist(r.f); o.set(d, (o.get(d) || 0) + r.rev); }
    months.set(k, o);
  });
  const keys = [...months.keys()].sort().slice(isM() ? -18 : -36);
  const tops = distRanking().slice(0, 7);
  const groups = [...tops, "Egyéb"];
  const sets = groups.map((g, gi) => ({
    label: g,
    data: keys.map(k => {
      const o = months.get(k); let t = 0; for (const v of o.values()) t += v;
      if (!t) return 0;
      if (g === "Egyéb") { let s = 0; for (const [d, v] of o) if (!tops.includes(d)) s += v; return s / t; }
      return (o.get(g) || 0) / t;
    }),
    backgroundColor: gi < 7 ? seriesColor(gi) : css("--other"),
    borderColor: css("--surface-1"), borderWidth: 1, fill: true, pointRadius: 0, tension: .2,
  }));
  mkChart("cDistTrend", { type: "bar",
    data: { labels: keys.map(k => `${k.slice(0, 4)}. ${MONTHS[+k.slice(5) - 1]}`), datasets: sets },
    options: { interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: it => `${it.dataset.label}: ${share(it.raw)}` } } },
      scales: { x: { stacked: true, ...axisPlain, ticks: { maxTicksLimit: 12 } }, y: { stacked: true, max: 1, ticks: { callback: v => Math.round(v * 100) + "%" }, grid: { color: () => css("--grid") }, border: { display: false } } },
      datasets: { bar: { barPercentage: 1, categoryPercentage: .92, borderWidth: { top: 1 } } } } });
}

/** forgalmazó × év részesedési mátrix */
function renderDistYears(M) {
  const byY = new Map();
  M.meta.forEach((m, i) => {
    const o = byY.get(m.year) || { tot: 0, d: new Map() };
    for (const r of M.byPeriod[i]) { const d = filmDist(r.f); o.tot += r.rev; o.d.set(d, (o.d.get(d) || 0) + r.rev); }
    byY.set(m.year, o);
  });
  const years = [...byY.keys()].sort((a, b) => b - a);
  // sorok: az elmúlt 3 év top 10-e, plusz a szűrt forgalmazó, ha nincs benne
  const rowsD = distRanking().slice(0, 10);
  if (S.dist && !rowsD.includes(S.dist)) rowsD.push(S.dist);
  const cell = v => {
    if (!v) return `<td class="n heat" style="--h:0">–</td>`;
    const h = Math.min(1, v / 0.4);
    return `<td class="n heat${h > 0.55 ? " dark" : ""}" style="--h:${h.toFixed(3)}">${share(v)}</td>`;
  };
  $("distYears").innerHTML = `<thead><tr><th>Forgalmazó</th>${years.map(y => `<th class="n">${y}</th>`).join("")}</tr></thead><tbody>` +
    rowsD.map(d => `<tr class="${d === S.dist ? "sel" : ""}"><td class="t1"><span class="sw" style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${distColor(d)};margin-right:6px"></span>${esc(d)}</td>` +
      years.map(y => { const o = byY.get(y); return cell(o.tot ? (o.d.get(d) || 0) / o.tot : 0); }).join("") + "</tr>").join("") +
    `<tr class="sum"><td>Piac összesen</td>${years.map(y => `<td class="n">${fmtFt(byY.get(y).tot)}</td>`).join("")}</tr></tbody>`;
}

/* ---------------------------------------------------------------- BEMUTATÓK */
function isoWeek(iso) {
  const d = new Date(iso + "T00:00:00Z"); const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const fy = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - fy) / 864e5 - 3 + ((fy.getUTCDay() + 6) % 7)) / 7);
}
function relWhen(d, today) {
  // a mozihét csütörtöktől szerdáig tart: ha ma ebbe a hétbe esik, „ezen a héten”
  const diff = daysBetween(today, d);
  if (diff <= 0) return "ezen a héten";
  const n = Math.ceil(diff / 7);
  return n === 1 ? "jövő héten" : `${n} hét múlva`;
}
const DAYS = ["vasárnap", "hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat"];
function renderReleases() {
  const R = S.releases;
  if (!R || !R.items) { $("releases").innerHTML = '<p class="note">Nincs bemutató adat.</p>'; return; }
  const today = new Date().toISOString().slice(0, 10);
  const items = R.items.filter(x => x.date >= addDays(today, -6) && (!S.dist || x.dist === S.dist));
  const by = new Map();
  items.forEach(x => { if (!by.has(x.date)) by.set(x.date, []); by.get(x.date).push(x); });
  const weeks = [...by.keys()].sort().slice(0, 20);
  $("relSummary").textContent = items.length
    ? `${weeks.length} hét, ${weeks.reduce((a, d) => a + by.get(d).length, 0)} bemutató${S.dist ? " – " + S.dist : ""}`
    : "";
  $("releases").innerHTML = weeks.map(d => {
    const [y, m, day] = d.split("-").map(Number);
    const dow = DAYS[new Date(d + "T12:00:00Z").getUTCDay()];
    const list = by.get(d).sort((a, b) => distRanking().indexOf(a.dist) - distRanking().indexOf(b.dist));
    return `<section class="rel-week">
      <header class="rel-head">
        <div class="rel-date"><span class="m">${MONTHS[m - 1]}</span><span class="d">${day}</span></div>
        <div class="rel-meta"><div class="rel-when">${cap(relWhen(d, today))}</div>
          <div class="rel-sub">${y}. ${MONTHS[m - 1]} ${day}., ${dow} · ${isoWeek(d)}. naptári hét</div></div>
        <div class="rel-count">${list.length} film</div>
      </header>
      <ul class="rel-list">${list.map(x => `<li class="rel-item">
        <div class="rel-title"><b>${esc(x.hu || x.orig)}</b>${x.hu && x.hu !== x.orig ? `<span class="rel-orig">${esc(x.orig)}</span>` : ""}</div>
        <div class="rel-dist"><span class="dot" style="background:${distColor(x.dist)}"></span>${esc(x.dist)}</div>
        <div class="rel-tags">${x.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}${(x.genre || "").split(",").map(g => g.trim()).filter(Boolean).slice(0, 3).map(g => `<span class="genre">${esc(GENRE_HU[g] || g)}</span>`).join("")}${x.imdb ? `<a class="imdb" href="${esc(x.imdb)}" target="_blank" rel="noopener">IMDb</a>` : ""}</div>
      </li>`).join("")}</ul>
    </section>`;
  }).join("") || `<p class="note">Nincs közelgő bemutató${S.dist ? " ennél a forgalmazónál" : ""}.</p>`;
  $("relNote").textContent = `Forrás: ${decodeURIComponent(R.source.split("/").pop())} (feltöltve: ${R.uploaded.slice(0, 10)}). A dátumok a forgalmazók tervei, változhatnak. A szürke címkék (pl. 16, 12E, ART) a forrásban szereplő korhatár- és kategóriajelzések.`;
}
const GENRE_HU = { Action: "akció", Adventure: "kaland", Animation: "animáció", Biography: "életrajzi", Comedy: "vígjáték", Crime: "krimi",
  Documentary: "dokumentum", Drama: "dráma", Family: "családi", Fantasy: "fantasy", History: "történelmi", Horror: "horror", Music: "zenés",
  Musical: "musical", Mystery: "rejtély", Romance: "romantikus", "Sci-Fi": "sci-fi", Sport: "sport", Thriller: "thriller", War: "háborús", Western: "western" };
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

/* ---------------------------------------------------------------- REKORDOK */
function renderRecords() {
  const M = S.M[S.mode], N = NAME[S.mode], sc = resolveScope(M, "rec");
  const inSet = new Set(sc.idx), isAll = sc.kind === "all";
  const from = M.periods[sc.idx[0]][0], to = M.periods[sc.idx[sc.idx.length - 1]][1];
  const scopeTxt = isAll ? "minden idők" : sc.label;
  const A = S.alltime;
  if (A && A.items) {
    const okDist = x => !S.dist || fold(x.dist).includes(fold(S.dist).split(" ")[0]);
    const items = A.items.filter(x => okDist(x) && (isAll || (x.release && x.release >= from && x.release <= to))).slice(0, 50);
    $("allTitle").textContent = isAll ? "Minden idők legnagyobb bevételei" : `Legnagyobb bevételű filmek – ${sc.label} között bemutatva`;
    $("allTime").innerHTML = `<thead><tr><th class="n">#</th><th>Film</th><th class="n">Bemutató</th><th class="n">Bevétel</th><th class="n">Látogató</th></tr></thead><tbody>` +
      (items.map((x, i) => `<tr><td class="n">${i + 1}</td><td><div class="t1">${esc(titleCase(x.hu))}</div><div class="t2">${esc(x.dist)}</div></td><td class="n">${x.release ? x.release.slice(0, 4) : "–"}</td><td class="n">${fmtFt(x.rev)}</td><td class="n">${fmtInt(x.adm)}</td></tr>`).join("") || `<tr><td colspan="5" class="note">Nincs találat ebben az időszakban.</td></tr>`) + "</tbody>";
    $("allTimeM").innerHTML = items.map((x, i) => mrow({
      rank: i + 1, title: esc(titleCase(x.hu)), sub: `${esc(x.dist)} · ${x.release ? x.release.slice(0, 4) : "–"}`,
      val: fmtFt(x.rev), chg: `<span class="ms">${fmtInt(x.adm)} néző</span>` })).join("") || `<li class="note">Nincs találat ebben az időszakban.</li>`;
    $("allTimeNote").textContent = `Forrás: ${decodeURIComponent(A.source.split("/").pop())}. A lista a bemutató dátuma szerint szűrődik; nominális forintösszegek, a régebbi filmek a látogatószám alapján vethetők össze igazságosabban.`;
  }
  $("openTitle").textContent = isAll ? `Legerősebb nyitó ${N.many}` : `Legerősebb nyitó ${N.many} – ${sc.label}`;
  const op = openings(M).filter(r => inSet.has(r.p) && inDist(r.f)).slice(0, 30);
  const noOp = `Nincs találat ebben az időszakban.`;
  $("openings").innerHTML = `<thead><tr><th class="n">#</th><th colspan="2">Film</th><th class="n">Év</th><th class="n">Nyitás</th><th class="n">Látogató</th></tr></thead><tbody>` +
    (op.map((r, i) => `<tr class="click" data-f="${r.f}"><td class="n">${i + 1}</td><td class="pcell">${posterImg(r.f)}</td><td><div class="t1">${esc(filmName(r.f))}</div><div class="t2">${esc(filmDist(r.f))}</div></td><td class="n">${M.periods[r.p][0].slice(0, 4)}</td><td class="n">${fmtFt(r.rev)}</td><td class="n">${fmtInt(r.adm)}</td></tr>`).join("") || `<tr><td colspan="6" class="note">${noOp}</td></tr>`) + "</tbody>";
  $("openingsM").innerHTML = op.map((r, i) => mrow({ f: r.f, rank: i + 1, attrs: `data-f="${r.f}"`, title: esc(filmName(r.f)),
    sub: `${esc(filmDist(r.f))} · ${M.periods[r.p][0].slice(0, 4)}`, val: fmtFt(r.rev), chg: `<span class="ms">${fmtInt(r.adm)} néző</span>` })).join("") || `<li class="note">${noOp}</li>`;
  const best = totalsOf(M).map((t, i) => [i, t]).filter(([i]) => inSet.has(i)).sort((a, b) => b[1].rev - a[1].rev).slice(0, 20);
  $("bestTitle").textContent = (S.dist ? `A(z) ${S.dist} legerősebb ${N.many}` : `Legerősebb ${N.many} összbevétel szerint`) + (isAll ? "" : ` – ${sc.label}`);
  $("bestPeriods").innerHTML = `<thead><tr><th class="n">#</th><th>Időszak</th><th class="n">Bevétel</th><th class="n">Látogató</th><th>${S.dist ? "Legjobb film" : "Első helyezett"}</th></tr></thead><tbody>` +
    best.map(([i, t], k) => `<tr class="click" data-p="${i}"><td class="n">${k + 1}</td><td>${fmtPeriod(M.periods[i])}</td><td class="n">${fmtFt(t.rev)}</td><td class="n">${fmtInt(t.adm)}</td><td>${fr(M.byPeriod[i])[0] ? esc(filmName(fr(M.byPeriod[i])[0].f)) : "–"}</td></tr>`).join("") + "</tbody>";
  $("bestPeriodsM").innerHTML = best.map(([i, t], k) => mrow({ rank: k + 1, attrs: `data-p="${i}"`, title: fmtPeriod(M.periods[i]),
    sub: fr(M.byPeriod[i])[0] ? "1.: " + esc(filmName(fr(M.byPeriod[i])[0].f)) : "", val: fmtFt(t.rev), chg: `<span class="ms">${fmtInt(t.adm)} néző</span>` })).join("");
}
const fold = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const titleCase = s => s ? s.toLocaleLowerCase("hu").replace(/(^|[\s:(\-–.])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase("hu")) : s;

/* ---------------------------------------------------------------- vezérlés */
/** az időszak-választó legördülő menüje nézetenként (ov | dist | rec) */
function buildPeriodSelect(scope) {
  const M = S.M[S.mode], N = NAME[S.mode], sel = $("periodSel");
  const years = [...new Set(M.meta.map(m => m.year))].sort((a, b) => b - a);
  const latest = M.meta[M.meta.length - 1].year;
  const opt = (v, t) => `<option value="${v}">${t}</option>`;
  let h = "";
  if (scope === "rec") h += opt("all", "Minden idők");
  h += `<optgroup label="Tartomány">${opt("rytd", `${latest} eddig`)}${scope !== "rec" ? opt("r4", `Elmúlt 4 ${N.one}`) + opt("r13", `Elmúlt 13 ${N.one}`) : ""}${opt("r52", `Elmúlt 52 ${N.one}`)}${opt("custom", "Egyéni időszak…")}</optgroup>`;
  h += `<optgroup label="Teljes év">${years.map(y => opt("y" + y, y)).join("")}</optgroup>`;
  if (scope !== "rec") h += `<optgroup label="Egy ${N.one}">${M.periods.map((p, i) => opt("p" + i, fmtPeriod(p))).reverse().join("")}</optgroup>`;
  sel.innerHTML = h;
  const cur = S.sel[scope];
  sel.value = cur === "p" ? "p" + S.period : cur;
}
function initCustom() {
  const M = S.M[S.mode], last = M.periods.length - 1;
  S.custom.from = M.periods[Math.max(0, last - 7)][0];
  S.custom.to = M.periods[last][1];
}
function renderControls() {
  const t = S.tab, scope = SCOPE_OF_TAB[t], M = S.M[S.mode];
  document.body.dataset.tab = t;
  $("controls").style.display = t === "utmutato" ? "none" : "";
  $("controls").classList.toggle("only-dist", t === "bemutatok");
  const cr = $("customRange"), note = $("scopeNote");
  if (!scope) { cr.hidden = true; note.textContent = ""; return; }
  buildPeriodSelect(scope);
  const sc = resolveScope(M, scope), isC = S.sel[scope] === "custom";
  cr.hidden = !isC;
  if (isC) {
    $("cFrom").min = $("cTo").min = M.periods[0][0];
    $("cFrom").max = $("cTo").max = M.periods[M.periods.length - 1][1];
    $("cFrom").value = S.custom.from; $("cTo").value = S.custom.to;
  }
  const N = NAME[S.mode];
  note.classList.toggle("warn", !!sc.warn);
  note.textContent = sc.warn ? `${sc.warn} Az utolsó ${N.one} látszik.`
    : sc.single ? "" : `${sc.label} · ${sc.idx.length} ${N.one}${isC ? " (azok a " + N.many + ", amelyek kezdőnapja a megadott napok közé esik)" : ""}`;
}
function setMode(m) {
  if (!S.M[m]) return;
  const M0 = S.M[S.mode], M1 = S.M[m];
  // a kiválasztott időszakhoz legközelebbi kezdőnap a másik módban
  const start = M0.periods[Math.min(S.period, M0.periods.length - 1)][0];
  let best = M1.periods.length - 1;
  for (let i = M1.periods.length - 1; i >= 0; i--) if (M1.periods[i][0] <= start) { best = i; break; }
  S.mode = m; S.period = best;
  document.querySelectorAll("[data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === m));
  S.tl = null;
  render();
}
function render() {
  const t = S.tab;
  document.querySelectorAll(".view").forEach(v => v.hidden = v.id !== "v-" + t);
  document.querySelectorAll("#tabs a").forEach(a => a.classList.toggle("on", a.dataset.tab === t));
  document.querySelector(".top .mode").classList.toggle("off", t === "bemutatok" || t === "utmutato");
  const act = document.querySelector(`#tabs a[data-tab="${t}"]`);
  // a fülsor görgetése csak kényelmi funkció: ha egy böngésző nem támogatja, az oldal attól még ki kell rajzolódjon
  try { if (act && isM()) act.scrollIntoView({ block: "nearest", inline: "center" }); } catch (e) { /* nem kritikus */ }
  try { tabFades(); } catch (e) { /* nem kritikus */ }
  renderControls();
  if (t === "attekintes") renderOverview();
  else if (t === "piac") renderMarket();
  else if (t === "filmek") renderFilms();
  else if (t === "forgalmazok") renderDistributors();
  else if (t === "bemutatok") renderReleases();
  else if (t === "rekordok") renderRecords();
}
/** a fülsor szélein halványítás, ha van még görgethető tartalom */
function tabFades() {
  const n = $("tabs");
  n.classList.toggle("fade-l", n.scrollLeft > 4);
  n.classList.toggle("fade-r", n.scrollLeft + n.clientWidth < n.scrollWidth - 4);
}
function route() {
  const h = location.hash.replace(/^#/, "") || "attekintes";
  const [tab, arg] = h.split("/");
  S.tab = document.getElementById("v-" + tab) ? tab : "attekintes";
  if (S.tab === "filmek") {
    if (arg === "osszehasonlitas") S.filmView = "cmp";
    else { S.filmView = "one"; if (arg != null && S.films[+arg]) { S.film = +arg; } }
    $("filmSearch").value = "";
  }
  render();
  if (arg == null) window.scrollTo(0, 0);
}

function bind() {
  document.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => setMode(b.dataset.mode)));
  $("periodSel").addEventListener("change", e => {
    const v = e.target.value, scope = scopeOf(), m = /^p(\d+)$/.exec(v);
    if (m) { S.period = +m[1]; S.sel[scope] = "p"; }
    else { S.sel[scope] = v; if (v === "custom" && !S.custom.from) initCustom(); }
    render();
  });
  const onCustom = () => { S.custom.from = $("cFrom").value; S.custom.to = $("cTo").value; render(); };
  $("cFrom").addEventListener("change", onCustom); $("cTo").addEventListener("change", onCustom);
  $("filmView").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    location.hash = b.dataset.v === "cmp" ? "#filmek/osszehasonlitas" : "#filmek/" + S.film;
  });
  $("cmpMode").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; S.cmpMode = b.dataset.c; renderFilms(); });
  $("cmpSpan").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; S.cmpSpan = b.dataset.s; renderFilms(); });
  $("cmpTop").addEventListener("click", () => cmpQuick("top"));
  $("cmpOpen").addEventListener("click", () => cmpQuick("open"));
  $("cmpClear").addEventListener("click", () => { S.cmp = []; S.cmpSlots.clear(); S.cmpFull = false; renderFilms(); });
  $("showAll").addEventListener("change", renderToplist);
  $("filmSearch").addEventListener("change", onFilmSearch);
  $("filmSearch").addEventListener("input", onFilmSearch);
  $("distSel").addEventListener("change", e => { S.dist = e.target.value; buildFilmSearch(); render(); });
  $("filmMetric").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    S.filmMetric = b.dataset.m;
    $("filmMetric").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
    renderFilms();
  });
  $("mktMetric").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    S.mktMetric = b.dataset.m;
    $("mktMetric").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
    renderMarket();
  });
  $("yearChips").addEventListener("click", e => {
    const b = e.target.closest("[data-y]"); if (!b) return;
    const y = +b.dataset.y;
    if (S.years.includes(y)) { if (S.years.length > 1) S.years = S.years.filter(x => x !== y); }
    else if (S.years.length < 8) S.years.push(y);
    renderMarket();
  });
  document.addEventListener("click", e => {
    const rm = e.target.closest("[data-rm]");
    if (rm) { rmCmp(+rm.dataset.rm); renderFilms(); return; }
    const tg = e.target.closest("#cmpToggle");
    if (tg) { const f = +tg.dataset.f; if (S.cmp.includes(f)) rmCmp(f); else if (!addCmp(f)) { S.cmpView = true; location.hash = "#filmek/osszehasonlitas"; return; } renderFilms(); return; }
    const tr = e.target.closest("tr[data-f], .click[data-f]");
    if (tr) { openFilm(+tr.dataset.f); return; }
    const tp = e.target.closest("tr[data-p], .click[data-p]");
    if (tp) { S.period = +tp.dataset.p; S.sel.ov = "p"; location.hash = "#attekintes"; }
  });
  window.addEventListener("hashchange", route);
  $("tabs").addEventListener("scroll", tabFades, { passive: true });
  window.addEventListener("resize", tabFades);
  // a töréspont átlépésekor a grafikonok újrarajzolása a mobilos/asztali beállításokkal
  MQ.addEventListener?.("change", () => { chartDefaults(); render(); });
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener?.("change", () => { chartDefaults(); render(); });
}

async function init() {
  try {
    const [films, weekly, meta] = await Promise.all([getJSON("films"), getJSON("weekly"), getJSON("meta")]);
    S.films = films.films; S.meta = meta;
    S.M.weekly = prepareMode(weekly);
    S.period = S.M.weekly.periods.length - 1;
    const [weekend, releases, alltime] = await Promise.all([
      getJSON("weekend").catch(() => null), getJSON("releases").catch(() => null), getJSON("alltime").catch(() => null)]);
    if (weekend && weekend.periods.length) S.M.weekend = prepareMode(weekend);
    else document.querySelector('[data-mode="weekend"]').disabled = true;
    S.releases = releases; S.alltime = alltime;
  } catch (e) {
    $("loading").hidden = true;
    $("error").hidden = false;
    $("error").textContent = "Az adatok betöltése nem sikerült: " + e.message;
    return;
  }
  $("loading").hidden = true;
  chartDefaults();
  const W = S.M.weekly, E = S.M.weekend;
  $("fresh").innerHTML = `Legutóbbi heti: <b>${fmtPeriod(W.periods[W.periods.length - 1])}</b>` +
    (E ? ` · hétvégi: <b>${fmtPeriod(E.periods[E.periods.length - 1])}</b>` : "");
  $("genInfo").textContent = `Utolsó frissítés: ${S.meta.generated.replace("T", " ").replace("Z", " UTC")}.`;
  const dl = distRanking();
  const extra = (S.releases?.items || []).map(x => x.dist).filter(d => !dl.includes(d));
  $("distSel").innerHTML = '<option value="">Minden forgalmazó</option>' +
    [...dl, ...new Set(extra)].map(d => `<option>${esc(d)}</option>`).join("");
  try {
    buildFilmSearch();
    bind();
    route();
  } catch (e) { showFatal(e.message); }
}
init();
