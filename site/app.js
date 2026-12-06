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
  cmp: [],                 // összevetett filmek indexei (legfeljebb CMP_MAX)
  film: null,
  dist: "",                // globális forgalmazói szűrő ("" = mind)
  filmMetric: "rev",       // Filmek nézet: rev | adm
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
const NAME = { weekly: { one: "hét", the: "a hét", prev: "előző hét", unit: "heti" }, weekend: { one: "hétvége", the: "a hétvége", prev: "előző hétvége", unit: "hétvégi" } };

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

/* ---------------------------------------------------------------- ÁTTEKINTÉS */
function renderOverview() {
  const M = S.M[S.mode], pi = S.period, N = NAME[S.mode];
  const all = M.byPeriod[pi], Tm = M.totals[pi];
  const TT = totalsOf(M), rows = fr(all), T = TT[pi];
  const pp = prevIndex(M, pi), yy = yoyIndex(M, pi);
  const Tp = pp >= 0 ? TT[pp] : null, Ty = yy >= 0 ? TT[yy] : null;
  const y = M.meta[pi].year;
  const ytdNow = ytd(M, pi, "rev", TT);
  const ytdPrev = yy >= 0 ? ytd(M, yy, "rev", TT) : null;
  const avgTicket = T.adm ? T.rev / T.adm : null;
  const avgTicketY = Ty && Ty.adm ? Ty.rev / Ty.adm : null;
  const ratio = (a, b) => b ? a / b - 1 : null;
  const who = S.dist ? `${S.dist} – ` : "";

  $("kpis").innerHTML = [
    kpi(`${who}${N.unit} bevétel`, fmtFt(T.rev), `${delta(Tp ? ratio(T.rev, Tp.rev) : null)} az ${N.prev}hez · ${delta(Ty ? ratio(T.rev, Ty.rev) : null)} tavalyhoz`),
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
  renderToplist();

  // Top 10 sáv
  const top = rows.slice(0, 10);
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
        label: it => { const r = top[it.dataIndex]; return [`${fmtFt(r.rev, false)} (${share(r.rev / Tm.rev)} a piacból)`, `${fmtInt(r.adm)} látogató`, `${r.week ?? "?"}. ${N.one} · ${filmDist(r.f)}`]; },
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
  return `A(z) <b>${esc(S.dist)}</b> ${rows.length} filmje ${fmtFt(sum)} bevételt hozott ${N.the}n, ez a piac ${share(sum / Tm.rev)}-a ` +
    `(${distRankIn(M.byPeriod[pi], S.dist)}. hely a forgalmazók között). Legjobb filmje a(z) <b>${esc(filmName(b.f))}</b> ` +
    `(${M.byPeriod[pi].indexOf(b) + 1}. hely, ${fmtFt(b.rev)}).`;
}
const trunc = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
const kpi = (l, v, s) => `<div class="kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`;

function renderToplist() {
  const M = S.M[S.mode], pi = S.period, N = NAME[S.mode];
  const all = M.byPeriod[pi], T = M.totals[pi], rows = fr(all);
  const list = $("showAll").checked ? rows : rows.slice(0, 20);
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
      <td class="n">${fmtFt(r.cumRev)}</td></tr>`).join("") || `<tr><td colspan="12" class="note">Ennek a forgalmazónak ebben az időszakban nincs filmje a listán.</td></tr>`) + "</tbody>";
  $("toplistM").innerHTML = list.map(r => mrow({
    f: r.f, rank: all.indexOf(r) + 1, attrs: `data-f="${r.f}"`,
    title: esc(filmName(r.f)) + (r.isNew ? '<span class="badge">ÚJ</span>' : ""),
    sub: `${esc(filmDist(r.f))} · ${r.week ?? "–"}. ${N.one}${r.screens ? ` · ${r.screens} mozi` : ""}`,
    line3: `${fmtInt(r.adm)} néző · ${r.adm ? fmtInt(r.rev / r.adm) + " Ft" : "–"} · össz. ${fmtFt(r.cumRev)}`,
    val: fmtFt(r.rev), chg: r.isNew ? '<span class="badge soft">nyitás</span>' : delta(r.chg),
  })).join("") || `<li class="note">Ennek a forgalmazónak ebben az időszakban nincs filmje a listán.</li>`;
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
  $("yearTable").innerHTML = `<thead><tr><th>Év</th><th class="n lp">${NAME[S.mode].one}ek</th><th class="n">Bevétel</th><th class="n">vs. előző év</th><th class="n">Látogató</th><th class="n lp">vs. előző év</th><th class="n">Átl. jegyár</th><th class="n lp">Bemutatók</th><th class="lp">Év filmje</th></tr></thead><tbody>` +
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
  const v = $("filmSearch").value.trim();
  const f = filmIndex.find(i => filmLabel(i) === v);
  if (f != null) openFilm(f);
}
function addCmp(f) {
  if (S.cmp.includes(f)) return;
  S.cmp.push(f);
  if (S.cmp.length > CMP_MAX) S.cmp.shift();
}
function openFilm(f) {
  S.film = f;
  addCmp(f);
  location.hash = "#filmek/" + f;
}
const MET = {
  rev: { name: "Bevétel", cum: "Összbevétel", fmt: v => fmtFt(v), axis: () => axisFt, val: r => r.rev, cumv: r => r.cumRev },
  adm: { name: "Nézőszám", cum: "Összes néző", fmt: v => fmtInt(v) + " fő", axis: () => axisNum, val: r => r.adm, cumv: r => r.cumAdm },
};
function renderFilms() {
  const M = S.M[S.mode], N = NAME[S.mode], X = MET[S.filmMetric];
  if (S.film == null) {
    const top = fr(M.byPeriod[M.periods.length - 1])[0] || M.byPeriod[M.periods.length - 1][0];
    S.film = top ? top.f : filmIndex[0];
  }
  if (!S.cmp.length) fr(M.byPeriod[M.periods.length - 1]).slice(0, 3).forEach(r => addCmp(r.f));
  addCmp(S.film);
  const f = S.film, rs = M.byFilm.get(f) || [];
  const [orig, hu, dist, rel, poster, tmdb] = S.films[f];
  const el = $("filmDetail");
  const pimg = poster
    ? `<img class="film-poster" src="${POSTER(poster, 342)}" alt="${esc(hu)} plakátja" loading="lazy" onerror="posterFail(this)">`
    : `<div class="film-poster none" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18M3 16h18M7 4v4M12 4v4M17 4v4M7 16v4M12 16v4M17 16v4"/></svg></div>`;
  const head = `<div class="film-top">${pimg}<div class="film-info">
      <h2>${esc(hu)}</h2>
      <div class="meta">${orig && orig !== hu ? esc(orig) + " · " : ""}${esc(dist)} · bemutató: ${fmtDate(rel)}${tmdb ? ` · <a href="https://www.themoviedb.org/movie/${tmdb}" target="_blank" rel="noopener">TMDb</a>` : ""}</div></div>`;
  if (!rs.length) {
    el.innerHTML = `<article class="card">${head}<p class="note film-kpis">Ehhez a filmhez nincs ${N.unit} adat. Próbáld a másik nézetet (heti/hétvégi).</p></div></article>`;
    renderCompare(); return;
  }
  const lastR = rs[rs.length - 1];
  const total = lastR.cumRev, totalAdm = lastR.cumAdm;
  const open = rs.find(r => r.isNew) || rs[0];
  const drops = rs.filter(r => r.chg != null && !r.isNew && r.prev >= 1e6).map(r => r.chg);
  const second = rs.find(r => r.week === 2);
  const peak = Math.min(...rs.map(r => M.byPeriod[r.p].indexOf(r) + 1));
  const mult = open && open.rev ? total / open.rev : null;
  const openRank = openingRank(M, open);
  const avgTicket = totalAdm ? total / totalAdm : null;

  el.innerHTML = `<article class="card">${head}
    <div class="film-kpis"><div class="kpis compact">
      ${kpi("Összbevétel", fmtFt(total), `${fmtInt(totalAdm)} néző`)}
      ${kpi(`Nyitó ${N.one}${S.filmMetric === "adm" ? " (néző)" : ""}`, S.filmMetric === "adm" ? fmtInt(open.adm) : fmtFt(open.rev), openRank ? `${openRank}. legjobb nyitás 2016 óta` : "&nbsp;")}
      ${kpi("Multiplikátor", mult ? nf1.format(mult) + "×" : "–", "összbevétel / nyitás")}
      ${kpi("2. " + N.one + " változása", second && second.chg != null ? pct(second.chg) : "–", drops.length ? `medián esés: ${pct(median(drops))}` : "&nbsp;")}
      ${kpi("Legjobb helyezés", peak + ".", `${rs.length} ${N.one} a listán`)}
      ${kpi("Átl. jegyár", avgTicket ? fmtInt(avgTicket) + " Ft" : "–", "&nbsp;")}
    </div>
    <p class="note">${filmVerdict(mult, second, drops, N)}</p>
    </div></div>
    <div class="chart h320" style="margin-top:14px"><canvas id="cFilm"></canvas></div>
    <details style="margin-top:12px"><summary class="note">Táblázat</summary>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Időszak</th><th class="n">${N.one}</th><th class="n">Hely</th><th class="n">Mozi</th><th class="n">Bevétel</th><th class="n">Változás</th><th class="n">Néző</th><th class="n">Összbevétel</th><th class="n">Összes néző</th></tr></thead><tbody>
      ${rs.map(r => `<tr><td>${fmtPeriod(M.periods[r.p])}</td><td class="n">${r.week ?? "–"}</td><td class="n">${M.byPeriod[r.p].indexOf(r) + 1}</td><td class="n">${r.screens ?? "–"}</td><td class="n">${fmtFt(r.rev)}</td><td class="n">${r.isNew ? "–" : delta(r.chg)}</td><td class="n">${fmtInt(r.adm)}</td><td class="n">${fmtFt(r.cumRev)}</td><td class="n">${fmtInt(r.cumAdm)}</td></tr>`).join("")}
      </tbody></table></div></details>
  </article>`;
  mkChart("cFilm", {
    type: "bar",
    data: { labels: rs.map(r => r.week != null ? `${r.week}.` : fmtDate(M.periods[r.p][0], false)),
      datasets: [{ label: `${N.unit} ${X.name.toLowerCase()}`, data: rs.map(X.val), backgroundColor: css("--s1"), borderRadius: 4, borderSkipped: "start", maxBarThickness: 36 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: {
      title: it => `${rs[it[0].dataIndex].week ?? "?"}. ${N.one}: ${fmtPeriod(M.periods[rs[it[0].dataIndex].p])}`,
      label: it => { const r = rs[it.dataIndex]; return [`Bevétel: ${fmtFt(r.rev, false)}`, `Néző: ${fmtInt(r.adm)}`, `Változás: ${r.isNew ? "nyitás" : pct(r.chg)}`, `Helyezés: ${M.byPeriod[r.p].indexOf(r) + 1}.`, `${X.cum}: ${X.fmt(X.cumv(r))}`]; } } } },
      scales: { x: { ...axisPlain, title: { display: true, text: `${N.one} a bemutató óta` } }, y: { ...X.axis(), beginAtZero: true } } },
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
  const M = S.M[S.mode], N = NAME[S.mode], X = MET[S.filmMetric];
  $("cmpTitle").textContent = `Életciklus-összevetés: halmozott ${X.name.toLowerCase()} a bemutató óta`;
  $("cmpChips").innerHTML = S.cmp.map((f, i) => `<button class="chip on" data-rm="${f}" title="Eltávolítás">${posterImg(f, 92, "pst xs")}<span class="sw" style="background:${seriesColor(i)}"></span>${esc(trunc(filmName(f), 30))} <span class="x">✕</span></button>`).join("") +
    `<span class="note cmp-count">${S.cmp.length}/${CMP_MAX}</span>`;
  let maxW = 0;
  const sets = S.cmp.map((f, i) => {
    const rs = M.byFilm.get(f) || [];
    const pts = [];
    rs.forEach((r, k) => { const w = r.week ?? k + 1; pts.push({ x: w, y: X.cumv(r) }); maxW = Math.max(maxW, w); });
    return { label: trunc(filmName(f), 30), data: pts, borderColor: seriesColor(i), backgroundColor: seriesColor(i), borderWidth: 2, pointRadius: 2, pointHoverRadius: 5, tension: .2 };
  });
  mkChart("cCmp", { type: "line", data: { datasets: sets },
    options: { interaction: { mode: "nearest", intersect: false },
      plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { title: it => `${it[0].raw.x}. ${N.one}`, label: it => `${it.dataset.label}: ${X.fmt(it.raw.y)}` } } },
      scales: { x: { type: "linear", min: 1, max: Math.max(4, Math.min(maxW, 30)), ...axisPlain, ticks: { stepSize: 1 }, title: { display: true, text: `${N.one} a bemutató óta` } }, y: { ...X.axis(), beginAtZero: true } } } });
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
  if (/^y\d{4}$/.test(v)) {
    const y = +v.slice(1), a = [];
    M.meta.forEach((m, i) => { if (m.year === y) a.push(i); });
    const lastI = a[a.length - 1];
    return [a, `${y}${lastI != null && M.meta.length - 1 === lastI ? ` (${fmtDate(M.periods[lastI][1], false)}-ig)` : ""}`, y];
  }
  if (v === "52") { const a = []; for (let i = pi; i >= 0 && daysBetween(M.periods[i][0], M.periods[pi][0]) < 364; i--) a.push(i); return [a, `${fmtDate(M.periods[a[a.length - 1]][0])} – ${fmtDate(M.periods[pi][1])}`]; }
  const y = M.meta[pi].year, a = [];
  for (let i = pi; i >= 0 && M.meta[i].year === y; i--) a.push(i);
  return [a, `${y}. jan. 1. – ${fmtDate(M.periods[pi][1], false)}`];
}
function fillDistRange() {
  const sel = $("distRange"), M = S.M[S.mode];
  const years = [...new Set(M.meta.map(m => m.year))].sort((a, b) => b - a);
  const cur = sel.value;
  sel.innerHTML = `<option value="period">Kiválasztott időszak</option><option value="ytd">Idei év eddig</option><option value="52">Elmúlt 52 hét</option>` +
    `<optgroup label="Teljes év">${years.map(y => `<option value="y${y}">${y}</option>`).join("")}</optgroup>`;
  sel.value = [...sel.options].some(o => o.value === cur) ? cur : "ytd";
}
function renderDistributors() {
  const M = S.M[S.mode];
  fillDistRange();
  const [idx, label, fullYear] = periodRange();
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
  if (fullYear) {
    M.meta.forEach((m, j) => { if (m.year === fullYear - 1) for (const r of M.byPeriod[j]) { const d = filmDist(r.f); prevAgg.set(d, (prevAgg.get(d) || 0) + r.rev); prevTot += r.rev; } });
  } else {
    const yy = yoyIndex(M, S.period);
    if (yy >= 0) {
      const shift = S.period - yy;
      for (const i of idx) { const j = i - shift; if (j >= 0) for (const r of M.byPeriod[j]) { const d = filmDist(r.f); prevAgg.set(d, (prevAgg.get(d) || 0) + r.rev); prevTot += r.rev; } }
    }
  }
  const list = [...agg.entries()].sort((a, b) => b[1].rev - a[1].rev);
  $("distShareTitle").textContent = `Piaci részesedés – ${label}`;
  const top = list.slice(0, 10);
  mkChart("cDist", { type: "bar",
    data: { labels: top.map(e => e[0]), datasets: [{ data: top.map(e => e[1].rev / tot), backgroundColor: top.map(e => distColor(e[0])), borderRadius: 4, borderSkipped: "start" }] },
    options: { indexAxis: "y", plugins: { legend: { display: false }, tooltip: { callbacks: { label: it => { const o = top[it.dataIndex][1]; return [`${share(o.rev / tot)} · ${fmtFt(o.rev)}`, `${o.films.size} film`]; } } } },
      scales: { x: { ticks: { callback: v => Math.round(v * 100) + "%" }, grid: { color: () => css("--grid") }, border: { display: false } }, y: { ...axisPlain, ticks: { autoSkip: false } } } } });
  $("distTable").innerHTML = `<thead><tr><th>Forgalmazó</th><th class="n">Részes.</th><th class="n">${fullYear ? "vs. előző év" : "vs. tavaly"}</th><th class="n">Bevétel</th><th class="n lp">Filmek</th><th class="lp">Legjobb film</th></tr></thead><tbody>` +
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
  const M = S.M[S.mode], N = NAME[S.mode];
  const A = S.alltime;
  if (A && A.items) {
    $("allTime").innerHTML = `<thead><tr><th class="n">#</th><th>Film</th><th class="n">Bemutató</th><th class="n">Bevétel</th><th class="n">Látogató</th></tr></thead><tbody>` +
      A.items.filter(x => !S.dist || fold(x.dist).includes(fold(S.dist).split(" ")[0])).slice(0, 50).map((x, i) => `<tr><td class="n">${i + 1}</td><td><div class="t1">${esc(titleCase(x.hu))}</div><div class="t2">${esc(x.dist)}</div></td><td class="n">${x.release ? x.release.slice(0, 4) : "–"}</td><td class="n">${fmtFt(x.rev)}</td><td class="n">${fmtInt(x.adm)}</td></tr>`).join("") + "</tbody>";
    $("allTimeM").innerHTML = A.items.filter(x => !S.dist || fold(x.dist).includes(fold(S.dist).split(" ")[0])).slice(0, 50).map((x, i) => mrow({
      rank: i + 1, title: esc(titleCase(x.hu)), sub: `${esc(x.dist)} · ${x.release ? x.release.slice(0, 4) : "–"}`,
      val: fmtFt(x.rev), chg: `<span class="ms">${fmtInt(x.adm)} néző</span>` })).join("");
    $("allTimeNote").textContent = `Forrás: ${decodeURIComponent(A.source.split("/").pop())}. Nominális forintösszegek, a régebbi filmek a látogatószám alapján vethetők össze igazságosabban.`;
  }
  $("openTitle").textContent = `Legerősebb nyitó ${N.one}k`;
  const op = openings(M).filter(r => inDist(r.f)).slice(0, 30);
  $("openings").innerHTML = `<thead><tr><th class="n">#</th><th colspan="2">Film</th><th class="n">Év</th><th class="n">Nyitás</th><th class="n">Látogató</th></tr></thead><tbody>` +
    op.map((r, i) => `<tr class="click" data-f="${r.f}"><td class="n">${i + 1}</td><td class="pcell">${posterImg(r.f)}</td><td><div class="t1">${esc(filmName(r.f))}</div><div class="t2">${esc(filmDist(r.f))}</div></td><td class="n">${M.periods[r.p][0].slice(0, 4)}</td><td class="n">${fmtFt(r.rev)}</td><td class="n">${fmtInt(r.adm)}</td></tr>`).join("") + "</tbody>";
  $("openingsM").innerHTML = op.map((r, i) => mrow({ f: r.f, rank: i + 1, attrs: `data-f="${r.f}"`, title: esc(filmName(r.f)),
    sub: `${esc(filmDist(r.f))} · ${M.periods[r.p][0].slice(0, 4)}`, val: fmtFt(r.rev), chg: `<span class="ms">${fmtInt(r.adm)} néző</span>` })).join("");
  const best = totalsOf(M).map((t, i) => [i, t]).sort((a, b) => b[1].rev - a[1].rev).slice(0, 20);
  $("bestTitle").textContent = S.dist ? `A(z) ${S.dist} legerősebb időszakai` : "Legerősebb időszakok összbevétel szerint";
  $("bestPeriods").innerHTML = `<thead><tr><th class="n">#</th><th>Időszak</th><th class="n">Bevétel</th><th class="n">Látogató</th><th>Első helyezett</th></tr></thead><tbody>` +
    best.map(([i, t], k) => `<tr class="click" data-p="${i}"><td class="n">${k + 1}</td><td>${fmtPeriod(M.periods[i])}</td><td class="n">${fmtFt(t.rev)}</td><td class="n">${fmtInt(t.adm)}</td><td>${fr(M.byPeriod[i])[0] ? esc(filmName(fr(M.byPeriod[i])[0].f)) : "–"}</td></tr>`).join("") + "</tbody>";
  $("bestPeriodsM").innerHTML = best.map(([i, t], k) => mrow({ rank: k + 1, attrs: `data-p="${i}"`, title: fmtPeriod(M.periods[i]),
    sub: fr(M.byPeriod[i])[0] ? "1.: " + esc(filmName(fr(M.byPeriod[i])[0].f)) : "", val: fmtFt(t.rev), chg: `<span class="ms">${fmtInt(t.adm)} néző</span>` })).join("");
}
const fold = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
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
  $("controls").style.display = t === "utmutato" ? "none" : "";
  document.querySelector(".top .mode").classList.toggle("off", t === "bemutatok" || t === "utmutato");
  const act = document.querySelector(`#tabs a[data-tab="${t}"]`);
  if (act && isM()) act.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" });
  tabFades();
  $("controls").classList.toggle("only-dist", t === "bemutatok");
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
  $("cmpChips").addEventListener("click", e => {
    const b = e.target.closest("[data-rm]"); if (!b) return;
    S.cmp = S.cmp.filter(f => f !== +b.dataset.rm);
    renderCompare();
  });
  document.addEventListener("click", e => {
    const tr = e.target.closest("tr[data-f], .click[data-f]");
    if (tr) { openFilm(+tr.dataset.f); return; }
    const tp = e.target.closest("tr[data-p], .click[data-p]");
    if (tp) { S.period = +tp.dataset.p; $("periodSel").value = S.period; location.hash = "#attekintes"; }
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
  buildFilmSearch();
  fillPeriods();
  bind();
  route();
}
init();
