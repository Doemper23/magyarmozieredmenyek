/* MME – Magyar mozieredmények. Statikus frontend, adat: data/*.json */
"use strict";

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
  cmp: [],                 // összevetett filmek indexei
  film: null,
};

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
    let run = 0;
    l.forEach((r, i) => {
      // a forrás „összesen” oszlopa néha elírt (pl. egy nagyságrenddel kisebb): ilyenkor a saját összegzés a jobb becslés
      run += r.rev || 0;
      if (r.cumRev == null || r.cumRev < run * 0.9) r.cumRev = run;
      if (r.cumAdm == null || (r.adm && r.cumAdm < r.adm)) r.cumAdm = null;
      if (r.prev == null && i > 0 && l[i - 1].p === r.p - 1) r.prev = l[i - 1].rev;
      r.chg = r.prev ? r.rev / r.prev - 1 : null;
      r.isNew = r.week === 1 || (i === 0 && (r.week == null || r.week <= 1));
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
function ytd(M, pi, key = "rev") {
  const y = M.meta[pi].year; let s = 0;
  for (let i = pi; i >= 0 && M.meta[i].year === y; i--) s += M.totals[i][key];
  return s;
}
function prevIndex(M, pi) { return pi > 0 ? pi - 1 : -1; }

const filmName = f => S.films[f][1] || S.films[f][0];
const filmDist = f => S.films[f][2];
const NAME = { weekly: { one: "hét", the: "a hét", prev: "előző hét", unit: "heti" }, weekend: { one: "hétvége", the: "a hétvége", prev: "előző hétvége", unit: "hétvégi" } };

/* ---------------------------------------------------------------- Chart.js közös */
function chartDefaults() {
  if (!window.Chart) return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = 12;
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
const axisFt = { ticks: { callback: v => fmtFt(v) }, grid: { color: () => css("--grid") }, border: { display: false } };
const axisNum = { ticks: { callback: v => fmtNum(v) }, grid: { color: () => css("--grid") }, border: { display: false } };
const axisPlain = { grid: { display: false }, border: { color: () => css("--border") } };

/* ---------------------------------------------------------------- ÁTTEKINTÉS */
function renderOverview() {
  const M = S.M[S.mode], pi = S.period, N = NAME[S.mode];
  const rows = M.byPeriod[pi], T = M.totals[pi];
  const pp = prevIndex(M, pi), yy = yoyIndex(M, pi);
  const Tp = pp >= 0 ? M.totals[pp] : null, Ty = yy >= 0 ? M.totals[yy] : null;
  const y = M.meta[pi].year;
  const ytdNow = ytd(M, pi);
  // tavalyi YTD ugyanaddig
  let ytdPrev = null;
  if (yy >= 0) ytdPrev = ytd(M, yy);
  const avgTicket = T.adm ? T.rev / T.adm : null;
  const avgTicketY = Ty && Ty.adm ? Ty.rev / Ty.adm : null;

  $("kpis").innerHTML = [
    kpi(`${N.unit} összbevétel`, fmtFt(T.rev), `${delta(Tp ? T.rev / Tp.rev - 1 : null)} az ${N.prev}hez · ${delta(Ty ? T.rev / Ty.rev - 1 : null)} tavalyhoz`),
    kpi("Látogatók", fmtInt(T.adm), `${delta(Tp ? T.adm / Tp.adm - 1 : null)} · ${delta(Ty ? T.adm / Ty.adm - 1 : null)} tavalyhoz`),
    kpi("Átlagos jegyár", avgTicket ? fmtInt(avgTicket) + " Ft" : "–", Ty ? `tavaly: ${fmtInt(avgTicketY)} Ft (${delta(avgTicket / avgTicketY - 1)})` : "&nbsp;"),
    kpi(`${y} eddig`, fmtFt(ytdNow), ytdPrev ? `${delta(ytdNow / ytdPrev - 1)} a tavalyi azonos időszakhoz` : "&nbsp;"),
    kpi("Filmek adattal", fmtInt(T.n), `${rows.filter(r => r.isNew).length} új bemutató`),
  ].join("");

  $("insights").innerHTML = insights(M, pi).map(s => `<li>${s}</li>`).join("");
  $("toplistTitle").textContent = `Toplista – ${fmtPeriod(M.periods[pi])}`;
  renderToplist();

  // Top 10 sáv
  const top = rows.slice(0, 10);
  mkChart("cTop10", {
    type: "bar",
    data: {
      labels: top.map(r => trunc(filmName(r.f), 28)),
      datasets: [{ data: top.map(r => r.rev), backgroundColor: css("--s1"), borderRadius: 4, borderSkipped: "start", barPercentage: .8, categoryPercentage: .9 }],
    },
    options: {
      indexAxis: "y",
      plugins: { legend: { display: false }, tooltip: { callbacks: {
        title: it => filmName(top[it[0].dataIndex].f),
        label: it => { const r = top[it.dataIndex]; return [`${fmtFt(r.rev, false)} (${share(r.rev / T.rev)})`, `${fmtInt(r.adm)} látogató`, `${r.week ?? "?"}. ${N.one} · ${filmDist(r.f)}`]; },
      } } },
      scales: { x: axisFt, y: { ...axisPlain, ticks: { autoSkip: false } } },
      onClick: (e, els) => { if (els.length) openFilm(top[els[0].index].f); },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? "pointer" : "default"; },
    },
  });
}
const trunc = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
const kpi = (l, v, s) => `<div class="kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`;

function renderToplist() {
  const M = S.M[S.mode], pi = S.period, N = NAME[S.mode];
  const rows = M.byPeriod[pi], T = M.totals[pi];
  const all = $("showAll").checked;
  const list = all ? rows : rows.slice(0, 20);
  $("toplist").innerHTML = `<thead><tr>
    <th class="n">#</th><th>Film</th><th>Forgalmazó</th><th class="n">${N.one}</th><th class="n">Mozi</th>
    <th class="n">Bevétel</th><th class="n">Részes.</th><th class="n">Változás</th><th class="n">Látogató</th><th class="n">Jegyár</th><th class="n">Összesen</th></tr></thead><tbody>` +
    list.map((r, i) => `<tr class="click" data-f="${r.f}">
      <td class="n">${i + 1}</td>
      <td><div class="t1">${esc(filmName(r.f))}${r.isNew ? '<span class="badge">ÚJ</span>' : ""}</div><div class="t2">${esc(S.films[r.f][0])}</div></td>
      <td>${esc(filmDist(r.f))}</td>
      <td class="n">${r.week ?? "–"}</td>
      <td class="n">${r.screens ?? "–"}</td>
      <td class="n">${fmtFt(r.rev)}</td>
      <td class="n">${share(r.rev / T.rev)}</td>
      <td class="n">${r.isNew ? "–" : delta(r.chg)}</td>
      <td class="n">${fmtInt(r.adm)}</td>
      <td class="n">${r.adm ? fmtInt(r.rev / r.adm) : "–"}</td>
      <td class="n">${fmtFt(r.cumRev)}</td></tr>`).join("") + "</tbody>";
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
  if (Tp && Tp.rev) parts.push(`${pct(T.rev / Tp.rev - 1)} az ${N.prev}hez`);
  if (Ty && Ty.rev) parts.push(`${pct(T.rev / Ty.rev - 1)} a tavalyi azonos időszakhoz`);
  if (parts.length) s += `, ami ${parts.join(" és ")} képest`;
  out.push(s + ".");

  // 2. éllovas
  const t = rows[0];
  let lead = `Az élen a(z) <b>${esc(filmName(t.f))}</b> (${esc(filmDist(t.f))}) áll ${fmtFt(t.rev)} bevétellel, ez a piac ${share(t.rev / T.rev)}-a`;
  if (t.isNew) lead += "; ez a nyitó " + N.one + "e";
  else if (t.week) lead += `; a ${t.week}. ${N.one}ében jár${t.chg != null ? `, bevétele ${pct(t.chg)}` : ""}`;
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
  const M = S.M[S.mode], key = S.mktMetric;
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
    M.meta.forEach((m, i) => { if (m.year === y && m.wk <= maxWk) { data[m.wk - 1] = M.totals[i][key]; names[m.wk - 1] = i; } });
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
        const extra = pi != null && M.byPeriod[pi][0] ? ` · 1.: ${trunc(filmName(M.byPeriod[pi][0].f), 26)}` : "";
        return `${it.dataset.label}: ${fmtV(it.raw)}${it.chart.canvas.id === "cYears" ? extra : ""}`;
      },
    },
  };
  mkChart("cYears", { type: "line", data: { labels, datasets: sets },
    options: { interaction: { mode: "index", intersect: false }, plugins: { tooltip: tip, legend: { position: "bottom" } },
      scales: { x: { ...axisPlain, title: { display: true, text: `${NAME[S.mode].one} sorszáma az éven belül` }, ticks: { maxTicksLimit: 14 } }, y: { ...axis, beginAtZero: true } } } });
  mkChart("cCum", { type: "line", data: { labels, datasets: cumSets },
    options: { interaction: { mode: "index", intersect: false }, plugins: { tooltip: tip, legend: { position: "bottom" } },
      scales: { x: { ...axisPlain, ticks: { maxTicksLimit: 14 } }, y: { ...axis, beginAtZero: true } } } });

  // halmozott megjegyzés: az aktuális év hol tart
  const last = M.periods.length - 1, ly = M.meta[last].year, yy = yoyIndex(M, last);
  $("cumNote").textContent = yy >= 0
    ? `${ly} az utolsó adatig (${fmtPeriod(M.periods[last])}): ${key === "rev" ? fmtFt(ytd(M, last, key)) : fmtInt(ytd(M, last, key)) + " látogató"}, ${pct(ytd(M, last, key) / ytd(M, yy, key) - 1)} a tavalyi azonos időszakhoz képest.`
    : "";

  // éves tábla
  const byY = new Map();
  M.meta.forEach((m, i) => {
    const o = byY.get(m.year) || { rev: 0, adm: 0, n: 0, films: new Set(), news: 0 };
    o.rev += M.totals[i].rev; o.adm += M.totals[i].adm; o.n++;
    M.byPeriod[i].forEach(r => { o.films.add(r.f); if (r.isNew) o.news++; });
    byY.set(m.year, o);
  });
  const ys = [...byY.keys()].sort((a, b) => b - a);
  $("yearTable").innerHTML = `<thead><tr><th>Év</th><th class="n">${NAME[S.mode].one}ek</th><th class="n">Bevétel</th><th class="n">vs. előző év</th><th class="n">Látogató</th><th class="n">vs. előző év</th><th class="n">Átl. jegyár</th><th class="n">Bemutatók</th><th>Év filmje</th></tr></thead><tbody>` +
    ys.map(y => {
      const o = byY.get(y), p = byY.get(y - 1);
      const top = topFilmOfYear(M, y);
      return `<tr><td class="t1">${y}</td><td class="n">${o.n}</td><td class="n">${fmtFt(o.rev)}</td><td class="n">${p ? delta(o.rev / p.rev - 1) : "–"}</td>
        <td class="n">${fmtNum(o.adm)}</td><td class="n">${p ? delta(o.adm / p.adm - 1) : "–"}</td><td class="n">${o.adm ? fmtInt(o.rev / o.adm) + " Ft" : "–"}</td>
        <td class="n">${o.news}</td><td>${top ? esc(filmName(top[0])) + ` <span class="t2">${fmtFt(top[1])}</span>` : "–"}</td></tr>`;
    }).join("") + "</tbody>";
}
const lastIdx = a => { for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return i; return -1; };
function topFilmOfYear(M, y) {
  const m = new Map();
  M.meta.forEach((x, i) => { if (x.year === y) M.byPeriod[i].forEach(r => m.set(r.f, (m.get(r.f) || 0) + r.rev)); });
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
  // csak a heti adatban szereplő filmek, legutóbbiak elöl
  const last = new Map();
  for (const [f, rs] of M.byFilm) last.set(f, rs[rs.length - 1].p);
  filmIndex = [...last.keys()].sort((a, b) => last.get(b) - last.get(a));
  $("filmList").innerHTML = filmIndex.map(f => `<option value="${esc(filmLabel(f))}">`).join("");
}
function onFilmSearch() {
  const v = $("filmSearch").value.trim();
  const f = filmIndex.find(i => filmLabel(i) === v);
  if (f != null) openFilm(f);
}
function openFilm(f) {
  S.film = f;
  if (!S.cmp.includes(f)) { S.cmp.push(f); if (S.cmp.length > 4) S.cmp.shift(); }
  location.hash = "#filmek/" + f;
}
function renderFilms() {
  const M = S.M[S.mode], N = NAME[S.mode];
  if (S.film == null) {
    const top = M.byPeriod[M.periods.length - 1][0];
    S.film = top ? top.f : filmIndex[0];
  }
  if (!S.cmp.length) S.cmp = M.byPeriod[M.periods.length - 1].slice(0, 3).map(r => r.f);
  if (!S.cmp.includes(S.film)) { S.cmp.push(S.film); if (S.cmp.length > 4) S.cmp.shift(); }
  const f = S.film, rs = M.byFilm.get(f) || [];
  const [orig, hu, dist, rel] = S.films[f];
  const el = $("filmDetail");
  if (!rs.length) {
    el.innerHTML = `<article class="card"><div class="film-head"><h2>${esc(hu)}</h2><span class="meta">${esc(orig)} · ${esc(dist)} · bemutató: ${fmtDate(rel)}</span></div>
      <p class="note">Ehhez a filmhez nincs ${N.unit} adat. Próbáld a másik nézetet (heti/hétvégi).</p></article>`;
    renderCompare(); return;
  }
  const lastR = rs[rs.length - 1];
  const total = Math.max(lastR.cumRev || 0, rs.reduce((a, r) => a + r.rev, 0));
  const totalAdm = Math.max(lastR.cumAdm || 0, rs.reduce((a, r) => a + (r.adm || 0), 0));
  const open = rs.find(r => r.isNew) || rs[0];
  const drops = rs.filter(r => r.chg != null && !r.isNew && r.prev >= 1e6).map(r => r.chg);
  const second = rs.find(r => r.week === 2);
  const peak = Math.min(...rs.map(r => M.byPeriod[r.p].indexOf(r) + 1));
  const mult = open && open.rev ? total / open.rev : null;
  const openRank = openingRank(M, open);
  const avgTicket = totalAdm ? total / totalAdm : null;

  el.innerHTML = `<article class="card">
    <div class="film-head"><h2>${esc(hu)}</h2><span class="meta">${esc(orig)} · ${esc(dist)} · bemutató: ${fmtDate(rel)}</span></div>
    <div class="kpis" style="margin-top:14px">
      ${kpi("Összbevétel", fmtFt(total), `${fmtInt(totalAdm)} látogató`)}
      ${kpi(`Nyitó ${N.one}`, fmtFt(open.rev), openRank ? `${openRank}. legjobb nyitás 2016 óta` : "&nbsp;")}
      ${kpi("Multiplikátor", mult ? nf1.format(mult) + "×" : "–", "összbevétel / nyitás")}
      ${kpi("2. " + N.one + " változása", second && second.chg != null ? pct(second.chg) : "–", drops.length ? `medián esés: ${pct(median(drops))}` : "&nbsp;")}
      ${kpi("Legjobb helyezés", peak + ".", `${rs.length} ${N.one} a listán`)}
      ${kpi("Átl. jegyár", avgTicket ? fmtInt(avgTicket) + " Ft" : "–", "&nbsp;")}
    </div>
    <p class="note" style="margin-bottom:12px">${filmVerdict(mult, second, drops, N)}</p>
    <div class="chart h320"><canvas id="cFilm"></canvas></div>
    <details style="margin-top:12px"><summary class="note">Táblázat</summary>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Időszak</th><th class="n">${N.one}</th><th class="n">Hely</th><th class="n">Mozi</th><th class="n">Bevétel</th><th class="n">Változás</th><th class="n">Látogató</th><th class="n">Összesen</th></tr></thead><tbody>
      ${rs.map(r => `<tr><td>${fmtPeriod(M.periods[r.p])}</td><td class="n">${r.week ?? "–"}</td><td class="n">${M.byPeriod[r.p].indexOf(r) + 1}</td><td class="n">${r.screens ?? "–"}</td><td class="n">${fmtFt(r.rev)}</td><td class="n">${r.isNew ? "–" : delta(r.chg)}</td><td class="n">${fmtInt(r.adm)}</td><td class="n">${fmtFt(r.cumRev)}</td></tr>`).join("")}
      </tbody></table></div></details>
  </article>`;
  mkChart("cFilm", {
    type: "bar",
    data: { labels: rs.map(r => r.week != null ? `${r.week}.` : fmtDate(M.periods[r.p][0], false)),
      datasets: [{ label: `${N.unit} bevétel`, data: rs.map(r => r.rev), backgroundColor: css("--s1"), borderRadius: 4, borderSkipped: "start", maxBarThickness: 36 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: {
      title: it => `${rs[it[0].dataIndex].week ?? "?"}. ${N.one}: ${fmtPeriod(M.periods[rs[it[0].dataIndex].p])}`,
      label: it => { const r = rs[it.dataIndex]; return [`Bevétel: ${fmtFt(r.rev, false)}`, `Változás: ${r.isNew ? "nyitás" : pct(r.chg)}`, `Helyezés: ${M.byPeriod[r.p].indexOf(r) + 1}.`, `Összesen: ${fmtFt(r.cumRev)}`]; } } } },
      scales: { x: { ...axisPlain, title: { display: true, text: `${N.one} a bemutató óta` } }, y: { ...axisFt, beginAtZero: true } } },
  });
  renderCompare();
}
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
function renderCompare() {
  const M = S.M[S.mode], N = NAME[S.mode];
  $("cmpChips").innerHTML = S.cmp.map((f, i) => `<button class="chip on" data-rm="${f}"><span class="sw" style="background:${seriesColor(i)}"></span>${esc(trunc(filmName(f), 34))} <span class="x">✕</span></button>`).join("");
  let maxW = 0;
  const sets = S.cmp.map((f, i) => {
    const rs = M.byFilm.get(f) || [];
    const pts = []; let c = 0;
    rs.forEach((r, k) => { c += r.rev; const w = r.week ?? k + 1; pts.push({ x: w, y: r.cumRev }); maxW = Math.max(maxW, w); });
    return { label: trunc(filmName(f), 34), data: pts, borderColor: seriesColor(i), backgroundColor: seriesColor(i), borderWidth: 2, pointRadius: 2, pointHoverRadius: 5, tension: .2 };
  });
  mkChart("cCmp", { type: "line", data: { datasets: sets },
    options: { parsing: true, interaction: { mode: "nearest", intersect: false },
      plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { title: it => `${it[0].raw.x}. ${N.one}`, label: it => `${it.dataset.label}: ${fmtFt(it.raw.y)}` } } },
      scales: { x: { type: "linear", min: 1, max: Math.max(4, Math.min(maxW, 30)), ...axisPlain, ticks: { stepSize: 1 }, title: { display: true, text: `${N.one} a bemutató óta` } }, y: { ...axisFt, beginAtZero: true } } } });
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
function periodRange() {
  const M = S.M[S.mode], v = $("distRange").value, pi = S.period;
  if (v === "period") return [[pi], fmtPeriod(M.periods[pi])];
  if (v === "52") { const a = []; for (let i = pi; i >= 0 && daysBetween(M.periods[i][0], M.periods[pi][0]) < 364; i--) a.push(i); return [a, `${fmtDate(M.periods[a[a.length - 1]][0])} – ${fmtDate(M.periods[pi][1])}`]; }
  const y = M.meta[pi].year, a = [];
  for (let i = pi; i >= 0 && M.meta[i].year === y; i--) a.push(i);
  return [a, `${y}. jan. 1. – ${fmtDate(M.periods[pi][1], false)}`];
}
function renderDistributors() {
  const M = S.M[S.mode];
  const [idx, label] = periodRange();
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
  // előző azonos hosszú tartomány összevetéshez
  const prevAgg = new Map(); let prevTot = 0;
  const yy = yoyIndex(M, S.period);
  if (yy >= 0) {
    const shift = S.period - yy;
    for (const i of idx) { const j = i - shift; if (j >= 0) for (const r of M.byPeriod[j]) { const d = filmDist(r.f); prevAgg.set(d, (prevAgg.get(d) || 0) + r.rev); prevTot += r.rev; } }
  }
  const list = [...agg.entries()].sort((a, b) => b[1].rev - a[1].rev);
  $("distShareTitle").textContent = `Piaci részesedés – ${label}`;
  const top = list.slice(0, 10);
  mkChart("cDist", { type: "bar",
    data: { labels: top.map(e => e[0]), datasets: [{ data: top.map(e => e[1].rev / tot), backgroundColor: top.map(e => distColor(e[0])), borderRadius: 4, borderSkipped: "start" }] },
    options: { indexAxis: "y", plugins: { legend: { display: false }, tooltip: { callbacks: { label: it => { const o = top[it.dataIndex][1]; return [`${share(o.rev / tot)} · ${fmtFt(o.rev)}`, `${o.films.size} film`]; } } } },
      scales: { x: { ticks: { callback: v => Math.round(v * 100) + "%" }, grid: { color: () => css("--grid") }, border: { display: false } }, y: { ...axisPlain, ticks: { autoSkip: false } } } } });
  $("distTable").innerHTML = `<thead><tr><th>Forgalmazó</th><th class="n">Részes.</th><th class="n">vs. tavaly</th><th class="n">Bevétel</th><th class="n">Filmek</th><th>Legjobb film</th></tr></thead><tbody>` +
    list.map(([d, o]) => {
      const ps = prevTot ? (prevAgg.get(d) || 0) / prevTot : null, cs = o.rev / tot;
      const dd = ps != null ? (cs - ps) * 100 : null;
      return `<tr><td class="t1"><span class="sw" style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${distColor(d)};margin-right:6px"></span>${esc(d)}</td>
      <td class="n">${share(cs)}</td><td class="n">${dd == null ? "–" : `<span class="delta ${dd > 0.05 ? "up" : dd < -0.05 ? "down" : ""}">${Math.abs(dd).toFixed(1).replace(".", ",")} pp</span>`}</td>
      <td class="n">${fmtFt(o.rev)}</td><td class="n">${o.films.size}</td><td>${o.best ? esc(trunc(filmName(o.best[0]), 30)) : "–"}</td></tr>`;
    }).join("") + "</tbody>";

  // havi trend (heti adatból mindig, utolsó 36 hónap)
  const W = S.M[S.mode];
  const months = new Map();
  W.periods.forEach((p, i) => {
    const k = p[0].slice(0, 7);
    const o = months.get(k) || new Map();
    for (const r of W.byPeriod[i]) { const d = filmDist(r.f); o.set(d, (o.get(d) || 0) + r.rev); }
    months.set(k, o);
  });
  const keys = [...months.keys()].sort().slice(-36);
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

/* ---------------------------------------------------------------- BEMUTATÓK */
function renderReleases() {
  const R = S.releases;
  if (!R || !R.items) { $("releases").innerHTML = '<p class="note">Nincs bemutató adat.</p>'; return; }
  const today = new Date().toISOString().slice(0, 10);
  const dists = [...new Set(R.items.map(x => x.dist))].sort((a, b) => a.localeCompare(b, "hu"));
  const sel = $("relDist");
  if (sel.options.length <= 1) sel.innerHTML = '<option value="">mind</option>' + dists.map(d => `<option>${esc(d)}</option>`).join("");
  const fd = sel.value;
  const items = R.items.filter(x => x.date >= addDays(today, -6) && (!fd || x.dist === fd));
  const by = new Map();
  items.forEach(x => { if (!by.has(x.date)) by.set(x.date, []); by.get(x.date).push(x); });
  $("releases").innerHTML = [...by.keys()].sort().slice(0, 16).map(d => `<div class="rel-week"><h3>${fmtDate(d)} (csütörtök) · ${by.get(d).length} film</h3>` +
    by.get(d).map(x => `<div class="rel-item"><div><b>${esc(x.hu || x.orig)}</b>${x.hu && x.hu !== x.orig ? `<div class="t2 g">${esc(x.orig)}</div>` : ""}</div>
      <div>${esc(x.dist)}${x.tags.length ? ` <span class="g">· ${esc(x.tags.join(", "))}</span>` : ""}</div>
      <div class="g">${esc(x.genre || "")}${x.imdb ? ` · <a href="${esc(x.imdb)}" target="_blank" rel="noopener">IMDb</a>` : ""}</div></div>`).join("") + "</div>").join("") || '<p class="note">Nincs találat.</p>';
  $("relNote").textContent = `Forrás: ${decodeURIComponent(R.source.split("/").pop())} (feltöltve: ${R.uploaded.slice(0, 10)}). A dátumok a forgalmazók tervei, változhatnak. A zárójeles jelölések (pl. 16, 12E, ART) a forrásban szereplő korhatár- és kategóriajelzések.`;
}
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

/* ---------------------------------------------------------------- REKORDOK */
function renderRecords() {
  const M = S.M[S.mode], N = NAME[S.mode];
  const A = S.alltime;
  if (A && A.items) {
    $("allTime").innerHTML = `<thead><tr><th class="n">#</th><th>Film</th><th class="n">Bemutató</th><th class="n">Bevétel</th><th class="n">Látogató</th></tr></thead><tbody>` +
      A.items.slice(0, 50).map((x, i) => `<tr><td class="n">${i + 1}</td><td><div class="t1">${esc(titleCase(x.hu))}</div><div class="t2">${esc(x.dist)}</div></td><td class="n">${x.release ? x.release.slice(0, 4) : "–"}</td><td class="n">${fmtFt(x.rev)}</td><td class="n">${fmtInt(x.adm)}</td></tr>`).join("") + "</tbody>";
    $("allTimeNote").textContent = `Forrás: ${decodeURIComponent(A.source.split("/").pop())}. Nominális forintösszegek, a régebbi filmek a látogatószám alapján vethetők össze igazságosabban.`;
  }
  $("openTitle").textContent = `Legerősebb nyitó ${N.one}k`;
  const op = openings(M).slice(0, 30);
  $("openings").innerHTML = `<thead><tr><th class="n">#</th><th>Film</th><th class="n">Év</th><th class="n">Nyitás</th><th class="n">Látogató</th></tr></thead><tbody>` +
    op.map((r, i) => `<tr class="click" data-f="${r.f}"><td class="n">${i + 1}</td><td><div class="t1">${esc(filmName(r.f))}</div><div class="t2">${esc(filmDist(r.f))}</div></td><td class="n">${M.periods[r.p][0].slice(0, 4)}</td><td class="n">${fmtFt(r.rev)}</td><td class="n">${fmtInt(r.adm)}</td></tr>`).join("") + "</tbody>";
  const best = M.totals.map((t, i) => [i, t]).sort((a, b) => b[1].rev - a[1].rev).slice(0, 20);
  $("bestPeriods").innerHTML = `<thead><tr><th class="n">#</th><th>Időszak</th><th class="n">Bevétel</th><th class="n">Látogató</th><th>Első helyezett</th></tr></thead><tbody>` +
    best.map(([i, t], k) => `<tr class="click" data-p="${i}"><td class="n">${k + 1}</td><td>${fmtPeriod(M.periods[i])}</td><td class="n">${fmtFt(t.rev)}</td><td class="n">${fmtInt(t.adm)}</td><td>${M.byPeriod[i][0] ? esc(filmName(M.byPeriod[i][0].f)) : "–"}</td></tr>`).join("") + "</tbody>";
}
const titleCase = s => s ? s.toLocaleLowerCase("hu").replace(/(^|[\s:(\-–.])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase("hu")) : s;

/* ---------------------------------------------------------------- vezérlés */
function fillPeriods() {
  const M = S.M[S.mode];
  $("periodSel").innerHTML = M.periods.map((p, i) => `<option value="${i}">${fmtPeriod(p)}</option>`).reverse().join("");
  $("periodSel").value = S.period;
}
function setMode(m) {
  if (!S.M[m]) return;
  const M0 = S.M[S.mode], M1 = S.M[m];
  // a kiválasztott időszakhoz legközelebbi kezdőnap a másik módban
  const start = M0.periods[S.period][0];
  let best = M1.periods.length - 1;
  for (let i = M1.periods.length - 1; i >= 0; i--) if (M1.periods[i][0] <= start) { best = i; break; }
  S.mode = m; S.period = best;
  document.querySelectorAll("[data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === m));
  fillPeriods();
  render();
}
function render() {
  const t = S.tab;
  document.querySelectorAll(".view").forEach(v => v.hidden = v.id !== "v-" + t);
  document.querySelectorAll("#tabs a").forEach(a => a.classList.toggle("on", a.dataset.tab === t));
  $("controls").style.display = (t === "bemutatok" || t === "utmutato") ? "none" : "";
  if (t === "attekintes") renderOverview();
  else if (t === "piac") renderMarket();
  else if (t === "filmek") renderFilms();
  else if (t === "forgalmazok") renderDistributors();
  else if (t === "bemutatok") renderReleases();
  else if (t === "rekordok") renderRecords();
}
function route() {
  const h = location.hash.replace(/^#/, "") || "attekintes";
  const [tab, arg] = h.split("/");
  S.tab = document.getElementById("v-" + tab) ? tab : "attekintes";
  if (S.tab === "filmek" && arg != null && S.films[+arg]) {
    S.film = +arg;
    $("filmSearch").value = filmLabel(S.film);
  }
  render();
  if (arg == null) window.scrollTo(0, 0);
}

function bind() {
  document.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => setMode(b.dataset.mode)));
  $("periodSel").addEventListener("change", e => { S.period = +e.target.value; render(); });
  $("showAll").addEventListener("change", renderToplist);
  $("filmSearch").addEventListener("change", onFilmSearch);
  $("filmSearch").addEventListener("input", onFilmSearch);
  $("distRange").addEventListener("change", renderDistributors);
  $("relDist").addEventListener("change", renderReleases);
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
  $("cmpChips").addEventListener("click", e => {
    const b = e.target.closest("[data-rm]"); if (!b) return;
    S.cmp = S.cmp.filter(f => f !== +b.dataset.rm);
    renderCompare();
  });
  document.addEventListener("click", e => {
    const tr = e.target.closest("tr[data-f]");
    if (tr) { openFilm(+tr.dataset.f); return; }
    const tp = e.target.closest("tr[data-p]");
    if (tp) { S.period = +tp.dataset.p; $("periodSel").value = S.period; location.hash = "#attekintes"; }
  });
  window.addEventListener("hashchange", route);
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
  buildFilmSearch();
  fillPeriods();
  bind();
  route();
}
init();
