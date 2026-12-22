// node --test tests/app.test.mjs   – az adattisztítás (site/app.js: prepareMode) kitalált sorokkal
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../site/app.js", import.meta.url), "utf8");
const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
const prepareMode = new Function(`${src.match(/const daysBetween = .*/)[0]}\n${cut("/** A forrás néha hetekig", "/** Az egy évvel korábbi")}\nreturn prepareMode;`)();

const M = 1e6, start = Date.parse("2026-04-02");
const iso = d => new Date(start + d * 864e5).toISOString().slice(0, 10);
const mergeAlltime = new Function(`${src.match(/const fold = .*/)[0]}\n${cut("/** A minden idők forráslista", "/** minden idők lista az MME")}\nreturn mergeAlltime;`)();
/** rows: [hét, bevétel, összesen] egymást követő hetekre */
const film = rows => prepareMode({
  periods: rows.map((_, i) => [iso(i * 7), iso(i * 7 + 6)]),
  rows: rows.map(([w, rev, cum], i) => [i, 0, 1, 10, w, rev * M, rev, null, cum == null ? null : cum * M, cum]),
}).byFilm.get(0);
const weeks = l => l.map(r => r.week), news = l => l.map(r => r.isNew), cums = l => l.map(r => Math.round(r.cumRev / M));

test("beragadt 1. hét: csak a nyitás új, a hetek továbbszámolódnak", () => {
  const l = film([[0, 5, 5], [1, 100, 105], [1, 60, 165], [1, 40, 205], [5, 20, 225]]);
  assert.deepEqual(weeks(l), [0, 1, 2, 3, 5]);
  assert.deepEqual(news(l), [false, true, false, false, false]);
  assert.equal(l[2].chg.toFixed(2), "-0.40");
});
test("a nyitás az az 1. hét, amelyikhez a későbbi hétszám igazodik", () => {
  assert.deepEqual(weeks(film([[1, 2, 2], [1, 9, 11], [2, 5, 16]])), [0, 1, 2]);
  assert.deepEqual(news(film([[null, 4, 4], [1, 60, 64], [2, 40, 104]])), [false, true, false]);
});
test("elírt összeg: a kiugró és a visszaeső érték is javul, a jó marad", () => {
  assert.deepEqual(cums(film([[1, 181, 181], [2, 137, 3176], [3, 163, 480]])), [181, 318, 480]);
  assert.deepEqual(cums(film([[1, 229, 229], [2, 105, 33], [3, 55, 389]])), [229, 334, 389]);
  assert.deepEqual(cums(film([[1, 10, 10], [3, 5, 25], [4, 1, 26]])), [10, 25, 26]);
});
test("újravetítés: a korábbi összeg külön kerül, közben elírt sorral is", () => {
  const l = film([[1, 33, 1809], [2, 23, 56], [3, 15, 1847]]);
  assert.deepEqual(cums(l), [1809, 1832, 1847]);
  assert.equal(l[2].baseRev, 1776 * M);
  assert.equal(film([[1, 33, 40], [2, 20, 60]])[1].baseRev, 0);
});
test("minden idők: friss összeg, hiányzó film, más cím és újravetítés duplikáció nélkül", () => {
  const f = (hu, release, rev, rerun = false) => ({ hu, orig: hu, dist: "X", release, rev, adm: rev, rerun });
  const list = [f("AVATÁR", "2009-12-17", 900), f("A FILM 2.", "2026-11-12", 500), f("A KALANDOR", "2017-11-23", 464)];
  const own = [f("Avatár", "2022-09-22", 901, true), f("Avatár: 25. évforduló", "2024-09-22", 890, true), f("A film 2.", "2026-11-12", 700),
    f("Kalandor", "2017-11-23", 464), f("Új film", "2026-12-03", 800), f("Kicsi", "2026-12-03", 10), f("A film 2.", "2036-11-12", 600)];
  assert.deepEqual(mergeAlltime(list, own).map(x => [x.hu, x.rev]), [["AVATÁR", 901], ["Új film", 800], ["A FILM 2.", 700], ["A film 2.", 600], ["A KALANDOR", 464]]);
});
test("névelő: a / az a kiejtés szerint", () => {
  const art = new Function(`${cut("const art =", "const $ =")}\nreturn art;`)();
  const az = ["Avatár", "<b>Őrület</b>", "&quot;Ez az&quot;", "5. rész", "1", "1000", "500 millió", "F1: A film", "MTV", "UIP", "X-Men"];
  const a = ["Dűne", "Mirai", "FORUM", "10", "100 millió", "28 évvel később", "<b>Kút</b>", "Freeman"];
  for (const t of az) assert.equal(art(t), "az " + t);
  for (const t of a) assert.equal(art(t), "a " + t);
});
test("film összesen: a legutóbbi listán szereplő film még fut, a többi lezárt", () => {
  const filmTotals = new Function(`${cut("/** egy film összesített számai", "/** filmenként a hetek")}\nreturn filmTotals;`)();
  const mode = lists => prepareMode({
    periods: Array.from({ length: 4 }, (_, i) => [iso(i * 7), iso(i * 7 + 6)]),
    rows: lists.flatMap((l, f) => l.map(([week, rev, cum], i) => [i, f, 1, 10, week, rev * M, rev * 10, null, cum * M, cum * 10])),
  });
  const W = mode([[[1, 9, 9], [2, 5, 14], [3, 3, 17], [4, 1, 18]], [[1, 20, 20], [2, 10, 30]]]);
  const a = filmTotals(0, W, undefined), b = filmTotals(1, W, undefined);
  assert.deepEqual([a.rev, a.adm, a.running, a.end, a.open.rev], [18 * M, 180, true, iso(27), 9 * M]);
  assert.deepEqual([b.rev, b.adm, b.running, b.end], [30 * M, 300, false, iso(13)]);
  assert.equal(filmTotals(2, W, undefined), null);
});
